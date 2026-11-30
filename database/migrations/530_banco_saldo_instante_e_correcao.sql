-- @cloud-only
-- 530 (NÚMERO PROVISÓRIO — o coordenador renumera ao aplicar) — o EXTRATO DO BANCO, rodada 5 da auditoria do Financeiro (30/11/2026).
--
-- banco_importacao.saldo_instante — FIN-R4-07: o INSTANTE do saldo (o DTASOF com a hora e o fuso). Dois arquivos do mesmo dia (o saldo
--   das 08h importado depois do das 18h) faziam o "saldo anterior" depender da ordem de importação. A importação grava o instante
--   quando o arquivo traz a hora; o saldo anterior é o do instante mais recente. Os saldos SEM hora (os de antes desta migration e os
--   arquivos que só dão o dia) valem o FIM do dia, no fuso da operação — a regra fica no código (`saldoAnterior`).
--
-- banco_lancamento.corrige_resumo / corrige_acao — FIN-R3-08 (parcial, rodada 5): a correção do banco que chega ANTES do lançamento
--   original. A linha de correção guarda, na conta, a referência ao FITID corrigido (o resumo com o sal) e a ação: a substituta (REPLACE)
--   é o próprio lançamento novo; a exclusão (DELETE) fica como uma linha-marca que não conta (`retificado_em` preenchido). Quando o
--   original chega depois, ele entra já retificado — some da conta, com o histórico. Duas correções para o mesmo FITID = ambígua (recusa).
--
-- ⚠️ SÓ NUVEM (o Banco e repasses é só da nuvem, mig 499/526). Idempotente; nada que apague objeto (LIC-171).
set local lock_timeout = '5s';

alter table if exists banco_importacao add column if not exists saldo_instante timestamptz;
alter table if exists banco_lancamento add column if not exists corrige_resumo text;
alter table if exists banco_lancamento add column if not exists corrige_acao text;

do $$
begin
  if to_regclass(current_schema() || '.banco_lancamento') is not null then
    if not exists (select 1 from pg_constraint where conname = 'ck_banco_lancamento_corrige_acao') then
      alter table banco_lancamento add constraint ck_banco_lancamento_corrige_acao
        check (corrige_acao is null or corrige_acao in ('REPLACE', 'DELETE'));
    end if;
    -- O original que chega depois procura a correção que já está na conta.
    create index if not exists idx_banco_lancamento_corrige on banco_lancamento (conta_id, corrige_resumo) where corrige_resumo is not null;
  end if;
end $$;

-- Conferência (no mesmo Run): as três colunas, a regra e o índice.
select 'coluna' as o_que, c.table_name || '.' || c.column_name as nome
  from information_schema.columns c
 where c.table_schema = current_schema()
   and ((c.table_name = 'banco_importacao' and c.column_name = 'saldo_instante')
     or (c.table_name = 'banco_lancamento' and c.column_name in ('corrige_resumo', 'corrige_acao')))
union all
select 'regra', conname from pg_constraint where conname = 'ck_banco_lancamento_corrige_acao'
union all
select 'indice', i.indexname from pg_indexes i where i.schemaname = current_schema() and i.indexname = 'idx_banco_lancamento_corrige'
 order by 1, 2;
