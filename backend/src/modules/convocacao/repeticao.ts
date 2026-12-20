import { sql } from 'drizzle-orm';
import { somarDias } from '../../common/data';
import { turnoTocaANoite } from '../../common/regras-escala';
import { listaDeDias } from './textos';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A MESMA PESSOA NOS MESMOS DIAS (frente 3 da contratação, fase 7; protótipo, aba "Convocação", A:140–141 e A:254–259).
// Escala fixa com o rótulo de intermitente já anulou contrato na Justiça do Trabalho (TRT15, 2025): a alternância tem de ser
// real. A conta: para trás, semana a semana (o dia − 7k), as alocações vivas da pessoa no MESMO dia da semana e na mesma
// faixa (o turno que toca a noite, 22h às 5h, contra o de dia), até a primeira semana sem. Da 3ª semana seguida em diante
// (`SEMANAS_DO_ALERTA`, proposta — A:313) a convocação não trava: pede o motivo, que fica gravado, e oferece a vaga CLT.

/** O alerta vem a partir da 3ª semana seguida (proposta, protótipo A:140 e A:255). */
export const SEMANAS_DO_ALERTA = 3;
/** Quantas semanas para trás a conta lê (um teto: a escala fixa aparece muito antes). */
export const SEMANAS_LIDAS = 26;

export interface Repeticao {
  /** Esta convocação seria a n-ésima semana seguida (1 = a semana passada não teve). */
  n: number;
  /** Os dias das semanas seguidas ANTES desta, em ordem. */
  datas: string[];
  /** A faixa conferida: o turno que toca a noite. */
  noite: boolean;
}

/** Um turno da pessoa, como a conta lê: o dia e o horário efetivo. */
export interface TurnoDaRepeticao {
  data: string;
  inicio: string;
  fim: string;
}

/** A conta (pura): a partir de `data`, quantas semanas seguidas para trás a pessoa teve um turno da mesma faixa no mesmo dia. */
export function contarRepeticao(data: string, noite: boolean, turnos: readonly TurnoDaRepeticao[]): Repeticao {
  const dias = new Set(
    turnos.filter((t) => turnoTocaANoite({ horaInicio: t.inicio, horaFim: t.fim }) === noite).map((t) => String(t.data).slice(0, 10)),
  );
  const datas: string[] = [];
  for (let k = 1; k <= SEMANAS_LIDAS; k++) {
    const d = somarDias(data, -7 * k);
    if (!dias.has(d)) break;
    datas.unshift(d);
  }
  return { n: datas.length + 1, datas, noite };
}

const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

/** "na cozinha" / "no salão" — o setor com o artigo (o cadastro não guarda o gênero do nome; a regra é pela terminação). */
export function noSetor(setor: string | null | undefined): string {
  const s = String(setor ?? '').trim().toLocaleLowerCase('pt-BR');
  if (!s) return '';
  const masculinas = ['caixa', 'dia', 'sistema', 'programa'];
  const feminino = /(ção|são|dade|gem)$/.test(s) || (s.endsWith('a') && !masculinas.includes(s));
  return `${feminino ? 'na' : 'no'} ${s}`;
}

/**
 * O detalhe da linha da repetição: com menos de 3 semanas, o ✓ (A:140): "Seria o 2º sábado seguido. O alerta da mesma pessoa
 * nos mesmos dias vem a partir da 3ª semana seguida (proposta)."; da 3ª em diante, o "!" (A:141): "Seria o 4º sábado seguido
 * à noite na cozinha (02, 09 e 16/01). Escala fixa com o rótulo de intermitente já anulou contrato na Justiça do Trabalho
 * (TRT15, o Tribunal Regional do Trabalho da 15ª Região, em 2025). Para convocar, registre o motivo, ou ofereça a vaga CLT."
 * A 1ª semana (sem a anterior) fica fora do protótipo.
 */
export function textoDaRepeticao(r: Repeticao, data: string, setor: string | null): string {
  const n = new Date(`${String(data).slice(0, 10)}T12:00:00Z`).getUTCDay();
  const masc = n === 0 || n === 6;
  const dia = DIAS[n];
  const alerta = `O alerta da mesma pessoa nos mesmos dias vem a partir da ${SEMANAS_DO_ALERTA}ª semana seguida (proposta).`;
  if (r.n <= 1) return `Não pegou ${masc ? 'o' : 'a'} ${dia} da semana passada. ${alerta}`;
  const ordinal = `${masc ? 'o' : 'a'} ${r.n}${masc ? 'º' : 'ª'} ${dia} ${masc ? 'seguido' : 'seguida'}`;
  if (r.n < SEMANAS_DO_ALERTA) return `Seria ${ordinal}. ${alerta}`;
  const onde = [r.noite ? 'à noite' : '', noSetor(setor)].filter(Boolean).join(' ');
  return (
    `Seria ${ordinal}${onde ? ` ${onde}` : ''} (${listaDeDias(r.datas)}). Escala fixa com o rótulo de intermitente já anulou ` +
    'contrato na Justiça do Trabalho (TRT15, o Tribunal Regional do Trabalho da 15ª Região, em 2025). Para convocar, registre ' +
    'o motivo, ou ofereça a vaga CLT.'
  );
}

/**
 * Lê os turnos da pessoa no mesmo dia da semana das `SEMANAS_LIDAS` semanas antes de `data` (as alocações vivas, de todas as
 * lojas da empresa, com o horário efetivo do dia) e conta. Pela conexão de quem chama (V136).
 */
export async function lerRepeticao(exec: any, tenantId: string, colaboradorId: string, data: string, noite: boolean): Promise<Repeticao> {
  const r: any = await exec.execute(sql`
    select to_char(a.data, 'YYYY-MM-DD') as data,
           to_char(coalesce(a.hora_inicio_override, t.hora_inicio), 'HH24:MI') as inicio,
           to_char(coalesce(a.hora_fim_override, t.hora_fim), 'HH24:MI') as fim
      from escala_alocacao a
      join turno t on t.id = a.turno_id and t.tenant_id = a.tenant_id
     where a.tenant_id = ${tenantId}::uuid and a.colaborador_id = ${colaboradorId}::uuid and a.deleted_at is null
       and a.data between ${somarDias(data, -7 * SEMANAS_LIDAS)}::date and ${somarDias(data, -7)}::date
       and extract(isodow from a.data) = extract(isodow from ${data}::date)`);
  const turnos = ((r?.rows ?? r ?? []) as any[]).map((l) => ({ data: String(l.data), inicio: String(l.inicio), fim: String(l.fim) }));
  return contarRepeticao(data, noite, turnos);
}
