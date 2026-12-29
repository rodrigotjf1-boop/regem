import { mudancasDoCliente, mudancasDosPedidos } from './mudancas-do-cliente';

describe('o que o cliente já mudou no pedido, para o atendente', () => {
  const agora = new Date('2026-12-27T21:55:08-03:00').getTime();
  const em = (hora: string) => new Date(`2026-12-27T${hora}-03:00`);

  // A noite de 27/12/2026: a loja aplicou às 21h54, o total subiu antes dos itens, e o atendente voltou atrás duas vezes.
  it('cada mudança com o desfecho: a que entrou diz que o total já conta com ela, mesmo sem o item na lista', () => {
    expect(
      mudancasDoCliente(
        [
          { pedidoDoCliente: '➕ 1 Coca-Cola 1,5 L — R$ 15,00', situacao: 'aplicada', createdAt: em('21:54:30') },
          { pedidoDoCliente: '➖ 1 Batata', situacao: 'recusada', createdAt: em('21:40:00') },
          { pedidoDoCliente: '💵 troco para\n  R$ 100,00', situacao: 'pedida', createdAt: em('21:54:50').toISOString() },
          { pedidoDoCliente: '📍 outro endereço', situacao: 'pedida', createdAt: em('21:45:00') },
        ],
        agora,
      ),
    ).toEqual([
      { mudanca: '➖ 1 Batata', pedidaAs: '21h40', situacao: 'não entrou: o pedido segue como estava antes dela' },
      { mudanca: '📍 outro endereço', pedidaAs: '21h45', situacao: 'a loja ainda não respondeu se entrou' }, // passou dos 5 minutos
      {
        mudanca: '➕ 1 Coca-Cola 1,5 L — R$ 15,00',
        pedidaAs: '21h54',
        situacao: 'já entrou no pedido: o total do pedido já conta com ela, mesmo que a lista de itens ainda não mostre',
      },
      {
        mudanca: '💵 troco para R$ 100,00',
        pedidaAs: '21h54',
        situacao: 'a loja está respondendo agora: a resposta chega sozinha nesta conversa em instantes (o total do pedido pode já contar com ela)',
      },
    ]);
  });

  it('só as cinco mais novas, e a que não tem o texto do cliente não vai', () => {
    const muitas = Array.from({ length: 8 }, (_, i) => ({ pedidoDoCliente: `mudança ${i}`, situacao: 'aplicada', createdAt: em(`21:0${i}:00`) }));
    expect(mudancasDoCliente(muitas, agora).map((m) => m.mudanca)).toEqual(['mudança 3', 'mudança 4', 'mudança 5', 'mudança 6', 'mudança 7']);
    expect(mudancasDoCliente([{ pedidoDoCliente: '  ', situacao: 'aplicada', createdAt: em('21:00:00') }, { situacao: 'aplicada' }], agora)).toEqual([]);
  });

  it('nunca derruba quem chama: sem pedido não consulta, e a leitura que falha volta vazia', async () => {
    const quebra = { select: () => { throw new Error('sem a tabela'); } };
    expect((await mudancasDosPedidos(quebra, 'empresa', ['11111111-1111-4111-8111-111111111111'])).size).toBe(0);
    const db = { select: jest.fn() };
    expect((await mudancasDosPedidos(db, 'empresa', [null, 'não é id'])).size).toBe(0);
    expect(db.select).not.toHaveBeenCalled();
  });
});
