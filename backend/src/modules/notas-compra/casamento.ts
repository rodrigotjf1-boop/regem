import { arredondarEstoque, chaveUnidade, fatorParaEstoque, type Conversao } from '../../common/conversao-unidade';
import {
  chaveDoDePara,
  conferirEmbalagens,
  conteudosDaEmbalagem,
  repeteOConteudo,
  sugerirInsumos,
  type ItemNoMister,
} from '../../common/nota-por-foto';
import { normalizarUnidade } from '../estoque/unidades';
import type { ItemDaNota } from './conferencia-da-nota';

// O CASAMENTO DA NOTA DE COMPRA COM O PEDIDO E COM O QUE CHEGOU (fase N2 das notas de compra pela SEFAZ; protótipo
// `mockups/regem-notas-de-compra-sefaz.html`, aba "Notas de compra"). Função pura: o serviço lê o banco (as notas sem resposta, os
// pedidos dos fornecedores delas, as conversões e a memória do fornecedor) e chama `casarNotas`; o teste chama direto.
//
// A REGRA, em poucas linhas:
//   1. O FORNECEDOR é o do cadastro com o MESMO CNPJ do emitente (sem pontuação, também o de letras). Sem ele, e sem nota dele já
//      confirmada antes, a nota é "Fornecedor desconhecido" — o Regem não procura pedido.
//   2. O PEDIDO (Estoque › Pedidos) é um do mesmo fornecedor, da loja da nota ou feito em "Todas as lojas" (V4), não cancelado,
//      criado de 45 dias antes da nota até 3 dias depois — ou, em qualquer data, o que traz o número (ou a chave) da nota no campo da
//      nota. O pedido que traz o número de OUTRA nota não serve. Cada pedido casa com UMA nota: os pares saem pela força (a
//      referência, depois os itens ligados e as quantidades iguais, depois o valor) e, no empate, pela data mais perto (ordem total,
//      V168).
//   3. ITEM A ITEM (só com a nota inteira, depois da Ciência): a memória do fornecedor (o de-para do Mister, pela chave do código
//      ou da descrição) primeiro; sem ela, o nome do produto do pedido mais parecido com a descrição, pelos DOIS nomes — o da ficha
//      e o comercial (V119). Dois produtos do pedido igualmente parecidos = dúvida, nunca um palpite.
//   4. A UNIDADE entra na conta (V40, V110): a conta lembrada do fornecedor vale só para a mesma unidade impressa; senão, a
//      conversão do cadastro do produto. A embalagem que a descrição contradiz ("MAIONESE 1KG" numa caixa de 6 kg, "6X350ML" num
//      fardo de 12), a fração de embalagem e a unidade que o cadastro não alcança viram DÚVIDA, pela MESMA conferência do Mister
//      (`conferirEmbalagens`, ERR-628 e ERR-1300) — o pedido não serve de prova (ele pode ter nascido da própria nota).
//   5. Comparar na unidade do estoque: a nota MAIS o que outra nota já confirmada cobrou da mesma linha (`jaCobrado`) contra o que
//      chegou (a conferência do pedido) — antes de chegar, contra o pedido — e o preço da nota contra o do pedido. A nota
//      CONFIRMADA no Regem segura a QUANTIDADE que cobrou de cada linha (`nota_compra.cobrado`, mig 612), não o pedido inteiro: a
//      entrega em duas notas (6 + 4 de 10) continua casando, e a mesma compra cobrada de novo passa do que chegou ("Já cobrado em
//      outra nota"). A nota que cobra MENOS do que chegou também é diferença ("Cobra menos do que chegou"); antes de chegar, menos
//      do que o pedido é a entrega em partes. A confirmada fora do Regem não diz o que cobrou (`cobrado` nulo) e não segura nada.
//      Sem a nota inteira (só o resumo, antes da Ciência), o casamento é só pelo fornecedor e pelo valor (a soma do pedido, ou a do
//      que chegou, com 1% ou R$ 0,50 de folga) — e o pedido com todas as linhas já cobradas inteiras não casa pelo valor.
//   6. A nota casa quando todo item bate (ou ainda não chegou); qualquer diferença ou dúvida = "Com diferença". Fica PRONTA para a
//      confirmação em lote (NS-4) só a que casou, inteira, com o pedido recebido e todo item batendo com o que chegou.

export const SITUACOES_DO_CASAMENTO = ['casou', 'diferenca', 'sem_pedido', 'desconhecido'] as const;
export type SituacaoDoCasamento = (typeof SITUACOES_DO_CASAMENTO)[number];

export type SituacaoDoItem =
  | 'bate'
  | 'a_mais' // a nota cobra mais do que chegou
  | 'a_mais_que_o_pedido' // ainda não chegou, e a nota cobra mais do que o pedido
  | 'ja_cobrado' // com o que outra nota já confirmada cobrou da linha, passa do que chegou (ou do pedido): a compra cobrada de novo?
  | 'a_menos' // a nota (com o já cobrado) cobra menos do que o recebimento conferiu
  | 'preco' // o preço da nota é outro que o do pedido
  | 'ainda_nao_chegou'
  | 'voltou_inteiro' // o recebimento conferiu zero
  | 'sem_pedido_nem_entrega' // o item da nota não está no pedido
  | 'duvida' // a conta da unidade (ou qual produto é) espera a pessoa
  | 'fora_do_estoque'; // a memória do fornecedor diz que a linha não entra no estoque (frete, serviço)

export interface ProdutoDoEstoque {
  id: string;
  nome: string;
  nomeComercial: string | null;
  /** A unidade do estoque (a do cadastro). */
  unidade: string;
  conversoes: Conversao[];
}

/** Uma linha do pedido: as quantidades e os preços na unidade do ESTOQUE. */
export interface LinhaDoPedido {
  id: string;
  produto: ProdutoDoEstoque;
  pedida: number;
  /** O preço do PEDIDO (o `custo_pedido` quando a conferência trocou pelo da nota; senão o `custo_unitario`). */
  precoPedido: number | null;
  /** O preço depois da conferência (o `custo_unitario`). */
  precoConferido: number | null;
  /** Null = ainda não conferido. */
  chegou: number | null;
  /** O que as notas CONFIRMADAS no Regem já cobraram desta linha (o `cobrado` delas), na unidade do estoque; null = nenhuma. */
  jaCobrado?: JaCobrado | null;
}

/** A quantidade da linha que outras notas confirmadas já cobraram, e os números delas (sem os zeros da frente). */
export interface JaCobrado {
  quantidade: number;
  notas: string[];
}

/** O que uma nota cobra de cada linha do pedido (gravado em `nota_compra.cobrado` quando ela é confirmada no Regem). */
export type CobradoDaNota = { linha: string; q: number }[];

export interface PedidoParaCasar {
  id: string;
  nome: string;
  unidadeId: string | null;
  fornecedorId: string;
  criadoEm: string;
  recebido: boolean;
  recebidoEm: string | null;
  notaRef: string | null;
  linhas: LinhaDoPedido[];
}

export interface NotaParaCasar {
  id: string;
  unidadeId: string;
  chave: string;
  /** O CNPJ (ou CPF) do emitente, sem pontuação: a chave da memória do fornecedor. */
  emitente: string;
  valor: number | null;
  emitidaEm: string | null;
  /** O(s) fornecedor(es) do cadastro com o CNPJ do emitente (vazio = nenhum). */
  fornecedores: string[];
  /** Conhecido pelo cadastro ou por nota dele já confirmada antes. */
  conhecido: boolean;
  /** A nota inteira (conferida) com os itens; false = só o resumo. */
  completa: boolean;
  itens: ItemDaNota[];
}

export type LembradoDoFornecedor = { itemId: string | null; fator: number | null; unidadeNota: string | null };
/** A memória de UM fornecedor (o de-para do Mister): a chave da linha (`chaveDoDePara`) → o insumo e a conta. */
export type MemoriaDoFornecedor = ReadonlyMap<string, LembradoDoFornecedor>;

export interface ItemCasado {
  numero: number;
  descricao: string;
  unidadeNaNota: string | null;
  quantidadeNaNota: number | null;
  linhaId: string | null;
  produtoId: string | null;
  produto: string | null;
  /** A unidade do estoque do produto ligado. */
  unidade: string | null;
  /** Quanto do estoque 1 unidade da nota vale (null = dúvida ou sem produto). */
  fator: number | null;
  /** Na unidade do estoque. */
  naNota: number | null;
  noPedido: number | null;
  chegou: number | null;
  /** O que outras notas confirmadas já cobraram da mesma linha do pedido (null = nenhuma). */
  jaCobrado: JaCobrado | null;
  /** R$ por unidade do estoque. */
  precoNaNota: number | null;
  precoNoPedido: number | null;
  situacao: SituacaoDoItem;
  duvida: string | null;
}

export type Diferenca =
  | { tipo: 'a_mais'; produto: string; unidade: string; naNota: number; chegou: number; valor: number | null }
  | { tipo: 'a_mais_que_o_pedido'; produto: string; unidade: string; naNota: number; noPedido: number }
  | { tipo: 'ja_cobrado'; produto: string; unidade: string; naNota: number; jaCobrado: number; notas: string[]; chegou: number | null; noPedido: number | null }
  | { tipo: 'a_menos'; produto: string; unidade: string; naNota: number; jaCobrado: number; notas: string[]; chegou: number }
  | { tipo: 'preco'; produto: string; unidade: string; precoNaNota: number; precoNoPedido: number; quantidade: number }
  | { tipo: 'voltou'; produto: string; unidade: string; naNota: number }
  | { tipo: 'sem_pedido'; descricao: string }
  | { tipo: 'duvida'; texto: string };

export interface Casamento {
  situacao: SituacaoDoCasamento;
  pedido: { id: string; nome: string; criadoEm: string; recebido: boolean; recebidoEm: string | null } | null;
  /** Como casou: pelo número da nota no pedido, pelos itens, ou (só o resumo) pelo valor. */
  pelo: 'referencia' | 'itens' | 'valor' | null;
  itens: ItemCasado[];
  diferencas: Diferenca[];
  /** Casou, inteira, com o pedido recebido e todo item batendo com o que chegou: entra na confirmação em lote (NS-4). */
  pronta: boolean;
  /**
   * O que a nota cobra de cada linha do pedido, como o casamento a vê AGORA: é o que a confirmação grava (`nota_compra.cobrado`).
   * A nota inteira: cada item ligado com a quantidade na unidade do estoque (o item em dúvida não entra — sem a conta, não se sabe).
   * Só o resumo que casou: as linhas do pedido inteiro (pelo que chegou, ou pelo pedido quando foi o valor do pedido que bateu).
   * Sem pedido: nenhuma linha.
   */
  cobra: CobradoDaNota;
}

// ── contas pequenas ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const doze = (x: number) => Number(x.toPrecision(12));
/** A mesma quantidade (meio por cento de folga: a conta da conversão em ponto flutuante). */
export const mesmaQuantidade = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.0005, 0.005 * Math.max(Math.abs(a), Math.abs(b)));
/** O mesmo preço: 1 centavo, ou meio por cento. */
export const mesmoPreco = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.01, 0.005 * Math.abs(b));
/** O mesmo valor de nota: R$ 0,50, ou 1% (o frete e o imposto que a nota soma). */
export const mesmoValor = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.5, 0.01 * Math.abs(b));

/** A unidade impressa ("UN", "PCT", "CX") pela lista de apelidos do cadastro do estoque, antes da conta (ERR-544). */
export const unidadeImpressa = (u: string | null | undefined): string | null => (u ? (normalizarUnidade(u) ?? u) : null);
/** A mesma unidade impressa (a conta lembrada vale só para ela — EST-R1-69). */
export const mesmaUnidadeImpressa = (a: string | null | undefined, b: string | null | undefined) =>
  chaveUnidade(unidadeImpressa(a) ?? '') === chaveUnidade(unidadeImpressa(b) ?? '');

/** O número da nota (nNF) pela chave de acesso: as posições 26 a 34, sem os zeros da frente. */
export function numeroDaChave(chave: string): string | null {
  const n = String(chave ?? '').slice(25, 34);
  return /^\d{9}$/.test(n) ? String(Number(n)) : null;
}

/**
 * O campo "nota" do pedido aponta para ESTA nota: os dígitos são a chave inteira, ou o número dela (sem os zeros da frente).
 * `'outra'` = traz o número (ou a chave) de outra nota: o pedido não serve para esta.
 */
export function referenciaDoPedido(notaRef: string | null, chave: string): 'esta' | 'outra' | null {
  const d = String(notaRef ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 44) return d === chave ? 'esta' : 'outra';
  if (d.length > 9) return null; // não é um número de nota
  const numero = numeroDaChave(chave);
  return numero && String(Number(d)) === numero ? 'esta' : 'outra';
}

const DIA_MS = 86_400_000;
const JANELA_ANTES_DIAS = 45;
const JANELA_DEPOIS_DIAS = 3;
const NOTA_MINIMA_DO_NOME = 0.25;

function dentroDaJanela(criadoEm: string, emitidaEm: string | null): boolean {
  if (!emitidaEm) return false;
  const c = Date.parse(criadoEm);
  const e = Date.parse(emitidaEm);
  if (!Number.isFinite(c) || !Number.isFinite(e)) return false;
  return c >= e - JANELA_ANTES_DIAS * DIA_MS && c <= e + JANELA_DEPOIS_DIAS * DIA_MS;
}

const centavos = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) : null);
const n3 = (v: number) => (Math.round(v * 1000) / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 3 });

// ── ligar os itens da nota às linhas do pedido ────────────────────────────────────────────────────────────────────────────────

type Ligacao = { linha: LinhaDoPedido | null; fora: boolean; duvida: string | null; lembrado: LembradoDoFornecedor | null };

/** Cada item da nota → a linha do pedido (ou nenhuma, ou a dúvida). Cada linha serve a um item só. */
function ligarItens(itens: ItemDaNota[], linhas: LinhaDoPedido[], memoria: MemoriaDoFornecedor | undefined): Ligacao[] {
  const r: Ligacao[] = itens.map(() => ({ linha: null, fora: false, duvida: null, lembrado: null }));
  const usada = new Set<string>();
  // 1. A memória do fornecedor: o insumo que a pessoa já ligou a esta linha (pelo código ou pela descrição).
  itens.forEach((it, i) => {
    const lembrado = memoria?.get(chaveDoDePara({ codigo: it.codigo, descricao: it.descricao ?? '' })) ?? null;
    if (!lembrado) return;
    r[i].lembrado = lembrado;
    if (!lembrado.itemId) {
      r[i].fora = true;
      return;
    }
    const linha = linhas.find((l) => l.produto.id === lembrado.itemId && !usada.has(l.id));
    if (linha) {
      r[i].linha = linha;
      usada.add(linha.id);
    }
  });
  // 2. Pelo nome (os dois nomes do produto — V119), os pares mais parecidos primeiro.
  const pares: { i: number; linha: LinhaDoPedido; nota: number }[] = [];
  itens.forEach((it, i) => {
    if (r[i].linha || r[i].fora || r[i].lembrado?.itemId) return; // a memória aponta outro produto: não se troca pelo nome
    const livres = linhas.filter((l) => !usada.has(l.id));
    const sug = sugerirInsumos(
      it.descricao ?? '',
      livres.map((l) => ({ id: l.id, nome: l.produto.nome, nomeComercial: l.produto.nomeComercial })),
    );
    for (const s of sug) if (s.nota >= NOTA_MINIMA_DO_NOME) pares.push({ i, linha: livres.find((l) => l.id === s.id)!, nota: s.nota });
  });
  pares.sort((a, b) => b.nota - a.nota || a.i - b.i || (a.linha.id < b.linha.id ? -1 : a.linha.id > b.linha.id ? 1 : 0));
  const decidido = new Set<number>();
  for (const p of pares) {
    if (decidido.has(p.i) || usada.has(p.linha.id)) continue;
    const empate = pares.find((o) => o.i === p.i && o.linha.id !== p.linha.id && !usada.has(o.linha.id) && Math.abs(o.nota - p.nota) < 1e-9);
    decidido.add(p.i);
    if (empate) {
      r[p.i].duvida = `"${itens[p.i].descricao ?? 'Item'}" parece tanto ${nomeDoProduto(p.linha.produto)} quanto ${nomeDoProduto(empate.linha.produto)}, do pedido.`;
      continue;
    }
    r[p.i].linha = p.linha;
    usada.add(p.linha.id);
  }
  return r;
}

/** O nome de compra: o comercial quando há (V119 — "mostrar o comercial na compra"). */
export const nomeDoProduto = (p: Pick<ProdutoDoEstoque, 'nome' | 'nomeComercial'>) => (p.nomeComercial?.trim() ? p.nomeComercial.trim() : p.nome);

/** A conta de cada item ligado: a lembrada (mesma unidade impressa), senão a do cadastro; a embalagem conferida como no Mister. */
function contasDosItens(itens: ItemDaNota[], lig: Ligacao[]): { fator: number | null; duvida: string | null }[] {
  const doMister: ItemNoMister[] = itens.map((it, i) => {
    const l = lig[i];
    const p = l.linha?.produto;
    // Como no Mister: a linha guarda a unidade IMPRESSA; a lista de apelidos só entra na conta da conversão (ERR-544).
    const unidade = it.unidade;
    const base = {
      descricao: it.descricao ?? '',
      codigo: it.codigo,
      quantidade: it.quantidade ?? 0,
      unidade,
      valorUnitarioCentavos: centavos(it.valorUnitario),
      valorTotalCentavos: centavos(it.valorTotal),
      sugestoes: [],
    };
    if (!p) return { ...base, insumoId: null, insumoNome: null, unidadeDoEstoque: null, fator: null, estado: 'item' as const };
    const daMesmaUnidade =
      l.lembrado?.itemId === p.id && l.lembrado.fator != null && mesmaUnidadeImpressa(l.lembrado.unidadeNota, it.unidade) ? Number(l.lembrado.fator) : null;
    const lembrada = repeteOConteudo({ unidade }, p.unidade, daMesmaUnidade, conteudosDaEmbalagem(p.unidade, p.conversoes)) ? null : daMesmaUnidade;
    const fator = lembrada ?? fatorParaEstoque(unidadeImpressa(unidade), p.unidade, p.conversoes);
    return { ...base, insumoId: p.id, insumoNome: p.nome, unidadeDoEstoque: p.unidade, fator, estado: fator == null ? ('fator' as const) : ('ligado' as const) };
  });
  // A mesma conferência da embalagem do Mister (ERR-628, ERR-1300), SEM o pedido como prova e sem o custo médio.
  conferirEmbalagens(
    { itens: doMister },
    new Map(lig.filter((l) => l.linha).map((l) => [l.linha!.produto.id, { conversoes: l.linha!.produto.conversoes, custo: null }])),
  );
  return doMister.map((m, i) => {
    const p = lig[i].linha?.produto;
    if (!p) return { fator: null, duvida: null };
    if (m.estado === 'ligado' && typeof m.fator === 'number' && m.fator > 0) return { fator: m.fator, duvida: null };
    const u = itens[i].unidade ?? 'unidade';
    const nome = nomeDoProduto(p);
    if (m.porQue) return { fator: null, duvida: `Confira a conta de ${nome}: ${m.porQue}.` };
    if (typeof m.fatorProposto === 'number' && m.fatorProposto > 0)
      return { fator: null, duvida: `Confira a conta de ${nome}: 1 ${u} da nota pode ser ${n3(m.fatorProposto)} ${p.unidade} ou outra conta.` };
    return { fator: null, duvida: `A nota está em ${u}, e o estoque de ${nome} em ${p.unidade}: o cadastro não diz quanto vale 1 ${u}.` };
  });
}

/** Os itens da nota comparados com o pedido (na unidade do estoque). */
function compararItens(itens: ItemDaNota[], linhas: LinhaDoPedido[], memoria: MemoriaDoFornecedor | undefined): ItemCasado[] {
  const lig = ligarItens(itens, linhas, memoria);
  const contas = contasDosItens(itens, lig);
  return itens.map((it, i) => {
    const l = lig[i];
    const p = l.linha?.produto ?? null;
    const base: ItemCasado = {
      numero: it.numero,
      descricao: it.descricao ?? '',
      unidadeNaNota: it.unidade,
      quantidadeNaNota: it.quantidade,
      linhaId: l.linha?.id ?? null,
      produtoId: p?.id ?? null,
      produto: p ? nomeDoProduto(p) : null,
      unidade: p?.unidade ?? null,
      fator: null,
      naNota: null,
      noPedido: l.linha?.pedida ?? null,
      chegou: l.linha?.chegou ?? null,
      jaCobrado: l.linha ? jaCobradoDe(l.linha) : null,
      precoNaNota: null,
      precoNoPedido: l.linha?.precoPedido ?? null,
      situacao: 'sem_pedido_nem_entrega',
      duvida: null,
    };
    if (l.fora) return { ...base, situacao: 'fora_do_estoque' };
    if (l.duvida) return { ...base, situacao: 'duvida', duvida: l.duvida };
    if (!l.linha || !p) return base;
    const c = contas[i];
    if (c.duvida || c.fator == null) return { ...base, situacao: 'duvida', duvida: c.duvida };
    if (it.quantidade == null || !(it.quantidade > 0))
      return { ...base, situacao: 'duvida', duvida: `A nota não traz a quantidade de ${nomeDoProduto(p)}.` };
    const naNota = arredondarEstoque(doze(it.quantidade * c.fator));
    const precoNaNota =
      it.valorTotal != null && naNota > 0 ? doze(it.valorTotal / naNota) : it.valorUnitario != null ? doze(it.valorUnitario / c.fator) : null;
    const precoDifere = base.precoNoPedido != null && precoNaNota != null && !mesmoPreco(precoNaNota, base.precoNoPedido);
    const r = { ...base, fator: c.fator, naNota, precoNaNota };
    // A conta com o que outra nota confirmada já cobrou da linha (a nota confirmada segura a quantidade dela). Passar da
    // referência com algo já cobrado é "Já cobrado em outra nota" — mesmo quando esta nota sozinha também passaria: a pergunta
    // que importa é se a mesma compra está sendo cobrada de novo, e a frase diz as duas quantidades.
    const ja = base.jaCobrado?.quantidade ?? 0;
    const cobrada = doze(naNota + ja);
    if (l.linha.chegou == null) {
      // Antes de chegar, contra o pedido: menos do que o pedido é a entrega em partes.
      if (cobrada > l.linha.pedida && !mesmaQuantidade(cobrada, l.linha.pedida))
        return { ...r, situacao: ja > 0 ? ('ja_cobrado' as const) : ('a_mais_que_o_pedido' as const) };
      return { ...r, situacao: precoDifere ? ('preco' as const) : ('ainda_nao_chegou' as const) };
    }
    if (l.linha.chegou === 0) return { ...r, situacao: 'voltou_inteiro' as const };
    if (cobrada > l.linha.chegou && !mesmaQuantidade(cobrada, l.linha.chegou)) return { ...r, situacao: ja > 0 ? ('ja_cobrado' as const) : ('a_mais' as const) };
    if (cobrada < l.linha.chegou && !mesmaQuantidade(cobrada, l.linha.chegou)) return { ...r, situacao: 'a_menos' as const };
    return { ...r, situacao: precoDifere ? ('preco' as const) : ('bate' as const) };
  });
}

/** O já cobrado da linha que conta (alguma quantidade de verdade); null = nenhuma nota confirmada cobrou dela. */
function jaCobradoDe(l: LinhaDoPedido): JaCobrado | null {
  const j = l.jaCobrado;
  return j && Number.isFinite(j.quantidade) && j.quantidade > 0 ? { quantidade: doze(j.quantidade), notas: [...j.notas] } : null;
}

/** A linha que as notas confirmadas já cobraram INTEIRA (o que chegou, ou o pedido antes de chegar). */
const linhaJaCobradaInteira = (l: LinhaDoPedido) => {
  const ja = jaCobradoDe(l)?.quantidade ?? 0;
  const ref = l.chegou ?? l.pedida;
  return ja > 0 && (ja >= ref || mesmaQuantidade(ja, ref));
};

/** As diferenças da nota, na ordem dos itens (as frases saem por `fraseDaDiferenca`). */
function diferencasDe(itens: ItemCasado[]): Diferenca[] {
  const d: Diferenca[] = [];
  for (const it of itens) {
    const produto = it.produto ?? it.descricao;
    const unidade = it.unidade ?? '';
    if (it.situacao === 'a_mais' && it.naNota != null && it.chegou != null)
      d.push({ tipo: 'a_mais', produto, unidade, naNota: it.naNota, chegou: it.chegou, valor: it.precoNaNota != null ? Math.round((it.naNota - it.chegou) * it.precoNaNota * 100) / 100 : null });
    else if (it.situacao === 'a_mais_que_o_pedido' && it.naNota != null && it.noPedido != null)
      d.push({ tipo: 'a_mais_que_o_pedido', produto, unidade, naNota: it.naNota, noPedido: it.noPedido });
    else if (it.situacao === 'ja_cobrado' && it.naNota != null && it.jaCobrado)
      d.push({ tipo: 'ja_cobrado', produto, unidade, naNota: it.naNota, jaCobrado: it.jaCobrado.quantidade, notas: it.jaCobrado.notas, chegou: it.chegou, noPedido: it.noPedido });
    else if (it.situacao === 'a_menos' && it.naNota != null && it.chegou != null)
      d.push({ tipo: 'a_menos', produto, unidade, naNota: it.naNota, jaCobrado: it.jaCobrado?.quantidade ?? 0, notas: it.jaCobrado?.notas ?? [], chegou: it.chegou });
    else if (it.situacao === 'preco' && it.precoNaNota != null && it.precoNoPedido != null && it.naNota != null)
      d.push({ tipo: 'preco', produto, unidade, precoNaNota: it.precoNaNota, precoNoPedido: it.precoNoPedido, quantidade: it.naNota });
    else if (it.situacao === 'voltou_inteiro' && it.naNota != null) d.push({ tipo: 'voltou', produto, unidade, naNota: it.naNota });
    else if (it.situacao === 'sem_pedido_nem_entrega') d.push({ tipo: 'sem_pedido', descricao: it.descricao });
    else if (it.situacao === 'duvida') d.push({ tipo: 'duvida', texto: it.duvida ?? `Confira o item "${it.descricao}".` });
  }
  return d;
}

const ITENS_QUE_CASAM: ReadonlySet<SituacaoDoItem> = new Set(['bate', 'ainda_nao_chegou', 'fora_do_estoque']);
const ITENS_QUE_ESTAO_PRONTOS: ReadonlySet<SituacaoDoItem> = new Set(['bate', 'fora_do_estoque']);

// ── o casamento de várias notas de uma vez ─────────────────────────────────────────────────────────────────────────────────────

/** A soma do pedido pelo preço dele, e a do que chegou pelo preço conferido (null quando falta um preço). */
function somasDoPedido(p: PedidoParaCasar): { pedido: number | null; chegou: number | null } {
  let pedido = 0;
  let chegou = 0;
  let semPreco = false;
  let semChegou = !p.recebido;
  for (const l of p.linhas) {
    if (l.precoPedido == null) semPreco = true;
    else pedido += l.pedida * l.precoPedido;
    if (l.chegou == null || l.precoConferido == null) semChegou = true;
    else chegou += l.chegou * l.precoConferido;
  }
  return { pedido: semPreco || !p.linhas.length ? null : pedido, chegou: semChegou || !p.linhas.length ? null : chegou };
}

type Par = {
  nota: NotaParaCasar;
  pedido: PedidoParaCasar;
  forca: number;
  distancia: number;
  pelo: 'referencia' | 'itens' | 'valor';
  itens: ItemCasado[] | null;
  /** Só o resumo: qual soma do pedido o valor da nota bateu (a do pedido ou a do que chegou); null = casou pela referência. */
  somaQueBateu: 'pedido' | 'chegou' | null;
};

/**
 * O casamento de cada nota (as notas SEM RESPOSTA de uma empresa, de uma vez: um pedido casa com uma nota só). `memorias` é pelo
 * CNPJ do emitente (sem pontuação). Devolve pelo id da nota.
 */
export function casarNotas(notas: NotaParaCasar[], pedidos: PedidoParaCasar[], memorias: ReadonlyMap<string, MemoriaDoFornecedor>): Map<string, Casamento> {
  const pares: Par[] = [];
  for (const n of notas) {
    if (!n.conhecido || !n.fornecedores.length) continue;
    const memoria = memorias.get(n.emitente);
    for (const p of pedidos) {
      if (!n.fornecedores.includes(p.fornecedorId)) continue;
      if (p.unidadeId && p.unidadeId !== n.unidadeId) continue;
      const ref = referenciaDoPedido(p.notaRef, n.chave);
      if (ref === 'outra') continue;
      if (ref !== 'esta' && !dentroDaJanela(p.criadoEm, n.emitidaEm)) continue;
      const distancia = n.emitidaEm ? Math.abs(Date.parse(p.criadoEm) - Date.parse(n.emitidaEm)) : Number.MAX_SAFE_INTEGER;
      const somas = somasDoPedido(p);
      const bateOPedido = n.valor != null && somas.pedido != null && mesmoValor(n.valor, somas.pedido);
      const bateOQueChegou = n.valor != null && somas.chegou != null && mesmoValor(n.valor, somas.chegou);
      const valorBate = bateOPedido || bateOQueChegou;
      if (n.completa && n.itens.length) {
        const itens = compararItens(n.itens, p.linhas, memoria);
        const ligados = itens.filter((i) => i.linhaId).length;
        if (!ligados && ref !== 'esta') continue;
        // Igual = a nota com o que já foi cobrado da linha dá o que chegou (ou o pedido): o pedido já cobrado inteiro perde para o
        // que ainda espera a nota dele.
        const iguais = itens.filter(
          (i) => i.linhaId && i.naNota != null && mesmaQuantidade(i.naNota + (i.jaCobrado?.quantidade ?? 0), i.chegou ?? i.noPedido ?? -1),
        ).length;
        const tamanho = Math.max(n.itens.length, p.linhas.length, 1);
        const forca = (ref === 'esta' ? 1000 : 0) + (ligados / tamanho) * 10 + (iguais / tamanho) * 5 + (valorBate ? 1 : 0);
        pares.push({ nota: n, pedido: p, forca, distancia, pelo: ref === 'esta' ? 'referencia' : 'itens', itens, somaQueBateu: null });
      } else {
        if (ref !== 'esta' && !valorBate) continue;
        // O valor sozinho não prova a compra: o pedido que as notas confirmadas já cobraram inteiro não casa pelo valor (a nota
        // igual depois da confirmada fica "Sem pedido"). O número da nota escrito no pedido continua valendo.
        if (ref !== 'esta' && p.linhas.length && p.linhas.every(linhaJaCobradaInteira)) continue;
        pares.push({
          nota: n,
          pedido: p,
          forca: (ref === 'esta' ? 1000 : 0) + (valorBate ? 5 : 0),
          distancia,
          pelo: ref === 'esta' ? 'referencia' : 'valor',
          itens: null,
          somaQueBateu: ref === 'esta' ? null : bateOQueChegou ? 'chegou' : 'pedido',
        });
      }
    }
  }
  // A ordem total (V168): a força, a data mais perto, e os ids.
  pares.sort(
    (a, b) =>
      b.forca - a.forca ||
      a.distancia - b.distancia ||
      (a.nota.id < b.nota.id ? -1 : a.nota.id > b.nota.id ? 1 : 0) ||
      (a.pedido.id < b.pedido.id ? -1 : a.pedido.id > b.pedido.id ? 1 : 0),
  );
  const daNota = new Map<string, Par>();
  const pedidoUsado = new Set<string>();
  for (const par of pares) {
    if (daNota.has(par.nota.id) || pedidoUsado.has(par.pedido.id)) continue;
    daNota.set(par.nota.id, par);
    pedidoUsado.add(par.pedido.id);
  }

  const r = new Map<string, Casamento>();
  for (const n of notas) {
    const par = daNota.get(n.id);
    if (!n.conhecido) {
      r.set(n.id, { situacao: 'desconhecido', pedido: null, pelo: null, itens: n.completa ? semPedido(n.itens) : [], diferencas: [], pronta: false, cobra: [] });
      continue;
    }
    if (!par) {
      r.set(n.id, { situacao: 'sem_pedido', pedido: null, pelo: null, itens: n.completa ? semPedido(n.itens) : [], diferencas: [], pronta: false, cobra: [] });
      continue;
    }
    const p = par.pedido;
    const pedido = { id: p.id, nome: p.nome, criadoEm: p.criadoEm, recebido: p.recebido, recebidoEm: p.recebidoEm };
    if (!par.itens) {
      // Só o resumo: casa pelo fornecedor e pelo valor (ou pelo número da nota no pedido); os itens esperam a Ciência. Confirmada
      // assim, ela cobrou o pedido inteiro: pelo que chegou, ou pelo pedido quando foi a soma do pedido que o valor bateu.
      const cobra = p.linhas
        .map((l) => ({ linha: l.id, q: par.somaQueBateu === 'pedido' ? l.pedida : (l.chegou ?? l.pedida) }))
        .filter((c) => Number.isFinite(c.q) && c.q > 0);
      r.set(n.id, { situacao: 'casou', pedido, pelo: par.pelo, itens: [], diferencas: [], pronta: false, cobra });
      continue;
    }
    const itens = par.itens;
    const diferencas = diferencasDe(itens);
    const casou = itens.length > 0 && itens.every((i) => ITENS_QUE_CASAM.has(i.situacao));
    const pronta = casou && p.recebido && itens.some((i) => i.situacao === 'bate') && itens.every((i) => ITENS_QUE_ESTAO_PRONTOS.has(i.situacao));
    r.set(n.id, { situacao: casou ? 'casou' : 'diferenca', pedido, pelo: par.pelo, itens, diferencas, pronta, cobra: cobradoDosItens(itens) });
  }
  return r;
}

/** O que a nota inteira cobra de cada linha do pedido: os itens ligados com a quantidade conhecida (somados pela linha). */
function cobradoDosItens(itens: ItemCasado[]): CobradoDaNota {
  const porLinha = new Map<string, number>();
  for (const it of itens) {
    if (!it.linhaId || it.naNota == null || !(it.naNota > 0) || it.situacao === 'duvida' || it.situacao === 'fora_do_estoque') continue;
    porLinha.set(it.linhaId, doze((porLinha.get(it.linhaId) ?? 0) + it.naNota));
  }
  return [...porLinha].map(([linha, q]) => ({ linha, q }));
}

/** Os itens da nota sem pedido (só para mostrar). */
function semPedido(itens: ItemDaNota[]): ItemCasado[] {
  return itens.map((it) => ({
    numero: it.numero,
    descricao: it.descricao ?? '',
    unidadeNaNota: it.unidade,
    quantidadeNaNota: it.quantidade,
    linhaId: null,
    produtoId: null,
    produto: null,
    unidade: null,
    fator: null,
    naNota: null,
    noPedido: null,
    chegou: null,
    jaCobrado: null,
    precoNaNota: null,
    precoNoPedido: null,
    situacao: 'sem_pedido_nem_entrega',
    duvida: null,
  }));
}

// ── as frases ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
/** "10 caixas", "1 caixa", "2,5 kg". */
export function comUnidade(q: number, u: string | null | undefined): string {
  const un = u?.trim() || 'unidade';
  return `${n3(q)} ${un}${Math.abs(q - 1) > 1e-9 && /^[a-zç]{3,}[aeo]$/i.test(un) ? 's' : ''}`;
}

/** O número da nota como a tela mostra ("48.213"): o número sem os zeros da frente, com o ponto do milhar. */
export const numeroDaNotaLegivel = (numero: string) => (/^\d{1,9}$/.test(numero) ? Number(numero).toLocaleString('pt-BR') : numero);

/** "A nota 48.213, já confirmada, cobrou" / "As notas 48.213 e 48.300, já confirmadas, cobraram" (sem o número: "Outra nota"). */
function quemJaCobrou(notas: string[], comeco: boolean): string {
  const ns = notas.map(numeroDaNotaLegivel);
  const t = !ns.length
    ? 'outra nota, já confirmada, cobrou'
    : ns.length === 1
      ? `a nota ${ns[0]}, já confirmada, cobrou`
      : `as notas ${ns.slice(0, -1).join(', ')} e ${ns[ns.length - 1]}, já confirmadas, cobraram`;
  return comeco ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}
const chegaram = (q: number) => (Math.abs(q - 1) < 1e-9 ? 'chegou 1' : `chegaram ${n3(q)}`);

/** O que a nota cobra a mais do que o recebimento conferiu (ou o que voltou inteiro): é quando a loja diz se chegou (NS-5). */
export const cobradoAMais = (c: Casamento | null | undefined): Diferenca[] =>
  c?.situacao === 'diferenca' ? c.diferencas.filter((d) => d.tipo === 'a_mais' || d.tipo === 'voltou') : [];

/** A frase de uma diferença; sem `valores` (quem não vê valores em R$), sem nenhum valor em reais. */
export function fraseDaDiferenca(d: Diferenca, valores: boolean): string {
  switch (d.tipo) {
    case 'a_mais':
      return (
        `A nota cobra ${comUnidade(d.naNota, d.unidade)} de ${d.produto}; o recebimento conferiu ${n3(d.chegou)}.` +
        (valores && d.valor != null && d.valor > 0 ? ` São ${reais(d.valor)} a mais do que chegou.` : '')
      );
    case 'a_mais_que_o_pedido':
      return `A nota cobra ${comUnidade(d.naNota, d.unidade)} de ${d.produto}; o pedido foi de ${n3(d.noPedido)}.`;
    case 'ja_cobrado':
      return (
        `${quemJaCobrou(d.notas, true)} ${comUnidade(d.jaCobrado, d.unidade)} de ${d.produto}; esta cobra mais ${n3(d.naNota)}, e ` +
        (d.chegou != null ? chegaram(d.chegou) : `o pedido foi de ${n3(d.noPedido ?? 0)}`) +
        '. Confira se não é a mesma compra cobrada de novo.'
      );
    case 'a_menos':
      if (!(d.jaCobrado > 0)) return `A nota cobra ${comUnidade(d.naNota, d.unidade)} de ${d.produto}; o recebimento conferiu ${n3(d.chegou)}.`;
      return (
        `A nota cobra ${comUnidade(d.naNota, d.unidade)} de ${d.produto}, e ${quemJaCobrou(d.notas, false)} ${n3(d.jaCobrado)}: ` +
        `são ${n3(doze(d.naNota + d.jaCobrado))}; o recebimento conferiu ${n3(d.chegou)}.`
      );
    case 'preco':
      if (!valores) return `O preço de ${d.produto} na nota é diferente do pedido.`;
      return (
        `${d.produto} está na nota a ${reais(d.precoNaNota)} por ${d.unidade}; o pedido foi a ${reais(d.precoNoPedido)}.` +
        (d.precoNaNota > d.precoNoPedido ? ` São ${reais(Math.round((d.precoNaNota - d.precoNoPedido) * d.quantidade * 100) / 100)} a mais em ${comUnidade(d.quantidade, d.unidade)}.` : '')
      );
    case 'voltou':
      return `${d.produto} voltou inteiro no recebimento, e a nota cobra ${comUnidade(d.naNota, d.unidade)}.`;
    case 'sem_pedido':
      return `A nota cobra "${d.descricao}", que não está no pedido.`;
    case 'duvida':
      return d.texto;
  }
}

/** A frase da faixa da gaveta: a primeira diferença, e quantas mais. */
export function fraseDasDiferencas(ds: Diferenca[], valores: boolean): string | null {
  if (!ds.length) return null;
  const resto = ds.length - 1;
  return fraseDaDiferenca(ds[0], valores) + (resto ? ` E mais ${resto === 1 ? '1 diferença' : `${resto} diferenças`} nos itens abaixo.` : '');
}
