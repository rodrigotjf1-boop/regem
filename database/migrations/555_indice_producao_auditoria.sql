-- 555 — Índice da PRODUÇÃO de fichas na auditoria (DES-R1-21 da auditoria de Desempenho, rodada 1, 05/12/2026).
--
-- ⚠️ NÃO é @cloud-only: o relatório de Produção (Relatórios › Produção, `RelatoriosService.producao`) roda na nuvem e no
--    servidor da loja, e a `audit_log` existe nos dois lados.
-- ⚠️ Aplicar na NUVEM ANTES do merge (é só aditiva: sem o índice o relatório continua certo, só mais lento). Idempotente.
--    A `audit_log` da nuvem é pequena hoje (≈ 2,7 mil linhas, 2 MB em 05/12/2026): o `create index` comum leva milissegundos.
--
-- POR QUE EXISTE
--
-- O relatório de Produção lê `audit_log` por empresa, `acao = 'produziu_ficha'` e período. Os índices da tabela são
-- (tenant_id, created_at desc), (tenant_id, tipo) e (tenant_id, seq): nenhum tem a `acao`, então o banco percorre TODA a
-- auditoria da empresa no período (toda mutação de toda tela grava ali) para achar as poucas linhas de produção — o custo
-- cresce com o movimento da loja inteira, não com a produção. O índice parcial guarda só as linhas `produziu_ficha`, na
-- ordem do período: a consulta lê só o que vai mostrar, e as outras gravações da auditoria não pagam nada por ele (a
-- condição do índice não casa).

create index if not exists idx_audit_producao_ficha
  on audit_log (tenant_id, created_at)
  where acao = 'produziu_ficha';

-- ── Conferência (rodar no MESMO Run) ──────────────────────────────────────────────────
select 'índice parcial da produção na auditoria' as item,
       case when exists (
         select 1
           from pg_index i
           join pg_class c on c.oid = i.indexrelid
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = current_schema()
            and c.relname = 'idx_audit_producao_ficha'
            and i.indisvalid
            and pg_get_expr(i.indpred, i.indrelid) like '%produziu_ficha%'
       ) then 'ok' else 'FALTA' end as estado;
