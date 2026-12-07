-- @cloud-only
-- 561 · TEMPO ESTIMADO AUTOMÁTICO — F2b: OS AJUSTES DA LOJA E O "ESTÁ CHOVENDO" (`docs/plano-tempo-estimado.md`, aprovado pelo
-- dono em 06/12/2026 com as decisões D1 a D12; protótipo `mockups/regem-tempo-estimado.html`, aprovado em 06/12/2026). Continua a 560 (F1: a rotina
-- que mede cada loja de 5 em 5 min em modo sombra). Agora a conta do prazo usa os ajustes DA LOJA (D3: a margem de 5 a 30,
-- padrão 15; o mínimo; o máximo; o extra da chuva) e sabe quando está chovendo (D6: o botão "Está chovendo" do painel do
-- Delivery, que vale 2 horas; a estação do INMET entra na F5, com a mesma tabela e `fonte = 'inmet'`).
--
-- tempo_loja_ajuste — uma linha por loja (a loja sem linha usa os padrões, escritos no LEITOR: `common/tempo-estimado-ajustes.ts`).
--   `minimo_min` null = o padrão (o tempo configurado − 10; sem ele, 20). "Avisar no início" (D5) nasce DESLIGADO e só liga com a
--   curva da carga pronta (o servidor confere). Os quatro "publicar" nascem desligados e NINGUÉM os lê até a F3/F4 (o prazo de
--   agora no cardápio e no atendente; o iFood pelo Orzuni; o aviso do Modo Ocupado da 99 e do Anota Aí — T1 do protótipo): ficam
--   aqui para a frente ter UMA migration de ajustes (o plano: F2b com 1, F3 sem nenhuma); a rota da F2b recusa os quatro.
-- tempo_chuva — cada vez que choveu numa loja: o início, até quando vale (o botão: 2 h; apertar de novo estende), o fim ("Parou
--   de chover"; null = valeu até o `ate`), a fonte e quem apertou. É o episódio "Chuva" da lista dos episódios (o protótipo) e a
--   base do nível 5 (a chuva aprendida: as fotos com chuva = sim). No máximo UMA aberta por loja (o índice único parcial): dois
--   toques ao mesmo tempo estendem a mesma (V24). Sem dado pessoal: o `por` é o id de quem apertou.
--
-- tempo_loja_foto (da 560) ganha `margem_min` e `chuva_extra_min`: a margem e o extra da chuva que ENTRARAM na conta de cada
--   foto (o extra já sem a lentidão que o trajeto medido mostra — `extraDaChuvaQueEntra`). A faixa "Tempo agora" do painel
--   mostra a conta exata (preparo + trajeto + chuva + margem) e as análises (F6) sabem com que ajuste cada prazo saiu, mesmo
--   depois de a loja mudar os ajustes. Colunas sem padrão: só os metadados mudam (a tabela não é reescrita).
--
-- Só NUVEM (V1, V37): a rotina e o atendente moram lá; no servidor da loja, o painel pede à nuvem (`tempo-agora.service.ts`).
-- SO_NUVEM no `sync-daemon.mjs` (V21). `criado_em` pelo `clock_timestamp()` (V9, ERR-379). RLS ligada e SEM política, como a
-- 560. Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente.
set local lock_timeout = '5s';

create table if not exists tempo_loja_ajuste (
  unidade_id          uuid primary key references unidade(id) on delete cascade,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  margem_min          smallint not null default 15,            -- D3: de 5 a 30
  minimo_min          smallint,                                -- null = o configurado − 10 (sem ele, 20)
  maximo_min          smallint not null default 90,            -- acima disso, a sugestão de pausar ao gerente (D8)
  extra_chuva_min     smallint not null default 10,            -- somado ao trajeto enquanto chove (até a chuva aprendida)
  aviso_no_inicio     boolean not null default false,          -- D5: nasce desligado
  publicar_cardapio   boolean not null default false,          -- F3: o prazo de agora no cardápio e no atendente
  publicar_ifood      boolean not null default false,          -- F4: o tempo de preparo pelo Orzuni
  publicar_99         boolean not null default false,          -- F4 (T1): o aviso ao gerente para o Modo Ocupado da 99
  publicar_anotaai    boolean not null default false,          -- F4 (T1): o aviso ao gerente para o Modo Ocupado do Anota Aí
  atualizado_por      uuid,
  atualizado_em       timestamptz not null default clock_timestamp(),
  criado_em           timestamptz not null default clock_timestamp(),
  constraint ck_tempo_loja_ajuste_margem check (margem_min between 5 and 30),
  constraint ck_tempo_loja_ajuste_minimo check (minimo_min is null or minimo_min between 5 and 180),
  constraint ck_tempo_loja_ajuste_maximo check (maximo_min between 5 and 180),
  constraint ck_tempo_loja_ajuste_min_max check (minimo_min is null or minimo_min < maximo_min),
  constraint ck_tempo_loja_ajuste_chuva check (extra_chuva_min between 0 and 30)
);
create index if not exists idx_tempo_loja_ajuste_empresa on tempo_loja_ajuste (tenant_id);
alter table tempo_loja_ajuste enable row level security;

create table if not exists tempo_chuva (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references empresa(id) on delete cascade,
  unidade_id   uuid not null references unidade(id) on delete cascade,
  inicio       timestamptz not null default clock_timestamp(),
  ate          timestamptz not null,                           -- até quando vale (o botão: 2 h depois do último toque)
  fim          timestamptz,                                    -- "Parou de chover" ou o vencimento anotado; null = aberta
  fonte        text not null default 'botao',                  -- botao | inmet (F5)
  por          uuid,                                           -- quem apertou "Está chovendo" (o último toque)
  fim_por      uuid,                                           -- quem apertou "Parou de chover"
  fim_motivo   text,                                           -- parou | venceu
  criado_em    timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  constraint ck_tempo_chuva_fonte check (fonte in ('botao', 'inmet')),
  constraint ck_tempo_chuva_fim_motivo check (fim_motivo is null or fim_motivo in ('parou', 'venceu')),
  constraint ck_tempo_chuva_ate check (ate > inicio)
);
-- No máximo uma ABERTA por loja: dois toques ao mesmo tempo estendem a mesma (on conflict), nunca duas (V24).
create unique index if not exists uq_tempo_chuva_aberta on tempo_chuva (unidade_id) where fim is null;
-- A lista dos episódios da loja e o histórico (a mais recente primeiro).
create index if not exists idx_tempo_chuva_loja on tempo_chuva (unidade_id, inicio);
create index if not exists idx_tempo_chuva_empresa on tempo_chuva (tenant_id, inicio);
alter table tempo_chuva enable row level security;

-- A margem e o extra da chuva usados em cada foto (o que entrou na conta; null = a foto não fez a conta).
alter table tempo_loja_foto add column if not exists margem_min smallint;
alter table tempo_loja_foto add column if not exists chuva_extra_min numeric(4, 1);  -- o extra menos a lentidão medida (7,5)

-- Conferência (no mesmo Run): as duas tabelas (com RLS), os índices e as duas colunas novas da foto.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as ok
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema()
   and c.relname in ('tempo_loja_ajuste', 'tempo_chuva')
union all
select 'indice', i.indexname, 'true'
  from pg_indexes i
 where i.schemaname = current_schema()
   and i.indexname in ('idx_tempo_loja_ajuste_empresa', 'uq_tempo_chuva_aberta', 'idx_tempo_chuva_loja', 'idx_tempo_chuva_empresa')
union all
select 'coluna', 'tempo_loja_foto.' || a.column_name, a.data_type
  from information_schema.columns a
 where a.table_schema = current_schema() and a.table_name = 'tempo_loja_foto'
   and a.column_name in ('margem_min', 'chuva_extra_min')
 order by 1, 2;
