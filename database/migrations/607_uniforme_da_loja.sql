-- @cloud-only
-- 607 — O UNIFORME DA LOJA (contratação, `docs/plano-contratacao-intermitente.md`, seção 7; pedido do dono de 21/12/2026: "pode
-- montar… duas blusas personalizadas da loja e uma touca personalizada… calça preta e tênis por conta do colaborador"). O que a
-- loja escreve em Pessoas › Contratação › Ajustes › Uniforme e que vai no "Termo de entrega e responsabilidade do uniforme" do
-- envelope de admissão (`backend/src/modules/contrato/textos/uniforme-v1.ts`). A tabela já é só da nuvem (580): nada daqui desce à
-- loja (`sync-daemon`: SO_NUVEM). ⚠️ NUVEM antes do merge.
--
-- contratacao_ajuste.uniforme — jsonb, um por loja, gravado inteiro por um só caminho (o salvar dos Ajustes):
--   { "pecas": [ { "nome", "quantidade", "valorCentavos" } ], "prazoMeses", "descartaveis" | null, "roupaPropria" | null }
--   Nulo = a loja não escreveu o uniforme: o envelope sai sem o termo. A forma de cada campo é conferida no servidor
--   (`contrato/uniforme.ts`); aqui, só o que impede um termo sem peça.

alter table contratacao_ajuste add column if not exists uniforme jsonb;
do $$ begin
  alter table contratacao_ajuste add constraint ck_contratacao_ajuste_uniforme check (
    uniforme is null
    or case when coalesce(jsonb_typeof(uniforme -> 'pecas'), '') = 'array'
            then jsonb_array_length(uniforme -> 'pecas') between 1 and 10
            else false end);
exception when duplicate_object then null; end $$;
comment on column contratacao_ajuste.uniforme is
  'Uniforme da loja (mig 607): as peças com a quantidade e o valor, o prazo de uso em meses, os descartáveis e a roupa própria; nulo = sem o termo no envelope';

-- ===== Conferência (no mesmo Run): as duas linhas têm de vir com `ok = true` =====
select 'contratacao_ajuste.uniforme' as objeto,
       exists (select 1 from information_schema.columns i
                where i.table_schema = current_schema() and i.table_name = 'contratacao_ajuste' and i.column_name = 'uniforme'
                  and i.data_type = 'jsonb') as ok
union all
select 'ck_contratacao_ajuste_uniforme',
       exists (select 1 from pg_constraint k join pg_class t on t.oid = k.conrelid
                where k.conname = 'ck_contratacao_ajuste_uniforme' and t.relnamespace = current_schema()::regnamespace);
