import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { precoAnunciado, precoComPromocao, recusaDoParDePrecos } from './preco-promocional';

// O PREÇO NO BALCÃO × O PREÇO NO CARDÁPIO DIGITAL (mig 609, protótipo `mockups/regem-preco-balcao-cardapio.html`, plano
// `docs/plano-preco-balcao-cardapio.md`, decisões P-1 a P-11 — pedido do dono de 22/12/2026, o primeiro dia do Mister Burger
// só no Regem: "tem que ter um preço balcão e um preço do delivery, preço do cardápio digital").
//
// · `produto.preco_venda` (e `produto_variacao.preco_venda`) = o PREÇO NO BALCÃO (P-1): PDV, comanda e mesa, garçom, o QR da
//   mesa (que lança na comanda), o pedido manual de retirada e o totem.
// · `preco_cardapio` = o PREÇO NO CARDÁPIO DIGITAL (P-2): o pedido do cardápio sem mesa (entrega, retirada, consumo no local),
//   o atendente do WhatsApp, o pedido manual de ENTREGA, o item que a equipe acrescenta a um desses, o "Peça também", o PDF e o
//   vale do cashback por pontos. Vazio (`null`) = o do balcão (P-3); na variação, o do balcão DA VARIAÇÃO.
// · A promoção vale só no cardápio digital e se mede contra o preço dele (P-5): o "de" é o preço do cardápio.
//
// Uma regra só, usada na vitrine (o menu, o "Peça também", o PDF) e na gravação (o fechamento do pedido, o pedido manual, a
// alteração) — a prévia é a mesma conta que a gravação (V74).

export type CanalDoPreco = 'balcao' | 'cardapio';

const PRECO_MAXIMO = 999_999.99;

/** Número de um valor que veio do banco (texto do `numeric`) ou da tela; `NaN` = não é número. */
function numero(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim().replace(',', '.'));
  return NaN;
}

/** O preço do cardápio digital que vale: o gravado, maior que zero; senão nenhum (`null` = vale o do balcão, P-3). */
export function precoCardapioQueVale(precoCardapio: unknown): number | null {
  if (precoCardapio === null || precoCardapio === undefined || precoCardapio === '') return null;
  const n = numero(precoCardapio);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * O preço-base do produto (ou da variação) no canal: no balcão, o `preco_venda`; no cardápio digital, o `preco_cardapio`
 * quando há, senão o do balcão (P-3). Sem promoção — ela entra por cima, só no cardápio (`precoComPromocao`).
 */
export function precoBaseDoCanal(canal: CanalDoPreco, precoVenda: unknown, precoCardapio: unknown): number {
  const balcao = Number.isFinite(numero(precoVenda)) ? numero(precoVenda) : 0;
  if (canal === 'balcao') return balcao;
  return precoCardapioQueVale(precoCardapio) ?? balcao;
}

type PrecosDoProduto = { precoVenda: unknown; precoCardapio?: unknown; precoPromocional?: unknown };
type PrecosDaVariacao = { precoVenda: unknown; precoCardapio?: unknown };

/**
 * O preço que se COBRA de uma linha no canal (o fechamento do pedido, o pedido manual, a alteração), antes das opções e do
 * atacado: com variação, o preço DELA no canal (a promoção do produto não vale na variação — PROMO-R1-33); sem variação, no
 * cardápio a promoção que vale sobre o preço do cardápio (P-5), no balcão o preço do balcão (o balcão nunca aplica promoção).
 */
export function precoDaLinhaNoCanal(canal: CanalDoPreco, p: PrecosDoProduto, v?: PrecosDaVariacao | null): number {
  if (v) return precoBaseDoCanal(canal, v.precoVenda, v.precoCardapio);
  const base = precoBaseDoCanal(canal, p.precoVenda, p.precoCardapio);
  return canal === 'cardapio' ? precoComPromocao(base, p.precoPromocional).preco : base;
}

/**
 * O preço que se ANUNCIA na vitrine (o menu, o "Peça também"), a mesma conta da cobrança (`precoDaLinhaNoCanal`): com variação
 * ativa, o menor preço dela no canal, sem "de"; sem variação, no cardápio o "de/por" da promoção sobre o preço do cardápio, no
 * balcão o preço do balcão, sem "de".
 */
export function precoAnunciadoNoCanal(
  canal: CanalDoPreco,
  p: PrecosDoProduto,
  variacoesAtivas: PrecosDaVariacao[] = [],
): { preco: number; precoDe: number | null } {
  const daVariacao = variacoesAtivas.map((v) => precoBaseDoCanal(canal, v.precoVenda, v.precoCardapio));
  const base = precoBaseDoCanal(canal, p.precoVenda, p.precoCardapio);
  return precoAnunciado(base, canal === 'cardapio' ? p.precoPromocional : null, daVariacao);
}

/**
 * O par conferido JUNTO (PROMO-R1-04) contra o preço em que a promoção vale (P-5): o do cardápio digital, ou o do balcão quando
 * ele está em branco. A frase da recusa diz qual dos dois, ou `null` quando o par vale.
 */
export function recusaDaPromocaoNoCardapio(precoVenda: unknown, precoCardapio: unknown, precoPromocional: unknown): string | null {
  const doCardapio = precoCardapioQueVale(precoCardapio);
  return doCardapio !== null
    ? recusaDoParDePrecos(doCardapio, precoPromocional, 'o preço no cardápio digital')
    : recusaDoParDePrecos(precoVenda, precoPromocional);
}

/** A mesa veio no endereço/no corpo (o mesmo teste do fechamento: `cfg.modo === 'mesa' && dto.mesa`). */
export function mesaInformada(mesa: unknown): boolean {
  if (typeof mesa === 'string') return mesa.trim() !== '';
  if (typeof mesa === 'number') return Number.isFinite(mesa);
  return false;
}

/**
 * O canal do preço numa abertura do cardápio do cliente (P-1): o QR da MESA (a configuração no modo mesa com a mesa no
 * endereço) lança na comanda, que cobra o preço do balcão — então a vitrine mostra o do balcão, sem promoção (P-5; antes
 * mostrava a promoção e a comanda cobrava o preço cheio). Qualquer outra abertura é o cardápio digital.
 */
export function canalDoCardapio(modo: string | null | undefined, mesa: unknown): CanalDoPreco {
  return modo === 'mesa' && mesaInformada(mesa) ? 'balcao' : 'cardapio';
}

/**
 * O canal do preço de um pedido do Delivery (`pedido_externo`) pelo canal e pelo tipo (P-2): o pedido do cardápio digital e
 * do atendente (`canal = 'cardapio'`) e o pedido MANUAL de entrega cobram o preço do cardápio; a retirada e o consumo
 * lançados à mão e os pedidos dos apps (iFood, 99 e os outros — P-8, cada um com o preço dele) seguem o do balcão.
 */
export function canalDoPedidoDoDelivery(canal: string | null | undefined, tipo: string | null | undefined): CanalDoPreco {
  if (canal === 'cardapio') return 'cardapio';
  if (canal === 'manual' && tipo === 'entrega') return 'cardapio';
  return 'balcao';
}

/**
 * O preço do cardápio que veio no corpo, pronto para gravar (P-11): ausente = mantém (`undefined`); `null` ou vazio = tira
 * (`null`, vale o do balcão); número maior que zero, até R$ 999.999,99 e com até 2 casas = o texto com 2 casas. O resto é
 * recusado com o motivo — o zero nunca vira "de graça".
 */
export function precoCardapioDoPedido(valor: unknown, rotulo = 'O preço no cardápio digital'): string | null | undefined {
  if (valor === undefined) return undefined;
  if (valor === null || (typeof valor === 'string' && valor.trim() === '')) return null;
  const n = numero(valor);
  if (!Number.isFinite(n)) {
    throw new BadRequestException(`${rotulo} é inválido: informe um valor em reais (ex.: 19,90) ou deixe em branco — vale o do balcão.`);
  }
  if (n <= 0) {
    throw new BadRequestException(
      `${rotulo} tem de ser maior que zero: sairia de graça para o cliente. Informe o preço ou deixe em branco — vale o do balcão.`,
    );
  }
  if (n > PRECO_MAXIMO) throw new BadRequestException(`${rotulo} passa de R$ 999.999,99: confira o valor digitado.`);
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-6) {
    throw new BadRequestException(`${rotulo} tem mais de 2 casas decimais: use centavos (ex.: 19,90).`);
  }
  return n.toFixed(2);
}

/**
 * Confere o preço no balcão que veio no corpo (o `precoVenda` do produto ou da variação): zero vale (o brinde, o item de
 * cortesia), negativo não (V109 — o −5 virava desconto na conta), nem acima de R$ 999.999,99. Ausente = nada a conferir.
 */
export function conferirPrecoBalcao(valor: unknown, rotulo = 'O preço no balcão'): void {
  if (valor === undefined || valor === null) return;
  const n = numero(valor);
  if (!Number.isFinite(n)) throw new BadRequestException(`${rotulo} é inválido: informe um valor em reais (ex.: 19,90).`);
  if (n < 0) throw new BadRequestException(`${rotulo} não pode ser negativo.`);
  if (n > PRECO_MAXIMO) throw new BadRequestException(`${rotulo} passa de R$ 999.999,99: confira o valor digitado.`);
}

/**
 * A mesma regra no SQL, para as leituras escritas à mão (o PDF do cardápio, o cashback, o Mister): o preço do cardápio da
 * linha, senão o do balcão. `apelido` = o nome da tabela na consulta (só letras, números e `_`).
 */
export function sqlPrecoDoCardapio(apelido: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/i.test(apelido)) throw new Error(`apelido inválido para o preço do cardápio: ${apelido}`);
  return sql.raw(`coalesce(${apelido}.preco_cardapio, ${apelido}.preco_venda)`);
}
