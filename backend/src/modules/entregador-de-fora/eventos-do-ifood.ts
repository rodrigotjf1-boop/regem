// OS EVENTOS DO iFOOD SOB DEMANDA — a tabela (V20). Lida em 31/12/2026 na documentação oficial do iFood:
//   developer.ifood.com.br/pt-BR/docs/guides/modules/order/events.md
//   developer.ifood.com.br/pt-BR/docs/guides/modules/shipping/{outside,how-it-works,homologacao}.md
//
// Cada linha é um evento que a documentação cita, com o código curto quando ela o escreve. O que ela não explica não vira suposição: o
// evento é guardado, e a corrida ganha um recado para a pessoa conferir no Portal do Parceiro (`atencao`). Evento que não está aqui também é
// guardado, e não muda nada. Um teste por valor em `corrida.spec.ts`.

/** O que o evento faz na corrida. */
export type Passo =
  /** O iFood tem o pedido: resolve o "não sei se foi". */
  | 'registrada'
  /** Um entregador aceitou. */
  | 'aceitou'
  | 'na_loja'
  | 'pegou'
  | 'no_cliente'
  | 'entregou'
  | 'voltando'
  | 'voltou'
  | 'cancelando'
  | 'cancelou'
  /** O iFood não deixou cancelar: a corrida segue. */
  | 'nao_cancelou'
  /** Só um recado: a pessoa confere no Portal. */
  | 'atencao'
  /** Guardado, sem efeito. */
  | 'nada';

type Linha = { nome: string; codigo: string | null; passo: Passo; atencao?: string };

const OUTRO_ENDERECO = 'O cliente pediu outro endereço ao iFood. Responda no Portal do Parceiro.';

/** `codigo: null`: a documentação só escreve o nome inteiro. */
export const EVENTOS_DO_SOB_DEMANDA: readonly Linha[] = [
  { nome: 'PLACED', codigo: 'PLC', passo: 'registrada' },
  { nome: 'CONFIRMED', codigo: 'CFM', passo: 'registrada' },
  { nome: 'READY_TO_PICKUP', codigo: 'RTP', passo: 'nada' },
  { nome: 'REQUEST_DRIVER', codigo: null, passo: 'nada' },
  { nome: 'REQUEST_DRIVER_SUCCESS', codigo: null, passo: 'nada' },
  // "Falha na alocação": a documentação não diz se o iFood tenta de novo [confirmar]. Quem decide é a conta dos 5 minutos sem aceite.
  { nome: 'REQUEST_DRIVER_FAILED', codigo: null, passo: 'nada' },
  { nome: 'ASSIGN_DRIVER', codigo: 'ADR', passo: 'aceitou' },
  { nome: 'GOING_TO_ORIGIN', codigo: 'GTO', passo: 'aceitou' },
  { nome: 'ARRIVED_AT_ORIGIN', codigo: 'AAO', passo: 'na_loja' },
  { nome: 'COLLECTED', codigo: 'CLT', passo: 'pegou' },
  { nome: 'DISPATCHED', codigo: 'DSP', passo: 'pegou' },
  { nome: 'DELIVERY_IN_TRANSIT', codigo: null, passo: 'pegou' },
  { nome: 'ARRIVED_AT_DESTINATION', codigo: 'AAD', passo: 'no_cliente' },
  { nome: 'DELIVERY_DROP_CODE_REQUESTED', codigo: null, passo: 'nada' },
  { nome: 'DELIVERY_CONCLUDED', codigo: null, passo: 'entregou' },
  { nome: 'CONCLUDED', codigo: 'CON', passo: 'entregou' },
  { nome: 'DELIVERY_RETURNING_TO_ORIGIN', codigo: 'DRGO', passo: 'voltando' },
  { nome: 'DELIVERY_RETURN_CODE_REQUESTED', codigo: 'DRCR', passo: 'voltando' },
  { nome: 'DELIVERY_RETURNED_TO_ORIGIN', codigo: 'DRDO', passo: 'voltou' },
  { nome: 'CANCELLATION_REQUESTED', codigo: 'CAR', passo: 'cancelando' },
  { nome: 'CANCELLATION_REQUEST_FAILED', codigo: 'CARF', passo: 'nao_cancelou' },
  { nome: 'CANCELLED', codigo: 'CAN', passo: 'cancelou' },
  // A documentação não diz o que acontece com a corrida depois destes [confirmar]: ficam como recado.
  { nome: 'DELIVERY_CANCELLED', codigo: null, passo: 'atencao', atencao: 'O iFood avisou que a entrega foi cancelada. Confira no Portal do Parceiro.' },
  { nome: 'DELIVERY_CANCELLATION_REQUESTED', codigo: null, passo: 'nada' },
  { nome: 'DELIVERY_CANCELLATION_REQUEST_ACCEPTED', codigo: null, passo: 'nada' },
  { nome: 'DELIVERY_CANCELLATION_REQUEST_REJECTED', codigo: null, passo: 'nada' },
  { nome: 'DELIVERY_ADDRESS_CHANGE_REQUESTED', codigo: 'DAR', passo: 'atencao', atencao: OUTRO_ENDERECO },
  { nome: 'DELIVERY_ADDRESS_CHANGE_USER_CONFIRMED', codigo: null, passo: 'nada' },
  { nome: 'DELIVERY_ADDRESS_CHANGE_ACCEPTED', codigo: null, passo: 'nada' },
  { nome: 'DELIVERY_ADDRESS_CHANGE_DENIED', codigo: null, passo: 'nada' },
];

const POR_NOME = new Map(EVENTOS_DO_SOB_DEMANDA.map((l) => [l.nome, l]));
const POR_CODIGO = new Map(EVENTOS_DO_SOB_DEMANDA.filter((l) => l.codigo).map((l) => [l.codigo!, l]));

/** Um evento da leitura do iFood (`events:polling`), só com o que o Regem usa. */
export type EventoDoIfood = {
  id: string;
  /** O nome inteiro, quando a tabela o conhece; senão, o que veio. */
  nome: string;
  pedido: string;
  em: Date | null;
  passo: Passo;
  atencao: string | null;
  entregador: { nome: string | null; veiculo: string | null } | null;
  /** O código que o entregador pede à loja para devolver o pedido. */
  codigoDaVolta: string | null;
  motivo: string | null;
};

const texto = (v: unknown, n = 80): string | null => {
  const t = typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim() : '';
  return t ? t.slice(0, n) : null;
};
/** Só a primeira palavra, como no aviso ao cliente: do entregador do parceiro, o Regem guarda o mínimo. */
export const primeiroNome = (v: unknown): string | null => texto(v)?.split(' ')[0]?.slice(0, 40) ?? null;

/** O evento como o Regem entende. Nulo: sem o id ou sem o pedido, não há o que fazer com ele. */
export function lerEvento(cru: unknown): EventoDoIfood | null {
  const ev = (cru ?? {}) as Record<string, unknown>;
  const id = texto(ev.id, 120);
  const pedido = texto(ev.orderId, 120);
  if (!id || !pedido) return null;
  // O nome inteiro manda; o código curto só quando o nome não veio ou não é conhecido.
  const cheio = texto(ev.fullCode)?.toUpperCase() ?? null;
  const curto = texto(ev.code)?.toUpperCase() ?? null;
  const linha = (cheio && POR_NOME.get(cheio)) || (curto && (POR_CODIGO.get(curto) || POR_NOME.get(curto))) || null;
  const meta = (ev.metadata && typeof ev.metadata === 'object' ? ev.metadata : {}) as Record<string, unknown>;
  const quando = typeof ev.createdAt === 'string' ? new Date(ev.createdAt) : null;
  return {
    id,
    pedido,
    nome: linha?.nome ?? cheio ?? curto ?? 'SEM_NOME',
    em: quando && Number.isFinite(quando.getTime()) ? quando : null,
    passo: linha?.passo ?? 'nada',
    atencao: linha?.atencao ?? null,
    entregador: linha?.passo === 'aceitou' ? { nome: primeiroNome(meta.workerName), veiculo: texto(meta.workerVehicleType, 40) } : null,
    codigoDaVolta: linha?.nome === 'DELIVERY_RETURN_CODE_REQUESTED' ? texto(meta.HANDSHAKE_CODE, 20) : null,
    motivo: linha?.passo === 'cancelou' ? texto(meta.CANCEL_REASON, 200) : null,
  };
}
