-- @cloud-only
-- 591 — A CONTA DO DIA E O RECIBO DO INTERMITENTE (frente 3, fase 8 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Conta do dia", aprovado pelo dono em 18/12/2026 com as recomendadas).
-- Tudo só na nuvem, depois da 590 (as chaves para `convocacao`).
--
-- conta_do_dia — UMA CONTA POR CONVOCAÇÃO aceita (`tipo = 'turno'`) ou desmarcada sem justo motivo (`tipo = 'multa'`). A conta do
--   turno nasce quando o turno acaba e sai das marcações do ponto do dia, de uma fonte só (o ponto do Regem ou a Secullum):
--   esperando_ponto | marcacao_faltando | para_conferir | conferida | paga | recibo_confirmado. Guarda os minutos de relógio, as
--   cinco parcelas do art. 452-A §6º da CLT em centavos, e o sha256 das entradas (`versao`): a tela confere e paga a versão que
--   viu. O INSS pelo acumulado do mês (CI-3) fica congelado no lançamento do pagamento. Sem marcação não há conta: falta de
--   batida nunca vira zero hora nem falta.
--
-- conta_do_dia_lancamento — O PAGAMENTO LANÇADO (só acrescenta): quando a loja pagou, o comprovante e o recibo em PDF, os dois
--   cifrados, e o envio do recibo pelo WhatsApp. Lançamento errado se corrige com outro (`tipo = 'correcao'`); o gatilho recusa
--   apagar e mudar o que já foi lançado. `chave` = a idempotência do botão "Lançar e mandar o recibo" (V149). Nunca a chave Pix
--   inteira: só a máscara.
--
-- conta_do_dia_evento — o HISTÓRICO da conta, em ordem de tempo (`clock_timestamp()`, V9).
--
-- vale_transporte_do_turno — o vale-transporte marcado como creditado no cartão de transporte antes do turno (CI-5); nunca no Pix.
--
-- convocacao (mig 590) ganha o índice das aceitas: é o que a rotina da conta procura a cada 5 minutos (V166).
--
-- LGPD, art. 7º, II e V (obrigação legal e execução do contrato de trabalho). Quem lê: o presidente e o gerente com a
-- permissão "Admissões"; a pessoa vê a dela pelo link com código. A auditoria nunca leva o CPF, a chave Pix, o telefone nem o
-- texto da dúvida.
--
-- Só nuvem: nada daqui desce à loja (`sync-daemon`: SO_NUVEM). ⚠️ Aplicar na NUVEM ANTES do merge, DEPOIS da 589 e da 590.
-- Idempotente (V9): `create … if not exists` e os gatilhos por `create or replace trigger` (LIC-171) — nada que apague objeto.
set local lock_timeout = '5s';

-- ── conta_do_dia ─────────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists conta_do_dia (
  id                          uuid primary key default gen_random_uuid(),
  tenant_id                   uuid not null references empresa(id) on delete cascade,
  unidade_id                  uuid not null references unidade(id) on delete cascade,
  convocacao_id               uuid not null references convocacao(id) on delete cascade,
  colaborador_id              uuid not null references colaborador(id) on delete cascade,
  tipo                        text not null,
  data                        date not null,
  situacao                    text not null,
  motivo_espera               text,
  fonte                       text,
  marcacoes                   jsonb not null default '[]'::jsonb,
  falta                       jsonb,
  avisos                      jsonb not null default '[]'::jsonb,
  min_dia                     integer,
  min_noite                   integer,
  min_extra_dia               integer,
  min_extra_noite             integer,
  noturnas_secullum           integer,
  hora_dia_centavos           integer,
  hora_noite_centavos         integer,
  horas_centavos              integer,
  adicional_centavos          integer,
  extra_centavos              integer,
  dsr_centavos                integer,
  ferias_centavos             integer,
  terco_centavos              integer,
  decimo_centavos             integer,
  multa_centavos              integer,
  bruto_centavos              integer,
  fgts_centavos               integer,
  versao                      text,
  calculada_em                timestamptz,
  proxima_leitura_em          timestamptz,
  conferida_em                timestamptz,
  conferida_por               uuid,
  conferida_por_nome          text,
  conferida_versao            text,
  competencia_inss            date,
  tabela_inss                 text,
  bruto_mes_centavos          integer,
  inss_mes_centavos           integer,
  inss_retido_antes_centavos  integer,
  inss_centavos               integer,
  liquido_centavos            integer,
  ir_a_confirmar              boolean,
  paga_em                     timestamptz,
  recibo_confirmado_em        timestamptz,
  duvida_aberta_em            timestamptz,
  mudou_depois_de_paga_em     timestamptz,
  bruto_refeito_centavos      integer,
  pagar_ate                   date,
  criado_em                   timestamptz not null default clock_timestamp(),
  updated_at                  timestamptz not null default now(),
  constraint ck_conta_do_dia_tipo check (tipo in ('turno', 'multa')),
  constraint ck_conta_do_dia_situacao check (situacao in ('esperando_ponto', 'marcacao_faltando', 'para_conferir', 'conferida',
                                                          'paga', 'recibo_confirmado')),
  constraint ck_conta_do_dia_motivo_espera check (motivo_espera is null
    or motivo_espera in ('turno_por_vir', 'nao_lido', 'fora_da_secullum', 'servidor_sem_contato', 'ponto_desligado',
                         'sem_valor_da_hora')),
  constraint ck_conta_do_dia_fonte check (fonte is null or fonte in ('regem', 'secullum')),
  constraint ck_conta_do_dia_valores check (
    coalesce(least(min_dia, min_noite, min_extra_dia, min_extra_noite), 0) >= 0
    and coalesce(least(hora_dia_centavos, hora_noite_centavos, horas_centavos, adicional_centavos, extra_centavos, dsr_centavos,
                       ferias_centavos, terco_centavos, decimo_centavos, multa_centavos, bruto_centavos, fgts_centavos,
                       bruto_mes_centavos, inss_mes_centavos, inss_retido_antes_centavos, inss_centavos, liquido_centavos,
                       bruto_refeito_centavos), 0) >= 0),
  constraint ck_conta_do_dia_json check (jsonb_typeof(marcacoes) = 'array' and jsonb_typeof(avisos) = 'array'
                                         and (falta is null or jsonb_typeof(falta) = 'object')),
  constraint ck_conta_do_dia_conferida check (situacao not in ('conferida', 'paga', 'recibo_confirmado') or conferida_em is not null),
  constraint ck_conta_do_dia_paga check (situacao not in ('paga', 'recibo_confirmado')
    or (liquido_centavos is not null and inss_centavos is not null and competencia_inss is not null and paga_em is not null)),
  constraint ck_conta_do_dia_multa check (tipo <> 'multa' or (multa_centavos is not null and multa_centavos > 0 and pagar_ate is not null))
);
-- Uma conta por convocação, turno ou multa (a 2ª devolve a que já existe — V24).
create unique index if not exists uq_conta_do_dia_convocacao on conta_do_dia (convocacao_id);
-- Pessoas › Contratação › Contas do dia (a lista por loja e período).
create index if not exists ix_conta_do_dia_lista on conta_do_dia (tenant_id, unidade_id, data, id);
-- O INSS do mês da pessoa: o que já foi pago na competência.
create index if not exists ix_conta_do_dia_mes on conta_do_dia (tenant_id, colaborador_id, competencia_inss)
  where situacao in ('paga', 'recibo_confirmado');
-- A vez da rotina que relê o ponto.
create index if not exists ix_conta_do_dia_rotina on conta_do_dia (proxima_leitura_em) where proxima_leitura_em is not null;
create or replace trigger trg_bump_updated_at before update on conta_do_dia
  for each row execute function bump_updated_at();
alter table conta_do_dia enable row level security;
comment on table conta_do_dia is
  'Contratação (mig 591): a conta de cada turno trabalhado do intermitente, pelas marcações do ponto, ou a multa do desmarcar (CLT, art. 452-A) — só nuvem';
comment on column conta_do_dia.versao is
  'O sha256 das entradas do bruto (a fonte, as marcações, o horário e o valor da hora): a tela confere e paga a versão que viu';

-- ── conta_do_dia_lancamento ──────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists conta_do_dia_lancamento (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  conta_id              uuid not null references conta_do_dia(id) on delete cascade,
  tipo                  text not null,
  chave                 uuid not null,
  corrige_id            uuid references conta_do_dia_lancamento(id),
  valor_centavos        integer not null,
  pago_em               timestamptz not null,
  forma                 text not null default 'pix_app_do_banco',
  chave_pix_mascarada   text not null,
  comprovante_mime      text not null,
  comprovante_bytes     integer not null,
  comprovante_sha256    text not null,
  comprovante_cifrado   text not null,
  motivo                text,
  recibo_arquivo        text not null,
  recibo_bytes          integer not null,
  recibo_sha256         text not null,
  recibo_cifrado        text not null,
  recibo_envio          text not null default 'reservado',
  recibo_reservado_em   timestamptz,
  recibo_wamid          text,
  recibo_enviado_em     timestamptz,
  lancado_em            timestamptz not null default clock_timestamp(),
  lancado_por           uuid,
  lancado_por_nome      text,
  updated_at            timestamptz not null default now(),
  constraint ck_conta_lancamento_tipo check (tipo in ('pagamento', 'correcao')),
  constraint ck_conta_lancamento_valor check (valor_centavos > 0),
  constraint ck_conta_lancamento_forma check (forma in ('pix_app_do_banco')),
  constraint ck_conta_lancamento_comprovante check (comprovante_mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')
    and comprovante_bytes between 1 and 5242880 and comprovante_sha256 ~ '^[0-9a-f]{64}$' and comprovante_cifrado like 'v1:%'),
  constraint ck_conta_lancamento_recibo check (recibo_bytes > 0 and recibo_sha256 ~ '^[0-9a-f]{64}$' and recibo_cifrado like 'v1:%'
    and char_length(recibo_arquivo) between 1 and 120),
  constraint ck_conta_lancamento_motivo check (motivo is null or char_length(motivo) between 3 and 300),
  constraint ck_conta_lancamento_envio check (recibo_envio in ('reservado', 'enviado', 'fora_da_janela', 'equipe_na_conversa',
                                                               'sem_telefone', 'sem_modelo', 'falhou')),
  constraint ck_conta_lancamento_correcao check (
    (tipo = 'pagamento' and corrige_id is null and motivo is null)
    or (tipo = 'correcao' and corrige_id is not null and motivo is not null))
);
-- A tentativa do botão (V149): a mesma chave devolve o que a 1ª gravou.
create unique index if not exists uq_conta_lancamento_chave on conta_do_dia_lancamento (tenant_id, chave);
-- Um pagamento por conta (as correções são outras linhas).
create unique index if not exists uq_conta_lancamento_pagamento on conta_do_dia_lancamento (conta_id) where tipo = 'pagamento';
-- "O lançamento que vale" = o mais novo da conta.
create index if not exists ix_conta_lancamento_conta on conta_do_dia_lancamento (conta_id, lancado_em, id);
-- O status da Meta (o webhook) acha o recibo pelo id da mensagem.
create index if not exists ix_conta_lancamento_wamid on conta_do_dia_lancamento (recibo_wamid) where recibo_wamid is not null;
create or replace trigger trg_bump_updated_at before update on conta_do_dia_lancamento
  for each row execute function bump_updated_at();

-- O lançamento é prova de pagamento: não se apaga nem se muda — corrige-se com outro. Só o envio do recibo muda. A exclusão
-- da empresa (ou da conta) em cascata passa: ela vem de dentro do gatilho da chave estrangeira (profundidade 2 ou mais).
create or replace function conta_do_dia_lancamento_imutavel() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if pg_trigger_depth() < 2 then
      raise exception 'O lançamento do pagamento não se apaga: corrija com outro lançamento.' using errcode = 'restrict_violation';
    end if;
    return old;
  end if;
  if (new.tenant_id, new.conta_id, new.tipo, new.chave, new.corrige_id, new.valor_centavos, new.pago_em, new.forma,
      new.chave_pix_mascarada, new.comprovante_mime, new.comprovante_bytes, new.comprovante_sha256, new.comprovante_cifrado,
      new.motivo, new.recibo_arquivo, new.recibo_bytes, new.recibo_sha256, new.recibo_cifrado, new.lancado_em, new.lancado_por,
      new.lancado_por_nome)
     is distinct from
     (old.tenant_id, old.conta_id, old.tipo, old.chave, old.corrige_id, old.valor_centavos, old.pago_em, old.forma,
      old.chave_pix_mascarada, old.comprovante_mime, old.comprovante_bytes, old.comprovante_sha256, old.comprovante_cifrado,
      old.motivo, old.recibo_arquivo, old.recibo_bytes, old.recibo_sha256, old.recibo_cifrado, old.lancado_em, old.lancado_por,
      old.lancado_por_nome) then
    raise exception 'O lançamento do pagamento não muda: corrija com outro lançamento.' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create or replace trigger trg_conta_lancamento_imutavel before update or delete on conta_do_dia_lancamento
  for each row execute function conta_do_dia_lancamento_imutavel();
alter table conta_do_dia_lancamento enable row level security;
comment on table conta_do_dia_lancamento is
  'Contratação (mig 591): o pagamento lançado da conta do dia, com o comprovante e o recibo cifrados; só acrescenta (a correção é outra linha) — só nuvem';

-- ── conta_do_dia_evento ──────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists conta_do_dia_evento (
  id         uuid primary key default gen_random_uuid(),
  tenant_id  uuid not null references empresa(id) on delete cascade,
  conta_id   uuid not null references conta_do_dia(id) on delete cascade,
  tipo       text not null,
  quem       uuid,
  quem_nome  text,
  detalhe    text,
  criado_em  timestamptz not null default clock_timestamp(),
  constraint ck_conta_do_dia_evento_tipo check (tipo in ('calculada', 'refeita', 'conferida', 'pagamento', 'recibo_mandado',
                                                         'recibo_nao_saiu', 'recibo_confirmado', 'duvida', 'duvida_respondida',
                                                         'correcao', 'mudou_depois_de_paga', 'multa_registrada',
                                                         'ir_a_confirmar')),
  constraint ck_conta_do_dia_evento_detalhe check (detalhe is null or char_length(detalhe) <= 500)
);
create index if not exists ix_conta_do_dia_evento on conta_do_dia_evento (conta_id, criado_em, id);
alter table conta_do_dia_evento enable row level security;
comment on table conta_do_dia_evento is 'Contratação (mig 591): o histórico da conta do dia, em ordem de tempo — só nuvem';

-- ── vale_transporte_do_turno ─────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists vale_transporte_do_turno (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  convocacao_id       uuid not null references convocacao(id) on delete cascade,
  colaborador_id      uuid not null references colaborador(id) on delete cascade,
  valor_centavos      integer not null,
  descricao           text,
  estimado            boolean not null,
  creditado_em        timestamptz not null default clock_timestamp(),
  creditado_por       uuid,
  creditado_por_nome  text,
  constraint ck_vale_transporte_valor check (valor_centavos > 0 and valor_centavos <= 20000),
  constraint ck_vale_transporte_descricao check (descricao is null or char_length(descricao) <= 120)
);
-- Um vale por turno (a 2ª marcação devolve a 1ª).
create unique index if not exists uq_vale_transporte_convocacao on vale_transporte_do_turno (convocacao_id);
alter table vale_transporte_do_turno enable row level security;
comment on table vale_transporte_do_turno is
  'Contratação (mig 591): o vale-transporte do turno marcado como creditado no cartão de transporte (CI-5); nunca no Pix — só nuvem';

-- ── convocacao (mig 590): as aceitas, pelo dia ───────────────────────────────────────────────────────────────────────────
create index if not exists ix_convocacao_aceita on convocacao (data) where situacao = 'aceita';

-- ===== Conferência (no mesmo Run): sem erro, e as linhas do fim com ok = true =====
do $$
begin
  if to_regclass('conta_do_dia') is null or to_regclass('conta_do_dia_lancamento') is null
     or to_regclass('conta_do_dia_evento') is null or to_regclass('vale_transporte_do_turno') is null then
    raise exception 'mig 591: falta tabela nova';
  end if;
  if (select count(*) from pg_class where oid in (to_regclass('conta_do_dia'), to_regclass('conta_do_dia_lancamento'),
        to_regclass('conta_do_dia_evento'), to_regclass('vale_transporte_do_turno')) and relrowsecurity) <> 4 then
    raise exception 'mig 591: a RLS de uma tabela nova não está ligada';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('uq_conta_do_dia_convocacao', 'ix_conta_do_dia_lista', 'ix_conta_do_dia_mes', 'ix_conta_do_dia_rotina',
                          'uq_conta_lancamento_chave', 'uq_conta_lancamento_pagamento', 'ix_conta_lancamento_conta',
                          'ix_conta_lancamento_wamid', 'ix_conta_do_dia_evento', 'uq_vale_transporte_convocacao',
                          'ix_convocacao_aceita')) <> 11 then
    raise exception 'mig 591: faltam os índices';
  end if;
  if (select count(*) from pg_trigger where not tgisinternal
        and ((tgrelid in (to_regclass('conta_do_dia'), to_regclass('conta_do_dia_lancamento')) and tgname = 'trg_bump_updated_at')
          or (tgrelid = to_regclass('conta_do_dia_lancamento') and tgname = 'trg_conta_lancamento_imutavel'))) <> 3 then
    raise exception 'mig 591: faltam os gatilhos';
  end if;
end $$;

select 'tabelas conta_do_dia, conta_do_dia_lancamento, conta_do_dia_evento e vale_transporte_do_turno com RLS' as objeto,
       (select count(*) from pg_class where oid in (to_regclass('conta_do_dia'), to_regclass('conta_do_dia_lancamento'),
         to_regclass('conta_do_dia_evento'), to_regclass('vale_transporte_do_turno')) and relrowsecurity) = 4 as ok
union all
select 'índices novos (11)',
       (select count(*) from pg_indexes where schemaname = current_schema()
         and indexname in ('uq_conta_do_dia_convocacao', 'ix_conta_do_dia_lista', 'ix_conta_do_dia_mes', 'ix_conta_do_dia_rotina',
                           'uq_conta_lancamento_chave', 'uq_conta_lancamento_pagamento', 'ix_conta_lancamento_conta',
                           'ix_conta_lancamento_wamid', 'ix_conta_do_dia_evento', 'uq_vale_transporte_convocacao',
                           'ix_convocacao_aceita')) = 11
union all
select 'gatilhos (o carimbo nas 2 tabelas e o lançamento que não muda)',
       (select count(*) from pg_trigger where not tgisinternal
         and ((tgrelid in (to_regclass('conta_do_dia'), to_regclass('conta_do_dia_lancamento')) and tgname = 'trg_bump_updated_at')
           or (tgrelid = to_regclass('conta_do_dia_lancamento') and tgname = 'trg_conta_lancamento_imutavel'))) = 3
union all
select 'restrições da conta_do_dia (9)',
       (select count(*) from pg_constraint where conrelid = to_regclass('conta_do_dia') and contype = 'c') = 9;
