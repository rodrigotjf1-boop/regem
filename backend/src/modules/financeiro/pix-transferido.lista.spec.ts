import { grupoDaSituacao, ondeFoi, situacaoDoPixTransferido } from './pix-transferido.lista';

// A lista do dono (PX-2, PX-4 e PX-7 do protótipo do caixa que bate).

const s = (donoConfirmou: boolean, estornado: boolean, resposta: { caiu: boolean; devolvido: boolean } | null) => situacaoDoPixTransferido({ donoConfirmou, estornado, resposta });
const CAIU = { caiu: true, devolvido: false };
const NAO_CAIU = { caiu: false, devolvido: false };

describe('a situação de cada Pix transferido', () => {
  it('sem resposta do dono, vale o que quem recebeu disse na hora; a resposta dele vence', () => {
    expect([s(false, false, null), s(true, false, null), s(false, false, CAIU), s(true, false, NAO_CAIU)]).toEqual(['esperando', 'confirmado', 'confirmado', 'nao_caiu']);
  });

  it('a venda cancelada depois pede a devolução, menos quando o Pix não caiu; devolvido encerra', () => {
    expect([s(false, true, null), s(true, true, null), s(false, true, CAIU), s(true, true, NAO_CAIU), s(true, true, { caiu: true, devolvido: true })]).toEqual([
      'devolver', 'devolver', 'devolver', 'nao_caiu', 'devolvido',
    ]);
  });

  it('o que pede uma ação do dono fica em "Esperando você"', () => {
    expect((['esperando', 'devolver', 'confirmado', 'devolvido', 'nao_caiu'] as const).map(grupoDaSituacao)).toEqual(['esperando', 'esperando', 'confirmado', 'confirmado', 'nao_caiu']);
  });
});

describe('de onde veio', () => {
  it('como a equipe fala', () => {
    expect(ondeFoi({ pedidoNumero: 98, pedidoTipo: 'entrega', senha: 98 })).toBe('Delivery, pedido #98');
    expect(ondeFoi({ pedidoNumero: 41, pedidoTipo: 'retirada' })).toBe('Retirada, pedido #41');
    expect(ondeFoi({ pedidoNumero: null, pedidoTipo: 'delivery' })).toBe('Delivery');
    expect(ondeFoi({ mesa: '5', senha: null })).toBe('Mesa 5');
    expect(ondeFoi({ senha: 214 })).toBe('Balcão, senha 214');
    expect(ondeFoi({})).toBe('Balcão');
  });
});
