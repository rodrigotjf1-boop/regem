-- @cloud-only
-- 655 — A LOJA NOS ASSISTENTES DE IA, E O REGEM NA IA DO DONO, AS FASES VI1 E VI3 (protótipo `mockups/regem-ia-do-dono.html`, VI-1 a VI-14).
--
-- VI1, o que os assistentes encontram da loja (não pede chave):
-- assistente_chegada — quantas pessoas chegaram ao cardápio por um assistente: um número por dia, loja e assistente. NADA de pessoa, pedido,
-- aparelho ou endereço de rede: não existe coluna para isso.
-- assistente_vitrine — a loja que tirou o cardápio dos assistentes (e das buscas). Sem a linha, eles leem, como sempre foi.
-- assistente_pedido — o que o gerente pediu ao presidente: corrigir um item da loja dele, ou ligar a IA dele.
--
-- VI3, a porta para a IA do dono (fechada até `IA_DO_DONO=1`, que vem depois do teste de segurança feito por gente de fora):
-- ia_dono_ajuste — uma linha por empresa. Sem ela, os padrões do desenho: 90 dias, 60 consultas por hora, sem a venda da 99.
-- ia_dono_ligacao — cada IA ligada: qual, de quem, o que vê e até quando. `marca`: a impressão SHA-256 do endereço dela, que só aparece na
-- criação. `usos`: as consultas da última hora — a vaga se reserva na mesma instrução que confere o limite. A desligada não volta: o gatilho recusa.
-- ia_dono_codigo — o código da autorização: uma vez só, por poucos minutos, com a prova de quem pediu (`desafio`, PKCE).
-- ia_dono_token — o acesso e a renovação, em par, só a impressão deles. `familia` junta os que nasceram do mesmo código.
-- ia_dono_consulta — "O que ela leu": o que o Regem buscou e o que saiu, e a recusada com o motivo de lista fechada. O texto que a IA mandou
-- nunca é gravado. Guardado por 90 dias.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que apague objeto
-- (LIC-171). RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). `criado_em` = clock_timestamp() (ERR-379). O "hoje" vem
-- sempre do serviço, no fuso da operação.
set local lock_timeout = '5s';

create table if not exists assistente_chegada (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  -- Nula: o cardápio que é da empresa inteira.
  unidade_id       uuid references unidade(id) on delete cascade,
  dia              date not null,
  assistente       text not null check (assistente ~ '^[a-z]{3,20}$'),
  visitas          integer not null default 1 check (visitas > 0)
);
alter table assistente_chegada enable row level security;
create unique index if not exists uq_assistente_chegada on assistente_chegada (tenant_id, unidade_id, dia, assistente) nulls not distinct;

create table if not exists assistente_vitrine (
  cardapio_id      uuid primary key references cardapio_config(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  leem             boolean not null default true,
  mudado_por       uuid,
  mudado_em        timestamptz not null default clock_timestamp()
);
alter table assistente_vitrine enable row level security;
create index if not exists ix_assistente_vitrine_empresa on assistente_vitrine (tenant_id);

create table if not exists assistente_pedido (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  tipo             text not null check (tipo in ('item', 'ligacao')),
  unidade_id       uuid not null references unidade(id) on delete cascade,
  pedido_por       uuid not null,
  -- 'item': qual item do cartão. 'ligacao': qual IA.
  alvo             text not null check (alvo ~ '^[a-z]{3,20}$'),
  situacao         text not null default 'aberto' check (situacao in ('aberto', 'feito', 'agora_nao')),
  criado_em        timestamptz not null default clock_timestamp(),
  respondido_em    timestamptz,
  respondido_por   uuid,
  constraint ck_assistente_pedido_resposta check ((situacao = 'aberto') = (respondido_em is null))
);
alter table assistente_pedido enable row level security;
create unique index if not exists uq_assistente_pedido_aberto on assistente_pedido (tenant_id, tipo, unidade_id, pedido_por, alvo) where situacao = 'aberto';
create index if not exists ix_assistente_pedido_empresa on assistente_pedido (tenant_id, criado_em);

create table if not exists ia_dono_ajuste (
  tenant_id        uuid primary key references empresa(id) on delete cascade,
  vale_dias        smallint not null default 90 check (vale_dias in (30, 90, 180)),
  limite_hora      smallint not null default 60 check (limite_hora in (30, 60, 120)),
  venda_99         boolean not null default false,
  versao           integer not null default 1,
  mudado_por       uuid,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp()
);
alter table ia_dono_ajuste enable row level security;

create table if not exists ia_dono_ligacao (
  -- O id nasce na tela: a mesma tentativa é uma ligação só (V149).
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  ia               text not null check (ia in ('claude', 'chatgpt')),
  -- De quem é: só esta pessoa entra por ela.
  colaborador_id   uuid not null references colaborador(id) on delete cascade,
  -- Nula: todas as lojas (a do presidente).
  unidade_id       uuid references unidade(id) on delete cascade,
  assuntos         text[] not null check (cardinality(assuntos) between 1 and 4 and assuntos <@ array['vendas', 'pedidos', 'estoque', 'contas']::text[]),
  marca            text not null check (marca ~ '^[0-9a-f]{64}$'),
  desde            date not null,
  ate              date not null,
  vale_dias        smallint not null check (vale_dias in (30, 90, 180)),
  ligada_por       uuid not null,
  ligada_em        timestamptz not null default clock_timestamp(),
  entrou_em        timestamptz,
  ultima_em        timestamptz,
  usos             timestamptz[] not null default '{}',
  parou_em         timestamptz,
  parou_por        text check (parou_por in ('limite', 'codigo')),
  parou_com        smallint,
  parou_limite     smallint,
  desligada_em     timestamptz,
  desligada_por    uuid,
  desligada_porque text check (desligada_porque in ('pessoa', 'acesso')),
  versao           integer not null default 1,
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_ia_dono_ligacao_prazo check (ate >= desde),
  constraint ck_ia_dono_ligacao_parou check ((parou_em is null) = (parou_por is null)),
  constraint ck_ia_dono_ligacao_desligada check ((desligada_em is null) = (desligada_porque is null))
);
alter table ia_dono_ligacao enable row level security;
create unique index if not exists uq_ia_dono_ligacao_marca on ia_dono_ligacao (marca);
create index if not exists ix_ia_dono_ligacao_empresa on ia_dono_ligacao (tenant_id, desde);
create index if not exists ix_ia_dono_ligacao_pessoa on ia_dono_ligacao (colaborador_id) where desligada_em is null;

-- De quem é, qual loja, qual IA e o endereço não mudam: para isso existe outra ligação, com o PIN. E a desligada não volta.
create or replace function ia_dono_ligacao_guarda() returns trigger language plpgsql as $$
begin
  if (new.id, new.tenant_id, new.ia, new.colaborador_id, new.unidade_id, new.marca, new.desde)
     is distinct from (old.id, old.tenant_id, old.ia, old.colaborador_id, old.unidade_id, old.marca, old.desde) then
    raise exception 'a ligação da IA não muda de dono, de loja nem de endereço: ligue outra' using errcode = 'check_violation';
  end if;
  if old.desligada_em is not null and new.desligada_em is distinct from old.desligada_em then
    raise exception 'a ligação desligada não volta: ligue outra' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create or replace trigger trg_ia_dono_ligacao_guarda before update on ia_dono_ligacao
  for each row execute function ia_dono_ligacao_guarda();

create table if not exists ia_dono_codigo (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  ligacao_id       uuid not null references ia_dono_ligacao(id) on delete cascade,
  marca            text not null check (marca ~ '^[0-9a-f]{64}$'),
  -- O desafio do PKCE (S256) e o endereço de volta com que ele foi pedido: a troca compara os dois inteiros.
  desafio          text not null check (desafio ~ '^[A-Za-z0-9_-]{43}$'),
  volta            text not null check (length(volta) between 10 and 300),
  vence_em         timestamptz not null,
  usado_em         timestamptz,
  criado_em        timestamptz not null default clock_timestamp()
);
alter table ia_dono_codigo enable row level security;
create unique index if not exists uq_ia_dono_codigo_marca on ia_dono_codigo (marca);
create index if not exists ix_ia_dono_codigo_ligacao on ia_dono_codigo (ligacao_id);
create index if not exists ix_ia_dono_codigo_empresa on ia_dono_codigo (tenant_id);

create table if not exists ia_dono_token (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  ligacao_id       uuid not null references ia_dono_ligacao(id) on delete cascade,
  familia          uuid not null,
  marca            text not null check (marca ~ '^[0-9a-f]{64}$'),
  vence_em         timestamptz not null,
  marca_renova     text not null check (marca_renova ~ '^[0-9a-f]{64}$'),
  renova_ate       timestamptz not null,
  -- A renovação vale uma vez: usada, nasce outro par na mesma família.
  trocado_em       timestamptz,
  encerrado_em     timestamptz,
  criado_em        timestamptz not null default clock_timestamp()
);
alter table ia_dono_token enable row level security;
create unique index if not exists uq_ia_dono_token_marca on ia_dono_token (marca);
create unique index if not exists uq_ia_dono_token_renova on ia_dono_token (marca_renova);
create index if not exists ix_ia_dono_token_ligacao on ia_dono_token (ligacao_id);
create index if not exists ix_ia_dono_token_familia on ia_dono_token (familia);
create index if not exists ix_ia_dono_token_empresa on ia_dono_token (tenant_id);

create table if not exists ia_dono_consulta (
  id               uuid primary key default gen_random_uuid(),
  ordem            bigint generated always as identity,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  ligacao_id       uuid not null references ia_dono_ligacao(id) on delete cascade,
  em               timestamptz not null default clock_timestamp(),
  assunto          text not null check (assunto in ('vendas', 'pedidos', 'estoque', 'contas', 'outro')),
  -- Escrito pelo Regem com o que ele buscou, nunca com o texto que a IA mandou.
  titulo           text not null check (length(titulo) between 3 and 200),
  desfecho         text not null default 'lendo' check (desfecho in ('lendo', 'ok', 'parte', 'nao', 'parada', 'falhou')),
  motivo           text check (motivo in ('cliente', 'mudar', 'loja', 'texto', 'assunto', 'nao_existe', 'pedido', 'periodo', 'acesso')),
  -- As linhas que foram para a IA: [["Balcão", "R$ 1.390,00"], …].
  saiu             jsonb not null default '[]'::jsonb check (jsonb_typeof(saiu) = 'array'),
  linhas           integer not null default 0 check (linhas >= 0),
  fora             text[] not null default '{}',
  -- Na parada: quantas consultas em uma hora, e o limite da vez.
  quantas          smallint,
  limite           smallint,
  constraint ck_ia_dono_consulta_motivo check ((desfecho = 'nao') = (motivo is not null))
);
alter table ia_dono_consulta enable row level security;
create index if not exists ix_ia_dono_consulta_empresa on ia_dono_consulta (tenant_id, em desc, ordem desc);
create index if not exists ix_ia_dono_consulta_ligacao on ia_dono_consulta (ligacao_id, em desc);
create index if not exists ix_ia_dono_consulta_em on ia_dono_consulta (em);

comment on table assistente_chegada is 'Assistentes de IA (mig 655): quantos chegaram ao cardápio por um assistente, por dia e loja. Nada de pessoa nem de pedido';
comment on table assistente_vitrine is 'Assistentes de IA (mig 655): o cardápio que a loja tirou dos assistentes e das buscas. Sem a linha, eles leem';
comment on table assistente_pedido is 'Assistentes de IA e a IA do dono (mig 655): o que o gerente pediu ao presidente';
comment on table ia_dono_ajuste is 'O Regem na IA do dono (mig 655): o prazo, o limite por hora e a venda da 99, por empresa';
comment on table ia_dono_ligacao is 'O Regem na IA do dono (mig 655): cada IA ligada, de quem é, o que vê e até quando. Só leitura';
comment on table ia_dono_codigo is 'O Regem na IA do dono (mig 655): o código da autorização, só a impressão, uma vez só';
comment on table ia_dono_token is 'O Regem na IA do dono (mig 655): o acesso e a renovação, só a impressão';
comment on table ia_dono_consulta is 'O Regem na IA do dono (mig 655): cada consulta, o que saiu e o que ficou de fora. 90 dias';

-- A separação por empresa dentro do banco (mig 615): as tabelas novas recebem a regra. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (values ('assistente_chegada', 6), ('assistente_vitrine', 5), ('assistente_pedido', 10), ('ia_dono_ajuste', 8), ('ia_dono_ligacao', 24),
  ('ia_dono_codigo', 9), ('ia_dono_token', 11), ('ia_dono_consulta', 14))
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'cada endereço de ligação é um só', to_regclass('uq_ia_dono_ligacao_marca') is not null
union all
select 'a ligação desligada não volta',
       exists (select 1 from pg_trigger t where t.tgrelid = to_regclass('ia_dono_ligacao') and t.tgname = 'trg_ia_dono_ligacao_guarda' and t.tgenabled <> 'D')
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as oito tabelas têm a regra dela.
select 'a regra por empresa nas oito tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 8 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
