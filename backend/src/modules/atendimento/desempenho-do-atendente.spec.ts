import { lerPeriodoDoAtendente, limitesSql, MAX_DIAS_DO_PERIODO } from './desempenho-do-atendente';

// O período do DESEMPENHO DO ATENDENTE (D1; protótipo `regem-desempenho-atendente.html` v2, DS-7 — o "Personalizar" com o dia
// e a hora de início e de fim, pedido do dono em 01/12/2026). As consultas de cada bloco são provadas nas specs que montam as
// tabelas (robo-mudanca-pg, fila-e-avisos-pg, mensagens-do-robo-pg, atendente-respostas-pg, atendente-memoria-pg, ia-empresa-pg).
describe('o período do desempenho do atendente', () => {
  it('os atalhos valem como vieram; sem período ou desconhecido: os últimos 7 dias', () => {
    for (const p of ['7', '30', 'mes', 'ant']) expect(lerPeriodoDoAtendente({ periodo: p })).toEqual({ tipo: p });
    expect(lerPeriodoDoAtendente({})).toEqual({ tipo: '7' });
    expect(lerPeriodoDoAtendente({ periodo: 'ontem' })).toEqual({ tipo: '7' });
  });

  it('"Personalizar": o dia e a hora de início e de fim; o fim pode ser no dia seguinte (o turno que passa da meia-noite)', () => {
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: '2026-11-29T19:00', ate: '2026-11-30T02:00' })).toEqual({
      tipo: 'pers',
      de: '2026-11-29T19:00',
      ate: '2026-11-30T02:00',
    });
  });

  it('"Personalizar" recusa o que falta, o que não é data, o fim antes do início e o período longo demais', () => {
    const falta = { erro: 'Escolha o dia e a hora de início e de fim.' };
    expect(lerPeriodoDoAtendente({ periodo: 'pers' })).toEqual(falta);
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: '2026-11-29', ate: '2026-11-30' })).toEqual(falta); // sem a hora
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: '2026-02-30T10:00', ate: '2026-03-02T10:00' })).toEqual(falta);
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: '2026-11-29T25:00', ate: '2026-11-30T02:00' })).toEqual(falta);
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: "2026-11-29T19:00'; drop", ate: '2026-11-30T02:00' })).toEqual(falta);
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: '2026-11-30T02:00', ate: '2026-11-30T02:00' })).toEqual({ erro: 'O fim tem de ser depois do início.' });
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: '2026-11-30T02:00', ate: '2026-11-29T19:00' })).toEqual({ erro: 'O fim tem de ser depois do início.' });
    expect(lerPeriodoDoAtendente({ periodo: 'pers', de: '2025-01-01T00:00', ate: '2026-11-30T00:00' })).toEqual({
      erro: `O período vai até ${MAX_DIAS_DO_PERIODO} dias.`,
    });
  });

  it('os limites do "Personalizar" vão ao banco como parâmetro, na hora da loja (nunca o texto colado no SQL)', () => {
    const l = limitesSql({ tipo: 'pers', de: '2026-11-29T19:00', ate: '2026-11-30T02:00' }) as any;
    const partes = JSON.stringify(l.de.queryChunks);
    expect(partes).toContain('::timestamp at time zone');
    expect(l.de.queryChunks.filter((c: any) => c === '2026-11-29T19:00')).toHaveLength(1); // o valor é um parâmetro à parte
  });
});
