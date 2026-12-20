import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { somarDias } from '../../common/data';
import { VINCULO_PRESTADOR } from '../../common/prestador';
import type { AuthUser } from '../../auth/auth-user';
import { cpfMascarado } from '../admissao/mascaras';
import { fusoDe, hojeEOntem, janelaDoTurno, linhas, lojaAberta, lojasLigadas, turnosEscalados, type LojaLigada, type TurnoEscalado } from './dados';
import {
  batidasDoCartao,
  fimDoMes,
  horasDoDia,
  minutosDe,
  previaDoDia,
  situacaoDasHoras,
  somarOutraColuna,
  somarPorGrupo,
  FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA,
  TOLERANCIA_POR_MARCACAO_MIN,
  type HorasDoDia,
  type OutraColuna,
} from './regras';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE A LOJA VÊ DO PONTO OFICIAL (fase P1, mig 588): Pessoas › Gerenciamento de ponto. O presidente e o gerente; a loja em
// uso (`@UnidadeAtual()`) recorta — o gerente só a dele. Só leitura do banco (a cópia que a rotina fez): nenhuma chamada à
// Secullum aqui. O CPF sai SEMPRE mascarado (PS-9); o erro técnico, o limite e a senha nunca saem (PS-10) — a loja vê só
// "Ligado", "Precisa religar" e a frase do que fazer. "Não li" nunca vira "não bateu": sem leitura depois do horário, a
// pessoa fica "Sem leitura desde HH:MM".

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN = 60_000;
/** A leitura "em dia" (PS-6): até 15 minutos com a loja aberta (lê a cada 5), até 40 com ela fechada (lê a cada 30). */
const EM_DIA_ABERTA_MIN = 15;
const EM_DIA_FECHADA_MIN = 40;

type QuemPede = Pick<AuthUser, 'tenantId' | 'colaboradorId' | 'categoria'>;

export type EstadoDaLigacao = 'nao_ligado' | 'configurando' | 'ligado' | 'precisa_religar' | 'suspensa' | 'desligado';
export type SituacaoDeHoje = 'bateu' | 'atraso' | 'nao_bateu' | 'entra_mais_tarde' | 'sem_escala' | 'folga' | 'sem_ligacao' | 'sem_leitura';

function soOsCampos(dto: any, permitidos: string[]): Record<string, any> {
  if (dto === undefined || dto === null) return {};
  if (typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException('Consulta inválida.');
  const sobra = Object.keys(dto).filter((k) => !permitidos.includes(k));
  if (sobra.length) throw new BadRequestException(`Campo não aceito: ${sobra.join(', ')}.`);
  return dto;
}

const PADRAO_DA_LISTA = { uuid: UUID, bigint: /^\d{1,19}$/, text: /^[0-9A-Z]{11,14}$/ } as const;
/** Uma lista como parâmetro (`= any($1::tipo[])`, V85) — só os valores no formato do tipo (CPF, documento, id). */
const lista = (xs: Array<string | number>, tipo: 'uuid' | 'bigint' | 'text') =>
  sql`${`{${xs.map(String).filter((x) => PADRAO_DA_LISTA[tipo].test(x)).join(',')}}`}::${sql.raw(tipo)}[]`;
const soDigitos = (xs: string[]) => xs.filter((x) => /^[0-9]{11}$/.test(x));
const soUuids = (xs: string[]) => xs.filter((x) => UUID.test(x));
const soDocs = (xs: string[]) => xs.filter((x) => /^[0-9A-Z]{11,14}$/.test(x));
/** A tabela (ou a coluna) que o banco ainda não tem — o banco sem a 588 inteira = nada a contar. */
const semTabela = (e: any) => ['42P01', '42703'].includes(e?.code ?? e?.cause?.code);

const FRASES: Record<EstadoDaLigacao, string> = {
  nao_ligado: 'A Secullum não está ligada. O presidente liga em "Ligar a Secullum".',
  configurando: 'A ligação com a Secullum ainda não terminou: falta escolher o banco ou as lojas.',
  ligado: 'Ligado. O ponto da Secullum chega aqui sozinho.',
  precisa_religar: 'O ponto parou de chegar porque a senha da Secullum mudou. Peça a quem cuida da Secullum para religar.',
  suspensa:
    'O ponto parou de chegar: a Secullum recusou a senha 3 vezes e a leitura ficou parada para não bloquear o usuário. Peça a quem cuida da Secullum para religar.',
  desligado: 'A Secullum foi desligada. O que já foi lido fica para consulta.',
};

interface Contexto {
  estado: EstadoDaLigacao;
  bancoId: number | null;
  lig: any | null;
  lojas: LojaLigada[];
  /** O instante do banco (V144: a comparação com o que o banco gravou é pelo relógio dele). */
  agora: Date;
  /** "Precisa religar" porque a credencial guardada não abre com a chave da DMS (não foi a Secullum que recusou). */
  credencialNaoAbre: boolean;
}

@Injectable()
export class PontoOficialConsultaService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  private async contexto(tenantId: string, unidade: string | null): Promise<Contexto> {
    const [lig] = linhas(
      await this.db.execute(sql`
        select g.estado, g.recusas, g.banco_id::text as "bancoId", g.banco_nome as "bancoNome", g.usuario, g.ligado_em as "ligadoEm",
               g.funcionarios_lidos_em as "pessoasEm", g.erro_tipo as "erroTipo", c.nome as "ligadoPorNome", now() as agora
          from secullum_ligacao g
          left join colaborador c on c.id = g.ligado_por and c.tenant_id = g.tenant_id
         where g.tenant_id = ${tenantId}::uuid`),
    );
    const agora = lig ? new Date(lig.agora) : new Date(linhas(await this.db.execute(sql`select now() as agora`))[0].agora);
    if (!lig) return { estado: 'nao_ligado', bancoId: null, lig: null, lojas: [], agora, credencialNaoAbre: false };
    // A credencial guardada que não abre com a chave da DMS (item 5 das lacunas): não é recusa da Secullum — "Precisa religar",
    // com a frase que não culpa a senha (o console mostra a causa real).
    const credencialNaoAbre = lig.estado === 'precisa_religar' && lig.erroTipo === 'credencial_nao_abre';
    const estado: EstadoDaLigacao =
      lig.estado === 'precisa_religar' && Number(lig.recusas) >= 3 && !credencialNaoAbre ? 'suspensa' : lig.estado;
    const viva = (lig.estado === 'ligado' || lig.estado === 'precisa_religar') && !!lig.bancoId;
    return {
      estado,
      bancoId: viva ? Number(lig.bancoId) : null,
      lig,
      lojas: viva ? await lojasLigadas(this.db, tenantId, unidade) : [],
      agora,
      credencialNaoAbre,
    };
  }

  /** A última leitura que trouxe as batidas (FonteDados) e se está em dia (15 min com a loja aberta, 40 fechada). */
  private async ultimaLeitura(tenantId: string, ctx: Contexto): Promise<{ em: Date | null; emDia: boolean }> {
    const [r] = linhas(await this.db.execute(sql`select max(em) as em from secullum_leitura where tenant_id = ${tenantId}::uuid and tipo = 'fonte' and ok`));
    const em = r?.em ? new Date(r.em) : null;
    if (!em || !ctx.lojas.length) return { em, emDia: false };
    const dias = ctx.lojas.map((l) => hojeEOntem(l.fuso, ctx.agora));
    const turnos = await turnosEscalados(
      this.db,
      tenantId,
      ctx.lojas.map((l) => l.unidadeId),
      dias.map((d) => d.ontem).sort()[0],
      dias.map((d) => d.hoje).sort().reverse()[0],
    );
    const aberta = ctx.lojas.some((l) => lojaAberta(turnos.filter((t) => t.unidadeId === l.unidadeId), l.fuso, ctx.agora));
    return { em, emDia: ctx.agora.getTime() - em.getTime() <= (aberta ? EM_DIA_ABERTA_MIN : EM_DIA_FECHADA_MIN) * MIN };
  }

  /** O cartão "Ponto oficial": a situação da ligação, a frase do que fazer, as lojas ligadas e a última leitura. */
  async situacao(user: QuemPede, unidade: string | null) {
    const ctx = await this.contexto(user.tenantId, unidade);
    const ultima = await this.ultimaLeitura(user.tenantId, ctx);
    const lojaSemPonto = ctx.bancoId !== null && !!unidade && !ctx.lojas.length;
    return {
      estado: ctx.estado,
      frase: lojaSemPonto
        ? 'O ponto oficial não está ligado nesta loja.'
        : ctx.credencialNaoAbre
          ? FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA
          : FRASES[ctx.estado],
      banco: ctx.lig?.bancoId ? { id: Number(ctx.lig.bancoId), nome: ctx.lig.bancoNome } : null,
      // O e-mail do usuário da Secullum: só o presidente (é quem liga e religa).
      usuario: user.categoria === 'presidente' ? (ctx.lig?.usuario ?? null) : null,
      ligadoEm: ctx.lig?.ligadoEm ?? null,
      // Quem ligou (o nome do colaborador; nulo = não se sabe — a ligação pela metade, ou a pessoa excluída).
      ligadoPor: ctx.lig?.ligadoEm ? (ctx.lig?.ligadoPorNome ?? null) : null,
      lojas: ctx.lojas.map((l) => ({ unidadeId: l.unidadeId, nome: l.nome, empresaNome: l.empresaNome, tipoRelogio: l.tipoRelogio })),
      ultimaLeitura: ultima,
      // PS-4: as marcações do terminal feitas sem internet depois da ligação, recusadas (30 dias) — a lista em
      // `GET /ponto-oficial/marcacoes-nao-gravadas`.
      naoGravadas: await this.contarNaoGravadas(user.tenantId, unidade),
    };
  }

  /** As pessoas das lojas em uso com o CPF (de colaborador_dados_pessoais, mig 576) e a pessoa da Secullum que casou. */
  private async pessoasDoEscopo(tenantId: string, ctx: Contexto, opts: { incluirDesligados?: boolean; soColaborador?: string } = {}) {
    if (!ctx.lojas.length || ctx.bancoId === null) return [];
    const ids = ctx.lojas.map((l) => l.unidadeId);
    const colabs = linhas(
      await this.db.execute(sql`
        select c.id::text as "colaboradorId", c.nome, c.unidade_id::text as "unidadeId", dp.cpf
          from colaborador c
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.unidade_id = any(${lista(soUuids(ids), 'uuid')})
           ${opts.incluirDesligados ? sql`` : sql`and c.status <> 'desligado' and c.vinculo::text <> ${VINCULO_PRESTADOR}`}
           ${opts.soColaborador ? sql`and c.id = ${opts.soColaborador}::uuid` : sql``}
         order by c.nome, c.id`),
    );
    const cpfs = soDigitos(colabs.map((c) => c.cpf).filter(Boolean));
    const naSecullum = cpfs.length
      ? linhas(
          await this.db.execute(sql`
            select funcionario_id::text as "funcionarioId", nome, cpf, tem_pis as "temPis", empresa_documento as doc,
                   admissao::text as admissao, demissao::text as demissao, casado_em as "casadoEm"
              from secullum_pessoa
             where tenant_id = ${tenantId}::uuid and banco_id = ${ctx.bancoId}::bigint and cpf = any(${lista(cpfs, 'text')})
             order by demissao nulls first, admissao desc nulls last, funcionario_id desc`),
        )
      : [];
    return colabs.map((c) => {
      const loja = ctx.lojas.find((l) => l.unidadeId === c.unidadeId) as LojaLigada;
      const candidatas = naSecullum.filter((p) => p.cpf === c.cpf);
      // A da empresa da loja primeiro (a ordem da consulta já põe a ativa e a admissão mais nova na frente).
      const pessoa = candidatas.find((p) => p.doc === loja.empresaDocumento) ?? candidatas.find((p) => !p.doc) ?? null;
      return { ...c, loja, pessoa };
    });
  }

  /** "Ponto do dia": quem bateu, quem atrasou, quem ainda não bateu, quem entra mais tarde e quem está de folga. */
  async hoje(user: QuemPede, unidade: string | null) {
    const ctx = await this.contexto(user.tenantId, unidade);
    const ultima = await this.ultimaLeitura(user.tenantId, ctx);
    const base = { estado: ctx.estado, ultimaLeitura: ultima };
    const pessoas = await this.pessoasDoEscopo(user.tenantId, ctx);
    if (!pessoas.length) return { ...base, pessoas: [], contagens: {} };
    const diaDe = new Map(ctx.lojas.map((l) => [l.unidadeId, hojeEOntem(l.fuso, ctx.agora).hoje]));
    const dias = [...new Set(diaDe.values())].sort();
    const ids = pessoas.map((p) => p.pessoa?.funcionarioId).filter(Boolean) as string[];
    const cpfs = soDigitos(pessoas.map((p) => p.cpf).filter(Boolean));
    const marcacoes = linhas(
      await this.db.execute(sql`
        select funcionario_id::text as "funcionarioId", cpf, data::text as data, hora
          from secullum_marcacao
         where tenant_id = ${user.tenantId}::uuid and banco_id = ${ctx.bancoId}::bigint
           and data between ${dias[0]}::date and ${dias[dias.length - 1]}::date
           and (funcionario_id = any(${lista(ids, 'bigint')}) or cpf = any(${lista(cpfs, 'text')}))
         order by data, hora, fonte_id`),
    );
    const turnos = await turnosEscalados(this.db, user.tenantId, ctx.lojas.map((l) => l.unidadeId), dias[0], dias[dias.length - 1]);
    const fonteEm = ultima.em;
    const contagens: Record<string, number> = {};
    const saida = pessoas.map((p) => {
      const hoje = diaDe.get(p.unidadeId) as string;
      const meu = turnos.filter((t) => t.colaboradorId === p.colaboradorId && t.data === hoje).sort((a, b) => a.inicio.localeCompare(b.inicio));
      const escala = meu.length ? { inicio: meu[0].inicio, fim: meu[meu.length - 1].fim } : null;
      // A entrada esperada pela escala, como instante (o "há X min" da tela conta contra o `agora` do servidor, nunca o relógio
      // do aparelho — V144).
      const janelaDeHoje = meu.length ? janelaDoTurno(meu[0], p.loja.fuso) : null;
      const esperadoEm = janelaDeHoje ? janelaDeHoje.inicio.toISOString() : null;
      let situacao: SituacaoDeHoje;
      let batidas: string[] = [];
      let atrasoMin = 0;
      if (!p.cpf || !p.pessoa) situacao = 'sem_ligacao';
      else {
        batidas = [
          ...new Set(
            marcacoes.filter((m) => m.data === hoje && (m.funcionarioId === p.pessoa.funcionarioId || (m.cpf && m.cpf === p.cpf))).map((m) => m.hora as string),
          ),
        ].sort();
        if (!meu.length) situacao = batidas.length ? 'sem_escala' : 'folga';
        else {
          const janela = janelaDoTurno(meu[0], p.loja.fuso);
          const limite = janela ? janela.inicio.getTime() + TOLERANCIA_POR_MARCACAO_MIN * MIN : null;
          if (!batidas.length) {
            if (limite === null || ctx.agora.getTime() < limite) situacao = 'entra_mais_tarde';
            else situacao = fonteEm && fonteEm.getTime() >= limite ? 'nao_bateu' : 'sem_leitura';
          } else {
            const a = (minutosDe(batidas[0]) ?? 0) - (minutosDe(meu[0].inicio) ?? 0);
            atrasoMin = a > TOLERANCIA_POR_MARCACAO_MIN ? a : 0;
            situacao = atrasoMin ? 'atraso' : 'bateu';
          }
        }
      }
      contagens[situacao] = (contagens[situacao] ?? 0) + 1;
      return {
        colaboradorId: p.colaboradorId,
        nome: p.nome,
        unidadeId: p.unidadeId,
        escala,
        esperadoEm,
        batidas,
        situacao,
        atrasoMin,
        saiu: batidas.length > 0 && batidas.length % 2 === 0,
      };
    });
    return { ...base, agora: ctx.agora.toISOString(), pessoas: saida, contagens };
  }

  /**
   * "O mês": as horas de cada pessoa pelo cálculo da Secullum (normais, noturnas e extras, em minutos), os atrasos e as faltas
   * pela prévia do cartão contra a escala (PS-8) — a falta só no dia que a Secullum respondeu ("não li" não é falta). Com
   * `colaboradorId`, o dia a dia da pessoa (as batidas do cartão no fuso da loja e as horas de cada dia).
   */
  async mes(user: QuemPede, unidade: string | null, query: any) {
    const q = soOsCampos(query, ['competencia', 'colaboradorId']);
    if (typeof q.competencia !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(q.competencia)) throw new BadRequestException('Informe o mês (AAAA-MM).');
    if (q.colaboradorId !== undefined && (typeof q.colaboradorId !== 'string' || !UUID.test(q.colaboradorId))) throw new BadRequestException('Colaborador inválido.');
    const comp = `${q.competencia}-01`;
    const ctx = await this.contexto(user.tenantId, unidade);
    const pessoas = await this.pessoasDoEscopo(user.tenantId, ctx, { incluirDesligados: true, soColaborador: q.colaboradorId });
    if (q.colaboradorId && !pessoas.length) {
      // Fora do escopo (outra loja, outra empresa) ou a loja sem o ponto oficial: o colaborador da empresa sem ponto oficial
      // devolve vazio; o que não é da empresa (ou não é da loja do gerente) é 404.
      const [c] = linhas(
        await this.db.execute(sql`
          select c.unidade_id::text as "unidadeId" from colaborador c
           where c.tenant_id = ${user.tenantId}::uuid and c.id = ${q.colaboradorId}::uuid and c.deleted_at is null`),
      );
      if (!c || (unidade && c.unidadeId !== unidade)) throw new NotFoundException('Colaborador não encontrado.');
    }
    const base = { competencia: q.competencia, estado: ctx.estado };
    if (!pessoas.length) return { ...base, pessoas: [] };
    const fim = fimDoMes(comp);
    const hojeMaior = ctx.lojas.map((l) => hojeEOntem(l.fuso, ctx.agora).hoje).sort().reverse()[0];
    const ateDia = fim < hojeMaior ? fim : hojeMaior;
    const ids = pessoas.map((p) => p.pessoa?.funcionarioId).filter(Boolean) as string[];
    const calculos = new Map(
      linhas(
        await this.db.execute(sql`
          select funcionario_id::text as id, colunas, linhas, totais, ate::text as ate, calculado_em as "calculadoEm"
            from secullum_calculo
           where tenant_id = ${user.tenantId}::uuid and banco_id = ${ctx.bancoId}::bigint and competencia = ${comp}::date
             and funcionario_id = any(${lista(ids, 'bigint')})`),
      ).map((c) => [c.id, c]),
    );
    const cartoes = linhas(
      await this.db.execute(sql`
        select funcionario_id::text as id, data::text as data, horas, mudou_em as "mudouEm"
          from secullum_cartao
         where tenant_id = ${user.tenantId}::uuid and banco_id = ${ctx.bancoId}::bigint and data between ${comp}::date and ${fim}::date
           and funcionario_id = any(${lista(ids, 'bigint')})`),
    );
    const docs = soDocs([...new Set(ctx.lojas.map((l) => l.empresaDocumento))]);
    const cobertos = new Set(
      linhas(
        await this.db.execute(sql`
          select empresa_documento as doc, data::text as data from secullum_cartao_lido
           where tenant_id = ${user.tenantId}::uuid and banco_id = ${ctx.bancoId}::bigint and data between ${comp}::date and ${fim}::date
             and empresa_documento = any(${lista(docs, 'text')})`),
      ).map((r) => `${r.doc}|${r.data}`),
    );
    const turnos: TurnoEscalado[] = ateDia >= comp ? await turnosEscalados(this.db, user.tenantId, ctx.lojas.map((l) => l.unidadeId), comp, ateDia) : [];
    const saida = pessoas.map((p) => {
      const base1 = { colaboradorId: p.colaboradorId, nome: p.nome, unidadeId: p.unidadeId };
      if (!p.cpf || !p.pessoa)
        return {
          ...base1,
          situacao: 'sem_ligacao' as const,
          horas: null,
          calculadoEm: null,
          atrasos: 0,
          faltas: 0,
          atrasoMin: 0,
          diasTrabalhados: 0,
          doCalculo: null,
          dias: undefined,
        };
      const calc = calculos.get(p.pessoa.funcionarioId);
      const colunas: string[] = Array.isArray(calc?.colunas) ? calc.colunas : [];
      const linhasCalc: Array<{ data: string; valores: string[] }> = Array.isArray(calc?.linhas) ? calc.linhas : [];
      let horas: HorasDoDia | null = null;
      if (calc) {
        if (Array.isArray(calc.totais) && calc.totais.length) horas = somarPorGrupo(colunas, calc.totais);
        else {
          horas = { normais: 0, noturnas: 0, extras: 0 };
          for (const l of linhasCalc) {
            const h = somarPorGrupo(colunas, l.valores);
            horas.normais += h.normais;
            horas.noturnas += h.noturnas;
            horas.extras += h.extras;
          }
        }
      }
      const doc = p.pessoa.doc ?? p.loja.empresaDocumento;
      const hoje = hojeEOntem(p.loja.fuso, ctx.agora).hoje;
      const meusCartoes = new Map(cartoes.filter((c) => c.id === p.pessoa.funcionarioId).map((c) => [c.data, c]));
      let atrasos = 0;
      let faltas = 0;
      let atrasoMin = 0;
      let diasTrabalhados = 0;
      // As outras colunas que a loja configurou no cálculo da Secullum (trabalhadas, atrasos, faltas): nulo = a coluna não existe
      // no cálculo desta loja (nunca um zero inventado).
      const daColuna = (qual: OutraColuna): number | null => {
        if (!calc) return null;
        if (Array.isArray(calc.totais) && calc.totais.length) return somarOutraColuna(colunas, calc.totais, qual);
        let soma: number | null = null;
        for (const l of linhasCalc) {
          const m = somarOutraColuna(colunas, Array.isArray(l?.valores) ? l.valores : [], qual);
          if (m !== null) soma = (soma ?? 0) + m;
        }
        return soma;
      };
      const doCalculo = calc ? { trabalhadas: daColuna('trabalhadas'), atrasos: daColuna('atrasos'), faltas: daColuna('faltas') } : null;
      const dias: any[] = [];
      for (let d = comp; d <= ateDia; d = somarDias(d, 1)) {
        const meu = turnos.filter((t) => t.colaboradorId === p.colaboradorId && t.data === d).sort((a, b) => a.inicio.localeCompare(b.inicio));
        const escala = meu.length ? { inicio: meu[0].inicio, fim: meu[meu.length - 1].fim } : null;
        const cartao = meusCartoes.get(d);
        const celulas = Array.isArray(cartao?.horas) ? cartao.horas : [];
        const horasDoCartao = celulas.map((c: any) => c.hora as string).filter((h: string) => minutosDe(h) !== null);
        const previa = previaDoDia(horasDoCartao, escala);
        const coberto = cobertos.has(`${doc}|${d}`);
        const situacao = cartao ? situacaoDasHoras(celulas) : coberto ? 'sem_batida' : 'nao_lido';
        const falta = !!escala && d < hoje && situacao === 'sem_batida';
        if (previa && previa.atrasoMin > 0) {
          atrasos++;
          atrasoMin += previa.atrasoMin;
        }
        if (falta) faltas++;
        if (horasDoCartao.length) diasTrabalhados++;
        if (q.colaboradorId) {
          const velho = calc && cartao?.mudouEm && new Date(calc.calculadoEm).getTime() < new Date(cartao.mudouEm).getTime();
          dias.push({
            data: d,
            escala,
            situacao,
            batidas: cartao ? batidasDoCartao(celulas, d, p.loja.fuso) : [],
            horas: calc && calc.ate >= d && !velho ? horasDoDia(colunas, linhasCalc, d) : null,
            previa,
            falta,
          });
        }
      }
      return {
        ...base1,
        situacao: 'ligado' as const,
        horas,
        calculadoEm: calc?.calculadoEm ?? null,
        atrasos,
        faltas,
        // Os minutos de atraso pela prévia (cartão × escala, tolerância de 5 min — PS-8) e os dias com batida no cartão tratado.
        atrasoMin,
        diasTrabalhados,
        // O que o cálculo da Secullum traz além das três somas, se a loja configurou a coluna (nulo = não tem).
        doCalculo,
        dias: q.colaboradorId ? dias : undefined,
      };
    });
    return { ...base, pessoas: saida };
  }

  /**
   * "Quem está ligado": cada pessoa do Regem com o CPF MASCARADO e a situação (casou, sem CPF no Regem, não está na Secullum) e
   * o PIS que falta só no relógio da Portaria 1510; e quem está na Secullum (das empresas das lojas em uso) e não no Regem.
   */
  async pessoas(user: QuemPede, unidade: string | null) {
    const ctx = await this.contexto(user.tenantId, unidade);
    const base = { estado: ctx.estado, listaLidaEm: ctx.lig?.pessoasEm ?? null };
    if (ctx.bancoId === null || !ctx.lojas.length) return { ...base, noRegem: [], soNaSecullum: [] };
    const doEscopo = await this.pessoasDoEscopo(user.tenantId, ctx);
    const noRegem = doEscopo.map((p) => ({
      colaboradorId: p.colaboradorId,
      nome: p.nome,
      unidadeId: p.unidadeId,
      cpf: cpfMascarado(p.cpf),
      situacao: !p.cpf ? 'sem_cpf' : p.pessoa ? 'casado' : 'nao_esta_na_secullum',
      naSecullum: p.pessoa ? { nome: p.pessoa.nome, admissao: p.pessoa.admissao, demissao: p.pessoa.demissao } : null,
      // Quando o CPF casou (a leitura das pessoas marca); nulo = ainda não conferido depois desta versão.
      casadoEm: p.pessoa?.casadoEm ?? null,
      semPis: !!p.pessoa && p.loja.tipoRelogio === 'rep_c_1510' && !p.pessoa.temPis,
    }));
    const docs = soDocs([...new Set(ctx.lojas.map((l) => l.empresaDocumento))]);
    const nomeDaEmpresa = new Map(ctx.lojas.map((l) => [l.empresaDocumento, l.empresaNome]));
    // Quem está na Secullum e não tem colaborador com o mesmo CPF na EMPRESA inteira (o de outra loja não é "só na Secullum").
    const soNaSecullum = linhas(
      await this.db.execute(sql`
        select p.nome, p.cpf, p.empresa_documento as doc, p.admissao::text as admissao, p.demissao::text as demissao
          from secullum_pessoa p
         where p.tenant_id = ${user.tenantId}::uuid and p.banco_id = ${ctx.bancoId}::bigint
           and p.empresa_documento = any(${lista(docs, 'text')})
           and (p.cpf is null or not exists (
                 select 1 from colaborador_dados_pessoais dp
                   join colaborador c on c.id = dp.colaborador_id and c.tenant_id = dp.tenant_id and c.deleted_at is null
                  where dp.tenant_id = p.tenant_id and dp.cpf = p.cpf))
         order by p.nome, p.funcionario_id`),
    ).map((p) => ({ nome: p.nome, cpf: cpfMascarado(p.cpf), empresaNome: nomeDaEmpresa.get(p.doc) ?? null, admissao: p.admissao, demissao: p.demissao }));
    return { ...base, noRegem, soNaSecullum };
  }

  /** Quantas marcações do terminal foram recusadas (PS-4) nos últimos 30 dias, na loja em uso (sem a tabela = 0). */
  private async contarNaoGravadas(tenantId: string, unidade: string | null): Promise<number> {
    try {
      const [r] = linhas(
        await this.db.execute(sql`
          select count(*)::int as n from ponto_marcacao_recusada
           where tenant_id = ${tenantId}::uuid and marcado_em > now() - interval '30 days'
             ${unidade ? sql`and unidade_id = ${unidade}::uuid` : sql``}`),
      );
      return Number(r?.n ?? 0);
    } catch (e: any) {
      if (semTabela(e)) return 0;
      throw e;
    }
  }

  /**
   * PS-4 · "N marcações do terminal não foram gravadas" (Gerenciamento de ponto): as marcações do terminal do Regem feitas SEM
   * INTERNET depois de a loja passar a bater o ponto na Secullum, recusadas quando chegaram (30 dias, as 100 mais novas), com o
   * dia no fuso da loja e as batidas da Secullum da pessoa nesse dia ("na Secullum, a entrada dele é às 10:12"; nulo = sem a
   * leitura, ou a pessoa sem CPF ou fora da Secullum). O CPF nunca sai. O gerente só a loja dele (`@UnidadeAtual()`).
   */
  async marcacoesNaoGravadas(user: QuemPede, unidade: string | null) {
    let itens: any[];
    try {
      itens = linhas(
        await this.db.execute(sql`
          select r.id::text as id, r.colaborador_id::text as "colaboradorId", c.nome, r.unidade_id::text as "unidadeId",
                 u.nome as loja, u.timezone as fuso, r.tipo, r.marcado_em as "marcadoEm", r.periodo_de as desde, r.origem,
                 r.recusada_em as "recusadaEm"
            from ponto_marcacao_recusada r
            left join colaborador c on c.id = r.colaborador_id and c.tenant_id = r.tenant_id
            left join unidade u on u.id = r.unidade_id and u.tenant_id = r.tenant_id
           where r.tenant_id = ${user.tenantId}::uuid and r.marcado_em > now() - interval '30 days'
             ${unidade ? sql`and r.unidade_id = ${unidade}::uuid` : sql``}
           order by r.marcado_em desc, r.id
           limit 101`),
      );
    } catch (e: any) {
      if (!semTabela(e)) throw e;
      itens = [];
    }
    const maisDeCem = itens.length > 100;
    itens = itens.slice(0, 100);
    const diaDe = (x: any) => new Date(x.marcadoEm).toLocaleDateString('en-CA', { timeZone: fusoDe(x.fuso) });
    const ctx = await this.contexto(user.tenantId, null);
    // As batidas da Secullum de cada pessoa no dia: o CPF do Regem → a pessoa da Secullum (o banco ligado) → as batidas.
    const batidasDe = new Map<string, string[]>();
    const pessoasLidas = new Set<string>();
    if (ctx.bancoId !== null && itens.length) {
      const colabs = soUuids([...new Set(itens.map((x) => x.colaboradorId).filter(Boolean))]);
      const cpfDe = new Map(
        linhas(
          await this.db.execute(sql`
            select colaborador_id::text as id, cpf from colaborador_dados_pessoais
             where tenant_id = ${user.tenantId}::uuid and colaborador_id = any(${lista(colabs, 'uuid')}) and cpf is not null`),
        ).map((l) => [String(l.id), String(l.cpf)]),
      );
      const cpfs = soDigitos([...new Set(cpfDe.values())]);
      const funcDe = new Map<string, string>();
      for (const p of cpfs.length
        ? linhas(
            await this.db.execute(sql`
              select funcionario_id::text as f, cpf from secullum_pessoa
               where tenant_id = ${user.tenantId}::uuid and banco_id = ${ctx.bancoId}::bigint and cpf = any(${lista(cpfs, 'text')})
               order by demissao nulls first, admissao desc nulls last, funcionario_id desc`),
          )
        : [])
        if (!funcDe.has(String(p.cpf))) funcDe.set(String(p.cpf), String(p.f));
      const dias = [...new Set(itens.map(diaDe))].sort();
      const funcs = [...new Set(funcDe.values())];
      const marcas = funcs.length
        ? linhas(
            await this.db.execute(sql`
              select funcionario_id::text as f, cpf, data::text as data, hora from secullum_marcacao
               where tenant_id = ${user.tenantId}::uuid and banco_id = ${ctx.bancoId}::bigint
                 and data between ${dias[0]}::date and ${dias[dias.length - 1]}::date
                 and (funcionario_id = any(${lista(funcs, 'bigint')}) or cpf = any(${lista(cpfs, 'text')}))
               order by data, hora, fonte_id`),
          )
        : [];
      for (const [colab, cpf] of cpfDe) {
        const f = funcDe.get(cpf);
        if (!f) continue;
        pessoasLidas.add(colab);
        for (const m of marcas)
          if (m.f === f || m.cpf === cpf) {
            const k = `${colab}|${m.data}`;
            batidasDe.set(k, [...new Set([...(batidasDe.get(k) ?? []), String(m.hora)])].sort());
          }
      }
    }
    return {
      total: itens.length,
      maisDeCem,
      itens: itens.map((x) => {
        const dia = diaDe(x);
        return {
          id: x.id,
          colaboradorId: x.colaboradorId,
          nome: x.nome ?? null,
          unidadeId: x.unidadeId,
          loja: x.loja ?? null,
          tipo: x.tipo,
          origem: x.origem ?? null,
          marcadoEm: x.marcadoEm,
          dia,
          desde: x.desde,
          recusadaEm: x.recusadaEm,
          // As batidas da Secullum da pessoa no dia (HH:MM); nulo = a Secullum não ligada, ou a pessoa sem CPF ou fora dela.
          batidasNaSecullum: pessoasLidas.has(String(x.colaboradorId)) ? (batidasDe.get(`${x.colaboradorId}|${dia}`) ?? []) : null,
        };
      }),
    };
  }
}
