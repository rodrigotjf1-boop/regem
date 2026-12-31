-- @cloud-only
-- 661 — OS CANCELAMENTOS QUE DÁ PARA CONTESTAR (fase AP3 de "A loja certa em todos os aplicativos"; protótipo
-- `mockups/regem-lojas-nos-aplicativos.html`, AP-8 a AP-11 na opção recomendada). A lista, o motivo, o prazo, a prova e o texto saem do que já
-- está gravado: o pedido (`pedido_externo`), a disputa (`atendimento_chamado`) e o chat do aplicativo (`chat_plataforma_msg`). NADA disso se
-- copia. Aqui fica só o que a pessoa disse, uma linha por pedido.
--
-- aplicativo_contestacao
--   motivo_dito       o que ela leu no aplicativo, que não conta ao Regem por que o pedido foi cancelado: 'logistica' (a loja "estava fechada"),
--                     'naorecebeu', 'cliente' (não foi achado), 'automatico' (o dinheiro já volta sozinho) ou 'cinza' (o botão não abre);
--   largado_em        "deixar para lá": sai do que pede alguém e continua na lista até o prazo;
--   contestado_em     o dia em que ela contestou, com o protocolo, se houver;
--   valor_centavos    o total do pedido naquele dia: é ele que entra na soma dos 90 dias, mesmo que o pedido mude depois;
--   resposta          'aceitou' ou 'nao_aceitou', com o motivo que o aplicativo deu; `voltou_em`, o dia em que o dinheiro voltou;
--   versao            a que a tela mostrou volta com a ação: mudou no meio, a ação recusa.
--
-- aplicativo_ajuste — três colunas: a partir de que valor avisar, quantos dias antes do prazo lembrar, e o aviso antes de aceitar um acordo.
--
-- aplicativo_achado — três colunas: o "Pedir ao presidente" do gerente, no preço, na foto e no horário. Quem pediu e quando; vale 7 dias, e o que
-- acaba e volta começa sem pedido. A tela da aba (mig 646) já as lê: a 661 entra antes do código.
--
-- E, da mesma peça (fase AP4), a ESCOLHA DO PRESIDENTE para a bebida alcoólica no cardápio digital a partir de 18/03/2027. Quem lê é a nuvem: o
-- cardápio digital e o atendente vivem nela. A resposta "este produto é bebida alcoólica" é outra coisa, mora no produto e desce à loja (mig 666).
--
-- bebida_internet
--   escolha           'tirar' (só na loja), 'retirada' (só para retirar, com documento) ou 'seguir' (continua vendendo, com o risco escrito).
--                     Sem linha = ninguém escolheu, e nada sai sozinho;
--   escolhida_em      o dia e a hora, com quem escolheu, pelo PIN. Cada mudança fica na auditoria;
--   versao            a que a tela mostrou volta com a ação: mudou no meio, a ação recusa.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (a tabela fica em SO_NUVEM no sync-daemon). NUVEM antes do merge. Idempotente; nada
-- que apague objeto (LIC-171). RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa. O que mexe em tabela que já
-- existe vem primeiro (ERR-539).
set local lock_timeout = '5s';

alter table aplicativo_ajuste add column if not exists contestar_de integer not null default 0;
alter table aplicativo_ajuste add column if not exists contestar_lembrar smallint not null default 1;
alter table aplicativo_ajuste add column if not exists contestar_acordo boolean not null default true;
alter table aplicativo_achado add column if not exists pedido_em timestamptz;
alter table aplicativo_achado add column if not exists pedido_por uuid;
alter table aplicativo_achado add column if not exists pedido_por_nome text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ck_aplicativo_ajuste_contestar' and conrelid = 'aplicativo_ajuste'::regclass) then
    alter table aplicativo_ajuste add constraint ck_aplicativo_ajuste_contestar check (contestar_de in (0, 3000, 5000) and contestar_lembrar in (1, 2, 3));
  end if;
end $$;

-- Os cancelados do iFood e da 99 dos últimos 90 dias, sem varrer os pedidos da empresa.
create index if not exists ix_pedido_externo_cancelado_no_app on pedido_externo (tenant_id, cancelado_em) where status = 'cancelado' and canal in ('ifood', '99food');

create table if not exists aplicativo_contestacao (
  pedido_id        uuid primary key references pedido_externo(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  motivo_dito      text,
  largado_em       timestamptz,
  contestado_em    date,
  protocolo        text,
  valor_centavos   integer,
  resposta         text,
  resposta_motivo  text,
  respondido_em    timestamptz,
  voltou_em        date,
  versao           integer not null default 1,
  quem_id          uuid,
  quem_nome        text,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_aplicativo_contestacao_motivo check (motivo_dito is null or motivo_dito in ('logistica', 'naorecebeu', 'cliente', 'automatico', 'cinza')),
  constraint ck_aplicativo_contestacao_resposta check (resposta is null or resposta in ('aceitou', 'nao_aceitou')),
  constraint ck_aplicativo_contestacao_valor check ((contestado_em is null) = (valor_centavos is null)),
  constraint ck_aplicativo_contestacao_ordem check (contestado_em is not null or (protocolo is null and resposta is null and voltou_em is null)),
  constraint ck_aplicativo_contestacao_respondido check ((resposta is null) = (respondido_em is null)),
  constraint ck_aplicativo_contestacao_voltou check (voltou_em is null or resposta = 'aceitou')
);
alter table aplicativo_contestacao enable row level security;
create index if not exists ix_aplicativo_contestacao_empresa on aplicativo_contestacao (tenant_id, contestado_em);
create index if not exists ix_aplicativo_contestacao_loja on aplicativo_contestacao (unidade_id);

comment on table aplicativo_contestacao is 'Os cancelamentos do iFood e da 99 para contestar (mig 661): só o que a pessoa disse de cada pedido. Quem contesta é ela, no aplicativo';

create table if not exists bebida_internet (
  tenant_id     uuid primary key references empresa(id) on delete cascade,
  escolha       text not null,
  escolhida_em  timestamptz not null default clock_timestamp(),
  versao        integer not null default 1,
  quem_id       uuid,
  quem_nome     text,
  updated_at    timestamptz not null default clock_timestamp(),
  constraint ck_bebida_internet_escolha check (escolha in ('tirar', 'retirada', 'seguir'))
);
alter table bebida_internet enable row level security;

comment on table bebida_internet is 'O que a empresa faz com a bebida alcoólica no cardápio digital a partir de 18/03/2027 (mig 661): a escolha do presidente, com o PIN';

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova").
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as cinco linhas têm de vir com `ok = true` =====
select 'aplicativo_contestacao' as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = 'aplicativo_contestacao' and c.relrowsecurity) as ok
union all
select 'bebida_internet',
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = 'bebida_internet' and c.relrowsecurity)
union all
select 'ix_pedido_externo_cancelado_no_app', to_regclass(current_schema() || '.ix_pedido_externo_cancelado_no_app') is not null
union all
select 'aplicativo_ajuste: as três colunas',
       (select count(*) = 3 from information_schema.columns
         where table_schema = current_schema() and table_name = 'aplicativo_ajuste' and column_name in ('contestar_de', 'contestar_lembrar', 'contestar_acordo'))
union all
select 'aplicativo_achado: as três colunas',
       (select count(*) = 3 from information_schema.columns
         where table_schema = current_schema() and table_name = 'aplicativo_achado' and column_name in ('pedido_em', 'pedido_por', 'pedido_por_nome'));
