-- 666 · É BEBIDA ALCOÓLICA, OU É COMIDA COM ÁLCOOL? (fase AP4 de "A loja certa em todos os aplicativos"; protótipo
-- `mockups/regem-lojas-nos-aplicativos.html`, AP-12). Nas DUAS pontas (nuvem e loja): `produto` já sincroniza nos dois sentidos pelo
-- `updated_at` (sync-daemon e sync-config), a linha inteira. Nenhuma tabela nova.
--
-- O que entra (nasce vazio = como é hoje):
--   produto.bebida_alcoolica — a resposta da PESSOA. `true` = é bebida alcoólica (a cerveja, o vinho, o drinque): entra na regra da venda pela
--     internet e pede documento na via do entregador. `false` = não é bebida alcoólica, inclusive a comida com álcool (o hambúrguer com molho
--     bourbon): continua à venda em todo lugar. VAZIO É "NINGUÉM DISSE", nunca "não é".
--
-- Por que não basta a marca `alcool` da mig 628: ela diz se o PRATO contém álcool, e o molho bourbon também contém. Sem a resposta, vale a marca
-- junto com o nome, o grupo e o código fiscal (`backend/src/common/bebida-pela-internet.ts`).
-- Por que na loja também: a via do entregador da loja com servidor sai do banco dela, e a mesma resposta decide a linha "pedir documento".
--
-- Sem instrução destrutiva. Idempotente. Coluna vazia = só o catálogo muda (nenhuma linha é reescrita, e o `updated_at` não anda); o
-- `lock_timeout` desiste em vez de enfileirar escrita atrás da tabela.
set local lock_timeout = '5s';

alter table produto add column if not exists bebida_alcoolica boolean;

comment on column produto.bebida_alcoolica is 'É bebida alcoólica (mig 666): true = é; false = não é, inclusive comida com álcool; vazio = ninguém disse, e nunca "não é"';

-- ===== Conferência (no mesmo Run): a linha tem de vir com `ok = true` =====
select 'produto.bebida_alcoolica' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'produto' and column_name = 'bebida_alcoolica' and data_type = 'boolean') as ok;
