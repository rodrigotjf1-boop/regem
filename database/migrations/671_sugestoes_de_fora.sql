-- @cloud-only
-- 671 — AS SUGESTÕES DOS OUTROS SISTEMAS CHEGAM AO MISTER (o que faltava da AG5, lado do Regem; o Padrão DMS, §15.6): o Orzuni, o GoGeM, o
-- RegeMBoard e o RegemCast mandam ao Regem o que VIRAM (um item fora do ar no iFood, um totem ou uma TV parada, uma campanha esperando
-- aprovação), sempre em campos, nunca um texto pronto nem uma ordem. O Regem confere, decide se avisa, e quem decide é a pessoa.
--
-- 1. Um escopo novo nas duas travas de escopo, a do acesso (`integracao_token_loja`) e a do código de autorização (`integracao_autorizacao`), a MESMA
--    lista de `escopos.ts`: `mister.propostas.enviar`, opcional e desligada na autorização. Os `check` novos CONTÊM os antigos: toda linha que já existe
--    continua valendo.
--
-- 2. `sugestao_de_fora` — uma linha por situação, achada pela CHAVE que o sistema dá a ela (única por empresa, sistema e chave): a repetição da rede e a
--    leitura nova caem na mesma linha.
--      • `conteudo`: só os fatos e as opções que o Regem conhece, como a pessoa os vê. `marca`: a impressão dele. O "sim" dado a uma marca que mudou não
--        faz nada, e a pessoa vê o de agora.
--      • `numero` e `lido_em`: a última vez que o sistema mandou, e quando ele leu. A que chega atrasada não volta a situação para trás.
--      • `grupo` e `agrupada_em`: várias na mesma hora, na mesma loja, são UM aviso. Sem grupo: desta vez, ainda não se avisou ninguém. `agrupada_em` fica
--        quando a situação volta a acontecer: é o que impede um aparelho que liga e desliga de avisar a cada vez.
--      • `situacao`: aberta, feita, recusada, encerrada (com o `motivo`), vencida ou nao_deu. Quem decidiu fica pelo número da pessoa, nunca o nome.
--      • `pedida_em`, `pedida_por` e `efeito`: alguém tocou, e a resposta do aplicativo ainda não chegou.
--      • `mostrada_marca`, `mostrada_a` e `mostrada_em`: o conteúdo de agora, mostrado a quem tocou no de antes.
--    Sai 90 dias depois de fechada.
--
-- 3. `sugestao_de_fora_recusa` — o que a porta recusou e a DMS precisa saber (um sistema pedindo o que não é dele, ou falando de outra empresa): só a
--    contagem por dia, sistema, tipo e motivo. Sem empresa, sem loja e sem nada do que veio.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente. RLS ligada, com a regra por empresa
-- posta pelo bloco do fim (mig 615). `criada_em` = clock_timestamp() (ERR-379).
-- ⚠️ Troca as restrições de escopo (`drop constraint if exists` + `add constraint`), como a 603: um `check` não se altera no lugar. Pelo MCP, tenta-se UMA
-- vez; se vier `declined` (LIC-171, ERR-225), vai pelo SQL Editor do Supabase. Aplicar na NUVEM antes do merge.
set local lock_timeout = '5s';

do $$
begin
  if to_regclass(current_schema() || '.integracao_token_loja') is null or to_regclass(current_schema() || '.integracao_autorizacao') is null then
    raise exception 'A 671 depende da 295 (tokens) e da 303 (autorização): aplique-as antes.';
  end if;
end $$;

alter table integracao_token_loja drop constraint if exists ck_integracao_token_loja_escopos;
alter table integracao_token_loja add constraint ck_integracao_token_loja_escopos check (
  cardinality(escopos) > 0
  and escopos <@ array['pedidos.ler', 'clientes.telefone.ler', 'custos.ler',
                       'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler',
                       'cupons.criar', 'clientes.ler', 'vendas.99food.ler',
                       'catalogo.ler', 'fichas.ler', 'producao.ler',
                       'totem.catalogo.ler', 'totem.produtos.pausar', 'totem.vendas.lancar',
                       'catalogo.ifood.ler', 'atendimento.canais.ler',
                       'catalogo.disponibilidade.ler', 'clientes.audiencias.ler',
                       'marketing.resumo.enviar', 'marketing.plano.atender',
                       'mister.propostas.enviar']::text[]
);

alter table integracao_autorizacao drop constraint if exists ck_integracao_autorizacao_escopos;
alter table integracao_autorizacao add constraint ck_integracao_autorizacao_escopos check (
  cardinality(escopos) > 0
  and escopos <@ array['pedidos.ler', 'clientes.telefone.ler', 'custos.ler',
                       'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler',
                       'cupons.criar', 'clientes.ler', 'vendas.99food.ler',
                       'catalogo.ler', 'fichas.ler', 'producao.ler',
                       'totem.catalogo.ler', 'totem.produtos.pausar', 'totem.vendas.lancar',
                       'catalogo.ifood.ler', 'atendimento.canais.ler',
                       'catalogo.disponibilidade.ler', 'clientes.audiencias.ler',
                       'marketing.resumo.enviar', 'marketing.plano.atender',
                       'mister.propostas.enviar']::text[]
);

create table if not exists sugestao_de_fora (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  -- Nula: é da empresa inteira (o RegemCast).
  unidade_id       uuid references unidade(id) on delete cascade,
  produto          text not null check (produto ~ '^[a-z]{3,20}$'),
  chave            text not null check (char_length(chave) between 3 and 420),
  tipo             text not null check (tipo ~ '^[a-z_]{2,40}\.[a-z_]{2,40}$'),
  versao           smallint not null check (versao between 1 and 999),
  regra            text not null check (char_length(regra) between 1 and 200),
  numero           text not null check (char_length(numero) between 1 and 100),
  conteudo         jsonb not null check (jsonb_typeof(conteudo) = 'object' and pg_column_size(conteudo) < 16384),
  marca            text not null check (marca ~ '^[0-9a-f]{64}$'),
  lido_em          timestamptz not null,
  recebida_em      timestamptz not null default clock_timestamp(),
  criada_em        timestamptz not null default clock_timestamp(),
  -- Quando esta vez começou: a que fechou e voltou a acontecer abre de novo, na mesma linha.
  aberta_em        timestamptz not null default clock_timestamp(),
  -- A última vez que o conteúdo ou a situação mudou.
  mexida_em        timestamptz not null default clock_timestamp(),
  vence_em         timestamptz not null,
  grupo            uuid,
  agrupada_em      timestamptz,
  situacao         text not null default 'aberta' check (situacao in ('aberta', 'feita', 'recusada', 'encerrada', 'vencida', 'nao_deu')),
  motivo           text check (motivo ~ '^[a-z_]{3,40}$'),
  efeito           text check (efeito ~ '^[a-z_]{3,40}$'),
  pedida_em        timestamptz,
  pedida_por       uuid,
  decidida_em      timestamptz,
  decidida_por     uuid,
  fechada_em       timestamptz,
  mostrada_marca   text check (mostrada_marca ~ '^[0-9a-f]{64}$'),
  mostrada_a       uuid,
  mostrada_em      timestamptz,
  constraint ck_sugestao_de_fora_fechada check ((situacao = 'aberta') = (fechada_em is null)),
  constraint ck_sugestao_de_fora_grupo check (grupo is null or agrupada_em is not null),
  constraint ck_sugestao_de_fora_pedida check ((pedida_em is null) = (pedida_por is null)),
  constraint ck_sugestao_de_fora_mostrada check ((mostrada_marca is null) = (mostrada_em is null))
);
-- A mesma situação é uma linha só, também quando dois pedidos chegam juntos (V24).
create unique index if not exists uq_sugestao_de_fora_chave on sugestao_de_fora (tenant_id, produto, chave);
-- As abertas da empresa e da loja: o teto, o grupo, o aviso e a conversa.
create index if not exists ix_sugestao_de_fora_abertas on sugestao_de_fora (tenant_id, unidade_id, tipo) where situacao = 'aberta';
-- As rotinas: o prazo das abertas, o último aviso da loja, e a guarda de 90 dias.
create index if not exists ix_sugestao_de_fora_vence on sugestao_de_fora (vence_em) where situacao = 'aberta';
create index if not exists ix_sugestao_de_fora_agrupada on sugestao_de_fora (agrupada_em) where agrupada_em is not null;
create index if not exists ix_sugestao_de_fora_fechada on sugestao_de_fora (fechada_em) where fechada_em is not null;
alter table sugestao_de_fora enable row level security;

create table if not exists sugestao_de_fora_recusa (
  dia        date not null,
  produto    text not null check (produto ~ '^[a-z]{3,20}$'),
  tipo       text not null check (char_length(tipo) between 3 and 81),
  motivo     text not null check (motivo in ('outro_produto', 'outra_empresa', 'tipo_de_outro', 'efeito_fora_do_tipo', 'nivel_mais_fraco')),
  quantas    integer not null default 1 check (quantas > 0),
  ultima_em  timestamptz not null default clock_timestamp(),
  primary key (dia, produto, tipo, motivo)
);
alter table sugestao_de_fora_recusa enable row level security;

comment on table sugestao_de_fora is 'O que os outros sistemas da DMS viram e mandaram ao Mister (mig 671): uma linha por situação; só nuvem; sai 90 dias depois de fechada';
comment on table sugestao_de_fora_recusa is 'O que a porta das sugestões recusou (mig 671): só a contagem por dia, sistema, tipo e motivo, para o console da DMS; só nuvem; sai com 90 dias';

-- A separação por empresa dentro do banco (mig 615): a tabela nova recebe a regra. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with ns as (select oid from pg_namespace where nspname = current_schema()),
     def as (
       select c.conname, pg_get_constraintdef(c.oid) as d from pg_constraint c
        where c.connamespace = (select oid from ns) and c.conname in ('ck_integracao_token_loja_escopos', 'ck_integracao_autorizacao_escopos')
     ),
     minhas(nome, colunas) as (values ('sugestao_de_fora', 30), ('sugestao_de_fora_recusa', 6))
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'as duas travas aceitam mister.propostas.enviar (e as permissões de antes)',
       (select count(*) = 2 from def where d like '%mister.propostas.enviar%' and d like '%marketing.plano.atender%' and d like '%pedidos.ler%')
union all
select 'a mesma situação é uma linha só', to_regclass('uq_sugestao_de_fora_chave') is not null
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), a tabela tem a regra dela. A contagem das recusas não é de empresa nenhuma.
select 'a regra por empresa',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or exists (select 1 from pg_policies p where p.schemaname = current_schema() and p.tablename = 'sugestao_de_fora' and p.policyname = 'barreira_empresa');
