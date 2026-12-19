-- @cloud-only
-- 584 — O CONTRATO E A ASSINATURA (frente 2, fase 4 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Contrato e assinatura", aprovado pelo dono em 18/12/2026).
-- O Regem monta um ENVELOPE (o pacote de uma assinatura): o contrato (intermitente com o valor da hora de dia e de noite e o
-- WhatsApp como meio de convocar e de responder — CLT art. 452-A, Portaria 671/2021 arts. 30 e 35 —, ou CLT 12x36 / 5x2), a
-- declaração do vale-transporte (Decreto 10.854/2021, art. 112) e a ciência das regras da loja. O termo de imagem e voz vai
-- em envelope À PARTE e é opcional (CI-19). Sem a assinatura pela internet (o padrão), a loja imprime, as duas partes assinam
-- no papel e a loja anexa a cópia. Com ela ligada, a ZapSign Equipe (CI-23), na conta da DISTRIBUIÇÃO (CI-24): o Regem cria
-- o documento pela API e consulta a situação de tempos em tempos (sem rota pública de aviso), e guarda o PDF assinado, o
-- resumo dele (sha256) e as provas (IP, aparelho, horários, o jeito de autenticar).
--
-- contrato_envelope — um por pacote; só um VIVO por admissão e tipo (índice único parcial):
--   tipo         admissao (o contrato + VT + regras) | termo_imagem (à parte) | aditivo (de intermitente a CLT, CI-9 — a tela
--                que o cria fica para a frente da vaga CLT; o tipo já existe para o texto)
--   modelo       intermitente | clt_12x36 | clt_5x2 | aditivo | termo_imagem; versao_texto ('intermitente-v1'…)
--   conteudo     os documentos montados (títulos e cláusulas, já com os dados da pessoa e da loja) = o que se imprime e o que
--                vai ao provedor; conteudo_sha256 = o resumo do conteúdo (prova de que o texto não mudou depois)
--   modo         papel | eletronico (o ajuste da loja na hora de montar)
--   situacao     papel: pronto → impresso → anexado; eletrônico: rascunho → enviado → assinado | recusado (só o termo de
--                imagem: "não quero assinar") | vencido; qualquer um: cancelado (admissão encerrada ou envelope refeito)
--   provedor_doc_token — o token do documento na ZapSign; os links de assinatura (sign_url) de cada parte NÃO são segredo
--                da distribuição mas abrem a assinatura: só presidente e gerente leem; o da loja só quem assina pela loja
--   assinante_loja_id — quem assina pela loja (Pessoas › Contratação › Ajustes; presidente ou gerente)
--   documento_id — o arquivo assinado (o papel anexado ou o PDF do provedor) em `admissao_documento` (cifrado); pdf_sha256
--   provas       jsonb: por parte, o horário, o IP, o aparelho e o jeito de autenticar que o provedor devolveu
--
-- contratacao_ajuste (mig 580) ganha o grupo "Assinatura eletrônica" e as regras da loja: assinatura_eletronica (nasce
--   DESLIGADA; R$ 69,90 por mês por 20 documentos; só o presidente liga), assinante_loja_id, assinatura_prazo_dias (3, 7 ou
--   15; padrão 7), regras_loja_texto / regras_loja_versao (a data da última mudança — a "versão de 10/01/2027" da ciência).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo; a tabela entra em SO_NUVEM no `sync-daemon`. Idempotente; nada que apague
-- objeto (LIC-171).
set local lock_timeout = '5s';

create table if not exists contrato_envelope (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid references unidade(id) on delete set null,
  admissao_id          uuid not null references admissao(id) on delete cascade,
  colaborador_id       uuid not null references colaborador(id) on delete cascade,
  tipo                 text not null,
  modelo               text not null,
  versao_texto         text not null,
  conteudo             jsonb not null,
  conteudo_sha256      text not null,
  modo                 text not null,
  situacao             text not null,
  assinante_loja_id    uuid references colaborador(id) on delete set null,
  impresso_em          timestamptz,
  impresso_por         uuid,
  anexado_em           timestamptz,
  anexado_por          uuid,
  documento_id         uuid references admissao_documento(id) on delete set null,
  provedor             text,
  provedor_doc_token   text,
  link_pessoa          text,
  link_loja            text,
  enviado_em           timestamptz,
  vence_em             timestamptz,
  lembrete_em          timestamptz,
  assinado_pessoa_em   timestamptz,
  assinado_loja_em     timestamptz,
  assinado_em          timestamptz,
  recusado_em          timestamptz,
  pdf_sha256           text,
  provas               jsonb,
  consultado_em        timestamptz,
  proxima_consulta_em  timestamptz,
  consultas            integer not null default 0,
  erro                 text,
  criado_por           uuid,
  created_at           timestamptz not null default clock_timestamp(),
  updated_at           timestamptz not null default clock_timestamp(),
  constraint ck_contrato_envelope_tipo check (tipo in ('admissao', 'termo_imagem', 'aditivo')),
  constraint ck_contrato_envelope_modelo check (modelo in ('intermitente', 'clt_12x36', 'clt_5x2', 'aditivo', 'termo_imagem')),
  constraint ck_contrato_envelope_tipo_modelo check (
    (tipo = 'admissao' and modelo in ('intermitente', 'clt_12x36', 'clt_5x2'))
    or (tipo = 'termo_imagem' and modelo = 'termo_imagem')
    or (tipo = 'aditivo' and modelo = 'aditivo')),
  constraint ck_contrato_envelope_versao check (char_length(versao_texto) between 1 and 40),
  constraint ck_contrato_envelope_conteudo check (jsonb_typeof(conteudo) = 'object'),
  constraint ck_contrato_envelope_sha check (conteudo_sha256 ~ '^[0-9a-f]{64}$' and (pdf_sha256 is null or pdf_sha256 ~ '^[0-9a-f]{64}$')),
  constraint ck_contrato_envelope_modo check (modo in ('papel', 'eletronico')),
  constraint ck_contrato_envelope_situacao check (
    (modo = 'papel' and situacao in ('pronto', 'impresso', 'anexado', 'cancelado'))
    or (modo = 'eletronico' and situacao in ('rascunho', 'enviado', 'assinado', 'recusado', 'vencido', 'cancelado'))),
  constraint ck_contrato_envelope_recusado check (situacao <> 'recusado' or tipo = 'termo_imagem'),
  constraint ck_contrato_envelope_provedor check ((provedor is null or provedor = 'zapsign') and ((modo = 'eletronico') or provedor is null)),
  constraint ck_contrato_envelope_anexado check (situacao not in ('anexado', 'assinado') or documento_id is not null),
  constraint ck_contrato_envelope_provas check (provas is null or jsonb_typeof(provas) = 'object'),
  constraint ck_contrato_envelope_erro check (erro is null or char_length(erro) <= 500)
);
-- Só um envelope vivo por admissão e tipo (o vencido e o cancelado ficam no histórico; refazer = cancelar e criar outro).
create unique index if not exists uq_contrato_envelope_vivo on contrato_envelope (admissao_id, tipo)
  where situacao not in ('cancelado', 'vencido');
-- O documento do provedor aponta para um envelope só.
create unique index if not exists uq_contrato_envelope_token on contrato_envelope (provedor_doc_token) where provedor_doc_token is not null;
-- A rotina que consulta a ZapSign: só os enviados, pela próxima consulta.
create index if not exists ix_contrato_envelope_consulta on contrato_envelope (proxima_consulta_em) where situacao = 'enviado';
create index if not exists ix_contrato_envelope_admissao on contrato_envelope (tenant_id, admissao_id, created_at desc);

create or replace trigger trg_bump_updated_at before update on contrato_envelope
  for each row execute function bump_updated_at();
alter table contrato_envelope enable row level security;
comment on table contrato_envelope is 'Contratação (mig 584): o envelope do contrato (papel ou ZapSign), o PDF assinado e as provas — só nuvem';

-- ── contratacao_ajuste: o grupo "Assinatura eletrônica" e as regras da loja ──────────────────────────────────────────────
alter table contratacao_ajuste
  add column if not exists assinatura_eletronica  boolean not null default false,
  add column if not exists assinante_loja_id      uuid,
  add column if not exists assinatura_prazo_dias  smallint not null default 7,
  add column if not exists regras_loja_texto      text,
  add column if not exists regras_loja_versao     date;
do $$ begin
  alter table contratacao_ajuste add constraint fk_contratacao_ajuste_assinante foreign key (assinante_loja_id) references colaborador(id) on delete set null;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table contratacao_ajuste add constraint ck_contratacao_ajuste_prazo check (assinatura_prazo_dias in (3, 7, 15));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table contratacao_ajuste add constraint ck_contratacao_ajuste_regras check (
    (regras_loja_texto is null or char_length(regras_loja_texto) between 1 and 20000)
    and ((regras_loja_texto is null) = (regras_loja_versao is null)));
exception when duplicate_object then null; end $$;

-- ===== Conferência (no mesmo Run): sem erro, e as linhas do fim com ok = true =====
do $$
begin
  if to_regclass('contrato_envelope') is null then
    raise exception 'mig 584: a tabela contrato_envelope não existe';
  end if;
  if (select count(*) from pg_constraint where conrelid = to_regclass('contrato_envelope') and contype = 'c') <> 13 then
    raise exception 'mig 584: faltam as regras de contrato_envelope';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('uq_contrato_envelope_vivo', 'uq_contrato_envelope_token', 'ix_contrato_envelope_consulta',
                          'ix_contrato_envelope_admissao')) <> 4 then
    raise exception 'mig 584: faltam os índices de contrato_envelope';
  end if;
  if (select count(*) from information_schema.columns where table_schema = current_schema() and table_name = 'contratacao_ajuste'
        and column_name in ('assinatura_eletronica', 'assinante_loja_id', 'assinatura_prazo_dias', 'regras_loja_texto',
                            'regras_loja_versao')) <> 5 then
    raise exception 'mig 584: faltam colunas em contratacao_ajuste';
  end if;
end $$;

select 'tabela contrato_envelope com RLS' as objeto,
       coalesce((select relrowsecurity from pg_class where oid = to_regclass('contrato_envelope')), false) as ok
union all
select 'regras de contrato_envelope (13)',
       (select count(*) from pg_constraint where conrelid = to_regclass('contrato_envelope') and contype = 'c') = 13
union all
select 'colunas novas de contratacao_ajuste (5)',
       (select count(*) from information_schema.columns where table_schema = current_schema() and table_name = 'contratacao_ajuste'
         and column_name in ('assinatura_eletronica', 'assinante_loja_id', 'assinatura_prazo_dias', 'regras_loja_texto',
                             'regras_loja_versao')) = 5
union all
select 'a assinatura eletrônica nasce desligada',
       (select column_default from information_schema.columns where table_schema = current_schema()
         and table_name = 'contratacao_ajuste' and column_name = 'assinatura_eletronica') = 'false';
