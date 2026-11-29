-- @cloud-only
-- 526 (NÚMERO PROVISÓRIO — o coordenador renumera ao aplicar) — a RETIFICAÇÃO DO BANCO no extrato (FIN-R3-08, auditoria do
-- Financeiro, rodada 4, 29/11/2026). O banco manda, num OFX, a correção de um lançamento: `<CORRECTFITID>` (o FITID da linha
-- original) + `<CORRECTACTION>REPLACE` (esta linha substitui a original) ou `DELETE` (a original deixa de existir). Antes o
-- Regem recusava o arquivo — e a orientação de reimportar o extrato corrigido somava a original e a nova (R$ 180 em vez de R$ 80).
--
-- banco_lancamento:
--   fitid_resumo   o identificador da linha no banco (o FITID), guardado como RESUMO com o sal da empresa (HMAC — o mesmo cuidado
--                  das outras colunas do extrato: nada do arquivo cru). É por ele que a correção acha a linha original. As linhas de
--                  antes desta migration ficam sem ele: a correção que só elas poderiam atender continua recusada (com a frase).
--   retificado_em  quando uma retificação do banco trocou (REPLACE) ou excluiu (DELETE) esta linha. A linha FICA (o histórico), mas
--                  sai da lista, dos totais e do saldo do Banco e repasses e das leituras do Mister. Aplicada UMA vez.
--   retificacao    'REPLACE' | 'DELETE'.
--   retificado_por o lançamento que a substituiu (REPLACE); nulo no DELETE.
--
-- ⚠️ SÓ NUVEM (o Banco e repasses é só da nuvem, mig 499). Idempotente; nada que apague objeto (LIC-171).
set local lock_timeout = '5s';

alter table if exists banco_lancamento add column if not exists fitid_resumo text;
alter table if exists banco_lancamento add column if not exists retificado_em timestamptz;
alter table if exists banco_lancamento add column if not exists retificacao text;
alter table if exists banco_lancamento add column if not exists retificado_por uuid;

do $$
begin
  if to_regclass(current_schema() || '.banco_lancamento') is not null then
    if not exists (select 1 from pg_constraint where conname = 'ck_banco_lancamento_retificacao') then
      alter table banco_lancamento add constraint ck_banco_lancamento_retificacao
        check (retificacao is null or retificacao in ('REPLACE', 'DELETE'));
    end if;
    -- A procura da linha original pela correção: a conta e o resumo do FITID.
    create index if not exists idx_banco_lancamento_fitid on banco_lancamento (conta_id, fitid_resumo) where fitid_resumo is not null;
  end if;
end $$;

-- Conferência (no mesmo Run): as quatro colunas, a regra e o índice.
select 'coluna' as o_que, c.column_name as nome
  from information_schema.columns c
 where c.table_schema = current_schema() and c.table_name = 'banco_lancamento'
   and c.column_name in ('fitid_resumo', 'retificado_em', 'retificacao', 'retificado_por')
union all
select 'regra', conname from pg_constraint where conname = 'ck_banco_lancamento_retificacao'
union all
select 'indice', i.indexname from pg_indexes i where i.schemaname = current_schema() and i.indexname = 'idx_banco_lancamento_fitid'
 order by 1, 2;
