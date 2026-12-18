-- @cloud-only
-- 580 — A PRÉ-ENTREVISTA PELO ATENDENTE (frente 1, fase 1 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Pré-entrevista", aprovado pelo dono em 18/12/2026 com as recomendadas).
-- Quem escreve no WhatsApp da loja sobre vaga responde perguntas fixas, uma por vez, com botões e listas (CI-12, CI-13); as
-- respostas caem em Pessoas › Candidatos; a gerente decide com motivo de lista fechada e o PIN, e a pessoa recebe o retorno.
--
-- candidato (mexe, mig 389):
--   * deixam de ser obrigatórios os campos que a pré-entrevista não pergunta (CI-14 — sem data de nascimento, sexo, CEP e
--     endereço; e sem os estudos, o trabalho de agora e o "quando começa", que a ficha pública continua perguntando): nome
--     (chega na 1ª pergunta), nascimento, tipo_vaga, experiencia, estuda, grau_estudo, escola, cursos_situacao, trabalhando,
--     comeca. A ficha pública segue mandando todos (o servidor confere), menos o nascimento, que vira o "18 anos ou mais?".
--   * situação nova 'pre_entrevista' (a conversa começou e não terminou); evento novo no histórico: 'pre_entrevista',
--     'decisao', 'banco' e 'pessoa' (pediu para falar com uma pessoa ou uma explicação).
--   * maior_de_18     — "Você tem 18 anos ou mais?" (CI-17; no lugar da data de nascimento, aqui e na ficha pública)
--   * turno           — dia | noite | tanto ("Dia e noite")
--   * tempo_ate_loja  — ate_15 | 15_30 | 30_60 | mais_60 (o que ELE informou; o Regem não calcula distância — CI-14)
--   * volta_noite     — tem | nao_tem | nao_sei (ônibus na volta do turno da noite, depois das 3h)
--   * gasto_dia       — o que ele gasta por dia para ir e voltar, como informou (só informação; o vale-transporte é da CLT — CI-5)
--   * ctps_digital    — tem | nao_tem | nao_sei · conta_banco — tem conta em banco no nome dele
--   * adaptacao       — o que ele explicou que precisa para a entrevista (nulo = não precisa)
--   * pre_respostas   — as respostas por escrito, como ele mandou (a experiência contada, o gasto, a adaptação)
--   * pre_concluida_em — a hora em que respondeu a última pergunta; pre_resumo / pre_resumo_em — o resumo pela IA, quando
--     a loja liga (nasce desligado; menos de R$ 0,01 por ficha)
--   * banco_aceito_em / banco_versao / banco_cancelado_em — o "Sim, quero" do banco de talentos por 12 meses (pergunta à
--     parte no fim da pré-entrevista; caixa desmarcada na ficha pública). Só entra quem disse sim.
--   * pessoa_pedida_em / pessoa_pedida_motivo (pre_entrevista | explicacao) / pessoa_respondida_em — o pedido de falar com
--     uma pessoa (ou de explicação da decisão), que vai à gerente pelo Mister, fora da fila dos pedidos (CI-27)
--   * decisao / decisao_id — a última decisão da gerente (a decisão inteira fica em candidato_decisao)
--
-- pre_entrevista — o ANDAMENTO da conversa: uma linha por pré-entrevista; só uma ativa por empresa e telefone (índice
--   único parcial). passo = a pergunta que espera resposta; repeticoes = quantas vezes a mesma pergunta foi repetida; canal =
--   por onde a conversa chegou (cloud = API oficial, evolution = conexão por QR Code); atividade_em = a última resposta (vale
--   24 h; depois, a ferramenta retoma do passo em que parou); expurgo_em = 90 dias depois da última atividade (CI-15).
--
-- candidato_decisao — cada decisão da gerente, guardada por 2 anos e nunca desfeita (CI-15): seguir (intermitente, CLT
--   12x36, CLT 5x2) ou não seguir com um dos três motivos fixos (horario | vaga_preenchida | impedimento_legal). Fica mesmo
--   depois de a ficha sair no expurgo (candidato_id vira nulo; o nome e o telefone ficam na linha, pela guarda de 2 anos).
--   retorno = o que aconteceu com a mensagem ao candidato; explicacao_pedida_em = o "Pedir explicação" dele.
--
-- contratacao_ajuste — os ajustes de Pessoas › Contratação › Ajustes por loja (o grupo "Pré-entrevista no WhatsApp"): o
--   resumo pela IA e o atendente com IA na pré-entrevista, os dois nascendo DESLIGADOS (regra do dono: custo mínimo).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas novas ficam em SO_NUVEM no sync-daemon → vão no `.exe`).
-- Idempotente. Troca três CHECK (situação do candidato, tipo do evento) e tira o NOT NULL de dez colunas: tem `drop`
-- (LIC-171 — pelo MCP, tentar uma vez; recusado, vai pelo SQL Editor). RLS ligada e SEM política, como as outras das vagas.
set local lock_timeout = '5s';

-- ── candidato: o que a pré-entrevista não pergunta ──────────────────────────────────────────────────────────────────────
alter table candidato alter column nome drop not null;
alter table candidato alter column nascimento drop not null;
alter table candidato alter column tipo_vaga drop not null;
alter table candidato alter column experiencia drop not null;
alter table candidato alter column estuda drop not null;
alter table candidato alter column grau_estudo drop not null;
alter table candidato alter column escola drop not null;
alter table candidato alter column cursos_situacao drop not null;
alter table candidato alter column trabalhando drop not null;
alter table candidato alter column comeca drop not null;

-- As regras que liam a coluna obrigatória passam a aceitar o nulo (o check com nulo já passa; o de experiência e cursos
-- comparava com uma lista — o nulo também passa, nada a trocar).
alter table candidato drop constraint if exists ck_candidato_situacao;
alter table candidato add constraint ck_candidato_situacao
  check (situacao in ('pre_entrevista', 'novo', 'analise', 'entrevista', 'aprovado', 'contratado', 'banco', 'reprovado'));

alter table candidato add column if not exists maior_de_18          boolean;
alter table candidato add column if not exists turno                text;
alter table candidato add column if not exists tempo_ate_loja       text;
alter table candidato add column if not exists volta_noite          text;
alter table candidato add column if not exists gasto_dia            numeric(8,2);
alter table candidato add column if not exists ctps_digital         text;
alter table candidato add column if not exists conta_banco          boolean;
alter table candidato add column if not exists adaptacao            text;
alter table candidato add column if not exists pre_respostas        jsonb not null default '{}';
alter table candidato add column if not exists pre_concluida_em     timestamptz;
alter table candidato add column if not exists pre_resumo           text;
alter table candidato add column if not exists pre_resumo_em        timestamptz;
alter table candidato add column if not exists banco_aceito_em      timestamptz;
alter table candidato add column if not exists banco_versao         text;
alter table candidato add column if not exists banco_cancelado_em   timestamptz;
alter table candidato add column if not exists pessoa_pedida_em     timestamptz;
alter table candidato add column if not exists pessoa_pedida_motivo text;
alter table candidato add column if not exists pessoa_respondida_em timestamptz;
alter table candidato add column if not exists decisao              text;
alter table candidato add column if not exists decisao_id           uuid;

do $$ begin
  alter table candidato add constraint ck_candidato_turno check (turno is null or turno in ('dia', 'noite', 'tanto'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table candidato add constraint ck_candidato_tempo_ate_loja
    check (tempo_ate_loja is null or tempo_ate_loja in ('ate_15', '15_30', '30_60', 'mais_60'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table candidato add constraint ck_candidato_volta_noite check (volta_noite is null or volta_noite in ('tem', 'nao_tem', 'nao_sei'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table candidato add constraint ck_candidato_ctps_digital check (ctps_digital is null or ctps_digital in ('tem', 'nao_tem', 'nao_sei'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table candidato add constraint ck_candidato_gasto_dia check (gasto_dia is null or gasto_dia >= 0);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table candidato add constraint ck_candidato_pessoa_pedida_motivo
    check (pessoa_pedida_motivo is null or pessoa_pedida_motivo in ('pre_entrevista', 'explicacao'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table candidato add constraint ck_candidato_decisao
    check (decisao is null or decisao in ('intermitente', 'clt_12x36', 'clt_5x2', 'nao_seguir'));
exception when duplicate_object then null; end $$;

-- O aviso do Mister (pediu uma pessoa e ninguém respondeu) e o da pré-entrevista concluída leem só as linhas abertas.
create index if not exists ix_candidato_pessoa_pedida on candidato (tenant_id, pessoa_pedida_em)
  where pessoa_pedida_em is not null and pessoa_respondida_em is null;
create index if not exists ix_candidato_pre_concluida on candidato (tenant_id, pre_concluida_em)
  where pre_concluida_em is not null and situacao = 'novo';

-- ── o histórico da ficha ganha os eventos da pré-entrevista ─────────────────────────────────────────────────────────────
alter table candidato_evento drop constraint if exists ck_candidato_evento_tipo;
alter table candidato_evento add constraint ck_candidato_evento_tipo
  check (tipo in ('recebida', 'reenviada', 'situacao', 'anotacao', 'entrevista', 'comunicacao', 'pre_entrevista', 'decisao', 'banco', 'pessoa'));

-- ── pre_entrevista: o andamento da conversa ─────────────────────────────────────────────────────────────────────────────
create table if not exists pre_entrevista (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references empresa(id) on delete cascade,
  unidade_id    uuid not null references unidade(id) on delete cascade,
  telefone      text not null,
  candidato_id  uuid references candidato(id) on delete set null,
  passo         text not null,
  repeticoes    smallint not null default 0,
  canal         text not null,
  situacao      text not null default 'ativa',
  iniciada_em   timestamptz not null default clock_timestamp(),
  atividade_em  timestamptz not null default clock_timestamp(),
  concluida_em  timestamptz,
  expurgo_em    date not null,
  constraint ck_pre_entrevista_canal check (canal in ('cloud', 'evolution')),
  constraint ck_pre_entrevista_situacao check (situacao in ('ativa', 'concluida', 'desistiu', 'vencida')),
  constraint ck_pre_entrevista_repeticoes check (repeticoes >= 0)
);
create unique index if not exists uq_pre_entrevista_ativa on pre_entrevista (tenant_id, telefone) where situacao = 'ativa';
create index if not exists ix_pre_entrevista_expurgo on pre_entrevista (expurgo_em);
-- O banco de talentos: o portão lê a última pré-entrevista concluída no passo do banco a cada "sim"/"não" (e a cada "1"/"2"
-- na conexão por QR Code) do telefone sem pré-entrevista ativa.
create index if not exists ix_pre_entrevista_banco on pre_entrevista (tenant_id, telefone, concluida_em desc)
  where situacao = 'concluida' and passo = 'banco';
alter table pre_entrevista enable row level security;
comment on table pre_entrevista is 'Contratação (mig 580): o andamento da pré-entrevista pelo atendente — só nuvem';

-- ── candidato_decisao: a decisão da gerente, guardada por 2 anos ────────────────────────────────────────────────────────
create table if not exists candidato_decisao (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid not null references unidade(id) on delete cascade,
  candidato_id          uuid references candidato(id) on delete set null,
  candidato_nome        text,
  telefone              text,
  decisao               text not null,
  motivo                text,
  vaga_id               uuid,
  decidido_por          uuid,
  decidido_por_nome     text,
  decidido_em           timestamptz not null default clock_timestamp(),
  retorno               text,
  retorno_em            timestamptz,
  explicacao_pedida_em  timestamptz,
  expurgo_em            date not null,
  constraint ck_candidato_decisao_decisao check (decisao in ('intermitente', 'clt_12x36', 'clt_5x2', 'nao_seguir')),
  constraint ck_candidato_decisao_motivo check (motivo is null or motivo in ('horario', 'vaga_preenchida', 'impedimento_legal')),
  constraint ck_candidato_decisao_motivo_so_no_nao check ((decisao = 'nao_seguir') = (motivo is not null)),
  constraint ck_candidato_decisao_retorno
    check (retorno is null or retorno in ('enviando', 'enviado', 'fora_da_janela', 'falhou', 'equipe_na_conversa'))
);
create index if not exists ix_candidato_decisao_candidato on candidato_decisao (candidato_id, decidido_em desc);
create index if not exists ix_candidato_decisao_expurgo on candidato_decisao (expurgo_em);
-- O "Pedir explicação": o portão lê o último retorno enviado ao telefone (o "1" de qualquer menu na conexão por QR Code passa aqui).
create index if not exists ix_candidato_decisao_retorno on candidato_decisao (tenant_id, telefone, retorno_em desc)
  where retorno = 'enviado';
alter table candidato_decisao enable row level security;
comment on table candidato_decisao is 'Contratação (mig 580): cada decisão da gerente sobre um candidato, guardada por 2 anos — só nuvem';

-- ── contratacao_ajuste: Pessoas › Contratação › Ajustes, por loja ──────────────────────────────────────────────────────
create table if not exists contratacao_ajuste (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  resumo_ia       boolean not null default false,
  atendente_ia    boolean not null default false,
  atualizado_por  uuid,
  atualizado_em   timestamptz not null default clock_timestamp(),
  constraint uq_contratacao_ajuste_loja unique (tenant_id, unidade_id)
);
alter table contratacao_ajuste enable row level security;
comment on table contratacao_ajuste is 'Contratação (mig 580): os ajustes da pré-entrevista por loja (IA nasce desligada) — só nuvem';

-- Conferência (no mesmo Run): as colunas e regras do candidato, as três tabelas com RLS, as restrições e os índices.
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'candidato' and is_nullable = 'YES'
         and column_name in ('nome', 'nascimento', 'tipo_vaga', 'experiencia', 'estuda', 'grau_estudo', 'escola',
                             'cursos_situacao', 'trabalhando', 'comeca')) <> 10 then
    raise exception 'mig 580: o candidato ainda tem coluna obrigatória que a pré-entrevista não pergunta';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'candidato'
         and column_name in ('maior_de_18', 'turno', 'tempo_ate_loja', 'volta_noite', 'gasto_dia', 'ctps_digital', 'conta_banco',
                             'adaptacao', 'pre_respostas', 'pre_concluida_em', 'pre_resumo', 'pre_resumo_em', 'banco_aceito_em',
                             'banco_versao', 'banco_cancelado_em', 'pessoa_pedida_em', 'pessoa_pedida_motivo',
                             'pessoa_respondida_em', 'decisao', 'decisao_id')) <> 20 then
    raise exception 'mig 580: faltam colunas no candidato';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('candidato') and conname = 'ck_candidato_situacao'
                   and pg_get_constraintdef(oid) like '%pre_entrevista%') then
    raise exception 'mig 580: a situação pre_entrevista não entrou no candidato';
  end if;
  if (select count(*) from pg_constraint where conrelid = to_regclass('candidato')
        and conname in ('ck_candidato_turno', 'ck_candidato_tempo_ate_loja', 'ck_candidato_volta_noite', 'ck_candidato_ctps_digital',
                        'ck_candidato_gasto_dia', 'ck_candidato_pessoa_pedida_motivo', 'ck_candidato_decisao')) <> 7 then
    raise exception 'mig 580: faltam as regras novas do candidato';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('candidato_evento') and conname = 'ck_candidato_evento_tipo'
                   and pg_get_constraintdef(oid) like '%pessoa%') then
    raise exception 'mig 580: os eventos novos não entraram no histórico da ficha';
  end if;
  if to_regclass('pre_entrevista') is null or to_regclass('candidato_decisao') is null or to_regclass('contratacao_ajuste') is null then
    raise exception 'mig 580: falta tabela nova';
  end if;
  if (select count(*) from pg_class where oid in (to_regclass('pre_entrevista'), to_regclass('candidato_decisao'),
        to_regclass('contratacao_ajuste')) and relrowsecurity) <> 3 then
    raise exception 'mig 580: a RLS de uma tabela nova não está ligada';
  end if;
  if (select count(*) from pg_constraint where conrelid in (to_regclass('pre_entrevista'), to_regclass('candidato_decisao'),
        to_regclass('contratacao_ajuste'))
        and conname in ('ck_pre_entrevista_canal', 'ck_pre_entrevista_situacao', 'ck_pre_entrevista_repeticoes',
                        'ck_candidato_decisao_decisao', 'ck_candidato_decisao_motivo', 'ck_candidato_decisao_motivo_so_no_nao',
                        'ck_candidato_decisao_retorno', 'uq_contratacao_ajuste_loja')) <> 8 then
    raise exception 'mig 580: faltam as restrições das tabelas novas';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('uq_pre_entrevista_ativa', 'ix_pre_entrevista_expurgo', 'ix_candidato_decisao_candidato',
                          'ix_candidato_decisao_expurgo', 'ix_candidato_pessoa_pedida', 'ix_candidato_pre_concluida',
                          'ix_pre_entrevista_banco', 'ix_candidato_decisao_retorno')) <> 8 then
    raise exception 'mig 580: faltam os índices';
  end if;
end $$;
