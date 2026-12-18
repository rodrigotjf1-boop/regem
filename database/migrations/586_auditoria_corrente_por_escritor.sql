-- 586 — A CORRENTE DA AUDITORIA POR QUEM ESCREVE, COM A CABEÇA NA NUVEM (A32 do plano dos agentes: a auditoria do Regem no
-- padrão da do hub).
--
-- Até aqui, cada lado que grava a auditoria (a nuvem e o servidor de cada loja) numerava a corrente da empresa pelo maior
-- `seq` que ELE via (mig 153). O servidor da loja começa do 1 a cada instalação e sobe as linhas para a nuvem; lá elas se
-- misturam com as da nuvem: na conferência de 18/12/2026 havia 44 números repetidos em 2 empresas (o 1 aparecia 21 vezes
-- numa delas), e a conferência da corrente acusava "quebra" onde só havia duas correntes. E apagar as últimas linhas não
-- deixava rastro: nada guardava onde a corrente parou.
--
-- audit_log.cadeia — quem escreveu a linha: 'nuvem', ou 'loja-<id da instalação>' no servidor da loja (cada instalação começa
--   a sua). O `seq` passa a contar dentro da corrente, e o índice único (empresa, corrente, seq) impede dois elos com o mesmo
--   número. As linhas de antes (corrente nula) ficam como estão: o resumo delas não muda e a conferência as segue elo a elo
--   pelo resumo do anterior.
-- audit_cadeia_cabeca — onde a corrente da NUVEM parou (o último `seq` e o resumo dele), presa (FOR UPDATE) na transação que
--   grava, como a cabeça do hub: duas gravações ao mesmo tempo entram uma depois da outra, e a conferência compara o fim da
--   corrente com a cabeça (pega o corte do fim). Só a nuvem escreve nela; no servidor da loja ela existe vazia (SO_NUVEM no
--   sync-daemon — tabela vazia não prende a reinstalação nem com o daemon antigo). Nunca sincroniza.
--
-- Idempotente; nada que apague objeto (LIC-171). Vale nos dois lados (a coluna e o índice são do servidor da loja também).
set local lock_timeout = '5s';

alter table audit_log add column if not exists cadeia text;

create unique index if not exists uq_audit_log_cadeia_seq
  on audit_log (tenant_id, cadeia, seq)
  where cadeia is not null;

create table if not exists audit_cadeia_cabeca (
  tenant_id     uuid not null references empresa(id) on delete cascade,
  cadeia        text not null,
  seq           bigint not null default 0 constraint audit_cadeia_cabeca_seq check (seq >= 0),
  hash          text not null default '' constraint audit_cadeia_cabeca_hash check (hash = '' or hash ~ '^[0-9a-f]{64}$'),
  atualizada_em timestamptz not null default now(),
  primary key (tenant_id, cadeia)
);

alter table audit_cadeia_cabeca enable row level security;

comment on column audit_log.cadeia is 'Quem escreveu a linha: nuvem ou loja-<id da instalação>. Nula = linha de antes da mig 586.';
comment on table audit_cadeia_cabeca is 'Onde a corrente da auditoria da nuvem parou (último seq e resumo). Só a nuvem escreve; nunca sincroniza.';

-- Conferência no MESMO Run: a coluna, o índice único e a cabeça existem.
select
  exists (select 1 from information_schema.columns
           where table_schema = current_schema() and table_name = 'audit_log' and column_name = 'cadeia') as coluna,
  to_regclass(current_schema() || '.uq_audit_log_cadeia_seq') is not null as indice,
  to_regclass(current_schema() || '.audit_cadeia_cabeca') is not null as cabeca;
