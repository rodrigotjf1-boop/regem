-- @cloud-only
-- 571 · O RECADO DO CLIENTE À ENTREGA SEM ENTREGADOR MARCADO (F2b da Q9 do `docs/plano-atendente-qualidade.md` — protótipo
-- `mockups/regem-chat-ponte-como-whatsapp.html`, CH-2 e CH-3, aprovado pelo dono em 09/12/2026 com as recomendadas). No chat
-- do iFood e da 99 o cliente manda recado à entrega ("moro nos fundos", "o portão é azul", "quero falar com o entregador");
-- o atendente passa ao app do entregador quando ele está marcado (o aviso da 391). Hoje a loja despacha o iFood e a 99 pela
-- Eclética (CH-4, o dono em 09/12): nenhum entregador marcado no Regem — e o `entregador_aviso.colaborador_id` é obrigatório.
-- O recado sem entregador fica AQUI, numa tabela própria (e não na 391 com o colaborador opcional: quem lê os avisos do
-- entregador não muda, e a migration não precisa de instrução destrutiva — V9, LIC-171): o Painel do Delivery mostra o
-- recado no pedido, com o som e o "Visto", e a equipe passa a quem leva.
--
-- entrega_recado — um recado do cliente à entrega de UM pedido:
--   origem 'chat'  — o atendente virtual no chat do iFood e da 99 (a ferramenta `recado_para_a_entrega`);
--   quer_falar     — o cliente quer falar com o entregador (CH-3: o telefone nunca vai ao chat — a plataforma proíbe);
--   visto_em / visto_por / visto_por_nome — quem da loja marcou "Visto" no Painel (o recado sai da faixa).
-- Só NUVEM, como a 391: o atendente roda na nuvem; o Painel da loja com servidor pede à nuvem.
--
-- Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente. Tabela nova e vazia; o `lock_timeout` desiste
-- em vez de enfileirar. A conferência no fim é pelo CATÁLOGO (ERR-425: o information_schema esconde a tabela do papel de
-- leitura).
set local lock_timeout = '5s';

create table if not exists entrega_recado (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid,
  pedido_id       uuid not null,
  canal           text not null,
  origem          text not null default 'chat',
  texto           text not null,
  quer_falar      boolean not null default false,
  criado_em       timestamptz not null default clock_timestamp(),
  visto_em        timestamptz,
  visto_por       uuid,
  visto_por_nome  text
);

do $$ begin
  alter table entrega_recado add constraint ck_entrega_recado_origem check (origem in ('chat'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table entrega_recado add constraint ck_entrega_recado_canal check (canal in ('ifood', '99food'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table entrega_recado add constraint ck_entrega_recado_texto check (char_length(texto) between 1 and 600);
exception when duplicate_object then null; end $$;

-- O mesmo recado repetido (a IA chamou duas vezes, o cliente mandou de novo) enquanto ninguém marcou "Visto": um só.
create unique index if not exists uq_entrega_recado_aberto on entrega_recado (pedido_id, md5(texto)) where visto_em is null;
-- O que o Painel pede a cada volta: os recados abertos da empresa (a loja filtra em cima), os mais novos primeiro.
create index if not exists idx_entrega_recado_aberto on entrega_recado (tenant_id, criado_em desc) where visto_em is null;
-- O pedido mostra os recados dele (abertos e vistos).
create index if not exists idx_entrega_recado_pedido on entrega_recado (pedido_id, criado_em desc);

-- O que o cliente disse fica aqui: fora do alcance da API REST anônima do Supabase (RLS ligada e SEM política, como a 391 —
-- o app usa um papel que atravessa a RLS).
alter table entrega_recado enable row level security;

-- Conferência no MESMO Run: as quatro linhas têm de vir com `ok = true`.
select 'tabela entrega_recado' as objeto,
       to_regclass(current_schema() || '.entrega_recado') is not null as ok
union all
select 'regras de origem, canal e texto',
       (select count(*) = 3 from pg_constraint
         where conrelid = to_regclass(current_schema() || '.entrega_recado')
           and conname in ('ck_entrega_recado_origem', 'ck_entrega_recado_canal', 'ck_entrega_recado_texto'))
union all
select 'índice único do recado aberto',
       exists (select 1 from pg_index i where i.indexrelid = to_regclass(current_schema() || '.uq_entrega_recado_aberto') and i.indisunique)
union all
select 'RLS ligada',
       coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass(current_schema() || '.entrega_recado')), false);
