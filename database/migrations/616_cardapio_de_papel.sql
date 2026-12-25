-- @cloud-only
-- 616 — O CARDÁPIO DE PAPEL (protótipo `mockups/regem-cardapio-de-papel.html`, PA-1 a PA-12; item 3.27 do plano do ecossistema de
-- agentes). Em Cadastros › Cardápio a loja baixa o cardápio da mesa, a lista de preços da porta ou o texto para a gráfica de
-- braile, com o preço do BALCÃO. A folha impressa fica na mesa por semanas: esta tabela guarda os preços que cada uma escreveu,
-- para a tela dizer depois quais mudaram e oferecer a folha nova (PA-7). Só NUVEM (PA-10): no servidor da loja a tela aponta o
-- endereço da nuvem, e a tabela fica em SO_NUVEM no `backend/edge/sync-daemon.mjs`. ⚠️ NUVEM antes do merge.
--
-- `chave`: o tipo e as categorias marcadas. A folha nova de mesma chave toma o lugar da anterior na conferência.
-- `precos`: [{ "c": chave do preço, "n": nome, "p": [centavos], "g": nome do produto, na variação }] — escrito só pelo servidor.
-- `dispensado_em`: "Não uso mais o papel" (a folha para de avisar; a próxima que sair volta a contar).
--
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada: quem lê é a API, e a regra por empresa entra pelo bloco do fim.

set local lock_timeout = '5s';

create table if not exists cardapio_papel (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  tipo text not null,
  chave text not null,
  opcoes jsonb not null,
  precos jsonb not null,
  gerado_por uuid,
  gerado_por_nome text,
  criado_em timestamptz not null default clock_timestamp(),
  dispensado_em timestamptz,
  dispensado_por uuid,
  constraint ck_cardapio_papel_tipo check (tipo in ('mesa', 'porta', 'braile')),
  constraint ck_cardapio_papel_precos check (jsonb_typeof(precos) = 'array')
);

alter table cardapio_papel enable row level security;

-- A última folha de cada chave (a conferência da tela).
create index if not exists ix_cardapio_papel_ultima on cardapio_papel (tenant_id, chave, criado_em desc, id desc);

comment on table cardapio_papel is
  'Cardápio de papel (mig 616): cada folha que a loja baixou, com as opções e os preços que ela escreveu — para mostrar o que mudou depois';

-- A separação por empresa dentro do banco (mig 615): a tabela nova recebe a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as três linhas têm de vir com `ok = true` =====
select 'cardapio_papel' as objeto, to_regclass('cardapio_papel') is not null as ok
union all
select 'separação ligada', coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass('cardapio_papel')), false)
union all
select 'ix_cardapio_papel_ultima', to_regclass('ix_cardapio_papel_ultima') is not null;
