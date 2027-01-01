-- 654 — CONFERIR PELA FOTO E PELO CAIXA (fases OL1 e OL2; protótipo `mockups/regem-camera-e-foto.html`, OL-1 a OL-13 na opção recomendada).
-- A foto que a equipe já tira na tarefa é comparada com a foto certa da casa, ponto por ponto; e o turno que cancelou muito mais do que o
-- comum aparece para o presidente já sem o que o próprio caixa explica. Nada acusa ninguém, e nada se conclui sozinho.
--
-- foto_certa — UMA LINHA POR VERSÃO da foto certa de uma tarefa, naquela loja: a foto de ontem continua comparada com a certa de ontem.
--   `tarefa_def_id`    a tarefa de onde a primeira versão saiu: é a mesma em todas as versões.
--   `tarefa`           o título dela. A tarefa de todo dia nasce de novo a cada dia, com outro id: é pelo título, na mesma loja, que ela é a mesma.
--   `pontos`           de 1 a 5 frases do que dá para ver nela. Vão à leitura como dado, nunca como ordem.
--   `compara`          a nuvem deriva: verdadeiro só com a peça ligada, a versão valendo e o ajuste "Comparar com a foto certa". É o que faz a foto
--                      desta tarefa subir da loja para a nuvem; sem ele, ela fica no disco da loja, como sempre.
--   `recusa_repetida`  a nuvem deriva, como `compara`, com o ajuste "Pedir outra quando a foto é repetida".
--   `saiu_em`          nula = é a que vale.
--   Só a NUVEM escreve → só DESCE (`sync-config`: 'desce'; `sync-daemon`: VOLTA_DA_NUVEM): o servidor da loja precisa dela para recusar a
--   foto repetida sem internet. Sem CHECK (uma regra diferente entre os lados envenenaria a linha no sync). Nada de pessoal.
--
-- tarefa_instancia.fotos_marcas — a impressão de cada foto da tarefa: [{ foto, arquivo, imagem, repetida? }]. É por ela que a mesma foto em
--   dois dias aparece ANTES de a tarefa fechar, sem IA e sem rede. Sincroniza com a linha; a loja que ainda não tem a coluna não apaga nada.
--
-- foto_conferida — a comparação de cada foto: uma leitura por foto e por versão da certa. Só na nuvem; sai com a foto, em 30 dias.
-- foto_recado — "Mandar a certa": o que vai para a tela da cozinha, agora ou antes do próximo turno. Só na nuvem.
-- caixa_caso — a fotografia do turno que fugiu do comum. NÃO DIZ QUEM ESTAVA NO CAIXA, nem guarda por onde descobrir além do turno, que sai
--   quando o caso faz 90 dias. Só na nuvem.
-- camera_foto_ajuste — uma linha por empresa: o que os ajustes dizem, a ciência da equipe e o relatório de impacto. Só na nuvem.
--
-- NÃO é só da nuvem: `foto_certa` e a coluna rodam nas duas pontas. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente; os gatilhos vão por
-- `create or replace trigger` (V9, LIC-171) e nada apaga objeto. Cada `alter` antes dos índices (ERR-539).
set local lock_timeout = '5s';

alter table tarefa_instancia add column if not exists fotos_marcas jsonb not null default '[]'::jsonb;

create table if not exists foto_certa (
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  -- Sem chave estrangeira: a foto certa pode chegar à loja antes da tarefa.
  tarefa_def_id    uuid not null,
  tarefa           text not null,
  versao           integer not null default 1,
  nome             text not null,
  tipo             text not null,
  url              text not null,
  pontos           jsonb not null default '[]'::jsonb,
  compara          boolean not null default false,
  recusa_repetida  boolean not null default false,
  vale_desde       timestamptz not null default now(),
  saiu_em          timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
alter table foto_certa enable row level security;
create unique index if not exists uq_foto_certa_versao on foto_certa (tarefa_def_id, versao);
-- O cursor do sync (tenant, updated_at, id).
create index if not exists idx_foto_certa_sync on foto_certa (tenant_id, updated_at, id);

create or replace trigger trg_bump_updated_at before update on foto_certa
  for each row execute function bump_updated_at();

-- A exclusão chega ao outro lado (mig 262), e o marcador de mudança (mig 264) diz ao pull quando consultar a tabela.
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['foto_certa'] loop
    execute format('create or replace trigger trg_sync_exclusao after delete on %I '
                   || 'for each row execute function registrar_exclusao_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_ins after insert on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_upd after update on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_del after delete on %I '
                   || 'referencing old table as removidas for each statement execute function marcar_mudanca_sync()', t);
  end loop;
end $$;

create table if not exists foto_conferida (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid not null references unidade(id) on delete cascade,
  foto_certa_id        uuid not null references foto_certa(id) on delete cascade,
  tarefa_def_id        uuid not null,
  tarefa_instancia_id  uuid not null references tarefa_instancia(id) on delete cascade,
  -- O endereço da foto, como está na tarefa. Só sai pela rota quando a leitura disse que não tinha gente nela.
  foto                 text not null,
  dia                  date not null,
  tirada_em            timestamptz not null,
  -- A impressão dos bytes que foram lidos.
  arquivo              text,
  situacao             text not null default 'espera' check (situacao in ('espera', 'lida', 'repetida', 'sem_leitura')),
  respostas            jsonb,
  tem_gente            boolean,
  repetida_de          date,
  tentativas           smallint not null default 0,
  proxima_em           timestamptz not null default clock_timestamp(),
  -- A vez de uma leitura: quem pegou e até quando (V129).
  pega                 uuid,
  pega_ate             timestamptz,
  -- Por que ainda não foi lida, em código.
  motivo               text,
  lida_em              timestamptz,
  -- "Está certo assim": a leitura errou, ou o jeito mudou.
  decidido             text check (decidido in ('leu_errado', 'mudou')),
  decidido_em          timestamptz,
  -- "Pedir outra": a tarefa que nasceu desta foto.
  outra_tarefa_id      uuid,
  criado_em            timestamptz not null default clock_timestamp(),
  updated_at           timestamptz not null default clock_timestamp(),
  constraint ck_foto_conferida_lida check (situacao <> 'lida' or (respostas is not null and tem_gente is not null)),
  constraint ck_foto_conferida_repetida check (situacao <> 'repetida' or repetida_de is not null)
);
alter table foto_conferida enable row level security;
create unique index if not exists uq_foto_conferida_foto on foto_conferida (tarefa_instancia_id, foto);
create index if not exists ix_foto_conferida_loja on foto_conferida (tenant_id, unidade_id, dia);
create index if not exists ix_foto_conferida_certa on foto_conferida (foto_certa_id);
create index if not exists ix_foto_conferida_espera on foto_conferida (proxima_em) where situacao = 'espera';
create index if not exists ix_foto_conferida_outra on foto_conferida (outra_tarefa_id) where outra_tarefa_id is not null;

create table if not exists foto_recado (
  -- O id nasce na tela: a mesma tentativa é uma linha só (V149).
  id             uuid primary key,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  unidade_id     uuid not null references unidade(id) on delete cascade,
  foto_certa_id  uuid not null references foto_certa(id) on delete cascade,
  -- Os pontos que faltavam, como estavam escritos.
  faltam         jsonb not null default '[]'::jsonb,
  quando         text not null check (quando in ('agora', 'turno')),
  sai_em         timestamptz not null,
  saiu_em        timestamptz,
  alerta_id      uuid,
  criado_em      timestamptz not null default clock_timestamp()
);
alter table foto_recado enable row level security;
create index if not exists ix_foto_recado_empresa on foto_recado (tenant_id, unidade_id);
create index if not exists ix_foto_recado_certa on foto_recado (foto_certa_id);
create index if not exists ix_foto_recado_espera on foto_recado (sai_em) where saiu_em is null;

create table if not exists caixa_caso (
  -- O id sai do turno e do tipo: duas voltas da rotina chegam à mesma linha (V42).
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  -- Nula depois dos 90 dias: fica só a contagem do mês.
  sessao_id         uuid,
  tipo              text not null check (tipo in ('cancela', 'sangria')),
  caixa             text not null default '',
  dia               date not null,
  -- Quantos teve em cada um dos turnos iguais que entraram na conta.
  iguais            jsonb not null default '[]'::jsonb,
  -- As linhas, com a hora, o valor e a explicação. NUNCA quem fez.
  linhas            jsonb not null default '[]'::jsonb,
  regra             smallint not null,
  conversa          jsonb,
  -- Cada anotação já feita, pelo id do toque: dois toques, uma anotação.
  toques            jsonb not null default '{}'::jsonb,
  versao            integer not null default 1,
  turno_fechado_em  timestamptz not null,
  lido_em           timestamptz not null default clock_timestamp(),
  fechado_em        timestamptz,
  total             integer not null default 0,
  criado_em         timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default clock_timestamp()
);
alter table caixa_caso enable row level security;
create unique index if not exists uq_caixa_caso_turno on caixa_caso (sessao_id, tipo);
create index if not exists ix_caixa_caso_dia on caixa_caso (tenant_id, dia);

create table if not exists camera_foto_ajuste (
  tenant_id             uuid primary key references empresa(id) on delete cascade,
  -- "Conferir o caixa": nasce desligado, e só liga com a ciência da equipe e o relatório de impacto (OL-8).
  caixa_ligado          boolean not null default false,
  caixa_ligado_em       timestamptz,
  a_partir_de           smallint not null default 4 check (a_partir_de between 3 and 6),
  ciencia_documento_id  uuid,
  impacto_ref           text,
  impacto_nome          text check (length(impacto_nome) between 1 and 120),
  impacto_em            timestamptz,
  comparar_foto         boolean not null default true,
  pedir_outra           boolean not null default true,
  quando_acabando       text not null default 'prato_vitrine' check (quando_acabando in ('prato_vitrine', 'parar')),
  -- O que a última pergunta à leitura disse: pronta, sem_ligacao ou nao_chegou. Quem grava é a rotina, e não muda a versão.
  leitura               text check (leitura in ('pronta', 'sem_ligacao', 'nao_chegou')),
  leitura_em            timestamptz,
  versao                integer not null default 1,
  criado_em             timestamptz not null default clock_timestamp(),
  updated_at            timestamptz not null default clock_timestamp()
);
alter table camera_foto_ajuste enable row level security;

comment on column tarefa_instancia.fotos_marcas is
  'A impressão de cada foto da tarefa (mig 654): [{ foto, arquivo, imagem, repetida? }], para reconhecer a mesma foto em dois dias';
comment on table foto_certa is
  'A foto certa de cada tarefa, por versão, com os pontos a conferir (mig 654); só a nuvem escreve, desce à loja';
comment on table foto_conferida is 'A comparação de cada foto da tarefa com a certa que valia na hora (mig 654); só na nuvem';
comment on table foto_recado is 'A foto certa mandada para a tela da cozinha, sem dizer de quem era a foto (mig 654); só na nuvem';
comment on table caixa_caso is 'O turno que cancelou muito mais do que o comum (mig 654); só na nuvem, só para o presidente, sem dizer quem estava no caixa';
comment on table camera_foto_ajuste is 'Os ajustes da conferência pela foto e pelo caixa, por empresa (mig 654); só na nuvem';

-- A separação por empresa dentro do banco (mig 615): a tabela nova recebe a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as seis linhas têm de vir com `ok = true` =====
select 'a coluna fotos_marcas em tarefa_instancia' as objeto,
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'tarefa_instancia' and column_name = 'fotos_marcas'
           and is_nullable = 'NO') = 1 as ok
union all
select 'as cinco tabelas',
       (select count(*) from information_schema.tables where table_schema = current_schema()
         and table_name in ('foto_certa', 'foto_conferida', 'foto_recado', 'caixa_caso', 'camera_foto_ajuste')) = 5
union all
select 'os índices únicos e os do dia a dia',
       (select count(*) from pg_indexes where schemaname = current_schema()
         and indexname in ('uq_foto_certa_versao', 'idx_foto_certa_sync', 'uq_foto_conferida_foto', 'ix_foto_conferida_loja', 'ix_foto_conferida_certa',
                           'ix_foto_conferida_espera', 'ix_foto_conferida_outra', 'ix_foto_recado_empresa', 'ix_foto_recado_certa',
                           'ix_foto_recado_espera', 'uq_caixa_caso_turno', 'ix_caixa_caso_dia')) = 12
union all
select 'os gatilhos da foto certa (carimbo, exclusão e os 3 do marcador)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relname = 'foto_certa'
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                            'trg_sync_marcador_upd', 'trg_sync_marcador_del')
           and not g.tgisinternal) = 5
union all
select 'RLS ligada nas cinco',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema() and c.relrowsecurity
           and c.relname in ('foto_certa', 'foto_conferida', 'foto_recado', 'caixa_caso', 'camera_foto_ajuste')) = 5
union all
select 'a separação por empresa nas cinco (quando ela existe neste banco)',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(distinct p.tablename) from pg_policies p where p.schemaname = current_schema()
             and p.tablename in ('foto_certa', 'foto_conferida', 'foto_recado', 'caixa_caso', 'camera_foto_ajuste')) = 5;
