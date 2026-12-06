-- @cloud-only
-- 560 · TEMPO ESTIMADO AUTOMÁTICO — F1: MEDIR E GUARDAR, EM MODO SOMBRA (pedido do dono de 06/12/2026; plano v1.1 aprovado no
-- mesmo dia com as decisões recomendadas D1 a D12 — `docs/plano-tempo-estimado.md`). O dono pediu o prazo ajustado sozinho
-- pela demanda (baixa: a média do momento + 15 min; alta: o aviso opcional no início), as anomalias de atraso guardadas para
-- análise e as desculpas do atendente com o motivo. Antes de publicar qualquer prazo, a F1 MEDE e GUARDA: a rotina da nuvem
-- (`tempo-estimado/tempo-estimado.processor.ts`), de 5 em 5 minutos, tira a foto de cada loja com pedido nas últimas 3 horas,
-- calcula o prazo que o automático daria e NÃO publica nada (D4). Lojas novas aprendem com o tempo (seção 4.9, dica do dono):
-- cada loja tem os seus níveis, refeitos toda segunda com as 8 semanas mais recentes; antes de cada nível, vale o anterior.
--
-- Só NUVEM (V1, V37): os pedidos de todos os canais chegam à nuvem (os da loja com servidor, pelo envio), e as decisões moram
-- lá. Sem nenhum dado pessoal: só contagens, tempos e o canal. SO_NUVEM no `sync-daemon.mjs` (V21).
--
-- tempo_loja_foto — uma linha por loja a cada 5 min (`instante` múltiplo de 5 min; a chave (unidade_id, instante) faz a volta
--   repetida não gravar duas — V42). A carga, o preparo e o trajeto medidos, o esperado pela curva, o regime, o motivo, as regras
--   que acenderam (`sinais`), a chuva (sim, não, "não sei" — na F1 sempre "não sei": a fonte chega na F2), o prazo calculado e o
--   que publicaria (sobe rápido, desce devagar — D9). Vale 35 dias (a rotina apaga as velhas aos poucos).
-- tempo_loja_hora — o resumo por loja e hora, PERMANENTE (a base do "padrão"): pedidos, preparo, trajeto, atrasados contra a
--   promessa, a carga maior, o regime e as fotos com chuva. A hora e o dia da semana no fuso da loja.
-- tempo_loja_aprendizado — os níveis da loja (0 começo → 5 chuva aprendida), cada medida com "pronta" ou o que falta, a curva
--   carga → preparo, o ponto de virada (null = a loja não enche), o trajeto normal por hora e o padrão da semana. Uma linha por loja.
-- tempo_episodio — alta demanda, demanda acima do normal, demanda abaixo do normal no pico, atraso fora do padrão e medida
--   suspeita (um canal sozinho fora do padrão — `canal`; nos outros tipos, ''). No máximo um aberto por loja, tipo e canal (o
--   índice único parcial). A causa anotada pelo gerente é opcional (a tela vem depois, com o protótipo aprovado).
-- pedido_prazo — por pedido (entrega ou retirada): a promessa que o cliente ouviu (do canal — iFood, 99, Anota Aí — ou o tempo da
--   loja no cardápio próprio), o regime, a carga e o prazo do automático NA ENTRADA, e no fim a hora real e o atraso. Mede o acerto
--   da estimativa e o relatório "se estivesse ligado".
--
-- `criado_em` pelo `clock_timestamp()` (V9, ERR-379). RLS ligada e SEM política, como a 557 (o servidor usa um papel que
-- atravessa a RLS). Sem instrução destrutiva (vai à nuvem pelo MCP: V9, ERR-225). Idempotente.
set local lock_timeout = '5s';

create table if not exists tempo_loja_foto (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid not null references unidade(id) on delete cascade,
  instante              timestamptz not null,                 -- múltiplo de 5 min
  nivel                 smallint not null default 0,          -- o nível da loja nesta leitura (0 a 5)
  carga                 integer not null default 0,           -- pedidos que entraram nos 30 min anteriores
  em_andamento          integer not null default 0,
  atrasados             integer not null default 0,           -- em andamento que já passaram da promessa
  preparo_n             integer not null default 0,           -- saíram (ou ficaram prontos) nos últimos 45 min
  preparo_min           numeric(6, 1),                        -- a mediana deles
  preparo_normal_min    numeric(6, 1),                        -- a mediana das 8 semanas (o "normal" sem a curva)
  preparo_esperado_min  numeric(6, 1),                        -- a curva da loja para a carga de agora (nível 3)
  preparo_usado_min     numeric(6, 1),                        -- o que entrou na conta
  trajeto_n             integer not null default 0,           -- entregas com a hora real nos últimos 90 min
  trajeto_min           numeric(6, 1),                        -- o que entrou na conta
  trajeto_fonte         text,                                 -- recente | historico | estimado
  regime                text not null default 'sem_dados',    -- normal | alta | sem_dados
  motivo                text,                                 -- muitos_pedidos | cozinha_lenta (o que o atendente pode dizer)
  sinais                text[] not null default '{}',         -- as regras que acenderam nesta leitura
  canais                jsonb,                                -- o preparo por canal: {"ifood": {"n": 5, "min": 12.5}}
  ultima_hora           integer,                              -- pedidos na última hora (o "padrão da semana")
  chuva                 text not null default 'nao_sei',      -- sim | nao | nao_sei
  chuva_fonte           text,
  chuva_em              timestamptz,
  prazo_configurado_min integer,                              -- o tempo de entrega da loja (o que vale hoje)
  prazo_calculado_min   integer,                              -- a conta de agora (D1: preparo + trajeto + margem)
  prazo_sombra_min      integer,                              -- o que publicaria (sobe rápido, desce devagar)
  prazo_sombra_desde    timestamptz,
  criado_em             timestamptz not null default clock_timestamp(),
  constraint ck_tempo_loja_foto_regime check (regime in ('normal', 'alta', 'sem_dados')),
  constraint ck_tempo_loja_foto_chuva check (chuva in ('sim', 'nao', 'nao_sei')),
  constraint ck_tempo_loja_foto_motivo check (motivo is null or motivo in ('muitos_pedidos', 'cozinha_lenta'))
);
-- Uma foto por loja e instante (a volta repetida, ou duas réplicas, não grava duas); a mais recente da loja pela mesma chave.
create unique index if not exists uq_tempo_loja_foto_instante on tempo_loja_foto (unidade_id, instante);
-- A limpeza das fotos com mais de 35 dias.
create index if not exists idx_tempo_loja_foto_velhas on tempo_loja_foto (instante);
alter table tempo_loja_foto enable row level security;

create table if not exists tempo_loja_hora (
  unidade_id           uuid not null references unidade(id) on delete cascade,
  hora                 timestamptz not null,                  -- o começo da hora (instante)
  tenant_id            uuid not null references empresa(id) on delete cascade,
  dia_semana           smallint not null,                     -- 0 = domingo, no fuso da loja
  hora_local           smallint not null,                     -- 0 a 23, no fuso da loja
  pedidos              integer not null default 0,
  preparo_n            integer not null default 0,
  preparo_mediana_min  numeric(6, 1),
  preparo_p90_min      numeric(6, 1),
  trajeto_n            integer not null default 0,
  trajeto_mediana_min  numeric(6, 1),
  trajeto_p90_min      numeric(6, 1),
  com_promessa         integer not null default 0,            -- terminaram e tinham promessa
  atrasados            integer not null default 0,            -- terminaram depois da promessa
  carga_max            integer,
  regime               text,                                  -- o que mais apareceu nas fotos da hora
  fotos                integer not null default 0,
  fotos_chuva          integer not null default 0,            -- fotos com chuva = sim (5 min cada)
  atualizado_em        timestamptz not null default clock_timestamp(),
  primary key (unidade_id, hora)
);
create index if not exists idx_tempo_loja_hora_empresa on tempo_loja_hora (tenant_id, hora);
alter table tempo_loja_hora enable row level security;

create table if not exists tempo_loja_aprendizado (
  unidade_id          uuid primary key references unidade(id) on delete cascade,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  nivel               smallint not null default 0,
  medidas             jsonb not null default '[]'::jsonb,     -- cada medida: nivel, pronta, tem, precisa, o que falta
  semanas             integer not null default 0,             -- semanas de histórico (até 8)
  primeiro_pedido_em  timestamptz,
  preparo_n           integer not null default 0,             -- pedidos com o preparo medido nas 8 semanas
  preparo_normal_min  numeric(6, 1),
  curva               jsonb,                                  -- [{"de": 0, "ate": 4, "n": 345, "p50": 12.5, "p80": 19.4}]
  ponto_virada        integer,                                -- a carga em que o preparo sobe; null = a loja não enche
  trajeto_n           integer not null default 0,             -- entregas com a hora real nas 4 semanas
  trajeto_normal_min  numeric(6, 1),
  trajeto_por_hora    jsonb,                                  -- {"20": 12.5} a mediana do trajeto por hora do dia
  padrao              jsonb,                                  -- {"6-44": [p10, p50, p90]} pedidos por hora: dia da semana e meia hora
  pico_pedidos_hora   numeric(6, 1),                          -- a partir daqui é "horário de pico" da loja
  horas_chuva         integer not null default 0,
  calculado_em        timestamptz not null default clock_timestamp(),
  criado_em           timestamptz not null default clock_timestamp()
);
create index if not exists idx_tempo_loja_aprendizado_empresa on tempo_loja_aprendizado (tenant_id);
alter table tempo_loja_aprendizado enable row level security;

create table if not exists tempo_episodio (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  tipo              text not null,
  canal             text not null default '',                 -- só na medida suspeita (o canal que divergiu sozinho)
  inicio            timestamptz not null,
  fim               timestamptz,                              -- null = aberto
  normais_seguidas  smallint not null default 0,              -- leituras normais desde a última com o sinal (fecha com 2)
  pico_carga        integer,
  pico_preparo_min  numeric(6, 1),
  esperado_min      numeric(6, 1),                            -- o esperado quando abriu
  pedidos           integer not null default 0,               -- entraram durante o episódio
  atrasados         integer not null default 0,               -- desses, terminaram depois da promessa
  detalhe           jsonb,
  causa             text,
  causa_texto       text,
  causa_por         uuid,
  causa_em          timestamptz,
  criado_em         timestamptz not null default clock_timestamp(),
  atualizado_em     timestamptz not null default clock_timestamp(),
  constraint ck_tempo_episodio_tipo check (tipo in ('alta_demanda', 'demanda_acima', 'demanda_abaixo_pico', 'atraso_fora_padrao',
                                                   'medida_suspeita')),
  constraint ck_tempo_episodio_causa check (causa is null or causa in ('faltou_gente', 'equipamento', 'insumo', 'chuva', 'evento',
                                                                        'outra'))
);
-- No máximo um episódio ABERTO por loja, tipo e canal: duas réplicas abrindo o mesmo ao mesmo tempo, a segunda não grava (V24).
create unique index if not exists uq_tempo_episodio_aberto on tempo_episodio (unidade_id, tipo, canal) where fim is null;
create index if not exists idx_tempo_episodio_loja on tempo_episodio (unidade_id, inicio);
create index if not exists idx_tempo_episodio_empresa on tempo_episodio (tenant_id, inicio);
alter table tempo_episodio enable row level security;

create table if not exists pedido_prazo (
  pedido_id          uuid primary key references pedido_externo(id) on delete cascade,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid,
  canal              text not null,
  tipo               text not null,                           -- entrega | retirada
  modo               text not null,                           -- loja | plataforma | retirada (quem entrega)
  pedido_em          timestamptz not null,                    -- a entrada do pedido
  prometido_ate      timestamptz,                             -- até quando o cliente ouviu que chega (ou fica pronto)
  promessa_fonte     text,                                    -- ifood | 99food | anotaai | loja (o tempo do cardápio)
  regime             text,                                    -- na entrada (a foto da loja)
  carga              integer,
  chuva              text,
  prazo_sombra_min   integer,                                 -- o que o automático prometeria na entrada (modo sombra)
  avisado_no_inicio  boolean not null default false,
  fim_em             timestamptz,                             -- a entrega (ou a retirada pronta) de verdade
  fim_fonte          text,                                    -- entregador | ifood_concluido | pronto
  total_min          numeric(7, 1),                           -- da entrada ao fim
  atraso_min         numeric(7, 1),                           -- fim − promessa (negativo = chegou antes)
  situacao           text not null default 'andamento',
  criado_em          timestamptz not null default clock_timestamp(),
  atualizado_em      timestamptz not null default clock_timestamp(),
  constraint ck_pedido_prazo_situacao check (situacao in ('andamento', 'terminado', 'cancelado')),
  constraint ck_pedido_prazo_tipo check (tipo in ('entrega', 'retirada'))
);
-- Os que a rotina ainda acompanha (fecha quando o pedido termina).
create index if not exists idx_pedido_prazo_andamento on pedido_prazo (pedido_em) where situacao = 'andamento';
create index if not exists idx_pedido_prazo_loja on pedido_prazo (unidade_id, pedido_em);
alter table pedido_prazo enable row level security;

-- Conferência (no mesmo Run): as cinco tabelas (com RLS) e os índices.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as ok
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema()
   and c.relname in ('tempo_loja_foto', 'tempo_loja_hora', 'tempo_loja_aprendizado', 'tempo_episodio', 'pedido_prazo')
union all
select 'indice', i.indexname, 'true'
  from pg_indexes i
 where i.schemaname = current_schema()
   and i.indexname in ('uq_tempo_loja_foto_instante', 'idx_tempo_loja_foto_velhas', 'idx_tempo_loja_hora_empresa',
                       'idx_tempo_loja_aprendizado_empresa', 'uq_tempo_episodio_aberto', 'idx_tempo_episodio_loja',
                       'idx_tempo_episodio_empresa', 'idx_pedido_prazo_andamento', 'idx_pedido_prazo_loja')
 order by 1, 2;
