// O PONTO DA FOTO CERTA (fase OL1, OL-9): de 1 a 5 frases curtas com o que dá para ver na foto ("Molho à vista"). O texto vai à IA como dado,
// nunca como ordem, e a resposta só aceita três valores: uma frase que mande nela não muda nada.
//
// A foto é da comida e do lugar, NUNCA de gente. O ponto que fala de pessoa ("quem montou", "o cozinheiro de touca") é recusado aqui, ao
// escrever, com o que fazer no lugar. A régua é por palavra e por posição, porque a mesma palavra também fala de coisa: "Salada do chef",
// "Leite moça à vista", "Porção para duas pessoas" e "Cardápio virado para o cliente" passam (ERR-2091; `ponto-da-foto.spec.ts`).

export const PONTOS_NO_MAXIMO = 5;
export const LETRAS_DO_PONTO = 80;
export const LETRAS_DO_NOME = 60;

/** Uma linha só, sem espaço sobrando. */
export const umaLinha = (v: unknown): string => String(v ?? '').replace(/[\s\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').trim();
/** A conta é por letra, e não por unidade de texto: um símbolo conta uma vez. */
export const letras = (t: string): number => [...t].length;

const semAcento = (t: string): string => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Falam de alguém em qualquer lugar da frase. */
const DE_PESSOA = [
  /\b(quem|alguem|ninguem|gente|funcionari[oa]s?|colaborador(a|es|as)?|cozinheir[oa]s?|chapeir[oa]s?|garcom|garcons|garconetes?|atendentes?|ajudantes?|faxineir[oa]s?|copeir[oa]s?|montador(a|es|as)?|baristas?|pizzaiol[oa]s?|confeiteir[oa]s?)\b/,
  // "Três pessoas no balcão" fala de gente; "porção para duas pessoas" fala do prato.
  /(?<!\bpara (\S+ )?)\bpessoas?\b/,
  /\b(uniformizad[oa]s?|maquiad[oa]s?|barba|unhas?|maos|rostos?)\b/,
  /\bcabelos? (pres|solt|amarrad|cobert|curt)[oa]s?\b/,
  /\b(usando|vestindo|vestid[oa]s?)\b/,
  /\b(montou|fez|cortou|fritou|preparou|limpou|arrumou|serviu|esqueceu|errou|sorriu|sorrindo)\b/,
];
/** O que diz que é alguém, logo depois da palavra: o que veste, onde está, o que faz. */
const NO_CORPO = '(toucas?|luvas?|avental|aventais|uniformes?|bones?|mascaras?|oculos|crachas?|brincos?|gravatas?|jalecos?|camis(a|eta)s?)';
const LUGAR = '(balcao|caixa|cozinha|chapa|salao|porta|entrada|fila|frente|mesas?|bancada|loja|foto|pia|forno|fogao|estoque|deposito|rua|calcada|banheiro)';
const DIZ_QUE_E_ALGUEM = [
  `(de|com|sem) (o |a |as |os )?${NO_CORPO}`,
  'de (costas|pe|branco|preto|barba)',
  `(n[oa]s?|atras d[oa]|perto d[oa]|em frente (d|a)[oa]?|d[oa]) ${LUGAR}`,
  'd[oe] (cozinha|caixa|balcao|salao)|d[oa] (noite|manha|tarde|turno|dia)',
  '(sentad|parad|presente|complet|reunid|atendid|satisfeit|escalad|arrumad|limp)[oa]?s?',
  '(trabalh|esper|aguard|lav|limp|cort|mont|frit|prepar|arrum|embal|entreg|convers|cozinh|temper|olh|segur|pass|peg|us|ass|and)ando',
  '(atend|com|mex|faz|vest|corr)endo|(serv|sorr|confer|sa)indo',
].join('|');
/**
 * Falam de alguém quando a frase COMEÇA por eles e termina ali, ou segue com o que diz que é alguém: "Equipe de touca" fala de gente. "Quadro da equipe
 * à vista" fala do quadro, e "Chef Burger", "Dona Maria" e "Moça de chocolate" são pratos que só começam pela palavra.
 */
const DE_QUEM_COMECA = new RegExp(
  `^((o|a|os|as|um|uma|cada|nenhum|nenhuma|tod[oa]s? [oa]s?) )?(equipe|time|gerentes?|chefs?|chefes?|supervisor(a|es|as)?|donos?|donas?|patrao|patroa|clientes?|homens?|homem|mulher(es)?|rapaz(es)?|mocas?|mocos?|menin[oa]s?|senhor(a|es|as)?|padeir[oa]s?|auxiliar(es)?|operador(a|es|as)?|motoboys?|motoqueir[oa]s?|entregador(a|es|as)?)([\\s.,;:!?…-]*$|[\\s,;:-]+((tod[oa]s?|inteir[oa]|nov[oa]s?|junt[oa]s?|bem|sempre) )?(${DIZ_QUE_E_ALGUEM})(?![\\p{L}\\p{N}]))`,
  'u',
);
/**
 * "Montado pela Joana": o nome próprio depois de "por" ou "pela", quando antes vem o que alguém faz. "Coberto por Catupiry" e "Recheado por Nutella" falam
 * da comida. O nome é lido como a pessoa escreveu, com a letra maiúscula.
 */
const POR_ALGUEM =
  /(?<!\p{L})([Mm]ontad|[Ff]eit|[Cc]ortad|[Ff]rit|[Pp]reparad|[Ss]ervid|[Ll]imp|[Aa]rrumad|[Ee]mbalad|[Cc]onferid)[oa]s?\s+((hoje|ontem|agora|sempre|só|tudo)\s+)?(por|pel[oa])\s+(o |a )?\p{Lu}\p{Ll}+/u;

export const falaDePessoa = (texto: string): boolean => {
  const t = semAcento(texto);
  return DE_PESSOA.some((r) => r.test(t)) || DE_QUEM_COMECA.test(t) || POR_ALGUEM.test(texto);
};

export type RecusaDoPonto = { qual: number; codigo: 'SEM_PONTO' | 'PONTOS_DEMAIS' | 'PONTO_COMPRIDO' | 'PONTO_REPETIDO' | 'PONTO_DE_PESSOA'; motivo: string };
/** Os pontos limpos, na ordem em que foram escritos, ou a recusa com o que fazer. Os vazios saem: o segundo em diante é opcional. */
export function lerPontos(brutos: readonly unknown[]): { pontos: string[] } | { recusa: RecusaDoPonto } {
  const pontos = brutos.map(umaLinha).filter(Boolean);
  const nao = (qual: number, codigo: RecusaDoPonto['codigo'], motivo: string) => ({ recusa: { qual, codigo, motivo } });
  if (!pontos.length) return nao(0, 'SEM_PONTO', 'Escreva pelo menos um ponto: o que dá para ver na foto.');
  if (pontos.length > PONTOS_NO_MAXIMO) return nao(PONTOS_NO_MAXIMO, 'PONTOS_DEMAIS', `São no máximo ${PONTOS_NO_MAXIMO} pontos.`);
  const vistos = new Set<string>();
  for (const [i, p] of pontos.entries()) {
    if (letras(p) > LETRAS_DO_PONTO) return nao(i, 'PONTO_COMPRIDO', `O ponto ${i + 1} passou de ${LETRAS_DO_PONTO} letras. Escreva mais curto.`);
    if (falaDePessoa(p)) return nao(i, 'PONTO_DE_PESSOA', `O ponto ${i + 1} fala de uma pessoa. Escreva o que dá para ver na comida ou no lugar.`);
    if (vistos.has(semAcento(p))) return nao(i, 'PONTO_REPETIDO', `O ponto ${i + 1} já está escrito.`);
    vistos.add(semAcento(p));
  }
  return { pontos };
}
