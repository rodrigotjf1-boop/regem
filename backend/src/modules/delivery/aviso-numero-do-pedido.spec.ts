import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O NÚMERO DO PEDIDO NO AVISO DE SITUAÇÃO (C10 da 16ª rodada da avaliação do atendente, 04/12/2026): o cliente recebeu "Recebemos
// seu pedido ##23" — o pedido que entra pelo ingest sem número do canal grava `#${numero}` e o aviso punha outro "#" na frente.
describe('o aviso de situação não dobra o "#" do número do pedido', () => {
  const texto = (displayId: unknown) => (DeliveryService as any).textoNotificacao('confirmado', { displayId, canal: 'cardapio', tipo: 'entrega' }).texto as string;

  it('com ou sem o "#" gravado, sai um só; sem número, nenhum', () => {
    expect(texto('23')).toBe('Recebemos seu pedido #23 e ele já está em produção. 👨‍🍳');
    expect(texto('#23')).toBe('Recebemos seu pedido #23 e ele já está em produção. 👨‍🍳');
    expect(texto('##23')).toBe('Recebemos seu pedido #23 e ele já está em produção. 👨‍🍳');
    expect(texto(null)).toBe('Recebemos seu pedido e ele já está em produção. 👨‍🍳');
    expect(texto('#')).toBe('Recebemos seu pedido e ele já está em produção. 👨‍🍳');
  });
});
