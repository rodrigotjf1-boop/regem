-- @cloud-only
-- 544 — O CONTADOR DIÁRIO DO ATENDENTE VIRTUAL (Q1b, fase D2 do `docs/plano-atendente-qualidade.md`; protótipo
-- `mockups/regem-desempenho-atendente.html` v2, aprovado pelo dono em 01/12/2026 — DS-4: "o histórico longo e a loja em tudo").
--
-- atendente_dia — um contador por DIA (no fuso da operação), por empresa, LOJA e CANAL, com o que o motor do Regem respondeu:
--   as conversas (um cliente num dia — DS-2), as respostas, as falhas, os áudios recebidos e o tempo de cada resposta em
--   segundos (a lista, para a mediana e os 90% saírem exatos em qualquer período). SEM texto e sem telefone de cliente.
--   A loja sai pelo cardápio da conversa (o token que a mensagem leva); sem ele, a linha fica sem loja.
--   Quem grava é a rotina da nuvem (`ContadorDoAtendenteService`), que RECALCULA hoje e ontem a cada 5 minutos a partir do
--   que já é gravado (`atendente_resposta`, que a nuvem guarda 30 dias) — idempotente (a chave única), nunca soma em cima.
--   Guardado 13 meses (a mesma rotina apaga o que passou).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro; a tabela entra em `SO_NUVEM` no `sync-daemon.mjs` (V21).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 519 e a 522).
set local lock_timeout = '5s';

create table if not exists atendente_dia (
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid,                                    -- a loja da conversa (null = sem loja: a mensagem não trouxe o cardápio)
  canal             text not null,                           -- whatsapp | ifood | 99 | instagram | messenger
  dia               date not null,                           -- no fuso da operação (America/Sao_Paulo)
  conversas         integer not null default 0,              -- clientes distintos que o atendente respondeu no dia
  respondidas       integer not null default 0,
  falhas            integer not null default 0,
  audios_recebidos  integer not null default 0,
  segundos          integer[] not null default '{}',         -- o tempo de cada resposta respondida, do recebido ao respondido
  atualizado_em     timestamptz not null default now()
);
-- Uma linha por empresa, loja, canal e dia (a rotina recalcula e regrava a mesma linha).
create unique index if not exists uq_atendente_dia
  on atendente_dia (tenant_id, (coalesce(unidade_id, '00000000-0000-0000-0000-000000000000'::uuid)), canal, dia);
-- A leitura por período da empresa e a limpeza dos 13 meses.
create index if not exists ix_atendente_dia_empresa_dia on atendente_dia (tenant_id, dia);
create index if not exists ix_atendente_dia_dia on atendente_dia (dia);
alter table atendente_dia enable row level security;

comment on table atendente_dia is 'Atendente (mig 544): o contador diário por empresa, loja e canal — só nuvem, sem texto de cliente, 13 meses';

-- Conferência no mesmo Run (LIC-171): a tabela, as colunas e a chave única.
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'atendente_dia'
         and column_name in ('tenant_id', 'unidade_id', 'canal', 'dia', 'conversas', 'respondidas', 'falhas', 'audios_recebidos', 'segundos')) <> 9 then
    raise exception 'mig 544: atendente_dia incompleta';
  end if;
  if not exists (select 1 from pg_indexes where schemaname = current_schema() and indexname = 'uq_atendente_dia') then
    raise exception 'mig 544: falta a chave única de atendente_dia';
  end if;
end $$;
