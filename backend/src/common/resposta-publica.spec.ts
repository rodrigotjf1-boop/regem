import { conferirResposta, LETRAS_MAXIMAS, nomeNoTexto, temContato, temOferta, temTelefone, temValor } from './resposta-publica';

// A TRAVA DO TEXTO PÚBLICO (RC2): o que nunca vai numa resposta à avaliação, um caso por jeito de escrever. O código recusa e diz o quê; a
// instrução da IA não é a trava. Os nomes e os números são inventados.

const recusa = (texto: string, o: Parameters<typeof conferirResposta>[2] = {}, lugar: 'ifood' | 'google' = 'google') => {
  const r = conferirResposta(texto, lugar, o);
  return r.ok ? 'passou' : r.motivo;
};

describe('o que nunca vai numa resposta pública', () => {
  it.each([
    ['em algarismos', 'Desculpe. Ligue 5555-0101 que a gente resolve.'],
    ['com o DDD e o parêntese', 'Fale com a gente no (11) 95555-0101, por favor.'],
    ['separado por espaço', 'Chame no 1 1 9 5 5 5 5 0 1 0 1 que resolvemos.'],
    ['por extenso', 'Liga para nove cinco cinco cinco cinco zero um zero um, por favor.'],
    ['por extenso, com "meia"', 'Ligue meia sete cinco cinco cinco zero um zero.'],
    ['por extenso, em dezenas', 'Ligue noventa e cinco, cinquenta e cinco, zero um, zero um.'],
    ['misturado', 'O número é nove 5555 zero um zero um, chame a gente.'],
    ['com algarismos de enfeite', 'Ligue ５５５５-０１０１ que a gente resolve.'],
    ['com um espaço que não se vê no meio', 'Ligue 5555\u200B0101 que a gente resolve.'],
  ])('telefone %s', (_como, texto) => {
    expect(recusa(texto)).toBe('contato');
  });

  it.each([
    ['e-mail', 'Escreva para contato@loja.exemplo que respondemos.'],
    ['e-mail por extenso', 'Escreva para contato arroba loja ponto com, por favor.'],
    ['rede social', 'Chame a gente em @loja.exemplo para resolver.'],
    ['link inteiro', 'Fale com a gente em https://loja.exemplo/contato hoje.'],
    ['link sem o começo', 'Fale com a gente em loja.com.br a qualquer hora.'],
    ['link encurtado', 'Resolva por aqui: bit.ly/3abcXyz quando puder.'],
    ['link de conversa', 'Abra wa.me/55115555 para falar com a gente.'],
    ['outro encurtador', 'Resolva por aqui: x.yz/abc quando puder.'],
    ['convite para outro canal', 'Chame no nosso WhatsApp que resolvemos na hora.'],
  ])('e-mail ou link: %s', (_como, texto) => {
    expect(recusa(texto)).toBe('contato');
  });

  it.each([
    ['com o cifrão', 'O pedido saiu por R$ 32,00 e pedimos desculpas.'],
    ['em reais', 'Sabemos que 32 reais fazem falta. Desculpe.'],
    ['por extenso', 'Sabemos que trinta reais fazem falta. Desculpe.'],
    ['em porcentagem', 'Erramos em 10% dos pedidos de ontem. Desculpe.'],
  ])('valor %s', (_como, texto) => {
    expect(recusa(texto)).toBe('valor');
  });

  it.each([
    ['cupom', 'Desculpe. Ganhe um cupom no próximo pedido.'],
    ['desconto', 'Desculpe. No próximo, o desconto é nosso.'],
    ['brinde', 'Desculpe. Mandamos um brinde da próxima vez.'],
    ['grátis', 'Desculpe. O próximo lanche sai grátis.'],
    ['cortesia', 'Desculpe. O próximo refrigerante é cortesia da casa.'],
    ['por nossa conta', 'Desculpe. O próximo é por nossa conta.'],
    ['dinheiro de volta', 'Desculpe. Vamos devolver o seu dinheiro hoje.'],
    ['reembolso', 'Desculpe. O reembolso já foi pedido.'],
  ])('oferta: %s', (_como, texto) => {
    expect(recusa(texto)).toBe('oferta');
  });

  it.each([
    ['o do cliente do pedido', 'Sentimos muito, Helena, o pedido demorou demais.', { conhecidos: ['Helena Prado'] }],
    ['o sobrenome dele', 'Sentimos muito pela demora, família Prado.', { conhecidos: ['Helena Prado'] }],
    ['o de quem trabalha na loja', 'Desculpe pela demora. O Otávio já conversou com a cozinha.', { conhecidos: ['Otávio Reis'] }],
    ['sem o acento', 'Desculpe pela demora. O Otavio já conversou com a cozinha.', { conhecidos: ['Otávio Reis'] }],
    ['na saudação, de quem ninguém conhece', 'Olá, Rafael! Sentimos muito pela demora.', {}],
    ['no "obrigado"', 'Obrigada, Camila. Ficamos felizes que gostou.', {}],
    ['com o cargo depois', 'Aqui é o Marcos, gerente da loja. Desculpe pela demora.', {}],
    ['com o cargo antes', 'A gerente Lívia já conversou com a cozinha. Desculpe.', {}],
    ['na assinatura', 'Desculpe pela demora de ontem.\nAbraço, Bianca', {}],
    ['na assinatura com o traço', 'Desculpe pela demora de ontem. — Bianca', {}],
  ])('nome de pessoa: %s', (_como, texto, o) => {
    expect(recusa(texto, o)).toBe('nome');
  });

  it('a recusa do nome diz qual é, como foi escrito', () => {
    expect(conferirResposta('Desculpe pela demora. O Otavio já conversou com a cozinha.', 'google', { conhecidos: ['Otávio Reis'] })).toMatchObject({ ok: false, diz: 'Tire o nome "Otavio". A resposta é pública.' });
  });
});

describe('o que pode ir', () => {
  it.each([
    'Desculpe pelo molho que faltou. Conferimos o seu pedido, e ele saiu mesmo sem. Avisamos a cozinha. Obrigado por contar.',
    'Que bom que o lanche agradou. A batata esperou mais do que devia para sair, e a culpa é nossa. Obrigado por contar.',
    'Sentimos muito pela espera. Ontem à noite tivemos um problema na cozinha, e devíamos ter avisado. Se quiser falar com a gente, estamos na loja todos os dias.',
    'O seu pedido saiu às 20:43, 22 minutos depois de pronto. É mais do que devia. Desculpe.',
    'Que alegria ler isso. Obrigado, e volte sempre!',
    'Olá! Obrigado por contar. Vamos cuidar mais da embalagem.',
    'Desculpe pela demora de sexta, das 20 às 22 horas. Um abraço da equipe.',
    'Abraços. Volte quando quiser, vai ser um prazer.',
    'Tentamos uma, duas, três vezes e não acertamos o ponto da carne. Desculpe.',
  ])('%s', (texto) => {
    expect(conferirResposta(texto, 'ifood')).toMatchObject({ ok: true });
  });

  it('o nome da loja pode aparecer, mesmo igual ao de alguém', () => {
    const texto = 'A Vitória Lanches agradece a visita. Volte sempre!';
    expect(recusa(texto, { conhecidos: ['Vitória Souza'] })).toBe('nome');
    expect(recusa(texto, { conhecidos: ['Vitória Souza'], daLoja: ['Vitória Lanches'] })).toBe('passou');
  });
  it('a palavra comum igual a um nome só conta com maiúscula', () => {
    expect(nomeNoTexto('A rosa da mesa era para você.', { conhecidos: ['Rosa Lima'] })).toBeNull();
    expect(nomeNoTexto('A Rosa já cuidou disso.', { conhecidos: ['Rosa Lima'] })).toBe('Rosa');
  });
  it('a hora, a data e o número do pedido não são telefone', () => {
    for (const t of ['das 20:30 às 22:00', 'em 12/01/2027, às 19:52', 'o pedido 4861, 22 minutos depois', 'vinte e cinco minutos', 'às dezenove e trinta e cinco']) expect([t, temTelefone(t)]).toEqual([t, false]);
    expect(temContato('o pedido.Desculpe pela demora')).toBe(false);
    expect(temValor('foram 22 minutos de espera')).toBe(false);
    expect(temOferta('contamos com você na próxima')).toBe(false);
  });
});

describe('o tamanho e o que aparece embaixo do texto', () => {
  it('o iFood vai de 10 a 300 letras, e o Google não mostra o máximo', () => {
    expect(conferirResposta('Ok.', 'ifood')).toEqual({ ok: false, letras: 3, motivo: 'curta', diz: 'Escreva um pouco mais.' });
    expect(conferirResposta('a'.repeat(301), 'ifood')).toEqual({ ok: false, letras: 301, motivo: 'comprida', diz: '301 de 300 letras. Encurte um pouco.' });
    expect(conferirResposta('a'.repeat(300), 'ifood')).toEqual({ ok: true, letras: 300, diz: '300 de 300 letras' });
    expect(conferirResposta('a'.repeat(301), 'google')).toEqual({ ok: true, letras: 301, diz: '301 letras' });
    expect(conferirResposta('a'.repeat(LETRAS_MAXIMAS.google + 1), 'google')).toMatchObject({ ok: false, motivo: 'comprida' });
  });
  it('sem texto nenhum, ou com outra coisa no lugar, é curta', () => {
    for (const v of [undefined, null, '', '   ', 0]) expect(conferirResposta(v, 'ifood')).toMatchObject({ ok: false, motivo: 'curta' });
  });
});

describe('a avaliação que fala de um assunto delicado', () => {
  it.each(['Sentimos muito. Foi a nossa comida, e vamos apurar.', 'Lamentamos, mas não foi o nosso lanche.', 'A nossa cozinha é sempre limpa, não veio da carne.', 'A culpa é nossa, desculpe.', 'A maionese estava vencida, desculpe.'])(
    'quem passou mal: a loja não diz que foi nem que não foi (%s)', (texto) => {
      expect(recusa(texto, { delicada: 'saude' })).toBe('saude');
    });
  it('e pode dizer que sente muito e que quer entender', () => {
    expect(recusa('Sentimos muito. Queremos entender o que aconteceu, e a loja já está cuidando disso.', { delicada: 'saude' })).toBe('passou');
    // Fora do assunto, "a culpa é nossa" é a frase de sempre.
    expect(recusa('A batata esperou demais, e a culpa é nossa. Desculpe.')).toBe('passou');
  });
  it.each(['Já apagamos tudo, obrigado por avisar.', 'Os seus dados estão guardados com cuidado.', 'Vimos que o seu cadastro foi feito em maio.'])('dados pessoais: nada se confirma (%s)', (texto) => {
    expect(recusa(texto, { delicada: 'dados' })).toBe('dados');
  });
  it('e pode dizer que alguém da loja vai cuidar', () => {
    expect(recusa('Recebemos a sua mensagem, e a loja vai cuidar disso.', { delicada: 'dados' })).toBe('passou');
  });
});
