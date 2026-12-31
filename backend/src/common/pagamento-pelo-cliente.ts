// O CLIENTE ESTÁ PAGANDO O PEDIDO NO PIX (pedido do dono, 31/12/2026: "uma trava avisando que o cliente está efetuando pagamento no
// pix, impedindo despachar, com aviso tanto no KDS e na tela do atendimento"). O caso: um pedido em dinheiro, a cliente pediu para
// pagar no Pix, o terceiro código foi pago 24 segundos DEPOIS do "Despachar" — e o valor voltou, porque na rua o pagamento é na porta.
// A troca da forma era a única mudança que não segurava o pedido ("o valor não muda"); o que muda é o que o entregador cobra.
//
// A trava é a do pedido em alteração (mig 517) e se reconhece pelo começo do "quer", como a do cancelamento e a do endereço: sem
// coluna nova, ela vale também no servidor da loja de versão anterior, que mostra o texto como veio e segura o pedido inteiro. Na
// versão que conhece esta marca, só a SAÍDA espera (despachar, entregar ao entregador, entregar ao cliente): o "Pronto" segue, porque
// a comida é a mesma. A tela lê a mesma regra em `frontend/src/lib/pausa-do-pagamento.ts`.
export const COMECO_DO_PAGAR_NO_PIX = 'Pagar no Pix agora';

/** O "quer" da trava, que se explica sozinho no KDS de versão anterior. */
export const querPagarNoPix = (valor: number): string =>
  `${COMECO_DO_PAGAR_NO_PIX} (R$ ${(Math.round((Number(valor) || 0) * 100) / 100).toFixed(2).replace('.', ',')}): espere o pagamento cair antes de despachar`;

export const ehTravaDePagamento = (quer: unknown): boolean => String(quer ?? '').trim().startsWith(COMECO_DO_PAGAR_NO_PIX);

/** O que se quer fazer com o pedido: "pronto" (a comida) ou "sair" (despachar, entregar). A trava do pagamento só segura a saída. */
export type PassoDoPedido = 'pronto' | 'sair';

/**
 * Quanto a trava passa do vencimento do Pix: a rotina (de 30 em 30 s) confere o código uma última vez antes de fechá-lo, e quem pagou
 * no último minuto não perde o pedido para o despacho. Se o Pix venceu mesmo, a rotina solta o pedido na hora.
 */
export const FOLGA_DEPOIS_DO_PIX_MIN = 2;
