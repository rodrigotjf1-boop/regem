import { FRASE_MAX, TEXTOS_DA_APROVACAO, ehPinDeAprovacao, fraseArrumada, pinFacil, problemaDaFrase } from './mister-aprovacao';
import { PIN_DE_APROVACAO_ABERTO_H, situacaoDoPinDeAprovacao } from './mister-avisos.regras';

// D-AG-63 (mig 598): o PIN só para aprovar e a frase secreta — as regras puras.

describe('Mister — o PIN de aprovação e a frase secreta', () => {
  it('o formato: de 6 a 8 números, só números, e só texto', () => {
    for (const p of ['739164', '7391640', '73916402']) expect(ehPinDeAprovacao(p)).toBe(true);
    for (const p of ['73916', '739164021', '7391a4', ' 739164', '739 164', '', null, undefined, 739164, ['739164']]) expect(ehPinDeAprovacao(p)).toBe(false);
  });

  it('o PIN que se adivinha: um número só, sequência, pedaço repetido e a data de nascimento', () => {
    for (const p of ['000000', '77777777', '123456', '12345678', '456789', '567890', '654321', '098765', '121212', '123123', '12341234', '20202020']) expect([p, pinFacil(p)]).toEqual([p, true]);
    for (const p of ['739164', '258013', '1234568', '111222', '102030']) expect([p, pinFacil(p)]).toEqual([p, false]);
    const dia = '1990-03-12';
    for (const p of ['120390', '12031990', '900312', '19900312', '031290', '03121990']) expect([p, pinFacil(p, dia), pinFacil(p)]).toEqual([p, true, false]);
    expect(pinFacil('120391', dia)).toBe(false);
    for (const semDia of [null, undefined, '', 'ontem']) expect(pinFacil('120390', semDia)).toBe(false);
  });

  it('a frase: duas palavras ou mais, de 8 a 60 letras, sem endereço, sem nada invisível e sem número de senha', () => {
    for (const f of ['casa amarela', 'o cachorro do João', 'Café às 7, sempre!', "D'Ávila e a lua (cheia)"]) expect([f, problemaDaFrase(f)]).toEqual([f, null]);
    expect(problemaDaFrase('casa')).toBe(TEXTOS_DA_APROVACAO.fraseCurta);
    expect(problemaDaFrase('')).toBe(TEXTOS_DA_APROVACAO.fraseCurta);
    expect(problemaDaFrase(`casa ${'a'.repeat(FRASE_MAX)}`)).toBe(TEXTOS_DA_APROVACAO.fraseLonga);
    expect(problemaDaFrase('amarelinha')).toBe(TEXTOS_DA_APROVACAO.frasePalavras);
    expect(problemaDaFrase('a b c d e f g')).toBe(TEXTOS_DA_APROVACAO.frasePalavras);
    for (const f of ['minha senha 739164', 'minha senha 7 3 9 1', 'casa amarela 73.91.64']) expect([f, problemaDaFrase(f)]).toEqual([f, TEXTOS_DA_APROVACAO.fraseNumero]);
    for (const f of ['casa <b>amarela', 'casa\u200bamarela azul', 'entre em www.casa.com', 'casa amarela 🏠', 'casa/amarela azul']) expect([f, problemaDaFrase(f)]).toEqual([f, TEXTOS_DA_APROVACAO.fraseSimbolo]);
  });

  it('a frase é guardada sem espaço sobrando; o que não é texto vira vazio', () => {
    expect(fraseArrumada('  casa \n  amarela ')).toBe('casa amarela');
    for (const v of [null, undefined, 12345678, {}, ['casa amarela']]) expect(fraseArrumada(v)).toBe('');
  });

  it('o aviso aos presidentes: quem, a hora e o que fazer se não foi a pessoa; um por gravação', () => {
    const base = { tenantId: 'T1', colaboradorId: 'C1', nome: 'Carlos Lima', nivel: 'gerente', loja: 'Loja Centro', em: '2026-12-20T17:22:00.123Z', hora: '14:22' };
    const criou = situacaoDoPinDeAprovacao({ ...base, trocou: false });
    expect(criou).toMatchObject({ tenantId: 'T1', unidadeId: null, tipo: 'pin_de_aprovacao', chave: 'pin:C1:2026-12-20T17:22:00.123Z', titulo: 'PIN de aprovação de Carlos criado' });
    expect(criou.detalhe).toContain('Às 14:22, Carlos (gerente · Loja Centro) criou o PIN que autoriza pelo Mister');
    expect(criou.detalhe).toContain('Se não foi essa pessoa');
    const trocou = situacaoDoPinDeAprovacao({ ...base, nivel: 'presidente', loja: null, em: '2026-12-20T18:00:00.000Z', trocou: true });
    expect([trocou.titulo, trocou.chave === criou.chave]).toEqual(['PIN de aprovação de Carlos trocado', false]);
    expect(trocou.detalhe).toContain('Carlos (presidente) trocou o PIN');
    expect(PIN_DE_APROVACAO_ABERTO_H).toBe(24);
  });
});
