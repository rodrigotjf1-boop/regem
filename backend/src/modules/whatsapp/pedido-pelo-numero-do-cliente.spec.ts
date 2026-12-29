import { comoResponderPeloNumero, nomeConfere, numeroDoClienteDito, pedidoDeOutroTelefone, referenciaDoPedido } from './pedido-pelo-numero-do-cliente';

// O PEDIDO PELO NÚMERO QUE O CLIENTE DISSE (22/12/2026, a primeira noite da loja-piloto em produção): a cliente escreveu de
// outro telefone "acabei de fazer o pedido Nº 98" e o atendente respondeu com o último pedido do telefone da conversa, de seis
// dias antes. Tudo fictício.

describe('o número que o cliente disse', () => {
  it('"Nº 98", "#98", "pedido 98", "senha 34" e "código 98" viram o número; só número vira também o número do dia', () => {
    for (const dito of ['98', 'Nº 98', 'nº98', 'No. 98', '#98', 'pedido 98', 'Pedido Nº 98', 'código 98', ' 98 '])
      expect(numeroDoClienteDito(dito)).toEqual({ texto: '98', procurado: { doRegem: 98, codigos: ['98'], semCaixa: true } });
    expect(numeroDoClienteDito('senha 34')?.procurado.doRegem).toBe(34);
  });

  it('o código com letra fica só código (maiúsculo, sem caixa); o zero à esquerda não é o número do dia', () => {
    expect(numeroDoClienteDito('t5')).toEqual({ texto: 'T5', procurado: { doRegem: null, codigos: ['T5'], semCaixa: true } });
    expect(numeroDoClienteDito('0189')?.procurado).toEqual({ doRegem: null, codigos: ['0189'], semCaixa: true });
    expect(numeroDoClienteDito('ABC-123')?.texto).toBe('ABC-123');
  });

  it('vazio, frase, símbolo ou comprido demais: não é número', () => {
    for (const dito of ['', '   ', null, undefined, 'o meu pedido', '98!', "98'; drop", '1'.repeat(21)]) expect(numeroDoClienteDito(dito)).toBeNull();
  });
});

describe('o nome confere com o do pedido', () => {
  it('o primeiro nome de um aparece no outro, sem acento e sem maiúscula', () => {
    expect(nomeConfere('Bella', 'Bella Souza')).toBe(true);
    expect(nomeConfere('bela', 'Bela Souza')).toBe(true);
    expect(nomeConfere('Maria Bella', 'Bella')).toBe(true);
    expect(nomeConfere('JOÃO', 'joao pereira')).toBe(true);
    expect(nomeConfere('Souza', 'Bella Souza')).toBe(true);
  });

  it('outro nome, palavra curta, partícula ou o nome genérico do canal: não confere', () => {
    expect(nomeConfere('Carla', 'Bella Souza')).toBe(false);
    expect(nomeConfere('Bê', 'Bê Souza')).toBe(false);
    expect(nomeConfere('de', 'Ana de Souza')).toBe(false);
    expect(nomeConfere('Cliente', 'Cliente')).toBe(false);
    expect(nomeConfere('Cliente WhatsApp', 'Cliente do cardápio')).toBe(false);
    expect(nomeConfere('', 'Bella')).toBe(false);
    expect(nomeConfere('Bella', null)).toBe(false);
  });
});

describe('o pedido de outro telefone', () => {
  it('vai só a situação: nada de link, itens, endereço, valores, entregador ou telefone', () => {
    const completo = {
      numero: 34, displayId: '98', status: 'em_preparo', tipo: 'entrega', statusTexto: 'Em preparo', criadoEmTexto: 'hoje 20:10',
      acompanhar: { linkAcompanhar: 'https://exemplo.invalid/r/x' }, itens: [{ nome: 'Lanche' }], total: 52, endereco: 'Rua Exemplo, 1',
      entregadorNome: 'Fulano', clienteTelefone: '5500000000000', clienteNome: 'Bella',
    };
    expect(pedidoDeOutroTelefone(completo)).toEqual({ numero: 34, displayId: '98', status: 'em_preparo', tipo: 'entrega', statusTexto: 'Em preparo', criadoEmTexto: 'hoje 20:10' });
  });

  it('a referência é o código do pedido, senão o número do dia, senão o que o cliente disse', () => {
    expect(referenciaDoPedido({ displayId: '98', numero: 34 }, '98')).toBe('Nº 98');
    expect(referenciaDoPedido({ displayId: '#98', numero: 34 }, '98')).toBe('Nº 98');
    expect(referenciaDoPedido({ displayId: null, numero: 34 }, '34')).toBe('Nº 34');
    expect(referenciaDoPedido({}, 'T5')).toBe('Nº T5');
  });
});

describe('como o atendente responde', () => {
  it('de outro telefone: só a situação, e mudar ou cancelar com a equipe', () => {
    const t = comoResponderPeloNumero('outro_telefone', 'Nº 98');
    expect(t).toContain('O pedido Nº 98 foi feito por outro telefone');
    expect(t).toContain('Não mande link, itens, endereço, valores nem o entregador');
    expect(t).toContain('é com a equipe');
  });

  // ERR-2088 (29/12/2026): "o código 4158 é pro entregador?" ouviu "não encontrei o nº 4158 neste telefone".
  it('o código de entrega do resumo: diz de qual pedido é e que vai ao entregador na chegada', () => {
    const t = comoResponderPeloNumero('codigo_de_entrega', 'Nº 31', '4158');
    expect(t).toContain('4158 é o CÓDIGO DE ENTREGA do pedido Nº 31');
    expect(t).toContain('informa esse código ao entregador, só quando o pedido chegar');
    expect(t).not.toContain('Não achei');
  });

  it('sem o nome e com o nome que não confere: nunca diz se o pedido existe, nem fala de outro pedido no lugar', () => {
    for (const d of ['pedir_o_nome', 'nome_nao_confere'] as const) {
      const t = comoResponderPeloNumero(d, 'Nº 98');
      expect(t).toContain('Não achei o pedido Nº 98');
      expect(t).toContain('Não diga se existe ou não um pedido com esse número');
      expect(t).toContain('nem fale de outro pedido deste telefone como se fosse esse');
    }
    expect(comoResponderPeloNumero('pedir_o_nome', 'Nº 98')).toContain('Pergunte em nome de quem o pedido foi feito');
  });

  it('deste telefone e número inválido', () => {
    expect(comoResponderPeloNumero('deste_telefone', 'Nº 98')).toContain('É o pedido Nº 98 deste cliente');
    expect(comoResponderPeloNumero('numero_invalido', '')).toContain('Não entendi o número do pedido');
  });
});
