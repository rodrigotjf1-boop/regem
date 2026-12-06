import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DashboardController } from './dashboard.controller';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Lateral da auditoria de Desempenho (rodada 2, 05/12/2026): sem a data na consulta, o controlador do Painel montava o
// "hoje" à mão (`new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })`), no resumo e na linha do tempo.
// O "hoje" da operação sai de UM lugar só, o `hojeISO()` de `common/data.ts` (V46) — a mesma conta, então o dia é o mesmo:
// a EQUIVALÊNCIA confere, com o relógio parado nas viradas do dia em Brasília (e na do ano, quando o UTC já virou), que o dia
// pedido ao serviço é o que a conta antiga dava; a GUARDA confere que o controlador não volta a montar o "hoje".

describe('Painel: sem a data, o "hoje" do controlador vem do hojeISO() (V46)', () => {
  afterEach(() => jest.useRealTimers());

  const chamar = () => {
    const chamadas: any[] = [];
    const servico = {
      resumo: (...args: any[]) => chamadas.push(['resumo', ...args]),
      timeline: (...args: any[]) => chamadas.push(['timeline', ...args]),
    };
    const controlador = new DashboardController(servico as any);
    const usuario: any = { tenantId: 'empresa', permissoes: { ver_financeiro: true } };
    controlador.resumo(usuario, 'loja', undefined);
    controlador.timeline(usuario, 'loja', undefined);
    controlador.resumo(usuario, null, '2026-03-01');
    return chamadas;
  };

  it.each([
    ['2026-06-15T02:59:59.999Z', '2026-06-14'], // 23:59:59,999 em Brasília: ainda o dia 14 (em UTC já é 15)
    ['2026-06-15T03:00:00.000Z', '2026-06-15'], // a meia-noite em Brasília
    ['2026-12-31T23:30:00.000Z', '2026-12-31'], // 20:30 em Brasília
    ['2027-01-01T02:59:59.999Z', '2026-12-31'], // 23:59:59,999 em Brasília; o UTC já está em 2027
    ['2027-01-01T03:00:00.000Z', '2027-01-01'],
  ])('EQUIVALÊNCIA: às %s o resumo e a linha do tempo pedem o dia %s, o mesmo da conta antiga', (instante, dia) => {
    jest.useFakeTimers({ now: new Date(instante) });
    const contaAntiga = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    expect(contaAntiga).toBe(dia);
    expect(chamar()).toEqual([
      ['resumo', 'empresa', dia, true, 'loja'],
      ['timeline', 'empresa', dia, 'loja'],
      // A data informada passa como veio.
      ['resumo', 'empresa', '2026-03-01', true, null],
    ]);
  });

  it('GUARDA (V46): o controlador do Painel não monta o "hoje" à mão', () => {
    const fonte = readFileSync(join(__dirname, 'dashboard.controller.ts'), 'utf8');
    expect(fonte).not.toMatch(/toLocaleDateString|toISOString\(\)\.slice|new Date\(\)/);
    expect(fonte.match(/data \?\? hojeISO\(\)/g)).toHaveLength(2);
  });
});
