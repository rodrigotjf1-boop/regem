-- @cloud-only
-- 653 — QUANTO PREPARAR (fases QP1 e QP2; protótipo `mockups/regem-quanto-preparar.html`, QP-1 a QP-7 e QP-9 a QP-13 na opção
-- recomendada — a primeira peça da AG13 do plano do ecossistema de agentes). O que a cozinha prepara hoje, item por item, com a conta
-- aberta, e a prova de que ela erra menos do que repetir a semana passada.
--
-- A venda, a receita, o saldo e as ordens NÃO se copiam: a conta sai deles, e a ordem nasce em `ordem_producao` pela porta de sempre. Aqui
-- fica o que a pessoa disse, a previsão de cada dia como ela foi feita e a conta do dia já pronta.
--
-- preparo_ajuste — os ajustes, um por empresa. Sem a linha, valem os de fábrica (os `default` daqui). `folga` nula: cada item com a dele.
--
-- preparo_item — o que a pessoa disse de um item numa loja: a folga dele, até que horas tem de estar pronto e, no insumo que se guarda
-- congelado, o tamanho do pacote. `tem_*`: quanto já havia pronto (ou descongelado) quando ela olhou, e quanto já tinha saído no dia até
-- ali; só vale para o dia `tem_dia`.
--
-- preparo_dia — o que aconteceu num dia, para a conta não aprender errado. 'fora': o dia não serve de exemplo (`item_id` nulo, para a loja
-- inteira). 'acabou': o item acabou às `hora`, e o que saiu não é o que pediram. 'contar': a pessoa mandou contar uma data que a loja viveu
-- poucas vezes. `sabido_em`: o dia da loja em que alguém soube; a previsão de um dia não usa o que só se soube depois. `origem`: quem
-- contou — a pessoa, o estoque que zerou ou a pausa à mão.
--
-- preparo_previsao — a previsão de um item num dia, como foi feita antes da venda. Nunca se refaz por cima: é ela que o teste ao vivo
-- compara com o que a loja precisou. `versao`: a da conta; a previsão de uma versão não prova a outra.
--
-- preparo_loja — a conta do dia já feita (os dias parecidos, a previsão, os 60 dias refeitos), uma linha por loja. Dado que se refaz:
-- apagado, a próxima abertura o recria. `marca`: de que ajustes e de que respostas ela saiu.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). A ordem aberta desce à loja como
-- qualquer outra. NUVEM antes do merge. Idempotente; nada que apague objeto (LIC-171). RLS ligada: só a API lê, e o arquivo termina com o
-- bloco da separação por empresa. Cada `alter` logo depois do `create` da tabela, antes dos índices (ERR-539).
set local lock_timeout = '5s';

create table if not exists preparo_ajuste (
  tenant_id      uuid primary key references empresa(id) on delete cascade,
  pronta_as      text not null default '14:00',
  chuva_e_datas  boolean not null default true,
  folga          smallint,
  freezer        boolean not null default true,
  versao         integer not null default 0,
  quem_id        uuid,
  quem_nome      text,
  updated_at     timestamptz not null default clock_timestamp(),
  constraint ck_preparo_ajuste_pronta check (pronta_as in ('11:00', '14:00', '16:00')),
  constraint ck_preparo_ajuste_folga check (folga in (5, 10, 15))
);
alter table preparo_ajuste enable row level security;

create table if not exists preparo_item (
  unidade_id    uuid not null references unidade(id) on delete cascade,
  item_id       uuid not null references item_estoque(id) on delete cascade,
  tenant_id     uuid not null references empresa(id) on delete cascade,
  folga         smallint,
  pronto_ate    text,
  pacote        numeric(14,3),
  quem_id       uuid,
  quem_nome     text,
  tem_quanto    numeric(14,3),
  tem_saiu      numeric(14,3),
  tem_dia       date,
  tem_em        timestamptz,
  tem_por_id    uuid,
  tem_por_nome  text,
  updated_at    timestamptz not null default clock_timestamp(),
  primary key (unidade_id, item_id),
  constraint ck_preparo_item_folga check (folga between 0 and 50),
  constraint ck_preparo_item_pronto check (pronto_ate ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint ck_preparo_item_pacote check (pacote > 0),
  constraint ck_preparo_item_tem check (
    (tem_quanto is null and tem_saiu is null and tem_dia is null and tem_em is null)
    or (tem_quanto >= 0 and tem_saiu >= 0 and tem_quanto is not null and tem_saiu is not null and tem_dia is not null and tem_em is not null))
);
alter table preparo_item enable row level security;
create index if not exists ix_preparo_item_empresa on preparo_item (tenant_id);
create index if not exists ix_preparo_item_item on preparo_item (item_id);

create table if not exists preparo_dia (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null references unidade(id) on delete cascade,
  item_id     uuid references item_estoque(id) on delete cascade,
  dia         date not null,
  tipo        text not null,
  motivo      text not null,
  hora        text,
  origem      text not null default 'pessoa',
  sabido_em   date not null,
  quem_id     uuid,
  quem_nome   text,
  criado_em   timestamptz not null default clock_timestamp(),
  constraint ck_preparo_dia_tipo check (tipo in ('fora', 'acabou', 'contar')),
  constraint ck_preparo_dia_origem check (origem in ('pessoa', 'estoque', 'pausa')),
  constraint ck_preparo_dia_motivo check (length(btrim(motivo)) between 1 and 120),
  constraint ck_preparo_dia_hora check (hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- O que acabou é de um item e tem hora; a data que se manda contar é da loja inteira.
  constraint ck_preparo_dia_partes check (case tipo when 'acabou' then item_id is not null and hora is not null when 'contar' then item_id is null and hora is null else hora is null end)
);
alter table preparo_dia enable row level security;
create unique index if not exists uq_preparo_dia on preparo_dia (unidade_id, dia, tipo, coalesce(item_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists ix_preparo_dia_empresa on preparo_dia (tenant_id);
create index if not exists ix_preparo_dia_item on preparo_dia (item_id) where item_id is not null;

create table if not exists preparo_previsao (
  unidade_id  uuid not null references unidade(id) on delete cascade,
  item_id     uuid not null references item_estoque(id) on delete cascade,
  dia         date not null,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  versao      smallint not null,
  unidade     text not null,
  -- Os dias parecidos que entraram e a média deles; a chuva e a data, no que somaram ou tiraram.
  dias        smallint not null,
  media       numeric(16,4) not null,
  chuva       numeric(16,4),
  data        numeric(16,4),
  previsto    numeric(16,4) not null,
  folga       smallint not null,
  gravada_em  timestamptz not null default clock_timestamp(),
  primary key (unidade_id, item_id, dia)
);
alter table preparo_previsao enable row level security;
create index if not exists ix_preparo_previsao_loja on preparo_previsao (unidade_id, dia);
create index if not exists ix_preparo_previsao_item on preparo_previsao (item_id);
create index if not exists ix_preparo_previsao_empresa on preparo_previsao (tenant_id);

create table if not exists preparo_loja (
  unidade_id  uuid primary key references unidade(id) on delete cascade,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  dia         date not null,
  versao      smallint not null,
  marca       text not null,
  conta       jsonb not null,
  feita_em    timestamptz not null,
  constraint ck_preparo_loja_conta check (jsonb_typeof(conta) = 'object')
);
alter table preparo_loja enable row level security;
create index if not exists ix_preparo_loja_empresa on preparo_loja (tenant_id);

comment on table preparo_dia is 'Quanto preparar (mig 653): o que aconteceu num dia da loja (acabou cedo, festa, promoção), para a conta não aprender errado';
comment on table preparo_previsao is 'Quanto preparar (mig 653): a previsão de um item num dia, como foi feita antes da venda; nunca se refaz por cima';

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova").
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as oito linhas têm de vir com `ok = true` =====
select t.nome as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = t.nome and c.relrowsecurity) as ok
  from unnest(array['preparo_ajuste', 'preparo_item', 'preparo_dia', 'preparo_previsao', 'preparo_loja']) as t(nome)
union all
select i.nome, to_regclass(current_schema() || '.' || i.nome) is not null
  from unnest(array['uq_preparo_dia', 'ix_preparo_previsao_loja', 'ix_preparo_item_empresa']) as i(nome);
