/* eslint-disable @typescript-eslint/no-explicit-any */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import type { DrizzleDB } from '../../db/drizzle.module';
import { dataNoFuso } from '../../common/data';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { VERSAO_DO_LIDO } from '../vencimentos/leitor/caixa.service';
import { MESES_DA_BASE, baseDoConsumo } from '../vencimentos/leitor/consumo';
import { AJUSTES_PADRAO, leitorLigado } from '../vencimentos/leitor/leitor.regras';
import { COLUNAS_DO_CONSUMO, linhaDoConsumo, mudancaDaVenda } from '../vencimentos/leitor/o-que-a-loja-tem';
import type { ParaQuem } from '../vencimentos/leitor/texto-para-mandar';
import { CATEGORIAS_RESERVADAS } from '../vencimentos/vencimentos.regras';
import { chaveDoConsumo, consumoParaAvisar, situacaoDoConsumo, situacaoDoMandado, type ContaParaComparar, type MandadoParaAvisar, type TipoDoLeitor } from './mister-avisos-leitor';
import type { Situacao } from './mister-avisos.regras';

// AS SITUAÇÕES DO LEITOR DE DOCUMENTOS para a volta dos avisos (LD3 e LD4; as regras e os textos estão em `mister-avisos-leitor.ts`). Uma
// consulta por fonte para todas as empresas. Desligado (`LEITOR_DE_PAPEIS`), ou no banco sem a 617: nada.
//
//  • O que não deu para ler continua como está: o aviso aberto volta igual, e a rotina não o fecha (V37).
//  • A venda dos dois períodos só se soma uma vez, quando o aviso do consumo abre; depois vale a que ele guardou.

const logger = new Logger('MisterAvisosDoLeitor');
const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
const semTabela = (e: any): boolean => ['42P01', '42703'].includes(e?.code) || ['42P01', '42703'].includes(e?.cause?.code);
/** O instante em ISO, no próprio SQL: pelo `db.execute` a data chega como texto, no formato da sessão. */
const iso = (col: string): SQL => sql.raw(`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`);
const EH_DIA = /^\d{4}-\d{2}-\d{2}$/;
const numero = (v: unknown): number | null => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));

/** A conta guardada há mais tempo que isto deixou de ser novidade: o aviso fecha. */
const DIAS_DA_NOVIDADE = 10;
/** A conta antiga, guardada agora para completar o histórico, não vira aviso. */
const MESES_ATRAS = 2;
/** Até onde se procura o aviso que a conta já teve (`MESES_ATRAS`, com folga). */
const DIAS_DO_JA_AVISEI = 100;

type SoEmpresas = (col: string) => SQL;

export async function situacoesDoLeitor(
  db: DrizzleDB,
  so: SoEmpresas,
  misterLigado: (tenantId: string, unidadeId: string) => Promise<boolean>,
  agora: Date,
): Promise<Situacao[]> {
  if (!leitorLigado()) return [];
  const fora: Situacao[] = [];
  const naoLi: TipoDoLeitor[] = [];
  const ler = async (tipo: TipoDoLeitor, f: () => Promise<Situacao[]>): Promise<void> => {
    try {
      fora.push(...(await f()));
    } catch (e: any) {
      if (semTabela(e)) return;
      logger.warn(`${tipo}: não consegui ler; os avisos abertos continuam como estão — ${e?.message ?? e}`);
      naoLi.push(tipo);
    }
  };
  await ler('papel_mandado', async () => (await papeisQueEsperam(db, so)).map((m) => situacaoDoMandado(m, agora)));
  await ler('consumo_fora_do_normal', () => contasForaDoNormal(db, so, misterLigado, agora));
  if (naoLi.length)
    fora.push(
      ...(linhas(
        await db.execute(sql`
          select tenant_id::text as "tenantId", unidade_id::text as "unidadeId", tipo, chave, titulo, detalhe, coalesce(dados, '{}'::jsonb) - 'marcoAnterior' - 'cientes' as dados
            from mister_aviso where situacao = 'aberto' and tipo = any(${`{${naoLi.join(',')}}`}::text[]) ${so('tenant_id')}`),
      ).map((a) => ({ ...a, unidadeId: a.unidadeId ?? null })) as Situacao[]),
    );
  return fora;
}

/** Os papéis já lidos que esperam na caixa do presidente: da leitura guardada, só os pedaços que o aviso usa. */
async function papeisQueEsperam(db: DrizzleDB, so: SoEmpresas): Promise<MandadoParaAvisar[]> {
  const lidos = linhas(
    await db.execute(sql`
      select m.tenant_id::text as "tenantId", m.unidade_id::text as "unidadeId", m.id::text as id, u.nome as loja, u.timezone as fuso,
             m.mandado_por_nome as "mandadoPor", ${iso('m.criado_em')} as "chegouEm", ${sql.raw(VERSAO_DO_LIDO)} as versao,
             m.leitura ->> 'situacao' as leu, coalesce(m.leitura ->> 'tipo', m.tipo) as tipo,
             coalesce(m.leitura ->> 'paginas', m.leitura #>> '{arquivo,paginas}') as paginas, m.leitura ->> 'aLer' as "aLer",
             m.leitura ->> 'venceEm' as "venceEm", m.leitura #> '{leitura,datas}' as datas, m.leitura #>> '{leitura,mandar,para}' as para
        from vencimento_mandado m
        join empresa emp on emp.id = m.tenant_id and emp.deleted_at is null
        join unidade u on u.id = m.unidade_id and u.tenant_id = m.tenant_id and u.deleted_at is null
       where m.situacao = 'esperando' and m.lido_em is not null ${so('m.tenant_id')}
       order by m.criado_em, m.id`),
  );
  return lidos.map((l) => ({
    tenantId: l.tenantId,
    unidadeId: l.unidadeId,
    id: l.id,
    loja: String(l.loja ?? ''),
    fuso: l.fuso ?? null,
    mandadoPor: l.mandadoPor ?? null,
    chegouEm: new Date(l.chegouEm),
    versao: String(l.versao ?? ''),
    leu: String(l.leu ?? 'sem_leitura'),
    tipo: l.tipo ?? null,
    paginas: numero(l.paginas),
    aLer: numero(l.aLer),
    data: aDataQueDecide(l),
    para: (l.para ?? null) as ParaQuem | null,
  }));
}

function aDataQueDecide(l: { datas?: unknown; venceEm?: unknown }): MandadoParaAvisar['data'] {
  const d = (Array.isArray(l.datas) ? l.datas : []).find((x) => x?.decide === true && EH_DIA.test(String(x?.dia)));
  if (d) return { nome: String(d.nome), dia: d.dia, diaSeguro: EH_DIA.test(String(d.diaSeguro)) ? d.diaSeguro : null };
  return EH_DIA.test(String(l.venceEm)) ? { nome: 'Vencimento', dia: String(l.venceEm), diaSeguro: null } : null;
}

/**
 * As contas guardadas há pouco que passaram do normal da loja. Só o mês mais novo de cada série, e no máximo um aviso por conta: a que já
 * teve o dela não abre outro, também se for corrigida ou guardada de novo.
 */
async function contasForaDoNormal(db: DrizzleDB, so: SoEmpresas, misterLigado: (t: string, u: string) => Promise<boolean>, agora: Date): Promise<Situacao[]> {
  const reservado = (p: string): SQL => sql`(${sql.raw(p)}.quem_abre = 'presidente' or ${sql.raw(p)}.categoria in (${sql.join(CATEGORIAS_RESERVADAS.map((c) => sql`${c}`), sql`, `)}))`;
  const lidos = linhas(
    await db.execute(sql`
      select ${COLUNAS_DO_CONSUMO}, c.tenant_id::text as "tenantId", c.unidade_id::text as "unidadeId", u.nome as loja, u.timezone as fuso, c.papel_id::text as "papelId",
             aj.tenant_id is not null as "temAjuste", aj.consumo_acima as "acimaDe",
             coalesce(f.criado_por, p.criado_por)::text as guardou, (coalesce(${reservado('p')}, false) or coalesce(b.reservado, false)) as "soPresidente", b.meses
        from vencimento_consumo c
        join empresa emp on emp.id = c.tenant_id and emp.deleted_at is null
        join unidade u on u.id = c.unidade_id and u.tenant_id = c.tenant_id and u.deleted_at is null
        left join vencimento_leitura_ajuste aj on aj.tenant_id = c.tenant_id
        left join vencimento_papel p on p.id = c.papel_id and p.tenant_id = c.tenant_id
        left join vencimento_ficha f on f.papel_id = p.id and f.tenant_id = c.tenant_id
        join lateral (
          select jsonb_agg(jsonb_build_object('tipo', a.tipo, 'mes', a.mes::text, 'dias', a.dias, 'de', a.leitura_de::text, 'ate', a.leitura_ate::text,
                                              'consumo', a.consumo::float8, 'medida', a.medida, 'valor', a.valor::float8)) as meses, bool_or(${reservado('ap')}) as reservado
            from vencimento_consumo a
            left join vencimento_papel ap on ap.id = a.papel_id and ap.tenant_id = a.tenant_id
           where a.tenant_id = c.tenant_id and a.unidade_id = c.unidade_id and a.tipo = c.tipo
             and a.mes < c.mes and a.mes >= (c.mes - make_interval(months => ${MESES_DA_BASE}))::date) b on b.meses is not null
       where c.atualizado_em > ${new Date(agora.getTime() - DIAS_DA_NOVIDADE * 86_400_000).toISOString()}::timestamptz
         and c.mes >= ${somarMeses(`${dataNoFuso(agora).slice(0, 7)}-01`, -MESES_ATRAS)}::date
         and p.apagado_em is null and (aj.tenant_id is null or aj.consumo_acima is not null)
         and not exists (select 1 from vencimento_consumo n
                          where n.tenant_id = c.tenant_id and n.unidade_id = c.unidade_id and n.tipo = c.tipo and n.mes > c.mes)
         and not exists (select 1 from mister_aviso_regra r where r.tenant_id = c.tenant_id and r.tipo = 'consumo_fora_do_normal' and not r.ligado)
         ${so('c.tenant_id')}
       order by c.tenant_id, c.unidade_id, c.tipo`),
  );
  const contas = lidos
    .map((l): ContaParaComparar => {
      const conta = linhaDoConsumo(l);
      return {
        tenantId: l.tenantId,
        unidadeId: l.unidadeId,
        loja: String(l.loja ?? ''),
        fuso: l.fuso ?? null,
        agora: conta,
        antes: baseDoConsumo(conta, (l.meses as any[]).map(linhaDoConsumo)),
        acimaDe: l.temAjuste ? numero(l.acimaDe) : AJUSTES_PADRAO.consumoAcima,
        papelId: l.papelId ?? null,
        soPresidente: l.soPresidente === true,
        guardou: l.guardou ?? null,
        aberto: true,
      };
    })
    // Aqui só a conta (o aviso que já existe vem a seguir).
    .filter((c) => consumoParaAvisar(c, agora));
  if (!contas.length) return [];

  const jaTeve = new Map<string, { aberto: boolean; venda: number | null }>();
  const daConta = (c: { tenantId: string; chave: string }): string => `${c.tenantId}|${c.chave}`;
  const chave = (c: ContaParaComparar): string => daConta({ tenantId: c.tenantId, chave: chaveDoConsumo(c.unidadeId, c.agora) });
  for (const a of linhas(
    await db.execute(sql`
      select a.tenant_id::text as "tenantId", a.chave, a.situacao, a.dados ->> 'venda' as venda from mister_aviso a
       where a.tenant_id in (${sql.join([...new Set(contas.map((c) => c.tenantId))].map((t) => sql`${t}::uuid`), sql`, `)})
         and a.aberto_em > ${new Date(agora.getTime() - DIAS_DO_JA_AVISEI * 86_400_000).toISOString()}::timestamptz and a.tipo = 'consumo_fora_do_normal'`),
  )) {
    const aberto = a.situacao === 'aberto';
    if (aberto || !jaTeve.has(daConta(a))) jaTeve.set(daConta(a), { aberto, venda: numero(a.venda) });
  }
  const fora: Situacao[] = [];
  for (const c of contas) {
    const aviso = jaTeve.get(chave(c));
    if (aviso && !aviso.aberto) continue;
    if (!consumoParaAvisar({ ...c, aberto: !!aviso }, agora)) continue;
    let venda = aviso?.venda ?? null;
    if (!aviso) {
      // Sem o Mister na loja o aviso não abre: a venda não se soma à toa a cada volta.
      if (!(await misterLigado(c.tenantId, c.unidadeId))) continue;
      venda = await mudancaDaVenda(db, c.tenantId, c.unidadeId, c.agora, c.antes!).catch((e: any) => {
        logger.warn(`consumo fora do normal: o aviso sai sem a venda ao lado — ${e?.message ?? e}`);
        return null;
      });
    }
    const s = situacaoDoConsumo({ ...c, aberto: !!aviso }, venda);
    if (s) fora.push(s);
  }
  return fora;
}
