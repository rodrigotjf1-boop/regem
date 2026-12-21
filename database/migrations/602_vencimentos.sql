-- @cloud-only
-- 602 — Vencimentos e cofre de documentos, a fase V1 (protótipo `mockups/regem-vencimentos.html`, versão 1 aprovada pelo
-- dono em 21/12/2026 com as recomendadas, VD-1 a VD-9). Só NUVEM (VD-8): no servidor da loja a tela diz que precisa de
-- internet, e as duas tabelas ficam em SO_NUVEM no `backend/edge/sync-daemon.mjs`.
--
-- `vencimento_papel`: cada papel da loja com DUAS datas — a do papel (`vence_em`) e o último dia seguro (`vence_em` menos
-- `folga_dias`, a folga de cada tipo que a DMS sugere e a loja muda). A linha também guarda o que a loja marcou em
-- "O que esta loja precisa ter" (`situacao` = 'faltando' ou 'nao_se_aplica'). A renovação ("Já renovei") nasce como
-- linha NOVA (`substitui_id`) e a antiga vira histórico (`substituido_em`), guardada por 5 anos (VD-7).
-- Regras que o banco também segura:
--   - contrato, seguro, auto de infração e papel de sócio abrem só para o presidente e o C&O (VD-2);
--   - o papel de saúde nunca guarda arquivo, número nem órgão — só a data (VD-9);
--   - o arquivo é foto (JPG, PNG, WebP) ou PDF, até 10 MB (o servidor confere pelos bytes antes).
--
-- `vencimento_evento`: a trilha de cada papel ("O que aconteceu") — guardou, editou, abriu o arquivo, estou resolvendo,
-- renovou, pediu manutenção, apagou. Só acréscimo: a linha não muda depois de gravada (o gatilho recusa o UPDATE).
--
-- Idempotente; nada que apague objeto (LIC-171): o gatilho por `create or replace trigger`. RLS ligada e SEM política
-- (o acesso é só pela API, como as outras tabelas só da nuvem).

set local lock_timeout = '5s';

create table if not exists vencimento_papel (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid not null references unidade(id) on delete cascade,
  tipo text not null,
  categoria text not null,
  nome text not null,
  numero text,
  orgao text,
  observacao text,
  -- O papel de saúde: de quem é (só a data fica no Regem).
  colaborador_id uuid references colaborador(id) on delete set null,
  vence_em date,
  folga_dias integer not null default 0,
  quem_cuida_id uuid references colaborador(id) on delete set null,
  quem_abre text not null default 'loja',
  situacao text not null default 'guardado',
  andamento_desde timestamptz,
  andamento_por uuid,
  andamento_por_nome text,
  arquivo bytea,
  arquivo_nome text,
  arquivo_mime text,
  arquivo_bytes integer,
  arquivo_sha256 text,
  manutencao_id uuid,
  substitui_id uuid references vencimento_papel(id) on delete set null,
  substituido_em timestamptz,
  criado_por uuid,
  criado_por_nome text,
  criado_em timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  apagado_em timestamptz,
  apagado_por uuid,
  constraint ck_vencimento_papel_categoria
    check (categoria in ('licenca', 'seguranca', 'higiene', 'taxa', 'contrato_seguro', 'auto_infracao', 'socio', 'saude', 'outro')),
  constraint ck_vencimento_papel_situacao check (situacao in ('guardado', 'faltando', 'nao_se_aplica')),
  constraint ck_vencimento_papel_quem_abre check (quem_abre in ('loja', 'presidente')),
  constraint ck_vencimento_papel_folga check (folga_dias between 0 and 365),
  constraint ck_vencimento_papel_reservado
    check (categoria not in ('contrato_seguro', 'auto_infracao', 'socio') or quem_abre = 'presidente'),
  constraint ck_vencimento_papel_saude
    check (categoria <> 'saude' or (arquivo is null and numero is null and orgao is null)),
  constraint ck_vencimento_papel_arquivo check (arquivo is null or octet_length(arquivo) <= 10485760),
  constraint ck_vencimento_papel_mime
    check (arquivo_mime is null or arquivo_mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf'))
);

alter table vencimento_papel enable row level security;

-- A lista de cada loja (só os papéis vivos: nem apagados, nem substituídos pela renovação).
create index if not exists ix_vencimento_papel_lista
  on vencimento_papel (tenant_id, unidade_id)
  where apagado_em is null and substituido_em is null;

-- A volta dos avisos do Mister: os papéis guardados com data, vivos.
create index if not exists ix_vencimento_papel_aviso
  on vencimento_papel (vence_em)
  where situacao = 'guardado' and vence_em is not null and apagado_em is null and substituido_em is null;

-- O histórico de cada papel (as renovações apontam a anterior).
create index if not exists ix_vencimento_papel_substitui on vencimento_papel (substitui_id) where substitui_id is not null;

-- "O que esta loja precisa ter": uma marca por tipo e loja (Faltando ou Não se aplica).
create unique index if not exists uq_vencimento_papel_marca
  on vencimento_papel (tenant_id, unidade_id, tipo)
  where situacao in ('faltando', 'nao_se_aplica') and apagado_em is null and substituido_em is null;

create table if not exists vencimento_evento (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  papel_id uuid not null references vencimento_papel(id) on delete cascade,
  acao text not null,
  quem_id uuid,
  quem_nome text,
  perfil text,
  detalhe jsonb not null default '{}'::jsonb,
  criado_em timestamptz not null default clock_timestamp()
);

alter table vencimento_evento enable row level security;

create index if not exists ix_vencimento_evento_papel on vencimento_evento (papel_id, criado_em, id);

-- A trilha só cresce: nenhuma linha muda depois de gravada (a retenção de 5 anos apaga o papel, e a trilha vai junto).
create or replace function vencimento_evento_so_acrescenta() returns trigger
language plpgsql as $$
begin
  raise exception 'vencimento_evento: a trilha do papel não muda depois de gravada';
end;
$$;

create or replace trigger trg_vencimento_evento_so_acrescenta
  before update on vencimento_evento
  for each row execute function vencimento_evento_so_acrescenta();
