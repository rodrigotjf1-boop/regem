import { arred, minutosDoTurno } from './conta-do-turno';
import { somarDias } from './data';
import { horaCurta, horasPorExtenso } from '../modules/vaga-clt/conferencia-da-vaga';

// AS HORAS DO TURNO PELAS BATIDAS DO PONTO (frente 3 da contratação, fase 8; protótipo `regem-contratacao-intermitente.html`,
// aba "Conta do dia", C:80–104). Função PURA: recebe as batidas na parede da loja ("AAAA-MM-DDTHH:MM", de uma fonte só — o
// ponto do Regem ou o cartão da Secullum) e o horário convocado, e devolve os minutos de relógio de dia, de noite (22h às 5h) e
// extras. Nada sai por estimativa: batida que falta ou fora de ordem = conta incompleta, com o que falta (nunca vira zero hora).
//
// O turno que passa da meia-noite é UM turno: as batidas se pareiam pela ordem do tempo, e não pelo dia do calendário. O
// relógio da parede serve porque o Brasil não tem horário de verão desde 2019 (a loja de um fuso que tenha erraria uma hora na
// noite da troca — aceito).

/** A tolerância de cada marcação e do dia, em minutos (CLT, art. 58 §1º; TST, Súmula 366) — as mesmas do ponto oficial (PS-8). */
export const TOLERANCIA_POR_MARCACAO_MIN = 5;
export const TOLERANCIA_NO_DIA_MIN = 10;
/** As horas normais do dia (CLT, art. 58): 8 h. */
export const HORAS_NORMAIS_NO_DIA_MIN = 480;
/** Acima disto, o turno com um par só de batidas pede o intervalo (CLT, art. 71). */
const SEM_INTERVALO_ACIMA_DE_MIN = 6 * 60;

export type TipoDaBatidaNaConta = 'entrada' | 'saida_intervalo' | 'volta' | 'saida';

export interface BatidaLocal {
  tipo: TipoDaBatidaNaConta;
  /** 'AAAA-MM-DDTHH:MM', a parede da loja. */
  local: string;
}

export interface TurnoConvocado {
  /** O dia em que o turno começa (AAAA-MM-DD). */
  data: string;
  inicio: string;
  fim: string;
  pausaInicio?: string | null;
  pausaFim?: string | null;
}

export type Falta = { tipo: 'nenhuma' } | { tipo: 'entrada' | 'saida' | 'fora_de_ordem'; dia: string };
export type AvisoDasBatidas = { codigo: 'sem_intervalo' | 'alem_do_convocado' | 'aquem_do_convocado' | 'hora_extra'; minutos: number };

export interface HorasCompletas {
  completa: true;
  marcacoes: BatidaLocal[];
  pares: Array<{ de: string; ate: string }>;
  /** Minutos de relógio, com os extras dentro. */
  minDia: number;
  minNoite: number;
  minExtraDia: number;
  minExtraNoite: number;
  toleranciaAplicada: boolean;
  avisos: AvisoDasBatidas[];
}
export type HorasDasBatidas = { completa: false; falta: Falta; marcacoes: BatidaLocal[] } | HorasCompletas;

const ENTRA = new Set<TipoDaBatidaNaConta>(['entrada', 'volta']);

/** "AAAA-MM-DDTHH:MM" em minutos corridos (a parede, sem fuso). */
function minutoDe(local: string): number {
  return Math.round(Date.parse(`${local.slice(0, 16)}:00Z`) / 60_000);
}

/** Os minutos corridos de volta a "AAAA-MM-DDTHH:MM". */
function localDe(minuto: number): string {
  return new Date(minuto * 60_000).toISOString().slice(0, 16);
}

const ehNoite = (minuto: number): boolean => {
  const m = ((minuto % 1440) + 1440) % 1440;
  return m >= 22 * 60 || m < 5 * 60;
};

/** O começo e o fim do horário convocado na parede da loja (o fim igual ou antes do começo é no dia seguinte). */
export function limitesDoTurno(t: Pick<TurnoConvocado, 'data' | 'inicio' | 'fim'>): { inicio: string; fim: string } {
  const ini = t.inicio.slice(0, 5);
  const fim = t.fim.slice(0, 5);
  return { inicio: `${t.data}T${ini}`, fim: `${fim <= ini ? somarDias(t.data, 1) : t.data}T${fim}` };
}

export function horasDasBatidas(batidas: BatidaLocal[], turno: TurnoConvocado): HorasDasBatidas {
  // A ordem do tempo (o texto ISO ordena certo; o empate no minuto fica na ordem em que veio).
  const marcacoes = [...batidas].sort((a, b) => (a.local < b.local ? -1 : a.local > b.local ? 1 : 0));
  const limites = limitesDoTurno(turno);
  const incompleta = (falta: Falta): HorasDasBatidas => ({ completa: false, falta, marcacoes });

  if (!marcacoes.length) return incompleta({ tipo: 'nenhuma' });
  if (!ENTRA.has(marcacoes[0].tipo)) return incompleta({ tipo: 'entrada', dia: marcacoes[0].local.slice(0, 10) });
  for (let i = 1; i < marcacoes.length; i++)
    if (ENTRA.has(marcacoes[i].tipo) === ENTRA.has(marcacoes[i - 1].tipo))
      return incompleta({ tipo: 'fora_de_ordem', dia: marcacoes[i].local.slice(0, 10) });
  if (ENTRA.has(marcacoes[marcacoes.length - 1].tipo)) return incompleta({ tipo: 'saida', dia: limites.fim.slice(0, 10) });

  const pares: Array<{ de: number; ate: number }> = [];
  for (let i = 0; i < marcacoes.length; i += 2) pares.push({ de: minutoDe(marcacoes[i].local), ate: minutoDe(marcacoes[i + 1].local) });

  // A tolerância: a 1ª entrada e a última saída contra o horário convocado. Até 5 min em cada uma e 10 no dia, vale o horário
  // convocado; passou disso, contam as batidas, inteiras.
  const iniConvocado = minutoDe(limites.inicio);
  const fimConvocado = minutoDe(limites.fim);
  const ultimo = pares[pares.length - 1];
  const difEntrada = Math.abs(pares[0].de - iniConvocado);
  const difSaida = Math.abs(ultimo.ate - fimConvocado);
  const naTolerancia =
    difEntrada <= TOLERANCIA_POR_MARCACAO_MIN && difSaida <= TOLERANCIA_POR_MARCACAO_MIN && difEntrada + difSaida <= TOLERANCIA_NO_DIA_MIN;
  if (naTolerancia) {
    pares[0].de = iniConvocado;
    ultimo.ate = fimConvocado;
  }

  // Minuto a minuto, na ordem do tempo. Em sétimos de minuto, o da noite vale 8 e o de dia, 7 (a hora reduzida também conta
  // para o limite das 8 h): o minuto que passa das 8 h é extra, de dia ou de noite.
  const limite = HORAS_NORMAIS_NO_DIA_MIN * 7;
  let minDia = 0;
  let minNoite = 0;
  let minExtraDia = 0;
  let minExtraNoite = 0;
  let setimos = 0;
  for (const p of pares)
    for (let m = p.de; m < p.ate; m++) {
      const noite = ehNoite(m);
      setimos += noite ? 8 : 7;
      const extra = setimos > limite;
      if (noite) {
        minNoite++;
        if (extra) minExtraNoite++;
      } else {
        minDia++;
        if (extra) minExtraDia++;
      }
    }

  const avisos: AvisoDasBatidas[] = [];
  const pagos = minDia + minNoite;
  const doTurno = minutosDoTurno({ horaInicio: turno.inicio, horaFim: turno.fim, pausaInicio: turno.pausaInicio, pausaFim: turno.pausaFim });
  let convocados = doTurno.dia + doTurno.noite;
  if (pares.length === 1 && pagos > SEM_INTERVALO_ACIMA_DE_MIN) {
    avisos.push({ codigo: 'sem_intervalo', minutos: pagos });
    // O intervalo que não foi marcado já tem o aviso dele: a diferença para o horário se mede do começo ao fim do turno.
    convocados = fimConvocado - iniConvocado;
  }
  if (pagos - convocados > TOLERANCIA_NO_DIA_MIN) avisos.push({ codigo: 'alem_do_convocado', minutos: pagos - convocados });
  else if (convocados - pagos > TOLERANCIA_NO_DIA_MIN) avisos.push({ codigo: 'aquem_do_convocado', minutos: convocados - pagos });
  const extras = minExtraDia + minExtraNoite;
  if (extras > 0) avisos.push({ codigo: 'hora_extra', minutos: extras });

  return {
    completa: true,
    marcacoes,
    pares: pares.map((p) => ({ de: localDe(p.de), ate: localDe(p.ate) })),
    minDia,
    minNoite,
    minExtraDia,
    minExtraNoite,
    toleranciaAplicada: naTolerancia && difEntrada + difSaida > 0,
    avisos,
  };
}

/** Uma lista na frase: "a", "a e b", "a, b e c". */
function listaNaFrase(xs: string[]): string {
  return xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} e ${xs[xs.length - 1]}`;
}

/** As faixas de dia e de noite dos pares (cortadas às 22h e às 5h): "19h às 21h". */
function faixas(pares: Array<{ de: string; ate: string }>, noite: boolean): string[] {
  const out: string[] = [];
  for (const p of pares) {
    const fim = minutoDe(p.ate);
    let de: number | null = null;
    for (let m = minutoDe(p.de); m <= fim; m++) {
      const dentro = m < fim && ehNoite(m) === noite;
      if (dentro && de === null) de = m;
      if (!dentro && de !== null) {
        out.push(`${horaCurta(localDe(de).slice(11))} às ${horaCurta(localDe(m).slice(11))}`);
        de = null;
      }
    }
  }
  return out;
}

/**
 * O resumo das horas (C:100–101): "8 h trabalhadas: das 10h às 14h e das 15h às 19h." e, com a noite, "7 h de relógio: 2 h de
 * dia (19h às 21h) e 5 h de noite (22h às 3h). O intervalo das 21h às 22h fica a confirmar com a contabilidade."
 */
export function resumoDasHoras(r: Pick<HorasCompletas, 'pares' | 'minDia' | 'minNoite'>): string {
  const par = (p: { de: string; ate: string }) => `das ${horaCurta(p.de.slice(11))} às ${horaCurta(p.ate.slice(11))}`;
  const total = horasPorExtenso((r.minDia + r.minNoite) / 60);
  if (!r.minNoite) return `${total} trabalhadas: ${listaNaFrase(r.pares.map(par))}.`;
  const partes: string[] = [];
  if (r.minDia) partes.push(`${horasPorExtenso(r.minDia / 60)} de dia (${listaNaFrase(faixas(r.pares, false))})`);
  partes.push(`${horasPorExtenso(r.minNoite / 60)} de noite (${listaNaFrase(faixas(r.pares, true))})`);
  const intervalos = r.pares.slice(1).map((p, i) => par({ de: r.pares[i].ate, ate: p.de }));
  const doIntervalo = !intervalos.length
    ? ''
    : intervalos.length === 1
      ? ` O intervalo ${intervalos[0]} fica a confirmar com a contabilidade.`
      : ` Os intervalos ${listaNaFrase(intervalos)} ficam a confirmar com a contabilidade.`;
  return `${total} de relógio: ${listaNaFrase(partes)}.${doIntervalo}`;
}

/** "10:00" → "10h00"; "03:00" → "3h00" (a marcação como a gaveta mostra, C:88–95). */
export function horaDaBatida(hhmm: string): string {
  return `${Number(hhmm.slice(0, 2))}h${hhmm.slice(3, 5)}`;
}

/** O tempo PAGO (a hora da noite com 52 min 30 s), por extenso, sem as partes zeradas: "7 h 42 min 51 s", "8 h". */
export function duracaoPaga(minDia: number, minNoite: number): string {
  const total = Math.floor(((7 * minDia + 8 * minNoite) * 60) / 7);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const partes = [h ? `${h} h` : '', m ? `${m} min` : '', s ? `${s} s` : ''].filter(Boolean);
  return partes.join(' ') || '0 min';
}

/** Os minutos da noite pagos pela hora reduzida (8/7 do relógio), arredondados ao minuto. */
export function minutosReduzidos(minNoite: number): number {
  return arred(minNoite * 8, 7);
}
