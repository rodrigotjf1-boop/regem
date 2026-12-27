-- 640 · TIPOS DE SANGRIA (pedido do dono, 27/12/2026; protótipo `mockups/regem-sangrias-e-gastos.html`, SG-1 a SG-10).
-- Nas DUAS pontas (nuvem e loja): quem retira escolhe o tipo no caixa da loja, e a lista é cadastrada na nuvem.
--
-- 1. `tipo_sangria`: a lista da empresa ("Feira", "Diária de entregador"). Cada tipo diz se o dinheiro foi gasto ou guardado, em que
--    grupo entra nos gastos e se pede o texto. Só a NUVEM escreve, e a tabela só DESCE. Um tipo nunca é apagado: sai do caixa
--    (`ativo = false`) e segue no histórico. O nome repetido é recusado pelo serviço, com a empresa travada: um índice único aqui
--    faria a loja recusar a descida de dois nomes trocados entre si.
-- 2. `lancamento_caixa.tipo_sangria_id`: o tipo que a pessoa escolheu. Vazio em todo o resto e nas sangrias de antes. Sem chave
--    estrangeira: o lançamento sobe da loja e nunca pode esperar pela lista.
-- 3. `sangria_correcao`: o tipo dito DEPOIS, na nuvem, para a sangria sem tipo ou com o tipo errado. O `id` É o do lançamento. À parte
--    dele porque a linha do caixa sobe da loja inteira e apagaria a correção. `versao` recusa a tela que ficou para trás. Só DESCE,
--    para o resultado do mês dar o mesmo número nos dois lados.
--
-- Sem instrução destrutiva. Idempotente. ⚠️ Aplicar na NUVEM ANTES do merge.
set local lock_timeout = '5s';

create table if not exists tipo_sangria (
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  nome             text not null,
  conta_como_gasto boolean not null default true,
  grupo            text not null default '',       -- vazio quando não é gasto
  pede_descricao   boolean not null default false,
  ordem            integer not null default 0,
  ativo            boolean not null default true,
  versao           integer not null default 1,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists sangria_correcao (
  id              uuid primary key,                -- o id do lançamento (lancamento_caixa.id)
  tenant_id       uuid not null references empresa(id) on delete cascade,
  tipo_sangria_id uuid not null,
  versao          integer not null default 1,
  por_id          uuid,                            -- quem disse o tipo (colaborador)
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

alter table lancamento_caixa add column if not exists tipo_sangria_id uuid;

-- O cursor do sync (tenant, updated_at, id) de cada uma.
create index if not exists idx_tipo_sangria_sync on tipo_sangria (tenant_id, updated_at, id);
create index if not exists idx_sangria_correcao_sync on sangria_correcao (tenant_id, updated_at, id);

-- O carimbo de mudança, a exclusão que chega ao outro lado (mig 262) e o marcador que diz ao pull quando consultar (mig 264).
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['tipo_sangria', 'sangria_correcao'] loop
    execute format('create or replace trigger trg_bump_updated_at before update on %I '
                   || 'for each row execute function bump_updated_at()', t);
    execute format('create or replace trigger trg_sync_exclusao after delete on %I '
                   || 'for each row execute function registrar_exclusao_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_ins after insert on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_upd after update on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_del after delete on %I '
                   || 'referencing old table as removidas for each statement execute function marcar_mudanca_sync()', t);
    -- Só o app lê: sem política, a API do Supabase (anon/authenticated) não enxerga nada.
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

comment on table tipo_sangria is 'Os tipos de sangria da empresa (mig 640): gasto ou guardado, o grupo e se pede o texto. Só a nuvem escreve';
comment on table sangria_correcao is 'O tipo dito depois para uma sangria (mig 640). O id é o do lançamento do caixa. Só a nuvem escreve';
comment on column lancamento_caixa.tipo_sangria_id is 'Só na sangria (mig 640): o tipo escolhido no caixa. A correção feita depois fica em sangria_correcao e vence';

-- A separação por empresa dentro do banco (mig 615, só na nuvem): as tabelas novas recebem a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as cinco linhas têm de vir com `ok = true` =====
select 'tabelas (2)' as objeto,
       (select count(*) from information_schema.tables
         where table_schema = current_schema() and table_name in ('tipo_sangria', 'sangria_correcao')) = 2 as ok
union all
select 'gatilhos (5 em cada uma)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relname in ('tipo_sangria', 'sangria_correcao') and not g.tgisinternal
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins', 'trg_sync_marcador_upd', 'trg_sync_marcador_del')) = 10
union all
select 'RLS ligada nas duas',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relname in ('tipo_sangria', 'sangria_correcao') and c.relrowsecurity) = 2
union all
select 'separação por empresa nas duas (na nuvem)',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(distinct p.tablename) from pg_policies p
            where p.schemaname = current_schema() and p.tablename in ('tipo_sangria', 'sangria_correcao')) = 2
union all
select 'lancamento_caixa.tipo_sangria_id',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'lancamento_caixa' and column_name = 'tipo_sangria_id' and data_type = 'uuid');
