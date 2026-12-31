import { randomUUID } from 'node:crypto';
import { campanhasPodeIrA, semRespostaDasCampanhas, situacaoDoTeto, type TetoQueChegou } from './mister-avisos-campanhas';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O teto das campanhas chegou: uma vez por teto e por mês, só ao presidente e sem o valor.

const T = randomUUID();
const CHEGOU: TetoQueChegou = { tenantId: T, fuso: null, mes: '2027-04-01', centavos: 30000 };
const DE_DIA = new Date('2027-04-12T13:00:00Z');
const DE_NOITE = new Date('2027-04-12T05:00:00Z');
const visto = (o: Record<string, unknown> = {}): any => ({ tenantId: T, tipo: 'campanhas_teto', aberto: true, chave: 'teto:2027-04:30000', ...o });

describe('o aviso de que o teto das campanhas chegou', () => {
  it('diz até quando nada sai e onde mudar, sem o valor', () => {
    expect(situacaoDoTeto(CHEGOU, [], DE_DIA)).toEqual({
      tenantId: T, unidadeId: null, tipo: 'campanhas_teto', chave: 'teto:2027-04:30000', titulo: 'O teto das campanhas de abril chegou',
      detalhe: 'Nenhuma campanha nem mensagem automática sai até sábado, 01/05. As propostas ficam guardadas.\n\nPara mandar mais este mês, mude o teto em Delivery › Marketing › Propostas, com o PIN.',
      dados: { marco: 'teto:2027-04:30000', soPresidente: true, semResolvido: true },
    });
    expect(JSON.stringify(situacaoDoTeto(CHEGOU, [], DE_DIA))).not.toContain('R$');
  });
  it('de madrugada não abre; o que já estava aberto continua', () => {
    expect(situacaoDoTeto(CHEGOU, [], DE_NOITE)).toBeNull();
    expect(situacaoDoTeto(CHEGOU, [visto()], DE_NOITE)?.chave).toBe('teto:2027-04:30000');
    expect(situacaoDoTeto(CHEGOU, [visto({ aberto: false })], DE_NOITE)).toBeNull();
    expect(situacaoDoTeto(CHEGOU, [visto({ tenantId: randomUUID() })], DE_NOITE)).toBeNull();
  });
  it('mudou o teto, ou virou o mês: é outro aviso', () => {
    expect(situacaoDoTeto({ ...CHEGOU, centavos: 40000 }, [visto()], DE_DIA)!.chave).toBe('teto:2027-04:40000');
    expect(situacaoDoTeto({ ...CHEGOU, mes: '2027-05-01' }, [visto()], DE_DIA)!.chave).toBe('teto:2027-05:30000');
  });
  it('só o presidente recebe, e o resto dos avisos não muda', () => {
    const niveis = ['presidente', 'gerente', 'supervisao', 'execucao', null];
    expect(niveis.map((n) => campanhasPodeIrA({ tipo: 'campanhas_teto' }, n))).toEqual([true, false, false, false, false]);
    expect(campanhasPodeIrA({ tipo: 'caixa_dias' }, 'gerente')).toBe(true);
    expect([semRespostaDasCampanhas({ tipo: 'campanhas_teto' }), semRespostaDasCampanhas({ tipo: 'caixa_dias' })]).toEqual(['nenhuma campanha nem automática sai até o dia 1º', null]);
  });
});
