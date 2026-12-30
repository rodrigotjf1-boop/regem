import { sql } from 'drizzle-orm';
import { linhaEntra, type CanalDaFicha } from '../../common/embalagem-da-ficha';
import { noFuso } from '../../common/fuso-sql';
import { custoTotalFicha, fichaComCustoCompleto, type FichaCusto, type IngredienteCusto } from '../../common/regras-negocio';
import { contaDosPratos, type EstruturaDasFichas, type FeitoDe } from '../fichas/custo-do-prato';
import { fichaCustoDe } from '../fichas/fichas-carga';
import { agruparProdutosDosCombos, criarResolvedorDeCusto, type FonteDoCusto, type ProdutosDosCombos } from '../produto/custo-do-combo';
import type { Lugar } from './conta-do-prato';
import { linhas, type Executor } from './lucro.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CADASTRO E O CUSTO DE CADA PRATO, por loja. O custo é o da calculadora de preço e da lista do cardápio: o digitado vence; o combo é a
// soma dos produtos dele; depois a ficha técnica e, no que se revende como veio, o custo médio do estoque. A soma da ficha é a das Fichas
// técnicas (`contaDosPratos`). O que falta não vale zero: o prato sai sem custo, com o que falta pelo nome (LP-3).

/** Uma linha do cadastro: o produto ou, quando ele tem variações, cada uma delas. */
export type LinhaDoCadastro = FeitoDe & {
  /** `produto` ou `produto:variação`: o nome do prato nas rotas e na trilha. */
  id: string;
  produtoId: string;
  variacaoId: string | null;
  nome: string;
  ativo: boolean;
  combo: boolean;
  grupoId: string | null;
  grupo: string | null;
  /** A loja do produto; nula, ele é de todas. */
  lojaId: string | null;
  nomeDoItem: string | null;
  /** O custo digitado no cadastro, em reais, já vezes a variação. Zero digitado é zero, e não "em branco". */
  digitado: number | null;
  /** Em reais, como estão gravados; o da variação, quando é uma. A promoção só existe no produto sem variação. */
  venda: number;
  cardapio: number | null;
  promocao: number | null;
  /** No ar em cada lugar: o pausado não está. */
  noBalcao: boolean;
  noCardapio: boolean;
  noIfood: boolean;
  na99: boolean;
  precoIfood: number | null;
  preco99: number | null;
  /** O preço mudado aqui chega ao aplicativo: o produto está marcado lá (mesmo pausado) e tem código. Sem isso, ele fica só no Regem. */
  vaiAoIfood: boolean;
  vaiA99: boolean;
  destaque: boolean;
  criadoEm: string;
};

const numeroOuNulo = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

/**
 * Os produtos vivos da empresa, cada variação ativa numa linha, e o inativo também: ele pode ser parte de um combo. O produto com variação
 * que está num aplicativo ganha uma linha dele mesmo, só para lá: nos aplicativos o Regem tem um preço por produto, e não um por variação.
 */
export async function lerCadastro(ex: Executor, tenantId: string): Promise<LinhaDoCadastro[]> {
  const noApp = (marcado: string, canal: string) => sql.raw(`(${marcado} and not jsonb_exists(coalesce(p.canais_pausados, '[]'::jsonb), '${canal}'))`);
  const r = await ex.execute(sql`
    select p.id::text as produto, v.id::text as variacao, p.nome, v.nome as da_variacao, p.ativo, p.tipo = 'combo' as combo,
           c.id::text as grupo_id, c.nome as grupo, p.unidade_id::text as loja, p.ficha_id::text as ficha, p.item_id::text as item, ie.nome as nome_do_item,
           coalesce(v.fator_ficha, 1)::float8 as da_ficha, (case when p.ficha_id is null then coalesce(nullif(p.item_fator, 0), 1) else 1 end)::float8 as do_item,
           p.preco_custo::float8 as digitado, p.preco_venda::float8 as venda, p.preco_cardapio::float8 as cardapio, p.preco_promocional::float8 as promocao,
           v.preco_venda::float8 as v_venda, v.preco_cardapio::float8 as v_cardapio, p.disponivel_balcao, p.disponivel_cardapio,
           ${noApp('p.no_ifood', 'ifood')} as no_ifood, ${noApp('p.na_99', '99food')} as na_99, p.preco_ifood::float8 as preco_ifood, p.preco_99::float8 as preco_99, p.destaque,
           p.no_ifood and coalesce(p.codigo, '') <> '' as vai_ao_ifood, p.na_99 and coalesce(p.codigo, '') <> '' as vai_a_99, ${noFuso('p.created_at')}::date::text as criado
      from produto p
      left join produto_variacao v on v.produto_id = p.id and v.tenant_id = p.tenant_id and v.ativo and v.deleted_at is null
      left join categoria_produto c on c.id = p.categoria_id and c.tenant_id = p.tenant_id and c.deleted_at is null
      left join item_estoque ie on ie.id = p.item_id and ie.tenant_id = p.tenant_id
     where p.tenant_id = ${tenantId}::uuid and p.deleted_at is null
     order by lower(p.nome), p.id, v.created_at, v.id`);
  const saida: LinhaDoCadastro[] = [];
  const comLinhaDoApp = new Set<string>();
  for (const l of linhas(r)) {
    const doProduto: LinhaDoCadastro = {
      id: l.produto, produtoId: l.produto, variacaoId: null, nome: l.nome, ativo: !!l.ativo, combo: !!l.combo,
      grupoId: l.grupo_id ?? null, grupo: l.grupo ?? null, lojaId: l.loja ?? null,
      fichaId: l.ficha ?? null, itemId: l.ficha ? null : (l.item ?? null), fator: Number(l.do_item), nomeDoItem: l.nome_do_item ?? null,
      digitado: numeroOuNulo(l.digitado), venda: Number(l.venda ?? 0), cardapio: numeroOuNulo(l.cardapio), promocao: numeroOuNulo(l.promocao),
      noBalcao: !!l.disponivel_balcao, noCardapio: !!l.disponivel_cardapio, noIfood: !!l.no_ifood, na99: !!l.na_99,
      precoIfood: numeroOuNulo(l.preco_ifood), preco99: numeroOuNulo(l.preco_99), vaiAoIfood: !!l.vai_ao_ifood, vaiA99: !!l.vai_a_99, destaque: !!l.destaque, criadoEm: l.criado,
    };
    if (!l.variacao) {
      saida.push(doProduto);
      continue;
    }
    // Uma vez por produto, também para o que não está num aplicativo: o combo soma o custo do produto, nunca o de uma variação.
    if (!comLinhaDoApp.has(l.produto)) {
      comLinhaDoApp.add(l.produto);
      saida.push({ ...doProduto, noBalcao: false, noCardapio: false, promocao: null });
    }
    saida.push({
      ...doProduto, id: `${l.produto}:${l.variacao}`, variacaoId: l.variacao, nome: `${l.nome}, ${l.da_variacao}`,
      fator: doProduto.fator * Number(l.da_ficha), digitado: doProduto.digitado === null ? null : doProduto.digitado * Number(l.da_ficha),
      venda: Number(l.v_venda ?? 0), cardapio: numeroOuNulo(l.v_cardapio), promocao: null, noIfood: false, na99: false, precoIfood: null, preco99: null, vaiAoIfood: false, vaiA99: false,
    });
  }
  return saida;
}

export async function lerCombos(ex: Executor, tenantId: string): Promise<ProdutosDosCombos> {
  return agruparProdutosDosCombos(
    linhas(await ex.execute(sql`
      select combo_produto_id::text as combo, componente_produto_id::text as componente, quantidade
        from produto_combo_item where tenant_id = ${tenantId}::uuid and deleted_at is null
       order by created_at, id`)),
  );
}

// ─── O custo ─────────────────────────────────────────────────────────────────

/** Por que um prato está sem custo, e o nome do que falta. */
export type Falta = {
  /** `sem_ficha`: nem ficha, nem produto do estoque, nem custo digitado. `insumo`: a ficha tem linha sem custo. `zerado`: o custo dá zero. */
  motivo: 'sem_ficha' | 'ficha_vazia' | 'insumo' | 'combo' | 'zerado';
  nomes: string[];
  fichaId: string | null;
  /** O nome da ficha, que pode ser outro que o do prato: é por ele que a tela a abre em Fichas técnicas. */
  ficha: string | null;
};
/** Em reais por unidade vendida, com a embalagem da venda; `null`, falta. */
export type CustoDaVenda = { custo: number; fonte: FonteDoCusto } | null;
export type CanalDoCusto = 'balcao' | 'delivery';
export const canalDo = (lugar: Lugar): CanalDoCusto => (lugar === 'balcao' ? 'balcao' : 'delivery');

export type CustosDaLoja = {
  custo(p: LinhaDoCadastro, canal: CanalDoCusto): CustoDaVenda;
  /** Só para quem não tem custo no canal. */
  falta(p: LinhaDoCadastro, canal: CanalDoCusto): Falta;
};

/** Uma linha com tudo: o que falta numa ficha se acha linha a linha, ao lado desta. */
const CHEIA: IngredienteCusto = { quantidade: 1, fatorCorrecao: 1, custoUnitario: 1 };

/** O custo de cada prato com os preços de insumo de uma loja. `cadastro` tem de trazer também o produto inativo, que o combo pode usar. */
export function custosDaLoja(e: EstruturaDasFichas, cadastro: readonly LinhaDoCadastro[], combos: ProdutosDosCombos, custoDoInsumo: (itemId: string) => number): CustosDaLoja {
  const produtos = new Map(cadastro.filter((p) => !p.variacaoId).map((p) => [p.produtoId, p]));
  const ehCombo = (id: string): boolean => !!produtos.get(id)?.combo;
  const par = (custo: number) => ({ balcao: custo, delivery: custo });
  const conta = { balcao: contaDosPratos(e, custoDoInsumo, 'balcao'), delivery: contaDosPratos(e, custoDoInsumo, 'delivery') };
  const doCadastro = (p: LinhaDoCadastro, canal: CanalDoCusto): CustoDaVenda => {
    const c = conta[canal](p);
    return c.completo && c.custo > 0 ? { custo: c.custo, fonte: p.fichaId ? 'ficha' : 'estoque' } : null;
  };
  const resolver = (canal: CanalDoCusto) =>
    criarResolvedorDeCusto({
      manual: (id) => (produtos.get(id)?.digitado ?? null) === null ? null : par(produtos.get(id)!.digitado!),
      cadastro: (id) => {
        const c = produtos.get(id) && doCadastro(produtos.get(id)!, canal);
        return c ? { custo: par(c.custo), fonte: c.fonte as 'ficha' | 'estoque' } : null;
      },
      ehCombo,
      produtosDosCombos: combos,
    });
  const resolvido = { balcao: resolver('balcao'), delivery: resolver('delivery') };

  const custo: CustosDaLoja['custo'] = (p, canal) => {
    let c: CustoDaVenda;
    if (!p.variacaoId) {
      const r = resolvido[canal](p.produtoId);
      c = r && { custo: r.custo[canal], fonte: r.fonte };
    } else c = p.digitado !== null ? { custo: p.digitado, fonte: 'manual' } : doCadastro(p, canal);
    // O prato que dá zero não foi informado: o zero de um brinde só vale dentro do combo, onde o resto tem custo.
    return c && c.custo > 0 ? c : null;
  };

  // O mapa das fichas com o custo de cada linha só existe para dizer o que falta: monta na primeira vez.
  let fichas: { mapa: Record<string, FichaCusto>; linhas: Map<string, any[]> } | null = null;
  const comAsLinhas = () => {
    if (fichas) return fichas;
    const linhasDe = new Map<string, any[]>(e.fichas.map((f) => [f.id, []]));
    for (const i of e.ings) linhasDe.get(i.fichaId)?.push(i);
    const mapa: Record<string, FichaCusto> = {};
    for (const f of e.fichas) mapa[f.id] = fichaCustoDe(f, linhasDe.get(f.id) ?? [], e.fichaDoItem, custoDoInsumo);
    return (fichas = { mapa, linhas: linhasDe });
  };
  /** Os ingredientes sem custo de uma ficha, também os da sub-receita. A régua é a de `fichaComCustoCompleto`: lista vazia, ficha completa. */
  const semCusto = (fichaId: string, canal: CanalDaFicha, mesma: boolean, visitadas: readonly string[] = []): string[] => {
    const { mapa, linhas: linhasDe } = comAsLinhas();
    const nome = e.nome[fichaId] ?? 'uma receita que não existe mais';
    if (!mapa[fichaId] || visitadas.includes(fichaId)) return [nome];
    const caminho = [...visitadas, fichaId];
    const nomes: string[] = [];
    let entraram = 0;
    mapa[fichaId].ingredientes.forEach((ing, n) => {
      if (!linhaEntra(ing, canal, mesma) || !(Number(ing.quantidade) > 0)) return;
      entraram++;
      const sozinha: Record<string, FichaCusto> = Object.create(mapa);
      sozinha['a linha'] = { rendimento: 1, ingredientes: [CHEIA, ing] };
      if (fichaComCustoCompleto('a linha', sozinha, canal, mesma, new Set(caminho))) return;
      if (ing.subFichaId) nomes.push(...semCusto(ing.subFichaId, canal, mesma, caminho));
      else if (ing.fichaDoItemId && custoTotalFicha(ing.fichaDoItemId, mapa, 'nenhum', false, new Set(caminho)) > 0) nomes.push(...semCusto(ing.fichaDoItemId, 'nenhum', false, caminho));
      else nomes.push(String(linhasDe.get(fichaId)![n].insumoNome ?? '').trim() || 'um ingrediente sem nome');
    });
    return entraram ? [...new Set(nomes)] : [nome];
  };

  const falta: CustosDaLoja['falta'] = (p, canal) => {
    const daFicha = { fichaId: p.fichaId, ficha: (p.fichaId && e.nome[p.fichaId]) || null };
    const semFicha = { fichaId: null, ficha: null };
    const semNome = (motivo: Falta['motivo']): Falta => ({ motivo, nomes: [], ...daFicha });
    if (p.digitado !== null) return semNome('zerado');
    const partes = p.combo ? combos.get(p.produtoId) : undefined;
    if (partes?.length) {
      const nomes = partes.filter((x) => !resolvido[canal](x.produtoId)).map((x) => produtos.get(x.produtoId)?.nome ?? 'um produto que não existe mais');
      return nomes.length ? { motivo: 'combo', nomes: [...new Set(nomes)], ...semFicha } : semNome('zerado');
    }
    if (p.fichaId && e.nome[p.fichaId] !== undefined) {
      const { mapa } = comAsLinhas();
      if (!mapa[p.fichaId].ingredientes.some((i) => linhaEntra(i, canal, e.mesmaEmbalagem) && Number(i.quantidade) > 0)) return semNome('ficha_vazia');
      const nomes = semCusto(p.fichaId, canal, e.mesmaEmbalagem);
      return nomes.length ? { motivo: 'insumo', nomes, ...daFicha } : semNome('zerado');
    }
    if (p.itemId) return { motivo: 'insumo', nomes: [p.nomeDoItem ?? p.nome], ...semFicha };
    return { motivo: 'sem_ficha', nomes: [], ...semFicha };
  };
  return { custo, falta };
}
