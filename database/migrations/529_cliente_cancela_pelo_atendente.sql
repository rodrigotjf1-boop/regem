-- @cloud-only
-- 529_cliente_cancela_pelo_atendente.sql — "O CLIENTE CANCELA PELO ATENDENTE" (C12 da Q3 do docs/plano-atendente-qualidade.md;
-- protótipo `mockups/regem-cancelamento-pelo-cliente.html` aprovado pelo dono em 30/11/2026 com as correções).
--
--  • robo_config.cliente_cancela — o ajuste do grupo "Pedido alterado" (Delivery › Configurações › Atendimento). LIGADO de
--    fábrica (pedido do dono: "por padrão deixamos marcado"): com o pedido em análise ou em produção, o atendente cancela
--    quando o cliente pede e confirma; desligado, a cozinha segura o pedido e o cancelamento vai para a equipe.
--
-- Só a coluna: a pausa do cancelamento usa a trava da mig 517 (o "quer" = "Cancelar o pedido", sem coluna nova — o servidor
-- da loja de versão anterior segura do mesmo jeito) e os avisos ao entregador usam o motivo "outro" da 391.
-- Só NUVEM (robo_config é @cloud-only — mig 342). Aditiva e idempotente; nada que apague objeto (V9, LIC-171).
set local lock_timeout = '5s';

alter table if exists robo_config add column if not exists cliente_cancela boolean not null default true;
