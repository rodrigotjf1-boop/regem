-- @cloud-only
-- 637 — SEGURANÇA DOS ALIMENTOS, as fases S3 a S5 (protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-1 a SA-15): o curso e os
-- procedimentos da cozinha, os produtos que a Anvisa manda recolher e o caso do cliente que passou mal. Só NUVEM: as tabelas ficam em
-- SO_NUVEM no `backend/edge/sync-daemon.mjs`, e nenhuma tabela que sincroniza ganha coluna. ⚠️ NUVEM antes do merge.
--
-- `alimentos_config`: os ajustes de cada loja que a S1 não tinha (`cozinha_config`, mig 622). Sem linha valem os `default` daqui.
-- `alimentos_funcao`: a função mexe ou não com a comida. A função sem linha aparece como "falta dizer": o Regem não dá palpite.
-- `sst_curso`: o curso de manipulador de cada pessoa. É um treino da Saúde e segurança (mig 632) numa tabela ao lado: a lista de treinos
--   de lá é fechada no banco, e o curso tem o que os outros não têm, as horas e o certificado. A mesma leitura da equipe traz os dois.
-- `alimentos_mandado`: o curso ou o procedimento que foi para Tarefas de uma pessoa, e em que turno. Não vira tarefa da rotina: some
--   sozinho de lá quando o curso é anotado ou quando a pessoa confirma que leu.
-- `alimentos_fora_da_comida`: o dia em que a pessoa não mexe com a comida. SÓ O DIA: o motivo não tem coluna, de propósito.
-- `alimentos_pia`: cada pia de lavar as mãos, com a foto do cartaz.
-- `alimentos_procedimento`: o que a loja respondeu e o texto que ela mudou, antes de assinar. O texto pronto não mora aqui: sai do código.
-- `alimentos_assinatura`: cada versão assinada do manual e dos procedimentos, com o texto inteiro que foi assinado. Quem lê é a equipe,
--   pelo documento controlado (Documentos), que recebe a versão no mesmo toque.
-- `alimentos_pin`: o teto de PIN errado (o PIN nunca é gravado).
--
-- `anvisa_aviso` e `anvisa_leitura`: a lista aberta da Anvisa, só os avisos de alimento dos últimos 24 meses. São da DISTRIBUIÇÃO, sem
--   empresa: uma leitura por dia serve a todas as lojas.
-- `alimentos_recolhido`: o aviso que bate com o que uma loja comprou, pelo produto e pela marca. Um por loja, produto e processo.
-- `alimentos_cruzamento`: quando as compras de cada empresa foram comparadas com a lista, e com que leitura dela. A tela só diz "nada foi
--   recolhido" com esta linha: a lista lida, sem a comparação, não prova nada sobre a loja.
-- `alimentos_lote`: quem conferiu o lote da embalagem, quando, o que leu e o que respondeu.
--
-- `alimentos_caso_passo`: o que a loja já fez no caso do cliente que passou mal. O caso é o do Atendimento.
-- `alimentos_fora_de_venda`: quem tirou um prato de venda, por causa de quê, e quem o pôs de volta com o PIN. A TRAVA não é esta linha: é
--   a pausa do produto com o motivo `Tirado de venda: volta com o PIN` (`common/fora-de-venda.ts`), a que a loja também recebe.
--
-- O que foi anotado não muda nem se apaga: errou, a linha recebe o carimbo de desfeita, com quem desfez, e outra entra. Quem impede é o
-- gatilho da mig 632. Nessas tabelas a loja vai sem chave estrangeira: um "set null" seria uma mudança, e ele a recusaria.
--
-- Idempotente; nada que apague objeto (LIC-171): os gatilhos por `create or replace trigger`. RLS ligada, com a regra por empresa posta
-- pelo bloco do fim (mig 615). Os carimbos são clock_timestamp(): dois da mesma transação não empatam (ERR-379).

set local lock_timeout = '5s';

create table if not exists alimentos_config (
  unidade_id           uuid primary key references unidade(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  -- Quem responde pela cozinha: o curso dela ou dele tem mais assuntos, e é quem assina os procedimentos junto do presidente.
  responsavel_id       uuid references colaborador(id) on delete set null,
  -- De quantos em quantos meses o treino é refeito, onde a regra não diz.
  repetir_meses        smallint not null default 12,
  -- O endereço do curso que a loja escolheu.
  curso_onde           text,
  ler_anvisa           boolean not null default true,
  -- "Passei mal": quem é chamado primeiro no WhatsApp quando ninguém pega o caso.
  quem_chama           text not null default 'gerente',
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  constraint ck_alimentos_config_repetir check (repetir_meses in (6, 12, 24)),
  constraint ck_alimentos_config_onde check (curso_onde is null or (curso_onde ~ '^https?://[^[:space:]]+$' and char_length(curso_onde) <= 300)),
  constraint ck_alimentos_config_quem_chama check (quem_chama in ('gerente', 'presidente', 'os_dois'))
);
alter table alimentos_config enable row level security;

create index if not exists ix_alimentos_config_empresa on alimentos_config (tenant_id);

create table if not exists alimentos_funcao (
  funcao_id            uuid primary key references funcao(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  mexe                 boolean not null,
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text
);
alter table alimentos_funcao enable row level security;

create index if not exists ix_alimentos_funcao_empresa on alimentos_funcao (tenant_id);

create table if not exists sst_curso (
  id                 uuid primary key default gen_random_uuid(),
  -- A ordem em que foi anotado: de dois no mesmo dia, vale o de depois.
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  -- O dia em que terminou e quantas horas teve, como está no certificado.
  dia                date not null,
  horas              numeric(5, 1) not null,
  -- Sem o certificado da escola, o curso não conta onde a regra o pede.
  certificado        boolean not null,
  escola             text,
  -- A repetição da rede: o mesmo toque não grava duas vezes.
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_sst_curso_horas check (horas > 0 and horas <= 999),
  constraint ck_sst_curso_escola check (escola is null or char_length(escola) between 1 and 80)
);
alter table sst_curso enable row level security;

create index if not exists ix_sst_curso_pessoa on sst_curso (tenant_id, colaborador_id);
create unique index if not exists uq_sst_curso_igual on sst_curso (colaborador_id, dia, horas) where desfeito_em is null;
create unique index if not exists uq_sst_curso_pedido on sst_curso (tenant_id, pedido);

create table if not exists alimentos_mandado (
  id                uuid primary key default gen_random_uuid(),
  ordem             bigint generated always as identity,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null,
  colaborador_id    uuid not null references colaborador(id) on delete cascade,
  -- 'curso', ou a chave do procedimento que a pessoa ainda não leu, com a versão.
  o_que             text not null,
  versao            integer,
  -- O endereço do curso, como estava quando foi mandado.
  onde              text,
  -- "Terminar até", e o turno em que passa a aparecer em Tarefas.
  prazo             date,
  para_o_dia        date not null,
  pedido            uuid not null,
  mandado_por       uuid,
  mandado_por_nome  text,
  mandado_em        timestamptz not null default clock_timestamp(),
  constraint ck_alimentos_mandado_o_que check (o_que ~ '^[a-z_]{2,30}$'),
  constraint ck_alimentos_mandado_versao check ((o_que = 'curso') = (versao is null))
);
alter table alimentos_mandado enable row level security;

create index if not exists ix_alimentos_mandado_pessoa on alimentos_mandado (tenant_id, colaborador_id);
create unique index if not exists uq_alimentos_mandado_pedido on alimentos_mandado (tenant_id, pedido, colaborador_id);

create table if not exists alimentos_fora_da_comida (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null,
  colaborador_id   uuid not null references colaborador(id) on delete cascade,
  dia              date not null,
  pedido           uuid not null,
  tirado_por       uuid,
  tirado_por_nome  text,
  tirado_em        timestamptz not null default clock_timestamp(),
  voltou_em        timestamptz,
  voltou_por       uuid,
  voltou_por_nome  text
);
alter table alimentos_fora_da_comida enable row level security;

create index if not exists ix_alimentos_fora_da_comida_dia on alimentos_fora_da_comida (tenant_id, dia);
create unique index if not exists uq_alimentos_fora_da_comida_dia on alimentos_fora_da_comida (colaborador_id, dia) where voltou_em is null;
create unique index if not exists uq_alimentos_fora_da_comida_pedido on alimentos_fora_da_comida (tenant_id, pedido);

create table if not exists alimentos_pia (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  nome             text not null,
  -- A foto do cartaz colado, e de quando ela é.
  foto_ref         text,
  foto_em          timestamptz,
  foto_por         uuid,
  foto_por_nome    text,
  criada_por       uuid,
  criada_por_nome  text,
  criada_em        timestamptz not null default clock_timestamp(),
  atualizado_em    timestamptz not null default clock_timestamp(),
  tirada_em        timestamptz,
  tirada_por       uuid,
  tirada_por_nome  text,
  constraint ck_alimentos_pia_nome check (char_length(btrim(nome)) between 2 and 60),
  constraint ck_alimentos_pia_foto check ((foto_ref is null) = (foto_em is null))
);
alter table alimentos_pia enable row level security;

create index if not exists ix_alimentos_pia_loja on alimentos_pia (tenant_id, unidade_id);
create unique index if not exists uq_alimentos_pia_nome on alimentos_pia (unidade_id, lower(btrim(nome))) where tirada_em is null;

create table if not exists alimentos_procedimento (
  unidade_id           uuid not null references unidade(id) on delete cascade,
  peca                 text not null,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  -- A resposta de cada pergunta que o Regem não sabe sozinho.
  respostas            jsonb not null default '{}'::jsonb,
  -- O texto que a loja mudou à mão, e para qual regra ela o escreveu. Nulos: vale o que o Regem escreve com os dados da loja.
  texto                jsonb,
  regra                text,
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  primary key (unidade_id, peca),
  constraint ck_alimentos_procedimento_peca check (peca ~ '^[a-z_]{2,30}$'),
  constraint ck_alimentos_procedimento_respostas check (jsonb_typeof(respostas) = 'object'),
  constraint ck_alimentos_procedimento_texto check (texto is null or jsonb_typeof(texto) = 'array'),
  constraint ck_alimentos_procedimento_regra check ((texto is null) = (regra is null) and (regra is null or regra in ('br', 'sp')))
);
alter table alimentos_procedimento enable row level security;

create index if not exists ix_alimentos_procedimento_empresa on alimentos_procedimento (tenant_id);

create table if not exists alimentos_assinatura (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null,
  peca               text not null,
  -- A versão do documento que a equipe lê: cada texto novo sobe uma, e a leitura recomeça.
  versao             integer not null,
  -- A regra que valia no dia: a nacional ou a do estado.
  regra              text not null,
  texto              jsonb not null,
  vale_desde         date not null,
  documento_id       uuid not null,
  pedido             uuid not null,
  assinado_por       uuid not null,
  assinado_por_nome  text not null,
  assinado_em        timestamptz not null default clock_timestamp(),
  constraint ck_alimentos_assinatura_peca check (peca ~ '^[a-z_]{2,30}$'),
  constraint ck_alimentos_assinatura_versao check (versao >= 1),
  constraint ck_alimentos_assinatura_regra check (regra in ('br', 'sp')),
  constraint ck_alimentos_assinatura_texto check (jsonb_typeof(texto) = 'array' and jsonb_array_length(texto) >= 1)
);
alter table alimentos_assinatura enable row level security;

create index if not exists ix_alimentos_assinatura_empresa on alimentos_assinatura (tenant_id);
create unique index if not exists uq_alimentos_assinatura_versao on alimentos_assinatura (unidade_id, peca, versao);
create unique index if not exists uq_alimentos_assinatura_pedido on alimentos_assinatura (tenant_id, pedido);

create table if not exists alimentos_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table alimentos_pin enable row level security;

create table if not exists anvisa_aviso (
  processo      text not null,
  -- O nome do produto em letras simples: o mesmo processo traz vários produtos.
  chave         text not null,
  produto       text not null,
  -- Quem fez ou importou, como a Anvisa escreveu. Alguns avisos vêm sem ela.
  empresa       text,
  medida        text not null,
  risco         text,
  publicado_em  date not null,
  primeiro_em   timestamptz not null default clock_timestamp(),
  visto_em      timestamptz not null default clock_timestamp(),
  primary key (processo, chave),
  constraint ck_anvisa_aviso_processo check (char_length(processo) between 1 and 60),
  constraint ck_anvisa_aviso_produto check (char_length(produto) between 1 and 4000)
);
alter table anvisa_aviso enable row level security;

create index if not exists ix_anvisa_aviso_publicado on anvisa_aviso (publicado_em);

create table if not exists anvisa_leitura (
  id             smallint primary key default 1,
  -- A última tentativa, e a última que deu certo (também a que respondeu "nada mudou").
  tentou_em      timestamptz,
  leu_em         timestamptz,
  -- Quantas linhas o arquivo tinha: o de hoje que encolheu demais não vale.
  registros      integer,
  avisos         integer,
  etag           text,
  modificado_em  text,
  -- O motivo curto da última tentativa que não deu certo. Nulo: deu.
  erro           text,
  constraint ck_anvisa_leitura_uma check (id = 1)
);
alter table anvisa_leitura enable row level security;
insert into anvisa_leitura (id) values (1) on conflict (id) do nothing;

create table if not exists alimentos_recolhido (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references empresa(id) on delete cascade,
  unidade_id    uuid not null references unidade(id) on delete cascade,
  item_id       uuid not null references item_estoque(id) on delete cascade,
  processo      text not null,
  marca         text,
  -- Como a Anvisa escreveu cada produto deste processo que bateu com o item.
  textos        jsonb not null default '[]'::jsonb,
  empresa       text,
  medida        text not null,
  risco         text,
  publicado_em  date not null,
  achado_em     timestamptz not null default clock_timestamp(),
  constraint ck_alimentos_recolhido_textos check (jsonb_typeof(textos) = 'array')
);
alter table alimentos_recolhido enable row level security;

create index if not exists ix_alimentos_recolhido_item on alimentos_recolhido (item_id);
create unique index if not exists uq_alimentos_recolhido_igual on alimentos_recolhido (tenant_id, unidade_id, item_id, processo);

create table if not exists alimentos_cruzamento (
  tenant_id  uuid primary key references empresa(id) on delete cascade,
  fez_em     timestamptz not null default clock_timestamp(),
  -- O `leu_em` da lista que foi comparada.
  lista_em   timestamptz not null
);
alter table alimentos_cruzamento enable row level security;

create table if not exists alimentos_lote (
  id                  uuid primary key default gen_random_uuid(),
  ordem               bigint generated always as identity,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  recolhido_id        uuid not null references alimentos_recolhido(id) on delete cascade,
  resposta            text not null,
  -- O código como está na embalagem.
  lote                text,
  foto_ref            text,
  -- A publicação que a pessoa tinha na frente: se a Anvisa publicar de novo, a conferência se refaz.
  publicado_em        date not null,
  dia                 date not null,
  pedido              uuid not null,
  conferido_por       uuid,
  conferido_por_nome  text,
  conferido_em        timestamptz not null default clock_timestamp(),
  constraint ck_alimentos_lote_resposta check (resposta in ('recolhido', 'outro', 'ilegivel')),
  constraint ck_alimentos_lote_codigo check (lote is null or char_length(lote) between 1 and 40)
);
alter table alimentos_lote enable row level security;

create index if not exists ix_alimentos_lote_recolhido on alimentos_lote (recolhido_id, ordem desc);
create unique index if not exists uq_alimentos_lote_pedido on alimentos_lote (tenant_id, pedido);

create table if not exists alimentos_caso_passo (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  chamado_id         uuid not null references atendimento_chamado(id) on delete cascade,
  -- 'mais_de_uma': quem leu a conversa disse que mais de uma pessoa passou mal.
  passo              text not null,
  pedido             uuid not null,
  feito_por          uuid,
  feito_por_nome     text,
  feito_em           timestamptz not null default clock_timestamp(),
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_alimentos_caso_passo_qual check (passo in ('responder', 'separar', 'vigilancia', 'mais_de_uma'))
);
alter table alimentos_caso_passo enable row level security;

create index if not exists ix_alimentos_caso_passo_empresa on alimentos_caso_passo (tenant_id);
create unique index if not exists uq_alimentos_caso_passo_igual on alimentos_caso_passo (chamado_id, passo) where desfeito_em is null;
create unique index if not exists uq_alimentos_caso_passo_pedido on alimentos_caso_passo (tenant_id, pedido);

create table if not exists alimentos_fora_de_venda (
  id               uuid primary key default gen_random_uuid(),
  ordem            bigint generated always as identity,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  -- Uma linha por loja. Vazia: a empresa não tem loja cadastrada.
  unidade_id       uuid,
  produto_id       uuid not null references produto(id) on delete cascade,
  -- O combo sai junto com o prato que ele leva: aqui, o prato.
  por_causa_de     uuid,
  origem           text not null,
  -- O caso do Atendimento ou o aviso da Anvisa.
  origem_id        uuid,
  pedido           uuid not null,
  tirado_por       uuid,
  tirado_por_nome  text,
  tirado_em        timestamptz not null default clock_timestamp(),
  voltou_em        timestamptz,
  voltou_por       uuid,
  voltou_por_nome  text,
  constraint ck_alimentos_fora_de_venda_origem check (origem in ('caso', 'recolhido', 'a_mao') and (origem = 'a_mao') = (origem_id is null))
);
alter table alimentos_fora_de_venda enable row level security;

create index if not exists ix_alimentos_fora_de_venda_origem on alimentos_fora_de_venda (tenant_id, origem_id);
create unique index if not exists uq_alimentos_fora_de_venda_aberto on alimentos_fora_de_venda
  (tenant_id, coalesce(unidade_id, '00000000-0000-0000-0000-000000000000'::uuid), produto_id) where voltou_em is null;
create unique index if not exists uq_alimentos_fora_de_venda_pedido on alimentos_fora_de_venda (tenant_id, pedido, produto_id,
  coalesce(unidade_id, '00000000-0000-0000-0000-000000000000'::uuid));

-- O QUE FOI ANOTADO NÃO MUDA: o gatilho da mig 632. Os nomes são os carimbos, que entram uma vez, sobre o vazio.
create or replace trigger trg_sst_curso_so_carimbo before update on sst_curso
  for each row execute function sst_so_recebe_carimbo('desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_alimentos_mandado_so_carimbo before update on alimentos_mandado
  for each row execute function sst_so_recebe_carimbo();
create or replace trigger trg_alimentos_fora_da_comida_so_carimbo before update on alimentos_fora_da_comida
  for each row execute function sst_so_recebe_carimbo('voltou_em', 'voltou_por', 'voltou_por_nome');
create or replace trigger trg_alimentos_assinatura_so_carimbo before update on alimentos_assinatura
  for each row execute function sst_so_recebe_carimbo();
create or replace trigger trg_alimentos_lote_so_carimbo before update on alimentos_lote
  for each row execute function sst_so_recebe_carimbo();
create or replace trigger trg_alimentos_caso_passo_so_carimbo before update on alimentos_caso_passo
  for each row execute function sst_so_recebe_carimbo('desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_alimentos_fora_de_venda_so_carimbo before update on alimentos_fora_de_venda
  for each row execute function sst_so_recebe_carimbo('voltou_em', 'voltou_por', 'voltou_por_nome');

-- A separação por empresa (mig 615): as tabelas com `tenant_id` ganham a regra pela função. As da Anvisa não têm empresa: são dado
-- público que a tela da loja lê, e a regra delas é daqui, só de leitura. No servidor da loja a função não existe.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'regem_rls') then
    if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'anvisa_aviso' and policyname = 'barreira_so_leitura') then
      create policy barreira_so_leitura on anvisa_aviso for select to regem_rls using (true);
      grant select on table anvisa_aviso to regem_rls;
    end if;
    if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'anvisa_leitura' and policyname = 'barreira_so_leitura') then
      create policy barreira_so_leitura on anvisa_leitura for select to regem_rls using (true);
      grant select on table anvisa_leitura to regem_rls;
    end if;
  end if;
end $$;

do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('alimentos_config', 10), ('alimentos_funcao', 6), ('sst_curso', 15), ('alimentos_mandado', 14), ('alimentos_fora_da_comida', 12),
         ('alimentos_pia', 15), ('alimentos_procedimento', 9), ('alimentos_assinatura', 14), ('alimentos_pin', 5), ('anvisa_aviso', 9),
         ('anvisa_leitura', 8), ('alimentos_recolhido', 12), ('alimentos_cruzamento', 3), ('alimentos_lote', 13), ('alimentos_caso_passo', 12),
         ('alimentos_fora_de_venda', 15)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 14 from pg_indexes x join minhas m on m.nome = x.tablename
         where x.schemaname = current_schema() and x.indexname like 'uq\_%')
union all
select 'os gatilhos do que não muda',
       (select count(*) = 7 from pg_trigger g join pg_class c on c.oid = g.tgrelid join minhas m on c.oid = to_regclass(m.nome)
         where g.tgname = 'trg_' || m.nome || '_so_carimbo' and not g.tgisinternal)
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as catorze tabelas com empresa têm a regra dela, e as da Anvisa, só a leitura.
select 'a regra por empresa',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) filter (where p.policyname = 'barreira_empresa') = 14 and count(*) filter (where p.policyname = 'barreira_so_leitura') = 2
             from pg_policies p join minhas m on m.nome = p.tablename where p.schemaname = current_schema());
