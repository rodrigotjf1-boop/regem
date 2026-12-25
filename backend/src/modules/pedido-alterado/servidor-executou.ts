import { SQL, sql } from 'drizzle-orm';

// A MUDANÇA QUE O SERVIDOR DA LOJA JÁ EXECUTOU (24/12/2026, a terceira noite da loja-piloto): a nuvem pede a mudança ao servidor
// da loja pelo comando `alterar_pedido` (`edge_comando`, o id da alteração em `dados.id`); o servidor decide em até 5 minutos
// (aplica, ou recusa a que chegou tarde — `pedidaVencida`), confirma o comando (`/edge/comandos/:id/ack`, status `executado`) e a
// DECISÃO sobe pelo sincronismo. No pico, o sincronismo levou mais de 8 minutos: a rotina da nuvem lia a alteração ainda
// "pedida" e mandava ao cliente "a loja não respondeu" — de mudanças que o servidor tinha APLICADO (9 de 9 em quatro dias, cada
// uma confirmada pelo servidor entre 8 e 43 segundos depois de pedida). Com o comando executado, a decisão existe e está a
// caminho: a nuvem espera por ela até ESPERA_DA_DECISAO_EXECUTADA_MIN; sem a confirmação, vale o prazo de sempre.

/** Quanto a nuvem espera pela decisão que o servidor da loja já executou e ainda não subiu (o sincronismo no pico). */
export const ESPERA_DA_DECISAO_EXECUTADA_MIN = 30;

/** O servidor da loja confirmou que executou o comando da alteração `idDaAlteracao` (as duas colunas da consulta de quem chama). */
export function sqlServidorExecutouAPedida(tenantId: SQL, idDaAlteracao: SQL): SQL {
  return sql`exists (
    select 1 from edge_comando ec
     where ec.tenant_id = ${tenantId}
       and ec.status = 'executado'
       and ec.comando = 'alterar_pedido'
       and ec.dados->>'id' = (${idDaAlteracao})::text)`;
}
