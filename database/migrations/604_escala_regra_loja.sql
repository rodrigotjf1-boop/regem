-- @cloud-only
-- 604 — AS REGRAS DA ESCALA DE CADA LOJA (fase E1 de `docs/plano-escala-pela-conversa.md`, aprovado pelo dono em 21/12/2026
-- com as recomendadas, EC-1 a EC-11; protótipo `mockups/regem-escala-pela-conversa.html`, aba "Regras da escala").
--
-- escala_regra_loja — o que a loja dita para a escala, além da lei: quem nunca folga junto, o mínimo de gente de cada dia, os
-- dias sem folga, o domingo que emenda com a segunda, o rodízio do domingo, as pausas, os dias fechados, os fatos (férias,
-- quem folgou) e as preferências. Uma linha por regra.
--   • `tipo`: um dos 12 tipos fechados (`backend/src/common/regras-da-loja.ts`, TIPOS_DE_REGRA_DA_LOJA). Sem `check` aqui: o
--     serviço confere o tipo e cada campo de `params` (lerRegraDaLoja) antes de gravar — o tipo novo de uma versão mais nova
--     não pode travar a gravação de uma versão mais antiga.
--   • `params`: os campos do tipo (ids de pessoas, funções e turno da loja, dias da semana, quantidades, datas).
--   • `forca`: obrigatoria | preferencia. `situacao`: valendo | pausada. `vale_de`/`vale_ate`: nulo = sempre.
--   • `frase`: o que foi dito (a conversa da E4 ou o formulário); `origem`: formulario | conversa | mister | sugestao.
--   Excluir = `deleted_at` (fica no histórico; a conferência e a montagem deixam de usar).
--   `criado_em` e `updated_at` por `clock_timestamp()` (V9/ERR-379): a lista ordena pela criação e a versão lida (`updated_at`)
--   é a que o "mudar" confere (409 se outra pessoa mudou no meio — V141).
--
-- ⚠️ SÓ NUVEM: a conferência e a montagem rodam na nuvem; o servidor da loja pula o arquivo inteiro (a tabela fica em SO_NUVEM no
-- sync-daemon) e recebe só as alocações publicadas, pelo caminho de sempre. Idempotente; nada que apague objeto (LIC-171).
-- RLS ligada e SEM política (como a 598): só a API lê.
set local lock_timeout = '5s';

create table if not exists escala_regra_loja (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  tipo             text not null,
  params           jsonb not null default '{}'::jsonb,
  forca            text not null default 'obrigatoria',
  vale_de          date,
  vale_ate         date,
  frase            text,
  origem           text not null default 'formulario',
  situacao         text not null default 'valendo',
  criado_por       uuid,
  criado_por_nome  text,
  mudado_por       uuid,
  mudado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp(),
  deleted_at       timestamptz
);
alter table escala_regra_loja enable row level security;

-- A lista e a conferência leem as regras vivas de uma loja.
create index if not exists ix_escala_regra_loja_loja
  on escala_regra_loja (tenant_id, unidade_id, criado_em) where deleted_at is null;

do $$
begin
  if to_regclass(format('%I.escala_regra_loja', current_schema())) is null then
    raise exception '604: a tabela das regras da escala da loja não entrou';
  end if;
end $$;

-- Conferência (no mesmo Run): a tabela (com RLS), as colunas e os índices.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname = 'escala_regra_loja'
union all
select 'coluna', column_name, data_type
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'escala_regra_loja'
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename = 'escala_regra_loja'
 order by 1, 2;
