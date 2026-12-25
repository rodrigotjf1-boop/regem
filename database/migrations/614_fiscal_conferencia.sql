-- @cloud-only
-- 614 — A CONFERÊNCIA FISCAL DOS PRODUTOS (fase FR1 do fiscal do restaurante, só o servidor; protótipo
-- `mockups/regem-fiscal-do-restaurante.html`, FR-1 a FR-14 na opção recomendada — a sexta peça da AG8 do plano do ecossistema de
-- agentes). O Regem confere os códigos fiscais de todos os produtos à venda por regra fixa, manda a lista ao contador, guarda o que
-- ele respondeu e corrige com o PIN de aprovação do presidente. A 612 é das notas de compra e a 613, das contas a pagar (outras
-- frentes). As três fases seguintes (telas, nota de teste e Mister) não têm migration: o que elas guardam já nasce aqui.
--
-- NÃO existe tabela com o RESULTADO da conferência: ela é calculada na leitura, do cadastro de agora e com a mesma regra da emissão
-- (`fiscal/regras-uf.ts`). O que se guarda é só o que alguém decidiu:
--
-- fiscal_conferencia_lote — cada vez que alguém agiu sobre vários produtos: a lista mandada ao contador (`tipo = contador`) e a
-- correção (`tipo = correcao`, também a de um produto só). `chave` é a chave da tentativa que a tela manda: a mesma chave repetida
-- devolve o que a primeira fez, sem fazer de novo. `pedido` é o que foi pedido (nunca o PIN), para a repetição ser comparada campo a
-- campo; `resultado`, o que foi feito.
--
-- fiscal_conferencia_evento — "O que aconteceu" com cada produto, só acréscimo: foi ao contador, o contador respondeu, não se
-- aplica, voltou a conferir, corrigido. A situação do produto sai do ÚLTIMO evento dele, e só vale enquanto a `versao` for a de
-- agora: ela resume o produto (o nome e os quatro códigos) e a proposta. Mudou o produto ou a proposta, a confirmação cai sozinha.
-- `codigos` são os quatro códigos no momento; `proposta`, a lista do que não conferia (campo, de, para e a regra); `confirmado`, os
-- códigos exatos que o contador confirmou; `de` e `para`, o que a correção mudou. `ordem` desempata dois eventos do mesmo instante.
--
-- fiscal_conferencia_pin — o teto de PIN errado de cada pessoa em cada coisa (um produto, ou "vários"), reservado na mesma instrução
-- que confere. O PIN nunca é gravado.
--
-- fiscal_conferencia_ajuste — os ajustes da conferência, um por empresa. Sem a linha, valem os de fábrica (os `default` daqui).
--
-- fiscal_conferencia_loja — a última nota de TESTE de cada loja, com o que ela conferiu. Nasce vazia: quem preenche é a fase FR3.
-- `nota_teste_base` guarda com o que o teste foi feito (o regime, a receita dos 12 meses e a versão da nota): mudou, o teste vence.
-- `teste_serie` e `teste_numero` são a série e a numeração SÓ do teste — a emissão nunca as lê, e o teste nunca toca em
-- `fiscal_config` nem em `fiscal_serie`.
--
-- fiscal_ncm — a tabela oficial do NCM com a DESCRIÇÃO, lida do mesmo arquivo do IBPT que a DMS já importa (mig 291). Dado da
-- distribuição, sem empresa: serve à busca do NCM na tela.
--
-- ⚠️ SÓ NUVEM (FR-14): o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon); o código corrigido
-- desce no `produto`, como qualquer mudança do cadastro. Idempotente; nada que apague objeto (LIC-171): gatilho por `create or
-- replace trigger`. RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa dentro do banco
-- (`docs/rls-multitenant.md`). Cada `alter` logo depois do `create` da tabela, antes dos índices (a trava mais forte primeiro —
-- ERR-539). `criado_em` = clock_timestamp(): dois eventos da mesma transação não empatam (ERR-379).
set local lock_timeout = '5s';

create table if not exists fiscal_conferencia_lote (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  tipo        text not null check (tipo in ('contador', 'correcao')),
  chave       uuid not null,
  pedido      jsonb not null,
  resultado   jsonb not null default '{}'::jsonb,
  quantos     integer not null check (quantos > 0),
  contador    text,
  quem_id     uuid,
  quem_nome   text,
  perfil      text,
  criado_em   timestamptz not null default clock_timestamp()
);
alter table fiscal_conferencia_lote enable row level security;

-- A mesma tentativa é uma linha só (V24, V149).
create unique index if not exists uq_fiscal_conferencia_lote_chave on fiscal_conferencia_lote (tenant_id, chave);
-- A última lista mandada ao contador.
create index if not exists ix_fiscal_conferencia_lote_tipo on fiscal_conferencia_lote (tenant_id, tipo, criado_em desc, id);

create table if not exists fiscal_conferencia_evento (
  id             uuid primary key default gen_random_uuid(),
  ordem          bigint generated always as identity,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  produto_id     uuid not null references produto(id) on delete cascade,
  lote_id        uuid references fiscal_conferencia_lote(id) on delete cascade,
  acao           text not null check (acao in ('enviado', 'respondeu', 'nao_se_aplica', 'voltou', 'corrigido')),
  produto_nome   text not null,
  versao         text not null,
  codigos        jsonb not null,
  proposta       jsonb not null default '[]'::jsonb,
  resposta       text check (resposta in ('certo', 'outro', 'fica')),
  confirmado     jsonb,
  contador       text,
  respondido_em  date,
  motivo         text,
  de             jsonb,
  para           jsonb,
  quem_id        uuid,
  quem_nome      text,
  perfil         text,
  criado_em      timestamptz not null default clock_timestamp(),
  constraint ck_fiscal_conferencia_evento_resposta check ((acao = 'respondeu') = (resposta is not null))
);
alter table fiscal_conferencia_evento enable row level security;

-- O último evento de cada produto (a situação) e o histórico dele, do mais novo para o mais antigo.
create index if not exists ix_fiscal_conferencia_evento_produto on fiscal_conferencia_evento (tenant_id, produto_id, ordem desc);
-- Os produtos de uma lista mandada ao contador (a planilha é montada daqui, igual à que foi mandada).
create index if not exists ix_fiscal_conferencia_evento_lote on fiscal_conferencia_evento (lote_id) where lote_id is not null;

create or replace function fiscal_conferencia_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: o histórico não muda depois de gravado', tg_table_name;
end;
$$;

create or replace trigger trg_fiscal_conferencia_evento_so_acrescenta
  before update on fiscal_conferencia_evento
  for each row execute function fiscal_conferencia_so_acrescenta();

create table if not exists fiscal_conferencia_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table fiscal_conferencia_pin enable row level security;

create table if not exists fiscal_conferencia_ajuste (
  tenant_id             uuid primary key references empresa(id) on delete cascade,
  -- Avisar no dia o produto que trava a nota (FR-11).
  avisar_trava          boolean not null default true,
  -- Avisar o que não combina, uma vez por semana (FR-11).
  avisar_nao_combina    boolean not null default true,
  -- Lembrar quando o contador não responde, em dias úteis. Nulo = não lembrar.
  lembrar_contador_dias integer default 5 check (lembrar_contador_dias in (3, 5)),
  -- Lembrar do que falta para 01/03/2027.
  lembrar_marco         text not null default 'semana' check (lembrar_marco in ('semana', 'mes', 'nao')),
  -- Montar a conta "por dentro × por fora" em fevereiro e em agosto (FR-7).
  conta_dentro_fora     boolean not null default true,
  -- Contar quando uma norma das regras muda.
  avisar_norma          boolean not null default false,
  quem_id               uuid,
  quem_nome             text,
  updated_at            timestamptz not null default clock_timestamp()
);
alter table fiscal_conferencia_ajuste enable row level security;

create table if not exists fiscal_conferencia_loja (
  unidade_id           uuid primary key references unidade(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  nota_teste_situacao  text check (nota_teste_situacao in ('passou', 'conta_nao_bate', 'parou', 'recusada', 'sem_resposta')),
  nota_teste_em        timestamptz,
  nota_teste           jsonb,
  nota_teste_base      jsonb,
  teste_serie          integer,
  teste_numero         integer,
  updated_at           timestamptz not null default clock_timestamp()
);
alter table fiscal_conferencia_loja enable row level security;

create index if not exists ix_fiscal_conferencia_loja_empresa on fiscal_conferencia_loja (tenant_id);

create table if not exists fiscal_ncm (
  ncm            text primary key check (ncm ~ '^[0-9]{8}$'),
  descricao      text not null,
  versao         text not null,
  fonte          text not null,
  atualizada_em  timestamptz not null default clock_timestamp()
);
alter table fiscal_ncm enable row level security;

do $$
declare t text;
begin
  foreach t in array array['fiscal_conferencia_lote', 'fiscal_conferencia_evento', 'fiscal_conferencia_pin',
                           'fiscal_conferencia_ajuste', 'fiscal_conferencia_loja', 'fiscal_ncm'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '614: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). As cinco tabelas com `tenant_id` ganham a regra
-- pela função. A `fiscal_ncm` não tem empresa: é conteúdo da distribuição que a tela da loja lê — a regra dela é daqui, só de leitura.
-- Enquanto o papel e a função não existirem no banco, os dois blocos não fazem nada.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'regem_rls')
     and not exists (select 1 from pg_policies
                      where schemaname = current_schema() and tablename = 'fiscal_ncm' and policyname = 'barreira_so_leitura') then
    create policy barreira_so_leitura on fiscal_ncm for select to regem_rls using (true);
    grant select on table fiscal_ncm to regem_rls;
  end if;
end $$;

do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 6 tabelas com a RLS ligada, as colunas de cada uma, os índices e o gatilho.
with minhas(nome) as (
  values ('fiscal_conferencia_lote'), ('fiscal_conferencia_evento'), ('fiscal_conferencia_pin'),
         ('fiscal_conferencia_ajuste'), ('fiscal_conferencia_loja'), ('fiscal_ncm')
)
select 'tabela' as o_que, c.relname::text as nome, 'rls=' || c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join minhas m on m.nome = c.relname
 where n.nspname = current_schema() and c.relkind = 'r'
union all
select 'colunas', i.table_name::text, count(*)::text
  from information_schema.columns i join minhas m on m.nome = i.table_name
 where i.table_schema = current_schema()
 group by i.table_name
union all
select 'indice', x.tablename::text, x.indexname::text
  from pg_indexes x join minhas m on m.nome = x.tablename
 where x.schemaname = current_schema()
union all
select 'gatilho', c.relname::text, g.tgname::text
  from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace join minhas m on m.nome = c.relname
 where n.nspname = current_schema() and not g.tgisinternal
 order by 1, 2, 3;
