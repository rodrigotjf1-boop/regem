// O CLIENTE ESTÁ PAGANDO NO PIX (TR-9, pedido do dono de 31/12/2026: "uma trava avisando que o cliente está efetuando pagamento no
// pix, impedindo despachar, com aviso tanto no KDS e na tela do atendimento"). A trava é a do pedido em alteração (mig 517); ela se
// reconhece pelo começo do "quer", o MESMO texto do servidor (`backend/src/common/pagamento-pelo-cliente.ts`). Só a SAÍDA espera
// (despachar, entregar): o "Pronto" segue, porque a comida é a mesma.
export const COMECO_DO_PAGAR_NO_PIX = 'Pagar no Pix agora';

export const ehPausaDoPagamento = (quer: unknown): boolean => String(quer ?? '').trim().startsWith(COMECO_DO_PAGAR_NO_PIX);
