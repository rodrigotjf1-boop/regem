import { frear, type DoLixo, type Freio } from '../lixo/na-lista-do-preparo';
import type { ContaDaLoja, ContaDoItem } from './conta-do-preparo';
import { arredondar, familiaDaUnidade } from './dias-parecidos';
import type { OrdemLida } from './preparo.leitura';
import { comecarAs, folgaDoItem, pacotesParaTirar, porOrdemDeComecar, quantoFazer, situacaoDoPreparo, type Fazer, type Pronto, type SituacaoDoPreparo } from './quanto-fazer';

// A LISTA DE AGORA — só conta, sem banco. A conta do dia (`conta-do-preparo.ts`) mais o que muda a toda hora: o que tem pronto, o que já saiu
// hoje, as ordens e o que a pessoa disse. A tela, a gaveta e quem abre a ordem saem daqui: o número é um só (V74).

export type AjusteDoPreparo = { prontaAs: string; chuvaEDatas: boolean; folga: number | null; freezer: boolean };
export type DitoDoItem = {
  folga: number | null;
  prontoAte: string | null;
  /** O tamanho do pacote do insumo que se guarda congelado. */
  pacote: number | null;
  /** Quanto alguém viu pronto, e quanto já tinha saído no dia até ali. */
  tem: { quanto: number; saiu: number; dia: string; em: string; quem: string | null } | null;
};
export type AoVivo = {
  hoje: string;
  ajuste: AjusteDoPreparo;
  dito: ReadonlyMap<string, DitoDoItem>;
  saldos: ReadonlyMap<string, number>;
  saiuHoje: ReadonlyMap<string, number>;
  /** As de hoje, por ficha. */
  ordens: ReadonlyMap<string, readonly OrdemLida[]>;
  /** O lote que vem primeiro, a mudança em teste e o que foi guardado ontem (QP3). */
  lixo?: DoLixo;
};

/** A ordem que ainda vai entregar, e a que já entregou tudo, seguram a linha. A que ficou pela metade ou foi cancelada pede outra. */
const VAI_ENTREGAR = new Set(['planejada', 'liberada', 'em_producao', 'aguardando_lancamento', 'pendencia_critica']);
const ENTREGOU = 'concluida_total';
export const seguraALinha = (o: Pick<OrdemLida, 'status'>): boolean => VAI_ENTREGAR.has(o.status) || o.status === ENTREGOU;

/** `guardado`: o que alguém guardou ontem com etiqueta, na pergunta do fim do dia. */
export type DeQuemEOTem = 'estoque' | 'pessoa' | 'guardado';
export type OQueTem = Pronto & { deQuem: DeQuemEOTem | null; quem: string | null };

/**
 * O que está pronto agora. O que a pessoa disse hoje vence, com o que saiu e o que ficou pronto depois dali. Sem ela, o saldo do estoque,
 * quando o item é controlado; sem saldo, o que foi guardado ontem com etiqueta. Negativo é entrada que não foi lançada, e o preparado que
 * sai pela receita não tem saldo: "não sei".
 */
export function oQueTem(i: Pick<ContaDoItem, 'id' | 'fichaId' | 'pelaReceita'>, v: AoVivo): OQueTem {
  const saiu = v.saiuHoje.get(i.id) ?? 0;
  const ordens = v.ordens.get(i.fichaId) ?? [];
  const soma = (l: readonly OrdemLida[], de: (o: OrdemLida) => number) => l.reduce((s, o) => s + de(o), 0);
  const aCaminho = soma(ordens.filter((o) => VAI_ENTREGAR.has(o.status)), (o) => o.planejada);
  const dito = v.dito.get(i.id)?.tem;
  if (dito && dito.dia === v.hoje) {
    const depois = soma(ordens.filter((o) => o.concluidaEm !== null && o.concluidaEm > dito.em), (o) => o.produzida);
    return { tem: Math.max(0, dito.quanto + depois - Math.max(0, saiu - dito.saiu)), saiuHoje: saiu, aCaminho, deQuem: 'pessoa', quem: dito.quem };
  }
  const saldo = i.pelaReceita ? undefined : v.saldos.get(i.id);
  if (saldo !== undefined && saldo >= 0) return { tem: saldo, saiuHoje: saiu, aCaminho, deQuem: 'estoque', quem: null };
  const guardado = v.lixo?.guardados.get(i.id);
  if (guardado !== undefined) return { tem: Math.max(0, guardado + soma(ordens, (o) => o.produzida) - saiu), saiuHoje: saiu, aCaminho, deQuem: 'guardado', quem: null };
  // Sem saber o que tem, o que as ordens de hoje já entregaram conta: parte dele pode ter saído, e não se desconta duas vezes.
  return { tem: null, saiuHoje: Math.max(saiu, soma(ordens, (o) => o.produzida)), aCaminho, deQuem: null, quem: null };
}

export type OrdemDaLinha = { quantidade: number; unidade: string; abertaAs: string; comeca: string | null; pronto: string | null; pronta: boolean; quantas: number };
export type LinhaDoPreparo = {
  item: string;
  nome: string;
  unidade: string;
  situacao: SituacaoDoPreparo;
  conta: ContaDoItem['conta'];
  emTesteAte: string | null;
  /** O que deve sair hoje, antes da folga; nulo quando ainda não dá. */
  deveSair: number | null;
  folga: { pct: number; soma: number } | null;
  tem: number | null;
  temDeQuem: DeQuemEOTem | null;
  saiuHoje: number;
  /** Quanto fazer; nulo quando não há conta ou a receita não rende na unidade do item. */
  fazer: number | null;
  /** Quanto a receita rende; nulo quando não rende na unidade do item. */
  passo: number | null;
  comecarAs: string | null;
  prontoAte: string | null;
  falta: ContaDoItem['falta'];
  desdeQuando: string;
  semanaPassada: ContaDoItem['semanaPassada'];
  ordem: OrdemDaLinha | null;
  /** O que fez a quantidade ficar abaixo da conta; sem nada, o campo não vem. */
  freio?: Freio;
};

function ordemDaLinha(ordens: readonly OrdemLida[]): OrdemDaLinha | null {
  const seguram = ordens.filter(seguraALinha);
  if (!seguram.length) return null;
  const [primeira] = seguram;
  const mesma = seguram.filter((o) => o.unidade === primeira.unidade);
  return {
    quantidade: Number(mesma.reduce((s, o) => s + (o.status === ENTREGOU ? o.produzida || o.planejada : o.planejada), 0).toPrecision(12)), unidade: primeira.unidade, abertaAs: primeira.abertaAs, comeca: primeira.comeca,
    pronto: primeira.pronto, pronta: seguram.every((o) => o.status === ENTREGOU), quantas: seguram.length,
  };
}

export function linhaDoPreparo(i: ContaDoItem, v: AoVivo): LinhaDoPreparo & { exato: Fazer | null } {
  const dito = v.dito.get(i.id);
  const pct = folgaDoItem(v.ajuste.folga, dito?.folga ?? null, i.folgaDeFabrica);
  const pronto = oQueTem(i, v);
  const daConta = i.previsao ? quantoFazer(i.previsao.valor, pct, pronto, i.passo ?? 0) : null;
  const ordens = v.ordens.get(i.fichaId) ?? [];
  const jaFeito = pronto.aCaminho + ordens.reduce((s, o) => s + o.produzida, 0);
  const { quantidade: cabe, freio } = frear(daConta?.quantidade ?? 0, i.passo ?? 0, jaFeito, i.id, v.lixo);
  const fazer = daConta && { ...daConta, quantidade: cabe };
  const ordem = ordemDaLinha(ordens);
  const prontoAte = dito?.prontoAte ?? null;
  const quantidade = fazer && i.passo ? fazer.quantidade : null;
  return {
    item: i.id, nome: i.nome, unidade: i.unidade, conta: i.conta, emTesteAte: i.emTesteAte,
    situacao: situacaoDoPreparo({ temOrdem: ordem !== null, fazer, conta: i.conta, receita: i.passo !== null }),
    deveSair: i.previsao && arredondar(i.previsao.valor, i.unidade), folga: fazer && { pct, soma: arredondar(fazer.folga, i.unidade) },
    tem: pronto.tem === null ? null : arredondar(pronto.tem, i.unidade), temDeQuem: pronto.deQuem, saiuHoje: arredondar(pronto.saiuHoje, i.unidade),
    fazer: quantidade, passo: i.passo, comecarAs: quantidade ? comecarAs(prontoAte, i.tempo, quantidade) : null, prontoAte,
    falta: i.falta, desdeQuando: i.desdeQuando, semanaPassada: i.semanaPassada, ordem, ...(freio && { freio }), exato: fazer,
  };
}

/** A loja fechada não prepara nada; se alguma coisa saiu hoje, ela abriu. */
export const naoAbreHoje = (c: ContaDaLoja, v: AoVivo): boolean => c.fechada !== null && ![...v.saiuHoje.values()].some((q) => q > 0);

export function montarLista(c: ContaDaLoja, v: AoVivo): LinhaDoPreparo[] {
  if (naoAbreHoje(c, v)) return [];
  return c.itens
    .map((i) => {
      const { exato: _exato, ...linha } = linhaDoPreparo(i, v);
      return linha;
    })
    .sort((a, b) => porOrdemDeComecar({ ...a, id: a.item }, { ...b, id: b.item }));
}

// ─── O freezer ───────────────────────────────────────────────────────────────

export type InsumoCongelado = { id: string; nome: string; unidade: string; pacote: number; /** Quanto vai em 1 unidade de cada item preparado. */ porUnidade: ReadonlyMap<string, number> };
export type TirarDoFreezer = { item: string; nome: string; unidade: string; pacotes: number; pacote: number; quanto: number; tem: number | null };

/**
 * O que tirar hoje para o preparo de amanhã. O que já está descongelado só uma pessoa sabe: sem ela, nada se desconta, e a tela diz. O insumo
 * de que nenhum item tem a conta de amanhã não aparece: zero pacotes seria um palpite.
 */
export function oQueTirarDoFreezer(c: ContaDaLoja, v: AoVivo, congelados: readonly InsumoCongelado[]): TirarDoFreezer[] {
  if (!v.ajuste.freezer || c.amanhaFechada) return [];
  return congelados.flatMap((g) => {
    const usos = c.itens.flatMap((i) => {
      const porUnidade = g.porUnidade.get(i.id) ?? 0;
      if (!i.amanha || porUnidade <= 0) return [];
      const pct = folgaDoItem(v.ajuste.folga, v.dito.get(i.id)?.folga ?? null, i.folgaDeFabrica);
      return [{ porUnidade, previsto: i.amanha.valor, folga: (i.amanha.valor * pct) / 100 }];
    });
    if (!usos.length) return [];
    const dito = v.dito.get(g.id)?.tem;
    const tem = dito && dito.dia === v.hoje ? dito.quanto : null;
    const pacotes = pacotesParaTirar({ usos, tem: tem ?? 0, pacote: g.pacote });
    return [{ item: g.id, nome: g.nome, unidade: g.unidade, pacotes, pacote: g.pacote, quanto: Number((pacotes * g.pacote).toPrecision(12)), tem }];
  });
}

/** Quanto a data de amanhã mudaria a conta de um item, se a pessoa mandar contar: o que mais sai, para ela ver o tamanho da mudança. */
export function exemploDaData(c: ContaDaLoja): { nome: string; unidade: string; de: number; para: number } | null {
  const d = c.dataDeAmanha;
  if (!d || d.vale || !d.vezes) return null;
  const com = c.itens.filter((i) => i.amanha && familiaDaUnidade(i.unidade) === 'inteira');
  const maior = (com.length ? com : c.itens.filter((i) => i.amanha)).reduce<ContaDoItem | null>((m, i) => (!m || i.amanha!.valor > m.amanha!.valor ? i : m), null);
  return maior && { nome: maior.nome, unidade: maior.unidade, de: arredondar(maior.amanha!.valor, maior.unidade), para: arredondar(maior.amanha!.valor * (1 + d.variacao), maior.unidade) };
}
