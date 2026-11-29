-- 523 — A RESERVA DO AGENTE TEF POR LOTE E A CONTAGEM DE FECHAMENTO QUE PERDE NO SYNC (auditoria do Financeiro, rodada 3,
-- 29/11/2026 — FIN-R3-02 e FIN-R3-12). Número provisório: renumerar ao mesclar se outra migration entrar antes.
--
-- FIN-R3-02: o agente TEF pede as cobranças pendentes e a API já as devolve RESERVADAS (`processando`, FIN-R2-27). Se a
-- resposta dessa leitura se perdia na rede, as cobranças ficavam "processando" para sempre: nenhum agente as recebia de
-- novo e o PDV esperava uma maquininha que nunca foi chamada. Agora:
--  • `reserva_lote` — o lote que o agente grava no disco ANTES de pedir: a repetição com o mesmo lote devolve as mesmas;
--  • `reservado_em` / `reserva_confirmada_em` — o agente confirma o recebimento antes de mandar ao pinpad; a reserva que
--    ninguém confirmou em 2 minutos (o agente perdeu a resposta E o disco) volta para a fila.
-- FIN-R3-12: dois fechamentos do mesmo caixa (loja e nuvem) com contagens diferentes. O sync agora escolhe o mesmo vencedor
-- nos dois sentidos; a contagem que PERDE fica guardada na auditoria do lado que a perdeu (a da loja sobe com a auditoria),
-- para o gestor conferir. Só o sync troca um fechamento por outro (o app nunca altera um caixa fechado).
--
-- Idempotente; função e gatilho por `create or replace` (Postgres 14+), sem remover objeto antes (V9, LIC-171); não apaga
-- nada. Vale nos DOIS lados (nuvem e servidor da loja).
set local lock_timeout = '5s';

alter table pagamento_tef add column if not exists reserva_lote text;
alter table pagamento_tef add column if not exists reservado_em timestamptz;
alter table pagamento_tef add column if not exists reserva_confirmada_em timestamptz;
create index if not exists idx_pagamento_tef_reserva_lote on pagamento_tef (tenant_id, reserva_lote) where reserva_lote is not null;

create or replace function caixa_sessao_guarda_contagem_divergente() returns trigger
language plpgsql as $$
begin
  if old.status = 'fechada' and new.status = 'fechada'
     and (old.valor_informado is distinct from new.valor_informado
          or old.valores_informados is distinct from new.valores_informados) then
    insert into audit_log (tenant_id, unidade_id, actor_tipo, actor_id, tipo, acao, entidade_tipo, entidade_id, detalhe, origem)
    values (
      new.tenant_id, new.unidade_id, 'sistema', null, 'caixa', 'contagem_divergente_no_sync', 'caixa_sessao', new.id,
      jsonb_build_object(
        'perdeu', jsonb_build_object(
          'valorInformado', old.valor_informado, 'valoresInformados', old.valores_informados, 'diferenca', old.diferenca,
          'diferencaPorForma', old.diferenca_por_forma, 'fechadaEm', old.fechada_em, 'fechadaPorId', old.fechada_por_id, 'obs', old.obs),
        'ficou', jsonb_build_object(
          'valorInformado', new.valor_informado, 'valoresInformados', new.valores_informados, 'diferenca', new.diferenca,
          'fechadaEm', new.fechada_em, 'fechadaPorId', new.fechada_por_id)),
      'sync');
  end if;
  return new;
end;
$$;

create or replace trigger trg_caixa_sessao_contagem_divergente
  before update on caixa_sessao
  for each row
  when (old.status = 'fechada' and new.status = 'fechada')
  execute function caixa_sessao_guarda_contagem_divergente();

-- Conferência no MESMO Run: `ok` tem de vir true — as três colunas, o índice e o gatilho existem.
select (x.colunas = 3 and x.indice and x.gatilho) as ok, x.*
  from (
    select
      (select count(*)::int from information_schema.columns
        where table_schema = current_schema() and table_name = 'pagamento_tef'
          and column_name in ('reserva_lote', 'reservado_em', 'reserva_confirmada_em')) as colunas,
      exists (select 1 from pg_indexes where schemaname = current_schema() and indexname = 'idx_pagamento_tef_reserva_lote') as indice,
      exists (select 1 from pg_trigger t join pg_class c on c.oid = t.tgrelid
               where c.relname = 'caixa_sessao' and t.tgname = 'trg_caixa_sessao_contagem_divergente' and not t.tgisinternal) as gatilho
  ) x;
