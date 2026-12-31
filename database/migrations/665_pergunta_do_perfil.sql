-- @cloud-only
-- 665 · A PERGUNTA DO PERFIL PELO WHATSAPP (pedido do dono de 30/12/2026: "vamos ter que pôr o cliente para concordar com os
-- termos e conseguirmos criar o perfil do cliente de acordo com os pedidos e horários"). Só NUVEM, como a 342 (robo_config): a
-- mensagem sai pelo WhatsApp oficial da loja, que só a nuvem alcança.
--
-- ⚠️ SEM USO: a pergunta não foi ao ar. Em 31/12/2026 o dono decidiu que não se pede permissão, se avisa: a ciência vai na tela que
-- envia o pedido e no resumo do atendente (`perfil-cliente/ciencia-no-pedido.ts`, com a prova na mesma `cliente_aviso_perfil`). A coluna
-- e o índice já estavam na nuvem e ficam lá, vazios: nenhum código os lê, e nenhuma linha usa a ação 'perguntar_perfil'.
--
-- O que entrou:
--   robo_config.pergunta_perfil — a loja liga (NASCE DESLIGADO; Delivery › Configurações › Robô de atendimento › "Perguntar se
--     pode guardar o resumo dos pedidos"). Ligado, quem pede pelo cardápio e ainda não viu o aviso do perfil (mig 489) recebe UMA
--     mensagem explicando o que a loja guarda, com os botões "Concordo" e "Não quero".
--   uq_pedido_envio_perguntar_perfil — a pergunta feita é uma linha em `pedido_envio` (acao = 'perguntar_perfil'), gravada ANTES
--     de mandar: uma por pedido, mesmo com duas réplicas da API. Índice parcial, só com essas linhas: é por ele que a resposta do
--     cliente acha a pergunta e que a tela conta quantos foram perguntados.
--
-- A resposta usa o que já existe: a prova em `cliente_aviso_perfil` (origem 'whatsapp') e o "não quero ser analisado" em
-- `cliente_escolha`. Sem tabela nova. Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente.
set local lock_timeout = '5s';

alter table robo_config add column if not exists pergunta_perfil boolean not null default false;

create unique index if not exists uq_pedido_envio_perguntar_perfil
  on pedido_envio (tenant_id, pedido_id) where acao = 'perguntar_perfil';

-- Conferência no MESMO Run: as duas linhas têm de vir com `ok = true`.
select 'robo_config.pergunta_perfil' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'robo_config'
                  and column_name = 'pergunta_perfil' and is_nullable = 'NO' and column_default = 'false') as ok
union all
select 'indice uq_pedido_envio_perguntar_perfil',
       exists (select 1 from pg_index i
                where i.indexrelid = to_regclass(current_schema() || '.uq_pedido_envio_perguntar_perfil')
                  and i.indisunique and i.indisvalid);
