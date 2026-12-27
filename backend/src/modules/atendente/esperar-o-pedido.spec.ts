import { ESPERA_DO_PEDIDO, querAcompanharOPedido, temPedidoParaAcompanhar } from './esperar-o-pedido';
import { TETOS } from './atendente.regras';

// "Quero acompanhar meu pedido!" antes de o pedido chegar (ERR-2056, a noite de 26/12/2026).
describe('esperar o pedido que está entrando', () => {
  it('só a frase do botão, com ou sem o cumprimento', () => {
    for (const t of ['Quero acompanhar meu pedido!', 'quero acompanhar o meu pedido', 'Olá! Quero acompanhar meu pedido!', 'Oi, boa noite. Eu quero acompanhar meu pedido']) expect([t, querAcompanharOPedido(t)]).toEqual([t, true]);
    for (const t of ['Quero acompanhar meu pedido, ele não chegou', 'não quero acompanhar meu pedido', 'cadê meu pedido?', 'quero fazer um pedido', '', null]) expect([t, querAcompanharOPedido(t)]).toEqual([t, false]);
  });

  it('responde com um pedido em andamento ou de agora há pouco; a lista vazia e a só com pedido antigo pedem a espera', () => {
    const agora = new Date('2026-12-27T02:00:00Z');
    const ha = (min: number) => new Date(agora.getTime() - min * 60_000).toISOString();
    const lista = (...dados: unknown[]) => ({ ok: true, dados });
    expect(temPedidoParaAcompanhar(lista({ status: 'confirmado', criadoEm: ha(90), acompanhar: { quemEntrega: 'loja' } }), agora)).toBe(true);
    expect(temPedidoParaAcompanhar(lista({ status: 'cancelado', criadoEm: ha(3) }), agora)).toBe(true);
    expect(temPedidoParaAcompanhar(lista(), agora)).toBe(false);
    expect(temPedidoParaAcompanhar(lista({ status: 'concluido', criadoEm: ha(24 * 60) }), agora)).toBe(false);
  });

  it('a consulta que falhou não segura a resposta (não se sabe)', () => {
    expect(temPedidoParaAcompanhar({ ok: false, dados: { erro: 'x' } })).toBeNull();
    expect(temPedidoParaAcompanhar(null)).toBeNull();
    expect(temPedidoParaAcompanhar({ ok: true, dados: { de: 'pedidos_do_cliente' } })).toBeNull();
  });

  it('a espera cabe no prazo da resposta e ainda deixa tempo para a IA', () => {
    expect(ESPERA_DO_PEDIDO.totalMs + TETOS.prazoDaChamadaMs).toBeLessThanOrEqual(TETOS.prazoMs);
  });
});
