import { createHash } from 'node:crypto';
import { mudancaDoPreco, porCento } from '../compras-prontas/preco-do-insumo';
import { arred } from '../compras-prontas/quanto-pedir';
import type { EstruturaDasFichas } from '../fichas/custo-do-prato';
import type { ProdutosDosCombos } from '../produto/custo-do-combo';
import { emCentavos, type Lugar } from './conta-do-prato';
import { canalDo, custosDaLoja, type CanalDoCusto, type LinhaDoCadastro } from './custos-dos-pratos';
import type { Ajuste } from './lucro-ajustes.service';
import type { PratoDoQuadro } from './quadro-do-lucro';
import type { Causa } from './tela-do-lucro';

// O CUSTO QUE MUDOU NA NOTA (LP-7). Só contas, sem banco e sem relógio: o que o Regem guardou de cada insumo do prato (a base) contra o de
// agora. O antes e o depois do prato saem da MESMA receita, a de agora, com o preço de antes e o de hoje: trocar um ingrediente da ficha não
// é um custo que subiu.
//
//  • Só a nota conta. O custo que alguém corrigiu à mão entra na base sem aviso, e quem mudou de custo sem nota nova também.
//  • A alta que ainda não passou do limite fica somando: a base guarda o custo de antes dela (`antes`), e a nota seguinte se compara com ele.
//  • Avisou, ou o custo desceu: a base recomeça do de agora.

/** Uma entrada com preço. A lista vem da mais antiga para a mais nova. */
export type NotaDoInsumo = { dia: string; preco: number; quantidade: number };
/** O que se guardou de um insumo: o custo, a marca das notas que havia e, enquanto a alta não avisou, o custo de antes dela. */
export type InsumoGuardado = { custo: number; notas: string; antes?: number };
export type Base = Record<string, InsumoGuardado>;

const CANAIS: readonly CanalDoCusto[] = ['balcao', 'delivery'];
/** Abaixo disto a diferença é resto de conta em ponto flutuante. */
const RUIDO = 1e-6;
/** As que mais pesam; e a que explica menos de um décimo da alta não é causa dela. */
const MAX_DE_CAUSAS = 3;
const PESO_DE_CAUSA = 0.1;

// ─── Do que o prato é feito ──────────────────────────────────────────────────

/** Os insumos do estoque que entram no custo do prato, e o pedaço da estrutura de que a conta dele precisa. */
export type Composicao = { insumos: string[]; estrutura: EstruturaDasFichas; cadastro: LinhaDoCadastro[] };

/** Pela ficha, pela sub-receita, pelo que é feito na casa e pelas partes do combo. Sem insumo nenhum (o custo digitado), a lista sai vazia. */
export function composicaoDosPratos(e: EstruturaDasFichas, cadastro: readonly LinhaDoCadastro[], combos: ProdutosDosCombos): (p: LinhaDoCadastro) => Composicao {
  const linhasDe = new Map<string, EstruturaDasFichas['ings']>();
  for (const i of e.ings) linhasDe.set(i.fichaId, [...(linhasDe.get(i.fichaId) ?? []), i]);
  const fichaDe = new Map(e.fichas.map((f) => [f.id as string, f]));
  const produtos = new Map(cadastro.filter((p) => !p.variacaoId).map((p) => [p.produtoId, p]));
  return (prato) => {
    const insumos = new Set<string>();
    const fichas = new Set<string>();
    const pratos = new Set<LinhaDoCadastro>();
    const daFicha = (id: string): void => {
      if (fichas.has(id) || !fichaDe.has(id)) return;
      fichas.add(id);
      for (const i of linhasDe.get(id) ?? [])
        if (i.subFichaId) daFicha(i.subFichaId);
        else if (i.itemId) doItem(i.itemId);
    };
    const doItem = (id: string): void => {
      insumos.add(id);
      const feitoPor = e.fichaDoItem.get(id);
      if (feitoPor) daFicha(feitoPor);
    };
    const doPrato = (p: LinhaDoCadastro): void => {
      if (pratos.has(p)) return;
      pratos.add(p);
      if (p.digitado !== null) return;
      const partes = p.combo && !p.variacaoId ? combos.get(p.produtoId) : undefined;
      if (partes?.length) partes.forEach((x) => produtos.has(x.produtoId) && doPrato(produtos.get(x.produtoId)!));
      else if (p.fichaId && fichaDe.has(p.fichaId)) daFicha(p.fichaId);
      else if (p.itemId) doItem(p.itemId);
    };
    doPrato(prato);
    return {
      insumos: [...insumos].sort(), cadastro: [...pratos],
      estrutura: { ...e, fichas: [...fichas].map((id) => fichaDe.get(id)!), ings: [...fichas].flatMap((id) => linhasDe.get(id) ?? []) },
    };
  };
}

// ─── A base contra o de agora ────────────────────────────────────────────────

/** O mesmo conjunto de notas dá a mesma marca; a nota nova, a corrigida e a desfeita dão outra. Vazia: o insumo nunca entrou por nota. */
export const marcaDasNotas = (notas: readonly NotaDoInsumo[] = []): string =>
  notas.length ? createHash('sha1').update(JSON.stringify(notas.map((n) => [n.dia, n.preco, n.quantidade]))).digest('base64url').slice(0, 10) : '';

/** Com que custo o de agora se compara: o de antes das notas que chegaram. `undefined`: não há o que comparar. */
function custoDeAntes(b: InsumoGuardado | undefined, custo: number, notas: string): number | undefined {
  // O primeiro custo de um insumo, e o que ninguém comprou por nota, não é alta de nada.
  if (!b || !(b.custo > 0) || !notas) return undefined;
  // Sem nota nova, o que mudou foi à mão: a correção anda com o que já vinha somando, para não entrar na conta da alta.
  const antes = b.notas !== notas ? (b.antes ?? b.custo) : b.antes === undefined ? undefined : arred(b.antes + custo - b.custo);
  return antes !== undefined && antes > 0 && Math.abs(antes - custo) > RUIDO ? antes : undefined;
}

export const mesmaBase = (a: Base | undefined, b: Base): boolean => {
  const itens = Object.keys(b);
  return !!a && Object.keys(a).length === itens.length && itens.every((i) => a[i]?.custo === b[i].custo && a[i].notas === b[i].notas && a[i].antes === b[i].antes);
};

export type LojaOlhada = {
  id: string;
  estrutura: EstruturaDasFichas;
  cadastro: readonly LinhaDoCadastro[];
  combos: ProdutosDosCombos;
  /** Em reais por unidade do estoque, nesta loja. */
  custo: (itemId: string) => number;
  notas: ReadonlyMap<string, readonly NotaDoInsumo[]>;
  bases: ReadonlyMap<string, Base>;
};

type AntesEDepois = { de: number; para: number };
/** Um prato que ficou mais caro desde a base. Quem decide se avisa é `decidir`, com o limite da empresa e a conta do prato. */
export type Subiu = {
  prato: string;
  /** Em reais, em cada canal; nulo onde falta o custo, ou não há o que comparar. */
  canais: Record<CanalDoCusto, AntesEDepois | null>;
  /** A base que recomeça do de agora, e a que continua somando. */
  agora: Base;
  somando: Base;
  causas: (canal: CanalDoCusto) => CausaDaAlta[];
};
export type CausaDaAlta = Omit<Causa, 'nome' | 'certo'>;
export type Olhada = {
  /** Prato → a base nova, dos que andam sem aviso. */
  andam: Map<string, Base>;
  /** Os que não têm mais o que comparar: saíram do cardápio, ou o custo passou a ser digitado. */
  saem: string[];
  subiram: Subiu[];
};

/** A alta de um insumo pela nota: a mais nova que subiu contra a anterior. Quando nenhuma subiu assim, a do próprio custo dele. */
function altaDoInsumo(itemId: string, antes: number, custo: number, notas: readonly NotaDoInsumo[]): CausaDaAlta {
  for (let n = notas.length; n > 1; n--) {
    const muda = porCento(mudancaDoPreco(notas.slice(0, n))?.muda ?? 0);
    if (muda >= 1) return { itemId, dia: notas[n - 1].dia, pct: muda };
  }
  return { itemId, dia: notas[notas.length - 1].dia, pct: porCento(custo / antes - 1), contra: 'custo' };
}

/** Os pratos de uma loja, um por um. O que está sem custo agora não muda nada: quando ele voltar, compara-se com o que estava guardado. */
export function olharOCusto(l: LojaOlhada, composicao: (p: LinhaDoCadastro) => Composicao): Olhada {
  const deAgora = custosDaLoja(l.estrutura, l.cadastro, l.combos, l.custo);
  const saida: Olhada = { andam: new Map(), saem: [], subiram: [] };
  const olhados = new Set<string>();
  for (const p of l.cadastro) {
    if (!p.ativo || (p.lojaId && p.lojaId !== l.id)) continue;
    const c = composicao(p);
    if (!c.insumos.length) continue;
    olhados.add(p.id);
    const para = { balcao: deAgora.custo(p, 'balcao')?.custo ?? null, delivery: deAgora.custo(p, 'delivery')?.custo ?? null };
    if (para.balcao === null && para.delivery === null) continue;

    const guardada = l.bases.get(p.id);
    const agora: Base = {};
    const somando: Base = {};
    const antesDe = new Map<string, number>();
    for (const id of c.insumos) {
      const custo = l.custo(id);
      const notas = marcaDasNotas(l.notas.get(id));
      const antes = custoDeAntes(guardada?.[id], custo, notas);
      agora[id] = { custo, notas };
      somando[id] = antes === undefined ? agora[id] : { custo, notas, antes };
      if (antes !== undefined) antesDe.set(id, antes);
    }
    const custoCom = (preco: (id: string) => number) => {
      const custos = custosDaLoja(c.estrutura, c.cadastro, l.combos, preco);
      return (canal: CanalDoCusto): number | null => custos.custo(p, canal)?.custo ?? null;
    };
    const comoAntes = (id: string): number => antesDe.get(id) ?? l.custo(id);
    const canais: Subiu['canais'] = { balcao: null, delivery: null };
    if (antesDe.size) {
      const antes = custoCom(comoAntes);
      for (const canal of CANAIS) {
        const [de, depois] = [antes(canal), para[canal]];
        if (de !== null && depois !== null) canais[canal] = { de, para: depois };
      }
    }
    if (!CANAIS.some((canal) => canais[canal] && canais[canal]!.para - canais[canal]!.de > RUIDO)) {
      if (!mesmaBase(guardada, agora)) saida.andam.set(p.id, agora);
      continue;
    }
    const causas = (canal: CanalDoCusto): CausaDaAlta[] => {
      const { de, para: depois } = canais[canal]!;
      const peso = (id: string): number => ((custoCom((x) => (x === id ? l.custo(x) : comoAntes(x)))(canal) ?? de) - de) / (depois - de);
      const pesam = [...antesDe].filter(([id, antes]) => l.custo(id) > antes).map(([id, antes]) => ({ id, antes, peso: peso(id) }))
        .filter((x) => x.peso >= PESO_DE_CAUSA).sort((a, b) => b.peso - a.peso || (a.id < b.id ? -1 : 1));
      return pesam.slice(0, MAX_DE_CAUSAS).map((x) => altaDoInsumo(x.id, x.antes, l.custo(x.id), l.notas.get(x.id) ?? []));
    };
    saida.subiram.push({ prato: p.id, canais, agora, somando, causas });
  }
  saida.saem = [...l.bases.keys()].filter((id) => !olhados.has(id));
  return saida;
}

// ─── Apertou? ────────────────────────────────────────────────────────────────

/** O que aconteceu com um prato, em centavos, no custo deste canal. */
export type Apertou = { canal: CanalDoCusto; de: number; para: number; causas: CausaDaAlta[]; perdeEm: Lugar[] };
export type Decisao = { base: Base; apertou: Apertou | null };

/**
 * Passou do limite da empresa, ou passou a dar prejuízo num lugar em que não dava. `noQuadro`: a conta do prato nesta loja; sem ela, ele não
 * está à venda, e a base só anda. O custo mostrado é o do canal em que mais subiu, entre os que ele tem; no empate, o do salão.
 */
export function decidir(s: Subiu, noQuadro: Pick<PratoDoQuadro, 'onde' | 'lugares'> | undefined, ajuste: Pick<Ajuste, 'avisarPrejuizo' | 'limiteCusto'>): Decisao {
  const alta = (canal: CanalDoCusto): number => (s.canais[canal] ? s.canais[canal]!.para / s.canais[canal]!.de - 1 : 0);
  const [canal] = CANAIS.filter((c) => noQuadro?.onde.some((o) => canalDo(o.lugar) === c) && alta(c) > 0).sort((a, b) => alta(b) - alta(a));
  if (!noQuadro || !canal) return { base: s.agora, apertou: null };
  const emCentavosNo = (c: CanalDoCusto) => ({ de: emCentavos(s.canais[c]!.de), para: emCentavos(s.canais[c]!.para) });
  const { de, para } = emCentavosNo(canal);
  const perdeEm = noQuadro.lugares.flatMap(({ lugar, conta }) => {
    if (!s.canais[canalDo(lugar)] || conta.sobra >= 0) return [];
    const la = emCentavosNo(canalDo(lugar));
    return conta.sobra + la.para - la.de >= 0 ? [lugar] : [];
  });
  const passou = (para - de) * 100 >= ajuste.limiteCusto * de;
  if (para <= de || !(passou || (ajuste.avisarPrejuizo && perdeEm.length))) return { base: s.somando, apertou: null };
  return { base: s.agora, apertou: { canal, de, para, causas: s.causas(canal), perdeEm } };
}
