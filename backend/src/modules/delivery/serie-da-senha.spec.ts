import { serieDaSenha } from './serie-da-senha';
import { ORIGEM_DA_SENHA, PREFIXO_BALCAO, PREFIXO_DELIVERY, PREFIXO_TOTEM, rotuloSenha, senhaNaVia } from '../../common/senha-origem';

describe('serieDaSenha (R6)', () => {
  it('totem sai na série PRÓPRIA (T) e reaproveita a senha impressa', () => {
    expect(serieDaSenha('totem', '12')).toEqual({ senhaPrefixo: 'T', senhaReservada: 12 });
    expect(serieDaSenha('TOTEM', '7')).toEqual({ senhaPrefixo: 'T', senhaReservada: 7 });
  });

  it('totem sem senha utilizável tira uma nova, mas ainda na série dele', () => {
    for (const d of [null, undefined, '', 'abc', '0', '-3']) {
      expect(serieDaSenha('totem', d as any)).toEqual({
        senhaPrefixo: 'T',
        senhaReservada: null,
      });
    }
  });

  it('os demais canais sem o número do pedido seguem na série D de sempre (o contador)', () => {
    for (const canal of ['ifood', 'cardapio', '99food', 'anotaai', null, undefined]) {
      expect(serieDaSenha(canal as any, '12')).toEqual({});
      expect(serieDaSenha(canal as any, '12', null)).toEqual({});
    }
  });

  // Pedido do dono, 24/12/2026: "no delivery o NUMERO DO PEDIDO … ja se torna a SENHA DO DELIVERY". No turno de 24/12 a
  // série D tirava outro número no aceite (D-147 no pedido nº 151, duas "D-2" na mesma madrugada).
  it('nos outros canais, a senha D é o número do pedido — nunca o número do app', () => {
    for (const canal of ['ifood', 'cardapio', '99food', 'anotaai', 'manual']) {
      expect(serieDaSenha(canal, '306', 21)).toEqual({ senhaPrefixo: 'D', senhaReservada: 21 });
      expect(serieDaSenha(canal, '#21', '21')).toEqual({ senhaPrefixo: 'D', senhaReservada: 21 });
    }
    // o iFood manda o número dele com letras: não entra na conta
    expect(serieDaSenha('ifood', '8F2A', 151)).toEqual({ senhaPrefixo: 'D', senhaReservada: 151 });
  });

  it('número do pedido que não serve (vazio, zero, negativo, quebrado, texto) cai na série D de sempre', () => {
    for (const n of [null, undefined, '', 0, -4, 2.5, 'abc', '0']) {
      expect(serieDaSenha('anotaai', '306', n as any)).toEqual({});
    }
  });

  it('o totem continua com a senha impressa no cupom, mesmo com o número do pedido', () => {
    expect(serieDaSenha('totem', '12', 48)).toEqual({ senhaPrefixo: 'T', senhaReservada: 12 });
  });
});

// Turno de 23/12/2026: o totem vende pela NUVEM e o PDV pelo servidor da loja, cada um com o seu contador. Na mesma letra,
// o "B-163" do totem e o do PDV saíram na mesma noite. A série T nunca encontra a do PDV, nem a do delivery.
describe('a série do totem (T) é diferente das outras', () => {
  it('as três letras são distintas e de uma letra só', () => {
    const letras = [PREFIXO_BALCAO, PREFIXO_DELIVERY, PREFIXO_TOTEM];
    expect(new Set(letras).size).toBe(3);
    for (const l of letras) expect(l).toMatch(/^[A-Z]$/);
  });

  it('o mesmo número do totem e do PDV não se confundem na tela nem no papel', () => {
    expect(rotuloSenha(163, PREFIXO_TOTEM)).toBe('T-163');
    expect(rotuloSenha(163, PREFIXO_BALCAO)).toBe('B-163');
    expect(senhaNaVia(163, PREFIXO_TOTEM)).toBe('SENHA 163 - TOTEM');
    expect(senhaNaVia(163, PREFIXO_BALCAO)).toBe('SENHA 163 - BALCÃO');
    expect(ORIGEM_DA_SENHA[PREFIXO_TOTEM]).toBe('TOTEM');
  });
});
