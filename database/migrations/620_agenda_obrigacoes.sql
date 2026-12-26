-- @cloud-only
-- 620 — A AGENDA DE IMPOSTOS E OBRIGAÇÕES (fase O1, só o servidor; protótipo `mockups/regem-agenda-obrigacoes.html`, decisões AO-1 a AO-16
-- com a recomendada).
--
-- As datas e as regras moram no CÓDIGO (`modules/agenda-obrigacoes/obrigacoes.ts`), com a fonte e o dia em que foi lida. Aqui fica só o que
-- uma pessoa disse ou fez: a linha nasce quando há o que gravar, e a lista é a conta da regra com estas marcas por cima.
--
-- `obrigacao` — uma obrigação de um mês (ou de um ano) da empresa ou de uma loja:
--     o que o contador disse da data (AO-12); o total da folha que ele mandou; a baixa do que não tem guia (o salário e o 13º), com o PIN;
--     o recibo da declaração; e `confirmada_em`, que só a consulta oficial grava (fase O4).
--   `lugar` diz de quem ela é: a loja, `empresa`, ou a raiz do CNPJ quando a conta tem mais de uma empresa.
-- `obrigacao_guia` — cada guia que chegou, como dado lido, nunca como ordem. A mesma guia por dois caminhos é uma linha só (`identidade`).
--     aberta     chegou; se confere com a agenda ou fica segurada sai da conta, na leitura (o motivo muda quando a agenda muda);
--     lancada    virou conta a pagar (`titulo_id`, e `conta_id` com a conferência de quem recebe ligada): a baixa é de lá;
--     descartada saiu, com quem e quando.
--   O Pix copia e cola fica CIFRADO (o banco recusa o texto em claro).
-- `obrigacao_evento` — "O que aconteceu". Só acréscimo.
-- `obrigacao_pergunta` — o que se pergunta uma vez (DeSTDA, parcelamento, consignado, parte variável do 13º) e o regime confirmado: a resposta
--   da loja e a confirmação do contador. O regime guarda para qual regime a confirmação vale.
-- `obrigacao_mes` — o mês mandado ao contador e o mês conferido.
-- `obrigacao_ajuste` — os ajustes da empresa, desde quando a agenda vale (o que venceu antes não é cobrado) e o contato do contador que o
--   presidente confirmou com o PIN (AO-4). O cadastro do contador é o de sempre (`contador`, que sincroniza): NADA novo nele.
--
-- O PIN errado conta na mesma tabela das contas a pagar (`conta_pagar_pin`, mig 613): o teto é por pessoa e por coisa.
-- `titulo_financeiro` e `contador` sincronizam com o servidor da loja: nenhuma coluna nova neles.
--
-- ⚠️ SÓ NUVEM (AO-16): o servidor da loja pula o arquivo inteiro (as seis tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que
-- apague objeto (LIC-171): gatilho por `create or replace trigger`. RLS ligada: só a API lê.
set local lock_timeout = '5s';

create table if not exists obrigacao_ajuste (
  tenant_id                     uuid primary key references empresa(id) on delete cascade,
  -- O dia da loja em que a agenda foi aberta pela primeira vez.
  comecou_em                    date not null,
  -- O dia do mês em que o contador costuma mandar as guias.
  dia_da_guia                   smallint not null default 15,
  mister_pergunta               boolean not null default true,
  conferir_com_contador         boolean not null default true,
  -- Quando avisar, por assunto (quem lê é a fase do Mister). Vazio = o padrão do código.
  avisos                        jsonb not null default '{}'::jsonb,
  -- Quem atende no escritório: não existe no cadastro do contador.
  contador_quem                 text,
  -- O contato como estava quando o presidente confirmou. Mudou por outro caminho = diferença à vista, nunca o certo sozinho.
  contador_id                   uuid,
  contador_whatsapp             text,
  contador_email                text,
  contador_confirmado_em        timestamptz,
  contador_confirmado_por       uuid,
  contador_confirmado_por_nome  text,
  criado_em                     timestamptz not null default clock_timestamp(),
  updated_at                    timestamptz not null default clock_timestamp(),
  constraint ck_obrigacao_ajuste_dia check (dia_da_guia in (10, 15, 18))
);
alter table obrigacao_ajuste enable row level security;

create table if not exists obrigacao (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  -- Nulo = da empresa toda.
  unidade_id            uuid references unidade(id) on delete cascade,
  tipo                  text not null,
  -- O mês a que ela se refere (AAAA-MM), ou o ano (AAAA) nas do ano.
  competencia           text not null,
  lugar                 text not null,
  -- O que o contador disse desta vez: confere, outra_data (com ela), nao_tem.
  contador_disse        text,
  contador_data         date,
  contador_em           timestamptz,
  contador_por          uuid,
  contador_por_nome     text,
  -- O total da folha que o contador mandou: o que a loja paga (o líquido) e a folha bruta, de onde saem o FGTS e o 13º.
  valor_centavos        bigint,
  bruta_centavos        bigint,
  valor_em              timestamptz,
  valor_por             uuid,
  valor_por_nome        text,
  -- A baixa declarada com o PIN, do que não está em Contas a pagar.
  paga_em               date,
  paga_centavos         bigint,
  comprovante_ref       text,
  baixa_em              timestamptz,
  baixa_por             uuid,
  baixa_por_nome        text,
  -- O recibo da declaração que o contador entregou.
  entregue_em           date,
  recibo                text,
  recibo_ref            text,
  recibo_em             timestamptz,
  recibo_por            uuid,
  recibo_por_nome       text,
  -- "Confirmada no governo": só a consulta oficial (fase O4) grava.
  confirmada_em         date,
  -- A pergunta ao contador está saindo pelo WhatsApp da loja, ou acabou de sair: por dois minutos, outro toque não manda de novo.
  perguntando_em        timestamptz,
  criado_em             timestamptz not null default clock_timestamp(),
  updated_at            timestamptz not null default clock_timestamp(),
  constraint ck_obrigacao_competencia check (competencia ~ '^20[0-9]{2}(-(0[1-9]|1[0-2]))?$'),
  -- O lugar é a própria loja da linha; sem loja, a empresa ou a raiz do CNPJ.
  constraint ck_obrigacao_lugar check (
    case when unidade_id is null then lugar = 'empresa' or lugar ~ '^[0-9A-Z]{8}$' else lugar = unidade_id::text end),
  constraint ck_obrigacao_contador check (
    contador_disse is null or (contador_disse in ('confere', 'outra_data', 'nao_tem') and (contador_disse = 'outra_data') = (contador_data is not null))),
  constraint ck_obrigacao_valor check (coalesce(valor_centavos, 1) > 0 and coalesce(bruta_centavos, 1) > 0 and coalesce(paga_centavos, 1) > 0)
);
alter table obrigacao enable row level security;
-- Uma linha por obrigação, por qualquer caminho.
create unique index if not exists uq_obrigacao on obrigacao (tenant_id, tipo, competencia, lugar);

create table if not exists obrigacao_guia (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  obrigacao_id       uuid not null references obrigacao(id) on delete cascade,
  situacao           text not null default 'aberta',
  -- Por onde chegou: digitada, foto, arquivo, email.
  origem             text not null,
  -- O código de barras, o resumo do Pix ou, sem os dois, o que a guia diz.
  identidade         text not null,
  -- O que está escrito nela. Texto de fora: nunca é ordem.
  mes                text,
  documento          text,
  quem_recebe        text,
  vencimento         date,
  valor_centavos     bigint,
  codigo_barras      text,
  linha_digitavel    text,
  pix                text,
  pix_nome           text,
  foto_ref           text,
  -- O valor ou o vencimento que não batia, e o contador confirmou.
  confirmada_em      timestamptz,
  confirmada_por     uuid,
  confirmada_por_nome text,
  mandada_por        uuid,
  mandada_por_nome   text,
  mandada_em         timestamptz not null default clock_timestamp(),
  lancada_por        uuid,
  lancada_por_nome   text,
  lancada_em         timestamptz,
  conta_id           uuid references conta_pagar(id) on delete set null,
  titulo_id          uuid references titulo_financeiro(id) on delete set null,
  saiu_por           uuid,
  saiu_por_nome      text,
  saiu_em            timestamptz,
  saiu_motivo        text,
  criado_em          timestamptz not null default clock_timestamp(),
  updated_at         timestamptz not null default clock_timestamp(),
  constraint ck_obrigacao_guia_situacao check (situacao in ('aberta', 'lancada', 'descartada')),
  constraint ck_obrigacao_guia_origem check (origem in ('digitada', 'foto', 'arquivo', 'email')),
  constraint ck_obrigacao_guia_valor check (valor_centavos is null or valor_centavos > 0),
  constraint ck_obrigacao_guia_pix_cifrado check (pix is null or pix ~ '^v[0-9]+:')
);
alter table obrigacao_guia enable row level security;
-- A mesma guia é uma linha só.
create unique index if not exists uq_obrigacao_guia_identidade on obrigacao_guia (tenant_id, identidade);
create index if not exists ix_obrigacao_guia_obrigacao on obrigacao_guia (obrigacao_id, mandada_em desc);
-- Cada conta a pagar é de uma guia só.
create unique index if not exists uq_obrigacao_guia_titulo on obrigacao_guia (titulo_id) where titulo_id is not null;

create table if not exists obrigacao_evento (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references empresa(id) on delete cascade,
  -- Nula no que é do mês inteiro ou da empresa (o mês mandado, uma pergunta respondida, um ajuste).
  obrigacao_id  uuid references obrigacao(id) on delete cascade,
  guia_id       uuid references obrigacao_guia(id) on delete cascade,
  mes           text,
  acao          text not null,
  quem_id       uuid,
  quem_nome     text,
  perfil        text,
  detalhe       jsonb not null default '{}'::jsonb,
  criado_em     timestamptz not null default clock_timestamp()
);
alter table obrigacao_evento enable row level security;
create index if not exists ix_obrigacao_evento_obrigacao on obrigacao_evento (obrigacao_id, criado_em, id) where obrigacao_id is not null;
-- O último passo da empresa inteira diz aos avisos que a agenda mudou.
create index if not exists ix_obrigacao_evento_empresa on obrigacao_evento (tenant_id, criado_em desc, id);

create table if not exists obrigacao_pergunta (
  tenant_id            uuid not null references empresa(id) on delete cascade,
  -- `empresa`, a raiz do CNPJ ou a loja (a parte variável do 13º é de cada loja).
  lugar                text not null,
  pergunta             text not null,
  -- sim ou nao; no regime, o código do regime confirmado.
  resposta             text not null,
  respondida_por       uuid,
  respondida_por_nome  text,
  respondida_em        timestamptz not null default clock_timestamp(),
  -- O contador confirmou esta resposta. Mudar a resposta tira a confirmação.
  contador_em          timestamptz,
  contador_por         uuid,
  contador_por_nome    text,
  updated_at           timestamptz not null default clock_timestamp(),
  primary key (tenant_id, lugar, pergunta)
);
alter table obrigacao_pergunta enable row level security;

create table if not exists obrigacao_mes (
  tenant_id           uuid not null references empresa(id) on delete cascade,
  mes                 text not null,
  mandada_por         uuid,
  mandada_por_nome    text,
  mandada_em          timestamptz,
  conferida_por       uuid,
  conferida_por_nome  text,
  conferida_em        timestamptz,
  updated_at          timestamptz not null default clock_timestamp(),
  primary key (tenant_id, mes),
  constraint ck_obrigacao_mes check (mes ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$')
);
alter table obrigacao_mes enable row level security;

-- A trilha só cresce: nenhuma linha muda depois de gravada (a empresa apagada leva a trilha junto).
create or replace function obrigacao_so_acrescenta() returns trigger
language plpgsql as $$
begin
  raise exception '%: a trilha não muda depois de gravada', tg_table_name;
end;
$$;

create or replace trigger trg_obrigacao_evento_so_acrescenta
  before update on obrigacao_evento
  for each row execute function obrigacao_so_acrescenta();

do $$
declare
  t text;
begin
  foreach t in array array['obrigacao_ajuste', 'obrigacao', 'obrigacao_guia', 'obrigacao_evento', 'obrigacao_pergunta', 'obrigacao_mes'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '620: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A regra da separação por empresa nas tabelas novas (mig 615). No banco onde a função ainda não existe, não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- Conferência (no mesmo Run): as seis tabelas (com RLS), as colunas, os índices, o gatilho e a regra da separação por empresa.
with minhas(nome) as (
  values ('obrigacao_ajuste'), ('obrigacao'), ('obrigacao_guia'), ('obrigacao_evento'), ('obrigacao_pergunta'), ('obrigacao_mes')
)
select 'tabela' as o_que, c.relname::text as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname in (select nome from minhas) and c.relkind = 'r'
union all
select 'colunas', table_name::text, count(*)::text
  from information_schema.columns
 where table_schema = current_schema() and table_name in (select nome from minhas)
 group by table_name
union all
select 'indice', indexname::text, tablename::text
  from pg_indexes
 where schemaname = current_schema() and tablename in (select nome from minhas)
union all
select 'gatilho', trigger_name::text, event_object_table::text
  from information_schema.triggers
 where trigger_schema = current_schema() and event_object_table in (select nome from minhas)
union all
select 'separação', tablename::text, policyname::text
  from pg_policies
 where schemaname = current_schema() and tablename in (select nome from minhas)
 order by 1, 2;
