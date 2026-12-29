import { codigoDoLote, loteDaFoto } from './lote-da-foto';

// O código do lote na foto da embalagem. Nenhum destes textos é de um produto de verdade.
const foto = (...textos: string[]) => ({ resultados: [{ transcricao: textos[0] ?? '', secoes: textos.slice(1).map((texto) => ({ texto })) }] });
const lote = (...textos: string[]) => loteDaFoto(foto(...textos))?.lote;

describe('o lote na foto da embalagem', () => {
  test('o código que vem depois da palavra, com o que as fábricas costumam pôr em volta', () => {
    const casos: [string, string][] = [
      ['LOTE: CF-2211 VAL: 12/2027', 'CF-2211'],
      ['Lote CF2211\nValidade 10/12/2027', 'CF2211'],
      ['LOTE Nº 0457/26 FAB 10/11/26', '0457/26'],
      ['LT 88231B', '88231B'],
      ['LOT.: A1 23', 'A1 23'],
      ['VAL 10/12/27 L 23456 14:32', '23456'],
      ['L:0457A', '0457A'],
      ['lote=7', '7'],
    ];
    for (const [texto, certo] of casos) expect([texto, lote(texto)]).toEqual([texto, certo]);
  });

  test('a data, a hora, o peso e a palavra sozinha não são o lote', () => {
    for (const t of ['LOTE VALIDADE 10/12/2027', 'LOTE: 10/12/2027', 'LOTE 14:32', 'LOTE 500 g', 'LOTE E VALIDADE: VIDE TAMPA', 'PESO LÍQUIDO 50 g', '7891234567895', 'LOTE: ABC', ''])
      expect([t, lote(t)]).toEqual([t, null]);
  });

  test('o mesmo código escrito duas vezes é um só; dois diferentes, ninguém sabe qual é', () => {
    expect(lote('LOTE CF-2211', 'lote: cf 2211')).toBe('CF-2211');
    expect(lote('LOTE CF-2211', 'LOTE CF-2309')).toBeNull();
    // Com a palavra escrita, o "L" solto não disputa.
    expect(lote('LOTE CF-2211 L 99812')).toBe('CF-2211');
  });

  test('a resposta fora do combinado não vira um código', () => {
    for (const d of [null, undefined, 'x', {}, { resultados: 'x' }]) expect(loteDaFoto(d)).toBeNull();
    expect(loteDaFoto({ resultados: [] })).toEqual({ lote: null });
    expect(loteDaFoto({ resultados: [null, 3, { transcricao: 5, secoes: [null, { texto: 9 }] }] })).toEqual({ lote: null });
  });

  test('o que a pessoa escreve: sem espaço sobrando, até 40 letras, e nada que não seja um código', () => {
    expect([codigoDoLote('  cf-2211 '), codigoDoLote('L 0457/26'), codigoDoLote('a'.repeat(40))]).toEqual(['cf-2211', 'L 0457/26', 'a'.repeat(40)]);
    expect([codigoDoLote(''), codigoDoLote('a'.repeat(41)), codigoDoLote('<b>'), codigoDoLote('=1+1')]).toEqual([null, null, null, null]);
  });
});
