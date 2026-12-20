import { contarRepeticao, noSetor, SEMANAS_DO_ALERTA, SEMANAS_LIDAS, textoDaRepeticao } from './repeticao';

// A MESMA PESSOA NOS MESMOS DIAS (frente 3 da contratação, fase 7; protótipo, aba "Convocação", A:140–141): para trás, semana a
// semana, o mesmo dia da semana e a mesma faixa (o turno que toca a noite contra o de dia), até a 1ª semana sem. Da 3ª semana
// seguida em diante, pede o motivo. Função pura — sem banco.

const NOITE = { inicio: '19:00', fim: '03:00' };
const DIA = { inicio: '10:00', fim: '19:00' };

describe('a repetição da mesma pessoa nos mesmos dias', () => {
  it('as constantes: o alerta a partir da 3ª semana (proposta) e o teto de semanas lidas', () => {
    expect(SEMANAS_DO_ALERTA).toBe(3);
    expect(SEMANAS_LIDAS).toBe(26);
  });

  it('o 2º sábado seguido: conta 2 e não pede motivo (A:140)', () => {
    const r = contarRepeticao('2027-01-23', true, [{ data: '2027-01-16', ...NOITE }]);
    expect(r).toEqual({ n: 2, datas: ['2027-01-16'], noite: true });
    expect(textoDaRepeticao(r, '2027-01-23', 'Salão')).toBe(
      'Seria o 2º sábado seguido. O alerta da mesma pessoa nos mesmos dias vem a partir da 3ª semana seguida (proposta).',
    );
  });

  it('o 4º sábado seguido à noite na cozinha: conta 4, com os três dias de antes (A:141)', () => {
    const turnos = ['2027-01-02', '2027-01-09', '2027-01-16'].map((data) => ({ data, ...NOITE }));
    const r = contarRepeticao('2027-01-23', true, turnos);
    expect(r).toEqual({ n: 4, datas: ['2027-01-02', '2027-01-09', '2027-01-16'], noite: true });
    expect(textoDaRepeticao(r, '2027-01-23', 'Cozinha')).toBe(
      'Seria o 4º sábado seguido à noite na cozinha (02, 09 e 16/01). Escala fixa com o rótulo de intermitente já anulou ' +
        'contrato na Justiça do Trabalho (TRT15, o Tribunal Regional do Trabalho da 15ª Região, em 2025). Para convocar, registre ' +
        'o motivo, ou ofereça a vaga CLT.',
    );
  });

  it('noite × dia: o turno de dia no mesmo sábado não conta para o da noite, e o contrário', () => {
    const turnos = [
      { data: '2027-01-16', ...DIA },
      { data: '2027-01-09', ...NOITE },
      { data: '2027-01-02', ...NOITE },
    ];
    // À noite: a semana passada foi de dia — a sequência quebra ali.
    expect(contarRepeticao('2027-01-23', true, turnos)).toEqual({ n: 1, datas: [], noite: true });
    // De dia: só a semana passada.
    expect(contarRepeticao('2027-01-23', false, turnos)).toEqual({ n: 2, datas: ['2027-01-16'], noite: false });
    // O de dia da 3ª semana seguida, sem "à noite" no texto.
    const dias = ['2027-01-09', '2027-01-16'].map((data) => ({ data, ...DIA }));
    const r = contarRepeticao('2027-01-23', false, dias);
    expect(r.n).toBe(3);
    expect(textoDaRepeticao(r, '2027-01-23', 'Salão')).toMatch(/^Seria o 3º sábado seguido no salão \(09 e 16\/01\)\. Escala fixa/);
  });

  it('a semana que falta quebra a sequência; outro dia da semana e a data repetida não contam', () => {
    const turnos = [
      { data: '2027-01-16', ...NOITE },
      // 09/01 faltou
      { data: '2027-01-02', ...NOITE },
      { data: '2026-12-26', ...NOITE },
      { data: '2027-01-15', ...NOITE }, // sexta
      { data: '2027-01-16', ...NOITE }, // repetida
    ];
    expect(contarRepeticao('2027-01-23', true, turnos)).toEqual({ n: 2, datas: ['2027-01-16'], noite: true });
    // Atravessa a virada do ano.
    const virada = ['2026-12-26', '2027-01-02', '2027-01-09', '2027-01-16'].map((data) => ({ data, ...NOITE }));
    const r = contarRepeticao('2027-01-23', true, virada);
    expect(r).toEqual({ n: 5, datas: ['2026-12-26', '2027-01-02', '2027-01-09', '2027-01-16'], noite: true });
    expect(textoDaRepeticao(r, '2027-01-23', null)).toMatch(/^Seria o 5º sábado seguido à noite \(26\/12, 02, 09 e 16\/01\)\./);
    // Nenhuma semana antes: a 1ª (fora do protótipo).
    expect(textoDaRepeticao(contarRepeticao('2027-01-25', true, []), '2027-01-25', 'Salão')).toBe(
      'Não pegou a segunda da semana passada. O alerta da mesma pessoa nos mesmos dias vem a partir da 3ª semana seguida (proposta).',
    );
  });

  it('o gênero do dia e do setor na frase', () => {
    expect(textoDaRepeticao({ n: 2, datas: ['2027-01-18'], noite: false }, '2027-01-25', null)).toBe(
      'Seria a 2ª segunda seguida. O alerta da mesma pessoa nos mesmos dias vem a partir da 3ª semana seguida (proposta).',
    );
    expect(noSetor('Cozinha')).toBe('na cozinha');
    expect(noSetor('Salão')).toBe('no salão');
    expect(noSetor('Produção')).toBe('na produção');
    expect(noSetor('Caixa')).toBe('no caixa');
    expect(noSetor('Bar')).toBe('no bar');
    expect(noSetor('')).toBe('');
    expect(noSetor(null)).toBe('');
  });
});
