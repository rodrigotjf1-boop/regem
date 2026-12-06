-- @cloud-only
-- 9XX (número provisório — o coordenador dá o final) · A CHAVE DA CRIAÇÃO DA CAMPANHA (auditoria de Promoções R1b, 06/12/2026 —
-- PROMO-R1-36, V149). Só NUVEM, como a 195 (SO_NUVEM no sync-daemon: nada a classificar, não pede `.exe`).
--
-- Delivery › Marketing › "Criar campanha" manda uma CHAVE por intenção (a mesma até a resposta chegar, também depois de
-- recarregar — `frontend/src/lib/intencao-pendente.ts`). O id da campanha sai dela (`uuidDeChave('campanha', empresa, chave)`):
-- o reenvio depois de uma resposta perdida não monta a segunda fila para as mesmas pessoas. Para o reenvio saber se é o MESMO
-- pedido (devolve a campanha já criada) ou outro com a mesma chave (409 com a gravada), a campanha guarda a assinatura do pedido:
--
-- campanha.assinatura_da_criacao — sha256 do pedido de criação normalizado (`assinaturaDaCriacao` em
--   `backend/src/modules/campanha/regras-da-campanha.ts`). Nulo = criada sem chave (o Mister, campanhas antigas).
--
-- Coluna nova, nula, sem reescrever a tabela. Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente.
set local lock_timeout = '5s';

alter table campanha add column if not exists assinatura_da_criacao text;

-- Conferência (no mesmo Run).
select (select count(*) from information_schema.columns where table_schema = current_schema()
          and table_name = 'campanha' and column_name = 'assinatura_da_criacao') = 1 as ok;
