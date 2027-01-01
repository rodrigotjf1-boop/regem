-- @cloud-only
-- 656 — ENTREGADOR DE FORA, QUANDO FALTA O DA CASA (fases EF1 e EF2; protótipo `mockups/regem-entregador-de-fora.html`, EF-1 a EF-13 na
-- opção recomendada — a quarta e última peça da AG13 do plano do ecossistema de agentes). Quem da casa chega a tempo em cada pedido pronto;
-- quando ninguém chega, o preço de um de fora (o iFood Sob Demanda), o chamado com o PIN do presidente e a corrida até a porta.
--
-- Quem está na rua, a hora prometida, a falta na Escala e o que o da casa custa NÃO se copiam: saem de onde sempre estiveram. Aqui fica só o
-- que não tinha onde morar.
--
-- entrega_fora_ajuste — um por empresa. Sem a linha, valem os de fábrica (os `default` daqui). `espera_min`: há quantos minutos o pedido está
-- pronto para a proposta nascer. Os tetos em centavos, e o do dia é de cada loja. `juntar` e `escolha` ficam prontos para o segundo serviço.
--
-- entrega_fora_servico — cada serviço em cada loja: se o presidente ligou, e o que o serviço respondeu na última conferência.
--
-- entrega_fora_preco — o preço que um serviço deu, com a validade dele, ou o motivo de não ter dado. Não guarda nada do cliente. `loja_em`: só
-- quando o serviço diz a que horas chega à loja (o iFood não diz).
--
-- entrega_fora_recado — o que uma pessoa disse de um pedido pronto: o gerente pediu ao presidente (`pedir`), ou a loja vai esperar alguém da
-- casa (`esperar`). Um aberto por pedido.
--
-- entrega_fora_corrida — cada corrida, gravada ANTES de o pedido sair daqui. `chave`: a intenção de quem tocou (o toque em dobro é a mesma
-- corrida). `aprovado_centavos`: o valor que o PIN aprovou. `centavos`: o preço da corrida. `cobranca`: se ele conta no dia ('valor'), se nada
-- foi cobrado ('nada') ou se é para conferir no Portal ('a_conferir', que também conta no teto). A situação sai das horas de cada passo (as
-- colunas `_em`), e `fim_em` diz que acabou. `a_fazer`: o que ainda falta fazer no pedido da loja ('saiu', 'entregue', 'voltou',
-- 'acabou_sem_levar'): sai da lista só depois de feito. Do entregador do parceiro, só o primeiro nome e o veículo.
--
-- entrega_fora_corrida_pedido — os pedidos de cada corrida, com a página do serviço que o cliente abre (`rastreio_url`). Um pedido nunca está
-- em duas corridas vivas.
--
-- entrega_fora_evento — cada aviso do serviço, uma vez só.
--
-- entrega_fora_pin — o teto de PIN errado de cada pessoa, reservado na mesma instrução que confere. O PIN nunca é gravado.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). NUVEM antes do merge. Idempotente;
-- nada que apague objeto (LIC-171). RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa.
set local lock_timeout = '5s';

create table if not exists entrega_fora_ajuste (
  tenant_id     uuid primary key references empresa(id) on delete cascade,
  espera_min    smallint not null default 0,
  oferecer_pix  boolean not null default true,
  teto_pedido   integer not null default 1500,
  teto_dia      integer not null default 6000,
  juntar        boolean not null default true,
  escolha       text not null default 'barato',
  versao        integer not null default 0,
  quem_id       uuid,
  quem_nome     text,
  updated_at    timestamptz not null default clock_timestamp(),
  constraint ck_entrega_fora_ajuste_espera check (espera_min in (0, 5, 8)),
  constraint ck_entrega_fora_ajuste_pedido check (teto_pedido in (1200, 1500, 2000)),
  constraint ck_entrega_fora_ajuste_dia check (teto_dia in (4000, 6000, 10000)),
  constraint ck_entrega_fora_ajuste_escolha check (escolha in ('barato', 'primeiro'))
);
alter table entrega_fora_ajuste enable row level security;

create table if not exists entrega_fora_servico (
  unidade_id    uuid not null references unidade(id) on delete cascade,
  servico       text not null,
  tenant_id     uuid not null references empresa(id) on delete cascade,
  ligado        boolean not null default false,
  resposta      text not null default 'nao_conferido',
  motivo        text,
  conferido_em  timestamptz,
  quem_id       uuid,
  quem_nome     text,
  updated_at    timestamptz not null default clock_timestamp(),
  primary key (unidade_id, servico),
  constraint ck_entrega_fora_servico_servico check (servico in ('ifood', 'lalamove')),
  constraint ck_entrega_fora_servico_resposta check (resposta in ('nao_conferido', 'pronto', 'sem_servico', 'nao_respondeu'))
);
alter table entrega_fora_servico enable row level security;
create index if not exists ix_entrega_fora_servico_empresa on entrega_fora_servico (tenant_id);

create table if not exists entrega_fora_preco (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null references unidade(id) on delete cascade,
  servico     text not null,
  pedidos     uuid[] not null,
  cotacao_id  text,
  centavos    integer,
  vale_ate    timestamptz,
  loja_em     timestamptz,
  chega_em    timestamptz,
  recusa      text,
  motivo      text,
  pedido_em   timestamptz not null default clock_timestamp(),
  constraint ck_entrega_fora_preco_servico check (servico in ('ifood', 'lalamove')),
  constraint ck_entrega_fora_preco_pedidos check (cardinality(pedidos) between 1 and 2),
  constraint ck_entrega_fora_preco_inteiro check (
    (recusa is null and cotacao_id is not null and centavos >= 0 and vale_ate is not null and chega_em is not null)
    or (recusa is not null and motivo is not null and centavos is null))
);
alter table entrega_fora_preco enable row level security;
create index if not exists ix_entrega_fora_preco_loja on entrega_fora_preco (tenant_id, unidade_id, pedido_em);

create table if not exists entrega_fora_recado (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  pedido_id       uuid not null references pedido_externo(id) on delete cascade,
  tipo            text not null,
  preco_id        uuid,
  centavos        integer,
  colaborador_id  uuid references colaborador(id) on delete cascade,
  chega_em        timestamptz,
  quem_id         uuid,
  quem_nome       text,
  criado_em       timestamptz not null default clock_timestamp(),
  fim_em          timestamptz,
  fim             text,
  fim_por         uuid,
  constraint ck_entrega_fora_recado_tipo check (tipo in ('pedir', 'esperar')),
  constraint ck_entrega_fora_recado_pedir check (tipo <> 'pedir' or (preco_id is not null and centavos >= 0)),
  constraint ck_entrega_fora_recado_esperar check (tipo <> 'esperar' or (colaborador_id is not null and chega_em is not null)),
  constraint ck_entrega_fora_recado_fim check ((fim_em is null) = (fim is null) and (fim is null or fim in ('chamou', 'nao', 'saiu', 'trocou')))
);
alter table entrega_fora_recado enable row level security;
create unique index if not exists uq_entrega_fora_recado_aberto on entrega_fora_recado (pedido_id) where fim_em is null;
create index if not exists ix_entrega_fora_recado_loja on entrega_fora_recado (tenant_id, unidade_id) where fim_em is null;
create index if not exists ix_entrega_fora_recado_pessoa on entrega_fora_recado (colaborador_id) where colaborador_id is not null;

create table if not exists entrega_fora_corrida (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  servico            text not null,
  chave              uuid not null,
  dia                date not null,
  cotacao_id         text not null,
  aprovado_centavos  integer not null,
  centavos           integer not null,
  cobranca           text not null default 'valor',
  taxa_centavos      integer not null default 0,
  prev_loja_em       timestamptz,
  prev_chega_em      timestamptz not null,
  prometido_em       timestamptz,
  externo_id         text,
  quem_id            uuid,
  quem_nome          text,
  pedida_por_nome    text,
  entregador_nome    text,
  entregador_veiculo text,
  codigo_volta       text,
  motivo             text,
  atencao            text,
  por_falta          boolean not null default false,
  cancelou_por_nome  text,
  cancelar_em        timestamptz,
  pediu_em           timestamptz not null default clock_timestamp(),
  registrada_em      timestamptz,
  sem_resposta_em    timestamptz,
  recusou_em         timestamptz,
  aceitou_em         timestamptz,
  na_loja_em         timestamptz,
  pegou_em           timestamptz,
  no_cliente_em      timestamptz,
  entregou_em        timestamptz,
  voltando_em        timestamptz,
  voltou_em          timestamptz,
  cancelando_em      timestamptz,
  cancelou_em        timestamptz,
  ninguem_em         timestamptz,
  fim_em             timestamptz,
  a_fazer            text[] not null default '{}',
  updated_at         timestamptz not null default clock_timestamp(),
  constraint ck_entrega_fora_corrida_servico check (servico in ('ifood', 'lalamove')),
  constraint ck_entrega_fora_corrida_valor check (centavos >= 0 and aprovado_centavos >= centavos and taxa_centavos >= 0),
  constraint ck_entrega_fora_corrida_cobranca check (cobranca in ('valor', 'nada', 'a_conferir')),
  constraint ck_entrega_fora_corrida_a_fazer check (a_fazer <@ array['saiu', 'entregue', 'voltou', 'acabou_sem_levar'])
);
alter table entrega_fora_corrida enable row level security;
create unique index if not exists uq_entrega_fora_corrida_chave on entrega_fora_corrida (tenant_id, chave);
create unique index if not exists uq_entrega_fora_corrida_externo on entrega_fora_corrida (servico, externo_id) where externo_id is not null;
create index if not exists ix_entrega_fora_corrida_dia on entrega_fora_corrida (tenant_id, unidade_id, dia);
create index if not exists ix_entrega_fora_corrida_viva on entrega_fora_corrida (pediu_em) where fim_em is null;
create index if not exists ix_entrega_fora_corrida_a_fazer on entrega_fora_corrida (pediu_em) where a_fazer <> '{}';

create table if not exists entrega_fora_corrida_pedido (
  corrida_id  uuid not null references entrega_fora_corrida(id) on delete cascade,
  pedido_id   uuid not null references pedido_externo(id) on delete cascade,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  viva         boolean not null default true,
  rastreio_url text,
  primary key (corrida_id, pedido_id)
);
alter table entrega_fora_corrida_pedido enable row level security;
create unique index if not exists uq_entrega_fora_corrida_pedido_viva on entrega_fora_corrida_pedido (pedido_id) where viva;
create index if not exists ix_entrega_fora_corrida_pedido on entrega_fora_corrida_pedido (pedido_id);

create table if not exists entrega_fora_evento (
  tenant_id    uuid not null references empresa(id) on delete cascade,
  evento_id    text not null,
  corrida_id   uuid not null references entrega_fora_corrida(id) on delete cascade,
  nome         text not null,
  em           timestamptz,
  recebido_em  timestamptz not null default clock_timestamp(),
  primary key (tenant_id, evento_id)
);
alter table entrega_fora_evento enable row level security;
create index if not exists ix_entrega_fora_evento_corrida on entrega_fora_evento (corrida_id);

create table if not exists entrega_fora_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table entrega_fora_pin enable row level security;

comment on table entrega_fora_corrida is 'Entregador de fora (mig 656): cada corrida chamada com o PIN do presidente, com a hora de cada passo, o preço e o que ainda falta fazer no pedido';
comment on table entrega_fora_preco is 'Entregador de fora (mig 656): o preço que o serviço deu para um pedido pronto, com a validade dele, ou o motivo de não ter dado';

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova").
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as onze linhas têm de vir com `ok = true` =====
select t.nome as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = t.nome and c.relrowsecurity) as ok
  from unnest(array['entrega_fora_ajuste', 'entrega_fora_servico', 'entrega_fora_preco', 'entrega_fora_recado', 'entrega_fora_corrida',
                    'entrega_fora_corrida_pedido', 'entrega_fora_evento', 'entrega_fora_pin']) as t(nome)
union all
select i.nome, to_regclass(current_schema() || '.' || i.nome) is not null
  from unnest(array['uq_entrega_fora_recado_aberto', 'uq_entrega_fora_corrida_chave', 'uq_entrega_fora_corrida_pedido_viva']) as i(nome);
