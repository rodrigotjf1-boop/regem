-- @cloud-only
-- 541_marketing_resumo.sql — o Regem RECEBE o resumo do marketing do Liame (PC11a do `docs/plano-mister-marketing.md`,
-- aprovado pelo dono em 28/11/2026 com o protótipo P49 e as decisões D-PC-40 a D-PC-49 na recomendada).
--
-- O QUE ENTRA
--   1. Um escopo novo nas duas travas de escopo — a do acesso/ligação (`integracao_token_loja`, migs 295/302/315/323/374/
--      398/429/483) e a do código de autorização (`integracao_autorizacao`, migs 303/323/374/398/429/483), a MESMA lista de
--      `escopos.ts`:
--        • `marketing.resumo.enviar` — `POST /integracao/marketing/resumo`: o Liame grava no Regem o resumo do marketing da
--          loja (os números do plano de conteúdo, das postagens e das campanhas, as sugestões e os avisos), só para o Mister
--          ler. A primeira escrita do Liame no Regem que não é cupom; opcional e desligada na autorização (D-PC-40).
--      Os `check` novos CONTÊM os antigos: toda linha que já existe continua valendo (o `add constraint` confere cada linha e
--      recusa o arquivo inteiro se alguma não couber).
--   2. A tabela `marketing_resumo`: um resumo por loja ligada, tipo e referência (D-PC-42).
--        • a loja é a da ligação (`tenant_id`, `unidade_id`, `cliente`): a ligação de uma loja com o Liame é UMA por vez, mas
--          o id dela muda a cada nova autorização (a troca revoga o acesso antigo e cria outro). Por isso a chave única é a
--          loja + o aplicativo + o tipo + a referência, e `ligacao_id` guarda só o acesso que gravou por último;
--        • `tipo`: `semana` (o resumo da segunda), `dia` (a atualização diária) ou `aviso` (um aviso do Liame, aberto ou
--          fechado pela mesma referência); `referencia`: o dia (AAAA-MM-DD) no resumo e na atualização, a chave do aviso;
--        • `gerado_em`: a hora em que o Liame gerou — vence o mais novo (gravação condicional); `recebido_em`:
--          `clock_timestamp()` (V9: a hora real da gravação, nunca a da transação);
--        • `blocos`: o conteúdo conferido pelo formato (só números agregados, os links do Liame e as sugestões); `situacao_aviso`
--          só no tipo aviso; `conteudo_hash`: o resumo do corpo (a repetição igual responde o que a primeira fez);
--        • `sem_permissao_desde`: a rotina diária marca quando a loja perdeu o acesso com a permissão (revogou, tirou a
--          permissão, loja ou empresa apagada) e apaga 30 dias depois; com 13 meses pela hora de geração, apaga também
--          (D-PC-49). As duas condições têm índice (V84).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas da 295 e da 303 nunca existem lá; `marketing_resumo` fica
--    em SO_NUVEM no `sync-daemon.mjs`, V21). RLS ligada e SEM política (como a 519 e a 522): a API grava com o dono.
-- ⚠️ Troca as restrições (`drop constraint if exists` + `add constraint`): vai pelo SQL EDITOR do Supabase, não pelo MCP (que
--    recusa instrução com `drop` — LIC-171, ERR-225), como a 374, a 398, a 429 e a 483. Aplicar na NUVEM ANTES do merge. É uma
--    transação só no SQL Editor; o `lock_timeout` faz a migration desistir sem mudar nada se a tabela estiver presa.
--    Idempotente (rodar de novo não muda nada). Nada em tabela quente.
set local lock_timeout = '5s';

do $$
begin
  if to_regclass(current_schema() || '.integracao_token_loja') is null
     or to_regclass(current_schema() || '.integracao_autorizacao') is null then
    raise exception 'A 541 depende da 295 (tokens) e da 303 (autorização): aplique-as antes.';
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
                       'marketing.resumo.enviar']::text[]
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
                       'marketing.resumo.enviar']::text[]
);

create table if not exists marketing_resumo (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid not null references unidade(id) on delete cascade,
  cliente              text not null,                                  -- o aplicativo da ligação (o Liame)
  ligacao_id           uuid not null,                                  -- o acesso que gravou por último (muda a cada autorização)
  tipo                 text not null,                                  -- semana | dia | aviso
  referencia           text not null,                                  -- AAAA-MM-DD (semana, dia) ou a chave do aviso
  periodo_de           date,
  periodo_ate          date,
  formato              smallint not null,                              -- a versão do formato do corpo
  gerado_em            timestamptz not null,                           -- a hora em que o Liame gerou: vence o mais novo
  recebido_em          timestamptz not null default clock_timestamp(), -- a hora real da gravação (V9)
  blocos               jsonb not null,                                 -- o conteúdo conferido (só agregados, links do Liame, sugestões)
  situacao_aviso       text,                                           -- aberto | fechado (só no tipo aviso)
  conteudo_hash        text not null,                                  -- o resumo do corpo: a repetição igual devolve o mesmo
  sem_permissao_desde  timestamptz,                                    -- a loja perdeu o acesso com a permissão: sai em 30 dias
  constraint ck_marketing_resumo_tipo check (tipo in ('semana', 'dia', 'aviso')),
  constraint ck_marketing_resumo_cliente check (cliente ~ '^[a-z][a-z0-9_-]{1,39}$'),
  constraint ck_marketing_resumo_referencia check (char_length(referencia) between 1 and 80),
  constraint ck_marketing_resumo_periodo check (
    (tipo = 'aviso' and periodo_de is null and periodo_ate is null)
    or (tipo <> 'aviso' and periodo_de is not null and periodo_ate is not null and periodo_de <= periodo_ate)
  ),
  constraint ck_marketing_resumo_aviso check (
    (tipo = 'aviso' and situacao_aviso in ('aberto', 'fechado')) or (tipo <> 'aviso' and situacao_aviso is null)
  ),
  constraint ck_marketing_resumo_formato check (formato >= 1),
  constraint ck_marketing_resumo_blocos check (jsonb_typeof(blocos) = 'object'),
  constraint ck_marketing_resumo_hash check (conteudo_hash ~ '^[0-9a-f]{64}$')
);
-- Idempotente pela loja ligada, o tipo e a referência (V24): o envio repetido nunca vira duas linhas.
create unique index if not exists uq_marketing_resumo_chave on marketing_resumo (tenant_id, unidade_id, cliente, tipo, referencia);
-- O Mister (PC11b): o mais novo de cada tipo, por loja.
create index if not exists ix_marketing_resumo_loja on marketing_resumo (tenant_id, unidade_id, tipo, gerado_em desc);
-- A rotina: os 13 meses pela hora de geração…
create index if not exists ix_marketing_resumo_gerado on marketing_resumo (gerado_em);
-- …e os 30 dias depois de a loja perder a permissão (só as linhas marcadas: o índice fica pequeno).
create index if not exists ix_marketing_resumo_sem_permissao on marketing_resumo (sem_permissao_desde)
  where sem_permissao_desde is not null;
alter table marketing_resumo enable row level security;

comment on table marketing_resumo is
  'O resumo do marketing que o Liame manda (mig 541, PC11a): um por loja ligada, tipo e referência; só nuvem; sai com 13 meses ou 30 dias depois de a loja perder a permissão';

-- Conferência no MESMO Run: todas as linhas têm de vir com `ok = true`. (Procura só neste schema: o banco de teste tem
-- outros schemas com os mesmos nomes.)
with ns as (select oid from pg_namespace where nspname = current_schema()),
     def as (
       select c.conname, pg_get_constraintdef(c.oid) as d from pg_constraint c
        where c.connamespace = (select oid from ns)
          and c.conname in ('ck_integracao_token_loja_escopos', 'ck_integracao_autorizacao_escopos')
     ),
     tab as (
       select c.oid, c.relrowsecurity from pg_class c
        where c.relnamespace = (select oid from ns) and c.relname = 'marketing_resumo' and c.relkind = 'r'
     )
select 'token: aceita marketing.resumo.enviar (e os de antes)' as objeto,
       coalesce((select d like '%marketing.resumo.enviar%' and d like '%clientes.audiencias.ler%' and d like '%pedidos.ler%'
                   from def where conname = 'ck_integracao_token_loja_escopos'), false) as ok
union all
select 'autorização: aceita marketing.resumo.enviar (e os de antes)',
       coalesce((select d like '%marketing.resumo.enviar%' and d like '%clientes.audiencias.ler%' and d like '%pedidos.ler%'
                   from def where conname = 'ck_integracao_autorizacao_escopos'), false)
union all
select 'marketing_resumo: a tabela, com RLS', coalesce((select relrowsecurity from tab), false)
union all
select 'marketing_resumo: as 16 colunas',
       (select count(*) = 16 from information_schema.columns
         where table_schema = current_schema() and table_name = 'marketing_resumo')
union all
select 'marketing_resumo: recebido_em com clock_timestamp()',
       coalesce((select column_default like '%clock_timestamp()%' from information_schema.columns
                  where table_schema = current_schema() and table_name = 'marketing_resumo' and column_name = 'recebido_em'), false)
union all
select 'marketing_resumo: o índice único (loja, aplicativo, tipo, referência)',
       exists (select 1 from pg_index i join pg_class x on x.oid = i.indexrelid
                where i.indrelid = (select oid from tab) and x.relname = 'uq_marketing_resumo_chave' and i.indisunique)
union all
select 'marketing_resumo: os índices da leitura e da rotina',
       (select count(*) = 3 from pg_class x join pg_index i on i.indexrelid = x.oid
         where i.indrelid = (select oid from tab)
           and x.relname in ('ix_marketing_resumo_loja', 'ix_marketing_resumo_gerado', 'ix_marketing_resumo_sem_permissao'));
