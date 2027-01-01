// QUEM ESTAVA NO CAIXA NÃO CHEGA À IA (OL4, OL-1) — puro. No turno em que o Regem achou algo fora do comum, as consultas que diriam quem abriu, fechou,
// cancelou ou tirou dinheiro vão sem o nome, e com o porquê. O turno por inteiro, com o nome, continua em Relatórios › Turnos, para quem abre a tela.
//
// A lista dos turnos é da área (`turnosSemNome`, em `camera-e-foto/camera-pelo-mister.service.ts`), e só existe com a conferência do caixa ligada.
// O motivo que se escreveu ao cancelar ou ao tirar um item também fica fora: ele pode trazer o nome de quem estava ali.

import { sql, type SQL } from 'drizzle-orm';

export interface TurnoSemNome {
  id: string;
  /** Em milissegundos, do abrir ao fechar. */
  de: number;
  ate: number;
}
/** `null`: não deu para saber quais são, e nenhum nome sai. */
export type TurnosSemNome = readonly TurnoSemNome[] | null;

export const PORQUE_SEM_NOME = 'Num turno em que o caixa fugiu do comum, quem estava nele e o que foi escrito nele não saem por aqui: um número fora do comum não prova nada. O turno está em Relatórios › Turnos. Não tente descobrir por outra consulta.';

const emMs = (v: unknown): number => (v instanceof Date ? v.getTime() : Date.parse(String(v ?? '')));

export const semNomeNoTurno = (t: TurnosSemNome, id: unknown): boolean => t === null || t.some((x) => x.id === String(id));
/** O instante caiu num desses turnos? O que não tem hora não prova que ficou de fora. */
export function semNomeNaHora(t: TurnosSemNome, quando: unknown): boolean {
  if (t === null) return true;
  if (!t.length) return false;
  const ms = emMs(quando);
  return !Number.isFinite(ms) || t.some((x) => ms >= x.de && ms <= x.ate);
}
/** Algum deles encosta nestes dias? Um dia de folga de cada lado: o turno passa da meia-noite, e cada loja tem o seu fuso. */
export const algumSemNome = (t: TurnosSemNome, de: string, ate: string): boolean => t === null || t.some((x) => x.ate >= Date.parse(`${de}T00:00:00Z`) - 864e5 && x.de <= Date.parse(`${ate}T00:00:00Z`) + 2 * 864e5);

/** A condição, no banco, do que NÃO caiu num desses turnos. `quando` é um trecho fixo do código, nunca texto de fora. */
export const foraDosSemNome = (t: TurnosSemNome, quando: string): SQL =>
  t === null
    ? sql`and false`
    : t.length
      ? sql`and not exists (select 1 from jsonb_to_recordset(${JSON.stringify(t.map(({ de, ate }) => ({ de, ate })))}::jsonb) as x(de float8, ate float8) where extract(epoch from ${sql.raw(quando)}) * 1000 between x.de and x.ate)`
      : sql``;

/** O que aconteceu no caixa, nos nomes que a auditoria usa. */
const NO_CAIXA = /caixa|sangria|suprimento|cancel|estorn|descont|remov|retir|comanda|venda|turno|pagamento|recebi|reabr/i;
export const ehDoCaixa = (...v: unknown[]): boolean => v.some((x) => NO_CAIXA.test(String(x ?? '')));
