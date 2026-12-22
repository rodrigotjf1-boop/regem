// As regras da escala da loja (fase E1 de `docs/plano-escala-pela-conversa.md`): a leitura dos campos de cada tipo e a
// conferência do período, sem banco. Fevereiro de 2027: o dia 01 é segunda; os domingos são 07, 14, 21 e 28.
import {
  conferirRegrasDaLoja,
  lerRegraDaLoja,
  resumoDaRegra,
  type DiaNaConferencia,
  type EntradaDaConferencia,
  type IdsDaLoja,
  type NomesDaLoja,
  type RegraNaConferencia,
} from './regras-da-loja';

const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const MARTA = u(1);
const ROSA = u(2);
const LIA = u(3);
const BIA = u(4);
const DORA = u(5);
const GERENTE = u(11);
const ATENDENTE = u(12);
const CHAPEIRA = u(13);
const AUXILIAR = u(14);
const NOITE = u(21);

const ids: IdsDaLoja = {
  pessoas: new Set([MARTA, ROSA, LIA, BIA, DORA]),
  funcoes: new Set([GERENTE, ATENDENTE, CHAPEIRA, AUXILIAR]),
  turnos: new Set([NOITE]),
};
const nomes: NomesDaLoja = {
  pessoas: new Map([
    [MARTA, 'Marta'],
    [ROSA, 'Rosa'],
    [LIA, 'Lia'],
    [BIA, 'Bia'],
    [DORA, 'Dora'],
  ]),
  funcoes: new Map([
    [GERENTE, 'Gerente'],
    [ATENDENTE, 'Atendente'],
    [CHAPEIRA, 'Chapeira'],
    [AUXILIAR, 'Auxiliar'],
  ]),
  turnos: new Map([[NOITE, { nome: 'Noite', horaInicio: '19:00:00', horaFim: '03:40:00' }]]),
};

const dia = (n: number) => `2027-02-${String(n).padStart(2, '0')}`;

// Um turno da noite de uma pessoa num dia de fevereiro.
function t(p: string, n: number, funcaoId: string, extra: Partial<DiaNaConferencia> = {}): DiaNaConferencia {
  return {
    colaboradorId: p,
    data: dia(n),
    daLoja: true,
    funcaoId,
    turnoId: NOITE,
    horaInicio: '19:00',
    horaFim: '03:40',
    pausaInicio: '00:00',
    pausaFim: '01:00',
    ...extra,
  };
}
// A pessoa trabalha todos os dias de 01 a 28, menos as folgas.
function mes(p: string, funcaoId: string, folgas: number[]): DiaNaConferencia[] {
  const out: DiaNaConferencia[] = [];
  for (let n = 1; n <= 28; n++) if (!folgas.includes(n)) out.push(t(p, n, funcaoId));
  return out;
}

let seq = 0;
function regra(tipo: RegraNaConferencia['tipo'], params: any, extra: Partial<RegraNaConferencia> = {}): RegraNaConferencia {
  const lida = lerRegraDaLoja(tipo, params, ids);
  if (!lida.ok) throw new Error(`regra recusada no teste: ${lida.motivo}`);
  return { id: `r${++seq}`, tipo, params: lida.params, forca: 'obrigatoria', valeDe: null, valeAte: null, situacao: 'valendo', ...extra };
}

function conferir(dias: DiaNaConferencia[], regras: RegraNaConferencia[], fechados: string[] = []): ReturnType<typeof conferirRegrasDaLoja> {
  const e: EntradaDaConferencia = {
    de: dia(1),
    ate: dia(28),
    janelaDe: dia(1),
    janelaAte: dia(28),
    dias,
    regras,
    nomes,
    fechados: new Set(fechados),
  };
  return conferirRegrasDaLoja(e);
}

describe('lerRegraDaLoja — os campos de cada tipo', () => {
  it('recusa o tipo que não existe, o campo a mais e o id de fora da loja', () => {
    expect(lerRegraDaLoja('qualquer', {}, ids)).toEqual({ ok: false, motivo: 'Escolha o tipo da regra.' });
    expect(lerRegraDaLoja('folga_domingo_emenda', { pessoas: 'todas', extra: 1 }, ids)).toEqual({
      ok: false,
      motivo: 'Campo que esta regra não tem: extra.',
    });
    expect(lerRegraDaLoja('nunca_juntas', { pessoas: [MARTA, u(99)] }, ids)).toEqual({ ok: false, motivo: 'Há pessoas que não são desta loja.' });
    expect(lerRegraDaLoja('nunca_juntas', { pessoas: [MARTA, MARTA] }, ids)).toEqual({ ok: false, motivo: 'Escolha pelo menos 2 pessoas.' });
  });

  it('confere a data pela ida e volta (30/02 não passa — ERR-1808) e a ordem do período', () => {
    expect(lerRegraDaLoja('dia_fechado', { de: '2027-02-30' }, ids)).toEqual({ ok: false, motivo: 'O dia: escolha uma data.' });
    expect(lerRegraDaLoja('dia_fechado', { de: '2027-02-10', ate: '2027-02-09' }, ids)).toEqual({ ok: false, motivo: 'O fim vem antes do começo.' });
    expect(lerRegraDaLoja('dia_fechado', { de: '2027-02-10', ate: '2027-02-10' }, ids)).toEqual({ ok: true, params: { de: '2027-02-10', ate: null } });
  });

  it('limpa os campos: ids em minúsculas, dias da semana em ordem, padrões', () => {
    const r = lerRegraDaLoja('minimo_do_dia', { funcaoIds: [GERENTE.toUpperCase(), ATENDENTE], quantidade: 1 }, ids);
    expect(r).toEqual({ ok: true, params: { funcaoIds: [GERENTE, ATENDENTE], quantidade: 1, dias: [0, 1, 2, 3, 4, 5, 6], nome: null } });
    expect(lerRegraDaLoja('folga_dias_proibidos', { pessoas: 'todas', dias: [6, 5, 5] }, ids)).toEqual({ ok: true, params: { pessoas: 'todas', dias: [5, 6] } });
    expect(lerRegraDaLoja('quem_cobre', { cobre: CHAPEIRA, coberta: AUXILIAR }, ids)).toEqual({ ok: true, params: { cobre: CHAPEIRA, coberta: AUXILIAR, aPartirDe: 2 } });
    expect(lerRegraDaLoja('tipo_escala', { pessoas: 'todas', tipo: 'horista' }, ids)).toEqual({
      ok: false,
      motivo: 'Escolha o tipo de escala (5x2, 6x1, 5x1, 4x3 ou 12x36).',
    });
    expect(lerRegraDaLoja('folga_dias_proibidos', { pessoas: 'todas', dias: [0, 1, 2, 3, 4, 5] }, ids)).toEqual({
      ok: false,
      motivo: 'Deixe pelo menos 2 dias da semana para as folgas.',
    });
    // O vazio nunca vira domingo (`Number(null)` é 0) nem a quantidade em texto passa.
    expect(lerRegraDaLoja('folga_dias_proibidos', { pessoas: 'todas', dias: [null] }, ids)).toEqual({
      ok: false,
      motivo: 'Escolha os dias da semana pela lista.',
    });
    expect(lerRegraDaLoja('pausas', { funcaoIds: [CHAPEIRA], maximo: '' }, ids)).toEqual({ ok: false, motivo: 'O máximo em pausa vai de 1 a 20.' });
  });

  it('o resumo diz o que o Regem entendeu', () => {
    const r = regra('minimo_do_dia', { funcaoIds: [GERENTE, ATENDENTE], quantidade: 1, nome: 'Frente' });
    expect(resumoDaRegra('minimo_do_dia', r.params, nomes)).toBe('Frente: pelo menos 1 (Gerente e Atendente) · todos os dias');
    const h = regra('horario', { funcaoIds: [CHAPEIRA], turnoId: NOITE });
    expect(resumoDaRegra('horario', h.params, nomes)).toBe('Chapeira · Noite (19:00 às 03:40)');
    const n = regra('nunca_juntas', { pessoas: [MARTA, ROSA] });
    expect(resumoDaRegra('nunca_juntas', n.params, nomes)).toBe('Marta e Rosa · nenhum dia de folga em comum');
  });
});

describe('conferirRegrasDaLoja — o período inteiro, todas as pessoas', () => {
  it('nunca juntas: o dia em que as duas folgam; o dia em que a loja não abre não conta', () => {
    const dias = [...mes(MARTA, GERENTE, [10, 11, 20]), ...mes(ROSA, ATENDENTE, [10, 12, 20])];
    const [r] = conferir(dias, [regra('nunca_juntas', { pessoas: [MARTA, ROSA] })], [dia(20)]);
    expect(r.cumprida).toBe(false);
    expect(r.ocorrencias).toEqual([{ data: dia(10), pessoas: [MARTA, ROSA], msg: 'quarta 10/02: folgam juntas Marta e Rosa.' }]);
  });

  it('dias sem folga, domingo que emenda com a segunda e o rodízio do domingo', () => {
    // Lia: folga sex 05 (proibido) e dom 07 com a seg 08 trabalhando. Bia: trabalha os domingos 07 e 14 seguidos.
    const dias = [...mes(LIA, ATENDENTE, [5, 7, 14, 15, 21, 22, 28]), ...mes(BIA, ATENDENTE, [1, 2, 9, 10, 21, 22, 23])];
    const res = conferir(dias, [
      regra('folga_dias_proibidos', { pessoas: 'todas', dias: [5, 6] }),
      regra('folga_domingo_emenda', { pessoas: 'todas' }),
      regra('domingo_rodizio', { pessoas: 'todas', aCadaSemanas: 2 }),
    ]);
    expect(res[0].ocorrencias.map((o) => o.msg)).toEqual(['Lia folga sexta 05/02.']);
    // O domingo 28 fica de fora: a segunda 01/03 não foi lida (não se sabe se ela trabalha).
    expect(res[1].ocorrencias.map((o) => o.msg)).toEqual(['Lia folga no domingo 07/02 e trabalha na segunda 08/02.']);
    expect(res[2].ocorrencias.map((o) => o.msg)).toEqual([
      'Bia: 2 domingos seguidos sem folga (07/02 e 14/02). A regra pede folga num domingo a cada 2 semanas.',
    ]);
  });

  it('antes de entrar na escala não é folga (a pessoa que começa no meio do mês)', () => {
    const dias: DiaNaConferencia[] = [];
    for (let n = 15; n <= 28; n++) if (n !== 17 && n !== 24) dias.push(t(DORA, n, AUXILIAR));
    const [r] = conferir(dias, [regra('folga_dias_proibidos', { pessoas: 'todas', dias: [5, 6] })]);
    expect(r.cumprida).toBe(true);
  });

  it('mínimo do dia com quem cobre: a segunda chapeira conta como auxiliar; uma só não', () => {
    const minimo = regra('minimo_do_dia', { funcaoIds: [AUXILIAR], quantidade: 1, nome: 'Auxiliar' });
    const cobre = regra('quem_cobre', { cobre: CHAPEIRA, coberta: AUXILIAR, aPartirDe: 2 });
    const doisDias = [t(MARTA, 3, CHAPEIRA), t(ROSA, 3, CHAPEIRA), t(MARTA, 4, CHAPEIRA)];
    const res = conferir(doisDias, [minimo, cobre]);
    const dosDias = res[0].ocorrencias.filter((o) => o.data === dia(3) || o.data === dia(4));
    expect(dosDias.map((o) => o.msg)).toEqual(['quinta 04/02: 0 de 1 em Auxiliar (Auxiliar).']);
    expect(res[1]).toMatchObject({ tipo: 'quem_cobre', semConferencia: true, cumprida: true });
  });

  it('pausas: três ao mesmo tempo com o máximo de 2; a pausa que termina quando a outra começa não se cruza', () => {
    const dias = [
      t(MARTA, 3, CHAPEIRA),
      t(ROSA, 3, CHAPEIRA),
      t(LIA, 3, AUXILIAR, { pausaInicio: '00:30', pausaFim: '01:30' }),
      t(MARTA, 4, CHAPEIRA),
      t(ROSA, 4, CHAPEIRA),
      t(LIA, 4, AUXILIAR, { pausaInicio: '01:00', pausaFim: '02:00' }),
    ];
    const [r] = conferir(dias, [regra('pausas', { funcaoIds: [CHAPEIRA, AUXILIAR], maximo: 2 })]);
    expect(r.ocorrencias).toEqual([
      { data: dia(3), pessoas: [MARTA, ROSA, LIA], msg: 'quarta 03/02: 3 em pausa ao mesmo tempo às 00:30 (Marta, Rosa e Lia); o máximo é 2.' },
    ]);
  });

  it('férias (fato) não são folga para o "nunca juntas", e quem está de férias na escala aparece', () => {
    const ferias = regra('fato', { colaboradorId: ROSA, de: dia(8), ate: dia(14), oQue: 'ferias' });
    const dias = [...mes(MARTA, GERENTE, [10]), ...mes(ROSA, ATENDENTE, [8, 9, 10, 11, 12, 13])];
    const res = conferir(dias, [regra('nunca_juntas', { pessoas: [MARTA, ROSA] }), ferias]);
    expect(res[0].cumprida).toBe(true);
    expect(res[1].ocorrencias.map((o) => o.msg)).toEqual(['Rosa está na escala em 14/02, mas está de férias.']);
  });

  it('tipo de escala 5x2: a semana com 6 dias de trabalho; a semana com dia fechado fica de fora', () => {
    const dias = mes(LIA, ATENDENTE, [1, 2, 8, 15, 16, 22, 23]);
    const [r] = conferir(dias, [regra('tipo_escala', { pessoas: [LIA], tipo: '5x2' })], [dia(17)]);
    expect(r.ocorrencias.map((o) => o.msg)).toEqual(['Lia: na semana de 08/02, 6 dias de trabalho; a 5x2 pede 5.']);
  });

  it('dia fechado com gente na escala; a regra pausada e a que não vale no período ficam de fora', () => {
    const dias = [t(MARTA, 24, GERENTE), t(MARTA, 25, GERENTE)];
    const res = conferir(dias, [
      regra('dia_fechado', { de: dia(24) }),
      regra('dia_fechado', { de: dia(25) }, { situacao: 'pausada' }),
      regra('nunca_juntas', { pessoas: [MARTA, ROSA] }, { valeDe: '2027-03-01' }),
    ]);
    expect(res).toHaveLength(1);
    expect(res[0].ocorrencias.map((o) => o.msg)).toEqual(['quarta 24/02: a loja não abre, mas Marta está na escala.']);
  });

  it('preferência: a semana sem folga no dia preferido vem como preferência não cumprida', () => {
    const dias = mes(BIA, ATENDENTE, [2, 3, 9, 10, 16, 18, 23, 24]);
    const [r] = conferir(dias, [regra('preferencia', { colaboradorId: BIA, oQue: 'folgar_em', dias: [3] }, { forca: 'preferencia' })]);
    expect(r.forca).toBe('preferencia');
    expect(r.ocorrencias.map((o) => o.msg)).toEqual(['Bia: na semana de 15/02 as folgas caem em terça e quinta, nenhuma em quarta.']);
  });

  it('horário: o dia fora do turno da função', () => {
    const dias = [t(MARTA, 3, CHAPEIRA), t(ROSA, 3, CHAPEIRA, { horaInicio: '18:00:00' })];
    const [r] = conferir(dias, [regra('horario', { funcaoIds: [CHAPEIRA], turnoId: NOITE })]);
    expect(r.ocorrencias.map((o) => o.msg)).toEqual(['Rosa, quarta 03/02: 18:00 às 03:40, fora do horário 19:00 às 03:40.']);
  });
});
