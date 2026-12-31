import { sql, type SQL } from 'drizzle-orm';
import { lerTaxasCombinadas } from '../../conciliacao/conciliacao.fontes';
import { combinadaEm, primeiroDiaDoMes, ultimoDiaDoMes, type FormaCombinada, type TaxaCombinada } from '../../conciliacao/conciliacao.regras';
import { linhas, listaPg, type Executor } from '../lucro.comum';
import { PARTE_DA_ANTECIPACAO } from '../maquininha-e-mercado';
import type { LoteDoVale, OutraCobranca } from '../vale-da-lei';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O QUE AS OPERADORAS DO VALE E A MAQUININHA INFORMARAM: só leitura do que a conciliação guarda (`conciliacao_informado`, mig 619). Nenhuma taxa
// é gravada aqui, e a combinada é a de Formas de pagamento. Sem relatório, a lista volta vazia: quem mostra diz o que falta, nunca zero.

/** O dia que diz de que mês é o lote: o da última venda dele (`mesDoLote`, na conta pura, faz igual). */
const DIA_DO_LOTE: SQL = sql`coalesce(i.periodo_ate, i.periodo_de, i.previsto_em)`;
const dia = (coluna: SQL): SQL => sql`to_char(${coluna}, 'YYYY-MM-DD')`;
const inteiro = (v: unknown): number => Number(v ?? 0);

/** Sem o nome no relatório e sem o combinado, é assim que a tela a chama. */
export const SEM_NOME = 'Operadora do vale';

const partesDe = (v: unknown): { chave: string; rotulo: string; centavos: number }[] =>
  Array.isArray(v) ? v.map((p: any) => ({ chave: String(p?.chave ?? ''), rotulo: String(p?.rotulo ?? '').trim() || 'Outra cobrança', centavos: inteiro(p?.centavos) })) : [];

/**
 * Os lotes do vale de um mês. A taxa é o que sobra do desconto quando saem as outras cobranças (uma por uma, com o nome que o relatório dá), os
 * cancelamentos e os ajustes. O dia em que caiu é o do crédito que a pessoa ligou ao lote na conciliação; sem isso, vale o que a operadora
 * marcou.
 */
export async function lerLotesDoVale(ex: Executor, tenantId: string, lojas: readonly string[], mes: string): Promise<LoteDoVale[]> {
  if (!lojas.length) return [];
  const lidos = linhas(
    await ex.execute(sql`
      with lotes as materialized (
        select i.id, i.unidade_id, i.modalidade, i.quem_cobra, i.periodo_de, i.periodo_ate, i.previsto_em, i.pedidos, i.bruto_centavos, i.valor_centavos, i.taxa_centesimos, i.partes
          from conciliacao_informado i
         where i.tenant_id = ${tenantId}::uuid and i.canal = 'vale' and i.unidade_id = any(${listaPg(lojas)}::uuid[])
           and ${DIA_DO_LOTE} between ${primeiroDiaDoMes(mes)}::date and ${ultimoDiaDoMes(mes)}::date),
      itens as (
        select x.informado_id, min(x.dia) filter (where x.tipo = 'venda') as antiga, count(*) filter (where x.tipo = 'venda')::int as vendas,
               coalesce(sum(x.valor_centavos) filter (where x.tipo <> 'venda'), 0)::bigint as fora
          from conciliacao_informado_item x where x.tenant_id = ${tenantId}::uuid and x.informado_id in (select id from lotes) group by x.informado_id),
      creditos as (
        select k.chave, max(l.data) as caiu
          from conciliacao_casamento k join banco_lancamento l on l.id = k.lancamento_id and l.tenant_id = k.tenant_id
         where k.tenant_id = ${tenantId}::uuid and k.desfeito_em is null and k.chave in (select 'inf:' || id from lotes) group by k.chave)
      select i.id::text as id, i.unidade_id::text as loja, i.modalidade, i.quem_cobra, ${dia(sql`i.periodo_de`)} as de, ${dia(sql`i.periodo_ate`)} as ate,
             ${dia(sql`i.previsto_em`)} as previsto, i.pedidos, i.bruto_centavos, i.valor_centavos, i.taxa_centesimos, i.partes, t.vendas, t.fora,
             ${dia(sql`t.antiga`)} as antiga, ${dia(sql`c.caiu`)} as caiu
        from lotes i left join itens t on t.informado_id = i.id left join creditos c on c.chave = 'inf:' || i.id
       order by i.unidade_id, i.id`),
  );
  if (!lidos.length) return [];
  const combinadas = lidos.some((l) => !String(l.quem_cobra ?? '').trim()) ? await lerTaxasCombinadas(ex, tenantId) : [];
  return lidos.map((l): LoteDoVale => {
    const partes = partesDe(l.partes).filter((p) => p.chave !== 'taxa' && p.centavos !== 0);
    const brutoCentavos = inteiro(l.bruto_centavos);
    const fora = partes.reduce((s, p) => s + p.centavos, 0) + inteiro(l.fora);
    return {
      id: l.id,
      unidadeId: l.loja,
      quemCobra: String(l.quem_cobra ?? '').trim() || doCombinado(combinadas, l) || SEM_NOME,
      de: l.de ?? null,
      ate: l.ate ?? null,
      previsto: l.previsto ?? null,
      caiu: l.caiu ?? null,
      vendas: l.pedidos === null ? (inteiro(l.vendas) || null) : inteiro(l.pedidos),
      brutoCentavos,
      taxaCentavos: Math.max(0, brutoCentavos - inteiro(l.valor_centavos) - fora),
      taxaInformada: l.taxa_centesimos === null ? null : inteiro(l.taxa_centesimos),
      // O que somou (uma devolução) entra na conta da taxa, e não é cobrança.
      outras: partes.filter((p) => p.centavos > 0).map(({ rotulo, centavos }): OutraCobranca => ({ rotulo, centavos })),
      vendaMaisAntiga: l.antiga ?? null,
    };
  });
}
function doCombinado(taxas: readonly TaxaCombinada[], l: any): string | null {
  if (l.modalidade !== 'vr' && l.modalidade !== 'va') return null;
  return combinadaEm(taxas, l.loja, l.modalidade as FormaCombinada, l.ate ?? l.de ?? l.previsto)?.quemCobra?.trim() || null;
}

/** O último mês com relatório de vale destas lojas, até o mês de hoje. Nulo: nenhum chegou ainda. */
export async function ultimoMesComVale(ex: Executor, tenantId: string, lojas: readonly string[], ate: string): Promise<string | null> {
  if (!lojas.length) return null;
  const [r] = linhas(
    await ex.execute(sql`
      select to_char(max(${DIA_DO_LOTE}), 'YYYY-MM') as mes from conciliacao_informado i
       where i.tenant_id = ${tenantId}::uuid and i.canal = 'vale' and i.unidade_id = any(${listaPg(lojas)}::uuid[]) and ${DIA_DO_LOTE} <= ${ultimoDiaDoMes(ate)}::date`),
  );
  return r?.mes ?? null;
}

export interface AntecipadoNoMes {
  unidadeId: string;
  valorCentavos: number;
  custoCentavos: number;
}
/** A antecipação que a maquininha cobrou num mês, por loja: o valor das vendas antecipadas e quanto ela tirou por isso. */
export async function lerAntecipacoes(ex: Executor, tenantId: string, lojas: readonly string[], mes: string): Promise<AntecipadoNoMes[]> {
  if (!lojas.length) return [];
  const lidos = linhas(
    await ex.execute(sql`
      select i.unidade_id::text as loja, i.bruto_centavos, i.partes from conciliacao_informado i
       where i.tenant_id = ${tenantId}::uuid and i.canal = 'maq' and i.unidade_id = any(${listaPg(lojas)}::uuid[])
         and ${DIA_DO_LOTE} between ${primeiroDiaDoMes(mes)}::date and ${ultimoDiaDoMes(mes)}::date
         and i.partes @> ${JSON.stringify([{ chave: PARTE_DA_ANTECIPACAO }])}::jsonb
       order by i.unidade_id, i.id`),
  );
  const porLoja = new Map<string, AntecipadoNoMes>();
  for (const l of lidos) {
    const custo = partesDe(l.partes).filter((p) => p.chave === PARTE_DA_ANTECIPACAO).reduce((s, p) => s + p.centavos, 0);
    if (custo <= 0) continue;
    const a = porLoja.get(l.loja) ?? { unidadeId: l.loja, valorCentavos: 0, custoCentavos: 0 };
    porLoja.set(l.loja, { ...a, valorCentavos: a.valorCentavos + inteiro(l.bruto_centavos), custoCentavos: a.custoCentavos + custo });
  }
  return [...porLoja.values()];
}

export interface LinhaDaProva {
  /** O dia da venda; no lote sem as vendas uma a uma, o último dia dele. */
  dia: string | null;
  ate: string | null;
  pedido: string | null;
  valorCentavos: number;
  taxaCentavos: number;
  caiuEm: string | null;
}
export interface Prova {
  linhas: LinhaDaProva[];
  /** O relatório trouxe só os lotes, sem as vendas. */
  porLote: boolean;
  temMais: boolean;
}
export const TETO_DA_PROVA = 5_000;
/** As vendas de uma operadora no mês, com o valor, a taxa e o dia em que caiu. Nenhum dado de cliente. */
export async function lerProvaDoVale(ex: Executor, tenantId: string, lotes: readonly LoteDoVale[]): Promise<Prova> {
  if (!lotes.length) return { linhas: [], porLote: true, temMais: false };
  const caiu = new Map(lotes.map((l) => [l.id, l.caiu ?? l.previsto]));
  const vendas = linhas(
    await ex.execute(sql`
      select x.informado_id::text as lote, ${dia(sql`x.dia`)} as dia, x.pedido, x.bruto_centavos, x.valor_centavos from conciliacao_informado_item x
       where x.tenant_id = ${tenantId}::uuid and x.tipo = 'venda' and x.informado_id = any(${listaPg(lotes.map((l) => l.id))}::uuid[])
       order by x.dia, x.referencia, x.id limit ${TETO_DA_PROVA + 1}`),
  );
  if (!vendas.length)
    return {
      linhas: lotes.map((l) => ({ dia: l.de, ate: l.ate, pedido: null, valorCentavos: l.brutoCentavos, taxaCentavos: l.taxaCentavos, caiuEm: l.caiu ?? l.previsto })),
      porLote: true,
      temMais: false,
    };
  return {
    linhas: vendas.slice(0, TETO_DA_PROVA).map((v) => ({
      dia: v.dia ?? null, ate: null, pedido: v.pedido ?? null, valorCentavos: inteiro(v.bruto_centavos), taxaCentavos: Math.max(0, inteiro(v.bruto_centavos) - inteiro(v.valor_centavos)),
      caiuEm: caiu.get(v.lote) ?? null,
    })),
    porLote: false,
    temMais: vendas.length > TETO_DA_PROVA,
  };
}
