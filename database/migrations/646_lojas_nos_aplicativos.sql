-- @cloud-only
-- 646 — A LOJA CERTA EM TODOS OS APLICATIVOS (fases AP1 e AP2; protótipo `mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-7, AP-14 e
-- AP-15 na opção recomendada — a segunda peça da AG11 do plano do ecossistema de agentes). O que está diferente do cadastro no iFood, na 99,
-- no totem e na TV, com desde quando, e arrumar dali mesmo.
--
-- O cadastro e o cardápio de cada aplicativo NÃO se copiam: a leitura do cardápio é a de "Conferir com os apps" (mig 405), e as pausas, os
-- horários e os dias especiais são os de sempre. Aqui fica só o que se achou, o que a pessoa disse e as leituras que não tinham onde morar.
--
-- aplicativo_achado — uma linha por loja, aplicativo, assunto e alvo, e uma só aberta por alvo. `alvo`: o id do produto, a data do dia
-- especial, 'loja' ou 'semana'. `visto`: o que se viu dos dois lados (dinheiro em centavos, instante em ISO), e `leitura_em`, a leitura que
-- mostrou. Ela só fecha com uma leitura nova que mostre o certo: "não consegui ler" não abre nem fecha. `situacao`:
--   aberto     pede alguém;
--   espera     o lugar foi pausado à mão com o produto em falta: só vira erro se seguir pausado depois que o produto voltar;
--   proposito  a pessoa disse que é assim mesmo, até `quieto_ate` (nulo = sempre);
--   mudei      ela disse que já mudou no Portal, e o Regem ainda não conferiu;
--   resolvido  acabou.
-- `acao` e `acao_em`: o que foi pedido ao aplicativo e ainda espera a resposta dele. É a vez de quem tocou: dois toques fazem uma vez.
--
-- aplicativo_leitura — a última leitura boa de cada coisa, e a falha mais nova, se houve: a loja aberta ou fechada (`loja`), o horário da
-- semana (`horario`) e, do próprio Regem (`regem`), quanto cada produto vendeu em 30 dias (`vendas`).
--
-- aplicativo_ajuste — o que conferir, um por empresa. Sem a linha, valem os de fábrica (os `default` daqui). `limite_preco`: a partir de
-- quantos centavos de diferença o preço entra na lista. `foto_vende`: quantos o produto precisa vender em 30 dias para a falta da foto entrar
-- (nulo = não conferir a foto).
--
-- aplicativo_pin — o teto de PIN errado de cada pessoa em cada coisa, reservado na mesma instrução que confere. O PIN nunca é gravado.
--
-- conferencia_app_ignorado.ate — até que dia vale o "de propósito" do preço (nulo = sempre, como o "Ignorar" de "Conferir com os apps").
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). NUVEM antes do merge. Idempotente;
-- nada que apague objeto (LIC-171). RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa. O `alter` da tabela que
-- já existe vem primeiro e sozinho (ERR-539).
set local lock_timeout = '5s';

alter table conferencia_app_ignorado add column if not exists ate date;

create table if not exists aplicativo_ajuste (
  tenant_id     uuid primary key references empresa(id) on delete cascade,
  loja_fechada  boolean not null default true,
  sem_estoque   boolean not null default true,
  voltou        boolean not null default true,
  limite_preco  integer not null default 0,
  horario       boolean not null default true,
  foto_vende    smallint default 30,
  versao        integer not null default 0,
  quem_id       uuid,
  quem_nome     text,
  updated_at    timestamptz not null default clock_timestamp(),
  constraint ck_aplicativo_ajuste_preco check (limite_preco in (0, 100, 200)),
  constraint ck_aplicativo_ajuste_foto check (foto_vende is null or foto_vende in (30, 60))
);
alter table aplicativo_ajuste enable row level security;

create table if not exists aplicativo_achado (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  aplicativo       text not null,
  assunto          text not null,
  alvo             text not null,
  produto_id       uuid references produto(id) on delete cascade,
  situacao         text not null default 'aberto',
  visto            jsonb not null default '{}'::jsonb,
  leitura_em       timestamptz not null,
  aberto_em        timestamptz not null default clock_timestamp(),
  quieto_ate       date,
  quieto_em        timestamptz,
  quieto_por       uuid,
  quieto_por_nome  text,
  mudei_em         timestamptz,
  mudei_por        uuid,
  mudei_por_nome   text,
  acao             text,
  acao_em          timestamptz,
  acao_por         uuid,
  acao_por_nome    text,
  resolvido_em     timestamptz,
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_aplicativo_achado_aplicativo check (aplicativo in ('ifood', '99food', 'gogem', 'regemboard')),
  constraint ck_aplicativo_achado_assunto check (assunto in ('fora_de_venda', 'loja_fechada', 'sem_estoque', 'voltou', 'preco', 'horario', 'foto', 'tv', 'feriado')),
  constraint ck_aplicativo_achado_situacao check (situacao in ('aberto', 'espera', 'proposito', 'mudei', 'resolvido')),
  constraint ck_aplicativo_achado_visto check (jsonb_typeof(visto) = 'object'),
  constraint ck_aplicativo_achado_acao check ((acao is null) = (acao_em is null)),
  constraint ck_aplicativo_achado_resolvido check ((situacao = 'resolvido') = (resolvido_em is not null))
);
alter table aplicativo_achado enable row level security;
create unique index if not exists uq_aplicativo_achado_vivo on aplicativo_achado (unidade_id, aplicativo, assunto, alvo) where situacao <> 'resolvido';
create index if not exists ix_aplicativo_achado_empresa on aplicativo_achado (tenant_id, unidade_id) where situacao <> 'resolvido';
create index if not exists ix_aplicativo_achado_acao on aplicativo_achado (acao_em) where acao is not null and situacao <> 'resolvido';
create index if not exists ix_aplicativo_achado_resolvido on aplicativo_achado (resolvido_em) where situacao = 'resolvido';
create index if not exists ix_aplicativo_achado_produto on aplicativo_achado (produto_id) where produto_id is not null;

create table if not exists aplicativo_leitura (
  unidade_id   uuid not null references unidade(id) on delete cascade,
  aplicativo   text not null,
  fonte        text not null,
  tenant_id    uuid not null references empresa(id) on delete cascade,
  lido_em      timestamptz,
  dados        jsonb,
  tentado_em   timestamptz,
  erro_em      timestamptz,
  primary key (unidade_id, aplicativo, fonte),
  constraint ck_aplicativo_leitura_aplicativo check (aplicativo in ('regem', 'ifood', '99food')),
  constraint ck_aplicativo_leitura_fonte check (fonte in ('loja', 'horario', 'vendas')),
  constraint ck_aplicativo_leitura_dados check ((lido_em is null) = (dados is null))
);
alter table aplicativo_leitura enable row level security;
create index if not exists ix_aplicativo_leitura_empresa on aplicativo_leitura (tenant_id);

create table if not exists aplicativo_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table aplicativo_pin enable row level security;

comment on table aplicativo_achado is 'A loja certa em todos os aplicativos (mig 646): o que está diferente do cadastro no iFood, na 99, no totem e na TV, com desde quando e o que a pessoa disse';
comment on column conferencia_app_ignorado.ate is 'Até que dia vale o "de propósito" (mig 646); nulo = sempre';

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova").
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as seis linhas têm de vir com `ok = true` =====
select t.nome as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = t.nome and c.relrowsecurity) as ok
  from unnest(array['aplicativo_ajuste', 'aplicativo_achado', 'aplicativo_leitura', 'aplicativo_pin']) as t(nome)
union all
select 'uq_aplicativo_achado_vivo', to_regclass(current_schema() || '.uq_aplicativo_achado_vivo') is not null
union all
select 'conferencia_app_ignorado.ate',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'conferencia_app_ignorado' and column_name = 'ate');
