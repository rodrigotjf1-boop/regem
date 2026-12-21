import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { isDeepStrictEqual } from 'node:util';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { somarDias } from '../../common/data';
import { dataDaLoja } from '../../common/data-da-loja';
import { conferirDias, ehDia, type DiaDeTrabalho, type Violacao } from '../../common/regras-escala';
import {
  comOsFatos,
  conferirRegrasDaLoja,
  forcaDoTipo,
  lerRegraDaLoja,
  MAX_DIAS_DA_CONFERENCIA,
  MAX_LETRAS_DA_FRASE,
  MAX_REGRAS_POR_LOJA,
  NOMES_DOS_TIPOS,
  ORIGENS_DA_REGRA,
  REGRAS_DA_LEI,
  resumoDaRegra,
  SITUACOES_DA_REGRA,
  TIPOS_DE_REGRA_DA_LOJA,
  type DiaNaConferencia,
  type ForcaDaRegra,
  type IdsDaLoja,
  type NomesDaLoja,
  type ParamsDaRegra,
  type RegraNaConferencia,
  type TipoDeRegraDaLoja,
} from '../../common/regras-da-loja';
import { MAX_REGRAS_DE_UMA_VEZ, mesmaRegra } from '../../common/conversa-da-escala';
import { AuditoriaService } from '../auditoria/auditoria.service';
import type { AuthUser } from '../../auth/auth-user';
import { pode } from '../../auth/permissoes';

/* eslint-disable @typescript-eslint/no-explicit-any */

const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];

// A versão lida de uma regra: o `updated_at` em microssegundos, em texto (a versão viaja como o banco a guarda — LIC-831).
const VERSAO = sql.raw(`((extract(epoch from r.updated_at) * 1000000)::bigint)::text`);

export type CorpoDaRegra = {
  tipo?: unknown;
  params?: unknown;
  forca?: unknown;
  valeDe?: unknown;
  valeAte?: unknown;
  frase?: unknown;
  origem?: unknown;
  situacao?: unknown;
  versao?: unknown;
  /** Só no criar: a loja que a tela mostrou (o seletor de loja é um só para todas as abas — ERR-1018). */
  lojaId?: unknown;
};

/** A linha da tabela no formato da conferência e da montagem. */
export function paraAConferencia(r: any): RegraNaConferencia {
  return {
    id: String(r.id),
    tipo: r.tipo,
    params: r.params ?? {},
    forca: r.forca,
    valeDe: r.vale_de ?? null,
    valeAte: r.vale_ate ?? null,
    situacao: r.situacao,
  };
}

const CAMPOS_DO_CORPO = new Set(['tipo', 'params', 'forca', 'valeDe', 'valeAte', 'frase', 'origem', 'situacao', 'versao']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function recusar(motivo: string, code = 'REGRA_INVALIDA'): never {
  throw new BadRequestException({ message: motivo, code });
}

/**
 * As regras da escala de cada loja e a conferência do período (fase E1 de `docs/plano-escala-pela-conversa.md`). Só nuvem: a
 * tabela `escala_regra_loja` (mig 604) não desce à loja, e a conferência lê os dias de cada pessoa em TODAS as lojas da empresa
 * (as folgas e as horas são do contrato, não da loja).
 */
@Injectable()
export class EscalaRegrasDaLojaService {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDB,
    private readonly auditoria: AuditoriaService,
  ) {}

  /**
   * A loja das regras: a escolhida no topo (conferida na empresa); numa empresa de uma loja só, ela; numa de várias sem loja
   * escolhida, 400 com o motivo — as regras são de UMA loja (V86).
   */
  async lojaDasRegras(tenantId: string, unidadeId: string | null | undefined): Promise<{ id: string; nome: string }> {
    if (unidadeId) {
      const r = linhas(
        await this.db.execute(
          sql`select id, nome from unidade where id = ${unidadeId} and tenant_id = ${tenantId} and deleted_at is null`,
        ),
      );
      if (!r[0]) throw new NotFoundException({ message: 'Loja não encontrada.', code: 'LOJA_NAO_ENCONTRADA' });
      return { id: String(r[0].id), nome: String(r[0].nome) };
    }
    const r = linhas(
      await this.db.execute(
        sql`select id, nome from unidade where tenant_id = ${tenantId} and deleted_at is null order by nome, id limit 2`,
      ),
    );
    if (r.length === 1) return { id: String(r[0].id), nome: String(r[0].nome) };
    if (!r.length) recusar('A empresa ainda não tem loja cadastrada.', 'SEM_LOJA');
    throw new BadRequestException({
      message: 'Escolha a loja no topo — cada loja tem as próprias regras da escala.',
      code: 'ESCOLHA_A_LOJA',
    });
  }

  /** As pessoas, as funções e os turnos que uma regra desta loja pode citar, com os nomes. `exec`: a conexão de quem chama. */
  async cadastroDaLoja(tenantId: string, lojaId: string, exec: any = this.db): Promise<{ ids: IdsDaLoja; nomes: NomesDaLoja }> {
    const consultas = [
      sql`
        select c.id, c.nome from colaborador c
         where c.tenant_id = ${tenantId} and c.deleted_at is null and c.desligado_em is null
           and (c.unidade_id = ${lojaId} or c.unidade_id is null
                or exists (select 1 from escala_alocacao a
                            where a.tenant_id = c.tenant_id and a.colaborador_id = c.id and a.unidade_id = ${lojaId}
                              and a.deleted_at is null))
         order by c.nome collate "C", c.id`,
      sql`
        select f.id, f.nome from funcao f
         where f.tenant_id = ${tenantId} and f.deleted_at is null
         order by f.nome collate "C", f.id`,
      sql`
        select t.id, t.nome, t.hora_inicio::text as hora_inicio, t.hora_fim::text as hora_fim from turno t
         where t.tenant_id = ${tenantId} and t.unidade_id = ${lojaId} and t.deleted_at is null
         order by t.hora_inicio, t.nome collate "C", t.id`,
    ];
    // Na transação de quem chama há uma conexão só: uma consulta de cada vez (V136).
    const [pessoas, funcoes, turnos] =
      exec === this.db
        ? await Promise.all(consultas.map((c) => exec.execute(c)))
        : [await exec.execute(consultas[0]), await exec.execute(consultas[1]), await exec.execute(consultas[2])];
    const nomes: NomesDaLoja = { pessoas: new Map(), funcoes: new Map(), turnos: new Map() };
    for (const p of linhas(pessoas)) nomes.pessoas.set(String(p.id), String(p.nome));
    for (const f of linhas(funcoes)) nomes.funcoes.set(String(f.id), String(f.nome));
    for (const t of linhas(turnos))
      nomes.turnos.set(String(t.id), {
        nome: String(t.nome),
        horaInicio: String(t.hora_inicio).slice(0, 5),
        horaFim: String(t.hora_fim).slice(0, 5),
      });
    return {
      ids: { pessoas: new Set(nomes.pessoas.keys()), funcoes: new Set(nomes.funcoes.keys()), turnos: new Set(nomes.turnos.keys()) },
      nomes,
    };
  }

  /**
   * O nome de quem uma regra cita e já não está no cadastro da loja (saiu, foi excluído): só para o texto — a pessoa continua fora
   * do que se pode escolher, e a regra que a cita não se dispara mais (ela não tem turno).
   */
  async nomearQuemSaiu(tenantId: string, regras: any[], nomes: NomesDaLoja, exec: any = this.db): Promise<void> {
    const citados = new Set<string>();
    for (const r of regras) {
      const p = (r.params ?? {}) as { pessoas?: unknown; colaboradorId?: unknown };
      if (Array.isArray(p.pessoas)) for (const x of p.pessoas) citados.add(String(x));
      if (typeof p.colaboradorId === 'string') citados.add(p.colaboradorId);
    }
    const faltam = [...citados].filter((id) => !nomes.pessoas.has(id) && UUID.test(id));
    if (!faltam.length) return;
    const lidos = linhas(
      await exec.execute(sql`
        select c.id, c.nome from colaborador c
         where c.tenant_id = ${tenantId} and c.id = any(${`{${faltam.join(',')}}`}::uuid[])`),
    );
    for (const c of lidos) nomes.pessoas.set(String(c.id), `${c.nome} (saiu)`);
  }

  /** As regras vivas da loja, da mais antiga para a mais nova. */
  async regrasVivas(tenantId: string, lojaId: string, exec: any = this.db): Promise<any[]> {
    return linhas(
      await exec.execute(sql`
        select r.id, r.tipo, r.params, r.forca, r.vale_de::text as vale_de, r.vale_ate::text as vale_ate, r.frase, r.origem,
               r.situacao, r.criado_por_nome, r.mudado_por_nome, r.criado_em, r.updated_at, ${VERSAO} as versao
          from escala_regra_loja r
         where r.tenant_id = ${tenantId} and r.unidade_id = ${lojaId} and r.deleted_at is null
         order by r.criado_em, r.id
         limit ${MAX_REGRAS_POR_LOJA + 50}`),
    );
  }

  /** Os dias especiais "fechada" da loja (ou da empresa inteira) dentro da faixa, dia a dia. */
  async diasFechados(tenantId: string, lojaId: string, de: string, ate: string, exec: any = this.db): Promise<Set<string>> {
    const fech = linhas(
      await exec.execute(sql`
        select h.data::text as data, coalesce(h.data_fim, h.data)::text as data_fim
          from horario_especial h
         where h.tenant_id = ${tenantId} and h.deleted_at is null and h.funcionamento = 'fechada' and h.conjunto = 'todos'
           and (h.unidade_id = ${lojaId} or h.unidade_id is null)
           and h.data <= ${ate}::date and coalesce(h.data_fim, h.data) >= ${de}::date`),
    );
    const fechados = new Set<string>();
    for (const f of fech) {
      let d = String(f.data) < de ? de : String(f.data);
      const fim = String(f.data_fim) > ate ? ate : String(f.data_fim);
      for (let i = 0; i < 200 && d <= fim; i++, d = somarDias(d, 1)) fechados.add(d);
    }
    return fechados;
  }

  /**
   * As férias do calendário da Escala (o "dia especial" de uma pessoa) que tocam a faixa, como o fato "de férias": a conferência e a
   * montagem tratam igual as férias lançadas ali e as ditas numa regra. O id começa com `ferias:` (não é uma regra da loja).
   */
  async feriasDoCalendario(tenantId: string, de: string, ate: string, exec: any = this.db): Promise<RegraNaConferencia[]> {
    const r = linhas(
      await exec.execute(sql`
        select d.id::text as id, d.colaborador_id::text as colaborador_id, d.data::text as data, coalesce(d.data_fim, d.data)::text as data_fim
          from dia_especial d
         where d.tenant_id = ${tenantId} and d.deleted_at is null and d.tipo = 'ferias' and d.colaborador_id is not null
           and d.data <= ${ate}::date and coalesce(d.data_fim, d.data) >= ${de}::date
         order by d.data, d.id`),
    );
    return r.map((f) => ({
      id: `ferias:${f.id}`,
      tipo: 'fato' as const,
      params: { colaboradorId: String(f.colaborador_id), de: String(f.data), ate: f.data_fim === f.data ? null : String(f.data_fim), oQue: 'ferias' as const },
      forca: 'obrigatoria' as const,
      valeDe: null,
      valeAte: null,
      situacao: 'valendo' as const,
    }));
  }

  private paraATela(r: any, nomes: NomesDaLoja) {
    const tipo = String(r.tipo) as TipoDeRegraDaLoja;
    const conhecido = (TIPOS_DE_REGRA_DA_LOJA as readonly string[]).includes(tipo);
    return {
      id: String(r.id),
      tipo,
      nomeDoTipo: conhecido ? NOMES_DOS_TIPOS[tipo] : tipo,
      params: r.params ?? {},
      // O resumo de um tipo desta versão; o de uma versão mais nova (que esta não conhece) fica só com a frase.
      resumo: conhecido ? resumoDaRegra(tipo, r.params ?? {}, nomes) : null,
      forca: String(r.forca),
      valeDe: r.vale_de ?? null,
      valeAte: r.vale_ate ?? null,
      frase: r.frase ?? null,
      origem: String(r.origem),
      situacao: String(r.situacao),
      criadoPorNome: r.criado_por_nome ?? null,
      mudadoPorNome: r.mudado_por_nome ?? null,
      criadoEm: r.criado_em,
      mudadoEm: r.updated_at,
      versao: String(r.versao),
    };
  }

  /** Regras da escala › a lista da loja, com o que a gaveta precisa para escolher (pessoas, funções, turnos) e as da lei. */
  async listar(tenantId: string, unidadeId: string | null | undefined) {
    const loja = await this.lojaDasRegras(tenantId, unidadeId);
    const [{ ids, nomes }, regras] = await Promise.all([this.cadastroDaLoja(tenantId, loja.id), this.regrasVivas(tenantId, loja.id)]);
    await this.nomearQuemSaiu(tenantId, regras, nomes);
    return {
      loja,
      regras: regras.map((r) => this.paraATela(r, nomes)),
      lei: REGRAS_DA_LEI,
      // `forcaFixa`: o tipo em que não se escolhe (o dia fechado e o fato valem sempre; a preferência é sempre preferência).
      tipos: TIPOS_DE_REGRA_DA_LOJA.map((t) => ({
        tipo: t,
        nome: NOMES_DOS_TIPOS[t],
        forca: forcaDoTipo(t, 'obrigatoria'),
        forcaFixa: forcaDoTipo(t, 'obrigatoria') === forcaDoTipo(t, 'preferencia'),
      })),
      limite: MAX_REGRAS_POR_LOJA,
      opcoes: {
        pessoas: [...nomes.pessoas].filter(([id]) => ids.pessoas.has(id)).map(([id, nome]) => ({ id, nome })),
        funcoes: [...nomes.funcoes].map(([id, nome]) => ({ id, nome })),
        turnos: [...nomes.turnos].map(([id, t]) => ({ id, ...t })),
      },
    };
  }

  /** O corpo de criar e de mudar, campo a campo (V158): o que não é desta rota, 400 antes de gravar. */
  private lerCorpo(
    corpo: CorpoDaRegra,
    ids: IdsDaLoja,
    antes?: { tipo: TipoDeRegraDaLoja; params: ParamsDaRegra; forca: string; valeDe: string | null; valeAte: string | null; frase: string | null; situacao: string },
  ) {
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) recusar('Mande os campos da regra.');
    const sobra = Object.keys(corpo).filter((k) => !CAMPOS_DO_CORPO.has(k));
    if (sobra.length) recusar(`Campo que esta rota não tem: ${sobra.join(', ')}.`);

    const tipo = (corpo.tipo === undefined && antes ? antes.tipo : corpo.tipo) as unknown;
    if (antes && tipo !== antes.tipo) recusar('O tipo da regra não muda — exclua esta e crie outra.');
    // Sem os campos no corpo (pausar, mudar a data), os gravados ficam como estão — também os que citam quem já saiu da loja.
    const lida = corpo.params === undefined && antes ? { ok: true as const, params: antes.params } : lerRegraDaLoja(tipo, corpo.params, ids);
    if (!lida.ok) recusar(lida.motivo);
    const t = tipo as TipoDeRegraDaLoja;

    const forcaPedida = corpo.forca === undefined ? (antes?.forca ?? 'obrigatoria') : corpo.forca;
    if (forcaPedida !== 'obrigatoria' && forcaPedida !== 'preferencia') recusar('A força da regra é "obrigatória" ou "preferência".');
    const forca = forcaDoTipo(t, forcaPedida as ForcaDaRegra);

    const data = (v: unknown, ant: string | null | undefined, nome: string): string | null => {
      if (v === undefined) return ant ?? null;
      if (v === null || v === '') return null;
      if (!ehDia(v) || v < '2020-01-01' || v > '2099-12-31') recusar(`${nome}: escolha uma data.`);
      return v;
    };
    const valeDe = data(corpo.valeDe, antes?.valeDe, 'Vale a partir de');
    const valeAte = data(corpo.valeAte, antes?.valeAte, 'Vale até');
    if (valeDe && valeAte && valeAte < valeDe) recusar('O fim de "vale até" vem antes do começo.');

    let frase: string | null = antes?.frase ?? null;
    if (corpo.frase !== undefined) {
      if (corpo.frase === null || corpo.frase === '') frase = null;
      else if (typeof corpo.frase !== 'string') recusar('A frase da regra é um texto.');
      else {
        const f = corpo.frase.replace(/\s+/g, ' ').trim();
        if (f.length > MAX_LETRAS_DA_FRASE) recusar(`A frase da regra vai até ${MAX_LETRAS_DA_FRASE} letras.`);
        frase = f || null;
      }
    }

    const situacao = corpo.situacao === undefined ? (antes?.situacao ?? 'valendo') : corpo.situacao;
    if (!(SITUACOES_DA_REGRA as readonly unknown[]).includes(situacao)) recusar('A regra fica "valendo" ou "pausada".');

    let origem: string | null = null;
    if (corpo.origem !== undefined) {
      if (antes) recusar('A origem da regra não muda.');
      if (!(ORIGENS_DA_REGRA as readonly unknown[]).includes(corpo.origem)) recusar('Origem da regra desconhecida.');
      origem = String(corpo.origem);
    }
    return { tipo: t, params: lida.params, forca, valeDe, valeAte, frase, situacao: String(situacao), origem: origem ?? 'formulario' };
  }

  /** ＋ Nova regra. O teto de regras por loja se confere na mesma vez que grava, com a loja travada (V98). */
  async criar(user: AuthUser, unidadeId: string | null | undefined, corpo: CorpoDaRegra) {
    const tenantId = user.tenantId;
    const loja = await this.lojaDasRegras(tenantId, unidadeId);
    if (corpo && typeof corpo === 'object' && 'versao' in corpo) recusar('Campo que esta rota não tem: versao.');
    const { lojaId, ...campos } = (corpo ?? {}) as CorpoDaRegra;
    if (lojaId !== undefined && lojaId !== loja.id)
      throw new ConflictException({
        message: `A loja escolhida mudou para ${loja.nome} em outra aba. Abra as regras de novo antes de salvar.`,
        code: 'LOJA_MUDOU',
      });
    const { ids, nomes } = await this.cadastroDaLoja(tenantId, loja.id);
    const r = this.lerCorpo(campos, ids);
    const criada = await this.db.transaction(async (tx: any) => {
      await this.reservarVagas(tx, tenantId, loja.id, 1);
      return this.inserir(tx, user, loja.id, r);
    });
    return this.umaRegra(tenantId, loja.id, criada, nomes);
  }

  /** Trava as regras da loja e confere o teto na mesma vez que grava (V98). Devolve quantas ela já tem. */
  private async reservarVagas(tx: any, tenantId: string, lojaId: string, novas: number): Promise<void> {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`escala_regra_loja|${tenantId}|${lojaId}`}, 0))`);
    const n = linhas(
      await tx.execute(sql`
        select count(*)::int as n from escala_regra_loja
         where tenant_id = ${tenantId} and unidade_id = ${lojaId} and deleted_at is null`),
    )[0];
    if (Number(n?.n ?? 0) + novas > MAX_REGRAS_POR_LOJA)
      throw new ConflictException({
        message: `Esta loja já tem ${Number(n?.n ?? 0)} regras, e o limite é ${MAX_REGRAS_POR_LOJA}. Exclua as que não valem mais antes de criar outra.`,
        code: 'LIMITE_DE_REGRAS',
      });
  }

  /** A gravação de uma regra já conferida, com a auditoria, na transação de quem chama. */
  private async inserir(tx: any, user: AuthUser, lojaId: string, r: ReturnType<EscalaRegrasDaLojaService['lerCorpo']>): Promise<string> {
    const ins = linhas(
      await tx.execute(sql`
        insert into escala_regra_loja
          (tenant_id, unidade_id, tipo, params, forca, vale_de, vale_ate, frase, origem, situacao,
           criado_por, criado_por_nome, mudado_por, mudado_por_nome)
        values (${user.tenantId}, ${lojaId}, ${r.tipo}, ${JSON.stringify(r.params)}::jsonb, ${r.forca}, ${r.valeDe}::date,
                ${r.valeAte}::date, ${r.frase}, ${r.origem}, ${r.situacao}, ${user.colaboradorId ?? null}, ${user.nome ?? null},
                ${user.colaboradorId ?? null}, ${user.nome ?? null})
        returning id`),
    )[0];
    await this.auditoria.registrarNaTransacao(tx, {
      tenantId: user.tenantId,
      atorId: user.colaboradorId,
      atorPerfil: user.categoria,
      tipo: 'escala',
      acao: 'criou_regra_da_loja',
      unidadeId: lojaId,
      entidadeTipo: 'escala_regra_loja',
      entidadeId: String(ins.id),
      detalhe: { tipo: r.tipo, forca: r.forca, situacao: r.situacao, origem: r.origem, valeDe: r.valeDe, valeAte: r.valeAte },
    });
    return String(ins.id);
  }

  /**
   * O "Está certo" da conversa (fase E4): as regras conferidas nos cartões e as que deixam de valer, de uma vez — ou tudo, ou nada.
   * A regra igual a uma que já vale não entra de novo: repetir o toque (a resposta se perdeu) não duplica (V149). Deixar de valer é
   * pausar, com a versão que a conversa leu (V141): nada é apagado. `peloMister`: o "Autorizar" da conversa do WhatsApp (fase
   * E5) — só o serviço dele passa isto; pela rota, a origem é sempre a da tela.
   */
  async guardarConjunto(user: AuthUser, unidadeId: string | null | undefined, corpo: unknown, peloMister = false) {
    const tenantId = user.tenantId;
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) recusar('Mande as regras.');
    const sobra = Object.keys(corpo).filter((k) => !['lojaId', 'regras', 'pausar'].includes(k));
    if (sobra.length) recusar(`Campo que esta rota não tem: ${sobra.join(', ')}.`);
    const { lojaId, regras = [], pausar = [] } = corpo as { lojaId?: unknown; regras?: unknown; pausar?: unknown };
    if (!Array.isArray(regras) || !Array.isArray(pausar)) recusar('Mande as regras numa lista.');
    if (!regras.length && !pausar.length) recusar('Nenhuma regra para guardar.');
    if (regras.length > MAX_REGRAS_DE_UMA_VEZ || pausar.length > MAX_REGRAS_DE_UMA_VEZ) recusar(`Guarde até ${MAX_REGRAS_DE_UMA_VEZ} regras de cada vez.`);
    // Pausar é mudar uma regra: a mesma permissão do PATCH (a rota só exige a de criar).
    if (pausar.length && user.categoria !== 'presidente' && !pode(user.permissoes, 'escalas', 'editar'))
      throw new ForbiddenException('Seu perfil de acesso cria regras, mas não muda as que já valem.');
    const loja = await this.lojaDasRegras(tenantId, unidadeId);
    if (lojaId !== loja.id)
      throw new ConflictException({
        message: `A loja escolhida mudou para ${loja.nome} em outra aba. Abra as regras de novo antes de salvar.`,
        code: 'LOJA_MUDOU',
      });
    const saem = pausar.map((x: any) => {
      if (!x || typeof x !== 'object' || Object.keys(x).some((k) => k !== 'id' && k !== 'versao')) recusar('Mande a regra e a versão dela.');
      return { id: this.exigirId(x.id), versao: this.exigirVersao(x) };
    });
    const { ids, nomes } = await this.cadastroDaLoja(tenantId, loja.id);
    const novas = regras.map((x: any) => {
      if (!x || typeof x !== 'object' || Array.isArray(x) || 'versao' in x || 'situacao' in x) recusar('Regra inválida na lista.');
      if (x.origem !== 'conversa' && x.origem !== 'sugestao') recusar('Estas regras vêm da conversa.');
      return this.lerCorpo(peloMister ? { ...x, origem: 'mister' } : x, ids);
    });
    const feito = await this.db.transaction(async (tx: any) => {
      await this.reservarVagas(tx, tenantId, loja.id, 0);
      const vivas = await this.regrasVivas(tenantId, loja.id, tx);
      const porId = new Map(vivas.map((r) => [String(r.id), r]));
      const pausadas: string[] = [];
      for (const s of saem) {
        const atual = porId.get(s.id);
        // Já pausada (a repetição do mesmo toque) ou já excluída: não vale mais, que é o que se pediu.
        if (!atual || atual.situacao !== 'valendo') continue;
        if (String(atual.versao) !== s.versao)
          throw new ConflictException({
            message: 'Outra pessoa mudou uma destas regras durante a conversa. Confira como ela está agora e peça de novo.',
            code: 'REGRA_MUDOU',
          });
        await tx.execute(sql`
          update escala_regra_loja
             set situacao = 'pausada', mudado_por = ${user.colaboradorId ?? null}, mudado_por_nome = ${user.nome ?? null}, updated_at = clock_timestamp()
           where id = ${s.id} and tenant_id = ${tenantId}`);
        await this.auditoria.registrarNaTransacao(tx, {
          tenantId,
          atorId: user.colaboradorId,
          atorPerfil: user.categoria,
          tipo: 'escala',
          acao: 'pausou_regra_da_loja',
          unidadeId: loja.id,
          entidadeTipo: 'escala_regra_loja',
          entidadeId: s.id,
          detalhe: { tipo: atual.tipo, antes: { situacao: 'valendo' }, depois: { situacao: 'pausada' }, pelaConversa: true },
        });
        pausadas.push(s.id);
      }
      const valendo = vivas
        .filter((r) => r.situacao === 'valendo' && !pausadas.includes(String(r.id)))
        .map((r) => ({ tipo: String(r.tipo), params: r.params, forca: String(r.forca), valeDe: r.vale_de ?? null, valeAte: r.vale_ate ?? null }));
      const entram: typeof novas = [];
      for (const n of novas) if (![...valendo, ...entram].some((v) => mesmaRegra(v, n))) entram.push(n);
      if (entram.length) await this.reservarVagas(tx, tenantId, loja.id, entram.length);
      let criadas = 0;
      for (const n of entram) {
        await this.inserir(tx, user, loja.id, n);
        criadas++;
      }
      return { criadas, jaValiam: novas.length - criadas, pausadas: pausadas.length };
    });
    return { loja, ...feito };
  }

  private async umaRegra(tenantId: string, lojaId: string, id: string, nomes: NomesDaLoja) {
    const r = linhas(
      await this.db.execute(sql`
        select r.id, r.tipo, r.params, r.forca, r.vale_de::text as vale_de, r.vale_ate::text as vale_ate, r.frase, r.origem,
               r.situacao, r.criado_por_nome, r.mudado_por_nome, r.criado_em, r.updated_at, ${VERSAO} as versao
          from escala_regra_loja r
         where r.id = ${id} and r.tenant_id = ${tenantId} and r.unidade_id = ${lojaId} and r.deleted_at is null`),
    )[0];
    if (!r) throw new NotFoundException({ message: 'Regra não encontrada.', code: 'REGRA_NAO_ENCONTRADA' });
    return this.paraATela(r, nomes);
  }

  private exigirId(id: string): string {
    if (!UUID.test(String(id ?? '')))
      throw new NotFoundException({ message: 'Regra não encontrada.', code: 'REGRA_NAO_ENCONTRADA' });
    return id.toLowerCase();
  }

  private exigirVersao(corpo: { versao?: unknown } | undefined): string {
    const v = corpo?.versao;
    if (typeof v !== 'string' || !/^\d{1,20}$/.test(v)) recusar('Mande a versão da regra que a tela mostrou.', 'SEM_VERSAO');
    return v;
  }

  /** Mudar uma regra: só a versão que a tela mostrou; outra pessoa mudou no meio → 409 com a regra de agora (V141). */
  async mudar(user: AuthUser, unidadeId: string | null | undefined, idBruto: string, corpo: CorpoDaRegra) {
    const tenantId = user.tenantId;
    const id = this.exigirId(idBruto);
    const loja = await this.lojaDasRegras(tenantId, unidadeId);
    const versao = this.exigirVersao(corpo);
    const { ids, nomes } = await this.cadastroDaLoja(tenantId, loja.id);
    return this.db.transaction(async (tx: any) => {
      const atual = linhas(
        await tx.execute(sql`
          select r.id, r.tipo, r.params, r.forca, r.vale_de::text as vale_de, r.vale_ate::text as vale_ate, r.frase, r.origem,
                 r.situacao, r.criado_por_nome, r.mudado_por_nome, r.criado_em, r.updated_at, ${VERSAO} as versao
            from escala_regra_loja r
           where r.id = ${id} and r.tenant_id = ${tenantId} and r.unidade_id = ${loja.id} and r.deleted_at is null
           for update`),
      )[0];
      if (!atual) throw new NotFoundException({ message: 'Regra não encontrada.', code: 'REGRA_NAO_ENCONTRADA' });
      await this.nomearQuemSaiu(tenantId, [atual, { params: corpo.params }], nomes, tx);
      if (String(atual.versao) !== versao)
        throw new ConflictException({
          message: 'Outra pessoa mudou esta regra enquanto você editava. Confira como ela está agora.',
          code: 'REGRA_MUDOU',
          atual: this.paraATela(atual, nomes),
        });
      if (!(TIPOS_DE_REGRA_DA_LOJA as readonly string[]).includes(String(atual.tipo)))
        recusar('Esta regra é de uma versão mais nova do Regem e não muda por aqui.');
      const r = this.lerCorpo(corpo, ids, {
        tipo: atual.tipo,
        params: atual.params,
        forca: atual.forca,
        valeDe: atual.vale_de,
        valeAte: atual.vale_ate,
        frase: atual.frase,
        situacao: atual.situacao,
      });
      await tx.execute(sql`
        update escala_regra_loja
           set params = ${JSON.stringify(r.params)}::jsonb, forca = ${r.forca}, vale_de = ${r.valeDe}::date,
               vale_ate = ${r.valeAte}::date, frase = ${r.frase}, situacao = ${r.situacao},
               mudado_por = ${user.colaboradorId ?? null}, mudado_por_nome = ${user.nome ?? null}, updated_at = clock_timestamp()
         where id = ${id} and tenant_id = ${tenantId}`);
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'escala',
        acao: atual.situacao !== r.situacao ? (r.situacao === 'pausada' ? 'pausou_regra_da_loja' : 'retomou_regra_da_loja') : 'mudou_regra_da_loja',
        unidadeId: loja.id,
        entidadeTipo: 'escala_regra_loja',
        entidadeId: id,
        detalhe: {
          tipo: r.tipo,
          antes: { forca: atual.forca, situacao: atual.situacao, valeDe: atual.vale_de, valeAte: atual.vale_ate },
          depois: { forca: r.forca, situacao: r.situacao, valeDe: r.valeDe, valeAte: r.valeAte },
          // O jsonb devolve as chaves noutra ordem: compara o conteúdo, não o texto.
          mudouOsCampos: !isDeepStrictEqual(atual.params ?? {}, r.params),
        },
      });
      const nova = linhas(
        await tx.execute(sql`
          select r.id, r.tipo, r.params, r.forca, r.vale_de::text as vale_de, r.vale_ate::text as vale_ate, r.frase, r.origem,
                 r.situacao, r.criado_por_nome, r.mudado_por_nome, r.criado_em, r.updated_at, ${VERSAO} as versao
            from escala_regra_loja r where r.id = ${id} and r.tenant_id = ${tenantId}`),
      )[0];
      return this.paraATela(nova, nomes);
    });
  }

  /** Excluir uma regra (fica no histórico; a conferência e a montagem deixam de usar). A versão vista, como no mudar. */
  async excluir(user: AuthUser, unidadeId: string | null | undefined, idBruto: string, versaoBruta: unknown) {
    const tenantId = user.tenantId;
    const id = this.exigirId(idBruto);
    const loja = await this.lojaDasRegras(tenantId, unidadeId);
    const versao = this.exigirVersao({ versao: versaoBruta });
    return this.db.transaction(async (tx: any) => {
      const atual = linhas(
        await tx.execute(sql`
          select r.id, r.tipo, r.situacao, ${VERSAO} as versao from escala_regra_loja r
           where r.id = ${id} and r.tenant_id = ${tenantId} and r.unidade_id = ${loja.id} and r.deleted_at is null
           for update`),
      )[0];
      if (!atual) throw new NotFoundException({ message: 'Regra não encontrada.', code: 'REGRA_NAO_ENCONTRADA' });
      if (String(atual.versao) !== versao)
        throw new ConflictException({
          message: 'Outra pessoa mudou esta regra enquanto você olhava. Confira como ela está agora antes de excluir.',
          code: 'REGRA_MUDOU',
        });
      await tx.execute(sql`
        update escala_regra_loja
           set deleted_at = clock_timestamp(), updated_at = clock_timestamp(), mudado_por = ${user.colaboradorId ?? null},
               mudado_por_nome = ${user.nome ?? null}
         where id = ${id} and tenant_id = ${tenantId}`);
      await this.auditoria.registrarNaTransacao(tx, {
        tenantId,
        atorId: user.colaboradorId,
        atorPerfil: user.categoria,
        tipo: 'escala',
        acao: 'excluiu_regra_da_loja',
        unidadeId: loja.id,
        entidadeTipo: 'escala_regra_loja',
        entidadeId: id,
        detalhe: { tipo: atual.tipo, situacao: atual.situacao },
      });
      return { ok: true, id };
    });
  }

  /**
   * Conferir o período [de, ate] da loja: a lei de cada pessoa escalada aqui (com os dias dela em todas as lojas) e as regras
   * da loja que valem. Não grava nada.
   */
  async conferir(tenantId: string, unidadeId: string | null | undefined, de: unknown, ate: unknown) {
    if (!ehDia(de) || !ehDia(ate)) recusar('Escolha o período: o primeiro e o último dia.', 'PERIODO_INVALIDO');
    if (ate < de) recusar('O último dia vem antes do primeiro.', 'PERIODO_INVALIDO');
    if (somarDias(de, MAX_DIAS_DA_CONFERENCIA - 1) < ate)
      recusar(`Confira até ${MAX_DIAS_DA_CONFERENCIA} dias de cada vez.`, 'PERIODO_LONGO');
    const loja = await this.lojaDasRegras(tenantId, unidadeId);
    const hoje = await dataDaLoja(this.db, tenantId, loja.id);
    // Em volta do período: seis domingos antes (o rodízio de até 6 semanas) e três semanas depois (a semana que fecha o período).
    const janelaDe = somarDias(de, -42);
    const janelaAte = somarDias(ate, 21);

    const [cadastro, regrasLidas, aloc, fechados, ferias] = await Promise.all([
      this.cadastroDaLoja(tenantId, loja.id),
      this.regrasVivas(tenantId, loja.id),
      // Os dias de quem tem turno NESTA loja no período — em todas as lojas da empresa, na janela inteira.
      this.db.execute(sql`
        with gente as (
          select distinct a.colaborador_id
            from escala_alocacao a
           where a.tenant_id = ${tenantId} and a.unidade_id = ${loja.id} and a.deleted_at is null
             and a.colaborador_id is not null and a.data between ${de}::date and ${ate}::date
        )
        select a.colaborador_id, a.data::text as data, (a.unidade_id = ${loja.id}) as da_loja, e.funcao_id, a.turno_id,
               coalesce(a.hora_inicio_override, t.hora_inicio)::text as hora_inicio,
               coalesce(a.hora_fim_override, t.hora_fim)::text as hora_fim,
               coalesce(a.pausa_inicio_override, t.pausa_inicio)::text as pausa_inicio,
               coalesce(a.pausa_fim_override, t.pausa_fim)::text as pausa_fim
          from escala_alocacao a
          join gente g on g.colaborador_id = a.colaborador_id
          left join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id
          left join etiqueta e on e.id = a.etiqueta_id and e.tenant_id = a.tenant_id
         where a.tenant_id = ${tenantId} and a.deleted_at is null
           and a.data between ${janelaDe}::date and ${janelaAte}::date
         order by a.colaborador_id, a.data, a.id`),
      this.diasFechados(tenantId, loja.id, janelaDe, janelaAte),
      this.feriasDoCalendario(tenantId, janelaDe, janelaAte),
    ]);

    await this.nomearQuemSaiu(tenantId, regrasLidas, cadastro.nomes);

    const naEscala: DiaNaConferencia[] = linhas(aloc)
      .filter((a) => a.hora_inicio && a.hora_fim)
      .map((a) => ({
        colaboradorId: String(a.colaborador_id),
        data: String(a.data),
        daLoja: a.da_loja === true,
        funcaoId: a.funcao_id ? String(a.funcao_id) : null,
        turnoId: a.turno_id ? String(a.turno_id) : null,
        horaInicio: String(a.hora_inicio),
        horaFim: String(a.hora_fim),
        pausaInicio: a.pausa_inicio ?? null,
        pausaFim: a.pausa_fim ?? null,
      }));

    // As pessoas do período: as do cadastro da loja e as que vêm de outra loja (o nome também).
    const pessoasDoPeriodo = [...new Set(naEscala.filter((d) => d.daLoja && d.data >= de && d.data <= ate).map((d) => d.colaboradorId))];
    const faltamNomes = pessoasDoPeriodo.filter((p) => !cadastro.nomes.pessoas.has(p));
    const [extras, sinais] = await Promise.all([
      faltamNomes.length
        ? this.db.execute(sql`
            select c.id, c.nome from colaborador c
             where c.tenant_id = ${tenantId} and c.id = any(${`{${faltamNomes.join(',')}}`}::uuid[])`)
        : Promise.resolve([]),
      pessoasDoPeriodo.length
        ? this.db.execute(sql`
            select c.id, c.jornada_tipo, coalesce(rt.domingo_quinzenal, false) as domingo_quinzenal,
                   coalesce(rt.menor_18, false) as menor_18, coalesce(rt.admissao_pendente, false) as admissao_pendente,
                   dp.sexo
              from colaborador c
              left join colaborador_regra_trabalho rt on rt.id = c.id and rt.tenant_id = c.tenant_id
              left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
             where c.tenant_id = ${tenantId} and c.id = any(${`{${pessoasDoPeriodo.join(',')}}`}::uuid[])`)
        : Promise.resolve([]),
    ]);
    for (const p of linhas(extras)) cadastro.nomes.pessoas.set(String(p.id), String(p.nome));
    const nomeDe = (id: string) => cadastro.nomes.pessoas.get(id) ?? 'Pessoa sem nome';

    // As regras da loja (só os tipos desta versão; a de uma versão mais nova fica de fora, contada).
    const conhecidas = regrasLidas.filter((r) => (TIPOS_DE_REGRA_DA_LOJA as readonly string[]).includes(String(r.tipo)));
    const regras: RegraNaConferencia[] = [...conhecidas.map(paraAConferencia), ...ferias];
    // O que já aconteceu vence a escala escrita ("a Rosa folgou ontem"): na lei e nas regras.
    const dias = comOsFatos(naEscala, regras, hoje);

    // A lei, pessoa a pessoa: os dias do período são os "novos" e os de fora (antes e depois) o contexto.
    const porPessoa = new Map<string, { novos: DiaDeTrabalho[]; outras: DiaDeTrabalho[] }>();
    for (const d of dias) {
      if (!pessoasDoPeriodo.includes(d.colaboradorId)) continue;
      const g = porPessoa.get(d.colaboradorId) ?? { novos: [], outras: [] };
      const dia: DiaDeTrabalho = {
        data: d.data,
        turno: { horaInicio: d.horaInicio, horaFim: d.horaFim, pausaInicio: d.pausaInicio, pausaFim: d.pausaFim },
      };
      (d.data >= de && d.data <= ate ? g.novos : g.outras).push(dia);
      porPessoa.set(d.colaboradorId, g);
    }
    const lei: { colaboradorId: string; nome: string; violacoes: Violacao[] }[] = [];
    const semSexo: { id: string; nome: string }[] = [];
    for (const s of linhas(sinais)) {
      const id = String(s.id);
      if (s.sexo !== 'M' && s.sexo !== 'F') semSexo.push({ id, nome: nomeDe(id) });
      const g = porPessoa.get(id);
      if (!g?.novos.length) continue;
      const v = conferirDias({
        jornadaTipo: s.jornada_tipo ?? null,
        novos: g.novos,
        outras: g.outras,
        de,
        ate,
        domingoQuinzenal: s.domingo_quinzenal === true,
        menor18: s.menor_18 === true,
        admissaoPendente: s.admissao_pendente === true,
      });
      if (v.length) lei.push({ colaboradorId: id, nome: nomeDe(id), violacoes: v });
    }
    lei.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.colaboradorId.localeCompare(b.colaboradorId));
    semSexo.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id.localeCompare(b.id));

    // As férias do calendário só aparecem quando alguém está na escala nelas (não são uma regra que a loja escreveu).
    const resultados = conferirRegrasDaLoja({ de, ate, janelaDe, janelaAte, dias, regras, nomes: cadastro.nomes, fechados, hoje }).filter(
      (x) => !x.regraId.startsWith('ferias:') || !x.cumprida,
    );
    const porId = new Map<string, { params?: any; frase?: string | null }>([
      ...ferias.map((r) => [r.id, r] as const),
      ...conhecidas.map((r) => [String(r.id), r] as const),
    ]);
    const regrasDaLoja = resultados.map((x) => {
      const r = porId.get(x.regraId);
      return {
        ...x,
        nomeDoTipo: x.regraId.startsWith('ferias:') ? 'Férias' : NOMES_DOS_TIPOS[x.tipo],
        resumo: resumoDaRegra(x.tipo, r?.params ?? {}, cadastro.nomes),
        frase: r?.frase ?? null,
      };
    });

    const pessoas: Record<string, string> = {};
    for (const p of pessoasDoPeriodo) pessoas[p] = nomeDe(p);
    for (const x of regrasDaLoja) for (const o of x.ocorrencias) for (const p of o.pessoas) pessoas[p] = nomeDe(p);
    const bloqueios = lei.reduce((n, p) => n + p.violacoes.filter((v) => v.nivel === 'bloqueio').length, 0);
    const avisosDaLei = lei.reduce((n, p) => n + p.violacoes.filter((v) => v.nivel === 'aviso').length, 0);
    return {
      loja,
      de,
      ate,
      pessoas,
      lei,
      regras: regrasDaLoja,
      semSexo,
      fechados: [...fechados].filter((d) => d >= de && d <= ate).sort(),
      foraDaConferencia: regrasLidas.length - conhecidas.length,
      resumo: {
        pessoas: pessoasDoPeriodo.length,
        bloqueios,
        avisosDaLei,
        regrasNaoCumpridas: regrasDaLoja.filter((x) => !x.cumprida && x.forca === 'obrigatoria').length,
        preferenciasNaoCumpridas: regrasDaLoja.filter((x) => !x.cumprida && x.forca === 'preferencia').length,
        tudoCerto:
          bloqueios === 0 && avisosDaLei === 0 && regrasDaLoja.every((x) => x.cumprida),
      },
    };
  }
}
