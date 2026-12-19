-- @cloud-only
-- 583 — A ADMISSÃO PELO LINK SEGURO (frente 2, fase 3 do `docs/plano-contratacao-intermitente.md`; protótipo
-- `mockups/regem-contratacao-intermitente.html`, aba "Admissão", aprovado pelo dono em 18/12/2026 com as recomendadas).
-- O "Contratar" da ficha (Intermitente, CLT 12x36 ou CLT 5x2) cria a pessoa no cadastro e a ADMISSÃO dela; o Regem manda ao
-- WhatsApp o link seguro (`app.dmsregem.com/a/<código>`, 7 dias) por onde chegam os dados do S-2200, o documento com foto, a
-- chave Pix e o pedido do termo de imagem; a loja confere, registra o ASO e segue a lista do que falta (CI-16, CI-18, CI-20).
--
-- colaborador_dados_pessoais (mig 576) ganha os dados do S-2200 que o link pede (os códigos são os do leiaute S-1.3, XSD de
-- 14/12/2026, `tipos.xsd`): nome_civil / nome_social (2 a 70 letras); raca_cor (TS_racaCor: 1 branca, 2 preta, 3 parda,
-- 4 amarela, 5 indígena — o 6 "não informado" o eSocial recusa nas admissões; a página não oferece); grau_instr (TS_grauInstr
-- '01' a '12'); estado_civil (TS_estCivil 1 a 5; opcional); pais_nascimento / pais_nacionalidade (3 dígitos da tabela de
-- países do eSocial; 105 = Brasil); o endereço (end_cep 8 dígitos, end_logradouro, end_numero, end_complemento, end_bairro,
-- end_cidade, end_cod_municipio = os 7 dígitos do IBGE, end_uf); deficiencia (jsonb: física, visual, auditiva, mental,
-- intelectual, reabilitado e a observação — nulo = não informou, `{}` = não tem); dependentes (jsonb, lista de até 99:
-- nome, nascimento, cpf, tipo, irrf, salário-família); e a CHAVE PIX (pix_tipo, a chave CIFRADA pela chave de segredos da
-- distribuição — `common/cifra-segredo.ts` — e o consentimento para receber em conta, CLT art. 464).
-- LGPD, art. 7º, II (obrigação legal do empregador) e art. 11, II, a (a deficiência, dado sensível, para cumprir obrigação
-- legal). Quem lê: só o presidente e o gerente, por rota própria e só na nuvem; a auditoria diz O QUE mudou, nunca o valor.
--
-- admissao — UMA POR CONTRATAÇÃO; só uma em andamento por pessoa (índice único parcial):
--   vinculo        intermitente | clt_12x36 | clt_5x2; funcao_id / funcao_nome (a cópia do nome, para o contrato)
--   hora_dia_centavos / hora_noite_centavos — o valor da hora do intermitente (CI-1; a da noite >= a do dia + 20%, CLT art. 73)
--   salario_mes_centavos / vaga_id — a CLT: o salário do mês e a vaga aberta pela Escala (mig 581)
--   situacao       em_andamento | pronta (a lista toda feita: pode trabalhar) | encerrada
--   link_hash      o sha256 do código do link (o código mesmo nunca fica no banco); link_vence_em (7 dias);
--                  link_enviado_em / link_envio (enviado | fora_da_janela | equipe_na_conversa | sem_telefone | falhou);
--                  link_aberto_em; dados_recebidos_em (a pessoa mandou tudo)
--   documento_conferencia / pix_conferencia  ok | recusado, com quem e quando (a loja confere o rosto e o nome; a chave tem de
--                  ser do CPF da pessoa — conferida à mão no app do banco enquanto o Pix pelo Regem estiver desligado)
--   aso_resultado  apto | inapto, aso_data, quem registrou (o ASO diz só apto ou inapto; nunca diagnóstico — NR-7)
--   vt_quer / vt_meios — o vale-transporte que a pessoa pediu no link (vai na declaração do envelope; Decreto 10.854/2021)
--   termo_imagem_pedido — a pessoa pediu o termo de imagem e voz no link (opcional e à parte, CI-19)
--   matricula      a matrícula do eSocial (a contabilidade informa; 1 a 30 letras); data_inicio — o dia do 1º trabalho
--   menor_18 / vaga_pede_18 — os sinais lidos quando os dados chegam (a trava dos 18 anos da vaga se confere de novo — CI-17)
--   encerrada_*    motivo desistiu | sem_dados | aso_inapto | outro, com o detalhe; expurgo_em = a data em que os documentos
--                  da admissão encerrada saem (90 dias depois) [confirmar com o jurídico]
--
-- admissao_documento — os arquivos da admissão, CIFRADOS (o bucket de mídia é público; aqui não): doc_frente, doc_verso (o
--   RG ou a CNH), aso (a cópia do ASO), contrato_assinado (o papel assinado ou o PDF do provedor) e termo_imagem_assinado.
--   Até 5 MB, o tipo conferido pelos bytes (JPG, PNG, WebP ou PDF), o sha256 do arquivo original. Trocar o arquivo marca o
--   anterior como substituído (fica o histórico); vale o mais novo de cada tipo.
--
-- admissao_evento — o histórico da gaveta ("20/01 09:41 Link seguro mandado ao WhatsApp da Carla"), sem os dígitos do CPF.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro; as tabelas entram em SO_NUVEM no `sync-daemon`. Idempotente;
-- nada que apague objeto (LIC-171).
set local lock_timeout = '5s';

-- ── colaborador_dados_pessoais: os dados do S-2200 e a chave Pix ─────────────────────────────────────────────────────────
alter table colaborador_dados_pessoais
  add column if not exists nome_civil           text,
  add column if not exists nome_social          text,
  add column if not exists raca_cor             smallint,
  add column if not exists grau_instr           text,
  add column if not exists estado_civil         smallint,
  add column if not exists pais_nascimento      text,
  add column if not exists pais_nacionalidade   text,
  add column if not exists end_cep              text,
  add column if not exists end_logradouro       text,
  add column if not exists end_numero           text,
  add column if not exists end_complemento      text,
  add column if not exists end_bairro           text,
  add column if not exists end_cidade           text,
  add column if not exists end_cod_municipio    text,
  add column if not exists end_uf               text,
  add column if not exists deficiencia          jsonb,
  add column if not exists dependentes          jsonb,
  add column if not exists pix_tipo             text,
  add column if not exists pix_chave_cifrada    text,
  add column if not exists pix_consentimento_em timestamptz;

do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_nome_civil check (nome_civil is null or char_length(btrim(nome_civil)) between 2 and 70);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_nome_social check (nome_social is null or char_length(btrim(nome_social)) between 2 and 70);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_raca_cor check (raca_cor is null or raca_cor between 1 and 6);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_grau_instr check (grau_instr is null or grau_instr ~ '^(0[1-9]|1[0-2])$');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_estado_civil check (estado_civil is null or estado_civil between 1 and 5);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_paises check ((pais_nascimento is null or pais_nascimento ~ '^[0-9]{3}$')
    and (pais_nacionalidade is null or pais_nacionalidade ~ '^[0-9]{3}$'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_endereco check (
    (end_cep is null or end_cep ~ '^[0-9]{8}$')
    and (end_cod_municipio is null or end_cod_municipio ~ '^[0-9]{7}$')
    and (end_uf is null or end_uf in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI',
                                      'RJ','RN','RS','RO','RR','SC','SP','SE','TO'))
    and (end_logradouro is null or char_length(end_logradouro) between 1 and 100)
    and (end_numero is null or char_length(end_numero) between 1 and 10)
    and (end_complemento is null or char_length(end_complemento) <= 30)
    and (end_bairro is null or char_length(end_bairro) <= 90)
    and (end_cidade is null or char_length(end_cidade) <= 100));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_deficiencia check (deficiencia is null or jsonb_typeof(deficiencia) = 'object');
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_dependentes check (dependentes is null
    or (jsonb_typeof(dependentes) = 'array' and jsonb_array_length(dependentes) <= 99));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table colaborador_dados_pessoais add constraint ck_cdp_pix check ((pix_tipo is null or pix_tipo in ('celular', 'cpf', 'email', 'aleatoria'))
    and ((pix_tipo is null) = (pix_chave_cifrada is null)));
exception when duplicate_object then null; end $$;

comment on column colaborador_dados_pessoais.raca_cor is 'Raça/cor autodeclarada (S-2200, TS_racaCor 1 a 5; mig 583): só para o eSocial; não serve para decidir nada';
comment on column colaborador_dados_pessoais.deficiencia is 'Deficiência (S-2200, infoDeficiencia; mig 583) — dado sensível (LGPD, art. 11, II, a): nulo = não informou, {} = não tem';
comment on column colaborador_dados_pessoais.dependentes is 'Dependentes para o imposto de renda e o salário-família (S-2200; mig 583): lista de até 99';
comment on column colaborador_dados_pessoais.pix_chave_cifrada is 'A chave Pix do pagamento, cifrada (mig 583): tem de ser do CPF da pessoa (CLT, art. 464); nunca em claro no banco nem no log';

-- ── admissao ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists admissao (
  id                        uuid primary key default gen_random_uuid(),
  tenant_id                 uuid not null references empresa(id) on delete cascade,
  unidade_id                uuid references unidade(id) on delete set null,
  colaborador_id            uuid not null references colaborador(id) on delete cascade,
  candidato_id              uuid references candidato(id) on delete set null,
  vinculo                   text not null,
  funcao_id                 uuid references funcao(id) on delete set null,
  funcao_nome               text not null,
  hora_dia_centavos         integer,
  hora_noite_centavos       integer,
  salario_mes_centavos      integer,
  vaga_id                   uuid references vaga(id) on delete set null,
  situacao                  text not null default 'em_andamento',
  link_hash                 text,
  link_vence_em             timestamptz,
  link_enviado_em           timestamptz,
  link_envio                text,
  link_aberto_em            timestamptz,
  dados_recebidos_em        timestamptz,
  documento_conferencia     text,
  documento_conferido_em    timestamptz,
  documento_conferido_por   uuid,
  pix_conferencia           text,
  pix_conferido_em          timestamptz,
  pix_conferido_por         uuid,
  aso_resultado             text,
  aso_data                  date,
  aso_registrado_em         timestamptz,
  aso_registrado_por        uuid,
  vt_quer                   boolean,
  vt_meios                  jsonb,
  termo_imagem_pedido       boolean,
  matricula                 text,
  data_inicio               date,
  menor_18                  boolean not null default false,
  vaga_pede_18              boolean not null default false,
  pronta_em                 timestamptz,
  encerrada_em              timestamptz,
  encerrada_por             uuid,
  encerramento_motivo       text,
  encerramento_detalhe      text,
  expurgo_em                date,
  contratada_por            uuid,
  contratada_por_nome       text,
  created_at                timestamptz not null default clock_timestamp(),
  updated_at                timestamptz not null default clock_timestamp(),
  constraint ck_admissao_vinculo check (vinculo in ('intermitente', 'clt_12x36', 'clt_5x2')),
  constraint ck_admissao_valores check (
    (vinculo = 'intermitente' and hora_dia_centavos > 0 and hora_noite_centavos >= hora_dia_centavos and salario_mes_centavos is null)
    or (vinculo <> 'intermitente' and salario_mes_centavos > 0 and hora_dia_centavos is null and hora_noite_centavos is null)),
  constraint ck_admissao_funcao check (char_length(btrim(funcao_nome)) between 1 and 120),
  constraint ck_admissao_situacao check (situacao in ('em_andamento', 'pronta', 'encerrada')),
  constraint ck_admissao_link check ((link_hash is null or link_hash ~ '^[0-9a-f]{64}$') and ((link_hash is null) = (link_vence_em is null))),
  constraint ck_admissao_link_envio check (link_envio is null or link_envio in ('enviado', 'fora_da_janela', 'equipe_na_conversa', 'sem_telefone', 'falhou')),
  constraint ck_admissao_conferencias check ((documento_conferencia is null or documento_conferencia in ('ok', 'recusado'))
    and (pix_conferencia is null or pix_conferencia in ('ok', 'recusado'))),
  constraint ck_admissao_aso check ((aso_resultado is null or aso_resultado in ('apto', 'inapto')) and ((aso_resultado is null) = (aso_data is null))),
  constraint ck_admissao_vt check (vt_meios is null or jsonb_typeof(vt_meios) = 'array'),
  constraint ck_admissao_matricula check (matricula is null or char_length(btrim(matricula)) between 1 and 30),
  constraint ck_admissao_encerramento check (
    (situacao = 'encerrada') = (encerrada_em is not null)
    and (encerramento_motivo is null or encerramento_motivo in ('desistiu', 'sem_dados', 'aso_inapto', 'outro'))
    and ((situacao = 'encerrada') = (encerramento_motivo is not null))
    and (encerramento_motivo <> 'outro' or char_length(btrim(coalesce(encerramento_detalhe, ''))) between 1 and 300)),
  constraint ck_admissao_pronta check ((situacao = 'pronta') <= (pronta_em is not null))
);
-- Só uma admissão viva por pessoa (a encerrada fica no histórico). A 2ª ao mesmo tempo (duplo toque, corrida) → 23505 → 409.
create unique index if not exists uq_admissao_viva on admissao (colaborador_id) where situacao <> 'encerrada';
-- O link: um código → uma admissão (o sha256; nunca o código).
create unique index if not exists uq_admissao_link on admissao (link_hash) where link_hash is not null;
-- A lista de Pessoas › Contratação › Admissões (a loja, a situação, as mais novas primeiro).
create index if not exists ix_admissao_lista on admissao (tenant_id, unidade_id, situacao, created_at desc);
-- A rotina diária (o link vencido, o menor de 18, o expurgo): só as que pedem trabalho.
create index if not exists ix_admissao_rotina on admissao (situacao, link_vence_em) where situacao = 'em_andamento';
create index if not exists ix_admissao_expurgo on admissao (expurgo_em) where expurgo_em is not null;

create or replace trigger trg_bump_updated_at before update on admissao
  for each row execute function bump_updated_at();
alter table admissao enable row level security;
comment on table admissao is 'Contratação (mig 583): a admissão de cada contratado — o link seguro, as conferências, o ASO e a lista do que falta — só nuvem';

-- ── admissao_documento ───────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists admissao_documento (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  admissao_id       uuid not null references admissao(id) on delete cascade,
  tipo              text not null,
  mime              text not null,
  bytes             integer not null,
  sha256            text not null,
  conteudo_cifrado  text not null,
  enviado_por       text not null,
  enviado_por_id    uuid,
  substituido_em    timestamptz,
  created_at        timestamptz not null default clock_timestamp(),
  constraint ck_admissao_documento_tipo check (tipo in ('doc_frente', 'doc_verso', 'aso', 'contrato_assinado', 'termo_imagem_assinado')),
  constraint ck_admissao_documento_mime check (mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  constraint ck_admissao_documento_bytes check (bytes between 1 and 5242880),
  constraint ck_admissao_documento_sha check (sha256 ~ '^[0-9a-f]{64}$'),
  constraint ck_admissao_documento_cifra check (conteudo_cifrado like 'v1:%'),
  constraint ck_admissao_documento_quem check (enviado_por in ('pessoa', 'loja', 'provedor'))
);
-- Vale o mais novo de cada tipo: o anterior fica marcado como substituído.
create unique index if not exists uq_admissao_documento_vigente on admissao_documento (admissao_id, tipo) where substituido_em is null;
create index if not exists ix_admissao_documento_tenant on admissao_documento (tenant_id, admissao_id);
alter table admissao_documento enable row level security;
comment on table admissao_documento is 'Contratação (mig 583): os arquivos da admissão (documento com foto, ASO, contrato assinado), cifrados — só nuvem';

-- ── admissao_evento ──────────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists admissao_evento (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references empresa(id) on delete cascade,
  admissao_id  uuid not null references admissao(id) on delete cascade,
  tipo         text not null,
  texto        text not null,
  ator_id      uuid,
  ator_nome    text,
  criado_em    timestamptz not null default clock_timestamp(),
  constraint ck_admissao_evento_texto check (char_length(texto) between 1 and 500)
);
create index if not exists ix_admissao_evento on admissao_evento (admissao_id, criado_em);
alter table admissao_evento enable row level security;
comment on table admissao_evento is 'Contratação (mig 583): o histórico da admissão, sem os dígitos do CPF — só nuvem';

-- ===== Conferência (no mesmo Run): sem erro, e as linhas do fim com ok = true =====
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'colaborador_dados_pessoais'
         and column_name in ('nome_civil', 'nome_social', 'raca_cor', 'grau_instr', 'estado_civil', 'pais_nascimento',
                             'pais_nacionalidade', 'end_cep', 'end_logradouro', 'end_numero', 'end_complemento', 'end_bairro',
                             'end_cidade', 'end_cod_municipio', 'end_uf', 'deficiencia', 'dependentes', 'pix_tipo',
                             'pix_chave_cifrada', 'pix_consentimento_em')) <> 20 then
    raise exception 'mig 583: faltam colunas em colaborador_dados_pessoais';
  end if;
  if (select count(*) from pg_constraint where conrelid = to_regclass('colaborador_dados_pessoais')
        and conname in ('ck_cdp_nome_civil', 'ck_cdp_nome_social', 'ck_cdp_raca_cor', 'ck_cdp_grau_instr', 'ck_cdp_estado_civil',
                        'ck_cdp_paises', 'ck_cdp_endereco', 'ck_cdp_deficiencia', 'ck_cdp_dependentes', 'ck_cdp_pix')) <> 10 then
    raise exception 'mig 583: faltam as regras de colaborador_dados_pessoais';
  end if;
  if to_regclass('admissao') is null or to_regclass('admissao_documento') is null or to_regclass('admissao_evento') is null then
    raise exception 'mig 583: falta tabela nova';
  end if;
  if (select count(*) from pg_class where oid in (to_regclass('admissao'), to_regclass('admissao_documento'),
        to_regclass('admissao_evento')) and relrowsecurity) <> 3 then
    raise exception 'mig 583: a RLS de uma tabela nova não está ligada';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('uq_admissao_viva', 'uq_admissao_link', 'ix_admissao_lista', 'ix_admissao_rotina', 'ix_admissao_expurgo',
                          'uq_admissao_documento_vigente', 'ix_admissao_documento_tenant', 'ix_admissao_evento')) <> 8 then
    raise exception 'mig 583: faltam os índices';
  end if;
end $$;

select 'colunas novas de colaborador_dados_pessoais (20)' as objeto,
       (select count(*) from information_schema.columns where table_schema = current_schema()
         and table_name = 'colaborador_dados_pessoais' and column_name in ('nome_civil', 'raca_cor', 'grau_instr', 'end_cod_municipio',
           'deficiencia', 'dependentes', 'pix_tipo', 'pix_chave_cifrada', 'pix_consentimento_em', 'nome_social', 'estado_civil',
           'pais_nascimento', 'pais_nacionalidade', 'end_cep', 'end_logradouro', 'end_numero', 'end_complemento', 'end_bairro',
           'end_cidade', 'end_uf')) = 20 as ok
union all
select 'tabelas admissao, admissao_documento e admissao_evento com RLS',
       (select count(*) from pg_class where oid in (to_regclass('admissao'), to_regclass('admissao_documento'),
         to_regclass('admissao_evento')) and relrowsecurity) = 3
union all
select 'restrições da admissao (12)',
       (select count(*) from pg_constraint where conrelid = to_regclass('admissao') and contype = 'c') = 12
union all
select 'gatilho do carimbo da admissao',
       exists (select 1 from pg_trigger where tgrelid = to_regclass('admissao') and tgname = 'trg_bump_updated_at' and not tgisinternal);
