// A CONTA DO TURNO DO INTERMITENTE (frente 3 da contratação; protótipo `regem-contratacao-intermitente.html`, abas
// "Convocação" — a multa do desmarcar, A:243–244 — e "Conta do dia"). Função PURA, tudo em centavos INTEIROS (nunca float
// gravado): a fase 7 usa o bruto como base da multa de 50% do desmarcar sem justo motivo (CLT, art. 452-A §4º); a fase 8 (a
// conta do dia) parte das mesmas parcelas.
//
// As horas do turno se contam em minutos de relógio, sem o intervalo: de dia e de noite (22h às 5h — a mesma faixa do
// `turnoTocaANoite`). A hora da noite tem 52 min 30 s (CLT, art. 73 §1º): o minuto de relógio da noite vale 8/7 do de dia.
// O adicional noturno é de 20% (art. 73) — se o contrato tiver a hora da noite maior que isso, vale a do contrato. Sobre as
// horas e o adicional: o DSR (1/6), as férias proporcionais (1/12), o terço delas e o 13º proporcional (1/12) — o
// intermitente recebe tudo ao fim de cada período (art. 452-A §6º).

/** O adicional noturno (CLT, art. 73), em %. */
export const ADICIONAL_NOTURNO_PCT = 20;
/** A multa do desmarcar sem justo motivo (CLT, art. 452-A §4º), em %. */
export const MULTA_PCT = 50;
/**
 * A base da multa: a conta inteira do turno (`'conta_inteira'`) ou só as horas e o adicional (`'horas_e_adicional'`)
 * [confirmar com a contabilidade — protótipo A:244].
 */
export const BASE_DA_MULTA: BaseDaMulta = 'conta_inteira';
export type BaseDaMulta = 'conta_inteira' | 'horas_e_adicional';

const NOITE_INICIO = 22 * 60;
const NOITE_FIM = 5 * 60;
const DIA_MIN = 24 * 60;

/** "HH:MM" (ou "HH:MM:SS") em minutos do dia; nulo se não for hora. */
function minutoDoDia(h: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(h ?? '').trim());
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[1]) <= 24 && Number(m[2]) < 60 ? v % DIA_MIN : null;
}

/** Arredonda `n / d` com a metade para cima, em inteiros (`n >= 0`, `d > 0`). */
export function arred(n: number, d: number): number {
  return Math.floor((2 * n + d) / (2 * d));
}

/**
 * Os minutos de relógio do turno, sem o intervalo, de dia e de noite (22h às 5h). O fim igual ou antes do início passa da
 * meia-noite; o intervalo fica dentro do turno (o que sobra para fora é ignorado).
 */
export function minutosDoTurno(t: {
  horaInicio: string;
  horaFim: string;
  pausaInicio?: string | null;
  pausaFim?: string | null;
}): { dia: number; noite: number } {
  const ini = minutoDoDia(t.horaInicio);
  const fimDoDia = minutoDoDia(t.horaFim);
  if (ini === null || fimDoDia === null) return { dia: 0, noite: 0 };
  const fim = fimDoDia <= ini ? fimDoDia + DIA_MIN : fimDoDia;
  // O intervalo na mesma linha do tempo do turno (pode passar da meia-noite).
  let pIni = minutoDoDia(t.pausaInicio);
  let pFim = minutoDoDia(t.pausaFim);
  if (pIni !== null && pFim !== null) {
    if (pIni < ini) pIni += DIA_MIN;
    if (pFim < ini) pFim += DIA_MIN;
    if (pFim <= pIni) pFim += DIA_MIN;
  } else {
    pIni = pFim = null;
  }
  let dia = 0;
  let noite = 0;
  for (let m = ini; m < fim; m++) {
    if (pIni !== null && pFim !== null && m >= pIni && m < pFim) continue;
    const doDia = m % DIA_MIN;
    if (doDia >= NOITE_INICIO || doDia < NOITE_FIM) noite++;
    else dia++;
  }
  return { dia, noite };
}

export interface ParcelasDoTurno {
  horas: number;
  adicional: number;
  dsr: number;
  ferias: number;
  terco: number;
  decimo: number;
  bruto: number;
}

/**
 * O bruto do turno em centavos, parcela por parcela. `horaDiaCentavos` = a hora do contrato; `horaNoiteCentavos` (opcional)
 * = a hora da noite do contrato — se ela render mais que os 20%, vale ela.
 */
export function brutoDoTurno(p: { horaDiaCentavos: number; horaNoiteCentavos?: number | null; minDia: number; minNoite: number }): ParcelasDoTurno {
  const h = Math.max(0, Math.trunc(p.horaDiaCentavos));
  const minDia = Math.max(0, Math.trunc(p.minDia));
  const minNoite = Math.max(0, Math.trunc(p.minNoite));
  const horas = arred(h * (7 * minDia + 8 * minNoite), 420);
  let adicional = arred(h * 8 * minNoite * ADICIONAL_NOTURNO_PCT, 420 * 100);
  const hn = p.horaNoiteCentavos === null || p.horaNoiteCentavos === undefined ? null : Math.trunc(p.horaNoiteCentavos);
  if (hn !== null && hn > h) adicional = Math.max(adicional, arred((hn - h) * 8 * minNoite, 420));
  const dsr = arred(horas + adicional, 6);
  const ferias = arred(horas + adicional + dsr, 12);
  const terco = arred(ferias, 3);
  const decimo = arred(horas + adicional + dsr, 12);
  return { horas, adicional, dsr, ferias, terco, decimo, bruto: horas + adicional + dsr + ferias + terco + decimo };
}

/** A base da multa pelas parcelas: a conta inteira ou só as horas e o adicional. */
export function baseDaMulta(p: ParcelasDoTurno, base: BaseDaMulta = BASE_DA_MULTA): number {
  return base === 'horas_e_adicional' ? p.horas + p.adicional : p.bruto;
}

/** A multa de 50% sobre a base, em centavos (a metade para cima). */
export function multa(baseCentavos: number): number {
  return arred(Math.max(0, Math.trunc(baseCentavos)) * MULTA_PCT, 100);
}

/** A conta inteira de um turno: os minutos, as parcelas e a multa (sobre a base escolhida). */
export function contaDoTurno(t: {
  horaInicio: string;
  horaFim: string;
  pausaInicio?: string | null;
  pausaFim?: string | null;
  horaDiaCentavos: number;
  horaNoiteCentavos?: number | null;
}): ParcelasDoTurno & { minDia: number; minNoite: number; baseDaMulta: number; multa: number } {
  const { dia, noite } = minutosDoTurno(t);
  const p = brutoDoTurno({ horaDiaCentavos: t.horaDiaCentavos, horaNoiteCentavos: t.horaNoiteCentavos, minDia: dia, minNoite: noite });
  const base = baseDaMulta(p);
  return { ...p, minDia: dia, minNoite: noite, baseDaMulta: base, multa: multa(base) };
}
