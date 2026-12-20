import { veuDoCliente } from './veu-do-cliente';

// O véu do cliente no chat do iFood e da 99 (D-AG-33; Q13): o que a IA lê, e a volta do dado no que ela escreve.
describe('veuDoCliente', () => {
  const ida = (texto: string, nome: string | null = 'Marina') => veuDoCliente(nome).cobrir(texto);

  it.each([
    ['moro na rua das flores 120', 'moro na [endereço 1]'],
    ['Rua das Flores, 120, apto 302 bloco B. cadê meu pedido?', '[endereço 1]. cadê meu pedido?'],
    ['é na Av. Atlântica, nº 1500', 'é na [endereço 1]'],
    ['r. do catete 45 fundos', '[endereço 1]'],
    ['rua 15 de novembro, 200', '[endereço 1]'],
    ['o entregador foi na rua das flores e voltou', 'o entregador foi na [endereço 1] e voltou'],
    ['estou na Rua Ipê Amarelo, pode vir', 'estou na [endereço 1], pode vir'],
    ['é o apto 302, interfone quebrado', 'é o [endereço 1], interfone quebrado'],
    ['casa 3, portão azul', '[endereço 1], portão azul'],
    ['meu cep é 22070-011', 'meu cep é [endereço 1]'],
    ['bairro Jardim Botânico', '[endereço 1]'],
  ])('o endereço sai: %s', (texto, esperado) => expect(ida(texto)).toBe(esperado));

  it.each([
    ['me liga no (21) 99876-5432', 'me liga no [telefone 1]'],
    ['21998765432', '[telefone 1]'],
    ['+55 21 99876-5432 é meu zap', '[telefone 1] é meu zap'],
    ['meu número é 99876-5432', 'meu número é [telefone 1]'],
    ['cpf 529.982.247-25 na nota', 'cpf [documento 1] na nota'],
    ['manda pra marina@exemplo.com.br', 'manda pra [e-mail 1]'],
    ['aqui é a Marina', 'aqui é a [nome]'],
    ['MARINA aqui', '[nome] aqui'],
  ])('o contato e o nome saem: %s', (texto, esperado) => expect(ida(texto)).toBe(esperado));

  // O que o atendente precisa ler para responder não pode virar marca.
  it.each([
    'já saiu?',
    'tá na rua ainda?',
    'ele está na rua faz 20 minutos',
    'o motoboy tá na rua há 40 min',
    'mora na rua de trás',
    'cadê o pedido 1234?',
    'pedido número 5764',
    'o pedido 5764611234567890123 não chegou',
    'são 2 lanches e 1 coca de 600ml',
    'paguei R$ 1.234,56 às 19:30',
    'falta 1 hora e 20 minutos',
    'a casa está com fome',
    'quero 2 casa burger',
    'chegou às 20h30 sem o molho',
    'a marinada veio fria',
    'deixa na portaria',
    'estou em frente à padaria',
  ])('fica como está: %s', (texto) => expect(ida(texto)).toBe(texto));

  it('a volta: a resposta, o recado e o resumo saem com o dado do cliente, letra por letra', () => {
    const veu = veuDoCliente('MARINA SOUZA');
    const texto = 'Oi, aqui é a Marina Souza. Moro na Rua das Flores, 120, apto 302, liga 21 99876-5432';
    const coberto = veu.cobrir(texto);
    expect(coberto).not.toMatch(/marina|souza|flores|120|302|99876/i);
    expect(veu.descobrir(coberto)).toBe(texto);
    expect(veu.descobrir({ recado: 'entregar em [endereço 1]', querFalar: true, n: [1, '[nome]'] })).toEqual({
      recado: 'entregar em Rua das Flores, 120, apto 302',
      querFalar: true,
      n: [1, 'Marina'],
    });
  });

  it('o mesmo dado leva a mesma marca na conversa inteira; dados diferentes, marcas diferentes', () => {
    const veu = veuDoCliente(null);
    expect(veu.cobrir('rua das flores 120')).toBe('[endereço 1]');
    expect(veu.cobrir('não, é na rua do sol 8')).toBe('não, é na [endereço 2]');
    expect(veu.cobrir('Rua das Flores 120 mesmo')).toBe('[endereço 1] mesmo');
    expect(veu.nome).toBeNull();
  });

  it('a marca escrita de outro jeito volta igual; a que a IA inventou some', () => {
    const veu = veuDoCliente('Marina');
    veu.cobrir('rua das flores 120');
    expect(veu.descobrir('Certo, [Nome]! Anotei [Endereco 1].')).toBe('Certo, Marina! Anotei rua das flores 120.');
    expect(veu.descobrir('É o [endereço]?')).toBe('É o rua das flores 120?');
    expect(veu.descobrir('Ligo no [telefone 4]')).toBe('Ligo no ');
  });

  it('o que a plataforma manda no lugar do nome não vira marca ("Cliente")', () => {
    const veu = veuDoCliente('Cliente');
    expect(veu.nome).toBeNull();
    expect(veu.cobrir('o cliente quer saber do pedido')).toBe('o cliente quer saber do pedido');
  });

  it('cobre o retorno de uma ferramenta sem mexer no que não é texto, e aguenta texto comprido', () => {
    const veu = veuDoCliente('Marina');
    const d = { ok: true, mensagem: 'Recado: rua das flores 120', em: null, n: 3 };
    expect(veu.cobrirTudo(d)).toEqual({ ok: true, mensagem: 'Recado: [endereço 1]', em: null, n: 3 });
    const longo = 'rua '.repeat(5000) + 'a'.repeat(20000) + '1 '.repeat(5000);
    expect(veu.descobrir(veu.cobrir(longo))).toBe(longo);
  });
});
