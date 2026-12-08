import { devidaEm, diaAtendido, pendente, venceHoje } from './contagem-recorrencia';

// DP-02 e DP-03 da conferência da R2 do Estoque (30/11/2026): quando a lista de contagem é devida. 30/11/2026 é segunda-feira.
describe('contagem: quando a lista é devida (a regra da tela e do "Hora de contar")', () => {
  const semanal = (diaSemana: number) => ({ ativo: true, recorrencia: 'semanal', diaSemana });
  const mensal = (diaMes: number) => ({ ativo: true, recorrencia: 'mensal', diaMes });

  it('semanal: o último dia da semana dela até hoje (domingo, vista na segunda, venceu ontem)', () => {
    expect(devidaEm(semanal(0), '2026-11-30')).toBe('2026-11-29');
    expect(devidaEm(semanal(1), '2026-11-30')).toBe('2026-11-30');
    expect(devidaEm(semanal(2), '2026-11-30')).toBe('2026-11-24');
    expect(venceHoje(semanal(1), '2026-11-30')).toBe(true);
    expect(venceHoje(semanal(0), '2026-11-30')).toBe(false);
  });

  it('mensal do dia 31: vence no último dia dos meses mais curtos (30/11, 28/02) — antes nunca vencia', () => {
    expect(devidaEm(mensal(31), '2026-11-30')).toBe('2026-11-30');
    expect(venceHoje(mensal(31), '2026-11-30')).toBe(true);
    expect(devidaEm(mensal(31), '2027-02-28')).toBe('2027-02-28');
    expect(devidaEm(mensal(31), '2028-02-29')).toBe('2028-02-29'); // bissexto
    expect(devidaEm(mensal(31), '2026-11-15')).toBe('2026-10-31'); // ainda não chegou: a de outubro
    expect(devidaEm(mensal(15), '2026-11-10')).toBe('2026-10-15');
    expect(devidaEm(mensal(30), '2026-03-01')).toBe('2026-02-28'); // a de fevereiro, no dia 28
    expect(devidaEm(mensal(10), '2026-01-05')).toBe('2025-12-10'); // virada do ano
  });

  it('diária vence todo dia; a avulsa e a desligada nunca', () => {
    expect(devidaEm({ ativo: true, recorrencia: 'diaria' }, '2026-11-30')).toBe('2026-11-30');
    expect(devidaEm({ ativo: true, recorrencia: 'avulsa' }, '2026-11-30')).toBeNull();
    expect(devidaEm({ ativo: false, recorrencia: 'diaria' }, '2026-11-30')).toBeNull();
  });

  it('pendente: venceu e não há contagem CONCLUÍDA desde o dia em que venceu (a semanal de 3 meses atrás não está "em dia")', () => {
    expect(pendente(semanal(0), '2026-11-30', '2026-11-29', '2026-01-01')).toBe(false); // contada no dia
    expect(pendente(semanal(0), '2026-11-30', '2026-08-30', '2026-01-01')).toBe(true); // contada há 3 meses
    expect(pendente(semanal(0), '2026-11-30', null, '2026-01-01')).toBe(true); // nunca contada
    expect(pendente(semanal(0), '2026-11-30', null, '2026-11-30')).toBe(false); // criada hoje: ainda não venceu
    expect(pendente({ ativo: true, recorrencia: 'diaria' }, '2026-11-30', '2026-11-30', null)).toBe(false);
    expect(pendente({ ativo: true, recorrencia: 'diaria' }, '2026-11-30', '2026-11-29', null)).toBe(true);
    expect(pendente({ ativo: true, recorrencia: 'avulsa' }, '2026-11-30', null, null)).toBe(false);
  });

  it('EST-R1-94: o dia que a contagem atende é a `data` (o dia da loja na abertura) — a régua da tela e do lembrete', () => {
    expect(diaAtendido('2026-12-05')).toBe('2026-12-05');
    expect(diaAtendido('2026-12-05T00:00:00')).toBe('2026-12-05');
    expect(diaAtendido(null)).toBeNull();
    expect(diaAtendido('')).toBeNull();
    // A diária aberta às 23h50 de 05/12 (data 05/12) e concluída às 00h10 de 06/12 não atende 06/12.
    expect(pendente({ ativo: true, recorrencia: 'diaria' }, '2026-12-06', diaAtendido('2026-12-05'), null)).toBe(true);
  });
});
