-- @cloud-only
-- 644 — A PASTA PARA QUEM RESPONDE AO FISCAL (fase QF3; protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-7 a QF-11). O que cada papel
-- do fiscal pede, junto num arquivo só, para o advogado ou a contadora, com "enviar", o número e o PIN. Continua a 633 (o caso) e a 642 (o
-- papel que sai fora do pacote do mês).
--
-- O CAMINHO É UM SÓ: o link do pacote do contador. Ele ganha três coisas:
--   `pacote_avulso_arquivo` — o arquivo que vai com o papel, CIFRADO, e a lista do que tem dentro com o resumo SHA-256 de cada um. O conteúdo
--     sai do banco quando nenhum link vale mais; o nome, o tamanho e os resumos ficam: é a cópia do que saiu.
--   `pacote_avulso.para` — quem recebe: alguém do escritório do contador (`pessoa_id`) ou o advogado da empresa (tabela `advogado`, mig 621,
--     um por empresa). `contato_hash` é o resumo do e-mail e do WhatsApp dele no dia do envio: contato trocado, o link de antes não abre.
--   `pacote_recado_de_fora` — a fila do e-mail de quem não é do escritório. A do pacote (`pacote_recado`) exige a pessoa da lista dele.
--
-- `fiscalizacao_pasta` — uma por papel: o número do "enviar N", os dias, o que a pessoa pôs e tirou, a compra que alguém pediu para tirar da
--   conta (não tira: vira pergunta) e o texto que ela editou, CIFRADO. Nada do que os registros dizem é gravado aqui: isso é lido na hora.
-- `fiscalizacao_pasta_envio` — cada vez que a pasta saiu: para quem, o texto que foi (cifrado), quantos papéis e o resumo de cada um no dia,
--   que é o que deixa dizer "mudou depois".
-- `fiscalizacao_pasta_cliente` — o presidente liberou o dado de cliente para AQUELE papel: quais campos, o que o papel pede e quem liberou.
-- `fiscalizacao_pasta_evento` — a história da pasta. Lista fechada; nenhum texto livre.
-- `fiscalizacao_pin` — o teto de PIN errado (o PIN nunca é gravado).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. Idempotente; nada que apague objeto (LIC-171): gatilho por `create or replace
-- trigger`. RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Cada `alter` antes dos índices (ERR-539).
-- `criado_em` = clock_timestamp() (ERR-379).
set local lock_timeout = '5s';

-- ===== O papel que sai pelo link do pacote =====

create table if not exists pacote_avulso_arquivo (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  nome        text not null check (length(nome) between 1 and 160),
  mime        text not null check (mime in ('application/zip', 'application/pdf')),
  -- Cifrado. Vazio: o prazo dos links passou, e o conteúdo saiu.
  conteudo    bytea check (octet_length(conteudo) <= 41943040),
  bytes       integer not null check (bytes > 0),
  sha256      text not null check (length(sha256) = 64),
  -- O que tem dentro: nome, tamanho e resumo de cada um.
  itens       jsonb not null default '[]'::jsonb check (jsonb_typeof(itens) = 'array'),
  feito_em    timestamptz not null default clock_timestamp(),
  apagado_em  timestamptz,
  constraint ck_pacote_avulso_arquivo_apagado check ((conteudo is null) = (apagado_em is not null))
);
alter table pacote_avulso_arquivo enable row level security;
create index if not exists ix_pacote_avulso_arquivo_empresa on pacote_avulso_arquivo (tenant_id);
create index if not exists ix_pacote_avulso_arquivo_guardado on pacote_avulso_arquivo (feito_em) where conteudo is not null;

alter table pacote_avulso
  add column if not exists para text not null default 'escritorio' check (para in ('escritorio', 'advogado')),
  add column if not exists contato_hash text check (length(contato_hash) = 64),
  add column if not exists arquivo_id uuid references pacote_avulso_arquivo(id) on delete set null;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('pacote_avulso') and conname = 'ck_pacote_avulso_para') then
    alter table pacote_avulso add constraint ck_pacote_avulso_para
      check (case when para = 'advogado' then pessoa_id is null and contato_hash is not null else contato_hash is null end);
  end if;
end $$;
-- Os índices da 642 são por pessoa. O do advogado, que não é uma: um link vivo de cada papel, e o mesmo toque não manda dois (V149).
create unique index if not exists uq_pacote_avulso_vivo_advogado on pacote_avulso (que, de_id) where parado_em is null and para = 'advogado';
create unique index if not exists uq_pacote_avulso_chave_advogado on pacote_avulso (tenant_id, chave) where para = 'advogado';
create index if not exists ix_pacote_avulso_arquivo on pacote_avulso (arquivo_id) where arquivo_id is not null;

create table if not exists pacote_recado_de_fora (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  avulso_id   uuid not null references pacote_avulso(id) on delete cascade,
  canal       text not null default 'email' check (canal = 'email'),
  tipo        text not null check (tipo in ('link', 'cobranca')),
  chave       text not null,
  situacao    text not null default 'na_fila' check (situacao in ('na_fila', 'mandando', 'mandado', 'nao_se_sabe', 'desistiu')),
  tentativas  integer not null default 0,
  proxima_em  timestamptz not null default clock_timestamp(),
  pego_em     timestamptz,
  fechado_em  timestamptz,
  erro        text,
  criado_em   timestamptz not null default clock_timestamp()
);
alter table pacote_recado_de_fora enable row level security;
create unique index if not exists uq_pacote_recado_de_fora_chave on pacote_recado_de_fora (tenant_id, chave);
create index if not exists ix_pacote_recado_de_fora_fila on pacote_recado_de_fora (proxima_em) where situacao in ('na_fila', 'mandando');
create index if not exists ix_pacote_recado_de_fora_avulso on pacote_recado_de_fora (avulso_id);

-- ===== A pasta de cada papel do fiscal =====

create table if not exists fiscalizacao_pasta (
  caso_id        uuid primary key references fiscalizacao_caso(id) on delete cascade,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  -- O que se escreve para mandar: "enviar 4". Um por papel, em cada empresa.
  numero         integer not null check (numero > 0),
  -- Vazios: os dias que o papel pede.
  de             date,
  ate            date,
  -- O que a pessoa pôs (nome do papel) e o que tirou da parte do fiscal (a linha). O tirado continua à vista.
  postos         text[] not null default '{}' check (array_position(postos, null) is null and cardinality(postos) <= 40),
  tirados        text[] not null default '{}' check (array_position(tirados, null) is null and cardinality(tirados) <= 200),
  -- A compra sem nota que alguém pediu para tirar da conta: ela fica, e vira pergunta.
  pediu_tirar    text[] not null default '{}' check (array_position(pediu_tirar, null) is null and cardinality(pediu_tirar) <= 200),
  -- O texto como a pessoa o deixou, e o resumo do que o Regem tinha escrito quando ela editou: mudou, a tela avisa.
  texto          text check (texto ~ '^v[0-9]+:'),
  texto_de       text check (length(texto_de) = 64),
  versao         integer not null default 1,
  quem_id        uuid,
  quem_nome      text,
  criado_em      timestamptz not null default clock_timestamp(),
  atualizado_em  timestamptz not null default clock_timestamp(),
  constraint ck_fiscalizacao_pasta_dias check (num_nonnulls(de, ate) in (0, 2) and (de is null or (ate >= de and ate - de < 366))),
  constraint ck_fiscalizacao_pasta_texto check ((texto is null) = (texto_de is null))
);
alter table fiscalizacao_pasta enable row level security;
create unique index if not exists uq_fiscalizacao_pasta_numero on fiscalizacao_pasta (tenant_id, numero);

create table if not exists fiscalizacao_pasta_envio (
  -- É também o caso do papel avulso (`pacote_avulso.de_id`): mandar só o que é novo não para o link de antes.
  id              uuid primary key default gen_random_uuid(),
  ordem           bigint generated always as identity,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  caso_id         uuid not null references fiscalizacao_caso(id) on delete cascade,
  para            text not null check (para in ('advogado', 'contadora')),
  -- Como quem recebe se chamava no dia.
  nomes           text not null check (length(nomes) between 1 and 300),
  -- Só o que é novo desde a vez anterior.
  so_o_novo       boolean not null default false,
  -- Zero: mudou só o texto, ou o que falta.
  papeis          integer not null check (papeis >= 0),
  texto           text not null check (texto ~ '^v[0-9]+:'),
  -- O resumo de cada papel como ele estava: chave → SHA-256.
  retrato         jsonb not null check (jsonb_typeof(retrato) = 'object'),
  arquivo_id      uuid references pacote_avulso_arquivo(id) on delete set null,
  chave           uuid not null,
  mandado_por     uuid,
  mandado_por_nome text,
  criado_em       timestamptz not null default clock_timestamp()
);
alter table fiscalizacao_pasta_envio enable row level security;
create unique index if not exists uq_fiscalizacao_pasta_envio_chave on fiscalizacao_pasta_envio (tenant_id, chave);
create index if not exists ix_fiscalizacao_pasta_envio_caso on fiscalizacao_pasta_envio (caso_id, ordem);

create table if not exists fiscalizacao_pasta_cliente (
  id            uuid primary key default gen_random_uuid(),
  ordem         bigint generated always as identity,
  tenant_id     uuid not null references empresa(id) on delete cascade,
  caso_id       uuid not null references fiscalizacao_caso(id) on delete cascade,
  campos        text[] not null check (cardinality(campos) between 1 and 3 and campos <@ array['nome', 'telefone', 'endereco']::text[]),
  -- Só os pedidos destes dias; e, se o papel cita o pedido, só ele.
  de            date not null,
  ate           date not null,
  pedidos       text[] not null default '{}'::text[] check (cardinality(pedidos) <= 20),
  -- O que o papel pede, com as palavras dele.
  motivo        text not null check (length(motivo) between 5 and 300),
  chave         uuid not null,
  liberou       uuid,
  liberou_nome  text,
  criado_em     timestamptz not null default clock_timestamp(),
  constraint ck_fiscalizacao_pasta_cliente_dias check (ate >= de and ate - de <= 31)
);
alter table fiscalizacao_pasta_cliente enable row level security;
create unique index if not exists uq_fiscalizacao_pasta_cliente_chave on fiscalizacao_pasta_cliente (tenant_id, chave);
create index if not exists ix_fiscalizacao_pasta_cliente_caso on fiscalizacao_pasta_cliente (caso_id, ordem);

create table if not exists fiscalizacao_pasta_evento (
  id         uuid primary key default gen_random_uuid(),
  ordem      bigint generated always as identity,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  caso_id    uuid not null references fiscalizacao_caso(id) on delete cascade,
  tipo       text not null check (tipo in ('tirou', 'pos', 'pediu_tirar', 'dias', 'texto', 'liberou', 'mandou', 'baixou')),
  por_id     uuid,
  por_nome   text,
  detalhe    jsonb not null default '{}'::jsonb check (jsonb_typeof(detalhe) = 'object'),
  criado_em  timestamptz not null default clock_timestamp()
);
alter table fiscalizacao_pasta_evento enable row level security;
create index if not exists ix_fiscalizacao_pasta_evento_caso on fiscalizacao_pasta_evento (caso_id, ordem);

create table if not exists fiscalizacao_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null check (alvo in ('pasta', 'cliente')),
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table fiscalizacao_pin enable row level security;

-- O que já aconteceu não muda (a função é a da 633): a liberação do dado de cliente e a história da pasta.
create or replace trigger trg_fiscalizacao_pasta_cliente_so_acrescenta before update on fiscalizacao_pasta_cliente
  for each row execute function fiscalizacao_so_acrescenta();
create or replace trigger trg_fiscalizacao_pasta_evento_so_acrescenta before update on fiscalizacao_pasta_evento
  for each row execute function fiscalizacao_so_acrescenta();

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('pacote_avulso_arquivo', 10), ('pacote_recado_de_fora', 13), ('fiscalizacao_pasta', 15), ('fiscalizacao_pasta_envio', 15),
         ('fiscalizacao_pasta_cliente', 13), ('fiscalizacao_pasta_evento', 9), ('fiscalizacao_pin', 5)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'o papel avulso com o arquivo e o advogado',
       (select count(*) = 3 from information_schema.columns i
         where i.table_schema = current_schema() and i.table_name = 'pacote_avulso' and i.column_name in ('para', 'contato_hash', 'arquivo_id'))
       and exists (select 1 from pg_constraint k where k.conrelid = to_regclass('pacote_avulso') and k.conname = 'ck_pacote_avulso_para')
union all
select 'os índices que não deixam repetir',
       (select count(*) = 6 from pg_indexes x where x.schemaname = current_schema()
         and x.indexname in ('uq_pacote_avulso_vivo_advogado', 'uq_pacote_avulso_chave_advogado', 'uq_pacote_recado_de_fora_chave', 'uq_fiscalizacao_pasta_numero',
                             'uq_fiscalizacao_pasta_envio_chave', 'uq_fiscalizacao_pasta_cliente_chave'))
union all
select 'o que não muda depois de gravado',
       (select count(*) = 2 from pg_trigger g
         where g.tgrelid in (to_regclass('fiscalizacao_pasta_cliente'), to_regclass('fiscalizacao_pasta_evento')) and g.tgname like 'trg\_%\_so\_acrescenta' and not g.tgisinternal)
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as sete tabelas têm a regra dela.
select 'a regra por empresa nas sete tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 7 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
