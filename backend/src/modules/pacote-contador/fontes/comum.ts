// O QUE TODA LEITURA DO PACOTE USA: o recorte (a empresa, o mês e as lojas de quem olha), o corte do mês no relógio da operação e de qual
// loja é cada linha. Cada arquivo desta pasta lê UMA parte, pela régua da área de onde ela sai, com a empresa em todo `where` (V130).
import { sql, type SQL } from 'drizzle-orm';
import { noPeriodoAte } from '../../../common/fuso-sql';
import type { DrizzleDB } from '../../../db/drizzle.module';
import type { DaParte } from '../pacote.composicao';
import type { Loja } from '../pacote.fatos';
import { mesSeguinte, primeiroDiaDoMes } from '../pacote.prazos';
import type { OndeFica } from '../pacote.textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O banco, ou a transação aberta: dentro dela, tudo passa por ela (V136). */
export type Executor = Pick<DrizzleDB, 'execute'>;

export const linhas = (r: any): any[] => (r?.rows ?? r ?? []) as any[];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A lista para `any(…::uuid[])`, num parâmetro só (V31). */
export const listaPg = (ids: readonly string[]): string => `{${ids.join(',')}}`;
/** A lista para `any(…::text[])`: só ids e chaves nossas, sem aspas nem barra dentro. */
export const listaDeTexto = (L: readonly string[]): string => `{${L.map((x) => `"${x}"`).join(',')}}`;
export const inteiro = (v: unknown): number => Number(v ?? 0) || 0;
export const texto = (v: unknown): string | null => (v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim());

export type Recorte = {
  tenantId: string;
  mes: string;
  /** O dia de hoje no relógio da operação (V46). */
  hoje: string;
  /** As lojas que quem olha enxerga, com o nome delas. */
  lojas: Loja[];
  /** Só uma loja (a do gerente) ou, nulo, a empresa inteira. */
  loja: string | null;
};

/** O que cada leitura devolve: os fatos da parte, ou por que ela ainda não está ligada, e o detalhe que só os arquivos levam. */
export type Lida<F, D = null> = { parte: DaParte<F>; detalhe: D | null };
export const ligada = <F, D = null>(fatos: F, detalhe: D | null = null): Lida<F, D> => ({ parte: { ligada: true, fatos }, detalhe });
export const naoLigada = <F, D = null>(porque: string, onde: OndeFica | null): Lida<F, D> => ({ parte: { ligada: false, porque, onde }, detalhe: null });

/** O gerente lê só a loja dele; a linha sem loja é da empresa inteira, e só o presidente a vê. */
export const daLoja = (coluna: string, r: Pick<Recorte, 'loja'>): SQL => (r.loja ? sql`and ${sql.raw(coluna)} = ${r.loja}::uuid` : sql``);

/** Casa a loja de duas linhas do estoque. Na empresa de uma loja só, a linha gravada sem loja também é dela. */
export const mesmaLoja = (a: string, b: string, r: Pick<Recorte, 'loja' | 'lojas'>): SQL =>
  !r.loja && r.lojas.length === 1 ? sql`` : sql`and ${sql.raw(a)} is not distinct from ${sql.raw(b)}`;

/** O mês inteiro sobre a coluna de instante: o mesmo corte das telas de Relatórios, com o fim exclusivo. */
export const noMes = (coluna: string | SQL, mes: string): SQL =>
  noPeriodoAte(coluna, `${primeiroDiaDoMes(mes)} 00:00:00`, `${primeiroDiaDoMes(mesSeguinte(mes))} 00:00:00`);

/** A venda ou a nota gravada sem loja numa empresa de várias. O id não é o de uma loja: no banco vai vazio. */
export const SEM_LOJA: Readonly<Loja> = { id: 'sem-loja', nome: 'Sem loja' };
export const idDaLoja = (id: string | null | undefined): string | null => (id && UUID.test(id) ? id : null);

/** A loja de uma linha. Sem loja gravada, numa empresa de uma loja só, ela é a única. */
export function lojaDe(r: Pick<Recorte, 'lojas'>, id: unknown): Loja {
  return r.lojas.find((l) => l.id === id) ?? (!id && r.lojas.length === 1 ? r.lojas[0] : SEM_LOJA);
}

/** As lojas na ordem do cadastro; a linha sem loja fica por último. */
export const ordemDaLoja = (r: Pick<Recorte, 'lojas'>): ((a: Loja, b: Loja) => number) => {
  const pos = (l: Loja): number => { const i = r.lojas.findIndex((x) => x.id === l.id); return i < 0 ? r.lojas.length : i; };
  return (a, b) => pos(a) - pos(b);
};

/** As lojas de quem olha e, quando alguma linha veio sem loja, a "Sem loja" no fim. */
export const lojasComLinha = (r: Pick<Recorte, 'lojas'>, listas: readonly (readonly { loja: Loja }[])[]): Loja[] =>
  listas.some((L) => L.some((x) => x.loja.id === SEM_LOJA.id)) ? [...r.lojas, SEM_LOJA] : r.lojas;

/** Junta por chave, na ordem em que cada uma aparece. */
export function agrupar<T, G>(L: readonly T[], chave: (x: T) => string, novo: (x: T) => G, soma: (g: G, x: T) => void): G[] {
  const m = new Map<string, G>();
  for (const x of L) {
    const k = chave(x);
    let g = m.get(k);
    if (g === undefined) m.set(k, (g = novo(x)));
    soma(g, x);
  }
  return [...m.values()];
}

/**
 * O recorte de um mês: as lojas de agora e a que foi excluída no meio dele (as vendas dela são do mês). `loja` é a do gerente; na empresa de uma
 * loja só, a linha gravada sem loja também é dela, e o recorte é o da empresa. Nulo: a loja pedida não é desta empresa.
 */
export async function lerRecorte(ex: Executor, o: Pick<Recorte, 'tenantId' | 'mes' | 'hoje' | 'loja'>): Promise<Recorte | null> {
  const todas = linhas(await ex.execute(sql`
    select id::text as id, nome from unidade
     where tenant_id = ${o.tenantId}::uuid and (deleted_at is null or ${noPeriodoAte('deleted_at', `${primeiroDiaDoMes(o.mes)} 00:00:00`, null)})
     order by created_at, id`)).map((l): Loja => ({ id: String(l.id), nome: String(l.nome ?? 'Loja').trim() || 'Loja' }));
  if (!o.loja) return { ...o, lojas: todas };
  const lojas = todas.filter((l) => l.id === o.loja);
  return lojas.length ? { ...o, lojas, loja: todas.length > 1 ? o.loja : null } : null;
}
