import { BadRequestException } from '@nestjs/common';
import { ehPrestador } from '../../common/prestador';
import { modoEntrega } from '../entregador/modo-entrega';
import { CODIGO_PEDIDO_EM_ALTERACAO } from '../pedido-trava/pedido-trava';
import { fraseJaTemQuemLeva } from './acerto-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O PEDIDO OFERECIDO AO MEI PRESTADOR — as regras puras (frente 5 da contratação, CI-10; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Entregadores", passos 1 a 3; mig 594). O MEI não é mandado: a loja oferece o
// pedido e ele aceita ou recusa, no app. Recusar não tem efeito nenhum — nada aqui conta recusa.
//
// A SITUAÇÃO DE UMA OFERTA É UMA CONTA SÓ (`situacaoDaOferta`, V74): a do "Quem leva?", a do app e a da rotina que grava o fim.
// A gravada como "aberta" pode já ter acabado — o prazo passou, o pedido saiu com outro, o cliente cancelou — e nenhuma tela pode
// mostrá-la aberta só porque a rotina ainda não passou.

export type SituacaoDaOferta = 'aberta' | 'aceita' | 'recusada' | 'vencida' | 'cancelada';

/**
 * A marca do aceite em andamento, no `motivo` da oferta: ele aceitou (a gravação condicional pegou a vez) e a saída do pedido
 * ainda não se confirmou. Enquanto ela está lá, ninguém cancela, vence nem oferece de novo; se o processo cair no meio, a repetição
 * do aceite continua de onde parou, e a rotina resolve depois de `MINUTOS_SAINDO` (V147: a pendência fica no banco). Nunca sai para
 * a tela.
 */
export const MOTIVO_SAINDO = '#saindo';
export const MINUTOS_SAINDO = 2;

export const MOTIVO_LOJA_DESISTIU = 'A loja desistiu da oferta.';
export const MOTIVO_SAIU_COM_OUTRO = 'O pedido já saiu com outro entregador.';
export const MOTIVO_OUTRO_FICOU = 'Outro entregador ficou com o pedido.';
export const MOTIVO_PEDIDO_CANCELADO = 'O pedido foi cancelado.';
export const MOTIVO_VOLTOU_A_PRODUCAO = 'O pedido voltou para a produção.';
export const MOTIVO_NAO_CONFIRMOU = 'A saída do pedido não se confirmou. A loja pode oferecer de novo.';

export const MOTIVO_CLIENTE_ALTERANDO = 'O cliente está mudando o pedido agora. A loja pode oferecer de novo quando ele terminar.';

/**
 * Por que o despacho recusou o aceite, para o MEI e para a loja. A frase do "Despachar" fala com quem está no Painel ("libere o
 * pedido", "a tela vai atualizar") e nomeia o colega: aqui ela vira o motivo, sem o nome de ninguém.
 */
export function motivoDoDespacho(resposta: unknown, mensagem: string): string {
  const code = resposta && typeof resposta === 'object' ? (resposta as any).code : null;
  if (code === CODIGO_PEDIDO_EM_ALTERACAO) return MOTIVO_CLIENTE_ALTERANDO;
  if (code === 'JA_TEM_QUEM_LEVA') return MOTIVO_OUTRO_FICOU;
  return code ? mensagem.slice(0, 300) : MOTIVO_NAO_CONFIRMOU;
}

/** As etapas de onde o pedido sai para a entrega (as do `DeliveryService.despachar`). */
const ESPERANDO_SAIR = ['confirmado', 'pronto'];
/** Já saiu da loja. */
export const JA_SAIU = ['despachado', 'entregue', 'concluido'];

/** Uma oferta como o banco a devolve, já com as contas de tempo feitas pelo relógio DELE (V144). */
export interface LinhaDaOferta {
  id: string;
  pedidoId: string;
  colaboradorId: string;
  nome: string;
  situacao: SituacaoDaOferta;
  motivo: string | null;
  substitutoId: string | null;
  substituto: string | null;
  oferecidaEm: string;
  venceEm: string;
  respondidaEm: string | null;
  /** O prazo de resposta passou. */
  venceu: boolean;
  /** O aceite está em andamento há mais de `MINUTOS_SAINDO`. */
  saindoHaMuito: boolean;
  /** Quantos segundos faltam para o prazo (0 = acabou). */
  faltamSegundos: number;
  /** Acabou nos últimos minutos (o app ainda mostra o resultado). */
  recente: boolean;
  pedidoStatus: string;
  pedidoEntregadorId: string | null;
  pedidoUnidadeId: string | null;
  numero: number | null;
  bairro: string | null;
}

export const aceiteEmAndamento = (o: Pick<LinhaDaOferta, 'situacao' | 'motivo'>): boolean =>
  o.situacao === 'aceita' && o.motivo === MOTIVO_SAINDO;

/** A situação de AGORA da oferta e o motivo, pela gravação, pelo prazo e pelo que aconteceu com o pedido. */
export function situacaoDaOferta(
  o: Pick<
    LinhaDaOferta,
    'situacao' | 'motivo' | 'colaboradorId' | 'venceu' | 'saindoHaMuito' | 'pedidoStatus' | 'pedidoEntregadorId'
  >,
): { situacao: SituacaoDaOferta; motivo: string | null } {
  const esperando = ESPERANDO_SAIR.includes(o.pedidoStatus);
  const saiuComEle = JA_SAIU.includes(o.pedidoStatus) && o.pedidoEntregadorId === o.colaboradorId;
  const saindo = aceiteEmAndamento(o);
  if (o.situacao === 'aceita' && !saindo) {
    // O pedido voltou para a cozinha depois de ele aceitar: a oferta acabou e a loja escolhe de novo.
    if (esperando) return { situacao: 'cancelada', motivo: MOTIVO_VOLTOU_A_PRODUCAO };
    return { situacao: 'aceita', motivo: null };
  }
  if (o.situacao !== 'aberta' && !saindo) return { situacao: o.situacao, motivo: o.motivo };
  // Ele saiu com o pedido: pelo aceite ou lendo o QR.
  if (saiuComEle) return { situacao: 'aceita', motivo: null };
  if (o.pedidoStatus === 'cancelado') return { situacao: 'cancelada', motivo: MOTIVO_PEDIDO_CANCELADO };
  if (!esperando) return { situacao: 'cancelada', motivo: MOTIVO_SAIU_COM_OUTRO };
  if (o.pedidoEntregadorId && o.pedidoEntregadorId !== o.colaboradorId) return { situacao: 'cancelada', motivo: MOTIVO_OUTRO_FICOU };
  if (saindo) return o.saindoHaMuito ? { situacao: 'cancelada', motivo: MOTIVO_NAO_CONFIRMOU } : { situacao: 'aberta', motivo: null };
  return o.venceu ? { situacao: 'vencida', motivo: null } : { situacao: 'aberta', motivo: null };
}

// ── As formas que saem ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A oferta na tela da loja (o "Quem leva?" do Painel). */
export interface Oferta {
  id: string;
  pedidoId: string;
  colaboradorId: string;
  nome: string;
  situacao: SituacaoDaOferta;
  oferecidaEm: string;
  venceEm: string;
  respondidaEm: string | null;
  substituto: string | null;
  motivo: string | null;
}

const fimDaOferta = (o: LinhaDaOferta, situacao: SituacaoDaOferta): string | null => {
  if (situacao === 'aberta') return null;
  if (situacao === 'vencida') return o.respondidaEm ?? o.venceEm;
  return o.respondidaEm;
};

export function ofertaParaALoja(o: LinhaDaOferta): Oferta {
  const s = situacaoDaOferta(o);
  return {
    id: o.id,
    pedidoId: o.pedidoId,
    colaboradorId: o.colaboradorId,
    nome: o.nome,
    situacao: s.situacao,
    oferecidaEm: o.oferecidaEm,
    venceEm: o.venceEm,
    respondidaEm: fimDaOferta(o, s.situacao),
    substituto: o.substituto,
    motivo: s.motivo,
  };
}

/** A oferta no app do MEI: o que ele precisa para escolher, sem o cliente nem o endereço (LGPD: o bairro basta até ele aceitar). */
export interface OfertaNoApp {
  id: string;
  pedidoId: string;
  numero: number | null;
  /** "Burger da Praça · Centro". */
  retirar: string;
  enderecos: number;
  bairro: string | null;
  situacao: SituacaoDaOferta;
  venceEm: string;
  /** Pelo relógio do servidor: o app conta daqui, nunca pela hora do celular (V144). */
  faltamSegundos: number;
  respondidaEm: string | null;
  substituto: string | null;
  motivo: string | null;
}

export function ofertaParaOApp(o: LinhaDaOferta, loja: string): OfertaNoApp {
  const s = situacaoDaOferta(o);
  return {
    id: o.id,
    pedidoId: o.pedidoId,
    numero: o.numero,
    retirar: loja,
    enderecos: 1,
    bairro: o.bairro,
    situacao: s.situacao,
    venceEm: o.venceEm,
    faltamSegundos: s.situacao === 'aberta' ? Math.max(0, Math.round(o.faltamSegundos)) : 0,
    respondidaEm: fimDaOferta(o, s.situacao),
    substituto: o.substituto,
    motivo: s.motivo,
  };
}

// ── O que pode ser oferecido ────────────────────────────────────────────────────────────────────────────────────────────────

export interface Recusa {
  status: 400 | 404 | 409;
  code: string;
  message: string;
}

/** Este pedido pode ser oferecido agora? A mesma régua do "Despachar" (a etapa, a retirada, quem já ficou com ele). */
export function recusaDoPedido(p: {
  status?: unknown;
  tipo?: unknown;
  canal?: unknown;
  raw?: unknown;
  entregadorId?: unknown;
  entregadorNome?: unknown;
}): Recusa | null {
  const modo = modoEntrega(p);
  if (modo === 'retirada') return { status: 400, code: 'NAO_E_ENTREGA', message: 'Pedido de retirada não vai para entrega.' };
  if (modo === 'logistica_canal')
    return { status: 400, code: 'NAO_E_ENTREGA', message: 'Este pedido é entregue pelo entregador do aplicativo, não pelo da loja.' };
  const status = String(p.status ?? '');
  if (status === 'novo') return { status: 409, code: 'PEDIDO_NAO_ACEITO', message: 'Aceite o pedido antes de oferecer ao entregador.' };
  if (status === 'cancelado') return { status: 409, code: 'PEDIDO_CANCELADO', message: 'O pedido foi cancelado.' };
  if (!ESPERANDO_SAIR.includes(status)) {
    const com = String(p.entregadorNome ?? '').trim();
    return { status: 409, code: 'PEDIDO_JA_SAIU', message: `O pedido já tinha saído${com ? ` com ${com}` : ''}.` };
  }
  if (p.entregadorId) return { status: 409, code: 'JA_TEM_QUEM_LEVA', message: fraseJaTemQuemLeva(p.entregadorNome as string | null) };
  return null;
}

/** A página pública do QR (sem login) não prova quem é: o MEI sai com o pedido pelo app, com o login dele. */
export function msgPrestadorLePeloApp(nome: string | null | undefined): string {
  return `${String(nome ?? '').trim() || 'Este entregador'} é MEI prestador: ele lê o QR pelo app do entregador, com o login dele, ou aceita o pedido que a loja oferecer.`;
}

/** Só do MEI: nos outros vínculos a disponibilidade não existe (nunca "indisponível"). */
export const disponivelNaTela = (vinculo: string | null | undefined, disponivel: boolean | null | undefined): boolean | null =>
  ehPrestador(vinculo) ? (disponivel ?? null) : null;

// ── A porta das rotas (V158) ────────────────────────────────────────────────────────────────────────────────────────────────
// Só os campos que a tela e o app mandam DE FATO, cada um com o valor exato; o resto recusa com o motivo antes de gravar.
//
// | Rota                                   | Campo         | Quem manda                 | Regra                              |
// |----------------------------------------|---------------|----------------------------|------------------------------------|
// | POST delivery/ofertas                  | pedidoId      | o "Quem leva?" do Painel   | uuid                               |
// |                                        | colaboradorId | a pessoa escolhida         | uuid                               |
// | GET delivery/ofertas                   | pedidos       | o mesmo diálogo, a cada 4 s | 1 a 50 uuids separados por vírgula |
// | POST delivery/ofertas/:id/cancelar     | (nenhum)      | "Desistir da oferta"       |                                    |
// | POST delivery/ofertas/loja             | + atorId      | o servidor da loja         | uuid ou null (quem ofereceu)       |
// | POST delivery/ofertas/:id/cancelar/loja | atorId       | o servidor da loja         | uuid ou null                       |
// | POST entregador/disponivel             | disponivel    | o app, "Disponível…"       | true ou false                      |
// | POST entregador/ofertas/:id/responder  | aceita        | o app, Aceitar / Recusar   | true ou false                      |
// |                                        | substitutoId  | o app, "Quem vai"          | uuid, null ou ausente (ele mesmo)  |
// | PUT entregador/substituto              | nome          | o app, "Quem vai no meu…"  | texto de 3 a 80                    |

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ehUuid = (x: unknown): x is string => typeof x === 'string' && UUID.test(x);

function objetoComOs(dto: unknown, aceitos: readonly string[], onde = 'O corpo da requisição'): Record<string, unknown> {
  if (dto == null) return {};
  if (typeof dto !== 'object' || Array.isArray(dto)) throw new BadRequestException(`${onde} tem de ser um objeto.`);
  const fora = Object.keys(dto as object).filter((k) => !aceitos.includes(k));
  if (fora.length) throw new BadRequestException(`Campo não aceito nesta rota: ${fora.join(', ')}. Nada foi gravado.`);
  return dto as Record<string, unknown>;
}
function uuidObrigatorio(v: unknown, oQue: string): string {
  if (!ehUuid(v)) throw new BadRequestException(`${oQue} inválido.`);
  return v.toLowerCase();
}
const uuidOuNulo = (v: unknown, oQue: string): string | null => (v === null || v === undefined ? null : uuidObrigatorio(v, oQue));
function verdadeiroOuFalso(v: unknown, campo: string): boolean {
  if (typeof v !== 'boolean') throw new BadRequestException(`Informe "${campo}" (true ou false).`);
  return v;
}

export interface PedidoDeOferta {
  pedidoId: string;
  colaboradorId: string;
}
export function corpoDaOferta(dto: unknown): PedidoDeOferta {
  const c = objetoComOs(dto, ['pedidoId', 'colaboradorId']);
  return { pedidoId: uuidObrigatorio(c.pedidoId, 'Pedido'), colaboradorId: uuidObrigatorio(c.colaboradorId, 'Entregador') };
}
export function corpoDaOfertaDaLoja(dto: unknown): PedidoDeOferta & { atorId: string | null } {
  const c = objetoComOs(dto, ['pedidoId', 'colaboradorId', 'atorId']);
  return {
    pedidoId: uuidObrigatorio(c.pedidoId, 'Pedido'),
    colaboradorId: uuidObrigatorio(c.colaboradorId, 'Entregador'),
    atorId: uuidOuNulo(c.atorId, 'Quem ofereceu'),
  };
}
export const corpoDoCancelamentoDaLoja = (dto: unknown): { atorId: string | null } => ({
  atorId: uuidOuNulo(objetoComOs(dto, ['atorId']).atorId, 'Quem cancelou'),
});

export const MAX_PEDIDOS_NA_CONSULTA = 50;
export function consultaDasOfertas(q: unknown): { pedidos: string[] } {
  const c = objetoComOs(q, ['pedidos'], 'A consulta');
  if (typeof c.pedidos !== 'string' || !c.pedidos.trim()) throw new BadRequestException('Escolha os pedidos.');
  const partes = c.pedidos.split(',').map((x) => x.trim());
  if (partes.length > MAX_PEDIDOS_NA_CONSULTA) throw new BadRequestException(`Até ${MAX_PEDIDOS_NA_CONSULTA} pedidos de uma vez.`);
  return { pedidos: [...new Set(partes.map((x) => uuidObrigatorio(x, 'Pedido')))] };
}

export const corpoDaDisponibilidade = (dto: unknown): { disponivel: boolean } => ({
  disponivel: verdadeiroOuFalso(objetoComOs(dto, ['disponivel']).disponivel, 'disponivel'),
});
export function corpoDaResposta(dto: unknown): { aceita: boolean; substitutoId: string | null } {
  const c = objetoComOs(dto, ['aceita', 'substitutoId']);
  const aceita = verdadeiroOuFalso(c.aceita, 'aceita');
  const substitutoId = uuidOuNulo(c.substitutoId, 'Quem vai no seu lugar');
  if (!aceita && substitutoId) throw new BadRequestException('Recusar não leva substituto.');
  return { aceita, substitutoId };
}
export function corpoDoSubstituto(dto: unknown): { nome: string } {
  const c = objetoComOs(dto, ['nome']);
  const nome = typeof c.nome === 'string' ? c.nome.replace(/\s+/g, ' ').trim() : '';
  if (nome.length < 3 || nome.length > 80) throw new BadRequestException('Escreva o nome de quem vai no seu lugar (de 3 a 80 letras).');
  return { nome };
}
