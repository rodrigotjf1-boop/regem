import { emLista, quanto } from '../compras-prontas/quanto-pedir.textos';
import { diaCurto, diaInteiro } from '../cozinha/cozinha-textos';
import { somarDias } from '../perfil-cliente/calendario-regra';
import { somarMeses } from '../vencimento-regras/vencimento-regras';
import { chaveDoProduto } from './anvisa-csv';

// O QUE A ANVISA MANDOU RECOLHER × O QUE A LOJA COMPROU (fase S4 da "Segurança dos alimentos", SA-9 a SA-11; protótipo, aba "Quando dá
// problema"). Sem banco: a mesma conta na lista, na gaveta, no aviso e no Mister. A prova são os três recolhidos do protótipo, no HOJE dele.
//
// O CRUZAMENTO PEDE O PRODUTO **E** A MARCA. A lista da Anvisa não tem a marca numa coluna: ela vem no texto ("ORÉGANO, MARCA CAMPO FINO")
// ou é o nome da empresa. Do lado da loja, vale a marca que veio na compra; sem ela, as marcas do cadastro; sem elas, o nome do produto.
// Só o produto, sem a marca, não avisa: seria um alarme por dia. O LOTE a lista não traz, e por isso quem decide é quem lê a embalagem.
//
// NADA SAI DO ESTOQUE SOZINHO, e nenhum texto daqui manda usar nem jogar fora: o destino do que foi recolhido quem diz é o fabricante.

export interface AvisoGuardado {
  processo: string;
  produto: string;
  empresa: string | null;
  medida: string;
  risco: string | null;
  publicadoEm: string;
}
/** O produto do estoque, como a loja o cadastrou. */
export interface ProdutoDoEstoque {
  nome: string;
  nomeComercial: string | null;
  marcas: readonly string[];
}

/** Só as compras deste tempo contam. */
export const MESES_DE_COMPRA = 12;
/** A compra feita bem depois do recolhimento não é a mercadoria que a Anvisa mandou recolher. */
export const DIAS_DEPOIS = 60;

// ─── O produto e a marca ─────────────────────────────────────────────────────

const frase = (t: string): string => ` ${chaveDoProduto(t)} `;
/** Não distinguem um produto do outro. */
const COMUNS = new Set(
  (
    'de da do das dos com sem para em ou na no nas nos ao aos por tipo kg gr mg ml lt un und unidade pct pacote pote garrafa frasco lata vidro caixa cx embalagem ' +
    'saco sache balde fardo bag lote validade marca produto alimento tradicional nacional extra especial premium qualidade moido moida inteiro inteira fresco fresca ' +
    'resfriado resfriada congelado congelada seco seca desidratado desidratada po grao floco fatiado fatiada ralado ralada picado picada temperado temperada ' +
    'todo toda os as um uma granel'
  ).split(' '),
);
const SINONIMOS: Readonly<Record<string, string>> = {
  mucarela: 'mussarela', muzarela: 'mussarela', mozarela: 'mussarela', mozzarella: 'mussarela', muzzarela: 'mussarela', catchup: 'ketchup', katchup: 'ketchup', maizena: 'amido',
  aipim: 'mandioca', macaxeira: 'mandioca',
};
/** O plural vira o singular: pães e limões, amendoins, hambúrgueres e nozes, cereais e pastéis, potes. */
const PLURAIS: readonly [RegExp, string][] = [
  [/[ao]es$/, 'ao'],
  [/ns$/, 'm'],
  [/([aeiou][rz])es$/, '$1'],
  [/([aeou])is$/, '$1l'],
  [/s$/, ''],
];
function umaSo(p: string): string {
  const regra = p.length > 3 ? PLURAIS.find(([fim]) => fim.test(p)) : undefined;
  return regra ? p.replace(...regra) : p;
}
/** As palavras que dizem qual é o produto, fora as da marca. */
function palavras(t: string, menos: ReadonlySet<string> = new Set()): Set<string> {
  return new Set(
    chaveDoProduto(t)
      .split(' ')
      .filter((p) => p.length > 1 && !/\d/.test(p) && !menos.has(p))
      .map(umaSo)
      .map((p) => SINONIMOS[p] ?? p)
      .filter((p) => !COMUNS.has(p)),
  );
}
const contidas = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size > 0 && [...a].every((p) => b.has(p));

/** Onde a marca acaba no texto: no traço solto, no lote, na validade, no sabor e no peso. "BOM SABOR" e "DO VALE" são marcas inteiras. */
const DEPOIS_DA_MARCA =
  /\s(?:[-–—]\s|(?:lotes?|val|validade|embalage(?:m|ns)|fabricad[oa]s?|produzid[oa]s?|peso|conte[uú]do|cont[eé]m|registro)\b|sabor(?:es)?\s+\S|de\s+\d|\d+(?:[.,]\d+)?\s*(?:kg|g|gr|mg|ml|l|un|unidades?)\b).*$/i;
/** As marcas que o texto da Anvisa diz com todas as letras: "MARCA CAMPO FINO", "marcas Alfa e Beta". */
export function marcasDoAviso(produto: string): string[] {
  const m = /\bmarcas?\b\s*[:\-–—]?\s*["“'‘]?\s*([^,;.()"”/]{2,80})/i.exec(produto);
  if (!m) return [];
  const uma = m[1].replace(DEPOIS_DA_MARCA, '').trim();
  const varias = /^marcas/i.test(m[0]) ? uma.split(/\s+e\s+/i) : [];
  return [...new Set([uma, ...varias].map((t) => t.trim()).filter((t) => chaveDoProduto(t).length > 1))];
}

/** O texto fala da marca inteira ("TODOS OS SUPLEMENTOS DA MARCA X"), e não de um produto dela. */
const daMarcaInteira = (produto: string): boolean => /^\s*(?:tod[oa]s\s+[oa]s|quaisquer)\s+(?!lotes?\b)/i.test(produto);

/** O aviso preparado uma vez para ser comparado com todos os produtos de todas as lojas. */
export interface AvisoPreparado<A extends AvisoGuardado = AvisoGuardado> {
  aviso: A;
  texto: string;
  empresa: string;
  marcas: string[];
}
export const prepararAviso = <A extends AvisoGuardado>(aviso: A): AvisoPreparado<A> => {
  const marcas = marcasDoAviso(aviso.produto);
  // Com a marca escrita, o nome da empresa não decide: ela faz outras marcas, que ninguém mandou recolher.
  return { aviso, texto: frase(aviso.produto), empresa: marcas.length ? '' : frase(aviso.empresa ?? ''), marcas: marcas.map(frase) };
};

/** A marca que bate, como a loja a escreve. `daCompra`: a que veio na compra; com ela dita, as do cadastro não valem. */
export function marcaQueBate(a: AvisoPreparado, p: ProdutoDoEstoque, daCompra: string | null): string | null {
  const bate = (daCompra ? [daCompra] : p.marcas).find((m) => {
    const f = frase(m);
    return f.trim().length > 1 && (a.texto.includes(f) || a.empresa.includes(f) || a.marcas.some((x) => f.includes(x)));
  });
  if (bate || daCompra) return bate ?? null;
  const nomes = [frase(p.nome), frase(p.nomeComercial ?? '')];
  const noNome = marcasDoAviso(a.aviso.produto).find((m) => nomes.some((n) => n.includes(frase(m))));
  return noNome ?? null;
}

/** O produto é o mesmo? Tudo o que distingue um dos dois tem de estar no outro ("Leite de coco" não é "Leite integral"). */
export function mesmoProduto(a: AvisoPreparado, p: ProdutoDoEstoque, marca: string): boolean {
  const { produto } = a.aviso;
  if (daMarcaInteira(produto)) return true;
  const daMarca = new Set([marca, ...marcasDoAviso(produto)].flatMap((m) => chaveDoProduto(m).split(' ')));
  const [antes, depois] = produto.split(/\bmarcas?\b/i, 2);
  const doAviso = [antes, depois ?? '', produto].map((t) => palavras(t, daMarca)).find((x) => x.size);
  if (!doAviso) return true; // só a marca, sem dizer o produto
  return [p.nome, p.nomeComercial ?? ''].map((n) => palavras(n, daMarca)).some((x) => contidas(x, doAviso) || contidas(doAviso, x));
}

// ─── O que a loja comprou e o que sobra ──────────────────────────────────────

export interface CompraDoProduto {
  dia: string;
  quantidade: number;
  marca: string | null;
  fornecedor: string | null;
  /** Os lotes desta compra no sistema: o código do fabricante e quanto resta. Sem lote guardado, `null`: não se sabe quanto resta dela. */
  lotes: readonly { codigo: string | null; sobra: number }[] | null;
}
/** As compras que podem ser da mercadoria recolhida: dos últimos 12 meses, até dois meses depois do aviso, e da marca. */
export function comprasDoAviso(a: AvisoPreparado, p: ProdutoDoEstoque, compras: readonly CompraDoProduto[], hoje: string): { marca: string; compras: CompraDoProduto[] } | null {
  const [de, ate] = [somarMeses(hoje, -MESES_DE_COMPRA), somarDias(a.aviso.publicadoEm, DIAS_DEPOIS)];
  let marca: string | null = null;
  const dela = compras.filter((c) => {
    if (c.dia < de || c.dia > ate) return false;
    const m = marcaQueBate(a, p, c.marca);
    if (!m || !mesmoProduto(a, p, m)) return false;
    marca ??= m;
    return true;
  });
  return marca ? { marca, compras: dela.sort((x, y) => (x.dia < y.dia ? -1 : x.dia > y.dia ? 1 : 0)) } : null;
}

export interface ItemComprado {
  id: string;
  produto: ProdutoDoEstoque;
  compras: readonly CompraDoProduto[];
}
/** O que foi recolhido e a loja comprou: um por produto do estoque e processo da Anvisa. */
export interface Cruzado {
  itemId: string;
  processo: string;
  marca: string;
  publicadoEm: string;
  /** O que a Anvisa escreveu de cada produto deste processo que bate com o da loja, o mais novo primeiro. */
  textos: string[];
  empresa: string | null;
  medida: string;
  risco: string | null;
}
export const TEXTOS_GUARDADOS = 10;
const palavrasDaBusca = (t: string): string[] => chaveDoProduto(t).split(' ').filter((p) => p.length > 1 && !COMUNS.has(p));

/**
 * Todos os avisos contra tudo o que a loja comprou. Os avisos entram num índice pelas palavras (a marca em comum é condição): são milhares
 * de avisos e centenas de produtos, e comparar cada um com cada um seria o trabalho de uma loja grande repetido por empresa.
 */
export function prepararLista<A extends AvisoGuardado>(avisos: readonly A[]): (itens: readonly ItemComprado[], hoje: string) => Cruzado[] {
  const porPalavra = new Map<string, Set<AvisoPreparado<A>>>();
  for (const aviso of avisos) {
    const a = prepararAviso(aviso);
    for (const p of palavrasDaBusca(`${aviso.produto} ${aviso.empresa ?? ''}`)) {
      const lista = porPalavra.get(p);
      if (lista) lista.add(a);
      else porPalavra.set(p, new Set([a]));
    }
  }
  return (itens, hoje) => {
    const achados = new Map<string, Cruzado>();
    for (const i of itens) {
      const dizeres = [i.produto.nome, i.produto.nomeComercial ?? '', ...i.produto.marcas, ...i.compras.map((c) => c.marca ?? '')].join(' ');
      const candidatos = new Set(palavrasDaBusca(dizeres).flatMap((p) => [...(porPalavra.get(p) ?? [])]));
      for (const a of candidatos) {
        const dela = comprasDoAviso(a, i.produto, i.compras, hoje);
        if (!dela) continue;
        const { processo, publicadoEm, produto, empresa, medida, risco } = a.aviso;
        const id = `${i.id}|${processo}`;
        const antes = achados.get(id);
        if (!antes) {
          achados.set(id, { itemId: i.id, processo, marca: dela.marca, publicadoEm, textos: [produto], empresa, medida, risco });
          continue;
        }
        const maisNovo = publicadoEm > antes.publicadoEm;
        if (maisNovo) Object.assign(antes, { publicadoEm, empresa, medida, risco });
        if (!antes.textos.includes(produto)) antes.textos = (maisNovo ? [produto, ...antes.textos] : [...antes.textos, produto]).slice(0, TEXTOS_GUARDADOS);
      }
    }
    return [...achados.values()].sort((x, y) => (x.publicadoEm === y.publicadoEm ? (x.itemId + x.processo < y.itemId + y.processo ? -1 : 1) : x.publicadoEm > y.publicadoEm ? -1 : 1));
  };
}

/**
 * As compras de um aviso que a loja já tem guardado, pelo que a Anvisa escreveu nele. `achadoEm` é o dia em que o aviso chegou à loja: os 12
 * meses contam dali, e a compra que fez o aviso nascer não some da tela com o passar dos meses.
 */
export function comprasDoRecolhido(
  r: { textos: readonly string[]; empresa: string | null; publicadoEm: string }, p: ProdutoDoEstoque, compras: readonly CompraDoProduto[], achadoEm: string,
): CompraDoProduto[] {
  const delas = new Set(
    r.textos.flatMap((produto) => {
      const a = prepararAviso({ processo: '', produto, empresa: r.empresa, medida: '', risco: null, publicadoEm: r.publicadoEm });
      return comprasDoAviso(a, p, compras, achadoEm)?.compras ?? [];
    }),
  );
  return compras.filter((c) => delas.has(c)).sort((x, y) => (x.dia < y.dia ? -1 : x.dia > y.dia ? 1 : 0));
}

/** `quanto` nulo: não dá para saber quanto sobra DESTA marca, e `ate` é o máximo que pode ser. */
export type Sobra = { quanto: number; ate: null } | { quanto: null; ate: number };
export function sobraDaCompra(compras: readonly CompraDoProduto[], saldo: number): Sobra {
  const limpo = (n: number) => Number(Math.max(0, n).toPrecision(12));
  if (compras.every((c) => c.lotes)) return { quanto: limpo(compras.flatMap((c) => c.lotes ?? []).reduce((s, l) => s + Math.max(0, l.sobra), 0)), ate: null };
  if (saldo <= 0) return { quanto: 0, ate: null };
  return { quanto: null, ate: limpo(Math.min(saldo, compras.reduce((s, c) => s + c.quantidade, 0))) };
}

// ─── A situação ──────────────────────────────────────────────────────────────

/** O que quem leu a embalagem respondeu. */
export const RESPOSTAS_DO_LOTE = ['recolhido', 'outro', 'ilegivel'] as const;
export type RespostaDoLote = (typeof RESPOSTAS_DO_LOTE)[number];
export const NOME_DA_RESPOSTA: Record<RespostaDoLote, { nome: string; efeito: string }> = {
  recolhido: { nome: 'É um dos lotes recolhidos', efeito: 'Fica separado até o fabricante dizer o destino' },
  outro: { nome: 'Não está na resolução', efeito: 'O produto volta para a cozinha' },
  ilegivel: { nome: 'Não dá para ler o lote', efeito: 'Continua separado' },
};
export interface ConferenciaDoLote {
  resposta: RespostaDoLote;
  lote: string | null;
  quem: string;
  dia: string;
  /** A publicação que a pessoa tinha na frente. */
  publicadoEm: string;
}

export const SITUACOES_DO_RECOLHIDO = ['confira', 'separado', 'outro', 'acabou'] as const;
export type SituacaoDoRecolhido = (typeof SITUACOES_DO_RECOLHIDO)[number];
export const NOME_DO_RECOLHIDO: Record<SituacaoDoRecolhido, string> = {
  confira: 'Confira o lote',
  separado: 'Separado',
  outro: 'Não é o seu lote',
  acabou: 'Já tinha acabado',
};

/**
 * A conferência vale para o que a pessoa viu: a Anvisa publicou de novo no mesmo processo (outros lotes), ou chegou mais do mesmo produto
 * depois dela, e o lote se confere outra vez.
 */
export const conferenciaVale = (c: ConferenciaDoLote | null, publicadoEm: string, compras: readonly { dia: string }[]): boolean =>
  !!c && c.publicadoEm >= publicadoEm && !compras.some((x) => x.dia > c.dia);

export function situacaoDoRecolhido(p: { conferencia: ConferenciaDoLote | null; publicadoEm: string; compras: readonly { dia: string }[]; sobra: Sobra }): SituacaoDoRecolhido {
  if (p.conferencia && conferenciaVale(p.conferencia, p.publicadoEm, p.compras)) return p.conferencia.resposta === 'outro' ? 'outro' : 'separado';
  return p.sobra.quanto === 0 ? 'acabou' : 'confira';
}

/** Quantas etiquetas "NÃO USAR": uma por unidade inteira; do que se mede em peso ou volume, uma por pacote que a pessoa separar. */
export const ETIQUETAS_NO_MAXIMO = 30;
export function etiquetasNaoUsar(sobra: Sobra, unidade: string): number {
  const n = sobra.quanto ?? sobra.ate;
  return /^(un|und|unid|unidade|unidades|pote|pacote|garrafa|lata|frasco|vidro|caixa|saco|bandeja|fardo|balde|pe[cç]a)s?$/i.test(unidade.trim())
    ? Math.min(ETIQUETAS_NO_MAXIMO, Math.max(1, Math.ceil(n - 1e-9)))
    : 1;
}

// ─── O que se lê ─────────────────────────────────────────────────────────────

export const naLoja = (s: Sobra, unidade: string): string =>
  s.quanto === null ? `Até ${quanto(s.ate, unidade)}` : s.quanto > 0 ? `${s.quanto < 2 ? 'Sobra' : 'Sobram'} ${quanto(s.quanto, unidade)}` : 'Não sobrou';
export const compradoEm = (compras: readonly { dia: string }[]): string => `Comprado em ${emLista([...new Set(compras.map((c) => diaCurto(c.dia)))])}`;

export interface RecolhidoNaLoja {
  nome: string;
  marca: string;
  unidade: string;
  situacao: SituacaoDoRecolhido;
  sobra: Sobra;
  conferencia: ConferenciaDoLote | null;
  /** A conferência que valia e não vale mais, e por quê. */
  outraVez: 'publicou' | 'chegou' | null;
}
export const outraVez = (c: ConferenciaDoLote | null, publicadoEm: string, compras: readonly { dia: string }[]): RecolhidoNaLoja['outraVez'] =>
  !c || conferenciaVale(c, publicadoEm, compras) ? null : c.publicadoEm < publicadoEm ? 'publicou' : 'chegou';

export type Faixa = { tom: 'crit' | 'warn' | 'ok' | 'info'; titulo: string; texto: string };
/** O que o sistema sabe da quantidade, numa frase. */
export function oQueOSistemaDiz(r: Pick<RecolhidoNaLoja, 'sobra' | 'unidade'>): string {
  if (r.sobra.quanto === null) return `O estoque tem até ${quanto(r.sobra.ate, r.unidade)}, e o sistema não separa por lote`;
  return r.sobra.quanto > 0 ? `O sistema diz que ${r.sobra.quanto < 2 ? 'sobra' : 'sobram'} ${quanto(r.sobra.quanto, r.unidade)}` : 'O sistema diz que não sobrou';
}
const minuscula = (t: string): string => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const maiuscula = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
export const nomeEMarca = (r: Pick<RecolhidoNaLoja, 'nome' | 'marca'>): string => {
  const nome = minuscula(r.nome);
  return frase(r.nome).includes(frase(r.marca)) ? nome : `${nome} ${r.marca}`;
};

/** O alto da lista: o que pede alguém agora. */
export function faixaDosRecolhidos(lista: readonly RecolhidoNaLoja[]): Faixa | null {
  const pedem = lista.filter((r) => r.situacao === 'confira');
  if (!pedem.length) return null;
  if (pedem.length > 1)
    return { tom: 'crit', titulo: `Separe ${pedem.length} produtos`, texto: `${maiuscula(emLista(pedem.map(nomeEMarca)))}. A lista da Anvisa não traz o lote: confira na embalagem.` };
  const [r] = pedem;
  return { tom: 'crit', titulo: `Separe: ${nomeEMarca(r)}`, texto: `${oQueOSistemaDiz(r)}. A lista da Anvisa não traz o lote: confira na embalagem.` };
}

/** O alto da gaveta. */
export function topoDoRecolhido(r: RecolhidoNaLoja): Faixa {
  if (r.situacao === 'confira') {
    const de = r.outraVez === 'publicou' ? 'A Anvisa publicou de novo depois da última conferência. ' : r.outraVez === 'chegou' ? 'Chegou mais depois da última conferência. ' : '';
    return { tom: 'crit', titulo: r.sobra.quanto === null ? 'Separe o que tiver e confira o lote' : `Separe ${quanto(r.sobra.quanto, r.unidade)} e confira o lote`, texto: `${de}Até lá, ninguém usa.` };
  }
  if (r.situacao === 'acabou') return { tom: 'info', titulo: 'Já tinha acabado', texto: 'Fica guardado o dia da compra e os pratos, se alguém perguntar.' };
  const c = r.conferencia as ConferenciaDoLote;
  const quem = `Conferido por ${c.quem} em ${diaInteiro(c.dia)}.`;
  if (r.situacao === 'outro') return { tom: 'ok', titulo: 'O seu lote não está na lista', texto: quem };
  return { tom: 'warn', titulo: c.resposta === 'ilegivel' ? 'Separado: não deu para ler o lote' : 'Separado: é um dos lotes recolhidos', texto: `${quem} O destino quem diz é o fabricante.` };
}

// ─── A última leitura ────────────────────────────────────────────────────────

/** O que se sabe da lista: a última leitura que foi comparada com as compras desta empresa, e a última tentativa. */
export interface Leitura {
  leuEm: { dia: string; hora: string } | null;
  tentouEm: { dia: string; hora: string } | null;
  /** A última tentativa não valeu. */
  falhou: boolean;
  /** Está sendo lida agora. */
  lendo?: boolean;
  /** A lista já foi lida, e as compras daqui ainda não foram comparadas com ela. */
  porComparar?: boolean;
  /** O presidente desligou a leitura nesta loja. */
  desligada?: boolean;
}
const quandoLeu = (q: { dia: string; hora: string }, hoje: string): string => `${q.dia === hoje ? 'hoje' : q.dia === somarDias(hoje, -1) ? 'ontem' : `em ${diaInteiro(q.dia)}`}, às ${q.hora}`;
export interface LeituraDita {
  /** A lista de hoje foi lida: só assim "nada recolhido" pode ser dito. */
  emDia: boolean;
  tom: 'ok' | 'warn' | 'info';
  titulo: string;
  texto: string;
}
/**
 * O que a tela diz da leitura. "Nada foi recolhido" SÓ com uma leitura que valeu, hoje; sem ela, diz de quando é a última. `avisos`: quantos
 * recolhidos a loja tem (os da última leitura continuam valendo).
 */
export function leituraDita(l: Leitura, avisos: number, hoje: string): LeituraDita {
  const quantos = avisos === 0 ? 'não tinha nada que a loja comprou' : avisos === 1 ? 'tinha 1 aviso para você' : `tinha ${avisos} avisos para você`;
  const ultima = l.leuEm ? `A última leitura foi ${quandoLeu(l.leuEm, hoje)}, e ${quantos}.` : '';
  const com = (texto: string, antes = ''): string => [antes, ultima, texto].filter(Boolean).join(' ');
  if (l.desligada) return { emDia: false, tom: 'info', titulo: 'A leitura da lista da Anvisa está desligada', texto: com('Quem liga é o presidente, em Configurações › Cozinha e alimentos.') };
  if (l.lendo) return { emDia: false, tom: 'info', titulo: 'Lendo a lista da Anvisa', texto: com('', 'Leva mais ou menos um minuto.') };
  if (l.porComparar) return { emDia: false, tom: 'info', titulo: 'A lista ainda não foi comparada com as suas compras', texto: com('Eu comparo de novo na próxima hora.') };
  if (!l.leuEm) {
    return l.falhou
      ? { emDia: false, tom: 'warn', titulo: 'A lista da Anvisa ainda não abriu', texto: 'Nenhuma leitura deu certo até agora. Eu tento de novo todo dia de manhã.' }
      : { emDia: false, tom: 'info', titulo: 'A lista da Anvisa ainda não foi lida', texto: 'A primeira leitura é amanhã de manhã.' };
  }
  const quando = quandoLeu(l.leuEm, hoje);
  if (l.leuEm.dia === hoje)
    return avisos
      ? { emDia: true, tom: 'info', titulo: `Li a lista da Anvisa ${quando}`, texto: 'Volto a ler amanhã.' }
      : { emDia: true, tom: 'ok', titulo: 'Nada do que a loja comprou foi recolhido', texto: `Li a lista da Anvisa ${quando}. Volto a ler amanhã.` };
  if (l.tentouEm?.dia === hoje && l.falhou) return { emDia: false, tom: 'warn', titulo: 'A lista da Anvisa não abriu hoje', texto: ultima };
  return { emDia: false, tom: 'info', titulo: 'A lista de hoje ainda não foi lida', texto: ultima };
}
