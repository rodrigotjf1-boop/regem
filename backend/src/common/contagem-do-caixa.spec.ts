import { BadRequestException } from '@nestjs/common';
import {
  ABERTURA_MAXIMA_CENTAVOS,
  apurarFechamento,
  contadoDaForma,
  contadosDoFechamento,
  emReais,
  formasSemContarEscolhidas,
  listaDeFormas,
  naoConferidasDoGravado,
  valorDeAbertura,
} from './contagem-do-caixa';

// EM BRANCO NÃO É ZERO (frente do caixa, 22/12/2026). O caso da loja-piloto: o fechamento das 03:24 do "PDV ATENDIMENTO 1"
// com o Pix em branco virou −R$ 574,00 de Pix (o esperado inteiro como falta) e os turnos anteriores, com tudo em branco,
// registraram como falta o esperado inteiro — um deles R$ 7.341.

describe('contagem do caixa (pura)', () => {
  it('o contado de uma forma: em branco é null; zero digitado é zero; texto de número vale; o resto é 400 com o nome da forma', () => {
    expect(contadoDaForma(null, 'pix')).toBeNull();
    expect(contadoDaForma(undefined, 'pix')).toBeNull();
    expect(contadoDaForma('', 'pix')).toBeNull();
    expect(contadoDaForma('   ', 'pix')).toBeNull();
    expect(contadoDaForma(0, 'pix')).toBe(0);
    expect(contadoDaForma('0', 'pix')).toBe(0);
    expect(contadoDaForma(773.5, 'dinheiro')).toBe(77350);
    expect(contadoDaForma('1079.50', 'cartao')).toBe(107950);
    expect(contadoDaForma(-25, 'dinheiro')).toBe(-2500); // o turno que pagou mais do que recebeu numa forma já era aceito
    for (const ruim of ['abc', '1.079,50', '12.345', Number.NaN, Number.POSITIVE_INFINITY, {}, [], true]) {
      const e = (() => {
        try {
          contadoDaForma(ruim, 'Pix');
          return null;
        } catch (x) {
          return x;
        }
      })();
      expect(e).toBeInstanceOf(BadRequestException);
      expect((e as BadRequestException).message).toContain('"Pix"');
    }
  });

  it('o contado do fechamento junta pela chave de conferência: em branco + 50 = 50; em branco + em branco = em branco', () => {
    expect(contadosDoFechamento({ dinheiro: 773.5, cartao: 1079.5, pix: null })).toEqual({ dinheiro: 77350, cartao: 107950, pix: null });
    expect(contadosDoFechamento({ Dinheiro: null, dinheiro: 50 })).toEqual({ dinheiro: 5000 });
    expect(contadosDoFechamento({ Pix: '', pix: null })).toEqual({ pix: null });
    expect(contadosDoFechamento({ Dinheiro: 10, dinheiro: 5 })).toEqual({ dinheiro: 1500 });
    // Sem `valoresInformados`, o `valorInformado` antigo é o dinheiro.
    expect(contadosDoFechamento(undefined, 120)).toEqual({ dinheiro: 12000 });
    expect(contadosDoFechamento(undefined, undefined)).toEqual({});
    expect(() => contadosDoFechamento([1, 2])).toThrow(BadRequestException);
    expect(() => contadosDoFechamento('dinheiro=10')).toThrow(BadRequestException);
  });

  it('as formas escolhidas sem contar: a chave de conferência, sem repetir; formato errado é 400', () => {
    expect(formasSemContarEscolhidas(undefined)).toEqual([]);
    expect(formasSemContarEscolhidas(null)).toEqual([]);
    expect(formasSemContarEscolhidas(['Pix', 'pix', 'Cartão de crédito'])).toEqual(['pix', 'cartao']);
    expect(() => formasSemContarEscolhidas('pix')).toThrow(BadRequestException);
    expect(() => formasSemContarEscolhidas([1])).toThrow(BadRequestException);
    expect(() => formasSemContarEscolhidas([''])).toThrow(BadRequestException);
    expect(() => formasSemContarEscolhidas(['x'.repeat(61)])).toThrow(BadRequestException);
    expect(() => formasSemContarEscolhidas(Array.from({ length: 31 }, (_, i) => `f${i}`))).toThrow(BadRequestException);
  });

  it('o fechamento da loja-piloto (03:24): o Pix em branco fica NÃO CONFERIDO e não entra na diferença', () => {
    // Esperado R$ 2.052,00: dinheiro 1.405,50 (com a abertura), cartão 72,50 e Pix 574,00.
    const ap = apurarFechamento({ dinheiro: 140550, cartao: 7250, pix: 57400 }, { dinheiro: 77350, cartao: 107950, pix: null });
    expect(ap.esperadoTotal).toBe(205200);
    expect(ap.esperadoContado).toBe(147800);
    expect(ap.contado).toBe(185300);
    expect(ap.diferenca).toBe(37500); // 1.853,00 − 1.478,00: o Pix não entra (antes: −199,00 com −574 de Pix "faltando")
    expect(ap.naoConferidas.map((f) => f.chave)).toEqual(['pix']);
    expect(ap.formas.find((f) => f.chave === 'pix')).toEqual({ chave: 'pix', rotulo: 'Pix', esperado: 57400, contado: null, diferenca: null });
    expect(ap.formas.find((f) => f.chave === 'cartao')).toMatchObject({ contado: 107950, diferenca: 100700 });
    expect(emReais(ap.formas.find((f) => f.chave === 'pix')!)).toEqual({ chave: 'pix', rotulo: 'Pix', esperado: 574, contado: null, diferenca: null });
  });

  it('tudo em branco: nada conferido e diferença zero; o zero DIGITADO continua valendo zero (a falta é a falta)', () => {
    const branco = apurarFechamento({ dinheiro: 500000, cartao: 234100 }, { dinheiro: null, cartao: null });
    expect(branco).toMatchObject({ esperadoTotal: 734100, esperadoContado: 0, contado: 0, diferenca: 0 });
    expect(branco.naoConferidas.map((f) => f.chave)).toEqual(['cartao', 'dinheiro']);
    const zero = apurarFechamento({ dinheiro: 500000, cartao: 234100 }, { dinheiro: 0, cartao: 0 });
    expect(zero).toMatchObject({ esperadoContado: 734100, contado: 0, diferenca: -734100 });
    expect(zero.naoConferidas).toEqual([]);
    // A forma do esperado que nem chegou no corpo também fica não conferida (nunca vira zero); a escolhida sem contar aparece
    // mesmo sem esperado.
    const ausente = apurarFechamento({ dinheiro: 1000, pix: 2000 }, { dinheiro: 1000 }, ['vr']);
    expect(ausente.naoConferidas.map((f) => f.chave)).toEqual(['pix', 'vr']);
    expect(ausente.diferenca).toBe(0);
  });

  it('as não conferidas de um fechamento GRAVADO: o null de agora e, no fechamento antigo sem nada contado, as que tinham esperado', () => {
    expect(naoConferidasDoGravado({ dinheiro: 773.5, cartao: 1079.5, pix: null }, { dinheiro: 1405.5, cartao: 72.5, pix: 574 })).toEqual(['pix']);
    // O fechamento antigo com tudo em branco (gravado como zero): as formas com esperado.
    expect(naoConferidasDoGravado({ dinheiro: 0, cartao: 0, pix: 0 }, { dinheiro: 7341, cartao: 0, pix: 120 })).toEqual(['dinheiro', 'pix']);
    // O antigo com algo contado: o zero é zero (não se sabe se foi branco).
    expect(naoConferidasDoGravado({ dinheiro: 100, pix: 0 }, { dinheiro: 100, pix: 50 })).toEqual([]);
    expect(naoConferidasDoGravado(null, null)).toEqual([]);
  });

  it('o valor de abertura: ausente = 0; número ou texto com até duas casas; negativo, texto e acima do teto são 400', () => {
    expect(valorDeAbertura(undefined)).toBe(0);
    expect(valorDeAbertura(null)).toBe(0);
    expect(valorDeAbertura(0)).toBe(0);
    expect(valorDeAbertura(363)).toBe(36300);
    expect(valorDeAbertura('150.50')).toBe(15050);
    expect(valorDeAbertura(1_000_000)).toBe(ABERTURA_MAXIMA_CENTAVOS);
    for (const ruim of [-1, '-5', 'abc', '1.200,00', '', Number.NaN, {}, 1_000_000.01, '10000000'])
      expect(() => valorDeAbertura(ruim)).toThrow(BadRequestException);
  });

  it('a lista das formas para a frase ("Cartão e Pix")', () => {
    expect(listaDeFormas([])).toBe('');
    expect(listaDeFormas(['Pix'])).toBe('Pix');
    expect(listaDeFormas(['Cartão', 'Pix'])).toBe('Cartão e Pix');
    expect(listaDeFormas(['Dinheiro', 'Cartão', 'Pix'])).toBe('Dinheiro, Cartão e Pix');
  });
});
