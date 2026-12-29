-- @cloud-only
-- 636 — A GORJETA DO MÊS, a fase D4 dos prazos das pessoas (protótipo `mockups/regem-prazos-das-pessoas.html`, aba "Gorjeta"). Só NUVEM: as
-- seis tabelas ficam em SO_NUVEM no `backend/edge/sync-daemon.mjs`, e nenhuma tabela que sincroniza ganha coluna. ⚠️ NUVEM antes do merge.
--
-- `gorjeta_regra`: como cada loja divide a taxa de serviço. Sem a linha, ou com a forma vazia, a loja ainda não disse: o Regem só soma.
-- `gorjeta_funcao`: quem entra e quantos pontos vale, por loja e função. Sem a linha, entra sem pontos; a gerência fica de fora.
-- `gorjeta_fechamento`: o retrato do mês fechado. O ponto e a venda corrigidos depois não mexem nele: só a reabertura, com o motivo.
-- `gorjeta_parte`: a parte de cada um no retrato, e quem ficou de fora com o porquê. O nome e a função são os do dia do fechamento, e a
--   linha não aponta para o cadastro de propósito: quem sai da loja continua no mês em que trabalhou.
-- `gorjeta_evento`: cada mudança de regra, conferência, fechamento, reabertura e envio, um por linha. Só cresce.
-- `gorjeta_ajuste`: quem vê a parte de cada um. Sem linha valem os de fábrica, os mesmos `default` daqui.
--
-- Os valores são em centavos, e a soma das partes é o total: a conta é do serviço, e o banco confere a de cima.
--
-- Idempotente; nada que apague objeto (LIC-171): os gatilhos por `create or replace trigger`. RLS ligada, com a regra por empresa posta
-- pelo bloco do fim (mig 615).

set local lock_timeout = '5s';

create table if not exists gorjeta_regra (
  unidade_id            uuid primary key references unidade(id) on delete cascade,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  -- Horas × pontos da função, ou a mesma parte para cada um. Nula: a loja ainda não disse.
  forma                 text,
  -- De onde ela vem.
  origem                text,
  -- O que fica na loja para os encargos, em %. O que a convenção deixa é conferido a cada leitura, e não aqui.
  retem                 smallint not null default 0,
  confirmada_em         timestamptz,
  confirmada_por        uuid,
  confirmada_por_nome   text,
  atualizado_em         timestamptz not null default clock_timestamp(),
  constraint ck_gorjeta_regra_forma check (forma in ('horas', 'igual')),
  constraint ck_gorjeta_regra_origem check (origem in ('convencao', 'acordo', 'contrato')),
  constraint ck_gorjeta_regra_retem check (retem between 0 and 20 and (retem = 0 or forma is not null)),
  constraint ck_gorjeta_regra_confirmada check ((forma is null) = (origem is null) and (forma is null) = (confirmada_em is null))
);
alter table gorjeta_regra enable row level security;

create index if not exists ix_gorjeta_regra_empresa on gorjeta_regra (tenant_id);

create table if not exists gorjeta_funcao (
  unidade_id            uuid not null references unidade(id) on delete cascade,
  funcao_id             uuid not null references funcao(id) on delete cascade,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  entra                 boolean not null,
  -- Nulo: a loja ainda não disse.
  pontos                smallint,
  atualizado_em         timestamptz not null default clock_timestamp(),
  atualizado_por        uuid,
  atualizado_por_nome   text,
  primary key (unidade_id, funcao_id),
  constraint ck_gorjeta_funcao_pontos check (pontos between 1 and 100)
);
alter table gorjeta_funcao enable row level security;

create index if not exists ix_gorjeta_funcao_empresa on gorjeta_funcao (tenant_id);

create table if not exists gorjeta_fechamento (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid not null references unidade(id) on delete cascade,
  mes                   text not null,
  -- A regra como estava: mudar a de hoje não mexe no mês fechado.
  forma                 text not null,
  origem                text not null,
  retem                 smallint not null,
  regra_em              timestamptz not null,
  regra_por_nome        text,
  -- [{ id, nome, entra, pontos }], as funções de quem estava no mês.
  funcoes               jsonb not null default '[]'::jsonb,
  -- [{ forma, nome, centavos }], o que entrou por forma de pagamento.
  entrou                jsonb not null,
  total                 bigint not null,
  fica                  bigint not null,
  dividido              bigint not null,
  -- Quantas pessoas dividiram.
  pessoas               smallint not null,
  pedido                uuid not null,
  fechado_em            timestamptz not null default clock_timestamp(),
  fechado_por           uuid,
  fechado_por_nome      text,
  reaberto_em           timestamptz,
  reaberto_por          uuid,
  reaberto_por_nome     text,
  reaberto_motivo       text,
  constraint ck_gorjeta_fechamento_mes check (mes ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  constraint ck_gorjeta_fechamento_forma check (forma in ('horas', 'igual')),
  constraint ck_gorjeta_fechamento_origem check (origem in ('convencao', 'acordo', 'contrato')),
  constraint ck_gorjeta_fechamento_retem check (retem between 0 and 20),
  constraint ck_gorjeta_fechamento_conta check (total > 0 and fica >= 0 and dividido > 0 and total = fica + dividido and pessoas > 0),
  constraint ck_gorjeta_fechamento_listas check (jsonb_typeof(funcoes) = 'array' and jsonb_typeof(entrou) = 'array'),
  constraint ck_gorjeta_fechamento_reaberto check ((reaberto_em is null) = (reaberto_motivo is null) and char_length(reaberto_motivo) between 1 and 300)
);
alter table gorjeta_fechamento enable row level security;

-- Um mês fechado por loja. O reaberto fica guardado, e o mês pode fechar de novo.
create unique index if not exists uq_gorjeta_fechamento_vivo on gorjeta_fechamento (tenant_id, unidade_id, mes) where reaberto_em is null;
-- A repetição da rede: o mesmo toque não fecha duas vezes.
create unique index if not exists uq_gorjeta_fechamento_pedido on gorjeta_fechamento (tenant_id, pedido);

create table if not exists gorjeta_parte (
  fechamento_id         uuid not null references gorjeta_fechamento(id) on delete cascade,
  colaborador_id        uuid not null,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  -- A ordem na divisão: é ela que decide o centavo no empate.
  ordem                 smallint not null,
  nome                  text not null,
  funcao_id             uuid,
  funcao                text not null default '',
  pontos                smallint,
  minutos               integer,
  centavos              bigint,
  nota                  text,
  -- Por que ficou de fora. Vazio: dividiu.
  fora                  text,
  -- O presidente deixou de fora neste mês, porque faltava o ponto.
  por_escolha           boolean not null default false,
  -- Quem tem o acesso de presidente: a gerência não vê a linha.
  so_presidente         boolean not null default false,
  primary key (fechamento_id, colaborador_id),
  constraint ck_gorjeta_parte_valor check ((centavos is null) = (fora is not null) and centavos >= 0),
  constraint ck_gorjeta_parte_conta check (pontos between 1 and 100 and minutos >= 0),
  constraint ck_gorjeta_parte_escolha check (fora is not null or not (por_escolha or so_presidente))
);
alter table gorjeta_parte enable row level security;

-- "Minha gorjeta": os meses de uma pessoa.
create index if not exists ix_gorjeta_parte_pessoa on gorjeta_parte (tenant_id, colaborador_id);

create table if not exists gorjeta_evento (
  id                    uuid primary key default gen_random_uuid(),
  -- A ordem em que aconteceu: dois na mesma transação não empatam.
  ordem                 bigint generated always as identity,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid not null references unidade(id) on delete cascade,
  -- Vazio na mudança de regra, que vale para os meses que ainda não fecharam.
  mes                   text,
  fechamento_id         uuid references gorjeta_fechamento(id) on delete cascade,
  acao                  text not null,
  -- O que mudou, para quem foi, o que ficou conferido. Sem a parte de ninguém.
  detalhe               jsonb not null default '{}'::jsonb,
  -- A repetição da rede: o mesmo pedido não grava duas vezes.
  pedido                uuid,
  so_presidente         boolean not null default false,
  quem_id               uuid,
  quem_nome             text,
  perfil                text,
  criado_em             timestamptz not null default clock_timestamp(),
  constraint ck_gorjeta_evento_acao check (acao in ('regra', 'conferiu', 'fechou', 'reabriu', 'mandou', 'perguntou', 'folha')),
  constraint ck_gorjeta_evento_mes check (mes ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' and (mes is not null or acao in ('regra', 'perguntou'))),
  constraint ck_gorjeta_evento_fechamento check ((fechamento_id is not null) = (acao in ('fechou', 'reabriu', 'mandou', 'folha'))),
  constraint ck_gorjeta_evento_detalhe check (jsonb_typeof(detalhe) = 'object')
);
alter table gorjeta_evento enable row level security;

create index if not exists ix_gorjeta_evento_loja on gorjeta_evento (tenant_id, unidade_id, ordem);
create unique index if not exists uq_gorjeta_evento_pedido on gorjeta_evento (tenant_id, pedido) where pedido is not null;

create table if not exists gorjeta_ajuste (
  tenant_id             uuid primary key references empresa(id) on delete cascade,
  -- Cada pessoa vê a parte dela depois de fechado.
  pessoa_ve             boolean not null default true,
  -- O gerente vê a parte de cada um da loja dele. Desligado, só confere as horas e os pontos.
  gerencia_ve           boolean not null default false,
  atualizado_em         timestamptz not null default clock_timestamp(),
  atualizado_por        uuid,
  atualizado_por_nome   text
);
alter table gorjeta_ajuste enable row level security;

create or replace function gorjeta_nao_muda() returns trigger language plpgsql as $$
begin
  -- No fechamento, só o que diz que ele foi reaberto, e uma vez só. (Um `if` dentro do outro: as outras tabelas não têm a coluna.)
  if tg_table_name = 'gorjeta_fechamento' then
    if old.reaberto_em is null and new.reaberto_em is not null
       and (to_jsonb(new) - array['reaberto_em', 'reaberto_por', 'reaberto_por_nome', 'reaberto_motivo'])
         = (to_jsonb(old) - array['reaberto_em', 'reaberto_por', 'reaberto_por_nome', 'reaberto_motivo']) then
      return new;
    end if;
  end if;
  raise exception '%: o mês fechado e o histórico não mudam depois de gravados', tg_table_name;
end;
$$;

create or replace trigger trg_gorjeta_fechamento_nao_muda
  before update on gorjeta_fechamento
  for each row execute function gorjeta_nao_muda();
create or replace trigger trg_gorjeta_parte_nao_muda
  before update on gorjeta_parte
  for each row execute function gorjeta_nao_muda();
create or replace trigger trg_gorjeta_evento_nao_muda
  before update on gorjeta_evento
  for each row execute function gorjeta_nao_muda();

-- A separação por empresa (mig 615): a regra de cada tabela nova. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('gorjeta_regra', 9), ('gorjeta_funcao', 8), ('gorjeta_fechamento', 23), ('gorjeta_parte', 14), ('gorjeta_evento', 14), ('gorjeta_ajuste', 6)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 3 from pg_indexes x
         where x.schemaname = current_schema()
           and x.indexname in ('uq_gorjeta_fechamento_vivo', 'uq_gorjeta_fechamento_pedido', 'uq_gorjeta_evento_pedido'))
union all
select 'os gatilhos do que não muda',
       (select count(*) = 3 from pg_trigger g
         where (g.tgname, g.tgrelid) in (('trg_gorjeta_fechamento_nao_muda', to_regclass('gorjeta_fechamento')),
                                         ('trg_gorjeta_parte_nao_muda', to_regclass('gorjeta_parte')),
                                         ('trg_gorjeta_evento_nao_muda', to_regclass('gorjeta_evento'))))
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as seis tabelas têm a regra dela.
select 'a regra por empresa nas seis tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 6 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
