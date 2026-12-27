-- @cloud-only
-- 634 — AS CÂMERAS DA LOJA, A FOLHA DO QUE ELA GUARDA E O CASO DE VAZAMENTO (fases CD2 e CD3 de "Dados pessoais e câmeras da loja";
-- protótipo `mockups/regem-dados-da-loja.html`, CD-1 a CD-14 na opção recomendada). Continua a 624, do pedido de dados: o número do caso
-- sai do mesmo contador do pedido (`dados_ajuste.proximo_numero`).
--
-- ⚠️ O REGEM NÃO VÊ, NÃO RECEBE E NÃO GUARDA IMAGEM DE CÂMERA. Nenhuma coluna daqui guarda vídeo, endereço de câmera ou senha de gravador:
-- só o que a loja COMBINOU (onde tem câmera, a placa, quem vê, por quantos dias o gravador guarda, o som). A foto em `dados_anexo` é a da
-- câmera no teto e a da placa na parede, tirada pela loja. `cameras-sem-imagem.spec.ts` varre as rotas, os corpos e estas colunas.
--
-- dados_ajuste — três ajustes novos: por quantos dias se combinou guardar as imagens, de quantos em quantos meses se pergunta de novo e se
-- o gerente cuida das câmeras da loja dele.
--
-- dados_camera_loja — uma linha por loja: tem câmera?, os dias do gravador, o som, o aviso que a equipe confirmou (o documento de Checklist &
-- registros) e o dia da última conferência. Nulo é "ninguém disse ainda": nada se supõe. Sem a linha, ninguém respondeu.
-- dados_camera, dados_camera_quem, dados_camera_placa — onde tem câmera, quem vê as imagens e as placas. O que sai da lista fica com `saiu_em`.
-- O que falta acertar NÃO é gravado: sai sempre da mesma conta (`cameras.regras.ts`).
--
-- dados_folha_conferida — "Conferi, está certo": o dia, quem, e os prazos que valiam naquele dia. Só acréscimo.
--
-- dados_caso — um caso: o que houve, a hora em que a loja soube (dela contam os prazos), o que dava para ver (contagens de um dia só, nunca
-- nome nem conteúdo), as respostas do presidente, a decisão com o motivo e os avisos. Os prazos e a situação NÃO são gravados: saem da conta
-- (`vazamento.regras.ts`). `usava_pin_sha256` é o resumo do resumo do PIN, só para saber se ele mudou.
-- dados_caso_evento — o registro: cada passo, resposta e decisão, com quem e quando. Só acréscimo: corrigir é outra linha.
-- dados_caso_envio — cada envio à DMS e ao advogado, com o texto e o desfecho. Reservado ANTES de falar com a rede: "mandando" que não
-- voltou se lê como "não sei se foi", e nunca como mandado.
-- dados_anexo — a foto cifrada: da câmera virada, da placa, do boletim, dos comprovantes.
--
-- O caso fica 5 anos, mesmo quando a loja decide não avisar (Resolução CD/ANPD 15/2024, art. 10): apagar a linha direto no banco é recusado. A
-- exclusão da EMPRESA passa, porque a cascata vem de dentro do gatilho da chave estrangeira (como na 591).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que apague objeto
-- (LIC-171): gatilho por `create or replace trigger`. RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa
-- (`docs/rls-multitenant.md`). Cada `alter` logo depois do `create`, antes dos índices (ERR-539). `criado_em` = clock_timestamp() (ERR-379).
set local lock_timeout = '5s';

alter table dados_ajuste
  -- O combinado (CD-9). Quem ajusta o gravador é a loja.
  add column if not exists guarda_imagem_dias integer not null default 30 check (guarda_imagem_dias in (15, 30, 60)),
  add column if not exists perguntar_meses integer not null default 6 check (perguntar_meses in (3, 6, 12)),
  add column if not exists gerente_cameras boolean not null default true;

create table if not exists dados_camera_loja (
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  tem_camera          boolean,
  guarda_dias         integer check (guarda_dias between 1 and 365),
  som                 boolean,
  aviso_documento_id  uuid references documento_controlado(id) on delete set null,
  conferida_em        date,
  conferida_por       uuid,
  conferida_por_nome  text,
  versao              integer not null default 1,
  criado_em           timestamptz not null default clock_timestamp(),
  atualizado_em       timestamptz not null default clock_timestamp(),
  primary key (tenant_id, unidade_id)
);
alter table dados_camera_loja enable row level security;

create table if not exists dados_camera (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null references unidade(id) on delete cascade,
  lugar       text not null check (lugar in ('entrada', 'salao', 'caixa', 'cozinha', 'corredor', 'estoque', 'fundos', 'escritorio', 'refeitorio',
                                             'estacionamento', 'outro')),
  nome        text check (length(nome) between 2 and 40),
  -- O que ela pega, com as palavras da loja: "Mesas e entrada".
  mostra      text check (length(mostra) between 2 and 80),
  -- Pega a porta do banheiro, do vestiário ou do provador: tem de virar.
  pega_porta  boolean not null default false,
  virada_em   date,
  saiu_em     timestamptz,
  criado_em   timestamptz not null default clock_timestamp(),
  constraint ck_dados_camera_outro check (lugar <> 'outro' or nome is not null),
  -- O servidor recusa com o motivo; aqui é a última tranca. As duas formas da letra com acento: o banco pode não saber trocar maiúscula.
  constraint ck_dados_camera_onde_nunca check (nome is null or nome !~* '(banheir|lavabo|sanit[aáÁ]ri|vesti[aáÁ]ri|provador|trocador|dormit[oóÓ]ri)')
);
alter table dados_camera enable row level security;
create index if not exists ix_dados_camera_loja on dados_camera (tenant_id, unidade_id) where saiu_em is null;

create table if not exists dados_camera_quem (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  papel           text not null check (papel in ('equipe', 'instalou', 'empresa')),
  colaborador_id  uuid references colaborador(id) on delete cascade,
  nome            text check (length(nome) between 2 and 60),
  saiu_em         timestamptz,
  criado_em       timestamptz not null default clock_timestamp(),
  constraint ck_dados_camera_quem_equipe check ((papel = 'equipe') = (colaborador_id is not null))
);
alter table dados_camera_quem enable row level security;
create index if not exists ix_dados_camera_quem_loja on dados_camera_quem (tenant_id, unidade_id) where saiu_em is null;
create unique index if not exists uq_dados_camera_quem_pessoa on dados_camera_quem (colaborador_id, unidade_id) where saiu_em is null and colaborador_id is not null;

create table if not exists dados_camera_placa (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null references unidade(id) on delete cascade,
  lugar       text not null check (lugar in ('entrada', 'salao', 'caixa', 'cozinha', 'corredor', 'estoque', 'fundos', 'escritorio', 'refeitorio', 'estacionamento')),
  posta_em    date not null,
  saiu_em     timestamptz,
  criado_em   timestamptz not null default clock_timestamp()
);
alter table dados_camera_placa enable row level security;
create unique index if not exists uq_dados_camera_placa_lugar on dados_camera_placa (tenant_id, unidade_id, lugar) where saiu_em is null;

create table if not exists dados_folha_conferida (
  id         uuid primary key default gen_random_uuid(),
  ordem      bigint generated always as identity,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  dia        date not null,
  por_id     uuid,
  por_nome   text,
  -- Só o "até quando" de cada linha da folha naquele dia. Nenhum dado de pessoa.
  prazos     jsonb not null default '{}'::jsonb,
  criado_em  timestamptz not null default clock_timestamp()
);
alter table dados_folha_conferida enable row level security;
create index if not exists ix_dados_folha_conferida_empresa on dados_folha_conferida (tenant_id, ordem desc);

create table if not exists dados_caso (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid references unidade(id) on delete set null,
  -- O nome da loja no dia: o registro fica 5 anos, e a loja pode mudar de nome.
  loja_nome           text,
  numero              integer not null check (numero > 0),
  chave               uuid,
  o_que               text not null check (o_que in ('aparelho', 'whatsapp', 'pessoa_errada', 'outro')),
  aparelho            text check (aparelho in ('celular', 'tablet', 'computador')),
  como                text check (como in ('furtado', 'perdido')),
  descricao           text check (length(descricao) between 3 and 400),
  foi_em              timestamptz,
  soube_em            timestamptz not null,
  -- O dia no calendário da loja: é dele que os dias úteis contam.
  soube_dia           date not null,
  usava_id            uuid references colaborador(id) on delete set null,
  usava_nome          text,
  usava_pin_sha256    text,
  equipamento_id      uuid references equipamento(id) on delete set null,
  equipamento_nome    text,
  equipamento_tipo    text,
  -- Nulo: ninguém sabe ainda. O passo aparece do mesmo jeito.
  whatsapp_nele       boolean,
  fotos_nele          boolean,
  alcance_grupos      text[] not null default '{}'::text[],
  alcance_clientes    integer check (alcance_clientes >= 0),
  alcance_conversas   integer check (alcance_conversas >= 0),
  alcance_saude       integer check (alcance_saude >= 0),
  alcance_equipe      integer check (alcance_equipe >= 0),
  alcance_candidatos  integer check (alcance_candidatos >= 0),
  alcance_notas       integer check (alcance_notas >= 0),
  alcance_idade       integer check (alcance_idade >= 0),
  -- Quantas pessoas, contado por quem abriu o caso (o dado mandado à pessoa errada). Vale por cima da soma.
  alcance_dito        integer check (alcance_dito >= 0),
  -- As perguntas da lei: só a chave de cada uma, com "sim" ou "nao".
  respostas           jsonb not null default '{}'::jsonb,
  decisao             text check (decisao in ('avisar', 'nao_avisar')),
  decidido_dia        date,
  decidido_em         timestamptz,
  decidido_por        uuid,
  decidido_por_nome   text,
  motivo              text check (length(motivo) between 10 and 1000),
  quem_ajudou         text check (length(quem_ajudou) between 2 and 80),
  avisou_pessoas_dia  date,
  receberam           integer check (receberam >= 0),
  avisou_por          text check (avisou_por in ('whatsapp', 'email', 'telefone', 'pessoalmente', 'varios')),
  avisou_anpd_dia     date,
  anpd_numero         text check (length(anpd_numero) between 3 and 40),
  declarou_dia        date,
  completou_dia       date,
  versao              integer not null default 1,
  criado_por          uuid,
  criado_por_nome     text,
  criado_em           timestamptz not null default clock_timestamp(),
  atualizado_em       timestamptz not null default clock_timestamp(),
  constraint ck_dados_caso_aparelho check ((o_que = 'aparelho') = (aparelho is not null) and (o_que = 'aparelho') = (como is not null)),
  constraint ck_dados_caso_ordem check (foi_em is null or foi_em <= soube_em),
  constraint ck_dados_caso_decisao check (num_nonnulls(decisao, decidido_dia, decidido_em) in (0, 3)),
  -- Decidir não avisar pede o motivo (CD-12), e quem avisou não decidiu isso.
  constraint ck_dados_caso_nao_avisar check (decisao is distinct from 'nao_avisar' or (motivo is not null and avisou_pessoas_dia is null and avisou_anpd_dia is null)),
  constraint ck_dados_caso_avisou check (num_nonnulls(avisou_pessoas_dia, avisou_anpd_dia) = 0 or decisao is not null),
  constraint ck_dados_caso_anpd check (avisou_anpd_dia is not null or num_nonnulls(anpd_numero, declarou_dia, completou_dia) = 0)
);
alter table dados_caso enable row level security;
create unique index if not exists uq_dados_caso_numero on dados_caso (tenant_id, numero);
-- A mesma tentativa é um caso só (V149).
create unique index if not exists uq_dados_caso_chave on dados_caso (tenant_id, chave) where chave is not null;
create index if not exists ix_dados_caso_empresa on dados_caso (tenant_id, soube_dia desc);

create table if not exists dados_caso_evento (
  id         uuid primary key default gen_random_uuid(),
  ordem      bigint generated always as identity,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  caso_id    uuid not null references dados_caso(id) on delete cascade,
  tipo       text not null check (tipo in ('abriu', 'passo', 'desmarcou', 'sessoes', 'aparelho', 'pins', 'fotos', 'respostas', 'corrigiu', 'dms', 'advogado',
                                           'decidiu', 'avisou', 'declarou', 'completou', 'anexo')),
  por_id     uuid,
  por_nome   text,
  detalhe    jsonb not null default '{}'::jsonb,
  criado_em  timestamptz not null default clock_timestamp()
);
alter table dados_caso_evento enable row level security;
create index if not exists ix_dados_caso_evento_caso on dados_caso_evento (caso_id, ordem);
create index if not exists ix_dados_caso_evento_empresa on dados_caso_evento (tenant_id);

create table if not exists dados_caso_envio (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references empresa(id) on delete cascade,
  caso_id       uuid not null references dados_caso(id) on delete cascade,
  para          text not null check (para in ('dms', 'advogado')),
  por_onde      text not null check (por_onde in ('email', 'whatsapp')),
  texto         text not null,
  -- 'aberto': o texto foi para o WhatsApp de quem clicou, e só essa pessoa sabe se mandou.
  situacao      text not null default 'mandando' check (situacao in ('mandando', 'mandado', 'nao_sei', 'nao_saiu', 'aberto')),
  por_id        uuid,
  por_nome      text,
  criado_em     timestamptz not null default clock_timestamp(),
  resolvido_em  timestamptz
);
alter table dados_caso_envio enable row level security;
-- Um envio por vez para cada destino: dois toques juntos mandam uma vez só.
create unique index if not exists uq_dados_caso_envio_mandando on dados_caso_envio (caso_id, para) where situacao = 'mandando';
create index if not exists ix_dados_caso_envio_caso on dados_caso_envio (caso_id, criado_em desc);
create index if not exists ix_dados_caso_envio_empresa on dados_caso_envio (tenant_id);

create table if not exists dados_anexo (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  camera_id        uuid references dados_camera(id) on delete cascade,
  placa_id         uuid references dados_camera_placa(id) on delete cascade,
  caso_id          uuid references dados_caso(id) on delete cascade,
  tipo             text not null check (tipo in ('camera', 'placa', 'boletim', 'aviso', 'declaracao')),
  conteudo         bytea not null,
  mime             text not null check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  bytes            integer not null check (bytes > 0),
  sha256           text not null,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  constraint ck_dados_anexo_de_um_so check (num_nonnulls(camera_id, placa_id, caso_id) = 1),
  constraint ck_dados_anexo_tipo check (case tipo when 'camera' then camera_id is not null when 'placa' then placa_id is not null else caso_id is not null end)
);
alter table dados_anexo enable row level security;
-- Da câmera e da placa vale só a última foto; a do caso é prova, e fica.
create unique index if not exists uq_dados_anexo_camera on dados_anexo (camera_id) where camera_id is not null;
create unique index if not exists uq_dados_anexo_placa on dados_anexo (placa_id) where placa_id is not null;
create unique index if not exists uq_dados_anexo_caso on dados_anexo (caso_id, tipo, sha256) where caso_id is not null;
create index if not exists ix_dados_anexo_empresa on dados_anexo (tenant_id);

-- O registro do caso não se apaga: só some com a empresa, pela cascata (profundidade 2 ou mais).
create or replace function dados_caso_nao_se_apaga() returns trigger language plpgsql as $$
begin
  if pg_trigger_depth() < 2 then
    raise exception '%: o registro do caso fica guardado por 5 anos', tg_table_name using errcode = 'restrict_violation';
  end if;
  return old;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['dados_caso_evento', 'dados_folha_conferida'] loop
    execute format('create or replace trigger trg_%s_so_acrescenta before update on %I for each row execute function dados_so_acrescenta()', t, t);
  end loop;
  foreach t in array array['dados_caso', 'dados_caso_evento', 'dados_caso_envio'] loop
    execute format('create or replace trigger trg_%s_nao_se_apaga before delete on %I for each row execute function dados_caso_nao_se_apaga()', t, t);
  end loop;
end $$;
-- A foto da câmera e a da placa se trocam; a prova do caso, não.
create or replace trigger trg_dados_anexo_nao_se_apaga before delete on dados_anexo
  for each row when (old.caso_id is not null) execute function dados_caso_nao_se_apaga();

do $$
declare t text;
begin
  foreach t in array array['dados_camera_loja', 'dados_camera', 'dados_camera_quem', 'dados_camera_placa', 'dados_folha_conferida', 'dados_caso',
                           'dados_caso_evento', 'dados_caso_envio', 'dados_anexo'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '634: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"): as nove tabelas têm `tenant_id` e ganham a regra pela
-- função. Enquanto ela não existir no banco, o bloco não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 9 tabelas com a RLS ligada, as colunas de cada uma, os índices, os 6 gatilhos e os 3 ajustes novos.
with minhas(nome) as (
  values ('dados_camera_loja'), ('dados_camera'), ('dados_camera_quem'), ('dados_camera_placa'), ('dados_folha_conferida'), ('dados_caso'),
         ('dados_caso_evento'), ('dados_caso_envio'), ('dados_anexo')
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
select 'indices', x.tablename::text, count(*)::text
  from pg_indexes x join minhas m on m.nome = x.tablename
 where x.schemaname = current_schema()
 group by x.tablename
union all
select 'gatilho', t.tgname::text, c.relname::text
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace join minhas m on m.nome = c.relname
 where n.nspname = current_schema() and not t.tgisinternal
union all
select 'ajuste', i.column_name::text, i.column_default::text
  from information_schema.columns i
 where i.table_schema = current_schema() and i.table_name = 'dados_ajuste' and i.column_name in ('guarda_imagem_dias', 'perguntar_meses', 'gerente_cameras')
 order by 1, 2;
