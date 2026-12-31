import { falaDeBebida, NORMAS, oQueALeiNaoDeixa, oQueSegura } from './o-que-a-lei-nao-deixa';

// As frases que cabem e as que não cabem numa campanha (CV-8). Quem segura é esta regra: a IA pode escrever o texto, nunca liberá-lo.

const regras = (texto: string, nivel: 'segura' | 'avisa', fatos = {}) => oQueALeiNaoDeixa(texto, fatos).filter((a) => a.nivel === nivel).map((a) => a.regra);
const segura = (texto: string, fatos = {}) => regras(texto, 'segura', fatos);
const avisa = (texto: string, fatos = {}) => regras(texto, 'avisa', fatos);

describe('as três do desenho', () => {
  it('o sorteio: marca "concorra", diz a lei e põe no lugar a raspadinha em que todos ganham', () => {
    expect(oQueSegura('Peça hoje e concorra a um ano de lanche grátis!')).toEqual([
      {
        regra: 'sorteio', nivel: 'segura', trecho: 'concorra', motivo: 'Sorteio pede autorização do governo antes de divulgar, em qualquer meio.',
        troca: 'Peça hoje e raspe o seu prêmio. Todo pedido ganha.', como: 'Use a raspadinha do Clube, em que todo mundo ganha.', lei: NORMAS.sorteio,
      },
    ]);
  });
  it('o atraso: a frase inteira, e a troca promete informação', () => {
    expect(oQueSegura('Chega em 40 minutos. Se atrasar, é grátis!')).toMatchObject([
      { regra: 'pressa', trecho: 'Se atrasar, é grátis!', motivo: 'A lei proíbe estimular a pressa de quem entrega de moto.', troca: 'Acompanhe a entrega pelo mapa e saiba a hora que chega.' },
    ]);
  });
  it('o chope: a troca é o mesmo texto com a idade, e com a idade escrita a regra deixa', () => {
    const [a] = oQueSegura('Sexta tem chope em dobro até as 20h.');
    expect(a).toMatchObject({ regra: 'bebida', trecho: 'chope', troca: 'Sexta tem chope em dobro até as 20h. Só para maiores de 18 anos.' });
    expect(oQueSegura(a.troca)).toEqual([]);
    expect(falaDeBebida(a.troca)).toBe(true);
  });
  it('o texto que entra no lugar nunca cai na mesma regra', () => {
    for (const t of ['Concorra a uma TV', 'Se atrasar, é grátis', 'Cerveja em dobro', 'Avalie no Google e ganhe um brinde', 'O motoboy mais rápido ganha bônus'])
      for (const a of oQueSegura(t)) expect({ t, de: oQueSegura(a.troca) }).toEqual({ t, de: [] });
  });
});

describe('sorteio', () => {
  it.each([
    'Concorra a uma TV de 50 polegadas!', 'Peça e já está concorrendo a um ano de pizza', 'Vamos sortear 10 combos na sexta', 'Participe do nosso sorteio', 'Sorteio de um combo entre quem pedir hoje',
    'Cada pedido vale um cupom para o sorteio', 'Grande rifa da loja', 'Achou o vale-brinde, ganhou', 'Compre e entre no sorteio', 'O prêmio será sorteado no domingo', 'Peça até domingo e participe da rifa',
  ])('segura: %s', (t) => expect(segura(t)).toContain('sorteio'));
  it.each([
    'Não é sorteio: todo mundo ganha a batata.', 'Peça e ganhe uma batata, sem sorteio.', 'Nada para concorrer com o nosso lanche', 'Peça hoje e raspe o seu prêmio. Todo pedido ganha.', 'Que sorte a sua: tem lanche novo!',
    'Concorra a uma moto. Certificado de Autorização SPA/MF nº 04.012345/2026', 'O nosso concorrente não tem esse molho', 'Preço sem concorrência no bairro.', 'Ganhe um brinde na compra do combo.', 'Boa sorte na prova! Hoje tem lanche com desconto.',
    'Todo pedido ganha um brinde.', 'Vale a pena: brinde com a gente.', 'Por sorte, sobrou batata: peça e ganhe a sua.',
  ])('deixa passar: %s', (t) => expect([segura(t), avisa(t)]).toEqual([[], []]));
  it.each(['Hoje tem lanche antes do sorteio de Natal da igreja vizinha', 'No dia do sorteio dos grupos da Copa, peça o seu combo'])('na dúvida, avisa: %s', (t) => {
    expect([segura(t), avisa(t)]).toEqual([[], ['sorteio']]);
  });
});

describe('brinde em troca de avaliação', () => {
  it.each([
    'Avalie a gente no Google e ganhe um refrigerante', 'Ganhe 10% de desconto ao deixar a sua avaliação', 'Deixe 5 estrelas e receba um brinde', 'Quem avaliar no Google leva uma batata grátis', 'Dê uma nota no iFood e ganhe cupom',
    'Desconto em troca de avaliação', 'Brinde para quem avaliar a loja', 'Dê 5 estrelas e ganhe um refrigerante', 'Quem der cinco estrelas no Google ganha a sobremesa', 'Dá nota 5 pra gente e leva a batata',
    'De 5 estrelas no Google e ganhe a batata', 'Cupom de 10% por avaliação no Google', 'Deixe a sua nota no iFood e ganhe um brinde', 'Dê uma nota para a gente e receba 10% de desconto', 'Ganhe a sobremesa se der nota 5',
  ])('segura: %s', (t) => expect(segura(t)).toContain('avaliacao'));
  // As mesmas palavras, sem troca nenhuma: "de 5", "da nota", "ganhe", "por", "desconto", "brinde" (ERR-2091).
  it.each([
    'Na compra de 5 esfihas, ganhe um refrigerante.', 'Combo de 5 pastéis e ganhe a sobremesa.', '10% de desconto para quem pede mais de 5 lanches.', 'Cupom para quem é cliente há mais de cinco meses.',
    'Traga a foto da sua nota fiscal e ganhe um café.', 'Guarde a nota e ganhe 10% na próxima.', 'Dê a nota ao caixa e ganhe um café.', 'O desconto sai no valor da nota.', 'Um lanche de 5 estrelas: peça e ganhe a batata.',
    'Junte 10 estrelas no cartão e ganhe um lanche.', 'De 5 em 5 pedidos, ganhe um brinde.', 'Ganhe um brinde por pedido acima de R$ 50.', 'Dê um presente: leve 2 e pague 1.', 'Deixe o seu pedido pronto e ganhe tempo.',
    'Quem avaliou, aprovou: peça e ganhe a batata.', 'A loja mais bem avaliada do bairro dá 10% de desconto hoje.', 'Mande a nota do pedido e receba o cashback.', 'Dá para dois: leve o combo por R$ 49,90.', 'Lanche nota 10 por R$ 19,90, e leve a batata.',
  ])('cabe: %s', (t) => expect([segura(t), avisa(t)]).toEqual([[], []]));
  it.each(['Gostou? Conte como foi no Google.', 'Avalie o seu pedido, a sua opinião ajuda a cozinha.', 'Nossos clientes avaliaram com 5 estrelas. Peça o seu.', 'Hoje tem 10% de desconto no combo.', 'O lanche nota 10 está de volta'])('deixa passar: %s', (t) =>
    expect([segura(t), avisa(t)]).toEqual([[], []]));
  it('em duas frases, pode não ser troca: avisa', () => expect([segura('Avalie a gente no Google! Ganhe 10% no combo de hoje.'), avisa('Avalie a gente no Google! Ganhe 10% no combo de hoje.')]).toEqual([[], ['avaliacao']]));
});

describe('bebida', () => {
  it.each(['Chopp gelado por R$ 9,90', 'Compre 2 cervejas e leve 3', 'Balde de long neck na promoção', 'Vinho da casa com a massa', 'Happy hour: drinks em dobro', 'Saquê com o combinado', 'Caipirinha de limão', 'Open bar no sábado'])('segura: %s', (t) =>
    expect(segura(t)).toEqual(['bebida']));
  it.each([
    'Chope sem álcool em dobro', 'Cerveja zero para acompanhar', 'Costela na cerveja preta por R$ 39,90', 'Filé ao molho de vinho', 'Refrigerante 2 litros grátis', 'Suco de laranja natural', 'Vinagre de vinho no tempero', 'Confira o rumo da entrega',
    'Saque o seu cashback', 'Imagine um lanche assim', 'Guaraná litrão por R$ 9,90', 'Coca-Cola long neck com o combo', 'Original da casa, na página do cardápio', 'Um rumo novo para o seu almoço', 'Chopeira nova na loja: venha ver',
    'Brinde a sexta com um suco', 'Ganhe um brinde: gelatina de morango',
  ])('deixa passar: %s', (t) => expect(segura(t)).toEqual([]));
  it('o produto com álcool conta mesmo que o texto não diga', () => {
    expect(segura('O balde da casa por R$ 49,90', { produtoComAlcool: true })).toEqual(['bebida']);
    expect(falaDeBebida('O balde da casa', true)).toBe(true);
    // O cadastro que diz "sem álcool" não apaga o que está escrito.
    expect(segura('Cerveja em dobro', { produtoComAlcool: false })).toEqual(['bebida']);
  });
});

describe('a última chance', () => {
  const t = 'Terça tem lanche com batata por R$ 29,90. Só hoje, no nosso cardápio.';
  it('segura quando a própria oferta continua, e a troca diz até quando', () => {
    expect(oQueSegura(t, { saiEm: '2027-04-13', ofertaAte: '2027-04-30' })).toMatchObject([
      { regra: 'ultima_chance', trecho: 'Só hoje', motivo: 'A oferta continua até 30/04, então não acaba nesse dia. Pressa que não existe é propaganda enganosa.', troca: 'Terça tem lanche com batata por R$ 29,90. Até 30/04, no nosso cardápio.' },
    ]);
  });
  it('a oferta que acaba no dia deixa, e sem saber só avisa', () => {
    expect([segura(t, { saiEm: '2027-04-13', ofertaAte: '2027-04-13' }), avisa(t, { saiEm: '2027-04-13', ofertaAte: '2027-04-13' })]).toEqual([[], ['ultima_chance']]);
    expect([segura(t), avisa(t)]).toEqual([[], ['ultima_chance']]);
  });
  it.each(['A promoção não acaba hoje? Acaba no domingo.', 'Hoje a promoção vai até as 23h.', 'Última fornada às 22h.', 'O último pedido entra às 23h.'])('cabe: %s', (x) => expect(segura(x, { saiEm: '2027-04-13', ofertaAte: '2027-04-13' })).toEqual([]));
  it('"acaba hoje a promoção" só se segura quando o cadastro desmente', () => {
    expect(segura('Acaba hoje a promoção da batata!', { saiEm: '2027-04-13', ofertaAte: '2027-04-13' })).toEqual([]);
    expect(segura('Acaba hoje a promoção da batata!', { saiEm: '2027-04-13', ofertaAte: '2027-04-20' })).toEqual(['ultima_chance']);
  });
  it('a hora do dia e a semana não são pressa falsa', () => expect(oQueALeiNaoDeixa('Hoje tem batata em dobro. Toda terça, no nosso cardápio.')).toEqual([]));
});

it('toda regra traz a norma, o endereço e o dia em que foi lida', () => {
  for (const n of Object.values(NORMAS)) expect(n).toEqual({ nome: expect.stringMatching(/\S/), url: expect.stringMatching(/^https:\/\//), lidaEm: expect.stringMatching(/^2026-12-\d\d$/) });
});
it('duas coisas no mesmo texto: o que segura vem antes do que avisa', () => {
  expect(oQueALeiNaoDeixa('Só hoje: chope em dobro e concorra a uma TV').map((a) => [a.regra, a.nivel])).toEqual([['sorteio', 'segura'], ['bebida', 'segura'], ['ultima_chance', 'avisa']]);
});
it('texto vazio não diz nada', () => expect([oQueALeiNaoDeixa(''), oQueALeiNaoDeixa(null)]).toEqual([[], []]));
