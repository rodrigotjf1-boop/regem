import { NOME_DA_FORMA } from '../conciliacao/conciliacao.taxas';
import type { FonteDoCusto } from '../produto/custo-do-combo';
import { LUGARES, mesesCompletos, MESES_SEM_SUBIR, porLugar, TEXTO_DO_LUGAR, TEXTO_DO_TIPO, type Conta, type Lugar, type Tipo } from './conta-do-prato';
import { canalDo, type CanalDoCusto, type Falta, type LinhaDoCadastro } from './custos-dos-pratos';
import { COMECO_DA_TRILHA, type Troca } from './lucro.leitura';
import { corteDe, emPromocao, sugestaoDe, type ForaDaConta, type PratoDoQuadro, type Sugestao } from './quadro-do-lucro';
import type { QuadroLido } from './quadro-do-lucro.service';

// O QUE A TELA "LUCRO DE CADA PRATO" RECEBE. Só contas: o quadro, com o que a pessoa já disse, vira a resposta. São duas, e nenhuma é a outra
// com campos escondidos: a do lucro, para o presidente (e para o gerente, quando o presidente liga), e a do gerente, que nasce sem custo, sem
// sobra e sem taxa (LP-14).

// ─── O preço no tempo ────────────────────────────────────────────────────────

export type PrecoNoTempo = {
  /** O dia em que subiu pela última vez, quando a trilha sabe. */
  subiu: string | null;
  /** Desde quando não sobe: aquele dia ou, sem ele, o do cadastro ou o do começo da trilha, o mais novo. */
  desde: string;
  meses: number;
  /** A trilha não alcança o começo: pode fazer mais tempo. */
  aoMenos: boolean;
};

const oMaisNovo = (a: string, b: string): string => (a > b ? a : b);

export function precoNoTempo(p: Pick<LinhaDoCadastro, 'criadoEm'>, troca: Troca | undefined, hoje: string): PrecoNoTempo {
  const subiu = troca?.subiu ?? null;
  const desde = subiu ?? oMaisNovo(p.criadoEm, COMECO_DA_TRILHA);
  return { subiu, desde, meses: Math.max(mesesCompletos(desde, hoje), 0), aoMenos: !subiu && p.criadoEm < COMECO_DA_TRILHA };
}

/** Sem mudança NENHUMA há um ano: o preço que baixou no mês passado foi decisão de alguém, e não esquecimento. */
export const parouHaUmAno = (p: Pick<LinhaDoCadastro, 'criadoEm'>, troca: Troca | undefined, hoje: string): boolean =>
  mesesCompletos(troca?.mudou ?? oMaisNovo(p.criadoEm, COMECO_DA_TRILHA), hoje) >= MESES_SEM_SUBIR;

// ─── O que vem de fora do quadro ─────────────────────────────────────────────

/**
 * Um insumo que puxou o custo, pela nota: o dia dela e quanto subiu em relação à nota anterior, em %. `contra`: nenhuma nota subiu contra a
 * anterior, e a alta é a do custo dele no estoque, com a nota deste dia. `certo`: alguém da loja conferiu.
 */
export type Causa = { itemId: string; nome: string; dia: string; pct: number; contra?: 'custo'; certo?: boolean };
/** O custo de um prato antes e depois, em centavos, no dia em que a mudança foi vista. */
export type CustoQueMudou = { dia: string; de: number; para: number; causas: Causa[]; perdeEm: Lugar[] };
/** Como ficou guardado: em que loja, e de qual custo são os números (o da entrega leva a embalagem). */
export type MudouNaLoja = CustoQueMudou & { lojaId: string; canal: CanalDoCusto };

/**
 * O custo voltou: a nota foi corrigida, ou a seguinte veio mais barata, e sobrou menos da metade da alta. O prato que não está à venda ali,
 * ou que está sem custo agora, não diz que voltou.
 */
export function custoVoltou(p: Pick<PratoDoQuadro, 'lugares'> | undefined, m: Pick<MudouNaLoja, 'lojaId' | 'canal' | 'de' | 'para'>): boolean {
  const daqui = p?.lugares.filter((l) => canalDo(l.lugar) === m.canal).flatMap((l) => l.partes).find((x) => x.lojaId === m.lojaId);
  return !!daqui && (daqui.custo.ficha + daqui.custo.embalagem - m.de) * 2 < m.para - m.de;
}
/** A nota ainda aperta o prato: o custo subiu e não voltou, e o preço não mudou depois dela, que é a resposta a ela. */
export const aindaAperta = (p: Pick<PratoDoQuadro, 'lugares'>, m: MudouNaLoja, troca: Troca | undefined): boolean =>
  m.para > m.de && !(troca && troca.mudou >= m.dia) && !custoVoltou(p, m);
/** A mudança de preço mais recente do prato que ainda dá para desfazer. */
export type QueVolta = { mudanca: string; ate: string };

export type AoLado = {
  mostrarTipos: boolean;
  /** Prato → o dia em que ele volta a pedir ("Deixar assim"). */
  adiados: ReadonlyMap<string, string>;
  /** Prato → as vezes em que o custo dele mudou nos últimos 30 dias, da mais nova à mais antiga. */
  mudaram: ReadonlyMap<string, readonly MudouNaLoja[]>;
  /** Prato → a volta que existe. Vazio para quem não muda preço. */
  voltam: ReadonlyMap<string, QueVolta>;
  /** Os pratos que o reajuste do ano muda. */
  noReajuste: ReadonlySet<string>;
};

// ─── O prato na tela ─────────────────────────────────────────────────────────

export type LugarNaTela = { lugar: Lugar; preco: number; vendeu: number; conta: Omit<Conta, 'preco'> | null; sobrou: number | null };
export type PratoNaTela = {
  id: string;
  produtoId: string;
  /** O preço de cada variação se muda em Cadastros › Cardápio. */
  variacao: boolean;
  nome: string;
  grupoId: string | null;
  grupo: string | null;
  tipo: Tipo;
  /** Por que o grupo não separa em tipos; nulo quando separa. */
  semCorte: 'poucos' | 'sem_venda' | null;
  vendeu: number;
  lugares: LugarNaTela[];
  semPreco: Lugar[];
  resumo: { sobrou: number; media: number; pior: Lugar; melhor: Lugar } | null;
  fonte: FonteDoCusto | null;
  falta: Falta | null;
  promocao: boolean;
  sugestao: Sugestao | null;
  /** O custo que mudou numa nota: a mais nova que ainda aperta; sem nenhuma, a mais nova. */
  mudou: (CustoQueMudou & { aperta: boolean }) | null;
  preco: PrecoNoTempo;
  adiadoAte: string | null;
  volta: QueVolta | null;
  /** No cardápio digital e em destaque: o "Pôr em destaque" só muda algo em quem está lá. */
  noCardapio: boolean;
  destaque: boolean;
};

/** O que pede uma decisão, na ordem do cartão. O preço sugerido e os números estão no prato. */
export type Pedido =
  | { como: 'prejuizo' | 'apertou' | 'pouco' | 'parado'; prato: string }
  | { como: 'reajuste'; quantos: number; nomes: string[] };

/** Quantos pratos o cartão "O que pede você" mostra; os outros estão na lista, pela situação. */
export const PEDEM_NO_CARTAO = 5;

export type TotalNaTela = { lugar: Lugar; vendeu: number; vendas: number; sobrou: number; deCadaCem: number | null };

const semSituacao = (t: Tipo, mostrarTipos: boolean): Tipo => (mostrarTipos || t === 'preju' || t === 'custo' ? t : 'sem_tipo');

function pratoNaTela(p: PratoDoQuadro, q: QuadroLido, lado: AoLado): PratoNaTela {
  const { linha } = p;
  const contas = new Map(p.lugares.map((l) => [l.lugar, l]));
  const troca = q.trocas.get(p.id);
  const mudancas = lado.mudaram.get(p.id) ?? [];
  const apertada = mudancas.find((m) => aindaAperta(p, m, troca));
  const mudou = apertada ?? mudancas[0];
  const aperta = !!apertada;
  const corte = corteDe(q, p);
  const tipo = semSituacao(p.tipo, lado.mostrarTipos);
  const pedePreco = tipo === 'preju' || aperta || (tipo === 'vs' && !lado.noReajuste.has(p.id));
  const adiadoAte = lado.adiados.get(p.id) ?? null;
  return {
    id: p.id, produtoId: linha.produtoId, variacao: !!linha.variacaoId, nome: linha.nome, grupoId: linha.grupoId, grupo: linha.grupo, tipo,
    semCorte: lado.mostrarTipos && 'semCorte' in corte ? corte.semCorte : null, vendeu: p.vendeu,
    lugares: p.onde.map(({ lugar, preco, vendeu }): LugarNaTela => {
      const l = contas.get(lugar);
      if (!l) return { lugar, preco, vendeu, conta: null, sobrou: null };
      const { preco: _preco, ...conta } = l.conta;
      return { lugar, preco, vendeu, conta, sobrou: l.sobrou };
    }),
    semPreco: p.semPreco,
    resumo: p.resumo && { sobrou: p.resumo.sobrou, media: Math.round(p.resumo.media), pior: p.resumo.pior, melhor: p.resumo.melhor },
    fonte: p.fonte, falta: p.falta, promocao: emPromocao(p), sugestao: pedePreco ? sugestaoDe(p, corte, q.arredonda) : null,
    mudou: mudou ? { dia: mudou.dia, de: mudou.de, para: mudou.para, causas: mudou.causas, perdeEm: mudou.perdeEm, aperta } : null, preco: precoNoTempo(linha, troca, q.hoje),
    adiadoAte: adiadoAte && adiadoAte > q.hoje ? adiadoAte : null, volta: lado.voltam.get(p.id) ?? null, noCardapio: linha.noCardapio, destaque: linha.destaque,
  };
}

/** Quanto a loja perdeu no período no lugar em que o prato dá prejuízo. */
const perdeu = (p: PratoNaTela): number => -(p.lugares.find((l) => l.lugar === p.resumo!.pior)!.sobrou ?? 0);
const voltaria = (p: PratoNaTela): number => (p.sugestao && 'volta' in p.sugestao ? p.sugestao.volta : 0);
const doMaior = (de: (p: PratoNaTela) => number) => (a: PratoNaTela, b: PratoNaTela) => de(b) - de(a) || (a.id < b.id ? -1 : 1);

function oQuePede(pratos: readonly PratoNaTela[], reajuste: { quantos: number; nomes: string[] } | null): { pedem: Pedido[]; mais: number } {
  const agora = pratos.filter((p) => !p.adiadoAte);
  const apertam = agora.filter((p) => p.tipo !== 'preju' && p.mudou?.aperta && p.sugestao);
  const pedem: Pedido[] = [
    ...agora.filter((p) => p.tipo === 'preju').sort(doMaior(perdeu)).map((p) => ({ como: 'prejuizo' as const, prato: p.id })),
    ...apertam.sort(doMaior(voltaria)).map((p) => ({ como: 'apertou' as const, prato: p.id })),
    ...agora.filter((p) => p.tipo === 'vs' && voltaria(p) > 0 && !apertam.includes(p)).sort(doMaior(voltaria)).map((p) => ({ como: 'pouco' as const, prato: p.id })),
  ];
  const parado = agora.filter((p) => p.tipo === 'sp' && p.noCardapio && !p.destaque).sort(doMaior((p) => p.resumo!.media))[0];
  return {
    pedem: [
      ...pedem.slice(0, PEDEM_NO_CARTAO),
      ...(reajuste?.quantos ? [{ como: 'reajuste' as const, ...reajuste }] : []),
      ...(parado ? [{ como: 'parado' as const, prato: parado.id }] : []),
    ],
    mais: Math.max(pedem.length - PEDEM_NO_CARTAO, 0),
  };
}

const deCadaCem = (sobrou: number, vendas: number): number | null => (vendas > 0 ? Math.round((sobrou * 10_000) / vendas) : null);

export type TelaDoLucro = {
  vista: 'lucro';
  hoje: string;
  de: string;
  ate: string;
  lojas: { id: string; nome: string }[];
  /** A conta é a de uma loja, e o preço muda em todas. */
  precoDeTodas: boolean;
  textos: { tipos: typeof TEXTO_DO_TIPO; lugares: typeof TEXTO_DO_LUGAR };
  mostrarTipos: boolean;
  pode: { mudar: boolean };
  totais: { lugares: TotalNaTela[]; vendas: number; sobrou: number };
  /** O prato que mais tira dinheiro, no lugar em que perde; `outros`, quantos mais dão prejuízo. */
  perde: { prato: string; nome: string; lugar: Lugar; cada: number; vendeu: number; outros: number } | null;
  pedem: Pedido[];
  pedemMais: number;
  pratos: PratoNaTela[];
  semCusto: number;
  fora: ForaDaConta;
  taxas: { loja: string; salvas: boolean; balcao: TaxaNaTela; cardapio: TaxaNaTela }[];
  /** O que o gerente que vê o lucro tem para fazer; nulo para o presidente, que tem o que pede uma decisão. */
  tarefas: Tarefa[] | null;
};
/** Quanto a forma de pagamento leva no lugar, de onde saiu, e as formas que foram pela da maquininha porque a loja não disse a delas. */
export type TaxaNaTela = { pct: number; de: 'vendas' | 'pix_cardapio' | 'maquininha'; semTaxa: string[] };

export function telaDoLucro(q: QuadroLido, lojas: readonly { id: string; nome: string; sozinha: boolean }[], lado: AoLado, reajuste: { quantos: number; nomes: string[] } | null, podeMudar: boolean): Omit<TelaDoLucro, 'tarefas'> {
  const pratos = q.pratos.map((p) => pratoNaTela(p, q, lado));
  const { pedem, mais } = podeMudar ? oQuePede(pratos, reajuste) : { pedem: [], mais: 0 };
  const perdem = pratos.filter((p) => p.tipo === 'preju' && !p.adiadoAte).sort(doMaior(perdeu));
  const [pior] = perdem;
  const la = pior && pior.lugares.find((l) => l.lugar === pior.resumo!.pior)!;
  const lugares = q.totais.map((t) => ({ ...t, deCadaCem: deCadaCem(t.sobrou, t.vendas) }));
  const naTaxa = (t: QuadroLido['taxas'][number]['pagamento']['balcao']): TaxaNaTela => ({ pct: t.pct, de: t.de, semTaxa: t.semTaxa.map((f) => NOME_DA_FORMA[f]) });
  return {
    vista: 'lucro', hoje: q.hoje, de: q.de, ate: q.ate, lojas: lojas.map(({ id, nome }) => ({ id, nome })), precoDeTodas: lojas.length === 1 && !lojas[0].sozinha,
    textos: { tipos: TEXTO_DO_TIPO, lugares: porLugar((l) => TEXTO_DO_LUGAR[l]) }, mostrarTipos: lado.mostrarTipos, pode: { mudar: podeMudar },
    totais: { lugares, vendas: lugares.reduce((n, t) => n + t.vendas, 0), sobrou: lugares.reduce((n, t) => n + t.sobrou, 0) },
    perde: pior ? { prato: pior.id, nome: pior.nome, lugar: la.lugar, cada: -la.conta!.sobra, vendeu: la.vendeu, outros: perdem.length - 1 } : null,
    pedem, pedemMais: mais, pratos, semCusto: pratos.filter((p) => p.tipo === 'custo').length, fora: q.fora,
    taxas: q.taxas.map((t) => ({ loja: lojas.find((l) => l.id === t.lojaId)!.nome, salvas: t.salvas, balcao: naTaxa(t.pagamento.balcao), cardapio: naTaxa(t.pagamento.cardapio) })),
  };
}

// ─── A vista do gerente ──────────────────────────────────────────────────────

/**
 * O que o gerente faz para a conta ficar certa. Nenhum custo, sobra nem taxa: da nota, só quanto o preço do insumo subiu de uma para a outra
 * (nulo quando não foi assim que o custo subiu).
 */
export type Tarefa =
  | { tipo: 'ficha'; prato: string; produtoId: string; nome: string; falta: Falta }
  | { tipo: 'nota'; itemId: string; insumo: string; dia: string; subiuPct: number | null };
export type TelaDoGerente = { vista: 'gerente'; hoje: string; loja: string; tarefas: Tarefa[] };

/** As fichas que faltam, a do mais vendido primeiro. */
export const fichasQueFaltam = (q: Pick<QuadroLido, 'pratos'>): Tarefa[] =>
  q.pratos.filter((p) => p.falta).map((p) => ({ tipo: 'ficha', prato: p.id, produtoId: p.linha.produtoId, nome: p.linha.nome, falta: p.falta! }));

/**
 * As notas para conferir: cada insumo que subiu, uma vez por nota, da mais nova para a mais antiga. A conferida vale para todos os pratos, e a
 * que já foi corrigida, com o custo de volta, não pede mais nada.
 */
export function notasAConferir(q: Pick<QuadroLido, 'pratos'>, mudaram: readonly (MudouNaLoja & { prato: string })[]): Tarefa[] {
  const pratos = new Map(q.pratos.map((p) => [p.id, p]));
  const causas = mudaram.filter((m) => !custoVoltou(pratos.get(m.prato), m)).flatMap((m) => m.causas);
  const nota = (c: Causa): string => `${c.itemId}|${c.dia}`;
  const certas = new Set(causas.filter((c) => c.certo).map(nota));
  const porNota = new Map<string, Extract<Tarefa, { tipo: 'nota' }>>();
  for (const c of causas)
    if (!certas.has(nota(c)) && !porNota.has(nota(c))) porNota.set(nota(c), { tipo: 'nota', itemId: c.itemId, insumo: c.nome, dia: c.dia, subiuPct: c.contra ? null : c.pct });
  return [...porNota.values()].sort((a, b) => (a.dia !== b.dia ? (a.dia < b.dia ? 1 : -1) : a.insumo.localeCompare(b.insumo, 'pt-BR')));
}

/** Os lugares em que um prato passou a perder, na ordem da tela. */
export const naOrdem = (lugares: readonly string[]): Lugar[] => LUGARES.filter((l) => lugares.includes(l));
