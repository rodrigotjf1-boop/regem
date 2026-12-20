-- @cloud-only
-- 594 — O ENTREGADOR INTERMITENTE E O MEI PRESTADOR (frente 5, fase 11 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Entregadores", aprovado pelo dono em 18/12/2026 com as recomendadas; CI-10 e
-- CI-11). Tudo só na nuvem (como o resto do app do entregador), depois da 590, da 591 e da 593.
--
-- entregador_cadastro — o que o cadastro do colaborador não tem: com que ele entrega (a periculosidade de 30% é de quem trabalha de
--   moto — CLT, art. 193 §4º), o valor por km do ressarcimento (contrato à parte, CI-11), o CNPJ do MEI e se ele está disponível
--   para receber pedidos oferecidos. Uma linha por pessoa; sem linha vale o padrão do código (`common/motofrete.ts`).
--
-- entregador_substituto — quem o MEI indica para levar no lugar dele (um dos cuidados da contabilidade: o prestador pode mandar
--   outro profissional habilitado).
--
-- entregador_documento — A PASTA DO MOTOFRETE (Lei 12.009/2009, art. 2º; CTB, art. 139-A): cada item conferido pela loja, com a
--   validade e, se a loja quiser, o arquivo CIFRADO. Do entregador ou do substituto dele. Trocar o documento atualiza a linha; a
--   auditoria guarda quem e quando, nunca o conteúdo.
--
-- entregador_km — O KM DE CADA SAÍDA (CI-11), medido pelas ruas (OSRM próprio): prova a despesa da moto. Feito por rotina depois de o
--   pedido sair, nunca no caminho do despacho; a medida que falhou fica pendente e tenta de novo, sem estimar pela linha reta.
--
-- entregador_oferta — O PEDIDO OFERECIDO ao MEI, com o aceite ou a recusa dele. Recusar não tem efeito nenhum; a linha prova que ele
--   pôde escolher. Uma oferta aberta por pedido.
--
-- entregador_nfse — A NOTA DE SERVIÇO do MEI, cifrada: sem ela o pagamento não sai. `pedidos` = as entregas que ela cobre (a nota do
--   sábado chega no domingo, e a entrega feita nesse meio é da próxima nota); `fechamento_id` = o pagamento que ela acompanha.
--
-- entregador_config ganha `documentos_travam` (nasce desligado: com documento vencido ou faltando, o Regem só avisa).
-- convocacao ganha a periculosidade do turno, gravada na convocação como o valor da hora; conta_do_dia, a parcela dela.
--
-- LGPD, art. 7º, II e V (obrigação legal e execução do contrato). Quem lê os documentos: o presidente e o gerente.
-- Só nuvem: nada daqui desce à loja (`sync-daemon`: SO_NUVEM). ⚠️ Aplicar na NUVEM ANTES do merge, DEPOIS da 593.
-- Idempotente (V9): `create … if not exists` e os gatilhos por `create or replace trigger` (LIC-171) — nada que apague objeto.
set local lock_timeout = '5s';

-- ── entregador_cadastro ──────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists entregador_cadastro (
  colaborador_id   uuid primary key references colaborador(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  veiculo          text,
  km_centavos      integer,
  cnpj             text,
  disponivel_em    timestamptz,
  atualizado_por   uuid,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default now(),
  constraint ck_entregador_cadastro_veiculo check (veiculo is null or veiculo in ('moto', 'bicicleta', 'carro', 'a_pe')),
  constraint ck_entregador_cadastro_km check (km_centavos is null or km_centavos between 1 and 10000),
  constraint ck_entregador_cadastro_cnpj check (cnpj is null or cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$')
);
create index if not exists ix_entregador_cadastro_tenant on entregador_cadastro (tenant_id, colaborador_id);
create or replace trigger trg_bump_updated_at before update on entregador_cadastro
  for each row execute function bump_updated_at();
alter table entregador_cadastro enable row level security;
comment on table entregador_cadastro is
  'Entregador (mig 594): com que entrega, o km do ressarcimento, o CNPJ do MEI e a disponibilidade para pedido oferecido — só nuvem';

-- ── entregador_substituto ────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists entregador_substituto (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  colaborador_id   uuid not null references colaborador(id) on delete cascade,
  nome             text not null,
  indicado_por     text not null default 'app',
  indicado_em      timestamptz not null default clock_timestamp(),
  retirado_em      timestamptz,
  updated_at       timestamptz not null default now(),
  constraint ck_entregador_substituto_nome check (char_length(btrim(nome)) between 3 and 80),
  constraint ck_entregador_substituto_por check (indicado_por in ('app', 'loja'))
);
-- Um substituto de cada vez (a 2ª indicação, com uma valendo, é recusada com o motivo — V24).
create unique index if not exists uq_entregador_substituto_vale on entregador_substituto (colaborador_id) where retirado_em is null;
create index if not exists ix_entregador_substituto_tenant on entregador_substituto (tenant_id, colaborador_id);
create or replace trigger trg_bump_updated_at before update on entregador_substituto
  for each row execute function bump_updated_at();
alter table entregador_substituto enable row level security;
comment on table entregador_substituto is
  'Entregador MEI (mig 594): quem ele indica para levar no lugar dele — só nuvem';

-- ── entregador_documento ─────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists entregador_documento (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  colaborador_id      uuid not null references colaborador(id) on delete cascade,
  substituto_id       uuid references entregador_substituto(id) on delete cascade,
  item                text not null,
  vence_em            date,
  conferido_em        timestamptz not null default clock_timestamp(),
  conferido_por       uuid,
  conferido_por_nome  text,
  arquivo_mime        text,
  arquivo_bytes       integer,
  arquivo_sha256      text,
  arquivo_cifrado     text,
  criado_em           timestamptz not null default clock_timestamp(),
  updated_at          timestamptz not null default now(),
  constraint ck_entregador_documento_item check (item in ('idade', 'cnh', 'curso', 'colete', 'moto', 'inspecao')),
  constraint ck_entregador_documento_validade check (item not in ('cnh', 'inspecao') or vence_em is not null),
  constraint ck_entregador_documento_arquivo check (
    (arquivo_cifrado is null and arquivo_mime is null and arquivo_bytes is null and arquivo_sha256 is null)
    or (arquivo_cifrado is not null and arquivo_sha256 is not null and arquivo_bytes between 1 and 5242880
        and arquivo_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')))
);
-- Um documento de cada item por pessoa (o do entregador e o do substituto dele são linhas separadas).
create unique index if not exists uq_entregador_documento_proprio on entregador_documento (colaborador_id, item)
  where substituto_id is null;
create unique index if not exists uq_entregador_documento_substituto on entregador_documento (substituto_id, item)
  where substituto_id is not null;
create index if not exists ix_entregador_documento_tenant on entregador_documento (tenant_id, colaborador_id);
create or replace trigger trg_bump_updated_at before update on entregador_documento
  for each row execute function bump_updated_at();
alter table entregador_documento enable row level security;
comment on table entregador_documento is
  'Entregador (mig 594): a pasta do motofrete — cada item conferido pela loja, com a validade e o arquivo cifrado — só nuvem';

-- ── entregador_km ────────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists entregador_km (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid references unidade(id) on delete set null,
  colaborador_id   uuid not null references colaborador(id) on delete cascade,
  -- 'saida:<id>' (a saída pelo app) ou 'pedido:<id>' (o despacho pela loja: o 1º pedido do grupo).
  chave            text not null,
  data             date not null,
  pedidos          uuid[] not null,
  paradas          integer not null,
  saiu_em          timestamptz not null,
  voltou_em        timestamptz,
  metros           integer,
  km_centavos      integer,
  motivo           text,
  tentativas       integer not null default 0,
  proxima_em       timestamptz,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default now(),
  constraint ck_entregador_km_paradas check (paradas > 0 and cardinality(pedidos) = paradas),
  constraint ck_entregador_km_metros check (metros is null or metros between 0 and 500000),
  constraint ck_entregador_km_valor check (km_centavos is null or km_centavos between 1 and 10000)
);
create unique index if not exists uq_entregador_km_chave on entregador_km (tenant_id, chave);
create index if not exists ix_entregador_km_pessoa on entregador_km (tenant_id, colaborador_id, data);
-- A vez da rotina: as saídas ainda sem a medida.
create index if not exists ix_entregador_km_pendente on entregador_km (proxima_em) where metros is null and proxima_em is not null;
create or replace trigger trg_bump_updated_at before update on entregador_km
  for each row execute function bump_updated_at();
alter table entregador_km enable row level security;
comment on table entregador_km is
  'Entregador (mig 594): o km de cada saída pelas ruas, para o ressarcimento da moto; sem medida fica pendente, nunca estimado — só nuvem';

-- ── entregador_oferta ────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists entregador_oferta (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid references unidade(id) on delete set null,
  pedido_id            uuid not null references pedido_externo(id) on delete cascade,
  colaborador_id       uuid not null references colaborador(id) on delete cascade,
  substituto_id        uuid references entregador_substituto(id) on delete set null,
  situacao             text not null default 'aberta',
  oferecida_em         timestamptz not null default clock_timestamp(),
  oferecida_por        uuid,
  oferecida_por_nome   text,
  vence_em             timestamptz not null,
  vista_em             timestamptz,
  respondida_em        timestamptz,
  motivo               text,
  updated_at           timestamptz not null default now(),
  constraint ck_entregador_oferta_situacao check (situacao in ('aberta', 'aceita', 'recusada', 'vencida', 'cancelada')),
  constraint ck_entregador_oferta_fim check (situacao = 'aberta' or respondida_em is not null)
);
-- Uma oferta aberta por pedido (dois "Oferecer" juntos: só um grava — V24).
create unique index if not exists uq_entregador_oferta_aberta on entregador_oferta (pedido_id) where situacao = 'aberta';
create index if not exists ix_entregador_oferta_pedido on entregador_oferta (tenant_id, pedido_id, oferecida_em);
create index if not exists ix_entregador_oferta_pessoa on entregador_oferta (tenant_id, colaborador_id, oferecida_em);
create or replace trigger trg_bump_updated_at before update on entregador_oferta
  for each row execute function bump_updated_at();
alter table entregador_oferta enable row level security;
comment on table entregador_oferta is
  'Entregador MEI (mig 594): o pedido oferecido e a resposta dele; recusar não tem efeito nenhum — só nuvem';

-- ── entregador_nfse ──────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists entregador_nfse (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  colaborador_id      uuid not null references colaborador(id) on delete cascade,
  fechamento_id       uuid references entregador_fechamento(id) on delete restrict,
  numero              text not null,
  emitida_em          date not null,
  cnpj_emissor        text not null,
  valor_centavos      integer not null,
  -- As entregas que a nota cobre, da mais antiga à mais nova: o pagamento é destas. As feitas depois ficam para a próxima nota.
  pedidos             uuid[] not null,
  arquivo_mime        text not null,
  arquivo_bytes       integer not null,
  arquivo_sha256      text not null,
  arquivo_cifrado     text not null,
  anexada_em          timestamptz not null default clock_timestamp(),
  anexada_por         uuid,
  anexada_por_nome    text,
  retirada_em         timestamptz,
  updated_at          timestamptz not null default now(),
  constraint ck_entregador_nfse_numero check (char_length(btrim(numero)) between 1 and 40),
  constraint ck_entregador_nfse_cnpj check (cnpj_emissor ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  constraint ck_entregador_nfse_valor check (valor_centavos > 0),
  constraint ck_entregador_nfse_pedidos check (cardinality(pedidos) > 0),
  constraint ck_entregador_nfse_arquivo check (arquivo_bytes between 1 and 5242880
    and arquivo_mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  constraint ck_entregador_nfse_paga check (fechamento_id is null or retirada_em is null)
);
-- Uma nota à espera do pagamento por pessoa, e o mesmo número nunca paga duas vezes.
create unique index if not exists uq_entregador_nfse_aberta on entregador_nfse (colaborador_id)
  where fechamento_id is null and retirada_em is null;
create unique index if not exists uq_entregador_nfse_numero on entregador_nfse (tenant_id, cnpj_emissor, numero)
  where retirada_em is null;
create unique index if not exists uq_entregador_nfse_fechamento on entregador_nfse (fechamento_id) where fechamento_id is not null;
create index if not exists ix_entregador_nfse_pessoa on entregador_nfse (tenant_id, colaborador_id, anexada_em);
create or replace trigger trg_bump_updated_at before update on entregador_nfse
  for each row execute function bump_updated_at();
alter table entregador_nfse enable row level security;
comment on table entregador_nfse is
  'Entregador MEI (mig 594): a nota de serviço de cada pagamento, cifrada; sem ela o pagamento não sai — só nuvem';

-- ── As colunas novas em tabelas que já são só da nuvem ───────────────────────────────────────────────────────────────────
alter table entregador_config add column if not exists documentos_travam boolean not null default false;
comment on column entregador_config.documentos_travam is
  'Documento do motofrete vencido ou faltando (mig 594): falso = só avisa; verdadeiro = trava a convocação e a oferta de pedido';

alter table convocacao add column if not exists periculosidade_pct smallint not null default 0;
comment on column convocacao.periculosidade_pct is
  'O adicional de periculosidade do turno, em % (mig 594): 30 para o entregador de moto (CLT, art. 193), gravado ao convocar';

alter table conta_do_dia add column if not exists periculosidade_pct smallint;
alter table conta_do_dia add column if not exists periculosidade_centavos integer;
comment on column conta_do_dia.periculosidade_centavos is
  'A periculosidade sobre as horas do turno (mig 594); entra na base do adicional noturno (TST, OJ 259 da SDI-1) e dos reflexos';

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
select t.nome as objeto,
       to_regclass(format('%I.%I', current_schema(), t.nome)) is not null
         and coalesce((select c.relrowsecurity from pg_class c
                        where c.oid = to_regclass(format('%I.%I', current_schema(), t.nome))), false) as ok
  from (values ('entregador_cadastro'), ('entregador_substituto'), ('entregador_documento'), ('entregador_km'),
               ('entregador_oferta'), ('entregador_nfse')) t(nome)
union all
select c.tabela || '.' || c.coluna,
       exists (select 1 from information_schema.columns i
                where i.table_schema = current_schema() and i.table_name = c.tabela and i.column_name = c.coluna)
  from (values ('entregador_config', 'documentos_travam'), ('convocacao', 'periculosidade_pct'),
               ('conta_do_dia', 'periculosidade_pct'), ('conta_do_dia', 'periculosidade_centavos')) c(tabela, coluna);
