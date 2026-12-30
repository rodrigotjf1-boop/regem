-- 658 — O AVISO NA HORA DE LANÇAR A CONTA (fase ST2 das "Regras do salão"; protótipo `mockups/regem-salao-e-treino.html`, aba "Cobranças"). O
-- couvert em noite sem show, a multa por comanda perdida, a consumação mínima e os 10% no balcão: quem lança vê a regra e escolhe. O aviso
-- nunca trava a venda nem tira nada da conta.
--
-- salao_na_conta — UMA LINHA POR LOJA, derivada pela nuvem do que a loja respondeu e das regras por cidade (migs 649 e 605):
--   `ligado`    falso = nada aparece. A nuvem grava falso quando a peça é desligada, e assim a loja também para.
--   `regras`    { "couvert" | "minima" | "multa" | "balcao": { "titulo", "texto", "ate" } } — `ate`: o último dia em que a conferência da DMS
--               vale; depois dele, o aviso não aparece, mesmo sem internet.
--   `produtos`  { "<produto>": "couvert" | "minima" | "multa" } — só o que a loja marcou, nunca pelo nome.
--   `noites`    ["2027-03-06", …] — os dias com show marcado.
--
-- Só a NUVEM escreve → só DESCE (`sync-config`: 'desce'; `sync-daemon`: VOLTA_DA_NUVEM): o PDV e o garçom do servidor da loja leem daqui, também
-- sem internet. Nada de pessoal. Sem CHECK (uma regra diferente entre os lados envenenaria a linha no sync). O id sai da loja (`idConfigDaLoja`).
--
-- NÃO é só da nuvem. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente; os gatilhos vão por `create or replace trigger` (V9, LIC-171) — nada que
-- apague objeto.
set local lock_timeout = '5s';

create table if not exists salao_na_conta (
  id          uuid primary key,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null references unidade(id) on delete cascade,
  ligado      boolean not null default false,
  regras      jsonb not null default '{}'::jsonb,
  produtos    jsonb not null default '{}'::jsonb,
  noites      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Só o app lê: sem política, a API do Supabase (anon/authenticated) não enxerga nada.
alter table salao_na_conta enable row level security;

create unique index if not exists uq_salao_na_conta_loja on salao_na_conta (unidade_id);

-- O cursor do sync (tenant, updated_at, id).
create index if not exists idx_salao_na_conta_sync on salao_na_conta (tenant_id, updated_at, id);

-- A mudança propaga pelo sync: o mesmo carimbo das outras tabelas sincronizadas (respeita `regem.sync`, mig 259).
create or replace trigger trg_bump_updated_at before update on salao_na_conta
  for each row execute function bump_updated_at();

-- A exclusão chega ao outro lado (mig 262), e o marcador de mudança (mig 264) diz ao pull quando consultar a tabela.
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['salao_na_conta'] loop
    execute format('create or replace trigger trg_sync_exclusao after delete on %I '
                   || 'for each row execute function registrar_exclusao_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_ins after insert on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_upd after update on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_del after delete on %I '
                   || 'referencing old table as removidas for each statement execute function marcar_mudanca_sync()', t);
  end loop;
end $$;

comment on table salao_na_conta is
  'Regras do salão (mig 658): o que o PDV, a comanda e o garçom precisam para avisar na hora de lançar; a nuvem deriva, desce à loja';

-- A separação por empresa dentro do banco (mig 615): a tabela nova recebe a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as quatro linhas têm de vir com `ok = true` =====
select 'tabela salao_na_conta' as objeto,
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'salao_na_conta'
           and column_name in ('id', 'tenant_id', 'unidade_id', 'ligado', 'regras', 'produtos', 'noites', 'created_at', 'updated_at')) = 9 as ok
union all
select 'índices (o único da loja e o do sync)',
       (select count(*) from pg_indexes where schemaname = current_schema() and tablename = 'salao_na_conta'
         and indexname in ('uq_salao_na_conta_loja', 'idx_salao_na_conta_sync')) = 2
union all
select 'gatilhos (carimbo, exclusão e os 3 do marcador)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relname = 'salao_na_conta'
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                            'trg_sync_marcador_upd', 'trg_sync_marcador_del')
           and not g.tgisinternal) = 5
union all
select 'RLS ligada',
       coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = current_schema() and c.relname = 'salao_na_conta'), false);
