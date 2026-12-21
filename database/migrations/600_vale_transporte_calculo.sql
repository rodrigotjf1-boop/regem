-- @cloud-only
-- 600 — O CÁLCULO DO VALE-TRANSPORTE (contratação, `docs/plano-contratacao-intermitente.md`, seção 7, item 1; pedido do dono de
-- 21/12/2026: "adicione o cálculo de vale transporte logo"). Até aqui o Regem marcava o vale do turno creditado no cartão, mas não
-- fazia o desconto, e não fazia conta nenhuma para quem é CLT. A regra (`backend/src/common/vale-transporte.ts`):
--   * quem usa o vale paga até 6% do SALÁRIO BÁSICO, sem os adicionais e as vantagens; a empresa paga o resto (Decreto 10.854/2021,
--     arts. 114, I e II, e 117, I);
--   * o desconto é proporcional aos vales concedidos para o período a que o salário se refere (art. 115), e nunca passa do valor
--     deles (art. 116); a lei autoriza o desconto, não obriga (art. 114, parágrafo único): a loja pode descontar menos;
--   * no intermitente, o período é a convocação (o pagamento sai no fim de cada período — CLT, art. 452-A §6º): o desconto vai na
--     conta do dia; no CLT, é o mês.
-- Tudo em tabelas que já são só da nuvem (580, 583 e 591): nada daqui desce à loja (`sync-daemon`: SO_NUVEM). ⚠️ NUVEM antes do merge.
--
-- contratacao_ajuste.vale_desconto_pct — quanto a loja desconta (de 0 a 6; padrão 6). Baixa quando a convenção da loja manda.
-- admissao.vt_valor_dia_centavos — a ida e a volta de UM dia de trabalho, informada pela loja. Vence a estimativa da ficha do
--   candidato (o que a pessoa disse que gasta). Nulo = usa a ficha.
-- conta_do_dia.vale_centavos / vale_desconto_pct / vale_desconto_centavos — o vale do turno, o percentual e o desconto CONGELADOS no
--   lançamento do pagamento (a conta paga nunca muda; o vale marcado depois não desconta).

alter table contratacao_ajuste add column if not exists vale_desconto_pct smallint not null default 6;
do $$ begin
  alter table contratacao_ajuste add constraint ck_contratacao_ajuste_vale_pct check (vale_desconto_pct between 0 and 6);
exception when duplicate_object then null; end $$;
comment on column contratacao_ajuste.vale_desconto_pct is
  'Vale-transporte (mig 600): o desconto em % do salário básico, de 0 a 6 (Decreto 10.854/2021, art. 114: autoriza até 6%, não obriga)';

alter table admissao add column if not exists vt_valor_dia_centavos integer;
do $$ begin
  alter table admissao add constraint ck_admissao_vt_valor_dia check (vt_valor_dia_centavos is null or vt_valor_dia_centavos between 1 and 20000);
exception when duplicate_object then null; end $$;
comment on column admissao.vt_valor_dia_centavos is
  'Vale-transporte (mig 600): a ida e a volta de um dia, informada pela loja; vence a estimativa da ficha do candidato';

alter table conta_do_dia add column if not exists vale_centavos integer;
alter table conta_do_dia add column if not exists vale_desconto_pct smallint;
alter table conta_do_dia add column if not exists vale_desconto_centavos integer;
do $$ begin
  alter table conta_do_dia add constraint ck_conta_do_dia_vale check (
    (vale_desconto_centavos is null or vale_desconto_centavos >= 0)
    and (vale_desconto_pct is null or vale_desconto_pct between 0 and 6)
    and (vale_desconto_centavos is null or vale_centavos is null or vale_desconto_centavos <= vale_centavos));
exception when duplicate_object then null; end $$;
comment on column conta_do_dia.vale_desconto_centavos is
  'Vale-transporte (mig 600): o desconto congelado no pagamento — o menor entre o % das horas do turno e o vale creditado';

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
select c.tabela || '.' || c.coluna as objeto,
       exists (select 1 from information_schema.columns i
                where i.table_schema = current_schema() and i.table_name = c.tabela and i.column_name = c.coluna) as ok
  from (values ('contratacao_ajuste', 'vale_desconto_pct'), ('admissao', 'vt_valor_dia_centavos'), ('conta_do_dia', 'vale_centavos'),
               ('conta_do_dia', 'vale_desconto_pct'), ('conta_do_dia', 'vale_desconto_centavos')) c(tabela, coluna)
union all
select r.nome,
       exists (select 1 from pg_constraint k join pg_class t on t.oid = k.conrelid
                where k.conname = r.nome and t.relnamespace = current_schema()::regnamespace)
  from (values ('ck_contratacao_ajuste_vale_pct'), ('ck_admissao_vt_valor_dia'), ('ck_conta_do_dia_vale')) r(nome);
