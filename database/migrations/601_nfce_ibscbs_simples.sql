-- 601 — O IBS E A CBS NA NFC-e DA LOJA DO SIMPLES NACIONAL (fases 2 a 4 do plano IB-1 a IB-5, 21/12/2026).
--
-- A partir de 01/03/2027 a NFC-e de PRODUÇÃO da loja do Simples (CRT 1, sem o regime regular) leva, em cada item, a atividade do
-- Simples (`cAtivSN`), a classificação do IBS/CBS (`CST` + `cClassTrib`) e o `gTribSN` com os percentuais e os valores; no total,
-- a soma (NT 2026.005 v1.01, tabela 2.3). As regras e a conta: `backend/src/modules/fiscal/ibscbs-simples.ts`.
--
-- O QUE ENTRA:
--  • `produto.ibscbs_cclass_trib` — a classificação escolhida pela loja (6 dígitos). NULO = a sugestão pela família do produto
--    (a refeição e a bebida não alcoólica preparadas na loja → 200047; a alcoólica, o industrializado e a revenda → 000001).
--  • `fiscal_config.ibscbs_regime` — 'sn_sem_regular' (o padrão; o único que o Regem emite) | 'sn_com_regular'.
--  • `fiscal_config.ibscbs_ativ_sn` — a atividade do Simples na nota ('01' = venda de mercadorias, Anexo I).
--  • `fiscal_config.ibscbs_rbt12_pgdas` + `ibscbs_rbt12_pgdas_comp` — a receita dos 12 meses (RBT12) que o PGDAS-D da loja
--    mostrou para uma competência (AAAA-MM). Vale só para AQUELA competência e vence a que o Regem calcula pelas vendas.
--  • `fiscal_config.ibscbs_aliquota` — a FOTO da alíquota da competência (a RBT12 usada, a origem, a faixa, a efetiva, o pIBSSN e
--    o pCBSSN, ou o motivo de não haver), escrita SÓ pela nuvem: pela rotina a cada 10 minutos e ao salvar a configuração. A
--    configuração fiscal DESCE ao servidor da loja pelo sync — é assim que a loja sem internet emite com a alíquota do mês.
--
-- NÃO é @cloud-only: o `produto` sincroniza nos dois sentidos e a `fiscal_config` desce à loja. O servidor de loja ainda sem
-- esta migration recebe as linhas sem as colunas novas e as reconcilia depois da atualização (`edge/sync-reconciliacao.mjs`); sem
-- a coluna, o produto usa a sugestão pela família e a nota de produção depois de 01/03/2027 é recusada (fail-closed).
-- ⚠️ Aplicar na NUVEM ANTES do merge (a tela e a rotina gravam nestas colunas). Idempotente (`if not exists`), nada que apague
-- objeto (LIC-171).
set local lock_timeout = '5s';

alter table produto
  add column if not exists ibscbs_cclass_trib text
    constraint produto_ibscbs_cclass_trib_formato check (ibscbs_cclass_trib ~ '^[0-9]{6}$');

alter table fiscal_config
  add column if not exists ibscbs_regime text not null default 'sn_sem_regular'
    constraint fiscal_config_ibscbs_regime_lista check (ibscbs_regime in ('sn_sem_regular', 'sn_com_regular'));
alter table fiscal_config
  add column if not exists ibscbs_ativ_sn text not null default '01'
    constraint fiscal_config_ibscbs_ativ_sn_formato check (ibscbs_ativ_sn ~ '^[0-9]{2}$');
alter table fiscal_config
  add column if not exists ibscbs_rbt12_pgdas numeric(15, 2)
    constraint fiscal_config_ibscbs_rbt12_pgdas_positiva check (ibscbs_rbt12_pgdas > 0);
alter table fiscal_config
  add column if not exists ibscbs_rbt12_pgdas_comp text
    constraint fiscal_config_ibscbs_rbt12_pgdas_comp_formato check (ibscbs_rbt12_pgdas_comp ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
alter table fiscal_config
  add column if not exists ibscbs_aliquota jsonb;

comment on column produto.ibscbs_cclass_trib is
  'Classificação tributária do IBS/CBS (cClassTrib, 6 dígitos) escolhida pela loja (mig 601). NULO = a sugestão pela família do produto (ibscbs-simples.ts).';
comment on column fiscal_config.ibscbs_regime is
  'Regime do IBS/CBS da loja do Simples (mig 601): sn_sem_regular (o Regem emite) | sn_com_regular (ainda não emitido).';
comment on column fiscal_config.ibscbs_ativ_sn is
  'Atividade do Simples na NFC-e, campo cAtivSN (mig 601): 01 = venda de mercadorias, Anexo I.';
comment on column fiscal_config.ibscbs_rbt12_pgdas is
  'RBT12 informada pela loja, do PGDAS-D (mig 601) — vale só para a competência de ibscbs_rbt12_pgdas_comp e vence a calculada.';
comment on column fiscal_config.ibscbs_rbt12_pgdas_comp is
  'Competência AAAA-MM da RBT12 do PGDAS-D informada (mig 601).';
comment on column fiscal_config.ibscbs_aliquota is
  'Foto da alíquota do Simples da competência, escrita só pela nuvem (mig 601): {competencia, origem, rbt12, faixa, efetiva, pIBSSN, pCBSSN, motivo, calculadaEm}.';

-- ===== Conferência (no mesmo Run): as linhas têm de vir com `ok = true` =====
select 'coluna produto.ibscbs_cclass_trib' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'produto'
                  and column_name = 'ibscbs_cclass_trib' and data_type = 'text') as ok
union all
select 'colunas ibscbs_* da fiscal_config (5)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'fiscal_config'
           and column_name in ('ibscbs_regime', 'ibscbs_ativ_sn', 'ibscbs_rbt12_pgdas', 'ibscbs_rbt12_pgdas_comp',
                               'ibscbs_aliquota')) = 5
union all
select 'as 5 regras (check) das colunas novas',
       (select count(*) from pg_constraint
         where conname in ('produto_ibscbs_cclass_trib_formato', 'fiscal_config_ibscbs_regime_lista',
                           'fiscal_config_ibscbs_ativ_sn_formato', 'fiscal_config_ibscbs_rbt12_pgdas_positiva',
                           'fiscal_config_ibscbs_rbt12_pgdas_comp_formato')
           and connamespace = current_schema()::regnamespace) = 5;
