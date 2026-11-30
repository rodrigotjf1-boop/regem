-- @cloud-only
-- 527_aviso_portaria.sql — o "entregador chegando" ANTES para quem mora em apartamento ou condomínio, com a pergunta da
-- portaria (Q5 do docs/plano-atendente-qualidade.md; pedido do dono em 29/11/2026: "aviso personalizado quando o entregador
-- estiver próximo e a entrega for em apartamento… avisar que está chegando, se pode aguardar na portaria").
--
--  • entregador_config.aviso_portaria_min — quantos minutos antes avisar (0 = desligado; 2, 3 ou 5). Nasce DESLIGADO: o dono
--    liga em Delivery › Entregadores, ao lado do "Raio do aviso de chegada".
--  • entregador_chegada.portaria_avisada_em — quando o aviso da portaria saiu (uma vez por pedido; a resposta do cliente vai
--    ao entregador enquanto o pedido está a caminho).
--
-- Só nuvem (as duas tabelas são @cloud-only — migrations 201 e 202). Aditiva e idempotente; `if exists` porque os testes
-- aplicam esta migration num banco de loja que pode não ter uma das duas tabelas.

alter table if exists entregador_config add column if not exists aviso_portaria_min integer not null default 0;
alter table if exists entregador_chegada add column if not exists portaria_avisada_em timestamptz;
