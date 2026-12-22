-- 609 — O PREÇO DO CARDÁPIO DIGITAL, SEPARADO DO PREÇO DO BALCÃO (pedido do dono em 22/12/2026, depois do 1º dia do Mister
-- Burguer só com o Regem: "tem que ter um preço balcão e um preço do delivery, preço do cardápio digital, uma forma de
-- diferenciar"; protótipo `mockups/regem-preco-balcao-cardapio.html`, decisões P-1 a P-11).
--
-- O QUE ENTRA:
--  • `produto.preco_cardapio` — o preço no cardápio digital do Regem (entrega, retirada e consumo no local sem mesa), no
--    atendente do WhatsApp e no pedido de ENTREGA lançado à mão no painel do Delivery. NULO = o mesmo do balcão
--    (`preco_venda`, que passa a ser "Preço no balcão": PDV, comanda e mesa, QR da mesa, garçom e totem). Quem não preenche
--    não vê nada mudar (P-3).
--  • `produto_variacao.preco_cardapio` — o mesmo, por variação. NULO = o preço da variação no balcão.
--  As duas maiores que zero (P-11): zero no cardápio sairia de graça — "vazio" é o jeito de dizer "o mesmo do balcão". O
--  serviço recusa antes com o motivo; a restrição é a última trava (V109).
--
-- NÃO é @cloud-only: o `produto` e a `produto_variacao` sincronizam nos dois sentidos. O servidor de loja ainda sem esta
-- migration recebe as linhas sem a coluna nova e a reconcilia depois da atualização (`edge/sync-reconciliacao.mjs`); até lá, o
-- que o PC da loja monta (a entrega lançada à mão) segue com o preço do balcão. O cardápio e o atendente rodam na nuvem.
-- ⚠️ Aplicar na NUVEM ANTES do merge (a tela e o cardápio leem a coluna). Idempotente (`if not exists`), nada que apague
-- objeto (LIC-171).
set local lock_timeout = '5s';

alter table produto
  add column if not exists preco_cardapio numeric(12, 2)
    constraint produto_preco_cardapio_positivo check (preco_cardapio > 0 and preco_cardapio <= 999999.99);

alter table produto_variacao
  add column if not exists preco_cardapio numeric(12, 2)
    constraint produto_variacao_preco_cardapio_positivo check (preco_cardapio > 0 and preco_cardapio <= 999999.99);
