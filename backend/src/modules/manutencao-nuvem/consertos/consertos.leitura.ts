import { sql } from 'drizzle-orm';
import { ehExposto, ehTipoDeEquipamento, medidasQueValem, pontasDoMes, relogioDaLoja, type RelogioDaLoja, vezesForaDaFaixa } from '../../cozinha/cozinha-contas';
import { lerMedidas } from '../../cozinha/cozinha-dados';
import type { AparelhoLido } from '../../manutencao/manutencao-dados';
import { emMs, type Executor, instante, linhas, listaPg, type Loja, lojasComARotina } from '../../manutencao/manutencao.comum';
import type { ValorNoDia } from './conta-da-troca';

// O QUE CADA APARELHO JÁ TEVE (mig 641). Duas fontes, juntadas aqui e em nenhum outro lugar:
//  • o que alguém anotou (`aparelho_anotacao`, só acréscimo): o conserto com a peça e o preço, o preço de um novo, a decisão e o "desfez";
//  • o pedido de conserto que terminou (`pedido_manutencao`) e ninguém anotou: conta como conserto, sem preço. Um conserto por pedido.
// A conta (`conta-da-troca.ts`) e as frases (`consertos.tela.ts`) partem desta história.

export type TipoDaAnotacao = 'conserto' | 'preco_novo' | 'decisao' | 'desfez';
export type Decisao = 'consertar' | 'trocar';

export interface AnotacaoLida {
  id: string;
  ordem: number;
  aparelhoId: string;
  tipo: TipoDaAnotacao;
  dia: string | null;
  valorCentavos: number | null;
  peca: string | null;
  pedidoId: string | null;
  decisao: Decisao | null;
  pct: number | null;
  desfazId: string | null;
  por: string | null;
  porNome: string | null;
  em: number;
}

const texto = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

export async function lerAnotacoes(ex: Executor, tenantId: string, aparelhos: readonly string[]): Promise<Map<string, AnotacaoLida[]>> {
  const de = new Map<string, AnotacaoLida[]>(aparelhos.map((a) => [a, []]));
  if (!aparelhos.length) return de;
  const lidas = linhas(
    await ex.execute(sql`
      select a.id::text as id, a.ordem::text as ordem, a.aparelho_id::text as "aparelhoId", a.tipo, a.dia::text as dia, a.valor_centavos::text as "valorCentavos", a.peca,
             a.pedido_id::text as "pedidoId", a.decisao, a.pct, a.desfaz_id::text as "desfazId", a.por::text as por, a.por_nome as "porNome", ${emMs(sql`a.criado_em`)} as em
        from aparelho_anotacao a
       where a.tenant_id = ${tenantId}::uuid and a.aparelho_id = any(${listaPg(aparelhos)}::uuid[])
       order by a.ordem`),
  );
  for (const l of lidas)
    de.get(String(l.aparelhoId))?.push({
      id: String(l.id),
      ordem: Number(l.ordem),
      aparelhoId: String(l.aparelhoId),
      tipo: l.tipo,
      dia: texto(l.dia),
      valorCentavos: num(l.valorCentavos),
      peca: texto(l.peca),
      pedidoId: texto(l.pedidoId),
      decisao: l.decisao ?? null,
      pct: num(l.pct),
      desfazId: texto(l.desfazId),
      por: texto(l.por),
      porNome: texto(l.porNome),
      em: Number(l.em),
    });
  return de;
}

/** O pedido de conserto do aparelho que terminou, e quando. */
export interface PedidoTerminado {
  id: string;
  aparelhoId: string;
  titulo: string;
  em: number;
}

/** Só o que terminou inteiro: o "resolvido em parte" ainda não é um conserto feito. `desde` = a partir deste instante. */
export async function lerPedidosTerminados(ex: Executor, tenantId: string, aparelhos: readonly string[], desde: number | null = null): Promise<PedidoTerminado[]> {
  if (!aparelhos.length) return [];
  return linhas(
    await ex.execute(sql`
      select p.id::text as id, p.aparelho_id::text as "aparelhoId", p.titulo, ${emMs(sql`coalesce(p.resolvido_em, p.updated_at)`)} as em
        from pedido_manutencao p
       where p.tenant_id = ${tenantId}::uuid and p.aparelho_id = any(${listaPg(aparelhos)}::uuid[]) and p.status = 'concluido' and p.deleted_at is null
         ${desde === null ? sql`` : sql`and coalesce(p.resolvido_em, p.updated_at) >= ${instante(desde)}`}
       order by coalesce(p.resolvido_em, p.updated_at) desc, p.id`),
  ).map((l) => ({ id: String(l.id), aparelhoId: String(l.aparelhoId), titulo: String(l.titulo ?? '').trim(), em: Number(l.em) }));
}

// ───────────────────────────────────────────── a história de um aparelho ─────────────────────

export interface ConsertoNaHistoria {
  /** Nulo = é o pedido que terminou e ninguém anotou. */
  anotacaoId: string | null;
  pedidoId: string | null;
  /** O pedido que o abriu, quando a pessoa disse qual é. */
  pedido: string | null;
  dia: string;
  peca: string | null;
  /** Nulo = ninguém disse quanto custou. */
  valorCentavos: number | null;
  por: string | null;
  porNome: string | null;
  em: number;
}

export interface HistoriaDoAparelho {
  /** Muda a cada anotação: é o que a tela devolve ao gravar. */
  versao: string;
  /** Os que valem, do mais novo para o mais antigo. */
  consertos: ConsertoNaHistoria[];
  /** O último preço de um novo igual que alguém informou, e quem o informou. */
  novo: (ValorNoDia & { id: string; por: string | null; porNome: string | null; em: number }) | null;
  /** A última decisão que ninguém desfez. */
  decisao: { id: string; decisao: Decisao; pct: number; dia: string; porNome: string | null; em: number } | null;
  /** Os pedidos que terminaram e ninguém anotou. */
  semAnotar: (PedidoTerminado & { dia: string })[];
}

export const versaoDaHistoria = (anotacoes: readonly Pick<AnotacaoLida, 'ordem'>[]): string =>
  `${anotacoes.length ? Math.max(...anotacoes.map((a) => a.ordem)) : 0}-${anotacoes.length}`;

/** As que valem: nenhuma outra a desfez. */
export function asQueValem(anotacoes: readonly AnotacaoLida[]): AnotacaoLida[] {
  const desfeitas = new Set(anotacoes.flatMap((a) => (a.tipo === 'desfez' && a.desfazId ? [a.desfazId] : [])));
  return anotacoes.filter((a) => a.tipo !== 'desfez' && !desfeitas.has(a.id));
}

export function historiaDe(anotacoes: readonly AnotacaoLida[], terminados: readonly PedidoTerminado[], relogio: Pick<RelogioDaLoja, 'dia'>): HistoriaDoAparelho {
  const valem = asQueValem(anotacoes);
  const ultima = (tipo: TipoDaAnotacao) => valem.filter((a) => a.tipo === tipo).pop();
  const pedidos = new Map(terminados.map((p) => [p.id, p]));
  const anotados = valem
    .filter((a) => a.tipo === 'conserto')
    .map(
      (a): ConsertoNaHistoria => ({
        anotacaoId: a.id,
        pedidoId: a.pedidoId,
        pedido: (a.pedidoId && pedidos.get(a.pedidoId)?.titulo) || null,
        dia: a.dia!,
        peca: a.peca,
        valorCentavos: a.valorCentavos,
        por: a.por,
        porNome: a.porNome,
        em: a.em,
      }),
    );
  const jaAnotados = new Set(anotados.map((c) => c.pedidoId));
  const semAnotar = terminados.filter((p) => !jaAnotados.has(p.id)).map((p) => ({ ...p, dia: relogio.dia(p.em) }));
  const consertos = [
    ...anotados,
    ...semAnotar.map((p): ConsertoNaHistoria => ({ anotacaoId: null, pedidoId: p.id, pedido: p.titulo, dia: p.dia, peca: null, valorCentavos: null, por: null, porNome: null, em: p.em })),
  ].sort((a, b) => (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : b.em - a.em));
  const novo = ultima('preco_novo');
  const decisao = ultima('decisao');
  return {
    versao: versaoDaHistoria(anotacoes),
    consertos,
    novo: novo ? { id: novo.id, valorCentavos: novo.valorCentavos!, dia: novo.dia!, por: novo.por, porNome: novo.porNome, em: novo.em } : null,
    decisao: decisao ? { id: decisao.id, decisao: decisao.decisao!, pct: decisao.pct!, dia: decisao.dia!, porNome: decisao.porNome, em: decisao.em } : null,
    semAnotar,
  };
}

// ───────────────────────────────────────────── fora da faixa no mês ──────────────────────────

/**
 * Quantas vezes cada aparelho saiu da faixa neste mês, nas lojas que medem a temperatura: a mesma conta da gaveta da cozinha, que é quem
 * propõe abrir o pedido de conserto (a vez que começou antes e segue fora conta no mês em que foi medida). Só as medidas do mês são lidas.
 */
export async function lerVezesForaNoMes(
  ex: Executor,
  tenantId: string,
  lojas: readonly Loja[],
  aparelhos: readonly Pick<AparelhoLido, 'id' | 'lojaId' | 'tipo'>[],
  agora: number,
): Promise<Map<string, number>> {
  const vezes = new Map<string, number>();
  const comMedida = lojas.filter((l) => aparelhos.some((a) => a.lojaId === l.id && ehTipoDeEquipamento(a.tipo)));
  for (const loja of await lojasComARotina(ex, tenantId, comMedida)) {
    const relogio = relogioDaLoja(loja.fuso);
    const { de } = pontasDoMes(relogio.dia(agora).slice(0, 7), relogio);
    const medidas = await lerMedidas(ex, tenantId, loja.id, de, agora + 1);
    for (const a of aparelhos) {
      if (a.lojaId !== loja.id || !ehTipoDeEquipamento(a.tipo)) continue;
      const n = vezesForaDaFaixa(medidasQueValem(medidas.filter((m) => m.aparelhoId === a.id)), ehExposto(a.tipo), relogio).length;
      if (n) vezes.set(a.id, n);
    }
  }
  return vezes;
}
