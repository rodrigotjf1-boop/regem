-- @cloud-only
-- 669 — A LOJA COMPARADA COM O GOOGLE (fase VI2; protótipo `mockups/regem-ia-do-dono.html`) E A LALAMOVE COMO SEGUNDO SERVIÇO DE ENTREGA (fase EF3;
-- protótipo `mockups/regem-entregador-de-fora.html`).
--
-- assistente_google — o que se leu do Perfil da Empresa de cada loja: o horário, os feriados e o telefone, já em palavras do Regem. Uma linha por loja
-- ligada, presa à ligação (`avaliacao_google`, mig 647): desligar o Google apaga o que se leu. O Google deixa guardar por 30 dias, e a rotina tira antes de
-- fazer 31. A falha desta leitura mora aqui, e não na ligação: uma recusa da porta de informações nunca para a leitura das avaliações. Em `deixados`, a
-- diferença que o presidente deixou como está (o Google com a hora do balcão, o cadastro com a da entrega): só uma marca dos dois lados, quem e quando.
-- Nada do que o Google mostra fica ali, e por isso ela não sai com a leitura: mudou um dos dois lados, a marca não serve mais, e a diferença volta.
-- assistente_google_correcao — cada correção que o presidente mandou ao Google, com o PIN. O id nasce na tela: a mesma tentativa é uma só. Guarda o que foi
-- mandado, que é do cadastro do Regem; o que estava no Google antes não fica escrito em lugar nenhum.
--
-- As tabelas `entrega_fora_*` (mig 656) já aceitam a Lalamove; ela pede quatro coisas que o iFood não pede:
--   entrega_fora_servico — a credencial é de cada loja (a conta da Lalamove é pré-paga, uma por loja). Entra pelo console da distribuição, cifrada, e nenhuma
--     rota a devolve: a tela só vê os 4 últimos da chave, e só no console.
--   entrega_fora_preco.paradas — o número que ela dá a cada ponto na cotação, e que o chamado tem de repetir.
--   entrega_fora_corrida.desistiu_em — o entregador que aceitou e desistiu: ela procura outro, e a corrida volta a esperar.
--   entrega_fora_corrida_pedido.prev_chega_em — com dois pedidos na mesma corrida, cada cliente tem a sua hora.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Idempotente; nada que apague objeto (LIC-171). RLS
-- ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Os carimbos são clock_timestamp() (ERR-379).
set local lock_timeout = '5s';

create table if not exists assistente_google (
  unidade_id   uuid primary key references avaliacao_google(unidade_id) on delete cascade,
  tenant_id    uuid not null references empresa(id) on delete cascade,
  -- O perfil que foi lido: trocado na ligação, o que está aqui não vale mais.
  perfil       text not null,
  visto        jsonb check (visto is null or jsonb_typeof(visto) = 'object'),
  lida_em      timestamptz,
  -- Quando a rotina volta a olhar esta loja. A vez se reserva aqui.
  avaliar_em   timestamptz not null default clock_timestamp(),
  falha        text check (falha in ('esperando', 'acesso', 'fora')),
  deixados     jsonb not null default '{}' check (jsonb_typeof(deixados) = 'object'),
  constraint ck_assistente_google_leitura check ((visto is null) = (lida_em is null))
);
alter table assistente_google enable row level security;
create index if not exists ix_assistente_google_empresa on assistente_google (tenant_id);
create index if not exists ix_assistente_google_vez on assistente_google (avaliar_em);
create index if not exists ix_assistente_google_lida on assistente_google (lida_em) where lida_em is not null;

create table if not exists assistente_google_correcao (
  id             uuid primary key,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  unidade_id     uuid not null references unidade(id) on delete cascade,
  item           text not null check (item in ('horario', 'feriado', 'telefone')),
  -- Como ficou, escrito para a pessoa; e o mesmo em dados, para conferir na leitura seguinte.
  dito           text not null check (length(dito) between 1 and 600),
  para           jsonb not null check (jsonb_typeof(para) = 'object'),
  situacao       text not null default 'mandando' check (situacao in ('mandando', 'mandada', 'incerta', 'recusada', 'confirmada', 'nao_mudou')),
  motivo         text check (motivo in ('acesso', 'esperando', 'fora', 'texto', 'sumiu')),
  por            uuid not null,
  criado_em      timestamptz not null default clock_timestamp(),
  conferida_em   timestamptz,
  constraint ck_assistente_google_correcao_motivo check ((situacao = 'recusada') = (motivo is not null))
);
alter table assistente_google_correcao enable row level security;
create index if not exists ix_assistente_google_correcao_empresa on assistente_google_correcao (tenant_id);
create index if not exists ix_assistente_google_correcao_loja on assistente_google_correcao (unidade_id, criado_em desc);
-- Uma por vez em cada item da loja: dois cliques juntos não mandam duas.
create unique index if not exists uq_assistente_google_correcao_indo on assistente_google_correcao (unidade_id, item) where situacao = 'mandando';

comment on table assistente_google is 'Assistentes de IA (mig 669): o que se leu do Perfil da Empresa de cada loja no Google. Sai em 30 dias';
comment on table assistente_google_correcao is 'Assistentes de IA (mig 669): o que o presidente mandou corrigir no Google, com o PIN, e se pegou';

-- ── A Lalamove ──────────────────────────────────────────────────────────────────────────

alter table entrega_fora_servico add column if not exists credencial text;
alter table entrega_fora_servico add column if not exists credencial_final text;
alter table entrega_fora_servico add column if not exists ambiente text;
alter table entrega_fora_servico add column if not exists credencial_em timestamptz;
alter table entrega_fora_servico add column if not exists credencial_por text;
alter table entrega_fora_preco add column if not exists paradas text[] not null default '{}';
alter table entrega_fora_corrida add column if not exists desistiu_em timestamptz;
alter table entrega_fora_corrida_pedido add column if not exists prev_chega_em timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ck_entrega_fora_servico_credencial' and conrelid = 'entrega_fora_servico'::regclass) then
    -- Nunca em texto puro, e nunca pela metade.
    alter table entrega_fora_servico add constraint ck_entrega_fora_servico_credencial check (
      (credencial is null and credencial_final is null and ambiente is null and credencial_em is null)
      or (credencial like 'v1:%' and credencial_final is not null and ambiente in ('producao', 'teste') and credencial_em is not null));
  end if;
end $$;
comment on column entrega_fora_servico.credencial is 'A chave e o segredo da Lalamove desta loja (mig 669), cifrados. Entram e saem só pelo console da distribuição';

-- A separação por empresa dentro do banco (mig 615): as tabelas novas recebem a regra. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (values ('assistente_google', 8), ('assistente_google_correcao', 11))
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'desligar o Google apaga o que se leu',
       exists (select 1 from pg_constraint k where k.conrelid = to_regclass('assistente_google') and k.confrelid = to_regclass('avaliacao_google') and k.confdeltype = 'c')
union all
select 'uma correção por vez em cada item', to_regclass('uq_assistente_google_correcao_indo') is not null
union all
select 'as colunas da Lalamove',
       (select count(*) = 8 from information_schema.columns i
         where i.table_schema = current_schema()
           and (i.table_name, i.column_name) in (('entrega_fora_servico', 'credencial'), ('entrega_fora_servico', 'credencial_final'), ('entrega_fora_servico', 'ambiente'),
                                                 ('entrega_fora_servico', 'credencial_em'), ('entrega_fora_servico', 'credencial_por'), ('entrega_fora_preco', 'paradas'),
                                                 ('entrega_fora_corrida', 'desistiu_em'), ('entrega_fora_corrida_pedido', 'prev_chega_em')))
union all
select 'a credencial só entra cifrada', exists (select 1 from pg_constraint k where k.conname = 'ck_entrega_fora_servico_credencial' and k.conrelid = to_regclass('entrega_fora_servico'))
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as tabelas têm a regra dela.
select 'a regra por empresa nas tabelas novas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = (select count(*) from minhas) from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
