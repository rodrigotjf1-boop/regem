-- @cloud-only
-- 647 — AS AVALIAÇÕES COM RESPOSTA, as fases RC1 e RC2 (protótipo `mockups/regem-avaliacoes-e-clientes.html`): as avaliações do iFood e do
-- Google ao lado das do cardápio, e a resposta que a loja publica com o PIN. Só NUVEM: a credencial do iFood e a do Google moram lá, e as
-- quatro tabelas ficam em SO_NUVEM no `backend/edge/sync-daemon.mjs`. Nenhuma tabela que já existe muda. ⚠️ NUVEM antes do merge.
--
-- `avaliacao_externa`: uma linha por avaliação de fora. A do cardápio continua em `pedido_avaliacao` (mig 453), e a lista junta as duas. O
--   nome de quem avaliou NÃO tem coluna, em lugar nenhum: o iFood o mostra no caso da Central, e o do Google não se guarda.
--   • `no_lugar` é o que o lugar disse por último. "Respondida" só entra com a confirmação DELE;
--   • `envio_*` é a resposta que a loja mandou: `mandando` (a vez está reservada), `conferindo` (foi, e o lugar ainda não confirmou) e
--     `recusada` (não saiu: o motivo fica, e o texto também). `envio_pedido` é a chave do toque: a repetição da rede não publica duas vezes;
--   • `proposta*` é o texto escrito para a pessoa ler antes, com a vez e as tentativas da escrita;
--   • `texto_tirado`: a pessoa pediu para apagar o que era dela. A leitura seguinte do iFood não põe o texto de volta.
-- `avaliacao_google`: a ligação de cada loja com o Perfil da Empresa no Google. O acesso vai cifrado com a chave da nuvem e nunca sai da API.
-- `avaliacao_google_pedido`: o clique em curso, de uso único: do `state` só o resumo, e o verificador do PKCE cifrado. Vence em minutos.
-- `avaliacao_pin`: o teto de PIN errado. O PIN nunca é gravado.
--
-- O Google só deixa guardar o que se leu dele por 30 dias: a limpeza é da rotina, e o índice parcial é o dela.
--
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Os carimbos são
-- clock_timestamp(): dois da mesma transação não empatam (ERR-379).

set local lock_timeout = '5s';

create table if not exists avaliacao_externa (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid references unidade(id) on delete cascade,
  lugar               text not null,
  -- O número da avaliação lá. A mesma lida duas vezes é uma só.
  externo_id          text not null,
  nota                numeric(2, 1),
  texto               text,
  texto_tirado        boolean not null default false,
  -- O pedido do Regem, quando o lugar diz qual foi. O Google nunca diz.
  pedido_id           uuid,
  pedido_numero       text,
  avaliada_em         timestamptz not null,
  mudou_em            timestamptz,
  no_lugar            text not null default 'aberta',
  resposta            text,
  respondida_em       timestamptz,
  -- Nulos quando a resposta foi dada fora do Regem.
  respondida_por      uuid,
  respondida_por_nome text,
  envio_pedido        uuid,
  envio_situacao      text,
  envio_texto         text,
  envio_motivo        text,
  envio_em            timestamptz,
  envio_por           uuid,
  envio_por_nome      text,
  dispensada_em       timestamptz,
  dispensada_motivo   text,
  dispensada_por      uuid,
  dispensada_por_nome text,
  proposta            text,
  proposta_em         timestamptz,
  proposta_vez        timestamptz,
  proposta_tentativas smallint not null default 0,
  lida_em             timestamptz not null default clock_timestamp(),
  -- Sobe a cada mudança que a pessoa vê: o botão leva a versão que estava na tela.
  versao              integer not null default 1,
  constraint ck_avaliacao_externa_lugar check (lugar in ('ifood', 'google')),
  constraint ck_avaliacao_externa_nota check (nota is null or nota between 0 and 5),
  constraint ck_avaliacao_externa_no_lugar check (no_lugar in ('aberta', 'respondida', 'fechada')),
  constraint ck_avaliacao_externa_envio check (envio_situacao is null or (envio_situacao in ('mandando', 'conferindo', 'recusada') and envio_texto is not null and envio_em is not null)),
  constraint ck_avaliacao_externa_dispensada check ((dispensada_em is null) = (dispensada_motivo is null) and (dispensada_motivo is null or dispensada_motivo in ('falei', 'xingamento', 'deixar'))),
  constraint ck_avaliacao_externa_google check (lugar <> 'google' or (pedido_id is null and unidade_id is not null))
);
alter table avaliacao_externa enable row level security;

create unique index if not exists uq_avaliacao_externa_no_lugar on avaliacao_externa (tenant_id, lugar, externo_id);
create unique index if not exists uq_avaliacao_externa_envio on avaliacao_externa (tenant_id, envio_pedido) where envio_pedido is not null;
create index if not exists ix_avaliacao_externa_periodo on avaliacao_externa (tenant_id, avaliada_em desc);
create index if not exists ix_avaliacao_externa_pedido on avaliacao_externa (pedido_id) where pedido_id is not null;
create index if not exists ix_avaliacao_externa_google on avaliacao_externa (avaliada_em) where lugar = 'google';
create index if not exists ix_avaliacao_externa_loja on avaliacao_externa (unidade_id) where unidade_id is not null;
-- As mandadas que o lugar ainda não confirmou: são poucas, e a rotina as olha a cada volta.
create index if not exists ix_avaliacao_externa_esperando on avaliacao_externa (envio_em) where envio_situacao in ('mandando', 'conferindo');

create table if not exists avaliacao_google (
  unidade_id       uuid primary key references unidade(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  -- 'escolher': o acesso chegou e falta dizer qual é o perfil desta loja. 'caiu': o Google não aceita mais o acesso.
  situacao         text not null default 'escolher',
  acesso_cifrado   text not null,
  -- O perfil escolhido, como o Google o chama (`accounts/…/locations/…`), e o nome que ele tem lá.
  perfil           text,
  perfil_nome      text,
  ligada_em        timestamptz not null default clock_timestamp(),
  ligada_por       uuid,
  ligada_por_nome  text,
  -- A vez da leitura, e a última que terminou.
  tentada_em       timestamptz,
  lida_em          timestamptz,
  falha            text,
  constraint ck_avaliacao_google_situacao check (situacao in ('escolher', 'ligada', 'caiu')),
  constraint ck_avaliacao_google_acesso check (acesso_cifrado like 'v1:%'),
  constraint ck_avaliacao_google_perfil check (situacao <> 'ligada' or perfil is not null),
  constraint ck_avaliacao_google_falha check (falha is null or falha in ('esperando', 'fora', 'acesso'))
);
alter table avaliacao_google enable row level security;

create index if not exists ix_avaliacao_google_empresa on avaliacao_google (tenant_id);
-- O mesmo perfil do Google não serve a duas lojas: as avaliações dele sairiam na loja errada.
create unique index if not exists uq_avaliacao_google_perfil on avaliacao_google (tenant_id, perfil) where perfil is not null;

create table if not exists avaliacao_google_pedido (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid not null references unidade(id) on delete cascade,
  -- Quem começou: a volta só vale para essa pessoa.
  colaborador_id       uuid not null,
  estado_hash          text not null,
  verificador_cifrado  text not null,
  criado_em            timestamptz not null default clock_timestamp(),
  vence_em             timestamptz not null,
  concluido_em         timestamptz,
  constraint ck_avaliacao_google_pedido_cifra check (verificador_cifrado like 'v1:%')
);
alter table avaliacao_google_pedido enable row level security;

create unique index if not exists uq_avaliacao_google_pedido_estado on avaliacao_google_pedido (estado_hash);
create index if not exists ix_avaliacao_google_pedido_vence on avaliacao_google_pedido (vence_em);
create index if not exists ix_avaliacao_google_pedido_empresa on avaliacao_google_pedido (tenant_id);

create table if not exists avaliacao_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table avaliacao_pin enable row level security;

create index if not exists ix_avaliacao_pin_erros on avaliacao_pin (erros_em);

-- A separação por empresa (mig 615): as quatro ganham a regra pela função. No servidor da loja ela não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('avaliacao_externa', 34), ('avaliacao_google', 12), ('avaliacao_google_pedido', 9), ('avaliacao_pin', 5)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 4 from pg_indexes x join minhas m on m.nome = x.tablename
         where x.schemaname = current_schema() and x.indexname like 'uq\_%')
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as quatro têm a regra dela.
select 'a regra por empresa',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 4 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
