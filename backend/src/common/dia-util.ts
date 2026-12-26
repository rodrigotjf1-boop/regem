import { sql } from 'drizzle-orm';
import { feriadosNacionais } from '../modules/perfil-cliente/calendario-regra';
import { FUSO_OPERACAO, somarDias } from './data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DIA ÚTIL DO PRAZO DA CONVOCAÇÃO (frente 3 da contratação, fase 7; CLT, art. 452-A §2º: o intermitente responde em 1 dia
// útil, e o silêncio vale recusa). Funções PURAS sobre o dia de calendário ("YYYY-MM-DD"), nunca sobre o relógio do processo:
// o "hoje" vem de quem chama (o dia da LOJA — `dataDaLoja`, V46), e o instante do fim do prazo sai no fuso da loja.
//
// Não é dia útil: o domingo e o feriado — os nacionais por lei (`feriadosNacionais`, com a Sexta-feira da Paixão) e os que a
// loja marcou na Escala (`dia_especial` com `tipo = 'feriado'`, da loja ou da rede). O sábado CONTA como dia útil
// (`SABADO_E_DIA_UTIL`), como o `quintoDiaUtil` do calendário [confirmar com a contabilidade — protótipo A:196].

/** O sábado conta como dia útil para o prazo da resposta [confirmar com a contabilidade]. */
export const SABADO_E_DIA_UTIL = true;

const DIA = /^\d{4}-\d{2}-\d{2}$/;

function diaDaSemana(dia: string): number {
  return new Date(`${dia}T12:00:00Z`).getUTCDay();
}

/** O dia de calendário é dia útil? (Nem domingo, nem feriado, e o sábado conforme `SABADO_E_DIA_UTIL`.) */
export function ehDiaUtil(dia: string, feriados: ReadonlySet<string> | readonly string[]): boolean {
  const d = String(dia).slice(0, 10);
  const ds = diaDaSemana(d);
  if (ds === 0) return false;
  if (ds === 6 && !SABADO_E_DIA_UTIL) return false;
  const lista = feriados instanceof Set ? feriados : new Set(feriados as readonly string[]);
  return !lista.has(d);
}

/** Os feriados nacionais dos anos que o prazo pode tocar (o ano do dia e o seguinte), mais os da loja. */
function feriadosPara(dia: string, extras: readonly string[]): Set<string> {
  const ano = Number(dia.slice(0, 4));
  return new Set([...feriadosNacionais(ano), ...feriadosNacionais(ano + 1)].map((f) => f.dia).concat(extras.map((x) => String(x).slice(0, 10))));
}

/** O 1º dia útil DEPOIS de `dia` (o dia da convocação não conta). `feriadosExtras`: os da loja e da rede, já lidos. */
export function proximoDiaUtil(dia: string, feriadosExtras: readonly string[] = []): string {
  const d0 = String(dia).slice(0, 10);
  if (!DIA.test(d0)) throw new Error(`dia inválido: ${dia}`);
  const feriados = feriadosPara(d0, feriadosExtras);
  let d = d0;
  // Nunca passa de umas semanas (domingo + feriados seguidos); o teto só não deixa um cadastro estragado girar para sempre.
  for (let i = 0; i < 60; i++) {
    d = somarDias(d, 1);
    if (ehDiaUtil(d, feriados)) return d;
  }
  return d;
}

/** A diferença (minutos) entre a hora do fuso e a UTC num instante. */
function deslocamentoMin(instante: number, fuso: string): number {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: fuso,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instante));
  const v = (t: string) => Number(partes.find((p) => p.type === t)?.value ?? 0);
  const local = Date.UTC(v('year'), v('month') - 1, v('day'), v('hour') % 24, v('minute'), v('second'));
  return Math.round((local - instante) / 60000);
}

/** O fuso da loja, se o Intl o conhece; senão, o da operação (o fuso gravado na loja é texto livre — nunca vai cru ao SQL). */
export function fusoValido(fuso: string | null | undefined): string {
  if (!fuso) return FUSO_OPERACAO;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: fuso });
    return fuso;
  } catch {
    return FUSO_OPERACAO;
  }
}

/** O instante em que o dia `dia` começa (00:00) no fuso da loja. Fuso desconhecido: o da operação. */
export function meiaNoiteNoFuso(dia: string, fuso?: string | null): Date {
  const d = String(dia).slice(0, 10);
  const z = fusoValido(fuso);
  const base = Date.parse(`${d}T00:00:00Z`);
  // Duas passadas: o deslocamento no palpite e, se a virada de horário de verão cair entre os dois, o do instante achado.
  let instante = base - deslocamentoMin(base, z) * 60000;
  instante = base - deslocamentoMin(instante, z) * 60000;
  return new Date(instante);
}

/**
 * O prazo da resposta da convocação: até o FIM do 1º dia útil depois de `hoje` (o dia da loja em que a convocação sai). O
 * instante gravado (`prazo_resposta_em`) é a meia-noite que abre o dia seguinte ao dia útil, no fuso da loja.
 */
export function prazoDaResposta(hoje: string, feriados: readonly string[], fuso?: string | null): { diaUtil: string; instante: Date } {
  const diaUtil = proximoDiaUtil(hoje, feriados);
  return { diaUtil, instante: meiaNoiteNoFuso(somarDias(diaUtil, 1), fuso) };
}

/**
 * Os feriados que a loja marcou (`dia_especial`, `tipo = 'feriado'`, da loja ou da rede, de ninguém em particular) entre `de` e
 * `ate`, um dia por linha (o feriado de vários dias abre em cada um). Lido pela conexão de quem chama (V136).
 */
export async function feriadosDaLoja(exec: any, tenantId: string, unidadeId: string | null, de: string, ate: string): Promise<string[]> {
  const r: any = await exec.execute(sql`
    select distinct to_char(g.d, 'YYYY-MM-DD') as dia
      from dia_especial x
      cross join lateral generate_series(
        greatest(x.data, ${de}::date)::timestamp,
        least(coalesce(x.data_fim, x.data), ${ate}::date)::timestamp,
        interval '1 day') as g(d)
     where x.tenant_id = ${tenantId}::uuid and x.tipo = 'feriado' and x.deleted_at is null and x.colaborador_id is null
       and (x.unidade_id is null ${unidadeId ? sql`or x.unidade_id = ${unidadeId}::uuid` : sql``})
       and x.data <= ${ate}::date and coalesce(x.data_fim, x.data) >= ${de}::date
     order by 1`);
  return ((r?.rows ?? r ?? []) as any[]).map((l) => String(l.dia));
}

/** Uma pergunta de `feriadosDeCada`: a loja (ou a empresa inteira), os dias, e a chave com que a resposta volta. */
export interface DiasDeUmaLoja {
  chave: string;
  tenantId: string;
  unidadeId: string | null;
  de: string;
  ate: string;
}
/** O mesmo que `feriadosDaLoja`, para muitas lojas (de empresas diferentes) numa consulta só. Quem não tem feriado marcado não volta no mapa. */
export async function feriadosDeCada(exec: any, perguntas: readonly DiasDeUmaLoja[]): Promise<Map<string, string[]>> {
  const m = new Map<string, string[]>();
  if (!perguntas.length) return m;
  const r: any = await exec.execute(sql`
    select distinct p.chave, to_char(g.d, 'YYYY-MM-DD') as dia
      from jsonb_to_recordset(${JSON.stringify(perguntas)}::jsonb) as p(chave text, "tenantId" uuid, "unidadeId" uuid, de date, ate date)
      join dia_especial x on x.tenant_id = p."tenantId" and x.tipo = 'feriado' and x.deleted_at is null and x.colaborador_id is null
                         and (x.unidade_id is null or x.unidade_id = p."unidadeId")
                         and x.data <= p.ate and coalesce(x.data_fim, x.data) >= p.de
      cross join lateral generate_series(greatest(x.data, p.de)::timestamp, least(coalesce(x.data_fim, x.data), p.ate)::timestamp, interval '1 day') as g(d)
     order by 1, 2`);
  for (const l of (r?.rows ?? r ?? []) as any[]) m.set(String(l.chave), [...(m.get(String(l.chave)) ?? []), String(l.dia)]);
  return m;
}
