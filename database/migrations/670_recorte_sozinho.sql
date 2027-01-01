-- @cloud-only
-- 670 — O RECORTE QUE NASCE COM O CASO (fase OL4; protótipo `mockups/regem-camera-e-foto.html`, OL-1, OL-7 e OL-8). Continua a 667.
-- O gravador da loja apaga sozinho, e quem olha o caso dias depois pode achar a hora já apagada. Com o ajuste ligado, o Regem pede o recorte quando o caso
-- nasce. Ele nasce desligado, e só o presidente liga, com a casa em ordem: a equipe ciente do aviso que conta disto, o relatório de impacto, a placa e o
-- Farol. Faltou um, o Regem não pede.
--
-- caixa_recorte_ajuste.pede_sozinho      o ajuste. Sem a linha da empresa, desligado.
-- caixa_recorte_ajuste.pede_sozinho_em   desde quando: o que aconteceu no caixa antes disto nunca é pedido sozinho.
-- caixa_recorte.sozinho_em               quando o Regem pediu sem ninguém tocar. Nula: o presidente pediu. É por ela que o teto é contado (3 por turno e
--                                        10 por dia em cada loja).
--
-- Nenhuma tabela nova. Aplicar na NUVEM antes do merge. Idempotente; nada apaga objeto.
set local lock_timeout = '5s';

alter table caixa_recorte_ajuste
  add column if not exists pede_sozinho    boolean not null default false,
  add column if not exists pede_sozinho_em timestamptz;
alter table caixa_recorte add column if not exists sozinho_em timestamptz;

-- O teto do dia e a nova tentativa olham só os que nasceram sozinhos.
create index if not exists ix_caixa_recorte_sozinho on caixa_recorte (tenant_id, sozinho_em) where sozinho_em is not null;

comment on column caixa_recorte_ajuste.pede_sozinho is 'Pedir o recorte quando o caso nasce (mig 670): desligado de fábrica, só o presidente liga';
comment on column caixa_recorte.sozinho_em is 'Quando o Regem pediu este recorte sem ninguém tocar (mig 670); nula: o presidente pediu';

-- ===== Conferência (no mesmo Run): as duas linhas têm de vir com `ok = true` =====
select 'as três colunas' as objeto,
       (select count(*) from information_schema.columns where table_schema = current_schema()
         and (table_name, column_name) in (('caixa_recorte_ajuste', 'pede_sozinho'), ('caixa_recorte_ajuste', 'pede_sozinho_em'), ('caixa_recorte', 'sozinho_em'))) = 3 as ok
union all
select 'o índice',
       (select count(*) from pg_indexes where schemaname = current_schema() and indexname = 'ix_caixa_recorte_sozinho') = 1;
