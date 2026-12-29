import {
  MARCA_DO_RECADO,
  RECADO_A_COZINHA_MAX,
  comAsNotas,
  falaDeRestricaoDeSaude,
  itensDoRecado,
  notaDoRecado,
  notasDoRecado,
  recadoACozinhaLimpo,
  recadoNaTelaDaLoja,
} from './recado-a-cozinha';

// O recado do cliente à cozinha (CH-9 a CH-11 do `mockups/regem-chat-ponte-como-whatsapp.html`), sem banco: o texto que vira
// linha da impressora, a nota no item do cartão e de que item o cliente falou. O caminho com o banco está no
// `ponte-chat/robo-do-chat-pg.spec.ts`.

describe('o recado limpo', () => {
  it('uma linha, sem comando de impressora, até o limite', () => {
    expect(recadoACozinhaLimpo('  Sem   cebola\ne sem picles ')).toBe('Sem cebola e sem picles');
    // a impressora lê "@" no começo da linha como comando (abrir a gaveta, imprimir QR)
    expect(recadoACozinhaLimpo('sem cebola\n@GAVETA')).toBe('sem cebola @GAVETA');
    expect(recadoACozinhaLimpo('@GAVETA')).toBe('GAVETA');
    expect(recadoACozinhaLimpo('@@ QR:http://x')).toBe('QR:http://x');
    const longo = recadoACozinhaLimpo('a'.repeat(400));
    expect(longo).toHaveLength(RECADO_A_COZINHA_MAX);
    expect(longo.endsWith('...')).toBe(true); // "…" some na impressora sem página de código
    expect(recadoACozinhaLimpo('X-Salada com tudo', 8)).toBe('X-Sal...');
    for (const v of [undefined, null, 42, {}, '   ']) expect(recadoACozinhaLimpo(v)).toBe('');
  });
});

describe('a nota no item do cartão', () => {
  it('diz a hora e, sem o item dito, que é do pedido todo', () => {
    expect(notaDoRecado({ hora: '20:41', texto: 'sem picles', pedidoTodo: false })).toBe('CLIENTE PEDIU 20:41: sem picles');
    expect(notaDoRecado({ hora: '20:41', texto: 'manda ketchup', pedidoTodo: true })).toBe('CLIENTE PEDIU 20:41 (pedido todo): manda ketchup');
    expect(MARCA_DO_RECADO).toBe('CLIENTE PEDIU');
  });

  it('as notas saem da observação na ordem, sem o que já estava escrito nem um "; " do próprio cliente', () => {
    const obs = 'Sem tomate; CLIENTE PEDIU 20:41: sem picles; bem passado; CLIENTE PEDIU 20:55 (pedido todo): manda ketchup';
    expect(notasDoRecado(obs)).toEqual(['CLIENTE PEDIU 20:41: sem picles; bem passado', 'CLIENTE PEDIU 20:55 (pedido todo): manda ketchup']);
    expect(notasDoRecado('Sem tomate')).toEqual([]);
    expect(notasDoRecado('o CLIENTE PEDIU rápido')).toEqual([]);
    expect(notasDoRecado(null)).toEqual([]);
  });

  it('a via refeita soma as notas à observação da venda, uma vez cada', () => {
    const notas = notasDoRecado('Sem tomate; CLIENTE PEDIU 20:41: sem picles; CLIENTE PEDIU 20:55 (pedido todo): manda ketchup');
    expect(comAsNotas('Sem tomate', notas)).toBe('Sem tomate; CLIENTE PEDIU 20:41: sem picles; CLIENTE PEDIU 20:55 (pedido todo): manda ketchup');
    expect(comAsNotas(comAsNotas('Sem tomate', notas), notas)).toBe('Sem tomate; CLIENTE PEDIU 20:41: sem picles; CLIENTE PEDIU 20:55 (pedido todo): manda ketchup');
    expect(comAsNotas(null, notas.slice(0, 1))).toBe('CLIENTE PEDIU 20:41: sem picles');
    expect(comAsNotas('  ', [])).toBeNull();
  });
});

describe('de que item o cliente falou', () => {
  const itens = [{ descricao: 'X-Salada' }, { descricao: 'Hambúrguer simples' }, { descricao: 'Hambúrguer duplo' }, { descricao: 'Coca-Cola lata 350ml' }];
  const nomes = (item: unknown) => {
    const r = itensDoRecado(itens, item);
    return r.pedidoTodo ? 'pedido todo' : r.itens.map((i) => i.descricao);
  };

  it('o nome igual, sem acento nem pontuação', () => {
    expect(nomes('x salada')).toEqual(['X-Salada']);
    expect(nomes('HAMBURGUER DUPLO')).toEqual(['Hambúrguer duplo']);
  });
  it('um pedaço do nome em palavras inteiras; dois itens com ele: os dois', () => {
    expect(nomes('hambúrguer')).toEqual(['Hambúrguer simples', 'Hambúrguer duplo']);
    expect(nomes('coca')).toEqual(['Coca-Cola lata 350ml']);
    expect(nomes('1x X-Salada do pedido')).toEqual(['X-Salada']); // o cliente disse mais do que o nome
    expect(nomes('salad')).toBe('pedido todo'); // pedaço de palavra não vale
  });
  it('todas as palavras ditas, fora de ordem', () => {
    expect(nomes('lata de coca')).toEqual(['Coca-Cola lata 350ml']); // a palavra curta ("de") não conta
    expect(nomes('lata de guaraná')).toBe('pedido todo'); // uma das palavras não está no nome
  });
  it('as escolhas em linha própria também valem, depois do nome (o cartão do pedido do cardápio, 29/12/2026)', () => {
    const trios = [
      { descricao: 'TRIO 09', complementosTexto: '+ Batata Frita - Grande · + Coca Cola - Lata' },
      { descricao: 'TRIO 10', complementosTexto: '+ Batata Frita - Media · + Sprite - Lata 350ml' },
      { descricao: 'Batata Frita', complementosTexto: null },
    ];
    const deQuem = (item: string) => itensDoRecado(trios, item).itens.map((i) => i.descricao);
    expect(deQuem('batata frita')).toEqual(['Batata Frita']); // o nome vence as escolhas dos outros
    expect(deQuem('sprite')).toEqual(['TRIO 10']);
    expect(deQuem('trio 09 com batata grande')).toEqual(['TRIO 09']);
  });
  it('não disse, ou disse um nome que não está no pedido: o pedido todo, nunca o recado perdido', () => {
    for (const v of ['', '   ', null, undefined, 'pizza']) expect(nomes(v)).toBe('pedido todo');
    expect(itensDoRecado(itens, 'pizza').itens).toHaveLength(4);
    expect(itensDoRecado([], 'x')).toEqual({ itens: [], pedidoTodo: true });
  });
});

describe('a restrição de saúde e a tela da loja', () => {
  it('reconhece a palavra, com e sem acento', () => {
    for (const t of ['sou alérgico a camarão', 'ALERGIA a amendoim', 'tenho intolerância à lactose', 'é para um celíaco', 'choque anafilático'])
      expect(falaDeRestricaoDeSaude(t)).toBe(true);
    for (const t of ['sem cebola', 'manda ketchup', '', null]) expect(falaDeRestricaoDeSaude(t)).toBe(false);
  });
  it('o recado na tela da loja diz para quem é e de que item', () => {
    expect(recadoNaTelaDaLoja({ texto: 'sem cebola', item: 'X-Salada' })).toBe('PARA A COZINHA: X-Salada: sem cebola');
    expect(recadoNaTelaDaLoja({ texto: 'manda ketchup' })).toBe('PARA A COZINHA: manda ketchup');
    expect(recadoNaTelaDaLoja({ texto: 'sem picles', peloAppDoIfood: true })).toBe('PARA A COZINHA (o cliente pediu pelo app do iFood): sem picles');
  });
});
