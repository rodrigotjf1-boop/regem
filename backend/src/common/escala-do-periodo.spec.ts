// A escala de um período para o Mister responder (fase E5): quem trabalha, quem folga, quanta gente falta e quem pode cobrir.
// Fevereiro de 2027: o dia 01 é segunda; os domingos são 07, 14, 21 e 28.
import { diasDoPeriodo, quemPodeCobrir, type EscalaLida, type PessoaParaCobrir, type VagaDoDia } from './escala-do-periodo';
import type { DiaNaConferencia, NomesDaLoja, RegraNaConferencia } from './regras-da-loja';

const [MARTA, ROSA, LIA, BIA, DORA, EDNA] = ['marta', 'rosa', 'lia', 'bia', 'dora', 'edna'];
const [ATENDENTE, CHAPEIRA, AUXILIAR] = ['f-atendente', 'f-chapeira', 'f-auxiliar'];
const NOITE = 't-noite';

const nomes: NomesDaLoja = {
  pessoas: new Map([
    [MARTA, 'Marta'],
    [ROSA, 'Rosa'],
    [LIA, 'Lia'],
    [BIA, 'Bia'],
    [DORA, 'Dora'],
    [EDNA, 'Edna'],
  ]),
  funcoes: new Map([
    [ATENDENTE, 'Atendente'],
    [CHAPEIRA, 'Chapeira'],
    [AUXILIAR, 'Auxiliar'],
  ]),
  turnos: new Map([[NOITE, { nome: 'Noite', horaInicio: '19:00', horaFim: '03:40' }]]),
};
const dia = (n: number) => `2027-02-${String(n).padStart(2, '0')}`;
const t = (p: string, n: number, funcaoId: string, extra: Partial<DiaNaConferencia> = {}): DiaNaConferencia => ({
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
});
/** Trabalha de 01 a 28, menos as folgas. */
const mes = (p: string, f: string, folgas: number[]) => Array.from({ length: 28 }, (_, i) => i + 1).filter((n) => !folgas.includes(n)).map((n) => t(p, n, f));
let seq = 0;
const regra = (tipo: RegraNaConferencia['tipo'], params: any, extra: Partial<RegraNaConferencia> = {}): RegraNaConferencia => ({
  id: `r${++seq}`,
  tipo,
  params,
  forca: 'obrigatoria',
  valeDe: null,
  valeAte: null,
  situacao: 'valendo',
  ...extra,
});
const vaga = (n: number, funcaoId: string, oferecida = false): VagaDoDia => ({ data: dia(n), funcaoId, horaInicio: '19:00', horaFim: '03:40', oferecida });
const lida = (x: Partial<EscalaLida>): EscalaLida => ({
  de: dia(1),
  ate: dia(28),
  janelaDe: '2026-12-21',
  janelaAte: '2027-03-21',
  dias: [],
  vagas: [],
  faltas: new Set(),
  regras: [],
  fechados: new Set(),
  nomes,
  hoje: '2027-01-31',
  ...x,
});
const cozinha2 = () => regra('minimo_do_dia', { funcaoIds: [CHAPEIRA, AUXILIAR], quantidade: 2, dias: [0, 1, 2, 3, 4, 5, 6], nome: 'Cozinha' });

describe('diasDoPeriodo', () => {
  it('"quem folga no domingo?": quem trabalha, quem folga, de férias e afastada, cada uma no seu lugar', () => {
    const l = lida({
      de: dia(14),
      ate: dia(14),
      dias: [...mes(MARTA, ATENDENTE, [14, 15]), ...mes(ROSA, ATENDENTE, [3, 4]), ...mes(LIA, CHAPEIRA, [14]), ...mes(BIA, CHAPEIRA, [14])],
      regras: [regra('fato', { colaboradorId: LIA, de: dia(10), ate: dia(20), oQue: 'ferias' }), regra('fato', { colaboradorId: BIA, de: dia(14), ate: null, oQue: 'afastamento' })],
    });
    const [d] = diasDoPeriodo(l);
    expect(d).toMatchObject({ dia: 'domingo 14/02', fechada: false, folgam: ['Marta'], ferias: ['Lia'], afastadas: ['Bia'], faltam: 0 });
    expect(d.trabalham).toEqual([{ nome: 'Rosa', funcao: 'Atendente', horario: '19:00 às 03:40' }]);
  });

  it('o dia fechado não tem folga nem falta de gente; quem só trabalha em outra loja não "folga" nesta', () => {
    const l = lida({
      de: dia(5),
      ate: dia(6),
      dias: [...mes(MARTA, ATENDENTE, [5, 6]), ...mes(ROSA, ATENDENTE, [6]).map((x) => ({ ...x, daLoja: false }))],
      regras: [regra('dia_fechado', { de: dia(5), ate: null }), regra('minimo_do_dia', { funcaoIds: [ATENDENTE], quantidade: 1, dias: [0, 1, 2, 3, 4, 5, 6], nome: null })],
    });
    const [sex, sab] = diasDoPeriodo(l);
    expect(sex).toMatchObject({ fechada: true, folgam: [], faltam: 0 });
    expect(sab).toMatchObject({ fechada: false, folgam: ['Marta'], abaixoDoMinimo: ['0 de 1 em Atendente'], faltam: 1 });
  });

  it('a vaga da cozinha e a falta do mínimo da cozinha são a mesma pessoa; a vaga de outra função soma', () => {
    const l = lida({ de: dia(9), ate: dia(9), dias: mes(LIA, CHAPEIRA, []), vagas: [vaga(9, AUXILIAR), vaga(9, ATENDENTE, true)], regras: [cozinha2()] });
    const [d] = diasDoPeriodo(l);
    expect(d.faltam).toBe(2);
    expect(d.abaixoDoMinimo).toEqual(['1 de 2 em Cozinha (Chapeira e Auxiliar)']);
    expect(d.vagas).toEqual([
      { funcao: 'Atendente', horario: '19:00 às 03:40', quantas: 1, oferecidas: 1 },
      { funcao: 'Auxiliar', horario: '19:00 às 03:40', quantas: 1, oferecidas: 0 },
    ]);
  });

  it('a falta anotada aparece ao lado do nome, e a regra pausada ou vencida não conta', () => {
    const l = lida({
      de: dia(9),
      ate: dia(9),
      dias: mes(LIA, CHAPEIRA, []),
      faltas: new Set([`${LIA}|${dia(9)}`]),
      regras: [{ ...cozinha2(), situacao: 'pausada' }, { ...cozinha2(), valeAte: dia(8) }],
    });
    const [d] = diasDoPeriodo(l);
    expect(d.trabalham).toEqual([{ nome: 'Lia', funcao: 'Chapeira', horario: '19:00 às 03:40', faltou: true }]);
    expect(d.faltam).toBe(0);
  });
});

describe('quemPodeCobrir', () => {
  const pessoa = (id: string, funcaoId: string, extra: Partial<PessoaParaCobrir> = {}): PessoaParaCobrir => ({
    id,
    nome: nomes.pessoas.get(id) as string,
    funcaoId,
    jornadaTipo: '5x2',
    domingoQuinzenal: false,
    menor18: false,
    admissaoPendente: false,
    intermitente: false,
    motivo: null,
    ...extra,
  });
  // A semana de 08 (segunda) a 14 (domingo). A Lia (chapeira) falta na terça, dia 09.
  const falta = t(LIA, 9, CHAPEIRA);

  it('separa quem já trabalha, quem está fora, quem não entra e quem pode, com o motivo de cada recusa', () => {
    const l = lida({
      de: dia(9),
      ate: dia(9),
      dias: [...mes(LIA, CHAPEIRA, [13, 14]), ...mes(BIA, CHAPEIRA, [2, 3, 13, 14, 20, 21, 27, 28]), ...mes(DORA, CHAPEIRA, [6, 7, 8, 9, 10, 11, 12, 13, 14, 20, 21]), ...mes(ROSA, ATENDENTE, [9, 10])],
      regras: [regra('fato', { colaboradorId: MARTA, de: dia(8), ate: dia(12), oQue: 'ferias' })],
    });
    const r = quemPodeCobrir(l, falta, [
      pessoa(LIA, CHAPEIRA),
      pessoa(BIA, CHAPEIRA),
      pessoa(DORA, CHAPEIRA),
      pessoa(MARTA, CHAPEIRA),
      pessoa(ROSA, ATENDENTE),
      pessoa(EDNA, CHAPEIRA, { motivo: 'Admissão pendente: falta o contrato, o exame ou o registro.' }),
      pessoa('int', '', { nome: 'Clara', intermitente: true }),
    ]);
    expect(r.podem).toEqual([{ nome: 'Dora', funcao: 'Chapeira', avisos: [] }]);
    expect(r.naoPodem).toEqual([
      { nome: 'Bia', funcao: 'Chapeira', motivos: ['já trabalha neste dia'] },
      { nome: 'Edna', funcao: 'Chapeira', motivos: ['Admissão pendente: falta o contrato, o exame ou o registro.'] },
      { nome: 'Marta', funcao: 'Chapeira', motivos: ['está de férias'] },
    ]);
    expect(r.livresDeOutraFuncao).toEqual([{ nome: 'Rosa', funcao: 'Atendente' }]);
    expect(r.intermitentes).toEqual(['Clara']);
  });

  it('cobrir que tira uma folga da semana não sai como "pode" sem dizer; a regra obrigatória da loja recusa', () => {
    const base = [...mes(LIA, CHAPEIRA, [13, 14]), ...mes(BIA, CHAPEIRA, [2, 3, 9, 10, 16, 17, 23, 24])];
    const so = quemPodeCobrir(lida({ de: dia(9), ate: dia(9), dias: base }), falta, [pessoa(BIA, CHAPEIRA)]);
    const dito = [...so.podem.flatMap((p) => p.avisos), ...so.naoPodem.flatMap((p) => p.motivos)].join(' ');
    expect(dito).toMatch(/folga/i);

    // "A Bia e a Dora nunca trabalham no mesmo dia": a Dora trabalha no dia 09.
    const regras = [regra('nunca_juntas', { pessoas: [BIA, DORA], quando: 'trabalho' })];
    const comDora = [...mes(LIA, CHAPEIRA, [13, 14]), ...[1, 4, 5, 6].map((n) => t(BIA, n, CHAPEIRA)), t(BIA, 27, CHAPEIRA), ...[9, 11, 12].map((n) => t(DORA, n, ATENDENTE))];
    const r = quemPodeCobrir(lida({ de: dia(9), ate: dia(9), dias: comDora, regras }), falta, [pessoa(BIA, CHAPEIRA)]);
    expect(r.podem).toEqual([]);
    expect(r.naoPodem[0].motivos.join(' ')).toMatch(/quebra uma regra da loja: .*Bia.*Dora|quebra uma regra da loja: .*Dora.*Bia/);
    // A mesma regra como preferência vira aviso, e ela pode.
    const comoPreferencia = quemPodeCobrir(lida({ de: dia(9), ate: dia(9), dias: comDora, regras: [{ ...regras[0], forca: 'preferencia' }] }), falta, [pessoa(BIA, CHAPEIRA)]);
    expect(comoPreferencia.podem[0].avisos.join(' ')).toMatch(/sai de uma preferência da loja/);
  });

  it('a função que a loja diz que conta como a outra também cobre; e entrar no dia nunca "quebra" o mínimo', () => {
    const l = lida({
      de: dia(9),
      ate: dia(9),
      dias: [...mes(LIA, AUXILIAR, [13, 14]), ...mes(BIA, CHAPEIRA, [13, 14]), ...[1, 2, 25, 26].map((n) => t(DORA, n, CHAPEIRA))],
      regras: [regra('quem_cobre', { cobre: CHAPEIRA, coberta: AUXILIAR, aPartirDe: 2 }), regra('minimo_do_dia', { funcaoIds: [AUXILIAR], quantidade: 3, dias: [0, 1, 2, 3, 4, 5, 6], nome: null })],
    });
    const r = quemPodeCobrir(l, t(LIA, 9, AUXILIAR), [pessoa(DORA, CHAPEIRA)]);
    expect(r.podem.map((p) => p.nome)).toEqual(['Dora']);
    // Com uma chapeira só no dia, ela não conta como auxiliar (a partir de 2).
    const sozinha = quemPodeCobrir({ ...l, dias: l.dias.filter((x) => x.colaboradorId !== BIA) }, t(LIA, 9, AUXILIAR), [pessoa(DORA, CHAPEIRA)]);
    expect(sozinha).toMatchObject({ podem: [], livresDeOutraFuncao: [{ nome: 'Dora', funcao: 'Chapeira' }] });
  });
});
