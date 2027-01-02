-- @cloud-only
-- 674 — O APLICATIVO DO MISTER (App F1 do `docs/plano-app-mister.md`; protótipo `mockups/regem-mister-app.html`): entrar com o número do
-- celular que já conversa com o Mister, o código no WhatsApp, a chave guardada no celular e os ajustes de cada pessoa no aplicativo.
--
-- O aplicativo não tem cadastro próprio: quem é a pessoa, o que ela vê e o que ela pode vêm do telefone ligado ao Mister (`mister_vinculo`) e do
-- perfil dela no Regem, como no WhatsApp. Um celular VALE só enquanto o WhatsApp dela está ligado com o mesmo número e desde a mesma ligação
-- (`modules/mister/app/app-mister.regras.ts`): desligou o WhatsApp do Mister, o aplicativo cai junto, sem outro passo.
--
-- app_mister_empresa — a liberação por empresa, feita pela DMS no console. Sem linha, ou com `liberado` falso, o aplicativo não abre a empresa.
--
-- app_mister_codigo — o pedido de entrada: UM código por pedido. É do TELEFONE (ele pode estar em mais de uma empresa), por isso não tem empresa.
--   • `situacao`: pedido (ainda não mandado) | esperando (fora das 24 horas do WhatsApp: sai quando a pessoa escrever) | enviado | usado |
--     errado (3 tentativas) | sem_dono (ninguém com este número fala com o Mister; quem pediu não fica sabendo).
--   • `codigo_hash`: o resumo do código com o segredo do servidor. O código nunca é gravado.
--   • Some em 2 dias (`AppMisterEntradaService.limpar`).
--
-- app_mister_aparelho — um celular de uma pessoa numa empresa. A chave particular nunca sai do celular; aqui fica a pública.
--   • `desafio_hash` / `desafio_ate`: o desafio aberto, de uso único, que o celular assina para renovar a entrada.
--   • `usado_em`: a última entrada renovada. Passou de 60 dias, pede o código de novo.
--   • `desligado_por`: pessoa | presidente | trocou (entrou de novo no mesmo celular) | conta (apagou a conta do aplicativo) | dms.
--
-- app_mister_pessoa — o aceite e os ajustes da pessoa no aplicativo (`ajustes`: lojaAoAbrir, favoritas, tema, letra).
--
-- app_mister_denuncia — "Denunciar esta resposta" (exigência da loja de aplicativos para quem usa IA): o id da mensagem e o motivo escrito.
--
-- mister_pergunta.loja_do_app — a loja aberta no aplicativo quando a pergunta saiu: o id, 'todas', ou nulo (WhatsApp e tela do Regem).
--
-- SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as cinco tabelas ficam em SO_NUVEM no sync-daemon). Aplicar na NUVEM antes do merge.
-- Idempotente; nada que apague objeto (LIC-171). Ordem no tempo por `clock_timestamp()` (V9, ERR-379).
set local lock_timeout = '5s';

create table if not exists app_mister_empresa (
  tenant_id      uuid primary key references empresa(id) on delete cascade,
  liberado       boolean not null default false,
  liberado_em    timestamptz,
  por            text,                                  -- o e-mail de quem liberou no console
  atualizado_em  timestamptz not null default clock_timestamp()
);
alter table app_mister_empresa enable row level security;

create table if not exists app_mister_codigo (
  id            uuid primary key default gen_random_uuid(),
  telefone      text not null,                          -- a chave do número (com o nono dígito, sem o 55)
  situacao      text not null default 'pedido',
  codigo_hash   text,
  tentativas    int not null default 0,
  criado_em     timestamptz not null default clock_timestamp(),
  enviado_em    timestamptz,
  vence_em      timestamptz not null,                   -- do pedido; quando o código sai, passa a ser o do código
  usado_em      timestamptz,
  constraint ck_app_mister_codigo_situacao check (situacao in ('pedido', 'esperando', 'enviado', 'usado', 'errado', 'sem_dono')),
  constraint ck_app_mister_codigo_tentativas check (tentativas between 0 and 3),
  constraint ck_app_mister_codigo_enviado check (situacao <> 'enviado' or (codigo_hash is not null and enviado_em is not null))
);
alter table app_mister_codigo enable row level security;
create index if not exists ix_app_mister_codigo_telefone on app_mister_codigo (telefone, criado_em desc);
create index if not exists ix_app_mister_codigo_criado on app_mister_codigo (criado_em);

create table if not exists app_mister_aparelho (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  telefone        text not null,                        -- como o WhatsApp o escreve (`mister_vinculo.telefone`)
  chave_publica   text not null,                        -- SPKI em base64, curva P-256
  nome            text not null,                        -- "Galaxy S23"
  sistema         text not null,
  versao          text,
  criado_em       timestamptz not null default clock_timestamp(),
  usado_em        timestamptz not null default clock_timestamp(),
  desafio_hash    text,
  desafio_ate     timestamptz,
  desligado_em    timestamptz,
  desligado_por   text,
  constraint ck_app_mister_aparelho_sistema check (sistema in ('android', 'ios')),
  constraint ck_app_mister_aparelho_nome check (char_length(nome) between 1 and 60),
  constraint ck_app_mister_aparelho_chave check (char_length(chave_publica) between 80 and 400),
  constraint ck_app_mister_aparelho_desligado check ((desligado_em is null) = (desligado_por is null)),
  constraint ck_app_mister_aparelho_por check (desligado_por is null or desligado_por in ('pessoa', 'presidente', 'trocou', 'conta', 'dms'))
);
alter table app_mister_aparelho enable row level security;
create index if not exists ix_app_mister_aparelho_pessoa on app_mister_aparelho (tenant_id, colaborador_id) where desligado_em is null;

create table if not exists app_mister_pessoa (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  aceite_versao   text,
  aceitou_em      timestamptz,
  ajustes         jsonb not null default '{}'::jsonb,
  atualizado_em   timestamptz not null default clock_timestamp(),
  primary key (tenant_id, colaborador_id),
  constraint ck_app_mister_pessoa_aceite check ((aceite_versao is null) = (aceitou_em is null)),
  constraint ck_app_mister_pessoa_ajustes check (jsonb_typeof(ajustes) = 'object')
);
alter table app_mister_pessoa enable row level security;

create table if not exists app_mister_denuncia (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  mensagem        text not null,                        -- o id da mensagem na conversa, nunca o texto dela
  motivo          text not null,
  criado_em       timestamptz not null default clock_timestamp(),
  constraint ck_app_mister_denuncia_mensagem check (char_length(mensagem) between 3 and 80),
  constraint ck_app_mister_denuncia_motivo check (char_length(motivo) between 1 and 500)
);
alter table app_mister_denuncia enable row level security;
-- Denunciar de novo a mesma resposta troca o motivo.
create unique index if not exists uq_app_mister_denuncia on app_mister_denuncia (tenant_id, colaborador_id, mensagem);
create index if not exists ix_app_mister_denuncia_criada on app_mister_denuncia (criado_em);

alter table mister_pergunta add column if not exists loja_do_app text;

comment on table app_mister_empresa is 'Aplicativo do Mister (mig 674): a liberação por empresa, feita pela DMS no console';
comment on table app_mister_codigo is 'Aplicativo do Mister (mig 674): o pedido de entrada pelo número do celular; do telefone, sem empresa; some em 2 dias';
comment on table app_mister_aparelho is 'Aplicativo do Mister (mig 674): cada celular de cada pessoa, com a chave pública dele';
comment on table app_mister_pessoa is 'Aplicativo do Mister (mig 674): o aceite e os ajustes da pessoa no aplicativo';
comment on table app_mister_denuncia is 'Aplicativo do Mister (mig 674): a resposta que a pessoa denunciou e o motivo';
comment on column mister_pergunta.loja_do_app is 'A loja aberta no aplicativo quando a pergunta saiu: o id, todas, ou nulo (mig 674)';

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). `app_mister_codigo` não tem empresa: fica fechada ao papel.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as cinco linhas têm de vir com `ok = true` =====
select 'as cinco tabelas com a RLS ligada' as objeto,
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relrowsecurity
           and c.relname in ('app_mister_empresa', 'app_mister_codigo', 'app_mister_aparelho', 'app_mister_pessoa', 'app_mister_denuncia')) = 5 as ok
union all
select 'a coluna da loja aberta no aplicativo',
       exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'mister_pergunta' and column_name = 'loja_do_app')
union all
select 'os cinco índices',
       (select count(*) from pg_indexes where schemaname = current_schema()
         and indexname in ('ix_app_mister_codigo_telefone', 'ix_app_mister_codigo_criado', 'ix_app_mister_aparelho_pessoa', 'uq_app_mister_denuncia', 'ix_app_mister_denuncia_criada')) = 5
union all
select 'as doze regras das colunas',
       (select count(*) from pg_constraint where conname like 'ck\_app\_mister\_%' and connamespace = current_schema()::regnamespace) = 12
union all
select 'nenhuma empresa liberada ainda', not exists (select 1 from app_mister_empresa where liberado);
