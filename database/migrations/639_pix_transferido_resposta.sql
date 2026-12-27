-- @cloud-only
-- 639 — A RESPOSTA DO DONO A CADA PIX TRANSFERIDO (pedido do dono, 27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`, "O dono
-- confere", PX-2, PX-4 e PX-7). Só na nuvem: quem responde é o presidente, de onde estiver, e a conta é dele.
--
-- pix_transferido_resposta — uma linha por recebimento respondido: caiu ou não caiu na conta, quem disse e quando; e, na venda
-- cancelada depois, quem marcou que já devolveu ao cliente. Não mora no lançamento do caixa porque a linha dele sobe da loja inteira: a
-- próxima subida apagaria a resposta. "Mudar" troca a linha (cada resposta fica na auditoria), e `versao` faz a tela que ficou
-- para trás ser recusada em vez de passar por cima. `lancamento_id` sem chave estrangeira de propósito: o sync nunca espera por ela.
--
-- O índice novo em `lancamento_caixa` é parcial (só o que tem conferência): é a lista do dono, e não pesa na venda.
--
-- Sem instrução destrutiva. Idempotente.
set local lock_timeout = '5s';

create table if not exists pix_transferido_resposta (
  lancamento_id   uuid primary key,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  caiu            boolean not null,
  respondido_por  uuid,
  respondido_em   timestamptz not null default clock_timestamp(),
  devolvido_por   uuid,
  devolvido_em    timestamptz,
  versao          integer not null default 1
);
alter table pix_transferido_resposta enable row level security;
create index if not exists ix_pix_transferido_resposta_empresa on pix_transferido_resposta (tenant_id);

create index if not exists ix_lancamento_caixa_conferencia on lancamento_caixa (tenant_id, created_at) where conferencia is not null;

comment on table pix_transferido_resposta is 'Pix transferido (mig 639): o que o presidente respondeu de cada recebimento — caiu ou não caiu — e a devolução ao cliente';

-- A regra da separação por empresa nas tabelas novas (mig 615). No banco onde a função ainda não existe, não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as três linhas têm de vir com `ok = true` =====
select 'pix_transferido_resposta' as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = 'pix_transferido_resposta' and c.relrowsecurity) as ok
union all
select 'pix_transferido_resposta.versao',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'pix_transferido_resposta' and column_name = 'versao')
union all
select 'ix_lancamento_caixa_conferencia', to_regclass(current_schema() || '.ix_lancamento_caixa_conferencia') is not null;
