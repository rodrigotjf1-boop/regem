-- 566 — Fidelidade: o mesmo telefone em MAIS DE UM plano (achado fora do PDF da auditoria de Promoções, 07/12/2026).
--
-- O saldo de pontos (`fidelidade_cliente`) é por PLANO desde a 077 (índice único `idx_fidelidade_cliente_plano_tel`,
-- `(plano_id, telefone)`), e os gatilhos do extrato (274, 563) gravam com `on conflict (plano_id, telefone)`. Mas o
-- índice da 045, `uq_fidelidade_tenant_tel` `(tenant_id, telefone)`, ficou: o cliente que já tem saldo num plano
-- NÃO consegue ganhar ponto no segundo plano da mesma empresa — o `on conflict (plano_id, telefone)` não cobre a
-- violação do OUTRO índice, o 23505 sobe e a pontuação do pedido inteiro falha.
--
-- Conferido na nuvem em 07/12/2026 (só leitura): o índice existe; nenhuma empresa tem dois planos hoje (por isso
-- ninguém viu). A 045 deixa de criar o índice no MESMO PR (a loja reaplica todas as migrations — ERR-640), e esta
-- tira o que já existe na nuvem e nas lojas.
--
-- Vai pelo SQL Editor do Supabase pelo dono (tem `drop` — LIC-171); na loja, com o `.zip` (apply-all-local).
-- Idempotente: `if exists`.

-- Guarda: as abas do Supabase dos produtos DMS são parecidas e eles têm nomes em comum (a 483 já foi colada no projeto
-- errado). Só segue no banco do Regem — o que tem a cor do KDS (034) e os planos da fidelidade (077), na nuvem e na loja.
do $$
begin
  if to_regclass(current_schema() || '.kds_cor_config') is null
     or to_regclass(current_schema() || '.fidelidade_plano') is null then
    raise exception 'A 566 é do Regem (este banco não tem kds_cor_config ou fidelidade_plano): nada foi mudado.';
  end if;
end $$;

drop index if exists uq_fidelidade_tenant_tel;
