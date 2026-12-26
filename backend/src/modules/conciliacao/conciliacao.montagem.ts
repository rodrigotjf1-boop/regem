import { somarDias } from '../../common/data';
import { casarPares } from '../banco-repasses/casar-pelo-valor';
import { PARTES_DO_REPASSE, type ChaveDaParte } from '../integracoes/food99/food99-repasses.regras';
import { feriadosNacionais, pascoa } from '../perfil-cliente/calendario-regra';
import {
  combinadaEm,
  contestarAte,
  mesDe,
  primeiroDiaDoMes,
  segundaDe,
  situacaoDe,
  taxaEmCentavos,
  ultimoDiaDoMes,
  type AjusteDePe,
  type Caiu,
  type Canal,
  type Contexto,
  type Debito,
  type FormaCombinada,
  type MarcaDaPessoa,
  type Parte,
  type Recebivel,
  type TaxaCombinada,
  type TaxaDoRecebivel,
} from './conciliacao.regras';
import { periodo, quantos, reais, taxaEmTexto } from './conciliacao.textos';

// DOS DADOS CRUS AOS RECEBÍVEIS — sem banco. Primeiro nasce o que se espera receber de cada canal; depois cada crédito do extrato vai a
// um recebível só: o que a pessoa casou à mão, o que o repasse da 99 já casou, o valor exato (a mesma régua de Banco e repasses, CN-5)
// e, por fim, o crédito que o extrato identifica como do canal, que fica à vista na linha em que falta o dado. O que sobra sem dono é
// o "sem venda". Nada aqui calcula taxa pela tabela: a taxa combinada entra só para conferir a que foi cobrada (CN-3).

export interface Loja {
  id: string;
  nome: string;
  ativa: boolean;
}

export interface Lancamento {
  id: string;
  unidadeId: string | null;
  /** O fim do número da conta. */
  conta: string | null;
  dia: string;
  centavos: number;
  descricao: string;
  fonte: string;
  situacao: string;
  tipo: string | null;
}

export interface VendaPorForma {
  unidadeId: string | null;
  dia: string;
  /** O grupo da forma (`grupoDaForma`): credito, debito, cartao, vr, va, pix, dinheiro, outro. */
  grupo: string;
  centavos: number;
}

export interface VendaPorCanal {
  unidadeId: string | null;
  dia: string;
  plataforma: string;
  centavos: number;
  pedidos: number;
  /** A parte paga on-line (o Anota AI recebe pelo iFood Pago). */
  onlineCentavos: number;
  onlinePedidos: number;
}

export interface SomaDoDia {
  unidadeId: string | null;
  dia: string;
  centavos: number;
  n: number;
}

/** A fatura da 99: uma linha por pedido estornado ou cobrança, e as vendas somadas por entrega, taxa e "vale no Regem". */
export interface Linha99 {
  tipo: number;
  /** 1 = entrega da 99, 2 = da loja. */
  entrega: number | null;
  taxaComissao: number | null;
  comissaoBase: number;
  comissaoSubsidio: number;
  pedido: string | null;
  dia: string | null;
  /** O pedido continua valendo como venda no Regem (falso = cancelado aqui também). */
  vale: boolean;
  repasse: number;
  partes: Record<ChaveDaParte, number>;
}

export interface Semana99 {
  id: string;
  unidadeId: string | null;
  saqueEm: string | null;
  de: string | null;
  ate: string | null;
  valorCentavos: number;
  cercCentavos: number;
  lancamentoId: string | null;
  lidoEm: string | null;
  pedidos: number;
  linhas: Linha99[];
}

export interface ItemInformado {
  referencia: string;
  tipo: string;
  pedido: string | null;
  dia: string | null;
  /** O que o item tirou do repasse (positivo) ou somou (negativo). */
  valorCentavos: number;
  texto: string | null;
  entregueEm: string | null;
}

export interface Informado {
  id: string;
  unidadeId: string;
  canal: Canal;
  modalidade: string | null;
  quemCobra: string | null;
  de: string | null;
  ate: string | null;
  previsto: string | null;
  pedidos: number | null;
  brutoCentavos: number;
  valorCentavos: number;
  retidoCentavos: number;
  retidoMotivo: string | null;
  taxaCentesimos: number | null;
  partes: Parte[];
  origem: 'api' | 'arquivo';
  arquivo: string | null;
  lidoEm: string | null;
  itens: ItemInformado[];
}

export interface Casamento {
  chave: string;
  lancamentoId: string;
}

export interface Dados {
  hoje: string;
  mes: string;
  lojas: Loja[];
  ctx: Contexto;
  lancamentos: Lancamento[];
  vendasPorForma: VendaPorForma[];
  vendasPorCanal: VendaPorCanal[];
  semanas99: Semana99[];
  /** A comissão da 99 salva em Taxas e margem, por loja, em centésimos de 1%: com a entrega da loja e com a da 99. */
  comissao99: ReadonlyMap<string, { loja: number; app: number }>;
  pixDoCardapio: SomaDoDia[];
  sangrias: SomaDoDia[];
  informados: Informado[];
  taxas: TaxaCombinada[];
  casamentos: Casamento[];
  ajustes: ReadonlyMap<string, AjusteDePe[]>;
  marcas: ReadonlyMap<string, MarcaDaPessoa[]>;
  /** Os créditos que contaram em outro mês já fechado: são dele. */
  usadosEmOutroMes: ReadonlySet<string>;
}

/** O que se espera receber: a linha, o valor exato que se procura no extrato e quais créditos podem ser dela. */
interface Esperado {
  r: Recebivel;
  casa: number | null;
  serve: (c: Lancamento) => boolean;
  lote?: Informado;
}

// ── o dia de banco ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const semBanco = new Map<number, ReadonlySet<string>>();
/** Os feriados em que o banco não paga: os nacionais, a segunda e a terça de Carnaval e o Corpus Christi. */
function diasSemBanco(ano: number): ReadonlySet<string> {
  let dias = semBanco.get(ano);
  if (!dias) {
    const p = pascoa(ano);
    dias = new Set([...feriadosNacionais(ano).map((f) => f.dia), somarDias(p, -48), somarDias(p, -47), somarDias(p, 60)]);
    semBanco.set(ano, dias);
  }
  return dias;
}

/** O próprio dia ou o primeiro dia de banco depois dele: o que vence no sábado cai na segunda, e isso não é atraso. */
export function diaDeBanco(dia: string): string {
  let d = dia;
  for (;;) {
    const ds = new Date(`${d}T12:00:00Z`).getUTCDay();
    if (ds !== 0 && ds !== 6 && !diasSemBanco(Number(d.slice(0, 4))).has(d)) return d;
    d = somarDias(d, 1);
  }
}

const diasEntre = (de: string, ate: string): number => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de}T12:00:00Z`)) / 86_400_000);

function prazoDe(ultimaVenda: string | null, combinado: number | null, caiu: string | null): Recebivel['prazo'] {
  if (!ultimaVenda || combinado === null || !caiu) return null;
  return { combinado, real: diasEntre(ultimaVenda, caiu), passou: caiu > diaDeBanco(somarDias(ultimaVenda, combinado)) };
}

// ── qual crédito é de qual canal ────────────────────────────────────────────────────────────────────────────────────────────────

/** O que o extrato mostra (`fonte`) e o que a pessoa já disse que é (`tipo`, "Isso é o quê?"). O que ela disse vence. */
const DO_CANAL: Record<Exclude<Canal, 'fora'>, { fontes: string[]; tipos: string[] }> = {
  ifood: { fontes: ['ifood'], tipos: ['venda_ifood'] },
  '99': { fontes: ['99'], tipos: ['venda_99'] },
  maq: { fontes: ['maquininha'], tipos: ['venda_maquininha'] },
  pix: { fontes: ['maquininha'], tipos: ['pix_cliente', 'venda_maquininha'] },
  vale: { fontes: ['maquininha'], tipos: ['venda_maquininha', 'outra_entrada'] },
  anota: { fontes: ['ifood_pago', 'ifood'], tipos: ['venda_ifood_pago', 'venda_ifood'] },
  dep: { fontes: [], tipos: ['deposito_caixa'] },
};
type CanalDoBanco = keyof typeof DO_CANAL;

/** Pode ser deste canal: o extrato diz que é, ou não diz de quem é (`banco`). */
const podeSer = (canal: CanalDoBanco, c: Lancamento): boolean =>
  c.tipo ? DO_CANAL[canal].tipos.includes(c.tipo) : c.fonte === 'banco' || DO_CANAL[canal].fontes.includes(c.fonte);

/** O extrato (ou a pessoa) diz de que canal é. */
function canalDoCredito(c: Lancamento): 'ifood' | '99' | 'maq' | 'anota' | null {
  const de = (canal: CanalDoBanco) => (c.tipo ? DO_CANAL[canal].tipos[0] === c.tipo : DO_CANAL[canal].fontes[0] === c.fonte);
  return de('ifood') ? 'ifood' : de('99') ? '99' : de('anota') ? 'anota' : de('maq') ? 'maq' : null;
}

/** O depósito em dinheiro, pelo que o banco escreve. */
const PARECE_DEPOSITO = /\b(DEP|DEPOSITO|DINHEIRO|ESPECIE)\b/;

// ── a taxa: a cobrada contra a combinada ────────────────────────────────────────────────────────────────────────────────────────

interface TaxaConferida {
  partes: Parte[];
  debitos: Debito[];
  taxa: TaxaDoRecebivel;
}

/**
 * A taxa cobrada contra a combinada. Acima do combinado, a parte é a combinada e o que passou dela é o débito; dentro dele, a parte é
 * o que foi cobrado. A maquininha arredonda venda a venda: sem a taxa informada, o centavo de cada venda não é "acima".
 */
export function conferirTaxa(x: { brutoCentavos: number; cobradaCentavos: number; informada: number | null; vendas: number | null }, combinada: TaxaCombinada | null): TaxaConferida {
  const cobrada = x.informada ?? (x.brutoCentavos > 0 ? Math.round((x.cobradaCentavos * 10_000) / x.brutoCentavos) : null);
  const taxa: TaxaDoRecebivel = { combinada: combinada?.centesimos ?? null, cobrada, baseCentavos: x.brutoCentavos };
  const comoCobrada = (rotulo: string): TaxaConferida => ({
    partes: x.cobradaCentavos ? [{ chave: 'taxa', rotulo, centavos: x.cobradaCentavos, ...(cobrada === null ? {} : { detalhe: taxaEmTexto(cobrada) }) }] : [],
    debitos: [],
    taxa,
  });
  if (!combinada) return comoCobrada('Taxa cobrada');
  const devida = taxaEmCentavos(x.brutoCentavos, combinada.centesimos);
  const aMais = x.cobradaCentavos - devida;
  const arredondamento = Math.max(x.vendas ?? 0, Math.ceil(x.brutoCentavos / 10_000));
  const acima = aMais > 0 && (x.informada === null ? aMais > arredondamento : x.informada > combinada.centesimos);
  if (!acima) return comoCobrada(cobrada === combinada.centesimos ? 'Taxa combinada' : 'Taxa cobrada');
  return {
    partes: devida ? [{ chave: 'taxa', rotulo: 'Taxa combinada', centavos: devida, detalhe: taxaEmTexto(combinada.centesimos) }] : [],
    debitos: [{ tipo: 'taxa', centavos: aMais, texto: cobrada === null ? 'Taxa acima do combinado' : `cobrou ${taxaEmTexto(cobrada)}` }],
    taxa,
  };
}

const FORMA_DO_LOTE: Record<string, FormaCombinada> = {
  'maq|credito': 'credito',
  'maq|debito': 'debito',
  'maq|pix': 'pix_maquininha',
  'maq|vr': 'vr',
  'maq|va': 'va',
  'vale|vr': 'vr',
  'vale|va': 'va',
};
export const formaDoInformado = (i: Pick<Informado, 'canal' | 'modalidade'>): FormaCombinada | null =>
  i.canal === 'pix' ? 'pix_cardapio' : i.canal === 'anota' ? 'anota' : (FORMA_DO_LOTE[`${i.canal}|${i.modalidade ?? ''}`] ?? null);

const MODALIDADE: Record<string, string> = {
  credito: 'crédito à vista',
  credito_parcelado: 'crédito parcelado',
  debito: 'débito',
  pix: 'Pix',
  vr: 'vale refeição',
  va: 'vale alimentação',
};
const NOME_DO_VALE: Record<string, string> = { vr: 'Vale refeição', va: 'Vale alimentação' };

function nomeDoLote(canal: Canal, modalidade: string | null, quemCobra: string | null): string {
  if (canal === 'pix') return 'Pix do cardápio';
  if (canal === 'vale') return `${NOME_DO_VALE[modalidade ?? ''] ?? 'Vale'}${quemCobra ? ` · ${quemCobra}` : ''}`;
  return `Maquininha · ${MODALIDADE[modalidade ?? ''] ?? modalidade ?? 'cartão'}`;
}

/** O que a maquininha, o provedor do Pix e a operadora do vale informam por dia: vira uma linha por mês e modalidade (CN-2). */
const EM_LOTES: readonly Canal[] = ['maq', 'pix', 'vale'];

// ── a montagem ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

const SEM_LOJA = 'sem-loja';
const somar = <T>(xs: readonly T[], f: (x: T) => number): number => xs.reduce((s, x) => s + f(x), 0);
const menor = (xs: (string | null)[]): string | null => xs.filter((x): x is string => !!x).sort()[0] ?? null;
const maior = (xs: (string | null)[]): string | null => xs.filter((x): x is string => !!x).sort().pop() ?? null;

export interface Montado {
  recebiveis: Recebivel[];
  /** Os créditos do extrato que não são de nenhum recebível: os que a pessoa pode casar à mão, e onde se procura o "sem venda". */
  livres: Lancamento[];
}

export function montar(d: Dados): Montado {
  const nomes = new Map(d.lojas.map((l) => [l.id, l.nome]));
  const ativas = d.lojas.filter((l) => l.ativa);
  const unica = ativas.length === 1 ? ativas[0].id : null;
  // A venda antiga sem loja é da única loja da empresa; com várias, fica à parte, sem loja (V4).
  const lojaDe = (u: string | null) => u ?? unica;
  const novo = (chave: string, canal: Canal, unidadeId: string | null, nome: string, detalhe: string, x: Partial<Recebivel> = {}): Recebivel => ({
    chave,
    canal,
    unidadeId,
    loja: unidadeId ? (nomes.get(unidadeId) ?? 'Loja') : 'Sem loja',
    nome,
    detalhe,
    pedidos: null,
    de: null,
    ate: null,
    previsto: null,
    vendCentavos: 0,
    partes: [],
    debitos: [],
    caiu: [],
    falta: null,
    semVenda: false,
    prazo: null,
    taxa: null,
    marcas: [],
    ...x,
  });
  const mesmaLoja = (r: Recebivel) => (c: Lancamento) => r.unidadeId === null || c.unidadeId === r.unidadeId;
  const comum = (r: Recebivel, canal: CanalDoBanco) => (c: Lancamento) => mesmaLoja(r)(c) && podeSer(canal, c);

  const esperados = new Map<string, Esperado>();
  const por = (e: Esperado) => esperados.set(e.r.chave, e);
  const [deDoMes, ateDoMes] = [primeiroDiaDoMes(d.mes), ultimoDiaDoMes(d.mes)];
  const fimDasVendas = ateDoMes < d.hoje ? ateDoMes : d.hoje;
  const doMes = (dia: string) => dia >= deDoMes && dia <= ateDoMes;

  // ── o que cada um informou ──
  for (const s of d.semanas99) por(daSemana99(s));
  for (const i of d.informados) por(EM_LOTES.includes(i.canal) ? doLote(i) : doRepasse(i));

  // ── as semanas do iFood e da 99 que ninguém informou: a venda à vista e "falta o dado" ──
  const semanas = new Map<string, { loja: string | null; canal: 'ifood' | '99'; segunda: string; centavos: number; pedidos: number }>();
  for (const v of d.vendasPorCanal) {
    const canal = v.plataforma === 'ifood' ? 'ifood' : v.plataforma === '99food' ? '99' : null;
    if (!canal) continue;
    const [loja, segunda] = [lojaDe(v.unidadeId), segundaDe(v.dia)];
    const k = chaveDaSemana(canal, loja, segunda);
    const s = semanas.get(k) ?? { loja, canal, segunda, centavos: 0, pedidos: 0 };
    s.centavos += v.centavos;
    s.pedidos += v.pedidos;
    semanas.set(k, s);
  }
  for (const [k, s] of semanas) {
    const domingo = somarDias(s.segunda, 6);
    // A semana que ainda não terminou não tem repasse a conferir.
    if (domingo < d.hoje && !informouASemana(s.canal, s.loja, s.segunda, domingo)) por(semanaSemDado(k, s.canal, s.loja, s.segunda, s.centavos, s.pedidos));
  }

  // ── a maquininha, o Pix do cardápio e o Anota AI sem relatório: o mês da venda, com o que falta ──
  const doRelatorio = (canal: Canal, loja: string | null) => d.informados.some((i) => i.canal === canal && lojaDe(i.unidadeId) === loja && doMes(i.previsto ?? i.ate ?? ''));
  for (const [loja, centavos] of somaPorLoja(d.vendasPorForma.filter((v) => ['credito', 'debito', 'cartao'].includes(v.grupo) && doMes(v.dia))))
    if (centavos && !doRelatorio('maq', loja)) por(maquininhaSemDado(loja, centavos));
  for (const [loja, centavos, n] of somaPorLoja(d.pixDoCardapio.filter((v) => doMes(v.dia))))
    if (centavos && !doRelatorio('pix', loja))
      por({
        r: novo(`pix:${loja ?? SEM_LOJA}:${d.mes}`, 'pix', loja, 'Pix do cardápio', `pedidos de ${periodo(deDoMes, fimDasVendas)}`, {
          pedidos: n,
          de: deDoMes,
          ate: fimDasVendas,
          vendCentavos: centavos,
          falta: 'o relatório do provedor do Pix: sem ele, o Regem não sabe a taxa nem o dia em que cada Pix caiu',
        }),
        casa: null,
        serve: () => false,
      });
  for (const [loja, centavos, n] of somaPorLoja(d.vendasPorCanal.filter((v) => v.plataforma === 'anotaai' && doMes(v.dia)).map((v) => ({ ...v, centavos: v.onlineCentavos, n: v.onlinePedidos }))))
    if (centavos && !doRelatorio('anota', loja)) por(anotaSemDado(loja, centavos, n));

  // ── o vale por quinzena: a venda menos a taxa combinada, no prazo combinado ──
  const quinzenas = new Map<string, { loja: string | null; forma: 'vr' | 'va'; de: string; ate: string; centavos: number }>();
  for (const v of d.vendasPorForma) {
    if (v.grupo !== 'vr' && v.grupo !== 'va') continue;
    const loja = lojaDe(v.unidadeId);
    const primeira = v.dia.slice(8) <= '15';
    const mes = mesDe(v.dia);
    const [de, ate] = primeira ? [`${mes}-01`, `${mes}-15`] : [`${mes}-16`, ultimoDiaDoMes(mes)];
    const k = `vale:${loja ?? SEM_LOJA}:${v.grupo}:${ate}`;
    const q = quinzenas.get(k) ?? { loja, forma: v.grupo, de, ate, centavos: 0 };
    q.centavos += v.centavos;
    quinzenas.set(k, q);
  }
  for (const [k, q] of quinzenas) if (q.ate < d.hoje && q.centavos > 0 && !doRelatorio('vale', q.loja)) por(valeDaQuinzena(k, q));

  // ── o dinheiro das sangrias, por semana ──
  const sangrias = new Map<string, { loja: string | null; segunda: string; centavos: number }>();
  for (const v of d.sangrias) {
    const [loja, segunda] = [lojaDe(v.unidadeId), segundaDe(v.dia)];
    const k = `dep:${loja ?? SEM_LOJA}:${segunda}`;
    const s = sangrias.get(k) ?? { loja, segunda, centavos: 0 };
    s.centavos += v.centavos;
    sangrias.set(k, s);
  }
  for (const [k, s] of sangrias) {
    const domingo = somarDias(s.segunda, 6);
    if (domingo >= d.hoje || s.centavos <= 0) continue;
    const r = novo(k, 'dep', s.loja, 'Depósito do caixa', `sangrias de ${periodo(s.segunda, domingo)}`, { de: s.segunda, ate: domingo, previsto: somarDias(domingo, 1), vendCentavos: s.centavos });
    por({ r, casa: s.centavos, serve: (c) => mesmaLoja(r)(c) && podeSer('dep', c) && (c.tipo === 'deposito_caixa' || PARECE_DEPOSITO.test(c.descricao)) });
  }

  // ── o Pix devolvido por golpe que a pessoa marcou (CN-10) ──
  for (const [chave, marcas] of d.marcas) {
    const m = marcas.find((x) => x.tipo === 'golpe');
    if (m) por(doGolpe(chave, m));
  }

  // ═══ cada crédito vai a um recebível só ═══
  const daqui = new Map(d.lancamentos.filter((c) => !d.usadosEmOutroMes.has(c.id)).map((c) => [c.id, c]));
  const usados = new Set<string>();
  const creditoDe = (c: Lancamento, como: Caiu['como'], centavos = c.centavos): Caiu => ({ lancamentoId: c.id, dia: c.dia, centavos, conta: c.conta, texto: c.descricao, como });

  // 1. O que a pessoa casou. O casamento de um recebível que não existe mais devolve o crédito à procura: nada some.
  for (const cas of d.casamentos) {
    const e = esperados.get(cas.chave);
    const c = daqui.get(cas.lancamentoId);
    if (!e || !c) continue;
    if (!cas.chave.startsWith('golpe:')) e.r.caiu.push(creditoDe(c, 'mao'));
    // No golpe, o débito é a linha do extrato em que o Pix saiu: ela toma o lugar do que a pessoa só tinha marcado.
    else if (c.centavos < 0) e.r.caiu = [creditoDe(c, 'marcado'), ...e.r.caiu.filter((x) => x.lancamentoId)];
    else voltouDaContestacao(e.r, creditoDe(c, 'mao'));
    usados.add(c.id);
  }
  // 2. O repasse da 99 que Banco e repasses já casou.
  for (const s of d.semanas99) {
    const c = s.lancamentoId ? daqui.get(s.lancamentoId) : undefined;
    if (!c || usados.has(c.id)) continue;
    esperados.get(`99:${s.id}`)!.r.caiu.push(creditoDe(c, 'sozinho'));
    usados.add(c.id);
  }
  // 3. O valor exato, no prazo (CN-5). O que já está casado em Banco e repasses, ou que a pessoa disse que não é da loja, não entra.
  const livre = (c: Lancamento) => !usados.has(c.id) && c.centavos > 0 && c.situacao !== 'casado' && c.situacao !== 'nao_e_da_loja';
  const casarSozinho = (procuram: { id: string; dia: string; centavos: number; serve: (c: Lancamento) => boolean; ao: (c: Lancamento) => void }[]) => {
    const ao = new Map(procuram.map((p) => [p.id, p.ao]));
    const pares = casarPares(
      procuram.map((p) => ({ id: p.id, dia: p.dia, centavos: p.centavos, serve: (c) => p.serve(daqui.get(c.id)!) })),
      [...daqui.values()].filter(livre),
    );
    for (const [id, credito] of pares) {
      usados.add(credito);
      ao.get(id)!(daqui.get(credito)!);
    }
  };
  const semCredito = (e: Esperado) => !e.r.caiu.length && e.casa !== null && e.casa > 0 && !!e.r.previsto;
  casarSozinho(
    [...esperados.values()].filter(semCredito).map((e) => ({ id: e.r.chave, dia: e.r.previsto!, centavos: e.casa!, serve: e.serve, ao: (c) => e.r.caiu.push(creditoDe(c, 'sozinho')) })),
  );
  // A maquininha costuma depositar o dia inteiro de uma vez: os lotes do mesmo dia, somados, contra um crédito.
  const lotesDoDia = new Map<string, Esperado[]>();
  for (const e of esperados.values()) if (e.lote && semCredito(e)) agrupar(lotesDoDia, `${e.r.canal}|${e.r.unidadeId}|${e.r.previsto}`, e);
  casarSozinho(
    [...lotesDoDia].filter(([, es]) => es.length > 1).map(([id, es]) => ({
      id,
      dia: es[0].r.previsto!,
      centavos: somar(es, (e) => e.casa!),
      serve: es[0].serve,
      ao: (c) => es.forEach((e) => e.r.caiu.push(creditoDe(c, 'sozinho', e.casa!))),
    })),
  );
  // 4. O crédito que o extrato identifica e ninguém informou: à vista, na linha em que falta o dado.
  for (const c of daqui.values()) {
    const canal = livre(c) ? canalDoCredito(c) : null;
    if (!canal) continue;
    const loja = lojaDe(c.unidadeId);
    const e = canal === 'maq' || canal === 'anota' ? doMes(c.dia) && creditoDoMes(canal, loja) : creditoDaSemana(canal, loja, somarDias(segundaDe(c.dia), -7));
    if (!e) continue;
    e.r.caiu.push(creditoDe(c, 'extrato'));
    usados.add(c.id);
  }

  const lotes = [...esperados.values()].filter((e) => e.lote);
  const recebiveis = [...[...esperados.values()].filter((e) => !e.lote).map((e) => comOPrazo(e.r)), ...juntarLotes(lotes)];
  for (const r of recebiveis) {
    r.caiu.sort((a, b) => (a.dia !== b.dia ? (a.dia < b.dia ? -1 : 1) : (a.lancamentoId ?? '') < (b.lancamentoId ?? '') ? -1 : 1));
    r.marcas = [...(d.marcas.get(r.chave) ?? [])];
  }
  return { recebiveis, livres: [...daqui.values()].filter(livre) };

  // ═══ como nasce cada um ═══

  function chaveDaSemana(canal: 'ifood' | '99', loja: string | null, segunda: string): string {
    return `${canal}:${loja ?? SEM_LOJA}:${segunda}`;
  }

  function informouASemana(canal: 'ifood' | '99', loja: string | null, de: string, ate: string): boolean {
    const toca = (x: { unidadeId: string | null; de: string | null; ate: string | null }) =>
      (x.unidadeId === null || lojaDe(x.unidadeId) === loja) && !!x.de && !!x.ate && x.de <= ate && x.ate >= de;
    return (canal === '99' && d.semanas99.some(toca)) || d.informados.some((i) => i.canal === canal && toca(i));
  }

  function semanaSemDado(chave: string, canal: 'ifood' | '99', loja: string | null, segunda: string, centavos: number, pedidos: number): Esperado {
    const domingo = somarDias(segunda, 6);
    const de = canal === 'ifood' ? 'o que o iFood informa de cada repasse' : 'o que a 99 informa do repasse desta semana';
    // A linha que nasce só do crédito não tem pedido nenhum a contar.
    const r = novo(chave, canal, loja, canal === 'ifood' ? 'Repasse do iFood' : 'Repasse da 99', `semana de ${periodo(segunda, domingo)}${pedidos ? ` · ${quantos(pedidos, 'pedido', 'pedidos')}` : ''}`, {
      pedidos: pedidos || null,
      de: segunda,
      ate: domingo,
      // O iFood paga a semana de segunda a domingo na quarta seguinte.
      previsto: canal === 'ifood' ? somarDias(segunda, 9) : null,
      vendCentavos: centavos,
      falta: de,
    });
    return { r, casa: null, serve: () => false };
  }

  /** A linha da semana a que o crédito sem informe pertence; sem venda nela, ou com o repasse já informado, nasce só com o crédito. */
  function creditoDaSemana(canal: 'ifood' | '99', loja: string | null, segunda: string): Esperado {
    const k = chaveDaSemana(canal, loja, segunda);
    let e = esperados.get(k);
    if (!e) {
      const s = semanas.get(k);
      const informada = informouASemana(canal, loja, segunda, somarDias(segunda, 6));
      e = semanaSemDado(k, canal, loja, segunda, informada ? 0 : (s?.centavos ?? 0), informada ? 0 : (s?.pedidos ?? 0));
      if (informada) e.r.falta = `de que repasse é este crédito: ${canal === 'ifood' ? 'o iFood' : 'a 99'} informou outro valor para a semana`;
      por(e);
    }
    return e;
  }

  function maquininhaSemDado(loja: string | null, centavos: number): Esperado {
    const nomeDaLoja = loja ? (nomes.get(loja) ?? 'Loja') : 'Sem loja';
    const r = novo(`maq:${loja ?? SEM_LOJA}:${d.mes}`, 'maq', loja, 'Maquininha · crédito e débito', `vendas no cartão de ${periodo(deDoMes, fimDasVendas)}`, {
      de: deDoMes,
      ate: fimDasVendas,
      vendCentavos: centavos,
      falta: `o relatório da maquininha da ${nomeDaLoja}: sem ele, o Regem sabe o que caiu, mas não a taxa nem de quais vendas`,
    });
    return { r, casa: null, serve: () => false };
  }

  function anotaSemDado(loja: string | null, centavos: number, pedidos: number): Esperado {
    const r = novo(`anota:${loja ?? SEM_LOJA}:${d.mes}`, 'anota', loja, 'Anota AI · iFood Pago', `pedidos de ${periodo(deDoMes, fimDasVendas)}`, {
      pedidos,
      de: deDoMes,
      ate: fimDasVendas,
      vendCentavos: centavos,
      falta: 'a planilha do portal do iFood Pago: sem ela, o Regem não sabe quais pedidos cada crédito paga nem a taxa',
    });
    return { r, casa: null, serve: () => false };
  }

  function creditoDoMes(canal: 'maq' | 'anota', loja: string | null): Esperado {
    const comRelatorio = canal === 'maq' && doRelatorio('maq', loja);
    const k = `${canal}:${loja ?? SEM_LOJA}:${d.mes}${comRelatorio ? ':sem-lote' : ''}`;
    let e = esperados.get(k);
    if (!e) {
      e = canal === 'maq' ? maquininhaSemDado(loja, 0) : anotaSemDado(loja, 0, 0);
      if (comRelatorio)
        e.r = { ...e.r, chave: k, nome: 'Maquininha · fora do relatório', detalhe: 'créditos que o relatório não mostra', falta: 'estes créditos no relatório da maquininha: importe um que vá até o dia deles' };
      por(e);
    }
    return e;
  }

  function valeDaQuinzena(chave: string, q: { loja: string | null; forma: 'vr' | 'va'; de: string; ate: string; centavos: number }): Esperado {
    const comb = combinadaEm(d.taxas, q.loja, q.forma, q.ate);
    const detalhe = `vendas de ${periodo(q.de, q.ate)}`;
    const base = { de: q.de, ate: q.ate, vendCentavos: q.centavos };
    if (!comb) {
      const r = novo(chave, 'vale', q.loja, NOME_DO_VALE[q.forma], detalhe, { ...base, falta: 'a taxa e o prazo combinados com a operadora do vale', extra: { modalidade: q.forma } });
      return { r, casa: null, serve: () => false };
    }
    const taxa = taxaEmCentavos(q.centavos, comb.centesimos);
    const r = novo(chave, 'vale', q.loja, nomeDoLote('vale', q.forma, comb.quemCobra), `${detalhe}, em ${quantos(comb.prazoDias, 'dia', 'dias')}`, {
      ...base,
      previsto: somarDias(q.ate, comb.prazoDias),
      partes: taxa ? [{ chave: 'taxa', rotulo: 'Taxa combinada', centavos: taxa, detalhe: taxaEmTexto(comb.centesimos) }] : [],
      extra: { modalidade: q.forma, quemCobra: comb.quemCobra },
    });
    return { r, casa: q.centavos - taxa, serve: comum(r, 'vale') };
  }

  /**
   * O prazo de quem caiu; e o vale que não apareceu pelo valor exato. A venda menos a taxa combinada é o que se PROCURA, não o que se
   * afirma: se passou do prazo e nada bateu ao centavo, falta o dado da operadora — não se diz "não caiu" (CN-3).
   */
  function comOPrazo(r: Recebivel): Recebivel {
    if (r.canal !== 'vale' || r.falta) return r;
    const comb = combinadaEm(d.taxas, r.unidadeId, r.extra!.modalidade as FormaCombinada, r.ate!);
    const caiu = maior(r.caiu.map((c) => c.dia));
    if (caiu) {
      const sozinho = r.caiu.every((c) => c.como === 'sozinho');
      return { ...r, prazo: prazoDe(r.ate, comb!.prazoDias, caiu), ...(sozinho ? { taxa: { combinada: comb!.centesimos, cobrada: comb!.centesimos, baseCentavos: r.vendCentavos } } : {}) };
    }
    if (d.ajustes.get(r.chave)?.length || situacaoDe(r, d.ctx) !== 'naocaiu') return r;
    return {
      ...r,
      partes: [],
      falta: `o que a operadora do vale pagou destas vendas: nenhum crédito de ${reais(r.vendCentavos - somar(r.partes, (p) => p.centavos))}, que é a venda menos a taxa combinada, apareceu até o prazo`,
    };
  }

  function daSemana99(s: Semana99): Esperado {
    const loja = lojaDe(s.unidadeId);
    // A venda e o estorno de um pedido cancelado também no Regem se anulam. O estorno de uma venda que vale aqui explica a diferença.
    const naConta = s.linhas.filter((l) => l.tipo === 1 || (l.tipo <= 4 && !l.vale));
    const deFora = s.linhas.filter((l) => l.tipo !== 1 && !(l.tipo <= 4 && !l.vale));
    const soma = (k: ChaveDaParte) => somar(naConta, (l) => l.partes[k]);
    const vend = s.linhas.length ? soma('vendas') : s.valorCentavos;
    const partes: Parte[] = PARTES_DO_REPASSE.filter((p) => p.chave !== 'vendas' && soma(p.chave) !== 0).map((p) => ({ chave: p.chave, rotulo: p.rotulo, centavos: -soma(p.chave) }));
    const debitos: Debito[] = deFora
      .filter((l) => l.repasse !== 0)
      .map((l) => ({
        tipo: 'exp',
        centavos: -l.repasse,
        texto: l.tipo <= 4 ? `Pedido ${l.pedido ?? 'sem número'} estornado pela 99 depois de vendido` : 'Cobrança da 99 fora de pedido',
        pedido: l.pedido,
        dia: l.dia,
      }));

    // A comissão cobrada contra a de Taxas e margem, pela entrega de cada pedido. A retirada (entrega 0) não tem taxa combinada lá.
    const comb = loja ? d.comissao99.get(loja) : undefined;
    let taxa = null as TaxaDoRecebivel | null;
    let aMais = 0;
    for (const l of comb ? s.linhas : []) {
      const combinada = l.entrega === 2 ? comb!.loja : l.entrega === 1 ? comb!.app : null;
      if (l.tipo !== 1 || combinada === null || l.taxaComissao === null || l.taxaComissao <= combinada) continue;
      const passou = -l.partes.comissao - taxaEmCentavos(l.comissaoBase, combinada);
      if (passou <= 0) continue;
      aMais += passou;
      taxa = { combinada, cobrada: Math.max(l.taxaComissao, taxa?.cobrada ?? 0), baseCentavos: l.comissaoBase + (taxa?.baseCentavos ?? 0) };
    }
    if (taxa) {
      partes.find((p) => p.chave === 'comissao')!.centavos -= aMais;
      debitos.push({ tipo: 'taxa', centavos: aMais, texto: `Comissão de ${taxaEmTexto(taxa.cobrada!)}; a de Taxas e margem é ${taxaEmTexto(taxa.combinada!)}` });
    }

    let resto = vend - somar(partes, (p) => p.centavos) - somar(debitos, (x) => x.centavos) - s.valorCentavos;
    const subsidio = somar(naConta, (l) => l.comissaoSubsidio);
    if (resto !== 0 && resto === -subsidio) {
      partes.push({ chave: 'comissao_subsidio', rotulo: 'Desconto da 99 na comissão', centavos: resto });
      resto = 0;
    }
    // A parte que foi à registradora só conta quando a fatura mostra que ela saiu do repasse: o valor informado já vem sem ela.
    const retido = s.cercCentavos > 0 && resto >= s.cercCentavos ? s.cercCentavos : 0;
    if (retido) debitos.push({ tipo: 'retido', centavos: retido, texto: 'a parte retida pela registradora de recebíveis' });
    if (resto - retido !== 0) debitos.push({ tipo: 'falta', centavos: resto - retido, texto: 'Outros ajustes da 99, sem descrição' });
    // A semana que ficou negativa não paga nada: a 99 desconta no repasse seguinte.
    if (s.valorCentavos < 0) debitos.push({ tipo: 'exp', centavos: s.valorCentavos, texto: 'Saldo negativo, que a 99 desconta no próximo repasse' });

    const r = novo(`99:${s.id}`, '99', loja, 'Repasse da 99', `${s.de && s.ate ? `semana de ${periodo(s.de, s.ate)}` : 'repasse da semana'}${s.pedidos ? ` · ${quantos(s.pedidos, 'pedido', 'pedidos')}` : ''}`, {
      pedidos: s.pedidos || null,
      de: s.de,
      ate: s.ate,
      previsto: s.saqueEm,
      vendCentavos: vend,
      partes: partes.filter((p) => p.centavos !== 0),
      debitos,
      taxa,
      extra: { origem: 'api', lidoEm: s.lidoEm, leituraId: s.id, ...(retido ? { motivoDoRetido: 'a parte retida pela registradora de recebíveis' } : {}) },
    });
    return { r, casa: s.valorCentavos, serve: comum(r, '99') };
  }

  function debitosDosItens(i: Informado): Debito[] {
    return i.itens
      .filter((x) => x.tipo !== 'venda' && x.valorCentavos !== 0)
      .map((x) => ({
        tipo: x.tipo === 'golpe' ? 'golpe' : x.tipo === 'ajuste' && !x.texto ? 'falta' : 'exp',
        centavos: x.valorCentavos,
        texto: x.texto ?? (x.tipo === 'cancelado' ? `Pedido ${x.pedido ?? 'sem número'} cancelado depois de vendido` : x.tipo === 'golpe' ? 'Devolvido por suspeita de golpe' : 'Ajuste, sem descrição'),
        pedido: x.pedido,
        dia: x.dia,
      }));
  }

  function extraDoInformado(i: Informado): Recebivel['extra'] {
    const golpe = i.itens.find((x) => x.tipo === 'golpe' && x.dia);
    return {
      origem: i.origem,
      arquivo: i.arquivo,
      lidoEm: i.lidoEm,
      quemCobra: i.quemCobra,
      modalidade: i.modalidade,
      motivoDoRetido: i.retidoMotivo,
      leituraId: i.id,
      ...(golpe ? { pedido: golpe.pedido, devolvidoEm: golpe.dia!, contestarAte: contestarAte(golpe.dia!) } : {}),
    };
  }

  /** O repasse que o canal informou inteiro (o iFood, o iFood Pago): as partes dele, os pedidos com desconto e o que ele reteve. */
  function doRepasse(i: Informado): Esperado {
    const loja = lojaDe(i.unidadeId);
    const debitos = debitosDosItens(i);
    const resto = i.brutoCentavos - somar(i.partes, (p) => p.centavos) - somar(debitos, (x) => x.centavos) - i.valorCentavos;
    if (resto !== 0) debitos.push({ tipo: 'falta', centavos: resto, texto: 'Diferença entre as partes e o repasse, sem descrição' });
    if (i.retidoCentavos > 0) debitos.push({ tipo: 'retido', centavos: i.retidoCentavos, texto: i.retidoMotivo ?? 'sem o motivo' });
    const nome = i.canal === 'ifood' ? 'Repasse do iFood' : i.canal === '99' ? 'Repasse da 99' : 'Anota AI · iFood Pago';
    const vendas = i.de && i.ate ? `${i.canal === 'anota' ? 'pedidos' : 'semana'} de ${periodo(i.de, i.ate)}` : 'repasse';
    const r = novo(`inf:${i.id}`, i.canal, loja, nome, `${vendas}${i.pedidos ? ` · ${quantos(i.pedidos, 'pedido', 'pedidos')}` : ''}`, {
      pedidos: i.pedidos,
      de: i.de,
      ate: i.ate,
      previsto: i.previsto,
      vendCentavos: i.brutoCentavos,
      partes: i.partes,
      debitos,
      extra: extraDoInformado(i),
    });
    return { r, casa: i.valorCentavos - i.retidoCentavos, serve: comum(r, i.canal as CanalDoBanco) };
  }

  /** O lote de um dia, ainda sem a taxa conferida: ela se confere na soma do mês, onde o arredondamento de cada venda some. */
  function doLote(i: Informado): Esperado {
    const loja = lojaDe(i.unidadeId);
    const r = novo(`inf:${i.id}`, i.canal, loja, nomeDoLote(i.canal, i.modalidade, i.quemCobra), '', { previsto: i.previsto, extra: extraDoInformado(i) });
    return { r, casa: i.valorCentavos - i.retidoCentavos, serve: comum(r, i.canal as CanalDoBanco), lote: i };
  }

  /**
   * Os lotes do mês numa linha por modalidade: os que caíram, no mês do banco; os que ainda vão cair, à parte. O que não caiu no prazo, o
   * que veio retido e o que a pessoa já decidiu ficam cada um na sua linha, para a decisão valer só para ele.
   */
  function juntarLotes(es: Esperado[]): Recebivel[] {
    const grupos = new Map<string, Esperado[]>();
    for (const e of es) {
      const sozinho = linhaDosLotes(e.r.chave, [e]);
      const decidido = !!d.ajustes.get(e.r.chave)?.length || !!d.marcas.get(e.r.chave)?.length || e.r.caiu.some((c) => c.como === 'mao');
      const naoJunta = decidido || e.lote!.retidoCentavos > 0 || (!e.r.caiu.length && situacaoDe(sozinho, d.ctx) === 'naocaiu');
      const base = `${e.r.canal}:${e.r.unidadeId ?? SEM_LOJA}`;
      const modalidade = e.lote!.modalidade ?? 'total';
      const dia = e.r.caiu[0]?.dia ?? e.r.previsto ?? e.lote!.ate ?? d.hoje;
      agrupar(grupos, naoJunta ? e.r.chave : `${base}:${mesDe(dia)}:${modalidade}${e.r.caiu.length ? '' : ':caminho'}`, e);
    }
    return [...grupos].map(([chave, doGrupo]) => linhaDosLotes(chave, doGrupo));
  }

  function linhaDosLotes(chave: string, es: Esperado[]): Recebivel {
    const lotes = es.map((e) => e.lote!);
    const { r } = es[0];
    const [de, ate] = [menor(lotes.map((l) => l.de)), maior(lotes.map((l) => l.ate))];
    // A taxa combinada pode ter mudado no meio do mês: cada lote se confere contra a que valia no dia da venda dele.
    const porTaxa = new Map<string, { comb: TaxaCombinada | null; lotes: Informado[] }>();
    for (const l of lotes) {
      const forma = formaDoInformado(l);
      const comb = forma ? combinadaEm(d.taxas, r.unidadeId, forma, l.de ?? l.previsto ?? d.hoje) : null;
      const g = porTaxa.get(comb?.id ?? '') ?? { comb, lotes: [] };
      g.lotes.push(l);
      porTaxa.set(comb?.id ?? '', g);
    }
    const outras = new Map<string, Parte>();
    for (const p of lotes.flatMap((l) => l.partes.filter((x) => x.chave !== 'taxa'))) outras.set(p.chave, { ...p, centavos: p.centavos + (outras.get(p.chave)?.centavos ?? 0) });
    const debitos = lotes.flatMap(debitosDosItens);
    const conferidas = [...porTaxa.values()].map((g) => {
      const bruto = somar(g.lotes, (l) => l.brutoCentavos);
      // O que não é taxa (o aluguel da máquina, um cancelamento) já saiu à parte: o que sobra do desconto é a taxa.
      const cobrada = somar(g.lotes, (l) => l.brutoCentavos - l.valorCentavos - somar(l.partes, (p) => (p.chave === 'taxa' ? 0 : p.centavos)) - somar(debitosDosItens(l), (x) => x.centavos));
      const comTaxa = g.lotes.every((l) => l.taxaCentesimos !== null);
      const informada = comTaxa && bruto > 0 ? Math.round(somar(g.lotes, (l) => l.taxaCentesimos! * l.brutoCentavos) / bruto) : null;
      const vendas = g.lotes.every((l) => l.pedidos !== null) ? somar(g.lotes, (l) => l.pedidos!) : null;
      return { comb: g.comb, ...conferirTaxa({ brutoCentavos: bruto, cobradaCentavos: cobrada, informada, vendas }, g.comb) };
    });
    const retidos = lotes.filter((l) => l.retidoCentavos > 0);
    const caiu = new Map<string, Caiu>();
    for (const c of es.flatMap((e) => e.r.caiu)) {
      const k = c.lancamentoId ?? c.dia;
      caiu.set(k, { ...c, centavos: c.centavos + (caiu.get(k)?.centavos ?? 0) });
    }
    // O pior prazo do grupo: basta um lote atrasado para a linha dizer.
    const prazos = es
      .map((e) => {
        const forma = formaDoInformado(e.lote!);
        const comb = forma ? combinadaEm(d.taxas, r.unidadeId, forma, e.lote!.de ?? e.lote!.previsto ?? d.hoje) : null;
        return prazoDe(e.lote!.ate, comb?.prazoDias ?? null, maior(e.r.caiu.map((c) => c.dia)));
      })
      .filter((p): p is NonNullable<typeof p> => !!p)
      .sort((a, b) => Number(b.passou) - Number(a.passou) || b.real - b.combinado - (a.real - a.combinado));
    const vendas = lotes.every((l) => l.pedidos === null) ? null : somar(lotes, (l) => l.pedidos ?? 0);
    return {
      ...r,
      chave,
      detalhe: `${de && ate ? `vendas de ${periodo(de, ate)}` : 'vendas'}${es.length > 1 ? ` · ${quantos(es.length, 'lote', 'lotes')}` : ''}`,
      pedidos: vendas,
      de,
      ate,
      previsto: maior(es.map((e) => e.r.previsto)),
      vendCentavos: somar(lotes, (l) => l.brutoCentavos),
      partes: juntarPartes([...conferidas.flatMap((c) => c.partes), ...outras.values()]),
      debitos: [
        ...debitos,
        ...conferidas.flatMap((c) => c.debitos),
        ...retidos.map((l): Debito => ({ tipo: 'retido', centavos: l.retidoCentavos, texto: l.retidoMotivo ?? 'sem o motivo' })),
      ],
      caiu: [...caiu.values()],
      prazo: prazos[0] ?? null,
      taxa: (conferidas.find((c) => c.debitos.length) ?? conferidas[conferidas.length - 1]).taxa,
    };
  }

  function doGolpe(chave: string, m: MarcaDaPessoa): Esperado {
    const x = (m.dados ?? {}) as { pedidoId?: string; pedido?: string; centavos?: number; devolvidoEm?: string; unidadeId?: string | null; pagoEm?: string; entregueEm?: string };
    const centavos = Number(x.centavos ?? 0);
    const dia = String(x.devolvidoEm);
    // A venda do pedido continua na linha do Pix do cardápio; aqui fica só o que saiu.
    const r = novo(chave, 'pix', lojaDe(x.unidadeId ?? null), `Pix do pedido ${x.pedido ?? ''}`.trim(), `devolvido em ${dia.slice(8, 10)}/${dia.slice(5, 7)}`, {
      pedidos: 1,
      previsto: dia,
      debitos: [{ tipo: 'golpe', centavos, texto: 'Devolvido por suspeita de golpe', dia, pedido: x.pedido ?? null }],
      caiu: [{ lancamentoId: null, dia, centavos: -centavos, como: 'marcado' }],
      extra: { pedidoId: x.pedidoId ?? null, pedido: x.pedido ?? null, pagoEm: x.pagoEm ?? null, entregueEm: x.entregueEm ?? null, devolvidoEm: dia, contestarAte: contestarAte(dia) },
    });
    return { r, casa: null, serve: () => false };
  }

  function somaPorLoja(xs: readonly { unidadeId: string | null; centavos: number; n?: number }[]): [string | null, number, number][] {
    const m = new Map<string | null, [number, number]>();
    for (const x of xs) {
      const loja = lojaDe(x.unidadeId);
      const [c, n] = m.get(loja) ?? [0, 0];
      m.set(loja, [c + x.centavos, n + (x.n ?? 0)]);
    }
    return [...m].map(([loja, [c, n]]) => [loja, c, n]);
  }
}

/** A contestação deu certo e o dinheiro voltou: o crédito abate o golpe. Voltou tudo, a linha bate; voltou parte, o resto continua. */
function voltouDaContestacao(r: Recebivel, credito: Caiu): void {
  r.caiu.push(credito);
  let voltou = credito.centavos;
  for (const d of r.debitos) {
    if (d.tipo !== 'golpe') continue;
    const abate = Math.min(voltou, d.centavos);
    d.centavos -= abate;
    voltou -= abate;
  }
  r.debitos = r.debitos.filter((d) => d.centavos !== 0);
}

function agrupar<T>(m: Map<string, T[]>, k: string, x: T): void {
  const g = m.get(k);
  if (g) g.push(x);
  else m.set(k, [x]);
}

function juntarPartes(partes: readonly Parte[]): Parte[] {
  const m = new Map<string, Parte>();
  for (const p of partes) {
    const k = `${p.chave}|${p.rotulo}`;
    const antes = m.get(k);
    m.set(k, antes ? { ...antes, centavos: antes.centavos + p.centavos, detalhe: antes.detalhe === p.detalhe ? p.detalhe : undefined } : { ...p });
  }
  return [...m.values()].filter((p) => p.centavos !== 0);
}

// ── o que entrou sem venda ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Quantos dias em volta do crédito se procura uma venda do mesmo valor: a venda vem até 7 dias antes, ou 1 depois (o fuso). */
export const JANELA_DA_VENDA = { antes: 1, depois: 7 } as const;

/** Os créditos que podem ser "sem venda": os que o extrato não identifica e que a pessoa ainda não disse o que são. */
export const semDono = (livres: readonly Lancamento[], mes: string): Lancamento[] => livres.filter((c) => c.fonte === 'banco' && !c.tipo && mesDe(c.dia) === mes);

/** Uma linha por crédito sem venda do mesmo valor por perto (cada venda explica um crédito só). */
export function semVenda(creditos: readonly Lancamento[], vendas: readonly { id: string; unidadeId: string | null; dia: string; centavos: number }[], lojas: readonly Loja[]): Recebivel[] {
  const porId = new Map(creditos.map((c) => [c.id, c]));
  const ativas = lojas.filter((l) => l.ativa);
  const pares = casarPares(
    vendas.map((v) => ({ id: v.id, dia: v.dia, centavos: v.centavos, serve: (c) => v.unidadeId === null || ativas.length === 1 || porId.get(c.id)!.unidadeId === v.unidadeId })),
    creditos,
    JANELA_DA_VENDA,
  );
  const comVenda = new Set(pares.values());
  return creditos
    .filter((c) => !comVenda.has(c.id))
    .map((c) => ({
      chave: `fora:${c.id}`,
      canal: 'fora' as const,
      unidadeId: c.unidadeId,
      loja: lojas.find((l) => l.id === c.unidadeId)?.nome ?? 'Sem loja',
      nome: /\bPIX\b/.test(c.descricao) ? 'Pix recebido' : 'Crédito recebido',
      detalhe: c.descricao,
      pedidos: null,
      de: null,
      ate: null,
      previsto: null,
      vendCentavos: 0,
      partes: [],
      debitos: [],
      caiu: [{ lancamentoId: c.id, dia: c.dia, centavos: c.centavos, conta: c.conta, texto: c.descricao, como: 'extrato' as const }],
      falta: null,
      semVenda: true,
      prazo: null,
      taxa: null,
      marcas: [],
    }));
}
