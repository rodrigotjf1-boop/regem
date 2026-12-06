-- 559 — Os dois índices de PERÍODO da auditoria de Desempenho, rodada 2 (05/12/2026; frente A, laterais do DES-R1-25): a
-- comanda FECHADA pelo fechamento (vendas e balcão do dia do Painel, os relatórios de venda por período) e o pedido de canal
-- pela criação (o canal do dia do Painel e as leituras de delivery por período).
--
-- ⚠️ NÃO é @cloud-only: o Painel e os relatórios rodam na nuvem e no servidor da loja, e as duas tabelas existem nos dois lados.
-- ⚠️ Aplicar na NUVEM ANTES do merge (só aditiva: sem os índices as telas continuam certas, só mais lentas). Idempotente.
--    Na NUVEM, cada índice vai ANTES, SOZINHO num Run, com `concurrently` (a `pedido_externo` é quente: muda a cada pedido;
--    como a 216, a 297 e a 555):
--      create index concurrently if not exists idx_comanda_fechada_periodo on comanda (tenant_id, fechada_em) where status = 'fechada';
--      create index concurrently if not exists idx_pedido_externo_periodo on pedido_externo (tenant_id, criado_em);
--    Depois, este arquivo inteiro: o `if not exists` dele não faz nada e a conferência do fim diz se os dois estão válidos.
--    No servidor da loja (e no CI) o `create index` comum leva milissegundos: as tabelas da loja são pequenas.
--
-- 1) COMANDA FECHADA PELO FECHAMENTO — (tenant_id, fechada_em) where status = 'fechada'
--
-- As leituras de venda filtram a comanda fechada da empresa num período do fechamento, sempre pelo intervalo sobre a própria
-- coluna (`noPeriodo` / `noPeriodoDeDias`, V48): as vendas e o balcão do dia do Painel, os relatórios de vendas, a Curva ABC, o
-- ranking, o detalhe por canal e as horas, o Mister e a conferência de taxas. Os índices da tabela são (id), (tenant_id,
-- idempotency_key), (mesa_id), (tenant_id, status) e (tenant_id, updated_at, id): nenhum tem o fechamento, e o banco lia TODAS
-- as comandas fechadas da empresa — o histórico inteiro — para mostrar um dia. Medido com uma empresa de 43.800 comandas
-- fechadas em 365 dias: as vendas do dia do Painel liam 43.800 linhas (833 blocos); com o índice, 120 linhas (7 blocos).
-- Parcial: a comanda aberta ou cancelada não entra (abrir não paga nada). Custo medido: ~10% a mais de WAL ao fechar;
-- ~41 bytes por comanda fechada.

create index if not exists idx_comanda_fechada_periodo
  on comanda (tenant_id, fechada_em)
  where status = 'fechada';

-- 2) PEDIDO DE CANAL PELA CRIAÇÃO — (tenant_id, criado_em)
--
-- O canal do dia do Painel e as leituras de delivery por período filtram a empresa e a criação do pedido. Os índices com a
-- criação não servem: o `idx_pedido_externo_desc_mkt` (mig 241) é parcial (desconto do marketplace > 0), o
-- `ix_pedido_externo_com_comanda` não tem a empresa e o `ix_pedido_externo_novo_sem_comanda` só tem os novos sem comanda. Medido
-- com 37.544 pedidos (2 empresas): o canal do dia lia os 18.772 pedidos da empresa (593 blocos); com o índice, 51 linhas
-- (16 blocos). Custo medido: ~9,5% a mais de WAL com quatro mudanças de situação por pedido; ~41 bytes por pedido.

create index if not exists idx_pedido_externo_periodo
  on pedido_externo (tenant_id, criado_em);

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
    ('índice das comandas fechadas pelo fechamento', 'idx_comanda_fechada_periodo', '%(tenant_id, fechada_em) WHERE (status = %fechada%'),
    ('índice dos pedidos de canal pela criação', 'idx_pedido_externo_periodo', '%(tenant_id, criado_em)')
  ) as v(item, indice, definicao);
