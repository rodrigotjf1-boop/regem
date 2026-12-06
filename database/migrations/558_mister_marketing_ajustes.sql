-- @cloud-only
-- 558 — MISTER: os dois ajustes do marketing do Liame por empresa (PC11b do `docs/plano-mister-marketing.md`, aprovado pelo
-- dono em 28/11/2026 com o protótipo P49 `mockups/regem-mister-marketing.html` — "Mister na loja" › Avisos e relatórios ›
-- Marketing (Liame) › "Quem mais vê e o resumo da semana"; decisões D-PC-43 e D-PC-45).
--
--   mister_conversa_config.marketing_gerente    "O gerente vê o marketing da loja dele" — pelo Mister, o plano, as postagens, o
--     material, as datas e as sugestões, SEM valores: os blocos C e D (pedidos, receita e verba) são cortados no servidor, nunca
--     pela IA. Vale para todos os gerentes da empresa. Nasce DESLIGADO (D-PC-43); só o presidente muda (a tela é da PC11c).
--   mister_conversa_config.marketing_no_resumo  "Marketing no resumo da semana" — um bloco no fim do resumo da semana do Mister,
--     com os números do Liame e a data deles (o resumo do dia nunca leva). Nasce LIGADO (D-PC-45: "liga sozinho quando a
--     permissão é liberada, com o ajuste para tirar"); só o presidente muda (a tela é da PC11c).
--
-- Sem linha salva da empresa, valem os padrões acima (o leitor usa o mesmo padrão: `mister-marketing.leitura.ts`).
--
-- ⚠️ SÓ NUVEM: `mister_conversa_config` é SO_NUVEM no sync-daemon e o servidor da loja pula o arquivo. Sem instrução
--    destrutiva (sem `drop`): vai pelo MCP (LIC-171, ERR-225). Idempotente; não apaga nem muda dado. Aplicar na NUVEM antes do merge.
set local lock_timeout = '5s';

do $$
begin
  if to_regclass(current_schema() || '.mister_conversa_config') is null then
    raise exception 'A 558 depende da 440 (mister_conversa_config): aplique-a antes.';
  end if;
end $$;

-- Uma instrução só (a tabela travada uma vez — ERR-539).
alter table mister_conversa_config
  add column if not exists marketing_gerente boolean not null default false,
  add column if not exists marketing_no_resumo boolean not null default true;

comment on column mister_conversa_config.marketing_gerente is
  'PC11b (mig 558, D-PC-43): o gerente vê o marketing do Liame da loja dele pelo Mister, sem os blocos C e D. Nasce desligado; só o presidente muda.';
comment on column mister_conversa_config.marketing_no_resumo is
  'PC11b (mig 558, D-PC-45): o bloco do marketing do Liame no fim do resumo da semana. Nasce ligado; só o presidente muda.';

-- Conferência no MESMO Run: as duas linhas têm de vir com `ok = true`.
select 'marketing_gerente: boolean, não nulo, padrão false' as objeto,
       coalesce((select data_type = 'boolean' and is_nullable = 'NO' and column_default = 'false'
                   from information_schema.columns
                  where table_schema = current_schema() and table_name = 'mister_conversa_config' and column_name = 'marketing_gerente'), false) as ok
union all
select 'marketing_no_resumo: boolean, não nulo, padrão true',
       coalesce((select data_type = 'boolean' and is_nullable = 'NO' and column_default = 'true'
                   from information_schema.columns
                  where table_schema = current_schema() and table_name = 'mister_conversa_config' and column_name = 'marketing_no_resumo'), false);
