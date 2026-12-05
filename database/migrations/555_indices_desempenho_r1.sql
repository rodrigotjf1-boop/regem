-- 555 — Os dois índices da auditoria de Desempenho, rodada 1 (05/12/2026): a produção na auditoria (DES-R1-21) e o
-- histórico do cliente por telefone no quadro do Delivery (DES-R1-02).
--
-- ⚠️ NÃO é @cloud-only: o relatório de Produção e o quadro do Delivery rodam na nuvem e no servidor da loja, e as duas
--    tabelas existem nos dois lados.
-- ⚠️ Aplicar na NUVEM ANTES do merge (só aditiva: sem os índices as telas continuam certas, só mais lentas). Idempotente.
--    Na NUVEM, o índice de `pedido_externo` (tabela quente: a cada pedido) vai ANTES, sozinho num Run, com
--    `create index concurrently if not exists idx_pedido_externo_telefone on pedido_externo (tenant_id, cliente_telefone,
--    unidade_id) where cliente_telefone is not null and cliente_telefone <> '';` (como a 216 e a 297) — depois este arquivo
--    inteiro, em que o `if not exists` dele não faz nada. A `audit_log` é pequena (≈ 2,7 mil linhas em 05/12/2026): o
--    `create index` comum leva milissegundos.
--
-- 1) DES-R1-21 — PRODUÇÃO NA AUDITORIA
--
-- O relatório de Produção (`RelatoriosService.producao`) lê `audit_log` por empresa, `acao = 'produziu_ficha'` e período. Os
-- índices da tabela são (tenant_id, created_at desc), (tenant_id, tipo) e (tenant_id, seq): nenhum tem a `acao`, então o
-- banco percorre TODA a auditoria da empresa no período (toda mutação de toda tela grava ali) para achar as poucas linhas de
-- produção — o custo cresce com o movimento da loja inteira, não com a produção. O índice parcial guarda só as linhas
-- `produziu_ficha`, na ordem do período: a consulta lê só o que vai mostrar, e as outras gravações da auditoria não pagam
-- nada por ele (a condição do índice não casa).

create index if not exists idx_audit_producao_ficha
  on audit_log (tenant_id, created_at)
  where acao = 'produziu_ficha';

-- 2) DES-R1-02 — HISTÓRICO DO CLIENTE POR TELEFONE
--
-- O "nº de pedidos do cliente" de cada cartão do quadro do Delivery (`DeliveryService.listar`) conta o histórico dos telefones
-- dos cartões (empresa + telefone, na loja ou na rede). Nenhum índice de `pedido_externo` tinha o telefone: a consulta lia
-- todos os pedidos da empresa e filtrava. Com este, ela lê só as linhas dos telefones dos cartões, e pelo próprio índice
-- (empresa, telefone, loja — sem ir à tabela). No servidor da loja (Postgres do Windows), sem ele, o planejador escolhia um
-- plano paralelo de tempo instável. O cupom do cardápio (`historicoCliente`: empresa + telefone) usa o mesmo índice. Parcial:
-- o pedido sem telefone (balcão, totem) não entra. Custo medido: ~6% a mais de WAL por pedido gravado.

create index if not exists idx_pedido_externo_telefone
  on pedido_externo (tenant_id, cliente_telefone, unidade_id)
  where cliente_telefone is not null and cliente_telefone <> '';

-- ── Conferência (rodar no MESMO Run) ──────────────────────────────────────────────────
select v.item, case when exists (
         select 1
           from pg_index i
           join pg_class c on c.oid = i.indexrelid
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = current_schema()
            and c.relname = v.indice
            and i.indisvalid
            and pg_get_expr(i.indpred, i.indrelid) like v.condicao
       ) then 'ok' else 'FALTA' end as estado
  from (values
    ('índice parcial da produção na auditoria', 'idx_audit_producao_ficha', '%produziu_ficha%'),
    ('índice parcial do telefone do pedido', 'idx_pedido_externo_telefone', '%cliente_telefone%')
  ) as v(item, indice, condicao);
