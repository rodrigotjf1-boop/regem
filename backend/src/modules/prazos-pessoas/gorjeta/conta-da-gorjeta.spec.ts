import { contaDaGorjeta, dividir, ficaNaLoja, naOrdemDoNome, type QuemDivide } from './conta-da-gorjeta';

// A PROVA DA DIVISÃO é o script do protótipo (`mockups/regem-prazos-das-pessoas.html`): as mesmas pessoas e o mesmo mês dão os mesmos centavos,
// nas três formas. Os números saíram dele, rodado à parte. Depois vêm os casos que o exemplo não tem.

const TOTAL = 712830 + 94210 + 35600;
/** Os pontos da função e as horas do mês de cada um, como no desenho. */
const EQUIPE: QuemDivide[] = [
  ['ana', 8, 84], ['bruno', 6, 182], ['carla', 6, 176], ['elisa', 10, 171], ['helena', 8, 160], ['igor', 6, 182], ['otavio', 10, 176],
].map(([id, pontos, horas]) => ({ id: String(id), pontos: Number(pontos), minutos: Number(horas) * 60 }));

const soma = (L: readonly number[]): number => L.reduce((s, x) => s + x, 0);
const centavosDe = (c: ReturnType<typeof contaDaGorjeta>): number[] => c.partes.map((p) => p.centavos);

describe('a divisão do protótipo, no centavo', () => {
  it('por horas × pontos, sem nada na loja', () => {
    const c = contaDaGorjeta({ total: TOTAL, porcentoDaLoja: 0, forma: 'horas', pessoas: EQUIPE });
    expect(c.partes).toEqual([
      { id: 'ana', centavos: 65372 }, { id: 'bruno', centavos: 106230 }, { id: 'carla', centavos: 102728 }, { id: 'elisa', centavos: 166349 },
      { id: 'helena', centavos: 124518 }, { id: 'igor', centavos: 106230 }, { id: 'otavio', centavos: 171213 },
    ]);
    expect([c.total, c.fica, c.dividido, soma(centavosDe(c))]).toEqual([842640, 0, 842640, 842640]);
  });

  it('com 20% na loja, para os encargos', () => {
    const c = contaDaGorjeta({ total: TOTAL, porcentoDaLoja: 20, forma: 'horas', pessoas: EQUIPE });
    expect([c.fica, c.dividido]).toEqual([168528, 674112]);
    expect(centavosDe(c)).toEqual([52298, 84984, 82182, 133079, 99615, 84984, 136970]);
    expect(c.fica + soma(centavosDe(c))).toBe(TOTAL);
  });

  it('por igual: o centavo que sobra vai para os primeiros da lista, com ou sem as horas', () => {
    const c = contaDaGorjeta({ total: TOTAL, porcentoDaLoja: 0, forma: 'igual', pessoas: EQUIPE });
    expect(centavosDe(c)).toEqual([120378, 120377, 120377, 120377, 120377, 120377, 120377]);
    const semHoras = EQUIPE.map((p) => ({ ...p, pontos: null, minutos: null }));
    expect(contaDaGorjeta({ total: TOTAL, porcentoDaLoja: 0, forma: 'igual', pessoas: semHoras })).toEqual(c);
  });
});

describe('a soma das partes é sempre o total', () => {
  /** Um sorteio que se repete: a prova é a mesma toda vez que roda. */
  const sorteio = (semente: number) => () => (semente = (semente * 48271) % 2147483647);

  it('em 3.000 divisões sorteadas, com o que fica na loja', () => {
    const n = sorteio(20261130);
    for (let volta = 0; volta < 3000; volta++) {
      const pessoas = Array.from({ length: 1 + (n() % 40) }, (_, i): QuemDivide => ({ id: `p${i}`, pontos: 1 + (n() % 100), minutos: 1 + (n() % 18000) }));
      const total = n() % 3_000_000;
      const porcentoDaLoja = n() % 21;
      for (const forma of ['horas', 'igual'] as const) {
        const c = contaDaGorjeta({ total, porcentoDaLoja, forma, pessoas });
        expect(c.fica + soma(centavosDe(c))).toBe(total);
        expect(c.fica * 100).toBeLessThanOrEqual(total * porcentoDaLoja);
        const pesos = pessoas.map((p) => (forma === 'igual' ? 1 : p.pontos! * p.minutos!));
        // Ninguém fica a um centavo ou mais da conta exata.
        c.partes.forEach((p, i) => expect(Math.abs(p.centavos - (c.dividido * pesos[i]) / soma(pesos))).toBeLessThan(1 + 1e-6));
      }
    }
  });

  it('com um mês enorme, que já não cabe na conta com vírgula', () => {
    const pesos = [44_640 * 100, 44_640 * 99, 1];
    expect(soma(dividir(9_000_000_000_001, pesos))).toBe(9_000_000_000_001);
  });

  it('a taxa menor que o número de pessoas: os primeiros levam um centavo', () => {
    expect(dividir(2, [1, 1, 1])).toEqual([1, 1, 0]);
    expect(dividir(0, [5, 3])).toEqual([0, 0]);
  });
});

describe('o empate é de verdade', () => {
  it('restos iguais com pesos diferentes: vai para o primeiro da lista, nunca para quem a vírgula arredondou para cima', () => {
    // 100 × 1/6 e 100 × 4/6 têm o mesmo resto (4/6). Com vírgula, 66,66666666666667 parecia maior que 16,666666666666668.
    expect(dividir(100, [1, 1, 4])).toEqual([17, 17, 66]);
    expect(dividir(100, [4, 1, 1])).toEqual([67, 17, 16]);
  });

  it('a ordem é a do nome, sem acento nem maiúscula, e a do id quando o nome se repete', () => {
    const L = [{ id: '2', nome: 'Otávio' }, { id: '9', nome: 'ana' }, { id: '3', nome: 'Ágata' }, { id: '1', nome: 'Otavio' }];
    expect(naOrdemDoNome(L).map((x) => x.id)).toEqual(['3', '9', '1', '2']);
    expect(naOrdemDoNome([...L].reverse()).map((x) => x.id)).toEqual(['3', '9', '1', '2']);
  });
});

describe('o que falta nunca vale zero', () => {
  it.each([
    ['sem as horas', { pontos: 6, minutos: null }], ['sem os pontos', { pontos: null, minutos: 600 }], ['com zero hora', { pontos: 6, minutos: 0 }],
    ['com zero ponto', { pontos: 0, minutos: 600 }], ['com horas negativas', { pontos: 6, minutos: -60 }],
  ])('%s: a conta para', (_, p) => {
    expect(() => contaDaGorjeta({ total: 1000, porcentoDaLoja: 0, forma: 'horas', pessoas: [EQUIPE[0], { id: 'x', ...p }] })).toThrow('peso');
  });

  it('sem ninguém, ou com a taxa quebrada, também para', () => {
    expect(() => dividir(1000, [])).toThrow('peso');
    expect(() => dividir(10.5, [1])).toThrow('centavos');
    expect(() => dividir(-1, [1])).toThrow('centavos');
  });

  it('o que fica na loja nunca passa do combinado', () => {
    expect([ficaNaLoja(999, 20), ficaNaLoja(4, 20), ficaNaLoja(842640, 20), ficaNaLoja(842640, 0)]).toEqual([199, 0, 168528, 0]);
  });
});
