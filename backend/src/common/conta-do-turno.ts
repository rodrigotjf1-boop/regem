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
//
// A PERICULOSIDADE (frente 5: 30% do entregador de moto — CLT, art. 193 §§1º e 4º) é calculada só sobre as horas (TST, Súmula 191)
// e entra na base do adicional noturno (TST, SDI-1, OJ 259) e da hora extra (TST, Súmula 132, I), e por elas nos reflexos. Sem ela
// (`periculosidadePct` 0 ou ausente), toda parcela é idêntica à de antes.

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
  /** Os 30% do entregador de moto sobre as horas; 0 para quem não tem. */
  periculosidade: number;
  adicional: number;
  dsr: number;
  ferias: number;
  terco: number;
  decimo: number;
  bruto: number;
}

const pctInteiro = (pct: number | null | undefined): number => Math.max(0, Math.trunc(Number(pct ?? 0) || 0));

/**
 * O bruto do turno em centavos, parcela por parcela. `horaDiaCentavos` = a hora do contrato; `horaNoiteCentavos` (opcional)
 * = a hora da noite do contrato — se ela render mais que os 20%, vale ela. `periculosidadePct`: 30 para o entregador de moto.
 */
export function brutoDoTurno(p: {
  horaDiaCentavos: number;
  horaNoiteCentavos?: number | null;
  minDia: number;
  minNoite: number;
  periculosidadePct?: number | null;
}): ParcelasDoTurno {
  const h = Math.max(0, Math.trunc(p.horaDiaCentavos));
  const pct = pctInteiro(p.periculosidadePct);
  const minDia = Math.max(0, Math.trunc(p.minDia));
  const minNoite = Math.max(0, Math.trunc(p.minNoite));
  const horas = arred(h * (7 * minDia + 8 * minNoite), 420);
  const periculosidade = arred(h * (7 * minDia + 8 * minNoite) * pct, 420 * 100);
  // Os 20% sobre a hora já com a periculosidade (OJ 259).
  let adicional = arred(h * (100 + pct) * 8 * minNoite * ADICIONAL_NOTURNO_PCT, 420 * 100 * 100);
  const hn = p.horaNoiteCentavos === null || p.horaNoiteCentavos === undefined ? null : Math.trunc(p.horaNoiteCentavos);
  if (hn !== null && hn > h) adicional = Math.max(adicional, arred((hn - h) * 8 * minNoite, 420));
  return parcelasSobre(horas, adicional, 0, periculosidade);
}

/**
 * As parcelas sobre as horas e os adicionais (o método da contabilidade da loja, orientação escrita de 15/12/2026): o DSR é
 * 1/6, as férias e o 13º são 1/12 de tudo isso, e o terço é das férias. A multa do desmarcar (fase 7) e a conta do dia
 * (fase 8) passam por aqui — a mesma conta nas duas (V74). `extra` = o acréscimo da hora extra (só na conta do dia).
 */
export function parcelasSobre(horas: number, adicional: number, extra = 0, periculosidade = 0): ParcelasDoTurno {
  const base = horas + periculosidade + adicional + extra;
  const dsr = arred(base, 6);
  const ferias = arred(base + dsr, 12);
  const terco = arred(ferias, 3);
  const decimo = arred(base + dsr, 12);
  return { horas, periculosidade, adicional, dsr, ferias, terco, decimo, bruto: base + dsr + ferias + terco + decimo };
}

/** A base da multa pelas parcelas: a conta inteira ou só as horas e os adicionais. */
export function baseDaMulta(p: ParcelasDoTurno, base: BaseDaMulta = BASE_DA_MULTA): number {
  return base === 'horas_e_adicional' ? p.horas + p.periculosidade + p.adicional : p.bruto;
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
  periculosidadePct?: number | null;
}): ParcelasDoTurno & { minDia: number; minNoite: number; baseDaMulta: number; multa: number } {
  const { dia, noite } = minutosDoTurno(t);
  const p = brutoDoTurno({
    horaDiaCentavos: t.horaDiaCentavos,
    horaNoiteCentavos: t.horaNoiteCentavos,
    periculosidadePct: t.periculosidadePct,
    minDia: dia,
    minNoite: noite,
  });
  const base = baseDaMulta(p);
  return { ...p, minDia: dia, minNoite: noite, baseDaMulta: base, multa: multa(base) };
}

// ── A conta do dia (fase 8; protótipo, aba "Conta do dia", C:105–152) ──

/** O acréscimo da hora extra (CF, art. 7º, XVI; CLT, art. 59 §1º), em % [a base dela: confirmar com a contabilidade]. */
export const HORA_EXTRA_PCT = 50;

export interface ParcelasDoDia extends ParcelasDoTurno {
  /** Só o acréscimo de 50% dos minutos além de 8 h no dia (a hora em si já está em `horas`). */
  extra: number;
}

/**
 * As parcelas da conta do dia, em centavos inteiros. Os minutos são de RELÓGIO, e os extras já estão dentro de `minDia` e
 * `minNoite`: a parcela `extra` é só o acréscimo de 50% deles. A extra da noite incide sobre a hora da noite já com o
 * adicional (TST, SDI-1, OJ 97) — a dos 20% ou a do contrato, a que render mais — e, para quem tem, com a periculosidade.
 */
export function parcelasDoDia(p: {
  horaDiaCentavos: number;
  horaNoiteCentavos?: number | null;
  minDia: number;
  minNoite: number;
  minExtraDia?: number;
  minExtraNoite?: number;
  periculosidadePct?: number | null;
}): ParcelasDoDia {
  const { horas, adicional, periculosidade } = brutoDoTurno(p);
  const h = Math.max(0, Math.trunc(p.horaDiaCentavos));
  const exDia = Math.max(0, Math.trunc(p.minExtraDia ?? 0));
  const exNoite = Math.max(0, Math.trunc(p.minExtraNoite ?? 0));
  // A hora em décimos de milésimo de centavo, já com a periculosidade. A da noite leva também o adicional: o dos 20% sobre ela ou a
  // diferença da hora da noite do contrato, o maior.
  const comPericulosidade = h * (100 + pctInteiro(p.periculosidadePct));
  const diferencaDoContrato = Math.max(0, Math.trunc(p.horaNoiteCentavos ?? 0) - h);
  const daNoite = Math.max((100 + ADICIONAL_NOTURNO_PCT) * comPericulosidade, 100 * comPericulosidade + 10_000 * diferencaDoContrato);
  const extra = arred(HORA_EXTRA_PCT * (700 * comPericulosidade * exDia + 8 * daNoite * exNoite), 420_000_000);
  return { ...parcelasSobre(horas, adicional, extra, periculosidade), extra };
}

/**
 * O que o ponto de hoje pagaria, sem a hora reduzida da noite (C:107): as horas pelo relógio e os 20% sobre o relógio. Só
 * para a frase da caixa "A hora da noite tem 52 min 30 s" — nunca é o que se paga.
 */
export function brutoSemReducao(p: { horaDiaCentavos: number; minDia: number; minNoite: number; periculosidadePct?: number | null }): number {
  const h = Math.max(0, Math.trunc(p.horaDiaCentavos));
  const pct = pctInteiro(p.periculosidadePct);
  const horas = arred(h * (p.minDia + p.minNoite), 60);
  const periculosidade = arred(h * (p.minDia + p.minNoite) * pct, 60 * 100);
  const adicional = arred(h * (100 + pct) * p.minNoite * ADICIONAL_NOTURNO_PCT, 60 * 100 * 100);
  return parcelasSobre(horas, adicional, 0, periculosidade).bruto;
}

/** O custo (o bruto com o FGTS) por hora de relógio, em centavos (C:146, C:150). Sem minutos: zero. */
export function custoPorHora(custoCentavos: number, minutosDeRelogio: number): number {
  return minutosDeRelogio > 0 ? arred(custoCentavos * 60, minutosDeRelogio) : 0;
}

/** Quantas vezes a hora do contrato o custo por hora dá, com uma casa: "1,5". */
export function vezesAHora(custoPorHoraCentavos: number, horaDiaCentavos: number): string {
  if (!(horaDiaCentavos > 0)) return '0';
  const d = arred(custoPorHoraCentavos * 10, horaDiaCentavos);
  return d % 10 ? `${Math.floor(d / 10)},${d % 10}` : String(d / 10);
}
