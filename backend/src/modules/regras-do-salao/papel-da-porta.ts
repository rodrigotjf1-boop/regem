import { sql } from 'drizzle-orm';
import { precosGravados } from '../cardapio-papel/folha';
import { linhas, type Executor } from './salao.comum';

// O QUE O PAPEL DA FOTO DIZIA: os preços da folha do Cardápio de papel (mig 616) que valia na hora da foto. A foto não é lida por ninguém: quem
// sabe o preço é a folha que a loja baixou. Sem folha, ou com o papel feito fora do Regem, nada se afirma.

/** Uma foto da lista da porta ou do braile: o instante dela e o papel que ela mostra. */
export interface FotoDoPapel {
  id: string;
  folha: 'porta' | 'braile';
  /** O instante da foto, em ISO. */
  em: string;
}
/** A chave do preço (`p:<produto>` ou `v:<produto>:<variação>`) e os centavos do papel. */
export type PrecosDoPapel = ReadonlyMap<string, number>;

/** De cada foto, os preços do papel: a última folha de cada recorte do cardápio que saiu antes dela. */
export async function precosDasFotos(ex: Executor, tenantId: string, fotos: readonly FotoDoPapel[]): Promise<Map<string, PrecosDoPapel>> {
  const saida = new Map<string, Map<string, number>>();
  if (!fotos.length) return saida;
  const lidas = linhas(
    await ex.execute(sql`
      select f.id, p.precos
        from jsonb_to_recordset(${JSON.stringify(fotos)}::jsonb) as f(id text, folha text, em timestamptz)
       cross join lateral (
         select distinct on (c.chave) c.precos, c.criado_em
           from cardapio_papel c
          where c.tenant_id = ${tenantId}::uuid and c.tipo = f.folha and c.criado_em <= f.em
          order by c.chave, c.criado_em desc, c.id desc) p
       order by f.id, p.criado_em`),
  );
  for (const l of lidas) {
    const precos = saida.get(l.id) ?? new Map<string, number>();
    // O adicional sai pelo nome, sem o id: não dá para dizer de que item é.
    for (const x of precosGravados(l.precos)) if (/^[pv]:/.test(x.c) && x.p.length === 1) precos.set(x.c, x.p[0]);
    saida.set(l.id, precos);
  }
  return saida;
}

/** Os preços de balcão de agora dos itens que o papel mostra. O que saiu do cardápio não vem. */
export async function precosDeAgora(ex: Executor, tenantId: string, papeis: Iterable<PrecosDoPapel>): Promise<Map<string, number>> {
  const produtos = [...new Set([...papeis].flatMap((p) => [...p.keys()].map((c) => c.split(':')[1])))];
  if (!produtos.length) return new Map();
  const lidos = linhas(
    await ex.execute(sql`
      select 'p:' || p.id::text as chave, round(p.preco_venda * 100)::int as centavos
        from produto p where p.tenant_id = ${tenantId}::uuid and p.id::text = any(${`{${produtos.join(',')}}`}::text[]) and p.deleted_at is null
      union all
      select 'v:' || v.produto_id::text || ':' || v.id::text, round(v.preco_venda * 100)::int
        from produto_variacao v where v.tenant_id = ${tenantId}::uuid and v.produto_id::text = any(${`{${produtos.join(',')}}`}::text[]) and v.deleted_at is null`),
  );
  return new Map(lidos.map((l) => [String(l.chave), Number(l.centavos)]));
}

/** Algum preço do papel é diferente do de agora. O item que saiu do cardápio não é preço diferente. */
export const precoMudou = (papel: PrecosDoPapel | undefined, agora: ReadonlyMap<string, number>): boolean =>
  [...(papel ?? [])].some(([chave, centavos]) => {
    const hoje = agora.get(chave);
    return hoje !== undefined && hoje !== centavos;
  });
