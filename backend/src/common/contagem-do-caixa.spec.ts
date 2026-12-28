import { BadRequestException } from '@nestjs/common';
import { contaDoCaixa, esperadoPorFormaDaSessao, type MovimentoDaFormaCrua } from './apuracao-do-caixa';
import {
  ABERTURA_MAXIMA_CENTAVOS,
  apurarFechamento,
  contadoDaForma,
  contadosDoFechamento,
  emReais,
  FECHAMENTO_COM_BRANCO_DESDE,
  formasSemContarDoTurno,
  formasSemContarEscolhidas,
  listaDeFormas,
  naoConferidasDoGravado,
  resultadoDoFechamento,
  totaisDoGravado,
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
  });

  // Revisão de 22/12/2026 (V74): o teto de 60 letras e de 30 formas recusava a forma de nome longo do cadastro (o nome não tem
  // limite) e o fechamento pelo Mister, que manda TODAS as formas do turno. Agora a régua é a forma ser do turno.
  it('as escolhidas sem contar: o nome longo do cadastro e muitas formas passam; a forma que não é do turno é 400 com o nome', () => {
    // Forma própria da loja (nenhum dos tipos canônicos), com mais de 60 letras.
    const longo = `Convênio ${'da associação dos comerciantes do bairro '.repeat(2)}`.trim();
    expect(longo.length).toBeGreaterThan(60);
    const chaveLonga = longo.toLowerCase();
    expect(formasSemContarEscolhidas([longo])).toEqual([chaveLonga]);
    const muitas = Array.from({ length: 31 }, (_, i) => `forma da loja ${i}`);
    expect(formasSemContarEscolhidas(muitas)).toHaveLength(31);
    const doTurno = ['dinheiro', 'cartao', 'pix', chaveLonga, ...muitas];
    expect(formasSemContarDoTurno(['pix', chaveLonga], doTurno)).toEqual(['pix', chaveLonga]);
    expect(formasSemContarDoTurno(formasSemContarEscolhidas(muitas), doTurno)).toHaveLength(31);
    // A chave do turno pode chegar com outra grafia ("Pix", "Cartão de crédito"): vale pela chave de conferência.
    expect(formasSemContarDoTurno(['pix', 'cartao'], ['Pix', 'Cartão de crédito'])).toEqual(['pix', 'cartao']);
    const e = (() => {
      try {
        formasSemContarDoTurno(['pix', 'inventada'], doTurno);
        return null;
      } catch (x) {
        return x as BadRequestException;
      }
    })();
    expect(e).toBeInstanceOf(BadRequestException);
    expect(String(e?.message)).toContain('"inventada"');
    expect(formasSemContarDoTurno([], doTurno)).toEqual([]);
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

  // Revisão de 22/12/2026: a leitura do fechamento antigo valia também para o NOVO, e o zero DIGITADO virava "não conferido" no
  // aviso de abrir e na auditoria — a gaveta vazia com R$ 800 esperados, que Relatórios › Turnos mostra como falta.
  it('o fechamento NOVO: com algum null, o zero digitado é zero contado; sem null, a data do fechamento decide', () => {
    // A gaveta contada 0, o Pix em branco: só o Pix ficou sem contar (antes: dinheiro e Pix).
    expect(naoConferidasDoGravado({ dinheiro: 0, pix: null }, { dinheiro: 800, pix: 30 })).toEqual(['pix']);
    expect(naoConferidasDoGravado({ dinheiro: 0, cartao: null, pix: null }, { dinheiro: 800, cartao: 50, pix: 30 }, '2026-12-22T06:24:00Z')).toEqual([
      'cartao',
      'pix',
    ]);
    // Tudo DIGITADO 0 depois da regra nova: nada ficou sem contar (é falta contada, não "sem contagem").
    const depois = new Date(FECHAMENTO_COM_BRANCO_DESDE + 60_000);
    expect(naoConferidasDoGravado({ dinheiro: 0, cartao: 0, pix: 0 }, { dinheiro: 800, pix: 30 }, depois)).toEqual([]);
    expect(naoConferidasDoGravado({ dinheiro: 0, cartao: 0, pix: 0 }, { dinheiro: 800, pix: 30 }, depois.toISOString())).toEqual([]);
    // O mesmo gravado ANTES da regra (o branco virava zero), ou sem a data: as formas com esperado ficaram sem contar.
    const antes = new Date(FECHAMENTO_COM_BRANCO_DESDE - 60_000);
    expect(naoConferidasDoGravado({ dinheiro: 0, cartao: 0, pix: 0 }, { dinheiro: 800, pix: 30 }, antes)).toEqual(['dinheiro', 'pix']);
    expect(naoConferidasDoGravado({ dinheiro: 0, cartao: 0, pix: 0 }, { dinheiro: 800, pix: 30 }, null)).toEqual(['dinheiro', 'pix']);
    expect(naoConferidasDoGravado({ dinheiro: 0, cartao: 0, pix: 0 }, { dinheiro: 800, pix: 30 }, 'torto')).toEqual(['dinheiro', 'pix']);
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

  // O TOTAL DECIDE (FT-7, regra do dono de 27/12/2026: "o importante é essa soma bater a soma das vendas, somando a abertura").
  it('a conta do turno: abertura + vendas + suprimentos − sangrias − outras saídas é o esperado de todas as formas somadas', () => {
    const forma = (f: string, x: Partial<MovimentoDaFormaCrua>): MovimentoDaFormaCrua => ({
      forma: f, mov: 0, vendas: 0, qtd_vendas: 0, estornos: 0, qtd_estornos: 0, outras_saidas: 0, qtd_outras_saidas: 0, sangrias: 0, qtd_sangrias: 0, suprimentos: 0, qtd_suprimentos: 0, ...x,
    });
    const linhas = [
      forma('Dinheiro', { mov: '190.10', vendas: '300.10', estornos: '-20', outras_saidas: '-24', sangrias: '-116', suprimentos: '50' }),
      forma('Cartão de crédito', { mov: '400', vendas: '400' }),
      forma('Cartão de débito', { mov: '80.20', vendas: '80.20' }),
      // Fora do caixa (PX-1): não entra em parte nenhuma da conta.
      forma('Pix transferido', { mov: '999', vendas: '999', qtd_vendas: 1 }),
    ];
    const conta = contaDoCaixa(linhas, '200.00');
    expect(conta).toEqual({ abertura: 20000, vendas: 76030, suprimentos: 5000, sangrias: -11600, outrasSaidas: -2400 });
    const esperado = Object.values(esperadoPorFormaDaSessao(linhas, '200.00')).reduce((s, v) => s + v, 0);
    expect(Object.values(conta).reduce((s, v) => s + v, 0)).toBe(esperado);
    expect(contaDoCaixa([], null)).toEqual({ abertura: 0, vendas: 0, suprimentos: 0, sangrias: 0, outrasSaidas: 0 });
  });

  it('o resultado no papel: bateu, faltou ou sobrou pelo total; com forma sem contar, ninguém diz que bateu', () => {
    const esperado = { dinheiro: 43000, cartao: 40000, pix: 25000 };
    // R$ 50 de dinheiro pagos no cartão: a soma bate.
    expect(resultadoDoFechamento(apurarFechamento(esperado, { dinheiro: 38000, cartao: 45000, pix: 25000 }))).toBe('O CAIXA BATEU');
    expect(resultadoDoFechamento(apurarFechamento(esperado, { dinheiro: 42000, cartao: 40000, pix: 25000 }))).toMatch(/^FALTARAM R\$\s10,00$/);
    expect(resultadoDoFechamento(apurarFechamento(esperado, { dinheiro: 43000, cartao: 40000, pix: 125000 }))).toMatch(/^SOBRARAM R\$\s1\.000,00$/);
    expect(resultadoDoFechamento(apurarFechamento(esperado, { dinheiro: 43000, cartao: 40000, pix: null }))).toBeNull();
    // A forma em branco que não tinha nada a conferir não segura o "bateu".
    expect(resultadoDoFechamento(apurarFechamento({ dinheiro: 43000, pix: 0 }, { dinheiro: 43000, pix: null }))).toBe('O CAIXA BATEU');
  });

  it('os totais do turno gravado somam todas as formas contadas, não só o dinheiro da gaveta', () => {
    const colunas = { informado: '380.00', esperado: '430.00', diferenca: '-50.00' };
    expect(totaisDoGravado({ ...colunas, informados: { dinheiro: 380, cartao: 700 }, esperados: { dinheiro: 430, cartao: 650 }, diferencas: { dinheiro: -50, cartao: 50 } })).toEqual({
      esperado: 108000, informado: 108000, diferenca: 0,
    });
    // O Pix em branco fica fora dos três números.
    expect(totaisDoGravado({ ...colunas, informados: { dinheiro: 380, pix: null }, esperados: { dinheiro: 430, pix: 90 }, diferencas: { dinheiro: -50, pix: null } })).toEqual({
      esperado: 43000, informado: 38000, diferenca: -5000,
    });
    // Nada contado: sem contado e sem diferença, com o esperado inteiro.
    expect(totaisDoGravado({ ...colunas, informados: { dinheiro: null, pix: null }, esperados: { dinheiro: 430, pix: 90 }, diferencas: { dinheiro: null, pix: null } })).toEqual({
      esperado: 52000, informado: null, diferenca: null,
    });
    // O turno antigo, sem o detalhe por forma: as colunas, que eram só o dinheiro.
    expect(totaisDoGravado({ ...colunas, informados: null, esperados: null, diferencas: null })).toEqual({ esperado: 43000, informado: 38000, diferenca: -5000 });
    // O turno aberto: nada gravado.
    expect(totaisDoGravado({ informados: null, esperados: null, diferencas: null, informado: null, esperado: null, diferenca: null })).toEqual({ esperado: null, informado: null, diferenca: null });
  });

  it('a lista das formas para a frase ("Cartão e Pix")', () => {
    expect(listaDeFormas([])).toBe('');
    expect(listaDeFormas(['Pix'])).toBe('Pix');
    expect(listaDeFormas(['Cartão', 'Pix'])).toBe('Cartão e Pix');
    expect(listaDeFormas(['Dinheiro', 'Cartão', 'Pix'])).toBe('Dinheiro, Cartão e Pix');
  });
});
