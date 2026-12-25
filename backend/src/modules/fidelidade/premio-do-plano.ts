import { paraCentavos, paraReais, percentualCentavos } from '../../util/dinheiro';

// O PRÊMIO DO PLANO DE FIDELIDADE (25/12/2026, ERR-1977) — o que ele dá, em palavras e em dinheiro, num lugar só (V74): o cardápio
// anuncia por aqui, o atendente do WhatsApp explica por aqui e o pedido desconta por aqui.
//
// De onde veio: o plano da loja-piloto dá "100% de desconto" num dos trios marcados. O cliente lia "100% OFF em produtos
// selecionados" — sem saber que ganhava um trio, nem quais — e a conta zerava TODOS os trios do pedido, com os adicionais pagos
// junto. O dono, no mesmo dia: "ideal era informar que ganha 100% de desconto ou informar que ele tem uma lista de trios para
// selecionar um por nossa conta".
//
// A REGRA: 100% em produtos selecionados = UM produto por conta da loja, à escolha do cliente entre os marcados. No pedido com mais
// de um marcado sai o mais caro, uma unidade; os adicionais pagos continuam cobrados. Abaixo de 100% é desconto, em todos os marcados.
//
// ⚠️ A tela do cardápio mostra o desconto antes de fechar com a MESMA conta, em `frontend/src/lib/premio-do-plano.ts`: mudou aqui,
// muda lá — o `npm run check:premio-do-plano` (frontend) roda as duas com os mesmos casos.

/** O que o plano dá de prêmio, como está gravado. */
export type PremioDoPlano = { recompensaTipo: string | null; recompensaValor?: unknown; recompensaProdutos?: unknown };

/** Uma linha do pedido, com o preço de uma unidade. `precoSemExtras`: sem os adicionais pagos (ausente = não tem). */
export type LinhaDoPremio = { produtoId: string; precoUnitario: number; quantidade: number; precoSemExtras?: number | null };

/** Os produtos marcados no plano, sem repetir. Vazio quando o prêmio não é de produtos. */
export function produtosDoPremio(p: PremioDoPlano): string[] {
  if (p.recompensaTipo !== 'percentual_produtos' || !Array.isArray(p.recompensaProdutos)) return [];
  return [...new Set(p.recompensaProdutos.map((id) => String(id ?? '')))].filter(Boolean);
}

/** A porcentagem do prêmio, sempre entre 0 e 100: acima disso o desconto passaria do preço. */
const percentualDe = (p: PremioDoPlano): number => Math.min(100, Math.max(0, Number(p.recompensaValor) || 0));

/** O prêmio é UM produto por conta da loja (100% em produtos selecionados)? */
export const ehProdutoDeGraca = (p: PremioDoPlano): boolean => p.recompensaTipo === 'percentual_produtos' && percentualDe(p) >= 100;

/**
 * Quanto o prêmio tira deste pedido. `linha`: qual item saiu por conta da loja (só no produto de graça; `null` quando nenhum marcado
 * está no pedido). Em CENTAVOS, com um arredondamento só, como os cupons (PROMO-R1-39).
 */
export function contaDoPremio(p: PremioDoPlano, itens: LinhaDoPremio[], subtotal: number): { desconto: number; linha: number | null } {
  const subtotalCent = paraCentavos(subtotal);
  if (p.recompensaTipo === 'valor_fixo')
    return { desconto: paraReais(Math.min(subtotalCent, paraCentavos(Number(p.recompensaValor) || 0))), linha: null };
  if (p.recompensaTipo !== 'percentual_produtos') return { desconto: paraReais(percentualCentavos(subtotalCent, percentualDe(p))), linha: null };

  const marcados = new Set(produtosDoPremio(p));
  if (!ehProdutoDeGraca(p)) {
    const base = itens
      .filter((i) => marcados.has(i.produtoId))
      .reduce((soma, i) => soma + Math.round(paraCentavos(i.precoUnitario) * (Number(i.quantidade) || 0)), 0);
    return { desconto: paraReais(percentualCentavos(base, percentualDe(p))), linha: null };
  }
  let maior = 0;
  let linha: number | null = null;
  itens.forEach((i, n) => {
    if (!marcados.has(i.produtoId)) return;
    const comExtras = paraCentavos(i.precoUnitario);
    const semExtras = i.precoSemExtras == null ? comExtras : Math.min(comExtras, paraCentavos(i.precoSemExtras));
    // Uma unidade; no produto por peso, o que foi pedido quando é menos que uma.
    const cent = Math.round(semExtras * Math.min(1, Math.max(0, Number(i.quantidade) || 0)));
    if (cent > maior) {
      maior = cent;
      linha = n;
    }
  });
  return { desconto: paraReais(maior), linha };
}

/**
 * Os tipos de produto que viram palavra no prêmio ("1 trio à sua escolha"), com a escrita certa. Só entram quando TODOS os marcados
 * começam por ela; fora da lista o prêmio diz "produto" — melhor a palavra geral que a primeira palavra de um nome qualquer.
 */
const TIPOS_DE_PRODUTO = [
  'trio', 'combo', 'kit', 'lanche', 'sanduíche', 'hambúrguer', 'burger', 'burguer', 'smash', 'pizza', 'pastel', 'esfiha', 'esfirra',
  'coxinha', 'salgado', 'petisco', 'porção', 'batata', 'beirute', 'wrap', 'crepe', 'tapioca', 'temaki', 'marmita', 'marmitex', 'prato',
  'salada', 'açaí', 'sorvete', 'milkshake', 'sobremesa', 'torta', 'bolo', 'doce', 'suco', 'refrigerante', 'bebida', 'cerveja', 'café',
];
const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const TIPO_PELA_PALAVRA = new Map(TIPOS_DE_PRODUTO.map((t) => [semAcento(t), t]));

/** A palavra que serve para todos os produtos do prêmio: "trio" quando todos são trios; senão, "produto". */
export function tipoDoPremio(nomes: string[]): string {
  const primeiras = new Set(nomes.map((n) => semAcento(String(n ?? '').trim().split(/[^\p{L}]+/u)[0] ?? '')));
  return (primeiras.size === 1 && TIPO_PELA_PALAVRA.get([...primeiras][0])) || 'produto';
}

const numero = (v: number) => String(v).replace('.', ',');
const lista = (nomes: string[]) => (nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : (nomes[0] ?? ''));

/** O final do prêmio que se guarda para depois: some quando o cliente o usa no pedido de agora (`premioNestePedido`). */
const NO_PROXIMO = ' no próximo pedido';

/**
 * O prêmio em palavras, do jeito que o plano dá: "1 trio à sua escolha, por nossa conta", "10% de desconto em Batata e Refri",
 * "R$ 5,00 de desconto no próximo pedido". `nomes`: os produtos do prêmio que o cliente pode escolher. `voz`: quem lê é o cliente
 * (cardápio, WhatsApp) ou a loja (relatório).
 */
export function descricaoDoPremio(p: PremioDoPlano, nomes: string[] = [], voz: 'cliente' | 'loja' = 'cliente'): string {
  if (p.recompensaTipo === 'valor_fixo')
    return `R$ ${(Number(p.recompensaValor) || 0).toFixed(2).replace('.', ',')} de desconto${NO_PROXIMO}`;
  const desconto = `${numero(percentualDe(p))}% de desconto`;
  if (p.recompensaTipo !== 'percentual_produtos') return `${desconto}${NO_PROXIMO}`;
  if (!ehProdutoDeGraca(p)) return `${desconto} em ${nomes.length && nomes.length <= 3 ? lista(nomes) : 'produtos selecionados'}`;
  const porConta = voz === 'loja' ? 'por conta da loja' : 'por nossa conta';
  if (nomes.length === 1) return `1 ${nomes[0]}, ${porConta}`;
  return `1 ${tipoDoPremio(nomes)} à ${voz === 'loja' ? 'escolha do cliente' : 'sua escolha'}, ${porConta}`;
}

/** O mesmo prêmio dito na hora de usar: sem o "no próximo pedido", que é o de agora. */
export const premioNestePedido = (descricao: string): string =>
  descricao.endsWith(NO_PROXIMO) ? descricao.slice(0, -NO_PROXIMO.length) : descricao;
