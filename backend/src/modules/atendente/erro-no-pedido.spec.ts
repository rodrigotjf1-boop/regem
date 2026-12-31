import { avisoDoPedidoQueNaoSaiu } from './erro-no-pedido';

// A noite de 30/12/2026 (ERR-2133): "faltou item" de um pedido que ainda estava na loja virou pedido de foto do que não tinha chegado.
describe('"faltou item" do pedido que não saiu da loja', () => {
  const agora = new Date('2026-12-30T23:30:00-03:00');
  const ha = (min: number) => new Date(agora.getTime() - min * 60_000).toISOString();
  const pedido = (extra: Record<string, unknown>) => ({ numero: 57, numeroParaOCliente: '57', status: 'confirmado', criadoEm: ha(70), ...extra });

  it('o pedido ainda na loja: o aviso diz que é demora, sem foto — e que vale o que o cliente disser se já recebeu', () => {
    for (const status of ['novo', 'confirmado', 'pronto']) {
      const aviso = avisoDoPedidoQueNaoSaiu([pedido({ status })], null, agora);
      expect(aviso).toContain('O pedido nº 57 ainda NÃO saiu da loja');
      expect(aviso).toContain('é DEMORA');
      expect(aviso).toContain('não peça foto do que veio');
      expect(aviso).toContain('Só se ele disser que JÁ RECEBEU');
    }
  });

  it('o pedido que saiu, ou outro dele que saiu nas últimas 24 horas: sem aviso (a reclamação pode ser desse)', () => {
    for (const status of ['despachado', 'entregue', 'concluido']) {
      expect(avisoDoPedidoQueNaoSaiu([pedido({ status })], '57', agora)).toBeNull();
      expect(avisoDoPedidoQueNaoSaiu([pedido({}), pedido({ numero: 41, numeroParaOCliente: '41', status, criadoEm: ha(200) })], '57', agora)).toBeNull();
    }
    // O de dois dias atrás não conta: quem fala agora fala do de hoje.
    expect(avisoDoPedidoQueNaoSaiu([pedido({}), pedido({ numero: 12, status: 'entregue', criadoEm: ha(2 * 24 * 60) })], null, agora)).toContain('nº 57');
  });

  it('o número citado vale mais que a ordem da lista; o zero à esquerda não atrapalha', () => {
    const lista = [pedido({ numero: 60, numeroParaOCliente: '60', status: 'cancelado' }), pedido({})];
    expect(avisoDoPedidoQueNaoSaiu(lista, 'nº 0057', agora)).toContain('nº 57');
    expect(avisoDoPedidoQueNaoSaiu(lista, null, agora)).toBeNull(); // o mais recente foi cancelado
  });

  it('sem lista, vazia, sem a hora ou antigo: nada é dito', () => {
    for (const lista of [null, undefined, {}, [], [pedido({ criadoEm: null })], [pedido({ criadoEm: ha(3 * 24 * 60) })]]) expect(avisoDoPedidoQueNaoSaiu(lista, '57', agora)).toBeNull();
  });
});
