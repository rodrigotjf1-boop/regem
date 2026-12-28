-- 638 · A CONFERÊNCIA DO PIX TRANSFERIDO NO CAIXA (pedido do dono, 27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`, PX-1 a
-- PX-7). Nas DUAS pontas (nuvem e loja): `lancamento_caixa` já sincroniza a linha inteira. Nenhuma tabela nova.
--
-- Quando a maquininha trava, o cliente manda o Pix direto para a chave do dono. Quem recebe olha o comprovante e diz se o dono já
-- confirmou; esse dinheiro não entra na conta nem na contagem do turno.
--
--   lancamento_caixa.conferencia — só no recebimento em "Pix transferido": { viuComprovante: true, donoConfirmou: true|false }. Vazio em
--     todo o resto. Nada de quem pagou entra aqui: o livro do caixa não se apaga. O nome, se foi dito, fica na venda.
--
-- A forma em si (`forma_pagamento.tipo = 'pix_transferido'`) não pede nada do banco: a coluna é texto livre desde a 049.
--
-- Sem instrução destrutiva. Idempotente. Coluna vazia = só o catálogo muda (nenhuma linha é reescrita, e o `updated_at` não anda); o
-- `lock_timeout` desiste em vez de enfileirar a venda atrás da tabela.
set local lock_timeout = '5s';

alter table lancamento_caixa add column if not exists conferencia jsonb;

comment on column lancamento_caixa.conferencia is
  'Só no Pix transferido (mig 638): { viuComprovante, donoConfirmou }. Nada de quem pagou. Vazio = outra forma de pagamento';

-- ===== Conferência (no mesmo Run): a linha tem de vir com `ok = true` =====
select 'lancamento_caixa.conferencia' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'lancamento_caixa' and column_name = 'conferencia' and data_type = 'jsonb') as ok;
