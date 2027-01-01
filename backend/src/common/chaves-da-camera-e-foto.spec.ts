import { caixaConferidoDisponivel } from './caixa-conferido';
import { padraoPorFotoDisponivel } from './padrao-por-foto';

describe('as chaves da câmera e da foto', () => {
  const antes = process.env.EDGE_MODE;
  afterEach(() => {
    if (antes === undefined) delete process.env.EDGE_MODE;
    else process.env.EDGE_MODE = antes;
  });

  it('nascem desligadas, e cada uma liga só a parte dela', () => {
    delete process.env.EDGE_MODE;
    expect([padraoPorFotoDisponivel({}), caixaConferidoDisponivel({})]).toEqual([false, false]);
    for (const v of ['1', 'true', ' SIM ']) expect([padraoPorFotoDisponivel({ PADRAO_POR_FOTO: v }), caixaConferidoDisponivel({ PADRAO_POR_FOTO: v })]).toEqual([true, false]);
    expect([padraoPorFotoDisponivel({ CAIXA_CONFERIDO: '1' }), caixaConferidoDisponivel({ CAIXA_CONFERIDO: '1' })]).toEqual([false, true]);
    expect([padraoPorFotoDisponivel({ PADRAO_POR_FOTO: '0' }), caixaConferidoDisponivel({ CAIXA_CONFERIDO: 'nao' })]).toEqual([false, false]);
  });

  it('no servidor da loja são sempre "não"', () => {
    process.env.EDGE_MODE = 'true';
    expect([padraoPorFotoDisponivel({ PADRAO_POR_FOTO: '1' }), caixaConferidoDisponivel({ CAIXA_CONFERIDO: '1' })]).toEqual([false, false]);
  });
});
