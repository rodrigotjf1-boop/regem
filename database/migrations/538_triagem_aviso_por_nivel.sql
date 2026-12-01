-- @cloud-only
-- 538_triagem_aviso_por_nivel.sql — A TRIAGEM, T1b-2: o AVISO AO GERENTE POR NÍVEL (Q2 do docs/plano-atendente-qualidade.md;
-- protótipo `mockups/regem-triagem-atendimento.html` aprovado em 01/12/2026 — o grupo "Triagem · avisar o gerente" e a TR-13).
-- Só NUVEM, como a 375: o aviso ao WhatsApp do gestor mora nela (a loja não tem esta tabela).
--
--  • aviso_gestor_whatsapp.nivel — o nível da triagem do aviso "ninguém pegou" (1 Imediato … 5 Não urgente). Desde a triagem a
--    marca `escalado` do caso leva o nível em que a loja pediu o aviso (na hora ou ao passar do alvo — os ajustes da triagem); o
--    caso que SOBE de nível depois de avisado avisa de novo, uma vez por nível: o `id` do aviso passa a ser a chave
--    (caso, gestor, tipo, nível). Null = o aviso de antes da triagem (e as decisões, que não têm nível).
--  • aviso_gestor_whatsapp.pegou_avisado_em — TR-13: quando alguém pega o caso de que o gestor foi avisado, uma linha no mesmo
--    canal ("O Bruno pegou o caso da Joana às 20:17. Não precisa fazer nada."). A rotina marca aqui ANTES de mandar (a réplica
--    que marcou é a que manda) — também quando não dá para mandar (fora da janela de 24 h da API oficial só sai modelo).
-- Aditiva e idempotente; vai pelo MCP do Supabase sem instrução destrutiva (V9, ERR-225, LIC-171): o tipo continua 'ninguem_pegou'
-- (a trava `ck_aviso_gestor_whatsapp_tipo` não muda).
set local lock_timeout = '5s';

alter table aviso_gestor_whatsapp add column if not exists nivel smallint;
alter table aviso_gestor_whatsapp add column if not exists pegou_avisado_em timestamptz;

do $$
begin
  if not exists (
    select 1
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where c.conname = 'ck_aviso_gestor_whatsapp_nivel'
       and t.relname = 'aviso_gestor_whatsapp'
       and n.nspname = current_schema()
  ) then
    alter table aviso_gestor_whatsapp
      add constraint ck_aviso_gestor_whatsapp_nivel check (nivel is null or nivel between 1 and 5);
  end if;
end $$;

-- A rotina do "pegou" procura os avisos já enviados de um caso que ainda não ganharam a linha.
create index if not exists idx_aviso_gestor_whatsapp_pegou
  on aviso_gestor_whatsapp (chamado_id)
  where tipo = 'ninguem_pegou' and pegou_avisado_em is null;

-- Conferência no MESMO Run: a linha tem de vir com `ok = true`.
select 'aviso_gestor_whatsapp: nivel, pegou_avisado_em, ck_aviso_gestor_whatsapp_nivel e idx_aviso_gestor_whatsapp_pegou' as objeto,
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'aviso_gestor_whatsapp'
           and column_name in ('nivel', 'pegou_avisado_em')) = 2
       and exists (select 1 from pg_constraint c
                     join pg_class t on t.oid = c.conrelid
                     join pg_namespace n on n.oid = t.relnamespace
                    where c.conname = 'ck_aviso_gestor_whatsapp_nivel' and t.relname = 'aviso_gestor_whatsapp'
                      and n.nspname = current_schema())
       and exists (select 1 from pg_indexes
                    where schemaname = current_schema() and indexname = 'idx_aviso_gestor_whatsapp_pegou') as ok;
