-- 535 — A COBRANÇA DA MAQUININHA RESERVADA POR PARCELA DA VENDA (auditoria do Financeiro, rodada 10, 01/12/2026 — FIN-R10-01).
-- Número final (533 da regen-d7, 534 da regen-f3/regen-40), conferido na origin/main antes de aplicar.
--
-- FIN-R10-01: a venda de R$ 45,90 com R$ 20,00 já aprovados e a 2ª parcela em aberto voltava em DUAS abas (a aba duplicada copia a
-- sessão do navegador). Retomada nas duas, cada aba mandava a 2ª parcela com uma chave de cobrança diferente (a chave leva um
-- sufixo por tentativa); o servidor deduplicava só a chave INTEIRA e aceitava as duas — o pinpad aprovaria R$ 71,80 para uma venda
-- de R$ 45,90. Agora a cobrança guarda a CHAVE DA VENDA e a PARCELA (a posição da parte) que vêm na chave dela; a criação, com a
-- trava da transação por empresa, venda e parcela, reaproveita a cobrança em curso ou aprovada da mesma parcela, só cria outra
-- depois da recusa confirmada (negada ou cancelada) e recusa a cobrança nova de uma venda já registrada.
--
-- Sem índice ÚNICO de propósito (V24): a tabela sobe do servidor da loja para a nuvem; a regra mora na trava da transação de quem
-- cria. O índice abaixo só acelera a procura. Colunas novas, nulas (as cobranças antigas e as do PDV sem chave ficam como estão).
--
-- Idempotente; não apaga nada. Vale nos DOIS lados (nuvem e servidor da loja). Na nuvem, ANTES do merge (o servidor da loja sobe
-- as colunas novas com a cobrança).
set local lock_timeout = '5s';

alter table pagamento_tef add column if not exists chave_venda text;
alter table pagamento_tef add column if not exists parcela integer;
create index if not exists idx_pagamento_tef_parcela_da_venda
  on pagamento_tef (tenant_id, chave_venda, parcela) where chave_venda is not null;

-- Conferência (no mesmo Run): as duas colunas e o índice.
select 'coluna' as o_que, c.column_name || ' ' || c.data_type as nome
  from information_schema.columns c
 where c.table_schema = current_schema() and c.table_name = 'pagamento_tef' and c.column_name in ('chave_venda', 'parcela')
union all
select 'indice', i.indexname
  from pg_indexes i
 where i.schemaname = current_schema() and i.indexname = 'idx_pagamento_tef_parcela_da_venda';
