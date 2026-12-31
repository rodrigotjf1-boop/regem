-- @cloud-only
-- 660 — OS CONTRATOS DA LOJA (fases CX3 a CX5; protótipo `mockups/regem-caixa-e-contratos.html`, CX-10 a CX-14). O aluguel, o seguro, a marca, a
-- internet, os serviços, o que é emprestado e a proposta de exclusividade, cada um com a data que ainda dá para decidir. É uma parte de
-- Vencimentos: o contrato e a apólice continuam sendo papéis de lá (mig 602 e 617), e aqui mora o que a conta precisa a mais.
--
-- `contrato_loja` — um contrato. O id nasce na tela (a mesma tentativa é uma linha só, V149) ou é o do papel de Vencimentos de onde ele saiu. Sem
--   loja: vale para todas (a marca, a exclusividade). `acaba_em` só vale depois de conferida por uma pessoa (`conferido_em`); `papel_fim` é a data
--   que o papel dizia quando ela conferiu: chegou um aditivo com outra, vale a do aditivo.
-- `contrato_loja_reajuste` — o boleto do aluguel num mês, o índice com o mês e a fonte, e a conta. Nada busca índice: quem diz é a pessoa.
-- `contrato_loja_queda` — cada vez que a internet caiu, anotada por alguém da loja.
-- `contrato_loja_recado` — qual rascunho numerado das compras (`compra_rascunho`) é um recado de um contrato. O caminho do envio é o de lá.
-- `contrato_loja_pasta` — cada pasta que foi ao advogado: o que tinha dentro e quem mandou. É o caso do papel avulso (`pacote_avulso.de_id`).
-- `contrato_loja_evento` — a história do contrato. Lista fechada, sem valor e sem texto livre.
-- `contrato_loja_ajuste` — os ajustes. `contrato_loja_pin` — o teto de PIN errado (o PIN nunca é gravado).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. Idempotente; nada que apague objeto (LIC-171): gatilho por `create or replace
-- trigger`. RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Cada `alter` antes dos índices (ERR-539).
-- `criado_em` = clock_timestamp() (ERR-379).
set local lock_timeout = '5s';

create table if not exists contrato_loja (
  id                  uuid primary key,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid references unidade(id) on delete cascade,
  tipo                text not null check (tipo in ('aluguel', 'seguro', 'servico', 'emprestado', 'marca', 'proposta')),
  ramo                text check (ramo in ('internet', 'seguranca', 'pragas', 'outro')),
  nome                text not null check (length(nome) between 1 and 80),
  com_quem            text check (length(com_quem) between 1 and 120),
  -- O contrato, a apólice ou a foto, guardado em Vencimentos.
  papel_id            uuid references vencimento_papel(id) on delete set null,
  -- Para quem os recados vão: o contato é sempre o do cadastro.
  fornecedor_id       uuid references fornecedor(id) on delete set null,
  valor_centavos      bigint check (valor_centavos between 1 and 100000000000),
  dia_do_mes          smallint check (dia_do_mes between 1 and 31),
  comeca_em           date,
  acaba_em            date,
  conferido_em        timestamptz,
  conferido_por       uuid,
  conferido_por_nome  text,
  papel_fim           date,
  certificado_ate     date,
  -- O que só um tipo tem: o índice e as garantias do aluguel, o que o seguro cobre, a conta da exclusividade.
  dados               jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  versao              integer not null default 1,
  encerrado_em        timestamptz,
  encerrado_por       uuid,
  encerrado_por_nome  text,
  criado_por          uuid,
  criado_por_nome     text,
  criado_em           timestamptz not null default clock_timestamp(),
  updated_at          timestamptz not null default clock_timestamp(),
  constraint ck_contrato_loja_ramo check ((tipo = 'servico') = (ramo is not null)),
  constraint ck_contrato_loja_certificado check (certificado_ate is null or ramo = 'seguranca'),
  constraint ck_contrato_loja_conferido check (conferido_em is null or acaba_em is not null)
);
alter table contrato_loja enable row level security;
create index if not exists ix_contrato_loja_empresa on contrato_loja (tenant_id, unidade_id) where encerrado_em is null;
create index if not exists ix_contrato_loja_fornecedor on contrato_loja (fornecedor_id) where fornecedor_id is not null;
-- Um papel é de um contrato só.
create unique index if not exists uq_contrato_loja_papel on contrato_loja (papel_id) where papel_id is not null and encerrado_em is null;

create table if not exists contrato_loja_reajuste (
  id                  uuid primary key,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  contrato_id         uuid not null references contrato_loja(id) on delete cascade,
  -- O primeiro dia do mês do boleto.
  mes                 date not null check (extract(day from mes) = 1),
  base_centavos       bigint not null check (base_centavos between 1 and 100000000000),
  veio_centavos       bigint not null check (veio_centavos between 1 and 100000000000),
  certo_centavos      bigint not null check (certo_centavos between 0 and 200000000000),
  indice              text not null check (length(indice) between 1 and 40),
  -- Em centésimos de por cento: 626 = 6,26%. O IGP-M já fechou 12 meses negativo.
  indice_centesimos   integer not null check (indice_centesimos between -5000 and 10000),
  -- Até que mês o índice conta, e de onde a pessoa o tirou.
  indice_mes          date not null check (extract(day from indice_mes) = 1),
  fonte               text not null check (length(fonte) between 1 and 120),
  por                 uuid,
  por_nome            text,
  criado_em           timestamptz not null default clock_timestamp(),
  desfeito_em         timestamptz,
  desfeito_por        uuid,
  desfeito_por_nome   text
);
alter table contrato_loja_reajuste enable row level security;
create unique index if not exists uq_contrato_loja_reajuste_mes on contrato_loja_reajuste (contrato_id, mes) where desfeito_em is null;
create index if not exists ix_contrato_loja_reajuste_empresa on contrato_loja_reajuste (tenant_id);

create table if not exists contrato_loja_queda (
  id              uuid primary key,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  contrato_id     uuid not null references contrato_loja(id) on delete cascade,
  dia             date not null,
  das             time not null,
  ate             time not null,
  por             uuid,
  por_nome        text,
  criado_em       timestamptz not null default clock_timestamp(),
  tirada_em       timestamptz,
  tirada_por      uuid,
  tirada_por_nome text,
  constraint ck_contrato_loja_queda_horas check (das <> ate)
);
alter table contrato_loja_queda enable row level security;
create unique index if not exists uq_contrato_loja_queda_hora on contrato_loja_queda (contrato_id, dia, das) where tirada_em is null;
create index if not exists ix_contrato_loja_queda_empresa on contrato_loja_queda (tenant_id);

create table if not exists contrato_loja_recado (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references empresa(id) on delete cascade,
  -- Vazio: o recado de uma compra do caixa dos próximos dias.
  contrato_id    uuid references contrato_loja(id) on delete cascade,
  qual           text not null check (qual in ('boleto', 'perguntas', 'certificado', 'quedas', 'cancelar', 'devolver', 'compra')),
  -- De que mês, de que fim de contrato ou de que compra ele fala: o mesmo assunto sai uma vez só.
  sobre          text not null check (length(sobre) between 1 and 200),
  fornecedor_id  uuid not null references fornecedor(id) on delete cascade,
  rascunho_id    uuid not null references compra_rascunho(id) on delete cascade,
  criado_em      timestamptz not null default clock_timestamp(),
  constraint ck_contrato_loja_recado_de check ((qual = 'compra') = (contrato_id is null))
);
alter table contrato_loja_recado enable row level security;
create unique index if not exists uq_contrato_loja_recado_rascunho on contrato_loja_recado (rascunho_id);
create unique index if not exists uq_contrato_loja_recado_assunto on contrato_loja_recado (contrato_id, qual, sobre, fornecedor_id) where contrato_id is not null;
create unique index if not exists uq_contrato_loja_recado_compra on contrato_loja_recado (tenant_id, sobre, fornecedor_id) where contrato_id is null;

create table if not exists contrato_loja_pasta (
  -- É também o caso do papel avulso: cada pasta é um link seu.
  id                uuid primary key default gen_random_uuid(),
  ordem             bigint generated always as identity,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  contrato_id       uuid not null references contrato_loja(id) on delete cascade,
  itens             text[] not null check (cardinality(itens) between 1 and 10 and array_position(itens, null) is null),
  -- Como o advogado se chamava no dia.
  nomes             text not null check (length(nomes) between 1 and 300),
  chave             uuid not null,
  mandado_por       uuid,
  mandado_por_nome  text,
  criado_em         timestamptz not null default clock_timestamp()
);
alter table contrato_loja_pasta enable row level security;
create unique index if not exists uq_contrato_loja_pasta_chave on contrato_loja_pasta (tenant_id, chave);
create index if not exists ix_contrato_loja_pasta_contrato on contrato_loja_pasta (contrato_id, ordem);

create table if not exists contrato_loja_evento (
  id           uuid primary key default gen_random_uuid(),
  ordem        bigint generated always as identity,
  tenant_id    uuid not null references empresa(id) on delete cascade,
  contrato_id  uuid not null references contrato_loja(id) on delete cascade,
  acao         text not null check (acao in ('guardou', 'mudou', 'conferiu', 'corrigiu_data', 'anotou_boleto', 'desfez_boleto', 'fez_conta', 'anotou_queda', 'tirou_queda',
                                             'certificado', 'lembrete', 'mandou_recado', 'mandou_pasta', 'baixou_pasta', 'encerrou', 'voltou')),
  detalhe      jsonb not null default '{}'::jsonb check (jsonb_typeof(detalhe) = 'object'),
  por          uuid,
  por_nome     text,
  criado_em    timestamptz not null default clock_timestamp()
);
alter table contrato_loja_evento enable row level security;
create index if not exists ix_contrato_loja_evento_contrato on contrato_loja_evento (contrato_id, ordem);

create table if not exists contrato_loja_ajuste (
  tenant_id         uuid primary key references empresa(id) on delete cascade,
  -- "Primeiro aviso", do seguro e dos serviços. O do aluguel segue a lei.
  primeiro_aviso    smallint not null default 90 check (primeiro_aviso in (30, 60, 90)),
  conferir_reajuste boolean not null default true,
  versao            integer not null default 1,
  mudado_por        uuid,
  mudado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default clock_timestamp()
);
alter table contrato_loja_ajuste enable row level security;

create table if not exists contrato_loja_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null check (alvo in ('pasta')),
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table contrato_loja_pin enable row level security;

-- O que já aconteceu não muda: a história e a pasta que saiu.
create or replace function contrato_loja_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: não muda depois de gravado', tg_table_name;
end;
$$;
create or replace trigger trg_contrato_loja_evento_so_acrescenta before update on contrato_loja_evento
  for each row execute function contrato_loja_so_acrescenta();
create or replace trigger trg_contrato_loja_pasta_so_acrescenta before update on contrato_loja_pasta
  for each row execute function contrato_loja_so_acrescenta();

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('contrato_loja', 27), ('contrato_loja_reajuste', 17), ('contrato_loja_queda', 12), ('contrato_loja_recado', 8), ('contrato_loja_pasta', 10),
         ('contrato_loja_evento', 9), ('contrato_loja_ajuste', 8), ('contrato_loja_pin', 5)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 7 from pg_indexes x where x.schemaname = current_schema()
         and x.indexname in ('uq_contrato_loja_papel', 'uq_contrato_loja_reajuste_mes', 'uq_contrato_loja_queda_hora', 'uq_contrato_loja_recado_rascunho',
                             'uq_contrato_loja_recado_assunto', 'uq_contrato_loja_recado_compra', 'uq_contrato_loja_pasta_chave'))
union all
select 'o que não muda depois de gravado',
       (select count(*) = 2 from pg_trigger g
         where g.tgrelid in (to_regclass('contrato_loja_evento'), to_regclass('contrato_loja_pasta')) and g.tgname like 'trg\_%\_so\_acrescenta' and not g.tgisinternal)
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as oito tabelas têm a regra dela.
select 'a regra por empresa nas oito tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 8 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
