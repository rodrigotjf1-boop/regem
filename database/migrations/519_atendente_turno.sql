-- @cloud-only
-- 519 — ATENDENTE VIRTUAL NO REGEM: a MEMÓRIA da conversa (A1 do `docs/plano-atendente-no-regem.md`).
--
-- O atendente que respondia pelo n8n guardava a conversa no Redis do servidor do n8n (as últimas 20 mensagens, por 6 h),
-- só com o TEXTO. Dentro do Regem, cada vez da conversa (o que o cliente disse e o que o atendente respondeu) fica aqui,
-- com os NOMES das ferramentas usadas naquela vez — a pergunta seguinte volta ao modelo dizendo o que foi consultado e
-- feito (sem isso o modelo via respostas "sem consulta" e passava a responder sem consultar — ERR-663) — e a TRILHA da
-- resposta (tempos, tokens, a trava), sem texto, para medir.
--
-- atendente_turno — uma linha por resposta do atendente: a empresa, a conversa (a empresa, o telefone e, quando há, a
--   memória do pedido — a mesma chave do `sessionKey` do n8n), a pergunta, a resposta, as ferramentas e a trilha.
--   O motor lê só as últimas 10 linhas das últimas 6 horas da conversa. Uma rotina diária apaga as linhas com mais de 30
--   dias (o texto é do cliente da loja — LGPD). É dado da empresa: a empresa em toda linha, e não sai da nuvem.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (a tabela fica em SO_NUVEM no sync-daemon).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 418): fora do alcance da API REST
-- anônima do Supabase.
set local lock_timeout = '5s';

create table if not exists atendente_turno (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references empresa(id) on delete cascade,
  conversa     text not null,                       -- empresa:telefone[:memória do pedido]
  pergunta     text not null,                       -- o que o cliente disse (a transcrição, se foi áudio)
  resposta     text not null,                       -- o que o atendente respondeu (antes da formatação do WhatsApp)
  consultas    jsonb not null default '[]'::jsonb,  -- ["ver_pedido", "mexer_no_pedido", …] — só os nomes, na ordem
  trilha       jsonb,                               -- tempos, tokens, a trava e o modelo — nunca texto
  criado_em    timestamptz not null default clock_timestamp()
);
-- A memória de uma conversa (as últimas vezes, da mais nova para a mais velha).
create index if not exists ix_atendente_turno_conversa on atendente_turno (tenant_id, conversa, criado_em desc);
-- A limpeza diária.
create index if not exists ix_atendente_turno_criado on atendente_turno (criado_em);
alter table atendente_turno enable row level security;

comment on table atendente_turno is 'Atendente virtual no Regem (mig 519): a memória da conversa e a trilha de cada resposta — só nuvem; sai em 30 dias';

-- Conferência (no mesmo Run): a tabela (com RLS), as colunas e os índices.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname = 'atendente_turno'
union all
select 'colunas', table_name, count(*)::text
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'atendente_turno'
 group by table_name
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename = 'atendente_turno'
 order by 1, 2;
