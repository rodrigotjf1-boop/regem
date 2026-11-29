-- @cloud-only
-- 526 (NÚMERO PROVISÓRIO — o coordenador renumera ao aplicar) — o ESTORNO DO PIX: quando o provedor deu o protocolo e quanto ele
-- diz que voltou (auditoria do Financeiro, rodada 4, 29/11/2026).
--
-- FIN-R4-06: os 3 dias de espera do desfecho de um estorno EM PROCESSAMENTO contavam pela idade do Pix (o adicional pago há 5
--   dias que entrava hoje em devolução já nascia vencido). `protocolo_em` = o instante em que o provedor devolveu o protocolo;
--   o prazo conta dele e ele não muda ao reagendar a conferência (só some quando o provedor nega e o pedido recomeça).
-- FIN-R4-04 + FIN-R3-05: o provedor devolveu MENOS que o pago (R$ 9,50 de R$ 10 — a tarifa) e o aviso da diferença se perdia: no
--   adicional nem era comparado; na confirmação pelo protocolo também não; no principal, o caso era gravado DEPOIS e, se não
--   gravasse, não voltava. `devolvido` = o que o provedor diz que voltou, gravado NA MESMA instrução que encerra o estorno;
--   `diferenca_avisada_em` = o aviso da diferença saiu (o caso tem id pela chave do estorno — um só, mesmo reprocessado).
--
-- ⚠️ SÓ NUVEM (as duas tabelas são só da nuvem — 372 e 373; o servidor da loja pula o arquivo). Idempotente; nada que apague
-- objeto (LIC-171).
set local lock_timeout = '5s';

alter table if exists pedido_estorno add column if not exists protocolo_em timestamptz;
alter table if exists pedido_estorno add column if not exists devolvido numeric(12, 2);
alter table if exists pedido_estorno add column if not exists diferenca_avisada_em timestamptz;

alter table if exists pedido_adicional_pix add column if not exists protocolo_em timestamptz;
alter table if exists pedido_adicional_pix add column if not exists devolvido numeric(12, 2);
alter table if exists pedido_adicional_pix add column if not exists diferenca_avisada_em timestamptz;

-- O aviso da diferença que falta sair (a rotina reprocessa por aqui): poucas linhas, índice parcial.
-- (Cada tabela só se existir: as specs que montam só a 373 também aplicam este arquivo.)
do $$
begin
  if to_regclass(current_schema() || '.pedido_estorno') is not null then
    create index if not exists idx_pedido_estorno_diferenca_a_avisar on pedido_estorno (atualizado_em)
      where situacao = 'feito' and devolvido is not null and diferenca_avisada_em is null;
  end if;
  if to_regclass(current_schema() || '.pedido_adicional_pix') is not null then
    create index if not exists idx_pedido_adicional_pix_diferenca_a_avisar on pedido_adicional_pix (atualizado_em)
      where situacao = 'estornado' and devolvido is not null and diferenca_avisada_em is null;
  end if;
end $$;

-- Conferência (no mesmo Run): as seis colunas e os dois índices.
select 'coluna' as o_que, c.table_name || '.' || c.column_name as nome
  from information_schema.columns c
 where c.table_schema = current_schema() and c.table_name in ('pedido_estorno', 'pedido_adicional_pix')
   and c.column_name in ('protocolo_em', 'devolvido', 'diferenca_avisada_em')
union all
select 'indice', i.indexname
  from pg_indexes i
 where i.schemaname = current_schema()
   and i.indexname in ('idx_pedido_estorno_diferenca_a_avisar', 'idx_pedido_adicional_pix_diferenca_a_avisar')
 order by 1, 2;
