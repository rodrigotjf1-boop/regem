// AS ESCOLHAS DE UM PRODUTO E A LINHA QUE ELAS PÕEM NA SACOLA: a mesma conta na tela do produto, no "+" da vitrine e no "Peça de
// novo" (ERR-1917). A regra das etapas é a do servidor (`conferirEtapasDaLinha`, em `backend/src/common/adicionais.ts`): o
// mínimo, o máximo, e a mesma opção mais de uma vez só onde a etapa deixa repetir. O preço é o que a tela anuncia
// (`precoNaTela`) mais os adicionais.
import type { CartItem } from '@/components/loja/tipos';
import { precoNaTela } from './preco-anunciado';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** O que o cliente escolheu num produto. A opção escolhida duas vezes aparece duas vezes em `complementos`. */
export type Escolhas = { variacaoId?: string; complementos: string[]; obs: string; qtd: number };

export const permiteRepetir = (etapa: any): boolean => etapa.regra === 'varias_com_repeticao';
export const ehObrigatorio = (etapa: any): boolean => !!(etapa.obrigatorio || etapa.min);

/** Quantas das escolhas são desta etapa (a repetida conta de novo). */
export const quantasNaEtapa = (etapa: any, complementos: string[]): number =>
  complementos.filter((id) => (etapa.opcoes ?? []).some((o: any) => o.id === id)).length;

export const etapaAtendida = (etapa: any, complementos: string[]): boolean =>
  !ehObrigatorio(etapa) || quantasNaEtapa(etapa, complementos) >= (etapa.min || 1);

/** As opções que o cadastro já traz marcadas (mig 126, "Talheres? Sim"), até o máximo de cada etapa. */
export const marcadasDeFabrica = (etapas: any[] | undefined): string[] =>
  (etapas ?? []).flatMap((g) => {
    const marcadas = (g.opcoes ?? []).filter((o: any) => o.padraoMarcada).map((o: any) => o.id);
    return g.max != null ? marcadas.slice(0, g.max) : marcadas;
  });

/** A linha da sacola: o preço de agora, as escolhas escritas ("Grande · 2x Bacon") e a chave que junta duas linhas iguais. */
export function linhaDaSacola(produto: any, { variacaoId, complementos, obs, qtd }: Escolhas): CartItem {
  const variacao = (produto.variacoes ?? []).find((v: any) => v.id === variacaoId);
  const opcoes: any[] = (produto.grupos ?? []).flatMap((g: any) => g.opcoes ?? []);
  const vezes = new Map<string, number>();
  for (const id of complementos) vezes.set(id, (vezes.get(id) ?? 0) + 1);

  const partes: string[] = variacao ? [variacao.nome] : [];
  let preco = precoNaTela(produto, variacao).precoVenda;
  const precoSemExtras = preco;
  for (const [id, n] of vezes) {
    const o = opcoes.find((x) => x.id === id);
    if (!o) continue;
    partes.push(n > 1 ? `${n}x ${o.nome}` : o.nome);
    preco += (Number(o.precoDelta) || 0) * n;
  }
  const observacao = obs.trim();
  return {
    key: `${produto.id}:${variacaoId ?? ''}:${[...complementos].sort().join(',')}:${observacao}`,
    produtoId: produto.id,
    variacaoId,
    complementos,
    nome: produto.nome,
    sub: partes.join(' · '),
    preco,
    precoSemExtras,
    obs: observacao,
    qtd,
  };
}

/** Soma linhas à sacola: a igual a uma que já está lá aumenta a quantidade dela. */
export function juntarNaSacola(sacola: CartItem[], novas: CartItem[]): CartItem[] {
  const linhas = new Map(sacola.map((i) => [i.key, i]));
  for (const nova of novas) {
    const igual = linhas.get(nova.key);
    linhas.set(nova.key, igual ? { ...igual, qtd: igual.qtd + nova.qtd } : nova);
  }
  return [...linhas.values()];
}
