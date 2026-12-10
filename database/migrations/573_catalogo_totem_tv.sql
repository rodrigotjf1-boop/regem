-- @cloud-only
-- 573_catalogo_totem_tv.sql — "Esgotado na TV" na Gestão do catálogo (protótipo `mockups/regem-catalogo-totem-tv.html`,
-- versão 1 aprovada pelo dono em 10/12/2026 com as recomendadas TT-1 a TT-10; decisão TT-4).
--
-- O QUE MUDA
--   A Gestão do catálogo ganha o canal `regemboard` na pausa por canal do produto (`produto.canais_pausados`, mig 150 —
--   jsonb sem `check`: a lista não precisa de migration). A porta da disponibilidade (mig 429) passa a devolver ao
--   aplicativo da TV o produto pausado nela como `indisponivel_por = 'pausado_na_tv'`. Falta o AVISO: o gatilho da 429 em
--   `produto` só observa `pausado_estoque`, e a TV só saberia na próxima releitura. Esta migration ensina a função do
--   gatilho a observar "o produto TEM tal valor na lista" e liga o gatilho do produto a `canais_pausados?regemboard`:
--   pausar ou reativar na TV enfileira `disponibilidade` (o job avisa `disponibilidade.alterada`); pausar no iFood, na 99
--   ou no totem não enfileira nada novo (só a entrada/saída do `regemboard` conta).
--
-- A FUNÇÃO: a mesma da 429, com UMA diferença — um nome em argv[1] na forma `coluna?valor` vira, na comparação, o
--   booleano "a lista jsonb da coluna tem o valor" (`jsonb_exists`), em vez da coluna inteira. Todo o resto é igual: por
--   comando, tabelas de transição, só com empresa de token ATIVO do escopo (V51), diferença de conjunto (`except`, ERR-224),
--   e NUNCA FALHA (bloco com `exception when others` → aviso no log; `lock_timeout` curto).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo (as tabelas da 295, 303, 316 e 429 nunca existem lá).
-- ⚠️ Sem `drop` (pode ir pelo MCP — LIC-171, ERR-225): `create or replace function` e `create or replace trigger`. Aplicar
--    na NUVEM ANTES do merge e FORA DO PICO: trocar o gatilho pede uma trava rápida em `produto`; o `lock_timeout` faz a
--    migration desistir (sem mudar nada) em vez de segurar uma venda. Idempotente: rodar duas vezes dá o mesmo.
set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from pg_proc
                  where proname = 'integracao_disponibilidade_mudou'
                    and pronamespace = (select oid from pg_namespace where nspname = current_schema())) then
    raise exception 'A 573 depende da 429 (a função do aviso da disponibilidade): aplique-a antes.';
  end if;
end $$;

create or replace function integracao_disponibilidade_mudou() returns trigger
language plpgsql
set lock_timeout = '2s'
as $$
declare
  modo       text := tg_argv[0];
  contam     text[] := array['id', 'tenant_id', 'unidade_id'] || string_to_array(coalesce(tg_argv[1], ''), ',');
  conectadas uuid[];
  pares      text[];
begin
  begin
    -- Tabela de transição vazia: sai antes de qualquer consulta.
    if tg_op = 'DELETE' then
      if not exists (select 1 from antigas) then return null; end if;
    elsif not exists (select 1 from novas) then
      return null;
    end if;
    select array_agg(distinct t.tenant_id) into conectadas
      from integracao_token_loja t
     where t.revogado_em is null
       and t.escopos @> array['catalogo.disponibilidade.ler'];
    if conectadas is null then
      return null;
    end if;

    if tg_op = 'INSERT' then
      select array_agg(distinct n.tenant_id::text || '|' ||
                       case when modo = 'propria' then coalesce(to_jsonb(n) ->> 'unidade_id', '') else '' end)
        into pares
        from novas n
       where n.tenant_id = any(conectadas);
    elsif tg_op = 'DELETE' then
      select array_agg(distinct a.tenant_id::text || '|' ||
                       case when modo = 'propria' then coalesce(to_jsonb(a) ->> 'unidade_id', '') else '' end)
        into pares
        from antigas a
       where a.tenant_id = any(conectadas);
    else
      -- Alteração: só a linha em que mudou uma coluna que conta — e as duas pontas (a loja pode ter mudado). Diferença
      -- de conjunto sobre o recorte das colunas que contam (ERR-224), nunca junção das tabelas de transição.
      -- `coluna?valor` (573): conta só se a lista jsonb da coluna TEM o valor (a pausa de um canal só).
      with n as (
        select (select jsonb_object_agg(k,
                         case when strpos(k, '?') > 0
                              then to_jsonb(jsonb_exists(coalesce(to_jsonb(x) -> split_part(k, '?', 1), '[]'::jsonb),
                                                         split_part(k, '?', 2)))
                              else to_jsonb(x) -> k end)
                  from unnest(contam) k) as j
          from novas x where x.tenant_id = any(conectadas)
      ), a as (
        select (select jsonb_object_agg(k,
                         case when strpos(k, '?') > 0
                              then to_jsonb(jsonb_exists(coalesce(to_jsonb(x) -> split_part(k, '?', 1), '[]'::jsonb),
                                                         split_part(k, '?', 2)))
                              else to_jsonb(x) -> k end)
                  from unnest(contam) k) as j
          from antigas x where x.tenant_id = any(conectadas)
      ), mudou as (
        (select j from n except select j from a)
        union all
        (select j from a except select j from n)
      )
      select array_agg(distinct (j ->> 'tenant_id') || '|' ||
                       case when modo = 'propria' then coalesce(j ->> 'unidade_id', '') else '' end)
        into pares
        from mudou;
    end if;
    if pares is null then
      return null;
    end if;

    insert into integracao_retrato_mudanca (tenant_id, unidade_id, recurso)
    select distinct split_part(p, '|', 1)::uuid, nullif(split_part(p, '|', 2), '')::uuid, 'disponibilidade'
      from unnest(pares) as p;
  exception when others then
    raise warning 'integracao_disponibilidade: mudança em % não registrada (%: %)', tg_table_name, sqlstate, sqlerrm;
  end;
  return null;
end;
$$;

-- O gatilho do produto: o esgotado de todas as lojas (429) e, agora, o "Esgotado na TV" (a entrada/saída de `regemboard`).
create or replace trigger trg_integracao_disponib_upd
  after update on produto
  referencing old table as antigas new table as novas
  for each statement execute function integracao_disponibilidade_mudou('propria', 'pausado_estoque,canais_pausados?regemboard');

-- Conferência no MESMO Run: as três linhas têm de vir com `ok = true`. (Procura só neste schema: o banco de teste tem
-- outros schemas com os mesmos nomes.)
with ns as (select oid from pg_namespace where nspname = current_schema())
select 'função integracao_disponibilidade_mudou entende coluna?valor' as objeto,
       exists (select 1 from pg_proc
                where proname = 'integracao_disponibilidade_mudou' and pronamespace = (select oid from ns)
                  and prosrc like '%jsonb_exists(coalesce(to_jsonb(x) -> split_part(k, ''?'', 1)%') as ok
union all
select 'gatilho do produto observa canais_pausados?regemboard',
       exists (select 1 from pg_trigger g join pg_class t on t.oid = g.tgrelid
                where t.relnamespace = (select oid from ns) and t.relname = 'produto' and not g.tgisinternal
                  and g.tgname = 'trg_integracao_disponib_upd'
                  and position(convert_to('canais_pausados?regemboard', 'UTF8') in g.tgargs) > 0)
union all
select 'gatilhos da disponibilidade: os 5 da 429 continuam',
       (select count(*) = 5 from pg_trigger g join pg_class t on t.oid = g.tgrelid
         where t.relnamespace = (select oid from ns) and not g.tgisinternal
           and g.tgname like 'trg_integracao_disponib_%');
