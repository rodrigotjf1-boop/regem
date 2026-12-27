import { contaDosPratos, quantoVaiNoPrato, type EstruturaDasFichas, type Prato } from '../fichas/custo-do-prato';
import type { ProdutoDaConab } from './conab';
import type { InsumoDoPreco } from './insumos-da-loja.leitura';
import {
  ALTA_SEM_MERCADO, aMaisPorMes, medidasDoPreco, mercadoDoPeriodo, mudancaDoPreco, notaDeAntes, porCento, situacoesDoPreco, ultimoPublicado, type Medida,
  type Mercado, type Mudanca, type Publicado, type Regua, type Situacao,
} from './preco-do-insumo';
import {
  avisoDoPreco, doEstado, maiuscula, mercadoPorExtenso, mudouPorExtenso, porQueDaSituacao, precoDe, precoPorExtenso, quemVende, topoDoPreco, type Topo,
} from './preco-do-insumo.textos';
import type { EstadoDoMercado, NotaLida, ProdutoPublicado, SerieDoMercado } from './precos-do-insumo.leitura';
import { embalagemDaCompra } from './quanto-pedir';
import { diaBr, emReais, porUnidade, quanto, quantoNoPrato } from './quanto-pedir.textos';

// O PREÇO DE CADA INSUMO COMO A PESSOA O VÊ: a linha de Estoque › Preços e a gaveta. Tudo aqui é conta e frase, sem banco; quem lê é
// `precos.service.ts`. A lista, a contagem de cada situação e a gaveta partem do mesmo `olhar`: não há duas réguas.

// ─── O que se olha ───────────────────────────────────────────────────────────

/** O que se leu de um insumo que tem ao menos uma nota com preço. */
export type LidoDoInsumo = {
  insumo: InsumoDoPreco;
  /** Da mais antiga para a mais nova. */
  notas: readonly NotaLida[];
  /** Em reais, no mês. */
  gasto: number;
  /** O preço público do produto que a pessoa confirmou, no estado da loja. */
  serie: SerieDoMercado | null;
};
export type Quadro = {
  hoje: string;
  /** Tudo o que se gastou com insumos no mês, em reais. */
  gastoTotal: number;
  regua: Regua;
  estado: EstadoDoMercado;
};

export type PrecoOlhado = LidoDoInsumo & {
  medida: Medida;
  outra: Medida | null;
  mudanca: Mudanca | null;
  mercado: Mercado | null;
  ultimo: (Publicado & { velho: boolean }) | null;
  /** A parte dele no gasto com insumos. */
  peso: number;
  /** De quem se comprou e de quem se pode comprar. */
  vendem: string[];
  situacoes: Situacao[];
};

export function olhar(l: LidoDoInsumo, q: Quadro): PrecoOlhado {
  const { insumo, notas, serie } = l;
  const [ultima, anterior] = [notas[notas.length - 1], notas[notas.length - 2]];
  const [medida, outra] = medidasDoPreco(insumo.unidade, embalagemDaCompra(insumo.unidade, insumo.conversoes, [...notas].reverse().map((n) => n.quantidade)));
  const mudanca = mudancaDoPreco(notas);
  const mercado = serie && anterior ? mercadoDoPeriodo(serie.serie, anterior.dia, ultima.dia) : null;
  const peso = q.gastoTotal > 0 ? l.gasto / q.gastoTotal : 0;
  const vendem = [
    ...new Map([
      ...insumo.vendem.map((f) => [f.id, f.nome] as const),
      ...notas.flatMap((n) => (n.fornecedor ? [[n.fornecedorId ?? `nota:${n.fornecedor}`, n.fornecedor] as const] : [])),
    ]).values(),
  ];
  return {
    ...l, medida, outra: outra ?? null, mudanca, mercado, peso, vendem,
    ultimo: serie ? ultimoPublicado(serie.serie, q.hoje) : null,
    situacoes: situacoesDoPreco({ mudanca, mercado, fornecedores: vendem.length, peso, umSoDeProposito: deProposito(insumo, q.hoje) }, q.regua),
  };
}
const deProposito = (i: InsumoDoPreco, hoje: string): boolean => !!i.umSo && i.umSo.ate >= hoje;
/** O preço de uma nota na medida em que a tela o mostra. */
const naMedida = (n: Pick<NotaLida, 'preco'>, m: Medida): string => precoPorExtenso(n.preco * m.fator);
const ligado = (i: InsumoDoPreco): boolean => i.mercado.fonte === 'semanal' || i.mercado.fonte === 'ceasa';

/** As que pedem um olhar primeiro, a que mais pesa no gasto na frente; depois, pelo nome. O id desempata (V168). */
export const naOrdem = (precos: readonly PrecoOlhado[]): PrecoOlhado[] => {
  const pede = (p: PrecoOlhado) => (p.situacoes[0] === 'sem_novidade' ? 0 : 1);
  return [...precos].sort(
    (a, b) =>
      pede(b) - pede(a) || (pede(a) ? b.gasto - a.gasto : 0) || a.insumo.nome.localeCompare(b.insumo.nome, 'pt-BR') || (a.insumo.id < b.insumo.id ? -1 : 1),
  );
};

// ─── A lista ─────────────────────────────────────────────────────────────────

export type PrecoNaLista = {
  itemId: string;
  nome: string;
  /** De quem foi a última nota. */
  fornecedor: string | null;
  /** "R$ 39,90" e "o kg, 07/01" */
  ultima: { preco: string; de: string };
  /** "Subiu 12%"; `antes`: "R$ 35,60", nulo com uma nota só. */
  mudou: { texto: string; antes: string | null };
  mercado: { texto: string; de: string };
  /** Há um produto parecido na Conab, e ninguém disse ainda se é ele. */
  aConfirmar: boolean;
  situacoes: Situacao[];
  porQue: string;
  /** A frase da faixa, depois do nome; nula quando não há o que olhar. */
  aviso: string | null;
};
export type ListaDosPrecos = {
  precos: PrecoNaLista[];
  /** Nenhum dos produtos ligados tem preço público novo: o que isso muda. */
  semPrecoNovo: string | null;
  /** Por que não há preço público nenhum: falta o estado da loja, ou elas estão em estados diferentes. */
  semMercado: string | null;
};

/** `parecido`: o produto da Conab que pode ser este insumo, se ninguém disse nada. */
export function naListaDosPrecos(p: PrecoOlhado, q: Quadro, parecido: ProdutoDaConab | null): PrecoNaLista {
  const ultima = p.notas[p.notas.length - 1];
  const anterior = p.notas[p.notas.length - 2];
  return {
    itemId: p.insumo.id,
    nome: p.insumo.nome,
    fornecedor: ultima.fornecedor,
    ultima: { preco: naMedida(ultima, p.medida), de: `${porUnidade(p.medida.unidade)}, ${diaBr(ultima.dia)}` },
    mudou: { texto: mudouPorExtenso(p.mudanca?.muda ?? null), antes: anterior ? naMedida(anterior, p.medida) : null },
    mercado: colunaDoMercado(p, q.estado, parecido),
    aConfirmar: !!parecido,
    situacoes: p.situacoes,
    porQue: porQueDaSituacao(p.situacoes[0], p),
    aviso: avisoDoPreco(p.situacoes[0], p),
  };
}

function colunaDoMercado(p: PrecoOlhado, estado: EstadoDoMercado, parecido: ProdutoDaConab | null): { texto: string; de: string } {
  if (estado.motivo && p.insumo.mercado.fonte !== 'nenhum')
    return estado.motivo === 'sem_estado' ? { texto: 'Falta o estado', de: 'o da loja' } : { texto: 'Escolha uma loja', de: 'os estados são diferentes' };
  if (parecido) return { texto: 'Falta confirmar', de: `${parecido.nome}?` };
  return ligado(p.insumo) ? mercadoPorExtenso(p.mercado, p.ultimo, p.serie?.unidade ?? '') : mercadoPorExtenso(null, null, null);
}

export const SEM_MERCADO: Readonly<Record<'sem_estado' | 'estados_diferentes', string>> = {
  sem_estado: 'Falta o estado da loja: é por ele que a Conab publica os preços. Preencha em Configurações › Loja.',
  estados_diferentes: 'As lojas estão em estados diferentes, e o preço público é de cada estado. Escolha uma loja para comparar.',
};

/** A faixa "A Conab não publicou preço novo": só quando ela vale para todos os ligados. Um só atrasado, a linha dele já diz. */
export function semPrecoNovo(precos: readonly PrecoOlhado[], estado: EstadoDoMercado): string | null {
  const ligados = precos.filter((p) => ligado(p.insumo));
  if (!estado.uf || !ligados.length || ligados.some((p) => p.ultimo && !p.ultimo.velho)) return null;
  const ultimo = ligados.flatMap((p) => (p.ultimo ? [p.ultimo.data] : [])).sort().pop();
  return `${ultimo ? `O último é de ${diaBr(ultimo)}.` : `Ainda não há nenhum para o estado ${doEstado(estado.uf)}.`} Até sair outro, comparo só com as suas notas e aviso a partir de ${ALTA_SEM_MERCADO}%.`;
}

// ─── A gaveta ────────────────────────────────────────────────────────────────

export type NotaNaGaveta = {
  dia: string;
  preco: string;
  /** "Subiu 12%", "Igual"; a mais antiga das que aparecem, "Primeira da lista". */
  mudou: string;
  /** O tamanho da barra: 100 é a mais cara. */
  parte: number;
  /** Só quando as notas são de mais de um. */
  fornecedor: string | null;
  /** A nota já saiu, e a mercadoria ainda não entrou no estoque. */
  aCaminho: boolean;
};
export type ProdutoProposto = Pick<ProdutoPublicado, 'fonte' | 'chave' | 'nome'> & { preco: string };
export type MercadoNaGaveta = {
  /** O produto da Conab que a pessoa confirmou. */
  ligado: { nome: string; quem: string } | null;
  /** Alguém disse que ele não tem preço público. */
  dispensado: string | null;
  antes: { preco: string; de: string } | null;
  agora: { preco: string; de: string } | null;
  /** "Subiu 3%", no mesmo período das duas notas. */
  mudou: string | null;
  /** O que falta para comparar, ou o que este preço é. */
  dica: string | null;
  /** Os que podem ser ele, enquanto ninguém disse nada. */
  propostas: ProdutoProposto[];
};
export type PratoNaGaveta = {
  nome: string;
  /** Só com mais de uma loja à vista. */
  loja: string | null;
  /** "120 g" */
  leva: string;
  vende: string;
  custo: { antes: string; agora: string };
  sobra: { antes: string; agora: string };
};
export type PratosNaGaveta = {
  /** De qual venda são o preço e a embalagem: a do balcão ou, se o insumo só vai nela, a do delivery. */
  onde: string;
  linhas: PratoNaGaveta[];
  outros: string | null;
};
export type PrecoNaGaveta = {
  itemId: string;
  nome: string;
  fornecedor: string | null;
  /** "o kg", "o balde de 18 litros": a medida de todos os preços daqui. */
  por: string;
  topo: Topo;
  situacoes: Situacao[];
  notas: NotaNaGaveta[];
  /** "A caixa de 4 kg sai a R$ 159,60." */
  tambem: string | null;
  mercado: MercadoNaGaveta;
  /** Nulo: o preço não mudou, ou nenhum prato leva o insumo. */
  pratos: PratosNaGaveta | null;
  mes: {
    /** Nulo: o preço não mudou. `valor` nulo: não há consumo gravado para fazer a conta. */
    aMais: { rotulo: string; valor: string | null; conta: string } | null;
    peso: { valor: string; conta: string };
    quemVende: string;
  };
  /** "É de propósito", com quem anotou e até quando. */
  umSo: string | null;
};

/** O que só a gaveta lê. */
export type ParaAGaveta = {
  /** Quanto se usa por dia, na unidade do estoque; nulo sem saída gravada. */
  usoPorDia: number | null;
  pratos: PratosNaGaveta | null;
  propostas: readonly ProdutoPublicado[];
  /** O dia, no relógio da loja, de um instante gravado. */
  diaDe: (em: string) => string;
};

/** Os dois preços que a gaveta compara, por unidade do estoque; `desde`: o dia do primeiro, quando não é a nota anterior. */
export function precosComparados(p: PrecoOlhado): { antes: number; agora: number; desde: string | null } | null {
  const i = notaDeAntes(p.mudanca, p.situacoes[0], p.notas.length);
  if (i === null) return null;
  const [antes, agora] = [p.notas[i], p.notas[p.notas.length - 1]];
  return mudancaDoPreco([antes, agora])?.muda ? { antes: antes.preco, agora: agora.preco, desde: i < p.notas.length - 2 ? antes.dia : null } : null;
}

export function naGavetaDoPreco(p: PrecoOlhado, q: Quadro, o: ParaAGaveta): PrecoNaGaveta {
  const ultima = p.notas[p.notas.length - 1];
  const comprado = (m: Medida) => (m.embalagem ? `${m.unidade} de ${quanto(m.fator, p.insumo.unidade)}` : m.unidade);
  return {
    itemId: p.insumo.id,
    nome: p.insumo.nome,
    fornecedor: ultima.fornecedor,
    por: porUnidade(comprado(p.medida)),
    topo: topoDoPreco(p.situacoes[0], { ...p, uf: q.estado.uf, ligado: ligado(p.insumo) }),
    situacoes: p.situacoes,
    notas: notasNaGaveta(p),
    tambem: p.outra ? `${maiuscula(porUnidade(comprado(p.outra)))} sai a ${naMedida(ultima, p.outra)}.` : null,
    mercado: mercadoNaGaveta(p, q.estado, o),
    pratos: o.pratos,
    mes: { aMais: aMais(p, o.usoPorDia), peso: pesoNoGasto(p, q), quemVende: quemVende(p.vendem) },
    umSo:
      deProposito(p.insumo, q.hoje) && p.vendem.length === 1
        ? `Um fornecedor só, por escolha da loja. ${assinado('Anotado', p.insumo.umSo!, o)} Volto a perguntar em ${diaBr(p.insumo.umSo!.ate)}.`
        : null,
  };
}

/** "Confirmado por Renata em 12/01." */
const assinado = (o_que: string, { quem, em }: { quem: string | null; em: string | null }, o: Pick<ParaAGaveta, 'diaDe'>): string =>
  `${o_que}${quem ? ` por ${quem}` : ''}${em ? ` em ${diaBr(o.diaDe(em))}` : ''}.`;

function notasNaGaveta(p: PrecoOlhado): NotaNaGaveta[] {
  const maior = Math.max(...p.notas.map((n) => n.preco));
  const varios = new Set(p.notas.map((n) => n.fornecedor)).size > 1;
  return p.notas.map((n, i) => ({
    dia: diaBr(n.dia),
    preco: naMedida(n, p.medida),
    mudou: i ? mudouPorExtenso(mudancaDoPreco([p.notas[i - 1], n])?.muda ?? 0) : 'Primeira da lista',
    parte: Math.max(1, Math.round((n.preco / maior) * 100)),
    fornecedor: varios ? n.fornecedor : null,
    aCaminho: n.origem === 'sefaz',
  }));
}

export const comoProposta = (x: ProdutoPublicado): ProdutoProposto => ({
  fonte: x.fonte, chave: x.chave, nome: x.nome, preco: `${precoDe(x.preco, x.unidade)}, ${diaBr(x.data)}`,
});

function mercadoNaGaveta(p: PrecoOlhado, estado: EstadoDoMercado, o: ParaAGaveta): MercadoNaGaveta {
  const escolha = p.insumo.mercado;
  const vazio: MercadoNaGaveta = { ligado: null, dispensado: null, antes: null, agora: null, mudou: null, dica: null, propostas: [] };
  if (escolha.fonte === 'nenhum') return { ...vazio, dispensado: `${assinado('Marcado', escolha, o)} Ele não tem preço público, e comparo só com as suas notas.` };
  const daqui = ligado(p.insumo) ? { ...vazio, ligado: { nome: escolha.nome ?? '', quem: assinado('Confirmado', escolha, o) } } : vazio;
  if (estado.motivo) return { ...daqui, dica: SEM_MERCADO[estado.motivo] };
  if (!daqui.ligado) return { ...vazio, propostas: o.propostas.map(comoProposta) };

  const unidade = p.serie?.unidade ?? '';
  const publicado = (x: Publicado) => ({ preco: precoDe(x.preco, unidade), de: diaBr(x.data) });
  const termometro = `Preço ${p.serie?.nivel === 'varejo' ? 'no varejo' : 'no atacado'} ${doEstado(estado.uf)}, sem marca. Serve de termômetro.`;
  if (p.mercado) return { ...daqui, antes: publicado(p.mercado.antes), agora: publicado(p.mercado.agora), mudou: mudouPorExtenso(p.mercado.muda), dica: termometro };
  if (!p.ultimo) return { ...daqui, dica: `A Conab ainda não publicou o preço dele para o estado ${doEstado(estado.uf)}.` };
  if (p.ultimo.velho) return { ...daqui, dica: `Sem dado novo. O último é de ${diaBr(p.ultimo.data)}: ${precoDe(p.ultimo.preco, unidade)}.` };
  return { ...daqui, agora: publicado(p.ultimo), dica: `Falta publicação do período das suas notas para dizer quanto mudou. ${termometro}` };
}

function aMais(p: PrecoOlhado, usoPorDia: number | null): PrecoNaGaveta['mes']['aMais'] {
  const c = precosComparados(p);
  if (!c) return null;
  const rotulo = c.agora > c.antes ? 'A mais por mês' : 'A menos por mês';
  if (!usoPorDia) return { rotulo, valor: null, conta: 'Sem saída gravada nas últimas semanas, não dá para dizer.' };
  return {
    rotulo,
    valor: emReais(Math.abs(aMaisPorMes(usoPorDia, c.antes, c.agora))),
    conta: `${quanto(Math.round(usoPorDia * 100) / 100, p.insumo.unidade)} por dia, 30 dias${c.desde ? `, contra o preço de ${diaBr(c.desde)}` : ''}`,
  };
}

const pesoNoGasto = (p: PrecoOlhado, q: Quadro): { valor: string; conta: string } =>
  p.gasto > 0
    ? { valor: porCento(p.peso) ? `${porCento(p.peso)}%` : 'Menos de 1%', conta: `${emReais(Math.round(p.gasto * 100))} de ${emReais(Math.round(q.gastoTotal * 100))} em 30 dias` }
    : { valor: '0%', conta: 'Nenhuma compra nos últimos 30 dias' };

// ─── O prato que perdeu margem ───────────────────────────────────────────────

/** Quantos pratos a gaveta mostra: os que mais mudaram. */
const PRATOS_NA_TELA = 8;

export type ParaOsPratos = {
  estrutura: EstruturaDasFichas;
  pratos: readonly Prato[];
  /** O custo de hoje dos outros insumos, por unidade do estoque. */
  custoDe: (itemId: string) => number;
  insumo: Pick<InsumoDoPreco, 'id' | 'unidade'>;
  /** O preço do insumo nas duas notas que se comparam, por unidade do estoque. */
  antes: number;
  agora: number;
  /** O nome de cada loja, quando há mais de uma à vista. */
  lojas: ReadonlyMap<string, string>;
};

/**
 * O que a mudança do preço fez em cada prato que leva o insumo: a conta das Fichas técnicas feita duas vezes, com um preço e com o
 * outro. Prato sem o custo inteiro ou sem preço de venda não tem margem para mostrar, e é contado à parte. A embalagem que só vai no
 * delivery é olhada lá, com o preço do cardápio digital.
 */
export function pratosQueMudaram(o: ParaOsPratos): PratosNaGaveta | null {
  return noCanal(o, 'balcao') ?? noCanal(o, 'delivery');
}

function noCanal(o: ParaOsPratos, canal: 'balcao' | 'delivery'): PratosNaGaveta | null {
  const quantoLeva = quantoVaiNoPrato(o.estrutura, o.insumo.id, canal);
  const levam = o.pratos.map((p) => ({ p, leva: quantoLeva(p), venda: canal === 'balcao' ? p.precoCentavos : p.cardapioCentavos })).filter((x) => x.leva > 0);
  if (!levam.length) return null;
  const com = (preco: number) => contaDosPratos(o.estrutura, (id) => (id === o.insumo.id ? preco : o.custoDe(id)), canal);
  const [antes, agora] = [com(o.antes), com(o.agora)];
  const sobra = (venda: number, custo: number) => (1 - (custo * 100) / venda) * 100;
  const prontos = levam
    .map((x) => ({ ...x, antes: antes(x.p), agora: agora(x.p) }))
    .filter((x) => x.antes.completo && x.agora.completo && x.venda > 0)
    .map((x) => ({ ...x, sobras: [sobra(x.venda, x.antes.custo), sobra(x.venda, x.agora.custo)] as const }));
  const chave = (x: { p: Prato }) => `${x.p.produtoId}${x.p.variacaoId ?? ''}`;
  prontos.sort(
    (a, b) =>
      Math.abs(b.sobras[1] - b.sobras[0]) - Math.abs(a.sobras[1] - a.sobras[0]) || a.p.nome.localeCompare(b.p.nome, 'pt-BR') || (chave(a) < chave(b) ? -1 : 1),
  );
  const [aMaisDaLista, semMargem] = [Math.max(0, prontos.length - PRATOS_NA_TELA), levam.length - prontos.length];
  return {
    onde: canal === 'balcao' ? 'Pelo preço e pela embalagem do balcão.' : 'Ele só vai no delivery: o preço é o do cardápio digital.',
    linhas: prontos.slice(0, PRATOS_NA_TELA).map((x) => ({
      nome: x.p.nome,
      loja: (x.p.unidadeId && o.lojas.size > 1 && o.lojas.get(x.p.unidadeId)) || null,
      leva: quantoNoPrato(x.leva, o.insumo.unidade),
      vende: emReais(x.venda),
      custo: { antes: emReais(Math.round(x.antes.custo * 100)), agora: emReais(Math.round(x.agora.custo * 100)) },
      sobra: { antes: umaCasa(x.sobras[0]), agora: umaCasa(x.sobras[1]) },
    })),
    outros:
      [
        aMaisDaLista ? `Mais ${aMaisDaLista} ${aMaisDaLista === 1 ? 'prato leva' : 'pratos levam'} este insumo.` : '',
        semMargem ? `${semMargem} ${semMargem === 1 ? 'ficou' : 'ficaram'} de fora: falta o custo de um ingrediente ou o preço de venda.` : '',
      ]
        .filter(Boolean)
        .join(' ') || null,
  };
}
/** "65,3%" */
const umaCasa = (n: number): string => `${n.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
