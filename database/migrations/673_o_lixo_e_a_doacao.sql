-- 673: O QUE VAI PARA O LIXO, E O QUE AINDA DÁ PARA SALVAR (fase QP3 do "Quanto preparar"; protótipo `mockups/regem-quanto-preparar.html`,
-- aba "O lixo", QP-8 a QP-12). Nas DUAS pontas (nuvem e loja): a pergunta do fim do dia e a doação são respondidas na loja, também sem internet.
--
-- 1. `desperdicio.origem`: de onde a anotação veio. Vazia = anotada à mão, como sempre. 'sobra_do_dia' = a resposta da pergunta do fim do dia. O
--    motivo dela continua sendo um dos de hoje; a origem é que diz que foi a sobra.
-- 2. `lixo_ajuste`: uma linha por empresa. Só a NUVEM escreve, e só DESCE. `na_loja` nasce falso: sem ele, nada aparece no computador da loja.
-- 3. `lixo_resposta`: o que a loja respondeu no fim do dia, item por item. `item_id` vazio = "não sobrou nada" no dia inteiro. É o que separa o
--    dia sem lixo do dia em que ninguém anotou. O id sai da loja, do dia e do item: a mesma resposta dada nas duas pontas é uma linha só.
-- 4. `doacao_alimento`: o que foi doado, quanto, para quem e quando, com as duas confirmações de quem entregou. Fica fora do desperdício; a baixa
--    é um movimento de estoque com `ref_tipo = 'doacao'`.
-- 5. `lote_primeiro`: o lote que a cozinha usa antes dos outros, e se o item para de ser preparado até ele acabar. Só a NUVEM escreve: só DESCE.
-- 6. `lixo_mudanca`: a mudança em teste ("4 a menos nas próximas 3 terças") e o "já sei o motivo". Só a NUVEM escreve: só DESCE.
--
-- Sem CHECK, índice único nem chave estrangeira além da empresa: nada aqui pode prender uma linha no caminho entre a loja e a nuvem.
-- Sem instrução destrutiva. Idempotente. ⚠️ Aplicar na NUVEM ANTES do merge.
set local lock_timeout = '5s';

alter table desperdicio add column if not exists origem text;

create table if not exists lixo_ajuste (
  id           uuid primary key,                 -- o da empresa
  tenant_id    uuid not null references empresa(id) on delete cascade,
  perguntar    boolean not null default true,    -- perguntar no fechamento o que sobrou
  dias_antes   integer not null default 2,       -- avisar o que vence em até 1, 2 ou 3 dias
  doar         boolean not null default true,    -- oferecer a doação
  na_loja      boolean not null default false,   -- a pergunta e a doação também no computador da loja
  versao       integer not null default 1,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create table if not exists lixo_resposta (
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null,
  dia               date not null,               -- o dia de trabalho da loja: até as 6h, ainda é o de ontem
  item_id           uuid,
  fim               text not null,               -- lixo | guardado | nada
  quantidade        numeric,
  unidade_medida    text,
  palpite           numeric,                     -- o que a conta dizia quando a pessoa respondeu
  desperdicio_id    uuid,
  respondido_por_id uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists doacao_alimento (
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null,
  dia               date not null,
  item_id           uuid not null,
  item_nome         text not null,               -- o nome do dia da doação
  lote_id           uuid,
  quantidade        numeric not null,
  unidade_medida    text,
  custo_unitario    numeric,
  quem_levou        text not null,               -- o banco de alimentos ou a entidade
  na_validade       boolean not null,
  na_temperatura    boolean not null,
  registrado_por_id uuid,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create table if not exists lote_primeiro (
  id            uuid primary key,                -- o do lote
  tenant_id     uuid not null references empresa(id) on delete cascade,
  unidade_id    uuid not null,
  item_id       uuid not null,
  nao_preparar  boolean not null default false,  -- não preparar mais deste item enquanto o lote não acabar
  vale          boolean not null default true,   -- falso: a pessoa voltou atrás
  pedido_por_id uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table if not exists lixo_mudanca (
  id          uuid primary key,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null,
  item_id     uuid not null,
  tipo        text not null,                     -- teste | motivo
  situacao    text not null,                     -- teste | ficou | voltou | sabe
  menos       numeric,                           -- quanto fazer a menos
  fazia       numeric,                           -- quanto a loja fazia nesse dia da semana, pelas ordens; vazio = não se sabe
  dia_semana  smallint,                          -- 0 = domingo; vazio = todo dia
  desde       date not null,
  ate         date,                              -- o último dia do teste, ou do silêncio de "já sei o motivo"
  texto       text,                              -- o que aconteceu, nas palavras da pessoa
  por_id      uuid,
  versao      integer not null default 1,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- O cursor do sync (tenant, updated_at, id) de cada uma.
create index if not exists idx_lixo_ajuste_sync on lixo_ajuste (tenant_id, updated_at, id);
create index if not exists idx_lixo_resposta_sync on lixo_resposta (tenant_id, updated_at, id);
create index if not exists idx_doacao_alimento_sync on doacao_alimento (tenant_id, updated_at, id);
create index if not exists idx_lote_primeiro_sync on lote_primeiro (tenant_id, updated_at, id);
create index if not exists idx_lixo_mudanca_sync on lixo_mudanca (tenant_id, updated_at, id);
-- O que a tela lê: as respostas e as doações de uma loja, por dia.
create index if not exists idx_lixo_resposta_dia on lixo_resposta (tenant_id, unidade_id, dia);
create index if not exists idx_doacao_alimento_dia on doacao_alimento (tenant_id, unidade_id, dia);

-- O carimbo de mudança, a exclusão que chega ao outro lado (mig 262) e o marcador que diz ao pull quando consultar (mig 264).
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['lixo_ajuste', 'lixo_resposta', 'doacao_alimento', 'lote_primeiro', 'lixo_mudanca'] loop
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

comment on column desperdicio.origem is 'De onde a anotação veio (mig 673): vazia = à mão; sobra_do_dia = a pergunta do fim do dia';
comment on table lixo_ajuste is 'Os ajustes do lixo, da empresa inteira (mig 673). Só a nuvem escreve. na_loja: a pergunta e a doação no computador da loja';
comment on table lixo_resposta is 'O que a loja respondeu no fim do dia (mig 673). Item vazio = não sobrou nada no dia inteiro';
comment on table doacao_alimento is 'O alimento doado (mig 673): o que, quanto, para qual entidade e quando. Fora do desperdício';
comment on table lote_primeiro is 'O lote que a cozinha usa antes dos outros (mig 673). Só a nuvem escreve';
comment on table lixo_mudanca is 'A mudança em teste e o "já sei o motivo" de um item que vai para o lixo (mig 673). Só a nuvem escreve';

-- A separação por empresa dentro do banco (mig 615, só na nuvem): as tabelas novas recebem a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as cinco linhas têm de vir com `ok = true` =====
select 'tabelas (5)' as objeto,
       (select count(*) from information_schema.tables
         where table_schema = current_schema()
           and table_name in ('lixo_ajuste', 'lixo_resposta', 'doacao_alimento', 'lote_primeiro', 'lixo_mudanca')) = 5 as ok
union all
select 'coluna desperdicio.origem',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'desperdicio' and column_name = 'origem') = 1
union all
select 'índices (7)',
       (select count(*) from pg_indexes where schemaname = current_schema()
         and indexname in ('idx_lixo_ajuste_sync', 'idx_lixo_resposta_sync', 'idx_doacao_alimento_sync', 'idx_lote_primeiro_sync',
                           'idx_lixo_mudanca_sync', 'idx_lixo_resposta_dia', 'idx_doacao_alimento_dia')) = 7
union all
select 'gatilhos (5 em cada uma)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and not g.tgisinternal
           and c.relname in ('lixo_ajuste', 'lixo_resposta', 'doacao_alimento', 'lote_primeiro', 'lixo_mudanca')
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins', 'trg_sync_marcador_upd', 'trg_sync_marcador_del')) = 25
union all
select 'RLS ligada nas cinco',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relrowsecurity
           and c.relname in ('lixo_ajuste', 'lixo_resposta', 'doacao_alimento', 'lote_primeiro', 'lixo_mudanca')) = 5;
