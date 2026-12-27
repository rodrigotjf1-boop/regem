// AS VENDAS DO MÊS, na conta de Relatórios: quais vendas entram e quanto vale cada uma saem de `vendasQueContam` (a do Painel e da Visão
// C&O), a forma de pagamento de `sqlVendasPorForma`, o cancelamento e o desconto das mesmas réguas de lá. O total por forma é o das
// comandas, e o da venda soma o pedido de canal pelo que ele vale: a diferença entre os dois se mostra, e nada se arruma.
import { sql, type SQL } from 'drizzle-orm';
import { descontoLojaProduto, pedidoVale } from '../../../common/faturamento';
import { normalizarFormaPagamento } from '../../../common/formas-pagamento-normaliza';
import { noFuso } from '../../../common/fuso-sql';
import { ehPixTransferido, NOME_DO_PIX_TRANSFERIDO, PIX_TRANSFERIDO } from '../../../common/pix-transferido';
import { sqlVendasPorForma } from '../../../common/vendas-por-forma';
import { vendasQueContam } from '../../../common/vendas-que-contam';
import { ehDoTotem, rotuloDoCanal } from '../../../common/via-do-pedido';
import { paraCentavos } from '../../../util/dinheiro';
import { grupoDaForma, type GrupoDaForma } from '../../delivery/acerto-entregador';
import type { FatosVendas, Loja, VendasDaLoja } from '../pacote.fatos';
import { somar, ZERO, type DoCanal, type Forma, type Valor } from '../pacote.soma';
import { agrupar, inteiro, linhas, lojaDe, lojasComLinha, noMes, ordemDaLoja, type Executor, type Recorte } from './comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// ─── O canal ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export const BALCAO = 'balcao';
const NA_FRENTE = [BALCAO, 'cardapio', 'ifood', '99food'];
const NOMES: Readonly<Record<string, string>> = { [BALCAO]: 'Balcão e salão', cardapio: 'Cardápio digital', '99food': '99', totem: 'Totem', outro: 'Outro canal' };

/** O canal gravado no pedido como chave: o totem e o cardápio próprio têm dois nomes no banco. */
export function chaveDoCanal(canal: unknown): string {
  const c = String(canal ?? '').trim().toLowerCase();
  if (ehDoTotem(c)) return 'totem';
  return c === 'cardápio' ? 'cardapio' : c || 'outro';
}
export const nomeDoCanal = (chave: string): string => NOMES[chave] ?? rotuloDoCanal(chave);

/** O balcão, o cardápio, o iFood e a 99 primeiro; os outros pelo nome. */
export function ordemDoCanal(a: string, b: string): number {
  const pos = (c: string): number => (NA_FRENTE.includes(c) ? NA_FRENTE.indexOf(c) : NA_FRENTE.length);
  return pos(a) - pos(b) || (nomeDoCanal(a) < nomeDoCanal(b) ? -1 : nomeDoCanal(a) > nomeDoCanal(b) ? 1 : 0);
}

/** O canal da comanda (apelido `c`), pelo pedido dela; sem pedido, a venda é da loja. */
export const CANAL_DA_COMANDA: SQL = sql`coalesce((select lower(px.canal) from pedido_externo px
   where px.tenant_id = c.tenant_id and px.comanda_id = c.id order by px.criado_em, px.id limit 1), 'balcao')`;

// ─── A forma de pagamento ────────────────────────────────────────────────────────────────────────────────────────────────

const NOME_DO_GRUPO: Readonly<Record<GrupoDaForma, string>> = {
  dinheiro: 'Dinheiro', pix: 'Pix', credito: 'Cartão de crédito', debito: 'Cartão de débito', cartao: 'Cartão, sem dizer se é crédito ou débito',
  vr: 'Vale-refeição', va: 'Vale-alimentação', outro: 'A combinar',
};
const FORMAS_NA_ORDEM = ['dinheiro', 'pix', PIX_TRANSFERIDO, 'credito', 'debito', 'cartao', 'vr', 'va'];

/** A forma como o contador lê, nos grupos do acerto do entregador e da conciliação, com o que foi pago no aplicativo dito de qual deles. */
export function formaEscrita(forma: unknown, canal: string): Pick<Forma, 'forma' | 'nome'> {
  if (!forma || forma === '—') return { forma: 'sem', nome: 'Sem a forma gravada' };
  // Separado do Pix da loja: este não aparece no extrato dela, e o contador precisa saber por quê.
  if (ehPixTransferido(forma)) return { forma: PIX_TRANSFERIDO, nome: `${NOME_DO_PIX_TRANSFERIDO}, direto na conta do dono` };
  if (normalizarFormaPagamento(String(forma)).tipo !== 'online') {
    const grupo = grupoDaForma(forma);
    return { forma: grupo, nome: NOME_DO_GRUPO[grupo] };
  }
  if (canal === 'ifood') return { forma: canal, nome: 'Pago no iFood' };
  if (canal === '99food') return { forma: canal, nome: 'Pago na 99' };
  return { forma: 'online', nome: 'Pago online' };
}
function ordemDaForma(a: string, b: string): number {
  const pos = (f: string): number => (FORMAS_NA_ORDEM.includes(f) ? FORMAS_NA_ORDEM.indexOf(f) : FORMAS_NA_ORDEM.length);
  return pos(a) - pos(b) || (a < b ? -1 : a > b ? 1 : 0);
}

// ─── A leitura ───────────────────────────────────────────────────────────────────────────────────────────────────────────

type NoDia = { loja: Loja; dia: string };
type DoCanalNoDia = NoDia & { canal: string; valor: Valor };
/** O que a planilha leva, por loja e por dia. O cancelamento vai sem o motivo: é texto livre de quem cancelou. */
export type DiasDeVenda = {
  vendas: (DoCanalNoDia & { taxaDeServico: number })[];
  formas: (NoDia & Forma)[];
  cancelamentos: DoCanalNoDia[];
  descontos: DoCanalNoDia[];
};

const diaDe = (coluna: string): SQL => sql`${noFuso(coluna)}::date::text`;

export async function lerVendas(ex: Executor, r: Recorte): Promise<{ fatos: FatosVendas; detalhe: DiasDeVenda }> {
  const { tenantId, mes } = r;
  const doDia = (l: any): NoDia => ({ loja: lojaDe(r, l.loja), dia: String(l.dia) });
  const doCanal = (l: any): DoCanalNoDia => ({ ...doDia(l), canal: chaveDoCanal(l.canal), valor: { centavos: inteiro(l.centavos), quantos: inteiro(l.quantos) } });

  const vendas = linhas(await ex.execute(sql`
    select (case when v.origem = 'loja' then c.unidade_id else pe.unidade_id end)::text as loja,
           case when v.origem = 'loja' then 'balcao' else lower(coalesce(v.plataforma, '')) end as canal, ${diaDe('v.quando')} as dia,
           count(*)::int as quantos, round(sum(v.fat) * 100)::bigint as centavos, round(sum(v.gorj) * 100)::bigint as taxa
      from (${vendasQueContam({ tenantId, unidade: null, periodo: (coluna) => noMes(coluna, mes) })}) v
      left join comanda c on v.origem = 'loja' and c.id = v.comanda_id and c.tenant_id = ${tenantId}::uuid
      left join pedido_externo pe on v.origem = 'canal' and pe.id = v.pedido_id and pe.tenant_id = ${tenantId}::uuid
     group by 1, 2, 3`)).map((l) => ({ ...doCanal(l), taxaDeServico: inteiro(l.taxa) }));

  const recebido = await lerRecebido(ex, r, (coluna) => noMes(coluna, mes));

  const cancelamentos = linhas(await ex.execute(sql`
    select x.loja, x.canal, x.dia, count(*)::int as quantos, round(coalesce(sum(x.total), 0) * 100)::bigint as centavos
      from (select c.unidade_id::text as loja, ${CANAL_DA_COMANDA} as canal, ${diaDe('c.cancelada_em')} as dia, c.total
              from comanda c
             where c.tenant_id = ${tenantId}::uuid and c.status = 'cancelada' and ${noMes('c.cancelada_em', mes)}) x
     group by 1, 2, 3`)).map(doCanal);

  // O desconto que a loja bancou nos pedidos que valem, na conta da conferência de valores. O balcão não grava desconto à parte: o preço
  // da venda já é o cobrado.
  const descontos = linhas(await ex.execute(sql`
    select pe.unidade_id::text as loja, lower(pe.canal) as canal, ${diaDe('pe.criado_em')} as dia,
           count(*) filter (where d.valor > 0)::int as quantos, round(sum(d.valor) * 100)::bigint as centavos
      from pedido_externo pe cross join lateral (select ${descontoLojaProduto('pe')} as valor) d
     where pe.tenant_id = ${tenantId}::uuid and ${pedidoVale('pe')} and ${noMes('pe.criado_em', mes)} and pe.valor_bruto is not null
     group by 1, 2, 3 having sum(d.valor) <> 0`)).map(doCanal);

  const abertas = linhas(await ex.execute(sql`
    select c.unidade_id::text as loja, count(*)::int as n from comanda c
     where c.tenant_id = ${tenantId}::uuid and c.status = 'aberta' and ${noMes('c.aberta_em', mes)}
       and exists (select 1 from comanda_item i where i.comanda_id = c.id)
     group by 1`)).map((l) => ({ loja: lojaDe(r, l.loja), n: inteiro(l.n) }));

  const lojas = lojasComLinha(r, [vendas, recebido, cancelamentos, descontos, abertas]);
  const doLado = <T extends { loja: Loja }>(L: readonly T[], loja: Loja): T[] => L.filter((x) => x.loja.id === loja.id);
  const formasDe = (loja: Loja): Forma[] =>
    agrupar(doLado(recebido, loja), (x) => x.forma, (x): Forma => ({ forma: x.forma, nome: x.nome, centavos: 0 }), (g, x) => { g.centavos += x.centavos; })
      .filter((f) => f.centavos !== 0)
      .sort((a, b) => ordemDaForma(a.forma, b.forma));

  return {
    fatos: {
      porLoja: lojas.map((loja): VendasDaLoja => ({
        loja,
        venda: somar(doLado(vendas, loja).map((v) => v.valor)),
        formas: formasDe(loja),
        cancelamentos: somar(doLado(cancelamentos, loja).map((v) => v.valor)),
        descontos: doLado(descontos, loja).reduce((s, v) => s + v.valor.centavos, 0),
        taxaDeServico: doLado(vendas, loja).reduce((s, v) => s + v.taxaDeServico, 0),
        abertas: doLado(abertas, loja).reduce((s, v) => s + v.n, 0),
      })),
      canais: lojas.flatMap((loja) =>
        [...new Set([...doLado(vendas, loja), ...doLado(recebido, loja)].map((v) => v.canal))].sort(ordemDoCanal).map((canal): DoCanal => ({
          lojaId: loja.id, canal, nome: nomeDoCanal(canal),
          venda: somar(doLado(vendas, loja).filter((v) => v.canal === canal).map((v) => v.valor)),
          notas: { ...ZERO }, semNota: { ...ZERO },
          recebido: doLado(recebido, loja).filter((v) => v.canal === canal).reduce((s, v) => s + v.centavos, 0),
        })),
      ),
    },
    detalhe: {
      vendas: vendas.sort(porDia(r)),
      formas: agrupar(recebido, (x) => `${x.loja.id}|${x.dia}|${x.forma}`, (x) => ({ loja: x.loja, dia: x.dia, forma: x.forma, nome: x.nome, centavos: 0 }), (g, x) => { g.centavos += x.centavos; })
        .filter((f) => f.centavos !== 0)
        .sort((a, b) => ordemDaLoja(r)(a.loja, b.loja) || cmp(a.dia, b.dia) || ordemDaForma(a.forma, b.forma)),
      cancelamentos: cancelamentos.sort(porDia(r)),
      descontos: descontos.sort(porDia(r)),
    },
  };
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const porDia = (r: Recorte) => (a: DoCanalNoDia, b: DoCanalNoDia): number => ordemDaLoja(r)(a.loja, b.loja) || cmp(a.dia, b.dia) || ordemDoCanal(a.canal, b.canal);

export type Recebido = NoDia & Forma & { canal: string };

/**
 * O que cada forma recebeu, por loja, dia e canal: as comandas fechadas no período, no recorte de Relatórios › Vendas. O canal de cada
 * venda vem do pedido dela, numa consulta por canal que teve venda; o que sobra do total é da loja. A soma das partes é o total.
 */
export async function lerRecebido(ex: Executor, r: Pick<Recorte, 'tenantId' | 'lojas'>, periodo: (coluna: string) => SQL): Promise<Recebido[]> {
  const fechadas = (mais: SQL = sql``): SQL =>
    sql`from comanda c where c.tenant_id = ${r.tenantId}::uuid and c.status = 'fechada' and ${periodo('c.fechada_em')} ${mais}`;
  const ler = async (base: SQL): Promise<(NoDia & { gravada: string; centavos: number })[]> =>
    linhas(await ex.execute(sqlVendasPorForma(base, true))).map((l) => ({ loja: lojaDe(r, l.loja), dia: String(l.dia), gravada: String(l.forma), centavos: paraCentavos(l.total) }));

  const gravados = linhas(await ex.execute(sql`
    select distinct lower(pe.canal) as canal from comanda c join pedido_externo pe on pe.tenant_id = c.tenant_id and pe.comanda_id = c.id
     where c.tenant_id = ${r.tenantId}::uuid and c.status = 'fechada' and ${periodo('c.fechada_em')}`)).map((l) => String(l.canal));
  const nomesNoBanco = new Map<string, string[]>();
  for (const g of gravados) nomesNoBanco.set(chaveDoCanal(g), [...(nomesNoBanco.get(chaveDoCanal(g)) ?? []), g]);

  const total = await ler(fechadas());
  const partes: (NoDia & { gravada: string; centavos: number; canal: string })[] = [];
  for (const [canal, nomes] of nomesNoBanco) {
    const doCanal = sql`and exists (select 1 from pedido_externo pe
      where pe.tenant_id = c.tenant_id and pe.comanda_id = c.id and lower(pe.canal) in (${sql.join(nomes.map((n) => sql`${n}`), sql`, `)}))`;
    partes.push(...(await ler(fechadas(doCanal))).map((l) => ({ ...l, canal })));
  }
  const daLinha = (l: NoDia & { gravada: string }): string => `${l.loja.id}|${l.dia}|${l.gravada}`;
  const dosCanais = new Map<string, number>();
  for (const p of partes) dosCanais.set(daLinha(p), (dosCanais.get(daLinha(p)) ?? 0) + p.centavos);
  const daLoja = agrupar(total, (l) => daLinha(l), (l) => ({ ...l, centavos: 0, canal: BALCAO }), (g, l) => { g.centavos += l.centavos; })
    .map((l) => ({ ...l, centavos: l.centavos - (dosCanais.get(daLinha(l)) ?? 0) }))
    .filter((l) => l.centavos !== 0);
  return [...daLoja, ...partes].map(({ gravada, ...l }) => ({ ...l, ...formaEscrita(gravada, l.canal) }));
}
