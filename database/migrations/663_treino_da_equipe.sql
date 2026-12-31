-- @cloud-only
-- 663 — O TREINO DA EQUIPE E O RESTO DAS REGRAS DO SALÃO, AS FASES ST3 A ST5 (protótipo `mockups/regem-salao-e-treino.html`, ST-1 a ST-14 na
-- opção recomendada): a aula de 2 minutos tirada do procedimento da casa, quem recebe e quem já fez; a foto do certificado do curso que a lei
-- pede; a reclamação de som; e o recado que alguém da loja manda a um colega.
--
-- A AULA SAI SÓ DO PROCEDIMENTO. Aqui fica a aula (o nome, os passos, a pergunta e as três respostas) e de qual procedimento ela saiu, com a
-- marca do texto lido. O procedimento continua onde a casa o escreveu: em Documentos, em POP & Guias ou em Equipe e procedimentos.
--
-- treino_config — uma linha por loja: quantas aulas cada pessoa recebe na semana, e depois de quantos erros iguais no mês o Regem propõe uma.
--
-- treino_aula — a aula. Sem texto (as seis colunas nulas), ela é só a proposta: o motivo e o procedimento. `versao_em` é desde quando o
-- procedimento está como estava quando o texto foi escrito. Mandada antes dele, ela pede "mudou, refazer".
--
-- treino_quem — quem recebe cada aula, e quando fez. QUEM ERROU A PERGUNTA NÃO FICA EM LUGAR NENHUM: não há coluna para isso, nem contagem.
-- `nova_desde`: o primeiro turno de quem entrou na função.
--
-- salao_som — cada reclamação de som, e a hora em que a loja baixou. Nada sobre quem reclamou.
--
-- salao_recado — o recado escrito para um colega, com o número da empresa (o contador das compras, mig 623): a lista da noite e o resumo das
-- cobranças só saem depois de "enviar" e o número. A pessoa lê em Tarefas.
--
-- salao_curso ganha a foto do certificado; salao_config, os três ajustes que faltavam. Nada aqui mexe na Escala nem na conta do cliente.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que apague objeto
-- (LIC-171). RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Cada `alter` antes dos índices (ERR-539). `criado_em` =
-- clock_timestamp() (ERR-379). O "hoje" vem sempre do serviço, no fuso da loja.
set local lock_timeout = '5s';

alter table salao_curso
  add column if not exists foto_ref text;
alter table salao_config
  -- "Mandar o resumo": todo dia, toda segunda ou só na tela.
  add column if not exists avisar_cobrancas text not null default 'semana' check (avisar_cobrancas in ('dia', 'semana', 'tela')),
  -- "Avisar antes de vencer".
  add column if not exists curso_dias smallint not null default 60 check (curso_dias in (60, 30, 15)),
  -- "Conferir a escala": avisa quando um horário fica sem ninguém com o curso.
  add column if not exists conferir_escala boolean not null default true;

create table if not exists treino_config (
  unidade_id        uuid primary key references unidade(id) on delete cascade,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  por_semana        smallint not null default 2 check (por_semana between 1 and 3),
  por_erro          smallint not null default 5 check (por_erro in (3, 5, 8)),
  versao            integer not null default 1,
  mudado_por        uuid,
  mudado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default clock_timestamp()
);
alter table treino_config enable row level security;
create index if not exists ix_treino_config_empresa on treino_config (tenant_id);

create table if not exists treino_aula (
  -- O id nasce na tela, ou sai do motivo quando quem propõe é a rotina: a mesma tentativa é uma linha só (V149).
  id                 uuid primary key,
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  origem             text not null check (origem in ('cozinha', 'documento', 'guia')),
  procedimento_id    text not null check (length(procedimento_id) between 1 and 60),
  procedimento       text not null check (length(procedimento) between 1 and 200),
  -- A marca do texto do procedimento que esta aula leu.
  procedimento_marca text not null check (length(procedimento_marca) between 1 and 80),
  versao_em          timestamptz not null,
  motivo             text not null check (motivo in ('gente', 'erro', 'pedido')),
  erro               text check (erro in ('taxa_no_balcao', 'sem_pedir', 'comanda_perdida', 'faltou_item')),
  erro_quantos       integer check (erro_quantos > 0),
  -- As funções a que ela serve. Vazio: a equipe toda. Quem entra nelas depois recebe também, enquanto `novos` valer.
  funcoes            uuid[] not null default '{}',
  novos              boolean not null default true,
  nome               text check (length(nome) between 3 and 60),
  passos             text[] check (cardinality(passos) between 1 and 5 and array_position(passos, null) is null),
  passo_certo        smallint check (passo_certo between 0 and 4),
  pergunta           text check (length(pergunta) between 5 and 120),
  certa              text check (length(certa) between 1 and 60),
  erradas            text[] check (cardinality(erradas) = 2 and array_position(erradas, null) is null),
  escrita_por        text check (escrita_por in ('ia', 'pessoa')),
  -- A vez da IA: se alguém pediu e ela ainda escreve, quando começou, e quantas vezes ela já tentou esta aula.
  ia_escrevendo      boolean not null default false,
  ia_em              timestamptz,
  ia_tentativas      smallint not null default 0,
  versao             integer not null default 1,
  criada_por         uuid,
  criada_por_nome    text,
  criado_em          timestamptz not null default clock_timestamp(),
  updated_at         timestamptz not null default clock_timestamp(),
  mandada_em         timestamptz,
  mandada_por        uuid,
  mandada_por_nome   text,
  apagada_em         timestamptz,
  apagada_por        uuid,
  apagada_por_nome   text,
  constraint ck_treino_aula_texto check (num_nonnulls(nome, passos, passo_certo, pergunta, certa, erradas, escrita_por) in (0, 7)),
  constraint ck_treino_aula_mandada check (mandada_em is null or nome is not null),
  constraint ck_treino_aula_erro check ((motivo = 'erro') = (erro is not null and erro_quantos is not null))
);
alter table treino_aula enable row level security;
create index if not exists ix_treino_aula_loja on treino_aula (unidade_id, ordem) where apagada_em is null;
-- O teto do dia da IA conta as tentativas de hoje da empresa.
create index if not exists ix_treino_aula_empresa on treino_aula (tenant_id, ia_em);

create table if not exists treino_quem (
  aula_id         uuid not null references treino_aula(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  nova_desde      date,
  feito_em        timestamptz,
  -- "Lembrar quem falta": ela passa a ser a primeira da fila desta pessoa.
  lembrado_em     timestamptz,
  criado_em       timestamptz not null default clock_timestamp(),
  primary key (aula_id, colaborador_id)
);
alter table treino_quem enable row level security;
create index if not exists ix_treino_quem_pessoa on treino_quem (colaborador_id, feito_em);
create index if not exists ix_treino_quem_empresa on treino_quem (tenant_id);

create table if not exists salao_som (
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  reclamou_em      timestamptz not null,
  por              uuid,
  por_nome         text,
  baixou_em        timestamptz,
  baixou_por       uuid,
  baixou_por_nome  text,
  desfeito_em      timestamptz,
  criado_em        timestamptz not null default clock_timestamp(),
  constraint ck_salao_som_baixou check (baixou_em is null or baixou_em >= reclamou_em)
);
alter table salao_som enable row level security;
create index if not exists ix_salao_som_loja on salao_som (unidade_id, reclamou_em desc) where desfeito_em is null;
create index if not exists ix_salao_som_empresa on salao_som (tenant_id);

create table if not exists salao_recado (
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  numero            integer not null check (numero > 0),
  tipo              text not null check (tipo in ('lista', 'cobrancas', 'pergunta', 'curso')),
  -- De que noite, de que semana, de que cobrança ou de que curso ele fala.
  sobre             text not null check (length(sobre) between 1 and 120),
  para_id           uuid not null references colaborador(id) on delete cascade,
  texto             text not null check (length(texto) between 1 and 1500),
  -- A marca do que a loja estava vendo quando o texto foi escrito: mudou, a pessoa confere de novo antes de mandar.
  marca             text not null check (length(marca) between 1 and 80),
  criado_por        uuid,
  criado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  mandado_em        timestamptz,
  mandado_por       uuid,
  mandado_por_nome  text,
  visto_em          timestamptz,
  constraint ck_salao_recado_visto check (visto_em is null or mandado_em is not null)
);
alter table salao_recado enable row level security;
create unique index if not exists uq_salao_recado_numero on salao_recado (tenant_id, numero);
create index if not exists ix_salao_recado_para on salao_recado (para_id, mandado_em desc) where mandado_em is not null;
create index if not exists ix_salao_recado_sobre on salao_recado (unidade_id, tipo, sobre);

comment on table treino_config is 'Treino da equipe (mig 663): quantas aulas por pessoa na semana, e depois de quantos erros iguais propor uma';
comment on table treino_aula is 'Treino da equipe (mig 663): a aula de 2 minutos, tirada de um procedimento da casa';
comment on table treino_quem is 'Treino da equipe (mig 663): quem recebe cada aula e quando fez. Quem errou a pergunta não é guardado';
comment on table salao_som is 'Regras do salão (mig 663): cada reclamação de som e a hora em que a loja baixou';
comment on table salao_recado is 'Regras do salão (mig 663): o recado numerado de alguém da loja a um colega';
comment on column salao_curso.foto_ref is 'A foto do certificado (mig 663). Nula: ninguém guardou, ou saiu com a anotação desfeita';

-- A separação por empresa dentro do banco (mig 615): as tabelas novas recebem a regra. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (values ('treino_config', 9), ('treino_aula', 35), ('treino_quem', 7), ('salao_som', 11), ('salao_recado', 16))
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'as quatro colunas novas do salão',
       (select count(*) = 4 from information_schema.columns i where i.table_schema = current_schema()
         and (i.table_name, i.column_name) in (('salao_curso', 'foto_ref'), ('salao_config', 'avisar_cobrancas'), ('salao_config', 'curso_dias'), ('salao_config', 'conferir_escala')))
union all
select 'o número do recado não se repete na empresa', to_regclass('uq_salao_recado_numero') is not null
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as cinco tabelas têm a regra dela.
select 'a regra por empresa nas cinco tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 5 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
