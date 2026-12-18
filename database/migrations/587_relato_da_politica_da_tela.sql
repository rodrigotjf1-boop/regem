-- @cloud-only
-- 587 — OS RELATOS DA POLÍTICA DE SEGURANÇA DA TELA (A33 do plano dos agentes: as regras de segurança que as telas mandam
-- ao navegador). A tela da nuvem passa a mandar a política completa de conteúdo (de onde vêm os programas, os estilos,
-- as imagens, as conexões e as molduras) primeiro em modo "só relatar": o navegador não bloqueia nada e manda um relato
-- a cada vez que algo sairia da política, em `POST /api/v1/csp/relato`. Os relatos dizem o que falta na política antes
-- de ela passar a valer.
--
-- csp_relato — a CONTAGEM dos relatos por dia, diretiva, origem do que saiu da política e página. Nada do endereço
--   inteiro: a origem fica só no esquema e no domínio (ou na palavra do navegador: inline, eval, data…) e a página só na
--   primeira parte do caminho (`/c`, `/painel`) — o resto do caminho pode levar o código de um link. Teto de linhas
--   novas por dia (no serviço), para o relato repetido nunca crescer a tabela sem fim.
--
-- É dado da DISTRIBUIÇÃO: sem `tenant_id`, nunca vai para a loja (não entra na classificação do sync-daemon).
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. Idempotente; nada que apague objeto (LIC-171).
-- RLS ligada e SEM política (como a 423, a 572 e a 579).
set local lock_timeout = '5s';

create table if not exists csp_relato (
  dia          date not null,                                     -- o dia do relato no fuso da operação (hojeISO)
  diretiva     text not null,                                     -- a diretiva que barraria: script-src, connect-src…
  bloqueado    text not null,                                     -- a origem do que saiu da política, ou a palavra do navegador
  pagina       text not null,                                     -- a primeira parte do caminho da página: /c, /painel…
  contagem     integer not null default 0,
  primeiro_em  timestamptz not null default clock_timestamp(),
  ultimo_em    timestamptz not null default clock_timestamp(),
  primary key (dia, diretiva, bloqueado, pagina),
  constraint ck_csp_relato_contagem check (contagem >= 0),
  constraint ck_csp_relato_tamanhos check (
    length(diretiva) between 1 and 40 and length(bloqueado) between 1 and 120 and length(pagina) between 1 and 42
  )
);

alter table csp_relato enable row level security;

comment on table csp_relato is 'Contagem dos relatos da política de segurança da tela (modo só relatar), por dia, diretiva, origem bloqueada e página. Dado da distribuição.';

-- Conferência no MESMO Run: a tabela existe com a RLS ligada.
select
  to_regclass(current_schema() || '.csp_relato') is not null as tabela,
  (select relrowsecurity from pg_class where oid = to_regclass(current_schema() || '.csp_relato')) as rls;
