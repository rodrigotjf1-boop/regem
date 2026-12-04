import { BadRequestException } from '@nestjs/common';
import { FUSO_OPERACAO, dataNoFuso, somarDias } from '../../common/data';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As regras de calendário e de cadastro das campanhas de Delivery › Marketing, num arquivo só (auditoria de Promoções R1,
// 04/12/2026 — PROMO-R1-16, 17 e 18). O "agora" chega de fora (o relógio do serviço), para o teste fixar a hora.

/** O teto do "não pede há N dias" da Recuperação de clientes (dez anos). A tela usa o mesmo número. */
export const RECUPERACAO_MAX_DIAS = 3650;
/** O teto da validade do cupom automático da campanha, em dias. A tela usa o mesmo número. */
export const CUPOM_MAX_DIAS = 365;

const DIA_DA_SEMANA: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** O dia da semana (0 = domingo … 6 = sábado) e a hora (HH:MM) de um instante, no fuso da operação. */
export function momentoNaOperacao(agora: Date): { dia: number; hhmm: string } {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: FUSO_OPERACAO, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(agora)
      .map((x) => [x.type, x.value]),
  );
  return { dia: DIA_DA_SEMANA[p.weekday] ?? 0, hhmm: `${String(Number(p.hour) % 24).padStart(2, '0')}:${p.minute}` };
}

/** "22:00" e "22:00:00" (a coluna `time` volta com os segundos) viram "22:00:00"; vazio vira null. */
function horaCompleta(v: unknown): string | null {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  return s.length === 5 ? `${s}:00` : s;
}

/**
 * A campanha pode mandar AGORA? Só as agendadas têm janela; as outras mandam sempre.
 *
 * PROMO-R1-17: a faixa que atravessa a meia-noite (sexta das 22h às 2h) tem a madrugada do dia em que ela COMEÇOU — sexta
 * 22h → sábado 2h. Antes, o dia da semana era conferido pelo dia do relógio: a sexta 1h (madrugada da faixa de quinta)
 * passava e o sábado 1h (madrugada da faixa de sexta) era barrado. A virada da semana segue a mesma conta (sábado 22h →
 * domingo 2h; a madrugada de domingo é da faixa de sábado).
 *
 * Campanha antiga com só o início ou só o fim (o cadastro recusa isso desde 04/12/2026) continua valendo o dia todo.
 */
export function dentroDaJanelaDaCampanha(camp: any, agora: Date): boolean {
  if (!camp?.agendada) return true;
  if (camp.inicia_em && agora < new Date(camp.inicia_em)) return false;
  if (camp.termina_em && agora > new Date(camp.termina_em)) return false;
  const { dia, hhmm } = momentoNaOperacao(agora);
  const ini = horaCompleta(camp.hora_inicio);
  const fim = horaCompleta(camp.hora_fim);
  let diaDaFaixa = dia;
  if (ini && fim) {
    const h = `${hhmm}:00`;
    if (ini <= fim) {
      if (h < ini || h > fim) return false;
    } else if (h >= ini) {
      diaDaFaixa = dia; // o começo da faixa, antes da meia-noite: é de hoje
    } else if (h <= fim) {
      diaDaFaixa = (dia + 6) % 7; // a madrugada: é da faixa que começou ontem
    } else {
      return false;
    }
  }
  const dias: unknown[] | null = Array.isArray(camp.dias_semana) && camp.dias_semana.length ? camp.dias_semana : null;
  if (dias && !dias.map(Number).includes(diaDaFaixa)) return false;
  return true;
}

const FORMATO_DA_HORA = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

/**
 * O horário de envio da campanha (PROMO-R1-17, decisão do dono de 04/12/2026 — a recomendada): os dois vazios = o dia todo;
 * os dois preenchidos = a faixa; SÓ um deles é recusado (400) antes de gravar qualquer coisa — com início às 19h e sem fim,
 * a rotina mandava ao meio-dia.
 */
export function lerHorarioDaCampanha(horaInicio: unknown, horaFim: unknown): { horaInicio: string | null; horaFim: string | null } {
  const ler = (v: unknown, nome: string): string | null => {
    if (v == null || v === '') return null;
    if (typeof v !== 'string' || !FORMATO_DA_HORA.test(v.trim()))
      throw new BadRequestException(`O horário de ${nome} da campanha precisa estar no formato HH:MM.`);
    return v.trim();
  };
  const ini = ler(horaInicio, 'início');
  const fim = ler(horaFim, 'fim');
  if (ini && !fim)
    throw new BadRequestException('Informe também o horário de fim da campanha (ou deixe os dois horários vazios para mandar o dia todo).');
  if (fim && !ini)
    throw new BadRequestException('Informe também o horário de início da campanha (ou deixe os dois horários vazios para mandar o dia todo).');
  return { horaInicio: ini, horaFim: fim };
}

/** Inteiro positivo vindo do corpo ou da consulta: número inteiro, ou texto só com dígitos. O resto vira NaN. */
function inteiro(v: unknown): number {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  if (typeof v === 'string' && /^\d+$/.test(v.trim())) return Number(v.trim());
  return NaN;
}

/**
 * Os dias do "não pede há N dias" da Recuperação de clientes (PROMO-R1-18): inteiro de 1 a RECUPERACAO_MAX_DIAS, na prévia e
 * no criar. Antes, −1 (ou 0, ou vazio) tirava o filtro e a campanha de recuperação ia para quem comprou ontem. Fora da
 * Recuperação, o valor não conta.
 */
export function lerDiasDeRecuperacao(segmento: unknown, valor: unknown): number | undefined {
  if (segmento !== 'recuperacao') return undefined;
  const n = inteiro(valor);
  if (!Number.isInteger(n) || n < 1 || n > RECUPERACAO_MAX_DIAS)
    throw new BadRequestException(`Recuperação de clientes: informe os dias sem pedir como um número inteiro, de 1 a ${RECUPERACAO_MAX_DIAS}.`);
  return n;
}

/** Os dias de validade do cupom automático: inteiro de 1 a CUPOM_MAX_DIAS; vazio = sem duração (vale a data fixa, se houver). */
export function lerDuracaoDoCupom(valor: unknown): number | null {
  if (valor == null || valor === '') return null;
  const n = inteiro(valor);
  if (!Number.isInteger(n) || n < 1 || n > CUPOM_MAX_DIAS)
    throw new BadRequestException(`A validade do cupom precisa ser um número inteiro de dias, de 1 a ${CUPOM_MAX_DIAS}.`);
  return n;
}

/**
 * A validade (AAAA-MM-DD) do cupom de N dias criado agora (PROMO-R1-16): N dias depois do DIA DA OPERAÇÃO. Antes, a conta
 * era em UTC — às 22h de 04/12 em São Paulo já é 05/12 em UTC, e o cupom de 1 dia ganhava o dia 06/12.
 */
export function validadeDoCupom(agora: Date, dias: number): string {
  return somarDias(dataNoFuso(agora), dias);
}
