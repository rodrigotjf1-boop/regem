import { sql } from 'drizzle-orm';
import { linhas, type Executor, type Loja } from './compras-prontas.comum';
import { lerInsumos } from './insumos-da-loja.leitura';

// O QUE FALTA NO CADASTRO para o pedido sair pronto: o dia em que cada fornecedor entrega, o mínimo de cada insumo e a ficha técnica de
// cada produto (é dela que sai o consumo). Sem o dia de entrega não há conta nenhuma, e os pedidos seguem como sempre.

export type OQueFalta = {
  /** Os que vendem algum insumo da loja e ainda não têm dia de entrega. `nomes`: os primeiros. */
  fornecedores: { quantos: number; nomes: string[] };
  /** Nenhum fornecedor tem o dia ainda: a tela mostra o caminho inteiro. Com algum, nulo. */
  comeco: { semMinimo: number; semFicha: number } | null;
};

const NOMES_NA_TELA = 3;

/** `loja` nula: a empresa inteira. */
export async function lerOQueFalta(ex: Executor, tenantId: string, loja: Pick<Loja, 'id' | 'sozinha'> | null): Promise<OQueFalta | null> {
  const so = loja && !loja.sozinha ? loja.id : null;
  const fornecedores = linhas(
    await ex.execute(sql`
      with daqui as (
        select i.id, i.fornecedor_id from item_estoque i
         where i.tenant_id = ${tenantId}::uuid and i.deleted_at is null ${so ? sql`and (i.unidade_id = ${so}::uuid or i.unidade_id is null)` : sql``}
      ), vendem as (
        select fornecedor_id as id from daqui where fornecedor_id is not null
        union
        select l.fornecedor_id from item_fornecedor l join daqui i on i.id = l.item_id where l.tenant_id = ${tenantId}::uuid
      )
      select f.nome, coalesce(cardinality(c.dias), 0) > 0 as tem_dia, v.id is not null as vende
        from fornecedor f
        left join vendem v on v.id = f.id
        left join compra_fornecedor c on c.fornecedor_id = f.id and c.tenant_id = f.tenant_id
       where f.tenant_id = ${tenantId}::uuid and f.deleted_at is null
       order by lower(f.nome), f.id`),
  );
  const semDia = fornecedores.filter((f) => f.vende && !f.tem_dia).map((f) => String(f.nome ?? ''));
  const dosFornecedores = { quantos: semDia.length, nomes: semDia.slice(0, NOMES_NA_TELA) };
  if (fornecedores.some((f) => f.tem_dia)) return semDia.length ? { fornecedores: dosFornecedores, comeco: null } : null;

  const insumos = await lerInsumos(ex, tenantId, { id: so ?? '', sozinha: !so });
  const [p] = linhas(
    await ex.execute(sql`
      select count(*)::int as quantos from produto p
       where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ativo and p.tipo <> 'combo' and p.ficha_id is null and p.item_id is null
         ${so ? sql`and (p.unidade_id = ${so}::uuid or p.unidade_id is null)` : sql``}`),
  );
  return {
    fornecedores: dosFornecedores,
    comeco: { semMinimo: insumos.filter((i) => (i.principal || i.ligados.length) && !(i.minimo > 0)).length, semFicha: Number(p?.quantos ?? 0) },
  };
}
