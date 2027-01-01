/**
 * O DICIONÁRIO DO DONO (D-AG-66): o que a loja lê é escrito na língua de quem tem loja, e palavra de programador não chega a ela.
 *
 * Duas listas: as TROCAS (a palavra de dentro e como se diz para o dono) e as PALAVRAS DA DMS (as que só nós usamos, sem troca: se
 * aparecerem para a loja, o texto está errado). Arquivo puro: nada de banco, de rede nem de relógio.
 *
 * Três lugares usam isto:
 *  • o texto FIXO (avisos, ações, telas do Mister): a varredura do `dicionario-do-dono.spec.ts` reprova a palavra e diz onde;
 *  • o que a IA ESCREVE: o filtro de saída troca as três que trocam palavra por palavra ("servidor da loja", "ticket médio" e "CMV") e
 *    CONTA as outras, sem apagar nem trocar: a contagem aparece no Console › Mister › Qualidade;
 *  • a INSTRUÇÃO do Mister leva a lista em uma linha (`LINHA_DO_DICIONARIO`), porque as que pedem uma frase nova só a IA resolve.
 *
 * O que nunca se mexe nem se conta: link e e-mail, caminho de menu ("Configurações › Servidor local"), o que está entre aspas (o nome de
 * um botão, a fala de alguém), o nome que veio do cadastro e a palavra que a própria PESSOA usou na conversa.
 */

export type TipoDaPalavra = 'troca' | 'dms';

export interface PalavraDoDicionario {
  /** O nome na lista, no erro da varredura e na contagem do console. */
  nome: string;
  tipo: TipoDaPalavra;
  /** Como se diz para quem tem loja; na palavra da DMS não há troca. */
  troca: string | null;
  /** Procurada no texto dobrado (sem acento, sem diferença de maiúscula), palavra inteira. */
  procura: RegExp;
  /** Troca palavra por palavra sem estragar a frase: só estas o filtro de saída faz sozinho. */
  segura?: ((achado: string) => string) | undefined;
}

/** Palavra inteira: nem dentro de outra ("catálogo"), nem ligada por hífen ("log-in", "Jean-Claude"), nem num nome de campo ("custo_cmv"). */
const inteira = (fonte: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}-]|[\\p{L}\\p{N}]_)(?:${fonte})(?![\\p{L}\\p{N}-]|_[\\p{L}\\p{N}])`, 'giu');

/** A ordem importa: a frase inteira ("token expirado") antes da palavra solta ("token"). */
export const TROCAS_DO_DONO: readonly PalavraDoDicionario[] = [
  {
    nome: 'servidor da loja',
    tipo: 'troca',
    troca: 'computador do Regem na loja',
    procura: inteira('servidor(?:es)? da loja'),
    segura: (a) => (a.startsWith('servidores') ? 'computadores do Regem na loja' : 'computador do Regem na loja'),
  },
  {
    nome: 'ticket médio',
    tipo: 'troca',
    troca: 'valor médio do pedido',
    // "ticket médio por pedido" e "ticket médio do pedido" levam o "pedido" junto: sem isto sairia "valor médio do pedido por pedido".
    procura: inteira('tickets? medios?(?: (?:por|do|dos|de cada) pedidos?)?'),
    segura: (a) => {
      const resto = / (por|do|dos|de cada) (pedidos?)$/.exec(a);
      if (a.startsWith('tickets')) return resto ? `valores médios ${resto[1]} ${resto[2]}` : 'valores médios dos pedidos';
      return resto ? `valor médio ${resto[1]} ${resto[2]}` : 'valor médio do pedido';
    },
  },
  { nome: 'CMV', tipo: 'troca', troca: 'gasto com insumos', procura: inteira('cmv'), segura: () => 'gasto com insumos' },
  {
    nome: 'token expirado',
    tipo: 'troca',
    troca: 'a ligação precisa ser feita de novo',
    procura: inteira('tokens? (?:de acesso )?(?:expir\\p{L}+|vencid[oa]s?|venceu|venceram|invalid[oa]s?)'),
  },
  { nome: 'margem de contribuição', tipo: 'troca', troca: 'quanto sobra do prato', procura: inteira('margem de contribuicao|margens de contribuicao') },
  { nome: 'ponto de equilíbrio', tipo: 'troca', troca: 'o dia em que a loja empata', procura: inteira('pontos? de equilibrio') },
  { nome: 'churn', tipo: 'troca', troca: 'clientes que pararam de pedir', procura: inteira('churn') },
  { nome: 'modo sombra', tipo: 'troca', troca: 'em teste: o Regem já calcula, mas ainda não muda nada', procura: inteira('modo sombra') },
  { nome: 'os meus agentes', tipo: 'troca', troca: 'o que o Mister faz por você', procura: inteira('(?:os )?(?:meus|seus|nossos) agentes') },
  {
    nome: 'a integração caiu',
    tipo: 'troca',
    troca: '(o canal) parou de mandar pedidos para o sistema',
    procura: inteira('integrac(?:ao|oes)(?: (?:do|da|com o|com a|de) [\\p{L}\\p{N} ]{1,24}?)? (?:caiu|cairam|caida|caidas)'),
  },
];

/** O nome da palavra da DMS e como ela aparece escrita. Sem troca. */
export const PALAVRAS_DA_DMS: readonly PalavraDoDicionario[] = (
  [
    ['Sentinela', 'sentinela'],
    ['vigia de código', 'vigia de codigo'],
    // No sentido da fila de conferência ("os achados", "3 achados"). "O item foi achado" e "achados e perdidos" são português.
    ['achado', '(?:(?<=(?:^|[^\\p{L}\\p{N}])(?:o|os|do|dos|no|nos|ao|aos|esse|esses|este|estes|novos|dois|tres|\\d+) ))achados?(?! e perdidos)'],
    ['console', 'console(?! (?:de|do|da) (?:video|game|jogo|play|xbox|nintendo))'],
    // "Agente de trânsito", "agente de limpeza" e "agente de viagem" são gente: só o de programa conta.
    ['agente de IA', 'agentes? (?:de ia|de inteligencia artificial|do regem|do mister|da dms)'],
    // O token do banco e o da maquininha são da loja, e a pessoa fala deles assim.
    ['token', 'tokens?(?! (?:de|do|da|dos|das) (?:maquin|cart|banco|conta|celular|itau|caixa|bradesco|santander|nubank))'],
    ['nome de modelo de IA', 'claude|haiku|sonnet|opus|gemini'],
    ['MCP', 'mcp'],
    ['webhook', 'webhooks?'],
    ['API', 'apis?'],
    ['deploy', 'deploys?'],
    ['commit', 'commits?'],
    ['migration', 'migrations?'],
    ['log', 'logs?'],
    ['endpoint', 'endpoints?'],
    ['REP-P', 'rep-p'],
    ['AFD', 'afd'],
    ['AEJ', 'aej'],
    ['NSR', 'nsr'],
  ] as const
).map(([nome, fonte]) => ({ nome, tipo: 'dms' as const, troca: null, procura: inteira(fonte) }));

export const DICIONARIO_DO_DONO: readonly PalavraDoDicionario[] = [...TROCAS_DO_DONO, ...PALAVRAS_DA_DMS];

/**
 * A linha da instrução do Mister. Curta de propósito: entra em toda conversa. As três trocas seguras o filtro de saída garante; as que
 * pedem frase nova dependem daqui.
 */
export const LINHA_DO_DICIONARIO =
  'Fale como quem tem loja: servidor da loja = computador do Regem na loja; ticket médio = valor médio do pedido; CMV = gasto com insumos; ' +
  'margem de contribuição = quanto sobra do prato; ponto de equilíbrio = o dia em que a loja empata; churn = clientes que pararam de pedir; ' +
  'integração caiu = o canal parou de mandar pedidos. Nada de token, API, webhook nem nome de modelo de IA. Se a pessoa usou a palavra, pode usar.';

// ─────────────────────────────────────────────────────── a busca

export interface OpcoesDoDicionario {
  /** O que a pessoa escreveu na conversa: a palavra que ela usou pode voltar na resposta. */
  falas?: readonly string[];
  /** Nomes do cadastro (produto, fornecedor, pessoa): nunca mudam nem contam. */
  nomes?: readonly string[];
}

export interface PalavraAchada {
  palavra: PalavraDoDicionario;
  /** Onde está no texto (em letras). */
  de: number;
  ate: number;
}

type Trecho = readonly [number, number];

/** Sem acento e do MESMO tamanho: a posição no texto dobrado é a posição no texto de verdade. */
const dobrar = (texto: string): string => texto.replace(/[^\x00-\x7f]/g, (c) => c.normalize('NFD')[0] ?? c);

const LINK = /(?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|(?<![\w.-])[a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,6}(?![\p{L}\d])(?:\/\S*)?/giu;
/** O que está entre aspas ou crase, até 80 letras na mesma linha: o nome de um botão ou a fala de alguém. */
const ENTRE_ASPAS = /"[^"\n]{1,80}"|“[^”\n]{1,80}”|«[^»\n]{1,80}»|`[^`\n]{1,80}`/g;
const PONTUACAO = /[.,;:!?()[\]"“”«»\n]/;
/** O nome de uma tela tem no máximo isto de palavras ("O que o Mister já faz"). */
const PALAVRAS_DO_MENU = 6;

/** O caminho de menu em volta de cada "›": à esquerda, desde a última maiúscula; à direita, até a pontuação ou seis palavras. */
function caminhosDeMenu(texto: string): Trecho[] {
  const trechos: Trecho[] = [];
  for (let i = texto.indexOf('›'); i >= 0; i = texto.indexOf('›', i + 1)) {
    let de = i;
    while (de > 0 && !PONTUACAO.test(texto[de - 1]) && texto[de - 1] !== '›') de -= 1;
    const antes = texto.slice(de, i);
    const inicio = [...antes.matchAll(/(?<![\p{L}\p{N}])\p{Lu}/gu)].pop();
    if (texto[de - 1] !== '›') de += inicio?.index ?? 0;
    // O Console é da DMS: um caminho que começa nele não é tela da loja, e a palavra conta.
    if (/^Console\s*$/.test(texto.slice(de, i))) de = i;
    let ate = i + 1;
    while (ate < texto.length && !PONTUACAO.test(texto[ate]) && texto[ate] !== '›') ate += 1;
    const depois = new RegExp(`^\\s*(?:\\S+\\s*){1,${PALAVRAS_DO_MENU}}`, 'u').exec(texto.slice(i + 1, ate));
    trechos.push([de, i + 1 + (depois?.[0].length ?? 0)]);
  }
  return trechos;
}

const achar = (re: RegExp, texto: string): Trecho[] => [...texto.matchAll(re)].map((m) => [m.index, m.index + m[0].length] as const);
const cruza = (a: Trecho, b: Trecho): boolean => a[0] < b[1] && b[0] < a[1];

/** Onde o dicionário não entra. */
function intocaveis(texto: string, dobrado: string, nomes: readonly string[]): Trecho[] {
  const trechos = [...achar(LINK, texto), ...achar(ENTRE_ASPAS, texto), ...caminhosDeMenu(texto)];
  const procurado = dobrado.toLowerCase();
  for (const nome of nomes) {
    const n = dobrar(nome.trim()).toLowerCase();
    if (n.length < 3) continue;
    for (let i = procurado.indexOf(n); i >= 0; i = procurado.indexOf(n, i + n.length)) trechos.push([i, i + n.length]);
  }
  return trechos;
}

/** As palavras do dicionário no texto, na ordem em que aparecem. */
export function acharPalavras(texto: string, opcoes: OpcoesDoDicionario = {}): PalavraAchada[] {
  const dobrado = dobrar(texto);
  const falas = (opcoes.falas ?? []).map(dobrar);
  const fora = intocaveis(texto, dobrado, opcoes.nomes ?? []);
  const achadas: PalavraAchada[] = [];
  for (const palavra of DICIONARIO_DO_DONO) {
    const trechos = achar(palavra.procura, dobrado);
    if (!trechos.length || falas.some((f) => achar(palavra.procura, f).length)) continue;
    for (const t of trechos) {
      if (fora.some((x) => cruza(x, t)) || achadas.some((x) => cruza([x.de, x.ate], t))) continue;
      achadas.push({ palavra, de: t[0], ate: t[1] });
    }
  }
  return achadas.sort((a, b) => a.de - b.de);
}

/** A troca com a maiúscula do lugar: o começo da frase, o rótulo ("Ticket médio: …") e o título todo em maiúsculas continuam como estavam. */
function comAMesmaMaiuscula(troca: string, original: string, antes: string): string {
  const sigla = original === original.toUpperCase() && !original.includes(' ');
  if (!sigla && original === original.toUpperCase()) return troca.toUpperCase();
  const comecaFrase = /(?:^|[.!?\n])[\s*_•◦·\-–—>\d)"“(]*$/u.test(antes);
  const primeira = original[0] === original[0].toUpperCase();
  return (sigla ? comecaFrase : primeira) ? troca[0].toUpperCase() + troca.slice(1) : troca;
}

export interface TextoDoDono {
  texto: string;
  /** As palavras que ficaram e a loja não devia ler, uma por vez que aparecem. Só o nome da lista, nunca a frase. */
  palavras: string[];
}

/** O texto da IA na língua do dono: faz as trocas seguras e conta as palavras que ficaram. */
export function falarComoODono(texto: string, opcoes: OpcoesDoDicionario = {}): TextoDoDono {
  const palavras: string[] = [];
  let saida = '';
  let daqui = 0;
  for (const a of acharPalavras(texto, opcoes)) {
    if (!a.palavra.segura) {
      palavras.push(a.palavra.nome);
      continue;
    }
    const original = texto.slice(a.de, a.ate);
    const antes = texto.slice(0, a.de);
    saida += texto.slice(daqui, a.de) + comAMesmaMaiuscula(a.palavra.segura(dobrar(original).toLowerCase()), original, antes);
    daqui = a.ate;
  }
  return { texto: saida + texto.slice(daqui), palavras };
}

// ─────────────────────────────────────────────────────── os nomes do cadastro, no que as consultas devolveram

/** O campo que guarda um nome escrito pela loja ou por quem vende a ela. Os títulos e as frases são do Regem: ficam de fora. */
const CAMPO_DE_NOME = /nome|produto|insumo|ingrediente|fornecedor|cliente|pessoa|colaborador|categoria|marca|^item$|^loja$/i;
const NOMES_MAX = 60;
const NOME_MAX = 90;

/**
 * Os nomes do cadastro que têm uma palavra do dicionário dentro ("Combo Opus", "Token Burger"). O nome que é a própria palavra ("CMV",
 * "Servidor da loja") é rótulo nosso, e muda como o resto.
 */
export function nomesComPalavra(resultados: readonly unknown[]): string[] {
  const nomes = new Set<string>();
  const ver = (valor: unknown, campo: string, fundo: number): void => {
    if (fundo > 8 || nomes.size >= NOMES_MAX || valor == null) return;
    if (typeof valor === 'string') {
      if (valor.length > NOME_MAX || !CAMPO_DE_NOME.test(campo)) return;
      const dobrado = dobrar(valor.trim());
      const tem = DICIONARIO_DO_DONO.some((p) => achar(p.procura, dobrado).some(([de, ate]) => ate - de < dobrado.length));
      if (tem) nomes.add(valor.trim());
      return;
    }
    if (Array.isArray(valor)) for (const v of valor) ver(v, campo, fundo + 1);
    else if (typeof valor === 'object') for (const [k, v] of Object.entries(valor as Record<string, unknown>)) ver(v, k, fundo + 1);
  };
  for (const r of resultados) ver(r, '', 0);
  return [...nomes];
}
