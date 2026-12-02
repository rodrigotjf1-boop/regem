-- @cloud-only
-- 542 — INT-R4-06 (auditoria de Integrações R4), o resíduo: a mudança que chega com a linha "enviando" SOMA os campos.
--
-- A 400 (R3 F1b) dava à linha já saindo (`situacao <> 'pendente'`) os `dados` da mudança NOVA (`excluded.dados`): o nome
-- em voo e ainda sem a confirmação do iFood sumia da linha quando a descrição mudava no meio. O despacho
-- (`orzuni-envio.service.ts`, PR da rodada 6) já devolve à linha o que estava em voo quando a tentativa termina SEM a
-- confirmação; mas se o processo MORRE no meio do envio (deploy, queda), ninguém conclui — a reserva vence e a linha é
-- entregue de novo só com a descrição. Aqui, como o `food99_marcar` da 99 (402) já faz: no cadastro (`cadastro_item`), com a
-- linha "pendente" OU "enviando", os campos SE SOMAM (a linha antiga sem a lista = só o nome); só a linha terminada
-- ("feito", "desistiu") recomeça do que mudou agora. A troca do código (`codigo_item`) fica como na 400: na pendente, o `de`
-- fica o primeiro (o que o iFood tem); na que está saindo, o código de antes da mudança — o despacho devolve o `de` em voo
-- quando a tentativa termina sem confirmação.
--
-- ⚠️ SÓ NUVEM (a fila `orzuni_envio` é da 370, só nuvem). ⚠️ Pelo MCP do Supabase: só `create or replace function`, nada
--    que apague objeto (LIC-171). Idempotente. A conferência no fim (no mesmo Run): a linha tem de vir com `ok = true`.
set local lock_timeout = '5s';

do $$
begin
  if to_regclass(current_schema() || '.orzuni_envio') is null then
    raise exception 'A 542 depende da 370 e da 400 (orzuni_envio): aplique-as antes.';
  end if;
end $$;

create or replace function orzuni_marcar(p_tenant uuid, p_unidade uuid, p_tipo text, p_ref uuid, p_dados jsonb) returns void
language plpgsql as $$
declare
  n integer;
begin
  if not exists (select 1 from entitlement e
                  where e.tenant_id = p_tenant and e.modulo = 'ifood_pelo_orzuni' and e.ativo) then
    return;
  end if;
  insert into orzuni_envio (tenant_id, unidade_id, tipo, ref_id, dados)
  select l.tenant_id, l.unidade_id, p_tipo, p_ref, p_dados
    from orzuni_ligacao l
   where l.tenant_id = p_tenant and l.revogada_em is null
     and (p_unidade is null or l.unidade_id = p_unidade)
  on conflict (unidade_id, tipo, ref_id) do update
     set versao = orzuni_envio.versao + 1,
         -- Em envio agora: segue "enviando"; o despacho, ao terminar, vê a versão nova e devolve à fila.
         situacao = case when orzuni_envio.situacao = 'enviando' then 'enviando' else 'pendente' end,
         -- 542: soma com a linha em envio (INT-R4-06). O que está em voo só sai da linha com a confirmação.
         dados = case
                   when orzuni_envio.tipo = 'codigo_item' then
                     case when orzuni_envio.situacao = 'pendente' and orzuni_envio.dados is not null
                          then orzuni_envio.dados else excluded.dados end
                   when orzuni_envio.tipo = 'cadastro_item' and orzuni_envio.situacao in ('pendente', 'enviando') then
                     (case when orzuni_envio.dados is null or orzuni_envio.dados = '{}'::jsonb then '{"nome": true}'::jsonb
                           else orzuni_envio.dados end) || coalesce(excluded.dados, '{}'::jsonb)
                   else excluded.dados end,
         tentativas = 0,
         proxima_em = now(),
         marcado_em = clock_timestamp(),
         ultimo_erro = null;
  get diagnostics n = row_count;
  if n > 0 then
    perform pg_notify('orzuni_envio', p_tenant::text);
  end if;
end $$;

-- Conferência (no mesmo Run): a função nova está no ar (o trecho só existe na 542).
select 'orzuni_marcar soma os campos com a linha em envio (542)' as objeto,
       coalesce((select pg_get_functiondef(p.oid) like '%542: soma com a linha em envio%'
                   from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                  where p.proname = 'orzuni_marcar' and s.nspname = current_schema() and p.pronargs = 5), false) as ok;
