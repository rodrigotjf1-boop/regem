-- @cloud-only
-- 664 — AS VAGAS EM ORDEM, a fase CV4 das campanhas e vagas (protótipo `mockups/regem-campanhas-e-vagas.html`): a vaga aberta com os dias e o
-- horário, os horários de entrevista, o convite em que a pessoa escolhe o horário e os ajustes. Só NUVEM: as fichas moram lá, e as quatro tabelas
-- ficam em SO_NUVEM no `backend/edge/sync-daemon.mjs`. Nenhuma tabela que já existe muda. ⚠️ NUVEM antes do merge.
--
-- `vaga_aberta`: o que falta à função aberta da Página de vagas para pôr as fichas em ordem: os dias, a hora de entrar e a de sair, desde quando e o
--   texto da loja. Quem diz se a função está aberta continua sendo a página (`vaga_pagina.funcoes`). Uma linha viva por função e loja; a fechada
--   fica, para dizer quando esteve aberta.
-- `entrevista_convite`: o convite que a gerente ou o presidente mandou a uma pessoa. O link leva um código que só existe com quem o recebeu: aqui
--   fica o hash. Uma pessoa tem um convite vivo por vez. A conversa é da pessoa: apagada a ficha, os convites dela saem junto.
-- `entrevista_horario`: as conversas de meia hora que a loja abriu. O horário é de um convite só, e quem garante é o índice e a gravação condicional,
--   não a tela. Ele não guarda de quem é: quem sabe é o convite.
-- `vaga_ajuste`: os ajustes da empresa (o que pesa mais na ordem, em quantos dias avisar de ficha sem resposta e quando lembrar da entrevista).
--
-- A ORDEM das fichas não é gravada em lugar nenhum: ela é a conta de três respostas, refeita a cada leitura. Nenhuma linha daqui muda a situação de
-- uma ficha.
--
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Os carimbos são
-- clock_timestamp(): dois da mesma transação não empatam (ERR-379).

set local lock_timeout = '5s';

create table if not exists vaga_aberta (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  -- O código da função na Página de vagas.
  funcao           text not null,
  dias             text[] not null,
  entrada          text not null,
  saida            text not null,
  -- O texto que a loja guardou no lugar do pronto.
  texto            text,
  aberta_em        timestamptz not null default clock_timestamp(),
  aberta_por       uuid,
  aberta_por_nome  text,
  fechada_em       timestamptz,
  -- Sobe a cada mudança: o botão leva a versão que estava na tela.
  versao           integer not null default 1,
  mudou_em         timestamptz not null default clock_timestamp(),
  constraint ck_vaga_aberta_dias check (cardinality(dias) between 1 and 7 and dias <@ array['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom']),
  constraint ck_vaga_aberta_horas check (entrada ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and saida ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and entrada <> saida),
  constraint ck_vaga_aberta_texto check (texto is null or char_length(texto) between 1 and 1200)
);
alter table vaga_aberta enable row level security;

create unique index if not exists uq_vaga_aberta_funcao on vaga_aberta (unidade_id, funcao) where fechada_em is null;
create index if not exists ix_vaga_aberta_lista on vaga_aberta (tenant_id, unidade_id, aberta_em);

create table if not exists entrevista_convite (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  candidato_id     uuid not null references candidato(id) on delete cascade,
  vaga_id          uuid references vaga_aberta(id) on delete set null,
  codigo_hash      text not null,
  vence_em         timestamptz not null,
  -- A chave do toque: a repetição da rede não convida duas vezes.
  pedido           uuid not null,
  -- `regem`: saiu pelo número da loja. `a_mao`: a pessoa abriu a conversa pronta no WhatsApp dela.
  saiu_por         text,
  criado_em        timestamptz not null default clock_timestamp(),
  criado_por       uuid,
  criado_por_nome  text,
  -- O que a pessoa convidada fez.
  escolheu_em      timestamptz,
  nao_pode_em      timestamptz,
  -- Trocado por outro, fechado pela loja, ou a pessoa disse que não pode.
  encerrado_em     timestamptz,
  lembrou_vespera  timestamptz,
  lembrou_no_dia   timestamptz,
  -- O lembrete que a loja precisa mandar à mão: a conversa com a pessoa não estava aberta.
  lembrete_a_mao   boolean not null default false,
  constraint ck_entrevista_convite_saiu check (saiu_por is null or saiu_por in ('regem', 'a_mao'))
);
alter table entrevista_convite enable row level security;

create unique index if not exists uq_entrevista_convite_codigo on entrevista_convite (codigo_hash);
create unique index if not exists uq_entrevista_convite_vivo on entrevista_convite (candidato_id) where encerrado_em is null;
create unique index if not exists uq_entrevista_convite_pedido on entrevista_convite (tenant_id, pedido, candidato_id);
create index if not exists ix_entrevista_convite_loja on entrevista_convite (tenant_id, unidade_id, criado_em desc);
create index if not exists ix_entrevista_convite_candidato on entrevista_convite (candidato_id, criado_em desc);
create index if not exists ix_entrevista_convite_vaga on entrevista_convite (vaga_id) where vaga_id is not null;

create table if not exists entrevista_horario (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  inicio           timestamptz not null,
  criado_em        timestamptz not null default clock_timestamp(),
  criado_por       uuid,
  criado_por_nome  text,
  -- De quem é. Nulo: livre.
  convite_id       uuid references entrevista_convite(id) on delete set null,
  tomado_em        timestamptz,
  cancelado_em     timestamptz
);
alter table entrevista_horario enable row level security;

-- A loja não abre a mesma meia hora duas vezes, e um convite não segura dois horários.
create unique index if not exists uq_entrevista_horario_hora on entrevista_horario (unidade_id, inicio) where cancelado_em is null;
create unique index if not exists uq_entrevista_horario_convite on entrevista_horario (convite_id) where convite_id is not null and cancelado_em is null;
create index if not exists ix_entrevista_horario_lista on entrevista_horario (tenant_id, unidade_id, inicio);

create table if not exists vaga_ajuste (
  tenant_id          uuid primary key references empresa(id) on delete cascade,
  peso               text not null default 'iguais',
  dias_sem_resposta  smallint not null default 3,
  lembrete           text not null default 'os_dois',
  versao             integer not null default 1,
  mudou_em           timestamptz not null default clock_timestamp(),
  mudou_por          uuid,
  mudou_por_nome     text,
  constraint ck_vaga_ajuste_peso check (peso in ('iguais', 'experiencia', 'horario')),
  constraint ck_vaga_ajuste_dias check (dias_sem_resposta in (2, 3, 5)),
  constraint ck_vaga_ajuste_lembrete check (lembrete in ('vespera', 'duas_horas', 'os_dois'))
);
alter table vaga_ajuste enable row level security;

-- A separação por empresa (mig 615): as quatro ganham a regra pela função. No servidor da loja ela não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('vaga_aberta', 14), ('entrevista_convite', 18), ('entrevista_horario', 10), ('vaga_ajuste', 8)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 6 from pg_indexes x join minhas m on m.nome = x.tablename where x.schemaname = current_schema() and x.indexname like 'uq\_%')
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as quatro têm a regra dela.
select 'a regra por empresa',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 4 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
