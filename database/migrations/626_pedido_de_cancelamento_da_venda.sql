-- 626 — O PEDIDO DE CANCELAMENTO DA VENDA (pedido do dono, 26/12/2026: "a tela de cupons tem que ficar disponível para execução, se
-- não ela não consegue pedir um cancelamento para alguém depois autorizar").
--
-- Quem não cancela sozinho PEDE o cancelamento de uma venda fechada, com o motivo; a venda continua valendo até um gerente ou o
-- presidente autorizar (aí ela é cancelada pelo caminho de sempre) ou recusar (o pedido sai).
--
-- comanda.cancelamento_pedido_em      — quando pediram; null = ninguém pediu.
-- comanda.cancelamento_pedido_por_id  — quem pediu.
-- comanda.cancelamento_pedido_motivo  — o motivo que a pessoa escreveu.
-- A venda cancelada guarda as três (quem pediu); a recusa e a desistência as limpam, e a trilha fica na auditoria.
--
-- Na própria venda, e não numa tabela nova: ela já sincroniza nos dois sentidos, e quem pede no caixa e quem autoriza de fora veem a
-- mesma linha. Colunas sem padrão e sem trava: a venda que sobe de uma loja em versão antiga continua entrando.
--
-- NÃO é só da nuvem: o servidor da loja lê e grava aqui. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente.
set local lock_timeout = '5s';

alter table comanda add column if not exists cancelamento_pedido_em timestamptz;
alter table comanda add column if not exists cancelamento_pedido_por_id uuid;
alter table comanda add column if not exists cancelamento_pedido_motivo text;

-- Só os pedidos em aberto: a lista do topo de Cupons.
create index if not exists idx_comanda_cancelamento_pedido
  on comanda (tenant_id, cancelamento_pedido_em)
  where cancelamento_pedido_em is not null and status = 'fechada';

-- Conferência no MESMO Run: `ok` tem de vir true.
select count(*) = 3 and to_regclass(current_schema() || '.idx_comanda_cancelamento_pedido') is not null as ok
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'comanda'
   and column_name in ('cancelamento_pedido_em', 'cancelamento_pedido_por_id', 'cancelamento_pedido_motivo');
