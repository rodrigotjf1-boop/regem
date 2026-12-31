import { somarDias } from '../../common/data';
import { diaDaSemanaDe } from '../../common/horario-da-data';
import { diasEntre } from '../../common/regras-escala';
import { pareceSer, type DeQueConta, type Titulo } from '../agenda-obrigacoes/caixa-da-agenda';
import type { SaidaDoCaixa } from '../agenda-obrigacoes/dinheiro-da-agenda';
import type { Tipo } from '../agenda-obrigacoes/obrigacoes';
import { categoriaDe, diaNoMes } from '../contas-a-pagar/contas.regras';
import { normalizarNome } from '../contas-a-pagar/quem-recebe';
import type { ContratoNoCaixa } from '../contratos-da-loja/contratos-no-caixa.service';
import { anteciparAoBanco, passarAoBanco } from '../perfil-cliente/calendario-regra';
import { ehCompra, ehPrevisao, SEMANAS_DA_MEDIA, type DeOnde, type SaidaPrevista } from './caixa.regras';

// O QUE SAI (CX-4) — as contas lançadas, a agenda de impostos, as contas de todo mês e as compras que se repetem, cada coisa uma vez só. A
// lançada vence o costume: a compra que já virou conta sai pela conta. Funções puras, em centavos inteiros.

// ─── As contas a pagar e a agenda ─────────────────────────────────────────────────────────────

/** Vai para uma pessoa, no Pix ou em dinheiro: sai no dia, com ou sem banco. O resto é boleto, e passa ao dia útil. */
const A_PESSOA = /\b(salarios?|folha|holerites?|vales?|adiantamentos?|ferias|rescis(ao|oes)|pro ?labore|retiradas?|socios?|diarias?|diaristas?|free ?lancers?|extras?|gorjetas?|comiss(ao|oes)|intermitentes?)\b/;
/** Estas vencem antes quando o dia cai sem banco (as datas da agenda de impostos). */
const ANTECIPAM: ReadonlySet<Tipo> = new Set<Tipo>(['fgts', 'inss_ir', 'inss_13']);

/** O dia em que a conta sai do banco. */
export function diaQueSai(t: Pick<Titulo, 'nome' | 'categoria' | 'dia'>): string {
  if (pareceSer(t).some((x) => ANTECIPAM.has(x))) return anteciparAoBanco(t.dia);
  return [t.nome, t.categoria].some((x) => A_PESSOA.test(normalizarNome(x))) ? t.dia : passarAoBanco(t.dia);
}

/** As contas a pagar e as obrigações, que já vêm sem contar duas vezes, com o dia em que saem do banco. */
export function saidasDasContas(saidas: readonly SaidaDoCaixa[], daConta: DeQueConta): SaidaPrevista[] {
  return saidas.map((s, i) => {
    const t = daConta.get(s);
    const deOnde: DeOnde = !t ? 'agenda' : t.prevista ? 'recorrente' : 'lancada';
    const deQual = !t ? `agenda:${s.ids.join('+') || i}` : t.prevista ? `serie:${t.id}:${t.dia}` : `titulo:${t.id}`;
    return {
      ...s, deOnde, chave: s.paga ? `paga:${i}` : deQual, dia: t && !s.paga ? diaQueSai(t) : s.dia, previsao: !s.paga && ehPrevisao(deOnde, s.estimado),
      lojaId: t?.lojaId ?? null, fornecedorId: t?.fornecedorId ?? null, entrega: null, mudouDe: null,
    };
  });
}

const prevista = (s: Pick<SaidaPrevista, 'chave' | 'deOnde' | 'nome' | 'dia' | 'centavos' | 'lojaId'> & Partial<Pick<SaidaPrevista, 'fornecedorId' | 'entrega'>>): SaidaPrevista => ({
  fornecedorId: null, entrega: null, ...s, estimado: true, ids: [], folha: false, paga: false, previsao: true, mudouDe: null,
});

// ─── As compras que se repetem ──────────────────────────────────────────────────────────────

/** Uma compra que chegou. Sem vencimento, foi paga na entrega. */
export type Entrega = { lojaId: string; fornecedorId: string; fornecedor: string; dia: string; vencimento: string | null; centavos: number };
export type Costume = {
  lojaId: string;
  fornecedorId: string;
  nome: string;
  diaDaSemana: number;
  /** A média por semana, desde a primeira vez que ele veio no período. */
  centavos: number;
  /** Dias entre a entrega e o pagamento. */
  prazo: number;
  vezes: number;
  semanas: number;
};

/** Menos que isto não é costume. */
const MINIMO_DE_VEZES = 3;
/** Quem não vem há mais tempo que isto deixou de vir. */
const SUMIU_EM_DIAS = 21;

const agrupar = <T>(L: readonly T[], chave: (x: T) => string): T[][] => {
  const grupos = new Map<string, T[]>();
  for (const x of L) grupos.set(chave(x), [...(grupos.get(chave(x)) ?? []), x]);
  return [...grupos.values()];
};
const mediana = (L: readonly number[]): number => [...L].sort((a, b) => a - b)[Math.floor(L.length / 2)];

/** O que se repete no mesmo dia da semana: em quantas semanas do período, e quanto dá por semana. Nulo: não é costume. */
function porSemana(L: readonly { dia: string; centavos: number }[], hoje: string): { centavos: number; vezes: number; semanas: number } | null {
  const dias = [...new Set(L.map((x) => x.dia))].sort();
  if (dias.length < MINIMO_DE_VEZES || diasEntre(dias[dias.length - 1], hoje) > SUMIU_EM_DIAS) return null;
  const semanas = Math.floor((diasEntre(dias[0], hoje) - 1) / 7) + 1;
  return { centavos: Math.round(L.reduce((s, x) => s + x.centavos, 0) / semanas), vezes: dias.length, semanas };
}
const noPeriodo = <T extends { dia: string; centavos: number }>(L: readonly T[], hoje: string): T[] =>
  L.filter((x) => x.dia >= somarDias(hoje, -7 * SEMANAS_DA_MEDIA) && x.dia < hoje && x.centavos > 0);

/** O fornecedor que vem sempre no mesmo dia da semana, em cada loja. */
export function costumeDasCompras(entregas: readonly Entrega[], hoje: string): Costume[] {
  return agrupar(noPeriodo(entregas, hoje), (e) => `${e.lojaId}:${e.fornecedorId}:${diaDaSemanaDe(e.dia)}`).flatMap((L) => {
    const c = porSemana(L, hoje);
    if (!c) return [];
    const [{ lojaId, fornecedorId, dia }] = L;
    const { fornecedor: nome } = L.reduce((a, e) => (e.dia > a.dia ? e : a));
    const prazo = Math.max(0, mediana(L.map((e) => (e.vencimento ? diasEntre(e.dia, e.vencimento) : 0))));
    return [{ lojaId, fornecedorId, nome, diaDaSemana: diaDaSemanaDe(dia), prazo, ...c }];
  });
}

/** Paga na entrega, sai no dia dela; com prazo, é boleto, e passa ao dia útil. */
const pagaEm = (entrega: string, prazo: number): string => (prazo ? passarAoBanco(somarDias(entrega, prazo)) : entrega);

/** As próximas compras de costume. A de hoje que já chegou não se prevê de novo. */
export function proximasCompras(costumes: readonly Costume[], entregas: readonly Entrega[], o: { hoje: string; ate: string }): SaidaPrevista[] {
  const chegouHoje = new Set(entregas.filter((e) => e.dia === o.hoje).map((e) => `${e.lojaId}:${e.fornecedorId}`));
  return costumes.flatMap((c) => {
    const dele: SaidaPrevista[] = [];
    for (let d = o.hoje; d <= o.ate; d = somarDias(d, 1)) {
      if (diaDaSemanaDe(d) !== c.diaDaSemana || (d === o.hoje && chegouHoje.has(`${c.lojaId}:${c.fornecedorId}`))) continue;
      dele.push(prevista({
        chave: `costume:${c.lojaId}:${c.fornecedorId}:${d}`, deOnde: 'costume', nome: c.nome, dia: pagaEm(d, c.prazo), centavos: c.centavos, lojaId: c.lojaId, fornecedorId: c.fornecedorId, entrega: d,
      }));
    }
    return dele.filter((s) => s.dia <= o.ate);
  });
}

/** O pedido que ainda não chegou, mandado ou só pronto para mandar: a compra provável, com o valor que ela deve ter. */
export type PedidoPronto = { id: string; lojaId: string; fornecedorId: string; fornecedor: string; entrega: string; centavos: number; vence?: string | null };
/** A quantos dias de diferença a compra ainda é a mesma. */
const PERTO_EM_DIAS = 3;
const perto = (a: string, b: string): boolean => Math.abs(diasEntre(a, b)) <= PERTO_EM_DIAS;

/** O pedido pronto toma o lugar da compra de costume daquela entrega: sabe mais do que a média. */
export function comOsPedidos(compras: readonly SaidaPrevista[], pedidos: readonly PedidoPronto[], costumes: readonly Costume[], ate: string): SaidaPrevista[] {
  const doPedido = pedidos.map((p) => {
    const prazo = costumes.find((c) => c.lojaId === p.lojaId && c.fornecedorId === p.fornecedorId)?.prazo ?? 0;
    return prevista({
      chave: `pedido:${p.id}`, deOnde: 'pedido', nome: p.fornecedor, dia: p.vence && p.vence > p.entrega ? passarAoBanco(p.vence) : pagaEm(p.entrega, prazo), centavos: p.centavos,
      lojaId: p.lojaId, fornecedorId: p.fornecedorId, entrega: p.entrega,
    });
  });
  const trocadas = new Set<SaidaPrevista>();
  for (const p of doPedido) {
    const [dela] = compras.filter((c) => !trocadas.has(c) && c.lojaId === p.lojaId && c.fornecedorId === p.fornecedorId && perto(c.entrega!, p.entrega!))
      .sort((a, b) => Math.abs(diasEntre(a.entrega!, p.entrega!)) - Math.abs(diasEntre(b.entrega!, p.entrega!)));
    if (dela) trocadas.add(dela);
  }
  return [...compras.filter((c) => !trocadas.has(c)), ...doPedido.filter((p) => p.dia <= ate)];
}

// ─── As outras previsões ─────────────────────────────────────────────────────────────────

const temONome = (texto: string, nome: string): boolean => {
  const n = normalizarNome(nome);
  return n.length > 3 && ` ${normalizarNome(texto)} `.includes(` ${n} `);
};

/** Uma conta de todo mês, pelo último valor. `jaTem`: os meses que já são conta; `chegou`: os que chegaram e esperam a conferência. */
export type ContaDeTodoMes = {
  id: string; lojaId: string; nome: string; dia: number; centavos: number; jaTem: ReadonlySet<string>; chegou?: ReadonlyMap<string, { dia: string; centavos: number }>;
};
export function contasQueFaltamChegar(contas: readonly ContaDeTodoMes[], o: { hoje: string; ate: string }): SaidaPrevista[] {
  const meses = new Set<string>();
  for (let d = o.hoje; d <= o.ate; d = somarDias(d, 1)) meses.add(d.slice(0, 7));
  return contas.flatMap((c) =>
    [...meses].filter((m) => !c.jaTem.has(m)).flatMap((m) => {
      const dela = c.chegou?.get(m);
      const dia = passarAoBanco(dela?.dia ?? diaNoMes(m, c.dia));
      return dia < o.hoje || dia > o.ate ? [] : [prevista({ chave: `todo_mes:${c.id}:${m}`, deOnde: 'todo_mes', nome: c.nome, dia, centavos: dela?.centavos ?? c.centavos, lojaId: c.lojaId })];
    }),
  );
}

/** Uma conta que pode ser a cobrança de um contrato: lançada (também a já paga), a que se repete ou a de todo mês. */
export type ContaParecida = { lojaId: string | null; fornecedorId: string | null; textos: readonly (string | null)[]; dia: string; centavos: number };
/** O vencimento lançado pode não ser o do contrato: o dia sem banco, o acerto com o dono do imóvel. */
const PERTO_DO_CONTRATO = 10;
type DeQuemE = Pick<ContratoNoCaixa, 'lojaId' | 'fornecedorId' | 'comQuem' | 'categoria'>;
/** É do mesmo contrato: a loja, e o fornecedor, o nome de com quem é ou o grupo da conta. */
export const ehDoContrato = (c: DeQuemE, conta: Pick<ContaParecida, 'lojaId' | 'fornecedorId' | 'textos'>): boolean =>
  (!c.lojaId || !conta.lojaId || c.lojaId === conta.lojaId) &&
  ((!!c.fornecedorId && c.fornecedorId === conta.fornecedorId) || conta.textos.some((t) => !!t && ((!!c.comQuem && temONome(t, c.comQuem)) || (!!c.categoria && categoriaDe(t) === c.categoria))));
/** O reajuste muda o valor, e ainda é a mesma conta. "Aluguel de mesas" de R$ 300 não é o do ponto. */
export const valorParecido = (a: number, b: number): boolean => a <= 2 * b && b <= 2 * a;

/**
 * O que os contratos cobram e ainda não é conta. Cada conta vale por uma cobrança só: com dois aluguéis no mesmo mês, a conta de um não esconde o
 * outro. O dia sem banco passa ao seguinte, como o boleto.
 */
export function cobrancasDosContratos(contratos: readonly ContratoNoCaixa[], contas: readonly ContaParecida[], o: { hoje: string; ate: string }): SaidaPrevista[] {
  const cobrancas = contratos.flatMap((c) => c.dias.map((dia) => ({ c, dia })));
  // O par mais parecido se forma primeiro: a conta de R$ 6.900 é a do depósito, e não a do ponto.
  const pares = cobrancas
    .flatMap((b) => contas.map((x) => ({ b, x, valor: Math.abs(x.centavos - b.c.centavos), longe: Math.abs(diasEntre(x.dia, b.dia)) })))
    .filter((p) => p.longe <= PERTO_DO_CONTRATO && valorParecido(p.x.centavos, p.b.c.centavos) && ehDoContrato(p.b.c, p.x))
    .sort((p, r) => p.valor - r.valor || p.longe - r.longe);
  const [lancadas, usadas] = [new Set<(typeof cobrancas)[number]>(), new Set<ContaParecida>()];
  for (const { b, x } of pares) {
    if (lancadas.has(b) || usadas.has(x)) continue;
    lancadas.add(b);
    usadas.add(x);
  }
  return cobrancas.flatMap((b) => {
    const { c, dia } = b;
    const sai = passarAoBanco(dia);
    return lancadas.has(b) || sai < o.hoje || sai > o.ate
      ? [] : [prevista({ chave: `contrato:${c.id}:${dia.slice(0, 7)}`, deOnde: 'contrato', nome: c.nome, dia: sai, centavos: c.centavos, lojaId: c.lojaId, fornecedorId: c.fornecedorId })];
  });
}

/** O conserto que a loja já escolheu fazer. */
export type OrcamentoEscolhido = { id: string; lojaId: string; nome: string; dia: string; centavos: number; fornecedorId?: string | null };
export const orcamentosQueSaem = (orcamentos: readonly OrcamentoEscolhido[], o: { hoje: string; ate: string }): SaidaPrevista[] =>
  orcamentos.filter((x) => x.dia >= o.hoje && x.dia <= o.ate)
    .map((x) => prevista({ chave: `orcamento:${x.id}`, deOnde: 'orcamento', nome: x.nome, dia: x.dia, centavos: x.centavos, lojaId: x.lojaId, fornecedorId: x.fornecedorId ?? null }));

/** O que sai do caixa e é gasto: a diária do entregador, a passagem, o lixo. */
export type GastoDoCaixa = { lojaId: string | null; tipoId: string; nome: string; dia: string; centavos: number };
/** Os gastos que se repetem no mesmo dia da semana. O de hoje que já saiu não se prevê de novo. */
export function gastosDeCostume(gastos: readonly GastoDoCaixa[], o: { hoje: string; ate: string }): SaidaPrevista[] {
  const deHoje = new Set(gastos.filter((g) => g.dia === o.hoje).map((g) => `${g.lojaId}:${g.tipoId}`));
  return agrupar(noPeriodo(gastos, o.hoje), (g) => `${g.lojaId}:${g.tipoId}:${diaDaSemanaDe(g.dia)}`).flatMap((L) => {
    const c = porSemana(L, o.hoje);
    const [{ lojaId, tipoId, nome, dia }] = L;
    const dele: SaidaPrevista[] = [];
    if (!c) return dele;
    for (let d = o.hoje; d <= o.ate; d = somarDias(d, 1))
      if (diaDaSemanaDe(d) === diaDaSemanaDe(dia) && !(d === o.hoje && deHoje.has(`${lojaId}:${tipoId}`)))
        dele.push(prevista({ chave: `caixa:${lojaId ?? 'todas'}:${tipoId}:${d}`, deOnde: 'caixa', nome, dia: d, centavos: c.centavos, lojaId }));
    return dele;
  });
}
/** O que já saiu do caixa depois do dia do saldo. A venda em dinheiro daqueles dias entra inteira na conta, e isto saiu dela. */
export const gastosJaFeitos = (gastos: readonly GastoDoCaixa[], o: { hoje: string; saldoEm: (lojaId: string | null) => string }): SaidaPrevista[] =>
  gastos.filter((g) => g.dia <= o.hoje && g.dia > o.saldoEm(g.lojaId) && g.centavos > 0)
    .map((g) => ({ ...prevista({ chave: `feito:${g.lojaId ?? 'todas'}:${g.tipoId}:${g.dia}`, deOnde: 'caixa', nome: g.nome, dia: g.dia, centavos: g.centavos, lojaId: g.lojaId }), estimado: false, paga: true, previsao: false }));

// ─── Mudar o dia ──────────────────────────────────────────────────────────────────────

export type Mudanca = { chave: string; para: string; centavos: number };
/** A saída com outro dia. Só uma parte: o resto fica no dia de antes. */
export function comMudancas(saidas: readonly SaidaPrevista[], mudancas: readonly Mudanca[]): SaidaPrevista[] {
  return mudancas.reduce<SaidaPrevista[]>((L, m) => L.flatMap((s) => {
    if (s.chave !== m.chave) return [s];
    const parte = Math.min(m.centavos, s.centavos);
    const mudada = { ...s, dia: m.para, centavos: parte, mudouDe: s.mudouDe ?? s.dia };
    if (parte === s.centavos) return [mudada];
    return [{ ...s, centavos: s.centavos - parte, mudouDe: s.mudouDe ?? s.dia }, { ...mudada, chave: `${s.chave}+`, nome: `${s.nome}, a outra ${parte * 2 === s.centavos ? 'metade' : 'parte'}` }];
  }), [...saidas]);
}

/** Um dia que a pessoa combinou. Muda só esta previsão: a conta em Contas a pagar continua com o vencimento dela. */
export type DataCombinada = {
  id: string; chave: string; deOnde: DeOnde; de: string; para: string; centavos: number; totalCentavos: number; nome: string; lojaId: string | null; fornecedorId: string | null;
};
/**
 * As saídas com as datas combinadas. A que mudou de dia em Contas a pagar vale pelo dia de lá, e a combinada cai. A compra que devia ter
 * chegado ontem e ficou para amanhã já não se repete pelo costume: volta pelo que foi combinado, enquanto não chegar.
 */
export function comAsCombinadas(saidas: readonly SaidaPrevista[], combinadas: readonly DataCombinada[], o: { hoje: string; entregas: readonly Entrega[] }): { saidas: SaidaPrevista[]; valendo: Set<string> } {
  const valendo = new Set<string>();
  let todas = [...saidas];
  for (const c of combinadas) {
    const dela = todas.find((s) => s.chave === c.chave && s.dia === c.de) ?? todas.find((s) => !s.mudouDe && !s.paga && s.nome === c.nome && s.dia === c.de && s.lojaId === c.lojaId);
    if (dela) {
      todas = comMudancas(todas, [{ chave: dela.chave, para: c.para, centavos: c.centavos }]);
    } else {
      const chegou = o.entregas.some((e) => e.fornecedorId === c.fornecedorId && e.lojaId === c.lojaId && e.dia >= somarDias(c.de, -1));
      if (!ehCompra(c) || c.de >= o.hoje || c.para < o.hoje || chegou) continue;
      todas.push({ ...prevista({ ...c, dia: c.para, centavos: c.totalCentavos, entrega: c.para }), mudouDe: c.de });
    }
    valendo.add(c.id);
  }
  return { saidas: todas, valendo };
}

// ─── Cada coisa uma vez só ─────────────────────────────────────────────────────────────────

const doMesmo = (compra: SaidaPrevista, conta: SaidaPrevista): boolean =>
  (conta.lojaId === null || conta.lojaId === compra.lojaId) && (conta.fornecedorId && compra.fornecedorId ? conta.fornecedorId === compra.fornecedorId : temONome(conta.nome, compra.nome));
/** A distância entre as duas, pelo dia de agora ou pelo de antes da mudança: mudar o dia de uma não faz a outra contar de novo. */
const distancia = (a: SaidaPrevista, b: SaidaPrevista): number =>
  Math.min(...[a.dia, a.mudouDe].flatMap((x) => [b.dia, b.mudouDe].map((y) => (x && y ? Math.abs(diasEntre(x, y)) : Infinity))));

/** A compra que já é conta sai pela conta. Cada conta vale por uma compra só: a de quinta não esconde a de sexta. */
export function semAsJaLancadas(saidas: readonly SaidaPrevista[]): SaidaPrevista[] {
  const contas = saidas.filter((s) => (s.deOnde === 'lancada' || s.deOnde === 'recorrente') && !s.paga);
  const usadas = new Set<SaidaPrevista>();
  const jaEConta = (p: SaidaPrevista): boolean => {
    const doValor = p.deOnde === 'orcamento';
    if (!doValor && !ehCompra(p)) return false;
    const [dela] = contas.filter((c) => !usadas.has(c) && doMesmo(p, c) && (doValor ? c.centavos === p.centavos : distancia(p, c) <= PERTO_EM_DIAS)).sort((a, b) => distancia(p, a) - distancia(p, b));
    if (dela) usadas.add(dela);
    return !!dela;
  };
  const fora = new Set([...saidas].sort((a, b) => (a.dia < b.dia ? -1 : a.dia > b.dia ? 1 : 0)).filter(jaEConta));
  return saidas.filter((s) => !fora.has(s));
}

export type DeOndeSai = {
  hoje: string;
  ate: string;
  /** As contas a pagar e a agenda (`saidasDasContas`). */
  contas: readonly SaidaPrevista[];
  /** Ligado: conta também o que se repete e ainda não é conta. */
  comCostume: boolean;
  entregas: readonly Entrega[];
  pedidos: readonly PedidoPronto[];
  gastos: readonly GastoDoCaixa[];
  /** O dia do saldo de que cada loja parte: o que saiu do caixa depois dele o saldo ainda não sabe. */
  saldoEm: (lojaId: string | null) => string;
  todoMes: readonly ContaDeTodoMes[];
  orcamentos: readonly OrcamentoEscolhido[];
  combinadas: readonly DataCombinada[];
  /** Os contratos que cobram todo mês, e as contas que podem ser a cobrança deles. */
  contratos: readonly ContratoNoCaixa[];
  parecidas: readonly ContaParecida[];
};
/** Tudo o que sai de hoje até o fim, e quais datas combinadas ainda valem. */
export function oQueSai(o: DeOndeSai): { saidas: SaidaPrevista[]; valendo: Set<string> } {
  const costumes = costumeDasCompras(o.entregas, o.hoje);
  const deCostume = o.comCostume ? [...comOsPedidos(proximasCompras(costumes, o.entregas, o), o.pedidos, costumes, o.ate), ...gastosDeCostume(o.gastos, o)] : [];
  const deTodoMes = contasQueFaltamChegar(o.todoMes, o);
  const dosContratos = cobrancasDosContratos(o.contratos, [...o.parecidas, ...deTodoMes.map((s) => ({ ...s, textos: [s.nome] }))], o);
  const tudo = comAsCombinadas([...o.contas, ...gastosJaFeitos(o.gastos, o), ...deTodoMes, ...dosContratos, ...orcamentosQueSaem(o.orcamentos, o), ...deCostume], o.combinadas, o);
  return { saidas: semAsJaLancadas(tudo.saidas), valendo: tudo.valendo };
}
