-- @cloud-only
-- 534 (PROVISÓRIA — o coordenador confere a numeração e aplica) — o EXTRATO DO BANCO, rodada 7 da auditoria do Financeiro (30/11/2026).
--
-- banco_lancamento.instante — FIN-R6-04 (parcial, rodada 7): o INSTANTE do lançamento quando o OFX dá a hora no DTPOSTED (data, hora e
--   fuso). O saldo anterior de R$ 100 às 08h de 10/11 e um extrato SEM saldo que gravou +R$ 5 às 12h do MESMO dia: com só o dia, a
--   conta entre os dois saldos não sabia se os R$ 5 vieram antes ou depois das 08h (dava R$ 115 por divergente e R$ 110 por "certo").
--   Com o instante, compara pelo instante; sem ele (os lançamentos de antes desta migration, o banco que só dá o dia), havendo
--   lançamento no dia de um saldo com hora, "os dados não bastam" — a regra fica no código (`contaEntreSaldos`).
--
-- ⚠️ SÓ NUVEM (o Banco e repasses é só da nuvem, mig 499/526/528). Idempotente; nada que apague objeto (LIC-171).
set local lock_timeout = '5s';

alter table if exists banco_lancamento add column if not exists instante timestamptz;

-- Conferência (no mesmo Run): a coluna.
select 'coluna' as o_que, c.table_name || '.' || c.column_name || ' ' || c.data_type as nome
  from information_schema.columns c
 where c.table_schema = current_schema() and c.table_name = 'banco_lancamento' and c.column_name = 'instante';
