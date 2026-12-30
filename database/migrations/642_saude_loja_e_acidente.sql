-- @cloud-only
-- 642 — SAÚDE E SEGURANÇA DO TRABALHO, as fases SS2 a SS4 (protótipo `mockups/regem-saude-e-seguranca.html`, SST-1 a SST-14): o que a LOJA
-- precisa ter, o que acontece quando alguém se machuca e as conversas com o Mister. Continua a 632. Só NUVEM: as dez tabelas novas ficam em
-- SO_NUVEM no `backend/edge/sync-daemon.mjs`, e nenhuma tabela que sincroniza ganha coluna. ⚠️ NUVEM antes do merge.
--
-- ⚠️ O ACIDENTE É DADO DE SAÚDE. O que o médico escreveu e de quem foi a culpa não têm coluna aqui, de propósito: a ficha diz o dia, a hora, o
-- lugar, o que a pessoa fazia e a parte do corpo, que é uma lista fechada. Os dias parados são os do ponto (`ponto_afastamento`, mig 617):
-- a ficha aponta para a linha de lá e não guarda outra data.
--
-- `sst_ajuste` ganha cinco colunas: quatro que a loja pode desligar e o canal que a empresa oferece para reclamações.
-- `sst_programa`: o dia em que o programa de riscos foi feito e se ele já traz a parte da saúde mental. O papel mora em Vencimentos. "Já foi
--   revisto" é uma linha nova; a anterior fica.
-- `sst_acao`: o que ficou para fazer, de quem é e até quando. Quem escreve é a loja: o Regem não inventa nenhuma.
-- `sst_nomeacao`: a pessoa da prevenção, com o dia da nomeação e o do curso de 12 horas. Vale um ano. Quem confirma é ela.
-- `sst_mural`: o aviso da vacina e do exame preventivo que foi ao mural. Quantos leram se conta lá (`comunicado_leitura`).
-- `sst_camara`: quem entrou na câmara fria e a que horas, para a tela da cozinha lembrar a pausa.
-- `sst_texto`: o texto de promoção que promete pressa ao cliente e esperou o presidente.
-- `sst_acidente`: um caso. Só fecha com o número da comunicação, que o contador devolve.
-- `sst_foto`: a foto de como ficou uma ação e a do lugar do acidente, sem a pessoa.
-- `sst_pin`: o teto de PIN errado (o PIN nunca é gravado).
-- `pacote_avulso`: um papel que sai fora do pacote do mês, pela mesma página e com o mesmo código. O do acidente vai ao escritório do
--   contador. O texto fica CIFRADO, como o resto do pacote. `pacote_recado` ganha a coluna que aponta para ele.
--
-- Idempotente; nada que apague objeto (LIC-171): os gatilhos por `create or replace trigger`. RLS ligada, com a regra por empresa posta
-- pelo bloco do fim (mig 615). Cada `alter` logo depois do `create` da tabela, antes dos índices (ERR-539).

set local lock_timeout = '5s';

alter table sst_ajuste
  -- A tarefa de uma máquina não cai para quem não tem o treino dela.
  add column if not exists maquina_so_treinado boolean not null default true,
  -- A pausa de quem entrou na câmara fria, na tela da cozinha.
  add column if not exists lembrar_pausa boolean not null default true,
  -- Desligado, os casos são só do presidente.
  add column if not exists gerente_ve_acidentes boolean not null default true,
  -- O texto que promete pressa espera o presidente antes de ir ao ar.
  add column if not exists segurar_pressa boolean not null default true,
  -- Por onde se faz uma reclamação que não passa pelo gerente nem pelo Mister. Vazio: ninguém cadastrou.
  add column if not exists canal_denuncia text;

create table if not exists sst_programa (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  feito_em           date not null,
  -- Já traz a parte da saúde mental. Vazio: ninguém disse.
  saude_mental       boolean,
  -- O papel em Vencimentos (`vencimento_papel`).
  papel_id           uuid,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text
);
alter table sst_programa enable row level security;

create index if not exists ix_sst_programa_loja on sst_programa (tenant_id, unidade_id);
create unique index if not exists uq_sst_programa_igual on sst_programa (unidade_id, feito_em) where desfeito_em is null;
create unique index if not exists uq_sst_programa_pedido on sst_programa (tenant_id, pedido);

create table if not exists sst_nomeacao (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  -- O primeiro dia. Vale um ano, e isso é conta, não coluna.
  de                 date not null,
  -- O dia em que ela fez o curso de 12 horas. Vazio: ainda não fez.
  treino_em          date,
  -- O papel da nomeação em Documentos (`documento`).
  documento_id       uuid,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  confirmado_em      timestamptz,
  confirmado_como    text,
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_sst_nomeacao_confirmado check ((confirmado_em is null) = (confirmado_como is null)
    and (confirmado_como is null or confirmado_como in ('celular', 'pagina', 'papel')))
);
alter table sst_nomeacao enable row level security;

create index if not exists ix_sst_nomeacao_loja on sst_nomeacao (tenant_id, unidade_id);
create index if not exists ix_sst_nomeacao_pessoa on sst_nomeacao (colaborador_id);
create unique index if not exists uq_sst_nomeacao_igual on sst_nomeacao (unidade_id, colaborador_id, de) where desfeito_em is null;
create unique index if not exists uq_sst_nomeacao_pedido on sst_nomeacao (tenant_id, pedido);

create table if not exists sst_mural (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  comunicado_id      uuid not null references comunicado(id) on delete cascade,
  dia                date not null,
  -- A última vez em que quem não leu foi lembrado.
  lembrado_em        timestamptz,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp()
);
alter table sst_mural enable row level security;

create index if not exists ix_sst_mural_loja on sst_mural (tenant_id, unidade_id);
create unique index if not exists uq_sst_mural_comunicado on sst_mural (comunicado_id);
create unique index if not exists uq_sst_mural_pedido on sst_mural (tenant_id, pedido);

create table if not exists sst_camara (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  -- Quem entrou (`colaborador`).
  quem               uuid[] not null,
  entrou_em          timestamptz not null,
  -- A tela da cozinha já lembrou a pausa.
  lembrado_em        timestamptz,
  -- Saíram antes da hora, ou depois da pausa.
  saiu_em            timestamptz,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  constraint ck_sst_camara_quem check (cardinality(quem) between 1 and 20)
);
alter table sst_camara enable row level security;

create index if not exists ix_sst_camara_loja on sst_camara (tenant_id, unidade_id, entrou_em desc);
create index if not exists ix_sst_camara_a_lembrar on sst_camara (entrou_em) where lembrado_em is null and saiu_em is null;
create unique index if not exists uq_sst_camara_pedido on sst_camara (tenant_id, pedido);

create table if not exists sst_texto (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  -- Vazio: vale para todas as lojas da empresa.
  unidade_id         uuid references unidade(id) on delete cascade,
  onde               text not null,
  -- A campanha, o cupom ou o banner. Vazio: ele ainda não existia quando o texto foi segurado.
  de_id              uuid,
  nome               text not null,
  texto              text not null,
  -- A frase que promete, como foi escrita.
  trecho             text not null,
  que                text not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  -- 'trocou': o texto mudou. 'publicou': o presidente leu e pôs no ar assim mesmo. 'desistiu': não vai mais ao ar.
  decisao            text,
  decidido_em        timestamptz,
  decidido_por       uuid,
  decidido_por_nome  text,
  constraint ck_sst_texto_onde check (onde in ('campanha', 'cupom', 'banner', 'cardapio')),
  constraint ck_sst_texto_que check (que in ('atraso', 'disputa')),
  constraint ck_sst_texto_tamanho check (char_length(nome) between 1 and 120 and char_length(texto) between 1 and 4000 and char_length(trecho) between 1 and 400),
  constraint ck_sst_texto_decisao check ((decidido_em is null) = (decisao is null) and (decisao is null or decisao in ('trocou', 'publicou', 'desistiu')))
);
alter table sst_texto enable row level security;

create index if not exists ix_sst_texto_a_decidir on sst_texto (tenant_id) where decidido_em is null;
-- O mesmo texto segurado duas vezes no mesmo lugar é um só.
create unique index if not exists uq_sst_texto_a_decidir on sst_texto (tenant_id, onde, coalesce(de_id, '00000000-0000-0000-0000-000000000000'::uuid), md5(trecho)) where decidido_em is null;

create table if not exists sst_acidente (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  -- A ficha. Só o dia é preciso para abrir: o resto se responde depois de a pessoa ser atendida.
  dia                date not null,
  hora               time,
  onde               text,
  fazia              text,
  viu                text,
  parte              text,
  atendida           boolean,
  atendida_onde      text,
  atendida_hora      time,
  -- Estava com o equipamento de proteção?
  equipamento        text,
  -- Os dias parados são os do ponto. Vazio: ninguém disse que ela ficou fora.
  afastamento_id     uuid references ponto_afastamento(id) on delete set null,
  -- O número da comunicação, como o contador devolveu, e o dia em que ela saiu. Sem ele o caso não fecha.
  numero             text,
  comunicado_em      date,
  numero_em          timestamptz,
  numero_por         uuid,
  numero_por_nome    text,
  -- Depois: por que aconteceu. O que muda vira ação (`sst_acao`).
  o_que_falhou       text,
  entendido_em       timestamptz,
  entendido_por      uuid,
  entendido_por_nome text,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  atualizado_em      timestamptz not null default clock_timestamp(),
  -- Aberto por engano (a pessoa errada, o caso em dobro).
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_sst_acidente_textos check (char_length(onde) between 2 and 120 and char_length(fazia) between 2 and 300 and char_length(viu) between 2 and 80
    and char_length(atendida_onde) between 2 and 80 and char_length(o_que_falhou) between 2 and 600),
  constraint ck_sst_acidente_parte check (parte in ('cabeca', 'rosto', 'olho', 'pescoco', 'ombro', 'braco_direito', 'braco_esquerdo', 'mao_direita', 'mao_esquerda', 'dedo_direita',
    'dedo_esquerda', 'costas', 'peito', 'barriga', 'quadril', 'perna_direita', 'perna_esquerda', 'joelho', 'pe_direito', 'pe_esquerdo', 'varias')),
  constraint ck_sst_acidente_atendida check (atendida is true or (atendida_onde is null and atendida_hora is null)),
  constraint ck_sst_acidente_equipamento check (equipamento in ('estava', 'sem', 'nao_sei')),
  constraint ck_sst_acidente_numero check (num_nonnulls(numero, comunicado_em, numero_em) in (0, 3) and char_length(numero) between 4 and 40),
  constraint ck_sst_acidente_entendido check ((o_que_falhou is null) = (entendido_em is null))
);
alter table sst_acidente enable row level security;

create index if not exists ix_sst_acidente_loja on sst_acidente (tenant_id, unidade_id, dia desc);
create index if not exists ix_sst_acidente_pessoa on sst_acidente (colaborador_id);
-- Os que ainda não têm o número, de todas as empresas: a rotina do aviso.
create index if not exists ix_sst_acidente_aberto on sst_acidente (tenant_id) where numero is null and desfeito_em is null;
create unique index if not exists uq_sst_acidente_igual on sst_acidente (colaborador_id, dia, coalesce(hora, '00:00'::time)) where desfeito_em is null;
create unique index if not exists uq_sst_acidente_pedido on sst_acidente (tenant_id, pedido);

create table if not exists sst_acao (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  o_que              text not null,
  -- De quem é: a pessoa do cadastro ou, se não for da loja, só o nome.
  quem_id            uuid,
  quem               text not null,
  ate                date not null,
  -- Nasceu de um acidente ("o que muda"). Vazio: é do programa de riscos.
  acidente_id        uuid references sst_acidente(id) on delete cascade,
  feita_em           date,
  feita_por          uuid,
  feita_por_nome     text,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_sst_acao_textos check (char_length(o_que) between 2 and 160 and char_length(quem) between 2 and 60)
);
alter table sst_acao enable row level security;

create index if not exists ix_sst_acao_loja on sst_acao (tenant_id, unidade_id);
create index if not exists ix_sst_acao_acidente on sst_acao (acidente_id) where acidente_id is not null;
create unique index if not exists uq_sst_acao_pedido on sst_acao (tenant_id, pedido);

create table if not exists sst_foto (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  -- Como ficou uma ação, ou o lugar do acidente sem a pessoa.
  acao_id           uuid references sst_acao(id) on delete cascade,
  acidente_id       uuid references sst_acidente(id) on delete cascade,
  arquivo           bytea not null,
  arquivo_mime      text not null,
  arquivo_bytes     integer not null,
  arquivo_sha256    text not null,
  enviado_por       uuid,
  enviado_por_nome  text,
  enviado_em        timestamptz not null default clock_timestamp(),
  constraint ck_sst_foto_de_que check (num_nonnulls(acao_id, acidente_id) = 1),
  constraint ck_sst_foto_mime check (arquivo_mime in ('image/jpeg', 'image/png', 'image/webp')),
  constraint ck_sst_foto_tamanho check (octet_length(arquivo) between 1 and 10485760)
);
alter table sst_foto enable row level security;

create index if not exists ix_sst_foto_empresa on sst_foto (tenant_id);
create unique index if not exists uq_sst_foto_acao on sst_foto (acao_id) where acao_id is not null;
create unique index if not exists uq_sst_foto_acidente on sst_foto (acidente_id, arquivo_sha256) where acidente_id is not null;

create table if not exists sst_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo),
  constraint ck_sst_pin_alvo check (alvo in ('nomeacao', 'acidente'))
);
alter table sst_pin enable row level security;

-- O PAPEL FORA DO MÊS. O endereço, o código e a sessão guardam só o resumo, como em `pacote_envio` e `pacote_abertura`.
create table if not exists pacote_avulso (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  -- Quem recebe no escritório do contador. Vazio: o papel é para alguém de fora dele, que a tabela de quem manda aponta.
  pessoa_id         uuid references pacote_pessoa(id) on delete cascade,
  -- O que é. A lista dos tipos fica no código, em `modules/pacote-contador/`: aqui, só a forma.
  que               text not null,
  -- De que ele fala: a linha de quem mandou (o do acidente, o caso em `sst_acidente`).
  de_id             uuid not null,
  -- Como quem recebe se chamava no dia do envio.
  nome              text not null,
  conteudo          text not null check (conteudo ~ '^v[0-9]+:'),
  -- Até quando quem recebe precisa resolver.
  ate               date,
  link_hash         text not null check (length(link_hash) = 64),
  vale_ate          date not null,
  vence_em          timestamptz not null,
  aberturas         integer not null default 0 check (aberturas between 0 and 10),
  erros             integer not null default 0,
  codigo_hash       text check (length(codigo_hash) = 64),
  codigo_vence_em   timestamptz,
  codigo_pedido_em  timestamptz,
  codigos           integer not null default 0,
  sessao_hash       text check (length(sessao_hash) = 64),
  sessao_vence_em   timestamptz,
  aberto_em         timestamptz,
  recebido_em       timestamptz,
  -- Quem recebeu pediu outro, na página, porque este não abre mais.
  pediu_outro_em    timestamptz,
  parado_em         timestamptz,
  parado_porque     text check (parado_porque in ('erros', 'outro', 'desfeito')),
  chave             uuid not null,
  mandado_por       uuid,
  mandado_por_nome  text,
  criado_em         timestamptz not null default clock_timestamp(),
  constraint ck_pacote_avulso_que check (que ~ '^[a-z_]{2,30}$'),
  constraint ck_pacote_avulso_pessoa check (que <> 'acidente' or pessoa_id is not null),
  constraint ck_pacote_avulso_parado check ((parado_em is null) = (parado_porque is null)),
  constraint ck_pacote_avulso_codigo check ((codigo_hash is null) = (codigo_vence_em is null)),
  constraint ck_pacote_avulso_sessao check ((sessao_hash is null) = (sessao_vence_em is null))
);
alter table pacote_avulso enable row level security;

create index if not exists ix_pacote_avulso_de on pacote_avulso (tenant_id, que, de_id);
create unique index if not exists uq_pacote_avulso_link on pacote_avulso (link_hash);
-- Um link vivo de cada papel por pessoa, e o mesmo toque não manda dois (V149).
create unique index if not exists uq_pacote_avulso_vivo on pacote_avulso (que, de_id, pessoa_id) where parado_em is null;
create unique index if not exists uq_pacote_avulso_chave on pacote_avulso (tenant_id, chave, pessoa_id);

alter table pacote_recado add column if not exists avulso_id uuid references pacote_avulso(id) on delete cascade;
create index if not exists ix_pacote_recado_avulso on pacote_recado (avulso_id) where avulso_id is not null;

-- O QUE FOI ANOTADO NÃO MUDA (a função é a da 632). A ficha do acidente se completa aos poucos: o que é dela muda com o "~" na frente; de
-- quem é, de que loja e quem abriu, nunca. O número da comunicação entra uma vez, e quem errou ao digitar corrige com a trilha.
create or replace trigger trg_sst_programa_so_carimbo before update on sst_programa
  for each row execute function sst_so_recebe_carimbo('~papel_id', 'desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_nomeacao_so_carimbo before update on sst_nomeacao
  for each row execute function sst_so_recebe_carimbo('~treino_em', '~documento_id', 'confirmado_em', 'confirmado_como', 'desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_mural_so_carimbo before update on sst_mural
  for each row execute function sst_so_recebe_carimbo('~lembrado_em');
create or replace trigger trg_sst_camara_so_carimbo before update on sst_camara
  for each row execute function sst_so_recebe_carimbo('lembrado_em', 'saiu_em');
create or replace trigger trg_sst_texto_so_carimbo before update on sst_texto
  for each row execute function sst_so_recebe_carimbo('decisao', 'decidido_em', 'decidido_por', 'decidido_por_nome');
create or replace trigger trg_sst_acidente_so_carimbo before update on sst_acidente
  for each row execute function sst_so_recebe_carimbo('~dia', '~hora', '~onde', '~fazia', '~viu', '~parte', '~atendida', '~atendida_onde', '~atendida_hora', '~equipamento',
    '~afastamento_id', '~numero', '~comunicado_em', '~numero_em', '~numero_por', '~numero_por_nome', '~o_que_falhou', '~entendido_em', '~entendido_por', '~entendido_por_nome',
    '~atualizado_em', 'desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_acao_so_carimbo before update on sst_acao
  for each row execute function sst_so_recebe_carimbo('feita_em', 'feita_por', 'feita_por_nome', 'desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_foto_so_carimbo before update on sst_foto
  for each row execute function sst_so_recebe_carimbo();

-- A separação por empresa (mig 615): a regra de cada tabela nova. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('sst_ajuste', 15), ('sst_programa', 14), ('sst_nomeacao', 17), ('sst_mural', 11), ('sst_camara', 12), ('sst_texto', 17),
         ('sst_acidente', 33), ('sst_acao', 19), ('sst_foto', 11), ('sst_pin', 5), ('pacote_avulso', 28)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'o recado que leva um papel avulso',
       (select count(*) = 1 from information_schema.columns i where i.table_schema = current_schema() and i.table_name = 'pacote_recado' and i.column_name = 'avulso_id')
union all
select 'os índices que não deixam repetir',
       (select count(*) = 16 from pg_indexes x where x.schemaname = current_schema()
         and x.tablename in (select nome from minhas) and (x.indexname like 'uq\_sst\_%' or x.indexname like 'uq\_pacote\_avulso%'))
union all
select 'os gatilhos do que não muda',
       (select count(*) = 8 from pg_trigger g join pg_class c on c.oid = g.tgrelid join minhas m on c.oid = to_regclass(m.nome)
         where g.tgname = 'trg_' || m.nome || '_so_carimbo' and not g.tgisinternal)
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as onze tabelas têm a regra dela.
select 'a regra por empresa nas onze tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 11 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
