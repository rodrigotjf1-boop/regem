-- @cloud-only
-- 572 — O VIGIA DE CÓDIGO NO CONSOLE (protótipo `mockups/regem-vigia-de-codigo.html`, versão 1 aprovada pelo dono em
-- 09/12/2026 com as recomendadas VG-1 a VG-10). O vigia é a rotina na nuvem da Anthropic que confere cada mudança na
-- `main`; no fim de TODA volta ele entrega o que viu em `POST /api/v1/vigia/voltas`, com a chave que a Diretoria gera.
--
-- vigia_codigo_chave        — a chave da entrega: só o resumo (sha256), nunca a chave. Uma só ligada por vez (trocar
--                             desliga a anterior na hora, na mesma transação).
-- vigia_codigo_volta        — cada volta entregue (curta, funda, sem commit), com o id da sessão (a mesma volta mandada
--                             duas vezes não duplica), o que olhou, o que rodou, as falhas do vigia, o relatório como texto
--                             e o e-mail (o que ele leva fica guardado em `aviso`, para a nova tentativa mandar o mesmo).
-- vigia_codigo_achado       — cada achado pela IMPRESSÃO (o arquivo, a regra V e o título, sem espaços nem maiúsculas): o
--                             repetido soma "visto N vezes"; o "Corrigido" que reaparece vira "Voltou"; a decisão.
-- vigia_codigo_achado_volta — em que voltas cada achado apareceu.
-- vigia_codigo_sinal        — uma linha só: o episódio "sem volta" (mais de 4 h sem entrega) e o e-mail dele.
--
-- Os nomes levam "codigo" para não misturar com o vigia do servidor da loja (`vigia_incidente`, mig 414).
-- O e-mail tem dono: quem vai mandar marca "enviando" com a hora (`*_pego_em`) numa gravação condicional; só a vez
-- vencida (10 min) é pega de novo — nunca dois e-mails iguais (V129, V151).
--
-- É dado da DISTRIBUIÇÃO: sem `tenant_id`, nunca vai para a loja (não entra na classificação do sync-daemon).
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. Idempotente; nada que apague objeto (LIC-171).
-- RLS ligada e SEM política (como a 423). Ordem no tempo por `clock_timestamp()` (V9, ERR-379).
set local lock_timeout = '5s';

create table if not exists vigia_codigo_chave (
  id                 uuid primary key default gen_random_uuid(),
  resumo             text not null,                         -- sha256 da chave, em hexadecimal
  gerada_em          timestamptz not null default clock_timestamp(),
  gerada_por         text not null,                         -- o nome de quem gerou no console
  gerada_por_id      uuid,                                  -- o usuário da distribuição
  revogada_em        timestamptz,
  ultima_entrega_em  timestamptz,
  constraint uq_vigia_codigo_chave_resumo unique (resumo),
  constraint ck_vigia_codigo_chave_resumo check (resumo ~ '^[0-9a-f]{64}$')
);
-- Uma só ligada: a troca desliga a anterior antes de gravar a nova (na mesma transação).
create unique index if not exists uq_vigia_codigo_chave_ligada on vigia_codigo_chave ((true)) where revogada_em is null;
alter table vigia_codigo_chave enable row level security;

create table if not exists vigia_codigo_volta (
  id                 uuid primary key default gen_random_uuid(),
  sessao             text not null,                         -- o id da sessão da nuvem (a volta mandada de novo não duplica)
  resumo_corpo       text not null,                         -- sha256 do corpo conferido (a repetição diferente = 409)
  tipo               text not null,                         -- curta | funda
  iniciada_em        timestamptz not null,
  recebida_em        timestamptz not null default clock_timestamp(),
  sem_commits        boolean not null default false,
  commits            jsonb not null default '[]'::jsonb,    -- [{ sha, titulo }]
  testes             jsonb,                                 -- { suites, verdes, falhas } (null = não rodou)
  ambiente           text,                                  -- Node, Postgres, migrations (como o vigia escreveu)
  frontend           text,
  regras_v           text,                                  -- as regras V conferidas ("li até a V171 de 171 …")
  falhas_do_vigia    jsonb not null default '[]'::jsonb,    -- [texto]
  relatorio          text,                                  -- o relatório inteiro, como texto puro
  link_da_sessao     text,                                  -- https://claude.ai/… (só esse endereço)
  achados_novos      integer not null default 0,
  achados_repetidos  integer not null default 0,
  achados_voltaram   integer not null default 0,
  aviso              jsonb not null default '[]'::jsonb,    -- o que o e-mail leva: [{ id, titulo, gravidade, arquivo, motivo, corrigidoEm }]
  email_situacao     text not null default 'nao_precisa',   -- nao_precisa | pendente | enviando | enviado | parcial | falhou | sem_chave
  email_tentativas   integer not null default 0,
  email_pego_em      timestamptz,                           -- quando a vez de mandar foi pega (a vencida é pega de novo)
  email_em           timestamptz,
  chave_id           uuid references vigia_codigo_chave(id) on delete set null,
  constraint uq_vigia_codigo_volta_sessao unique (sessao),
  constraint ck_vigia_codigo_volta_tipo check (tipo in ('curta', 'funda')),
  constraint ck_vigia_codigo_volta_email check (email_situacao in ('nao_precisa', 'pendente', 'enviando', 'enviado', 'parcial', 'falhou', 'sem_chave')),
  constraint ck_vigia_codigo_volta_relatorio check (relatorio is null or length(relatorio) <= 60000)
);
create index if not exists ix_vigia_codigo_volta_recebida on vigia_codigo_volta (recebida_em desc, id desc);
alter table vigia_codigo_volta enable row level security;

create table if not exists vigia_codigo_achado (
  id                 uuid primary key default gen_random_uuid(),
  impressao          text not null,                         -- sha256 de arquivo|regra|título normalizados
  tipo               text not null,                         -- prova | suspeita
  gravidade          text not null,                         -- critica | alta | media | baixa
  titulo             text not null,
  arquivo            text not null,
  linha              integer,
  regra              text,                                  -- "V46", "regra multi-empresa"…
  cenario            text,
  prova              text,
  correcao           text,
  situacao           text not null default 'novo',          -- novo | voltou | tarefa | corrigido | nao_se_aplica
  situacao_anterior  text,                                  -- a de antes da decisão (o "Desfazer" volta a ela)
  vezes              integer not null default 1,
  primeira_volta_id  uuid references vigia_codigo_volta(id) on delete set null,
  ultima_volta_id    uuid references vigia_codigo_volta(id) on delete set null,
  primeiro_em        timestamptz not null default clock_timestamp(),
  ultimo_em          timestamptz not null default clock_timestamp(),
  decisao_link       text,
  decisao_motivo     text,
  decidido_em        timestamptz,
  decidido_por       text,
  historico          jsonb not null default '[]'::jsonb,    -- [{ em, oque, quem? }] (até 100)
  atualizado_em      timestamptz not null default clock_timestamp(),
  constraint uq_vigia_codigo_achado_impressao unique (impressao),
  constraint ck_vigia_codigo_achado_tipo check (tipo in ('prova', 'suspeita')),
  constraint ck_vigia_codigo_achado_gravidade check (gravidade in ('critica', 'alta', 'media', 'baixa')),
  constraint ck_vigia_codigo_achado_situacao check (situacao in ('novo', 'voltou', 'tarefa', 'corrigido', 'nao_se_aplica')),
  constraint ck_vigia_codigo_achado_anterior check (situacao_anterior is null or situacao_anterior in ('novo', 'voltou'))
);
create index if not exists ix_vigia_codigo_achado_situacao on vigia_codigo_achado (situacao, ultimo_em desc);
alter table vigia_codigo_achado enable row level security;

create table if not exists vigia_codigo_achado_volta (
  achado_id          uuid not null references vigia_codigo_achado(id) on delete cascade,
  volta_id           uuid not null references vigia_codigo_volta(id) on delete cascade,
  primary key (achado_id, volta_id)
);
create index if not exists ix_vigia_codigo_achado_volta_volta on vigia_codigo_achado_volta (volta_id);
alter table vigia_codigo_achado_volta enable row level security;

create table if not exists vigia_codigo_sinal (
  id                    integer primary key default 1,
  sem_volta_desde       timestamptz,                       -- o episódio aberto: a última entrega (ou a chave nova)
  sem_volta_aberto_em   timestamptz,                       -- quando o episódio abriu
  sem_volta_email       text,                              -- pendente | enviando | enviado | parcial | falhou | sem_chave
  sem_volta_tentativas  integer not null default 0,
  sem_volta_pego_em     timestamptz,                       -- quando a vez de mandar foi pega (a vencida é pega de novo)
  sem_volta_avisado_em  timestamptz,
  atualizado_em         timestamptz not null default clock_timestamp(),
  constraint ck_vigia_codigo_sinal_um check (id = 1),
  constraint ck_vigia_codigo_sinal_email check (sem_volta_email is null or sem_volta_email in ('pendente', 'enviando', 'enviado', 'parcial', 'falhou', 'sem_chave'))
);
insert into vigia_codigo_sinal (id) values (1) on conflict (id) do nothing;
alter table vigia_codigo_sinal enable row level security;

comment on table vigia_codigo_chave is 'Vigia de código (mig 572): o resumo da chave da entrega — só nuvem, da distribuição';
comment on table vigia_codigo_volta is 'Vigia de código (mig 572): cada volta entregue pelo vigia — só nuvem, da distribuição';
comment on table vigia_codigo_achado is 'Vigia de código (mig 572): cada achado pela impressão, com a decisão — só nuvem, da distribuição';
comment on table vigia_codigo_achado_volta is 'Vigia de código (mig 572): em que voltas cada achado apareceu — só nuvem';
comment on table vigia_codigo_sinal is 'Vigia de código (mig 572): o episódio "sem volta" — só nuvem, uma linha';

-- Conferência no mesmo Run (LIC-171): as tabelas e as colunas existem, e a linha do sinal.
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema()
         and ((table_name = 'vigia_codigo_chave' and column_name in ('resumo', 'revogada_em', 'ultima_entrega_em'))
           or (table_name = 'vigia_codigo_volta' and column_name in ('sessao', 'resumo_corpo', 'relatorio', 'aviso', 'email_situacao', 'email_pego_em', 'chave_id'))
           or (table_name = 'vigia_codigo_achado' and column_name in ('impressao', 'situacao', 'situacao_anterior', 'vezes', 'historico'))
           or (table_name = 'vigia_codigo_achado_volta' and column_name in ('achado_id', 'volta_id'))
           or (table_name = 'vigia_codigo_sinal' and column_name in ('sem_volta_desde', 'sem_volta_email', 'sem_volta_tentativas', 'sem_volta_pego_em')))) <> 21 then
    raise exception 'mig 572: tabelas do vigia incompletas';
  end if;
  if not exists (select 1 from vigia_codigo_sinal where id = 1) then
    raise exception 'mig 572: a linha do vigia_codigo_sinal não existe';
  end if;
end $$;
