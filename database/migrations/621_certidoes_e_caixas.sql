-- @cloud-only
-- 621 — CERTIDÕES E CAIXAS DO GOVERNO (fase G1, só o servidor; protótipo `mockups/regem-certidoes-e-caixas.html`, CG-1 a CG-16 na
-- opção recomendada, menos a CG-7 — a quarta peça da AG8 do plano do ecossistema de agentes). O Regem guarda as certidões da empresa
-- com a validade e o último dia seguro, lembra de olhar as caixas do governo SEM NUNCA abrir mensagem, procura o nome da empresa no
-- Diário da Justiça e guarda o contato do advogado. A 613, a 617, a 619 e a 620 são de outras frentes.
--
-- certidao — uma linha por certidão da empresa (federal, trabalhista e FGTS: `unidade_id` nula) ou da loja (estado e cidade). O `id`
-- sai da chave de negócio (empresa + tipo + loja), então a certidão que a empresa DEVE ter aparece na tela antes de existir a linha.
-- Por que não é um papel de `vencimento_papel` (mig 602): lá a loja é obrigatória e a federal vale para a empresa toda; a pendência e
-- o "só quando pedirem" não existem na regra de lá; e quem lê aquela tabela dispara o aviso obrigatório, que a CG-7 deixou de fora.
-- `modo` nulo = o dos ajustes (CG-4); a federal e a trabalhista ficam sempre em dia. `liberada_em` = o presidente liberou ao gerente
-- (CG-12). `andamento_*` = "estou tirando", com até quando. A situação é calculada na leitura (`certidoes.regras.ts`).
--
-- certidao_documento — cada PDF guardado, com a emissão e a validade ESCRITAS nele. A de agora é a de emissão mais nova. `resultado` é o que
-- ela diz (a "positiva com efeito de negativa" vale como a negativa); a positiva não entra: não prova que está em dia.
--
-- certidao_pendencia — "não saiu": o dia e o motivo que a PESSOA escreveu. Enquanto houver uma aberta, a certidão está com pendência; a
-- do FGTS segura a da empresa toda, e `unidade_id` diz qual loja segurou. `chave` é a da tentativa da tela (V149).
--
-- certidao_dependencia — quem depende de certidões e até quando (o pedido de crédito no banco). `certidoes` são os ids da `certidao`.
--
-- governo_caixa_olhada — cada vez que alguém disse "Já olhei" (só acréscimo): quem olhou, o que achou e o prazo que a mensagem dá. O
-- Regem não lê, não abre e não responde mensagem nenhuma: não existe coluna para o texto dela.
--
-- governo_bc_item — a lista de contas e dívidas do relatório do Banco Central (CG-11): banco, tipo e desde quando. Não há lugar para
-- saldo nem valor, de propósito.
--
-- governo_ajuste — um por empresa; sem a linha, valem os de fábrica (os `default` daqui). Os nomes que se procuram no Diário são o
-- TEXTO que o presidente confirmou, não o do cadastro: mudou o cadastro, a busca não muda sozinha.
--
-- advogado — o contato do advogado, um por empresa (o do contador continua em `contador`, mig 135). Só muda com o PIN (CG-10).
--
-- diario_publicacao — o que a busca achou no Diário, uma vez só por empresa (`fonte_id`, o número da publicação na fonte). `trecho` é um
-- pedaço em volta do nome; o texto inteiro fica no Diário. `herdada` = já se sabia do processo, e a pessoa não foi perguntada de novo.
--
-- diario_leitura — até onde cada nome já foi lido (`nomes`), quando a próxima leitura sai e por que a última não terminou. "Não li"
-- nunca vira "nada achado": a tela sabe das duas coisas daqui (V104).
--
-- governo_tarefa — o que ficou para alguém fazer (uma publicação que é da empresa, uma mensagem com prazo). Não entra em `tarefa_def`:
-- lá a tarefa é de uma loja, desce para o servidor dela e aparece para a equipe; isto é do presidente (CG-12).
--
-- governo_evento — "O que aconteceu", só acréscimo. governo_pin — o teto de PIN errado (o PIN nunca é gravado).
--
-- ⚠️ SÓ NUVEM (CG-15): o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que
-- apague objeto (LIC-171): gatilho por `create or replace trigger`. RLS ligada: só a API lê, e o arquivo termina com o bloco da
-- separação por empresa dentro do banco (`docs/rls-multitenant.md`). Cada `alter` logo depois do `create` da tabela, antes dos índices
-- (a trava mais forte primeiro — ERR-539). `criado_em` = clock_timestamp(): dois da mesma transação não empatam (ERR-379).
set local lock_timeout = '5s';

create table if not exists certidao (
  id                  uuid primary key,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid references unidade(id) on delete cascade,
  tipo                text not null check (tipo in ('federal', 'trabalhista', 'fgts', 'estado', 'cidade')),
  modo                text check (modo in ('sempre', 'pedir')),
  precisa             boolean not null default true,
  liberada_em         timestamptz,
  liberada_por_nome   text,
  andamento_desde     date,
  andamento_ate       date,
  andamento_por_nome  text,
  versao              integer not null default 0,
  criado_em           timestamptz not null default clock_timestamp(),
  atualizado_em       timestamptz not null default clock_timestamp(),
  constraint ck_certidao_loja check ((unidade_id is null) = (tipo in ('federal', 'trabalhista', 'fgts'))),
  constraint ck_certidao_modo check (modo is null or tipo not in ('federal', 'trabalhista')),
  constraint ck_certidao_andamento check ((andamento_desde is null) = (andamento_ate is null))
);
alter table certidao enable row level security;

-- Uma certidão de cada tipo por empresa (ou por loja).
create unique index if not exists uq_certidao on certidao (tenant_id, tipo, (coalesce(unidade_id, '00000000-0000-0000-0000-000000000000'::uuid)));

create table if not exists certidao_documento (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  certidao_id     uuid not null references certidao(id) on delete cascade,
  chave           uuid not null,
  emitida_em      date not null,
  vale_ate        date not null,
  numero          text check (length(numero) between 1 and 80),
  resultado       text check (resultado in ('negativa', 'efeito_negativa')),
  cnpj_conferido  boolean not null default false,
  arquivo         bytea not null,
  arquivo_nome    text not null,
  arquivo_mime    text not null check (arquivo_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  arquivo_sha256  text not null,
  por_id          uuid,
  por_nome        text,
  criado_em       timestamptz not null default clock_timestamp(),
  constraint ck_certidao_documento_datas check (vale_ate >= emitida_em),
  constraint ck_certidao_documento_arquivo check (octet_length(arquivo) between 1 and 10485760)
);
alter table certidao_documento enable row level security;

-- A mesma tentativa e o mesmo arquivo entram uma vez só (V24, V149).
create unique index if not exists uq_certidao_documento_chave on certidao_documento (tenant_id, chave);
create unique index if not exists uq_certidao_documento_arquivo on certidao_documento (certidao_id, arquivo_sha256);
-- A de agora (a de emissão mais nova) e as anteriores.
create index if not exists ix_certidao_documento_emissao on certidao_documento (tenant_id, certidao_id, emitida_em desc, criado_em desc, id);

create table if not exists certidao_pendencia (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  certidao_id         uuid not null references certidao(id) on delete cascade,
  unidade_id          uuid references unidade(id) on delete set null,
  chave               uuid not null,
  dia                 date not null,
  motivo              text not null check (length(motivo) between 3 and 500),
  por_id              uuid,
  por_nome            text,
  criado_em           timestamptz not null default clock_timestamp(),
  resolvida_em        timestamptz,
  resolvida_como      text check (resolvida_como in ('saiu', 'resolvida')),
  resolvida_por_nome  text,
  constraint ck_certidao_pendencia_resolvida check ((resolvida_em is null) = (resolvida_como is null))
);
alter table certidao_pendencia enable row level security;

create unique index if not exists uq_certidao_pendencia_chave on certidao_pendencia (tenant_id, chave);
create index if not exists ix_certidao_pendencia_aberta on certidao_pendencia (tenant_id, certidao_id) where resolvida_em is null;

create table if not exists certidao_dependencia (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  chave               uuid not null,
  nome                text not null check (length(nome) between 3 and 80),
  ate                 date not null,
  certidoes           uuid[] not null check (cardinality(certidoes) between 1 and 60),
  versao              integer not null default 0,
  por_id              uuid,
  por_nome            text,
  criado_em           timestamptz not null default clock_timestamp(),
  encerrada_em        timestamptz,
  encerrada_por_nome  text
);
alter table certidao_dependencia enable row level security;

create unique index if not exists uq_certidao_dependencia_chave on certidao_dependencia (tenant_id, chave);
create index if not exists ix_certidao_dependencia_viva on certidao_dependencia (tenant_id, ate) where encerrada_em is null;

create table if not exists governo_caixa_olhada (
  id          uuid primary key default gen_random_uuid(),
  ordem       bigint generated always as identity,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  chave       uuid not null,
  caixa       text not null check (caixa in ('receita', 'simples', 'justica', 'trabalho', 'banco_central')),
  olhada_em   date not null,
  resultado   text not null check (resultado in ('nada', 'abri', 'outro_abre', 'estranho')),
  prazo       date,
  quem        text not null check (quem in ('presidente', 'contador', 'advogado')),
  quem_nome   text,
  por_id      uuid,
  por_nome    text,
  com_lista   boolean not null default false,
  criado_em   timestamptz not null default clock_timestamp(),
  constraint ck_governo_caixa_olhada_resultado check (
    case when caixa = 'banco_central' then resultado in ('nada', 'estranho') else resultado <> 'estranho' end),
  constraint ck_governo_caixa_olhada_prazo check (prazo is null or resultado = 'abri'),
  constraint ck_governo_caixa_olhada_lista check (not com_lista or caixa = 'banco_central')
);
alter table governo_caixa_olhada enable row level security;

create unique index if not exists uq_governo_caixa_olhada_chave on governo_caixa_olhada (tenant_id, chave);
create index if not exists ix_governo_caixa_olhada_caixa on governo_caixa_olhada (tenant_id, caixa, ordem desc);

create table if not exists governo_bc_item (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references empresa(id) on delete cascade,
  olhada_id  uuid not null references governo_caixa_olhada(id) on delete cascade,
  posicao    integer not null,
  especie    text not null check (especie in ('conta', 'divida')),
  banco      text not null check (length(banco) between 2 and 80),
  tipo       text not null check (length(tipo) between 2 and 80),
  desde      date,
  conhecida  boolean not null default true
);
alter table governo_bc_item enable row level security;

create unique index if not exists uq_governo_bc_item_posicao on governo_bc_item (tenant_id, olhada_id, posicao);

create table if not exists governo_ajuste (
  tenant_id             uuid primary key references empresa(id) on delete cascade,
  -- As folgas, em dias: a das certidões que valem meses e a das que valem até 45 dias (a do FGTS).
  folga_longa           integer not null default 30 check (folga_longa in (15, 30, 45)),
  folga_curta           integer not null default 5 check (folga_curta in (3, 5, 7)),
  -- Manter sempre em dia, ou tirar só quando alguém pedir (CG-4). A federal e a trabalhista ficam sempre em dia.
  modo_fgts             text not null default 'pedir' check (modo_fgts in ('sempre', 'pedir')),
  modo_estado           text not null default 'pedir' check (modo_estado in ('sempre', 'pedir')),
  modo_cidade           text not null default 'sempre' check (modo_cidade in ('sempre', 'pedir')),
  -- Quem olha cada caixa.
  quem_receita          text not null default 'presidente' check (quem_receita in ('presidente', 'contador')),
  quem_simples          text not null default 'contador' check (quem_simples in ('presidente', 'contador')),
  quem_justica          text not null default 'presidente' check (quem_justica in ('presidente', 'advogado')),
  quem_trabalho         text not null default 'presidente' check (quem_trabalho in ('presidente', 'contador')),
  domicilio             text not null default 'nao_sei' check (domicilio in ('tem', 'nao_tem', 'nao_sei')),
  resposta_do_contador  boolean not null default true,
  -- O Diário da Justiça: ligado, e os nomes que o presidente confirmou (nulo = não procurar aquele).
  diario_ligado         boolean not null default true,
  nome_razao_social     text check (length(nome_razao_social) between 5 and 150),
  nome_fantasia         text check (length(nome_fantasia) between 5 and 150),
  nome_outro            text check (length(nome_outro) between 5 and 150),
  nomes_confirmados_em  timestamptz,
  -- O Banco Central: de quantos em quantos meses lembrar o relatório, e desde quando ele disse que o BC Protege+ está ligado.
  bc_meses              integer not null default 3 check (bc_meses in (3, 6)),
  bc_protege_em         date,
  versao                integer not null default 0,
  por_id                uuid,
  por_nome              text,
  atualizado_em         timestamptz not null default clock_timestamp()
);
alter table governo_ajuste enable row level security;

create table if not exists advogado (
  tenant_id      uuid primary key references empresa(id) on delete cascade,
  escritorio     text check (length(escritorio) between 2 and 80),
  whatsapp       text check (whatsapp ~ '^[0-9]{8,15}$'),
  email          text check (length(email) between 5 and 160),
  por_id         uuid,
  por_nome       text,
  criado_em      timestamptz not null default clock_timestamp(),
  atualizado_em  timestamptz not null default clock_timestamp()
);
alter table advogado enable row level security;

create table if not exists diario_publicacao (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  fonte_id           bigint not null,
  codigo             text check (codigo ~ '^[A-Za-z0-9]{10,80}$'),
  dia                date not null,
  tribunal           text not null,
  orgao              text,
  tipo               text,
  classe             text,
  processo           text,
  nome_achado        text not null,
  nome_procurado     text not null check (nome_procurado in ('razao_social', 'fantasia', 'outro')),
  igual              boolean not null,
  porque             text not null,
  trecho             text not null,
  situacao           text not null default 'a_confirmar' check (situacao in ('a_confirmar', 'da_empresa', 'nao_e')),
  conhecida          boolean not null default false,
  herdada            boolean not null default false,
  motivo             text check (length(motivo) between 3 and 300),
  decidida_em        timestamptz,
  decidida_por_nome  text,
  advogado_em        timestamptz,
  versao             integer not null default 0,
  criado_em          timestamptz not null default clock_timestamp(),
  constraint ck_diario_publicacao_motivo check ((situacao = 'nao_e') = (motivo is not null)),
  constraint ck_diario_publicacao_decidida check ((situacao = 'a_confirmar') = (decidida_em is null))
);
alter table diario_publicacao enable row level security;

-- Cada publicação entra uma vez só em cada empresa.
create unique index if not exists uq_diario_publicacao_fonte on diario_publicacao (tenant_id, fonte_id);
create index if not exists ix_diario_publicacao_dia on diario_publicacao (tenant_id, dia desc, id);
create index if not exists ix_diario_publicacao_processo on diario_publicacao (tenant_id, processo) where processo is not null;

create table if not exists diario_leitura (
  tenant_id     uuid primary key references empresa(id) on delete cascade,
  proxima_em    timestamptz not null default clock_timestamp(),
  -- De quem é a leitura em curso: só quem a pegou grava o fim dela.
  vez           uuid,
  tentativa_em  timestamptz,
  completa_em   timestamptz,
  lida_ate      date,
  falha         text check (falha in ('fora_do_ar', 'recusou', 'resposta_estranha')),
  -- { "NOME PROCURADO": { "ate": "2026-12-22", "comum": false } }
  nomes         jsonb not null default '{}'::jsonb check (jsonb_typeof(nomes) = 'object')
);
alter table diario_leitura enable row level security;

create index if not exists ix_diario_leitura_proxima on diario_leitura (proxima_em);

create table if not exists governo_tarefa (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  origem            text not null check (origem in ('publicacao', 'caixa')),
  origem_id         uuid not null,
  titulo            text not null check (length(titulo) between 3 and 200),
  prazo             date,
  responsavel_id    uuid,
  responsavel_nome  text,
  situacao          text not null default 'aberta' check (situacao in ('aberta', 'feita', 'desfeita')),
  feita_em          timestamptz,
  feita_por_nome    text,
  versao            integer not null default 0,
  criado_em         timestamptz not null default clock_timestamp(),
  constraint ck_governo_tarefa_feita check ((situacao = 'feita') = (feita_em is not null))
);
alter table governo_tarefa enable row level security;

create unique index if not exists uq_governo_tarefa_origem on governo_tarefa (tenant_id, origem, origem_id);

create table if not exists governo_evento (
  id         uuid primary key default gen_random_uuid(),
  ordem      bigint generated always as identity,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  alvo       text not null check (alvo in ('certidao', 'dependencia', 'caixa', 'publicacao', 'tarefa', 'ajuste', 'advogado')),
  alvo_id    text not null,
  acao       text not null,
  detalhe    jsonb not null default '{}'::jsonb,
  por_id     uuid,
  por_nome   text,
  perfil     text,
  criado_em  timestamptz not null default clock_timestamp()
);
alter table governo_evento enable row level security;

create index if not exists ix_governo_evento_alvo on governo_evento (tenant_id, alvo, alvo_id, ordem desc);

create table if not exists governo_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table governo_pin enable row level security;

create or replace function governo_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: o histórico não muda depois de gravado', tg_table_name;
end;
$$;

create or replace trigger trg_governo_caixa_olhada_so_acrescenta
  before update on governo_caixa_olhada
  for each row execute function governo_so_acrescenta();

create or replace trigger trg_governo_evento_so_acrescenta
  before update on governo_evento
  for each row execute function governo_so_acrescenta();

do $$
declare t text;
begin
  foreach t in array array['certidao', 'certidao_documento', 'certidao_pendencia', 'certidao_dependencia', 'governo_caixa_olhada',
                           'governo_bc_item', 'governo_ajuste', 'advogado', 'diario_publicacao', 'diario_leitura', 'governo_tarefa',
                           'governo_evento', 'governo_pin'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '621: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"): as 13 têm `tenant_id` e ganham a regra pela
-- função. Enquanto ela não existir no banco, o bloco não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 13 tabelas com a RLS ligada, as colunas de cada uma, os índices e os 2 gatilhos.
with minhas(nome) as (
  values ('certidao'), ('certidao_documento'), ('certidao_pendencia'), ('certidao_dependencia'), ('governo_caixa_olhada'),
         ('governo_bc_item'), ('governo_ajuste'), ('advogado'), ('diario_publicacao'), ('diario_leitura'), ('governo_tarefa'),
         ('governo_evento'), ('governo_pin')
)
select 'tabela' as o_que, c.relname::text as nome, 'rls=' || c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join minhas m on m.nome = c.relname
 where n.nspname = current_schema() and c.relkind = 'r'
union all
select 'colunas', i.table_name::text, count(*)::text
  from information_schema.columns i join minhas m on m.nome = i.table_name
 where i.table_schema = current_schema()
 group by i.table_name
union all
select 'indice', x.tablename::text, x.indexname::text
  from pg_indexes x join minhas m on m.nome = x.tablename
 where x.schemaname = current_schema()
union all
select 'gatilho', c.relname::text, g.tgname::text
  from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace join minhas m on m.nome = c.relname
 where n.nspname = current_schema() and not g.tgisinternal
 order by 1, 2, 3;
