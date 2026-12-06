-- 554 — CORRIGIR E DESFAZER LANÇAMENTOS DO ESTOQUE (frente "Movimentações do estoque", fase M1; protótipo aprovado
-- `mockups/regem-estoque-movimentacoes.html`, decisões MV-2, MV-3 e MV-7, 04/12/2026).
--
-- ⚠️ NÃO é @cloud-only: o movimento nasce no SERVIDOR DA LOJA e na nuvem, sobe e desce pelo sync (`movimento_estoque` é
--    "sobe" + pull só acréscimo). A coluna que falta de um lado é descartada calada pelo sync — por isso roda nos dois.
-- ⚠️ Aplicar na NUVEM ANTES do merge. Aditiva e idempotente; sem índice novo (as consultas da correção vão pelo produto e pela
--    loja, já indexados), então não trava a tabela: só duas colunas que aceitam vazio.
--
-- POR QUE EXISTE
--
-- O razão do estoque só cresce: UPDATE e DELETE nunca viajam no sync. Corrigir um lançamento (a nota que entrou com a
-- embalagem errada, a contagem digitada errado) é, portanto, um ESTORNO (o mesmo tipo da linha, com a quantidade de sinal
-- trocado) e um LANÇAMENTO NOVO com o certo — nunca o número editado por cima. As duas linhas novas apontam a linha ORIGINAL
-- em `corrige_id` (a raiz da correção: corrigir de novo aponta a mesma raiz), e `ref_tipo`/`ref_id` dizem qual linha cada uma
-- estorna ou corrige ('correcao_estorno' / 'correcao', `ref_id` = a linha viva que foi corrigida). Desfazer é só o estorno.
-- Quem liberou com a senha (presidente, gerente ou supervisão) fica em `autorizado_por`.

alter table movimento_estoque add column if not exists corrige_id uuid;
alter table movimento_estoque add column if not exists autorizado_por uuid;

comment on column movimento_estoque.corrige_id is
  'Linha ORIGINAL que esta corrige (estorno ou lançamento novo da correção). Null = lançamento original.';
comment on column movimento_estoque.autorizado_por is
  'Colaborador que liberou a correção com a senha (presidente, gerente ou supervisão).';
