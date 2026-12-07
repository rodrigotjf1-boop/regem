-- 904 (número PROVISÓRIO da frente D — o coordenador renumera na integração) — O SALDO ESPERADO NO INSTANTE DA LEITURA guardado
-- na linha da contagem (EST-R1-92 da auditoria do Estoque, rodada 1 de 06/12/2026).
--
-- ⚠️ NÃO é @cloud-only: a contagem é salva no SERVIDOR DA LOJA e na nuvem; `contagem_item` sincroniza nos dois sentidos e o
--    sync cruza as colunas pelo `information_schema` (a ponta ainda sem a coluna só não a recebe — como a 537).
-- ⚠️ Aplicar na NUVEM ANTES do merge: o serviço grava a coluna em toda leitura nova e o histórico a lê. Aditiva e idempotente.
--
-- POR QUE EXISTE
--
-- 10 kg na abertura, saída de 2 kg antes da leitura, contados 8: o fechamento usa o saldo do INSTANTE da leitura (8) e não ajusta
-- nada — certo. O histórico comparava a leitura com o saldo da ABERTURA (`saldo_sistema` = 10) e mostrava "1 produto com
-- diferença" numa contagem que bateu. O saldo do instante depende dos movimentos e dos ajustes até a gravação; refeito depois
-- (num histórico lido dias depois, com outras contagens e o sync no meio) não daria o mesmo número. Agora a gravação guarda, na
-- própria linha, a base que o fechamento usou; o histórico compara com ela. Linha antiga (sem a coluna preenchida): a régua de
-- antes, o saldo da abertura.

alter table contagem_item add column if not exists saldo_esperado numeric;
