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
-- O caminho de volta, da loja antiga à nuvem (o envio leva só as colunas que a linha tem):
--  • o produto e a variação EDITADOS na loja antiga chegam sem a chave, e a nuvem não toca no preço do cardápio deles;
--  • a variação que a loja antiga APAGA E RECRIA ao salvar o produto (o `trocarVariacoes` de antes da 609) chega como linha nova
--    sem a chave: a nuvem copia o preço do cardápio da variação do MESMO produto com o mesmo nome (ou o mesmo código) — a
--    apagada no mesmo salvar ou a viva (`modules/sync/preco-do-cardapio-da-loja-antiga.ts`);
--  • a CÓPIA feita pelo "Duplicar" no PC da loja antiga é um produto novo sem a chave: nasce com o preço do cardápio vazio, ou
--    seja, o do balcão (P-3), e as variações dela também — até a loja receber o `.zip`, o preço do cardápio da cópia se acerta
--    na nuvem (Cadastros › Cardápio ou Delivery › Gestão do catálogo).
-- ⚠️ Aplicar na NUVEM ANTES do merge (a tela e o cardápio leem a coluna). Idempotente (`if not exists`), nada que apague
-- objeto (LIC-171).
set local lock_timeout = '5s';

alter table produto
  add column if not exists preco_cardapio numeric(12, 2)
    constraint produto_preco_cardapio_positivo check (preco_cardapio > 0 and preco_cardapio <= 999999.99);

alter table produto_variacao
  add column if not exists preco_cardapio numeric(12, 2)
    constraint produto_variacao_preco_cardapio_positivo check (preco_cardapio > 0 and preco_cardapio <= 999999.99);
