-- 530 — A ESCOLHA DA VALIDADE NA NOTA AVULSA E A CHAVE DA LEITURA DA ETIQUETA (auditoria do Estoque, rodada 3, 30/11/2026).
-- (Era a 533 provisória da rodada; a 529 está reservada à sessão do atendente.)
--
-- (1) EST-R3-01: a nota avulsa (Estoque › Recebimento) confirmava o produto com "Validade obrigatória no recebimento" sem data,
--     sem lote e sem pendência — o pedido de compra já exigia uma das três (a data, "sem validade" ou "não sei"). A nota é
--     salva como rascunho e confirmada depois, então a escolha da linha precisa ficar guardada: `validade_indefinida` ("sem
--     validade") e `validade_pendente` ("não sei" — o lote nasce com a validade pendente, como no pedido, mig 504).
-- (2) EST-R3-04: repetir a leitura do código depois de a resposta se perder marcava como CONSUMIDO o pote que a 1ª leitura tinha
--     acabado de abrir. A tela manda a chave da tentativa e a etiqueta guarda a da última leitura que a mudou: a mesma chave de
--     novo devolve o que a 1ª fez, sem mudar nada.
--
-- Colunas novas em tabelas que já sincronizam nos dois sentidos (recebimento_item, etiqueta_validade): nada a classificar no
-- sync-daemon (V21 — nem tabela nem tenant_id novos). `add column ... default false` não reescreve a tabela.
-- Idempotente, sem remover nada (V9, LIC-171). Vale nos DOIS lados (nuvem e servidor da loja).
set local lock_timeout = '5s';

alter table recebimento_item add column if not exists validade_indefinida boolean not null default false;
alter table recebimento_item add column if not exists validade_pendente boolean not null default false;
alter table etiqueta_validade add column if not exists leitura_chave text;
