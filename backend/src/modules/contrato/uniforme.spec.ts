import { descontoMaximoDaPeca, pecasEmTexto, uniformeDoCorpo, uniformeGuardado } from './uniforme';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O uniforme dos Ajustes da Contratação (mig 607): o que entra, o que é recusado com o motivo e a conta do desconto. Sem banco.

const BASICO = {
  pecas: [
    { nome: 'Blusa personalizada', quantidade: 2, valorCentavos: 4500 },
    { nome: 'Touca personalizada', quantidade: 1, valorCentavos: 2000 },
  ],
  prazoMeses: 6,
  descartaveis: 'touca descartável',
  roupaPropria: 'calça comprida, de preferência preta, e tênis fechado',
};
const recusa = (v: unknown) => {
  try {
    uniformeDoCorpo(v);
  } catch (e: any) {
    return e.getResponse();
  }
  return 'aceitou';
};

describe('o uniforme que a tela manda', () => {
  it('ausente mantém (V16); nulo ou sem peça tira o termo; o resto volta limpo', () => {
    expect(uniformeDoCorpo(undefined)).toBeUndefined();
    expect(uniformeDoCorpo(null)).toBeNull();
    expect(uniformeDoCorpo({ ...BASICO, pecas: [] })).toBeNull();
    expect(uniformeDoCorpo(BASICO)).toEqual(BASICO);
    // Espaço sobrando e o ponto do fim saem (a frase do termo põe o dela); vazio vira nulo.
    expect(
      uniformeDoCorpo({ ...BASICO, pecas: [{ nome: '  Blusa   polo ', quantidade: 1, valorCentavos: 1 }], descartaveis: ' touca  descartável. ', roupaPropria: '  ' }),
    ).toEqual({ pecas: [{ nome: 'Blusa polo', quantidade: 1, valorCentavos: 1 }], prazoMeses: 6, descartaveis: 'touca descartável', roupaPropria: null });
  });

  it('cada campo errado é recusado com o motivo e o código, antes de gravar (V158)', () => {
    const peca = BASICO.pecas[0];
    const comPeca = (muda: object) => ({ ...BASICO, pecas: [{ ...peca, ...muda }] });
    const casos: [unknown, RegExp][] = [
      ['blusa', /^Mande os dados do uniforme\.$/],
      [[peca], /^Mande os dados do uniforme\.$/],
      [{ ...BASICO, valor: 1 }, /^Campo que o uniforme não usa: valor\.$/],
      [{ prazoMeses: 6 }, /^Mande a lista de peças do uniforme\.$/],
      [{ ...BASICO, pecas: Array.from({ length: 11 }, (_, i) => ({ ...peca, nome: `Peça ${i}` })) }, /até 10 peças diferentes/],
      [comPeca({ tamanho: 'M' }), /^Campo que o uniforme não usa: tamanho\.$/],
      [comPeca({ nome: ' a ' }), /^Peça 1 do uniforme: escreva o nome da peça\.$/],
      [comPeca({ nome: 'x'.repeat(41) }), /o nome tem até 40 letras/],
      [{ ...BASICO, pecas: [peca, { ...peca, nome: 'BLUSA personalizada' }] }, /^"BLUSA personalizada" está duas vezes no uniforme/],
      ...[0, 21, 1.5, '2', null].map((quantidade): [unknown, RegExp] => [comPeca({ quantidade }), /^Blusa personalizada: a quantidade vai de 1 a 20\.$/]),
      ...[0, -1, 45.5, 100_001, '4500', undefined].map((valorCentavos): [unknown, RegExp] => [comPeca({ valorCentavos }), /^Blusa personalizada: informe quanto a loja paga/]),
      ...[0, 5, 24, '6', undefined].map((prazoMeses): [unknown, RegExp] => [{ ...BASICO, prazoMeses }, /^O prazo de uso do uniforme é de 3, 4, 6, 8, 10 ou 12 meses\.$/]),
      [{ ...BASICO, descartaveis: 1 }, /^O que a loja dá a cada turno: mande um texto\.$/],
      [{ ...BASICO, roupaPropria: 'x'.repeat(121) }, /^A roupa da própria pessoa: até 120 letras\.$/],
    ];
    for (const [corpo, motivo] of casos) {
      const r = recusa(corpo);
      expect([corpo, r]).toEqual([corpo, { code: 'CONTRATACAO_UNIFORME_INVALIDO', message: expect.stringMatching(motivo) }]);
    }
  });

  it('o acento não faz duas peças da mesma: "Calça" e "calca" são uma só', () => {
    const p = (nome: string) => ({ nome, quantidade: 1, valorCentavos: 1000 });
    expect(recusa({ ...BASICO, pecas: [p('Calça'), p('calca')] }).message).toContain('está duas vezes');
  });

  it('o guardado passa pela mesma conferência: fora da forma é sem uniforme, nunca um termo pela metade', () => {
    expect(uniformeGuardado(BASICO)).toEqual(BASICO);
    for (const v of [null, undefined, 'x', {}, { ...BASICO, prazoMeses: 7 }, { ...BASICO, pecas: [{ nome: 'Blusa' }] }]) expect(uniformeGuardado(v)).toBeNull();
  });
});

describe('a conta do desconto', () => {
  it('cada mês de uso, inteiro ou começado, tira uma parte igual; no fim do prazo, nada', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 30].map((m) => descontoMaximoDaPeca(4500, 6, m))).toEqual([3750, 3000, 2250, 1500, 750, 0, 0, 0]);
    // O mês começado conta inteiro; o dia da entrega é o 1º mês.
    expect(descontoMaximoDaPeca(4500, 6, 2.1)).toBe(2250);
    expect(descontoMaximoDaPeca(4500, 6, 0)).toBe(3750);
  });

  it('arredonda para baixo, a favor de quem trabalha, e nunca passa do valor da peça', () => {
    expect(descontoMaximoDaPeca(1000, 3, 1)).toBe(666);
    expect(descontoMaximoDaPeca(1, 12, 1)).toBe(0);
    for (const prazo of [3, 4, 6, 8, 10, 12]) for (let mes = 1; mes <= prazo; mes++) expect(descontoMaximoDaPeca(4999, prazo, mes)).toBeLessThan(4999);
  });
});

it('as peças em texto: "cada" só com mais de uma', () => {
  expect(pecasEmTexto(BASICO, (c) => `R$ ${c / 100}`)).toBe('Blusa personalizada, 2 (R$ 45 cada); Touca personalizada, 1 (R$ 20)');
});
