-- @cloud-only
-- 624 — O PEDIDO DE DADOS DE UMA PESSOA (fase CD1 de "Dados pessoais e câmeras da loja"; protótipo `mockups/regem-dados-da-loja.html`,
-- CD-1 a CD-14 na opção recomendada — a oitava peça da AG10 do plano do ecossistema de agentes). Alguém pede para ver, corrigir ou
-- apagar os próprios dados, ou quer uma gravação da câmera: o pedido entra com o prazo contado, a conferência de quem é, o que foi
-- feito e a prova. As câmeras (CD2) e o vazamento (CD3) terão as tabelas deles; o número do pedido é um só para as três partes.
--
-- dados_ajuste — os ajustes, um por empresa, e o contador do número. Sem a linha, valem os de fábrica (os `default` daqui).
-- `versao` é a que a tela viu: quem salva por cima de outra pessoa recebe os ajustes de agora.
--
-- dados_pedido — um pedido. O último dia, o dia seguro e a situação NÃO são gravados: saem sempre da mesma conta
-- (`dados.regras.ts`). `nome` é o que a tela mostra e some quando os dados saem; nenhuma coluna guarda telefone. `cliente_id`,
-- `candidato_id` e `colaborador_id` apontam o cadastro da pessoa, quando ela tem um. `prova` é COMO se soube que é ela: o código no
-- telefone do cadastro, ou o documento visto na loja (nunca a foto nem o número). `gravado_*` só existe no pedido de gravação: o
-- Regem não recebe o vídeo, só anota que a loja separou o trecho e a quem entregou. `resultado` é o que saiu, em contagens.
--
-- dados_pedido_evento — "O que aconteceu", só acréscimo: o tipo (lista fechada), quem da equipe e um detalhe de escolha fechada. A
-- frase é montada na leitura, e nada aqui guarda o nome ou a fala da pessoa.
--
-- dados_codigo — o código mandado ao telefone DO CADASTRO, só o resumo dele. É de uma finalidade só: não abre o cardápio, e o do
-- cardápio não serve aqui. Três erros fecham a tentativa. Um código aberto por pedido.
--
-- dados_arquivo — a cópia dos dados, cifrada, e a foto do pedido da polícia ou da Justiça. A cópia por link leva o resumo do endereço
-- e o do código (nenhum dos dois é gravado aberto) e vale 7 dias: vencida, o conteúdo sai e a linha fica, sem ele.
--
-- dados_pin — o teto de PIN errado de cada pessoa em cada pedido, reservado na mesma instrução que confere. O PIN nunca é gravado.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). A limpeza dos dados da pessoa
-- desce à loja pelas tabelas de sempre. Idempotente; nada que apague objeto (LIC-171): gatilho por `create or replace trigger`. RLS
-- ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa dentro do banco (`docs/rls-multitenant.md`). Cada
-- `alter` logo depois do `create` da tabela, antes dos índices (a trava mais forte primeiro — ERR-539). `criado_em` =
-- clock_timestamp(): dois eventos da mesma transação não empatam (ERR-379).
set local lock_timeout = '5s';

create table if not exists dados_ajuste (
  tenant_id          uuid primary key references empresa(id) on delete cascade,
  -- Por onde as pessoas pedem (aparece no cardápio e na página de vagas).
  por_onde           text not null default 'whatsapp' check (por_onde in ('whatsapp', 'email', 'dois')),
  -- O e-mail da loja para esses pedidos. O WhatsApp é o de Configurações › Loja.
  email              text check (email is null or length(email) between 5 and 120),
  -- Oferecer primeiro o cardápio, onde o cliente apaga sozinho (CD-3).
  oferecer_cardapio  boolean not null default true,
  -- Dias de folga antes do último (CD-5).
  folga_dias         integer not null default 5 check (folga_dias in (3, 5, 7)),
  proximo_numero     integer not null default 1 check (proximo_numero > 0),
  versao             integer not null default 1,
  quem_id            uuid,
  quem_nome          text,
  updated_at         timestamptz not null default clock_timestamp(),
  -- Sem o endereço, a escolha não teria o que mostrar.
  constraint dados_ajuste_email_da_escolha check (por_onde = 'whatsapp' or email is not null)
);
alter table dados_ajuste enable row level security;

create table if not exists dados_pedido (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid references unidade(id) on delete set null,
  numero             integer not null check (numero > 0),
  chave              uuid,
  quem               text not null check (quem in ('cliente', 'candidato', 'equipe', 'outra')),
  quer               text not null check (quer in ('copia', 'apagar', 'corrigir', 'gravacao')),
  por_onde           text not null check (por_onde in ('whatsapp', 'loja', 'telefone', 'email')),
  nome               text,
  cliente_id         uuid references cliente(id) on delete set null,
  candidato_id       uuid references candidato(id) on delete set null,
  colaborador_id     uuid references colaborador(id) on delete set null,
  pediu_dia          date not null,
  pediu_hora         time,
  gravado_dia        date,
  gravado_de         time,
  gravado_ate        time,
  gravado_onde       text,
  guarda_dias        integer,
  prova              text check (prova in ('codigo', 'documento')),
  prova_dia          date,
  prova_em           timestamptz,
  prova_por          uuid,
  prova_por_nome     text,
  -- O documento não bateu, ou a pessoa não quis mostrar: a cópia não sai até alguém conferir de novo.
  prova_recusada_em  timestamptz,
  separado_dia       date,
  separado_onde      text check (separado_onde in ('pendrive', 'computador')),
  separado_em        timestamptz,
  separado_por       uuid,
  separado_por_nome  text,
  -- O último "Lembrar a gerência": o aviso sai de novo.
  lembrar_em         timestamptz,
  desfecho           text check (desfecho in ('apagado', 'dados_apagados', 'copia_impressa', 'copia_link', 'corrigido', 'gravacao_policia',
                                              'gravacao_justica', 'gravacao_apagou', 'respondido', 'desistiu', 'nao_era')),
  feito_dia          date,
  feito_em           timestamptz,
  feito_por          uuid,
  feito_por_nome     text,
  resultado          jsonb not null default '{}'::jsonb,
  entrega_papel      text,
  entrega_recebeu    text,
  versao             integer not null default 1,
  criado_por         uuid,
  criado_por_nome    text,
  criado_em          timestamptz not null default clock_timestamp(),
  atualizado_em      timestamptz not null default clock_timestamp(),
  constraint ck_dados_pedido_gravacao check (
    case when quer = 'gravacao' then gravado_dia is not null and guarda_dias is not null and guarda_dias between 1 and 365
         else num_nonnulls(gravado_dia, gravado_de, gravado_ate, gravado_onde, guarda_dias, separado_dia, separado_onde, separado_em,
                           entrega_papel, entrega_recebeu) = 0 end),
  constraint ck_dados_pedido_prova check (num_nonnulls(prova, prova_dia, prova_em) in (0, 3)),
  constraint ck_dados_pedido_separado check (num_nonnulls(separado_dia, separado_onde, separado_em) in (0, 3)),
  constraint ck_dados_pedido_feito check (num_nonnulls(desfecho, feito_dia, feito_em) in (0, 3))
);
alter table dados_pedido enable row level security;

create unique index if not exists uq_dados_pedido_numero on dados_pedido (tenant_id, numero);
-- A mesma tentativa é um pedido só (V149).
create unique index if not exists uq_dados_pedido_chave on dados_pedido (tenant_id, chave) where chave is not null;
create index if not exists ix_dados_pedido_abertos on dados_pedido (tenant_id, pediu_dia) where feito_em is null;
create index if not exists ix_dados_pedido_cliente on dados_pedido (cliente_id) where cliente_id is not null;
create index if not exists ix_dados_pedido_candidato on dados_pedido (candidato_id) where candidato_id is not null;
create index if not exists ix_dados_pedido_colaborador on dados_pedido (colaborador_id) where colaborador_id is not null;

create table if not exists dados_pedido_evento (
  id         uuid primary key default gen_random_uuid(),
  ordem      bigint generated always as identity,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  pedido_id  uuid not null references dados_pedido(id) on delete cascade,
  tipo       text not null check (tipo in ('pediu', 'achou_cadastro', 'codigo_mandado', 'codigo_nao_saiu', 'codigo_errado', 'codigo_fechou', 'conferiu',
                                           'nao_conferiu', 'lembrou', 'separou', 'cashback_avisado', 'copia_pronta', 'copia_aberta', 'copia_venceu', 'fechou',
                                           'respondeu')),
  por_id     uuid,
  por_nome   text,
  detalhe    jsonb not null default '{}'::jsonb,
  criado_em  timestamptz not null default clock_timestamp()
);
alter table dados_pedido_evento enable row level security;

create index if not exists ix_dados_pedido_evento_pedido on dados_pedido_evento (pedido_id, ordem);
create index if not exists ix_dados_pedido_evento_empresa on dados_pedido_evento (tenant_id);

create or replace function dados_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: o histórico não muda depois de gravado', tg_table_name;
end;
$$;

create or replace trigger trg_dados_pedido_evento_so_acrescenta
  before update on dados_pedido_evento
  for each row execute function dados_so_acrescenta();

create table if not exists dados_codigo (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references empresa(id) on delete cascade,
  pedido_id     uuid not null references dados_pedido(id) on delete cascade,
  codigo_hash   text not null,
  erros         integer not null default 0 check (erros between 0 and 3),
  vence_em      timestamptz not null,
  usado_em      timestamptz,
  encerrado_em  timestamptz,
  criado_por    uuid,
  criado_em     timestamptz not null default clock_timestamp()
);
alter table dados_codigo enable row level security;

create unique index if not exists uq_dados_codigo_aberto on dados_codigo (pedido_id) where usado_em is null and encerrado_em is null;
create index if not exists ix_dados_codigo_pedido on dados_codigo (pedido_id, criado_em desc);
create index if not exists ix_dados_codigo_empresa on dados_codigo (tenant_id);

create table if not exists dados_arquivo (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  pedido_id        uuid not null references dados_pedido(id) on delete cascade,
  tipo             text not null check (tipo in ('copia', 'pedido_assinado')),
  -- De quem é a cópia: quando a pessoa pede para apagar, a cópia dela sai junto.
  cliente_id       uuid,
  candidato_id     uuid,
  colaborador_id   uuid,
  conteudo         bytea,
  mime             text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  bytes            integer not null check (bytes > 0),
  sha256           text not null,
  endereco_hash    text,
  codigo_hash      text,
  erros            integer not null default 0 check (erros between 0 and 5),
  vence_em         timestamptz,
  aberturas        integer not null default 0,
  aberto_em        timestamptz,
  saiu_em          timestamptz,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  constraint ck_dados_arquivo_copia check (case when tipo = 'copia' then vence_em is not null else num_nonnulls(vence_em, endereco_hash, codigo_hash) = 0 end),
  constraint ck_dados_arquivo_link check ((endereco_hash is null) = (codigo_hash is null)),
  constraint ck_dados_arquivo_saiu check ((conteudo is null) = (saiu_em is not null))
);
alter table dados_arquivo enable row level security;

create unique index if not exists uq_dados_arquivo_endereco on dados_arquivo (endereco_hash) where endereco_hash is not null;
-- Uma cópia valendo por pedido: gerar de novo tira a anterior.
create unique index if not exists uq_dados_arquivo_copia on dados_arquivo (pedido_id) where tipo = 'copia' and conteudo is not null;
create index if not exists ix_dados_arquivo_pedido on dados_arquivo (pedido_id);
create index if not exists ix_dados_arquivo_empresa on dados_arquivo (tenant_id);
create index if not exists ix_dados_arquivo_vence on dados_arquivo (vence_em) where conteudo is not null and vence_em is not null;

create table if not exists dados_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default clock_timestamp(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table dados_pin enable row level security;

do $$
declare t text;
begin
  foreach t in array array['dados_ajuste', 'dados_pedido', 'dados_pedido_evento', 'dados_codigo', 'dados_arquivo', 'dados_pin'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '624: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"): as seis tabelas têm `tenant_id` e ganham a regra
-- pela função. Enquanto ela não existir no banco, o bloco não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 6 tabelas com a RLS ligada, as colunas de cada uma, os índices e o gatilho.
with minhas(nome) as (
  values ('dados_ajuste'), ('dados_pedido'), ('dados_pedido_evento'), ('dados_codigo'), ('dados_arquivo'), ('dados_pin')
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
 where n.nspname = current_schema() and t.tgname = 'trg_dados_pedido_evento_so_acrescenta'
 order by 1, 2;
