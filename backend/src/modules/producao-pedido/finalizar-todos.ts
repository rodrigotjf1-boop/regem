// O "FINALIZAR TODOS" DO KDS — o que a tela manda e a regra das etapas da loja (auditoria do KDS, prompt único, rodada 1,
// 03/12/2026).
//
// KDS-R1-43 (ALTA): a tela A, filtrada em "A iniciar", mandava só os IDs dos cartões. Entre a leitura e o lote, a tela B
// iniciou um deles; o servidor relia a etapa ATUAL e levava o cartão de "em preparo" a "pronto" e a "entregue" — dois
// avanços e um concluído que ninguém viu (o toque individual, que leva a etapa vista, recebia 409). Agora cada cartão vai
// com a etapa, a estação e a revisão do conteúdo que a tela VIU; o 1º avanço confere as três na gravação condicional e o
// cartão que mudou fica onde está, devolvido como "parado" com o motivo (V141, V149, V150).
//
// KDS-R1-51 (BAIXA): a rota cortava a lista em 500 sem dizer — o 501º ficava em preparo e nem aparecia na resposta. Agora a
// lista acima do limite é recusada (400) ANTES de qualquer avanço; a tela manda em partes de até 500 (`lib/kds-fila.ts`,
// o MESMO número — o `check:kds` compara).
//
// (KDS-R1-44, a próxima etapa da loja, mora em `common/etapas-do-kds.ts` — puro, para a tela comparar no check.)

import { BadRequestException } from '@nestjs/common';
import { lerRevisaoDoCartao } from './revisao-do-cartao';

/** Quantos cartões um "Finalizar todos" leva por vez (a tela manda em partes). O MESMO de `frontend/src/lib/kds-fila.ts`. */
export const LIMITE_DO_FINALIZAR = 500;

/** As etapas em andamento — as que a tela pode mostrar com ação (o cancelado e o entregue não entram no lote). */
const ETAPAS_VIVAS = new Set(['recebido', 'preparo', 'pronto']);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** O cartão como a tela o viu na hora do "Finalizar todos". */
export type CartaoVisto = { id: string; de: string; destino: string | null; revisao: string | null };

/**
 * O corpo do `POST /producao/fila/limpar` (V158 — só o que a tela e o Mister mandam de fato, cada um com o valor exato):
 *  • `cartoes` (a tela de hoje): `[{ id, de, destino, revisao }]` — o id (uuid), a etapa viva vista, a estação vista (uuid ou
 *    null) e a revisão do conteúdo vista (a do toque, `lerRevisaoDoCartao`);
 *  • `ids` (a tela antiga, e a de hoje junto com `cartoes` — a API antiga lê só `ids`, e sem eles ela limparia a fila
 *    inteira): lista de uuids; com `cartoes`, os MESMOS ids;
 *  • nenhum dos dois (o Mister, com PIN): a fila inteira do KDS, como sempre.
 * Fora disso, 400 com o motivo antes de qualquer avanço — inclusive a lista acima do limite (KDS-R1-51: antes, cortada calada).
 *
 * A porta (V158) — campo × quem manda × regra × teste (`finalizar-todos.spec.ts`):
 *   ids       · tela antiga, tela de hoje · lista de uuid, até 500; não-lista ou não-uuid → 400   · "recusa (400) ids…", "501 ids"
 *   cartoes   · tela de hoje             · lista até 500 de { id uuid, de recebido|preparo|pronto,
 *                                          destino uuid|null, revisao data|null }, sem repetir;
 *                                          com `ids`, os MESMOS                                 · "recusa (400) …" (uma linha por regra)
 *   (nenhum)  · o Mister (`tarefas-abertas.ts`, PIN) · a fila inteira do KDS                     · "o Mister (sem lista)…"
 * `canal`, `setorId`, `equipamentoId` e `unidadeId` são lidos no controlador como antes (filtros da fila).
 */
export function lerPedidoDoFinalizar(dto: unknown): { ids?: string[]; cartoes?: CartaoVisto[] } {
  const corpo = dto && typeof dto === 'object' ? (dto as Record<string, unknown>) : {};
  const tem = (k: string) => Object.prototype.hasOwnProperty.call(corpo, k) && corpo[k] !== undefined && corpo[k] !== null;
  const acimaDoLimite = (n: number) =>
    new BadRequestException(
      `São ${n} cartões; o "Finalizar todos" leva no máximo ${LIMITE_DO_FINALIZAR} por vez. Nada foi finalizado: atualize a tela e tente de novo.`,
    );
  let ids: string[] | undefined;
  if (tem('ids')) {
    const v = corpo.ids;
    if (!Array.isArray(v)) throw new BadRequestException('A lista de cartões do "Finalizar todos" é inválida.');
    if (v.length > LIMITE_DO_FINALIZAR) throw acimaDoLimite(v.length);
    if (v.some((x) => typeof x !== 'string' || !UUID_RE.test(x))) throw new BadRequestException('Cartão inválido na lista do "Finalizar todos".');
    ids = v as string[];
  }
  if (!tem('cartoes')) return ids ? { ids } : {};
  const v = corpo.cartoes;
  if (!Array.isArray(v)) throw new BadRequestException('A lista de cartões do "Finalizar todos" é inválida.');
  if (v.length > LIMITE_DO_FINALIZAR) throw acimaDoLimite(v.length);
  const vistos = new Set<string>();
  const cartoes: CartaoVisto[] = v.map((c) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw new BadRequestException('Cartão inválido na lista do "Finalizar todos".');
    const x = c as Record<string, unknown>;
    if (typeof x.id !== 'string' || !UUID_RE.test(x.id)) throw new BadRequestException('Cartão inválido na lista do "Finalizar todos".');
    if (vistos.has(x.id)) throw new BadRequestException('Cartão repetido na lista do "Finalizar todos".');
    vistos.add(x.id);
    if (typeof x.de !== 'string' || !ETAPAS_VIVAS.has(x.de)) throw new BadRequestException('Etapa do cartão inválida no "Finalizar todos".');
    if (x.destino !== null && (typeof x.destino !== 'string' || !UUID_RE.test(x.destino)))
      throw new BadRequestException('Estação do cartão inválida no "Finalizar todos".');
    if (!Object.prototype.hasOwnProperty.call(x, 'revisao')) throw new BadRequestException('Revisão do cartão inválida.');
    const revisao = lerRevisaoDoCartao(x) ?? null;
    return { id: x.id, de: x.de, destino: (x.destino as string | null) ?? null, revisao };
  });
  if (ids && (ids.length !== cartoes.length || ids.some((id) => !vistos.has(id))))
    throw new BadRequestException('A lista de cartões do "Finalizar todos" não confere.');
  return { ids: cartoes.map((c) => c.id), cartoes };
}
