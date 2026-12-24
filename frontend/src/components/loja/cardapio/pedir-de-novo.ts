// "PEÇA DE NOVO" (vitrine) E "PEDIR DE NOVO" (Sua conta) — ERR-1917, 24/12/2026. O servidor liga o pedido antigo ao cadastro de
// hoje (`itensParaPedirDeNovo`); aqui ele vira linhas da sacola pelo menu que a tela já tem, com a conta da tela do produto:
//  • o que dá para pedir igual entra direto, com as escolhas do cliente e o preço de HOJE;
//  • o que pede escolha (falta a opção obrigatória ou o tamanho, ou a escolha antiga não cabe mais no máximo da etapa) abre a
//    tela do produto com o resto já marcado;
//  • o que a loja não tem agora é dito pelo nome — nunca some calado.
// Antes ia o preço antigo sem nenhuma escolha e, no pedido do Anota AI, do iFood e da 99, um item sem produto (erro 500).
import type { CartItem } from '@/components/loja/tipos';
import { ehObrigatorio, etapaAtendida, linhaDaSacola, marcadasDeFabrica, permiteRepetir, quantasNaEtapa, type Escolhas } from './escolhas-do-produto';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type ItemDeNovo = { produto: any; escolhas: Escolhas; pronto: boolean };
export type PedidoDeNovo = { itens: ItemDeNovo[]; semAgora: string[] };

const completo = (produto: any, e: Escolhas): boolean =>
  (!(produto.variacoes ?? []).length || !!e.variacaoId) && (produto.grupos ?? []).every((g: any) => etapaAtendida(g, e.complementos));

/** Cada escolha antiga na etapa dela, até onde cabe hoje. `perdidas`: as que o produto não tem mais (ou estão fora de venda). */
function encaixar(produto: any, antigas: any[]): { complementos: string[]; perdidas: string[]; coube: boolean } {
  const complementos: string[] = [];
  const perdidas: string[] = [];
  let coube = true;
  for (const { id, nome, vezes } of antigas) {
    const etapa = (produto.grupos ?? []).find((g: any) => (g.opcoes ?? []).some((o: any) => o.id === id));
    if (!etapa) {
      perdidas.push(nome);
      continue;
    }
    const livres = (etapa.max ?? Infinity) - quantasNaEtapa(etapa, complementos);
    const entram = Math.max(0, Math.min(vezes, livres, permiteRepetir(etapa) ? Infinity : 1));
    for (let n = 0; n < entram; n++) complementos.push(id);
    if (entram < vezes) coube = false;
  }
  return { complementos, perdidas, coube };
}

// "Sem cebola" que o produto não tem mais como opção: vai na observação. Dizer "agora não tem: Sem cebola" não avisa ninguém.
const ehTirar = (nome: string) => /^(-|sem\b)/i.test(nome);

export function montarDeNovo(gravados: any[] | undefined, produtos: any[]): PedidoDeNovo {
  const noCardapio = new Map(produtos.map((p) => [p.id, p]));
  const itens: ItemDeNovo[] = [];
  const semAgora: string[] = [];
  for (const antigo of gravados ?? []) {
    const produto = noCardapio.get(antigo.produtoId);
    if (!produto || produto.esgotado) {
      semAgora.push(antigo.nome ?? antigo.descricao ?? 'Item');
      continue;
    }
    const { complementos, perdidas, coube } = encaixar(produto, antigo.escolhas ?? []);
    semAgora.push(...perdidas.filter((nome) => !ehTirar(nome)));
    const obs: string = antigo.observacao ?? '';
    const tirar = perdidas.filter((nome) => ehTirar(nome) && !obs.toLowerCase().includes(nome.toLowerCase()));
    const escolhas: Escolhas = {
      variacaoId: (produto.variacoes ?? []).some((v: any) => v.id === antigo.variacaoId) ? antigo.variacaoId : undefined,
      complementos,
      obs: [...tirar, obs].filter(Boolean).join('. '),
      qtd: Number(antigo.quantidade) || 1,
    };
    const pronto = coube && completo(produto, escolhas);
    // A etapa obrigatória que ficou vazia abre como na tela do produto: com o que o cadastro já traz marcado.
    const vazias = (produto.grupos ?? []).filter((g: any) => ehObrigatorio(g) && !quantasNaEtapa(g, complementos));
    itens.push({ produto, escolhas: { ...escolhas, complementos: [...complementos, ...marcadasDeFabrica(vazias)] }, pronto });
  }
  return { itens, semAgora: [...new Set(semAgora)] };
}

export const linhasProntas = (d: PedidoDeNovo): CartItem[] =>
  d.itens.filter((i) => i.pronto).map((i) => linhaDaSacola(i.produto, i.escolhas));

/** O cartão da vitrine: só o que dá para repetir, com o total de hoje (0 quando ainda falta escolher algo). */
export function cartaoDeNovo(d: PedidoDeNovo): { nomes: string[]; imagemRef: string | null; total: number } | null {
  if (!d.itens.length) return null;
  return {
    nomes: d.itens.map((i) => i.produto.nome),
    imagemRef: d.itens.find((i) => i.produto.imagemRef)?.produto.imagemRef ?? null,
    total: d.itens.every((i) => i.pronto) ? linhasProntas(d).reduce((s, l) => s + l.preco * l.qtd, 0) : 0,
  };
}

/** Por que a tela deste produto abriu. */
export const pedeEscolha = ({ produto, escolhas }: ItemDeNovo): string =>
  `${completo(produto, escolhas) ? 'Confira as escolhas de' : 'Escolha o que falta em'} ${produto.nome}`;

/** O aviso depois do toque: o que entrou, o que falta escolher e o que a loja não tem agora. */
export function avisoDeNovo(d: PedidoDeNovo): string {
  const prontas = linhasProntas(d);
  const escolher = d.itens.find((i) => !i.pronto);
  return [
    prontas.length > 1 ? `${prontas.length} itens na sacola` : prontas.length ? `${prontas[0].nome} está na sacola` : '',
    escolher ? pedeEscolha(escolher) : '',
    d.semAgora.length ? `Agora não tem: ${d.semAgora.join(', ')}` : '',
  ]
    .filter(Boolean)
    .join('. ');
}

export const nadaParaRepetir = (d: PedidoDeNovo): string =>
  d.semAgora.length ? `Nada deste pedido está à venda agora: ${d.semAgora.join(', ')}.` : 'Este pedido não tem itens para repetir.';
