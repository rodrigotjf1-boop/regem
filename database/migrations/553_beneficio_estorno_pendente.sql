-- 553 — O ESTORNO DOS BENEFÍCIOS PENDENTE do pedido cancelado (PROMO-R1-02 da auditoria de Promoções, rodada 1, 04/12/2026).
--
-- ⚠️ NÃO é @cloud-only: o pedido é cancelado no SERVIDOR DA LOJA (painel, canal, encomenda) e na nuvem, e quem estorna é a
--    máquina que cancelou — a rotina `EstornoBeneficioProcessor` roda nos dois lados.
-- ⚠️ NÃO sincroniza: é a fila de trabalho DESTA máquina (quem estorna é quem guarda a pendência; sincronizar faria a outra ponta
--    estornar também). No `sync-daemon.mjs` ela é FILA_DE_SAIDA: a pendência ainda aberta TRAVA a reinstalação (o banco apagado
--    perderia o estorno que falta).
-- ⚠️ Aplicar na NUVEM ANTES do merge. Sem a tabela, o cancelamento segue como antes: três tentativas na hora e, esgotadas, o erro
--    no log e na auditoria. Aditiva e idempotente.
--
-- POR QUE EXISTE
--
-- O cancelamento devolve o cashback (o ganho sai; o gasto volta se a loja configurou) e os pontos da fidelidade. Isso rodava
-- depois do cancelamento, em segundo plano, com três tentativas guardadas só na memória do processo — e a leitura da opção
-- "devolver o cashback gasto" ficava FORA delas: falhando uma vez, nenhum dos dois estornos era chamado, o cancelamento
-- respondia sucesso e repeti-lo devolvia "já cancelado" sem estornar. O cliente ficava com o cashback ganho de um pedido que
-- não aconteceu (ou sem o que gastou nele). Agora cada benefício do pedido cancelado vira uma PENDÊNCIA durável, que a rotina
-- tenta (com a leitura da opção dentro de cada tentativa) até o desfecho, sem janela; o estorno dos pontos não espera o do
-- cashback.

create table if not exists beneficio_estorno_pendente (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  pedido_id uuid not null,
  -- cashback | fidelidade: cada um anda sozinho (um não segura o outro)
  beneficio text not null,
  -- pendente | feito (o estorno do serviço terminou — idempotente, pode não ter tido nada a desfazer)
  status text not null default 'pendente',
  tentativas integer not null default 0,
  proxima_tentativa_em timestamptz not null default clock_timestamp(),
  ultimo_erro text,
  resolvida_em timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

-- Uma pendência por pedido e benefício: o cancelamento repetido (ou dois caminhos juntos) não duplica.
create unique index if not exists uq_beneficio_estorno_pendente
  on beneficio_estorno_pendente (tenant_id, pedido_id, beneficio);

-- A fila da rotina: só o que ainda está aberto, na ordem da próxima tentativa (V84: a espera no `where`, com índice).
create index if not exists idx_beneficio_estorno_pendente_fila
  on beneficio_estorno_pendente (proxima_tentativa_em)
  where status = 'pendente';

-- Como as tabelas novas (517, 522, 531): RLS ligado — no Supabase a tabela sem RLS fica exposta pela API pública; a API do Regem
-- conecta com o dono e não é afetada.
alter table beneficio_estorno_pendente enable row level security;

-- ── Conferência (rodar no MESMO Run) ──────────────────────────────────────────────────
select 'tabela beneficio_estorno_pendente' as item,
       case when to_regclass(current_schema() || '.beneficio_estorno_pendente') is not null then 'ok' else 'FALTA' end as estado
union all
select 'índice único por pedido e benefício',
       case when to_regclass(current_schema() || '.uq_beneficio_estorno_pendente') is not null then 'ok' else 'FALTA' end
union all
select 'índice da fila',
       case when to_regclass(current_schema() || '.idx_beneficio_estorno_pendente_fila') is not null then 'ok' else 'FALTA' end
union all
select 'RLS ligado',
       case when (select relrowsecurity from pg_class where oid = to_regclass(current_schema() || '.beneficio_estorno_pendente'))
            then 'ok' else 'FALTA' end;
