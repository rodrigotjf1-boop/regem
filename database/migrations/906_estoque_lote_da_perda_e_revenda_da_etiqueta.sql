-- 906 (PROVISÓRIA da frente F — o coordenador renumera na integração) — O LOTE ESCOLHIDO NA PERDA E O INSUMO DE REVENDA NA ETIQUETA
-- (auditoria do Estoque, rodada 1 de 06/12/2026, PDF "Regem_Estoque_R1_c5dbae1").
--
-- (1) EST-R1-95: a repetição de uma perda (a mesma chave da gaveta) conferia o lote pedido entre os lotes que a 1ª BAIXOU. Com 1 kg no
--     lote B e 9 kg no A, a perda de 3 kg escolhendo o B baixava B = 1 e A = 2 (o PVPS completa); o reenvio escolhendo o A achava o A
--     entre os baixados e devolvia "sucesso" com a perda antiga. Agora a perda guarda o lote ESCOLHIDO (`desperdicio.lote_id`) e a
--     repetição compara por ele (V149: diferente → 409).
-- (2) EST-R1-80: a etiqueta gerada pelo PRODUTO de revenda (ligado a um insumo por `produto.item_id`, mig 148) nascia sem o insumo, e
--     a perda dela não baixava nada (o vinho com 5 garrafas seguia com 5). Agora a geração guarda o insumo em `item_id` e a conversão
--     daquela hora em `etiqueta_validade.item_fator` (quanto da unidade do estoque sai a cada unidade da etiqueta, o
--     `produto.item_fator`); a perda baixa pelo vínculo salvo.
--
-- Colunas novas em tabelas que já sincronizam nos dois sentidos (desperdicio, etiqueta_validade): nada a classificar no sync-daemon
-- (V21 — nem tabela nem tenant_id novos; o sync passa as colunas que os dois lados têm). Sem índice: ninguém busca por elas; a
-- conferência lê a linha pelo id. `add column` sem default não reescreve a tabela.
-- Idempotente, sem remover nada (V9, LIC-171). Vale nos DOIS lados (nuvem e servidor da loja).
set local lock_timeout = '5s';

alter table desperdicio add column if not exists lote_id uuid;
alter table etiqueta_validade add column if not exists item_fator numeric;
