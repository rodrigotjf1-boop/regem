-- @cloud-only
-- 574 — MISTER: o cache de 1 hora medido certo e a RESPOSTA QUE CITA uma mensagem do Mister (H1 e H3 do estudo de
-- 11/12/2026 "o que ainda trazer do Hermes Agent ao Mister", aprovado pelo dono: "vamos fazer a h1 h2 e h3").
--
-- ia_uso_dia.tokens_cache_escrita_1h — a PARTE da gravação no cache que foi de 1 hora (a Anthropic cobra 2× a entrada,
--   contra 1,25× da de 5 minutos; `usage.cache_creation.ephemeral_1h_input_tokens`). `tokens_cache_escrita` continua o
--   total (é a soma, como a doc diz: "cache_creation_input_tokens equals the sum of the values in cache_creation"). Sem a
--   coluna, ligar o cache de 1 hora (`MISTER_CACHE_1H=1`, nasce desligado) faria o medidor e o teto do dia (V129) contarem
--   essa gravação pelo preço da de 5 minutos — a menos.
--
-- mister_pergunta.cita — a mensagem do Mister que a pessoa CITOU ao perguntar (o id que a Meta manda em `context.id`;
--   a Meta manda só o id, nunca o texto). NULL quando a pergunta não cita nada.
--
-- mister_enviada — o que o Mister MANDOU (a resposta, o aviso, o aviso da regra, o resumo): o id da mensagem, a empresa,
--   a loja, a pessoa, o telefone, o tipo e o texto cortado em 1.500 letras. É por ela que a citação vira texto para a IA —
--   só da MESMA empresa, do MESMO telefone e de quem ainda tem acesso àquela loja (V126, V130). Uma rotina diária apaga
--   o que tem mais de 30 dias (a mesma da `mister_mensagem`). É dado da empresa: não sai da nuvem.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as três tabelas ficam em SO_NUVEM no sync-daemon).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 417 e a 418). Ordem no tempo por
-- `clock_timestamp()` (V9, ERR-379). Coluna com padrão constante: só o catálogo muda (sem reescrever a tabela).
set local lock_timeout = '5s';

alter table ia_uso_dia add column if not exists tokens_cache_escrita_1h bigint not null default 0;
comment on column ia_uso_dia.tokens_cache_escrita_1h is 'Mig 574: a parte de tokens_cache_escrita gravada com o prazo de 1 hora (cobrada a 2x a entrada)';

-- Com guarda: as specs do medidor da IA aplicam só a 415 antes desta (ERR-273); na nuvem a 418 já existe.
do $$
begin
  if to_regclass('mister_pergunta') is not null then
    alter table mister_pergunta add column if not exists cita text;
    comment on column mister_pergunta.cita is 'Mig 574: o id (wamid) da mensagem do Mister que a pessoa citou ao perguntar — NULL sem citação';
  end if;
end $$;

create table if not exists mister_enviada (
  wamid           text primary key,                    -- o id da mensagem que o Mister mandou (Evolution: "evo:<id>")
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid,                                -- a loja do aviso, ou a da pessoa presa a uma loja; NULL = a empresa
  colaborador_id  uuid references colaborador(id) on delete cascade,
  telefone        text not null,                       -- para quem foi (só dígitos)
  tipo            text not null,                       -- resposta | aviso | regra | relatorio
  texto           text not null,                       -- o que foi mandado, cortado
  enviada_em      timestamptz not null default clock_timestamp(),
  constraint ck_mister_enviada_tipo check (tipo in ('resposta', 'aviso', 'regra', 'relatorio')),
  constraint ck_mister_enviada_texto check (length(texto) <= 1500)
);
-- A limpeza diária.
create index if not exists ix_mister_enviada_enviada on mister_enviada (enviada_em);
alter table mister_enviada enable row level security;

comment on table mister_enviada is 'Mister (mig 574): o que o Mister mandou, para a resposta que cita uma mensagem chegar à IA com o texto — só nuvem, 30 dias';

-- Conferência (no mesmo Run): as duas colunas novas, a tabela (com RLS), as colunas dela, o índice e as restrições.
select 'coluna' as o_que, table_name || '.' || column_name as nome, data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') as detalhe
  from information_schema.columns
 where table_schema = current_schema()
   and ((table_name = 'ia_uso_dia' and column_name = 'tokens_cache_escrita_1h') or (table_name = 'mister_pergunta' and column_name = 'cita'))
union all
select 'tabela', c.relname, c.relrowsecurity::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname = 'mister_enviada'
union all
select 'colunas', table_name, count(*)::text
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'mister_enviada'
 group by table_name
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename = 'mister_enviada'
union all
select 'restricao', conname, contype::text
  from pg_constraint
 where conrelid = to_regclass('mister_enviada') and contype in ('c', 'p', 'f')
 order by 1, 2;
