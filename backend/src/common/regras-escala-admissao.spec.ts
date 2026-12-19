import {
  MSG_ADMISSAO_PENDENTE,
  MSG_MENOR_NOITE,
  avisosDaGeracao,
  bloqueios,
  conferirDias,
  gerarDiasTrabalho,
  turnoTocaANoite,
  validarAlocacao,
} from './regras-escala';

// OS SINAIS DA ADMISSÃO NA ESCALA (frente 2 da contratação, mig 582): `menor18` (CF, art. 7º, XXXIII; CLT, art. 404 — o
// menor de 18 não trabalha das 22h às 5h) e `admissaoPendente` (a admissão pelo Regem ainda não terminou). A cópia da tela
// (`frontend/src/lib/regras-escala.ts`) roda os mesmos casos no `npm run check:escala`.

const turnoDe = (horaInicio: string, horaFim: string) => ({ horaInicio, horaFim, pausaInicio: null, pausaFim: null });
// O turno do dia com 1 h de almoço (8 h de trabalho): nenhuma outra regra barra — só o sinal.
const DIA = { horaInicio: '10:00', horaFim: '19:00', pausaInicio: '14:00', pausaFim: '15:00' };

describe('regras da escala · os sinais da admissão', () => {
  it('o turno toca a noite (22h às 5h): 19h–3h, 21h–23h, 4h–10h sim; 10h–19h, 5h–13h e 17h–22h não', () => {
    expect(turnoTocaANoite(turnoDe('19:00', '03:00'))).toBe(true);
    expect(turnoTocaANoite(turnoDe('21:00', '23:00'))).toBe(true);
    expect(turnoTocaANoite(turnoDe('04:00', '10:00'))).toBe(true);
    expect(turnoTocaANoite(turnoDe('23:30', '23:45'))).toBe(true);
    expect(turnoTocaANoite(turnoDe('10:00', '19:00'))).toBe(false);
    expect(turnoTocaANoite(turnoDe('05:00', '13:00'))).toBe(false);
    expect(turnoTocaANoite(turnoDe('17:00', '22:00'))).toBe(false);
    // Horário que não se lê: não presume.
    expect(turnoTocaANoite(turnoDe('', '03:00'))).toBe(false);
    expect(turnoTocaANoite(turnoDe('25:00', '03:00'))).toBe(false);
  });

  it.each([
    ['19:00', '03:00'],
    ['21:00', '23:00'],
    ['04:00', '10:00'],
  ])('menor de 18 no turno %s–%s: bloqueio com a frase da lei', (ini, fim) => {
    const v = validarAlocacao({ jornadaTipo: 'horista', data: '2027-01-12', turno: turnoDe(ini, fim), outras: [], menor18: true });
    expect(bloqueios(v).filter((x) => x.regra === 'menor_noite')).toEqual([{ regra: 'menor_noite', nivel: 'bloqueio', msg: MSG_MENOR_NOITE }]);
    // Sem a marca, o mesmo turno não barra por isso.
    const sem = validarAlocacao({ jornadaTipo: 'horista', data: '2027-01-12', turno: turnoDe(ini, fim), outras: [] });
    expect(sem.some((x) => x.regra === 'menor_noite')).toBe(false);
  });

  it('menor de 18 no turno 10h–19h: passa', () => {
    const v = validarAlocacao({ jornadaTipo: 'horista', data: '2027-01-12', turno: turnoDe('10:00', '19:00'), outras: [], menor18: true });
    expect(v.some((x) => x.regra === 'menor_noite')).toBe(false);
  });

  it('a frase do menor é a do protótipo, literal', () => {
    expect(MSG_MENOR_NOITE).toBe(
      'Menor de 18: o turno passa das 22h. A lei proíbe trabalho noturno, das 22h às 5h, antes dos 18 (Constituição Federal, art. 7º, XXXIII; CLT, art. 404).',
    );
    expect(MSG_ADMISSAO_PENDENTE).toBe('Ainda em admissão: a lista do que falta está em Pessoas › Contratação › Admissões.');
  });

  it('em admissão: qualquer turno, também o do dia, barra — uma frase só, por mais dias que mudem', () => {
    const v = validarAlocacao({ jornadaTipo: '5x2', data: '2027-01-12', turno: DIA, outras: [], admissaoPendente: true });
    expect(bloqueios(v).map((x) => x.regra)).toEqual(['admissao_pendente']);
    const varios = conferirDias({
      jornadaTipo: '5x2',
      novos: ['2027-01-12', '2027-01-13', '2027-01-14'].map((data) => ({ data, turno: DIA })),
      outras: [],
      de: '2027-01-12',
      ate: '2027-01-14',
      admissaoPendente: true,
      menor18: true,
    });
    expect(varios.filter((x) => x.regra === 'admissao_pendente')).toHaveLength(1);
    // O turno do dia não toca a noite: a marca do menor fica calada.
    expect(varios.some((x) => x.regra === 'menor_noite')).toBe(false);
  });

  it('a geração devolve os dois sinais como AVISO (a escala sai; quem barra é a alocação)', () => {
    const noite = { horaInicio: '19:00', horaFim: '03:00', pausaInicio: '22:00', pausaFim: '23:00' };
    const dias = gerarDiasTrabalho({ jornadaTipo: '12x36', dataInicio: '2027-01-11', dataFim: '2027-01-24' });
    const v = avisosDaGeracao({ jornadaTipo: '12x36', turno: noite, dias, outras: [], de: '2027-01-11', ate: '2027-01-24', menor18: true, admissaoPendente: true });
    expect(v.filter((x) => x.regra === 'menor_noite' || x.regra === 'admissao_pendente').map((x) => [x.regra, x.nivel])).toEqual([
      ['admissao_pendente', 'aviso'],
      ['menor_noite', 'aviso'],
    ]);
    expect(bloqueios(v)).toEqual([]);
  });

  it('sem pedido de dia nenhum (lista vazia), nada a dizer', () => {
    expect(conferirDias({ novos: [], outras: [], de: '2027-01-12', ate: '2027-01-12', admissaoPendente: true, menor18: true })).toEqual([]);
  });
});
