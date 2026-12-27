import { ALERGENOS, type SimNao } from '../../common/alergenos';
import { nomeComCaraDeAlcool } from '../cardapio/cara-de-alcool';

// O QUE O RÓTULO DIZ (fase S2 da "Segurança dos alimentos", SA-8: "Mandar a foto do rótulo"). A leitura da foto transcreve o que está
// escrito; aqui se procuram as frases do aviso ("ALÉRGICOS: CONTÉM…", "PODE CONTER…", "NÃO CONTÉM GLÚTEN", "CONTÉM LACTOSE") e os nomes da
// lista de ingredientes. O resultado é uma PROPOSTA: quem marca é a pessoa, com o rótulo na mão.
//
// SÓ SE PROPÕE O QUE ESTÁ ESCRITO. O que a foto não diz fica em branco, nunca "não contém": a lista de ingredientes pode ter ficado fora
// da foto. O "não" só existe para o glúten e a lactose, quando o rótulo escreve o "não". Do álcool, só o "sim".

export interface AvisosDoRotulo {
  contem: string[];
  podeConter: string[];
  gluten: SimNao | null;
  lactose: SimNao | null;
  alcool: 'sim' | null;
  /** O que a foto dizia, como estava escrito: é por aqui que a pessoa confere. */
  frases: string[];
}

/** Os nomes de cada alérgeno no rótulo, sem acento e em minúsculas ("§" é o "ç": "peças" não é "pecã"). */
const NOMES: Readonly<Record<string, RegExp>> = {
  Trigo: /\b(?:trigos?|triguilho|semolina|espelta|kamut)\b/,
  Centeio: /\b(?:centeio|triticale)\b/,
  Cevada: /\b(?:cevada|malte)\b/,
  Aveia: /\baveias?\b/,
  'Crustáceos': /\b(?:crustaceos?|camar(?:ao|oes)|lagost(?:as?|ins?|im)|siris?|caranguejos?)\b/,
  Ovos: /\b(?:ovos?|gemas?|albumina)\b/,
  Peixes: /\b(?:peixes?|anchovas?|aliche|sardinhas?|atum|bacalhau|salmao|tilapia)\b/,
  Amendoim: /\bamendoi(?:m|ns)\b/,
  Soja: /\b(?:soja|shoyu|tofu)\b/,
  // O "leite de coco" e a "manteiga de cacau" não são leite.
  Leite:
    /\b(?:leites?(?! de (?:coco|soja|aveia|arroz|amendoas?|castanhas?|amendoim))|manteiga(?! de (?:cacau|amendoim|karite))|queijos?|requeijao|iogurtes?|casein(?:a|atos?)|lactosoro|whey)\b/,
  'Látex natural': /\blatex\b/,
  'Amêndoa': /\bamendoas?\b/,
  'Avelã': /\bavelas?\b/,
  'Castanha-de-caju': /\bcastanhas?[ -]de[ -]caju\b/,
  'Castanha-do-pará': /\bcastanhas?[ -]do[ -](?:para|brasil)\b/,
  'Macadâmia': /\bmacadamias?\b/,
  Nozes: /\bnoz(?:es)?\b(?![ -](?:moscada|peca))/,
  'Pecã': /\b(?:pecas?|pecans?)\b/,
  Pistache: /\bpistach(?:es?|ios?)\b/,
  Pinoli: /\bpinolis?\b/,
  'Castanhas (outras)': /\bcastanhas?\b(?![ -]d[eo][ -](?:caju|para|brasil)\b)/,
};
const alergenosEm = (trecho: string): string[] => ALERGENOS.filter((a) => NOMES[a]?.test(trecho));

/** Letra por letra, sem acento, para a posição no texto procurado ser a mesma do texto escrito. */
function semAcento(t: string): string {
  let r = '';
  for (const c of t) r += c === 'ç' || c === 'Ç' ? '§' : c.length > 1 ? ' '.repeat(c.length) : (c.normalize('NFD')[0].toLowerCase()[0] ?? ' ');
  return r;
}

const MARCOS = /\b(nao contem|podem? conter|contem|baixo teor de|(?:zero|sem|isento de|livre de)(?= (?:lactose|gluten)\b)|ingredientes?\s*:)/g;
/** Onde a frase do aviso acaba quando o ponto final não veio: o que costuma estar escrito ao lado dela. */
const OUTRO_ASSUNTO =
  /\b(?:informa.ao nutricional|informa.oes nutricionais|valid(?:ade|o ate)|conserv(?:ar|e|a.ao)|modo de|peso (?:liquido|liq)|fabricado|produzido|distribuido|industria brasileira|lote|sac|cnpj|alergicos)\b/;
const TAMANHO_DA_FRASE = 260;
const TAMANHO_DOS_INGREDIENTES = 1500;

const cortar = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t);
const TEOR = /(\d{1,2}(?:[.,]\d+)?)\s*%\s*(?:de )?(?:vol\b|alcool\b)|\b(?:teor|gradua.ao) alcoolic[oa]\b[^\d]{0,12}(\d{1,2}(?:[.,]\d+)?)/g;
/** O vinagre se faz do álcool, e já não é álcool. */
const VINAGRE = /\b(?:vinagres?|acetico)\b/;

interface Trecho {
  marco: string;
  /** O pedaço procurado (sem acento), o mesmo pedaço como está escrito e a frase inteira, com o marco na frente. */
  texto: string;
  corpo: string;
  escrito: string;
}

function trechosDe(escrito: string): Trecho[] {
  const t = semAcento(escrito);
  const marcos = [...t.matchAll(MARCOS)];
  return marcos.map((m, i) => {
    const inicio = m.index + m[0].length;
    const lista = m[1].startsWith('ingrediente');
    const proximo = marcos[i + 1]?.index ?? t.length;
    let fim = Math.min(proximo, inicio + (lista ? TAMANHO_DOS_INGREDIENTES : TAMANHO_DA_FRASE));
    const outro = OUTRO_ASSUNTO.exec(t.slice(inicio, fim));
    if (outro) fim = inicio + outro.index;
    // Na frase do aviso, o ponto encerra; na lista de ingredientes ele aparece no meio ("vit. B9").
    if (!lista) {
      const ponto = /[.;!](?!\d)/.exec(t.slice(inicio, fim));
      if (ponto) fim = inicio + ponto.index;
    }
    return {
      marco: m[1],
      texto: t.slice(inicio, fim),
      corpo: escrito.slice(inicio, fim),
      escrito: escrito.slice(m.index, fim).trim().replace(/[\s,:;-]+$/, ''),
    };
  });
}

/** O que o rótulo diz, nas fotos que a pessoa mandou (os textos que a leitura transcreveu). */
export function avisosDoRotulo(textos: readonly string[]): AvisosDoRotulo {
  const contem = new Set<string>();
  const pode = new Set<string>();
  const respostas = { gluten: new Set<SimNao>(), lactose: new Set<SimNao>() };
  const frases: string[] = [];
  let alcool = false;
  const anota = (f: string) => {
    const curta = cortar(f, 160);
    if (!frases.includes(curta)) frases.push(curta);
  };
  for (const cru of textos) {
    // "CASTANHA-DE-" no fim da linha e "CAJU" na de baixo são uma palavra só.
    const escrito = cru.normalize('NFC').replace(/\s+/g, ' ').replace(/(\p{L}-) (?=\p{L})/gu, '$1').trim();
    for (const { marco, texto, corpo, escrito: frase } of trechosDe(escrito)) {
      if (marco.startsWith('ingrediente')) {
        const vistos: string[] = [];
        let de = 0;
        for (const corte of [...texto.matchAll(/[,;()[\]]|\be\b(?= )/g), null]) {
          const ate = corte?.index ?? texto.length;
          const parte = texto.slice(de, ate);
          const achados = alergenosEm(parte);
          const temAlcool = !VINAGRE.test(parte) && (/\balcool\b/.test(parte) || nomeComCaraDeAlcool(parte));
          achados.forEach((a) => contem.add(a));
          if (temAlcool) alcool = true;
          if (achados.length || temAlcool) vistos.push(corpo.slice(de, ate).trim().replace(/\.$/, ''));
          de = ate + (corte?.[0].length ?? 0);
        }
        if (vistos.length) anota(`Na lista de ingredientes: ${[...new Set(vistos)].join(', ')}`);
        continue;
      }
      const nega = marco !== 'contem' && !/^podem? conter$/.test(marco) && marco !== 'baixo teor de';
      const talvez = /^podem? conter$/.test(marco);
      let diz = false;
      if (!talvez)
        for (const qual of ['gluten', 'lactose'] as const)
          if (new RegExp(`\\b${qual}\\b`).test(texto)) {
            respostas[qual].add(nega ? 'nao' : 'sim');
            diz = true;
          }
      if (!nega && marco !== 'baixo teor de')
        for (const a of alergenosEm(texto)) {
          (talvez ? pode : contem).add(a);
          diz = true;
        }
      if (diz) anota(frase);
    }
    for (const m of semAcento(escrito).matchAll(TEOR))
      // Até 0,5% a bebida se vende como sem álcool: não é um "contém" que se proponha.
      if (Number((m[1] ?? m[2]).replace(',', '.')) > 0.5) {
        alcool = true;
        anota(escrito.slice(m.index, m.index + m[0].length));
      }
  }
  // As duas respostas na mesma foto (dois produtos, uma palavra mal lida): quem decide é a pessoa.
  const uma = (r: Set<SimNao>): SimNao | null => (r.size === 1 ? [...r][0] : null);
  const naOrdem = (s: Set<string>) => ALERGENOS.filter((a) => s.has(a));
  const cereal = ['Trigo', 'Centeio', 'Cevada'].some((a) => contem.has(a));
  const gluten = uma(respostas.gluten);
  return {
    contem: naOrdem(contem),
    podeConter: naOrdem(pode).filter((a) => !contem.has(a)),
    // O "não contém glúten" ao lado do trigo não fecha: fica em branco, com as duas frases à vista.
    gluten: gluten === 'nao' && cereal ? null : gluten,
    lactose: uma(respostas.lactose),
    alcool: alcool ? 'sim' : null,
    frases,
  };
}

/** A foto dizia alguma coisa do aviso? */
export const temAviso = (a: AvisosDoRotulo): boolean => a.frases.length > 0;

/** Os textos que a leitura transcreveu. `null` = a resposta não tem a forma combinada. */
export function textosDaFoto(dados: unknown): { textos: string[] } | null {
  const lidos = (dados as { resultados?: unknown } | null)?.resultados;
  if (!Array.isArray(lidos)) return null;
  const textos: string[] = [];
  for (const d of lidos as (Record<string, unknown> | null)[]) {
    if (!d || typeof d !== 'object') continue;
    const secoes = Array.isArray(d.secoes) ? d.secoes.map((s) => (s as Record<string, unknown> | null)?.texto) : [];
    // Só o que estava escrito: o que a leitura descreve com as palavras dela não é o rótulo.
    for (const t of [d.transcricao, ...secoes]) if (typeof t === 'string' && t.trim()) textos.push(t);
  }
  return { textos: [...new Set(textos)] };
}

/** A proposta que chega da nuvem ao servidor da loja, na forma certa; o que não tem a forma é descartado. */
export function propostaRecebida(v: unknown): AvisosDoRotulo | null {
  if (!v || typeof v !== 'object') return null;
  const d = v as Record<string, unknown>;
  const lista = (x: unknown) => (Array.isArray(x) ? ALERGENOS.filter((a) => x.includes(a)) : null);
  const contem = lista(d.contem);
  const podeConter = lista(d.podeConter);
  const simNao = (x: unknown): SimNao | null => (x === 'sim' || x === 'nao' ? x : null);
  if (!contem || !podeConter || !Array.isArray(d.frases)) return null;
  return {
    contem,
    podeConter,
    gluten: simNao(d.gluten),
    lactose: simNao(d.lactose),
    alcool: d.alcool === 'sim' ? 'sim' : null,
    frases: d.frases.filter((f): f is string => typeof f === 'string').slice(0, 12).map((f) => cortar(f, 160)),
  };
}
