-- @cloud-only
-- 524 — A CONTA DO BANCO PELA IDENTIDADE (auditoria do Financeiro, rodada 2, 29/11/2026 — decisão "Mesma instituição e mesmo
-- final de conta", seguida pela recomendada: distinguir a conta por um identificador opaco estável e mostrar só o final).
-- Duas contas diferentes do mesmo banco com os mesmos 4 últimos dígitos eram a MESMA conta para o Regem: o extrato da outra
-- entrava na loja e somava (R$ 35 de duas contas fictícias no teste da auditoria).
--
-- banco_conta.identidade — o resumo (HMAC com o sal da empresa, `banco_empresa.sal`) do código do banco + o número INTEIRO da
--   conta do arquivo. O número inteiro continua sem ser gravado (a 499: só o final). A conta antiga (sem identidade) ganha a
--   dela no próximo extrato que casar pelo banco e pelo final — o vínculo do cadastro de antes.
--
-- ⚠️ SÓ NUVEM: `banco_conta` está em SO_NUVEM no sync-daemon. Idempotente; nada que apague objeto (V9, LIC-171).
set local lock_timeout = '5s';

alter table banco_conta add column if not exists identidade text;

-- Conferência (no mesmo Run): a coluna nova.
select column_name, data_type
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'banco_conta' and column_name = 'identidade';
