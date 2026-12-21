// O montador da escala (E2): o caso real de 21/12/2026 com nomes inventados, os turnos sem gente, o "não cabe", as pausas
// revezadas, os dias fixos e o tamanho grande. Todo resultado passa pela régua das telas (conferirDias, conferirRegrasDaLoja).
import { diasDaMontagem, montarEscala, type EntradaDoMontador, type PessoaDaMontagem, type ResultadoDoMontador, type TurnoDoMontador } from './montador-da-escala';
import { conferirDias, type DiaDeTrabalho } from './regras-escala';
import { conferirRegrasDaLoja, diaDaSemana, diasDe, type DiaNaConferencia, type NomesDaLoja, type RegraNaConferencia } from './regras-da-loja';
import { somarDias } from './data';

jest.setTimeout(60_000);

const F = { gerente: 'f-gerente', atendente: 'f-atendente', supervisora: 'f-supervisora', chapeira: 'f-chapeira', auxiliar: 'f-auxiliar' };
const NOITE: TurnoDoMontador = { horaInicio: '19:00', horaFim: '03:40', pausaInicio: '22:00', pausaFim: '23:00' };

const pessoa = (id: string, funcaoId: string, extra: Partial<PessoaDaMontagem> = {}): PessoaDaMontagem => ({
  id,
  nome: id,
  jornadaTipo: '5x2',
  etiquetaId: `posto-${id}`,
  funcaoId,
  turnoId: 't-noite',
  domingoQuinzenal: true,
  menor18: false,
  admissaoPendente: false,
  ...extra,
});
const EQUIPE = [
  pessoa('Marta', F.gerente),
  pessoa('Lia', F.atendente),
  pessoa('Rosa', F.supervisora),
  pessoa('Clara', F.chapeira),
  pessoa('Bia', F.chapeira),
  pessoa('Dora', F.chapeira),
  pessoa('Edna', F.auxiliar),
];
const COZINHA = [F.supervisora, F.chapeira, F.auxiliar];
const TODOS_OS_DIAS = [0, 1, 2, 3, 4, 5, 6];

let n = 0;
const regra = (tipo: string, params: unknown, extra: Partial<RegraNaConferencia> = {}): RegraNaConferencia => ({
  id: `r${++n}-${tipo}`,
  tipo: tipo as RegraNaConferencia['tipo'],
  params: params as RegraNaConferencia['params'],
  forca: tipo === 'preferencia' ? 'preferencia' : 'obrigatoria',
  valeDe: null,
  valeAte: null,
  situacao: 'valendo',
  ...extra,
});

/** As sete regras ditadas em 21/12/2026. */
const REGRAS = () => [
  regra('tipo_escala', { pessoas: 'todas', tipo: '5x2' }),
  regra('folga_dias_proibidos', { pessoas: 'todas', dias: [5, 6] }),
  regra('folga_domingo_emenda', { pessoas: 'todas' }),
  regra('nunca_juntas', { pessoas: ['Marta', 'Rosa'], quando: 'folga' }),
  regra('minimo_do_dia', { funcaoIds: [F.gerente, F.atendente], quantidade: 1, dias: TODOS_OS_DIAS, nome: 'Frente' }),
  regra('minimo_do_dia', { funcaoIds: COZINHA, quantidade: 2, dias: TODOS_OS_DIAS, nome: 'Cozinha' }),
  regra('dia_fechado', { de: '2026-12-24', ate: null }),
  regra('dia_fechado', { de: '2026-12-31', ate: null }),
];

function nomes(pessoas: PessoaDaMontagem[], turnos: Map<string, TurnoDoMontador>): NomesDaLoja {
  return {
    pessoas: new Map(pessoas.map((p) => [p.id, p.nome])),
    funcoes: new Map(Object.entries(F).map(([k, v]) => [v, k])),
    turnos: new Map([...turnos].map(([id, t]) => [id, { nome: id, horaInicio: t.horaInicio, horaFim: t.horaFim }])),
  };
}
function entrada(de: string, ate: string, extra: Partial<EntradaDoMontador> = {}): EntradaDoMontador {
  const pessoas = extra.pessoas ?? EQUIPE;
  const turnos = extra.turnos ?? new Map([['t-noite', NOITE]]);
  return {
    de,
    ate,
    janelaDe: somarDias(de, -42),
    janelaAte: somarDias(ate, 21),
    pessoas,
    turnos,
    fixos: [],
    regras: REGRAS(),
    nomes: nomes(pessoas, turnos),
    fechados: new Set(),
    prazoMs: 20_000,
    ...extra,
  };
}
const fixo = (colaboradorId: string, data: string, funcaoId: string, extra: Partial<DiaNaConferencia> = {}): DiaNaConferencia => ({
  colaboradorId,
  data,
  daLoja: true,
  funcaoId,
  turnoId: 't-noite',
  ...NOITE,
  ...extra,
});

type Pronta = Extract<ResultadoDoMontador, { situacao: 'pronta' }>;
function pronta(r: ResultadoDoMontador): Pronta {
  if (r.situacao !== 'pronta') throw new Error(`Esperava pronta, veio ${JSON.stringify(r)}`);
  return r;
}
const doDia = (r: Pronta, d: string) => r.turnos.filter((t) => t.data === d).map((t) => t.colaboradorId);
const trabalha = (r: Pronta, p: string, d: string) => r.turnos.some((t) => t.colaboradorId === p && t.data === d);

/** A régua das telas, refeita aqui por fora do montador. */
function avisosDaLei(e: EntradaDoMontador, r: Pronta): string[] {
  const dias = diasDaMontagem(r.turnos, e.turnos);
  const lei = (d: DiaNaConferencia): DiaDeTrabalho => ({ data: d.data, turno: d });
  return e.pessoas.flatMap((p) =>
    conferirDias({
      jornadaTipo: p.jornadaTipo,
      novos: dias.filter((d) => d.colaboradorId === p.id).map(lei),
      outras: e.fixos.filter((d) => d.colaboradorId === p.id).map(lei),
      de: e.de,
      ate: e.ate,
      domingoQuinzenal: p.domingoQuinzenal,
      menor18: p.menor18,
      admissaoPendente: p.admissaoPendente,
    }).map((v) => `${p.id}: ${v.msg}`),
  );
}

describe('o caso de 21/12/2026: 7 pessoas, de 21/12 a 28/02, com as regras ditadas', () => {
  let e: EntradaDoMontador;
  let r: Pronta;
  beforeAll(async () => {
    e = entrada('2026-12-21', '2027-02-28');
    r = pronta(await montarEscala(e));
  });

  it('cabe inteiro: nenhum aviso da lei, nenhuma regra quebrada, nenhum turno sem gente', () => {
    expect(avisosDaLei(e, r)).toEqual([]);
    expect(r.regras.filter((x) => !x.cumprida)).toEqual([]);
    expect(r.regras).toHaveLength(8);
    expect(r.semGente).toEqual([]);
    expect(r.deAntes).toEqual([]);
    expect(r.fora).toEqual([]);
  });

  it('as vésperas fechadas contam como a folga da semana: 24/12 e 31/12 sem ninguém, e 5 dias de trabalho mesmo assim', () => {
    expect(doDia(r, '2026-12-24')).toEqual([]);
    expect(doDia(r, '2026-12-31')).toEqual([]);
    expect(doDia(r, '2026-12-25').length).toBeGreaterThanOrEqual(3);
    for (const p of EQUIPE) {
      expect(diasDe('2026-12-21', '2026-12-27').filter((d) => trabalha(r, p.id, d))).toHaveLength(5);
    }
  });

  it('ninguém passa de 5 dias na semana, e a semana de trabalho é de 38h20', () => {
    for (const p of EQUIPE)
      for (let seg = '2026-12-21'; seg <= '2027-02-22'; seg = somarDias(seg, 7))
        expect(diasDe(seg, somarDias(seg, 6)).filter((d) => trabalha(r, p.id, d))).toHaveLength(5);
    expect(new Set(r.horasPorSemana.map((h) => h.maior))).toEqual(new Set([38.33]));
  });

  it('é a mesma escala toda vez (a mesma entrada, a mesma saída)', async () => {
    const de = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28')));
    const outra = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28')));
    expect(outra.turnos).toEqual(de.turnos);
  });
});

describe('o que já está fixo', () => {
  it('os dias de antes contam: 5 dias seguidos até domingo limitam a semana seguinte, e o domingo trabalhado pede o próximo de folga', async () => {
    // A Bia trabalhou de quarta a domingo (03 a 07/02): com mais dois, chegaria aos 7 seguidos.
    const fixos = ['2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06', '2027-02-07'].map((d) => fixo('Bia', d, F.chapeira));
    const e = entrada('2027-02-08', '2027-02-21', { fixos });
    const r = pronta(await montarEscala(e));
    expect(avisosDaLei(e, r)).toEqual([]);
    expect(trabalha(r, 'Bia', '2027-02-08') && trabalha(r, 'Bia', '2027-02-09')).toBe(false);
    expect(trabalha(r, 'Bia', '2027-02-14')).toBe(false);
  });

  it('a folga de domingo de antes do período segura a segunda-feira (a emenda atravessa a borda)', async () => {
    const fixos = ['2027-02-02', '2027-02-03', '2027-02-05', '2027-02-06', '2027-02-09'].map((d) => fixo('Clara', d, F.chapeira));
    // O período começa na segunda 08/02; a Clara folgou no domingo 07.
    const r = pronta(await montarEscala(entrada('2027-02-08', '2027-02-14', { fixos: fixos.slice(0, 4) })));
    // Sem turno depois do domingo, a folga dele não está entre dois turnos: só vale quando a escala segue.
    expect(r.semGente).toEqual([]);
    const comSequencia = pronta(await montarEscala(entrada('2027-02-08', '2027-02-14', { fixos: [...fixos.slice(0, 4), fixo('Clara', '2027-02-16', F.chapeira)] })));
    expect(trabalha(comSequencia, 'Clara', '2027-02-08')).toBe(false);
  });

  it('o turno em outra loja ocupa a pessoa, e o intermitente já marcado conta no mínimo do dia', async () => {
    const terca = '2027-02-09';
    const fixos = [fixo('Marta', terca, F.gerente, { daLoja: false }), fixo('Ivo', terca, F.atendente)];
    const regras = [...REGRAS(), regra('fato', { colaboradorId: 'Lia', de: terca, ate: null, oQue: 'folgou' })];
    const r = pronta(await montarEscala(entrada('2027-02-08', '2027-02-14', { fixos, regras })));
    expect(trabalha(r, 'Marta', terca)).toBe(false);
    expect(trabalha(r, 'Lia', terca)).toBe(false);
    // A frente está coberta pelo Ivo: nenhum turno sem gente.
    expect(r.semGente).toEqual([]);
  });

  it('um aviso que a escala de antes já tinha não vira defeito da montagem', async () => {
    // Três domingos seguidos antes do período, e seis dias na semana de antes.
    const fixos = ['2027-01-24', '2027-01-31', '2027-02-07', '2027-02-01', '2027-02-02', '2027-02-03', '2027-02-04', '2027-02-05', '2027-02-06'].map((d) => fixo('Dora', d, F.chapeira));
    const r = pronta(await montarEscala(entrada('2027-02-08', '2027-02-14', { fixos })));
    expect(trabalha(r, 'Dora', '2027-02-08')).toBe(false);
    expect(trabalha(r, 'Dora', '2027-02-14')).toBe(false);
  });
});

describe('férias, fatos e preferências', () => {
  it('de férias no meio do mês: nenhum turno nesses dias, e a frente fica com a outra', async () => {
    const regras = [...REGRAS(), regra('fato', { colaboradorId: 'Lia', de: '2027-02-08', ate: '2027-02-21', oQue: 'ferias' })];
    const e = entrada('2027-02-01', '2027-02-28', { regras });
    const r = pronta(await montarEscala(e));
    expect(avisosDaLei(e, r)).toEqual([]);
    for (const d of diasDe('2027-02-08', '2027-02-21')) expect(trabalha(r, 'Lia', d)).toBe(false);
    // Só a Marta na frente: nas 2 folgas dela por semana, falta gente — e o motivo da Marta é a lei; o da Lia, as férias.
    const semana = r.semGente.filter((f) => f.data >= '2027-02-08' && f.data <= '2027-02-14');
    expect(semana).toHaveLength(2);
    for (const f of r.semGente) {
      expect(f).toMatchObject({ pede: 1, tem: 0 });
      expect(f.porque.find((x) => x.colaboradorId === 'Lia')?.motivo).toBe('está de férias ou afastada');
      expect(f.porque.find((x) => x.colaboradorId === 'Marta')?.motivo).toMatch(/a lei (deixa|pede)/);
    }
    // Fora das férias, nada falta.
    expect(r.semGente.every((f) => f.data >= '2027-02-08' && f.data <= '2027-02-21')).toBe(true);
  });

  it('o fato vale: "a Rosa folgou" e "a Rosa trabalha" no dia combinado', async () => {
    const regras = [
      ...REGRAS(),
      regra('fato', { colaboradorId: 'Rosa', de: '2027-02-10', ate: null, oQue: 'folgou' }),
      regra('fato', { colaboradorId: 'Rosa', de: '2027-02-11', ate: null, oQue: 'trabalhou' }),
    ];
    const r = pronta(await montarEscala(entrada('2027-02-08', '2027-02-14', { regras })));
    expect(trabalha(r, 'Rosa', '2027-02-10')).toBe(false);
    expect(trabalha(r, 'Rosa', '2027-02-11')).toBe(true);
    expect(trabalha(r, 'Marta', '2027-02-10')).toBe(true);
  });

  it('a preferência se cumpre quando cabe, e a obrigatória passa na frente quando não cabe', async () => {
    const quarta = regra('preferencia', { colaboradorId: 'Bia', oQue: 'folgar_em', dias: [3] });
    const cabe = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28', { regras: [...REGRAS(), quarta] })));
    expect(cabe.regras.find((x) => x.regraId === quarta.id)?.cumprida).toBe(true);
    for (const d of ['2027-02-03', '2027-02-10', '2027-02-17', '2027-02-24']) expect(trabalha(cabe, 'Bia', d)).toBe(false);

    const sexta = regra('preferencia', { colaboradorId: 'Bia', oQue: 'folgar_em', dias: [5] });
    const nao = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28', { regras: [...REGRAS(), sexta] })));
    expect(nao.regras.filter((x) => !x.cumprida).map((x) => x.regraId)).toEqual([sexta.id]);
    expect(trabalha(nao, 'Bia', '2027-02-05')).toBe(true);
  });

  it('a regra de mínimo como preferência não deixa turno sem gente: só não se cumpre', async () => {
    const duas = regra('minimo_do_dia', { funcaoIds: [F.gerente, F.atendente], quantidade: 2, dias: [0], nome: null }, { forca: 'preferencia' });
    const r = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28', { regras: [...REGRAS(), duas] })));
    expect(r.semGente).toEqual([]);
    expect(r.regras.find((x) => x.regraId === duas.id)?.cumprida).toBe(false);
  });
});

describe('os turnos sem gente e quem cobre', () => {
  it('"domingo, duas na frente" com a folga de domingo das duas: falta gente, a lei não quebra', async () => {
    const duas = regra('minimo_do_dia', { funcaoIds: [F.gerente, F.atendente], quantidade: 2, dias: [0], nome: 'Frente no domingo' });
    const e = entrada('2027-02-01', '2027-02-28', { regras: [...REGRAS(), duas] });
    const r = pronta(await montarEscala(e));
    expect(avisosDaLei(e, r)).toEqual([]);
    // Cada uma folga 1 domingo a cada 2: em 4 domingos, 4 folgas das duas — nenhuma no mesmo dia (alguém na frente).
    expect(r.semGente).toHaveLength(4);
    expect(r.semGente.every((f) => f.regraId === duas.id && f.pede === 2 && f.tem === 1 && f.porque.length === 1)).toBe(true);
    expect(r.regras.filter((x) => !x.cumprida).map((x) => x.regraId)).toEqual([duas.id]);
  });

  it('a chapeira cobre a auxiliar só a partir de 2 chapeiras no dia', async () => {
    const auxiliar = regra('minimo_do_dia', { funcaoIds: [F.auxiliar], quantidade: 1, dias: TODOS_OS_DIAS, nome: null });
    const cobre = regra('quem_cobre', { cobre: F.chapeira, coberta: F.auxiliar, aPartirDe: 2 });
    const sem = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28', { regras: [...REGRAS(), auxiliar] })));
    expect(sem.semGente).toHaveLength(8); // as 2 folgas da Edna, 4 semanas
    const com = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28', { regras: [...REGRAS(), auxiliar, cobre] })));
    expect(com.semGente).toEqual([]);
    for (const d of diasDe('2027-02-01', '2027-02-28'))
      if (!trabalha(com, 'Edna', d)) expect(['Clara', 'Bia', 'Dora'].filter((p) => trabalha(com, p, d)).length).toBeGreaterThanOrEqual(2);
  });

  it('menor de 18, admissão que falta e turno acima do teto ficam fora, com o motivo', async () => {
    const pessoas = [...EQUIPE, pessoa('Nina', F.auxiliar, { menor18: true }), pessoa('Olga', F.auxiliar, { admissaoPendente: true }), pessoa('Pia', F.auxiliar, { turnoId: 't-longo' })];
    const turnos = new Map([['t-noite', NOITE], ['t-longo', { ...NOITE, horaInicio: '17:00' }]]);
    const r = pronta(await montarEscala(entrada('2027-02-01', '2027-02-14', { pessoas, turnos })));
    expect(r.fora.map((f) => [f.colaboradorId, f.inteiro])).toEqual([['Nina', true], ['Olga', true], ['Pia', true]]);
    expect(r.fora[0].motivos[0]).toMatch(/Menor de 18/);
    expect(r.fora[1].motivos[0]).toMatch(/admissão/);
    expect(r.fora[2].motivos[0]).toMatch(/9h40 de trabalho por dia/);
    expect(r.turnos.some((t) => ['Nina', 'Olga', 'Pia'].includes(t.colaboradorId))).toBe(false);
  });

  it('a regra da loja vence o tipo do cadastro (6x1, que não vale mais), e o resultado diz a diferença', async () => {
    const pessoas = EQUIPE.map((p) => (p.id === 'Edna' ? { ...p, jornadaTipo: '6x1' } : p));
    const r = pronta(await montarEscala(entrada('2027-02-01', '2027-02-14', { pessoas })));
    expect(r.tipoDiferente).toEqual([{ colaboradorId: 'Edna', noCadastro: '6x1', naRegra: '5x2' }]);
    expect(r.turnos.filter((t) => t.colaboradorId === 'Edna')).toHaveLength(10);
    const semRegra = pronta(await montarEscala(entrada('2027-02-01', '2027-02-14', { pessoas, regras: REGRAS().filter((x) => x.tipo !== 'tipo_escala') })));
    expect(semRegra.fora).toEqual([{ colaboradorId: 'Edna', inteiro: true, motivos: [expect.stringMatching(/6x1 não vale/)] }]);
  });

  it('ninguém que possa: sem pessoas', async () => {
    const r = await montarEscala(entrada('2027-02-01', '2027-02-14', { pessoas: [pessoa('Olga', F.auxiliar, { admissaoPendente: true })] }));
    expect(r.situacao).toBe('sem_pessoas');
  });
});

describe('não cabe', () => {
  it('as três nunca juntas, com o domingo das mulheres e a emenda: devolve a regra que trava e a parte da lei', async () => {
    const tres = regra('nunca_juntas', { pessoas: ['Marta', 'Rosa', 'Lia'], quando: 'folga' });
    const regras = [...REGRAS(), tres];
    const r = await montarEscala(entrada('2027-02-01', '2027-02-28', { regras }));
    if (r.situacao !== 'nao_cabe') throw new Error(JSON.stringify(r).slice(0, 400));
    expect(r.exato).toBe(true);
    expect(r.conflito.map((c) => c.regraId)).toContain(tres.id);
    expect(r.conflito.find((c) => c.regraId === tres.id)?.solta).toBe(true);
    expect(r.lei).toContain('domingo');
    expect(r.lei).not.toContain('postos');
    // O conjunto é o menor: o que não entra no conflito não aparece.
    expect(r.conflito.map((c) => c.regraId)).not.toContain(regras[3].id);
  });

  it('dois fatos que se contradizem com a lei: 7 dias combinados seguidos', async () => {
    const f = regra('fato', { colaboradorId: 'Bia', de: '2027-02-01', ate: '2027-02-07', oQue: 'trabalhou' });
    const r = await montarEscala(entrada('2027-02-01', '2027-02-14', { regras: [...REGRAS(), f] }));
    if (r.situacao !== 'nao_cabe') throw new Error(JSON.stringify(r).slice(0, 400));
    expect(r.conflito.map((c) => c.regraId)).toContain(f.id);
  });
});

describe('as pausas revezadas', () => {
  it('no máximo 2 da cozinha em pausa ao mesmo tempo: as pausas andam, a duração não muda, e a regra se cumpre', async () => {
    const pausas = regra('pausas', { funcaoIds: COZINHA, maximo: 2 });
    const e = entrada('2027-02-01', '2027-02-28', { regras: [...REGRAS(), pausas] });
    const r = pronta(await montarEscala(e));
    expect(r.regras.find((x) => x.regraId === pausas.id)?.cumprida).toBe(true);
    expect(avisosDaLei(e, r)).toEqual([]);
    expect(new Set(r.turnos.map((t) => `${t.pausaInicio}-${t.pausaFim}`))).toEqual(new Set(['null-null', '23:00-00:00', '00:00-01:00']));
    // A frente não está na regra: a pausa dela fica como no turno.
    expect(r.turnos.filter((t) => ['Marta', 'Lia'].includes(t.colaboradorId)).every((t) => t.pausaInicio === null)).toBe(true);
  });

  it('gente demais para revezar (1 por vez, turno curto): menos gente no dia, nunca a regra quebrada', async () => {
    const curto: TurnoDoMontador = { horaInicio: '19:00', horaFim: '03:40', pausaInicio: '01:00', pausaFim: '02:00' };
    const pausas = regra('pausas', { funcaoIds: COZINHA, maximo: 1 });
    // Só dois lugares depois das 01:00 (01:00 e, com 1 hora de trabalho depois, até 01:40): a cozinha fica com 1 por dia.
    const regras = [regra('minimo_do_dia', { funcaoIds: COZINHA, quantidade: 1, dias: TODOS_OS_DIAS, nome: null }), pausas];
    const e = entrada('2027-02-01', '2027-02-07', { regras, turnos: new Map([['t-noite', curto]]) });
    const r = pronta(await montarEscala(e));
    expect(r.regras.every((x) => x.cumprida)).toBe(true);
    for (const d of diasDe('2027-02-01', '2027-02-07')) expect(r.turnos.filter((t) => t.data === d && COZINHA.includes(t.funcaoId))).toHaveLength(1);
  });
});

describe('os outros tipos de escala', () => {
  const dia12: TurnoDoMontador = { horaInicio: '10:00', horaFim: '22:00', pausaInicio: '15:00', pausaFim: '16:00' };
  it('a 12x36 anda dia sim, dia não, dentro da média do mês', async () => {
    const pessoas = ['Ana', 'Eva', 'Isa', 'Ori'].map((x) => pessoa(x, F.atendente, { jornadaTipo: '12x36', turnoId: 't-12' }));
    const e = entrada('2027-02-01', '2027-03-14', { pessoas, turnos: new Map([['t-12', dia12]]), regras: [regra('minimo_do_dia', { funcaoIds: [F.atendente], quantidade: 2, dias: TODOS_OS_DIAS, nome: null })] });
    const r = pronta(await montarEscala(e));
    expect(avisosDaLei(e, r)).toEqual([]);
    expect(r.semGente).toEqual([]);
    for (const p of pessoas)
      for (const d of diasDe('2027-02-01', '2027-03-13')) expect(trabalha(r, p.id, d) && trabalha(r, p.id, somarDias(d, 1))).toBe(false);
  });

  it('quem não tem tipo de escala (horista) só entra onde falta gente', async () => {
    const pessoas = [...EQUIPE, pessoa('Hugo', F.atendente, { jornadaTipo: null, domingoQuinzenal: false })];
    const duas = regra('minimo_do_dia', { funcaoIds: [F.gerente, F.atendente], quantidade: 2, dias: [0], nome: null });
    const r = pronta(await montarEscala(entrada('2027-02-01', '2027-02-28', { pessoas, regras: [...REGRAS().filter((x) => x.tipo !== 'tipo_escala' && x.tipo !== 'folga_dias_proibidos'), duas] })));
    const dele = r.turnos.filter((t) => t.colaboradorId === 'Hugo').map((t) => t.data);
    expect(r.semGente).toHaveLength(1); // 1 folga dele em 4 domingos (a lei: 1 a cada 3)
    expect(dele.every((d) => diaDaSemana(d) === 0)).toBe(true);
  });
});

describe('os postos (etiquetas)', () => {
  const DUAS = () => [pessoa('Marta', F.atendente, { etiquetaId: 'AT1' }), pessoa('Lia', F.atendente, { etiquetaId: 'AT1' })];

  it('duas pessoas com o mesmo posto de sempre: no dia em que as duas trabalham, uma vai para o outro posto da função', async () => {
    const e = entrada('2027-02-01', '2027-02-14', { pessoas: DUAS(), regras: [] });
    
    e.postos = { daFuncao: new Map([[F.atendente, ['AT1', 'AT2']]]), ocupados: new Set() };
    const r = pronta(await montarEscala(e));
    const usados = new Map<string, string[]>();
    for (const t of r.turnos) usados.set(t.data, [...(usados.get(t.data) ?? []), t.etiquetaId]);
    expect([...usados.values()].some((l) => l.length === 2)).toBe(true);
    for (const l of usados.values()) expect(new Set(l).size).toBe(l.length);
  });

  it('um posto só: nunca as duas no mesmo dia, e o turno sem gente diz que falta posto', async () => {
    const e = entrada('2027-02-01', '2027-02-14', {
      pessoas: DUAS(),
      regras: [regra('minimo_do_dia', { funcaoIds: [F.atendente], quantidade: 2, dias: [3], nome: null })],
    });
    e.postos = { daFuncao: new Map([[F.atendente, ['AT1']]]), ocupados: new Set() };
    const r = pronta(await montarEscala(e));
    const porDia = new Map<string, number>();
    for (const t of r.turnos) porDia.set(t.data, (porDia.get(t.data) ?? 0) + 1);
    expect(Math.max(...porDia.values())).toBe(1);
    expect(r.semGente.map((s) => s.data)).toEqual(['2027-02-03', '2027-02-10']);
    expect(r.semGente[0].porque.map((x) => x.motivo)).toContain('a função não tem outro posto livre neste turno');
  });

  it('o posto que já tem dono no dia (alguém de fora da montagem, um turno oferecido) não recebe outra pessoa', async () => {
    const e = entrada('2027-02-01', '2027-02-07', { pessoas: DUAS().slice(0, 1), regras: [] });
    const posto = e.pessoas[0].etiquetaId;
    e.postos = { daFuncao: new Map([[F.atendente, [posto]]]), ocupados: new Set([`${posto}|2027-02-03|${e.pessoas[0].turnoId}`]) };
    const r = pronta(await montarEscala(e));
    expect(r.turnos.map((t) => t.data)).not.toContain('2027-02-03');
    expect(r.turnos).toHaveLength(5);
  });
});

describe('o tamanho', () => {
  it('30 pessoas × 31 dias cabe no prazo de 20 segundos, sem aviso da lei', async () => {
    const funcoes = [F.gerente, F.atendente, F.supervisora, F.chapeira, F.auxiliar];
    const pessoas = Array.from({ length: 30 }, (_, i) => pessoa(`P${String(i).padStart(2, '0')}`, funcoes[i % 5], { domingoQuinzenal: i % 3 !== 0 }));
    const regras = [
      regra('tipo_escala', { pessoas: 'todas', tipo: '5x2' }),
      regra('folga_dias_proibidos', { pessoas: 'todas', dias: [6] }),
      regra('folga_domingo_emenda', { pessoas: 'todas' }),
      regra('nunca_juntas', { pessoas: ['P00', 'P05'], quando: 'folga' }),
      ...funcoes.map((f) => regra('minimo_do_dia', { funcaoIds: [f], quantidade: 3, dias: TODOS_OS_DIAS, nome: null })),
      regra('pausas', { funcaoIds: COZINHA, maximo: 5 }),
      ...['P01', 'P02', 'P03', 'P04'].map((p, i) => regra('preferencia', { colaboradorId: p, oQue: 'folgar_em', dias: [1 + i] })),
    ];
    const e = entrada('2027-03-01', '2027-03-31', { pessoas, regras });
    const antes = Date.now();
    const r = await montarEscala(e);
    const levou = Date.now() - antes;
    // O tempo é o do próprio prazo (V106): a prova é ter resposta dentro dele, não uma velocidade.
    expect(levou).toBeLessThan(25_000);
    const ok = pronta(r);
    expect(avisosDaLei(e, ok)).toEqual([]);
    const dias = [...e.fixos, ...diasDaMontagem(ok.turnos, e.turnos)];
    expect(conferirRegrasDaLoja({ ...e, dias }).filter((x) => x.forca === 'obrigatoria' && x.tipo !== 'minimo_do_dia' && !x.cumprida)).toEqual([]);
  });
});
