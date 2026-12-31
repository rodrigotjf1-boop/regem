-- @cloud-only
-- 650 — AS CAMPANHAS COM TETO, as fases CV1 a CV3 (protótipo `mockups/regem-campanhas-e-vagas.html`): o teto do mês com tudo dentro, a proposta da
-- semana, o que a lei não deixa mandar e o resultado somado. Só NUVEM: as mensagens de marketing saem de lá, e as seis tabelas ficam em SO_NUVEM
-- no `backend/edge/sync-daemon.mjs`. Das tabelas que já existem, só `campanha_envio` ganha dois índices. ⚠️ NUVEM antes do merge.
--
-- O dinheiro do teto é em DÉCIMOS DE MILÉSIMO DE REAL (`_dm`): uma mensagem de marketing custa R$ 0,3217, e em centavos a conta erraria.
--
-- `campanha_teto`: os ajustes da empresa. `teto_centavos` nulo quer dizer que ninguém escolheu o teto, e então nada muda nas campanhas nem nas
--   automáticas de sempre. De quantos em quantos dias a mesma pessoa recebe oferta continua no ajuste que já existe, o das automáticas.
-- `campanha_teto_mes`: a conta de cada mês, numa linha só. É ela que segura o teto: a instrução que soma a mensagem é a mesma que confere se ela
--   cabe, para a campanha e a automática que chegam juntas nos últimos reais.
--   • `usado_dm`    o que saiu, pelo preço publicado da Meta;
--   • `marcado_dm`  o que as campanhas marcadas ainda vão gastar;
--   • `ajuste_dm`   quanto a Meta informou ALÉM da nossa conta. Nunca é negativo: a mensagem de quem estava com o celular desligado é cobrada depois.
-- `campanha_teto_reserva`: quantas mensagens cada campanha marcada ainda tem guardadas no teto.
-- `campanha_gasto`: o livro, uma linha por mensagem. É ele que impede cobrar duas vezes, devolve o que não saiu e conta as ofertas de cada pessoa no
--   mês. A pessoa entra só pela chave do telefone, que sai quando ela pede para apagar os dados.
-- `campanha_proposta`: a campanha antes de sair. Guarda o motivo em números, a mensagem, quem recebe, a conta de quanto sobra de um pedido e, quando
--   a lei segura o texto, a regra e o trecho. Mandada, aponta a campanha que nasceu dela. A que na hora de sair anunciava um preço que a loja já
--   não cobra não sai, e guarda por quê.
-- `campanha_pin`: o teto de PIN errado. O PIN nunca é gravado.
-- Propaganda de bebida só vai a quem disse ter 18 anos ou mais: essa resposta já mora em `cliente_escolha` (mig 459), e daqui só se lê.
--
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Os carimbos são
-- clock_timestamp(): dois da mesma transação não empatam (ERR-379).

set local lock_timeout = '5s';

create table if not exists campanha_teto (
  tenant_id            uuid primary key references empresa(id) on delete cascade,
  teto_centavos        integer,
  propostas_por_semana smallint not null default 1,
  pct_sem_receber      smallint not null default 10,
  -- Quando o Regem procurou uma proposta pela última vez, e se ele conseguiu. É também a vez da rotina: uma volta por dia em cada empresa.
  olhou_em             timestamptz,
  olhar_falhou         boolean not null default false,
  -- Sobe a cada mudança: o botão leva a versão que estava na tela.
  versao               integer not null default 1,
  mudou_em             timestamptz not null default clock_timestamp(),
  mudou_por            uuid,
  mudou_por_nome       text,
  constraint ck_campanha_teto_valor check (teto_centavos is null or teto_centavos between 1000 and 10000000),
  constraint ck_campanha_teto_propostas check (propostas_por_semana between 1 and 3),
  constraint ck_campanha_teto_pct check (pct_sem_receber in (10, 20))
);
alter table campanha_teto enable row level security;

create table if not exists campanha_teto_mes (
  tenant_id   uuid not null references empresa(id) on delete cascade,
  mes         date not null,
  teto_dm     bigint not null,
  usado_dm    bigint not null default 0,
  marcado_dm  bigint not null default 0,
  ajuste_dm   bigint not null default 0,
  -- Até quando a Meta já informou o gasto deste mês, e quanto ela informou de marketing.
  meta_ate    timestamptz,
  meta_dm     bigint,
  -- Quando o teto do mês chegou pela primeira vez: é o que evita avisar duas vezes.
  chegou_em   timestamptz,
  primary key (tenant_id, mes),
  constraint ck_campanha_teto_mes_dia check (extract(day from mes) = 1),
  constraint ck_campanha_teto_mes_valores check (teto_dm >= 0 and usado_dm >= 0 and marcado_dm >= 0 and ajuste_dm >= 0)
);
alter table campanha_teto_mes enable row level security;

create table if not exists campanha_teto_reserva (
  campanha_id uuid primary key references campanha(id) on delete cascade,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  mes         date not null,
  preco_dm    integer not null,
  faltam      integer not null,
  constraint ck_campanha_teto_reserva check (preco_dm >= 0 and faltam >= 0)
);
alter table campanha_teto_reserva enable row level security;

create index if not exists ix_campanha_teto_reserva_mes on campanha_teto_reserva (tenant_id, mes) where faltam > 0;

create table if not exists campanha_gasto (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references empresa(id) on delete cascade,
  mes            date not null,
  origem         text not null,
  -- A mensagem: a linha de `campanha_envio` ou a de `relacionamento_envio`.
  envio_id       uuid not null,
  campanha_id    uuid references campanha(id) on delete set null,
  -- 'campanha', ou o tipo da automática (cashback, aniversario, volta, inicio_mes).
  tipo           text not null,
  chave_telefone text,
  -- Conta nas 2 ofertas do mês da pessoa.
  oferta         boolean not null,
  -- Como a Meta cobra: 'marketing', 'utilidade', ou 'nada' (a mensagem que sai pelo QR Code). É o que deixa comparar com o gasto que ela informa.
  cobranca       text not null,
  preco_dm       integer not null,
  gasto_em       timestamptz not null default clock_timestamp(),
  -- A mensagem que o WhatsApp recusou, ou a campanha de que se desistiu: o valor volta uma vez só.
  devolvido_em   timestamptz,
  constraint ck_campanha_gasto_origem check (origem in ('campanha', 'automatica')),
  constraint ck_campanha_gasto_cobranca check (cobranca in ('marketing', 'utilidade', 'nada')),
  constraint ck_campanha_gasto_preco check (preco_dm >= 0)
);
alter table campanha_gasto enable row level security;

create unique index if not exists uq_campanha_gasto_envio on campanha_gasto (origem, envio_id);
create index if not exists ix_campanha_gasto_pessoa on campanha_gasto (tenant_id, mes, chave_telefone) where oferta and devolvido_em is null;
create index if not exists ix_campanha_gasto_mes on campanha_gasto (tenant_id, mes, origem, tipo) where devolvido_em is null;
create index if not exists ix_campanha_gasto_campanha on campanha_gasto (campanha_id) where campanha_id is not null;

create table if not exists campanha_proposta (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  -- Nula: todas as lojas.
  unidade_id       uuid references unidade(id) on delete cascade,
  -- O número que se escreve para mandar: "enviar 12".
  numero           integer not null,
  motivo           text not null,
  -- O que ela é, para não propor de novo a mesma ("dia_fraco:<loja>:2"). Nula na que uma pessoa escreveu.
  chave            text,
  situacao         text not null default 'esperando',
  nome             text not null,
  mensagem         text not null,
  sai_em           timestamptz not null,
  produto_id       uuid references produto(id) on delete set null,
  -- O tamanho cujo preço a mensagem diz. Sem referência: apagado o tamanho, a campanha precisa saber que ele existia.
  variacao_id      uuid,
  -- Quem combina: os produtos que a pessoa pediu e em quantos dias.
  publico          jsonb not null,
  -- Os números do "por que agora".
  porque           jsonb not null default '{}',
  -- A conta de um pedido da oferta. Nula quando não se sabe quanto sobra.
  conta            jsonb,
  -- A oferta tem bebida: só vai a quem disse ter 18 anos ou mais.
  so_maiores       boolean not null default false,
  -- O que a lei não deixou neste texto (a regra, o trecho, o motivo e o texto no lugar).
  lei              jsonb,
  criada_em        timestamptz not null default clock_timestamp(),
  -- Nulos quando quem propôs foi o Regem.
  criada_por       uuid,
  criada_por_nome  text,
  -- O gerente pediu ao presidente.
  pedida_em        timestamptz,
  pedida_por       uuid,
  pedida_por_nome  text,
  decidida_em      timestamptz,
  decidida_por     uuid,
  decidida_por_nome text,
  porque_nao       text,
  -- "A hora não é boa" e "Não gostei da ideia": antes deste dia, a mesma chave não volta.
  nao_antes_de     date,
  -- A chave do toque: a repetição da rede não manda duas vezes.
  envio_pedido     uuid,
  campanha_id      uuid references campanha(id) on delete set null,
  -- Por que ela parou na hora de sair: o preço que a mensagem diz deixou de ser o cobrado (de quanto para quanto), ou o prato saiu do cardápio.
  parou            jsonb,
  versao           integer not null default 1,
  constraint ck_campanha_proposta_motivo check (motivo in ('dia_fraco', 'sobra', 'data', 'escrita', 'pedida')),
  constraint ck_campanha_proposta_situacao check (situacao in ('esperando', 'segurada', 'marcada', 'nao_saiu', 'desistida', 'dispensada', 'passou')),
  constraint ck_campanha_proposta_segurada check (situacao <> 'segurada' or lei is not null),
  constraint ck_campanha_proposta_nao_saiu check (situacao <> 'nao_saiu' or parou is not null),
  constraint ck_campanha_proposta_porque_nao check (porque_nao is null or porque_nao in ('nao_gostei', 'hora', 'por_fora'))
);
alter table campanha_proposta enable row level security;

create unique index if not exists uq_campanha_proposta_numero on campanha_proposta (tenant_id, numero);
-- A mesma ideia não espera duas vezes, nem com duas voltas da rotina ao mesmo tempo.
create unique index if not exists uq_campanha_proposta_chave on campanha_proposta (tenant_id, chave) where chave is not null and situacao = 'esperando';
create unique index if not exists uq_campanha_proposta_envio on campanha_proposta (tenant_id, envio_pedido) where envio_pedido is not null;
create unique index if not exists uq_campanha_proposta_campanha on campanha_proposta (campanha_id) where campanha_id is not null;
create index if not exists ix_campanha_proposta_lista on campanha_proposta (tenant_id, criada_em desc);
create index if not exists ix_campanha_proposta_loja on campanha_proposta (unidade_id) where unidade_id is not null;
create index if not exists ix_campanha_proposta_produto on campanha_proposta (produto_id) where produto_id is not null;

create table if not exists campanha_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table campanha_pin enable row level security;

create index if not exists ix_campanha_pin_erros on campanha_pin (erros_em);

-- A lista das campanhas, o resultado e "quem já recebeu oferta" leem os envios por campanha e por dia: até aqui, só os da fila tinham índice.
create index if not exists ix_campanha_envio_campanha on campanha_envio (campanha_id, status);
create index if not exists ix_campanha_envio_enviado on campanha_envio (tenant_id, enviado_em) where status = 'enviado';

-- A separação por empresa (mig 615): as seis ganham a regra pela função. No servidor da loja ela não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('campanha_teto', 10), ('campanha_teto_mes', 9), ('campanha_teto_reserva', 5), ('campanha_gasto', 13), ('campanha_proposta', 32), ('campanha_pin', 5)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 5 from pg_indexes x join minhas m on m.nome = x.tablename where x.schemaname = current_schema() and x.indexname like 'uq\_%')
union all
select 'os índices dos envios',
       (select count(*) = 2 from pg_indexes x where x.schemaname = current_schema() and x.tablename = 'campanha_envio' and x.indexname in ('ix_campanha_envio_campanha', 'ix_campanha_envio_enviado'))
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as seis têm a regra dela.
select 'a regra por empresa',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 6 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
