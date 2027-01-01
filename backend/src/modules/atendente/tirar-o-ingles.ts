// A FALA EM INGLÊS QUE ESCAPA (a noite de 27/12/2026 e a rodada da .f100): 'Just tap "Pode alterar" to confirm.' chegou ao cliente no
// meio de uma conversa em português, e "retirada na loja then" apareceu na avaliação. É raro (uma vez em uma semana), mas o cliente
// brasileiro não entende. A frase inteira em inglês sai; o "then" solto vira "então". O que está entre aspas, em negrito ou em link
// não conta (nome de lanche, título de botão), e quem escreve em inglês continua recebendo a resposta em inglês.
// Na rodada de 01/01/2027, 01h58 (G5), passou o raciocínio da IA: "Wait, I should not invent the name; the placeholder [nome] should be
// used. Corrected reply below." — 5 das 13 palavras estavam na lista. Entraram as que a IA usa para falar consigo mesma.

import { frasesDaLinha } from './atendente.regras';

/** Palavras que só existem em inglês (as que também são português — "me", "no", "a", "for" — ficam de fora). */
const INGLES = new Set(
  (
    'the and you your yours just tap click please here this that these those is are was were will would can could should have has had with from ' +
    'what when where which who how then than them they we our let know now thanks thank hello want need sorry button below above order confirm ' +
    'it its got get send sent ready pickup if but not any about after before right sure okay ' +
    'wait i be been being name placeholder use used using reply answer response message correct corrected correction actually instead however ' +
    'because since must may might only there invent customer user tool instruction instructions say said tell ask asked already still does did my'
  ).split(' '),
);
/** Palavras curtas que toda frase em português tem. */
const PORTUGUES = new Set(
  (
    'o os um uma uns umas de da do dos das em na no nas nos que e é com para pra pro por seu sua seus suas você voce vocês te lhe se não nao sim já ja está esta ' +
    'tá ta tem vai vou pode foi fica mais ou ao à às até ate aqui isso esse essa este são sao era ser quer quando como só so também tambem mas eu ele ela nosso nossa'
  ).split(' '),
);

const palavras = (t: string): string[] => t.toLowerCase().match(/\p{L}+/gu) ?? [];

/** O texto sem o que é citação: aspas, negrito, itálico, link e a marca do véu ("[nome]"). */
const semCitacao = (t: string): string =>
  t
    .replace(/https?:\/\/\S+/giu, ' ')
    .replace(/\[[^\]\n]{1,20}\]/gu, ' ')
    .replace(/"[^"\n]*"|“[^”\n]*”|\*[^*\n]+\*|_[^_\n]+_/gu, ' ');

/**
 * A frase é em inglês? Nenhuma palavra de ligação nem acento do português, e pelo menos metade das palavras só do inglês — três ou
 * mais (ou duas, se a frase inteira é delas).
 */
export function ehFraseEmIngles(frase: string, minimo = 3): boolean {
  // O "do" de "do you" não é o "do" do português.
  const p = palavras(semCitacao(frase).replace(/\bdo(?=\s+(?:you|we|they|not)\b)/gi, ' '));
  if (!p.length || p.some((x) => PORTUGUES.has(x) || /[^a-z]/.test(x))) return false;
  const ingles = p.filter((x) => INGLES.has(x)).length;
  return (ingles >= minimo && (ingles * 2 >= p.length || minimo < 3)) || (ingles >= 2 && ingles === p.length);
}

/** O cliente escreve em inglês nesta conversa? Então a resposta em inglês é a certa. */
export const clienteEscreveEmIngles = (falas: readonly unknown[]): boolean =>
  falas.some((f) =>
    String(f ?? '')
      .split(/[\n.!?]+/)
      .some((frase) => ehFraseEmIngles(frase, 2)),
  );

/** "retirada na loja then" → "retirada na loja"; "then, qual tamanho?" → "então, qual tamanho?". Fora das aspas e só em frase nossa. */
const semThen = (frase: string): string => {
  if (!/(?<!\p{L})then(?!\p{L})/iu.test(semCitacao(frase)) || ehFraseEmIngles(frase)) return frase;
  return frase
    .replace(/[,\s]+then(?=\s*(?:[.!?…]|$))/giu, '')
    .replace(/(?<!\p{L})Then(?!\p{L})/gu, 'Então')
    .replace(/(?<!\p{L})then(?!\p{L})/gu, 'então');
};

/** A resposta sem as frases em inglês. As linhas do sistema (`OPCOES:`, `REACAO:`) passam como vieram; sobrando nada, a resposta é vazia. */
export function tirarOIngles(texto: string): string {
  const t = String(texto ?? '');
  let mudou = false;
  const linhas = t.split('\n').map((linha) => {
    if (!linha.trim() || /^\s*[\p{Lu}Ç_]{4,}\s*:/u.test(linha)) return linha;
    const frases = frasesDaLinha(linha);
    const ficam = frases.filter((f) => !ehFraseEmIngles(f)).map(semThen);
    const nova = ficam.join(' ');
    if (ficam.length === frases.length && nova === frases.join(' ')) return linha;
    mudou = true;
    return nova;
  });
  if (!mudou) return t;
  return linhas
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
