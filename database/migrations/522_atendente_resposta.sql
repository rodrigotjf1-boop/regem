-- @cloud-only
-- 522 — ATENDENTE VIRTUAL NO REGEM: as RESPOSTAS EM ANDAMENTO (A3 do `docs/plano-atendente-no-regem.md`).
--
-- O motor do atendente responde no processo da API. Se a API reinicia no meio de uma resposta (deploy da `main` — dezenas
-- por noite em horário de serviço —, queda), a resposta some e o cliente fica sem nada. Aqui fica cada resposta enquanto é
-- preparada: a mensagem que ela responde, quem está com ela (a hora da pega) e como terminou. Uma rotina da nuvem retoma a
-- que ficou parada (a pega venceu sem terminar): uma vez, com o aviso de não repetir nenhuma ação; na segunda, chama a
-- equipe e avisa o cliente. A mensagem nova do cliente na mesma conversa leva junto o texto da resposta que morreu.
--
-- atendente_resposta — uma linha por resposta: a empresa, a conversa (empresa:telefone), a chave da mensagem respondida
--   (única: a mesma entrega nunca vira duas respostas), a mensagem inteira (para retomar), a situação (respondendo →
--   respondida | falhou | superada), as tentativas e a hora da pega (o "dono" daquela execução). Uma rotina diária apaga
--   as linhas com mais de 30 dias (a mensagem tem o texto do cliente — LGPD).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (a tabela fica em SO_NUVEM no sync-daemon).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 519).
set local lock_timeout = '5s';

create table if not exists atendente_resposta (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references empresa(id) on delete cascade,
  conversa       text not null,                       -- empresa:telefone (a chave do cliente no canal)
  chave          text not null,                       -- a mensagem respondida: a mesma entrega nunca vira duas respostas
  msg            jsonb not null,                      -- a mensagem como chegou ao motor (para retomar)
  situacao       text not null default 'respondendo', -- respondendo → respondida | falhou | superada
  tentativas     smallint not null default 1,
  pega_em        timestamptz not null default clock_timestamp(), -- o "dono" da execução: só ele fecha a linha
  respondida_em  timestamptz,
  criado_em      timestamptz not null default clock_timestamp(),
  constraint ck_atendente_resposta_situacao check (situacao in ('respondendo', 'respondida', 'falhou', 'superada'))
);
create unique index if not exists uq_atendente_resposta_chave on atendente_resposta (chave);
-- A rotina que retoma: só as abertas (o índice fica pequeno).
create index if not exists ix_atendente_resposta_aberta on atendente_resposta (pega_em) where situacao = 'respondendo';
-- As respostas de uma conversa (a que morreu vai junto com a mensagem nova).
create index if not exists ix_atendente_resposta_conversa on atendente_resposta (tenant_id, conversa, criado_em desc);
-- A limpeza diária.
create index if not exists ix_atendente_resposta_criado on atendente_resposta (criado_em);
alter table atendente_resposta enable row level security;

comment on table atendente_resposta is 'Atendente virtual no Regem (mig 522): as respostas em andamento, para retomar a que parou num reinício — só nuvem; sai em 30 dias';

-- Conferência (no mesmo Run): a tabela (com RLS), as colunas, os índices e a restrição.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname = 'atendente_resposta'
union all
select 'colunas', table_name, count(*)::text
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'atendente_resposta'
 group by table_name
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename = 'atendente_resposta'
union all
select 'restricao', conname, contype::text
  from pg_constraint
 where conrelid = to_regclass('atendente_resposta') and contype = 'c'
 order by 1, 2;
