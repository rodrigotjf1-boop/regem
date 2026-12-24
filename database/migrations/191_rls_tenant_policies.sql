-- @cloud-only
-- 191 — RLS por tenant (Fase 3: policies). SUBSTITUÍDA pela 615 em 23/12/2026: este arquivo não faz mais nada.
--
-- Ela criava as regras do papel `regem_rls` só quando o papel já existia, e ele não existiu em banco nenhum até a 615: nunca teve
-- efeito. O papel é do servidor inteiro, não de um banco. Num banco montado do zero num servidor que já o tem, as regras daqui
-- entrariam primeiro e a 615 as deixaria como estão, com dois defeitos: `current_setting('app.tenant', true)::uuid` dá erro com a
-- variável vazia (é como fica a conexão que volta ao pool), e as tabelas da distribuição ficavam abertas para ler e gravar.
--
-- Hoje: `615_barreira_por_empresa.sql` e `docs/rls-multitenant.md`.
select 1;
