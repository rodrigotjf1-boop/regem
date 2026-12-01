-- 536 — O CONSUMO REGISTRADO POR LINHA da venda (EST-R3-02 da auditoria do Estoque, reteste da rodada 5).
--
-- ⚠️ NÃO é @cloud-only: a venda (balcão, totem, comanda e o pedido de canal concluído) baixa no SERVIDOR DA LOJA e, na loja
--    sem servidor, na nuvem — quem baixa grava o consumo de cada linha na mesma transação das saídas.
-- ⚠️ Sincroniza junto com a linha: `comanda_item` já viaja nos dois sentidos (`select *`, e cada lado grava só as colunas que
--    conhece) — nada muda no `sync-daemon.mjs` nem no `sync-config.ts`. Loja sem esta coluna (pacote antigo) simplesmente não
--    grava: o cancelamento dessa venda segue a regra de antes.
-- ⚠️ Aplicar na NUVEM ANTES do merge. Aditiva e idempotente (coluna nula; as vendas antigas ficam com nulo).
--
-- POR QUE EXISTE
--
-- O movimento de saída da venda é UM por insumo da comanda (o índice `idx_movimento_ref` é a idempotência da baixa), sem dizer
-- de qual linha saiu. A perda do cancelamento com parte dos itens marcada tinha de ADIVINHAR a parte de cada linha pela
-- composição de AGORA: cupom com o kit A (3 latas) e o kit B (1 suco); trocadas as duas composições depois da venda (A com 1 suco,
-- B com 3 latas), o total do cupom continua batendo e a perda só de A lançava 1 suco — que A nunca levou — com "certo". Agora a
-- baixa grava aqui o que CADA linha levou (insumo → quantidade, para a quantidade inteira da linha), e a perda parte disso.
-- Nulo = a venda é de antes desta coluna (ou não baixou): vale a regra de antes, com o 409 PERDA_AMBIGUA quando incerto.

alter table comanda_item add column if not exists consumo_registrado jsonb;

comment on column comanda_item.consumo_registrado is
  'O que esta linha baixou do estoque na venda: {"<item_estoque.id>": quantidade} para a quantidade inteira da linha (mig 536, EST-R3-02). Nulo = venda antiga ou sem baixa.';

-- Conferência: a coluna existe.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = current_schema() and table_name = 'comanda_item' and column_name = 'consumo_registrado'
  ) then
    raise exception 'mig 536: comanda_item.consumo_registrado não foi criada';
  end if;
end $$;
