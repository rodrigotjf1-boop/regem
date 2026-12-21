// O desconto que o iFood banca, na nota da loja.
//
// Comunicado do iFood aos desenvolvedores parceiros (27/11/2026; EC 132/2023 e LC 214/2025): a partir de 01/01/2027, o que o
// IFOOD banca no carrinho, no item ou no desconto progressivo deixa de ser forma de pagamento e passa a ser DESCONTO no
// documento fiscal. O da indústria (EXTERNAL) e o da rede (CHAIN) não mudam, e o da taxa de entrega continua fora da nota.
// O repasse à loja é o mesmo: o faturamento gerencial segue por `quemBanca` e não olha para cá. Base: docs/cupom-fiscal.md §4.4.
//
// Quem decide é o tradutor do pedido, uma vez só, e a decisão viaja com a linha do desconto (`naNota`): a loja que emite a nota
// só lê a marca, e mudar a data na nuvem (se o iFood mudar o calendário) vale para todas sem tocar nelas.

const DESDE_PADRAO = '2027-01-01T00:00:00-03:00';
const ALVOS_DA_NOTA = new Set(['CART', 'ITEM', 'PROGRESSIVE_DISCOUNT_ITEM']);

/**
 * O instante em que a regra começa a valer. `IFOOD_SUBSIDIO_NA_NOTA_DESDE` muda a data (o dia, que vale à meia-noite de
 * Brasília, ou data e hora com o fuso); vazia ou ilegível, vale a do comunicado.
 */
export function inicioDoSubsidioNaNota(valor: string | undefined = process.env.IFOOD_SUBSIDIO_NA_NOTA_DESDE): number {
  const v = String(valor ?? '').trim();
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00-03:00` : v);
  return Number.isNaN(t) ? Date.parse(DESDE_PADRAO) : t;
}

/** Este patrocínio entra na nota como desconto, além do que a loja banca? A data é a do pedido; sem ela, a de agora. */
export function subsidioDoIfoodVaiNaNota(p: { patrocinador: string; alvo?: string; pedidoEm?: unknown }): boolean {
  if (p.patrocinador.toUpperCase() !== 'IFOOD' || !ALVOS_DA_NOTA.has(String(p.alvo ?? '').toUpperCase())) return false;
  const em = Date.parse(String(p.pedidoEm ?? ''));
  return (Number.isNaN(em) ? Date.now() : em) >= inicioDoSubsidioNaNota();
}
