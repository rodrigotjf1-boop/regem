import { acidenteSemAIa, comO192, LIGUE_192 } from './mister-acidente-agora';

const antes = process.env.SAUDE_E_SEGURANCA;
beforeEach(() => void (process.env.SAUDE_E_SEGURANCA = '1'));
afterAll(() => {
  if (antes === undefined) delete process.env.SAUDE_E_SEGURANCA;
  else process.env.SAUDE_E_SEGURANCA = antes;
});

describe('o 192 primeiro, mesmo que a IA esqueça', () => {
  const com = (fala: string, resposta = 'Me conte o que houve.', ...jaDito: string[]): string => comO192(fala, jaDito, resposta);

  it.each([
    'a bia queimou a mão na fritadeira', 'o entregador caiu de moto agora', 'ontem ela passou mal, e hoje desmaiou na cozinha', 'cortei o dedo, preciso comunicar?', 'a Dora escorregou pela segunda vez',
    'teve um acidente na cozinha', 'o acidente da Bia foi agora', 'no acidente a Bia machucou a mão', 'abre a ficha do acidente da Dora',
    // O cliente que está na loja também precisa do número.
    'um cliente desmaiou no salão', 'o cliente da mesa 5 passou mal', 'tem um cliente passando mal',
  ])('"%s"', (fala) => expect(com(fala)).toBe(`${LIGUE_192}\n\nMe conte o que houve.`));

  it('sem resposta nenhuma, ou só com uma reação, ele é a resposta', () => {
    expect(com('a bia queimou a mão na fritadeira', '')).toBe('Se a pessoa precisa de ajuda agora, ligue 192.');
  });

  it('uma vez para cada um: a IA já disse, agora ou há pouco; o outro acidente, mais tarde na mesma conversa, leva o número de novo', () => {
    const dita = 'Ela precisa de ajuda agora? Ligue 192. Quando ela estiver cuidada, me diga a hora.';
    expect(com('a bia queimou a mão na fritadeira', dita)).toBe(dita);
    expect(com('a bia queimou a mão, foi às 21:40', 'Anotei para conferir.', dita)).toBe('Anotei para conferir.');
    expect(com('a dora caiu da escada', 'Me conte o que houve.', dita, 'Guardado.', 'O faturamento de hoje está na tela.')).toBe(`${LIGUE_192}\n\nMe conte o que houve.`);
  });

  it.each([
    'a bia queimou a mão ontem', 'na segunda o téo se cortou', 'o acidente da Bia já foi comunicado hoje?', 'o contador recebeu a ficha de quem se machucou?', 'quanto vendi hoje?', '',
    'e o acidente da Bia?', 'o que falta do acidente da Bia?', 'tem acidente aberto?', 'quantos acidentes tivemos este mês?', 'qual o prazo desse acidente?',
    // Quem comeu e passou mal é com a segurança dos alimentos.
    'o que eu falo para o cliente que passou mal?', 'tira o X-bacon de venda, por causa do cliente que passou mal',
  ])('"%s" segue como está', (fala) => expect(com(fala)).toBe('Me conte o que houve.'));

  it('com a peça desligada, nada muda', () => {
    delete process.env.SAUDE_E_SEGURANCA;
    expect([com('a bia queimou a mão na fritadeira'), acidenteSemAIa('a bia queimou a mão', 'Não consegui.')]).toEqual(['Me conte o que houve.', 'Não consegui.']);
  });
});

describe('a IA não respondeu', () => {
  const FRASE = 'Não consegui responder agora.';

  it('o número, onde abrir a ficha e o prazo vêm antes do motivo', () => {
    expect(acidenteSemAIa('a bia queimou a mão na fritadeira', FRASE)).toBe(
      'Se a pessoa precisa de ajuda agora, ligue 192. Depois, abra a ficha em Pessoas › Saúde e segurança, na parte Acidentes, ou avise o presidente: o prazo para comunicar é o dia útil seguinte.\n\n' +
        FRASE,
    );
  });

  it('do cliente vai só o número: ele não tem ficha de acidente', () => {
    expect(acidenteSemAIa('um cliente escorregou no salão', FRASE)).toBe(`${LIGUE_192}\n\n${FRASE}`);
    expect(['o cliente que passou mal ligou de novo', 'quanto vendi hoje?'].map((t) => acidenteSemAIa(t, FRASE))).toEqual([FRASE, FRASE]);
  });
});
