-- @cloud-only
-- 672 — O DÓLAR DO BANCO CENTRAL (D-AG-79; protótipo `mockups/regem-mister.html`, parte "IA e uso"). A conta da IA vem em dólar, e a tela do
-- presidente mostra em reais. O valor é o de venda do PTAX, que o Banco Central publica todo dia útil. O Regem lê uma vez por dia e guarda o último.
--
-- bc_dolar — uma linha só: a moeda, a venda (reais por dólar), o dia da cotação, quando foi lida, a última tentativa e o motivo da que falhou. É dado
-- público, igual para todas as empresas: por isso não tem `tenant_id`. A leitura que falha deixa a cotação guardada como estava, com o dia dela, e a
-- tela diz de que dia é.
--
-- SÓ NUVEM: quem lê o Banco Central é a nuvem, e a tela não existe no servidor da loja. Aplicar na NUVEM antes do merge. Idempotente; nada apaga objeto.
set local lock_timeout = '5s';

create table if not exists bc_dolar (
  moeda     text primary key,
  venda     numeric(10, 5),                     -- 5.67680 = R$ 5,6768 por dólar
  dia       date,                               -- o dia da cotação, que pode ser o último dia útil
  lida_em   timestamptz,
  tentou_em timestamptz,
  erro      text,
  constraint ck_bc_dolar_moeda check (moeda = 'USD'),
  constraint ck_bc_dolar_venda check (venda is null or venda > 0),
  -- A cotação vale inteira (o valor, o dia e quando foi lida) ou não vale.
  constraint ck_bc_dolar_inteira check ((venda is null) = (dia is null) and (venda is null) = (lida_em is null))
);
alter table bc_dolar enable row level security;

insert into bc_dolar (moeda) values ('USD') on conflict (moeda) do nothing;

comment on table bc_dolar is 'O dólar de venda do PTAX, do Banco Central (mig 672): uma linha, lida uma vez por dia, sem empresa';

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). O dólar não tem empresa: é dado público que a tela lê, e a regra
-- dele é daqui, só de leitura, como a dos juros (mig 648).
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'regem_rls') then
    if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'bc_dolar' and policyname = 'barreira_so_leitura') then
      create policy barreira_so_leitura on bc_dolar for select to regem_rls using (true);
      grant select on table bc_dolar to regem_rls;
    end if;
  end if;
end $$;

do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as quatro linhas têm de vir com `ok = true` =====
select 'a tabela com a RLS ligada' as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = current_schema() and c.relname = 'bc_dolar' and c.relrowsecurity) as ok
union all
select 'as seis colunas',
       (select count(*) from information_schema.columns where table_schema = current_schema() and table_name = 'bc_dolar'
         and column_name in ('moeda', 'venda', 'dia', 'lida_em', 'tentou_em', 'erro')) = 6
union all
select 'uma linha só, a do dólar', (select count(*) from bc_dolar where moeda = 'USD') = 1 and (select count(*) from bc_dolar) = 1
union all
select 'a regra só de leitura (onde há a barreira por empresa)',
       not exists (select 1 from pg_roles where rolname = 'regem_rls')
       or exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'bc_dolar' and policyname = 'barreira_so_leitura');
