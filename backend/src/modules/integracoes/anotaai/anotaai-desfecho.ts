import { sql, type SQL } from 'drizzle-orm';

// AS RESPOSTAS DO ANOTA AÍ QUE NÃO SÃO FALHA DO ENVIO (pedido do dono, 22/12/2026: "sumir com avisos vermelhos de erros no
// delivery que ficam no topo da página"). O aviso do painel ("⚠ N envios falharam nas últimas 24 h") acendia com respostas
// em que o pedido JÁ ESTAVA onde o Regem queria, ou em que o Anota Aí não aceita mais mudança. Medido na nuvem, 30 dias, só o
// Anota Aí: 210 "O pedido … já está finalizado." (HTTP 400) no finalizar; 61 HTTP 410 sem corpo no finalizar (todos de
// retirada já concluída no Regem); 49 "Esse pedido já foi cancelado" (HTTP 400, com a grafia "sucess") no finalizar e no
// pronto. O envio bem-sucedido do mesmo período: 63.
//
// A regra é UMA e vale nos dois lados (V74): na GRAVAÇÃO (`desfechoDoAnotaAi`, chamada pela ação do serviço) e na LEITURA do
// aviso (`sqlRespostaQueNaoEhFalhaDoAnotaAi`, para as linhas gravadas como "falhou" antes da correção). O teste confere as
// duas com as mesmas respostas.
//
//  • "já está finalizado" ao FINALIZAR → enviado (o pedido está onde o Regem queria); ao marcar PRONTO → não enviado (passou
//    do pronto, nada a marcar); ao CANCELAR → continua falha: a loja cancelou e o canal diz que concluiu — isso pede gente;
//  • "já foi cancelado" ao CANCELAR → enviado; no pronto e no finalizar → não enviado (o canal cancelou; o motivo diz para
//    conferir, porque o Regem concluiu o pedido);
//  • HTTP 410 ("Gone") no pronto e no finalizar → não enviado: o Anota Aí não aceita mais mudança neste pedido. A doc do
//    Anota Aí (anota-ai.stoplight.io, v1) não descreve o 410 [confirmar com o Anota Aí]; nos 61 casos o pedido já estava
//    concluído no Regem e o mesmo finalizar respondia 200 nos outros pedidos. No CANCELAR o 410 continua falha (o cancelamento
//    não chegou lá — dinheiro em jogo).
//  • qualquer outra resposta: segue como antes (falhou, com o HTTP e o que o canal disse).

export type AcaoDoAnotaAi = 'ready' | 'finalizar' | 'cancel';
export type DesfechoDoAnotaAi = { resultado: 'enviado' | 'nao_enviado'; motivo: string };

const JA_FINALIZADO = 'já está finalizado';
const JA_CANCELADO = 'já foi cancelado';

/** A mensagem que o Anota Aí pôs no corpo (o texto, em minúsculas), ou '' sem ela. */
export function mensagemDoAnotaAi(corpo: unknown): string {
  if (!corpo || typeof corpo !== 'object') return '';
  const c = corpo as Record<string, any>;
  const m = [c.message, c.msg, c.error, c.info?.message].find((x) => typeof x === 'string' && x.trim());
  return typeof m === 'string' ? m.toLowerCase() : '';
}

/** O corpo diz que NÃO deu: `success: false` — e a grafia `sucess: false`, que o Anota Aí também manda. */
export const recusouNoCorpo = (corpo: unknown): boolean =>
  !!corpo && typeof corpo === 'object' && ((corpo as any).success === false || (corpo as any).sucess === false);

/**
 * O desfecho de uma resposta do Anota Aí que não é falha do envio, ou `null` (segue a regra de sempre). `mensagem` = o texto
 * do canal (`mensagemDoAnotaAi`); `httpStatus` = o código da resposta.
 */
export function desfechoDoAnotaAi(acao: string, httpStatus: number | null | undefined, mensagem: string): DesfechoDoAnotaAi | null {
  const m = String(mensagem ?? '').toLowerCase();
  if (m.includes(JA_CANCELADO)) {
    return acao === 'cancel'
      ? { resultado: 'enviado', motivo: 'o pedido já estava cancelado no Anota Aí' }
      : { resultado: 'nao_enviado', motivo: 'o pedido já foi cancelado no Anota Aí — nada a mudar lá; confira a venda no Regem' };
  }
  if (m.includes(JA_FINALIZADO)) {
    if (acao === 'finalizar') return { resultado: 'enviado', motivo: 'o pedido já estava finalizado no Anota Aí' };
    if (acao === 'ready') return { resultado: 'nao_enviado', motivo: 'o pedido já está finalizado no Anota Aí — nada a marcar como pronto' };
    return null;
  }
  if (httpStatus === 410 && (acao === 'ready' || acao === 'finalizar'))
    return { resultado: 'nao_enviado', motivo: 'o Anota Aí não aceita mais mudança neste pedido (HTTP 410)' };
  return null;
}

/**
 * A MESMA regra na leitura do aviso (`lerFalhas`): verdadeiro para a linha "falhou" do Anota Aí que, pela regra de agora, não
 * é falha. O motivo gravado traz o texto do canal (`HTTP 400 — {"success":false,"message":"… já está finalizado."}`).
 * `e` = o apelido da tabela `pedido_envio` na consulta.
 */
export function sqlRespostaQueNaoEhFalhaDoAnotaAi(e: string): SQL {
  const t = sql.raw(e);
  // `coalesce(…, false)`: sem o motivo ou sem o HTTP (o tempo esgotado não tem HTTP) a conta daria nulo, e o `not` de nulo
  // TIRAVA a falha de verdade do aviso.
  return sql`coalesce((${t}.destino = 'anotaai' and (
      ${t}.motivo ilike ${`%${JA_CANCELADO}%`}
      or (${t}.acao in ('finalizar', 'ready') and ${t}.motivo ilike ${`%${JA_FINALIZADO}%`})
      or (${t}.acao in ('finalizar', 'ready') and ${t}.http_status = 410))), false)`;
}
