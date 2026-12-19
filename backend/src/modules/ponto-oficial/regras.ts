import { instanteDoRelogio } from '../../common/relogio-no-fuso';
import { somarDias } from '../../common/data';
import type { TipoDoRelogio as TipoDoRelogioOuNulo } from '../../common/ponto-oficial-leitura';
import { COLUNAS_DO_CARTAO, type CelulaDoCartao } from './secullum-cliente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS REGRAS PURAS DO PONTO OFICIAL (fase P1, mig 588): o cartão tratado → a sequência de batidas com o instante no fuso da loja,
// a situação do cartão, as horas do dia pelo cálculo da Secullum e a prévia do dia com a tolerância da CLT (PS-8). Sem banco e
// sem rede (testadas à parte em `regras.spec.ts`).

export type TipoDaBatida = 'entrada' | 'saida_intervalo' | 'volta' | 'saida';
export type SituacaoDoCartao = 'lido' | 'incompleto' | 'sem_batida' | 'nao_lido';
/** O tipo do relógio de uma loja ligada (sem o nulo do contrato em `common/ponto-oficial-leitura.ts`). */
export type TipoDoRelogio = NonNullable<TipoDoRelogioOuNulo>;
export const TIPOS_DE_RELOGIO: readonly TipoDoRelogio[] = ['rep_c_1510', 'rep_c_671', 'rep_p', 'rep_a'];

export interface BatidaDoCartao {
  tipo: TipoDaBatida;
  /** ISO 8601 com o deslocamento do fuso da loja: "2026-12-19T08:00:00-03:00". */
  instante: string;
}
export interface HorasDoDia {
  normais: number;
  noturnas: number;
  extras: number;
}

/** "08:48" → 528; "-01:30" → -90; "100:05" → 6005; o resto → nulo. */
export function minutosDe(hhmm: unknown): number | null {
  const m = /^\s*(-)?(\d{1,4}):(\d{2})\s*$/.exec(String(hhmm ?? ''));
  if (!m || Number(m[3]) > 59) return null;
  const v = Number(m[2]) * 60 + Number(m[3]);
  return m[1] ? -v : v;
}

/** O instante em ISO 8601 com o deslocamento do fuso (a parede da loja + "-03:00"). */
export function isoNoFuso(d: Date, fuso: string): string {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: fuso,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const p: Record<string, string> = {};
  for (const x of f.formatToParts(d)) if (x.type !== 'literal') p[x.type] = x.value;
  const hora = p.hour === '24' ? '00' : p.hour;
  const comoUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(hora), Number(p.minute), Number(p.second));
  const desloc = Math.round((comoUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
  const a = Math.abs(desloc);
  const dois = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${p.month}-${p.day}T${hora}:${p.minute}:${p.second}${desloc >= 0 ? '+' : '-'}${dois(Math.floor(a / 60))}:${dois(a % 60)}`;
}

/** As células na ordem do cartão (Entrada1, Saida1, …, Entrada5, Saida5). */
function naOrdem(horas: CelulaDoCartao[]): CelulaDoCartao[] {
  const pos = (c: string) => {
    const i = COLUNAS_DO_CARTAO.findIndex((x) => x.toLowerCase() === c.toLowerCase());
    return i < 0 ? 99 : i;
  };
  return [...horas].filter((h) => pos(h.campo) < 99).sort((a, b) => pos(a.campo) - pos(b.campo));
}

/**
 * O cartão tratado → a sequência de batidas do turno. A 1ª entrada é a "entrada"; as outras, "volta"; a saída com uma entrada
 * depois é a "saida_intervalo"; a última, a "saida". A hora menor que a anterior passou da meia-noite: o dia seguinte (o cartão
 * da Secullum fica no dia do TURNO — a saída das 02:00 está na linha do dia em que o turno começou [confirmar com a 1ª leitura
 * real; a Secullum tem o "TrocaDia" para mover a batida]). O instante sai no fuso da loja.
 */
export function batidasDoCartao(horas: CelulaDoCartao[], dataDoTurno: string, fuso: string): BatidaDoCartao[] {
  const celulas = naOrdem(horas);
  const ehEntrada = (c: CelulaDoCartao) => /^entrada/i.test(c.campo);
  const ultimaEntrada = celulas.map(ehEntrada).lastIndexOf(true);
  const primeiraEntrada = celulas.findIndex(ehEntrada);
  const out: BatidaDoCartao[] = [];
  let dia = dataDoTurno;
  let anterior: number | null = null;
  celulas.forEach((c, i) => {
    const min = minutosDe(c.hora);
    if (min === null) return;
    if (anterior !== null && min < anterior) dia = somarDias(dia, 1);
    anterior = min;
    const tipo: TipoDaBatida = ehEntrada(c) ? (i === primeiraEntrada ? 'entrada' : 'volta') : i < ultimaEntrada ? 'saida_intervalo' : 'saida';
    const instante = instanteDoRelogio(`${dia}T${c.hora}`, fuso);
    if (instante) out.push({ tipo, instante: isoNoFuso(instante, fuso) });
  });
  return out;
}

/** Lido (com a saída final), incompleto (a última batida é uma entrada) ou sem batida (o cartão sem hora nenhuma). */
export function situacaoDasHoras(horas: CelulaDoCartao[]): Exclude<SituacaoDoCartao, 'nao_lido'> {
  const celulas = naOrdem(horas).filter((c) => minutosDe(c.hora) !== null);
  if (!celulas.length) return 'sem_batida';
  return /^entrada/i.test(celulas[celulas.length - 1].campo) ? 'incompleto' : 'lido';
}

const semAcento = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%]/g, '');

/** Qual das três somas a coluna do cálculo alimenta (pelo nome que a Secullum mostra; as colunas são as que a loja configurou). */
export function grupoDaColuna(nome: string): keyof HorasDoDia | null {
  const n = semAcento(nome);
  if (!n) return null;
  if (n.startsWith('ex')) return 'extras'; // "Ex50%", "Ex100%", "ExNot", "Extras"
  if (n === 'normais' || n === 'normal' || n === 'hnormais' || n === 'horasnormais') return 'normais';
  if (n.startsWith('not') || n.startsWith('adicnot') || n === 'adnot' || n === 'hnot') return 'noturnas'; // "Not.", "Noturnas"
  return null;
}

/**
 * A frase da credencial guardada que não abre com a chave da DMS (a chave de segredos mudou): não foi a Secullum que recusou, então
 * não culpa a senha — o que fazer é o mesmo (religar). A tela (`situacao`) e o aviso do Mister usam esta mesma frase; o console
 * mostra a causa real (`credencial_nao_abre`).
 */
export const FRASE_O_PONTO_PAROU_SEM_CULPAR_A_SENHA =
  'O ponto parou de chegar da Secullum. Para voltar, religue informando de novo a senha do usuário da Secullum.';

/** As outras colunas do cálculo que a loja pode ter configurado na Secullum ("Trab.", "Atras.", "Faltas" — o nome muda). */
export type OutraColuna = 'trabalhadas' | 'atrasos' | 'faltas';

export function outraColuna(nome: string): OutraColuna | null {
  const n = semAcento(nome);
  if (!n) return null;
  if (n.startsWith('trab') || n === 'htrab' || n === 'horastrabalhadas' || n === 'htrabalhadas') return 'trabalhadas';
  if (n.startsWith('atras')) return 'atrasos';
  if (n.startsWith('falta')) return 'faltas';
  return null;
}

/** A soma (minutos) de uma das outras colunas; nulo quando a coluna não está no cálculo da loja (nunca zero inventado). */
export function somarOutraColuna(colunas: string[], valores: string[], qual: OutraColuna): number | null {
  let achou = false;
  let total = 0;
  colunas.forEach((c, i) => {
    if (outraColuna(c) !== qual) return;
    achou = true;
    const m = minutosDe(valores[i]);
    if (m !== null) total += m;
  });
  return achou ? total : null;
}

/** As horas do dia (minutos inteiros) pela linha do cálculo da Secullum; nulo se o dia não está no cálculo. */
export function horasDoDia(colunas: string[], linhas: Array<{ data: string; valores: string[] }>, data: string): HorasDoDia | null {
  const linha = linhas.find((l) => l.data === data);
  if (!linha) return null;
  return somarPorGrupo(colunas, linha.valores);
}

/** A soma das colunas de cada grupo (os totais do mês ou uma linha do dia). */
export function somarPorGrupo(colunas: string[], valores: string[]): HorasDoDia {
  const h: HorasDoDia = { normais: 0, noturnas: 0, extras: 0 };
  colunas.forEach((c, i) => {
    const g = grupoDaColuna(c);
    const m = g ? minutosDe(valores[i]) : null;
    if (g && m !== null) h[g] += m;
  });
  return h;
}

/** O 1º dia do mês do dia (a competência). */
export function competenciaDe(dia: string): string {
  return `${dia.slice(0, 7)}-01`;
}

/** O último dia do mês da competência. */
export function fimDoMes(competencia: string): string {
  const [a, m] = competencia.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${competencia.slice(0, 7)}-${String(ultimo).padStart(2, '0')}`;
}

/** É um dia AAAA-MM-DD que existe? */
export function ehDia(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

export const TOLERANCIA_POR_MARCACAO_MIN = 5;
export const TOLERANCIA_NO_DIA_MIN = 10;

export interface PreviaDoDia {
  atrasoMin: number;
  saidaAntesMin: number;
  extraMin: number;
}

/**
 * A prévia do dia (PS-8): a entrada contra o início da escala e a saída final contra o fim. A diferença de até 5 minutos em
 * cada marcação, com até 10 no dia, não conta (CLT, art. 58, § 1º); passou disso, conta inteira (TST, Súmula 366). A entrada
 * antes do horário não vira extra na prévia (a regra do mês é a da Secullum). O turno que vira a noite soma 24 h ao fim e às
 * batidas depois da meia-noite. `batidas` em "HH:mm", na ordem do dia; sem escala ou sem batida, nulo.
 */
export function previaDoDia(batidas: string[], escala: { inicio: string; fim: string } | null): PreviaDoDia | null {
  if (!escala || !batidas.length) return null;
  const ini = minutosDe(escala.inicio.slice(0, 5));
  let fim = minutosDe(escala.fim.slice(0, 5));
  if (ini === null || fim === null) return null;
  if (fim <= ini) fim += 24 * 60;
  const ajustar = (m: number) => (m < ini - 6 * 60 ? m + 24 * 60 : m);
  const entrada = ajustar(minutosDe(batidas[0]) ?? ini);
  const saida = batidas.length % 2 === 0 ? ajustar(minutosDe(batidas[batidas.length - 1]) ?? fim) : null;
  const difEntrada = entrada - ini;
  const difSaida = saida === null ? 0 : saida - fim;
  const variacoes = [Math.abs(difEntrada), Math.abs(difSaida)];
  if (variacoes.every((v) => v <= TOLERANCIA_POR_MARCACAO_MIN) && variacoes[0] + variacoes[1] <= TOLERANCIA_NO_DIA_MIN)
    return { atrasoMin: 0, saidaAntesMin: 0, extraMin: 0 };
  return { atrasoMin: Math.max(0, difEntrada), saidaAntesMin: Math.max(0, -difSaida), extraMin: Math.max(0, difSaida) };
}
