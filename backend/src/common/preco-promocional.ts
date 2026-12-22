import { BadRequestException } from '@nestjs/common';

// O PREÇO PROMOCIONAL DO PRODUTO (o "por" do cardápio digital) — auditoria de Promoções, rodada 1 (04/12/2026).
//
// · PROMO-R1-03 (V109): o validador do Nest aceitava −5 e o cardápio somava o item como CRÉDITO de R$ 5 (a parcela de um
//   pedido com outro item de R$ 30 saía R$ 25). Agora a gravação recusa o que não é maior que zero, em todos os cadastros
//   (criar, editar, o Mister — que passa pelo `atualizar`), e a leitura do cardápio ignora o que já estiver gravado assim.
// · PROMO-R1-04: baixar só o preço regular pela Gestão do catálogo deixava a oferta mais cara que ele ("de R$ 15 por R$ 20"
//   e o checkout cobrava R$ 20). O par é conferido JUNTO em toda gravação que muda um dos dois, e a leitura só aceita a
//   promoção que é menor que o preço de venda.
//
// A régua da promoção que VALE é a mesma da lista do cadastro (`produtos-lista.tsx`) e do PDF do cardápio
// (`whatsapp/cardapio-pdf.ts`): maior que zero e menor que o preço de venda.

const PRECO_MAXIMO = 999_999.99;

/** Número de um valor que veio do banco (texto do `numeric`) ou da tela; `NaN` = não é número. */
function numero(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim().replace(',', '.'));
  return NaN;
}

/** A promoção que vale na conta e na vitrine: maior que zero e menor que o preço de venda; senão, nenhuma (`null`). */
export function promocaoQueVale(precoVenda: unknown, precoPromocional: unknown): number | null {
  if (precoPromocional === null || precoPromocional === undefined || precoPromocional === '') return null;
  const promo = numero(precoPromocional);
  const venda = numero(precoVenda);
  if (!Number.isFinite(promo) || promo <= 0) return null;
  if (!Number.isFinite(venda) || promo >= venda) return null;
  return promo;
}

/** O preço do cardápio: o "por" (a promoção que vale, ou o de venda) e o "de" (o de venda, só com promoção). */
export function precoComPromocao(precoVenda: unknown, precoPromocional: unknown): { preco: number; precoDe: number | null } {
  const promo = promocaoQueVale(precoVenda, precoPromocional);
  const venda = Number.isFinite(numero(precoVenda)) ? numero(precoVenda) : 0;
  return promo !== null ? { preco: promo, precoDe: venda } : { preco: venda, precoDe: null };
}

/**
 * O preço que o cardápio ANUNCIA para o produto — o mesmo que o fechamento cobra (PROMO-R1-33). Com variação ativa, a tela
 * obriga a escolher uma e o fechamento cobra o preço DELA (`precificarItensDoPedido`: a promoção do produto não vale na
 * variação); o anúncio é então o menor preço entre as variações ativas, sem "de". Antes, o cardápio mostrava "de R$ 30 por
 * R$ 20" e cobrava R$ 35 da única variação. Sem variação, a promoção que vale (`precoComPromocao`).
 */
export function precoAnunciado(
  precoVenda: unknown,
  precoPromocional: unknown,
  precosDasVariacoes: unknown[] = [],
): { preco: number; precoDe: number | null } {
  const variacoes = precosDasVariacoes.map(numero).filter((n) => Number.isFinite(n) && n >= 0);
  if (variacoes.length) return { preco: Math.min(...variacoes), precoDe: null };
  return precoComPromocao(precoVenda, precoPromocional);
}

/**
 * O preço promocional que veio no corpo, pronto para gravar: ausente = mantém (`undefined`); `null` ou vazio = tira a
 * promoção (`null`); número maior que zero, até R$ 999.999,99 e com até 2 casas = o texto com 2 casas. O resto é recusado
 * com o motivo — nunca vira zero nem crédito.
 */
export function precoPromocionalDoPedido(valor: unknown): string | null | undefined {
  if (valor === undefined) return undefined;
  if (valor === null || (typeof valor === 'string' && valor.trim() === '')) return null;
  const n = numero(valor);
  if (!Number.isFinite(n)) throw new BadRequestException('Preço promocional inválido: informe um valor em reais (ex.: 19,90) ou deixe vazio.');
  if (n <= 0) {
    throw new BadRequestException('O preço promocional tem de ser maior que zero. Para tirar a promoção, deixe o campo vazio.');
  }
  if (n > PRECO_MAXIMO) throw new BadRequestException('Preço promocional acima de R$ 999.999,99: confira o valor digitado.');
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) {
    throw new BadRequestException('Preço promocional com mais de 2 casas decimais: use centavos (ex.: 19,90).');
  }
  return n.toFixed(2);
}

const reais = (n: number) => `R$ ${n.toFixed(2).replace('.', ',')}`;

/**
 * O par conferido JUNTO (PROMO-R1-04): com promoção, ela tem de ser menor que o preço de venda. Devolve a frase da recusa
 * para o gestor, ou `null` quando o par vale (sem promoção, sempre vale).
 */
export function recusaDoParDePrecos(precoVenda: unknown, precoPromocional: unknown, rotulo = 'o preço de venda'): string | null {
  if (precoPromocional === null || precoPromocional === undefined || precoPromocional === '') return null;
  const promo = numero(precoPromocional);
  const venda = numero(precoVenda);
  if (!Number.isFinite(promo) || !Number.isFinite(venda) || promo < venda) return null;
  return (
    `O preço promocional (${reais(promo)}) tem de ser menor que ${rotulo} (${reais(venda)}): ` +
    'mude o preço promocional em Cadastros › Cardápio, ou tire a promoção, e salve de novo.'
  );
}
