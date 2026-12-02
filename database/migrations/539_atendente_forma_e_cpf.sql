-- @cloud-only
-- 539_atendente_forma_e_cpf.sql — A FORMA DE PAGAMENTO E O CPF NA NOTA PELO ATENDENTE (C14 e E4 da Q3 do
-- docs/plano-atendente-qualidade.md; protótipo `mockups/regem-forma-pagamento-cpf.html` v2, aprovado pelo dono em 01/12/2026
-- com as recomendadas — "é coisa que o atendente virtual resolve").
--
--  • robo_config.muda_forma — "O cliente muda a forma de pagamento pelo atendente" (grupo "Pedido alterado" de Delivery ›
--    Configurações › Atendimento). LIGADO de fábrica (o protótipo): o atendente troca a forma de pagar na entrega (dinheiro,
--    cartão, vale-refeição) e divide em duas, com a conferência do cliente; desligado, vai para a equipe.
--  • robo_config.troca_nota_cpf — "O atendente troca a nota para pôr o CPF". LIGADO de fábrica: com a nota emitida há até 30
--    minutos, o atendente cancela e emite de novo com o CPF; desligado, a equipe (a fase P1c usa).
--
-- Só as colunas: a forma na porta grava nas colunas que o pedido já tem (`pagamentos` da mig 241, `troco_para`,
-- `forma_pagamento`) pela mesma alteração da equipe (mig 362).
-- Só NUVEM (robo_config é @cloud-only — mig 342). Aditiva e idempotente; nada que apague objeto (V9, LIC-171).
set local lock_timeout = '5s';

alter table if exists robo_config add column if not exists muda_forma boolean not null default true;
alter table if exists robo_config add column if not exists troca_nota_cpf boolean not null default true;

-- Conferência (no mesmo Run, V9): as duas colunas, ligadas de fábrica.
select column_name as o_que, column_default as detalhe
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'robo_config' and column_name in ('muda_forma', 'troca_nota_cpf')
 order by column_name;
