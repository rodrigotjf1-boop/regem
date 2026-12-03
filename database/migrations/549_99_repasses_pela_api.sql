-- @cloud-only
-- 549 — OS REPASSES DA 99 PELA FINANCIAL API, etapa R4a da versão 8 do Mister (protótipo `mockups/regem-mister-v8.html`,
-- aba "Na loja": a fonte da 99 em Financeiro › Banco e repasses; decisões V8-1 a V8-7 em `docs/plano-mister.md`).
-- A nuvem lê, de 6 em 6 horas, a fatura de cada pedido (`getShopBillDetail`) e os repasses semanais (`getShopBillWeek`)
-- da loja na 99; cada repasse entra na lista como "Esperado" até casar com o crédito do extrato do banco.
-- Só o presidente vê (a recusa é no servidor).
--
-- repasse_99_leitura — a situação da leitura de cada integração da 99: quando lê de novo, quem está lendo (a vez é
--                      reservada por gravação condicional, V151), até que dia as faturas foram lidas, o último erro.
-- repasse_99_semana  — cada repasse semanal: o id da 99, o dia do depósito, o valor, o período de vendas e os ids dos
--                      dias que ele paga. `lancamento_id` = o crédito do extrato que casou (um crédito, um repasse).
-- repasse_99_pedido  — cada linha da fatura por pedido (venda, estorno, despesa fora de pedido…), em centavos e com o
--                      sinal da 99 (negativo = cobrado da loja). A chave única é o resumo da própria linha (V113).
--
-- ⚠️ SÓ NUVEM: as três tabelas estão em SO_NUVEM no sync-daemon. RLS ligada e SEM política (como as do Banco e repasses).
-- Idempotente; nada que apague objeto (V9, LIC-171). Carimbos com clock_timestamp() (ERR-379).
set local lock_timeout = '5s';

create table if not exists repasse_99_leitura (
  integracao_id   uuid primary key references integracao(id) on delete cascade,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid,
  proxima_em      timestamptz not null default clock_timestamp(),
  rodando_desde   timestamptz,                          -- a vez reservada; vence sozinha depois de 15 min
  rodando_por     text,                                 -- a marca da tentativa que reservou
  lido_em         timestamptz,                          -- a última leitura que terminou inteira
  faturas_ate     date,                                 -- o último dia das faturas lido com sucesso
  pedidos_lidos   integer not null default 0,           -- linhas da fatura na última leitura
  semanas_lidas   integer not null default 0,           -- repasses semanais na última leitura
  erro_em         timestamptz,
  erro_codigo     text,                                 -- o errno da 99, o HTTP ou "rede"
  erro_motivo     text,
  falhas          integer not null default 0,           -- seguidas; a espera cresce com elas
  criado_em       timestamptz not null default clock_timestamp(),
  atualizado_em   timestamptz not null default clock_timestamp()
);
alter table repasse_99_leitura enable row level security;
create index if not exists repasse_99_leitura_proxima_idx on repasse_99_leitura (proxima_em);

create table if not exists repasse_99_semana (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid,
  integracao_id        uuid,                            -- sem FK: o histórico fica se a loja desligar a 99
  week_payment_id      text not null,
  saque_em             date,                            -- withdrawDate: o dia do depósito
  valor_centavos       bigint not null,                 -- withdrawAmount
  valor_cnpj_centavos  bigint,                          -- cnpjWithdrawAmount: o total do CNPJ no depósito
  cerc_centavos        bigint,                          -- cercAmount: a parte retida pela registradora (CERC)
  periodo_de           date,                            -- settleStartDate
  periodo_ate          date,                            -- settleEndDate
  moeda                text,
  responsavel          text,                            -- liability
  dias                 jsonb not null default '[]',     -- [{ "id": dayPaymentId, "valor": centavos }]
  lancamento_id        uuid references banco_lancamento(id) on delete set null,
  casado_em            timestamptz,
  lido_em              timestamptz not null default clock_timestamp(),
  atualizado_em        timestamptz not null default clock_timestamp()
);
alter table repasse_99_semana enable row level security;
create unique index if not exists repasse_99_semana_id_uq on repasse_99_semana (tenant_id, week_payment_id);
-- Um crédito do extrato casa com UM repasse (duas rotinas ao mesmo tempo esbarram aqui — 23505, V24).
create unique index if not exists repasse_99_semana_lancamento_uq on repasse_99_semana (lancamento_id)
  where lancamento_id is not null;
create index if not exists repasse_99_semana_lista_idx on repasse_99_semana (tenant_id, saque_em desc);

create table if not exists repasse_99_pedido (
  id                           uuid primary key default gen_random_uuid(),
  tenant_id                    uuid not null references empresa(id) on delete cascade,
  unidade_id                   uuid,
  integracao_id                uuid,
  chave                        text not null,           -- resumo da linha: pedido + tipo + instante + repasse + ordem
  pedido_99                    text,                    -- orderId (texto: o número não cabe no JSON sem perder dígito)
  tipo                         smallint not null,       -- orderType: 1 venda, 2 estorno, 3/4 estorno parcial, 5 despesa…
  entrega                      smallint,                -- deliveryType: 0 sem entrega, 1 da 99, 2 da loja
  ocorrido_em                  timestamptz,             -- businessTs
  cancelado_em                 timestamptz,             -- cancelTs
  refeicao_centavos            bigint,                  -- mealOriginalAmount
  promocao_loja_centavos       bigint,                  -- shopActivityOutcome
  promocao_99_centavos         bigint,                  -- shopActivitySubsidy
  entrega_loja_centavos        bigint,                  -- shopDeliveryAmount
  gorjeta_centavos             bigint,                  -- shopPreTips
  entrega_gratis_loja_centavos bigint,                  -- freeDeliveryOutcome: a campanha de entrega grátis, paga pela loja
  entrega_gratis_99_centavos   bigint,                  -- freeDeliverySubsidy: o que a 99 devolve dela
  comissao_base_centavos       bigint,                  -- commissionBaseAmount
  comissao_taxa                integer,                 -- commissionRate: porcentagem × 100 (3500 = 35%)
  comissao_centavos            bigint,                  -- commissionAmount
  comissao_subsidio_centavos   bigint,                  -- commissionSubsidyAmount
  logistica_centavos           bigint,                  -- b2pDeliveryAmount: a entrega da 99 cobrada da loja
  taxa_pagamento_centavos      bigint,                  -- payCommissionAmount
  pedido_minimo_centavos       bigint,                  -- minValueDifferenceAmount
  pedido_centavos              bigint,                  -- orderAmount
  repasse_centavos             bigint not null,         -- settlementAmount: o que a linha soma ao repasse
  repasse_previsto_em          date,                    -- expectSettleDate
  dia_pagamento_id             text,                    -- dayPaymentId: liga a linha ao repasse da semana
  bruto                        jsonb not null default '{}', -- a linha como a 99 mandou (os campos sem coluna)
  lido_em                      timestamptz not null default clock_timestamp(),
  atualizado_em                timestamptz not null default clock_timestamp()
);
alter table repasse_99_pedido enable row level security;
create unique index if not exists repasse_99_pedido_chave_uq on repasse_99_pedido (tenant_id, chave);
create index if not exists repasse_99_pedido_dia_idx on repasse_99_pedido (tenant_id, dia_pagamento_id);
create index if not exists repasse_99_pedido_quando_idx on repasse_99_pedido (tenant_id, ocorrido_em desc);

comment on table repasse_99_semana is 'Repasses da 99 pela Financial API (mig 549): cada repasse semanal; lancamento_id = o crédito do extrato';
comment on table repasse_99_pedido is 'Repasses da 99 pela Financial API (mig 549): a fatura por pedido, em centavos, com o sinal da 99';
comment on table repasse_99_leitura is 'Repasses da 99 pela Financial API (mig 549): a situação da leitura de cada integração';

-- Conferência (no mesmo Run): as três tabelas, com RLS ligada e os índices únicos.
select c.relname as tabela,
       c.relrowsecurity as rls,
       (select count(*) from pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname) as politicas,
       (select count(*) from pg_index i where i.indrelid = c.oid and i.indisunique) as indices_unicos
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema()
   and c.relkind = 'r'
   and c.relname in ('repasse_99_leitura', 'repasse_99_semana', 'repasse_99_pedido')
 order by c.relname;
