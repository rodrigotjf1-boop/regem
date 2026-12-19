-- @cloud-only
-- 590 — OS AVISOS DO TURNO OFERECIDO, A CONVOCAÇÃO DO INTERMITENTE, A PÁGINA DO TRABALHADOR E O PIS (frente 3, fases 6 e 7 do
-- `docs/plano-contratacao-intermitente.md`; protótipo `mockups/regem-contratacao-intermitente.html`, aba "Convocação",
-- aprovado pelo dono em 18/12/2026 com as recomendadas). Tudo só na nuvem; o par que desce à loja é a 589 (`turno_oferecido`,
-- só as contagens).
--
-- turno_oferecido_aviso — UMA LINHA POR PESSOA AVISADA de um turno oferecido (mig 589): quem recebeu, o que respondeu
--   ("Posso" / "Não posso"; a 1ª resposta vale, a 2ª é ignorada — gravação condicional `resposta is null`), por onde
--   (whatsapp | pagina) e o resultado do envio: reservado (a vez, gravada na transação da oferta) | enviado | fora_da_janela |
--   equipe_na_conversa | sem_telefone | sem_modelo | falhou. Sem o telefone: ele fica no cadastro da pessoa.
--
-- trabalhador_link — o LINK DA PÁGINA DO TRABALHADOR (`app.dmsregem.com/t/<código>`): só o sha256 do código (o código mesmo
--   nunca fica no banco), a pessoa, a loja e a validade (7 dias). Cada aviso ou convocação gera um código novo; qualquer um
--   ainda válido abre a página com os turnos DA PESSOA do link (e só dela). `usado_em` = a 1ª vez que a página abriu.
--
-- convocacao — A CONVOCAÇÃO FORMAL de um turno (CLT, art. 452-A §1º e §2º): a cópia da jornada mandada (dia, horário,
--   intervalo, função e o valor da hora), a situação (enviando | esperando | aceita | nao_aceita | sem_resposta | desmarcada),
--   o prazo de 1 dia útil (a meia-noite que encerra o dia útil, no fuso da loja; o silêncio vale recusa), o envio pelo
--   WhatsApp (entregue, lida), as conferências mostradas na gaveta (jsonb, a lista como saiu), o motivo da repetição (a mesma
--   pessoa nos mesmos dias, a partir da 3ª semana seguida) e o "Desmarcar" com o motivo, o justo motivo e a multa de 50%
--   (art. 452-A §4º). `chave` = a idempotência do botão "Convocar" (V149). Uma convocação viva por turno (índice parcial).
--   O turno que sai da Escala (a loja pode excluir a linha pelo sync) deixa a convocação sem o turno (`set null`): o histórico
--   fica.
--
-- convocacao_evento — o HISTÓRICO da convocação (só acrescenta; a lista é em ordem de tempo: `clock_timestamp()`, V9):
--   mandada | entregue | lida | aceita | nao_aceita | sem_resposta | desmarcada | motivo, com quem e o detalhe.
--
-- colaborador_dados_pessoais (mig 576) ganha o PIS (o NIS/PIS/PASEP, 11 dígitos sem pontos): o link da admissão pede; é
--   obrigatório só quando o relógio de ponto da loja é o REP-C da Portaria 1.510 (ele identifica pelo PIS).
--
-- LGPD, art. 7º, II e V (obrigação legal e execução do contrato de trabalho). Quem lê: o presidente e o gerente com a
-- permissão "Admissões", por rota própria e só na nuvem; a auditoria nunca leva o telefone nem o CPF.
--
-- Só nuvem: nada daqui desce à loja (`sync-daemon`: SO_NUVEM). ⚠️ Aplicar na NUVEM ANTES do merge, DEPOIS da 589 (a chave
-- estrangeira para `turno_oferecido`). Idempotente (V9): `create … if not exists`, as regras novas em bloco com
-- `duplicate_object`, os gatilhos por `create or replace trigger` (LIC-171) — nada que apague objeto.
set local lock_timeout = '5s';

-- ── turno_oferecido_aviso ────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists turno_oferecido_aviso (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  turno_oferecido_id  uuid not null references turno_oferecido(id) on delete cascade,
  colaborador_id      uuid not null references colaborador(id) on delete cascade,
  resposta            text,
  respondido_em       timestamptz,
  respondido_por      text,
  envio               text not null default 'reservado',
  wamid               text,
  criado_em           timestamptz not null default clock_timestamp(),
  updated_at          timestamptz not null default now(),
  constraint ck_turno_oferecido_aviso_resposta check (resposta is null or resposta in ('posso', 'nao_posso')),
  constraint ck_turno_oferecido_aviso_respondido_por check (respondido_por is null or respondido_por in ('whatsapp', 'pagina')),
  constraint ck_turno_oferecido_aviso_resposta_inteira check (
    (resposta is null and respondido_em is null and respondido_por is null)
    or (resposta is not null and respondido_em is not null and respondido_por is not null)),
  constraint ck_turno_oferecido_aviso_envio check (envio in ('reservado', 'enviado', 'fora_da_janela', 'equipe_na_conversa',
                                                             'sem_telefone', 'sem_modelo', 'falhou'))
);
-- Uma linha por pessoa em cada turno oferecido.
create unique index if not exists uq_turno_oferecido_aviso on turno_oferecido_aviso (turno_oferecido_id, colaborador_id);
-- A página do trabalhador: os avisos DA PESSOA.
create index if not exists ix_turno_oferecido_aviso_pessoa on turno_oferecido_aviso (tenant_id, colaborador_id);
-- O status da Meta (o webhook) acha o aviso pelo id da mensagem: o "failed" que chega depois vira `falhou` (ERR-1769).
create index if not exists ix_turno_oferecido_aviso_wamid on turno_oferecido_aviso (wamid) where wamid is not null;
create or replace trigger trg_bump_updated_at before update on turno_oferecido_aviso
  for each row execute function bump_updated_at();
alter table turno_oferecido_aviso enable row level security;
comment on table turno_oferecido_aviso is
  'Contratação (mig 590): cada pessoa avisada de um turno oferecido (mig 589), a resposta e o envio — só nuvem';

-- ── trabalhador_link ─────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists trabalhador_link (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid references unidade(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  codigo_hash     text not null,
  vence_em        timestamptz not null,
  usado_em        timestamptz,
  criado_em       timestamptz not null default clock_timestamp(),
  constraint ck_trabalhador_link_hash check (codigo_hash ~ '^[0-9a-f]{64}$')
);
create unique index if not exists uq_trabalhador_link_hash on trabalhador_link (codigo_hash);
-- A limpeza dos vencidos.
create index if not exists ix_trabalhador_link_vence on trabalhador_link (vence_em);
alter table trabalhador_link enable row level security;
comment on table trabalhador_link is
  'Contratação (mig 590): o link da página do trabalhador (/t/<código>) — só o sha256 do código, a pessoa e a validade; só nuvem';

-- ── convocacao ───────────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists convocacao (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid not null references unidade(id) on delete cascade,
  escala_alocacao_id    uuid references escala_alocacao(id) on delete set null,
  turno_oferecido_id    uuid references turno_oferecido(id) on delete set null,
  colaborador_id        uuid not null references colaborador(id) on delete cascade,
  admissao_id           uuid references admissao(id) on delete set null,
  chave                 uuid not null,
  data                  date not null,
  hora_inicio           time not null,
  hora_fim              time not null,
  pausa_inicio          time,
  pausa_fim             time,
  funcao_nome           text,
  hora_dia_centavos     integer,
  hora_noite_centavos   integer,
  situacao              text not null default 'enviando',
  convocada_em          timestamptz not null default clock_timestamp(),
  convocada_por         uuid,
  convocada_por_nome    text,
  prazo_resposta_em     timestamptz,
  envio                 text not null default 'reservado',
  wamid                 text,
  entregue_em           timestamptz,
  lida_em               timestamptz,
  respondida_em         timestamptz,
  respondida_por        text,
  conferencias          jsonb not null default '[]'::jsonb,
  motivo_repeticao      text,
  repeticao_semanas     integer,
  desmarcada_em         timestamptz,
  desmarcada_por        uuid,
  desmarcada_por_nome   text,
  desmarcar_motivo      text,
  desmarcar_texto       text,
  justo_motivo          boolean,
  multa_base_centavos   integer,
  multa_centavos        integer,
  aviso_fim             text,
  criado_em             timestamptz not null default clock_timestamp(),
  updated_at            timestamptz not null default now(),
  constraint ck_convocacao_situacao check (situacao in ('enviando', 'esperando', 'aceita', 'nao_aceita', 'sem_resposta',
                                                        'desmarcada')),
  constraint ck_convocacao_envio check (envio in ('reservado', 'enviado', 'fora_da_janela', 'equipe_na_conversa',
                                                  'sem_telefone', 'sem_modelo', 'falhou')),
  constraint ck_convocacao_respondida_por check (respondida_por is null or respondida_por in ('whatsapp', 'pagina', 'prazo')),
  constraint ck_convocacao_desmarcar_motivo check (desmarcar_motivo is null
                                                   or desmarcar_motivo in ('loja_fecha', 'evento_cancelado', 'movimento_menor', 'outro')),
  constraint ck_convocacao_motivo_repeticao check (motivo_repeticao is null or char_length(motivo_repeticao) between 1 and 500),
  constraint ck_convocacao_desmarcar_texto check (desmarcar_texto is null or char_length(desmarcar_texto) between 1 and 300),
  constraint ck_convocacao_valores check ((hora_dia_centavos is null or hora_dia_centavos > 0)
                                          and (hora_noite_centavos is null or hora_noite_centavos > 0)
                                          and (multa_base_centavos is null or multa_base_centavos >= 0)
                                          and (multa_centavos is null or multa_centavos >= 0)
                                          and (repeticao_semanas is null or repeticao_semanas >= 1)),
  constraint ck_convocacao_conferencias check (jsonb_typeof(conferencias) = 'array')
);
-- Uma pessoa por turno: uma convocação viva por linha da Escala (o 23505 vira 409).
create unique index if not exists uq_convocacao_viva on convocacao (escala_alocacao_id)
  where situacao in ('enviando', 'esperando', 'aceita');
-- A idempotência do botão "Convocar" (V149): a mesma chave devolve o que a 1ª gravou.
create unique index if not exists uq_convocacao_chave on convocacao (tenant_id, chave);
-- A rotina do prazo (o silêncio vale recusa): a que espera a resposta e a que ficou em "enviando" (o envio caiu depois do
-- commit — a pessoa responde pelo link do mesmo jeito, e o prazo vale para as duas).
create index if not exists ix_convocacao_prazo on convocacao (prazo_resposta_em) where situacao in ('enviando', 'esperando');
-- Pessoas › Contratação › Convocações (a lista por loja e período).
create index if not exists ix_convocacao_lista on convocacao (tenant_id, unidade_id, data, id);
-- A mesma pessoa nos mesmos dias, e a página do trabalhador.
create index if not exists ix_convocacao_pessoa on convocacao (tenant_id, colaborador_id, data);
-- O status da Meta (entregue, lida, falhou) acha a convocação pelo id da mensagem.
create index if not exists ix_convocacao_wamid on convocacao (wamid) where wamid is not null;
create or replace trigger trg_bump_updated_at before update on convocacao
  for each row execute function bump_updated_at();
alter table convocacao enable row level security;
comment on table convocacao is
  'Contratação (mig 590): a convocação do intermitente (CLT, art. 452-A) — a jornada mandada, o prazo de 1 dia útil, a resposta e o desmarcar com a multa; só nuvem';

-- ── convocacao_evento ────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists convocacao_evento (
  id             uuid primary key default gen_random_uuid(),
  tenant_id      uuid not null references empresa(id) on delete cascade,
  convocacao_id  uuid not null references convocacao(id) on delete cascade,
  tipo           text not null,
  quem           uuid,
  quem_nome      text,
  detalhe        text,
  criado_em      timestamptz not null default clock_timestamp(),
  constraint ck_convocacao_evento_tipo check (tipo in ('mandada', 'entregue', 'lida', 'aceita', 'nao_aceita', 'sem_resposta',
                                                       'desmarcada', 'motivo')),
  constraint ck_convocacao_evento_detalhe check (detalhe is null or char_length(detalhe) <= 500)
);
create index if not exists ix_convocacao_evento on convocacao_evento (convocacao_id, criado_em, id);
alter table convocacao_evento enable row level security;
comment on table convocacao_evento is 'Contratação (mig 590): o histórico da convocação, em ordem de tempo — só nuvem';

-- ── o PIS (colaborador_dados_pessoais, mig 576) ──────────────────────────────────────────────────────────────────────────
alter table colaborador_dados_pessoais add column if not exists pis text;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_dados_pessoais_pis check (pis is null or pis ~ '^[0-9]{11}$');
exception when duplicate_object then null; end $$;
comment on column colaborador_dados_pessoais.pis is
  'O NIS/PIS/PASEP da pessoa, 11 dígitos (mig 590): o link da admissão pede; obrigatório só com o relógio REP-C da Portaria 1.510';

-- ===== Conferência (no mesmo Run): sem erro, e as linhas do fim com ok = true =====
do $$
begin
  if to_regclass('turno_oferecido_aviso') is null or to_regclass('trabalhador_link') is null
     or to_regclass('convocacao') is null or to_regclass('convocacao_evento') is null then
    raise exception 'mig 590: falta tabela nova';
  end if;
  if (select count(*) from pg_class where oid in (to_regclass('turno_oferecido_aviso'), to_regclass('trabalhador_link'),
        to_regclass('convocacao'), to_regclass('convocacao_evento')) and relrowsecurity) <> 4 then
    raise exception 'mig 590: a RLS de uma tabela nova não está ligada';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('uq_turno_oferecido_aviso', 'ix_turno_oferecido_aviso_pessoa', 'ix_turno_oferecido_aviso_wamid',
                          'uq_trabalhador_link_hash', 'ix_trabalhador_link_vence', 'uq_convocacao_viva', 'uq_convocacao_chave',
                          'ix_convocacao_prazo', 'ix_convocacao_lista', 'ix_convocacao_pessoa', 'ix_convocacao_wamid',
                          'ix_convocacao_evento')) <> 12 then
    raise exception 'mig 590: faltam os índices';
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = current_schema()
                   and table_name = 'colaborador_dados_pessoais' and column_name = 'pis') then
    raise exception 'mig 590: falta a coluna pis em colaborador_dados_pessoais';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = to_regclass('colaborador_dados_pessoais')
                   and conname = 'ck_dados_pessoais_pis') then
    raise exception 'mig 590: falta a regra do PIS';
  end if;
end $$;

select 'tabelas turno_oferecido_aviso, trabalhador_link, convocacao e convocacao_evento com RLS' as objeto,
       (select count(*) from pg_class where oid in (to_regclass('turno_oferecido_aviso'), to_regclass('trabalhador_link'),
         to_regclass('convocacao'), to_regclass('convocacao_evento')) and relrowsecurity) = 4 as ok
union all
select 'índices novos (12)',
       (select count(*) from pg_indexes where schemaname = current_schema()
         and indexname in ('uq_turno_oferecido_aviso', 'ix_turno_oferecido_aviso_pessoa', 'ix_turno_oferecido_aviso_wamid',
                           'uq_trabalhador_link_hash', 'ix_trabalhador_link_vence', 'uq_convocacao_viva', 'uq_convocacao_chave',
                           'ix_convocacao_prazo', 'ix_convocacao_lista', 'ix_convocacao_pessoa', 'ix_convocacao_wamid',
                           'ix_convocacao_evento')) = 12
union all
select 'restrições da convocacao (8)',
       (select count(*) from pg_constraint where conrelid = to_regclass('convocacao') and contype = 'c') = 8
union all
select 'gatilhos do carimbo (aviso e convocação)',
       (select count(*) from pg_trigger where tgrelid in (to_regclass('turno_oferecido_aviso'), to_regclass('convocacao'))
         and tgname = 'trg_bump_updated_at' and not tgisinternal) = 2
union all
select 'coluna pis com a regra de 11 dígitos',
       exists (select 1 from pg_constraint where conrelid = to_regclass('colaborador_dados_pessoais')
                 and conname = 'ck_dados_pessoais_pis');
