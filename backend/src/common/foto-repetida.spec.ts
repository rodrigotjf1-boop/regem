import { asMarcas, asRepetidas, bitsDiferentes, BITS_DE_DIFERENCA, dizAlgo, mesmaFoto, type MarcaDaFoto } from './foto-repetida';

// A FOTO REPETIDA: a impressão do arquivo (os mesmos bytes) e a da imagem (a mesma cena gravada de novo). A foto lisa ou escura não se compara.

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
/** Metade dos pontos acesos, sem ser um desenho repetido. */
const CENA = '0f3c5a96'.repeat(8);
/** A mesma, com `n` pontos trocados. */
const trocada = (hex: string, n: number) => {
  const bits = [...hex].map((c) => parseInt(c, 16).toString(2).padStart(4, '0')).join('').split('');
  for (let i = 0; i < n; i++) bits[i * 7] = bits[i * 7] === '1' ? '0' : '1';
  return bits.join('').match(/.{4}/g)!.map((b) => parseInt(b, 2).toString(16)).join('');
};
const m = (x: Partial<MarcaDaFoto>): MarcaDaFoto => ({ foto: 'https://x/a.jpg', arquivo: null, imagem: null, ...x });

describe('a mesma foto', () => {
  it('os mesmos bytes, mesmo com a imagem sem impressão', () => {
    expect(mesmaFoto(m({ arquivo: A }), m({ arquivo: A }))).toBe(true);
    expect(mesmaFoto(m({ arquivo: A }), m({ arquivo: B }))).toBe(false);
    expect(mesmaFoto(m({}), m({}))).toBe(false);
  });
  it('a mesma cena gravada de novo, até o limite; um ponto além dele já é outra', () => {
    expect(bitsDiferentes(CENA, trocada(CENA, BITS_DE_DIFERENCA))).toBe(BITS_DE_DIFERENCA);
    expect(mesmaFoto(m({ arquivo: A, imagem: CENA }), m({ arquivo: B, imagem: trocada(CENA, BITS_DE_DIFERENCA) }))).toBe(true);
    expect(mesmaFoto(m({ arquivo: A, imagem: CENA }), m({ arquivo: B, imagem: trocada(CENA, BITS_DE_DIFERENCA + 1) }))).toBe(false);
  });
  it('duas fotos escuras de dias diferentes não são a mesma', () => {
    const lisa = '0'.repeat(64);
    expect([dizAlgo(lisa), dizAlgo('f'.repeat(64)), dizAlgo(CENA)]).toEqual([false, false, true]);
    expect(mesmaFoto(m({ arquivo: A, imagem: lisa }), m({ arquivo: B, imagem: lisa }))).toBe(false);
  });
});

describe('as marcas guardadas', () => {
  it('só a foto que está na tarefa, uma marca por foto, e só o que tem a forma de uma impressão', () => {
    const f = ['https://x/a.jpg', 'https://x/b.jpg', 'https://x/c.jpg'];
    expect(
      asMarcas(
        [{ foto: f[0], arquivo: A, imagem: 'torta', nome: 'x' }, { foto: f[0], arquivo: B }, { foto: f[1], arquivo: 'A'.repeat(64) }, { foto: 'https://y/z.jpg', arquivo: A }, null, 'x', { foto: f[2], imagem: CENA, repetida: '2027-07-09' }],
        f,
      ),
    ).toEqual([{ foto: f[0], arquivo: A, imagem: null }, { foto: f[2], arquivo: null, imagem: CENA, repetida: '2027-07-09' }]);
    for (const x of [null, undefined, {}, 'x', 3]) expect(asMarcas(x)).toEqual([]);
  });
  it('diz o dia da outra, e o mais recente quando há mais de uma', () => {
    const novas = [m({ foto: '1', arquivo: A }), m({ foto: '2', arquivo: B })];
    const outras = ['2027-07-02', '2027-07-09', '2027-07-05'].map((dia) => ({ dia, marca: { arquivo: A, imagem: null } }));
    expect([...asRepetidas(novas, outras)]).toEqual([['1', '2027-07-09']]);
    expect(asRepetidas(novas, []).size).toBe(0);
  });
});
