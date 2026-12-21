import { CODIGOS_DO_KDS, CODIGOS_PADRAO, codigoRepetido, codigosDoKds, lerCodigosDoKds, mudancasDosCodigos } from './codigos-do-kds';

// OS CÓDIGOS DO TECLADO DO KDS (pedido do dono, 20/12/2026; mig 599): só os códigos conhecidos, cada um vazio ou de 4 a 6
// números, sem repetir. 5555 = dividir a tela, de fábrica.
describe('os códigos do teclado do KDS', () => {
  it('de fábrica, só o de dividir a tela: 5555', () => {
    expect(CODIGOS_PADRAO).toEqual({ dividir: '5555', porItem: '', somar: '', resumo: '', som: '', escuro: '' });
    for (const nada of [null, undefined, {}, [], 'x', 7]) expect(codigosDoKds(nada)).toEqual(CODIGOS_PADRAO);
  });

  it('o gravado vale por código: o que veio vence, vazio desliga, torto ou desconhecido fica no padrão', () => {
    expect(codigosDoKds({ dividir: '', som: '7777' })).toEqual({ ...CODIGOS_PADRAO, dividir: '', som: '7777' });
    expect(codigosDoKds({ dividir: 5555, porItem: 'abcd', somar: '12', resumo: '1234567', xyz: '9999' })).toEqual(CODIGOS_PADRAO);
  });

  it('o que veio da tela: só os conhecidos, vazio ou de 4 a 6 números; o resto recusa com o motivo', () => {
    expect(lerCodigosDoKds({ codigos: { dividir: '4321', som: '' } })).toEqual({ ok: true, codigos: { dividir: '4321', som: '' } });
    expect(lerCodigosDoKds({ codigos: {} })).toEqual({ ok: true, codigos: {} });
    const recusa = (dto: unknown) => {
      const r = lerCodigosDoKds(dto);
      expect(r.ok).toBe(false);
      return (r as { erro: string }).erro;
    };
    for (const dto of [null, [], {}, { codigos: null }, { codigos: ['5555'] }, 'x']) expect(recusa(dto)).toBe('Mande os códigos do teclado.');
    expect(recusa({ codigos: {}, loja: 1 })).toBe('Campo desconhecido: loja.');
    expect(recusa({ codigos: { mapa: '1234' } })).toBe('Código desconhecido: mapa.');
    for (const v of [5555, '123', '1234567', '12 34', '12a4', '-123', ' ', true, null])
      expect(recusa({ codigos: { dividir: v } })).toBe('"Dividir a tela em pares e ímpares": use de 4 a 6 números, ou deixe vazio para desligar.');
  });

  it('dois com o mesmo código recusam; vários desligados (vazios) não são repetição', () => {
    expect(codigoRepetido(CODIGOS_PADRAO)).toBeNull();
    expect(codigoRepetido({ ...CODIGOS_PADRAO, som: '5555' })).toBe(
      'O código 5555 está em "Dividir a tela em pares e ímpares" e em "Som dos avisos". Cada configuração precisa do seu.',
    );
    expect(codigoRepetido({ ...CODIGOS_PADRAO, som: '55555' })).toBeNull(); // 5555 ≠ 55555
  });

  it('o que mudou, para a auditoria', () => {
    expect(mudancasDosCodigos(CODIGOS_PADRAO, { ...CODIGOS_PADRAO, dividir: '', som: '1234' })).toEqual([
      { codigo: 'dividir', de: '5555', para: '' },
      { codigo: 'som', de: '', para: '1234' },
    ]);
    expect(mudancasDosCodigos(CODIGOS_PADRAO, { ...CODIGOS_PADRAO })).toEqual([]);
    expect(CODIGOS_DO_KDS).toHaveLength(6);
  });
});
