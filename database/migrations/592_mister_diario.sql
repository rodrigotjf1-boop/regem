-- @cloud-only
-- 592 — MISTER: o DIÁRIO das mensagens que ele manda por conta própria (fase AG2, passo 1; decisões D-AG-40 e D-AG-43).
--
-- mister_diario — uma linha por decisão de mandar (ou de segurar) uma mensagem a uma pessoa: o aviso, a regra dela, o
--   lembrete, o relatório, a sugestão e o pedido do gerente ao presidente. Responde "por que você me mandou isso?" e "o que
--   ficou guardado?", e é dele que sai a conta do teto contra enxurrada (12 por hora e 40 em 24 horas por pessoa). A linha
--   é gravada ANTES do envio, na mesma transação que confere o teto: é a reserva da vez.
--   • `obrigatorio`: o aviso que não conta no teto nem é segurado por ele (servidor sem sinal com pedido esperando, acesso
--     à conta, certificado, chave de IA).
--   • `barrou`: por que não saiu pelo WhatsApp — o teto da hora, o do dia, ou a pessoa respondeu PARAR AVISOS.
--   • `avisou`: foi nesta linha que a pessoa soube que os avisos estavam sendo segurados (uma mensagem por episódio).
--   Guarda o mínimo: quem, quando, o assunto e o código. NUNCA o texto da mensagem nem telefone.
--
-- O diário só acrescenta: mudar uma linha é recusado, e apagar só depois de 180 dias (a limpeza do dia). A exclusão da
-- empresa ou da pessoa leva as linhas junto (a cascata passa).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (a tabela fica em SO_NUVEM no sync-daemon).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 419). Ordem no tempo por
-- `clock_timestamp()` (V9, ERR-379).
set local lock_timeout = '5s';

create table if not exists mister_diario (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid,                                -- a loja do assunto (NULL = a empresa)
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  em              timestamptz not null default clock_timestamp(),
  origem          text not null,                       -- aviso | regra | lembrete | relatorio | sugestao | pedido
  assunto         text not null,                       -- o tipo dentro da origem: impressora, resumo_dia, boleto_vencendo…
  ref             text,                                -- o id na tabela da origem (o aviso, a regra, o relatório…)
  fase            text,                                -- abriu | escalou | lembrou | resolveu (só no aviso)
  obrigatorio     boolean not null default false,
  decisao         text not null,                       -- agora | segurado
  barrou          text,                                -- teto_hora | teto_dia | pausa (NULL quando saiu)
  avisou          boolean not null default false,
  constraint ck_mister_diario_origem check (origem in ('aviso', 'regra', 'lembrete', 'relatorio', 'sugestao', 'pedido')),
  constraint ck_mister_diario_decisao check (decisao in ('agora', 'segurado')),
  constraint ck_mister_diario_barrou check (barrou is null or barrou in ('teto_hora', 'teto_dia', 'pausa')),
  constraint ck_mister_diario_coerente check ((decisao = 'segurado') = (barrou is not null))
);
-- A conta do teto e a leitura da pessoa (a empresa na frente, como as outras tabelas do Mister).
create index if not exists ix_mister_diario_pessoa on mister_diario (tenant_id, colaborador_id, em desc);
-- A limpeza do dia.
create index if not exists ix_mister_diario_em on mister_diario (em);
-- O aviso da enxurrada ao suporte da DMS, lido a cada minuto: só as linhas seguradas pelo teto (quase sempre, nenhuma).
create index if not exists ix_mister_diario_segurado on mister_diario (em) where barrou in ('teto_hora', 'teto_dia');
alter table mister_diario enable row level security;

comment on table mister_diario is 'Mister (mig 592): cada decisão de mandar ou segurar uma mensagem — só acrescenta, 180 dias, sem texto nem telefone; só nuvem';

create or replace function mister_diario_so_acrescenta() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'o diário do Mister só acrescenta: a linha não muda' using errcode = 'P0001';
  end if;
  -- A cascata da empresa e da pessoa chega por dentro do gatilho da chave estrangeira (profundidade 2 ou mais).
  if pg_trigger_depth() < 2 and old.em > clock_timestamp() - interval '180 days' then
    raise exception 'o diário do Mister guarda 180 dias: a linha ainda não pode sair' using errcode = 'P0001';
  end if;
  return old;
end $$;

create or replace trigger tg_mister_diario_so_acrescenta
  before update or delete on mister_diario
  for each row execute function mister_diario_so_acrescenta();

-- Conferência (no mesmo Run): a tabela (com RLS), as colunas, os índices, as restrições e o gatilho.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname = 'mister_diario'
union all
select 'colunas', table_name, count(*)::text
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'mister_diario'
 group by table_name
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename = 'mister_diario'
union all
select 'restricao', conname, contype::text
  from pg_constraint
 where conrelid = to_regclass('mister_diario')
union all
select 'gatilho', tgname, tgenabled::text
  from pg_trigger
 where tgrelid = to_regclass('mister_diario') and not tgisinternal
 order by 1, 2;
