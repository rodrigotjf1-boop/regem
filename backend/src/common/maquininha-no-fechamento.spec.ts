import { BadRequestException } from '@nestjs/common';
import {
  juntarMaquininha,
  lerCartaoComoMaquininha,
  MAQUININHA,
  passaNaMaquininha,
  recalculadoComoOGravado,
  trocaEntreFormas,
} from './maquininha-no-fechamento';

// A MAQUININHA NO FECHAMENTO (27/12/2026): em 4 das 5 últimas madrugadas da loja-piloto o total dela (cartão, Pix e vale juntos)
// foi lançado inteiro em "Cartão", com o resto em branco, e o turno que batia saiu com sobra.

const passa = (chave: string) => passaNaMaquininha(chave);

describe('o que passa na maquininha', () => {
  it('cartão, Pix, vale e a forma própria com tipo ou nome de vale; o dinheiro, o app, o Pix transferido e o fiado, não', () => {
    expect(['cartao', 'pix', 'vr', 'voucher', 'ticket refeição', 'vale alimentação', MAQUININHA].map(passa)).toEqual(Array(7).fill(true));
    expect(['dinheiro', 'online', 'pix_transferido', 'fiado'].map(passa)).toEqual(Array(4).fill(false));
    expect(passaNaMaquininha('ticket', 'vr')).toBe(true);
    expect(passaNaMaquininha('ticket', 'outro')).toBe(false);
    expect(passaNaMaquininha('dinheiro', 'credito')).toBe(false); // a chave manda: dinheiro nunca vai para a maquininha
  });
});

describe('um total só da maquininha', () => {
  const esperado = { dinheiro: 90_000, cartao: 20_000, pix: 45_000, voucher: 5_000 };

  it('o esperado das formas dela vira um só, e o resto continua à parte', () => {
    expect(juntarMaquininha(esperado, { dinheiro: 85_000, maquininha: 75_000 }, passa)).toEqual({
      esperado: { dinheiro: 90_000, maquininha: 70_000 },
      contados: { dinheiro: 85_000, maquininha: 75_000 },
      juntas: ['cartao', 'pix', 'voucher'],
    });
  });

  it('o campo do cartão em branco ao lado do total não atrapalha; com valor, contaria duas vezes e é recusado', () => {
    expect(juntarMaquininha(esperado, { dinheiro: null, maquininha: 75_000, cartao: null, pix: null }, passa).contados).toEqual({ dinheiro: null, maquininha: 75_000 });
    expect(() => juntarMaquininha(esperado, { maquininha: 75_000, cartao: 20_000 }, passa)).toThrow(BadRequestException);
    expect(() => juntarMaquininha(esperado, { dinheiro: 100 }, passa)).toThrow('Informe o total da maquininha');
  });

  it('o turno sem nada na maquininha espera zero dela', () => {
    expect(juntarMaquininha({ dinheiro: 100 }, { maquininha: 0 }, passa)).toEqual({ esperado: { dinheiro: 100, maquininha: 0 }, contados: { maquininha: 0 }, juntas: [] });
  });
});

describe('registrada numa forma e paga em outra', () => {
  const forma = (chave: string, esperado: number, contado: number | null) => ({ chave, esperado, contado, diferenca: contado === null ? null : contado - esperado });

  it('falta numa e sobra igual na outra: diz as duas e o valor', () => {
    expect(trocaEntreFormas([forma('dinheiro', 90_000, 85_000), forma(MAQUININHA, 70_000, 75_000)], 0)).toEqual({ registradoEm: 'dinheiro', pagoEm: MAQUININHA, valor: 5_000 });
    // Dentro do limite de diferença da loja, o turno também bate; o valor dito é o menor dos dois lados.
    expect(trocaEntreFormas([forma('dinheiro', 90_000, 85_000), forma(MAQUININHA, 70_000, 74_800)], 500)).toEqual({ registradoEm: 'dinheiro', pagoEm: MAQUININHA, valor: 4_800 });
  });

  it('sem certeza, não diz nada: total que não bate, forma em branco, três formas ou só uma', () => {
    expect(trocaEntreFormas([forma('dinheiro', 90_000, 85_000), forma('pix', 10_000, 12_000)], 0)).toBeNull();
    expect(trocaEntreFormas([forma('dinheiro', 90_000, 85_000), forma('cartao', 0, 5_000), forma('pix', 100, null)], 0)).toBeNull();
    expect(trocaEntreFormas([forma('dinheiro', 90_000, 85_000), forma('cartao', 0, 3_000), forma('pix', 0, 2_000)], 0)).toBeNull();
    expect(trocaEntreFormas([forma('dinheiro', 90_000, 90_000)], 0)).toBeNull();
    // A em branco sem nada a receber não esconde causa nenhuma.
    expect(trocaEntreFormas([forma('dinheiro', 100, 50), forma('cartao', 0, 50), forma('pix', 0, null)], 0)?.valor).toBe(50);
  });
});

describe('a leitura do turno já fechado', () => {
  it('o Cartão contado perto do total das formas dela: mostra as duas contas e a diferença lendo assim', () => {
    expect(lerCartaoComoMaquininha({ dinheiro: 850, cartao: 750, pix: null }, { dinheiro: 900, cartao: 200, pix: 450, voucher: 50 })).toEqual({
      juntas: ['cartao', 'pix', 'voucher'],
      contado: 75_000,
      esperadoSoCartao: 20_000,
      esperadoJunto: 70_000,
      diferenca: 0,
      diferencaDaMaquininha: 5_000,
      diferencaDasOutras: -5_000,
    });
  });

  it('o Pix contado à parte, o cartão que não sobra ou o contado mais perto só do cartão: nada a dizer', () => {
    const esperado = { dinheiro: 900, cartao: 200, pix: 450 };
    expect(lerCartaoComoMaquininha({ cartao: 650, pix: 450 }, esperado)).toBeNull();
    expect(lerCartaoComoMaquininha({ cartao: 200, pix: 0 }, esperado)).toBeNull();
    expect(lerCartaoComoMaquininha({ cartao: 260, pix: 0 }, esperado)).toBeNull();
    expect(lerCartaoComoMaquininha({ cartao: null }, esperado)).toBeNull();
    expect(lerCartaoComoMaquininha({ cartao: 300 }, { cartao: 200 })).toBeNull(); // sem outra forma na maquininha
    expect(lerCartaoComoMaquininha(null, null)).toBeNull();
  });

  it('o dinheiro em branco não entra na diferença lida', () => {
    expect(lerCartaoComoMaquininha({ dinheiro: null, cartao: 650 }, { dinheiro: 900, cartao: 200, pix: 450 })?.diferenca).toBe(0);
  });
});

describe('o esperado recalculado no formato gravado', () => {
  it('com a maquininha junta no gravado, as formas dela voltam juntas; sem ela, fica como está', () => {
    expect(recalculadoComoOGravado({ dinheiro: 900, cartao: 200, pix: 450 }, { dinheiro: 900, maquininha: 650 }, passa)).toEqual({ dinheiro: 900, maquininha: 650 });
    expect(recalculadoComoOGravado({ cartao: 200, pix: 450 }, { cartao: 200, pix: 400 }, passa)).toEqual({ cartao: 200, pix: 450 });
    expect(recalculadoComoOGravado({ fiado: 10, pix: 5 }, { maquininha: 5 }, passa)).toEqual({ maquininha: 5, fiado: 10 }); // divergência de verdade
  });
});
