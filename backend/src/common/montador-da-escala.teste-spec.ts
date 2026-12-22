// O que os testes do montador da escala dividem: a equipe com nomes inventados, as regras ditadas e a régua das telas por fora.
import { diasDaMontagem, type EntradaDoMontador, type PessoaDaMontagem, type ResultadoDoMontador, type TurnoDoMontador } from './montador-da-escala';
import { conferirDias, type DiaDeTrabalho } from './regras-escala';
import type { DiaNaConferencia, NomesDaLoja, RegraNaConferencia } from './regras-da-loja';
import { somarDias } from './data';

export const F = { gerente: 'f-gerente', atendente: 'f-atendente', supervisora: 'f-supervisora', chapeira: 'f-chapeira', auxiliar: 'f-auxiliar' };
export const NOITE: TurnoDoMontador = { horaInicio: '19:00', horaFim: '03:40', pausaInicio: '22:00', pausaFim: '23:00' };

export const pessoa = (id: string, funcaoId: string, extra: Partial<PessoaDaMontagem> = {}): PessoaDaMontagem => ({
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
export const EQUIPE = [
  pessoa('Marta', F.gerente),
  pessoa('Lia', F.atendente),
  pessoa('Rosa', F.supervisora),
  pessoa('Clara', F.chapeira),
  pessoa('Bia', F.chapeira),
  pessoa('Dora', F.chapeira),
  pessoa('Edna', F.auxiliar),
];
export const COZINHA = [F.supervisora, F.chapeira, F.auxiliar];
export const TODOS_OS_DIAS = [0, 1, 2, 3, 4, 5, 6];

let n = 0;
export const regra = (tipo: string, params: unknown, extra: Partial<RegraNaConferencia> = {}): RegraNaConferencia => ({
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
export const REGRAS = () => [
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
export function entrada(de: string, ate: string, extra: Partial<EntradaDoMontador> = {}): EntradaDoMontador {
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
export const fixo = (colaboradorId: string, data: string, funcaoId: string, extra: Partial<DiaNaConferencia> = {}): DiaNaConferencia => ({
  colaboradorId,
  data,
  daLoja: true,
  funcaoId,
  turnoId: 't-noite',
  ...NOITE,
  ...extra,
});

export type Pronta = Extract<ResultadoDoMontador, { situacao: 'pronta' }>;
export function pronta(r: ResultadoDoMontador): Pronta {
  if (r.situacao !== 'pronta') throw new Error(`Esperava pronta, veio ${JSON.stringify(r)}`);
  return r;
}
export const doDia = (r: Pronta, d: string) => r.turnos.filter((t) => t.data === d).map((t) => t.colaboradorId);
export const trabalha = (r: Pronta, p: string, d: string) => r.turnos.some((t) => t.colaboradorId === p && t.data === d);

/** A régua das telas, refeita aqui por fora do montador. */
export function avisosDaLei(e: EntradaDoMontador, r: Pronta): string[] {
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
