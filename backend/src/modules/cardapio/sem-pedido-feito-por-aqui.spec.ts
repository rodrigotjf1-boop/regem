import { semPedidoFeitoPorAqui } from './robo-mudanca';
import { numeroParaOCliente, pediuPorDoCanal } from '../whatsapp/pedidos-do-robo';

// A noite de 22/12/2026 (ERR-1892 e ERR-1893): o cliente quis cancelar e mudar pedidos do Anota Aí pelo WhatsApp; a ferramenta
// só olhava o cardápio online e respondia "não achei, se foi pelo iFood ou pela 99 é pelo app" — e a IA, sem o motivo certo, se
// contradisse ("foi pelo nosso cardápio"). E chamava de "pedido 19" (a senha do dia) o pedido que o cliente conhecia como 243.
describe('sem pedido do cardápio online para cancelar ou mudar', () => {
  it('nenhum pedido em andamento: o motivo de sempre (cancelar sem a equipe; mudar oferece a equipe)', () => {
    expect(semPedidoFeitoPorAqui(null, 'cancelar')).toEqual({
      motivo: 'sem_pedido',
      mensagem:
        'Não achei pedido em andamento deste número no cardápio da loja. Se o pedido foi pelo iFood ou pela 99, o cancelamento é pelo app da plataforma.',
      chamaEquipe: false,
    });
    expect(semPedidoFeitoPorAqui(null, 'mudar')).toEqual({
      motivo: 'sem_pedido_feito',
      mensagem: 'Não achei pedido em andamento deste número nas últimas 12 horas.',
      chamaEquipe: true,
    });
  });

  it('o pedido do Anota Aí: diz qual é (o código e a senha), de onde veio e que a equipe faz — e oferece a equipe', () => {
    const m = semPedidoFeitoPorAqui({ canal: 'anotaai', displayId: '243', numero: 19 }, 'cancelar');
    expect(m.motivo).toBe('pedido_de_outro_canal');
    expect(m.chamaEquipe).toBe(true);
    expect(m.mensagem).toContain('O pedido 243 (senha 19 na loja) veio pelo Anota Aí, não pelo cardápio online');
    expect(m.mensagem).toContain('não consigo cancelar');
    expect(m.mensagem).toContain('sem acrescentar outro motivo');
    expect(m.mensagem).not.toContain('iFood');
    expect(semPedidoFeitoPorAqui({ canal: 'anotaai', displayId: '243', numero: 19 }, 'mudar').mensagem).toContain('não consigo mudar');
  });

  it('o pedido do iFood ou da 99: é pelo app onde pediu, sem a equipe', () => {
    const ifood = semPedidoFeitoPorAqui({ canal: 'ifood', displayId: '6214', numero: 31 }, 'cancelar');
    expect(ifood).toMatchObject({ motivo: 'pedido_de_outro_canal', chamaEquipe: false });
    expect(ifood.mensagem).toContain('O pedido 6214 (senha 31 na loja) foi feito pelo iFood: para cancelar, o cliente usa o app onde pediu');
    const n99 = semPedidoFeitoPorAqui({ canal: '99food', displayId: '436003', numero: null }, 'mudar');
    expect(n99.chamaEquipe).toBe(false);
    expect(n99.mensagem).toContain('O pedido 436003 foi feito pela 99: para mudar');
  });

  it('sem código nem senha: "o pedido em andamento"; canal sem nome conhecido: "por" o nome', () => {
    expect(semPedidoFeitoPorAqui({ canal: 'manual' }, 'cancelar').mensagem).toMatch(/^O pedido em andamento veio pela equipe da loja/);
    expect(semPedidoFeitoPorAqui({ canal: 'novo_canal', displayId: '9' }, 'mudar').mensagem).toMatch(/^O pedido 9 veio por novo_canal,/);
  });
});

describe('o número e a origem do pedido para o atendente', () => {
  it('o número que o cliente recebeu: o código do pedido, sem "#"; sem ele, a senha', () => {
    expect(numeroParaOCliente({ displayId: '243', numero: 19 })).toBe('243');
    expect(numeroParaOCliente({ displayId: '#171', numero: 20 })).toBe('171');
    expect(numeroParaOCliente({ displayId: null, numero: 20 })).toBe('20');
    expect(numeroParaOCliente({ displayId: '  ', numero: null })).toBeNull();
  });

  it('de onde pediu, como o cliente conhece', () => {
    expect(pediuPorDoCanal('cardapio')).toBe('o cardápio online da loja');
    expect(pediuPorDoCanal('anotaai')).toBe('o Anota Aí');
    expect(pediuPorDoCanal('99food')).toBe('a 99');
    expect(pediuPorDoCanal('IFOOD')).toBe('o iFood');
    expect(pediuPorDoCanal('novo_canal')).toBe('novo_canal');
    expect(pediuPorDoCanal(null)).toBe('a loja');
  });
});
