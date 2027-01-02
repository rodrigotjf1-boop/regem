/* eslint-disable @typescript-eslint/no-explicit-any */
import { calcularCobranca } from '../entregador/cobranca';
import { modoEntrega, nomeDoCanal } from '../entregador/modo-entrega';
import { normalizarFormaPagamento } from '../../common/formas-pagamento-normaliza';
import { grupoDoCanal } from '../../common/grupo-do-canal';
import { rotuloDoCanal } from '../../common/via-do-pedido';
import { textoNaVia } from '../../common/texto-na-via';
import { dataNoFuso, horaNoFuso } from '../../common/data';
import { centavosPrePagos, pagoOuSemCusto, pedidoSemCusto } from './valor-na-porta';
import { voltaNoPix } from './volta-no-pix';
import {
  comandaDoAcerto,
  finalizaSozinhoEm,
  grupoDaForma,
  parcelasDo,
  ROTULO_DO_GRUPO,
  somarComandas,
  type GrupoDaForma,
  type ParteDaComanda,
} from './acerto-entregador';

// OS PEDIDOS DO DIA E DO TURNO (AE-15 — o pedido do dono na aprovação do protótipo `mockups/regem-acerto-entregador.html`, em
// 07/12/2026: "uma forma de consultar em um relatório, pedidos do dia ou do turno, com opções de filtros por formas de
// pagamento, ou por entregadores, com opção de reimpressão"). Conta pura, sem banco: o serviço lê TODOS os pedidos do período
// (sem `limit` antes do filtro — V39) e aqui saem as formas de cada pedido, a situação, os filtros, as contagens, a soma por
// forma e as linhas que a impressora do caixa recebe. Dinheiro em CENTAVOS inteiros dentro das somas.

/** Os grupos do relatório: os do acerto, com os dois vales juntos ("Vale") e o pago antes da entrega ("Pago online"). */
export type GrupoDoRelatorio = 'dinheiro' | 'credito' | 'debito' | 'cartao' | 'vale' | 'pix' | 'online' | 'outro';

export const ORDEM_DO_RELATORIO: GrupoDoRelatorio[] = ['dinheiro', 'credito', 'debito', 'cartao', 'vale', 'pix', 'online', 'outro'];

export const ROTULO_DO_RELATORIO: Record<GrupoDoRelatorio, string> = {
  dinheiro: 'Dinheiro',
  credito: 'Crédito',
  debito: 'Débito',
  cartao: 'Cartão',
  vale: 'Vale',
  pix: 'Pix na maquininha',
  online: 'Pago online',
  outro: 'A combinar',
};

/** O nome curto na linha impressa de cada pedido ("#262 18:05 Dinheiro    42,00 FIN"). */
const NA_LINHA: Record<GrupoDoRelatorio, string> = {
  dinheiro: 'Dinheiro',
  credito: 'Crédito',
  debito: 'Débito',
  cartao: 'Cartão',
  vale: 'Vale',
  pix: 'Pix',
  online: 'Online',
  outro: 'Combinar',
};

/** O nome na soma impressa ("Pix maquininha (1)     36,00"). */
const NA_SOMA: Record<GrupoDoRelatorio, string> = { ...ROTULO_DO_RELATORIO, pix: 'Pix maquininha' };

export type SituacaoDoRelatorio = 'na_loja' | 'em_rota' | 'entregue' | 'finalizado' | 'cancelado';

export const SITUACOES_DO_RELATORIO: SituacaoDoRelatorio[] = ['na_loja', 'em_rota', 'entregue', 'finalizado', 'cancelado'];

const ROTULO_DA_SITUACAO: Record<SituacaoDoRelatorio, string> = {
  na_loja: 'Na loja',
  em_rota: 'Em rota',
  entregue: 'Entregues',
  finalizado: 'Finalizados',
  cancelado: 'Cancelados',
};

/** A situação na linha impressa (4 letras, a coluna alinha). */
const SITUACAO_NA_LINHA: Record<SituacaoDoRelatorio, string> = {
  na_loja: 'LOJA',
  em_rota: 'ROTA',
  entregue: 'ENTR',
  finalizado: 'FIN',
  cancelado: 'CANC',
};

const cent = (v: unknown) => Math.round((Number(v) || 0) * 100);
const reais = (c: number) => Number((c / 100).toFixed(2));
const iso = (d: unknown): string | null => {
  if (!d) return null;
  const t = d instanceof Date ? d : new Date(String(d));
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

/** O grupo do acerto no relatório: os dois vales viram "Vale" (a mesma gaveta de comprovantes). */
export const grupoNoRelatorio = (g: GrupoDaForma): GrupoDoRelatorio => (g === 'vr' || g === 'va' ? 'vale' : g);

/** Uma forma dentro do pedido: o valor nela e, no dinheiro, a nota do cliente ("troco para"). */
export interface ParteDoPedido {
  grupo: GrupoDoRelatorio;
  rotulo: string;
  valor: number;
  trocoPara: number | null;
  bandeira: string | null;
}

/** A situação do pedido no relatório, pela etapa gravada. */
export function situacaoDoPedido(status: unknown): SituacaoDoRelatorio {
  const s = String(status ?? '');
  if (s === 'cancelado') return 'cancelado';
  if (s === 'concluido') return 'finalizado';
  if (s === 'entregue') return 'entregue';
  if (s === 'despachado') return 'em_rota';
  return 'na_loja';
}

/** De onde veio o pago antes da entrega: o app do canal ("iFood") ou o jeito no canal do Regem ("Pix no cardápio"). */
export function detalheDoPagoOnline(p: any): string | null {
  const canal = String(p?.canal ?? '').trim();
  if (grupoDoCanal(canal) !== 'regem') return rotuloDoCanal(canal) || null;
  const { tipo, label } = normalizarFormaPagamento(p?.formaPagamento ?? p?.forma_pagamento, p?.raw ?? null);
  if (tipo === 'online' || tipo === 'outro') return rotuloDoCanal(canal) || null;
  return canal.toLowerCase() === 'cardapio' ? `${label} no cardápio` : `${label} · ${rotuloDoCanal(canal)}`;
}

/**
 * As formas de UM pedido no relatório:
 *  • pago antes da entrega e nada passou pelo caixa (o `caixa_sessao_id` só nasce no recebimento — `gravarRecebimento`): o total
 *    inteiro é "Pago online";
 *  • recebido na porta (o "Finalizar", o acerto do entregador, o balcão): a parte já paga no canal é "Pago online" e o resto, as
 *    formas que a conferência gravou (`divisaoRecebida`, a tabela do pagamento dividido) ou a forma gravada no pedido;
 *  • ainda a receber: a parte já paga é "Pago online" e o resto, as formas que o cliente escolheu — a comanda do acerto.
 * O pedido dividido entra em cada forma com a sua parte.
 */
export function partesDoPedido(p: any, divisaoRecebida: { forma: unknown; valor: unknown }[] = []): ParteDoPedido[] {
  const totalCent = Math.max(0, cent(p?.total));
  const raw = p?.raw ?? null;
  const parte = (grupo: GrupoDoRelatorio, c: number, extra: Partial<ParteDoPedido> = {}): ParteDoPedido => ({
    grupo,
    rotulo: ROTULO_DO_RELATORIO[grupo],
    valor: reais(c),
    trocoPara: null,
    bandeira: null,
    ...extra,
  });
  if (p?.pago === true && !p?.caixaSessaoId) return totalCent > 0 ? [parte('online', totalCent)] : [];
  const partes: ParteDoPedido[] = [];
  const prePago = Math.min(centavosPrePagos(parcelasDo(p), p?.total, p), totalCent);
  if (prePago > 0) partes.push(parte('online', prePago));
  if (p?.pago === true) {
    const devido = totalCent - prePago;
    const linhas = divisaoRecebida
      .map((l) => ({ g: grupoNoRelatorio(grupoDaForma(l?.forma, raw)), c: cent(l?.valor) }))
      .filter((l) => l.c > 0);
    const recebidas = linhas.length ? linhas : devido > 0 ? [{ g: grupoNoRelatorio(grupoDaForma(p?.formaPagamento, raw)), c: devido }] : [];
    const bandeira = String(p?.bandeira ?? '').trim() || null;
    for (const l of recebidas) partes.push(parte(l.g, l.c, { bandeira: recebidas.length === 1 && l.g !== 'dinheiro' ? bandeira : null }));
    // A nota do cliente, como o app do entregador a contou (`calcularCobranca`, com o pedido ainda a receber).
    const emDinheiro = partes.filter((x) => x.grupo === 'dinheiro');
    if (emDinheiro.length === 1) {
      const c = calcularCobranca({ ...p, pago: false, pagamentos: parcelasDo(p) });
      if (c.trocoPara != null && cent(c.trocoPara) > cent(emDinheiro[0].valor)) emDinheiro[0].trocoPara = reais(cent(c.trocoPara));
    }
    return partes;
  }
  for (const x of comandaDoAcerto(p).partes)
    partes.push(parte(grupoNoRelatorio(x.grupo), cent(x.valor), { trocoPara: x.trocoPara, bandeira: x.bandeira }));
  return partes;
}

/** Um pedido como o relatório mostra: a linha da tabela (ou o cartão) e o que os filtros, as contagens e a soma leem. */
export interface PedidoDoRelatorio {
  pedidoId: string;
  numero: number | null;
  displayId: string | null;
  canal: string | null;
  cliente: string | null;
  bairro: string | null;
  criadoEm: string | null;
  status: string;
  situacao: SituacaoDoRelatorio;
  pago: boolean;
  /** Saiu de graça (o prêmio do plano, o cupom ou o cashback cobriu tudo): não tem forma de pagamento — a tela diz "Sem custo". */
  semCusto: boolean;
  entregadorId: string | null;
  entregadorNome: string | null;
  /** A entrega é do entregador do canal ("iFood", "99"): não é de ninguém da loja. */
  entregaDoCanal: string | null;
  /** Saiu sem ninguém marcado (e não é a entrega do canal). */
  semEntregador: boolean;
  partes: ParteDoPedido[];
  total: number;
  detalheOnline: string | null;
  /** Finalizado com o recebimento na porta: a hora. */
  recebidoEm: string | null;
  /** Entregue, pago ou sem custo: quando finaliza sozinho (30 minutos depois de entregue — AE-14). */
  finalizaSozinhoEm: string | null;
  /** Finalizado pela rotina do pago entregue (a auditoria `finalizou_sozinho`). */
  finalizouSozinho: boolean;
  /** A venda do pedido: Delivery › Cupons cancela por ela o pedido já finalizado (02/01/2027). */
  comandaId: string | null;
  /** Cancelar devolve dinheiro ao cliente pelo Pix? E quanto (nulo sem "Ver valores em R$"). */
  pagoNoPix: boolean;
  voltaNoPix: number | null;
  /** Quando e por que foi cancelado. */
  canceladoEm: string | null;
  motivoCancelamento: string | null;
}

/**
 * A linha de um pedido lido do banco (as colunas do Drizzle, mais `vendaStatus`, `vendaCanceladaEm` e `vendaMotivo`, da comanda). O
 * pedido concluído com a VENDA cancelada (a devolução depois da entrega) é um cancelado: saiu do faturamento e não entra na soma. `divisao`: as formas do pagamento dividido que o recebimento gravou
 * (`pedido_externo_pagamento`); `finalizouSozinho`: a auditoria disse que foi a rotina. Nunca leva o código de entrega do cliente.
 */
export function linhaDoRelatorio(p: any, divisao: { forma: unknown; valor: unknown }[] = [], finalizouSozinho = false): PedidoDoRelatorio {
  const status = String(p?.status ?? '');
  const devolvido = status === 'concluido' && p?.vendaStatus === 'cancelada';
  const situacao = devolvido ? 'cancelado' : situacaoDoPedido(status);
  const entregaDoCanal = modoEntrega(p ?? {}) === 'logistica_canal' ? nomeDoCanal(p?.canal) : null;
  const entregadorId = p?.entregadorId ? String(p.entregadorId) : null;
  const saiu = status === 'despachado' || status === 'entregue' || status === 'concluido';
  const partes = partesDoPedido(p, divisao);
  const volta = situacao === 'cancelado' ? null : voltaNoPix(p);
  return {
    pedidoId: String(p?.id ?? ''),
    numero: p?.numero != null ? Number(p.numero) : null,
    displayId: p?.displayId ?? null,
    canal: p?.canal ?? null,
    cliente: p?.clienteNome ?? null,
    bairro: p?.enderecoBairro ?? null,
    criadoEm: iso(p?.criadoEm),
    status,
    situacao,
    pago: p?.pago === true,
    semCusto: pedidoSemCusto(p),
    entregadorId,
    entregadorNome: entregadorId ? p?.entregadorNome ?? null : null,
    entregaDoCanal,
    semEntregador: !entregadorId && !entregaDoCanal && saiu,
    partes,
    total: reais(Math.max(0, cent(p?.total))),
    detalheOnline: partes.some((x) => x.grupo === 'online') ? detalheDoPagoOnline(p) : null,
    recebidoEm: situacao === 'finalizado' && p?.caixaSessaoId ? iso(p?.concluidoEm) : null,
    finalizaSozinhoEm: status === 'entregue' && pagoOuSemCusto(p) ? finalizaSozinhoEm(p?.entregueEm) : null,
    finalizouSozinho: situacao === 'finalizado' && finalizouSozinho,
    comandaId: p?.comandaId ? String(p.comandaId) : null,
    pagoNoPix: volta != null,
    voltaNoPix: volta,
    canceladoEm: situacao === 'cancelado' ? iso(devolvido ? p?.vendaCanceladaEm : p?.canceladoEm) : null,
    motivoCancelamento: situacao === 'cancelado' ? String((devolvido ? p?.vendaMotivo : p?.motivoCancelamento) ?? '').trim() || null : null,
  };
}

/** Os filtros do relatório: a forma, o entregador (o id, "sem" ou "canal"), a busca e a situação. Ausente = todos. */
export interface FiltrosDoRelatorio {
  forma?: GrupoDoRelatorio | null;
  entregador?: string | null;
  busca?: string | null;
  situacao?: SituacaoDoRelatorio | null;
}

// As marcas de acento separadas pela forma NFD (montadas por código: escritas como escape, viram o caractere ao gravar — ERR-023).
const MARCAS_DE_ACENTO = new RegExp(`[${String.fromCharCode(0x300)}-${String.fromCharCode(0x36f)}]`, 'g');
const buscavel = (v: unknown) => String(v ?? '').normalize('NFD').replace(MARCAS_DE_ACENTO, '').toLowerCase().trim();

/** "Número, cliente ou bairro" (sem diferença de acento nem de maiúscula). Só número = o número do pedido ou o do canal. */
export function casaABusca(p: PedidoDoRelatorio, busca: string): boolean {
  const b = buscavel(busca).replace(/^#+/, '').trim();
  if (!b) return true;
  if (/^\d+$/.test(b)) return String(p.numero ?? '') === b || buscavel(p.displayId).replace(/^#+/, '').includes(b);
  return [p.cliente, p.bairro, p.displayId].some((x) => buscavel(x).includes(b));
}

/** O filtro do entregador: o id dele, "sem" (saiu sem ninguém marcado) ou "canal" (o entregador do iFood ou da 99). */
export function casaOEntregador(p: PedidoDoRelatorio, e: string): boolean {
  if (e === 'sem') return p.semEntregador;
  if (e === 'canal') return p.entregaDoCanal != null;
  return p.entregadorId === e;
}

export interface SomaDoRelatorio {
  formas: { grupo: GrupoDoRelatorio; rotulo: string; pedidos: number; valor: number }[];
  total: { pedidos: number; valor: number };
}

/** A soma por forma, fora os cancelados. Com a forma escolhida, só a parte dela (o pedido dividido entra com a sua parte). */
export function somarPorForma(pedidos: PedidoDoRelatorio[], forma?: GrupoDoRelatorio | null): SomaDoRelatorio {
  const validos = pedidos.filter((p) => p.situacao !== 'cancelado');
  const por = new Map<GrupoDoRelatorio, { pedidos: Set<string>; valor: number }>();
  let totalCent = 0;
  for (const p of validos)
    for (const x of p.partes) {
      if (forma && x.grupo !== forma) continue;
      let g = por.get(x.grupo);
      if (!g) por.set(x.grupo, (g = { pedidos: new Set(), valor: 0 }));
      g.pedidos.add(p.pedidoId);
      g.valor += cent(x.valor);
      totalCent += cent(x.valor);
    }
  return {
    formas: ORDEM_DO_RELATORIO.filter((g) => por.has(g)).map((grupo) => ({
      grupo,
      rotulo: ROTULO_DO_RELATORIO[grupo],
      pedidos: por.get(grupo)!.pedidos.size,
      valor: reais(por.get(grupo)!.valor),
    })),
    total: { pedidos: validos.length, valor: reais(totalCent) },
  };
}

// ── Sem "Ver valores em R$" (V48 c — a régua do relatório de entregas, ERR-1616) ─────────────────────────────────────────────

/** Uma forma do pedido na resposta: sem "Ver valores em R$", o valor e a nota do cliente ("troco para") vêm nulos. */
export type ParteNaResposta = Omit<ParteDoPedido, 'valor' | 'trocoPara'> & { valor: number | null; trocoPara: number | null };
/** O pedido na resposta da rota: sem "Ver valores em R$", sem o total e sem o valor de cada forma. */
export type PedidoNaResposta = Omit<PedidoDoRelatorio, 'total' | 'partes'> & { total: number | null; partes: ParteNaResposta[] };
/** A soma na resposta: sem "Ver valores em R$", só quantos pedidos em cada forma e no total. */
export interface SomaNaResposta {
  formas: { grupo: GrupoDoRelatorio; rotulo: string; pedidos: number; valor: number | null }[];
  total: { pedidos: number; valor: number | null };
}

/**
 * O pedido para quem não tem "Ver valores em R$" (`ver_financeiro`): as formas ficam — o filtro, o "Dividido" e a bandeira
 * seguem —, e o total, o valor de cada forma e a nota do cliente vêm nulos. RBAC no servidor; a tela só esconde. A soma do
 * turno em dinheiro é a conta que a contagem cega do caixa de entregas guarda de quem fecha o caixa.
 */
export function pedidoSemValores(p: PedidoDoRelatorio): PedidoNaResposta {
  return { ...p, total: null, voltaNoPix: null, partes: p.partes.map((x) => ({ ...x, valor: null, trocoPara: null })) };
}

/** A soma sem "Ver valores em R$": quantos pedidos em cada forma e no total, sem o valor. */
export function somaSemValores(s: SomaDoRelatorio): SomaNaResposta {
  return { formas: s.formas.map((f) => ({ ...f, valor: null })), total: { pedidos: s.total.pedidos, valor: null } };
}

export type ContagemDoRelatorio = Record<'todos' | SituacaoDoRelatorio, number>;

/**
 * Os filtros na ordem da tela: a forma, o entregador e a busca escolhem os pedidos; as situações contam dentro deles (o número
 * de cada botão); a situação escolhida separa a lista; a soma é da lista, fora os cancelados. A ordem dos pedidos é a que veio.
 */
export function montarRelatorio(
  pedidos: PedidoDoRelatorio[],
  f: FiltrosDoRelatorio,
): { lista: PedidoDoRelatorio[]; contagem: ContagemDoRelatorio; soma: SomaDoRelatorio; cancelados: number } {
  const casam = pedidos.filter(
    (p) =>
      (!f.forma || p.partes.some((x) => x.grupo === f.forma)) &&
      (!f.entregador || casaOEntregador(p, f.entregador)) &&
      (!f.busca || casaABusca(p, f.busca)),
  );
  const contagem: ContagemDoRelatorio = { todos: casam.length, na_loja: 0, em_rota: 0, entregue: 0, finalizado: 0, cancelado: 0 };
  for (const p of casam) contagem[p.situacao]++;
  const lista = f.situacao ? casam.filter((p) => p.situacao === f.situacao) : casam;
  return { lista, contagem, soma: somarPorForma(lista, f.forma), cancelados: lista.filter((p) => p.situacao === 'cancelado').length };
}

// ── A impressão (80 mm ou 58 mm: o traço de 32 colunas cabe nas duas) ──────────────────────────────────────────────────────

export const COLUNAS_DA_VIA = 32;
const TRACO = '-'.repeat(COLUNAS_DA_VIA);

/** "1.234,56" — o valor sem o "R$" (a coluna é estreita). */
export const valorNaVia = (v: number) => (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * O texto à esquerda e o valor encostado à direita: a marca `@LR<esquerda>|<direita>` das vias (`edge/escpos.mjs`), que alinha o
 * valor na margem do papel de 58 ou de 80 mm e quebra o texto que não cabe — o valor nunca é cortado. A barra separa as duas
 * colunas: no texto ela vira "/" (como na via do pedido alterado).
 */
export function linhaComValor(esquerda: string, direita: string): string {
  return `@LR${esquerda.replace(/\|/g, '/')}|${direita.replace(/\|/g, '/')}`;
}

const DIAS_DA_SEMANA = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** O período escolhido, como a tela e a via dizem. `fim` nulo = até agora (o turno aberto). */
export interface PeriodoDoRelatorio {
  tipo: 'hoje' | 'dia' | 'turno';
  /** O dia (YYYY-MM-DD) de hoje e de "outro dia"; no turno, o dia em que abriu. */
  dia: string;
  /** O instante em que o turno abriu (só no turno: hoje e outro dia são o dia inteiro no fuso da operação). */
  inicio: string | null;
  fim: string | null;
  turno: { id: string; numero: number | null; abertaEm: string; fechadaEm: string | null; abertaPor: string | null } | null;
}

/** "Turno 03 · 07/12 · 18:02 até 22:10" · "Hoje · 07/12 · 00:00 até 22:10" · "Domingo · 06/12 · o dia inteiro". */
export function linhaDoPeriodo(per: PeriodoDoRelatorio, agora: Date): string {
  if (per.tipo === 'dia') {
    const dow = new Date(`${per.dia}T12:00:00Z`).getUTCDay();
    return `${DIAS_DA_SEMANA[dow] ?? per.dia} · ${diaMes(per.dia)} · o dia inteiro`;
  }
  const ate = horaNoFuso(per.fim ? new Date(per.fim) : agora);
  if (per.tipo === 'hoje') return `Hoje · ${diaMes(per.dia)} · 00:00 até ${ate}`;
  const n = per.turno?.numero != null ? String(per.turno.numero).padStart(2, '0') : '';
  const inicio = new Date(per.inicio ?? per.turno?.abertaEm ?? `${per.dia}T12:00:00Z`);
  return `Turno${n ? ` ${n}` : ''} · ${diaMes(dataNoFuso(inicio))} · ${horaNoFuso(inicio)} até ${ate}`;
}

/** O filtro do entregador escrito na via ("Entregador: Carlos"). */
function linhaDoEntregador(entregador: string, nome: string | null): string {
  if (entregador === 'sem') return 'Entregador: sem entregador';
  if (entregador === 'canal') return 'Entregador: do iFood ou da 99';
  return `Entregador: ${textoNaVia(nome) || '—'}`;
}

/**
 * "IMPRIMIR A LISTA" (AE-15): todos os pedidos do filtro (não só os da tela), do mais antigo ao mais novo, a soma por forma, os
 * cancelados e, com um entregador escolhido, o que ele tem em aberto com a loja. O nome da loja sai no alto pela impressão do
 * caixa (`imprimirTextoNoCaixa`); o texto que vem de fora (o nome do entregador, de quem imprime) passa pelo `textoNaVia`.
 * `comValores` = "Ver valores em R$" de quem imprime (V48 c): sem ela, a mesma lista com as formas, as situações e as
 * quantidades, e nenhum valor — nem do pedido, nem da soma, nem do "em aberto". Obrigatório: quem chama decide às claras.
 */
export function linhasDaLista(o: {
  periodo: PeriodoDoRelatorio;
  filtros: FiltrosDoRelatorio;
  nomeDoEntregador: string | null;
  pedidos: PedidoDoRelatorio[];
  soma: SomaDoRelatorio;
  cancelados: number;
  emAberto: { comandas: number; apresentar: number } | null;
  impressoPor: string | null;
  agora: Date;
  comValores: boolean;
}): string[] {
  const comValores = o.comValores === true;
  const l: string[] = ['@CB PEDIDOS DE ENTREGA', linhaDoPeriodo(o.periodo, o.agora)];
  if (o.filtros.entregador) l.push(linhaDoEntregador(o.filtros.entregador, o.nomeDoEntregador));
  if (o.filtros.forma) l.push(`Forma: ${ROTULO_DO_RELATORIO[o.filtros.forma]}`);
  if (o.filtros.situacao) l.push(`Situação: ${ROTULO_DA_SITUACAO[o.filtros.situacao]}`);
  if (o.filtros.busca) l.push(`Busca: ${textoNaVia(o.filtros.busca)}`);
  if (!comValores) l.push('Sem os valores em R$.');
  l.push(TRACO);
  if (!o.pedidos.length) l.push('Nenhum pedido neste filtro.');
  const recuo = '     ';
  for (const p of [...o.pedidos].reverse()) {
    const hora = p.criadoEm ? horaNoFuso(new Date(p.criadoEm)) : '--:--';
    const partes = o.filtros.forma ? p.partes.filter((x) => x.grupo === o.filtros.forma) : p.partes;
    const valor = o.filtros.forma ? reais(partes.reduce((s, x) => s + cent(x.valor), 0)) : p.total;
    const forma = partes.length === 1 ? NA_LINHA[partes[0].grupo] : partes.length ? 'Dividido' : p.semCusto ? 'Sem custo' : '—';
    const situacao = SITUACAO_NA_LINHA[p.situacao].padEnd(4);
    l.push(linhaComValor(`#${p.numero ?? '—'} ${hora} ${forma}`, comValores ? `${valorNaVia(valor)} ${situacao}` : situacao));
    if (partes.length > 1)
      for (const x of partes) {
        l.push(comValores ? `${recuo}${NA_LINHA[x.grupo]} ${valorNaVia(x.valor)}` : `${recuo}${NA_LINHA[x.grupo]}`);
        if (comValores && x.trocoPara != null) l.push(`${recuo}  troco para ${valorNaVia(x.trocoPara)}`);
      }
    else if (comValores && partes[0]?.trocoPara != null) l.push(`${recuo}troco para ${valorNaVia(partes[0].trocoPara)}`);
  }
  l.push(TRACO);
  const nPedidos = (n: number) => `${n} ${n === 1 ? 'pedido' : 'pedidos'}`;
  // Com uma forma escolhida, a soma é só dela: o TOTAL basta (o protótipo).
  if (!o.filtros.forma)
    for (const f of o.soma.formas)
      l.push(comValores ? linhaComValor(`${NA_SOMA[f.grupo]} (${f.pedidos})`, valorNaVia(f.valor)) : linhaComValor(NA_SOMA[f.grupo], nPedidos(f.pedidos)));
  l.push(comValores ? linhaComValor(`TOTAL ${nPedidos(o.soma.total.pedidos)}`, valorNaVia(o.soma.total.valor)) : `TOTAL ${nPedidos(o.soma.total.pedidos)}`);
  if (o.cancelados > 0) l.push(`Cancelados: ${o.cancelados}`);
  if (o.emAberto) {
    const n = o.emAberto.comandas;
    if (comValores) {
      l.push(`Em aberto: ${n} · ${valorNaVia(o.emAberto.apresentar)}`);
      if (n > 0) l.push('  (com o troco)');
    } else l.push(`Em aberto: ${n} ${n === 1 ? 'comanda' : 'comandas'}`);
  }
  l.push(TRACO);
  l.push(`Impresso por ${textoNaVia(o.impressoPor) || '—'} · ${horaNoFuso(o.agora)}`);
  return l;
}

// ── O acerto impresso (A3, AE-12): quem recebeu, a hora, as comandas, a soma por forma e a linha da assinatura ───────────────

/** Uma comanda recebida como a auditoria do acerto guarda (`recebeu_do_entregador`): o pedido e as formas. */
export interface RecebidaNoAcerto {
  pedidoId: string;
  numero: number | null;
  partes: Pick<ParteDaComanda, 'grupo' | 'valor' | 'troco' | 'bandeira'>[];
}

/** O que ficou de fora do acerto, com a situação do recebimento (`ResultadoDoRecebimento.situacao`). */
export interface ForaDoAcerto {
  pedidoId: string;
  numero: number | null;
  situacao: string;
}

const FORA_NA_VIA: Record<string, string> = {
  mudou: 'mudou: fica no débito',
  conferir: 'a conferir',
  ja_recebida: 'já tinha sido recebida',
  ja_paga: 'já estava pago',
  cancelado: 'cancelado',
  codigo_invalido: 'o código não conferiu',
  nao_achado: 'não encontrado',
  erro: 'não foi recebida',
};

/** A comanda recebida de volta no formato da soma do acerto (a apresentar = a venda mais o troco). */
export function comandaDaRecebida(r: RecebidaNoAcerto) {
  const partes: ParteDaComanda[] = (r.partes ?? []).map((x) => {
    const grupo = (x.grupo in ROTULO_DO_GRUPO ? x.grupo : 'outro') as GrupoDaForma;
    return {
      grupo,
      rotulo: ROTULO_DO_GRUPO[grupo],
      valor: reais(cent(x.valor)),
      troco: reais(cent(x.troco)),
      trocoPara: null,
      apresentar: reais(cent(x.valor) + cent(x.troco)),
      bandeira: x.bandeira ?? null,
    };
  });
  const venda = partes.reduce((s, x) => s + cent(x.valor), 0);
  const troco = partes.reduce((s, x) => s + cent(x.troco), 0);
  return { pedidoId: String(r.pedidoId), numero: r.numero, partes, aReceber: reais(venda), troco: reais(troco), apresentar: reais(venda + troco) };
}

/** O acerto impresso, a partir do que a auditoria guardou no recebimento (a mesma folha na reimpressão). */
export function linhasDoAcerto(o: {
  entregadorNome: string | null;
  recebidoPor: string | null;
  recebidoEm: Date;
  recebidas: RecebidaNoAcerto[];
  fora: ForaDoAcerto[];
  emAbertoDepois: { comandas: number; apresentar: number } | null;
  impressoPor: string | null;
  agora: Date;
}): string[] {
  const nome = textoNaVia(o.entregadorNome) || 'Entregador';
  const comandas = o.recebidas.map(comandaDaRecebida);
  const soma = somarComandas(comandas);
  const l: string[] = [
    '@CB ACERTO DO ENTREGADOR',
    `@B ${nome}`,
    `${diaMes(dataNoFuso(o.recebidoEm))} · ${horaNoFuso(o.recebidoEm)} · recebido por ${textoNaVia(o.recebidoPor) || '—'}`,
    TRACO,
  ];
  const recuo = '     ';
  for (const c of comandas) {
    const forma =
      c.partes.length === 1
        ? `${ROTULO_DO_GRUPO[c.partes[0].grupo]}${c.partes[0].bandeira ? ` ${textoNaVia(c.partes[0].bandeira)}` : ''}`
        : 'Dividido';
    l.push(linhaComValor(`#${c.numero ?? '—'} ${forma}`, valorNaVia(c.apresentar)));
    if (c.partes.length > 1)
      for (const x of c.partes)
        l.push(`${recuo}${ROTULO_DO_GRUPO[x.grupo]} ${valorNaVia(x.apresentar)}${x.troco > 0 ? ` (troco ${valorNaVia(x.troco)})` : ''}`);
    else if (c.troco > 0) l.push(`${recuo}venda ${valorNaVia(c.aReceber)} + troco ${valorNaVia(c.troco)}`);
  }
  l.push(TRACO);
  for (const f of soma.formas) {
    l.push(linhaComValor(`${f.rotulo === 'Pix na maquininha' ? 'Pix maquininha' : f.rotulo} (${f.comandas})`, valorNaVia(f.apresentar)));
    if (f.troco > 0) l.push(`  vendas ${valorNaVia(f.vendas)} + troco ${valorNaVia(f.troco)}`);
  }
  l.push(linhaComValor(`TOTAL ${soma.total.comandas} ${soma.total.comandas === 1 ? 'comanda' : 'comandas'}`, valorNaVia(soma.total.apresentar)));
  l.push(`No caixa: ${valorNaVia(soma.total.vendas)} em vendas`);
  if (soma.total.troco > 0) l.push(`Troco que volta: ${valorNaVia(soma.total.troco)}`);
  if (o.fora.length) {
    l.push(TRACO, 'Ficaram de fora:');
    for (const f of o.fora) l.push(`#${f.numero ?? '—'} ${FORA_NA_VIA[f.situacao] ?? 'não foi recebida'}`);
  }
  if (o.emAbertoDepois) {
    l.push(TRACO);
    l.push(
      o.emAbertoDepois.comandas > 0
        ? `Em aberto com a loja: ${o.emAbertoDepois.comandas} · ${valorNaVia(o.emAbertoDepois.apresentar)}`
        : 'Nada em aberto com a loja.',
    );
  }
  l.push(TRACO, '', '', '', '_'.repeat(COLUNAS_DA_VIA), `Assinatura: ${nome}`, TRACO);
  l.push(`Impresso por ${textoNaVia(o.impressoPor) || '—'} · ${horaNoFuso(o.agora)}`);
  return l;
}
