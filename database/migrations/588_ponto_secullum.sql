-- @cloud-only
-- 588 — O PONTO OFICIAL PELA SECULLUM, FASE P1 (servidor; `docs/plano-ponto-secullum.md`, Jeito A: o Regem SÓ LÊ). Decisão do
-- dono em 19/12/2026: a loja segue com a Secullum (Ponto Web) e o relógio que já tem (RW Tech Blue, REP-C da Portaria 1510,
-- lido pelo Agente de Comunicação num PC da loja). O Regem lê a cópia das batidas, o cartão tratado e o cálculo do mês pela
-- API de integração externa da Secullum (OAuth2 "password", client_id 3), com um usuário que a loja cria só para isso.
--
-- secullum_ligacao — uma linha por empresa: o usuário (e-mail; só o presidente vê) e a credencial CIFRADA pela chave de
--   segredos da nuvem (`cifra-segredo`, presa à empresa), o token cifrado, os bancos que o usuário vê e o escolhido, as
--   empresas da Secullum (CNPJ, nome, REP-C/A/P), o cursor das batidas (o Id da FonteDados), os Ids (só os números) dos
--   funcionários das empresas NÃO ligadas (a batida deles é pulada sem guardar ninguém de fora), a marca de reler a lista das
--   pessoas (a batida de alguém que entrou na Secullum depois da última lista segura o cursor até a lista nova), as recusas da senha (3 = a
--   leitura suspensa, PS-6), a vez da leitura (V151) e o erro técnico (só o console, PS-10). Desligar apaga a credencial e o
--   token na hora; os dados lidos ficam para consulta.
-- secullum_loja — cada loja com a empresa da Secullum (pelo CNPJ), se usa o ponto oficial e o TIPO DO RELÓGIO que o presidente
--   informou (rep_c_1510 | rep_c_671 | rep_p | rep_a): a admissão pede o PIS só no REP-C da 1510 (o AFD da 1510 grava o PIS).
-- secullum_pessoa — os funcionários das empresas ligadas: o nome, o CPF (11 dígitos, nunca sai inteiro — PS-9), se tem PIS (o
--   PIS em si não é guardado), a admissão e a demissão. Quem some da lista completa sai.
-- secullum_marcacao — a cópia das batidas brutas (FonteDados): só presença e alertas (PS-12). Uma linha por Id da Secullum: a
--   página relida nunca vira batida em dobro.
-- secullum_cartao — o cartão TRATADO do dia (Batidas: Entrada1–Saida5, com o ajuste que o gerente fez na Secullum): a base das
--   horas e do pagamento (PS-12). secullum_cartao_lido — o dia de cada empresa que a leitura cobriu ("não li" ≠ "sem batida").
-- secullum_leitura — cada leitura (ok ou não), para a loja ver a hora da última e o console contar as falhas.
-- secullum_calculo — o cálculo do mês de cada pessoa (Calcular: as colunas, as linhas do dia e os totais, como a Secullum devolve).
-- secullum_calculo_fila — o que falta calcular (a noite, o fechamento do dia 1º, o cartão que mudou): pendência durável (V147).
-- secullum_chamada — as chamadas ao Calcular da última hora de cada banco: o teto de 100 por hora (manual da Secullum) é
--   reservado ANTES da chamada, sob a trava do banco (V98).
--
-- PARTE 2 (PS-4 e PS-5, aprovadas pelo dono em 19/12/2026 com o protótipo; plano § 15):
-- secullum_loja_periodo — cada período em que uma loja teve o ponto oficial ligado (de quando ligou a quando saiu; aberto =
--   ligada agora): a nuvem recusa a marcação do terminal do Regem que chega pelo sincronismo feita DENTRO de um período (a hora
--   do aparelho corrigida pela hora do servidor). Um período aberto por loja (índice único).
-- ponto_marcacao_recusada — a marcação do terminal do Regem feita sem internet DEPOIS da ligação, recusada quando chegou à
--   nuvem: guardada inteira (sem a foto) com o motivo, nunca some calada (V37, V147). O id é o da marcação na loja: o reenvio
--   não duplica, e a conferência do envio por id a conta como entregue. A marca "ponto oficial nesta loja" que DESCE para o
--   servidor da loja não está aqui: é a linha `modulo = 'ponto_oficial'` de `modulo_ativacao` (já desce; a 588 é só da nuvem).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo; as tabelas entram em SO_NUVEM no `sync-daemon`. Idempotente; nada que apague
-- objeto (LIC-171).
set local lock_timeout = '5s';

create table if not exists secullum_ligacao (
  tenant_id              uuid primary key references empresa(id) on delete cascade,
  estado                 text not null default 'configurando',
  usuario                text,
  credencial_cifrada     text,
  token_cifrado          text,
  token_vence_em         timestamptz,
  bancos                 jsonb not null default '[]'::jsonb,
  banco_id               bigint,
  banco_nome             text,
  empresas               jsonb not null default '[]'::jsonb,
  empresas_lidas_em      timestamptz,
  funcionarios_lidos_em  timestamptz,
  funcionarios_de_fora   jsonb not null default '[]'::jsonb,
  funcionarios_reler     boolean not null default false,
  cursor_fonte           bigint not null default 0,
  fonte_lida_em          timestamptz,
  cartoes_lidos_em       timestamptz,
  recusas                int not null default 0,
  proxima_tentativa_em   timestamptz,
  proxima_leitura_em     timestamptz,
  vez_por                text,
  vez_ate                timestamptz,
  ultima_noite           date,
  erro_tipo              text,
  erro_tecnico           text,
  erro_em                timestamptz,
  ciente_em              timestamptz,
  ciente_por             uuid,
  ligado_em              timestamptz,
  ligado_por             uuid,
  desligado_em           timestamptz,
  desligado_por          uuid,
  created_at             timestamptz not null default clock_timestamp(),
  updated_at             timestamptz not null default clock_timestamp(),
  constraint ck_secullum_ligacao_estado check (estado in ('configurando', 'ligado', 'precisa_religar', 'desligado')),
  constraint ck_secullum_ligacao_recusas check (recusas between 0 and 3),
  constraint ck_secullum_ligacao_desligado check (estado <> 'desligado' or (credencial_cifrada is null and token_cifrado is null)),
  constraint ck_secullum_ligacao_credencial check (estado = 'desligado' or credencial_cifrada is not null),
  constraint ck_secullum_ligacao_banco check (estado not in ('ligado', 'precisa_religar') or banco_id is not null),
  constraint ck_secullum_ligacao_cursor check (cursor_fonte >= 0)
);
-- Parte 2 (o aviso "a senha da Secullum mudou" do Mister): quando começou o episódio da senha recusada (a 1ª recusa depois de
-- "Ligado"); volta a nulo quando a ligação volta a "Ligado" (religar, ou a Secullum aceitar de novo) e no ligar e no desligar.
-- O aviso abre uma vez por episódio (a chave leva este instante). `add column` para o banco que já tem a tabela (idempotente).
alter table secullum_ligacao add column if not exists senha_recusada_desde timestamptz;
-- Parte 4 (as lacunas da PR, protótipo aba "Console da DMS"): a PAUSA da leitura pela DMS — "Pausar a leitura" com o motivo
-- (obrigatório, fica também na auditoria da distribuição) e "Retomar a leitura". Pausada, a rotina não lê nada e não apaga
-- nada; a loja segue vendo o último ponto lido, com a hora dele. `pausada_por` = o id do usuário do console (texto).
alter table secullum_ligacao add column if not exists pausada_em timestamptz;
alter table secullum_ligacao add column if not exists pausada_por text;
alter table secullum_ligacao add column if not exists pausa_motivo text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'ck_secullum_ligacao_pausa' and conrelid = to_regclass('secullum_ligacao')) then
    alter table secullum_ligacao add constraint ck_secullum_ligacao_pausa
      check ((pausada_em is null and pausa_motivo is null) or (pausada_em is not null and char_length(pausa_motivo) between 1 and 300));
  end if;
end $$;
-- A rotina: só as ligações com a próxima leitura vencida.
create index if not exists ix_secullum_ligacao_proxima on secullum_ligacao (proxima_leitura_em)
  where estado in ('ligado', 'precisa_religar');
create or replace trigger trg_bump_updated_at before update on secullum_ligacao
  for each row execute function bump_updated_at();
alter table secullum_ligacao enable row level security;
comment on table secullum_ligacao is 'Ponto oficial (mig 588): a ligação da empresa com a Secullum — a credencial CIFRADA (nunca volta), o banco, o cursor e as recusas — só nuvem';

create table if not exists secullum_loja (
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  usa_ponto_oficial  boolean not null default false,
  empresa_documento  text,
  empresa_nome       text,
  cnpj_da_loja       text,
  cnpj_origem        text,
  tipo_relogio       text,
  ligada_em          timestamptz,
  ligada_por         uuid,
  created_at         timestamptz not null default clock_timestamp(),
  updated_at         timestamptz not null default clock_timestamp(),
  primary key (tenant_id, unidade_id),
  constraint ck_secullum_loja_relogio check (tipo_relogio is null or tipo_relogio in ('rep_c_1510', 'rep_c_671', 'rep_p', 'rep_a')),
  constraint ck_secullum_loja_uso check (not usa_ponto_oficial or (empresa_documento is not null and tipo_relogio is not null)),
  constraint ck_secullum_loja_origem check (cnpj_origem is null or cnpj_origem in ('esocial', 'fiscal_loja', 'fiscal_empresa', 'empresa')),
  constraint ck_secullum_loja_documento check (empresa_documento is null or empresa_documento ~ '^[0-9A-Z]{11,14}$')
);
create or replace trigger trg_bump_updated_at before update on secullum_loja
  for each row execute function bump_updated_at();
alter table secullum_loja enable row level security;
comment on table secullum_loja is 'Ponto oficial (mig 588): cada loja com a empresa da Secullum (pelo CNPJ) e o tipo do relógio informado pelo presidente — só nuvem';

create table if not exists secullum_pessoa (
  tenant_id          uuid not null references empresa(id) on delete cascade,
  banco_id           bigint not null,
  funcionario_id     bigint not null,
  nome               text not null,
  cpf                text,
  tem_pis            boolean not null default false,
  empresa_documento  text,
  admissao           date,
  demissao           date,
  visto_em           timestamptz not null default clock_timestamp(),
  primary key (tenant_id, banco_id, funcionario_id),
  constraint ck_secullum_pessoa_cpf check (cpf is null or cpf ~ '^[0-9]{11}$'),
  constraint ck_secullum_pessoa_nome check (char_length(nome) between 1 and 150)
);
create index if not exists ix_secullum_pessoa_cpf on secullum_pessoa (tenant_id, cpf) where cpf is not null;
-- Parte 4: quando o CPF desta pessoa da Secullum casou com um colaborador do Regem (a gaveta da pessoa: "Pelo CPF, em …"); a
-- leitura das pessoas marca na primeira vez que vê o casamento e limpa quando ele some. Nulo = não casou.
alter table secullum_pessoa add column if not exists casado_em timestamptz;
alter table secullum_pessoa enable row level security;
comment on table secullum_pessoa is 'Ponto oficial (mig 588): os funcionários das empresas ligadas na Secullum — o CPF nunca sai inteiro, o PIS não é guardado — só nuvem';

create table if not exists secullum_marcacao (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  banco_id        bigint not null,
  fonte_id        bigint not null,
  funcionario_id  bigint,
  cpf             text,
  equipamento_id  bigint,
  data            date not null,
  hora            text not null,
  tipo            smallint not null,
  origem          smallint,
  lida_em         timestamptz not null default clock_timestamp(),
  mudou_em        timestamptz not null default clock_timestamp(),
  primary key (tenant_id, banco_id, fonte_id),
  constraint ck_secullum_marcacao_hora check (hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint ck_secullum_marcacao_cpf check (cpf is null or cpf ~ '^[0-9]{11}$')
);
create index if not exists ix_secullum_marcacao_dia on secullum_marcacao (tenant_id, data, funcionario_id);
alter table secullum_marcacao enable row level security;
comment on table secullum_marcacao is 'Ponto oficial (mig 588): a cópia das batidas brutas da Secullum (FonteDados), uma por Id — só presença e alertas — só nuvem';

create table if not exists secullum_cartao (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  banco_id        bigint not null,
  funcionario_id  bigint not null,
  data            date not null,
  horas           jsonb not null default '[]'::jsonb,
  outros          jsonb not null default '[]'::jsonb,
  lido_em         timestamptz not null default clock_timestamp(),
  mudou_em        timestamptz not null default clock_timestamp(),
  primary key (tenant_id, banco_id, funcionario_id, data)
);
alter table secullum_cartao enable row level security;
comment on table secullum_cartao is 'Ponto oficial (mig 588): o cartão TRATADO do dia (Entrada1–Saida5 com o ajuste do gerente na Secullum) — a base das horas — só nuvem';

create table if not exists secullum_cartao_lido (
  tenant_id          uuid not null references empresa(id) on delete cascade,
  banco_id           bigint not null,
  empresa_documento  text not null,
  data               date not null,
  lido_em            timestamptz not null default clock_timestamp(),
  primary key (tenant_id, banco_id, empresa_documento, data)
);
alter table secullum_cartao_lido enable row level security;
comment on table secullum_cartao_lido is 'Ponto oficial (mig 588): os dias de cada empresa que a leitura dos cartões cobriu ("não li" ≠ "sem batida") — só nuvem';

create table if not exists secullum_leitura (
  id          bigserial primary key,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  tipo        text not null,
  ok          boolean not null,
  registros   int not null default 0,
  de          date,
  ate         date,
  cursor_de   bigint,
  cursor_ate  bigint,
  erro_tipo   text,
  erro        text,
  em          timestamptz not null default clock_timestamp(),
  constraint ck_secullum_leitura_tipo check (tipo in ('entrar', 'empresas', 'funcionarios', 'fonte', 'cartoes', 'calculo')),
  constraint ck_secullum_leitura_erro check (erro is null or char_length(erro) <= 300)
);
create index if not exists ix_secullum_leitura_empresa on secullum_leitura (tenant_id, tipo, em desc);
alter table secullum_leitura enable row level security;
comment on table secullum_leitura is 'Ponto oficial (mig 588): cada leitura da Secullum, ok ou não (a hora da última para a loja, as falhas para o console) — só nuvem';

create table if not exists secullum_calculo (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  banco_id        bigint not null,
  funcionario_id  bigint not null,
  competencia     date not null,
  ate             date not null,
  colunas         jsonb not null default '[]'::jsonb,
  linhas          jsonb not null default '[]'::jsonb,
  totais          jsonb not null default '[]'::jsonb,
  calculado_em    timestamptz not null default clock_timestamp(),
  primary key (tenant_id, banco_id, funcionario_id, competencia),
  constraint ck_secullum_calculo_competencia check (extract(day from competencia) = 1 and ate >= competencia)
);
alter table secullum_calculo enable row level security;
comment on table secullum_calculo is 'Ponto oficial (mig 588): o cálculo do mês de cada pessoa como a Secullum devolve (Calcular) — só nuvem';

create table if not exists secullum_calculo_fila (
  id                    bigserial primary key,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  banco_id              bigint not null,
  funcionario_id        bigint not null,
  competencia           date not null,
  motivo                text not null,
  situacao              text not null default 'pendente',
  tentativas            int not null default 0,
  proxima_tentativa_em  timestamptz not null default clock_timestamp(),
  ultimo_erro           text,
  criado_em             timestamptz not null default clock_timestamp(),
  feito_em              timestamptz,
  constraint ck_secullum_calculo_fila_motivo check (motivo in ('noite', 'fechamento', 'cartao')),
  constraint ck_secullum_calculo_fila_situacao check (situacao in ('pendente', 'feito', 'desistiu')),
  constraint ck_secullum_calculo_fila_competencia check (extract(day from competencia) = 1),
  constraint ck_secullum_calculo_fila_erro check (ultimo_erro is null or char_length(ultimo_erro) <= 300)
);
-- Uma pendência só por pessoa e mês: pedir de novo não duplica (on conflict do nothing).
create unique index if not exists uq_secullum_calculo_fila_pendente on secullum_calculo_fila (tenant_id, banco_id, funcionario_id, competencia)
  where situacao = 'pendente';
-- A rotina: a próxima pendência vencida de cada banco, sem varrer as feitas.
create index if not exists ix_secullum_calculo_fila_vez on secullum_calculo_fila (tenant_id, banco_id, proxima_tentativa_em)
  where situacao = 'pendente';
alter table secullum_calculo_fila enable row level security;
comment on table secullum_calculo_fila is 'Ponto oficial (mig 588): o que falta calcular na Secullum (a noite, o fechamento, o cartão que mudou) — pendência durável — só nuvem';

create table if not exists secullum_chamada (
  id         bigserial primary key,
  banco_id   bigint not null,
  rota       text not null,
  tenant_id  uuid not null references empresa(id) on delete cascade,
  em         timestamptz not null default clock_timestamp()
);
-- O teto por hora conta as chamadas do banco na última hora pela rota (o índice começa pelo banco e pela rota).
create index if not exists ix_secullum_chamada_banco on secullum_chamada (banco_id, rota, em desc);
alter table secullum_chamada enable row level security;
comment on table secullum_chamada is 'Ponto oficial (mig 588): as chamadas ao Calcular da última hora de cada banco (o teto de 100 por hora, reservado antes) — só nuvem';

-- ── Parte 2 (PS-4 e PS-5) ──
create table if not exists secullum_loja_periodo (
  id                       bigserial primary key,
  tenant_id                uuid not null references empresa(id) on delete cascade,
  unidade_id               uuid not null references unidade(id) on delete cascade,
  de                       timestamptz not null,
  ate                      timestamptz,
  aberto_por               uuid,
  fechado_por              uuid,
  -- PS-5: a escolha do presidente quando a loja saiu (true = o terminal do Regem volta a marcar; false = continua sem marcar).
  terminal_volta_a_marcar  boolean,
  criado_em                timestamptz not null default clock_timestamp(),
  constraint ck_secullum_loja_periodo_ate check (ate is null or ate >= de)
);
-- Um período aberto por loja: ligar de novo uma loja já ligada não abre outro.
create unique index if not exists uq_secullum_loja_periodo_aberto on secullum_loja_periodo (tenant_id, unidade_id) where ate is null;
-- O envio confere os períodos das lojas do lote (a empresa e a loja na frente).
create index if not exists ix_secullum_loja_periodo_loja on secullum_loja_periodo (tenant_id, unidade_id, de);
alter table secullum_loja_periodo enable row level security;
comment on table secullum_loja_periodo is 'Ponto oficial (mig 588, parte 2): os períodos em que cada loja teve o ponto oficial ligado (aberto = ligada agora) — a régua da marcação recusada no envio — só nuvem';

create table if not exists ponto_marcacao_recusada (
  id                    uuid primary key,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid,
  colaborador_id        uuid,
  equipamento_id        uuid,
  nsr                   bigint,
  tipo                  text not null,
  marcado_em            timestamptz not null,
  marcado_em_corrigido  timestamptz not null,
  desvio_ms             int not null default 0,
  origem                text,
  registrado_por_id     uuid,
  hash                  text,
  motivo                text not null default 'ponto_na_secullum',
  periodo_de            timestamptz,
  recusada_em           timestamptz not null default clock_timestamp(),
  constraint ck_ponto_marcacao_recusada_motivo check (motivo in ('ponto_na_secullum')),
  constraint ck_ponto_marcacao_recusada_tipo check (char_length(tipo) between 1 and 30)
);
-- A pessoa (o "Meu ponto" e o terminal) e a loja (Gerenciamento de ponto), das mais novas para as mais velhas.
create index if not exists ix_ponto_marcacao_recusada_pessoa on ponto_marcacao_recusada (tenant_id, colaborador_id, marcado_em desc);
create index if not exists ix_ponto_marcacao_recusada_loja on ponto_marcacao_recusada (tenant_id, unidade_id, marcado_em desc);
alter table ponto_marcacao_recusada enable row level security;
comment on table ponto_marcacao_recusada is 'Ponto oficial (mig 588, parte 2): a marcação do terminal do Regem feita sem internet depois da ligação, recusada quando chegou (PONTO_NA_SECULLUM) — nunca some calada — só nuvem';

-- ===== Conferência (no mesmo Run): sem erro, e as linhas do fim com ok = true =====
do $$
begin
  if (select count(*) from unnest(array['secullum_ligacao', 'secullum_loja', 'secullum_pessoa', 'secullum_marcacao', 'secullum_cartao',
        'secullum_cartao_lido', 'secullum_leitura', 'secullum_calculo', 'secullum_calculo_fila', 'secullum_chamada',
        'secullum_loja_periodo', 'ponto_marcacao_recusada']) as t(nome)
        where to_regclass(t.nome) is not null) <> 12 then
    raise exception 'mig 588: falta tabela nova';
  end if;
  if (select count(*) from pg_class where oid in (to_regclass('secullum_ligacao'), to_regclass('secullum_loja'), to_regclass('secullum_pessoa'),
        to_regclass('secullum_marcacao'), to_regclass('secullum_cartao'), to_regclass('secullum_cartao_lido'), to_regclass('secullum_leitura'),
        to_regclass('secullum_calculo'), to_regclass('secullum_calculo_fila'), to_regclass('secullum_chamada'),
        to_regclass('secullum_loja_periodo'), to_regclass('ponto_marcacao_recusada')) and relrowsecurity) <> 12 then
    raise exception 'mig 588: a RLS de uma tabela nova não está ligada';
  end if;
  if (select count(*) from pg_constraint where conrelid = to_regclass('secullum_ligacao') and contype = 'c') <> 7 then
    raise exception 'mig 588: faltam as regras de secullum_ligacao';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('uq_secullum_calculo_fila_pendente', 'ix_secullum_calculo_fila_vez', 'ix_secullum_chamada_banco',
                          'ix_secullum_marcacao_dia', 'ix_secullum_pessoa_cpf', 'ix_secullum_ligacao_proxima', 'ix_secullum_leitura_empresa',
                          'uq_secullum_loja_periodo_aberto', 'ix_secullum_loja_periodo_loja', 'ix_ponto_marcacao_recusada_pessoa',
                          'ix_ponto_marcacao_recusada_loja')) <> 11 then
    raise exception 'mig 588: faltam os índices do ponto oficial';
  end if;
end $$;

select 'doze tabelas do ponto oficial com RLS' as objeto,
       (select count(*) from pg_class where oid in (to_regclass('secullum_ligacao'), to_regclass('secullum_loja'), to_regclass('secullum_pessoa'),
         to_regclass('secullum_marcacao'), to_regclass('secullum_cartao'), to_regclass('secullum_cartao_lido'), to_regclass('secullum_leitura'),
         to_regclass('secullum_calculo'), to_regclass('secullum_calculo_fila'), to_regclass('secullum_chamada'),
         to_regclass('secullum_loja_periodo'), to_regclass('ponto_marcacao_recusada')) and relrowsecurity) = 12 as ok
union all
select 'regras de secullum_ligacao (7)',
       (select count(*) from pg_constraint where conrelid = to_regclass('secullum_ligacao') and contype = 'c') = 7
union all
select 'uma pendência de cálculo por pessoa e mês',
       (select count(*) from pg_indexes where schemaname = current_schema() and indexname = 'uq_secullum_calculo_fila_pendente') = 1
union all
select 'um período aberto por loja (parte 2)',
       (select count(*) from pg_indexes where schemaname = current_schema() and indexname = 'uq_secullum_loja_periodo_aberto') = 1
union all
select 'a ligação nasce configurando, com o cursor no zero',
       (select column_default from information_schema.columns where table_schema = current_schema()
         and table_name = 'secullum_ligacao' and column_name = 'estado') = '''configurando''::text';
