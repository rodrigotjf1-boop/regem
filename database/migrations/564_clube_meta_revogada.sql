-- @cloud-only
-- 564 · CLUBE — A META QUE CAIU COM O CANCELAMENTO (PROMO-R1-35 da auditoria de Promoções, rodada 1 — 2º PDF, 06/12/2026).
-- Só NUVEM, como a 474 e a 479: o clube roda na nuvem; a loja não tem a tabela.
--
-- POR QUE EXISTE
--
-- A meta do mês: três pedidos válidos → o cliente escolhe o prêmio (cupom pessoal). Um dos três foi cancelado DEPOIS: a meta
-- passou a duas compras e "nível não atingido", mas o cupom ainda não usado continuava ativo. Agora a rotina da nuvem
-- (`ClubeMetaService.revogarMetasQueCairam`) confere cada direito da meta ainda não usado com a MESMA conta de pedidos da
-- escolha e, se a meta caiu, desliga o cupom e marca o direito como revogado — o prêmio JÁ usado fica (decisão adotada, a
-- mesma do cupom usado que continua consumido). O cliente pode conquistar o nível de novo depois.
--
-- O que entra:
--   clube_direito.meta_regra — a regra com que o cliente ganhou o direito da meta ({"pedidos": 3, "minimo": 40, "desde":
--     "<quando a meta foi ligada>"}): a revogação conta os pedidos com ESTA regra, nunca a de hoje — mudar a meta, o pedido
--     mínimo ou religar a meta não tira o prêmio de ninguém. Nulo = direito de antes desta migration (não se sabe a regra
--     com que foi ganho): não é revogado. Medido na nuvem em 06/12/2026, só lendo: nenhum direito da meta gravado.
--   clube_direito.revogado_em — quando o direito foi revogado (a referência ganha o sufixo ":revogado:<id>" para liberar o
--     índice único: a mesma conquista pode acontecer de novo no mês).
--   idx_clube_direito_meta_vigente — a fila da rotina: só os direitos da meta não revogados.
--
-- Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente. Colunas novas e nulas: nenhuma linha muda.
-- Aplicar ANTES do merge: a escolha do prêmio da meta grava `meta_regra` e a rotina lê as duas colunas.
set local lock_timeout = '5s';

alter table clube_direito add column if not exists meta_regra jsonb;
alter table clube_direito add column if not exists revogado_em timestamptz;
create index if not exists idx_clube_direito_meta_vigente on clube_direito (criado_em, id)
  where gatilho = 'meta' and revogado_em is null;

-- Conferência no MESMO Run: as três linhas têm de vir com `ok = true`.
select 'coluna clube_direito.meta_regra' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'clube_direito' and column_name = 'meta_regra') as ok
union all
select 'coluna clube_direito.revogado_em',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'clube_direito' and column_name = 'revogado_em')
union all
select 'a fila da revogação (o índice parcial)',
       to_regclass(current_schema() || '.idx_clube_direito_meta_vigente') is not null;
