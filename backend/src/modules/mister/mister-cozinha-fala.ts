import type { DestinoDaComida } from '../cozinha/cozinha-textos';
import { chao } from './mister-cozinha-recusas';
import { falaDaPessoa, fotosDaPessoa, veioEncaminhada } from './mister-midia.regras';

// O QUE A PESSOA DISSE SOBRE A COZINHA (fase S5) — regras puras. A IA lê a conversa e propõe; isto confere, na hora de gravar, que o número, o
// destino da comida e o nome saíram MESMO da pessoa. Serve de prova do que a IA propôs, nunca de leitura no lugar dela.

// ─── Os graus ────────────────────────────────────────────────────────────────

const UNIDADES: Record<string, number> = { zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9 };
const DE_DEZ_A_DEZENOVE: Record<string, number> = {
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
};
const DEZENAS: Record<string, number> = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90 };
const alt = (o: Record<string, number>): string => Object.keys(o).join('|');
const U = `(?:${alt(UNIDADES)})`;
const D = `(?:${alt(DE_DEZ_A_DEZENOVE)})`;
const Z = `(?:${alt(DEZENAS)})`;
/** O inteiro: "vinte e dois", "dezoito", "cento e cinco". A casa ("vírgula quatro", "e meio") se lê depois, igual para a palavra e o algarismo. */
const POR_EXTENSO = new RegExp(`\\b(?:(cem|cento)(?: e (?=${Z}|${D}|${U}))?)?(?:(${Z})(?: e (${U}))?|(${D})|(${U}))?\\b`, 'g');
/** "Um" e "uma" são artigo ("uma geladeira"). O "um" é número antes de "grau", da vírgula e do "e meio". */
const UM_NUMERO = new RegExp(`^ (?:graus?|virgula|ponto|e (?:mei[oa]|\\d|${U}))\\b`);

/** Os números escritos por extenso viram algarismos: o áudio chega dos dois jeitos, e às vezes misturados ("3 vírgula oito"). */
function comAlgarismos(t: string): string {
  return t.replace(POR_EXTENSO, (tudo, cem, dezena, unidadeDaDezena, deDez, unidade, onde) => {
    if (!cem && !dezena && !deDez && !unidade) return tudo;
    if (!cem && UNIDADES[unidade] === 1 && !(unidade === 'um' && UM_NUMERO.test(t.slice(onde + tudo.length)))) return tudo;
    return String((cem ? 100 : 0) + (dezena ? DEZENAS[dezena] : 0) + (unidadeDaDezena ? UNIDADES[unidadeDaDezena] : 0) + (deDez ? DE_DEZ_A_DEZENOVE[deDez] : 0) + (unidade ? UNIDADES[unidade] : 0));
  });
}

/** O que se conta e o que se marca no relógio não é grau. */
const NAO_E_GRAU =
  /^\s*(?:h\b|hs\b|hrs?\b|horas?|min\b|minutos?|segundos?|dias?|semanas?|mes\b|meses|vez\b|vezes|geladeiras?|freezers?|balc|camaras?|portas?|prateleiras?|equipamentos?|pessoas?|medidas?|potes?|caixas?|pacotes?|sacos?|quilos?|kg|gramas?|litros?|unidades?|decimos?|lanches?|pedidos?|clientes?|reais|%)/;
const HORA_OU_DATA = [
  /\b\d{1,2}\s*(?::|h)\s*\d{2}\b/g,
  // "Às dez", "às 10 e meia", "às 10 e 15"; "as 3,8" continua sendo um número.
  /\b(?:as|umas|pelas|das|nas)\s+\d{1,2}(?: e (?:mei[oa]|\d{1,2}))?\b(?!\s*(?:graus?|°|º|[.,]\s?\d))/g,
  /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g,
  /\bdia\s+\d{1,2}\b/g,
];

const G = '(?:\\s?(?:graus?|°|º)(?:\\s?c\\b)?)?';
/** A casa que não deixa dúvida: "3,8", "3 vírgula 8", "4 graus e 2 décimos". */
const CASA: readonly RegExp[] = [/^\s?[.,]\s?(\d{1,2})(?!\d|[.,]\d)/, /^ (?:virgula|ponto) (\d{1,2})(?!\d)/, new RegExp(`^${G} e (\\d) decimos?\\b`)];
/** "3 e meio", "3 graus e meio". */
const E_MEIO = new RegExp(`^${G} e mei[oa]\\b`);
/** "3 e 8", "cinco graus e dois": pode ser 3,8, e podem ser duas medidas. */
const E_OITO = new RegExp(`^${G} e (\\d)(?!\\d|\\s?[.,:/h]\\s?\\d| (?:virgula|ponto) \\d|${G} e (?:mei[oa]|\\d)\\b)`);
const NEGATIVO = new RegExp(`^${G} negativos?\\b`);

/**
 * Os graus ditos num texto, com o sinal quando ele foi dito: "−18,4", "menos 18", "3 graus e meio", "3.8 °C". O que tem duas leituras volta
 * com as duas ("3 e 8": 3,8 e também 3 e 8). Isto só prova que o número saiu da pessoa: quem escolhe a leitura é a IA, e a pessoa confere na
 * mensagem antes do toque.
 */
export function grausDitos(texto: unknown): number[] {
  let t = comAlgarismos(chao(texto)).replace(/\babaixo de 0\b/g, 'negativo').replace(/\bmeio grau\b/g, '0,5 grau');
  for (const r of HORA_OU_DATA) t = t.replace(r, ' ; ');
  const achados: number[] = [];
  const numero = /(?<![\d.,$]|\$ )(-\s?|menos\s+)?(\d{1,3})(?![\d/])/g;
  for (let m = numero.exec(t); m; m = numero.exec(t)) {
    const [, menos, inteiro] = m;
    const fim = m.index + m[0].length;
    const resto = t.slice(fim);
    const anotar = (n: number, depois: string): void => {
      if (!NAO_E_GRAU.test(depois)) achados.push((menos || NEGATIVO.test(depois)) && n !== 0 ? -n : n);
    };
    const casa = CASA.map((r) => r.exec(resto)).find(Boolean) ?? E_MEIO.exec(resto);
    if (casa) {
      anotar(Number(`${inteiro}.${casa[1] ?? 5}`), resto.slice(casa[0].length));
      numero.lastIndex = fim + casa[0].length;
      continue;
    }
    // "1.250": o ponto é de milhar.
    if (/^[.,]\d/.test(resto)) continue;
    const talvez = E_OITO.exec(resto);
    if (talvez) anotar(Number(`${inteiro}.${talvez[1]}`), resto.slice(talvez[0].length));
    anotar(Number(inteiro), resto);
  }
  return achados;
}

/**
 * De onde saiu o número que a IA quer anotar. O sinal não entra na conta: "deu 18 no freezer" é −18, e a pessoa confere na mensagem antes de
 * gravar. `encaminhada`: ele só aparece no que veio de outra pessoa, e o visor que outro fotografou não se sabe de quando é (V126).
 */
export function deOndeVeioAMedida(valor: number, deAgora: readonly string[]): 'fala' | 'foto' | 'encaminhada' | null {
  const bate = (t: string): boolean => grausDitos(t).some((g) => Math.abs(Math.abs(g) - Math.abs(valor)) < 0.051);
  if (deAgora.some((p) => bate(falaDaPessoa(p)))) return 'fala';
  if (deAgora.some((p) => fotosDaPessoa(p).some(bate))) return 'foto';
  return deAgora.some((p) => veioEncaminhada(p) && bate(p)) ? 'encaminhada' : null;
}

// ─── O destino da comida ─────────────────────────────────────────────────────

const DITO: Record<DestinoDaComida, RegExp> = {
  segue: /\b(?:em uso(?! \?)|(?:deixei|deixamos|mantive|mantivemos|segue|seguiu|continua|continuou|ficou)\b.{0,20}\b(?:la|ali|dentro|usando|lugar|mesma coisa|como estava|como tava))\b/,
  separei: /\b(?:separ(?:ei|amos|ou|ad[ao]s?)|tir(?:ei|amos|ou)|(?:pass|mud|coloqu|bot)(?:ei|amos|ou) (?:\w+ ){0,4}?(?:pra|para|na|no|em) (?:\w+ ){0,2}?(?:outr[oa]|freezer|geladeira|camara))\b/,
  descartei: /\b(?:descart(?:ei|amos|ou|ad[ao]s?)|jog(?:uei|amos|ou|ad[ao]s?) (?:\w+ ){0,4}?(?:fora|no lixo)|bot(?:ei|amos|ou) (?:\w+ ){0,4}?(?:fora|no lixo))\b/,
};
/** A pessoa disse isto da comida? Sem a palavra dela, o destino não se grava: os botões perguntam. */
export const disseODestino = (destino: DestinoDaComida, falas: readonly string[]): boolean => falas.some((f) => DITO[destino].test(chao(f)));

// ─── O nome ──────────────────────────────────────────────────────────────────

const SEM_PESO = new Set(['a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'na', 'no', 'nas', 'nos', 'com', 'um', 'uma', 'para', 'pra']);
const palavrasDe = (t: string): string[] =>
  chao(t)
    .split(/[^a-z0-9]+/)
    .filter((p) => p && !SEM_PESO.has(p));
/** "molho" e "molhos", "hambúrguer" e "hambúrgueres": a mesma palavra. */
const mesmaPalavra = (a: string, b: string): boolean => {
  if (a === b) return true;
  const [curta, longa] = a.length <= b.length ? [a, b] : [b, a];
  return curta.length >= 4 && longa.startsWith(curta) && /^(?:s|es)$/.test(longa.slice(curta.length));
};
const temTodas = (onde: readonly string[], quais: readonly string[]): boolean => quais.every((q) => onde.some((o) => mesmaPalavra(o, q)));

/**
 * Os itens da lista que a pessoa pode ter dito: o nome igual vence; depois, os que têm todas as palavras dela; depois, os que cabem inteiros
 * no que ela disse (o mais comprido vence). Mais de um = perguntar qual.
 */
export function acharPeloNome<T extends { nome: string }>(lista: readonly T[], dito: string): T[] {
  const ditas = palavrasDe(dito);
  if (!ditas.length) return [];
  const comAsPalavras = lista.map((item) => ({ item, palavras: palavrasDe(item.nome) })).filter((x) => x.palavras.length);
  const iguais = comAsPalavras.filter((x) => x.palavras.length === ditas.length && temTodas(x.palavras, ditas) && temTodas(ditas, x.palavras));
  if (iguais.length) return iguais.map((x) => x.item);
  const contem = comAsPalavras.filter((x) => temTodas(x.palavras, ditas));
  if (contem.length) return contem.map((x) => x.item);
  const cabem = comAsPalavras.filter((x) => temTodas(ditas, x.palavras));
  const maior = Math.max(0, ...cabem.map((x) => x.palavras.length));
  return cabem.filter((x) => x.palavras.length === maior).map((x) => x.item);
}
