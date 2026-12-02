-- @cloud-only
-- 543 — A AVALIAÇÃO AUTOMÁTICA DO ATENDENTE VIRTUAL (Q1 do `docs/plano-atendente-qualidade.md`; protótipo
-- `mockups/regem-avaliacao-atendente.html`, aprovado pelo dono em 01/12/2026 — AV-1 a AV-7; fase A2, a rodada).
--
-- atendente_avaliacao — cada RODADA da avaliação: um cliente simulado (IA) conversa com o atendente, numa empresa de avaliação
--   de verdade no banco da nuvem (o pedido, a mudança, o cancelamento e o caso são de verdade; nada é enviado — o transporte
--   reconhece a empresa e guarda a resposta), uma situação do catálogo por conversa (`atendente/avaliacao/catalogo.ts`). Guarda a
--   versão das instruções e das ferramentas naquela hora, as três notas de cada situação (resolveu — conferido no BANCO; passou à
--   equipe só quando devia, com o nível; a conversa — pela juíza, 0 a 10, com a justificativa), o andamento e o custo medido (os
--   tokens do atendente, do cliente simulado e da juíza).
--   É dado da DISTRIBUIÇÃO: sem `tenant_id` — nenhuma loja aparece aqui, e nunca vai para a loja. Os textos são da conversa
--   SIMULADA (o cliente é uma IA), nunca de cliente de loja.
--   Uma rodada de cada vez (o índice único parcial); a que ficou "rodando" depois de o processo cair vence pelo tempo (a regra é
--   do serviço, V80) e não trava a próxima.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. Sem `tenant_id`: não entra na classificação do sync-daemon.
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 424).
set local lock_timeout = '5s';

create table if not exists atendente_avaliacao (
  id                   uuid primary key default gen_random_uuid(),
  situacao             text not null default 'rodando',        -- rodando | terminou | falhou | interrompida
  iniciada_em          timestamptz not null default clock_timestamp(),
  terminada_em         timestamptz,
  pedida_por           text,                                   -- o nome de quem pediu no console
  versao               text not null,                          -- a versão das instruções e do fluxo e a impressão das ferramentas
  modelo               text not null,                          -- o modelo do atendente
  modelo_cliente       text,                                   -- o do cliente simulado
  modelo_juiza         text,                                   -- o da juíza
  total                smallint not null,                      -- quantas situações a rodada tem
  feitas               smallint not null default 0,            -- quantas já conversaram (o andamento)
  resolveu             smallint not null default 0,            -- quantas resolveram (conferido no banco)
  equipe_certa         smallint not null default 0,            -- quantas passaram à equipe só quando deviam, com o nível
  nota_conversa        numeric(4, 2),                          -- a média da juíza (0 a 10)
  casos                jsonb not null default '[]'::jsonb,     -- [{ id, resolveu, equipe, nota, justificativa, conversa[], falhas[], ms }]
  motivo               text,                                   -- por que a rodada não terminou (sem a chave da distribuição…)
  tokens_entrada       integer not null default 0,
  tokens_cache_escrita integer not null default 0,
  tokens_cache_leitura integer not null default 0,
  tokens_saida         integer not null default 0,
  custo_usd            numeric(10, 6),
  custo_por_papel      jsonb,                                  -- { atendente, cliente, juiza } em US$
  atualizado_em        timestamptz not null default now(),
  constraint ck_atendente_avaliacao_situacao check (situacao in ('rodando', 'terminou', 'falhou', 'interrompida'))
);
-- Uma rodada de cada vez.
create unique index if not exists uq_atendente_avaliacao_rodando on atendente_avaliacao ((true)) where situacao = 'rodando';
-- A lista das últimas.
create index if not exists ix_atendente_avaliacao_iniciada on atendente_avaliacao (iniciada_em desc);
alter table atendente_avaliacao enable row level security;

comment on table atendente_avaliacao is 'Atendente (mig 543): as rodadas da avaliação automática — só nuvem, da distribuição, sem loja';

-- Conferência no mesmo Run (LIC-171): a tabela, as colunas principais e o índice de uma rodada de cada vez.
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'atendente_avaliacao'
         and column_name in ('situacao', 'versao', 'total', 'feitas', 'resolveu', 'equipe_certa', 'nota_conversa', 'casos', 'custo_usd', 'custo_por_papel')) <> 10 then
    raise exception 'mig 543: atendente_avaliacao incompleta';
  end if;
  if not exists (select 1 from pg_indexes where schemaname = current_schema() and indexname = 'uq_atendente_avaliacao_rodando') then
    raise exception 'mig 543: falta o índice de uma rodada de cada vez';
  end if;
end $$;
