-- @cloud-only
-- 651 — O QUE O MISTER PODE FAZER SEM PERGUNTAR, AS FASES SQ1 E SQ2 (protótipo `mockups/regem-mister-autorizacoes.html`, SQ-1 a SQ-13): o
-- presidente assina com o PIN de aprovação uma frase ("Sempre que [fato], o Mister pode [ação]. Até N por dia. Vale até tal dia, na Loja X"),
-- e a proposta que ele aprovaria com um toque passa a ser aprovada por ela, pela mesma porta.
--
-- mister_autorizacao — a frase assinada. O QUE FOI ASSINADO NÃO MUDA: o gatilho recusa. Mudar o limite, renovar ou fazer valer de novo é
-- OUTRA linha, com o PIN outra vez, e a de antes fecha com o motivo. `raiz_id` junta as da mesma história: o limite do dia conta os usos de
-- todas (trocar a frase no meio do dia não dá mais vezes). `lojas`: as que existiam na assinatura; loja nova não entra sozinha. `marca`: a
-- impressão da frase que a tela mostrou. `porta`: a versão da ação no código; mudou o que ela faz, esta para de valer. O valor em centavos
-- fica para as que mexem com dinheiro (fase SQ4): nenhuma de hoje usa.
--
-- mister_autorizacao_fora — a loja em que alguém parou uma autorização que vale em mais de uma. As outras lojas seguem.
--
-- mister_autorizacao_uso — cada vez que ela foi usada: o fato, a hora, a loja, a proposta e o que deu. O MESMO FATO É USADO UMA VEZ SÓ
-- (índice único), seja qual for a autorização. O fato é sempre do registro do Regem, lido pela rotina: `fato` é a chave dele, nunca um texto
-- que alguém mandou.
--
-- mister_autorizacao_oferta — o que o Mister ofereceu e o que o gerente pediu, com a resposta do presidente.
--
-- mister_autorizacao_ajuste — uma linha por empresa. Sem ela, os padrões do desenho.
--
-- atendente_cancela_dia — SQ-12: os pedidos que o atendente cancelou em cada loja e dia, com o limite escolhido. O lugar é guardado na mesma
-- instrução que confere. `robo_config.cancela_por_dia` nulo (o padrão) = sem limite, como hoje.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que apague objeto
-- (LIC-171). RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). `criado_em` = clock_timestamp() (ERR-379). O "hoje" vem
-- sempre do serviço, no fuso da loja.
set local lock_timeout = '5s';

alter table if exists robo_config
  add column if not exists cancela_por_dia smallint check (cancela_por_dia in (3, 5, 10));

create table if not exists mister_autorizacao (
  -- O id nasce na tela: a mesma tentativa é uma linha só (V149).
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  raiz_id          uuid not null,
  tipo             text not null check (tipo ~ '^[a-z_]{3,30}$'),
  lojas            uuid[] not null check (cardinality(lojas) between 1 and 500),
  limite           smallint not null check (limite between 1 and 100),
  por              text not null check (por in ('dia', 'mes')),
  valor_centavos   bigint check (valor_centavos > 0),
  dias             smallint not null check (dias in (30, 60, 90)),
  de               date not null,
  ate              date not null,
  frase            text not null check (length(frase) between 20 and 600),
  fica             text not null check (length(fica) between 5 and 200),
  marca            text not null check (marca ~ '^[0-9a-f]{64}$'),
  porta            smallint not null check (porta > 0),
  assinada_por     uuid not null,
  assinada_em      timestamptz not null default clock_timestamp(),
  fim              text check (fim in ('parou', 'mudou', 'renovou', 'falhas', 'nao_era', 'acesso', 'ligacao', 'porta')),
  fim_em           timestamptz,
  fim_por          uuid,
  fim_motivo       text check (length(fim_motivo) <= 300),
  versao           integer not null default 1,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp(),
  -- No máximo 90 dias, e sempre os que a frase diz.
  constraint ck_mister_autorizacao_prazo check (ate = de + dias),
  constraint ck_mister_autorizacao_fim check ((fim is null) = (fim_em is null))
);
alter table mister_autorizacao enable row level security;
create index if not exists ix_mister_autorizacao_viva on mister_autorizacao (tenant_id, tipo) where fim is null;
create index if not exists ix_mister_autorizacao_empresa on mister_autorizacao (tenant_id, criado_em);
create index if not exists ix_mister_autorizacao_raiz on mister_autorizacao (tenant_id, raiz_id);

-- O que foi assinado não muda, e a que acabou não volta: para isso existe outra linha, com o PIN de novo.
create or replace function mister_autorizacao_assinada() returns trigger language plpgsql as $$
begin
  if (new.id, new.tenant_id, new.raiz_id, new.tipo, new.lojas, new.limite, new.por, new.valor_centavos, new.dias, new.de, new.ate, new.frase, new.fica, new.marca, new.porta,
      new.assinada_por, new.assinada_em)
     is distinct from
     (old.id, old.tenant_id, old.raiz_id, old.tipo, old.lojas, old.limite, old.por, old.valor_centavos, old.dias, old.de, old.ate, old.frase, old.fica, old.marca, old.porta,
      old.assinada_por, old.assinada_em) then
    raise exception 'a frase assinada de uma autorização não muda: assine outra' using errcode = 'check_violation';
  end if;
  if old.fim is not null and (new.fim, new.fim_em) is distinct from (old.fim, old.fim_em) then
    raise exception 'a autorização que acabou não volta: assine outra' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create or replace trigger trg_mister_autorizacao_assinada before update on mister_autorizacao
  for each row execute function mister_autorizacao_assinada();

create table if not exists mister_autorizacao_fora (
  autorizacao_id   uuid not null references mister_autorizacao(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  saiu_por         uuid not null,
  motivo           text check (length(motivo) <= 300),
  saiu_em          timestamptz not null default clock_timestamp(),
  primary key (autorizacao_id, unidade_id)
);
alter table mister_autorizacao_fora enable row level security;
create index if not exists ix_mister_autorizacao_fora_empresa on mister_autorizacao_fora (tenant_id);

create table if not exists mister_autorizacao_uso (
  id               uuid primary key default gen_random_uuid(),
  ordem            bigint generated always as identity,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  autorizacao_id   uuid not null references mister_autorizacao(id) on delete cascade,
  raiz_id          uuid not null,
  tipo             text not null,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  fato             text not null check (length(fato) between 5 and 200),
  fato_em          timestamptz not null,
  dia              date not null,
  -- O nome do que foi mexido (o produto, a impressora, "Pedido 64") e os ids dele.
  o_que            text not null check (length(o_que) between 1 and 160),
  dados            jsonb not null default '{}'::jsonb check (jsonb_typeof(dados) = 'object'),
  situacao         text not null default 'reservado'
                   check (situacao in ('reservado', 'saindo', 'feito', 'falhou', 'sem_resposta', 'nao_saiu', 'nao_desta_vez')),
  resultado        text check (length(resultado) <= 300),
  proposta_id      uuid,
  pedido_plano_id  uuid,
  saiu_em          timestamptz,
  fechado_em       timestamptz,
  nao_era          text check (nao_era in ('estoque_errado', 'nao_queria', 'outro')),
  nao_era_em       timestamptz,
  nao_era_por      uuid,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_mister_autorizacao_uso_nao_era check ((nao_era is null) = (nao_era_em is null))
);
alter table mister_autorizacao_uso enable row level security;
-- Cada fato usa a autorização uma vez só, também quando duas rotinas o leem no mesmo instante.
create unique index if not exists uq_mister_autorizacao_uso_fato on mister_autorizacao_uso (tenant_id, tipo, fato);
create index if not exists ix_mister_autorizacao_uso_raiz on mister_autorizacao_uso (tenant_id, raiz_id, dia);
create index if not exists ix_mister_autorizacao_uso_aberto on mister_autorizacao_uso (criado_em) where situacao in ('reservado', 'saindo', 'sem_resposta');
create index if not exists ix_mister_autorizacao_uso_proposta on mister_autorizacao_uso (proposta_id) where proposta_id is not null;

create table if not exists mister_autorizacao_oferta (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  tipo             text not null check (tipo ~ '^[a-z_]{3,30}$'),
  unidade_id       uuid references unidade(id) on delete cascade,
  -- 'mister': ele viu a pessoa aprovar sempre a mesma coisa. 'gerente': o gerente pediu para a loja dele.
  de               text not null check (de in ('mister', 'gerente')),
  pedida_por       uuid,
  porque           text check (length(porque) <= 300),
  situacao         text not null default 'aberta' check (situacao in ('aberta', 'agora_nao', 'nunca', 'assinada')),
  volta_em         date,
  criado_em        timestamptz not null default clock_timestamp(),
  respondida_em    timestamptz,
  respondida_por   uuid,
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_mister_autorizacao_oferta_gerente check (de <> 'gerente' or (pedida_por is not null and unidade_id is not null)),
  constraint ck_mister_autorizacao_oferta_volta check ((situacao = 'agora_nao') = (volta_em is not null)),
  constraint ck_mister_autorizacao_oferta_resposta check ((situacao = 'aberta') = (respondida_em is null))
);
alter table mister_autorizacao_oferta enable row level security;
create unique index if not exists uq_mister_autorizacao_oferta_aberta on mister_autorizacao_oferta (tenant_id, tipo, de, unidade_id) nulls not distinct where situacao = 'aberta';
create index if not exists ix_mister_autorizacao_oferta_empresa on mister_autorizacao_oferta (tenant_id, criado_em);

create table if not exists mister_autorizacao_ajuste (
  tenant_id        uuid primary key references empresa(id) on delete cascade,
  oferecer         boolean not null default true,
  oferecer_vezes   smallint not null default 6 check (oferecer_vezes in (5, 6, 10)),
  -- "Se eu disser agora não": em quantos dias oferecer de novo; 0 = não oferecer mais.
  agora_nao        smallint not null default 30 check (agora_nao in (0, 30, 90)),
  avisar_antes     smallint not null default 1 check (avisar_antes in (1, 2)),
  contar           text not null default 'resumo' check (contar in ('resumo', 'hora', 'os_dois')),
  gerente_para     boolean not null default true,
  dias_nova        smallint not null default 90 check (dias_nova in (30, 60, 90)),
  versao           integer not null default 1,
  mudado_por       uuid,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp()
);
alter table mister_autorizacao_ajuste enable row level security;

create table if not exists atendente_cancela_dia (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  -- Nula: o pedido que não é de nenhuma loja.
  unidade_id       uuid references unidade(id) on delete cascade,
  dia              date not null,
  -- Os pedidos deste dia que já ocupam lugar: o mesmo pedido, tentado de novo, é um só.
  pedidos          uuid[] not null default '{}',
  updated_at       timestamptz not null default clock_timestamp()
);
alter table atendente_cancela_dia enable row level security;
create unique index if not exists uq_atendente_cancela_dia on atendente_cancela_dia (tenant_id, unidade_id, dia) nulls not distinct;

-- "O que já sai sozinho" conta no mês os avisos do pedido que o cliente recebeu. O registro deles (mig 305) só se achava por pedido ou pela data.
create index if not exists ix_pedido_envio_da_empresa on pedido_envio (tenant_id, criado_em) where resultado = 'enviado';

comment on table mister_autorizacao is 'O que o Mister pode fazer sem perguntar (mig 651): a frase que o presidente assinou com o PIN. O que foi assinado não muda';
comment on table mister_autorizacao_fora is 'Autorizações do Mister (mig 651): a loja em que alguém parou uma que vale em mais de uma';
comment on table mister_autorizacao_uso is 'Autorizações do Mister (mig 651): cada uso, com o fato do registro do Regem. Cada fato é usado uma vez só';
comment on table mister_autorizacao_oferta is 'Autorizações do Mister (mig 651): o que ele ofereceu e o que o gerente pediu, com a resposta do presidente';
comment on table mister_autorizacao_ajuste is 'Autorizações do Mister (mig 651): os ajustes da empresa';
comment on table atendente_cancela_dia is 'O limite de cancelamentos do atendente (mig 651): os pedidos que já ocupam lugar no dia, por loja';
comment on column robo_config.cancela_por_dia is 'Quantos pedidos o atendente cancela sozinho por dia em cada loja (mig 651). Nulo: sem limite, como sempre foi';

-- A separação por empresa dentro do banco (mig 615): as tabelas novas recebem a regra. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (values ('mister_autorizacao', 24), ('mister_autorizacao_fora', 6), ('mister_autorizacao_uso', 23), ('mister_autorizacao_oferta', 13),
  ('mister_autorizacao_ajuste', 12), ('atendente_cancela_dia', 6))
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'o mesmo fato é usado uma vez só', to_regclass('uq_mister_autorizacao_uso_fato') is not null
union all
select 'o que foi assinado não muda',
       exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('mister_autorizacao') and t.tgname = 'trg_mister_autorizacao_assinada' and t.tgenabled <> 'D')
union all
select 'o limite de cancelamentos nasce sem limite',
       exists (select 1 from information_schema.columns where table_schema = current_schema() and table_name = 'robo_config' and column_name = 'cancela_por_dia'
                and is_nullable = 'YES' and column_default is null)
union all
select 'os avisos do pedido se acham pela empresa', to_regclass('ix_pedido_envio_da_empresa') is not null
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as seis tabelas têm a regra dela.
select 'a regra por empresa nas seis tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 6 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
