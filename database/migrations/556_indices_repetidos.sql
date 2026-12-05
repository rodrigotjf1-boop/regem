-- 556 — Tira os três índices REPETIDOS (DES-R1-22 da auditoria de Desempenho, rodada 1, 05/12/2026).
--
-- ⚠️ NÃO é @cloud-only: as cópias nasceram nos dois lados (nuvem e servidor da loja) pelas migrations 139, 218 e 274.
-- ⚠️ Tem `drop index`: pelo MCP volta "declined" (ERR-225) — na NUVEM vai pelo SQL Editor do Supabase, pelo dono. NÃO segura o
--    merge: nenhum código depende dos nomes (só existiam nas migrations), e o índice que fica é idêntico ao que sai. Idempotente
--    (`if exists`): na loja, a atualização reaplica e não acha nada da segunda vez.
--
-- POR QUE EXISTE
--
-- Cada par abaixo é a MESMA árvore com dois nomes — a cópia não ajuda leitura nenhuma (o planejador usa uma só) e toda
-- gravação na tabela atualiza as duas (e a única, a 139, confere a unicidade duas vezes):
--
--   tabela               | fica (o mais antigo)                         | sai (a cópia)
--   comanda              | idx_comanda_tenant (020)                     | ix_comanda_tenant_status (218)
--   cashback_movimento   | idx_cashback_mov_tel (078)                   | idx_cashback_movimento_saldo (274)
--   cardapio_config      | idx_cardapio_evolution_instancia (081, único)| cardapio_config_evolution_instancia_uidx (139, único)
--
-- As migrations 139, 218 e 274 não criam mais a cópia (a loja reaplica todas a cada atualização — ERR-640). O isolamento
-- da instância do WhatsApp por loja (o motivo da 139) continua garantido pelo índice único da 081.
--
-- Guarda: só tira a cópia se o índice que FICA existe e é válido (nunca deixa a tabela sem nenhum dos dois).

do $$
declare
  par record;
begin
  for par in
    select * from (values
      ('idx_comanda_tenant', 'ix_comanda_tenant_status'),
      ('idx_cashback_mov_tel', 'idx_cashback_movimento_saldo'),
      ('idx_cardapio_evolution_instancia', 'cardapio_config_evolution_instancia_uidx')
    ) as v(fica, sai)
  loop
    if exists (
      select 1
        from pg_index i
        join pg_class c on c.oid = i.indexrelid
        join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = current_schema() and c.relname = par.fica and i.indisvalid
    ) then
      execute format('drop index if exists %I.%I', current_schema(), par.sai);
    else
      raise notice 'DES-R1-22: % não existe ou não é válido — % fica', par.fica, par.sai;
    end if;
  end loop;
end $$;

-- ── Conferência (rodar no MESMO Run) ──────────────────────────────────────────────────
select v.fica || ' (fica)' as item,
       case when to_regclass(current_schema() || '.' || v.fica) is not null then 'ok' else 'FALTA' end as estado
  from (values ('idx_comanda_tenant'), ('idx_cashback_mov_tel'), ('idx_cardapio_evolution_instancia')) as v(fica)
union all
select v.sai || ' (sai)',
       case when to_regclass(current_schema() || '.' || v.sai) is null then 'ok' else 'AINDA EXISTE' end
  from (values ('ix_comanda_tenant_status'), ('idx_cashback_movimento_saldo'), ('cardapio_config_evolution_instancia_uidx')) as v(sai);
