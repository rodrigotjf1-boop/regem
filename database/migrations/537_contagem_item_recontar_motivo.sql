-- 537 — O MOTIVO DA RECONTAGEM guardado na leitura (EST-R5-02 da auditoria do Estoque, rodada 5).
--
-- ⚠️ NÃO é @cloud-only: a contagem é salva no SERVIDOR DA LOJA e na nuvem; `contagem_item` sincroniza nos dois sentidos e o
--    sync cruza as colunas pelo `information_schema` (a ponta ainda sem a coluna só não a recebe).
-- ⚠️ Aplicar na NUVEM ANTES do merge: o serviço lê e grava a coluna em toda gravação de contagem. Aditiva e idempotente.
--
-- POR QUE EXISTE
--
-- Saldo 10, saída de 2, leitura de 10 SEM a hora (app antigo) com o ajuste ligado: a 1ª gravação guarda a leitura e manda
-- recontar (`movimento_sem_hora`), sem ajustar. A resposta se perdia e o reenvio da MESMA leitura passava como "já guardada":
-- zero ajustes e a lista do que recontar vazia — a tela dizia "Contagem salva e estoque ajustado". A leitura que pede
-- conferência agora guarda o motivo; o reenvio devolve o mesmo produto com o mesmo motivo.

alter table contagem_item add column if not exists recontar_motivo text;
