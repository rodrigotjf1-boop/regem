-- @cloud-only
-- 648 — O CAIXA DOS PRÓXIMOS DIAS E O CUSTO DO DINHEIRO, AS FASES CX1 E CX2 (protótipo `mockups/regem-caixa-e-contratos.html`, CX-1 a
-- CX-9 na opção recomendada): o saldo que a pessoa digita quando não há extrato, a previsão guardada de cada dia para conferir com o que
-- aconteceu, a data que ela combinou no "E se…", as propostas de crédito que ela quer comparar, o que é cada retirada de sócio e os juros
-- que o Banco Central publica.
--
-- NADA AQUI É A CONTA. O caixa dia a dia, as semanas, o dia mais baixo e as saídas saem sempre da mesma função (`caixa-90-dias/caixa.regras.ts` e
-- `e-se.ts`), do extrato, das vendas e das contas que já existem. E nada daqui contrata crédito, transfere ou paga: são anotações.
--
-- caixa_dias_ajuste — os ajustes, um por empresa: quantos dias olhar, com quantos dias avisar, o mínimo na conta. A linha nasce quando o
-- presidente abre a tela pela primeira vez, e é ela que diz de quais empresas a rotina guarda a previsão. Aqui fica também o dia em que ele
-- olhou o Registrato e o em que ligou o BC Protege+, os dois no site do Banco Central, sempre por ele.
--
-- caixa_dias_saldo — "Dizer o saldo de hoje", só acréscimo: quanto, de que dia, quem e quando. Vale para a empresa inteira e só até o próximo
-- extrato: o do banco sempre vale mais.
--
-- caixa_dias_previsao — a fotografia da previsão, uma por empresa e dia: o saldo previsto no fim de cada um dos dias seguintes, um número por
-- dia, a partir do próprio dia. Não muda depois de gravada: é o que permite dizer, um mês depois, se a conta acertou o menor saldo e o dia dele.
-- Sai sozinha depois de 120 dias.
--
-- caixa_dias_data — a compra ou a retirada que a pessoa combinou para outro dia. Muda só esta previsão: a conta em Contas a pagar, o pedido e
-- a agenda de impostos continuam como estão. "Desfazer" fecha a linha, sem apagar.
--
-- caixa_dias_proposta — a proposta de crédito que a pessoa copiou para comparar. O seguro, a tarifa e o imposto nulos querem dizer "não veio na
-- proposta": a tela diz o que falta, e nunca conta como zero. O Regem não manda proposta a ninguém.
--
-- caixa_dias_retirada — a resposta à pergunta "o que é esta retirada?", uma por saída do extrato (`banco_lancamento` do tipo `retirada_dono`).
--
-- bc_juro — as taxas de juro para empresas que o Banco Central publica toda semana, uma linha por tipo de crédito. É dado público, igual para
-- todas as empresas: não tem `tenant_id`, e a regra dela, aqui embaixo, é só de leitura. A taxa é o meio da lista dos bancos (a mediana).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que apague objeto
-- (LIC-171): gatilho por `create or replace trigger`. RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa dentro do
-- banco (`docs/rls-multitenant.md`). Cada `alter` logo depois do `create` da tabela, antes dos índices (a trava mais forte primeiro — ERR-539).
-- `criado_em` = clock_timestamp(): duas anotações da mesma transação não empatam (ERR-379). O "hoje" vem sempre do serviço, no fuso da loja.
set local lock_timeout = '5s';

create table if not exists caixa_dias_ajuste (
  tenant_id             uuid primary key references empresa(id) on delete cascade,
  -- "Quantos dias olhar" e "Avisar antes do aperto" (CX-1 e CX-5).
  dias                  smallint not null default 90 check (dias in (30, 60, 90)),
  avisar_antes          smallint not null default 10 check (avisar_antes in (7, 10, 15)),
  -- "O mínimo na conta": abaixo disso, a semana aparece como "Aperta".
  minimo_centavos       bigint not null default 300000 check (minimo_centavos between 0 and 100000000),
  so_se_faltar_centavos bigint not null default 300000 check (so_se_faltar_centavos in (300000, 500000, 1000000)),
  costume               boolean not null default true,
  perguntar_retirada    boolean not null default true,
  avisar_juro           boolean not null default true,
  lembrar_registrato    boolean not null default true,
  -- O dia em que a pessoa disse que olhou, e quem foi. O Regem não entra no site do Banco Central.
  registrato_em         date,
  registrato_por        uuid,
  registrato_por_nome   text,
  protege_em            date,
  protege_por           uuid,
  protege_por_nome      text,
  versao                integer not null default 1,
  mudado_por            uuid,
  mudado_por_nome       text,
  criado_em             timestamptz not null default clock_timestamp(),
  updated_at            timestamptz not null default clock_timestamp()
);
alter table caixa_dias_ajuste enable row level security;

create table if not exists caixa_dias_saldo (
  -- O id nasce na tela: a mesma tentativa é uma linha só (V149).
  id          uuid primary key,
  ordem       bigint generated always as identity,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  -- A conta no vermelho também é um saldo.
  centavos    bigint not null check (centavos between -100000000000 and 100000000000),
  -- O dia da loja em que a pessoa olhou a conta.
  dia         date not null,
  por         uuid,
  por_nome    text,
  criado_em   timestamptz not null default clock_timestamp()
);
alter table caixa_dias_saldo enable row level security;

create index if not exists ix_caixa_dias_saldo_empresa on caixa_dias_saldo (tenant_id, ordem desc);

create table if not exists caixa_dias_previsao (
  tenant_id   uuid not null references empresa(id) on delete cascade,
  -- O dia da loja em que a conta foi feita: é também o dia do primeiro número de `saldos`.
  feita_em    date not null,
  -- O saldo de onde ela partiu.
  saldo_em    date not null,
  saldo_de    text not null check (saldo_de in ('extrato', 'digitado')),
  -- O saldo previsto no fim de cada dia, em centavos, um dia depois do outro.
  saldos      bigint[] not null check (cardinality(saldos) between 1 and 91 and array_position(saldos, null) is null),
  criado_em   timestamptz not null default clock_timestamp(),
  primary key (tenant_id, feita_em)
);
alter table caixa_dias_previsao enable row level security;

create index if not exists ix_caixa_dias_previsao_velha on caixa_dias_previsao (feita_em);

create table if not exists caixa_dias_data (
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid references unidade(id) on delete cascade,
  -- Qual saída da previsão mudou de dia: a chave dela, de onde ela vem e o nome que a tela mostrou. Nunca uma obrigação da agenda de impostos.
  chave             text not null check (length(chave) between 1 and 200),
  de_onde           text not null check (de_onde in ('lancada', 'recorrente', 'todo_mes', 'costume', 'pedido')),
  nome              text not null check (length(nome) between 1 and 200),
  fornecedor_id     uuid,
  de                date not null,
  para              date not null,
  -- Quanto muda de dia (a retirada muda pela metade) e quanto era a saída inteira.
  centavos          bigint not null check (centavos > 0),
  total_centavos    bigint not null,
  criado_por        uuid,
  criado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  desfeita_em       timestamptz,
  desfeita_por      uuid,
  desfeita_por_nome text,
  constraint ck_caixa_dias_data_dias check (para > de),
  constraint ck_caixa_dias_data_parte check (total_centavos >= centavos)
);
alter table caixa_dias_data enable row level security;

-- A mesma saída muda de dia uma vez só: para mudar de novo, desfaz a primeira.
create unique index if not exists uq_caixa_dias_data_valendo on caixa_dias_data (tenant_id, chave, de) where desfeita_em is null;

create table if not exists caixa_dias_proposta (
  id                    uuid primary key,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  de_quem               text not null check (length(de_quem) between 1 and 60),
  valor_centavos        bigint not null check (valor_centavos between 1 and 10000000000),
  vezes                 smallint not null check (vezes between 1 and 120),
  -- Em milésimos de por cento ao mês: 2300 = 2,30%.
  juro_mes_milesimos    integer not null check (juro_mes_milesimos between 0 and 100000),
  -- Nulo = não veio na proposta. Zero = a proposta diz que não cobra.
  seguro_centavos       bigint check (seguro_centavos between 0 and 10000000000),
  tarifa_centavos       bigint check (tarifa_centavos between 0 and 10000000000),
  imposto_centavos      bigint check (imposto_centavos between 0 and 10000000000),
  criado_por            uuid,
  criado_por_nome       text,
  criado_em             timestamptz not null default clock_timestamp(),
  tirada_em             timestamptz,
  tirada_por            uuid,
  tirada_por_nome       text
);
alter table caixa_dias_proposta enable row level security;

create index if not exists ix_caixa_dias_proposta_valendo on caixa_dias_proposta (tenant_id, criado_em) where tirada_em is null;

create table if not exists caixa_dias_retirada (
  lancamento_id   uuid primary key references banco_lancamento(id) on delete cascade,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  o_que_e         text not null check (o_que_e in ('pro_labore', 'lucro', 'adiantamento', 'conta_da_empresa')),
  -- De qual sócio: o cadastro dele, e o nome como estava no dia da resposta.
  quem_id         uuid references colaborador(id) on delete set null,
  quem            text check (length(quem) between 1 and 80),
  versao          integer not null default 1,
  por             uuid,
  por_nome        text,
  criado_em       timestamptz not null default clock_timestamp(),
  updated_at      timestamptz not null default clock_timestamp()
);
alter table caixa_dias_retirada enable row level security;

create index if not exists ix_caixa_dias_retirada_empresa on caixa_dias_retirada (tenant_id);

create table if not exists bc_juro (
  tipo              text primary key check (tipo in ('antecipar', 'giro', 'garantida', 'especial')),
  -- O código da modalidade na lista do Banco Central, para empresas (segmento 2).
  codigo            text not null,
  -- A semana da lista, a taxa do meio dela ao ano, em centésimos de por cento (1646 = 16,46%), e quantos bancos entraram.
  de                date,
  ate               date,
  ano_centesimos    integer check (ano_centesimos between 0 and 10000000),
  bancos            integer check (bancos > 0),
  lida_em           timestamptz,
  -- A leitura é uma por dia para o Regem inteiro: quem pega a vez carimba aqui. O motivo da última que não deu certo, sem dado de ninguém.
  tentou_em         timestamptz,
  erro              text,
  constraint ck_bc_juro_inteira check ((ano_centesimos is null) = (lida_em is null) and (ano_centesimos is null) = (ate is null))
);
alter table bc_juro enable row level security;

insert into bc_juro (tipo, codigo) values ('antecipar', '303101'), ('giro', '210101'), ('garantida', '217101'), ('especial', '216101')
on conflict (tipo) do nothing;

create or replace function caixa_dias_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: não muda depois de gravado', tg_table_name;
end;
$$;

create or replace trigger trg_caixa_dias_saldo_so_acrescenta
  before update on caixa_dias_saldo
  for each row execute function caixa_dias_so_acrescenta();
create or replace trigger trg_caixa_dias_previsao_so_acrescenta
  before update on caixa_dias_previsao
  for each row execute function caixa_dias_so_acrescenta();

do $$
declare t text;
begin
  foreach t in array array['caixa_dias_ajuste', 'caixa_dias_saldo', 'caixa_dias_previsao', 'caixa_dias_data', 'caixa_dias_proposta', 'caixa_dias_retirada',
                           'bc_juro'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '648: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). As seis com `tenant_id` ganham a regra pela função. A dos
-- juros não tem empresa: é dado público que a tela lê, e a regra dela é daqui, só de leitura.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'regem_rls') then
    if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'bc_juro' and policyname = 'barreira_so_leitura') then
      create policy barreira_so_leitura on bc_juro for select to regem_rls using (true);
      grant select on table bc_juro to regem_rls;
    end if;
  end if;
end $$;

do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 7 tabelas com a RLS ligada, as colunas de cada uma, os índices, os dois gatilhos e as quatro taxas à espera da
-- primeira leitura.
with minhas(nome) as (
  values ('caixa_dias_ajuste'), ('caixa_dias_saldo'), ('caixa_dias_previsao'), ('caixa_dias_data'), ('caixa_dias_proposta'), ('caixa_dias_retirada'), ('bc_juro')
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
select 'indices', x.tablename::text, count(*)::text
  from pg_indexes x join minhas m on m.nome = x.tablename
 where x.schemaname = current_schema()
 group by x.tablename
union all
select 'gatilho', t.tgname::text, c.relname::text
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and t.tgname in ('trg_caixa_dias_saldo_so_acrescenta', 'trg_caixa_dias_previsao_so_acrescenta')
union all
select 'juros', 'bc_juro', count(*)::text from bc_juro
 order by 1, 2;
