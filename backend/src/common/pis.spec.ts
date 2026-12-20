import { digitosDoPis, pisValido } from './pis';

// O PIS do link da admissão (frente 3 da contratação): 11 dígitos, o dígito verificador pelo módulo 11 com os pesos 3, 2, 9,
// 8, 7, 6, 5, 4, 3, 2 (resto 10 ou 11 → 0) e a sequência de um número só recusada.
describe('pisValido', () => {
  it('vale: 12345678900 (a soma 231 dá resto 0 → dígito 0) e 10000000008 (soma 3 → 11 − 3 = 8)', () => {
    expect(pisValido('12345678900')).toBe(true);
    expect(pisValido('10000000008')).toBe(true);
  });

  it('não vale: o dígito errado (10000000007) e a sequência de zeros, que a conta aceitaria (00000000000)', () => {
    expect(pisValido('10000000007')).toBe(false);
    expect(pisValido('00000000000')).toBe(false);
  });

  it('não vale: qualquer sequência de um número só, com 10 ou 12 dígitos, com pontos (só os dígitos entram), vazio e nulo', () => {
    for (let d = 0; d <= 9; d++) expect(pisValido(String(d).repeat(11))).toBe(false);
    expect(pisValido('1234567890')).toBe(false);
    expect(pisValido('123456789000')).toBe(false);
    expect(pisValido('123.45678.90-0')).toBe(false);
    expect(pisValido('')).toBe(false);
    expect(pisValido(null)).toBe(false);
    expect(pisValido(undefined)).toBe(false);
  });

  it('o dígito verificador muda com cada um dos 10 primeiros (todo dígito pesa)', () => {
    // Somar 1 a um dos 10 primeiros dígitos do número válido 12345678900 (o 9 vira 0) muda o dígito que a conta pede: o 0
    // do fim deixa de conferir em todos os dez casos.
    for (let i = 0; i < 10; i++) {
      const outro = `${'12345678900'.slice(0, i)}${(Number('12345678900'[i]) + 1) % 10}${'12345678900'.slice(i + 1)}`;
      expect([outro, pisValido(outro)]).toEqual([outro, false]);
    }
  });
});

describe('digitosDoPis', () => {
  it('tira os pontos, o traço e os espaços', () => {
    expect(digitosDoPis('123.45678.90-0')).toBe('12345678900');
    expect(digitosDoPis(' 100 000 000 08 ')).toBe('10000000008');
  });
});
