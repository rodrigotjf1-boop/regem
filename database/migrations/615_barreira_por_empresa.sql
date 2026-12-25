-- @cloud-only
-- 615 — A SEPARAÇÃO POR EMPRESA DENTRO DO BANCO, a etapa E3 (AG0, A18; `docs/rls-multitenant.md`). ⚠️ NUVEM antes do merge.
--
-- O filtro por empresa que a API faz em toda consulta ganha a segunda conferência, no próprio banco: o pedido da empresa que está
-- em RLS_EMPRESAS roda com o papel `regem_rls`, que só enxerga e só grava as linhas dela. A API assume o papel DENTRO da transação
-- da consulta (`backend/src/db/pool-com-empresa.ts`) e volta ao login dela no fim: não há senha nova nem segunda conexão.
--
-- INERTE até a variável ser preenchida: o login da API, as rotinas, o console da distribuição e o sync do servidor da loja têm o
-- atalho das regras e seguem como hoje. As regras são só do `regem_rls`.
--
-- O QUE ENTRA
--  1. o papel `regem_rls` (sem login e sem senha) e a permissão de a API assumi-lo;
--  2. a função `barreira_por_empresa()`: põe a regra em cada tabela que ainda não tem, e só mexe nessas;
--  3. a primeira passada dela.
--
-- A REGRA DE CADA TABELA
--  • com `tenant_id`: só as linhas da empresa do pedido, para ler e para gravar;
--  • `empresa`: a própria linha (criar e apagar empresa é da distribuição);
--  • a tabela de tributos (IBPT) e "quem cobra de verdade" (mig 613): lê também a linha da distribuição (sem empresa), muda só a dela;
--  • o conteúdo da distribuição que toda loja lê (boletim e eventos do ramo, clima, regra de vencimento por cidade, versão do servidor
--    da loja, instrução do Mister): só leitura;
--  • as portas que não têm empresa (a trava de senha, a sessão encerrada, o pedido de ligação de outro produto): só os comandos usados;
--  • as demais sem `tenant_id` são da distribuição: FECHADAS. Quem precisa delas no meio do pedido de uma loja usa `foraDaEmpresa`.
--
-- TABELA NOVA: a migration que cria tabela termina chamando a função (o bloco pronto está em `docs/rls-multitenant.md`; o teste
-- `barreira-por-empresa.spec.ts` cobra). Tabela sem regra fica fechada para o papel, e a consulta dá erro de permissão (42501) —
-- nunca uma lista vazia calada. Regra diferente das de cima: a própria migration cria a dela antes de chamar (a função não toca em
-- tabela que já tem regra do papel).
--
-- TRAVA: pôr a regra pede a tabela inteira por um instante. A função espera no máximo 200 ms em cada uma e pula a que está em uso
-- (sai na lista como "ocupada"); rodar de novo completa. Aplicar com a loja fechada.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'regem_rls') then
    create role regem_rls nologin;
  end if;
exception when duplicate_object or unique_violation then null; -- outra sessão criou no mesmo instante
end $$;

do $$ begin
  -- O login da API na nuvem. Sem herança: ela não ganha nada com isto, só pode ASSUMIR o papel. No banco local a API entra com o dono
  -- do banco, que já pode.
  if exists (select 1 from pg_roles where rolname = 'regem_app') then
    grant regem_rls to regem_app with inherit false;
  end if;
end $$;

create or replace function public.barreira_por_empresa(p_esquema text default 'public', p_papel text default 'regem_rls')
returns table (tabela text, situacao text)
language plpgsql
set search_path = pg_catalog
as $fn$
declare
  -- `nullif`: a conexão que volta ao pool fica com a variável vazia, e o texto vazio não é uuid. Sem empresa, nenhuma linha.
  v_agora  constant text := $e$nullif(current_setting('app.tenant', true), '')::uuid$e$;
  v_dela   constant text := 'tenant_id = ' || v_agora;
  v_versao constant text := format('exists (select 1 from %I.ibpt_versao v where v.id = versao_id and v.', p_esquema);
  v_tudo   constant text := 'select, insert, update, delete';
  v_espera constant text := current_setting('lock_timeout');
  v_papel  oid;
  v_regras integer;
  t record;
  g record;
begin
  select r.oid into v_papel from pg_roles r where r.rolname = p_papel;
  if v_papel is null then
    raise exception 'o papel % não existe neste banco', p_papel;
  end if;
  execute format('grant usage on schema %I to %I', p_esquema, p_papel);
  execute format('grant usage, select on all sequences in schema %I to %I', p_esquema, p_papel);

  perform set_config('lock_timeout', '200ms', true);
  for t in
    select c.relname::text as nome, c.relrowsecurity as ligada,
           exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as da_empresa,
           exists (select 1 from pg_policy p where p.polrelid = c.oid and v_papel = any (p.polroles)) as com_regra
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = p_esquema and c.relkind in ('r', 'p')
     order by c.relname
  loop
    begin
      v_regras := 0;
      if not t.com_regra then
        for g in
          select * from (values
            ('empresa',                'barreira_empresa',         'all',    'id = ' || v_agora,                 'id = ' || v_agora,                 'select, update'),
            ('ibpt_versao',            'barreira_empresa',         'all',    v_dela,                             v_dela,                             v_tudo),
            ('ibpt_versao',            'barreira_da_distribuicao', 'select', 'tenant_id is null',                null,                               'select'),
            ('ibpt_aliquota',          'barreira_empresa',         'all',    v_versao || v_dela || ')',          v_versao || v_dela || ')',          v_tudo),
            ('ibpt_aliquota',          'barreira_da_distribuicao', 'select', v_versao || 'tenant_id is null)',   null,                               'select'),
            ('quem_cobra',             'barreira_empresa',         'all',    v_dela,                             v_dela,                             v_tudo),
            ('quem_cobra',             'barreira_da_distribuicao', 'select', 'tenant_id is null',                null,                               'select'),
            ('clima_municipio_dia',    'barreira_so_leitura',      'select', 'true',                             null,                               'select'),
            ('edge_release',           'barreira_so_leitura',      'select', 'true',                             null,                               'select'),
            ('fiscal_ncm',             'barreira_so_leitura',      'select', 'true',                             null,                               'select'),
            ('mister_instrucao_troca', 'barreira_so_leitura',      'select', 'true',                             null,                               'select'),
            ('pulso_boletim',          'barreira_so_leitura',      'select', 'true',                             null,                               'select'),
            ('pulso_evento',           'barreira_so_leitura',      'select', 'true',                             null,                               'select'),
            ('vencimento_regra',       'barreira_so_leitura',      'select', 'true',                             null,                               'select'),
            ('integracao_pedido',      'barreira_sem_empresa',     'all',    'true',                             'true',                             'select, update'),
            ('senha_tentativa',        'barreira_sem_empresa',     'all',    'true',                             'true',                             v_tudo),
            ('sessao_encerrada',       'barreira_sem_empresa',     'all',    'true',                             'true',                             'select, insert, delete')
          ) as e (nome, regra, comando, usando, conferindo, acesso)
           where e.nome = t.nome
          union all
          select t.nome, 'barreira_empresa', 'all', v_dela, v_dela, v_tudo
           where t.da_empresa and t.nome not in ('ibpt_versao', 'quem_cobra')
        loop
          execute format('create policy %I on %I.%I for %s to %I using (%s)', g.regra, p_esquema, t.nome, g.comando, p_papel, g.usando)
                  || case when g.conferindo is null then '' else format(' with check (%s)', g.conferindo) end;
          execute format('grant %s on table %I.%I to %I', g.acesso, p_esquema, t.nome, p_papel);
          v_regras := v_regras + 1;
        end loop;
      end if;
      if not t.ligada then
        execute format('alter table %I.%I enable row level security', p_esquema, t.nome);
      end if;
      if v_regras > 0 or not t.ligada then
        tabela := t.nome;
        situacao := case when v_regras > 0 then 'regra posta' else 'fechada' end;
        return next;
      end if;
    exception when lock_not_available or deadlock_detected then
      tabela := t.nome;
      situacao := 'ocupada';
      return next;
    end;
  end loop;
  perform set_config('lock_timeout', v_espera, true);
end
$fn$;
comment on function public.barreira_por_empresa(text, text) is
  'Separação por empresa dentro do banco (mig 615): põe a regra do papel regem_rls em cada tabela que ainda não tem. Devolve o que mudou e a que estava ocupada (rodar de novo). Toda migration que cria tabela termina chamando esta função.';
-- Mexer em regra de tabela é só do dono do banco.
revoke all on function public.barreira_por_empresa(text, text) from public;

do $$
declare v_ocupadas text;
begin
  select string_agg(b.tabela, ', ') into v_ocupadas from public.barreira_por_empresa() b where b.situacao = 'ocupada';
  if v_ocupadas is not null then
    raise warning 'barreira por empresa: em uso agora (%). Rode de novo: select * from public.barreira_por_empresa()', v_ocupadas;
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
select 'papel regem_rls sem login e sem atalho' as objeto,
       exists (select 1 from pg_roles where rolname = 'regem_rls' and not rolcanlogin and not rolbypassrls and not rolsuper) as ok
union all
select 'a API pode assumir o papel',
       case when exists (select 1 from pg_roles where rolname = 'regem_app') then pg_has_role('regem_app', 'regem_rls', 'SET') else true end
union all
select 'toda tabela com empresa tem a regra',
       not exists (
         select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p')
            and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
            and not exists (select 1 from pg_policy p where p.polrelid = c.oid
                             and (select r.oid from pg_roles r where r.rolname = 'regem_rls') = any (p.polroles)))
union all
select 'nenhuma tabela com a separação desligada',
       not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity);
