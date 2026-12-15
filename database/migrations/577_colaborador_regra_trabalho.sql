-- 577 — A REGRA DE TRABALHO DE CADA PESSOA QUE A ESCALA CONFERE (15/12/2026; par da mig 576). Hoje, um sinal só:
--   domingo_quinzenal — a folga cai num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria MTE 2.041/2026,
--                       art. 5º, § 3º): a escala avisa no 2º domingo seguido sem folga, em vez do 3º (a regra do comércio).
--
-- É o SINAL DERIVADO dos dados pessoais (mig 576, só nuvem): a nuvem calcula (`domingoQuinzenalDe`, em
-- `backend/src/common/domingo-quinzenal.ts`) e grava aqui NA MESMA TRANSAÇÃO em que salva o sexo; a tabela DESCE para o
-- servidor da loja, que confere a escala sem ter o CPF, o sexo nem o nascimento. Sem linha = falso = não informado.
--
-- colaborador_regra_trabalho — UMA LINHA POR PESSOA. O `id` É o id do colaborador (como a `sessao_corte`, mig 473): o
-- sincronismo anda pelo `id` (o cursor do pull, a exclusão por `old.id` da mig 262, o `on conflict (id)` do servidor da
-- loja), então a chave da tabela que desce se chama `id`. Chave estrangeira para `colaborador` (o cadastro desce inteiro,
-- sem janela do espelho — o pai sempre chega antes, na ordem do `sync-config`).
--
-- Só a NUVEM escreve (o PUT dos dados pessoais) → só DESCE (`sync-config`: 'desce'; `sync-daemon`: VOLTA_DA_NUVEM): à parte de
-- `colaborador` pelo motivo da `pedido_chegada` (mig 354) — `colaborador` sincroniza nos dois sentidos pela última escrita
-- da LINHA INTEIRA, e a loja mexendo na pessoa antes de puxar a novidade apagaria o sinal na nuvem. Sem CHECK (uma regra
-- diferente entre os lados envenenaria a linha no sync).
--
-- NÃO é só da nuvem: a escala do servidor da loja lê daqui. ⚠️ Aplicar na NUVEM ANTES do merge (junto da 576). Idempotente;
-- os gatilhos vão por `create or replace trigger` (V9, LIC-171) — nada que apague objeto.
set local lock_timeout = '5s';

create table if not exists colaborador_regra_trabalho (
  id                 uuid primary key references colaborador(id) on delete cascade,  -- o id da pessoa (colaborador.id)
  tenant_id          uuid not null references empresa(id) on delete cascade,
  domingo_quinzenal  boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- O cursor do sync (tenant, updated_at, id).
create index if not exists idx_colaborador_regra_trabalho_sync on colaborador_regra_trabalho (tenant_id, updated_at, id);

-- A mudança propaga pelo sync: o mesmo carimbo das outras tabelas sincronizadas (respeita `regem.sync`, mig 259).
create or replace trigger trg_bump_updated_at before update on colaborador_regra_trabalho
  for each row execute function bump_updated_at();

-- A exclusão chega ao outro lado (mig 262), e o marcador de mudança (mig 264) diz ao pull quando consultar a tabela.
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['colaborador_regra_trabalho'] loop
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
alter table colaborador_regra_trabalho enable row level security;

comment on table colaborador_regra_trabalho is
  'A regra de trabalho de cada pessoa que a escala confere (mig 577): o sinal derivado dos dados pessoais (mig 576) — a nuvem grava, desce à loja';
comment on column colaborador_regra_trabalho.domingo_quinzenal is
  'A folga cai num domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386): a escala avisa no 2º domingo seguido sem folga. Sem linha = falso';

-- ===== Conferência (no mesmo Run): as quatro linhas têm de vir com `ok = true` =====
select 'tabela colaborador_regra_trabalho' as objeto,
       to_regclass(current_schema() || '.colaborador_regra_trabalho') is not null as ok
union all
select 'colunas de colaborador_regra_trabalho (5)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'colaborador_regra_trabalho'
           and column_name in ('id', 'tenant_id', 'domingo_quinzenal', 'created_at', 'updated_at')) = 5
union all
select 'gatilhos (carimbo, exclusão e os 3 do marcador)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relname = 'colaborador_regra_trabalho'
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                            'trg_sync_marcador_upd', 'trg_sync_marcador_del')
           and not g.tgisinternal) = 5
union all
select 'RLS ligada',
       coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = current_schema() and c.relname = 'colaborador_regra_trabalho'), false);
