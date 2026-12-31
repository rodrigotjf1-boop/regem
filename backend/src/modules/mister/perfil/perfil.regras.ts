import type { NivelDoMister } from '../mister-agente.regras';
import { areasDe, ehArea, type Area } from '../mister-areas';
import { textoDaMemoria } from '../mister-memoria';
import { porQueNaoCabe, RECUSAS, semAcento, type MotivoDaRecusa } from './perfil.recusas';

// "O QUE ELE APRENDEU DE MIM" (fase PV2b; protótipo `mockups/regem-mister-para-voce.html`, CP-8): as regras puras do perfil. Uma linha diz como
// UMA pessoa quer ser atendida num assunto. Só ela lê e muda. A linha não autoriza nada, não muda permissão e não cala aviso.

export const JEITO_DE_FALAR = 'Jeito de falar';
export type Assunto = Area | typeof JEITO_DE_FALAR;
export const assuntosDe = (nivel: NivelDoMister): Assunto[] => [...areasDe(nivel), JEITO_DE_FALAR];
export const ehAssunto = (v: unknown): v is Assunto => v === JEITO_DE_FALAR || ehArea(v);

export const SOBRES = ['hora', 'quantidade', 'limite', 'jeito', 'quem_decide'] as const;
export type Sobre = (typeof SOBRES)[number];
export const ehSobre = (v: unknown): v is Sobre => (SOBRES as readonly unknown[]).includes(v);
/** Como a tela e a conversa chamam cada um. */
export const NOME_DO_SOBRE: Record<Sobre, string> = {
  hora: 'A hora', quantidade: 'A quantidade de mensagens', limite: 'Um limite em reais', jeito: 'O jeito de falar', quem_decide: 'Quem decide',
};

export type Origem = 'disse' | 'percebi';
export type SituacaoDaLinha = 'proposta' | 'ativa' | 'trocada' | 'apagada' | 'recusada';

/** Letras de uma linha, e linhas vivas por pessoa: cabe na conversa sem pesar. */
export const ORDEM_MAX = 160;
export const VIVAS_MAX = 24;
export const CHEIO = `Você já tem ${VIVAS_MAX} linhas. Apague ou mude uma antes de dizer outra.`;
/** O que ele percebeu some sozinho; o que a pessoa disse é perguntado de novo. */
export const DIAS_DO_PERCEBI = 90;
export const DIAS_DO_DISSE = 180;
/** A recusada ("Não é") não volta neste tempo. */
export const DIAS_DA_RECUSADA = 90;
export const LIMITE_MAX_CENTAVOS = 100_000_000;

export interface LinhaConferida {
  assunto: Assunto;
  sobre: Sobre;
  ordem: string;
  limiteCentavos: number | null;
}
export type Conferida = LinhaConferida | { erro: string; motivo: MotivoDaRecusa };

// ───────────────────────── o valor em reais ─────────────────────────

const UNIDADES: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16,
  dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100, cento: 100, duzentos: 200, trezentos: 300,
  quatrocentos: 400, quinhentos: 500, seiscentos: 600, setecentos: 700, oitocentos: 800, novecentos: 900,
};
const NUMERAL = `(?:${Object.keys(UNIDADES).sort((a, b) => b.length - a.length).join('|')}|mil)`;
const MOEDA = '(?:reais|real|contos?|pilas?)';
const DIGITOS = String.raw`(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?`;
const COM_CIFRAO = new RegExp(String.raw`r\$\s*${DIGITOS}(?:\s*(mil)\b)?(?:\s*${MOEDA}\b)?`, 'g');
const COM_A_MOEDA = new RegExp(String.raw`(?<![\d.,])${DIGITOS}\s*(mil\s*)?${MOEDA}\b`, 'g');
/** "Acima de 2 mil", sem dizer reais: só com o jeito de quem fala de limite. */
const SO_MIL = new RegExp(String.raw`(?<=\b(?:acima de|mais de|menos de|abaixo de|passar de|passe de|passou de|ate|a partir de|limite de)\s)${DIGITOS}\s*(mil)\b(?!\s+(?!e\b)[a-z])`, 'g');
const POR_EXTENSO = new RegExp(String.raw`\b(${NUMERAL}(?:\s+(?:e\s+)?${NUMERAL})*)\s+${MOEDA}\b`, 'g');

function porExtenso(t: string): number {
  let [total, parte] = [0, 0];
  for (const p of t.split(/\s+/)) {
    if (p === 'e') continue;
    if (p === 'mil') [total, parte] = [total + (parte || 1) * 1000, 0];
    else parte += UNIDADES[p] ?? 0;
  }
  return (total + parte) * 100;
}
/** "1,5 mil": a vírgula é do milhar. "1.000,00": a dos centavos. */
const emCentavos = (inteiro: string, resto: string | undefined, mil: string | undefined): number => {
  const reais = Number(inteiro.replace(/\./g, ''));
  return mil ? reais * 100_000 + Number((resto ?? '').padEnd(3, '0')) * 100 : reais * 100 + Number((resto ?? '').padEnd(2, '0'));
};
// As letras acentuadas viram as sem acento uma a uma: a posição do que se acha aqui é a mesma da frase.
const letraPorLetra = (frase: string): string => [...frase.normalize('NFC')].map((c) => semAcento(c).slice(0, 1) || ' ').join('');

/** Os valores em reais da frase, em centavos, e a frase sem eles. A conta é toda em inteiros. */
export function lerValores(frase: string): { centavos: number[]; semQuantia: string } {
  const t = letraPorLetra(frase);
  const achados: { de: number; ate: number; centavos: number }[] = [];
  const por = (de: number, inteiro: string, resto: string | undefined, mil: string | undefined, ate: number) => {
    if (!achados.some((a) => de < a.ate && ate > a.de)) achados.push({ de, ate, centavos: emCentavos(inteiro, resto, mil) });
  };
  for (const regra of [COM_CIFRAO, COM_A_MOEDA, SO_MIL]) for (const m of t.matchAll(regra)) por(m.index, m[1], m[2], m[3], m.index + m[0].length);
  for (const m of t.matchAll(POR_EXTENSO)) if (!achados.some((a) => m.index < a.ate && m.index + m[0].length > a.de)) achados.push({ de: m.index, ate: m.index + m[0].length, centavos: porExtenso(m[1]) });
  achados.sort((a, b) => a.de - b.de);
  let [semQuantia, fim] = ['', 0];
  for (const a of achados) [semQuantia, fim] = [`${semQuantia}${frase.normalize('NFC').slice(fim, a.de)} `, a.ate];
  return { centavos: achados.map((a) => a.centavos), semQuantia: textoDaMemoria(semQuantia + frase.normalize('NFC').slice(fim)) };
}
export const emReais = (centavos: number): string => `R$ ${(centavos / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const NUMERO_SOLTO = new RegExp(String.raw`(?<![\d.,:])${DIGITOS}(?:\s*(mil)\b)?`, 'g');
const EXTENSO_SOLTO = new RegExp(String.raw`\b(${NUMERAL}(?:\s+(?:e\s+)?${NUMERAL})*)\b`, 'g');
/** O limite saiu da boca da pessoa? Aqui vale o número sem a palavra reais ("acima de mil", "uns 300"): é conferência, e não leitura. */
export function valorDito(centavos: number, falas: readonly string[]): boolean {
  return falas.some((f) => {
    const t = letraPorLetra(f);
    return [...t.matchAll(NUMERO_SOLTO)].some((m) => emCentavos(m[1], m[2], m[3]) === centavos) || [...t.matchAll(EXTENSO_SOLTO)].some((m) => porExtenso(m[1]) === centavos);
  });
}
/** O limite que veio num campo à parte entra na frase quando ela não o traz. Zero e vazio são "não disse". */
export function ordemComLimite(ordem: unknown, limite: unknown): unknown {
  const centavos = Math.round(Number(limite) * 100);
  if (typeof ordem !== 'string' || !Number.isSafeInteger(centavos) || centavos <= 0 || lerValores(ordem).centavos.includes(centavos)) return ordem;
  return `${textoDaMemoria(ordem).replace(/[.;,\s]+$/, '')} (${emReais(centavos)})`;
}

// ───────────────────────── a linha ─────────────────────────

const HORA = /\b(?:\d{1,2} ?(?:h|horas?)\b|\d{1,2}:\d{2}|(?:as|das|ate as?) \d{1,2}\b|de manha|a tarde|a noite|de noite|de madrugada|cedo|segundas?|tercas?|quartas?|quintas?|sextas?|sabados?|domingos?|fim de semana|na hora do|horario)\b/;
const QUANTIDADE = /\b(?:junt\w+|(?:uma|duas|tres|\d+) (?:mensage(?:m|ns)|avisos?|vez(?:es)?)|(?:uma|numa) (?:so )?(?:mensagem|vez)|por (?:dia|semana)|menos (?:avisos?|mensage(?:m|ns))|mais (?:avisos?|mensage(?:m|ns))|tudo de uma vez|resumid\w+ da semana)\b/;
/** Sobre o que a frase fala, quando ninguém disse. */
export function sobreDaFrase(frase: string, temValor: boolean): Sobre {
  const t = semAcento(frase);
  if (/\bquem (?:decide|manda|cuida|resolve|responde|ve|olha|aprova|escolhe)\b/.test(t)) return 'quem_decide';
  if (temValor) return 'limite';
  if (HORA.test(t)) return 'hora';
  return QUANTIDADE.test(t) ? 'quantidade' : 'jeito';
}

/**
 * Confere uma linha antes de gravar. A tela e a conversa passam por aqui, com a mesma frase de recusa. `assunto` vazio: a frase vale para o jeito de
 * falar em geral. `sobre` vazio: sai da frase.
 */
export function conferirLinha(v: { assunto?: unknown; sobre?: unknown; ordem?: unknown }, nivel: NivelDoMister): Conferida {
  const nao = (motivo: Exclude<MotivoDaRecusa, 'dado'>) => ({ motivo, erro: RECUSAS[motivo] });
  const assunto = v.assunto === undefined || v.assunto === null || v.assunto === '' ? JEITO_DE_FALAR : v.assunto;
  if (!ehAssunto(assunto) || !assuntosDe(nivel).includes(assunto)) return nao('assunto');
  if (typeof v.ordem !== 'string') return nao('vazio');
  const ordem = textoDaMemoria(v.ordem.normalize('NFC'));
  if (!/[\p{L}\d]/u.test(ordem)) return nao('vazio');
  if (ordem.length > ORDEM_MAX) return nao('longo');
  const { centavos, semQuantia } = lerValores(ordem);
  const naoCabe = porQueNaoCabe(ordem, semQuantia, assunto === JEITO_DE_FALAR);
  if (naoCabe) return naoCabe;
  if (new Set(centavos).size > 1) return nao('doisvalores');
  const limiteCentavos = centavos[0] ?? null;
  if (limiteCentavos !== null && (limiteCentavos < 100 || limiteCentavos > LIMITE_MAX_CENTAVOS)) return nao('valoralto');
  const sobre = ehSobre(v.sobre) ? v.sobre : sobreDaFrase(ordem, limiteCentavos !== null);
  if (sobre === 'limite' && limiteCentavos === null) return nao('semvalor');
  return { assunto, sobre, ordem, limiteCentavos };
}

/** Uma linha viva no contexto da conversa. O limite vai junto, em reais. */
export interface LinhaDoPerfil extends LinhaConferida {
  id: string;
  origem: Origem;
  desde: string;
}
/** "Marketing: perguntar do plano no domingo, depois das 21h." O que ele percebeu e ninguém confirmou nunca chega aqui. */
export const linhaNaConversa = (l: Pick<LinhaDoPerfil, 'assunto' | 'ordem'>): string => `${l.assunto}: ${textoDaMemoria(l.ordem)}`;
/** As linhas no bloco "Esta conversa". Sem nenhuma, nada. */
export const linhasDoPerfil = (ativas: ReadonlyArray<Pick<LinhaDoPerfil, 'assunto' | 'ordem'>>, nome: string): string[] =>
  ativas.length
    ? [
        `- Como ${textoDaMemoria(nome).slice(0, 80)} quer que você atenda, assunto por assunto (a própria pessoa disse; é preferência: não autoriza nada, não muda permissão nem cala aviso) [${ativas.length} de ${VIVAS_MAX}]:`,
        ...ativas.map((l) => `  • ${linhaNaConversa(l)}`),
      ]
    : [];
