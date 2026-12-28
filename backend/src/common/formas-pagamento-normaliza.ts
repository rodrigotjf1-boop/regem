// Normaliza a forma de pagamento CRUA dos pedidos externos (iFood/Anota Aí/cardápio/
// marketplaces) para um TIPO canônico do Regem + rótulo padrão. Cada canal manda o
// mesmo método com N nomes (PT-BR, código em inglês, enum do iFood, `code` do Anota):
//   dinheiro = Dinheiro | dinheiro | money | CASH
//   pix      = Pix | PIX | ifood-online-pix-payin
//   crédito  = Cartão de crédito | CREDIT | credit_card | Cartão/card (Anota: decide pelo cardSelected)
//   débito   = Cartão de débito | DEBIT | debit_card
//   VR       = Vale-refeição | MEAL_VOUCHER | vr
//   online   = Pago online | online | DIGITAL_WALLET | OTHER pago no app do iFood
//   Pix transferido = o Pix direto na conta do dono (nome fixo do cadastro — `common/pix-transferido.ts`)
//   (entrega/retirada/balcao = TIPO de entrega vazado → tratado como "a combinar")

import { ehPixTransferido, NOME_DO_PIX_TRANSFERIDO } from './pix-transferido';

export type TipoForma = 'dinheiro' | 'pix' | 'pix_transferido' | 'credito' | 'debito' | 'vr' | 'online' | 'outro';

// Rótulo canônico por tipo — casa com as formas já cadastradas no Regem quando existem.
export const LABEL_FORMA: Record<TipoForma, string> = {
  dinheiro: 'Dinheiro',
  pix: 'Pix',
  pix_transferido: NOME_DO_PIX_TRANSFERIDO,
  credito: 'Cartão de crédito',
  debito: 'Cartão de débito',
  vr: 'Vale-refeição',
  online: 'Pago online',
  outro: 'A combinar',
};

/**
 * O iFood manda `OTHER` na forma que o app dele não detalha (o saldo iFood Pago, por exemplo) — e o cliente JÁ PAGOU no app:
 * `payments.methods[].type` = ONLINE. Sem olhar isso, o pedido pago virava "A combinar", e a via dizia "PAGO - NADA A COBRAR" e
 * "Pagamento: A combinar" (ERR-2019, 26/12/2026). Só vale para a forma sem nome e com TODAS as partes pagas no app.
 */
function pagoNoApp(forma: string, raw: any): boolean {
  if (forma && !/^(other|outro|outros)$/.test(forma)) return false;
  const partes = raw?.payments?.methods;
  return Array.isArray(partes) && partes.length > 0 && partes.every((m: any) => String(m?.type ?? '').toUpperCase() === 'ONLINE' || m?.prepaid === true);
}

/** A forma a mostrar no papel: o pedido já pago nunca sai "A combinar" (a venda gravada antes da correção, o canal que não disse). */
export function formaDoPedidoPago(forma: string | null | undefined, pago: boolean): string | undefined {
  const t = String(forma ?? '').trim();
  if (!t) return undefined;
  return pago && /^(a[ _-]?combinar|other|outros?)$/i.test(t) ? LABEL_FORMA.online : t;
}

export function normalizarFormaPagamento(
  bruto?: string | null,
  raw?: any,
): { tipo: TipoForma; label: string } {
  // `_` e `-` separam as palavras dos códigos (`credit_card`): sem isso, o `\b` abaixo não enxerga `credit` nem `card`.
  const s = String(bruto ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  // Anota Aí manda cartão genérico ('card'); o detalhe (crédito×débito) vem no raw.
  const pay = Array.isArray(raw?.payments) ? raw.payments[0] : null;
  const detalheCartao = String(pay?.cardSelected ?? pay?.externalId ?? '').toLowerCase();

  let tipo: TipoForma;
  // Antes do Pix: o "Pix transferido" foi direto para a conta do dono, não passou pela maquininha nem pelo gateway da loja.
  if (ehPixTransferido(s)) tipo = 'pix_transferido';
  else if (/(dinheiro|money|cash|esp[eé]cie)/.test(s)) tipo = 'dinheiro';
  else if (/pix/.test(s)) tipo = 'pix';
  else if (/(vale.?refei|meal.?voucher|\bvr\b|ticket|sodexo|alelo|refei[cç])/.test(s)) tipo = 'vr';
  else if (/(d[eé]bito|\bdebit\b)/.test(s)) tipo = 'debito';
  else if (/(cr[eé]dito|\bcredit\b)/.test(s)) tipo = 'credito';
  else if (/(cart[aã]o|\bcard\b)/.test(s))
    tipo = /(d[eé]b)/.test(detalheCartao) ? 'debito' : 'credito'; // genérico → raw decide
  else if (/(carteira|wallet|pago online|online|prepaid|pr[eé].?pago)/.test(s)) tipo = 'online';
  else tipo = pagoNoApp(s, raw) ? 'online' : 'outro'; // OTHER / entrega / retirada / balcao / vazio → a combinar

  return { tipo, label: LABEL_FORMA[tipo] };
}
