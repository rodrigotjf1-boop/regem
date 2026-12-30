import { contaUmAcidente, foiSoComCliente } from './conta-acidente';

describe('o texto conta que alguém se machucou?', () => {
  it.each([
    'a bia queimou a mão na fritadeira',
    'A Bia queimou as duas mãos na chapa',
    'o téo cortou a ponta do dedo no fatiador',
    'cortei o dedo abrindo a caixa',
    'ela bateu com a cabeça na prateleira',
    'o ajudante quebrou um dente',
    'prendeu o dedo na porta da câmara',
    'torceu o pé na escada do depósito',
    'a Dora está com a mão queimada',
    'o Nilo ficou com o braço todo ralado',
    'a bia se queimou agora pouco',
    'me cortei na lâmina, foi pouco',
    'queimou-se com o óleo',
    'o entregador se acidentou na volta',
    'teve um acidente na cozinha',
    'e o acidente da Bia, foi comunicado?',
    'a moça nova está machucada',
    'levou um tombo no salão molhado',
    'o Téo levou choque na geladeira do bar',
    'caiu da escada trocando a lâmpada',
    'o motoboy caiu de moto',
    'escorregou no piso da cozinha',
    'bateu a moto na esquina',
    'o cliente desmaiou na fila',
    'a caixa passou mal no turno',
    'espirrou óleo no rosto dela',
    'a panela virou e caiu água quente no pé do Rafael',
    'a máquina pegou o dedo dele',
    'levei ela na upa agora',
    'está no hospital desde ontem',
    'foi atendido no pronto-socorro',
    'chamei o samu',
    'foi atropelado na saída',
  ])('"%s" conta', (t) => expect([t, contaUmAcidente(t)]).toEqual([t, true]));

  it.each([
    'o cupom caiu',
    'a venda caiu 20% esta semana',
    'o sistema caiu de novo',
    'o lanche caiu da moto',
    'o pedido caiu no chão, refaz',
    'as vendas levaram um tombo em janeiro',
    'cortar o pão só na hora',
    'se cortar o pão antes, ele seca',
    'se cortaram a luz, me avisa',
    'cebola cortada na mão',
    'a mão de obra ficou cara',
    'cortou a mão de obra pela metade',
    'comprei pé de porco e barriga de porco',
    'cortou a barriga de porco em cubos',
    'quebrou o pé da mesa 4',
    'a cadeira está com o pé quebrado',
    'bati o olho na nota e vi o erro',
    'queimou a resistência da fritadeira',
    'o fornecedor queimou o preço',
    'o tomate veio machucado',
    'as bananas chegaram todas machucadas',
    'apaguei a ficha por acidente',
    'estamos há 90 dias sem acidentes',
    'o piso antiderrapante é para evitar acidente',
    'dar choque térmico nos legumes',
    'o gerente pegou no pé da equipe',
    'caiu tudo nas minhas costas',
    'o pedido caiu na mão do cliente errado',
    'temos entrega no hospital toda terça',
    'o Rui foi no hospital entregar as marmitas',
    'sangria de 200 no caixa',
    'gosto do resumo às 9h, com o ticket médio',
    'a Bia volta de férias dia 10',
    'o exame da Dora vence em 08/03',
    '',
  ])('"%s" não conta', (t) => expect([t, contaUmAcidente(t)]).toEqual([t, false]));

  it('sem texto nenhum, não conta', () => {
    expect([contaUmAcidente(null), contaUmAcidente(undefined)]).toEqual([false, false]);
  });

  it('um texto comprido não demora', () => {
    const t0 = Date.now();
    for (const t of ['a '.repeat(4000), 'caiu '.repeat(2000), 'a mão do pé da cara '.repeat(400), 'mesa a b c d '.repeat(800)]) contaUmAcidente(t);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

describe('com quem foi: o cliente não tem ficha de acidente', () => {
  it.each([
    'o cliente que passou mal', 'um cliente escreveu que passou mal depois do pedido', 'a cliente comeu o lanche e passou mal', 'o cliente disse: passei mal com o molho', 'o cliente da mesa 5 desmaiou',
    'o cliente caiu da escada e bateu a cabeça', 'levei o cliente pra upa', 'espirrou óleo na mão da cliente', 'desmaiou uma cliente na fila', 'dois fregueses passaram mal',
  ])('"%s" foi com o cliente', (t) => expect([t, contaUmAcidente(t), foiSoComCliente(t)]).toEqual([t, true, true]));

  it.each([
    'a bia queimou a mão levando o prato do cliente', 'o cliente viu que a bia se cortou', 'o cliente disse que a bia passou mal', 'atendendo um cliente cortei o dedo', 'atendendo um cliente, a Dora escorregou',
    'o cliente escorregou e a bia queimou a mão', 'um cliente empurrou o ajudante, que caiu da escada', 'a bia queimou a mão na fritadeira',
  ])('"%s" foi com alguém da loja', (t) => expect([t, contaUmAcidente(t), foiSoComCliente(t)]).toEqual([t, true, false]));

  it('sem acidente nenhum, não foi com ninguém; um texto comprido não demora', () => {
    expect(['o cliente pagou no pix', '', null].map(foiSoComCliente)).toEqual([false, false, false]);
    const t0 = Date.now();
    for (const t of ['o cliente disse que '.repeat(400), `${'cliente '.repeat(1000)}passou mal`, 'o cliente passou mal '.repeat(200)]) foiSoComCliente(t);
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});
