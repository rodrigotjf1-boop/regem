-- 622 — AS MEDIDAS DA COZINHA (fase S1 da "Segurança dos alimentos"; protótipo `mockups/regem-seguranca-dos-alimentos.html`, SA-1 a
-- SA-15, nas opções recomendadas).
--
-- A temperatura vira número com a hora de verdade: a loja cadastra os equipamentos, escolhe as horas, e quem está no turno anota o
-- que o visor marca. A rotina nasce DESLIGADA em toda loja (SA-2); sem ligar, estas tabelas ficam vazias e nada muda.
--
-- aparelho            — o cadastro único do que a loja tem na cozinha: nome, tipo, loja e se está em uso. Aqui entra só o mínimo; a
--                       Manutenção acrescenta a ficha (marca, garantia, conserto) NESTA tabela. O `tipo` é aberto: a cozinha mede
--                       'frio', 'gelo', 'quente' e 'balcao_frio', e a Manutenção usa outros. NÃO é a `equipamento`, que é a dos
--                       computadores, das telas e das impressoras.
-- cozinha_config      — os ajustes da loja (uma linha por loja, com o id pela chave empresa + loja).
-- cozinha_rotina      — as horas e a faixa de cada equipamento, por VERSÃO: mudou, entra uma linha nova que vale dali em diante. O
--                       que já passou continua com a versão que valia, e por isso a planilha de um mês não muda depois.
-- cozinha_medida      — a medida. Só se ACRESCENTA: corrigir é uma linha nova que aponta a de antes, com o motivo. "Em branco" é a
--                       AUSÊNCIA da linha: nada é criado antes nem completado depois (SA-5).
-- cozinha_decisao     — o que a pessoa decidiu da comida quando saiu da faixa (SA-6), e o que ela escreveu.
-- cozinha_oleo        — a troca do óleo da fritadeira (com as porções desde a troca de antes), a filtragem e o "não mudou nada".
-- cozinha_esfriamento — a comida que saiu do fogo e está esfriando (as medidas dela ficam em `cozinha_medida`).
-- cozinha_amostra     — a amostra de quem serve por quilo: os pratos, até quando guardar e o descarte.
--
-- Os ids vêm de quem anota (a tela, o KDS, a fila do aparelho sem rede): a mesma anotação que chega duas vezes é a MESMA linha.
--
-- Sincroniza nos DOIS sentidos: a cozinha anota no servidor da loja, com ou sem internet, e o gerente vê e anota de fora.
-- `sync-config` 'ambos' + `PUSH_TABLES` do `sync-daemon` (pede `.exe`). Sem CHECK nem chave para outra tabela além da empresa: uma
-- regra diferente entre os dois lados prenderia a linha no caminho. O índice único do ajuste não briga com o sync, porque o id nasce
-- do mesmo par.
--
-- NÃO é só da nuvem: o servidor da loja lê e grava aqui. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente; os gatilhos vão por
-- `create or replace trigger` — nada que apague objeto.
set local lock_timeout = '5s';

create table if not exists aparelho (
  id          uuid primary key,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null,
  nome        text not null,
  tipo        text not null,
  em_uso      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

create table if not exists cozinha_config (
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null,
  ligada           boolean not null default false,
  horas_frio       jsonb not null default '["10:00", "17:00"]'::jsonb,
  exposto_minutos  integer not null default 120,
  de_novo_minutos  integer not null default 30,
  frio_max         numeric(4,1),
  guardar_dias     integer not null default 180,
  oleo_produtos    jsonb not null default '[]'::jsonb,
  oleo_insumo_id   uuid,
  amostra          boolean not null default false,
  mudado_por       uuid,
  mudado_por_nome  text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists cozinha_rotina (
  id              uuid primary key,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null,
  aparelho_id     uuid not null,
  desde           timestamptz not null,
  horas           jsonb not null default '[]'::jsonb,
  limite          numeric(4,1),
  folgas          jsonb not null default '[]'::jsonb,
  horas_proprias  jsonb,
  limite_proprio  numeric(4,1),
  servico_de      text,
  servico_ate     text,
  por             uuid,
  por_nome        text,
  created_at      timestamptz not null default clock_timestamp(),
  updated_at      timestamptz not null default now()
);

create table if not exists cozinha_medida (
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null,
  aparelho_id       uuid,
  esfriamento_id    uuid,
  valor             numeric(5,1) not null,
  lido              numeric(5,1),
  limite            numeric(4,1),
  limite_exclui     boolean not null default false,
  fora              boolean not null default false,
  medido_em         timestamptz not null,
  hora_do_aparelho  boolean not null default false,
  margem_ms         integer,
  origem            text not null default 'tela',
  por               uuid,
  por_nome          text,
  registrado_por    uuid,
  foto_ref          text,
  corrige_id        uuid,
  motivo            text,
  created_at        timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default now()
);

create table if not exists cozinha_decisao (
  id              uuid primary key,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null,
  aparelho_id     uuid,
  esfriamento_id  uuid,
  medida_id       uuid,
  destino         text,
  nota            text,
  por             uuid,
  por_nome        text,
  registrado_por  uuid,
  em              timestamptz not null,
  created_at      timestamptz not null default clock_timestamp(),
  updated_at      timestamptz not null default now()
);

create table if not exists cozinha_oleo (
  id            uuid primary key,
  tenant_id     uuid not null references empresa(id) on delete cascade,
  unidade_id    uuid not null,
  tipo          text not null,
  em            timestamptz not null,
  porcoes       numeric(12,3),
  insumo_id     uuid,
  quantidade    numeric(12,3),
  movimento_id  uuid,
  por           uuid,
  por_nome      text,
  created_at    timestamptz not null default clock_timestamp(),
  updated_at    timestamptz not null default now()
);

create table if not exists cozinha_esfriamento (
  id                  uuid primary key,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null,
  nome                text not null,
  saiu_em             timestamptz not null,
  alvo                numeric(4,1) not null,
  minutos             integer not null,
  por                 uuid,
  por_nome            text,
  cancelado_em        timestamptz,
  cancelado_por       uuid,
  cancelado_por_nome  text,
  created_at          timestamptz not null default clock_timestamp(),
  updated_at          timestamptz not null default now()
);

create table if not exists cozinha_amostra (
  id                   uuid primary key,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid not null,
  colhida_em           timestamptz not null,
  guardar_ate          timestamptz not null,
  gramas               integer not null,
  pratos               jsonb not null default '[]'::jsonb,
  por                  uuid,
  por_nome             text,
  descartada_em        timestamptz,
  descartada_por       uuid,
  descartada_por_nome  text,
  created_at           timestamptz not null default clock_timestamp(),
  updated_at           timestamptz not null default now()
);

-- As leituras da tela: os equipamentos da loja, a versão de cada hora, as medidas do mês, a última de cada equipamento.
create index if not exists idx_aparelho_loja on aparelho (tenant_id, unidade_id);
create unique index if not exists uq_cozinha_config_loja on cozinha_config (tenant_id, unidade_id);
create index if not exists idx_cozinha_config_ligada on cozinha_config (tenant_id, unidade_id) where ligada;
create index if not exists idx_cozinha_rotina_loja on cozinha_rotina (tenant_id, unidade_id, aparelho_id, desde);
create index if not exists idx_cozinha_medida_loja on cozinha_medida (tenant_id, unidade_id, medido_em);
create index if not exists idx_cozinha_medida_aparelho on cozinha_medida (aparelho_id, medido_em desc) where aparelho_id is not null;
create index if not exists idx_cozinha_medida_esfriamento on cozinha_medida (esfriamento_id) where esfriamento_id is not null;
create index if not exists idx_cozinha_decisao_loja on cozinha_decisao (tenant_id, unidade_id, em);
create index if not exists idx_cozinha_oleo_loja on cozinha_oleo (tenant_id, unidade_id, em desc);
create index if not exists idx_cozinha_esfriamento_loja on cozinha_esfriamento (tenant_id, unidade_id, saiu_em desc);
create index if not exists idx_cozinha_amostra_loja on cozinha_amostra (tenant_id, unidade_id, colhida_em desc);

-- O cursor do sync (tenant, updated_at, id), o carimbo (mig 259: respeita `regem.sync`), a exclusão que chega ao outro lado (mig 262)
-- e o marcador que diz ao pull quando consultar a tabela (mig 264). O teste do sync lê os nomes do `array[...]`. Só o app lê: sem
-- política, a API do Supabase não enxerga nada.
do $$
declare t text;
begin
  foreach t in array array['aparelho', 'cozinha_config', 'cozinha_rotina', 'cozinha_medida', 'cozinha_decisao', 'cozinha_oleo',
                           'cozinha_esfriamento', 'cozinha_amostra'] loop
    execute format('create index if not exists %I on %I (tenant_id, updated_at, id)', 'idx_' || t || '_sync', t);
    execute format('create or replace trigger trg_bump_updated_at before update on %I '
                   || 'for each row execute function bump_updated_at()', t);
    execute format('create or replace trigger trg_sync_exclusao after delete on %I '
                   || 'for each row execute function registrar_exclusao_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_ins after insert on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_upd after update on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_del after delete on %I '
                   || 'referencing old table as removidas for each statement execute function marcar_mudanca_sync()', t);
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

comment on table aparelho is
  'Cadastro único dos equipamentos da cozinha (mig 622): nome, tipo, loja e em uso. A ficha da Manutenção entra aqui. Computador, tela e impressora são da tabela equipamento';
comment on table cozinha_config is
  'Medidas da cozinha (mig 622): os ajustes da loja. Nasce desligada. Id = uuidDeChave(''cozinha_config'', tenant_id, unidade_id)';
comment on table cozinha_rotina is
  'Medidas da cozinha (mig 622): as horas e a faixa de cada equipamento, por versão. Só se acrescenta; vale a de desde mais novo';
comment on column cozinha_rotina.horas is 'As horas em que se mede, já resolvidas. Vazia = não se mede (rotina desligada ou equipamento fora de uso)';
comment on column cozinha_rotina.limite is 'A faixa que a loja escolheu, mais apertada que a regra (o número está dentro). Nula = a da regra do dia';
comment on column cozinha_rotina.folgas is 'Os dias da semana em que a loja não abria nesta versão (0 = domingo)';
comment on table cozinha_medida is
  'Medidas da cozinha (mig 622): a temperatura anotada. Só se acrescenta: corrigir é uma linha nova com corrige_id. Em branco é a ausência da linha';
comment on column cozinha_medida.limite is 'O limite que valia na hora da medida';
comment on column cozinha_medida.limite_exclui is 'O próprio limite já é fora da faixa ("inferior a 5", "superior a 60")';
comment on column cozinha_medida.lido is 'O número que a leitura da foto propôs, quando houve foto';
comment on column cozinha_medida.hora_do_aparelho is 'A medida esperou na fila do aparelho, sem rede: a hora é a dele, acertada pelo relógio do servidor';
comment on column cozinha_medida.registrado_por is 'A pessoa da sessão em que foi anotado: pode não ser quem mediu, porque a tela da cozinha é de todos';
comment on column cozinha_decisao.registrado_por is 'A pessoa da sessão em que foi anotado, como em cozinha_medida';
comment on table cozinha_decisao is
  'Medidas da cozinha (mig 622): o que a pessoa decidiu da comida quando saiu da faixa (segue, separei, descartei) e o que escreveu';
comment on table cozinha_oleo is
  'Medidas da cozinha (mig 622): a troca do óleo (com as porções desde a de antes), a filtragem e o "não mudou nada"';
comment on table cozinha_esfriamento is
  'Medidas da cozinha (mig 622): a comida que saiu do fogo e está esfriando, com o alvo e o tempo da regra do dia';
comment on table cozinha_amostra is
  'Medidas da cozinha (mig 622): a amostra de quem serve por quilo, self-service ou bufê, e o descarte dela';

-- A separação por empresa dentro do banco (mig 615, só na nuvem): as tabelas novas recebem a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as nove linhas têm de vir com `ok = true` =====
select t as objeto,
       to_regclass(current_schema() || '.' || t) is not null
       and (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
             join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = current_schema() and c.relname = t and not g.tgisinternal
               and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                                'trg_sync_marcador_upd', 'trg_sync_marcador_del')) = 5
       and coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                      where n.nspname = current_schema() and c.relname = t), false)
       and exists (select 1 from pg_indexes i where i.schemaname = current_schema() and i.tablename = t
                    and i.indexname = 'idx_' || t || '_sync') as ok
  from unnest(array['aparelho', 'cozinha_config', 'cozinha_rotina', 'cozinha_medida', 'cozinha_decisao', 'cozinha_oleo',
                    'cozinha_esfriamento', 'cozinha_amostra']) as t
union all
select 'colunas de cozinha_medida (22)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'cozinha_medida') >= 22;
