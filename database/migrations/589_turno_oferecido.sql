-- 589 — O TURNO OFERECIDO AOS INTERMITENTES (frente 3, fase 6 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Convocação", aprovado pelo dono em 18/12/2026 com as recomendadas).
-- Na Escala, a vaga aberta ganha "Oferecer aos intermitentes": o Regem avisa pelo WhatsApp os intermitentes da loja com a
-- função no contrato, e cada um responde "Posso" ou "Não posso" (pelo botão do WhatsApp ou pela página `/t/<código>`). Isso
-- ainda não é a convocação: ela vem depois, com 3 dias corridos de antecedência (CLT, art. 452-A §1º; mig 590).
--
-- turno_oferecido — UM POR TURNO (a linha da Escala; índice único): quando e por quem o turno foi oferecido, e só as
-- CONTAGENS (avisados, pode, não pode; "sem resposta" = avisados − pode − não pode). Os nomes, as respostas de cada um e os
-- telefones ficam só na nuvem (`turno_oferecido_aviso`, mig 590): nada de pessoal desce por aqui.
--
-- Só a NUVEM escreve (a oferta e as respostas são rotas da nuvem) → só DESCE (`sync-config`: 'desce'; `sync-daemon`:
-- VOLTA_DA_NUVEM): a Escala do servidor da loja mostra as contagens no turno, sem os botões. À parte de `escala_alocacao`
-- pelo motivo da 577: a `escala_alocacao` sincroniza nos dois sentidos pela última escrita da LINHA INTEIRA, e a loja mexendo
-- no turno antes de puxar a novidade apagaria a contagem na nuvem. Sem CHECK (uma regra diferente entre os lados envenenaria
-- a linha no sync). Chave estrangeira para `escala_alocacao` com cascata: o turno que sai da Escala leva a oferta junto.
--
-- NÃO é só da nuvem: a Escala do servidor da loja lê daqui. ⚠️ Aplicar na NUVEM ANTES do merge (a 590 vem logo depois, só
-- nuvem). Idempotente; os gatilhos vão por `create or replace trigger` (V9, LIC-171) — nada que apague objeto.
set local lock_timeout = '5s';

create table if not exists turno_oferecido (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  escala_alocacao_id  uuid not null references escala_alocacao(id) on delete cascade,
  oferecido_em        timestamptz not null default clock_timestamp(),
  oferecido_por       uuid,
  oferecido_por_nome  text,
  avisados            integer not null default 0,
  pode                integer not null default 0,
  nao_pode            integer not null default 0,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Um turno é oferecido uma vez só: a 2ª oferta recebe 409 (o 23505 deste índice; V24).
create unique index if not exists uq_turno_oferecido_alocacao on turno_oferecido (escala_alocacao_id);

-- O cursor do sync (tenant, updated_at, id).
create index if not exists idx_turno_oferecido_sync on turno_oferecido (tenant_id, updated_at, id);

-- A mudança propaga pelo sync: o mesmo carimbo das outras tabelas sincronizadas (respeita `regem.sync`, mig 259).
create or replace trigger trg_bump_updated_at before update on turno_oferecido
  for each row execute function bump_updated_at();

-- A exclusão chega ao outro lado (mig 262), e o marcador de mudança (mig 264) diz ao pull quando consultar a tabela.
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['turno_oferecido'] loop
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
alter table turno_oferecido enable row level security;

comment on table turno_oferecido is
  'Contratação (mig 589): o turno da Escala oferecido aos intermitentes — só as contagens; a nuvem grava, desce à loja';
comment on column turno_oferecido.avisados is
  'Quantas pessoas receberam o aviso. "Sem resposta" = avisados - pode - nao_pode; os nomes ficam só na nuvem (mig 590)';

-- ===== Conferência (no mesmo Run): as cinco linhas têm de vir com `ok = true` =====
select 'tabela turno_oferecido' as objeto,
       to_regclass(current_schema() || '.turno_oferecido') is not null as ok
union all
select 'colunas de turno_oferecido (12)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'turno_oferecido'
           and column_name in ('id', 'tenant_id', 'unidade_id', 'escala_alocacao_id', 'oferecido_em', 'oferecido_por',
                               'oferecido_por_nome', 'avisados', 'pode', 'nao_pode', 'created_at', 'updated_at')) = 12
union all
select 'índices (o único do turno e o do sync)',
       (select count(*) from pg_indexes where schemaname = current_schema() and tablename = 'turno_oferecido'
         and indexname in ('uq_turno_oferecido_alocacao', 'idx_turno_oferecido_sync')) = 2
union all
select 'gatilhos (carimbo, exclusão e os 3 do marcador)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relname = 'turno_oferecido'
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                            'trg_sync_marcador_upd', 'trg_sync_marcador_del')
           and not g.tgisinternal) = 5
union all
select 'RLS ligada',
       coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = current_schema() and c.relname = 'turno_oferecido'), false);
