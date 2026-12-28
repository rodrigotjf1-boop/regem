// OS ARQUIVOS OFICIAIS, COMO A SEFAZ OS DEVOLVEU: a nota com o protocolo, o evento e a inutilização das emitidas, e a nota inteira de cada compra.
// Saem da lista que o pacote guardou no dia do envio, um lote de cada vez: o mês de uma empresa grande não cabe na memória.
import { sql, type SQL } from 'drizzle-orm';
import type { NoZip } from '../../../common/zip';
import type { Loja } from '../pacote.fatos';
import { linhas, listaPg, lojaDe, SEM_LOJA, type Executor, type Recorte } from './comum';
import type { OficiaisEmitidas } from './notas-emitidas';

/** Um arquivo oficial, com a loja dele. */
export type Oficial = NoZip & { loja: Loja };
export type DeQuem = Pick<Recorte, 'tenantId' | 'lojas'>;

const POR_LOTE = 200;

/** A linha `n` é da loja `so`? A mesma resposta do `lojaDe`: a sem loja é da única que existe e, numa empresa de várias, fica à parte. Nulo: todas. */
function daquela(so: string | null, r: DeQuem): SQL {
  if (!so) return sql``;
  const unica = r.lojas.length === 1;
  return so === SEM_LOJA.id
    ? sql`and (n.unidade_id <> all(${listaPg(r.lojas.map((l) => l.id))}::uuid[]) ${unica ? sql`` : sql`or n.unidade_id is null`})`
    : sql`and (n.unidade_id = ${so}::uuid ${unica ? sql`or n.unidade_id is null` : sql``})`;
}

/** Os textos de uma lista de ids, na ordem dela e em lotes. `sai` recebe o lote e traz `id`, `loja`, `nome` e `xml`. */
async function* emLotes(ex: Executor, r: DeQuem, ids: readonly string[], sai: (lote: SQL) => SQL): AsyncGenerator<Oficial> {
  for (let i = 0; i < ids.length; i += POR_LOTE) {
    const lote = ids.slice(i, i + POR_LOTE);
    const lidos = new Map(linhas(await ex.execute(sai(sql`any(${listaPg(lote)}::uuid[])`))).map((l) => [String(l.id), l]));
    for (const id of lote) {
      const l = lidos.get(id);
      if (l?.xml) yield { loja: lojaDe(r, l.loja), nome: String(l.nome), conteudo: String(l.xml) };
    }
  }
}

/** As notas autorizadas e canceladas, os eventos delas e os números inutilizados: de uma loja ou de todas. */
export async function* oficiaisEmitidas(ex: Executor, r: DeQuem, lista: OficiaisEmitidas, so: string | null = null): AsyncGenerator<Oficial> {
  const [t, daqui] = [sql`${r.tenantId}::uuid`, daquela(so, r)];
  yield* emLotes(ex, r, lista.notas, (lote) => sql`
    select n.id::text as id, n.unidade_id::text as loja, coalesce(n.chave, n.serie || '-' || n.numero) || '-procNFe.xml' as nome, n.xml
      from nota_fiscal n where n.tenant_id = ${t} and n.id = ${lote} ${daqui}`);
  yield* emLotes(ex, r, lista.eventos, (lote) => sql`
    select e.id::text as id, n.unidade_id::text as loja, e.chave || '-' || e.tp_evento || '-' || e.n_seq || '-procEventoNFe.xml' as nome, e.xml
      from fiscal_evento e join nota_fiscal n on n.id = e.nota_id and n.tenant_id = e.tenant_id where e.tenant_id = ${t} and e.id = ${lote} ${daqui}`);
  yield* emLotes(ex, r, lista.inutilizacoes, (lote) => sql`
    select n.id::text as id, n.unidade_id::text as loja, 'inutilizacao-serie-' || n.serie || '-de-' || n.numero_inicial || '-a-' || n.numero_final || '-procInutNFe.xml' as nome, n.xml
      from fiscal_inutilizacao n where n.tenant_id = ${t} and n.id = ${lote} ${daqui}`);
}

/** As notas de compra que chegaram com o arquivo inteiro. */
export const oficiaisDeCompra = (ex: Executor, r: DeQuem, notas: readonly string[]): AsyncGenerator<Oficial> =>
  emLotes(ex, r, notas, (lote) => sql`
    select n.id::text as id, n.unidade_id::text as loja, n.chave || '-procNFe.xml' as nome, n.xml_completo as xml
      from nota_compra n where n.tenant_id = ${r.tenantId}::uuid and n.id = ${lote}`);
