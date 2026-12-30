import { precoCardapioQueVale, precoDaLinhaNoCanal } from '../../common/preco-do-canal';
import type { Calculo } from '../../common/calculadora-preco';
import type { FonteDoCusto } from '../produto/custo-do-combo';
import {
  alvoDaSobra, calculoNoLugar, contaDoPreco, contaMedia, corteDoGrupo, emCentavos, LUGARES, ordenarPratos, resumir, sugerirPreco, tipoDoPrato,
  type Conta, type Corte, type CustoDoPrato, type Lugar, type NoLugar, type PorLugar, type ResumoDoPrato, type SemCorte, type TaxasDosLugares, type Tipo,
} from './conta-do-prato';
import { canalDo, type CustosDaLoja, type Falta, type LinhaDoCadastro } from './custos-dos-pratos';
import type { VendaDoPrato } from './lucro.leitura';

// O QUADRO DO LUCRO: o cadastro, o custo, as taxas e as vendas viram a conta de cada prato. Só contas, sem banco e sem relógio: a lista da
// tela, a gaveta, a prévia do preço novo, o reajuste e o aviso saem do MESMO quadro, e por isso não discordam.
//
// Com várias lojas à vista, a conta se faz em cada uma (o custo e as taxas são dela): o que sobrou é a soma exata, e a conta mostrada é a
// média pela venda. O preço é um só para a empresa.

/** Os preços gravados de um prato, em centavos. O do cardápio digital em branco (`null`) segue o do balcão. */
export type Campos = { balcao: number; cardapio: number | null; ifood: number | null; '99food': number | null };

const precoOuNulo = (reais: number | null): number | null => (reais !== null && reais > 0 ? emCentavos(reais) : null);
export const camposDe = (p: Pick<LinhaDoCadastro, 'venda' | 'cardapio' | 'precoIfood' | 'preco99'>): Campos => ({
  balcao: emCentavos(p.venda), cardapio: precoOuNulo(precoCardapioQueVale(p.cardapio)), ifood: precoOuNulo(p.precoIfood), '99food': precoOuNulo(p.preco99),
});

/** Quanto o cliente paga em cada lugar com estes preços; no cardápio digital, com a promoção por cima. `null`: lá não há preço. */
export function precoCobrado(lugar: Lugar, c: Campos, promocao: number | null): number | null {
  if (lugar === 'ifood' || lugar === '99food') return c[lugar];
  const reais = precoDaLinhaNoCanal(lugar, { precoVenda: c.balcao / 100, precoCardapio: c.cardapio === null ? null : c.cardapio / 100, precoPromocional: promocao });
  return precoOuNulo(reais);
}
/** A promoção está valendo no cardápio digital? */
export const emPromocao = (p: Pick<PratoDoQuadro, 'campos' | 'linha'>): boolean =>
  precoCobrado('cardapio', p.campos, p.linha.promocao) !== precoCobrado('cardapio', p.campos, null);

// ─── O que entra ─────────────────────────────────────────────────────────────

export type LojaDaConta = { id: string; custos: CustosDaLoja; taxas: TaxasDosLugares };
export type EntradaDoQuadro = {
  cadastro: readonly LinhaDoCadastro[];
  lojas: readonly LojaDaConta[];
  /** A venda sem loja já vem com a única da empresa; com várias, fica de fora da conta, contada. */
  vendas: readonly VendaDoPrato[];
  /** O que a empresa ligou: sem o direito, o Regem não tem o preço daquele aplicativo. */
  direitos: { ifood: boolean; '99food': boolean };
};

// ─── O que sai ───────────────────────────────────────────────────────────────

export type ParteDaLoja = { lojaId: string; calculo: Calculo; custo: CustoDoPrato; vendeu: number };
export type LugarDoPrato = NoLugar & { partes: ParteDaLoja[] };
export type PratoDoQuadro = {
  id: string;
  linha: LinhaDoCadastro;
  campos: Campos;
  tipo: Tipo;
  /** Tudo o que vendeu nos lugares da conta, também onde falta o preço. */
  vendeu: number;
  /** Onde ele tem preço, com ou sem o custo. */
  onde: { lugar: Lugar; preco: number; vendeu: number }[];
  /** Marcado num aplicativo, ou vendido lá, e sem preço no Regem. */
  semPreco: Lugar[];
  /** A conta de cada lugar; vazia quando falta o custo. */
  lugares: LugarDoPrato[];
  fonte: FonteDoCusto | null;
  falta: Falta | null;
  resumo: ResumoDoPrato | null;
};

export type TotalDoLugar = { lugar: Lugar; vendeu: number; vendas: number; sobrou: number };
/** O que não entrou na conta, para a tela dizer. As vendas em unidades; os pratos, pelo nome. */
export type ForaDaConta = {
  vendas: { aplicativo: number; variacao: number; semLoja: number; foraDoCardapio: number };
  semPreco: string[];
  parados: string[];
};
export type Quadro = {
  pratos: PratoDoQuadro[];
  cortes: Map<string, Corte | SemCorte>;
  totais: TotalDoLugar[];
  fora: ForaDaConta;
  /** Os preços sugeridos terminam em ,90 (Taxas e margem). */
  arredonda: boolean;
};

const SEM_GRUPO = 'sem-grupo';
export const chaveDoGrupo = (p: Pick<LinhaDoCadastro, 'grupoId'>): string => p.grupoId ?? SEM_GRUPO;
export const corteDe = (q: Pick<Quadro, 'cortes'>, p: PratoDoQuadro): Corte | SemCorte => q.cortes.get(chaveDoGrupo(p.linha)) ?? { semCorte: 'poucos', pratos: 0 };

/** A conta de um lugar com este preço: a de cada loja, na média pela venda. */
export const contaNasLojas = (partes: readonly ParteDaLoja[], preco: number): Conta =>
  contaMedia(partes.map((p) => ({ conta: contaDoPreco(p.calculo, p.custo, preco), vendeu: p.vendeu })));
/** O que sobra no período com este preço: a soma de cada loja, em centavos. A venda por peso pode ter fração. */
export const sobrouNasLojas = (partes: readonly ParteDaLoja[], preco: number): number =>
  partes.reduce((n, p) => n + Math.round(contaDoPreco(p.calculo, p.custo, preco).sobra * p.vendeu), 0);

// ─── A montagem ──────────────────────────────────────────────────────────────

/** O custo do prato para a conta deste lugar: o do salão é o do balcão; nos outros, a parte a mais do delivery é a embalagem. */
function custoNoLugar(custos: CustosDaLoja, p: LinhaDoCadastro, lugar: Lugar): { custo: CustoDoPrato; fonte: FonteDoCusto } | null {
  const balcao = custos.custo(p, 'balcao');
  if (lugar === 'balcao') return balcao && { custo: { ficha: emCentavos(balcao.custo), embalagem: 0 }, fonte: balcao.fonte };
  const delivery = custos.custo(p, 'delivery');
  if (!delivery) return null;
  const inteiro = emCentavos(delivery.custo);
  const ficha = balcao ? Math.min(emCentavos(balcao.custo), inteiro) : inteiro;
  return { custo: { ficha, embalagem: inteiro - ficha }, fonte: delivery.fonte };
}

export function montarQuadro({ cadastro, lojas, vendas, direitos }: EntradaDoQuadro): Quadro {
  const ids = new Set(lojas.map((l) => l.id));
  const naLista = cadastro.filter((p) => p.ativo && (!p.lojaId || ids.has(p.lojaId)));
  const linhaDe = new Map(naLista.map((p) => [p.id, p]));
  const fora: ForaDaConta = { vendas: { aplicativo: 0, variacao: 0, semLoja: 0, foraDoCardapio: 0 }, semPreco: [], parados: [] };
  const vendeuEm = new Map<string, number>();
  const chave = (prato: string, lugar: Lugar, loja: string) => `${prato}|${lugar}|${loja}`;
  for (const v of vendas) {
    if (v.lojaId && !ids.has(v.lojaId)) continue; // de uma loja que esta tela não mostra
    const noApp = v.lugar === 'ifood' || v.lugar === '99food';
    if (v.lugar === 'outro' || (noApp && !direitos[v.lugar as 'ifood' | '99food'])) fora.vendas.aplicativo += v.quantidade;
    else if (!v.lojaId) fora.vendas.semLoja += v.quantidade;
    else if (!linhaDe.has(v.prato)) fora.vendas.foraDoCardapio += v.quantidade;
    // Nos aplicativos o Regem tem o preço do produto, e não o de cada variação.
    else if (noApp && linhaDe.get(v.prato)!.variacaoId) fora.vendas.variacao += v.quantidade;
    else {
      const k = chave(v.prato, v.lugar as Lugar, v.lojaId);
      vendeuEm.set(k, (vendeuEm.get(k) ?? 0) + v.quantidade);
    }
  }

  const pratos: Omit<PratoDoQuadro, 'tipo'>[] = [];
  for (const linha of naLista) {
    const daqui = lojas.filter((l) => !linha.lojaId || l.id === linha.lojaId);
    const campos = camposDe(linha);
    const noAr: PorLugar<boolean> = { balcao: linha.noBalcao, cardapio: linha.noCardapio, ifood: linha.noIfood && direitos.ifood, '99food': linha.na99 && direitos['99food'] };
    const p: Omit<PratoDoQuadro, 'tipo'> = { id: linha.id, linha, campos, vendeu: 0, onde: [], semPreco: [], lugares: [], fonte: null, falta: null, resumo: null };
    for (const lugar of LUGARES) {
      const vendeu = daqui.reduce((n, l) => n + (vendeuEm.get(chave(linha.id, lugar, l.id)) ?? 0), 0);
      // Pausado lá e sem venda: não está naquele lugar. Pausado hoje, mas vendido no período, ainda conta.
      if (!noAr[lugar] && !(vendeu > 0)) continue;
      p.vendeu += vendeu;
      const preco = precoCobrado(lugar, campos, linha.promocao);
      if (preco === null) p.semPreco.push(lugar);
      else p.onde.push({ lugar, preco, vendeu });
    }
    if (!p.onde.length) {
      // A linha do produto que tem variações só existe para os aplicativos: sem nenhum, não há o que dizer dela.
      const soDasVariacoes = cadastro.some((x) => x.produtoId === linha.produtoId && x.variacaoId) && !linha.variacaoId;
      if (!soDasVariacoes || p.semPreco.length) (p.semPreco.length ? fora.semPreco : fora.parados).push(linha.nome);
      continue;
    }
    for (const { lugar, preco } of p.onde) {
      const partes: ParteDaLoja[] = [];
      let vendeuSemCusto: LojaDaConta | null = null;
      for (const loja of daqui) {
        const vendeu = vendeuEm.get(chave(linha.id, lugar, loja.id)) ?? 0;
        const c = custoNoLugar(loja.custos, linha, lugar);
        if (c) {
          partes.push({ lojaId: loja.id, calculo: calculoNoLugar(lugar, c.custo, loja.taxas), custo: c.custo, vendeu });
          p.fonte ??= c.fonte;
        } else if (vendeu > 0) vendeuSemCusto ??= loja;
      }
      // O custo que falta na loja que vendeu falta para o prato inteiro: sem ele, a soma das outras diria menos do que foi.
      if (vendeuSemCusto || !partes.length) {
        p.falta = (vendeuSemCusto ?? daqui[0]).custos.falta(linha, canalDo(lugar));
        p.lugares = [];
        break;
      }
      const conta = contaNasLojas(partes, preco);
      p.lugares.push({ lugar, conta, vendeu: partes.reduce((n, x) => n + x.vendeu, 0), sobrou: sobrouNasLojas(partes, preco), partes });
    }
    if (p.lugares.length) p.resumo = resumir(p.lugares);
    pratos.push(p);
  }

  const cortes = new Map<string, Corte | SemCorte>();
  for (const grupo of new Set(pratos.map((p) => chaveDoGrupo(p.linha)))) {
    const comConta = pratos.filter((p) => p.resumo && chaveDoGrupo(p.linha) === grupo);
    cortes.set(grupo, corteDoGrupo(comConta.map((p) => ({ vendeu: p.vendeu, comConta: p.resumo!.comConta, sobrou: p.resumo!.sobrou }))));
  }
  const comTipo = pratos.map((p): PratoDoQuadro => ({
    ...p, tipo: p.resumo ? tipoDoPrato({ vendeu: p.vendeu, media: p.resumo.media, perde: p.resumo.perde }, cortes.get(chaveDoGrupo(p.linha))!) : 'custo',
  }));
  const totais = LUGARES.map((lugar): TotalDoLugar => {
    const la = comTipo.flatMap((p) => p.lugares.filter((l) => l.lugar === lugar));
    return { lugar, vendeu: la.reduce((n, l) => n + l.vendeu, 0), vendas: la.reduce((n, l) => n + Math.round(l.conta.preco * l.vendeu), 0), sobrou: la.reduce((n, l) => n + l.sobrou, 0) };
  }).filter((t) => comTipo.some((p) => p.lugares.some((l) => l.lugar === t.lugar)));
  return { pratos: ordenarPratos(comTipo), cortes, totais, fora, arredonda: lojas.every((l) => l.taxas.taxas.geral.arred) };
}

// ─── O preço novo ────────────────────────────────────────────────────────────

/** O que um preço novo faz num lugar. Sem o custo, só o preço de antes e o de depois. */
export type Efeito = { lugar: Lugar; de: number; para: number; antes: Conta | null; depois: Conta | null; volta: number | null };

/**
 * O que muda em cada lugar com estes preços gravados. Mudar o do balcão com o cardápio digital em branco muda os dois; no cardápio em
 * promoção, o cliente segue pagando o da promoção. Só saem os lugares em que o preço cobrado muda.
 */
export function efeitoDe(p: PratoDoQuadro, novos: Partial<Campos>): Efeito[] {
  const campos = { ...p.campos, ...novos };
  return p.onde.flatMap(({ lugar, preco }): Efeito[] => {
    const para = precoCobrado(lugar, campos, p.linha.promocao);
    if (para === null || para === preco) return [];
    const l = p.lugares.find((x) => x.lugar === lugar);
    if (!l) return [{ lugar, de: preco, para, antes: null, depois: null, volta: null }];
    return [{ lugar, de: preco, para, antes: l.conta, depois: contaNasLojas(l.partes, para), volta: sobrouNasLojas(l.partes, para) - l.sobrou }];
  });
}

/** Quanto volta por mês, em todos os lugares em que o preço muda. */
export const voltaPorMes = (efeitos: readonly Efeito[]): number => efeitos.reduce((n, e) => n + (e.volta ?? 0), 0);

export type Sugestao =
  | { lugar: Lugar; de: number; para: number; deixa: number; volta: number; tambem: Lugar[] }
  /** Sem preço a sugerir: subiria demais de uma vez, ou é a promoção que tira a sobra. */
  | { lugar: Lugar; porque: 'demais' | 'promocao' };

/**
 * O lugar em que um preço novo resolve: onde a loja perde; sem prejuízo, o que deixa menos entre os lugares em que o prato vendeu. Subir o preço
 * onde ninguém pediu não traz nada de volta.
 */
function ondeMudar(p: PratoDoQuadro): LugarDoPrato {
  const pior = p.lugares.find((l) => l.lugar === p.resumo!.pior)!;
  const vendeu = p.lugares.filter((l) => l.vendeu > 0);
  return pior.conta.sobra < 0 || !vendeu.length ? pior : vendeu.reduce((a, b) => (b.conta.sobra < a.conta.sobra ? b : a));
}

/**
 * O preço que eu poria no lugar do prato que mais precisa. `null`: ele já deixa o que o prato e o grupo deixam. Quando nada no grupo deixa
 * dinheiro, o alvo é o preço recomendado da calculadora, pela margem que a loja quer.
 */
export function sugestaoDe(p: PratoDoQuadro, corte: Corte | SemCorte, arredonda: boolean): Sugestao | null {
  if (!p.resumo) return null;
  const pior = ondeMudar(p);
  if (pior.lugar === 'cardapio' && emPromocao(p)) return { lugar: 'cardapio', porque: 'promocao' };
  const contaDe = (preco: number) => contaNasLojas(pior.partes, preco);
  const alvo = alvoDaSobra(p.lugares.find((l) => l.lugar === p.resumo!.melhor)!.conta.sobra, corte);
  const recomendado = Math.max(...pior.partes.map((x) => x.calculo.recomendado ?? 0));
  const s = sugerirPreco(contaDe, pior.conta.preco, alvo ?? (recomendado > 0 ? contaDe(emCentavos(recomendado)).sobra : Infinity), arredonda);
  if (s === null) return null;
  if (s === 'demais') return { lugar: pior.lugar, porque: 'demais' };
  const efeitos = efeitoDe(p, { [pior.lugar]: s.preco });
  return { lugar: pior.lugar, de: pior.conta.preco, para: s.preco, deixa: s.conta.sobra, volta: voltaPorMes(efeitos), tambem: efeitos.map((e) => e.lugar).filter((l) => l !== pior.lugar) };
}
