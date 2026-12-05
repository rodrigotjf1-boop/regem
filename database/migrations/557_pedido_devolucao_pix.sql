-- @cloud-only
-- 557 · O ATENDENTE TIRA O ITEM DO PEDIDO PAGO NO PIX E DEVOLVE SÓ O VALOR DELE (pedido do dono de 05/12/2026; protótipo
-- `mockups/regem-estorno-parcial-pix.html`, versão 1 aprovada no mesmo dia, decisões EP-1 a EP-11). A cliente pagou o pedido do
-- cardápio no Pix e, já confirmado, quis tirar um item. Até aqui o atendente passava para a equipe (decisão 4A: devolver parte
-- não existia). Agora, com o ajuste ligado, o item sai pela MESMA alteração da equipe (`DeliveryService.alterar` — a via
-- "PEDIDO ALTERADO", o KDS, o total da venda) e a devolução do valor do item (menos a parte dele no cupom — EP-2) entra numa
-- fila DURÁVEL na mesma transação; a rotina da nuvem pede ao gateway que recebeu o pedido a devolução PARCIAL, com o valor
-- explícito. Só NUVEM, como a 372/373: os gateways, o robô e os avisos deles só existem na nuvem. Na loja com servidor ligado, a
-- alteração vai "pedida"; quando a aplicada sobe, a rotina da nuvem a põe na fila (o servidor da loja não tem esta tabela).
--
-- pedido_devolucao_pix — UMA devolução por alteração (`id` = o id da alteração: repetir não gera outra). Situações: `pendente`
--   (espera a vez; com `estorno_id`, o gateway deixou EM PROCESSAMENTO e a rotina confere o desfecho) → `processando` (a réplica
--   que pegou a vez; o carimbo é `atualizado_em`) → `feito` (o gateway confirmou) ou `falhou` (3 tentativas, ou o gateway que não
--   devolve o estado: um caso URGENTE no Atendimento, na mesma transação). `desconto` = a parte do item no cupom (o que NÃO volta).
--   `cliente_avisado_em` marca a mensagem "a devolução caiu" (ou "não saiu") ao cliente — uma vez só.
-- pedido_alteracao — índice parcial das alterações APLICADAS com devolução (a rotina enfileira as que o servidor da loja aplicou).
-- robo_config.devolve_item_pix — "O atendente devolve no Pix o item tirado de pedido pago" (Atendimento › Ajustes, grupo
--   "Pedido alterado"). Nasce DESLIGADO (EP-10): o dono liga depois do teste com um Pix de verdade.
--
-- Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente.
set local lock_timeout = '5s';

create table if not exists pedido_devolucao_pix (
  id                 uuid primary key,                    -- = o id da alteração (pedido_alteracao.id)
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid,
  pedido_id          uuid not null references pedido_externo(id) on delete cascade,
  telefone           text,                                -- o da conversa (para avisar o cliente); sem conversa, o do pedido
  via                text,                                -- cloud | evolution (a via da conversa)
  descricao          text not null,                       -- "1x X-Bacon" (o que o caso e o cliente leem)
  valor              numeric(12, 2) not null,             -- o que volta ao cliente
  desconto           numeric(12, 2) not null default 0,   -- a parte do item no cupom (fica com a loja)
  provedor           text not null,                       -- mercadopago | pagseguro | rede (o gateway que recebeu o pedido)
  situacao           text not null default 'pendente',
  tentativas         integer not null default 0,
  estorno_id         text,                                -- o protocolo da devolução no gateway
  protocolo_em       timestamptz,
  devolvido          numeric(12, 2),                      -- o que o gateway diz que voltou (quando diz)
  erro               text,                                -- o motivo da última falha (sem segredo)
  cliente_avisado_em timestamptz,
  feito_em           timestamptz,
  criado_em          timestamptz not null default clock_timestamp(),
  atualizado_em      timestamptz not null default clock_timestamp(),
  constraint ck_pedido_devolucao_pix_valor check (valor > 0),
  constraint ck_pedido_devolucao_pix_desconto check (desconto >= 0),
  constraint ck_pedido_devolucao_pix_situacao check (situacao in ('pendente', 'processando', 'feito', 'falhou'))
);
-- A rotina (de 30 em 30 s, todas as lojas numa consulta) lê só as que esperam.
create index if not exists idx_pedido_devolucao_pix_fila on pedido_devolucao_pix (atualizado_em)
  where situacao in ('pendente', 'processando');
-- As devoluções do pedido: o estorno do cancelamento espera as abertas e pede só o resto (EP-7).
create index if not exists idx_pedido_devolucao_pix_pedido on pedido_devolucao_pix (pedido_id);
-- O aviso ao cliente que falta (feito ou falhou, ainda sem `cliente_avisado_em`).
create index if not exists idx_pedido_devolucao_pix_aviso on pedido_devolucao_pix (atualizado_em)
  where situacao in ('feito', 'falhou') and cliente_avisado_em is null;
alter table pedido_devolucao_pix enable row level security;

-- As alterações APLICADAS que pediram a devolução (o servidor da loja aplica; a nuvem enfileira quando a linha sobe).
create index if not exists idx_pedido_alteracao_devolve_pix on pedido_alteracao (created_at)
  where situacao = 'aplicada' and (pedido ->> 'devolverNoPix') is not null;

alter table robo_config add column if not exists devolve_item_pix boolean not null default false;

-- Conferência (no mesmo Run): a tabela (com RLS), os índices e a coluna.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as ok
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname = 'pedido_devolucao_pix'
union all
select 'indice', i.indexname, 'true'
  from pg_indexes i
 where i.schemaname = current_schema()
   and i.indexname in ('idx_pedido_devolucao_pix_fila', 'idx_pedido_devolucao_pix_pedido', 'idx_pedido_devolucao_pix_aviso',
                       'idx_pedido_alteracao_devolve_pix')
union all
select 'coluna', 'robo_config.devolve_item_pix',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'robo_config'
                  and column_name = 'devolve_item_pix' and data_type = 'boolean')::text
 order by 1, 2;
