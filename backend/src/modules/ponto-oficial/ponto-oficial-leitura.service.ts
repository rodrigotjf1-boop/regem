import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { DRIZZLE, DrizzleDB } from '../../db/drizzle.module';
import { cpfValido } from '../../common/validadores-br';
import type { CartaoDoDia, FonteDoDia, PontoOficialLeitura, TipoDoRelogio } from '../../common/ponto-oficial-leitura';
import { somarDias } from '../../common/data';
import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { fusoDe, hojeEOntem, linhas, turnosEscalados } from './dados';
import {
  batidasDoCartao,
  competenciaDe,
  ehDia,
  fimDoMes,
  horasDoDia,
  situacaoDasHoras,
  somarPorGrupo,
  TIPOS_DE_RELOGIO,
  type HorasDoDia,
} from './regras';
import { FUSO_SQL } from '../../common/fuso-sql';
import { diaDoRegem, diasDaSecullumNoMes, diasNoMes } from '../../common/ponto-na-secullum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE OUTROS MÓDULOS LEEM DO PONTO OFICIAL (fase P1, mig 588) — por FUNÇÃO, nunca pelas tabelas `secullum_*`. A contratação
// injeta `PONTO_OFICIAL_LEITURA` (o contrato em `common/ponto-oficial-leitura.ts`, com os tipos do cartão): o relógio da loja,
// o funcionário na Secullum, o cartão do dia e a fonte do dia (fase 8 da contratação). Só leitura do banco: nenhuma chamada
// à Secullum.
//
// Regras: a empresa em TODA consulta; a ligação viva ("Ligado" ou "Precisa religar" — os dados lidos continuam valendo
// enquanto a senha não é religada); "não li" (`nao_lido`) nunca vira "sem batida"; o CPF nunca sai daqui.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function exigirUuid(v: unknown, campo: string): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new BadRequestException(`"${campo}" inválido.`);
  return v;
}

/** O resumo do mês de uma loja pela Secullum (PS-11). */
export interface ResumoDaLojaNoMes {
  unidadeId: string;
  nome: string;
  /** As pessoas da loja que estavam na Secullum no mês (pelo CPF); nulo = a lista de pessoas da Secullum nunca chegou ao Regem
   * ("não li" nunca vira "ninguém"). */
  pessoas: number | null;
  /** Quantas delas têm o cálculo do mês inteiro lido. */
  comCalculo: number;
  /** A soma das horas do cálculo das `comCalculo` pessoas, em minutos; nulo = nenhum cálculo do mês chegou. */
  horas: HorasDoDia | null;
  /** O primeiro e o último dia da Secullum no mês ("AAAA-MM-DD"); no mês da troca, as horas contam só esses dias. */
  de: string;
  ate: string;
  /** A loja esteve na Secullum o mês inteiro. */
  mesInteiro: boolean;
}

/** As horas do mês de uma pessoa pelo cálculo: os totais, ou a soma das linhas (a mesma conta da consulta do mês). */
function horasDoCalculo(calc: { colunas: unknown; linhas: unknown; totais: unknown }): HorasDoDia {
  const colunas: string[] = Array.isArray(calc.colunas) ? (calc.colunas as string[]) : [];
  if (Array.isArray(calc.totais) && calc.totais.length) return somarPorGrupo(colunas, calc.totais as string[]);
  const fora: HorasDoDia = { normais: 0, noturnas: 0, extras: 0 };
  for (const l of Array.isArray(calc.linhas) ? (calc.linhas as Array<{ valores?: string[] }>) : []) {
    const h = somarPorGrupo(colunas, Array.isArray(l?.valores) ? l.valores : []);
    fora.normais += h.normais;
    fora.noturnas += h.noturnas;
    fora.extras += h.extras;
  }
  return fora;
}

@Injectable()
export class PontoOficialLeituraService implements PontoOficialLeitura {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDB) {}

  /** A loja com o ponto oficial ligado (a ligação viva e a loja marcada) e o tipo do relógio; senão nulo. */
  async tipoDoRelogioDaLoja(tenantId: string, unidadeId: string): Promise<TipoDoRelogio> {
    exigirUuid(tenantId, 'tenantId');
    exigirUuid(unidadeId, 'unidadeId');
    const [r] = linhas(
      await this.db.execute(sql`
        select l.tipo_relogio as tipo
          from secullum_loja l
          join secullum_ligacao g on g.tenant_id = l.tenant_id and g.estado in ('ligado', 'precisa_religar')
          join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
         where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${unidadeId}::uuid and l.usa_ponto_oficial`),
    );
    const tipo = r?.tipo ?? null;
    return (TIPOS_DE_RELOGIO as readonly string[]).includes(tipo) ? (tipo as TipoDoRelogio) : null;
  }

  /**
   * O CPF entre os funcionários da Secullum da empresa da loja, pela última lista lida: a pessoa da empresa da loja (ou a que
   * veio sem empresa), que não saiu antes de hoje (no fuso da loja). `lidoEm` = quando a lista foi lida; nulo = nunca.
   */
  async funcionarioNaSecullum(tenantId: string, unidadeId: string, cpf: string): Promise<{ existe: boolean; lidoEm: Date | null }> {
    exigirUuid(tenantId, 'tenantId');
    exigirUuid(unidadeId, 'unidadeId');
    if (!cpfValido(cpf)) throw new BadRequestException('CPF inválido.');
    const digitos = String(cpf).replace(/\D/g, '');
    const [loja] = linhas(
      await this.db.execute(sql`
        select g.banco_id::text as "bancoId", g.funcionarios_lidos_em as "lidoEm", l.empresa_documento as doc, u.timezone as fuso
          from secullum_loja l
          join secullum_ligacao g on g.tenant_id = l.tenant_id and g.estado in ('ligado', 'precisa_religar') and g.banco_id is not null
          join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
         where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${unidadeId}::uuid and l.usa_ponto_oficial`),
    );
    if (!loja) return { existe: false, lidoEm: null };
    const lidoEm = loja.lidoEm ? new Date(loja.lidoEm) : null;
    if (!lidoEm) return { existe: false, lidoEm: null };
    const { hoje } = hojeEOntem(fusoDe(loja.fuso));
    const [p] = linhas(
      await this.db.execute(sql`
        select 1 as ok from secullum_pessoa
         where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and cpf = ${digitos}
           and (empresa_documento = ${loja.doc} or empresa_documento is null)
           and (demissao is null or demissao >= ${hoje}::date)
         limit 1`),
    );
    return { existe: !!p, lidoEm };
  }

  /**
   * O cartão TRATADO de um dia do turno (PS-12): `lido` (com a saída final), `incompleto` (a última batida é uma entrada),
   * `sem_batida` (a Secullum respondeu o dia e não há cartão) ou `nao_lido` (o dia não foi lido, a pessoa não está na
   * Secullum, ou a loja não tem o ponto oficial). As batidas com o instante no fuso da LOJA do colaborador; as horas pelo
   * cálculo do mês. Colaborador de outra empresa = 404.
   */
  async cartaoDoDia(tenantId: string, colaboradorId: string, dataDoTurno: string): Promise<CartaoDoDia> {
    exigirUuid(tenantId, 'tenantId');
    exigirUuid(colaboradorId, 'colaboradorId');
    if (!ehDia(dataDoTurno)) throw new BadRequestException('"dataDoTurno" inválido (AAAA-MM-DD).');
    const [c] = linhas(
      await this.db.execute(sql`
        select c.unidade_id::text as "unidadeId", u.timezone as fuso, dp.cpf
          from colaborador c
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.id = ${colaboradorId}::uuid and c.deleted_at is null`),
    );
    if (!c) throw new NotFoundException('Colaborador não encontrado.');
    const nada: CartaoDoDia = { situacao: 'nao_lido', lidoEm: null, batidas: [], horas: null };
    if (!c.cpf || !c.unidadeId) return nada;
    const [loja] = linhas(
      await this.db.execute(sql`
        select g.banco_id::text as "bancoId", l.empresa_documento as doc
          from secullum_loja l
          join secullum_ligacao g on g.tenant_id = l.tenant_id and g.estado in ('ligado', 'precisa_religar') and g.banco_id is not null
         where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${c.unidadeId}::uuid and l.usa_ponto_oficial`),
    );
    if (!loja) return nada;
    // A pessoa da Secullum pelo CPF: a da empresa da loja primeiro, a ativa, a admissão mais nova.
    const [p] = linhas(
      await this.db.execute(sql`
        select funcionario_id::text as id, coalesce(empresa_documento, ${loja.doc}) as doc
          from secullum_pessoa
         where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and cpf = ${c.cpf}
         order by (empresa_documento = ${loja.doc}) desc nulls last, demissao nulls first, admissao desc nulls last, funcionario_id desc
         limit 1`),
    );
    if (!p) return nada;
    const fuso = fusoDe(c.fuso);
    const [cartao] = linhas(
      await this.db.execute(sql`
        select horas, lido_em as "lidoEm", mudou_em as "mudouEm" from secullum_cartao
         where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and funcionario_id = ${p.id}::bigint
           and data = ${dataDoTurno}::date`),
    );
    if (!cartao) {
      const [coberto] = linhas(
        await this.db.execute(sql`
          select lido_em as "lidoEm" from secullum_cartao_lido
           where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and empresa_documento = ${p.doc}
             and data = ${dataDoTurno}::date`),
      );
      if (!coberto) return nada;
      return { situacao: 'sem_batida', lidoEm: new Date(coberto.lidoEm), batidas: [], horas: await this.horas(tenantId, loja.bancoId, p.id, dataDoTurno, null) };
    }
    const horas = Array.isArray(cartao.horas) ? cartao.horas : [];
    return {
      situacao: situacaoDasHoras(horas),
      lidoEm: new Date(cartao.lidoEm),
      batidas: batidasDoCartao(horas, dataDoTurno, fuso),
      horas: await this.horas(tenantId, loja.bancoId, p.id, dataDoTurno, cartao.mudouEm ? new Date(cartao.mudouEm) : null),
    };
  }

  /**
   * De onde vêm as batidas do `dia` na loja (fase 8 da contratação: a conta do dia). A MESMA regra do fechamento do ponto
   * (`diasDaSecullumNoMes` + `diaDoRegem`, V74 — nunca uma segunda regra): o dia da ligação já é 'secullum'; o dia do
   * "Desligar" já é 'regem'; ligar de novo abre outro período; o dia no fuso da operação. A consulta leva a empresa: a loja
   * de outra empresa (ou nunca ligada) não aparece e fica 'regem' (V130). `dia` conferido pela ida e volta (V158).
   */
  async fonteDoDia(tenantId: string, unidadeId: string, dia: string): Promise<FonteDoDia> {
    exigirUuid(tenantId, 'tenantId');
    exigirUuid(unidadeId, 'unidadeId');
    if (!ehDia(dia)) throw new BadRequestException('"dia" inválido (AAAA-MM-DD).');
    const dias = await diasDaSecullumNoMes(this.db, tenantId, competenciaDe(dia));
    return diaDoRegem(dias, unidadeId, dia) ? 'regem' : 'secullum';
  }

  /**
   * O "Meu ponto" na loja da Secullum: os últimos 7 dias da PRÓPRIA pessoa (hoje primeiro) — a escala do dia, as batidas do
   * cartão tratado no fuso da loja e a situação de cada dia ("não li" nunca vira "sem batida", V37) —, pela cópia; nenhuma
   * chamada à Secullum. `ligado` falso = a loja da pessoa sem o ponto oficial, a pessoa sem CPF no Regem ou fora da Secullum
   * (`motivo` diz qual). A empresa em toda consulta; o colaborador vem do token (nunca de um parâmetro).
   */
  async minhasBatidas(tenantId: string, colaboradorId: string | null | undefined) {
    exigirUuid(tenantId, 'tenantId');
    type Motivo = 'sem_colaborador' | 'sem_loja' | 'sem_ponto_oficial' | 'sem_cpf' | 'fora_da_secullum';
    const fora = (motivo: Motivo) => ({ ligado: false, motivo, lidoEm: null as string | null, dias: [] as any[] });
    if (typeof colaboradorId !== 'string' || !UUID.test(colaboradorId)) return fora('sem_colaborador');
    const [c] = linhas(
      await this.db.execute(sql`
        select c.unidade_id::text as "unidadeId", u.timezone as fuso, dp.cpf
          from colaborador c
          left join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id
          left join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id
         where c.tenant_id = ${tenantId}::uuid and c.id = ${colaboradorId}::uuid and c.deleted_at is null`),
    );
    if (!c) return fora('sem_colaborador');
    if (!c.unidadeId) return fora('sem_loja');
    const [loja] = linhas(
      await this.db.execute(sql`
        select g.banco_id::text as "bancoId", l.empresa_documento as doc
          from secullum_loja l
          join secullum_ligacao g on g.tenant_id = l.tenant_id and g.estado in ('ligado', 'precisa_religar') and g.banco_id is not null
         where l.tenant_id = ${tenantId}::uuid and l.unidade_id = ${c.unidadeId}::uuid and l.usa_ponto_oficial`),
    );
    if (!loja) return fora('sem_ponto_oficial');
    if (!c.cpf) return fora('sem_cpf');
    const [p] = linhas(
      await this.db.execute(sql`
        select funcionario_id::text as id, coalesce(empresa_documento, ${loja.doc}) as doc
          from secullum_pessoa
         where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and cpf = ${c.cpf}
         order by (empresa_documento = ${loja.doc}) desc nulls last, demissao nulls first, admissao desc nulls last, funcionario_id desc
         limit 1`),
    );
    if (!p) return fora('fora_da_secullum');
    const fuso = fusoDe(c.fuso);
    const { hoje } = hojeEOntem(fuso);
    const de = somarDias(hoje, -6);
    const cartoes = new Map(
      linhas(
        await this.db.execute(sql`
          select data::text as data, horas, lido_em as "lidoEm" from secullum_cartao
           where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and funcionario_id = ${p.id}::bigint
             and data between ${de}::date and ${hoje}::date`),
      ).map((x) => [String(x.data), x]),
    );
    const cobertos = new Map(
      linhas(
        await this.db.execute(sql`
          select data::text as data, lido_em as "lidoEm" from secullum_cartao_lido
           where tenant_id = ${tenantId}::uuid and banco_id = ${loja.bancoId}::bigint and empresa_documento = ${p.doc}
             and data between ${de}::date and ${hoje}::date`),
      ).map((x) => [String(x.data), x]),
    );
    const turnos = (await turnosEscalados(this.db, tenantId, [String(c.unidadeId)], de, hoje)).filter((t) => t.colaboradorId === colaboradorId);
    const iso = (v: unknown) => (v ? new Date(v as any).toISOString() : null);
    const dias: any[] = [];
    let lidoEm: string | null = null;
    for (let d = hoje; d >= de; d = somarDias(d, -1)) {
      const meu = turnos.filter((t) => t.data === d).sort((a, b) => a.inicio.localeCompare(b.inicio));
      const escala = meu.length ? { inicio: meu[0].inicio, fim: meu[meu.length - 1].fim } : null;
      const cartao = cartoes.get(d);
      const coberto = cobertos.get(d);
      const horas = Array.isArray(cartao?.horas) ? cartao.horas : [];
      const lido = iso(cartao?.lidoEm ?? coberto?.lidoEm ?? null);
      if (lido && (!lidoEm || lido > lidoEm)) lidoEm = lido;
      dias.push({
        data: d,
        escala,
        situacao: cartao ? situacaoDasHoras(horas) : coberto ? 'sem_batida' : 'nao_lido',
        batidas: cartao ? batidasDoCartao(horas, d, fuso) : [],
        lidoEm: lido,
      });
    }
    return { ligado: true, motivo: null, lidoEm, dias };
  }

  /**
   * PS-11 (o aviso de ponto esquecido do Mister, nas lojas com o ponto oficial): quantas batidas da Secullum cada pessoa tem
   * dentro de cada janela (o turno da escala, de 3 h antes a 6 h depois), pela CÓPIA lida — nenhuma chamada à Secullum. `lidoAte`
   * = a última leitura das batidas que deu certo (o aviso só abre o que essa leitura cobre). Nulo na chave = "não sei": a
   * pessoa sem CPF no Regem, fora da Secullum, ou a loja sem o ponto oficial ligado. A mesma escolha da pessoa da consulta: a da
   * empresa da loja primeiro, a ativa, a admissão mais nova.
   */
  async batidasNasJanelas(
    tenantId: string,
    janelas: Array<{ chave: string; colaboradorId: string; unidadeId: string; de: Date; ate: Date }>,
  ): Promise<{ lidoAte: Date | null; porChave: Map<string, number | null> }> {
    exigirUuid(tenantId, 'tenantId');
    const porChave = new Map<string, number | null>(janelas.map((j) => [j.chave, null]));
    const validas = janelas.filter((j) => UUID.test(j.colaboradorId) && UUID.test(j.unidadeId) && j.de instanceof Date && j.ate instanceof Date);
    if (!validas.length) return { lidoAte: null, porChave };
    const [lig] = linhas(
      await this.db.execute(sql`
        select banco_id::text as "bancoId",
               (select max(r.em) from secullum_leitura r where r.tenant_id = g.tenant_id and r.tipo = 'fonte' and r.ok) as "lidoAte"
          from secullum_ligacao g
         where g.tenant_id = ${tenantId}::uuid and g.estado in ('ligado', 'precisa_religar') and g.banco_id is not null`),
    );
    if (!lig) return { lidoAte: null, porChave };
    const lidoAte = lig.lidoAte ? new Date(lig.lidoAte) : null;
    const lojas = [...new Set(validas.map((j) => j.unidadeId.toLowerCase()))];
    const daLoja = new Map(
      linhas(
        await this.db.execute(sql`
          select l.unidade_id::text as "unidadeId", l.empresa_documento as doc, u.timezone as fuso
            from secullum_loja l
            join unidade u on u.id = l.unidade_id and u.tenant_id = l.tenant_id and u.deleted_at is null
           where l.tenant_id = ${tenantId}::uuid and l.usa_ponto_oficial and l.unidade_id = any(${`{${lojas.join(',')}}`}::uuid[])`),
      ).map((l) => [String(l.unidadeId).toLowerCase(), { doc: l.doc as string | null, fuso: fusoDe(l.fuso) }]),
    );
    const colabs = [...new Set(validas.map((j) => j.colaboradorId.toLowerCase()))];
    const cpfDe = new Map(
      linhas(
        await this.db.execute(sql`
          select colaborador_id::text as id, cpf from colaborador_dados_pessoais
           where tenant_id = ${tenantId}::uuid and colaborador_id = any(${`{${colabs.join(',')}}`}::uuid[]) and cpf is not null`),
      ).map((l) => [String(l.id).toLowerCase(), String(l.cpf)]),
    );
    const cpfs = [...new Set(cpfDe.values())].filter((c) => /^[0-9]{11}$/.test(c));
    if (!cpfs.length) return { lidoAte, porChave };
    const pessoas = linhas(
      await this.db.execute(sql`
        select funcionario_id::text as f, cpf, empresa_documento as doc from secullum_pessoa
         where tenant_id = ${tenantId}::uuid and banco_id = ${lig.bancoId}::bigint and cpf = any(${`{${cpfs.join(',')}}`}::text[])
         order by demissao nulls first, admissao desc nulls last, funcionario_id desc`),
    );
    // As datas da cópia que as janelas alcançam (um dia de folga para cada lado: o fuso da loja e o turno da madrugada).
    const dias = validas.flatMap((j) => [j.de, j.ate]).map((d) => d.toISOString().slice(0, 10));
    const de = somarDias(dias.sort()[0], -1);
    const ate = somarDias(dias.sort()[dias.length - 1], 1);
    const funcs = [...new Set(pessoas.map((p) => String(p.f)))];
    const marcas = funcs.length
      ? linhas(
          await this.db.execute(sql`
            select funcionario_id::text as f, cpf, data::text as data, hora from secullum_marcacao
             where tenant_id = ${tenantId}::uuid and banco_id = ${lig.bancoId}::bigint
               and data between ${de}::date and ${ate}::date
               and (funcionario_id = any(${`{${funcs.join(',')}}`}::bigint[]) or cpf = any(${`{${cpfs.join(',')}}`}::text[]))`),
        )
      : [];
    for (const j of validas) {
      const loja = daLoja.get(j.unidadeId.toLowerCase());
      const cpf = cpfDe.get(j.colaboradorId.toLowerCase());
      if (!loja || !cpf) continue;
      const pessoa = pessoas.find((p) => p.cpf === cpf && p.doc === loja.doc) ?? pessoas.find((p) => p.cpf === cpf && !p.doc) ?? null;
      if (!pessoa) continue;
      let n = 0;
      for (const m of marcas) {
        if (m.f !== pessoa.f && m.cpf !== cpf) continue;
        const quando = instanteDoRelogio(`${m.data}T${m.hora}`, loja.fuso);
        if (quando && quando.getTime() >= j.de.getTime() && quando.getTime() <= j.ate.getTime()) n++;
      }
      porChave.set(j.chave, n);
    }
    return { lidoAte, porChave };
  }

  /**
   * PS-11 (o arquivo do ponto do mês do Mister): o resumo do mês pela Secullum de cada loja que bateu o ponto nela em algum dia
   * do mês — as horas do CÁLCULO da Secullum (normais, noturnas e extras, em minutos; nada em R$), das pessoas da loja que
   * estavam na Secullum no mês (pelo CPF, a da empresa da loja primeiro). Só conta o cálculo do mês INTEIRO (`ate` no último
   * dia): `comCalculo` diz quantas têm; `horas` nulo = nenhum cálculo do mês chegou ("ainda não chegou" — nunca zero). Só leitura.
   */
  async resumoDoMes(tenantId: string, competencia: string): Promise<ResumoDaLojaNoMes[]> {
    exigirUuid(tenantId, 'tenantId');
    if (!/^\d{4}-\d{2}-01$/.test(String(competencia))) throw new BadRequestException('"competencia" inválida (AAAA-MM-01).');
    const fim = fimDoMes(competencia);
    const lojas = linhas(
      await this.db.execute(sql`
        select distinct p.unidade_id::text as "unidadeId", u.nome, l.empresa_documento as doc
          from secullum_loja_periodo p
          join unidade u on u.id = p.unidade_id and u.tenant_id = p.tenant_id and u.deleted_at is null
          left join secullum_loja l on l.tenant_id = p.tenant_id and l.unidade_id = p.unidade_id
         where p.tenant_id = ${tenantId}::uuid
           and p.de < ((${competencia}::date + interval '1 month')::timestamp at time zone ${FUSO_SQL})
           and (p.ate is null or p.ate > (${competencia}::date::timestamp at time zone ${FUSO_SQL}))
         order by u.nome, "unidadeId"`),
    );
    if (!lojas.length) return [];
    const [lig] = linhas(await this.db.execute(sql`select banco_id::text as "bancoId" from secullum_ligacao where tenant_id = ${tenantId}::uuid`));
    // A lista de pessoas da Secullum já chegou alguma vez (deste banco)? Sem ela, "ninguém da loja" seria "não li".
    const leuAsPessoas = lig?.bancoId
      ? linhas(
          await this.db.execute(sql`
            select 1 as um from secullum_pessoa where tenant_id = ${tenantId}::uuid and banco_id = ${lig.bancoId}::bigint limit 1`),
        ).length > 0
      : false;
    const ids = lojas.map((l) => String(l.unidadeId));
    const colabs = linhas(
      await this.db.execute(sql`
        select c.id::text as id, c.unidade_id::text as "unidadeId", dp.cpf
          from colaborador c
          join colaborador_dados_pessoais dp on dp.colaborador_id = c.id and dp.tenant_id = c.tenant_id and dp.cpf is not null
         where c.tenant_id = ${tenantId}::uuid and c.deleted_at is null and c.unidade_id = any(${`{${ids.join(',')}}`}::uuid[])`),
    );
    const cpfs = [...new Set(colabs.map((c) => String(c.cpf)))].filter((c) => /^[0-9]{11}$/.test(c));
    // As pessoas da Secullum que estavam na empresa no mês (admitidas até o fim, sem saída antes do começo).
    const pessoas = lig?.bancoId && cpfs.length
      ? linhas(
          await this.db.execute(sql`
            select funcionario_id::text as f, cpf, empresa_documento as doc from secullum_pessoa
             where tenant_id = ${tenantId}::uuid and banco_id = ${lig.bancoId}::bigint and cpf = any(${`{${cpfs.join(',')}}`}::text[])
               and (admissao is null or admissao <= ${fim}::date) and (demissao is null or demissao >= ${competencia}::date)
             order by demissao nulls first, admissao desc nulls last, funcionario_id desc`),
        )
      : [];
    const funcs = [...new Set(pessoas.map((p) => String(p.f)))];
    const calculos = new Map(
      (funcs.length
        ? linhas(
            await this.db.execute(sql`
              select funcionario_id::text as f, colunas, linhas, totais from secullum_calculo
               where tenant_id = ${tenantId}::uuid and banco_id = ${lig.bancoId}::bigint and competencia = ${competencia}::date
                 and ate >= ${fim}::date and funcionario_id = any(${`{${funcs.join(',')}}`}::bigint[])`),
          )
        : []
      ).map((c) => [String(c.f), c]),
    );
    // Item 4 das lacunas: no mês da troca, só os dias da Secullum (do dia da ligação em diante) — os de antes são do arquivo do Regem.
    const diasSec = await diasDaSecullumNoMes(this.db, tenantId, competencia);
    const totalDeDias = diasNoMes(competencia);
    const saida: ResumoDaLojaNoMes[] = [];
    for (const l of lojas) {
      const dias = diasSec.get(String(l.unidadeId).toLowerCase());
      if (!dias || !dias.size) continue; // ligou e saiu no mesmo dia: nenhum dia da Secullum no mês
      const ordem = [...dias].sort();
      const mesInteiro = dias.size >= totalDeDias;
      const daLoja = colabs.filter((c) => c.unidadeId === l.unidadeId);
      let n = 0;
      let k = 0;
      const horas: HorasDoDia = { normais: 0, noturnas: 0, extras: 0 };
      for (const c of daLoja) {
        const p = pessoas.find((x) => x.cpf === c.cpf && x.doc === l.doc) ?? pessoas.find((x) => x.cpf === c.cpf && !x.doc);
        if (!p) continue;
        n++;
        const calc = calculos.get(String(p.f));
        if (!calc) continue;
        k++;
        let h: HorasDoDia;
        if (mesInteiro) h = horasDoCalculo(calc);
        else {
          // Só as linhas dos dias da Secullum (o `Calcular` devolve uma linha por dia).
          h = { normais: 0, noturnas: 0, extras: 0 };
          const colunas: string[] = Array.isArray(calc.colunas) ? (calc.colunas as string[]) : [];
          const linhasCalc = Array.isArray(calc.linhas) ? (calc.linhas as Array<{ data: string; valores: string[] }>) : [];
          for (const d of ordem) {
            const x = horasDoDia(colunas, linhasCalc, d);
            if (!x) continue;
            h.normais += x.normais;
            h.noturnas += x.noturnas;
            h.extras += x.extras;
          }
        }
        horas.normais += h.normais;
        horas.noturnas += h.noturnas;
        horas.extras += h.extras;
      }
      saida.push({
        unidadeId: String(l.unidadeId),
        nome: String(l.nome),
        pessoas: leuAsPessoas ? n : null,
        comCalculo: k,
        horas: k ? horas : null,
        de: ordem[0],
        ate: ordem[ordem.length - 1],
        mesInteiro,
      });
    }
    return saida;
  }

  /** As horas do dia pelo cálculo do mês; nulo sem o cálculo, com o dia fora dele ou com o cálculo anterior à mudança do cartão. */
  private async horas(tenantId: string, bancoId: string, funcionarioId: string, data: string, cartaoMudouEm: Date | null): Promise<HorasDoDia | null> {
    const [calc] = linhas(
      await this.db.execute(sql`
        select colunas, linhas, ate::text as ate, calculado_em as "calculadoEm" from secullum_calculo
         where tenant_id = ${tenantId}::uuid and banco_id = ${bancoId}::bigint and funcionario_id = ${funcionarioId}::bigint
           and competencia = ${competenciaDe(data)}::date`),
    );
    if (!calc || calc.ate < data) return null;
    if (cartaoMudouEm && new Date(calc.calculadoEm).getTime() < cartaoMudouEm.getTime()) return null;
    return horasDoDia(Array.isArray(calc.colunas) ? calc.colunas : [], Array.isArray(calc.linhas) ? calc.linhas : [], data);
  }
}
