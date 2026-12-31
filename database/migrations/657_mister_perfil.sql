-- @cloud-only
-- 657 — "O QUE ELE APRENDEU DE MIM" (fase PV2b; protótipo `mockups/regem-mister-para-voce.html`, CP-8 e D-AG-16/17/42): como cada pessoa
-- que fala com o Mister quer ser atendida, assunto por assunto. Só a própria pessoa lê e muda.
--
-- mister_perfil_linha — uma ordem da pessoa, em campos fechados. Não autoriza nada, não muda permissão e não cala aviso.
--   • `assunto`: uma das áreas da loja, ou "Jeito de falar". `sobre`: hora | quantidade | limite | jeito | quem_decide.
--   • `origem`: disse (ela falou ou digitou) | percebi (o Mister propôs, e ela confirmou ou não).
--   • `situacao`: proposta (percebida, ainda sem o "É isso": não vale para nada) | ativa | trocada | apagada | recusada ("Não é").
--   • `prova`, `vezes`, `de`, `prova_desde`: o que a proposta conta, refeito pelo código sobre os sinais (nunca o número da IA).
--   • `chave`: assunto, sobre e o que se contou. Mantém a mesma proposta de uma noite para a outra e segura a recusada por 90 dias.
--   • `antes` e `antes_de`: o que valia antes desta (a frase e a linha), para o "Desfazer".
--   • `rever_em`: a proposta some sozinha em 90 dias; a dita é perguntada de novo em 180.
--
-- mister_perfil_mudanca — o que mudou, com o antes e o depois. Só acrescenta: desfazer é outra linha (`desfaz_id`), uma vez só.
--
-- mister_perfil — uma linha por pessoa: o retrato (resumo escrito de madrugada; nunca manda nas linhas), quando a noite rodou e se falhou,
--   até que sinal foi lido, desde quando as respostas dela contam ("Apagar tudo" recomeça a conta), as três perguntas do começo, quantas perguntas o Mister já fez hoje (no máximo duas) e qual foi a última
--   (`perguntou`: linha:<id> ou comeco:<qual>), para o "é isso" e o "não é" escritos na conversa.
--
-- mister_conversa_config.perceber_jeito — "Perceber o meu jeito": a parte com IA, da empresa inteira. Nasce desligada.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as três tabelas ficam em SO_NUVEM no sync-daemon).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e sem política própria. Ordem no tempo por `clock_timestamp()` (ERR-379).
set local lock_timeout = '5s';

create table if not exists mister_perfil (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  retrato         text,
  retrato_em      timestamptz,
  noite_em        timestamptz,                         -- a última madrugada em que a vez foi pega
  noite_ok_em     timestamptz,                         -- a última que terminou
  noite_falha     text,                                -- por que a última não terminou; nulo = terminou
  sinal_ate       timestamptz,                         -- até que resposta da pessoa a última que terminou leu
  conta_desde     timestamptz,                         -- "Apagar tudo": o que ela respondeu antes disto não conta mais
  comeco          jsonb not null default '{}'::jsonb,  -- { hora, preocupa, mostra }: 'respondeu' | 'pulou'
  perguntas_dia   date,
  perguntas       smallint not null default 0,
  perguntou_em    timestamptz,
  perguntou       text,
  atualizado_em   timestamptz not null default clock_timestamp(),
  primary key (tenant_id, colaborador_id),
  constraint ck_mister_perfil_retrato check ((retrato is null) = (retrato_em is null) and (retrato is null or char_length(retrato) between 1 and 600)),
  constraint ck_mister_perfil_falha check (noite_falha is null or char_length(noite_falha) between 1 and 200),
  constraint ck_mister_perfil_comeco check (jsonb_typeof(comeco) = 'object'),
  constraint ck_mister_perfil_perguntas check (perguntas between 0 and 2),
  constraint ck_mister_perfil_perguntou check (perguntou is null or (perguntou_em is not null and perguntou ~ '^(linha:[0-9a-f-]{36}|comeco:(hora|preocupa|mostra))$'))
);
-- Num banco em que a tabela já existe sem ela (quem aplicou o arquivo antes de a coluna entrar).
alter table mister_perfil add column if not exists conta_desde timestamptz;
alter table mister_perfil enable row level security;

create table if not exists mister_perfil_linha (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  assunto         text not null,
  sobre           text not null,
  ordem           text not null,
  limite_centavos bigint,
  origem          text not null,
  situacao        text not null,
  prova           jsonb,
  vezes           smallint,
  de              smallint,
  prova_desde     date,
  chave           text,
  antes           text,
  antes_de        uuid,
  desde           timestamptz not null default clock_timestamp(),
  rever_em        date not null,
  perguntada_em   timestamptz,
  decidida_em     timestamptz,                         -- quando deixou de ser proposta, ou deixou de valer
  atualizado_em   timestamptz not null default clock_timestamp(),
  constraint ck_mister_perfil_linha_assunto check (char_length(assunto) between 1 and 40),
  constraint ck_mister_perfil_linha_sobre check (sobre in ('hora', 'quantidade', 'limite', 'jeito', 'quem_decide')),
  constraint ck_mister_perfil_linha_ordem check (char_length(ordem) between 1 and 160 and position(chr(10) in ordem) = 0),
  constraint ck_mister_perfil_linha_antes check (antes is null or char_length(antes) between 1 and 160),
  constraint ck_mister_perfil_linha_limite check ((limite_centavos is null or limite_centavos between 100 and 100000000) and (sobre <> 'limite' or limite_centavos is not null)),
  constraint ck_mister_perfil_linha_origem check (origem in ('disse', 'percebi')),
  constraint ck_mister_perfil_linha_situacao check (situacao in ('proposta', 'ativa', 'trocada', 'apagada', 'recusada')),
  -- Só o que ele percebeu vira proposta, e sempre com a conta que o código refez.
  constraint ck_mister_perfil_linha_prova check (
    (situacao <> 'proposta' or origem = 'percebi')
    and (origem = 'percebi') = (chave is not null and prova is not null and vezes is not null and de is not null and prova_desde is not null)
    and (prova is null or jsonb_typeof(prova) = 'object') and (vezes is null or vezes between 1 and de))
);
-- A mesma frase no mesmo assunto não vale duas vezes, nem com dois toques juntos.
create unique index if not exists uq_mister_perfil_linha_ativa
  on mister_perfil_linha (tenant_id, colaborador_id, assunto, lower(ordem)) where situacao = 'ativa';
create unique index if not exists uq_mister_perfil_linha_chave
  on mister_perfil_linha (tenant_id, colaborador_id, chave) where chave is not null and situacao in ('proposta', 'ativa');
create index if not exists ix_mister_perfil_linha_pessoa on mister_perfil_linha (tenant_id, colaborador_id, situacao, desde);
alter table mister_perfil_linha enable row level security;

create table if not exists mister_perfil_mudanca (
  id              uuid primary key default gen_random_uuid(),
  ordem           bigint generated always as identity,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  em              timestamptz not null default clock_timestamp(),
  quem            text not null,
  onde            text not null,
  acao            text not null,
  assunto         text not null,
  antes           text,
  depois          text,
  linha_id        uuid,
  desfaz_id       uuid,
  constraint ck_mister_perfil_mudanca_quem check (quem in ('pessoa', 'mister')),
  constraint ck_mister_perfil_mudanca_onde check (onde in ('tela', 'conversa', 'noite')),
  constraint ck_mister_perfil_mudanca_acao check (acao in ('disse', 'mudou', 'apagou', 'confirmou', 'recusou', 'venceu', 'desfez', 'comecou')),
  constraint ck_mister_perfil_mudanca_desfaz check ((acao = 'desfez') = (desfaz_id is not null)),
  constraint ck_mister_perfil_mudanca_textos check (char_length(assunto) between 1 and 40 and (antes is null or char_length(antes) <= 160) and (depois is null or char_length(depois) <= 160))
);
-- Cada mudança se desfaz uma vez só.
create unique index if not exists uq_mister_perfil_mudanca_desfaz on mister_perfil_mudanca (desfaz_id) where desfaz_id is not null;
create index if not exists ix_mister_perfil_mudanca_pessoa on mister_perfil_mudanca (tenant_id, colaborador_id, ordem desc);
create index if not exists ix_mister_perfil_mudanca_em on mister_perfil_mudanca (em);
alter table mister_perfil_mudanca enable row level security;

create or replace function mister_perfil_mudanca_nao_muda() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception 'o que mudou no perfil não se reescreve: só entra ou sai' using errcode = 'P0001';
end $$;

create or replace trigger tg_mister_perfil_mudanca_nao_muda
  before update on mister_perfil_mudanca
  for each row execute function mister_perfil_mudanca_nao_muda();

alter table mister_conversa_config add column if not exists perceber_jeito boolean not null default false;

comment on table mister_perfil is 'Mister (mig 657): o retrato e o andamento do que ele aprendeu de cada pessoa; só ela vê; só nuvem';
comment on table mister_perfil_linha is 'Mister (mig 657): como cada pessoa quer ser atendida, assunto por assunto; só ela vê; só nuvem';
comment on table mister_perfil_mudanca is 'Mister (mig 657): o que mudou no perfil, com o antes e o depois; só acrescenta; só nuvem';

do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- Conferência (no mesmo Run): as três tabelas com a RLS ligada, as colunas, os índices, as restrições, o gatilho e a coluna nova.
with minhas(nome) as (values ('mister_perfil'), ('mister_perfil_linha'), ('mister_perfil_mudanca'))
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
select 'restricoes', r.conrelid::regclass::text, count(*)::text
  from pg_constraint r
 where r.contype = 'c' and r.conrelid in (to_regclass('mister_perfil'), to_regclass('mister_perfil_linha'), to_regclass('mister_perfil_mudanca'))
 group by r.conrelid
union all
select 'gatilho', t.tgname::text, t.tgenabled::text
  from pg_trigger t
 where t.tgrelid = to_regclass('mister_perfil_mudanca') and not t.tgisinternal
union all
select 'coluna nova', column_name::text, column_default::text
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'mister_conversa_config' and column_name = 'perceber_jeito'
 order by 1, 2;
