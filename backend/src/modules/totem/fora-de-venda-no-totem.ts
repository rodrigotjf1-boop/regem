import { and, eq, inArray } from 'drizzle-orm';
import { complementoOpcao } from '../../db/schema';
import { pausadosNaLoja } from '../../common/pausa-loja';
import { origensForaDeVenda } from '../cardapio/opcao-fora-de-venda';
import { pausadoNoTotem } from './catalogo-gogem';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O que, desta venda, a loja tirou do totem AGORA: os códigos PDV do produto esgotado, pausado ou desativado e da opção
 * fora de venda, pela mesma régua do catálogo que o GoGeM lê (`catalogoParaSync`). O totem relê o cardápio de tempo em
 * tempo, e nesse meio o cliente ainda pode pedir o que acabou.
 *
 * É só AVISO, para o totem buscar o cardápio novo antes de cobrar. A venda não é recusada por isto: a loja pode manter o
 * item à venda pelo painel do GoGeM, e o cliente que já pagou recebe o que comprou.
 */
export async function foraDeVendaNoTotem(
  db: any,
  tenantId: string,
  unidadeId: string | null,
  itens: { produto: any; escolhas?: { opcaoId?: string | null }[] | null }[],
): Promise<string[]> {
  const produtos = new Map<string, any>(itens.map((it) => [it.produto.id as string, it.produto]));
  const opcaoIds = [...new Set(itens.flatMap((it) => (it.escolhas ?? []).map((e) => e.opcaoId)).filter(Boolean))] as string[];
  const [semEstoqueNaLoja, opcoes] = await Promise.all([
    unidadeId ? pausadosNaLoja(db, tenantId, unidadeId, [...produtos.keys()]) : null,
    opcaoIds.length
      ? (db
          .select({ codigoPdv: complementoOpcao.codigoPdv, origemOpcaoId: complementoOpcao.origemOpcaoId })
          .from(complementoOpcao)
          .where(and(eq(complementoOpcao.tenantId, tenantId), inArray(complementoOpcao.id, opcaoIds))) as Promise<
          { codigoPdv: string | null; origemOpcaoId: string | null }[]
        >)
      : [],
  ]);
  const origens = await origensForaDeVenda(db, tenantId, [
    ...new Set(opcoes.map((o) => o.origemOpcaoId).filter(Boolean)),
  ] as string[]);

  const fora = new Set<string>();
  for (const p of produtos.values()) {
    const semEstoque = semEstoqueNaLoja ? semEstoqueNaLoja.has(p.id) : p.pausadoEstoque === true;
    if (p.ativo === false || p.disponivelCardapio === false || semEstoque || pausadoNoTotem(p.canaisPausados))
      fora.add(String(p.codigo));
  }
  for (const o of opcoes) if (o.origemOpcaoId && origens.has(o.origemOpcaoId)) fora.add(String(o.codigoPdv));
  return [...fora];
}
