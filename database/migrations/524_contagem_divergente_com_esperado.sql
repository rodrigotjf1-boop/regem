-- 524 — A TRILHA DO FECHAMENTO QUE PERDE NO SYNC GUARDA TAMBÉM O ESPERADO (auditoria do Financeiro, rodada 4, 29/11/2026 —
-- FIN-R3-12, reteste parcial). Número provisório: renumerar ao mesclar se outra migration entrar antes.
--
-- A 523 guardava na auditoria a contagem do fechamento que perde no sync só quando o CONTADO mudava. No reteste, a loja e a
-- nuvem contaram os mesmos R$ 50, mas uma esperava R$ 50 e a outra R$ 60 (diferenças de R$ 0 e −R$ 10): o desempate do sync
-- agora escolhe um vencedor por todos os campos do fechamento (sync.service e sync-daemon), e este gatilho passa a registrar
-- também essa troca — com os DOIS fechamentos inteiros (contado, esperado e diferença, no total e por forma).
--
-- Só troca a função da 523 (`create or replace`); o gatilho é o mesmo. Idempotente, sem remover nada (V9, LIC-171). Vale nos
-- DOIS lados (nuvem e servidor da loja).
set local lock_timeout = '5s';

create or replace function caixa_sessao_guarda_contagem_divergente() returns trigger
language plpgsql as $$
begin
  if old.status = 'fechada' and new.status = 'fechada'
     and (old.valor_informado is distinct from new.valor_informado
          or old.valores_informados is distinct from new.valores_informados
          or old.valor_esperado is distinct from new.valor_esperado
          or old.diferenca is distinct from new.diferenca
          or old.esperado_por_forma is distinct from new.esperado_por_forma
          or old.diferenca_por_forma is distinct from new.diferenca_por_forma) then
    insert into audit_log (tenant_id, unidade_id, actor_tipo, actor_id, tipo, acao, entidade_tipo, entidade_id, detalhe, origem)
    values (
      new.tenant_id, new.unidade_id, 'sistema', null, 'caixa', 'contagem_divergente_no_sync', 'caixa_sessao', new.id,
      jsonb_build_object(
        'perdeu', jsonb_build_object(
          'valorInformado', old.valor_informado, 'valoresInformados', old.valores_informados,
          'valorEsperado', old.valor_esperado, 'esperadoPorForma', old.esperado_por_forma,
          'diferenca', old.diferenca, 'diferencaPorForma', old.diferenca_por_forma,
          'fechadaEm', old.fechada_em, 'fechadaPorId', old.fechada_por_id, 'obs', old.obs),
        'ficou', jsonb_build_object(
          'valorInformado', new.valor_informado, 'valoresInformados', new.valores_informados,
          'valorEsperado', new.valor_esperado, 'esperadoPorForma', new.esperado_por_forma,
          'diferenca', new.diferenca, 'diferencaPorForma', new.diferenca_por_forma,
          'fechadaEm', new.fechada_em, 'fechadaPorId', new.fechada_por_id, 'obs', new.obs)),
      'sync');
  end if;
  return new;
end;
$$;

-- Conferência no MESMO Run: `ok` tem de vir true — a função nova (que olha o esperado) e o gatilho da 523 existem.
select (x.funcao and x.gatilho) as ok, x.*
  from (
    select
      exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
               where n.nspname = current_schema() and p.proname = 'caixa_sessao_guarda_contagem_divergente'
                 and p.prosrc like '%valor_esperado%') as funcao,
      exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
               where c.relname = 'caixa_sessao' and t.tgname = 'trg_caixa_sessao_contagem_divergente' and not t.tgisinternal) as gatilho
  ) x;
