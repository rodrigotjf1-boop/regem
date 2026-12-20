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

-- Conferência no mesmo Run (LIC-171).
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema()
         and ((table_name = 'vigia_codigo_sinal' and column_name in ('hub_historia_em', 'hub_lido_em', 'hub_endereco', 'hub_erro', 'hub_erro_em', 'hub_tentar_em', 'hub_pego_em', 'hub_avisa_ate'))
           or (table_name = 'vigia_codigo_volta' and column_name in ('hub_em', 'hub_pular_ate', 'hub_avisa'))
           or (table_name = 'vigia_codigo_achado' and column_name = 'hub_codigo'))) <> 12 then
    raise exception 'mig 597: colunas da ligação com o hub incompletas';
  end if;
end $$;
