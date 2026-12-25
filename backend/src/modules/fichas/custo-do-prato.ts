import { sql } from 'drizzle-orm';
import type { CanalDaFicha } from '../../common/embalagem-da-ficha';
import { sqlPrecoDoCardapio } from '../../common/preco-do-canal';
import { custoTotalFicha, fichaComCustoCompleto, type FichaCusto } from '../../common/regras-negocio';
import type { DrizzleDB } from '../../db/drizzle.module';
import { fichaCustoDe, type carregarEstruturaDasFichas } from './fichas-carga';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUANTO CUSTA UM PRATO, com o preço de cada insumo dado por quem chama.
//
// A conta é a das Fichas técnicas (`custoTotalFicha`), e é uma só: quem pergunta muda o preço que entra nela, nunca a soma. Estoque ›
// Preços pergunta duas vezes, com o preço da nota anterior e com o da última, e a diferença é o que a alta tirou do prato.
//
// O custo digitado no cadastro do produto (`preco_custo`) não entra: ele não anda com o preço do insumo, e o prato pareceria igual.

export type EstruturaDasFichas = Awaited<ReturnType<typeof carregarEstruturaDasFichas>>;

/** O que sai do estoque a cada unidade vendida: `fator` porções da ficha ou, no produto que se revende como veio, `fator` do insumo. */
export type FeitoDe = { fichaId: string | null; itemId: string | null; fator: number };

/** Em reais por unidade vendida. `completo` falso: falta o custo de algum ingrediente, e a margem dele seria falsa. */
export type CustoDoPrato = { custo: number; completo: boolean };

/** A conta de todos os pratos com os mesmos preços: monta as fichas uma vez e responde por qualquer um. */
export function contaDosPratos(
  e: Pick<EstruturaDasFichas, 'fichas' | 'ings' | 'fichaDoItem' | 'mesmaEmbalagem'>,
  custoDoInsumo: (itemId: string) => number,
  canal: CanalDaFicha = 'balcao',
): (p: FeitoDe) => CustoDoPrato {
  const daFicha = new Map<string, any[]>();
  for (const i of e.ings) {
    const lista = daFicha.get(i.fichaId);
    if (lista) lista.push(i);
    else daFicha.set(i.fichaId, [i]);
  }
  const mapa: Record<string, FichaCusto> = {};
  for (const f of e.fichas) mapa[f.id] = fichaCustoDe(f, daFicha.get(f.id) ?? [], e.fichaDoItem, custoDoInsumo);
  // O que se revende como veio é uma ficha de uma linha só: a mesma conta, também para o que é feito na loja.
  const revenda = (itemId: string): string => {
    const id = `insumo:${itemId}`;
    mapa[id] ??= fichaCustoDe({ rendimento: 1 }, [{ itemId, quantidade: 1, fatorCorrecao: 1 }], e.fichaDoItem, custoDoInsumo);
    return id;
  };
  return ({ fichaId, itemId, fator }) => {
    const id = fichaId && mapa[fichaId] ? fichaId : itemId ? revenda(itemId) : null;
    if (!id || !(fator > 0)) return { custo: 0, completo: false };
    return {
      custo: (custoTotalFicha(id, mapa, canal, e.mesmaEmbalagem) / mapa[id].rendimento) * fator,
      completo: fichaComCustoCompleto(id, mapa, canal, e.mesmaEmbalagem),
    };
  };
}

/**
 * Quanto de um insumo vai em cada prato, na unidade do estoque: direto, pela sub-receita ou pelo que é feito na loja. É a mesma conta com
 * o insumo valendo 1 e o resto, nada. A margem de perda fica fora: ela é custo, e não o que a ficha manda pôr.
 */
export function quantoVaiNoPrato(
  e: Pick<EstruturaDasFichas, 'fichas' | 'ings' | 'fichaDoItem' | 'mesmaEmbalagem'>,
  itemId: string,
  canal: CanalDaFicha = 'balcao',
): (p: FeitoDe) => number {
  const conta = contaDosPratos(
    { ...e, fichas: e.fichas.map((f) => ({ ...f, margemPerda: 0 })), ings: e.ings.map((i) => ({ ...i, custoUnitario: 0 })) },
    (id) => (id === itemId ? 1 : 0),
    canal,
  );
  return (p) => conta(p).custo;
}

export type Prato = FeitoDe & {
  produtoId: string;
  variacaoId: string | null;
  /** "Batata com queijo"; com variação, "Batata com queijo, grande". */
  nome: string;
  /** O preço no balcão e o do cardápio digital, em centavos, sem a promoção. */
  precoCentavos: number;
  cardapioCentavos: number;
  /** A loja do produto; nula, ele é de todas. */
  unidadeId: string | null;
};

/**
 * Os pratos à venda: cada variação é um, com o preço e o fator dela, como a venda baixa (`acumularProduto`). O combo fica fora: quem
 * tem ingrediente são os produtos dele, que já estão na lista.
 */
export async function lerPratos(db: Pick<DrizzleDB, 'execute'>, tenantId: string, lojaId: string | null): Promise<Prato[]> {
  const r: any = await db.execute(sql`
    select p.id::text as produto, v.id::text as variacao, p.nome, v.nome as da_variacao, p.ficha_id::text as ficha, p.item_id::text as item,
           (coalesce(v.fator_ficha, 1) * case when p.ficha_id is null then coalesce(nullif(p.item_fator, 0), 1) else 1 end)::float8 as fator,
           round(case when v.id is null then p.preco_venda else v.preco_venda end * 100)::float8 as preco,
           round(case when v.id is null then ${sqlPrecoDoCardapio('p')} else ${sqlPrecoDoCardapio('v')} end * 100)::float8 as cardapio,
           p.unidade_id::text as loja
      from produto p
      left join produto_variacao v on v.produto_id = p.id and v.tenant_id = p.tenant_id and v.ativo and v.deleted_at is null
     where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null and p.ativo and p.tipo <> 'combo'
       and (p.ficha_id is not null or p.item_id is not null)
       ${lojaId ? sql`and (p.unidade_id = ${lojaId}::uuid or p.unidade_id is null)` : sql``}
     order by lower(p.nome), p.id, v.created_at, v.id`);
  return ((r?.rows ?? r) as any[]).map((l) => ({
    produtoId: l.produto,
    variacaoId: l.variacao ?? null,
    nome: l.variacao ? `${l.nome}, ${l.da_variacao}` : l.nome,
    fichaId: l.ficha ?? null,
    itemId: l.ficha ? null : (l.item ?? null),
    fator: Number(l.fator),
    precoCentavos: Number(l.preco),
    cardapioCentavos: Number(l.cardapio),
    unidadeId: l.loja ?? null,
  }));
}
