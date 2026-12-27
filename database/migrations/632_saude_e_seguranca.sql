-- @cloud-only
-- 632 — SAÚDE E SEGURANÇA DO TRABALHO, a fase SS1 (protótipo `mockups/regem-saude-e-seguranca.html`, SST-1 a SST-14): o que cada função
-- pede, o exame, os treinos e o equipamento de proteção de cada pessoa. Só NUVEM: as dez tabelas ficam em SO_NUVEM no
-- `backend/edge/sync-daemon.mjs`, e nenhuma tabela que sincroniza ganha coluna. ⚠️ NUVEM antes do merge.
--
-- AQUI SÓ TEM DATA. O motivo de um afastamento e o resultado de um exame não têm coluna nem onde ser escritos: do papel do exame ficam o
-- dia, o tipo e se ele diz que a pessoa pode trabalhar na função. Nenhuma destas tabelas tem texto livre sobre uma pessoa.
--
-- `sst_ajuste`: os ajustes, um conjunto por empresa. Sem linha valem os de fábrica, os mesmos `default` daqui. O aviso nasce desligado.
-- `sst_clinica`: a clínica dos exames, uma por loja.
-- `sst_grupo`: o que o presidente mudou no que um grupo de funções pede. Sem linha valem os de fábrica (`regras-da-saude.ts`).
-- `sst_funcao_grupo`: de que grupo é cada função da loja. A função sem linha aparece como "falta dizer o grupo": o Regem não dá palpite.
-- `sst_exame`: cada exame anotado. O de entrada de quem veio pela Contratação é LIDO de lá (`admissao`, mig 583) e não se repete aqui.
--   Até quando ele vale não tem coluna: é conta (a data mais os meses do grupo).
-- `sst_mudanca`: a função nova que já tem dia marcado. O cadastro da pessoa não é tocado por aqui.
-- `sst_treino`: o extintor, que a pessoa lê e confirma no celular, e as máquinas, que alguém ensina.
-- `sst_entrega`: cada equipamento (com o certificado, o CA) e cada peça do uniforme entregue à pessoa.
-- `sst_papel`: a foto do papel assinado, para a loja que escolheu confirmar assim, e a da lista de um treino.
-- `sst_marcacao`: a mensagem à clínica, com o número dela e quem ia nela. O texto que saiu não fica guardado.
--
-- Quem ficou fora não mora aqui: vem do ponto (`ponto_afastamento`, mig 617), que já não guarda o motivo.
--
-- O que foi anotado não muda nem se apaga: errou, a linha recebe o carimbo de desfeita, com quem desfez, e outra entra. Quem impede é o
-- gatilho. Nessas tabelas a função e a loja vão sem chave estrangeira: um "set null" seria uma mudança, e ele a recusaria.
--
-- Idempotente; nada que apague objeto (LIC-171): os gatilhos por `create or replace trigger`. RLS ligada, com a regra por empresa posta
-- pelo bloco do fim (mig 615).

set local lock_timeout = '5s';

create table if not exists sst_ajuste (
  tenant_id            uuid primary key references empresa(id) on delete cascade,
  lembrar              boolean not null default false,
  -- Quantos dias antes do vencimento sai cada aviso.
  avisar               text not null default '45_15_3',
  -- O exame de rotina: o que o grupo pede, ou todo ano para todos.
  exames               text not null default 'programa',
  -- De quanto em quanto tempo o treino de uma máquina é refeito.
  maquinas             text not null default 'anual',
  -- Como a pessoa confirma que recebeu.
  confirma             text not null default 'celular',
  -- Por quantos anos, depois da saída da pessoa, o que está aqui sobre ela fica guardado.
  guardar_anos         smallint not null default 5,
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  constraint ck_sst_ajuste_avisar check (avisar in ('45_15_3', '30_7', '15')),
  constraint ck_sst_ajuste_exames check (exames in ('programa', 'anual')),
  constraint ck_sst_ajuste_maquinas check (maquinas in ('anual', 'dois_anos', 'quando_mudar')),
  constraint ck_sst_ajuste_confirma check (confirma in ('celular', 'papel')),
  constraint ck_sst_ajuste_guardar check (guardar_anos in (2, 5, 20))
);
alter table sst_ajuste enable row level security;

create table if not exists sst_clinica (
  unidade_id           uuid primary key references unidade(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  nome                 text not null,
  telefone             text,
  email                text,
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  constraint ck_sst_clinica_nome check (char_length(nome) between 1 and 80),
  constraint ck_sst_clinica_contato check (num_nonnulls(telefone, email) >= 1)
);
alter table sst_clinica enable row level security;

create index if not exists ix_sst_clinica_empresa on sst_clinica (tenant_id);

create table if not exists sst_grupo (
  tenant_id            uuid not null references empresa(id) on delete cascade,
  grupo                text not null,
  -- De quantos em quantos meses é o exame de rotina: nunca mais que os 2 anos da norma.
  meses                smallint not null,
  -- 'programa': do programa de riscos da loja. 'seguro': sem ele, o caminho mais seguro.
  origem               text not null,
  -- As máquinas que o grupo usa. O extintor é de todos e não se escreve aqui.
  maquinas             text[] not null default '{}'::text[],
  equipamento          text[] not null default '{}'::text[],
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  primary key (tenant_id, grupo),
  constraint ck_sst_grupo_qual check (grupo in ('cozinha', 'limpeza', 'moto', 'salao')),
  constraint ck_sst_grupo_meses check (meses between 1 and 24),
  constraint ck_sst_grupo_origem check (origem in ('programa', 'seguro')),
  constraint ck_sst_grupo_maquinas check (maquinas <@ array['moedor', 'serra_fita', 'amaciador']::text[]),
  constraint ck_sst_grupo_equipamento check (cardinality(equipamento) <= 20)
);
alter table sst_grupo enable row level security;

create table if not exists sst_funcao_grupo (
  funcao_id            uuid primary key references funcao(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  grupo                text not null,
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  constraint ck_sst_funcao_grupo_qual check (grupo in ('cozinha', 'limpeza', 'moto', 'salao'))
);
alter table sst_funcao_grupo enable row level security;

create index if not exists ix_sst_funcao_grupo_empresa on sst_funcao_grupo (tenant_id);

create table if not exists sst_exame (
  id                 uuid primary key default gen_random_uuid(),
  -- A ordem em que foi anotado: de dois no mesmo dia, vale o de depois.
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  dia                date not null,
  -- Os dois nulos: veio da tela de preencher as datas, onde só se diz o dia.
  tipo               text,
  -- O papel diz que a pessoa pode trabalhar na função. Mais nada do papel entra aqui.
  pode               boolean,
  -- A função para a qual ele foi feito; no de mudança, a nova.
  funcao_id          uuid,
  -- A repetição da rede: o mesmo toque não grava duas vezes.
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_sst_exame_tipo check (tipo in ('entrada', 'rotina', 'volta', 'mudanca', 'saida')),
  constraint ck_sst_exame_papel check ((tipo is null) = (pode is null))
);
alter table sst_exame enable row level security;

create index if not exists ix_sst_exame_pessoa on sst_exame (tenant_id, colaborador_id);
-- Um exame se anota uma vez só, em quantos aparelhos for.
create unique index if not exists uq_sst_exame_igual on sst_exame (colaborador_id, dia, coalesce(tipo, '')) where desfeito_em is null;
create unique index if not exists uq_sst_exame_pedido on sst_exame (tenant_id, pedido, colaborador_id);

create table if not exists sst_mudanca (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  dia                date not null,
  -- Para qual função.
  funcao_id          uuid not null,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  -- "Não vai mais mudar", ou outra data entrou no lugar.
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text
);
alter table sst_mudanca enable row level security;

create index if not exists ix_sst_mudanca_pessoa on sst_mudanca (tenant_id, colaborador_id);
create unique index if not exists uq_sst_mudanca_igual on sst_mudanca (colaborador_id, dia, funcao_id) where desfeito_em is null;
create unique index if not exists uq_sst_mudanca_pedido on sst_mudanca (tenant_id, pedido);

create table if not exists sst_treino (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  treino             text not null,
  -- 'leitura': a pessoa lê no celular dela e toca em "li e entendi". 'pratica': alguém ensinou, e a loja anotou o dia.
  como               text not null,
  -- Na leitura, fica vazio até a pessoa ler.
  dia                date,
  -- O nome de quem ensinou, na prática.
  ensinou            text,
  -- A versão do texto que a pessoa leu.
  licao              smallint,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  -- Quem confirma é a própria pessoa: no celular dela, na página dela ou no papel que ela assinou.
  confirmado_em      timestamptz,
  confirmado_como    text,
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_sst_treino_qual check (treino in ('extintor', 'moedor', 'serra_fita', 'amaciador')),
  constraint ck_sst_treino_ensinou check (char_length(ensinou) between 2 and 60),
  constraint ck_sst_treino_como check (
    (como = 'leitura' and treino = 'extintor' and ensinou is null and licao is not null and (dia is null) = (confirmado_em is null))
    or (como = 'pratica' and dia is not null and ensinou is not null and licao is null)),
  constraint ck_sst_treino_confirmado check ((confirmado_em is null) = (confirmado_como is null)
    and (confirmado_como is null or confirmado_como in ('celular', 'pagina', 'papel')))
);
alter table sst_treino enable row level security;

create index if not exists ix_sst_treino_pessoa on sst_treino (tenant_id, colaborador_id);
-- Ler no celular e ser ensinado por alguém são dois treinos, mesmo no mesmo dia.
create unique index if not exists uq_sst_treino_igual on sst_treino (colaborador_id, treino, como, dia) where desfeito_em is null and dia is not null;
-- A leitura que espera a pessoa é uma só, em quantos toques for.
create unique index if not exists uq_sst_treino_para_ler on sst_treino (colaborador_id, treino) where desfeito_em is null and dia is null;
create unique index if not exists uq_sst_treino_pedido on sst_treino (tenant_id, pedido);

create table if not exists sst_entrega (
  id                 uuid primary key default gen_random_uuid(),
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  peca               text not null,
  -- O nome sem acento e sem maiúscula: a mesma peça escrita de dois jeitos é uma só.
  peca_chave         text not null,
  -- Equipamento de proteção, que tem certificado. A camisa do uniforme não tem.
  protecao           boolean not null,
  -- O número do certificado (CA), como está na etiqueta. Vazio: ninguém disse.
  ca                 text,
  dia                date not null,
  quantidade         smallint not null default 1,
  -- Por que veio no lugar de outra.
  troca_motivo       text,
  pedido             uuid not null,
  anotado_por        uuid,
  anotado_por_nome   text,
  anotado_em         timestamptz not null default clock_timestamp(),
  confirmado_em      timestamptz,
  confirmado_como    text,
  -- Precisa de outra no lugar: desde quando e por quê. Só isto muda depois de gravado, e volta a ficar vazio se foi engano.
  trocar_desde       date,
  trocar_motivo      text,
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  constraint ck_sst_entrega_peca check (char_length(peca) between 1 and 60 and char_length(peca_chave) between 1 and 60),
  constraint ck_sst_entrega_ca check (ca is null or (protecao and ca ~ '^[0-9]{1,6}$')),
  constraint ck_sst_entrega_quantidade check (quantidade between 1 and 50),
  constraint ck_sst_entrega_troca check (troca_motivo in ('furou', 'rasgou', 'quebrou', 'gastou', 'perdeu', 'tamanho')),
  constraint ck_sst_entrega_trocar check ((trocar_desde is null) = (trocar_motivo is null)
    and (trocar_motivo is null or trocar_motivo in ('furou', 'rasgou', 'quebrou', 'gastou', 'perdeu', 'tamanho'))),
  constraint ck_sst_entrega_confirmado check ((confirmado_em is null) = (confirmado_como is null)
    and (confirmado_como is null or confirmado_como in ('celular', 'pagina', 'papel')))
);
alter table sst_entrega enable row level security;

create index if not exists ix_sst_entrega_pessoa on sst_entrega (tenant_id, colaborador_id);
create unique index if not exists uq_sst_entrega_igual on sst_entrega (colaborador_id, peca_chave, dia) where desfeito_em is null;
create unique index if not exists uq_sst_entrega_pedido on sst_entrega (tenant_id, pedido);

create table if not exists sst_papel (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  -- O que a pessoa assinou: a lista de um treino ou o recibo de uma entrega.
  treino_id         uuid references sst_treino(id) on delete cascade,
  entrega_id        uuid references sst_entrega(id) on delete cascade,
  arquivo           bytea not null,
  arquivo_mime      text not null,
  arquivo_bytes     integer not null,
  arquivo_sha256    text not null,
  enviado_por       uuid,
  enviado_por_nome  text,
  enviado_em        timestamptz not null default clock_timestamp(),
  constraint ck_sst_papel_de_que check (num_nonnulls(treino_id, entrega_id) = 1),
  constraint ck_sst_papel_mime check (arquivo_mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  constraint ck_sst_papel_tamanho check (octet_length(arquivo) between 1 and 10485760)
);
alter table sst_papel enable row level security;

create index if not exists ix_sst_papel_empresa on sst_papel (tenant_id);
create unique index if not exists uq_sst_papel_treino on sst_papel (treino_id) where treino_id is not null;
create unique index if not exists uq_sst_papel_entrega on sst_papel (entrega_id) where entrega_id is not null;

create table if not exists sst_marcacao (
  id                uuid primary key default gen_random_uuid(),
  ordem             bigint generated always as identity,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  -- Quem manda escreve "enviar" e este número. Quem vai na mesma mensagem tem o mesmo.
  numero            integer not null,
  unidade_id        uuid not null,
  colaborador_id    uuid not null references colaborador(id) on delete cascade,
  exame             text not null,
  -- O dia que a loja pediu.
  para_o_dia        date not null,
  clinica           text not null,
  por_onde          text not null,
  pedido            uuid not null,
  mandado_por       uuid,
  mandado_por_nome  text,
  mandado_em        timestamptz not null default clock_timestamp(),
  constraint ck_sst_marcacao_numero check (numero > 0),
  constraint ck_sst_marcacao_exame check (exame in ('rotina', 'volta', 'mudanca')),
  constraint ck_sst_marcacao_por_onde check (por_onde in ('whatsapp', 'email'))
);
alter table sst_marcacao enable row level security;

create index if not exists ix_sst_marcacao_pessoa on sst_marcacao (tenant_id, colaborador_id);
create unique index if not exists uq_sst_marcacao_numero on sst_marcacao (tenant_id, numero, colaborador_id);
create unique index if not exists uq_sst_marcacao_pedido on sst_marcacao (tenant_id, pedido, colaborador_id);

-- O QUE FOI ANOTADO NÃO MUDA. Os nomes que o gatilho recebe são os carimbos: entram uma vez, sobre o vazio, e não saem mais. O que vem
-- com "~" na frente muda à vontade (a marca de "precisa trocar"). Qualquer outra diferença é recusada.
create or replace function sst_so_recebe_carimbo() returns trigger language plpgsql as $$
declare
  antes   jsonb := to_jsonb(old);
  agora   jsonb := to_jsonb(new);
  coluna  text;
begin
  -- Sem nome nenhum o gatilho recebe nulo, e nada muda.
  foreach coluna in array coalesce(tg_argv, '{}'::text[]) loop
    if left(coluna, 1) = '~' then
      coluna := substr(coluna, 2);
    elsif jsonb_typeof(antes -> coluna) <> 'null' and (antes -> coluna) is distinct from (agora -> coluna) then
      raise exception '%: o carimbo % não muda depois de gravado', tg_table_name, coluna;
    end if;
    antes := antes - coluna;
    agora := agora - coluna;
  end loop;
  if antes is distinct from agora then
    raise exception '%: o que foi anotado não muda depois de gravado', tg_table_name;
  end if;
  return new;
end;
$$;

create or replace trigger trg_sst_exame_so_carimbo before update on sst_exame
  for each row execute function sst_so_recebe_carimbo('desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_mudanca_so_carimbo before update on sst_mudanca
  for each row execute function sst_so_recebe_carimbo('desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_treino_so_carimbo before update on sst_treino
  for each row execute function sst_so_recebe_carimbo('dia', 'confirmado_em', 'confirmado_como', 'desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_entrega_so_carimbo before update on sst_entrega
  for each row execute function sst_so_recebe_carimbo('confirmado_em', 'confirmado_como', '~trocar_desde', '~trocar_motivo', 'desfeito_em', 'desfeito_por', 'desfeito_por_nome');
create or replace trigger trg_sst_papel_so_carimbo before update on sst_papel
  for each row execute function sst_so_recebe_carimbo();
create or replace trigger trg_sst_marcacao_so_carimbo before update on sst_marcacao
  for each row execute function sst_so_recebe_carimbo();

-- A separação por empresa (mig 615): a regra de cada tabela nova. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('sst_ajuste', 10), ('sst_clinica', 8), ('sst_grupo', 9), ('sst_funcao_grupo', 6), ('sst_exame', 15), ('sst_mudanca', 13),
         ('sst_treino', 18), ('sst_entrega', 22), ('sst_papel', 11), ('sst_marcacao', 14)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 13 from pg_indexes x where x.schemaname = current_schema() and x.indexname like 'uq\_sst\_%')
union all
select 'os gatilhos do que não muda',
       (select count(*) = 6 from pg_trigger g join pg_class c on c.oid = g.tgrelid join minhas m on c.oid = to_regclass(m.nome)
         where g.tgname = 'trg_' || m.nome || '_so_carimbo' and not g.tgisinternal)
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as dez tabelas têm a regra dela.
select 'a regra por empresa nas dez tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 10 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
