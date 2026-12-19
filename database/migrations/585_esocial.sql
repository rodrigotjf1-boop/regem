-- @cloud-only
-- 585 — O REGISTRO NO eSOCIAL PELO REGEM, NO MODO HÍBRIDO (frente 2, fase 5 do `docs/plano-contratacao-intermitente.md`;
-- protótipo `mockups/regem-contratacao-intermitente.html`, aba "eSocial", aprovado pelo dono em 18/12/2026). A contabilidade
-- da loja escolheu o híbrido em 17/12/2026 (CI-21): o Regem envia o registro preliminar (S-2190) e a admissão (S-2200) de
-- cada contratado, assinados pela DMS com o próprio e-CNPJ por PROCURAÇÃO da loja no e-CAC (CI-22); a contabilidade envia o
-- resto (o mês, as férias, as mudanças, a saída). O envio nasce DESLIGADO em cada empresa e só liga com os 3 itens prontos:
-- a procuração conferida pela DMS, os dados que só a contabilidade tem e o teste na produção restrita. Desligado, a loja lança
-- à mão o recibo que a contabilidade mandar. A 1ª convocação (frente 3) e a Escala ficam travadas até o recibo da admissão.
--
-- esocial_empresa — uma linha por empresa: envio_ligado (só o presidente liga, e só com os 3 itens), a procuração (informada
--   pelo presidente; conferida pela DMS no console), o teste na produção restrita (feito pela DMS no console: o protocolo e o
--   recibo) e o CNPJ do sindicato da categoria (cnpjSindCategProf do S-2200; o CNPJ pode ter letras — IN RFB 2.229/2024).
-- esocial_estabelecimento — por loja, o CNPJ do estabelecimento onde a pessoa trabalha (localTrabGeral do S-2200).
-- esocial_funcao — por função, o CBO (6 dígitos) e o nome do cargo como a contabilidade registra (CBOCargo e nmCargo).
-- esocial_envio — cada evento mandado (ou lançado à mão): o S-2190 ou o S-2200 de uma admissão. origem regem | contabilidade
--   (o recibo lançado à mão); ambiente producao | restrita (o teste da DMS); situacao enviando → a_confirmar → aceito |
--   recusado. Guarda o Id do evento, o XML ASSINADO cifrado e o resumo dele, o protocolo do lote, o recibo e as ocorrências.
--   Nunca envia de novo sozinho: a consulta do protocolo é que decide (o eSocial só responde a consulta a quem transmitiu).
--   Só um aceito e só um em andamento por admissão, evento e ambiente (índices únicos parciais): o duplo toque não duplica.
-- esocial_certificado_dms — o e-CNPJ A1 da DMS (uma linha só): o .pfx e a senha CIFRADOS pela chave de segredos da
--   distribuição. É da DISTRIBUIÇÃO: nenhuma rota da loja o lê; só o console (Diretoria) troca, e nunca devolve o arquivo.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo; as tabelas entram em SO_NUVEM no `sync-daemon`. Idempotente; nada que apague
-- objeto (LIC-171).
set local lock_timeout = '5s';

create table if not exists esocial_empresa (
  tenant_id                    uuid primary key references empresa(id) on delete cascade,
  envio_ligado                 boolean not null default false,
  ligado_em                    timestamptz,
  ligado_por                   uuid,
  procuracao_informada_em      timestamptz,
  procuracao_informada_por     uuid,
  procuracao_conferida_em      timestamptz,
  procuracao_conferida_por     text,
  teste_restrita_em            timestamptz,
  teste_restrita_protocolo     text,
  teste_restrita_recibo        text,
  teste_restrita_por           text,
  cnpj_sindicato               text,
  dados_informados_em          timestamptz,
  dados_informados_por         uuid,
  created_at                   timestamptz not null default clock_timestamp(),
  updated_at                   timestamptz not null default clock_timestamp(),
  constraint ck_esocial_empresa_sindicato check (cnpj_sindicato is null or cnpj_sindicato ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  constraint ck_esocial_empresa_ligado check (not envio_ligado or (procuracao_conferida_em is not null and teste_restrita_em is not null))
);
create or replace trigger trg_bump_updated_at before update on esocial_empresa
  for each row execute function bump_updated_at();
alter table esocial_empresa enable row level security;
comment on table esocial_empresa is 'Contratação (mig 585): o envio ao eSocial pelo Regem por empresa (nasce desligado), a procuração e o teste — só nuvem';

create table if not exists esocial_estabelecimento (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  unidade_id  uuid not null references unidade(id) on delete cascade,
  cnpj        text not null,
  updated_at  timestamptz not null default clock_timestamp(),
  constraint ck_esocial_estabelecimento_cnpj check (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  constraint uq_esocial_estabelecimento unique (tenant_id, unidade_id)
);
create or replace trigger trg_bump_updated_at before update on esocial_estabelecimento
  for each row execute function bump_updated_at();
alter table esocial_estabelecimento enable row level security;
comment on table esocial_estabelecimento is 'Contratação (mig 585): o CNPJ do estabelecimento de cada loja para o S-2200 — só nuvem';

create table if not exists esocial_funcao (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  funcao_id   uuid not null references funcao(id) on delete cascade,
  cbo         text not null,
  nome_cargo  text not null,
  updated_at  timestamptz not null default clock_timestamp(),
  constraint ck_esocial_funcao_cbo check (cbo ~ '^[0-9]{6}$'),
  constraint ck_esocial_funcao_cargo check (char_length(btrim(nome_cargo)) between 1 and 100),
  constraint uq_esocial_funcao unique (tenant_id, funcao_id)
);
create or replace trigger trg_bump_updated_at before update on esocial_funcao
  for each row execute function bump_updated_at();
alter table esocial_funcao enable row level security;
comment on table esocial_funcao is 'Contratação (mig 585): o CBO e o cargo de cada função, informados pela contabilidade — só nuvem';

create table if not exists esocial_envio (
  id                    uuid primary key default gen_random_uuid(),
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid references unidade(id) on delete set null,
  admissao_id           uuid not null references admissao(id) on delete cascade,
  colaborador_id        uuid not null references colaborador(id) on delete cascade,
  evento                text not null,
  origem                text not null,
  ambiente              text not null default 'producao',
  situacao              text not null,
  id_evento             text,
  xml_cifrado           text,
  xml_sha256            text,
  lote_protocolo        text,
  recibo                text,
  ocorrencias           jsonb,
  conferido_por         uuid,
  conferido_por_nome    text,
  conferido_em          timestamptz,
  enviado_em            timestamptz,
  respondido_em         timestamptz,
  consultas             integer not null default 0,
  proxima_consulta_em   timestamptz,
  erro                  text,
  created_at            timestamptz not null default clock_timestamp(),
  updated_at            timestamptz not null default clock_timestamp(),
  constraint ck_esocial_envio_evento check (evento in ('S-2190', 'S-2200')),
  constraint ck_esocial_envio_origem check (origem in ('regem', 'contabilidade')),
  constraint ck_esocial_envio_ambiente check (ambiente in ('producao', 'restrita') and (origem = 'regem' or ambiente = 'producao')),
  constraint ck_esocial_envio_situacao check (situacao in ('enviando', 'a_confirmar', 'aceito', 'recusado')
    and (origem = 'regem' or situacao = 'aceito')),
  constraint ck_esocial_envio_id_evento check (id_evento is null or id_evento ~ '^ID[12][0-9A-Z]{14}[0-9]{14}[0-9]{5}$'),
  constraint ck_esocial_envio_xml check ((xml_cifrado is null or xml_cifrado like 'v1:%')
    and (xml_sha256 is null or xml_sha256 ~ '^[0-9a-f]{64}$') and (origem = 'contabilidade' or xml_cifrado is not null)),
  constraint ck_esocial_envio_recibo check ((situacao <> 'aceito' or recibo is not null)
    and (recibo is null or recibo ~ '^[0-9][0-9.]{3,38}[0-9]$')),
  constraint ck_esocial_envio_ocorrencias check (ocorrencias is null or jsonb_typeof(ocorrencias) = 'array'),
  constraint ck_esocial_envio_erro check (erro is null or char_length(erro) <= 500)
);
-- Só um aceito e só um em andamento por admissão, evento e ambiente: o duplo toque e a corrida → 23505 → 409.
create unique index if not exists uq_esocial_envio_aceito on esocial_envio (admissao_id, evento, ambiente) where situacao = 'aceito';
create unique index if not exists uq_esocial_envio_andamento on esocial_envio (admissao_id, evento, ambiente)
  where situacao in ('enviando', 'a_confirmar');
-- A rotina que consulta o protocolo: só os que esperam resposta, pela próxima consulta.
create index if not exists ix_esocial_envio_consulta on esocial_envio (proxima_consulta_em) where situacao = 'a_confirmar';
create index if not exists ix_esocial_envio_admissao on esocial_envio (tenant_id, admissao_id, created_at desc);
create or replace trigger trg_bump_updated_at before update on esocial_envio
  for each row execute function bump_updated_at();
alter table esocial_envio enable row level security;
comment on table esocial_envio is 'Contratação (mig 585): cada S-2190 e S-2200 enviado pelo Regem (assinado pela DMS) ou lançado à mão, com o recibo — só nuvem';

create table if not exists esocial_certificado_dms (
  id                smallint primary key default 1,
  pfx_cifrado       text not null,
  senha_cifrada     text not null,
  cnpj              text not null,
  titular           text not null,
  valido_de         timestamptz not null,
  valido_ate        timestamptz not null,
  enviado_por       text not null,
  enviado_em        timestamptz not null default clock_timestamp(),
  constraint ck_esocial_certificado_dms_um check (id = 1),
  constraint ck_esocial_certificado_dms_cifra check (pfx_cifrado like 'v1:%' and senha_cifrada like 'v1:%'),
  constraint ck_esocial_certificado_dms_cnpj check (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  constraint ck_esocial_certificado_dms_validade check (valido_ate > valido_de)
);
alter table esocial_certificado_dms enable row level security;
comment on table esocial_certificado_dms is 'Contratação (mig 585): o e-CNPJ A1 da DMS que assina o envio ao eSocial, cifrado — da DISTRIBUIÇÃO, só nuvem';

-- ===== Conferência (no mesmo Run): sem erro, e as linhas do fim com ok = true =====
do $$
begin
  if to_regclass('esocial_empresa') is null or to_regclass('esocial_estabelecimento') is null or to_regclass('esocial_funcao') is null
     or to_regclass('esocial_envio') is null or to_regclass('esocial_certificado_dms') is null then
    raise exception 'mig 585: falta tabela nova';
  end if;
  if (select count(*) from pg_class where oid in (to_regclass('esocial_empresa'), to_regclass('esocial_estabelecimento'),
        to_regclass('esocial_funcao'), to_regclass('esocial_envio'), to_regclass('esocial_certificado_dms')) and relrowsecurity) <> 5 then
    raise exception 'mig 585: a RLS de uma tabela nova não está ligada';
  end if;
  if (select count(*) from pg_constraint where conrelid = to_regclass('esocial_envio') and contype = 'c') <> 9 then
    raise exception 'mig 585: faltam as regras de esocial_envio';
  end if;
  if (select count(*) from pg_indexes where schemaname = current_schema()
        and indexname in ('uq_esocial_envio_aceito', 'uq_esocial_envio_andamento', 'ix_esocial_envio_consulta',
                          'ix_esocial_envio_admissao')) <> 4 then
    raise exception 'mig 585: faltam os índices de esocial_envio';
  end if;
end $$;

select 'cinco tabelas do eSocial com RLS' as objeto,
       (select count(*) from pg_class where oid in (to_regclass('esocial_empresa'), to_regclass('esocial_estabelecimento'),
         to_regclass('esocial_funcao'), to_regclass('esocial_envio'), to_regclass('esocial_certificado_dms')) and relrowsecurity) = 5 as ok
union all
select 'regras de esocial_envio (9)',
       (select count(*) from pg_constraint where conrelid = to_regclass('esocial_envio') and contype = 'c') = 9
union all
select 'o envio nasce desligado',
       (select column_default from information_schema.columns where table_schema = current_schema()
         and table_name = 'esocial_empresa' and column_name = 'envio_ligado') = 'false'
union all
select 'índices únicos do envio (aceito e em andamento)',
       (select count(*) from pg_indexes where schemaname = current_schema()
         and indexname in ('uq_esocial_envio_aceito', 'uq_esocial_envio_andamento')) = 2;
