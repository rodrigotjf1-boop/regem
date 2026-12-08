import { sql, type AnyColumn, type SQL } from 'drizzle-orm';
import { FUSO_OPERACAO } from './data';

// DIA E HORA DE RELATÓRIO = os da OPERAÇÃO, sempre com o fuso escrito na consulta (ERR-120).
//
// As colunas de quando algo aconteceu são INSTANTES (`timestamptz`) e a sessão do banco da nuvem
// é UTC. Comparar a coluna com o texto do período "cru" ('2026-10-07 00:00:00'), ou agrupar por
// `coluna::date` / `extract(hour from coluna)`, usa o fuso da SESSÃO: o "dia" do relatório ia das
// 21h da véspera às 21h de Brasília — a venda das 22h caía no dia seguinte — e o gráfico por hora
// saía 3 horas adiantado. No servidor da loja, cujo banco usa o fuso da máquina, dava outro
// resultado. Com o fuso explícito, nuvem e loja respondem igual.

/** O fuso da operação como literal SQL (constante do código, não vem de fora). */
export const FUSO_SQL = sql.raw(`'${FUSO_OPERACAO}'`);

/** O instante da coluna no relógio da operação — para agrupar por dia, hora, semana ou mês. */
export function noFuso(col: string): SQL {
  return sql`(${sql.raw(col)} at time zone ${FUSO_SQL})`;
}

/** Um horário do relógio da operação ('2026-10-07 18:00:00' ou '2026-10-07') como instante. */
export function instanteDe(relogio: string): SQL {
  return sql`(${relogio}::timestamp at time zone ${FUSO_SQL})`;
}

/**
 * O INSTANTE em que começou o dia, a semana ou o mês de HOJE no relógio da operação. `date_trunc(…, now() at time zone
 * FUSO)` sozinho é um horário SEM fuso — comparado com uma coluna de instante, o banco o lê no fuso da SESSÃO (na nuvem,
 * UTC): o "hoje" começava às 21h da véspera em Brasília (o teto do dia da campanha e o "No mês" dos clientes — ERR-542).
 * Aqui ele volta a ser instante pelo fuso da operação.
 */
export function inicioDoPeriodo(unidade: 'day' | 'week' | 'month'): SQL {
  if (!['day', 'week', 'month'].includes(unidade)) throw new Error(`período inválido: ${unidade}`);
  return sql`(date_trunc(${sql.raw(`'${unidade}'`)}, now() at time zone ${FUSO_SQL}) at time zone ${FUSO_SQL})`;
}

/**
 * `col` (instante) dentro de um período de DIAS da tela ('2026-12-04' a '2026-12-04'), no relógio da operação: da meia-noite
 * do primeiro dia até a meia-noite do dia SEGUINTE ao último, fim exclusivo. Cada ponta é opcional (ausente = sem aquele
 * limite). Antes, `new Date(inicio)` e `new Date(fim + 'T23:59:59')` liam o dia no fuso do SERVIDOR — na nuvem (UTC) o
 * "04/12" ia das 21h do dia 03 às 20h59 do dia 04 em Brasília (PROMO-R1-12). Os dias já vêm conferidos
 * (`periodoDaConsulta`); `col` é a coluna do drizzle ou um trecho SQL.
 */
export function noPeriodoDeDias(col: AnyColumn | SQL, inicio: string | null, fim: string | null): SQL {
  const partes: SQL[] = [];
  if (inicio) partes.push(sql`${col} >= (${inicio}::date::timestamp at time zone ${FUSO_SQL})`);
  if (fim) partes.push(sql`${col} < ((${fim}::date + 1)::timestamp at time zone ${FUSO_SQL})`);
  return partes.length ? sql.join(partes, sql` and `) : sql`true`;
}

/**
 * `col` (instante) dentro do período escolhido na tela, que é hora de Brasília — com `between`, as duas pontas INCLUSIVAS. Fica
 * para quem monta as pontas à mão (o Mister, o cardápio, o Clube, as taxas da conferência). As telas de Relatórios usam
 * `noPeriodoAte`, com o fim exclusivo.
 */
export function noPeriodo(col: string, inicio: string, fim: string): SQL {
  return sql`${sql.raw(col)} between ${instanteDe(inicio)} and ${instanteDe(fim)}`;
}

/**
 * `col` (instante) de `inicio` (INCLUSIVO) até `fimExclusivo` (EXCLUSIVO), os dois no relógio da operação — o período das telas de
 * Relatórios, com as pontas de `common/periodo.ts` `periodoDaTela` (REL-R1-06). O fim exclusivo não perde o instante com fração
 * de segundo: o `between … '23:59:59'` deixava de fora a venda das 23:59:59,5. `col` é o nome da coluna, a coluna do drizzle ou um
 * trecho SQL. Uma ponta `null` = sem aquele limite (as listas de Fidelidades e Cashbacks aceitam o período aberto).
 */
export function noPeriodoAte(col: string | AnyColumn | SQL, inicio: string | null, fimExclusivo: string | null): SQL {
  const c = typeof col === 'string' ? sql.raw(col) : col;
  const partes: SQL[] = [];
  if (inicio) partes.push(sql`${c} >= ${instanteDe(inicio)}`);
  if (fimExclusivo) partes.push(sql`${c} < ${instanteDe(fimExclusivo)}`);
  return partes.length ? sql`(${sql.join(partes, sql` and `)})` : sql`true`;
}
