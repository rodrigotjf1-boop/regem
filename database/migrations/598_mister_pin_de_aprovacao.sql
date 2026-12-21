-- @cloud-only
-- 598 — O PIN SÓ PARA APROVAR E A FRASE SECRETA (D-AG-63 A do plano dos agentes; a confirmação com a frase está no protótipo
-- `mockups/regem-mister-para-voce.html`, aprovado em 20/12/2026).
--
-- mister_aprovacao — uma linha por pessoa que criou o PIN de aprovação dela (presidente e gerente).
--   • `pin_hash`: o resumo (bcrypt) do PIN de 6 a 8 números. O PIN nunca é guardado.
--   • `frase`: a frase secreta que a pessoa escolheu, CIFRADA (SEGREDOS_CHAVE). A página do PIN mostra a frase: é a prova de que a
--     página é nossa. Se não aparecer, não se digita.
--   • `trocado_em`: a última vez que a pessoa criou ou trocou (o aviso de segurança das 24 horas sai por ela).
--   Quem não tem linha aqui segue com o PIN do dia a dia na página do link, como antes; quem tem, só com o de aprovação.
--
-- Por que fora de `colaborador`: aquela tabela desce ao servidor da loja, e este PIN é só da nuvem — o resumo dele não pode morar
-- no computador que a equipe usa.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (a tabela fica em SO_NUVEM no sync-daemon). Idempotente; nada que apague
-- objeto (LIC-171). RLS ligada e SEM política (como a 419).
set local lock_timeout = '5s';

create table if not exists mister_aprovacao (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  pin_hash        text not null,
  frase           text not null,
  -- As duas pelo mesmo instante ao nascer (`now()`, o da transação): iguais = nunca trocou.
  criado_em       timestamptz not null default now(),
  trocado_em      timestamptz not null default now(),
  primary key (tenant_id, colaborador_id),
  -- O resumo, nunca o PIN; e a frase, nunca em texto aberto.
  constraint ck_mister_aprovacao_pin check (pin_hash ~ '^\$2[aby]\$'),
  constraint ck_mister_aprovacao_frase check (frase ~ '^v1:')
);
alter table mister_aprovacao enable row level security;

-- A volta dos avisos lê só quem criou ou trocou nas últimas 24 horas.
create index if not exists ix_mister_aprovacao_trocado on mister_aprovacao (trocado_em);

do $$
begin
  if to_regclass(format('%I.mister_aprovacao', current_schema())) is null then
    raise exception '598: a tabela do PIN de aprovação não entrou';
  end if;
end $$;

-- Conferência (no mesmo Run): a tabela (com RLS), as colunas, os índices e as restrições.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname = 'mister_aprovacao'
union all
select 'coluna', column_name, data_type
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'mister_aprovacao'
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename = 'mister_aprovacao'
union all
select 'restricao', conname, contype::text
  from pg_constraint
 where conrelid = to_regclass('mister_aprovacao')
 order by 1, 2;
