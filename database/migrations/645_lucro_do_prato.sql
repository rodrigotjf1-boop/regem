-- @cloud-only
-- 645 — O LUCRO DE CADA PRATO (fases LP1 e LP2; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-1 a LP-8 e LP-14 na opção
-- recomendada — a primeira peça da AG11 do plano do ecossistema de agentes). Quanto sobra de cada prato em cada lugar, o preço novo com a
-- prévia e o PIN, a volta por 30 dias e o aviso do custo que mudou na nota.
--
-- O preço, o custo da ficha, as taxas e as vendas NÃO se copiam: a conta sai deles na hora, pela calculadora de preço. Aqui fica só o que a
-- pessoa disse, o preço que ela mudou por aqui (para poder voltar) e o custo de antes (para saber o que a nota mudou).
--
-- `prato`: o id do produto, ou `produto:variação` quando ele tem variações.
--
-- lucro_ajuste — os ajustes do lucro de cada prato, um por empresa. Sem a linha, valem os de fábrica (os `default` daqui). `limite_custo`: a
-- partir de quantos por cento o custo que subiu vira aviso. `inflacao`: com que reajuste se compara — 'cidade' (a da loja), 'pais' ou o
-- código IBGE de uma das regiões que têm o índice. `gerente_ve`: o gerente vê quanto sobra dos pratos da loja dele; mudar preço, nunca.
--
-- lucro_mudanca e lucro_mudanca_item — cada vez que alguém mudou preços por aqui, e o preço GRAVADO de cada lugar antes e depois, em
-- centavos. Nulo é o preço em branco (no cardápio digital, "igual ao balcão"): é por isso que a volta sabe devolvê-lo. `chave`: a repetição do
-- mesmo toque devolve a mesma mudança. `volta_de`: esta mudança é a volta de outra; o item que voltou aponta para ela em `volta_id`.
--
-- lucro_adiado — "Deixar assim": até quando o prato não pede nada.
--
-- lucro_custo_base — cada insumo do prato, em cada loja, quando a conta foi olhada pela última vez: { insumo: { custo, notas, antes } }. O
-- custo é em reais por unidade do estoque; `notas`, a marca das notas de compra que havia, que separa a alta da nota do custo corrigido à
-- mão; `antes`, o custo de antes da alta que ainda não avisou, para a alta aos poucos somar até passar do limite.
--
-- lucro_custo_mudou — o prato cujo custo mudou numa nota: o antes e o depois do custo dele, em centavos, os insumos que puxaram
-- (`causas`) e onde ele passou a dar prejuízo (`perde_em`). `conferido_em`: quem cuida da loja olhou a nota e disse que está certa.
--
-- lucro_inflacao — a inflação de comer fora em 12 meses, em centésimos de por cento, do país e das regiões em que o IBGE a calcula (o código
-- do lugar é o dele). Dado de fora, sem empresa: uma leitura para o Regem inteiro.
--
-- lucro_pin — o teto de PIN errado de cada pessoa em cada coisa, reservado na mesma instrução que confere. O PIN nunca é gravado.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). O preço muda em `produto`, que desce
-- à loja como sempre. NUVEM antes do merge. Idempotente; nada que apague objeto (LIC-171). RLS ligada: só a API lê, e o arquivo termina
-- com o bloco da separação por empresa. Cada `alter` logo depois do `create` da tabela, antes dos índices (ERR-539).
set local lock_timeout = '5s';

create table if not exists lucro_ajuste (
  tenant_id        uuid primary key references empresa(id) on delete cascade,
  avisar_prejuizo  boolean not null default true,
  limite_custo     smallint not null default 10,
  mostrar_tipos    boolean not null default true,
  inflacao         text not null default 'cidade',
  gerente_ve       boolean not null default false,
  versao           integer not null default 0,
  quem_id          uuid,
  quem_nome        text,
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_lucro_ajuste_limite check (limite_custo in (5, 10, 15)),
  constraint ck_lucro_ajuste_inflacao check (inflacao in ('cidade', 'pais') or inflacao ~ '^[0-9]{4,7}$')
);
alter table lucro_ajuste enable row level security;

create table if not exists lucro_mudanca (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references empresa(id) on delete cascade,
  chave      uuid not null,
  volta_de   uuid references lucro_mudanca(id) on delete cascade,
  quem_id    uuid,
  quem_nome  text,
  feita_em   timestamptz not null default clock_timestamp()
);
alter table lucro_mudanca enable row level security;
create unique index if not exists uq_lucro_mudanca_chave on lucro_mudanca (tenant_id, chave);
create index if not exists ix_lucro_mudanca_empresa on lucro_mudanca (tenant_id, feita_em desc);
create index if not exists ix_lucro_mudanca_volta on lucro_mudanca (volta_de) where volta_de is not null;

create table if not exists lucro_mudanca_item (
  mudanca_id     uuid not null references lucro_mudanca(id) on delete cascade,
  produto_id     uuid not null references produto(id) on delete cascade,
  lugar          text not null,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  de_centavos    integer,
  para_centavos  integer,
  volta_id       uuid references lucro_mudanca(id) on delete set null,
  primary key (mudanca_id, produto_id, lugar),
  constraint ck_lucro_mudanca_item_lugar check (lugar in ('balcao', 'cardapio', 'ifood', '99food')),
  constraint ck_lucro_mudanca_item_precos check (de_centavos is distinct from para_centavos and coalesce(de_centavos, 1) >= 0 and coalesce(para_centavos, 1) >= 0)
);
alter table lucro_mudanca_item enable row level security;
create index if not exists ix_lucro_mudanca_item_produto on lucro_mudanca_item (produto_id);
create index if not exists ix_lucro_mudanca_item_volta on lucro_mudanca_item (volta_id) where volta_id is not null;

create table if not exists lucro_adiado (
  tenant_id  uuid not null references empresa(id) on delete cascade,
  prato      text not null,
  ate        date not null,
  quem_id    uuid,
  quem_nome  text,
  em         timestamptz not null default clock_timestamp(),
  primary key (tenant_id, prato)
);
alter table lucro_adiado enable row level security;

create table if not exists lucro_custo_base (
  unidade_id  uuid not null references unidade(id) on delete cascade,
  prato       text not null,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  insumos     jsonb not null,
  updated_at  timestamptz not null default clock_timestamp(),
  primary key (unidade_id, prato),
  constraint ck_lucro_custo_base_insumos check (jsonb_typeof(insumos) = 'object')
);
alter table lucro_custo_base enable row level security;
create index if not exists ix_lucro_custo_base_empresa on lucro_custo_base (tenant_id);

create table if not exists lucro_custo_mudou (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  prato               text not null,
  -- O dia da loja em que a mudança foi vista.
  dia                 date not null,
  -- De qual custo do prato são os dois números: o do salão, ou o da entrega, que leva a embalagem.
  canal               text not null,
  de_centavos         integer not null,
  para_centavos       integer not null,
  causas              jsonb not null default '[]'::jsonb,
  perde_em            text[] not null default '{}',
  criado_em           timestamptz not null default clock_timestamp(),
  conferido_em        timestamptz,
  conferido_por       uuid,
  conferido_por_nome  text,
  constraint ck_lucro_custo_mudou_canal check (canal in ('balcao', 'delivery')),
  constraint ck_lucro_custo_mudou_causas check (jsonb_typeof(causas) = 'array'),
  constraint ck_lucro_custo_mudou_lugares check (perde_em <@ array['balcao', 'cardapio', 'ifood', '99food'])
);
alter table lucro_custo_mudou enable row level security;
create index if not exists ix_lucro_custo_mudou_empresa on lucro_custo_mudou (tenant_id, criado_em desc);
create index if not exists ix_lucro_custo_mudou_loja on lucro_custo_mudou (unidade_id);

create table if not exists lucro_inflacao (
  lugar       text primary key,
  mes         text not null,
  centesimos  integer not null,
  lido_em     timestamptz not null default clock_timestamp(),
  constraint ck_lucro_inflacao_lugar check (lugar ~ '^[0-9]{1,7}$'),
  constraint ck_lucro_inflacao_mes check (mes ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
alter table lucro_inflacao enable row level security;

create table if not exists lucro_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table lucro_pin enable row level security;

comment on table lucro_mudanca is 'Lucro de cada prato (mig 645): cada vez que alguém mudou preços por aqui, com o PIN de aprovação; dá para voltar por 30 dias';
comment on table lucro_custo_mudou is 'Lucro de cada prato (mig 645): o prato cujo custo mudou numa nota de compra, com o antes, o depois e os insumos que puxaram';

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). As que têm `tenant_id` ganham a regra pela função. A
-- inflação não tem empresa: é dado público que a tela da loja lê, e a regra dela é daqui, só de leitura.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'regem_rls')
     and not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'lucro_inflacao' and policyname = 'barreira_so_leitura') then
    create policy barreira_so_leitura on lucro_inflacao for select to regem_rls using (true);
    grant select on table lucro_inflacao to regem_rls;
  end if;
end $$;

do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as onze linhas têm de vir com `ok = true` =====
select t.nome as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = t.nome and c.relrowsecurity) as ok
  from unnest(array['lucro_ajuste', 'lucro_mudanca', 'lucro_mudanca_item', 'lucro_adiado', 'lucro_custo_base', 'lucro_custo_mudou', 'lucro_inflacao', 'lucro_pin']) as t(nome)
union all
select i.nome, to_regclass(current_schema() || '.' || i.nome) is not null
  from unnest(array['uq_lucro_mudanca_chave', 'ix_lucro_mudanca_empresa', 'ix_lucro_custo_mudou_empresa']) as i(nome);
