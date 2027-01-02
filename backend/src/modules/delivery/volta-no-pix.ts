import { pagoNoPixOnline } from '../../common/prazo-estorno-pix';
import { centavosPrePagos } from './valor-na-porta';

/* eslint-disable @typescript-eslint/no-explicit-any */

// QUANTO VOLTA AO CLIENTE PELO PIX se a loja cancelar este pedido agora (pedido do dono, 02/01/2027: "cancelamentos pagos no pix online
// perguntar antes e com atenção avisando que o valor estorna e volta ao cliente"). Toda tela que cancela lê este número, pronto do
// servidor: o aviso só aparece quando o dinheiro volta mesmo, e com o valor certo. Quem devolve são as rotinas da nuvem (`estorno-pix`,
// `adicional-pix` e a fila do sinal), depois do cancelamento gravado.

const reais = (v: unknown): number => Math.round((Number(v) || 0) * 100) / 100;

/**
 * O valor em reais, ou `null` quando nada volta pelo Pix:
 *  • pago no Pix do cardápio: o total (o que foi posto depois por outro Pix também volta);
 *  • pedido para receber na entrega com uma parte paga no Pix pelo atendente: só essa parte;
 *  • encomenda com o sinal pago: o sinal — menos na já concluída, em que o cancelamento da venda não mexe no sinal.
 * O Pix que ainda não caiu, o pedido já cancelado e o pago no aplicativo do canal (iFood, 99: quem devolve é o aplicativo) não contam.
 */
export function voltaNoPix(p: any): number | null {
  if (!p || p.status === 'cancelado') return null;
  if (p.sinalStatus) {
    const sinal = reais(p.sinalValor);
    return p.sinalStatus === 'pago' && p.status !== 'concluido' && sinal > 0 ? sinal : null;
  }
  if (pagoNoPixOnline(p)) return reais(p.total) > 0 ? reais(p.total) : null;
  if (String(p.canal ?? '').toLowerCase() !== 'cardapio') return null;
  // Só o Pix que caiu marca parcela pré-paga num pedido "a pagar na entrega"; o que espera o pagamento já nasce com a parcela assim.
  if (p.pago !== true && String(p.statusPagamento ?? '') !== 'na_entrega') return null;
  const parte = centavosPrePagos(p.pagamentos, p.total, p) / 100;
  return parte > 0 ? parte : null;
}
