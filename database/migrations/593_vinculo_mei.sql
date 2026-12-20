-- 593 — O VÍNCULO "MEI" DO ENTREGADOR PRESTADOR (frente 5, fase 11 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Entregadores", aprovado pelo dono em 18/12/2026 com as recomendadas;
-- CI-10: intermitente para quem a loja chama, MEI só no reforço que escolhe as corridas).
--
-- O valor "mei" no tipo `tipo_vinculo` do cadastro (`colaborador.vinculo`), ao lado do "intermitente" (mig 582). Quem é MEI fica
-- fora da Escala e do ponto, escolhe os pedidos que leva e só recebe por entrega, contra a NFS-e — as regras são do código
-- (`common/prestador.ts`); aqui entra só o valor.
--
-- ⚠️ A loja: o `colaborador` sincroniza nos DOIS sentidos e a loja sem esta migration recusa a linha com o valor novo. Por isso o
-- servidor só grava "mei" com todos os servidores de loja da empresa na versão que traz esta migration (a 1.30.22, a mesma do
-- "intermitente") — `servidoresAtrasados`.
-- Postgres: o valor novo do tipo só pode ser USADO depois do commit desta migration — nada abaixo o usa.
--
-- NÃO é só da nuvem. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente (`if not exists`); nada que apague objeto (LIC-171).
set local lock_timeout = '5s';

alter type tipo_vinculo add value if not exists 'mei';

-- ===== Conferência (no mesmo Run): a linha tem de vir com `ok = true` =====
select 'valor mei no tipo tipo_vinculo' as objeto,
       exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid
                 join pg_namespace n on n.oid = t.typnamespace
                where t.typname = 'tipo_vinculo' and e.enumlabel = 'mei'
                  and n.nspname = current_schema()) as ok;
