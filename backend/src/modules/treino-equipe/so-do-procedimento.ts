// A AULA SAI SÓ DO PROCEDIMENTO (fase ST3). Puro. O texto que a IA propõe é conferido palavra por palavra contra o procedimento que a casa
// escreveu, ANTES de o gestor ver: número, passo ou produto que o procedimento não tem faz a proposta cair, com a lista do que sobrou.
//
//  • O NÚMERO vale com a medida: "40 segundos" no procedimento não autoriza "40 minutos" na aula. "Duas" e "2" são o mesmo número.
//  • A PALAVRA vale pela raiz: "vire a carne" e "virar a carne" são o mesmo passo. As palavras de ligação e os verbos que não ensinam nada novo
//    ("faça", "confira", "depois") passam sempre.
//  • O NÃO vale com o verbo: o procedimento que diz "nunca vire o tacho" não autoriza "vire o tacho", nem o contrário.
//  • AS DUAS RESPOSTAS ERRADAS não são conferidas contra ele: elas têm de dizer o que o procedimento não diz.

export interface TextoDaAula {
  nome: string;
  passos: string[];
  pergunta: string;
  certa: string;
  erradas: string[];
  /** A posição do passo que responde a pergunta: é ele que a pessoa lê quando erra. */
  passoCerto: number;
}
export const LIMITES = { nome: 60, passo: 160, passos: 5, pergunta: 120, resposta: 60 } as const;

const normal = (t: string): string => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const NUMEROS: Record<string, string> = {
  dois: '2', duas: '2', tres: '3', quatro: '4', cinco: '5', seis: '6', sete: '7', oito: '8', nove: '9', dez: '10', onze: '11', doze: '12', quinze: '15', vinte: '20', trinta: '30', quarenta: '40',
  cinquenta: '50', sessenta: '60', cem: '100',
};
/** As medidas: o número que vem antes de uma delas só vale com a mesma. */
const MEDIDAS = new Map<string, string>(
  [
    ['segundo', 'segundo', 'segundos', 's', 'seg'], ['minuto', 'minuto', 'minutos', 'min'], ['hora', 'hora', 'horas', 'h'], ['dia', 'dia', 'dias'], ['mes', 'mes', 'meses'], ['ano', 'ano', 'anos'],
    ['grau', 'grau', 'graus', '°', '°c', 'ºc', 'c'], ['grama', 'grama', 'gramas', 'g'], ['quilo', 'quilo', 'quilos', 'kg'], ['ml', 'ml', 'mililitro', 'mililitros'], ['litro', 'litro', 'litros', 'l'],
    ['cm', 'cm', 'centimetro', 'centimetros'], ['%', '%', 'porcento'], ['vez', 'vez', 'vezes'], ['real', 'real', 'reais'],
  ].flatMap(([nome, ...formas]) => formas.map((f) => [f, nome] as [string, string])),
);

/** Liga as frases, e não ensina nada: nunca conta como "sobrou". */
const DE_LIGACAO = new Set(
  (
    'ninguem a o as os um uma uns umas de do da dos das em no na nos nas ao aos por pelo pela pelos pelas para pra pro com sem se e ou mas que quem qual quais quando quanto quanta onde como porque pois ' +
    'ate entre sobre sob cada todo toda todos todas tudo nada algum alguma outro outra outros outras mesmo mesma mais menos muito muita muitos pouco pouca bem mal so apenas tambem ja ainda agora ' +
    'antes depois logo entao enquanto durante sempre nunca jamais nao sim primeiro primeira seguida enfim final ultimo ultima inicio comeco fim meio lado cima baixo dentro fora perto longe ' +
    'ele ela eles elas voce eu nos seu sua seus suas dele dela isso isto esse essa este esta aquele aquela lo la los las lhe me te aqui ali la vez vezes vai vou va ir ser e sao foi esta estao estiver for ' +
    'tem ter tenha tiver ha haver pode podem poder deve devem dever precisa precisar preciso quer querer quiser faz faca fazer feito feita deixe deixar deixa fique ficar fica ficou ficam chega chegar chegou chegue acontece aconteceu use usar usa siga seguir ' +
    'comece comecar comeca termine terminar confira conferir confere verifique verificar veja ver olhe olhar lembre lembrar cuide cuidar cuidado atencao garanta garantir mantenha manter coloque colocar ' +
    'ponha por pega pegar pegue pegou pegam passo passos aula procedimento casa loja equipe turno hora certo certa errado errada jeito forma maneira coisa pessoa pessoas gente trabalho resposta pergunta exemplo assim ' +
    'tempo item itens parte partes nova novo novos novas igual direito'
  ).split(' '),
);
const NEGA = new Set(['nao', 'nunca', 'jamais', 'sem', 'nem', 'ninguem']);
/** O que muda demais para a raiz dar conta. */
const IRREGULAR: Record<string, string> = {
  peca: 'ped', peco: 'ped', pecam: 'ped', pede: 'ped', pedem: 'ped', paes: 'pao', maos: 'mao', digo: 'diz', diga: 'diz', dizer: 'diz', trago: 'traz', traga: 'traz', trazer: 'traz', sirva: 'serv', sirvo: 'serv',
  cubra: 'cobr-ir', cobrir: 'cobr-ir', cubro: 'cobr-ir', coberto: 'cobr-ir', coberta: 'cobr-ir', tire: 'tir', tirar: 'tir', feche: 'fech', fechar: 'fech', ferva: 'ferv', ouca: 'ouv', ouvir: 'ouv', leia: 'le', ler: 'le', le: 'le', leem: 'le',
  lendo: 'le', meca: 'med', medir: 'med', vista: 'vest', vestir: 'vest', frio: 'frio', fria: 'frio', durma: 'dorm', saia: 'sa-ir', sair: 'sa-ir', saindo: 'sa-ir', caia: 'ca-ir', cair: 'ca-ir',
};
const FINAIS = [
  'amentos', 'imentos', 'amento', 'imento', 'adas', 'ados', 'idas', 'idos', 'ando', 'endo', 'indo', 'aram', 'eram', 'iram', 'asse', 'esse', 'isse', 'ada', 'ado', 'ida', 'ido', 'ava', 'ara', 'era', 'ira', 'oes', 'aes',
  'ar', 'er', 'ir', 'am', 'em', 'ou', 'ei', 'eu', 'iu', 'as', 'es', 'os', 'a', 'e', 'o', 's',
];
/** Comida que parece um verbo no particípio: "salada" não é "sal". */
const NAO_E_VERBO = /^(salad|goiabad|cocad|marmelad|laranjad|limonad|empad)as?$/;
/** A raiz de uma palavra já sem acento. */
export function raiz(p: string): string {
  if (IRREGULAR[p]) return IRREGULAR[p];
  if (NAO_E_VERBO.test(p)) return p.replace(/as?$/, '');
  for (const f of FINAIS) {
    if (!p.endsWith(f)) continue;
    const sobra = p.length - f.length;
    if (f === 'oes' || f === 'aes') return sobra >= 2 ? `${p.slice(0, -3)}a` : p;
    // "desligue" e "desligar", "toque" e "tocar": o "u" é só do som.
    if (sobra >= 3) return p.slice(0, sobra).replace(/gu$/, 'g').replace(/qu$/, 'c');
  }
  return p;
}

interface Palavra {
  /** Como estava escrita. */
  crua: string;
  tipo: 'numero' | 'conteudo' | 'ligacao';
  /** O número, com a medida quando há uma ("40 minuto"), ou a raiz. */
  valor: string;
  /** Logo depois de um "não", "nunca" ou "sem". */
  negada: boolean;
}

function palavras(texto: string): Palavra[] {
  const saida: Palavra[] = [];
  for (const oracao of texto.split(/[.;:!?\n,()]+(?=\s|$)/)) {
    const cruas = oracao.match(/\d+(?:[.,]\d+)?|°c?|ºc|%|[\p{L}]+/giu) ?? [];
    let nega = false;
    for (let i = 0; i < cruas.length; i++) {
      const p = normal(cruas[i]);
      if (NEGA.has(p)) nega = true;
      const numero = /^\d/.test(p) ? p.replace(',', '.').replace(/\.0+$/, '') : NUMEROS[p];
      if (numero) {
        const medida = MEDIDAS.get(normal(cruas[i + 1] ?? ''));
        saida.push({ crua: medida ? `${cruas[i]}${cruas[i + 1] === '%' ? '' : ' '}${cruas[i + 1]}` : cruas[i], tipo: 'numero', valor: medida ? `${numero} ${medida}` : numero, negada: false });
        if (medida) i++;
        continue;
      }
      if (p === '%' || p.startsWith('°') || p.startsWith('º')) continue;
      if (DE_LIGACAO.has(p) || (p.length < 3 && !IRREGULAR[p])) {
        saida.push({ crua: cruas[i], tipo: 'ligacao', valor: p, negada: false });
        continue;
      }
      saida.push({ crua: cruas[i], tipo: 'conteudo', valor: raiz(p), negada: nega });
      nega = false;
    }
  }
  return saida;
}

/** O que o procedimento diz, pronto para conferir vários textos. */
export interface NoProcedimento {
  numeros: ReadonlySet<string>;
  /** Cada raiz, com os jeitos em que ela aparece: `sim`, `nao` ou os dois. */
  raizes: ReadonlyMap<string, { sim: boolean; nao: boolean }>;
}
export function lerOProcedimento(nome: string, texto: string): NoProcedimento {
  const numeros = new Set<string>();
  const raizes = new Map<string, { sim: boolean; nao: boolean }>();
  for (const p of palavras(`${nome}\n${texto}`)) {
    if (p.tipo === 'numero') {
      numeros.add(p.valor);
      numeros.add(p.valor.split(' ')[0]);
    } else if (p.tipo === 'conteudo') {
      const r = raizes.get(p.valor) ?? { sim: false, nao: false };
      raizes.set(p.valor, { sim: r.sim || !p.negada, nao: r.nao || p.negada });
    }
  }
  return { numeros, raizes };
}

/** O que está no texto e não está no procedimento, como foi escrito e sem repetir. Vazio: saiu todo dele. */
export function oQueSobrou(texto: string, p: NoProcedimento): string[] {
  const sobrou = new Map<string, string>();
  for (const x of palavras(texto)) {
    if (x.tipo === 'ligacao') continue;
    if (x.tipo === 'numero') {
      if (!p.numeros.has(x.valor)) sobrou.set(`n${x.valor}`, x.crua);
      continue;
    }
    const r = p.raizes.get(x.valor);
    if (!r) sobrou.set(x.valor, x.crua.toLowerCase());
    else if (x.negada && !r.nao) sobrou.set(`-${x.valor}`, `não ${x.crua.toLowerCase()}`);
    else if (!x.negada && !r.sim) sobrou.set(`+${x.valor}`, `${x.crua.toLowerCase()} (o procedimento diz que não)`);
  }
  return [...sobrou.values()];
}
/** A aula inteira, menos as duas respostas erradas. */
export const oQueSobrouNaAula = (a: Pick<TextoDaAula, 'nome' | 'passos' | 'pergunta' | 'certa'>, p: NoProcedimento): string[] => {
  const cada = [a.nome, ...a.passos, a.pergunta, a.certa].map((t) => oQueSobrou(t, p));
  return [...new Set(cada.flat())];
};

/** O passo que mais fala da resposta certa. Nenhum fala: -1. */
export function passoQueResponde(passos: readonly string[], certa: string, pergunta = ''): number {
  const de = (t: string) => new Set(palavras(t).filter((x) => x.tipo !== 'ligacao').map((x) => x.valor));
  const c = de(certa);
  const q = de(pergunta);
  let melhor = -1;
  let pontos = 0;
  passos.forEach((passo, i) => {
    const n = [...de(passo)].reduce((s, v) => s + (c.has(v) ? 2 : q.has(v) ? 1 : 0), 0);
    if (n > pontos) [melhor, pontos] = [i, n];
  });
  return melhor;
}

const limpo = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');
/**
 * Confere a forma da aula, venha da IA ou de quem escreveu na tela: os tamanhos, as três respostas diferentes e o passo que responde. Devolve o
 * texto limpo, ou a frase do que arrumar.
 */
export function lerATexto(v: unknown): { texto: TextoDaAula } | { recusa: string } {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const nome = limpo(o.nome);
  const passos = Array.isArray(o.passos) ? o.passos.map(limpo).filter(Boolean) : [];
  const pergunta = limpo(o.pergunta);
  const certa = limpo(o.certa);
  const erradas = Array.isArray(o.erradas) ? o.erradas.map(limpo).filter(Boolean) : [];
  const recusa = (r: string) => ({ recusa: r });
  if (nome.length < 3) return recusa('Dê um nome à aula.');
  if (nome.length > LIMITES.nome) return recusa(`O nome da aula passou de ${LIMITES.nome} letras.`);
  if (!passos.length) return recusa('Escreva pelo menos um passo.');
  if (passos.length > LIMITES.passos) return recusa(`São no máximo ${LIMITES.passos} passos: a aula tem 2 minutos.`);
  const comprido = passos.findIndex((p) => p.length > LIMITES.passo);
  if (comprido >= 0) return recusa(`O passo ${comprido + 1} passou de ${LIMITES.passo} letras.`);
  if (pergunta.length < 5) return recusa('Escreva a pergunta.');
  if (pergunta.length > LIMITES.pergunta) return recusa(`A pergunta passou de ${LIMITES.pergunta} letras.`);
  if (!certa) return recusa('Escreva a resposta certa.');
  if (erradas.length !== 2) return recusa('Escreva as duas respostas erradas.');
  if ([certa, ...erradas].some((r) => r.length > LIMITES.resposta)) return recusa(`Cada resposta tem até ${LIMITES.resposta} letras.`);
  if (new Set([certa, ...erradas].map((r) => normal(r).replace(/[^\p{L}\d]+/gu, ' ').trim())).size !== 3) return recusa('As três respostas têm de ser diferentes.');
  const dito = Number.isInteger(o.passoCerto) && (o.passoCerto as number) >= 0 && (o.passoCerto as number) < passos.length ? (o.passoCerto as number) : null;
  const achado = passoQueResponde(passos, certa, pergunta);
  const passoCerto = dito ?? (achado >= 0 ? achado : passos.length === 1 ? 0 : -1);
  if (passoCerto < 0) return recusa('Diga qual passo responde a pergunta.');
  return { texto: { nome, passos, pergunta, certa, erradas, passoCerto } };
}
