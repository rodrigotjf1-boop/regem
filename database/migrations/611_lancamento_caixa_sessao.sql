-- 611 — Os lançamentos do caixa pelo TURNO: lancamento_caixa (tenant_id, sessao_id) (frente do caixa, 22/12/2026; achado da
-- revisão do ramo fix/caixa-contagem-e-papel).
--
-- ⚠️ NÃO é @cloud-only: o caixa roda na nuvem e no servidor da loja, e a tabela existe nos dois lados (o servidor da loja recebe
--    o índice com o `.zip`).
-- ⚠️ Aplicar na NUVEM ANTES do merge (só aditiva: sem o índice as telas continuam certas, só mais lentas). Idempotente.
--    Na NUVEM, o índice vai ANTES, SOZINHO num Run, com `concurrently` (a `lancamento_caixa` recebe uma linha a cada venda —
--    como a 555 e a 559):
--      create index concurrently if not exists idx_lancamento_caixa_sessao on lancamento_caixa (tenant_id, sessao_id);
--    Depois, este arquivo inteiro: o `if not exists` dele não faz nada e a conferência do fim diz se o índice está válido.
--    No servidor da loja (e no CI) o `create index` comum leva milissegundos: a tabela da loja é pequena.
--
-- O porquê: o turno aberto (`caixaAtual`) é lido a cada 15 s por aparelho (PDV, Retirada e o painel do Delivery) e, desde esta
-- frente, conta em toda leitura os recebimentos de pedidos de dias anteriores (`lerRecebimentosDeOutroDia`), além das formas
-- que já entraram no turno (`formasParaContar`). As duas consultas filtram a empresa e o TURNO, e o fechamento e o cupom do turno
-- (`lerMovimentoDaSessao`) também. Os índices da tabela são (id), (tenant_id, data), (titulo_id), (comanda_id),
-- (tenant_id, created_at, id) e (updated_at, id): nenhum tem o turno. O banco descia pelo (tenant_id, data) e lia TODOS os
-- lançamentos da empresa — o histórico inteiro — para achar as linhas de um turno (na nuvem, só lendo, em 22/12/2026: 17.284
-- linhas descartadas pelo filtro para achar 32). Filtrar pela data não resolve: o lançamento antigo cobrado no turno de agora
-- guarda a data dele, e é justamente ele que se quer contar. Com o índice, a leitura toca só as linhas do turno.

create index if not exists idx_lancamento_caixa_sessao
  on lancamento_caixa (tenant_id, sessao_id);

-- ── Conferência (rodar no MESMO Run) ──────────────────────────────────────────────────
select v.item, case when exists (
         select 1
           from pg_index i
           join pg_class c on c.oid = i.indexrelid
           join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = current_schema()
            and c.relname = v.indice
            and i.indisvalid
            and pg_get_indexdef(i.indexrelid) like v.definicao
       ) then 'ok' else 'FALTA' end as estado
  from (values
    ('índice dos lançamentos do caixa pelo turno', 'idx_lancamento_caixa_sessao', '%(tenant_id, sessao_id)')
  ) as v(item, indice, definicao);
