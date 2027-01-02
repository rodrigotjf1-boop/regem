// O ACERTO DO ENTREGADOR, O "QUEM LEVA?" E OS PEDIDOS DO DIA E DO TURNO na tela (frente 2 — `mockups/regem-acerto-entregador.html`,
// aprovado pelo dono em 07/12/2026, AE-1 a AE-15). Os tipos das respostas do servidor e as frases que as telas escrevem com elas.
// Nenhuma conta de dinheiro mora aqui: o servidor manda cada número pronto (a MESMA comanda do acerto, do cartão do KDS e do
// relatório — V74); a tela só escreve. A hora sai sempre no fuso da loja (`dataHoraNaLoja`, V46).

import { dataHoraNaLoja, hojeNaLoja } from './hoje-na-loja';

// ── Os tipos que o servidor devolve ────────────────────────────────────────────────────────────────────────────────────────

/** Os grupos da soma do acerto (AE-3). */
export type GrupoDaForma = 'dinheiro' | 'credito' | 'debito' | 'cartao' | 'vr' | 'va' | 'pix' | 'outro';
/** Os grupos do relatório: os do acerto com os dois vales juntos e o pago antes da entrega. */
export type GrupoDoRelatorio = 'dinheiro' | 'credito' | 'debito' | 'cartao' | 'vale' | 'pix' | 'online' | 'outro';
export type SituacaoDoRelatorio = 'na_loja' | 'em_rota' | 'entregue' | 'finalizado' | 'cancelado';

/** Um entregador no "Quem leva?": o que está em rota com ele agora e a saída mais antiga. */
export interface EntregadorParaDespacho {
  id: string;
  nome: string;
  emRota: number;
  saiuEm: string | null;
  /** O vínculo do cadastro (ausente = servidor de antes da frente 5 da contratação). Ao MEI o pedido é oferecido, não mandado. */
  vinculo?: string | null;
  /** Só do MEI: está disponível para pedido oferecido (nulo = não deu para ler). */
  disponivel?: boolean | null;
  /** A situação da pasta do motofrete (nulo = não deu para ler). */
  pasta?: string | null;
}

/** Uma forma do pedido no "Quem leva?" do Painel: a venda nela e, no dinheiro, a nota do cliente e o troco a levar. */
export interface ParteNoDespacho {
  grupo: GrupoDaForma;
  rotulo: string;
  valor: number;
  troco: number;
  trocoPara: number | null;
}

/** O que um pedido a despachar tem a receber na porta (`GET /delivery/despacho/a-receber`). */
export interface AReceberDoPedido {
  pedidoId: string;
  numero: number | null;
  displayId: string | null;
  status: string;
  pago: boolean;
  /** O pedido só sai com um entregador escolhido (a régua do servidor, AE-8). */
  pedeQuemLeva: boolean;
  aReceber: number;
  troco: number;
  partes: ParteNoDespacho[];
  /** Saiu de graça (o prêmio do plano, o cupom ou o cashback cobriu tudo): "sem custo", nunca "pago online" (25/12/2026). */
  semCusto?: boolean;
}

export interface ResultadoDoDespacho {
  id: string;
  ok: boolean;
  jaFeito?: boolean;
  code?: string | null;
  erro?: string;
}

export interface RespostaDoDespachoDeVarios {
  despachados: number;
  resultados: ResultadoDoDespacho[];
}

export interface ParteDaComanda {
  grupo: GrupoDaForma;
  rotulo: string;
  valor: number;
  troco: number;
  trocoPara: number | null;
  apresentar: number;
  bandeira: string | null;
}

/** Uma comanda do acerto: o pedido a receber que saiu com o entregador e ainda não foi recebido. */
export interface ComandaDoAcerto {
  pedidoId: string;
  numero: number | null;
  displayId: string | null;
  cliente: string | null;
  bairro: string | null;
  canal: string | null;
  status: string;
  despachadoEm: string | null;
  entregueEm: string | null;
  entregadorId: string | null;
  entregadorNome: string | null;
  partes: ParteDaComanda[];
  aReceber: number;
  troco: number;
  apresentar: number;
  pedeCodigo: boolean;
  codigoDoCanal: string | null;
  aConferir: 'a_combinar' | 'valor_diferente' | null;
  versao: string;
}

export interface SomaDaForma {
  grupo: GrupoDaForma;
  rotulo: string;
  comandas: number;
  vendas: number;
  troco: number;
  apresentar: number;
  bandeiras: { bandeira: string; apresentar: number }[];
}

export interface SomaDoAcerto {
  formas: SomaDaForma[];
  total: { comandas: number; vendas: number; troco: number; apresentar: number };
}

export interface EmAbertoDoEntregador {
  id: string;
  nome: string | null;
  comandas: number;
  apresentar: number;
  vendas: number;
  troco: number;
  aConferir: number;
}

/** `GET /delivery/acerto/resumo`: o que cada entregador tem em aberto com a loja. */
export interface ResumoDoAcerto {
  entregadores: EmAbertoDoEntregador[];
  semEntregador: { comandas: number; apresentar: number };
  total: { comandas: number; apresentar: number; vendas: number; troco: number };
  incompleto: boolean;
}

/** `GET /delivery/acerto/entregador/:id`: a gaveta do acerto de um entregador. */
export interface AcertoDoEntregador {
  entregador: { id: string; nome: string | null };
  comandas: ComandaDoAcerto[];
  soma: SomaDoAcerto;
  semEntregador: ComandaDoAcerto[];
  pagosComEle: {
    pedidoId: string;
    numero: number | null;
    status: string;
    entregueEm: string | null;
    finalizaSozinhoEm: string | null;
    /** Não foi pago: saiu de graça. */
    semCusto?: boolean;
  }[];
  entregadores: { id: string; nome: string | null; comandas: number; apresentar: number }[];
  caixaAberto: boolean;
  incompleto: boolean;
}

export type SituacaoDoRecebimento =
  | 'recebida'
  | 'ja_recebida'
  | 'mudou'
  | 'conferir'
  | 'cancelado'
  | 'ja_paga'
  | 'nao_achado'
  | 'codigo_invalido'
  | 'erro';

export interface ResultadoDoRecebimento {
  pedidoId: string;
  numero: number | null;
  situacao: SituacaoDoRecebimento;
  motivo: string | null;
  quando: string | null;
}

/** `POST /delivery/acerto/receber`: o que foi feito com cada comanda (V150). */
export interface RespostaDoRecebimento {
  lote: string | null;
  recebidoEm: string;
  recebidoPor: string | null;
  entregador: { id: string; nome: string | null };
  recebidas: number;
  resultados: ResultadoDoRecebimento[];
  soma: SomaDoAcerto;
  emAberto: { comandas: number; apresentar: number };
}

/** Uma forma do pedido. Sem "Ver valores em R$", o servidor manda o valor e o "troco para" nulos (V48 c). */
export interface ParteDoPedido {
  grupo: GrupoDoRelatorio;
  rotulo: string;
  valor: number | null;
  trocoPara: number | null;
  bandeira: string | null;
}

/** Um pedido como o relatório mostra (sem "Ver valores em R$", o `total` e o valor das formas vêm nulos). */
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
  /** Saiu de graça: não tem forma de pagamento, e a coluna diz "Sem custo". */
  semCusto?: boolean;
  entregadorId: string | null;
  entregadorNome: string | null;
  entregaDoCanal: string | null;
  semEntregador: boolean;
  partes: ParteDoPedido[];
  total: number | null;
  detalheOnline: string | null;
  recebidoEm: string | null;
  finalizaSozinhoEm: string | null;
  finalizouSozinho: boolean;
  /** A venda do pedido, e o que volta ao cliente pelo Pix se ela for cancelada (Delivery › Cupons, 02/01/2027). */
  comandaId?: string | null;
  pagoNoPix?: boolean;
  voltaNoPix?: number | null;
  canceladoEm?: string | null;
  motivoCancelamento?: string | null;
}

export interface TurnoDeEntrega {
  id: string;
  numero: number | null;
  abertaEm: string;
  fechadaEm: string | null;
  abertaPor: string | null;
}

export interface PeriodoDoRelatorio {
  tipo: 'hoje' | 'dia' | 'turno';
  dia: string;
  inicio: string | null;
  fim: string | null;
  turno: TurnoDeEntrega | null;
}

/** A soma por forma (sem "Ver valores em R$", só os pedidos: o valor vem nulo). */
export interface SomaDoRelatorio {
  formas: { grupo: GrupoDoRelatorio; rotulo: string; pedidos: number; valor: number | null }[];
  total: { pedidos: number; valor: number | null };
}

export type ContagemDoRelatorio = Record<'todos' | SituacaoDoRelatorio, number>;

/** `GET /delivery/relatorio/pedidos`. `verFinanceiro`: o servidor disse se mandou os valores em R$ (V48 c). */
export interface RelatorioDePedidos {
  periodo: PeriodoDoRelatorio;
  turnos: TurnoDeEntrega[];
  entregadores: { id: string; nome: string | null }[];
  contagem: ContagemDoRelatorio;
  soma: SomaDoRelatorio;
  total: number;
  pedidos: PedidoDoRelatorio[];
  emAberto: { comandas: number; apresentar: number | null } | null;
  verFinanceiro?: boolean;
}

/** O período e os filtros do relatório, como a porta do servidor aceita (`acerto-entregador.porta.ts`). */
export interface ConsultaDoRelatorio {
  periodo: 'hoje' | 'dia' | 'turno';
  dia?: string | null;
  turnoId?: string | null;
  forma?: GrupoDoRelatorio | null;
  entregador?: string | null;
  busca?: string | null;
  situacao?: SituacaoDoRelatorio | null;
}

/**
 * A consulta como a porta aceita: só os campos com valor (o vazio não vai — a porta recusa o que não espera), o dia só com
 * "outro dia" e o turno só com "turno". O `limite` vai só na lista (a impressão sai inteira).
 */
export function camposDaConsulta(q: ConsultaDoRelatorio): Record<string, string> {
  const c: Record<string, string> = { periodo: q.periodo };
  if (q.periodo === 'dia' && q.dia) c.dia = q.dia;
  if (q.periodo === 'turno' && q.turnoId) c.turnoId = q.turnoId;
  if (q.forma) c.forma = q.forma;
  if (q.entregador) c.entregador = q.entregador;
  const busca = String(q.busca ?? '').trim().slice(0, 80);
  if (busca) c.busca = busca;
  if (q.situacao) c.situacao = q.situacao;
  return c;
}

// ── As frases ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** "R$ 55,00" (o espaço que não quebra a linha vira o comum, como no servidor). */
export const brl = (v: number) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\s/g, ' ');

const horaNaLoja = (instante: string | null | undefined) => dataHoraNaLoja(instante, { hour: '2-digit', minute: '2-digit' });

/** "na loja" · "em rota com 2 pedidos (saiu 18:30)". */
export function fraseDoEntregador(e: Pick<EntregadorParaDespacho, 'emRota' | 'saiuEm'>): string {
  if (!e.emRota) return 'na loja';
  const n = e.emRota === 1 ? '1 pedido' : `${e.emRota} pedidos`;
  return e.saiuEm ? `em rota com ${n} (saiu ${horaNaLoja(e.saiuEm)})` : `em rota com ${n}`;
}

/** A forma escrita numa frase de valor: "R$ 55,00 em dinheiro", "R$ 74,00 no crédito". */
const NA_FRASE: Record<GrupoDaForma, string> = {
  dinheiro: 'em dinheiro',
  credito: 'no crédito',
  debito: 'no débito',
  cartao: 'no cartão',
  vr: 'no vale-refeição',
  va: 'no vale-alimentação',
  pix: 'no Pix da maquininha',
  outro: 'a combinar',
};

/** As formas que passam na maquininha: o entregador leva a maquininha. */
const NA_MAQUININHA: GrupoDaForma[] = ['credito', 'debito', 'cartao', 'vr', 'va', 'pix'];

/** "R$ 55,00 em dinheiro · troco para R$ 100,00" · "R$ 30,00 em dinheiro (troco para R$ 50,00) + R$ 58,50 no crédito". */
export function fraseDasPartes(partes: ParteNoDespacho[]): string {
  if (partes.length === 1) {
    const x = partes[0];
    const nota = x.grupo === 'dinheiro' && x.trocoPara != null && x.troco > 0 ? ` · troco para ${brl(x.trocoPara)}` : '';
    // "no Pix da maquininha" já diz a maquininha.
    const maq = NA_MAQUININHA.includes(x.grupo) && x.grupo !== 'pix' ? ' (maquininha)' : '';
    return `${brl(x.valor)} ${NA_FRASE[x.grupo]}${maq}${nota}`;
  }
  return partes
    .map((x) => {
      const nota = x.grupo === 'dinheiro' && x.trocoPara != null && x.troco > 0 ? ` (troco para ${brl(x.trocoPara)})` : '';
      return `${brl(x.valor)} ${NA_FRASE[x.grupo]}${nota}`;
    })
    .join(' + ');
}

/** O pedido não tem nada a receber na porta (pago antes, saiu de graça, ou a parte paga no canal cobre o total). */
export const nadaAReceber = (a: Pick<AReceberDoPedido, 'pago' | 'aReceber'>) => a.pago || a.aReceber <= 0;

/** A linha do diálogo de um pedido: "A receber na porta: R$ 55,00 em dinheiro · troco para R$ 100,00 · levar troco: R$ 45,00". */
export function fraseDoAReceber(a: AReceberDoPedido): string {
  if (nadaAReceber(a)) return `${a.semCusto ? 'Sem custo' : 'Pago online'}: nada a receber na porta.`;
  const troco = a.troco > 0 ? ` · levar troco: ${brl(a.troco)}` : '';
  return `A receber na porta: ${fraseDasPartes(a.partes)}${troco}`;
}

/** A linha de cada pedido no despacho de vários: "a receber R$ 55,00 em dinheiro · levar troco R$ 45,00" · "pago online" · "sem custo". */
export function fraseCurtaDoAReceber(a: AReceberDoPedido): string {
  if (nadaAReceber(a)) return a.semCusto ? 'sem custo' : 'pago online';
  const troco = a.troco > 0 ? ` · levar troco ${brl(a.troco)}` : '';
  return `a receber ${fraseDasPartes(a.partes)}${troco}`;
}

/** "Carlos leva: R$ 45,00 de troco e a maquininha." — o que separar antes da saída (nada = `null`). */
export function oQueLevar(aReceberes: AReceberDoPedido[], nome: string): string | null {
  const troco = aReceberes.reduce((s, a) => s + Math.round((Number(a.troco) || 0) * 100), 0) / 100;
  const maquininha = aReceberes.some((a) => !nadaAReceber(a) && a.partes.some((x) => NA_MAQUININHA.includes(x.grupo)));
  const coisas = [troco > 0 ? `${brl(troco)} de troco` : null, maquininha ? 'a maquininha' : null].filter(Boolean);
  if (!coisas.length) return null;
  return `${nome} leva: ${coisas.join(' e ')}.`;
}

/** O pedido de entrega da loja no cartão do KDS de despacho (o campo `entrega` da fila — AE-8). */
export interface EntregaNoCartao {
  status: string;
  /** O entregador leu o QR do cupom antes do despacho (a reserva da fila): o "Entregue ao entregador" não pergunta. Ausente = o
   *  servidor de antes (pergunta, como antes desta mudança). */
  jaTemQuemLeva?: boolean;
  pedeQuemLeva: boolean;
  aReceber: number;
  troco: number;
  formas: string[];
  /** Saiu de graça: o cartão diz "Sem custo". */
  semCusto?: boolean;
}

/** A linha do cartão: "A receber: R$ 55,00 · dinheiro · levar troco R$ 45,00" · "Pago online: nada a receber na porta." */
export function aReceberNoCartao(e: Pick<EntregaNoCartao, 'aReceber' | 'troco' | 'formas' | 'semCusto'>): string {
  if (!(Number(e.aReceber) > 0)) return `${e.semCusto ? 'Sem custo' : 'Pago online'}: nada a receber na porta.`;
  const formas = e.formas.length ? ` · ${e.formas.map((f) => f.toLowerCase()).join(' + ')}` : '';
  const troco = e.troco > 0 ? ` · levar troco ${brl(e.troco)}` : '';
  return `A receber: ${brl(e.aReceber)}${formas}${troco}`;
}

/**
 * O "Entregue ao entregador" pergunta quem leva: o pedido de entrega da loja que ainda não saiu e que nenhum entregador pegou pelo
 * QR — nem despachando (fora da fila), nem reservando (o 1º da fila). "Se o entregador ler o QR antes do despacho, ele leva sem o
 * diálogo" (AE-8): os cartões saem e o pedido segue com quem leu.
 */
export const kdsPerguntaQuemLeva = (p: { entrega?: EntregaNoCartao | null } | null | undefined) =>
  !!p?.entrega && p.entrega.status !== 'despachado' && !p.entrega.jaTemQuemLeva;

/**
 * O pedido do Painel que já tem quem leva: o entregador leu o QR do cupom antes do despacho (a reserva da fila — só ela grava o
 * entregador num pedido que ainda não saiu). O "Despachar" não abre o "Quem leva?": o pedido sai com quem o reservou. A MESMA régua
 * do servidor (`exigirQuemLeva`: o pedido com entregador não pede a escolha — V74).
 */
export const jaTemQuemLeva = (p: { entregadorId?: string | null } | null | undefined) => !!p?.entregadorId;

/** O botão do entregador no KDS: "na loja" · "em rota com 2". */
export const entregadorNoKds = (e: Pick<EntregadorParaDespacho, 'emRota'>) => (e.emRota ? `em rota com ${e.emRota}` : 'na loja');

/** "#284" — o número do pedido na tela (o do canal quando o do Regem falta). */
export function numeroDoPedido(p: { numero?: number | null; displayId?: string | null }): string {
  if (p.numero != null) return `#${p.numero}`;
  const d = String(p.displayId ?? '').trim();
  return d ? (d.startsWith('#') ? d : `#${d}`) : '#—';
}

// ── O relatório ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const ICONE: Record<GrupoDoRelatorio, string> = {
  dinheiro: '💵',
  credito: '💳',
  debito: '💳',
  cartao: '💳',
  vale: '🎫',
  pix: '⚡',
  online: '🧾',
  outro: '',
};

/** A forma no filtro e na soma, com o ícone ("💵 Dinheiro"). */
export const formaComIcone = (g: GrupoDoRelatorio, rotulo: string) => `${ICONE[g] ? `${ICONE[g]} ` : ''}${rotulo}`;

/** As formas do filtro, na ordem da soma (o rótulo é o do servidor). */
export const FORMAS_DO_FILTRO: { grupo: GrupoDoRelatorio; rotulo: string }[] = [
  { grupo: 'dinheiro', rotulo: 'Dinheiro' },
  { grupo: 'credito', rotulo: 'Crédito' },
  { grupo: 'debito', rotulo: 'Débito' },
  { grupo: 'cartao', rotulo: 'Cartão' },
  { grupo: 'vale', rotulo: 'Vale' },
  { grupo: 'pix', rotulo: 'Pix na maquininha' },
  { grupo: 'online', rotulo: 'Pago online' },
  { grupo: 'outro', rotulo: 'A combinar' },
];

export const SITUACOES: { valor: 'todos' | SituacaoDoRelatorio; rotulo: string }[] = [
  { valor: 'todos', rotulo: 'Todos' },
  { valor: 'na_loja', rotulo: 'Na loja' },
  { valor: 'em_rota', rotulo: 'Em rota' },
  { valor: 'entregue', rotulo: 'Entregues' },
  { valor: 'finalizado', rotulo: 'Finalizados' },
  { valor: 'cancelado', rotulo: 'Cancelados' },
];

/**
 * O pagamento na linha: "💵 Dinheiro · troco para R$ 60,00", "🧾 Pago online · Pix no cardápio", "Dividido: …". `comValores`:
 * "Ver valores em R$" (a permissão E o que o servidor disse — V48 c); sem ela, as formas sem nenhum valor ("Dividido: 💵 em
 * dinheiro + 💳 no crédito"). O valor que vem nulo também não aparece: nunca "R$ 0,00" no lugar do que o servidor ocultou.
 * O pedido que saiu de graça não tem forma nenhuma: "Sem custo" (25/12/2026).
 */
export function pagamentoNaLinha(p: Pick<PedidoDoRelatorio, 'partes' | 'detalheOnline' | 'semCusto'>, comValores = true): string {
  if (!p.partes.length) return p.semCusto ? 'Sem custo' : '—';
  const emReais = (v: number | null) => (comValores && v != null ? brl(v) : null);
  if (p.partes.length === 1) {
    const x = p.partes[0];
    const troco = x.grupo === 'dinheiro' ? emReais(x.trocoPara) : null;
    const extra = x.grupo === 'online' ? p.detalheOnline : x.grupo === 'dinheiro' ? (troco ? `troco para ${troco}` : null) : x.bandeira;
    return `${formaComIcone(x.grupo, x.rotulo)}${extra ? ` · ${extra}` : ''}`;
  }
  const partes = p.partes.map((x) => {
    const icone = ICONE[x.grupo] ? `${ICONE[x.grupo]} ` : '';
    // "no Pix na maquininha": o Pix é nome próprio, fica com a maiúscula; as outras formas vão em minúscula ("no crédito").
    const nome = x.grupo === 'pix' ? x.rotulo : x.rotulo.toLowerCase();
    const como = x.grupo === 'online' ? 'pago online' : x.grupo === 'outro' ? 'a combinar' : `${x.grupo === 'dinheiro' ? 'em' : 'no'} ${nome}`;
    const troco = x.grupo === 'dinheiro' ? emReais(x.trocoPara) : null;
    const valor = emReais(x.valor);
    return `${icone}${valor ? `${valor} ` : ''}${como}${troco ? ` (troco para ${troco})` : ''}`;
  });
  return `Dividido: ${partes.join(' + ')}`;
}

const NOME_DO_CANAL: Record<string, string> = { ifood: 'iFood', '99food': '99' };

/** O entregador na linha: o nome, "Entregador do iFood", "sem entregador" (saiu sem ninguém marcado) ou "—" (ainda na loja). */
export function entregadorNaLinha(p: Pick<PedidoDoRelatorio, 'entregaDoCanal' | 'semEntregador' | 'entregadorNome' | 'entregadorId'>): {
  texto: string;
  alerta: boolean;
} {
  if (p.entregaDoCanal) return { texto: `Entregador ${p.entregaDoCanal === '99' ? 'da 99' : `do ${p.entregaDoCanal}`}`, alerta: false };
  if (p.semEntregador) return { texto: 'sem entregador', alerta: true };
  if (p.entregadorId) return { texto: p.entregadorNome || 'Entregador', alerta: false };
  return { texto: '—', alerta: false };
}

/** O bairro e, no pedido de canal, de onde veio ("Vila Nova · iFood (entrega da loja)"). */
export function origemNaLinha(p: Pick<PedidoDoRelatorio, 'bairro' | 'canal' | 'entregaDoCanal'>): string {
  const canal = NOME_DO_CANAL[String(p.canal ?? '')];
  const de = canal ? (p.entregaDoCanal ? canal : `${canal} (entrega da loja)`) : null;
  return [p.bairro, de].filter(Boolean).join(' · ');
}

const ETAPA_NA_LOJA: Record<string, string> = { novo: 'em análise', confirmado: 'em produção', pronto: 'pronto' };

/** Os mesmos nomes dos tons do `Selo` das listas (`components/ui/lista.tsx`). */
export type TomDaSituacao = 'neutro' | 'info' | 'aviso' | 'ok' | 'critico';

/** A situação na linha: "Na loja · pronto", "Entregue · finaliza sozinho às 22:14", "Finalizado · recebido 21:10"… */
export function situacaoNaLinha(p: Pick<PedidoDoRelatorio, 'situacao' | 'status' | 'recebidoEm' | 'finalizaSozinhoEm' | 'finalizouSozinho' | 'canceladoEm'>): {
  texto: string;
  tom: TomDaSituacao;
} {
  switch (p.situacao) {
    case 'na_loja': {
      const etapa = ETAPA_NA_LOJA[p.status];
      return { texto: etapa ? `Na loja · ${etapa}` : 'Na loja', tom: 'neutro' };
    }
    case 'em_rota':
      return { texto: 'Em rota', tom: 'aviso' };
    case 'entregue':
      // O servidor só manda a hora no que finaliza sozinho: o pago e o que saiu de graça.
      return p.finalizaSozinhoEm
        ? { texto: `Entregue · finaliza sozinho às ${horaNaLoja(p.finalizaSozinhoEm)}`, tom: 'info' }
        : { texto: 'Entregue · a conferir', tom: 'aviso' };
    case 'finalizado':
      if (p.recebidoEm) return { texto: `Finalizado · recebido ${horaNaLoja(p.recebidoEm)}`, tom: 'ok' };
      if (p.finalizouSozinho) return { texto: 'Finalizado sozinho · 30 min depois de entregue', tom: 'ok' };
      return { texto: 'Finalizado', tom: 'ok' };
    case 'cancelado':
      return { texto: p.canceladoEm ? `Cancelado · ${horaNaLoja(p.canceladoEm)}` : 'Cancelado', tom: 'critico' };
  }
}

/** O pedido ainda tem a via do delivery para reimprimir (aceito e não cancelado). */
export const podeReimprimir = (p: Pick<PedidoDoRelatorio, 'status' | 'situacao'>) => p.situacao !== 'cancelado' && p.status !== 'novo';

const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const diaMes = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
const diaDaSemana = (dia: string) => DIAS[new Date(`${dia}T12:00:00Z`).getUTCDay()] ?? '';
const comMaiuscula = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const numeroDoTurno = (t: Pick<TurnoDeEntrega, 'numero'>) => (t.numero != null ? ` ${String(t.numero).padStart(2, '0')}` : '');

/** O dia do instante no fuso da loja (AAAA-MM-DD). */
const diaNaLoja = (instante: string) => hojeNaLoja(new Date(instante));

/** A opção do seletor do turno: "Turno 03 · hoje, aberto às 18:02 (agora)" · "Turno 02 · hoje, 11:04 às 17:56" · "Turno 03 · 06/12, 18:00 às 23:48". */
export function opcaoDoTurno(t: TurnoDeEntrega, hoje: string): string {
  const dia = diaNaLoja(t.abertaEm);
  const quando = dia === hoje ? 'hoje' : diaMes(dia);
  const horas = t.fechadaEm ? `${horaNaLoja(t.abertaEm)} às ${horaNaLoja(t.fechadaEm)}` : `aberto às ${horaNaLoja(t.abertaEm)} (agora)`;
  return `Turno${numeroDoTurno(t)} · ${quando}, ${horas}`;
}

/** A linha do período sob o seletor (a "migalha" do protótipo). */
export function linhaDoPeriodo(per: PeriodoDoRelatorio, hoje: string): string {
  if (per.tipo === 'hoje') return `Hoje, ${diaDaSemana(per.dia)} ${diaMes(per.dia)} · os pedidos de entrega feitos desde 00:00`;
  if (per.tipo === 'dia') {
    const dia = per.dia === hoje ? 'Hoje' : comMaiuscula(diaDaSemana(per.dia));
    return `${dia}, ${diaMes(per.dia)} · os pedidos de entrega do dia inteiro`;
  }
  const t = per.turno;
  if (!t) return 'Turno do caixa de entregas';
  const por = t.abertaPor ? ` por ${t.abertaPor}` : '';
  const ate = t.fechadaEm ? `de ${horaNaLoja(t.abertaEm)} às ${horaNaLoja(t.fechadaEm)}` : `de ${horaNaLoja(t.abertaEm)} até agora`;
  return `Turno${numeroDoTurno(t)} do caixa de entregas · aberto às ${horaNaLoja(t.abertaEm)}${por} · os pedidos feitos ${ate}`;
}

/** A hora de um pedido na linha ("21:52"). */
export const horaDoPedido = (p: Pick<PedidoDoRelatorio, 'criadoEm'>) => horaNaLoja(p.criadoEm);

// ── A gaveta do acerto ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** O motivo da comanda que ficou de fora, como a tela diz (o servidor manda a frase; o rótulo curto da situação vai antes). */
export const ROTULO_DO_RESULTADO: Record<SituacaoDoRecebimento, string> = {
  recebida: 'Recebida',
  ja_recebida: 'Já tinha sido recebida',
  mudou: 'Mudou: fica no débito',
  conferir: 'A conferir',
  cancelado: 'Cancelado',
  ja_paga: 'Já estava pago',
  nao_achado: 'Não encontrado',
  codigo_invalido: 'O código não conferiu',
  erro: 'Não foi recebida',
};

/** "Dinheiro R$ 55,00 + troco R$ 45,00" — o que ele apresenta numa comanda (a venda e o troco que a loja deu). */
export function fraseDaComanda(c: Pick<ComandaDoAcerto, 'partes'>): string {
  return c.partes
    .map((x) => `${x.rotulo}${x.bandeira ? ` ${x.bandeira}` : ''} ${brl(x.valor)}${x.troco > 0 ? ` + troco ${brl(x.troco)}` : ''}`)
    .join(' · ');
}

/** "a forma é a combinar" · "a soma das formas não fecha com o pedido" — por que a comanda vai pelo Finalizar. */
export const MOTIVO_DE_CONFERIR: Record<'a_combinar' | 'valor_diferente', string> = {
  a_combinar: 'a forma de pagamento é "a combinar"',
  valor_diferente: 'a soma das formas não fecha com o valor do pedido',
};

// A soma das comandas MARCADAS (a conferência do "Receber N comandas"): a MESMA conta do servidor (`somarComandas` de
// `backend/src/modules/delivery/acerto-entregador.ts`, V74), em centavos inteiros, sobre os números que ele mandou em cada
// comanda. O servidor refaz a conta ao receber; o `check-acerto-entregador.mjs` confere as duas com o mesmo caso.
const ORDEM_DOS_GRUPOS: GrupoDaForma[] = ['dinheiro', 'credito', 'debito', 'cartao', 'vr', 'va', 'pix', 'outro'];
const ROTULO_DO_GRUPO: Record<GrupoDaForma, string> = {
  dinheiro: 'Dinheiro',
  credito: 'Crédito',
  debito: 'Débito',
  cartao: 'Cartão',
  vr: 'Vale-refeição',
  va: 'Vale-alimentação',
  pix: 'Pix na maquininha',
  outro: 'A combinar',
};
const cent = (v: unknown) => Math.round((Number(v) || 0) * 100);
const reais = (c: number) => Number((c / 100).toFixed(2));

export function somarComandas(comandas: Pick<ComandaDoAcerto, 'pedidoId' | 'partes' | 'aReceber' | 'troco'>[]): SomaDoAcerto {
  const por = new Map<GrupoDaForma, { comandas: Set<string>; vendas: number; troco: number; bandeiras: Map<string, number> }>();
  for (const c of comandas) {
    for (const x of c.partes) {
      let g = por.get(x.grupo);
      if (!g) por.set(x.grupo, (g = { comandas: new Set(), vendas: 0, troco: 0, bandeiras: new Map() }));
      g.comandas.add(c.pedidoId);
      g.vendas += cent(x.valor);
      g.troco += cent(x.troco);
      if (x.bandeira) g.bandeiras.set(x.bandeira, (g.bandeiras.get(x.bandeira) ?? 0) + cent(x.apresentar));
    }
  }
  const formas: SomaDaForma[] = ORDEM_DOS_GRUPOS.filter((g) => por.has(g)).map((grupo) => {
    const g = por.get(grupo)!;
    return {
      grupo,
      rotulo: ROTULO_DO_GRUPO[grupo],
      comandas: g.comandas.size,
      vendas: reais(g.vendas),
      troco: reais(g.troco),
      apresentar: reais(g.vendas + g.troco),
      bandeiras: [...g.bandeiras.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([bandeira, v]) => ({ bandeira, apresentar: reais(v) })),
    };
  });
  const vendas = comandas.reduce((s, c) => s + cent(c.aReceber), 0);
  const troco = comandas.reduce((s, c) => s + cent(c.troco), 0);
  return { formas, total: { comandas: comandas.length, vendas: reais(vendas), troco: reais(troco), apresentar: reais(vendas + troco) } };
}

/** O ícone de cada forma do acerto ("💵", "💳", "🎫", "⚡"). */
const ICONE_DO_GRUPO: Record<GrupoDaForma, string> = {
  dinheiro: '💵',
  credito: '💳',
  debito: '💳',
  cartao: '💳',
  vr: '🎫',
  va: '🎫',
  pix: '⚡',
  outro: '',
};
export const formaDoAcerto = (g: GrupoDaForma, rotulo: string) => `${ICONE_DO_GRUPO[g] ? `${ICONE_DO_GRUPO[g]} ` : ''}${rotulo}`;

/** "4 comandas" (dinheiro) · "2 comprovantes" (o que passa na maquininha). */
export function quantidadeDaForma(f: Pick<SomaDaForma, 'grupo' | 'comandas'>): string {
  if (f.grupo === 'dinheiro' || f.grupo === 'outro') return f.comandas === 1 ? '1 comanda' : `${f.comandas} comandas`;
  return f.comandas === 1 ? '1 comprovante' : `${f.comandas} comprovantes`;
}

/** A linha de baixo da forma: "R$ 180,00 das vendas + R$ 68,50 do troco que a loja deu para levar" · "Visa R$ 74,00 · Mastercard R$ 58,50". */
export function detalheDaForma(f: SomaDaForma): string | null {
  if (f.grupo === 'dinheiro') {
    if (!(f.troco > 0)) return null;
    return `${brl(f.vendas)} ${f.comandas === 1 ? 'da venda' : 'das vendas'} + ${brl(f.troco)} do troco que a loja deu para levar`;
  }
  return f.bandeiras.length ? f.bandeiras.map((b) => `${b.bandeira} ${brl(b.apresentar)}`).join(' · ') : null;
}

/** A forma na conferência: "em notas · 4 comandas · inclui R$ 68,50 do troco" · "2 comprovantes". */
export function conferenciaDaForma(f: SomaDaForma): string {
  if (f.grupo === 'dinheiro') return `em notas · ${quantidadeDaForma(f)}${f.troco > 0 ? ` · inclui ${brl(f.troco)} do troco` : ''}`;
  return quantidadeDaForma(f);
}

/** O pagamento na linha da comanda: "💵 Dinheiro · R$ 55,00 · troco para R$ 100,00" · "💳 Crédito · Visa" · "Dividido: …". */
export function pagamentoDaComanda(c: Pick<ComandaDoAcerto, 'partes'>): string {
  if (!c.partes.length) return '—';
  if (c.partes.length === 1) {
    const x = c.partes[0];
    if (x.grupo === 'dinheiro')
      return `${formaDoAcerto('dinheiro', x.rotulo)} · ${brl(x.valor)} · ${x.trocoPara != null && x.troco > 0 ? `troco para ${brl(x.trocoPara)}` : 'sem troco'}`;
    return `${formaDoAcerto(x.grupo, x.rotulo)}${x.bandeira ? ` · ${x.bandeira}` : ''}`;
  }
  const partes = c.partes.map((x) => {
    const icone = ICONE_DO_GRUPO[x.grupo] ? `${ICONE_DO_GRUPO[x.grupo]} ` : '';
    const nota = x.grupo === 'dinheiro' && x.trocoPara != null && x.troco > 0 ? ` (troco para ${brl(x.trocoPara)})` : '';
    return `${icone}${brl(x.valor)} ${NA_FRASE[x.grupo]}${nota}${x.bandeira ? ` · ${x.bandeira}` : ''}`;
  });
  return `Dividido: ${partes.join(' + ')}`;
}

/** O que a comanda pede ao entregador: "Apresentar R$ 100,00 em notas (a loja deu R$ 45,00 de troco) e o comprovante de R$ 58,50". */
export function apresentarDaComanda(c: Pick<ComandaDoAcerto, 'partes'>): string {
  const itens = c.partes.map((x) => {
    if (x.grupo === 'dinheiro') return `${brl(x.apresentar)} em notas${x.troco > 0 ? ` (a loja deu ${brl(x.troco)} de troco)` : ''}`;
    if (x.grupo === 'outro') return `${brl(x.apresentar)} (a combinar)`;
    return `o comprovante de ${brl(x.apresentar)}`;
  });
  if (!itens.length) return 'Nada a apresentar';
  const lista = itens.length === 1 ? itens[0] : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
  return `Apresentar ${lista}`;
}

/**
 * A comanda que a pessoa marcou e depois desmarcou, com outras marcadas (o dinheiro dela não veio): "Desmarcada: fica no débito de
 * Carlos (R$ 60,00 em notas)". A que nunca foi marcada segue com o "Apresentar …" — as comandas abrem sem marca (AE-5).
 */
export function fraseDaDesmarcada(c: Pick<ComandaDoAcerto, 'partes'>, nome: string): string {
  const itens = c.partes.map((x) => {
    if (x.grupo === 'dinheiro') return `${brl(x.apresentar)} em notas`;
    if (x.grupo === 'outro') return `${brl(x.apresentar)} a combinar`;
    return `o comprovante de ${brl(x.apresentar)}`;
  });
  if (!itens.length) return `Desmarcada: fica no débito de ${nome}`;
  const lista = itens.length === 1 ? itens[0] : `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}`;
  return `Desmarcada: fica no débito de ${nome} (${lista})`;
}

/** "saiu 18:42 · em rota · pede o código do cliente" · "saiu 19:20 · entregue 19:41". */
export function andamentoDaComanda(c: Pick<ComandaDoAcerto, 'status' | 'despachadoEm' | 'entregueEm' | 'pedeCodigo' | 'codigoDoCanal'>): {
  texto: string;
  pedeCodigo: string | null;
} {
  const saiu = c.despachadoEm ? `saiu ${horaNaLoja(c.despachadoEm)}` : 'saiu';
  if (c.status === 'entregue') return { texto: `${saiu} · entregue${c.entregueEm ? ` ${horaNaLoja(c.entregueEm)}` : ''}`, pedeCodigo: null };
  const doCanal = c.codigoDoCanal === '99' ? 'da 99' : c.codigoDoCanal ? `do ${c.codigoDoCanal}` : 'do cliente';
  const codigo = c.pedeCodigo ? `pede o código ${doCanal}` : null;
  return { texto: `${saiu} · em rota`, pedeCodigo: codigo };
}

/** Quem é o cliente da comanda e de onde veio: "Bianca · Centro" · "Igor · Vila Nova · iFood (entrega da loja)". */
export function clienteDaComanda(c: Pick<ComandaDoAcerto, 'cliente' | 'bairro' | 'canal'>): string {
  const canal = NOME_DO_CANAL[String(c.canal ?? '')];
  return [c.cliente, c.bairro, canal ? `${canal} (entrega da loja)` : null].filter(Boolean).join(' · ') || 'Cliente';
}

/** Os grupos como o caixa os soma (crédito e débito contam como cartão; os dois vales juntos). */
const NO_CAIXA: { grupos: GrupoDaForma[]; rotulo: string }[] = [
  { grupos: ['dinheiro'], rotulo: 'Dinheiro' },
  { grupos: ['credito', 'debito', 'cartao'], rotulo: 'cartão' },
  { grupos: ['vr', 'va'], rotulo: 'vale' },
  { grupos: ['pix'], rotulo: 'Pix' },
  { grupos: ['outro'], rotulo: 'a combinar' },
];

/** "No caixa de entregas: R$ 448,40 em vendas. Dinheiro R$ 180,00 · cartão R$ 190,50 · vale R$ 41,90 · Pix R$ 36,00." */
export function fraseDoCaixa(soma: SomaDoAcerto): string {
  const partes = NO_CAIXA.map((g) => {
    const v = soma.formas.filter((f) => g.grupos.includes(f.grupo)).reduce((s, f) => s + cent(f.vendas), 0);
    return v > 0 ? `${g.rotulo} ${brl(reais(v))}` : null;
  }).filter(Boolean);
  return `${brl(soma.total.vendas)} em vendas.${partes.length ? ` ${partes.join(' · ')}.` : ''}`;
}

/** "Na gaveta: R$ 248,50 em notas. São R$ 180,00 das vendas e R$ 68,50 do troco que a loja deu." (sem dinheiro = `null`). */
export function fraseDaGaveta(soma: SomaDoAcerto): string | null {
  const d = soma.formas.find((f) => f.grupo === 'dinheiro');
  if (!d || !(d.apresentar > 0)) return null;
  if (!(d.troco > 0)) return `${brl(d.apresentar)} em notas, das vendas.`;
  return `${brl(d.apresentar)} em notas. São ${brl(d.vendas)} ${d.comandas === 1 ? 'da venda' : 'das vendas'} e ${brl(d.troco)} do troco que a loja deu.`;
}

/** O que está em aberto, por forma, como o aviso do "Finalizar e pagar" diz: "dinheiro R$ 248,50 · cartão R$ 190,50 · …". */
export function fraseDoEmAberto(formas: { grupo: GrupoDaForma; apresentar: number }[]): string {
  return NO_CAIXA.map((g) => {
    const v = formas.filter((f) => g.grupos.includes(f.grupo)).reduce((s, f) => s + cent(f.apresentar), 0);
    if (!(v > 0)) return null;
    const rotulo = g.grupos[0] === 'pix' ? 'Pix na maquininha' : g.rotulo.toLowerCase();
    return `${rotulo} ${brl(reais(v))}`;
  })
    .filter(Boolean)
    .join(' · ');
}

/** O que são os pedidos que não entram no acerto: pagos antes, os que saíram de graça ou dos dois. */
const oQueNaoEntra = (pagos: AcertoDoEntregador['pagosComEle']): string =>
  pagos.every((p) => p.semCusto) ? 'Sem custo' : pagos.some((p) => p.semCusto) ? 'Pago online ou sem custo' : 'Pago online';

/** "🧾 Pago online com Carlos: 1 (#312, entregue às 21:44). Não entra no acerto: finaliza sozinho às 22:14, …" (nenhum = `null`). */
export function fraseDosPagos(pagos: AcertoDoEntregador['pagosComEle'], nome: string): string | null {
  if (!pagos.length) return null;
  const oQue = oQueNaoEntra(pagos);
  const um = (p: AcertoDoEntregador['pagosComEle'][number]) =>
    `${numeroDoPedido(p)}, ${p.status === 'entregue' && p.entregueEm ? `entregue às ${horaNaLoja(p.entregueEm)}` : 'em rota'}`;
  const lista = pagos.slice(0, 5).map(um).join('; ') + (pagos.length > 5 ? `; e mais ${pagos.length - 5}` : '');
  if (pagos.length === 1) {
    const p = pagos[0];
    const quando = p.finalizaSozinhoEm
      ? `finaliza sozinho às ${horaNaLoja(p.finalizaSozinhoEm)}, 30 minutos depois de entregue`
      : 'finaliza sozinho 30 minutos depois de entregue';
    return `🧾 ${oQue} com ${nome}: 1 (${lista}). Não entra no acerto: ${quando}.`;
  }
  return `🧾 ${oQue} com ${nome}: ${pagos.length} (${lista}). Não entram no acerto: finalizam sozinhos 30 minutos depois de entregues.`;
}

/**
 * A linha "Agora:" do resultado: "nada em aberto com Carlos. As 8 entregas recebidas agora entram no pagamento, e o #312 (pago
 * online) entra quando finalizar sozinho, às 22:14." · "ainda 2 comandas em aberto com Carlos (R$ 98,50)." — o que ficou depois de
 * receber (o servidor mandou o em aberto) e o que o pagamento do entregador passa a contar.
 *
 * As recebidas, e não o total do pagamento ("conta as 11 entregas", no protótipo): cada comanda recebida vira um pedido concluído
 * hoje, com este entregador e sem fechamento — exatamente o que o pagamento conta (`EntregadorService.agregarPeriodo`) —, então a
 * frase vale nos dois lados. O total depende do período e do que já foi pago, e isso é só da nuvem (`entregador_fechamento`,
 * `entregador_perfil_pagamento` e `entregador_config` são SO_NUVEM no sync): no servidor da loja, que é quem recebe, ele sairia
 * errado ou não sairia (V37). O total continua no fechamento, em Delivery › Entregadores.
 */
export function fraseDoAgora(
  emAberto: { comandas: number; apresentar: number },
  pagos: AcertoDoEntregador['pagosComEle'],
  nome: string,
  recebidas: number,
): string {
  const aberto =
    emAberto.comandas > 0
      ? `ainda ${emAberto.comandas === 1 ? '1 comanda' : `${emAberto.comandas} comandas`} em aberto com ${nome} (${brl(emAberto.apresentar)}).`
      : `nada em aberto com ${nome}.`;
  const n = Number.isInteger(recebidas) && recebidas > 0 ? recebidas : 0;
  const conta = n === 1 ? 'A entrega recebida agora entra no pagamento' : `As ${n} entregas recebidas agora entram no pagamento`;
  if (!pagos.length) return n ? `${aberto} ${conta}.` : aberto;
  if (pagos.length === 1) {
    const p = pagos[0];
    const quando = p.finalizaSozinhoEm ? `, às ${horaNaLoja(p.finalizaSozinhoEm)}` : ', 30 minutos depois de entregue';
    const deQue = p.semCusto ? 'sem custo' : 'pago online';
    if (n) return `${aberto} ${conta}, e o ${numeroDoPedido(p)} (${deQue}) entra quando finalizar sozinho${quando}.`;
    return `${aberto} O ${numeroDoPedido(p)} (${deQue}) entra no pagamento quando finalizar sozinho${quando}.`;
  }
  const varios = `${pagos.length} ${pagos.some((p) => p.semCusto) ? 'pedidos sem nada a receber' : 'pagos online'}`;
  if (n) return `${aberto} ${conta}, e os ${varios} entram quando finalizarem sozinhos, 30 minutos depois de entregues.`;
  return `${aberto} Os ${varios} entram no pagamento quando finalizarem sozinhos, 30 minutos depois de entregues.`;
}

/** "Acerto de Carlos · 22:04" — o título do resultado (a hora do servidor, no fuso da loja). */
export const tituloDoResultado = (nome: string, recebidoEm: string) => `Acerto de ${nome} · ${horaNaLoja(recebidoEm)}`;

/**
 * O aviso do "Fechar turno" do caixa de entregas (AE-11): "Ainda estão com os entregadores 10 comandas." e "Carlos: 8 · R$ 516,90.
 * Jonas: 2 · R$ 87,00. Inclui R$ 71,50 de troco que a loja deu para levar. Receba antes de fechar; senão, o dinheiro entra no
 * próximo turno." A contagem continua cega: o aviso diz o que ainda está na rua, nunca o esperado na gaveta. Nada = `null`.
 */
export function avisoDoFecharTurno(r: ResumoDoAcerto): { titulo: string; texto: string } | null {
  const n = Number(r?.total?.comandas) || 0;
  if (!n) return null;
  const titulo = n === 1 ? 'Ainda está com os entregadores 1 comanda.' : `Ainda estão com os entregadores ${n} comandas.`;
  const por = (r.entregadores ?? []).map((e) => `${e.nome || 'Entregador'}: ${e.comandas} · ${brl(e.apresentar)}.`);
  if (r.semEntregador?.comandas) por.push(`Sem entregador marcado: ${r.semEntregador.comandas} · ${brl(r.semEntregador.apresentar)}.`);
  const troco = r.total.troco > 0 ? ` Inclui ${brl(r.total.troco)} de troco que a loja deu para levar.` : '';
  const mais = r.incompleto ? ' Pode haver mais: a lista passou do que a tela lê de uma vez.' : '';
  return { titulo, texto: `${por.join(' ')}${troco} Receba antes de fechar; senão, o dinheiro entra no próximo turno.${mais}` };
}

/** "saiu 19:31 sem ninguém marcado" — a comanda que saiu sem entregador (AE-9). */
export const saidaSemNinguem = (c: Pick<ComandaDoAcerto, 'despachadoEm'>) =>
  c.despachadoEm ? `saiu ${horaNaLoja(c.despachadoEm)} sem ninguém marcado` : 'saiu sem ninguém marcado';

/** "#309 e #311" — a lista curta de números ("#284, #301 e #309"). */
export function listaDePedidos(ps: { numero?: number | null; displayId?: string | null }[]): string {
  const ns = ps.map((p) => numeroDoPedido(p));
  return ns.length <= 1 ? ns.join('') : `${ns.slice(0, -1).join(', ')} e ${ns[ns.length - 1]}`;
}

type NumeroDe = { numero?: number | null; displayId?: string | null };

/**
 * O resumo do código na conferência do "Receber N comandas" (AE-7): as em rota que pedem o código, as que já têm o código
 * digitado na comanda e como saem as outras — com a senha de um gerente; o presidente, sem senha (a auditoria registra). As
 * entregues já tiveram o código conferido no app. `null` = nenhuma em rota.
 */
export function fraseDoCodigo(
  emRota: NumeroDe[],
  comCodigo: NumeroDe[],
  semCodigo: NumeroDe[],
  presidente: boolean,
): { titulo: string; comCodigo: string | null; semCodigo: string | null } | null {
  if (!emRota.length) return null;
  const titulo = emRota.length === 1 ? `A ${numeroDoPedido(emRota[0])} está em rota e pede o código.` : `Em rota e pedem o código: ${emRota.length}.`;
  const com = comCodigo.length
    ? `${comCodigo.length === 1 ? 'A' : 'As'} ${listaDePedidos(comCodigo)} já ${comCodigo.length === 1 ? 'tem' : 'têm'} o código digitado.`
    : null;
  if (!semCodigo.length) return { titulo, comCodigo: com, semCodigo: null };
  const uma = semCodigo.length === 1;
  const outras = uma ? `a outra (${listaDePedidos(semCodigo)}) sai` : `as outras (${listaDePedidos(semCodigo)}) saem`;
  let sem: string;
  if (presidente) {
    if (emRota.length === 1) sem = 'Você é o presidente: ela sai sem o código, e a auditoria registra.';
    else if (comCodigo.length)
      sem = `Você é o presidente: ${outras} sem o código, e a auditoria registra ${uma ? 'como' : 'cada uma como'} "concluiu sem o código".`;
    else sem = 'Você é o presidente: elas saem sem o código, e a auditoria registra cada uma como "concluiu sem o código".';
  } else if (emRota.length === 1) sem = 'Digite na comanda o código anotado na via ou use a senha de um gerente.';
  else if (comCodigo.length)
    sem = `${outras[0].toUpperCase()}${outras.slice(1)} sem o código com a senha de um gerente, e a auditoria registra${uma ? '' : ' cada uma'}.`;
  else sem = 'Saem sem o código com a senha de um gerente, e a auditoria registra cada uma. Se tiver o código anotado na via, volte e digite na comanda.';
  return { titulo, comCodigo: com, semCodigo: sem };
}

/**
 * O rodapé da gaveta: "0 de 8 marcadas · marque cada comanda ao conferir a via com Carlos" · "8 de 8 marcadas · o que tiver
 * diferença, desmarque ou "Conferir esta"" · "7 de 8 marcadas · a #309 fica no débito". `fora` = as que dá para marcar e não estão
 * marcadas (as "a conferir" vão pelo Finalizar e não contam aqui).
 */
export function rodapeDoAcerto(marcadas: number, fora: { numero?: number | null; displayId?: string | null }[], nome: string): string {
  const total = marcadas + fora.length;
  const de = `${marcadas} de ${total} ${total === 1 ? 'marcada' : 'marcadas'}`;
  if (!marcadas) return `${de} · marque cada comanda ao conferir a via com ${nome}`;
  if (!fora.length) return `${de} · o que tiver diferença, desmarque ou "Conferir esta"`;
  if (fora.length === 1) return `${de} · a ${numeroDoPedido(fora[0])} fica no débito`;
  if (fora.length <= 3) return `${de} · ${listaDePedidos(fora)} ficam no débito`;
  return `${de} · ${fora.length} ficam no débito`;
}

/** O motivo do servidor entra no meio da frase, antes de ". Nada a receber." — sem o ponto final dele (evita o ".."). */
const semPontoFinal = (t: string) => t.replace(/[\s.]+$/, '');

/** A linha do resultado de uma comanda que ficou de fora: "#295 já tinha sido recebida às 21:56. Nada a fazer." */
export function linhaDoResultado(r: ResultadoDoRecebimento, nome: string): { texto: string; tom: 'info' | 'critico'; conferir: boolean } {
  const n = numeroDoPedido(r);
  const quando = r.quando ? ` às ${horaNaLoja(r.quando)}` : '';
  switch (r.situacao) {
    case 'ja_recebida':
      return { texto: `${n} já tinha sido recebida${quando}. Nada a fazer.`, tom: 'info', conferir: false };
    case 'ja_paga':
      return { texto: `${n}: ${semPontoFinal(r.motivo ?? 'o pedido ficou pago')}. Nada a receber.`, tom: 'info', conferir: false };
    case 'cancelado':
      return { texto: `${n}: o pedido foi cancelado${quando}. Nada a receber.`, tom: 'info', conferir: false };
    default:
      return {
        // O motivo do código do cliente e o de uma exceção ("erro") chegam com ponto final.
        texto: `${n} não foi recebida: ${semPontoFinal(r.motivo ?? ROTULO_DO_RESULTADO[r.situacao].toLowerCase())}. Ela continua no débito de ${nome}.`,
        tom: 'critico',
        conferir: r.situacao !== 'nao_achado',
      };
  }
}

/** O pedido de entrega que a plataforma leva (o entregador do iFood ou da 99): não passa pelo "Quem leva?" — a regra do servidor. */
export function entregaDaPlataforma(p: { tipo?: unknown; canal?: unknown; raw?: unknown; logistica?: { modo?: string } | null }): boolean {
  if (p?.logistica?.modo === 'logistica_canal') return true;
  if (String(p?.tipo ?? '') === 'retirada') return false;
  let raw: any = p?.raw ?? null;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      raw = null;
    }
  }
  const canal = String(p?.canal ?? '');
  if (canal === 'ifood') return String(raw?.delivery?.deliveredBy ?? '').toUpperCase() === 'IFOOD';
  if (canal === '99food') {
    if (Number(raw?.fulfillment_mode) === 1) return false;
    return raw?.delivery_type != null && Number(raw.delivery_type) === 1;
  }
  return false;
}
