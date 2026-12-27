-- @cloud-only
-- 631 — PACOTE DO CONTADOR (fase P1, só o servidor; protótipo `mockups/regem-pacote-do-contador.html`, PC-1 a PC-13 na opção
-- recomendada — a segunda peça da AG10 do plano do ecossistema de agentes). O mês vira, o Regem junta 11 partes do que a loja já lançou,
-- diz o que falta em cada uma e, com o PIN do presidente, manda um link a cada pessoa do escritório. As fases seguintes (a tela, a página
-- do escritório, as guias de volta e o Mister) usam estas tabelas, sem migration. A 623, a 624, a 625, a 627, a 628, a 632 e a 633 são de
-- outras frentes.
--
-- pacote_ajuste — um por empresa; sem a linha, valem os de fábrica (os `default` daqui). Não há "ligado": o pacote começa quando existe
-- uma pessoa do escritório com o contato conferido.
--
-- pacote_pessoa — quem recebe no escritório (até 5) e o que cada uma cuida. O contato só vale com `confirmado_em`, que nasce quando a
-- PRÓPRIA pessoa digita os dois códigos. Mudou o contato: `contato_versao` anda, `confirmado_em` volta a vazio e os links antigos param.
-- Quem sai da lista perde o e-mail e o WhatsApp daqui; o nome fica, porque a prova de que o pacote chegou é dela.
--
-- pacote_contato — a conferência de um contato: um link que vai no e-mail com um código, e outro código que vai no WhatsApp. O banco guarda
-- só os resumos, e o de cada código leva o link junto: sem o link na mão, o resumo não diz nada.
--
-- pacote_mes — o pacote de um mês da empresa ('AAAA-MM'). `montado_em` é a primeira montagem; `lido_dia` é o último dia em que as partes foram
-- lidas (a rotina lê uma vez por dia: antes do envio refaz o retrato, depois compara). `numeros` é a soma do mês, sem dado de pessoa.
--
-- pacote_parte — o retrato de cada parte. `vai` são as duas linhas da tela; `conteudo` (a gaveta e o que falta) e `linhas` (o que se compara
-- depois) ficam CIFRADOS com a chave da nuvem. As `linhas` não levam nome nem CPF e saem quando a comparação acaba e nenhum link vale mais.
-- `notas` são os ids das notas que foram: os arquivos oficiais se juntam de novo na hora de baixar, sempre os mesmos.
--
-- pacote_envio — um link para uma pessoa, com as partes dela congeladas (PC-4). `parado_em` é o link que parou antes de vencer, e por quê.
-- O código de 6 números da página fica no próprio envio: o novo apaga o anterior.
--
-- pacote_abertura — cada abertura, uma linha que não muda mais (até 10 por link). É também a sessão da página, de poucas horas.
--
-- pacote_recibo — "Recebi", por pessoa: do mês (`correcao_id` vazio) e de cada correção. Só acréscimo.
--
-- pacote_pergunta — o que o escritório escreveu na página ("Falta uma coisa") e a resposta da loja.
--
-- pacote_mudanca — o que mudou depois do envio (PC-9): uma linha, o antes, o depois e o efeito. Sem `correcao_id`, ainda não foi mandada; a
-- comparação troca o conjunto inteiro, e o que voltou a ser como era sai. A pessoa vai pelo id: o nome se lê na hora de mostrar.
--
-- pacote_correcao — cada correção mandada. Só acréscimo.
--
-- pacote_arquivo — os arquivos do mês, cifrados. O que tem dado de pessoa (`pessoal`) perde o conteúdo quando nenhum link vale mais; ficam
-- o nome, o tamanho e o resumo (sha256), que provam o que foi. O que se junta de novo na hora (`refeito`) nunca é guardado.
--
-- pacote_recado — a fila do que sai por e-mail e por WhatsApp. Cada recado tem uma chave: o mesmo não sai duas vezes. `para` só existe
-- no aviso ao endereço antigo, que já não está em `pacote_pessoa`, e some depois de mandado. O link e o código não ficam aqui.
--
-- pacote_pedido — "Pedir à gerência": o que falta de uma loja, pedido a uma pessoa.
--
-- pacote_volta — as guias e os contracheques que o escritório manda pela página (fase P4), cifrados até alguém conferir.
--
-- pacote_evento — "O que aconteceu", só acréscimo. pacote_pin — o teto de PIN errado (o PIN nunca é gravado).
--
-- ⚠️ O motivo de um afastamento, o exame e o atestado não têm onde ser gravados, de propósito.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que apague objeto
-- (LIC-171): gatilho por `create or replace trigger`. RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa
-- dentro do banco (`docs/rls-multitenant.md`). Cada `alter` logo depois do `create` da tabela, antes dos índices (a trava mais forte
-- primeiro — ERR-539). `criado_em` = clock_timestamp(): dois da mesma transação não empatam (ERR-379).
set local lock_timeout = '5s';

create table if not exists pacote_ajuste (
  tenant_id            uuid primary key references empresa(id) on delete cascade,
  dia_de_montar        smallint not null default 1 check (dia_de_montar between 1 and 3),
  cobranca             text not null default '3_e_7' check (cobranca in ('3_e_7', '5', 'nunca')),
  pedir_gerencia       boolean not null default true,
  compra               boolean not null default true,
  bebida               boolean not null default true,
  extrato              boolean not null default true,
  ponto                boolean not null default true,
  regime               text not null default 'nao_sei' check (regime in ('nao_sei', 'caixa', 'competencia')),
  validade             smallint not null default 7 check (validade in (3, 7, 15)),
  guias                boolean not null default true,
  versao               integer not null default 0,
  atualizado_por       uuid,
  atualizado_por_nome  text,
  criado_em            timestamptz not null default clock_timestamp(),
  atualizado_em        timestamptz not null default clock_timestamp()
);
alter table pacote_ajuste enable row level security;

create table if not exists pacote_pessoa (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  nome               text not null check (length(nome) between 2 and 80),
  cuida              text not null check (cuida in ('fiscal', 'folha', 'tudo')),
  email              text check (length(email) between 6 and 160),
  whatsapp           text check (whatsapp ~ '^[0-9]{10,15}$'),
  contato_versao     integer not null default 1,
  confirmado_em      timestamptz,
  origem             text not null default 'tela' check (origem in ('tela', 'cadastro')),
  chave              uuid,
  versao             integer not null default 0,
  criada_por         uuid,
  criada_por_nome    text,
  removida_em        timestamptz,
  removida_por_nome  text,
  criado_em          timestamptz not null default clock_timestamp(),
  atualizado_em      timestamptz not null default clock_timestamp(),
  constraint ck_pacote_pessoa_contato check (
    case when removida_em is null then email is not null and whatsapp is not null else email is null and whatsapp is null and confirmado_em is null end)
);
alter table pacote_pessoa enable row level security;

-- O mesmo e-mail não recebe por duas pessoas, e o mesmo toque cria uma pessoa só (V24, V149).
create unique index if not exists uq_pacote_pessoa_email on pacote_pessoa (tenant_id, lower(email)) where removida_em is null;
create unique index if not exists uq_pacote_pessoa_chave on pacote_pessoa (tenant_id, chave) where chave is not null;

create table if not exists pacote_contato (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  pessoa_id             uuid not null references pacote_pessoa(id) on delete cascade,
  contato_versao        integer not null,
  link_hash             text not null check (length(link_hash) = 64),
  email_codigo_hash     text not null check (length(email_codigo_hash) = 64),
  whatsapp_codigo_hash  text not null check (length(whatsapp_codigo_hash) = 64),
  vence_em              timestamptz not null,
  erros                 integer not null default 0,
  usado_em              timestamptz,
  parado_em             timestamptz,
  parado_porque         text check (parado_porque in ('erros', 'outro', 'removida')),
  pedido_por            uuid,
  pedido_por_nome       text,
  criado_em             timestamptz not null default clock_timestamp(),
  constraint ck_pacote_contato_parado check ((parado_em is null) = (parado_porque is null))
);
alter table pacote_contato enable row level security;

create unique index if not exists uq_pacote_contato_link on pacote_contato (link_hash);
-- Uma conferência por vez para cada pessoa.
create unique index if not exists uq_pacote_contato_vivo on pacote_contato (pessoa_id) where usado_em is null and parado_em is null;

create table if not exists pacote_mes (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  mes               text not null check (mes ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  montado_em        timestamptz,
  lido_em           timestamptz,
  lido_dia          date,
  faltas            integer not null default 0,
  numeros           jsonb not null default '{}'::jsonb,
  -- A leitura que não deu certo: quantas seguidas e quando tentar de novo.
  erros             integer not null default 0,
  proxima_em        timestamptz,
  -- O presidente pediu para ser avisado quando nada mais faltar (fase P5).
  avisar_ao_fechar  boolean not null default false,
  mandado_em        timestamptz,
  mandado_por       uuid,
  mandado_por_nome  text,
  chave             uuid,
  versao            integer not null default 0,
  criado_em         timestamptz not null default clock_timestamp(),
  atualizado_em     timestamptz not null default clock_timestamp()
);
alter table pacote_mes enable row level security;

create unique index if not exists uq_pacote_mes on pacote_mes (tenant_id, mes);

create table if not exists pacote_parte (
  tenant_id  uuid not null references empresa(id) on delete cascade,
  mes_id     uuid not null references pacote_mes(id) on delete cascade,
  parte      text not null check (parte in ('emitidas', 'compra', 'vendas', 'bebida', 'estoque', 'areceber', 'extrato', 'ponto', 'gorjeta', 'equipe', 'jornada')),
  ligada     boolean not null,
  vai        text[] not null,
  faltas     integer not null default 0,
  conteudo   text not null check (conteudo ~ '^v[0-9]+:'),
  linhas     text check (linhas ~ '^v[0-9]+:'),
  notas      uuid[] not null default '{}',
  lida_em    timestamptz not null,
  primary key (mes_id, parte)
);
alter table pacote_parte enable row level security;

create table if not exists pacote_correcao (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  mes_id            uuid not null references pacote_mes(id) on delete cascade,
  numero            integer not null check (numero > 0),
  chave             uuid not null,
  mandada_por       uuid,
  mandada_por_nome  text,
  mandada_em        timestamptz not null default clock_timestamp()
);
alter table pacote_correcao enable row level security;

create unique index if not exists uq_pacote_correcao_numero on pacote_correcao (mes_id, numero);
create unique index if not exists uq_pacote_correcao_chave on pacote_correcao (mes_id, chave);

create table if not exists pacote_mudanca (
  id              uuid primary key default gen_random_uuid(),
  ordem           bigint generated always as identity,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  mes_id          uuid not null references pacote_mes(id) on delete cascade,
  parte           text not null,
  chave           text not null,
  unidade_id      uuid,
  colaborador_id  uuid,
  o_que           text not null,
  antes           text not null,
  depois          text not null,
  efeito          text,
  vista_em        timestamptz not null default clock_timestamp(),
  correcao_id     uuid references pacote_correcao(id) on delete cascade
);
alter table pacote_mudanca enable row level security;

create unique index if not exists uq_pacote_mudanca_a_mandar on pacote_mudanca (mes_id, parte, chave) where correcao_id is null;
create index if not exists ix_pacote_mudanca_correcao on pacote_mudanca (correcao_id) where correcao_id is not null;

create table if not exists pacote_envio (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  mes_id            uuid not null references pacote_mes(id) on delete cascade,
  pessoa_id         uuid not null references pacote_pessoa(id) on delete cascade,
  tipo              text not null check (tipo in ('mes', 'outro', 'correcao')),
  correcao_id       uuid references pacote_correcao(id) on delete cascade,
  -- Como a pessoa estava no dia do envio.
  nome              text not null,
  cuida             text not null check (cuida in ('fiscal', 'folha', 'tudo')),
  partes            text[] not null check (cardinality(partes) > 0),
  link_hash         text not null check (length(link_hash) = 64),
  vale_ate          date not null,
  vence_em          timestamptz not null,
  aberturas         integer not null default 0 check (aberturas between 0 and 10),
  erros             integer not null default 0,
  codigo_hash       text check (length(codigo_hash) = 64),
  codigo_vence_em   timestamptz,
  codigo_pedido_em  timestamptz,
  codigos           integer not null default 0,
  -- A pessoa pediu outro link pela página, porque este venceu ou parou.
  pediu_outro_em    timestamptz,
  parado_em         timestamptz,
  parado_porque     text check (parado_porque in ('erros', 'outro', 'contato', 'cuida', 'removida')),
  chave             uuid not null,
  mandado_por       uuid,
  mandado_por_nome  text,
  criado_em         timestamptz not null default clock_timestamp(),
  constraint ck_pacote_envio_parado check ((parado_em is null) = (parado_porque is null)),
  constraint ck_pacote_envio_codigo check ((codigo_hash is null) = (codigo_vence_em is null)),
  constraint ck_pacote_envio_correcao check ((tipo = 'correcao') = (correcao_id is not null))
);
alter table pacote_envio enable row level security;

create unique index if not exists uq_pacote_envio_link on pacote_envio (link_hash);
-- Um link de cada mês por pessoa: o novo para o anterior. E o mesmo toque não manda dois.
create unique index if not exists uq_pacote_envio_vivo on pacote_envio (mes_id, pessoa_id) where parado_em is null;
create unique index if not exists uq_pacote_envio_chave on pacote_envio (mes_id, pessoa_id, chave);

create table if not exists pacote_abertura (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  envio_id         uuid not null references pacote_envio(id) on delete cascade,
  numero           integer not null check (numero between 1 and 10),
  sessao_hash      text not null check (length(sessao_hash) = 64),
  sessao_vence_em  timestamptz not null,
  aberta_em        timestamptz not null default clock_timestamp()
);
alter table pacote_abertura enable row level security;

create unique index if not exists uq_pacote_abertura on pacote_abertura (envio_id, numero);
create unique index if not exists uq_pacote_abertura_sessao on pacote_abertura (sessao_hash);

create table if not exists pacote_recibo (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references empresa(id) on delete cascade,
  mes_id       uuid not null references pacote_mes(id) on delete cascade,
  pessoa_id    uuid not null references pacote_pessoa(id) on delete cascade,
  correcao_id  uuid references pacote_correcao(id) on delete cascade,
  envio_id     uuid not null references pacote_envio(id) on delete cascade,
  recebido_em  timestamptz not null default clock_timestamp()
);
alter table pacote_recibo enable row level security;

-- "Recebi" vale uma vez por pessoa, para o mês e para cada correção.
create unique index if not exists uq_pacote_recibo on pacote_recibo (mes_id, pessoa_id, (coalesce(correcao_id, '00000000-0000-0000-0000-000000000000'::uuid)));

create table if not exists pacote_pergunta (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  mes_id               uuid not null references pacote_mes(id) on delete cascade,
  pessoa_id            uuid not null references pacote_pessoa(id) on delete cascade,
  envio_id             uuid not null references pacote_envio(id) on delete cascade,
  chave                uuid not null,
  texto                text not null check (length(texto) between 2 and 1000),
  resposta             text check (length(resposta) between 1 and 1000),
  respondida_em        timestamptz,
  respondida_por       uuid,
  respondida_por_nome  text,
  versao               integer not null default 0,
  criado_em            timestamptz not null default clock_timestamp(),
  constraint ck_pacote_pergunta_resposta check ((resposta is null) = (respondida_em is null))
);
alter table pacote_pergunta enable row level security;

create unique index if not exists uq_pacote_pergunta_chave on pacote_pergunta (envio_id, chave);
create index if not exists ix_pacote_pergunta_mes on pacote_pergunta (mes_id, criado_em);

create table if not exists pacote_arquivo (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  mes_id      uuid not null references pacote_mes(id) on delete cascade,
  parte       text not null,
  tipo        text not null,
  alvo        text,
  unidade_id  uuid,
  ordem       integer not null,
  nome        text not null,
  detalhe     text not null,
  mime        text not null,
  pessoal     boolean not null,
  refeito     boolean not null default false,
  conteudo    bytea check (octet_length(conteudo) <= 41943040),
  bytes       integer,
  sha256      text check (length(sha256) = 64),
  feito_em    timestamptz not null default clock_timestamp(),
  apagado_em  timestamptz,
  constraint ck_pacote_arquivo_conteudo check (
    case when refeito then conteudo is null and apagado_em is null else (conteudo is null) = (apagado_em is not null) and sha256 is not null end)
);
alter table pacote_arquivo enable row level security;

create unique index if not exists uq_pacote_arquivo on pacote_arquivo (mes_id, parte, tipo, (coalesce(alvo, '')));
-- O que a rotina ainda tem para apagar.
create index if not exists ix_pacote_arquivo_a_apagar on pacote_arquivo (mes_id) where pessoal and conteudo is not null;

create table if not exists pacote_recado (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references empresa(id) on delete cascade,
  canal        text not null check (canal in ('email', 'whatsapp')),
  tipo         text not null check (tipo in ('contato', 'contato_mudou', 'link', 'cobranca')),
  pessoa_id    uuid not null references pacote_pessoa(id) on delete cascade,
  contato_id   uuid references pacote_contato(id) on delete cascade,
  envio_id     uuid references pacote_envio(id) on delete cascade,
  para         text,
  texto        text,
  chave        text not null,
  situacao     text not null default 'na_fila' check (situacao in ('na_fila', 'mandando', 'mandado', 'nao_se_sabe', 'desistiu')),
  tentativas   integer not null default 0,
  proxima_em   timestamptz not null default clock_timestamp(),
  pego_em      timestamptz,
  fechado_em   timestamptz,
  erro         text,
  criado_em    timestamptz not null default clock_timestamp()
);
alter table pacote_recado enable row level security;

create unique index if not exists uq_pacote_recado_chave on pacote_recado (tenant_id, chave);
create index if not exists ix_pacote_recado_fila on pacote_recado (proxima_em) where situacao in ('na_fila', 'mandando');
create index if not exists ix_pacote_recado_envio on pacote_recado (envio_id) where envio_id is not null;

create table if not exists pacote_pedido (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references empresa(id) on delete cascade,
  mes_id        uuid not null references pacote_mes(id) on delete cascade,
  unidade_id    uuid not null references unidade(id) on delete cascade,
  para_id       uuid not null references colaborador(id) on delete cascade,
  itens         jsonb not null,
  chave         uuid not null,
  pedido_por    uuid,
  pedido_por_nome text,
  resolvido_em  timestamptz,
  criado_em     timestamptz not null default clock_timestamp()
);
alter table pacote_pedido enable row level security;

create unique index if not exists uq_pacote_pedido_chave on pacote_pedido (mes_id, unidade_id, para_id, chave);

create table if not exists pacote_volta (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  mes_id               uuid not null references pacote_mes(id) on delete cascade,
  pessoa_id            uuid not null references pacote_pessoa(id) on delete cascade,
  envio_id             uuid not null references pacote_envio(id) on delete cascade,
  tipo                 text not null check (tipo in ('guia', 'contracheques', 'outro')),
  nome                 text not null check (length(nome) between 1 and 120),
  mime                 text not null check (mime = 'application/pdf'),
  conteudo             bytea check (octet_length(conteudo) <= 20971520),
  bytes                integer not null check (bytes > 0),
  sha256               text not null check (length(sha256) = 64),
  situacao             text not null default 'a_conferir' check (situacao in ('a_conferir', 'conferida', 'recusada')),
  -- A guia que nasceu deste arquivo em Impostos e obrigações (`obrigacao_guia`, mig 620).
  guia_id              uuid,
  motivo               text check (length(motivo) <= 300),
  conferida_em         timestamptz,
  conferida_por        uuid,
  conferida_por_nome   text,
  apagado_em           timestamptz,
  versao               integer not null default 0,
  criado_em            timestamptz not null default clock_timestamp(),
  constraint ck_pacote_volta_conferida check ((situacao = 'a_conferir') = (conferida_em is null)),
  constraint ck_pacote_volta_conteudo check ((conteudo is null) = (apagado_em is not null))
);
alter table pacote_volta enable row level security;

-- O mesmo arquivo entra uma vez só no mês.
create unique index if not exists uq_pacote_volta_arquivo on pacote_volta (mes_id, sha256);

create table if not exists pacote_evento (
  id         uuid primary key default gen_random_uuid(),
  ordem      bigint generated always as identity,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  mes_id     uuid references pacote_mes(id) on delete cascade,
  pessoa_id  uuid references pacote_pessoa(id) on delete cascade,
  acao       text not null,
  detalhe    jsonb not null default '{}'::jsonb,
  por_id     uuid,
  por_nome   text,
  perfil     text,
  criado_em  timestamptz not null default clock_timestamp()
);
alter table pacote_evento enable row level security;

create index if not exists ix_pacote_evento_mes on pacote_evento (tenant_id, mes_id, ordem desc);

create table if not exists pacote_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table pacote_pin enable row level security;

create or replace function pacote_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: o histórico não muda depois de gravado', tg_table_name;
end;
$$;

create or replace trigger trg_pacote_abertura_so_acrescenta
  before update on pacote_abertura
  for each row execute function pacote_so_acrescenta();

create or replace trigger trg_pacote_recibo_so_acrescenta
  before update on pacote_recibo
  for each row execute function pacote_so_acrescenta();

create or replace trigger trg_pacote_correcao_so_acrescenta
  before update on pacote_correcao
  for each row execute function pacote_so_acrescenta();

create or replace trigger trg_pacote_evento_so_acrescenta
  before update on pacote_evento
  for each row execute function pacote_so_acrescenta();

do $$
declare t text;
begin
  foreach t in array array['pacote_ajuste', 'pacote_pessoa', 'pacote_contato', 'pacote_mes', 'pacote_parte', 'pacote_correcao', 'pacote_mudanca',
                           'pacote_envio', 'pacote_abertura', 'pacote_recibo', 'pacote_pergunta', 'pacote_arquivo', 'pacote_recado', 'pacote_pedido',
                           'pacote_volta', 'pacote_evento', 'pacote_pin'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '631: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"): as 17 têm `tenant_id` e ganham a regra pela
-- função. Enquanto ela não existir no banco, o bloco não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 17 tabelas com a RLS ligada, as colunas de cada uma, os índices e os 4 gatilhos.
with minhas(nome) as (
  values ('pacote_ajuste'), ('pacote_pessoa'), ('pacote_contato'), ('pacote_mes'), ('pacote_parte'), ('pacote_correcao'), ('pacote_mudanca'),
         ('pacote_envio'), ('pacote_abertura'), ('pacote_recibo'), ('pacote_pergunta'), ('pacote_arquivo'), ('pacote_recado'), ('pacote_pedido'),
         ('pacote_volta'), ('pacote_evento'), ('pacote_pin')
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
