-- 531 — A BAIXA DO ESTOQUE PENDENTE do pedido concluído (EST-R2-06 da auditoria do Estoque, rodada 4).
--
-- ⚠️ NÃO é @cloud-only: o pedido é concluído no SERVIDOR DA LOJA (e, na loja sem servidor, na nuvem), e quem refaz a baixa
--    é a máquina que conclui — a rotina `BaixaDoConcluidoProcessor` roda nos dois lados.
-- ⚠️ NÃO sincroniza: é a fila de trabalho DESTA máquina (quem baixa é quem guarda a pendência; sincronizar faria a outra ponta
--    baixar também). No `sync-daemon.mjs` ela é FILA_DE_SAIDA: a pendência ainda aberta TRAVA a reinstalação (o banco apagado
--    perderia a baixa que falta).
-- ⚠️ Aplicar na NUVEM ANTES do merge. Sem a tabela, a conclusão segue e a rotina refaz a baixa nas 48 h de sempre (a falha de
--    gravar a pendência fica no log). Aditiva e idempotente.
--
-- POR QUE EXISTE
--
-- A conclusão pelo painel, pelo entregador, pelo KDS do despacho ou pelo "Receber" não segura a entrega por causa do estoque: a
-- baixa roda depois e, quando cai, a rotina a refaz a cada 2 minutos — mas só nos pedidos concluídos nas ÚLTIMAS 48 HORAS, e
-- com a memória da volta (o recuo de cada pedido) só no processo. Com a baixa caindo por mais de 48 h, ou o servidor desligado
-- e religado depois de 48 h, o pedido ficava concluído para sempre sem a saída. Agora a falha deixa uma PENDÊNCIA durável, que
-- a rotina tenta até o desfecho (a baixa feita, o cupom cancelado ou nada a baixar), sem janela.

create table if not exists estoque_baixa_pendente (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid,
  comanda_id uuid not null,
  pedido_id uuid,
  -- pendente | feita (a saída existe) | desfeita (o cupom foi cancelado) | sem_saida (nada a baixar)
  status text not null default 'pendente',
  tentativas integer not null default 0,
  proxima_tentativa_em timestamptz not null default clock_timestamp(),
  ultimo_erro text,
  resolvida_em timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);

-- Uma pendência por venda: a falha repetida só soma a tentativa.
create unique index if not exists uq_estoque_baixa_pendente_comanda
  on estoque_baixa_pendente (tenant_id, comanda_id);

-- A fila da rotina: só o que ainda está aberto, na ordem da próxima tentativa (V84: a espera no `where`, com índice).
create index if not exists idx_estoque_baixa_pendente_fila
  on estoque_baixa_pendente (proxima_tentativa_em)
  where status = 'pendente';

-- Como as tabelas novas (517, 522): RLS ligado — no Supabase a tabela sem RLS fica exposta pela API pública; a API do Regem
-- conecta com o dono e não é afetada.
alter table estoque_baixa_pendente enable row level security;
