-- @cloud-only
-- 568 · A VEZ DO CLIENTE NA ENTREGA (pedido do dono, 07/12/2026: "quando o entregador sai com mais de um pedido… o cliente não deve
-- ficar ciente de paradas… ideal é só conseguir acompanhar o entregador quando ele estiver indo na direção do pedido do cliente").
-- A regra mora em `backend/src/modules/delivery/vez-do-cliente.ts`: o pedido que saiu com o entregador da loja junto com outros e
-- que ainda não é o próximo recebe o aviso de que já está na rua (com o link do rastreio, que ainda não mostra o entregador); quando
-- o entregador termina a entrega de antes, o cliente recebe "o entregador está indo até você" e a página passa a mostrá-lo.
--
-- pedido_aviso_vez — uma linha por pedido que saiu FORA DA VEZ: `aguardando` até o aviso "está indo até você" sair (`avisado`,
--   pego por gravação condicional — a rotina de 30 s e o caminho rápido do "entregue" nunca avisam duas vezes) ou até o pedido ser
--   entregue, concluído ou cancelado antes disso (`encerrado`, sem aviso). O pedido que volta para a loja e sai de novo reabre a
--   mesma linha. `motivo` guarda o resultado (a linha do tempo do pedido, `pedido_envio`, também). Sem dado pessoal. As linhas
--   velhas saem pela própria rotina (resolvidas há 3 dias; esperando há 1 dia).
--   Sem chave estrangeira para `pedido_externo` (tabela quente: a criação da chave travaria as gravações dos pedidos); a rotina
--   junta pelo id e pela empresa, e a linha sem pedido some na limpeza.
--
-- Só NUVEM (V1, V37): o aviso e a rotina moram lá (o WhatsApp oficial e o app do entregador também); o servidor da loja só diz à
-- nuvem, no aviso de "saiu", se o pedido espera a vez. SO_NUVEM no `sync-daemon.mjs` (V21). `criado_em` pelo `clock_timestamp()`
-- (V9, ERR-379). RLS ligada e SEM política, como a 560. Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente.
set local lock_timeout = '5s';

create table if not exists pedido_aviso_vez (
  pedido_id     uuid primary key,
  tenant_id     uuid not null references empresa(id) on delete cascade,
  situacao      text not null default 'aguardando',
  criado_em     timestamptz not null default clock_timestamp(),
  resolvido_em  timestamptz,
  motivo        text,
  constraint ck_pedido_aviso_vez_situacao check (situacao in ('aguardando', 'avisado', 'encerrado'))
);
-- A rotina e o caminho rápido leem só quem espera (por empresa, do mais antigo ao mais novo).
create index if not exists idx_pedido_aviso_vez_aguardando on pedido_aviso_vez (tenant_id, criado_em) where situacao = 'aguardando';
alter table pedido_aviso_vez enable row level security;

-- Conferência (no mesmo Run, na nuvem): a tabela, a regra da situação, o índice e a RLS.
select
  to_regclass(current_schema() || '.pedido_aviso_vez') is not null as tabela,
  exists (select 1 from pg_constraint where conname = 'ck_pedido_aviso_vez_situacao') as regra_da_situacao,
  to_regclass(current_schema() || '.idx_pedido_aviso_vez_aguardando') is not null as indice,
  (select relrowsecurity from pg_class where oid = to_regclass(current_schema() || '.pedido_aviso_vez')) as rls;
