-- 610 — O MESMO PRODUTO EM VÁRIAS CATEGORIAS, COM UM CÓDIGO PDV SÓ (protótipo `mockups/regem-produto-varias-categorias.html`,
-- versão 1 com as recomendadas VC-1 a VC-12; pedido do dono de 22/12/2026, primeiro dia da Mister Burger só no Regem: "ter como
-- colocar o código PDV no mesmo produto que tem em categorias diferentes, como nos outros apps. Se não, ficamos com um produto
-- sem código, e não vai ser contado de forma correta nos relatórios").
--
-- Hoje o produto tem UMA categoria (`produto.categoria_id`) e o código é único na empresa (`idx_produto_codigo`, mig 021). Para
-- mostrar o produto em outra categoria a loja duplicava, e a cópia nascia sem código: a venda se dividia em dois produtos e a
-- cópia não ligava ao iFood nem à 99. Agora a categoria de hoje continua a PRINCIPAL (obrigatória) e esta tabela guarda o
-- "Também aparece em": as outras categorias em que o MESMO produto aparece (cardápio digital, QR da mesa, PDV, garçom e o
-- atendente do WhatsApp). Cada aparição é o mesmo produto: mesmo código, preço, estoque, pausa e ficha.
--
-- produto_categoria_extra — uma linha por (produto, categoria extra):
--   • id pela CHAVE (`uuidDeChave('categoria_extra', produto_id, categoria_id)`, `common/id-deterministico.ts`): a mesma
--     ligação feita na nuvem e no servidor da loja é a MESMA linha — o sync a concilia pela última escrita, nunca duplica;
--   • tirar uma categoria = `deleted_at` (a exclusão viaja como mudança); pôr de volta = a mesma linha com `deleted_at` nulo;
--   • a principal NÃO entra aqui: o serviço recusa, e quem lê ignora a linha igual à principal (`categoria_id <> p.categoria_id`).
--
-- Sincroniza nos DOIS sentidos (o cadastro também se edita no servidor da loja, e o PDV de lá mostra a grade por categoria):
-- `sync-config` 'ambos' + `PUSH_TABLES` do `sync-daemon` (pede `.exe`). Sem CHECK (uma regra diferente entre os lados
-- envenenaria a linha no sync). O índice único por (empresa, produto, categoria) não briga com o sync: o id nasce do par, então
-- duas linhas do mesmo par têm sempre o mesmo id (V24).
--
-- NÃO é só da nuvem: o servidor da loja lê daqui. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente; os gatilhos vão por
-- `create or replace trigger` (V9, LIC-171) — nada que apague objeto.
set local lock_timeout = '5s';

create table if not exists produto_categoria_extra (
  id            uuid primary key,
  tenant_id     uuid not null references empresa(id) on delete cascade,
  produto_id    uuid not null references produto(id) on delete cascade,
  categoria_id  uuid not null references categoria_produto(id) on delete cascade,
  ordem         integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

-- Um produto aparece uma vez em cada categoria (V24); também a leitura das extras de um produto.
create unique index if not exists uq_produto_categoria_extra on produto_categoria_extra (tenant_id, produto_id, categoria_id);

-- O cursor do sync (tenant, updated_at, id).
create index if not exists idx_produto_categoria_extra_sync on produto_categoria_extra (tenant_id, updated_at, id);

-- A mudança propaga pelo sync: o mesmo carimbo das outras tabelas sincronizadas (respeita `regem.sync`, mig 259).
create or replace trigger trg_bump_updated_at before update on produto_categoria_extra
  for each row execute function bump_updated_at();

-- A exclusão chega ao outro lado (mig 262), e o marcador de mudança (mig 264) diz ao pull quando consultar a tabela.
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['produto_categoria_extra'] loop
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

-- Só o app lê: sem política, a API do Supabase (anon/authenticated) não enxerga nada.
alter table produto_categoria_extra enable row level security;

comment on table produto_categoria_extra is
  'Cadastros (mig 610): as categorias em que o produto TAMBÉM aparece (a principal é produto.categoria_id) — o mesmo produto, código, preço, estoque e pausa';
comment on column produto_categoria_extra.id is
  'md5(''categoria_extra'' || produto_id || categoria_id)::uuid — o mesmo nos dois lados do sync (common/id-deterministico.ts)';

-- ===== Conferência (no mesmo Run): as cinco linhas têm de vir com `ok = true` =====
select 'tabela produto_categoria_extra' as objeto,
       to_regclass(current_schema() || '.produto_categoria_extra') is not null as ok
union all
select 'colunas de produto_categoria_extra (8)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'produto_categoria_extra'
           and column_name in ('id', 'tenant_id', 'produto_id', 'categoria_id', 'ordem', 'created_at', 'updated_at',
                               'deleted_at')) = 8
union all
select 'índices (o único do par e o do sync)',
       (select count(*) from pg_indexes where schemaname = current_schema() and tablename = 'produto_categoria_extra'
         and indexname in ('uq_produto_categoria_extra', 'idx_produto_categoria_extra_sync')) = 2
union all
select 'gatilhos (carimbo, exclusão e os 3 do marcador)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relname = 'produto_categoria_extra'
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                            'trg_sync_marcador_upd', 'trg_sync_marcador_del')
           and not g.tgisinternal) = 5
union all
select 'RLS ligada',
       coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = current_schema() and c.relname = 'produto_categoria_extra'), false);
