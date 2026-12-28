-- @cloud-only
-- 633 — QUANDO O FISCAL CHEGA (fases QF1 e QF2; protótipo `mockups/regem-quando-o-fiscal-chega.html`, QF-1 a QF-14 na opção
-- recomendada — a sétima peça da AG10 do plano do ecossistema de agentes). O papel que o fiscal deixa, com o último dia e o dia
-- seguro, a visita, o que ele pediu para arrumar, a resposta entregue e a decisão.
--
-- O PAPEL continua onde sempre esteve: em `vencimento_papel` (tipo 'auto_infracao', mig 602), com o arquivo, a validade e o
-- encerramento (mig 617). Aqui fica o que ele não tem. O auto que já estava guardado aparece na lista sem linha nenhuma aqui: a linha
-- nasce quando alguém mexe nele.
--
-- fiscalizacao_ajuste — os ajustes, um por empresa. Sem a linha, valem os de fábrica (os `default` daqui). `versao` é a que a tela viu.
--
-- fiscalizacao_visita — o fiscal está na loja: quem avisou e a que horas, o nome e a matrícula dele, quando saiu e como acabou: deixou
-- papel, só orientou, ou foi engano de quem tocou no botão. Uma aberta por órgão em cada loja.
--
-- fiscalizacao_caso — o caso: o papel em Vencimentos, o que ainda espera na caixa do presidente, ou só a visita (`sem_papel`). O que
-- ninguém disse fica nulo e é lido do papel na hora. O último dia, o dia seguro e a situação NÃO são gravados: saem sempre da mesma conta
-- (`fiscalizacao.regras.ts`). `passos` é o que desfaz: como o caso estava antes de cada protocolo e de cada decisão. `rodada` conta as
-- vezes em que o órgão pediu mais papéis.
--
-- fiscalizacao_ponto — o que ele apontou, com até quando e quem arrumou. Cada um é também uma tarefa da loja (`tarefa_def`, que
-- sincroniza: por isso o id fica sem chave estrangeira).
--
-- fiscalizacao_foto — o que ele olhou, o antes e o depois do conserto, o comprovante da entrega e o papel da decisão.
--
-- fiscalizacao_evento — "O que aconteceu", só acréscimo: o tipo (lista fechada), quem da equipe e um detalhe de escolha fechada. A frase
-- é montada na leitura. O único texto livre é a pergunta que o fiscal fez, anotada por quem acompanhou.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). A tarefa do que ele apontou desce
-- à loja como as de sempre. Idempotente; nada que apague objeto (LIC-171): gatilho por `create or replace trigger`. RLS ligada: só a API
-- lê, e o arquivo termina com o bloco da separação por empresa dentro do banco (`docs/rls-multitenant.md`). Cada `alter` logo depois do
-- `create` da tabela, antes dos índices (a trava mais forte primeiro — ERR-539). `criado_em` = clock_timestamp(): dois eventos da mesma
-- transação não empatam (ERR-379).
set local lock_timeout = '5s';

create table if not exists fiscalizacao_ajuste (
  tenant_id        uuid primary key references empresa(id) on delete cascade,
  -- Quantos dias antes do último cada um precisa do papel na mão (QF-4). Os da contabilidade valem também para a própria loja.
  dias_advogado    integer not null default 5 check (dias_advogado in (3, 5, 7)),
  dias_contadora   integer not null default 3 check (dias_contadora in (2, 3, 5)),
  -- A mensagem ao advogado quando o fiscal chega. O presidente é avisado sempre: não há ajuste.
  avisar_advogado  boolean not null default false,
  gerente_papeis   boolean not null default true,
  lembrar_fotos    boolean not null default true,
  gerente_visitas  boolean not null default true,
  versao           integer not null default 1,
  quem_id          uuid,
  quem_nome        text,
  updated_at       timestamptz not null default clock_timestamp()
);
alter table fiscalizacao_ajuste enable row level security;

create table if not exists fiscalizacao_visita (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  chave              uuid not null,
  orgao              text not null check (orgao in ('vigilancia', 'procon', 'trabalho', 'bombeiros', 'prefeitura', 'balanca', 'outro')),
  comecou_em         timestamptz not null default clock_timestamp(),
  comecou_por        uuid,
  comecou_por_nome   text,
  fiscal_nome        text check (fiscal_nome is null or length(fiscal_nome) between 1 and 120),
  fiscal_matricula   text check (fiscal_matricula is null or length(fiscal_matricula) between 1 and 40),
  fiscal_em          timestamptz,
  saiu_em            timestamptz,
  terminou_em        timestamptz,
  terminou_como      text check (terminou_como in ('papel', 'orientou', 'engano')),
  terminou_por       uuid,
  terminou_por_nome  text,
  versao             integer not null default 1,
  constraint ck_fiscalizacao_visita_fim check (num_nonnulls(terminou_em, terminou_como) in (0, 2)),
  constraint ck_fiscalizacao_visita_fiscal check ((fiscal_em is null) = (num_nonnulls(fiscal_nome, fiscal_matricula) = 0))
);
alter table fiscalizacao_visita enable row level security;

-- A mesma tentativa é uma visita só (V149).
create unique index if not exists uq_fiscalizacao_visita_chave on fiscalizacao_visita (tenant_id, chave);
-- Dois celulares da loja avisando do mesmo fiscal: uma visita.
create unique index if not exists uq_fiscalizacao_visita_aberta on fiscalizacao_visita (tenant_id, unidade_id, orgao) where terminou_em is null;
create index if not exists ix_fiscalizacao_visita_loja on fiscalizacao_visita (tenant_id, unidade_id, comecou_em);

create table if not exists fiscalizacao_caso (
  -- O id do papel, o da caixa ou o da visita de onde ele nasceu: o endereço do caso é o mesmo antes e depois de alguém mexer nele.
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  papel_id          uuid references vencimento_papel(id) on delete cascade,
  mandado_id        uuid references vencimento_mandado(id) on delete set null,
  visita_id         uuid references fiscalizacao_visita(id) on delete set null,
  -- A visita só orientou: nunca houve papel.
  sem_papel         boolean not null default false,
  chave             uuid,
  orgao             text check (orgao in ('vigilancia', 'procon', 'trabalho', 'bombeiros', 'prefeitura', 'balanca', 'outro')),
  orgao_nome        text check (orgao_nome is null or length(orgao_nome) between 1 and 80),
  tipo              text check (tipo in ('auto', 'informacao', 'orientacao')),
  responde          text check (responde in ('advogado', 'contadora', 'loja')),
  assunto           text check (assunto is null or length(assunto) between 1 and 160),
  recebido_dia      date,
  recebido_hora     time,
  -- O dia em que o aviso entrou na caixa eletrônica do Ministério do Trabalho.
  caixa_dia         date,
  -- O prazo como está escrito no papel. 'data': ele traz o dia. 'sem': alguém conferiu, e ele não diz prazo. Nulo: ninguém disse.
  prazo_quantos     integer,
  prazo_unidade     text check (prazo_unidade in ('dias', 'dias_uteis', 'horas', 'data', 'sem')),
  prazo_ate         date,
  -- Zero: o papel não traz multa.
  multa_centavos    bigint check (multa_centavos is null or multa_centavos >= 0),
  entregue_por      text check (entregue_por in ('advogado', 'contadora', 'loja')),
  decisao           text check (decisao in ('aceita', 'multa')),
  decisao_dia       date,
  decisao_centavos  bigint check (decisao_centavos is null or decisao_centavos >= 0),
  rodada            integer not null default 0 check (rodada >= 0),
  passos            jsonb not null default '[]'::jsonb check (jsonb_typeof(passos) = 'array'),
  versao            integer not null default 1,
  criado_por        uuid,
  criado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  atualizado_em     timestamptz not null default clock_timestamp(),
  constraint ck_fiscalizacao_caso_sem_papel check (not sem_papel or num_nonnulls(papel_id, mandado_id) = 0),
  constraint ck_fiscalizacao_caso_hora check (recebido_hora is null or recebido_dia is not null),
  constraint ck_fiscalizacao_caso_prazo check (
    case when prazo_unidade is null or prazo_unidade = 'sem' then num_nonnulls(prazo_quantos, prazo_ate) = 0
         when prazo_unidade = 'data' then prazo_ate is not null and prazo_quantos is null
         else prazo_ate is null and prazo_quantos is not null and prazo_quantos between 1 and 720 end),
  constraint ck_fiscalizacao_caso_decisao check (
    num_nonnulls(decisao, decisao_dia) in (0, 2) and (decisao_centavos is null or (decisao is not null and decisao = 'multa')))
);
alter table fiscalizacao_caso enable row level security;

create unique index if not exists uq_fiscalizacao_caso_papel on fiscalizacao_caso (papel_id) where papel_id is not null;
create unique index if not exists uq_fiscalizacao_caso_mandado on fiscalizacao_caso (mandado_id) where mandado_id is not null;
create unique index if not exists uq_fiscalizacao_caso_visita on fiscalizacao_caso (visita_id) where visita_id is not null;
create unique index if not exists uq_fiscalizacao_caso_chave on fiscalizacao_caso (tenant_id, chave) where chave is not null;
create index if not exists ix_fiscalizacao_caso_loja on fiscalizacao_caso (tenant_id, unidade_id);

create table if not exists fiscalizacao_ponto (
  id               uuid primary key default gen_random_uuid(),
  ordem            bigint generated always as identity,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  caso_id          uuid not null references fiscalizacao_caso(id) on delete cascade,
  texto            text not null check (length(texto) between 1 and 200),
  ate              date,
  tarefa_def_id    uuid,
  feito_dia        date,
  feito_em         timestamptz,
  feito_por        uuid,
  feito_por_nome   text,
  tirado_em        timestamptz,
  tirado_por       uuid,
  tirado_por_nome  text,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  constraint ck_fiscalizacao_ponto_feito check (num_nonnulls(feito_dia, feito_em) in (0, 2))
);
alter table fiscalizacao_ponto enable row level security;

create index if not exists ix_fiscalizacao_ponto_caso on fiscalizacao_ponto (caso_id, ordem);
create index if not exists ix_fiscalizacao_ponto_loja on fiscalizacao_ponto (tenant_id, unidade_id) where tirado_em is null;

create table if not exists fiscalizacao_foto (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null references unidade(id) on delete cascade,
  tipo        text not null check (tipo in ('visita', 'antes', 'depois', 'comprovante', 'decisao')),
  visita_id   uuid references fiscalizacao_visita(id) on delete cascade,
  caso_id     uuid references fiscalizacao_caso(id) on delete cascade,
  ponto_id    uuid references fiscalizacao_ponto(id) on delete cascade,
  arquivo     bytea not null,
  mime        text not null check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  bytes       integer not null check (bytes > 0),
  sha256      text not null,
  por         uuid,
  por_nome    text,
  criado_em   timestamptz not null default clock_timestamp(),
  constraint ck_fiscalizacao_foto_tamanho check (octet_length(arquivo) <= 5242880),
  -- Cada foto é de uma coisa só.
  constraint ck_fiscalizacao_foto_de_que check (
    num_nonnulls(visita_id, caso_id, ponto_id) = 1
    and case when tipo = 'visita' then visita_id is not null when tipo in ('antes', 'depois') then ponto_id is not null else caso_id is not null end)
);
alter table fiscalizacao_foto enable row level security;

-- O mesmo arquivo mandado duas vezes, na mesma coisa, é uma foto só.
create unique index if not exists uq_fiscalizacao_foto_repetida on fiscalizacao_foto (coalesce(visita_id, caso_id, ponto_id), tipo, sha256);
create index if not exists ix_fiscalizacao_foto_visita on fiscalizacao_foto (visita_id) where visita_id is not null;
create index if not exists ix_fiscalizacao_foto_caso on fiscalizacao_foto (caso_id) where caso_id is not null;
create index if not exists ix_fiscalizacao_foto_ponto on fiscalizacao_foto (ponto_id) where ponto_id is not null;
create index if not exists ix_fiscalizacao_foto_empresa on fiscalizacao_foto (tenant_id);

create table if not exists fiscalizacao_evento (
  id         uuid primary key default gen_random_uuid(),
  ordem      bigint generated always as identity,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  caso_id    uuid references fiscalizacao_caso(id) on delete cascade,
  visita_id  uuid references fiscalizacao_visita(id) on delete cascade,
  tipo       text not null check (tipo in ('visita_comecou', 'visita_mudou', 'fiscal_anotado', 'foto', 'pergunta', 'saiu', 'papel_mandado', 'orientou', 'engano',
                                           'conferiu', 'mudou', 'ponto_novo', 'ponto_feito', 'ponto_desfeito', 'ponto_tirado', 'entregou', 'decidiu', 'desfez')),
  -- O dia em que aconteceu, quando não é o de quem anotou.
  dia        date,
  texto      text,
  por_id     uuid,
  por_nome   text,
  detalhe    jsonb not null default '{}'::jsonb,
  criado_em  timestamptz not null default clock_timestamp(),
  constraint ck_fiscalizacao_evento_de_que check (num_nonnulls(caso_id, visita_id) >= 1),
  constraint ck_fiscalizacao_evento_texto check (case when tipo = 'pergunta' then texto is not null and length(texto) between 1 and 300 else texto is null end)
);
alter table fiscalizacao_evento enable row level security;

create index if not exists ix_fiscalizacao_evento_caso on fiscalizacao_evento (caso_id, ordem) where caso_id is not null;
create index if not exists ix_fiscalizacao_evento_visita on fiscalizacao_evento (visita_id, ordem) where visita_id is not null;
create index if not exists ix_fiscalizacao_evento_empresa on fiscalizacao_evento (tenant_id);

create or replace function fiscalizacao_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: o histórico não muda depois de gravado', tg_table_name;
end;
$$;

create or replace trigger trg_fiscalizacao_evento_so_acrescenta
  before update on fiscalizacao_evento
  for each row execute function fiscalizacao_so_acrescenta();

do $$
declare t text;
begin
  foreach t in array array['fiscalizacao_ajuste', 'fiscalizacao_visita', 'fiscalizacao_caso', 'fiscalizacao_ponto', 'fiscalizacao_foto', 'fiscalizacao_evento'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '633: a tabela % não entrou', t;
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
  values ('fiscalizacao_ajuste'), ('fiscalizacao_visita'), ('fiscalizacao_caso'), ('fiscalizacao_ponto'), ('fiscalizacao_foto'), ('fiscalizacao_evento')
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
 where n.nspname = current_schema() and t.tgname = 'trg_fiscalizacao_evento_so_acrescenta'
 order by 1, 2;
