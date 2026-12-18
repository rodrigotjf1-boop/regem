-- @cloud-only
-- 581 — A VAGA CLT QUE NASCE DA ESCALA (frente 1, fase 2 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Vaga CLT", aprovado pelo dono em 18/12/2026 com as recomendadas).
-- O mesmo turno que fica sem pessoa na Escala semana após semana vira uma vaga CLT 5x2 ou 12x36, com o salário em NÚMERO
-- (na Página de vagas ele é texto livre, mig 389). Antes de publicar, o Regem confere as regras da Escala, a hora pelo
-- divisor da data (CI-4: salário ÷ 210 desde 16/12/2026, ÷ 200 a partir de 16/12/2027), o turno de até 8 h na 5x2 (CI-6),
-- a 12x36 só com convenção ou acordo coletivo cadastrado (CI-7), o domingo de folga (CI-8) e o piso da função.
--
-- turno_em_aberto — o que a rotina diária achou na Escala: o mesmo posto (etiqueta) e o mesmo turno sem pessoa nos mesmos
--   dias da semana por 4 semanas seguidas ou mais. dias = os dias da semana que ficaram em aberto em todas elas ('seg' …
--   'dom'); aberto_desde = o primeiro dia da sequência; semanas = quantas seguidas; visto_em = o último dia da loja em que a
--   rotina viu o turno em aberto. Uma linha 'aberto' por posto e turno (índice único parcial); virou_vaga quando a vaga é
--   publicada a partir dela; resolvido quando a Escala ganha gente (a rotina fecha); dispensado fica para depois.
--
-- vaga — a vaga CLT publicada. escala 5x2 (dias de trabalho fixos) ou 12x36 (dia sim, dia não, a partir de primeiro_dia);
--   entrada e saída; intervalo_min (5x2: 60, 90 ou 120; 12x36: 60 ou 0 com intervalo_pago = o intervalo pago no lugar do
--   descanso); salario_mes em número; divisor e hora_valor = a conta da data da publicação; piso_mes = o piso usado na
--   conferência (nulo = o salário mínimo, sem piso cadastrado); conferencia = as conferências como saíram na publicação
--   (auditoria); origem escala | manual; situacao aberta | preenchida | fechada.
--
-- funcao_piso — o piso da função com o início da vigência (a convenção da loja é a contabilidade quem confirma; até lá vale o
--   maior piso cadastrado para a função). unidade_id nulo = a empresa toda. Nunca se apaga: excluido_em.
--
-- acordo_coletivo — a convenção ou o acordo coletivo que permite a 12x36, com o ARQUIVO ASSINADO (PDF de até 5 MB, guardado
--   no banco e lido só por rota do servidor, nunca por endereço público). unidade_id nulo = a empresa toda. Nunca se apaga:
--   excluido_em.
--
-- candidato.vaga_id — a vaga CLT que a pessoa escolheu na pré-entrevista; candidato_decisao.vaga_id ganha a referência.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas novas ficam em SO_NUVEM no sync-daemon → vão no `.exe`).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política, como as outras das vagas.
set local lock_timeout = '5s';

create table if not exists vaga (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  funcao_id           uuid references funcao(id) on delete set null,
  funcao_nome         text not null,
  etiqueta_id         uuid references etiqueta(id) on delete set null,
  turno_id            uuid references turno(id) on delete set null,
  escala              text not null,
  dias                text[] not null default '{}',
  primeiro_dia        date,
  entrada             time not null,
  saida               time not null,
  intervalo_min       smallint not null,
  intervalo_pago      boolean not null default false,
  salario_mes         numeric(12,2) not null,
  divisor             smallint not null,
  hora_valor          numeric(12,2) not null,
  piso_mes            numeric(12,2),
  conferencia         jsonb not null default '[]',
  origem              text not null default 'escala',
  turno_em_aberto_id  uuid,
  situacao            text not null default 'aberta',
  publicada_por       uuid,
  publicada_por_nome  text,
  publicada_em        timestamptz not null default clock_timestamp(),
  fechada_em          timestamptz,
  atualizado_em       timestamptz not null default clock_timestamp(),
  constraint ck_vaga_escala check (escala in ('5x2', '12x36')),
  constraint ck_vaga_dias check (dias <@ array['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom']::text[]),
  constraint ck_vaga_forma check ((escala = '5x2' and cardinality(dias) = 5 and primeiro_dia is null)
                                  or (escala = '12x36' and cardinality(dias) = 0 and primeiro_dia is not null)),
  constraint ck_vaga_intervalo check (intervalo_min between 0 and 240),
  constraint ck_vaga_valores check (salario_mes > 0 and divisor > 0 and hora_valor > 0 and (piso_mes is null or piso_mes > 0)),
  constraint ck_vaga_origem check (origem in ('escala', 'manual')),
  constraint ck_vaga_situacao check (situacao in ('aberta', 'preenchida', 'fechada'))
);
create index if not exists ix_vaga_loja on vaga (tenant_id, unidade_id, publicada_em desc) where situacao = 'aberta';
alter table vaga enable row level security;
comment on table vaga is 'Contratação (mig 581): a vaga CLT 5x2 ou 12x36 com o salário em número — só nuvem';

create table if not exists turno_em_aberto (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  etiqueta_id     uuid not null references etiqueta(id) on delete cascade,
  turno_id        uuid not null references turno(id) on delete cascade,
  dias            text[] not null,
  aberto_desde    date not null,
  semanas         smallint not null,
  visto_em        date not null,
  situacao        text not null default 'aberto',
  vaga_id         uuid references vaga(id) on delete set null,
  criado_em       timestamptz not null default clock_timestamp(),
  atualizado_em   timestamptz not null default clock_timestamp(),
  constraint ck_turno_em_aberto_dias check (cardinality(dias) between 1 and 7
                                            and dias <@ array['seg', 'ter', 'qua', 'qui', 'sex', 'sab', 'dom']::text[]),
  constraint ck_turno_em_aberto_semanas check (semanas >= 1),
  constraint ck_turno_em_aberto_situacao check (situacao in ('aberto', 'virou_vaga', 'resolvido', 'dispensado'))
);
create unique index if not exists uq_turno_em_aberto_ativo on turno_em_aberto (tenant_id, unidade_id, etiqueta_id, turno_id)
  where situacao = 'aberto';
create index if not exists ix_turno_em_aberto_loja on turno_em_aberto (tenant_id, unidade_id) where situacao = 'aberto';
alter table turno_em_aberto enable row level security;
comment on table turno_em_aberto is 'Contratação (mig 581): o turno sem pessoa que se repete na Escala — só nuvem';

do $$ begin
  alter table vaga add constraint fk_vaga_turno_em_aberto foreign key (turno_em_aberto_id) references turno_em_aberto(id) on delete set null;
exception when duplicate_object then null; end $$;

create table if not exists funcao_piso (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid references unidade(id) on delete cascade,
  funcao_id         uuid not null references funcao(id) on delete cascade,
  valor_mes         numeric(12,2) not null,
  vigencia_inicio   date not null,
  fonte             text,
  criado_por        uuid,
  criado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  excluido_em       timestamptz,
  excluido_por      uuid,
  constraint ck_funcao_piso_valor check (valor_mes > 0),
  constraint ck_funcao_piso_fonte check (fonte is null or char_length(fonte) <= 120)
);
create index if not exists ix_funcao_piso_funcao on funcao_piso (tenant_id, funcao_id, vigencia_inicio desc) where excluido_em is null;
alter table funcao_piso enable row level security;
comment on table funcao_piso is 'Contratação (mig 581): o piso da função com a vigência (vale o maior) — só nuvem';

create table if not exists acordo_coletivo (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid references unidade(id) on delete cascade,
  tipo              text not null,
  permite_12x36     boolean not null default true,
  vigencia_inicio   date not null,
  vigencia_fim      date,
  arquivo           bytea not null,
  arquivo_nome      text not null,
  arquivo_bytes     integer not null,
  arquivo_sha256    text not null,
  enviado_por       uuid,
  enviado_por_nome  text,
  enviado_em        timestamptz not null default clock_timestamp(),
  excluido_em       timestamptz,
  excluido_por      uuid,
  constraint ck_acordo_coletivo_tipo check (tipo in ('convencao', 'acordo')),
  constraint ck_acordo_coletivo_vigencia check (vigencia_fim is null or vigencia_fim >= vigencia_inicio),
  constraint ck_acordo_coletivo_arquivo check (arquivo_bytes between 1 and 5242880 and octet_length(arquivo) = arquivo_bytes),
  constraint ck_acordo_coletivo_nome check (char_length(arquivo_nome) between 1 and 200),
  constraint ck_acordo_coletivo_sha check (arquivo_sha256 ~ '^[0-9a-f]{64}$')
);
create index if not exists ix_acordo_coletivo_loja on acordo_coletivo (tenant_id, unidade_id, vigencia_inicio desc) where excluido_em is null;
alter table acordo_coletivo enable row level security;
comment on table acordo_coletivo is 'Contratação (mig 581): a convenção ou o acordo coletivo da 12x36 com o PDF assinado — só nuvem';

alter table candidato add column if not exists vaga_id uuid;
do $$ begin
  alter table candidato add constraint fk_candidato_vaga foreign key (vaga_id) references vaga(id) on delete set null;
exception when duplicate_object then null; end $$;
do $$ begin
  alter table candidato_decisao add constraint fk_candidato_decisao_vaga foreign key (vaga_id) references vaga(id) on delete set null;
exception when duplicate_object then null; end $$;

-- Conferência (no mesmo Run): as quatro tabelas com RLS, as restrições, os índices e as referências da vaga.
do $$
begin
  if to_regclass('vaga') is null or to_regclass('turno_em_aberto') is null or to_regclass('funcao_piso') is null
     or to_regclass('acordo_coletivo') is null then
    raise exception 'mig 581: falta tabela nova';
  end if;
  if (select count(*) from pg_class where oid in (to_regclass('vaga'), to_regclass('turno_em_aberto'), to_regclass('funcao_piso'),
        to_regclass('acordo_coletivo')) and relrowsecurity) <> 4 then
    raise exception 'mig 581: a RLS de uma tabela nova não está ligada';
  end if;
  if (select count(*) from pg_constraint where conrelid in (to_regclass('vaga'), to_regclass('turno_em_aberto'),
        to_regclass('funcao_piso'), to_regclass('acordo_coletivo'), to_regclass('candidato'), to_regclass('candidato_decisao'))
        and conname in ('ck_vaga_escala', 'ck_vaga_dias', 'ck_vaga_forma', 'ck_vaga_intervalo', 'ck_vaga_valores', 'ck_vaga_origem',
                        'ck_vaga_situacao', 'fk_vaga_turno_em_aberto', 'ck_turno_em_aberto_dias', 'ck_turno_em_aberto_semanas',
                        'ck_turno_em_aberto_situacao', 'ck_funcao_piso_valor', 'ck_funcao_piso_fonte', 'ck_acordo_coletivo_tipo',
                        'ck_acordo_coletivo_vigencia', 'ck_acordo_coletivo_arquivo', 'ck_acordo_coletivo_nome',
                        'ck_acordo_coletivo_sha', 'fk_candidato_vaga', 'fk_candidato_decisao_vaga')) <> 20 then
    raise exception 'mig 581: faltam as restrições';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('ix_vaga_loja', 'uq_turno_em_aberto_ativo', 'ix_turno_em_aberto_loja', 'ix_funcao_piso_funcao',
                          'ix_acordo_coletivo_loja')) <> 5 then
    raise exception 'mig 581: faltam os índices';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = current_schema()
                   and table_name = 'candidato' and column_name = 'vaga_id') then
    raise exception 'mig 581: falta a vaga no candidato';
  end if;
end $$;
