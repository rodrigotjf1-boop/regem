import { sql, type SQL } from 'drizzle-orm';

/**
 * A ENTREGA MARCADA TARDE (noite de 22/12/2026, ERR-1891). O entregador nem sempre marca "entregue" na porta: a loja marca no
 * acerto, horas depois — e o cliente recebia "Seu pedido foi entregue", "Chegou tudo certo?" e o pedido de nota de madrugada,
 * de 2 a 7 horas depois de ter comido (15 de 34 perguntas da noite; a última às 02:23). Passou de 2 horas entre a saída e a
 * marca, a mensagem ao cliente sobre a chegada NÃO sai pelo WhatsApp (o aviso no cardápio online fica: é o histórico dele).
 *
 * Uma regra só, aqui, para o aviso de status (`DeliveryService.enviarAvisoStatus`), a conferência da entrega
 * (`ConferirEntregaProcessor`) e o pedido de nota (`PedirAvaliacaoProcessor`). Sem a hora da saída (retirada, pedido antigo),
 * não há como saber: vale a mensagem de sempre.
 */
export const ENTREGA_MARCADA_TARDE_MIN = 120;

/** O motivo que fica no registro do aviso (`pedido_envio`) quando a mensagem não sai por esta regra. */
export const MOTIVO_ENTREGA_MARCADA_TARDE =
  'a entrega foi marcada mais de 2 h depois da saída — o cliente já tinha recebido; a mensagem não sai tão tarde';

function msDe(v: unknown): number | null {
  if (v == null || v === '') return null;
  const t = v instanceof Date ? v.getTime() : new Date(String(v)).getTime();
  return Number.isFinite(t) ? t : null;
}

/** A marca de entregue (`marcadoEm`) veio mais de 2 horas depois da saída (`despachadoEm`)? Sem uma das duas: não. */
export function entregaMarcadaTarde(despachadoEm: unknown, marcadoEm: unknown): boolean {
  const saiu = msDe(despachadoEm);
  const marcou = msDe(marcadoEm);
  if (saiu == null || marcou == null) return false;
  return marcou - saiu > ENTREGA_MARCADA_TARDE_MIN * 60_000;
}

/** O motivo que fica no registro do aviso (`pedido_envio`) quando o "Pedido cancelado" não sai por esta regra. */
export const MOTIVO_CANCELADO_TARDE =
  'o pedido foi cancelado mais de 2 h depois de ficar pronto ou de sair para a entrega (o acerto do fechamento) — a mensagem não sai tão tarde';

/**
 * O CANCELAMENTO MARCADO TARDE (madrugada de 23/12/2026, ERR-1899). A retirada que o cliente não buscou é cancelada no fechamento,
 * horas depois do pronto — e o cliente recebia "Pedido cancelado" às 05:43, de três pedidos prontos entre 23:00 e 03:17. A mesma
 * regra da entrega marcada tarde (LIC-993): passou de 2 horas entre o pronto (`prontoEm`) e o cancelamento (`canceladoEm`), o
 * WhatsApp não sai; o aviso no cardápio online fica (é o histórico). Sem o pronto (cancelado em produção, na análise): vale a
 * mensagem de sempre.
 *
 * O pedido que SAIU para a entrega conta da saída (`despachadoEm`), nunca do pronto (ERR-2037): pronto às 20:00, saiu às 21:50 e
 * cancelado às 22:10 tem o cliente em casa esperando — é ele quem precisa saber.
 */
export function canceladoTardeDepoisDoPronto(prontoEm: unknown, canceladoEm: unknown, despachadoEm?: unknown): boolean {
  const desde = msDe(despachadoEm) ?? msDe(prontoEm);
  const cancelou = msDe(canceladoEm);
  if (desde == null || cancelou == null) return false;
  return cancelou - desde > ENTREGA_MARCADA_TARDE_MIN * 60_000;
}

/**
 * A mesma regra em SQL, para o `where` das rotinas (V84: a condição do pulo no `where`, nunca depois do `limit`). `p` = o
 * apelido de `pedido_externo` na consulta. A marca é o `entregue_em` (o "entregue" de verdade) ou, sem ele, o `concluido_em`.
 */
export function sqlEntregaMarcadaNaHora(p: string): SQL {
  if (!/^[a-z_][a-z0-9_]*$/.test(p)) throw new Error('apelido inválido');
  const a = sql.raw(p);
  return sql`(${a}.despachado_em is null
       or coalesce(${a}.entregue_em, ${a}.concluido_em) <= ${a}.despachado_em + make_interval(mins => ${ENTREGA_MARCADA_TARDE_MIN}))`;
}
