-- @cloud-only
-- 597 — O VIGIA DE CÓDIGO ENTREGA NA FILA DE ACHADOS DO HUB (AG4, fase 2; protótipo da fila aprovado pelo dono em 20/12/2026
-- com as recomendadas, FA-1 a FA-8). A aba "Vigia de código" vira um atalho para a fila do hub, e a história vem junto (FA-8):
-- uma vez só, o Regem manda o que já tinha, com o que foi decidido; depois entrega cada volta e lê de volta o que cada achado
-- virou. A prova e o passo a passo continuam só aqui.
--
-- vigia_codigo_sinal  — o andamento da ligação: quando a história foi, a última leitura, o endereço da fila, a última falha,
--                       quando tentar de novo e a vez de quem está mandando (a vencida, 10 min, é pega de novo).
--                       `hub_avisa_ate`: até quando vale a palavra do hub de que ele avisa a DMS dos achados (30 min por leitura).
-- vigia_codigo_volta  — quando a volta foi entregue ao hub (a pendente fica nula até o "ok") e, se o hub a recusou, até quando
--                       ela espera sem segurar as outras. `hub_avisa`: o e-mail dos achados desta volta é do hub.
-- vigia_codigo_achado — o código do achado na fila do hub ("A-0012").
-- vigia_entrega_hub   — (fase 4) os outros vigias do Regem que entregam lá: dependências, incidentes da loja, o auditor dos
--                       agentes e as provas. Uma linha por vigia: o resumo do que foi entregue por último, quando, a última
--                       falha e a vez de quem está mandando. Não guarda achado: cada volta é o retrato do que está aberto agora.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. É dado da DISTRIBUIÇÃO (sem `tenant_id`). Idempotente; nada que
-- apague objeto (LIC-171). Antes dela, tudo segue como estava: as decisões continuam no console do Regem.
set local lock_timeout = '5s';

alter table vigia_codigo_sinal
  add column if not exists hub_historia_em timestamptz,
  add column if not exists hub_lido_em     timestamptz,
  add column if not exists hub_endereco    text,
  add column if not exists hub_erro        text,
  add column if not exists hub_erro_em     timestamptz,
  add column if not exists hub_tentar_em   timestamptz,
  add column if not exists hub_pego_em     timestamptz,
  add column if not exists hub_avisa_ate   timestamptz;

alter table vigia_codigo_volta
  add column if not exists hub_em        timestamptz,
  add column if not exists hub_pular_ate timestamptz,
  add column if not exists hub_avisa     boolean not null default false;

alter table vigia_codigo_achado
  add column if not exists hub_codigo text;

-- As voltas que ainda não foram: a rotina lê só estas, da mais velha para a mais nova.
create index if not exists ix_vigia_codigo_volta_sem_hub on vigia_codigo_volta (recebida_em, id) where hub_em is null;

comment on column vigia_codigo_sinal.hub_historia_em is 'Quando a lista do vigia foi para a fila de achados do hub (mig 597). Depois dela, decidir é lá';
comment on column vigia_codigo_volta.hub_em is 'Quando esta volta foi entregue à fila de achados do hub (mig 597); nula = pendente';

create table if not exists vigia_entrega_hub (
  vigia        text primary key,
  marca        text,                    -- o resumo da última volta entregue (igual = não há novidade)
  entregue_em  timestamptz,             -- quando o hub disse "ok"
  erro         text,                    -- a última falha, em palavras (nula = a última foi bem)
  erro_em      timestamptz,
  tentar_em    timestamptz,             -- antes disto, não tenta (o hub sem a fila, o formato recusado)
  pego_em      timestamptz,             -- a vez de quem está mandando (a vencida, 10 min, é pega de novo)
  constraint ck_vigia_entrega_hub_vigia check (vigia ~ '^[a-z][a-z_]{2,39}$')
);
alter table vigia_entrega_hub enable row level security;
comment on table vigia_entrega_hub is 'Os vigias do Regem na fila de achados do hub (mig 597): a última entrega de cada um; da distribuição, sem loja; só nuvem';

-- Conferência no mesmo Run (LIC-171).
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'vigia_entrega_hub'
         and column_name in ('vigia', 'marca', 'entregue_em', 'erro', 'erro_em', 'tentar_em', 'pego_em')) <> 7 then
    raise exception 'mig 597: vigia_entrega_hub incompleta';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = current_schema()
         and ((table_name = 'vigia_codigo_sinal' and column_name in ('hub_historia_em', 'hub_lido_em', 'hub_endereco', 'hub_erro', 'hub_erro_em', 'hub_tentar_em', 'hub_pego_em', 'hub_avisa_ate'))
           or (table_name = 'vigia_codigo_volta' and column_name in ('hub_em', 'hub_pular_ate', 'hub_avisa'))
           or (table_name = 'vigia_codigo_achado' and column_name = 'hub_codigo'))) <> 12 then
    raise exception 'mig 597: colunas da ligação com o hub incompletas';
  end if;
end $$;
