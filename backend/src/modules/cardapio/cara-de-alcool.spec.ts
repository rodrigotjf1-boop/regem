import { nomeComCaraDeAlcool, pareceTerAlcool } from './cara-de-alcool';

// A PERGUNTA "CONTÉM ÁLCOOL?": pelo nome e pelo código fiscal. É só sugestão; quem marca é a pessoa.

describe('o nome com cara de álcool', () => {
  it('a bebida e o ingrediente', () => {
    for (const n of [
      'Cerveja Heineken long neck 330ml',
      'Chopp Pilsen 300 ml',
      'Molho bourbon',
      'Costelinha ao bourbon',
      'Vinho tinto da casa',
      'Caipirinha de limão',
      'Caipiroska de morango',
      'Gin tônica',
      'Risoto ao vinho branco',
      'Saquê',
      'Conhaque para flambar',
      'Balde de cerveja',
      'Long neck',
      'Filé ao molho madeira',
    ])
      expect([n, nomeComCaraDeAlcool(n)]).toEqual([n, true]);
  });

  it('o que diz que não tem, e o que só lembra a bebida', () => {
    for (const n of [
      'Cerveja sem álcool',
      'Heineken 0,0',
      'Heineken 0.0%',
      'Cerveja zero álcool 350 ml',
      'Vinagre de vinho tinto',
      'Coca-Cola long neck',
      'Guaraná long neck 250 ml',
      'Copo para chopp 300 ml',
      'Frango caipira',
      'Ovo caipira',
      'X-bacon especial',
      'Suco de laranja',
      'Água tônica',
      'Aipim frito',
      '',
    ])
      expect([n, nomeComCaraDeAlcool(n)]).toEqual([n, false]);
  });
});

describe('com o código fiscal', () => {
  it('2203 a 2208 perguntam, com ou sem pontos; os vizinhos não', () => {
    for (const ncm of ['22030000', '2204.21.00', '22051000', '22060090', '22071090', '2208.30.20']) expect([ncm, pareceTerAlcool({ nome: 'Produto da casa', ncm })]).toEqual([ncm, true]);
    for (const ncm of ['22021000', '22090000', '21069090', '', null]) expect([ncm, pareceTerAlcool({ nome: 'Produto da casa', ncm })]).toEqual([ncm, false]);
  });

  it('o "sem álcool" escrito no nome vence o código (a cerveja sem álcool costuma ter o mesmo NCM)', () => {
    expect(pareceTerAlcool({ nome: 'Cerveja sem álcool lata', ncm: '22030000' })).toBe(false);
  });
});
