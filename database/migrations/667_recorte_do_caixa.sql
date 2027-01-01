-- @cloud-only
-- 667 — O RECORTE DO BALCÃO E COMO ESTÁ CADA CÂMERA (fase OL3; protótipo `mockups/regem-camera-e-foto.html`, OL-1, OL-5, OL-7 e OL-8). Continua a 654.
-- O caso do caixa já sabe a hora. O Farol, que roda dentro da loja, corta a área daquele caixa naquela hora, apaga a cabeça de todos ali mesmo e manda
-- só o recorte. O vídeo não sai da loja, e a imagem inteira da câmera nunca chega aqui.
--
-- caixa_recorte — UMA LINHA POR LINHA DO CASO: dois toques são um recorte só.
--   `caso_id`, `linha_id`   o caso e a venda, o item ou a sangria de que ele é. Nunca uma pessoa.
--   `em`                    a hora pedida, no relógio do caixa.
--   `tentativa`             muda quando o presidente pede de novo depois de um "não deu": a chave do pedido ao Farol leva o número dela.
--   `no_farol`              o Farol ainda tem a cópia dele: a rotina manda apagar até ele confirmar. Ela morre sozinha lá em 24 horas.
--   `relogio_s`             quantos segundos o gravador está adiantado, pelo que o Farol mediu. Nula: ninguém mediu. Nunca um zero inventado.
--   `conteudo`              o recorte, cifrado com a chave da nuvem: o banco sozinho não o abre. Só sai pela rota do presidente, conferida a cada vez.
--   `no_maximo`             o dia em que ele sai de qualquer jeito, com o caso aberto ou não (90 dias). Antes disso, o prazo é o do ajuste (OL-7).
--
-- camera_leitura — como estava cada câmera da loja na última vez em que o Farol respondeu: com ou sem imagem, desde quando, as quedas e o relógio.
--   Uma linha por loja. Nenhuma imagem, endereço de câmera ou senha.
--
-- caixa_recorte_ajuste — "Guardar o recorte por": 15, 30 ou 60 dias. Uma linha por empresa; sem ela, 30. Fica fora de `camera_foto_ajuste` porque
--   aquela existe também no servidor da loja. A versão que a tela confere continua sendo a de lá: o formulário é um só.
--
-- Aplicar na NUVEM antes do merge. Idempotente; nada apaga objeto.
set local lock_timeout = '5s';

create table if not exists caixa_recorte (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  -- O caso que some leva os recortes dele.
  caso_id         uuid not null references caixa_caso(id) on delete cascade,
  linha_id        uuid not null,
  em              timestamptz not null,
  situacao        text not null default 'pedido' check (situacao in ('pedido', 'pronto', 'sem_recorte')),
  tentativa       smallint not null default 1,
  farol_id        uuid,
  no_farol        boolean not null default false,
  -- Por que não veio, em código.
  motivo          text,
  camera          text check (length(camera) <= 120),
  canal           smallint,
  -- A hora de verdade da imagem que veio.
  instante        timestamptz,
  relogio_s       integer,
  relogio_em      timestamptz,
  conteudo        bytea,
  mime            text check (mime in ('image/jpeg', 'image/png', 'image/webp')),
  bytes           integer,
  largura         integer,
  altura          integer,
  sha256          text,
  pedido_em       timestamptz not null default clock_timestamp(),
  pronto_em       timestamptz,
  -- A última vez que alguém abriu, e quem. Só presidente abre.
  aberto_em       timestamptz,
  aberto_por      uuid,
  no_maximo       date not null,
  criado_em       timestamptz not null default clock_timestamp(),
  updated_at      timestamptz not null default clock_timestamp(),
  constraint ck_caixa_recorte_pronto check ((situacao = 'pronto') = (conteudo is not null)),
  constraint ck_caixa_recorte_arquivo check (conteudo is null or (mime is not null and bytes > 0 and sha256 is not null)),
  constraint ck_caixa_recorte_motivo check ((situacao = 'sem_recorte') = (motivo is not null))
);
alter table caixa_recorte enable row level security;
create unique index if not exists uq_caixa_recorte_linha on caixa_recorte (caso_id, linha_id);
create index if not exists ix_caixa_recorte_empresa on caixa_recorte (tenant_id, caso_id);
create index if not exists ix_caixa_recorte_prazo on caixa_recorte (no_maximo);
-- O que ainda depende do Farol: é tudo o que a rotina de 2 em 2 minutos procura.
create index if not exists ix_caixa_recorte_andando on caixa_recorte (pedido_em) where no_farol or situacao = 'pedido';

create table if not exists camera_leitura (
  unidade_id          uuid primary key references unidade(id) on delete cascade,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  -- Quando o Farol respondeu, e o que ele disse de cada câmera.
  lido_em             timestamptz,
  cameras             jsonb not null default '[]'::jsonb,
  programa_ligado     boolean,
  programa_visto_em   timestamptz,
  manda_recorte       boolean,
  -- A última pergunta que ele não respondeu, em código. A leitura de antes continua, com a hora dela.
  falha               text,
  tentou_em           timestamptz not null default clock_timestamp()
);
alter table camera_leitura enable row level security;
create index if not exists ix_camera_leitura_empresa on camera_leitura (tenant_id);

create table if not exists caixa_recorte_ajuste (
  tenant_id    uuid primary key references empresa(id) on delete cascade,
  guarda_dias  smallint not null default 30 check (guarda_dias in (15, 30, 60)),
  updated_at   timestamptz not null default clock_timestamp()
);
alter table caixa_recorte_ajuste enable row level security;

comment on table caixa_recorte is 'O recorte do balcão na hora de uma linha do caso do caixa, com a cabeça de todos apagada na loja (mig 667); só na nuvem, cifrado, só para o presidente';
comment on table camera_leitura is 'Como estava cada câmera da loja na última resposta do Farol (mig 667); só na nuvem, sem imagem, endereço nem senha';
comment on table caixa_recorte_ajuste is 'Guardar o recorte por 15, 30 ou 60 dias depois do turno; o do caso aberto fica até fechar, no máximo 90 (mig 667); só na nuvem';

-- A separação por empresa dentro do banco (mig 615): a tabela nova recebe a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as quatro linhas têm de vir com `ok = true` =====
select 'as três tabelas' as objeto,
       (select count(*) from information_schema.tables where table_schema = current_schema() and table_name in ('caixa_recorte', 'camera_leitura', 'caixa_recorte_ajuste')) = 3 as ok
union all
select 'os cinco índices',
       (select count(*) from pg_indexes where schemaname = current_schema()
         and indexname in ('uq_caixa_recorte_linha', 'ix_caixa_recorte_empresa', 'ix_caixa_recorte_prazo', 'ix_caixa_recorte_andando', 'ix_camera_leitura_empresa')) = 5
union all
select 'RLS ligada nas três',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relrowsecurity and c.relname in ('caixa_recorte', 'camera_leitura', 'caixa_recorte_ajuste')) = 3
union all
select 'a separação por empresa nas três (quando ela existe neste banco)',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(distinct p.tablename) from pg_policies p where p.schemaname = current_schema() and p.tablename in ('caixa_recorte', 'camera_leitura', 'caixa_recorte_ajuste')) = 3;
