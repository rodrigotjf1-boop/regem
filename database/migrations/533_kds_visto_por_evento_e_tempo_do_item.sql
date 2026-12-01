-- 533 — o "VISTO" DO CARTÃO DIZ QUAL EVENTO A TELA CONFIRMOU, e o ITEM guarda o tempo de preparo dele (auditoria do KDS,
-- rodada 4, 30/11/2026 — KDS-R1-02 e KDS-R4-05).
--
-- producao_pedido.visto_evento / visto_revisao — KDS-R1-02 (loja sem conexão): Ana viu na loja a alteração das 21h14 e deu o
--   Visto às 21h19 (relógio da loja); na nuvem, uma NOVA alteração (ou o cancelamento) das 21h17. Ao reconectar, a comparação
--   pela hora (`visto_em >= alterado_em`) dava a alteração das 21h17 por vista — o aviso se apagava, ou o cancelado saía da fila
--   nas duas pontas, sem ninguém ter visto. Agora o Visto grava O QUE a tela confirmou: `visto_evento` ('alteracao' ou
--   'cancelado') e `visto_revisao` (a hora da alteração confirmada — o `alterado_em` do cartão naquele momento; no cancelado, o
--   `cancelado_em`). Vista = o Visto do MESMO evento e da mesma revisão (ou mais nova) que a fila mostra; o Visto de antes desta
--   migration (sem o evento) continua valendo pela hora, como antes. O sync mescla as quatro colunas do Visto juntas (o recibo do
--   evento mais novo vence — `mescla-do-kds.mjs` e `sync.service`).
-- producao_pedido_item.tempo_preparo_min — KDS-R4-05: o prato de 25 min acrescentado por alteração a um cartão com um chá de 5 min
--   ficava com o prazo de 5 (o cartão só calculava o tempo ao nascer). A alteração agora recalcula o MAIOR tempo dos itens vivos
--   (acréscimos e retiradas); o tempo de CADA item fica gravado no item, para a retirada não depender do catálogo de depois.
--
-- Vale nos DOIS lados (nuvem e servidor da loja): as tabelas sincronizam (`select *`), não é só da nuvem.
-- Idempotente; só acrescenta colunas (nada que apague objeto — LIC-171).
set local lock_timeout = '5s';

alter table if exists producao_pedido add column if not exists visto_evento text;
alter table if exists producao_pedido add column if not exists visto_revisao timestamptz;
alter table if exists producao_pedido_item add column if not exists tempo_preparo_min integer;

-- Conferência no MESMO Run: `ok` tem de vir true — as três colunas existem.
select (x.evento and x.revisao and x.tempo) as ok, x.*
  from (
    select
      exists (select 1 from information_schema.columns c
               where c.table_schema = current_schema() and c.table_name = 'producao_pedido' and c.column_name = 'visto_evento') as evento,
      exists (select 1 from information_schema.columns c
               where c.table_schema = current_schema() and c.table_name = 'producao_pedido' and c.column_name = 'visto_revisao') as revisao,
      exists (select 1 from information_schema.columns c
               where c.table_schema = current_schema() and c.table_name = 'producao_pedido_item' and c.column_name = 'tempo_preparo_min') as tempo
  ) x;
