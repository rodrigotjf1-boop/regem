-- @cloud-only
-- 576 — OS DADOS PESSOAIS DO COLABORADOR: CPF, sexo e data de nascimento (15/12/2026; especificação fechada pela sessão
-- principal com a sessão "Automação de contratação"). A Escala de 42 horas (#1738) avisa os domingos pela regra geral do
-- comércio (1 domingo de folga a cada 3 semanas) porque o cadastro não guardava o sexo — e as empregadas têm a folga num
-- domingo pelo menos 1 vez a cada 2 semanas (CLT, art. 386; Portaria MTE 2.041/2026, art. 5º, § 3º). A contabilidade da
-- loja piloto mandou seguir o art. 386. A frente da contratação (eSocial S-2200) estende DEPOIS esta mesma tabela; agora
-- entram só o CPF, o sexo e o nascimento.
--
-- colaborador_dados_pessoais — UMA LINHA POR PESSOA (a chave é o id do colaborador):
--   cpf              — só os 11 dígitos (a tela manda com ou sem pontuação; o servidor confere o dígito verificador)
--   sexo             — 'M' ou 'F' (o "sexo" do S-2200 do eSocial); nulo = não informado
--   data_nascimento  — de 01/01/1900 até hoje (o "hoje" o servidor confere pelo hojeISO(); aqui fica só o piso)
--
-- LGPD (Lei 13.709/2018), art. 7º, II — o tratamento é para cumprir obrigação legal do empregador. A finalidade de cada campo
-- está no comentário dele. Quem lê: só o presidente e o gerente (com a hierarquia do editar e a loja em uso), por rota
-- própria e só na nuvem (`GET/PUT /colaboradores/:id/dados-pessoais`, @CloudOnly). A auditoria diz O QUE mudou, nunca os
-- dígitos nem os valores.
--
-- O SINAL que a escala usa (o domingo a cada 2 semanas) NÃO mora aqui: vai para `colaborador_regra_trabalho` (mig 577), que
-- desce ao servidor da loja. O CPF, o sexo e o nascimento nunca descem.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (a tabela entra em SO_NUVEM no sync-daemon e não sincroniza). Por
-- não sincronizar, o índice único do CPF por empresa vale (o ERR-159 proíbe índice único só em tabela de dois sentidos).
-- Idempotente; nada que apague objeto (LIC-171): o gatilho por `create or replace trigger`.
set local lock_timeout = '5s';

create table if not exists colaborador_dados_pessoais (
  colaborador_id   uuid primary key references colaborador(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  cpf              text,
  sexo             text,
  data_nascimento  date,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint ck_colaborador_dados_pessoais_cpf check (cpf is null or cpf ~ '^[0-9]{11}$'),
  constraint ck_colaborador_dados_pessoais_sexo check (sexo is null or sexo in ('M', 'F')),
  constraint ck_colaborador_dados_pessoais_nascimento check (data_nascimento is null or data_nascimento >= date '1900-01-01')
);

-- O mesmo CPF em duas pessoas da MESMA empresa é recusado (o serviço devolve 409 com o nome de quem já tem o CPF).
create unique index if not exists uq_colaborador_dados_pessoais_cpf
  on colaborador_dados_pessoais (tenant_id, cpf) where cpf is not null;

-- A data da mudança acompanha cada gravação (o carimbo das outras tabelas).
create or replace trigger trg_bump_updated_at before update on colaborador_dados_pessoais
  for each row execute function bump_updated_at();

-- Só a API lê: sem política, a API do Supabase (anon/authenticated) não enxerga nada.
alter table colaborador_dados_pessoais enable row level security;

comment on table colaborador_dados_pessoais is
  'Dados pessoais do colaborador (mig 576) — LGPD, art. 7º, II (obrigação legal). Só o presidente e o gerente leem, por rota própria e só na nuvem; não sincroniza';
comment on column colaborador_dados_pessoais.cpf is
  'CPF, só os 11 dígitos: eSocial (S-2200) e o ponto (AFD, Portaria 671/2021), e a conferência da chave Pix do pagamento';
comment on column colaborador_dados_pessoais.sexo is
  '''M'' ou ''F'' (o sexo do S-2200; nulo = não informado): eSocial e a folga de domingo das empregadas (CLT, art. 386), que a escala confere pela mig 577';
comment on column colaborador_dados_pessoais.data_nascimento is
  'Data de nascimento: eSocial e as restrições do trabalho do menor de 18 anos (CLT, arts. 403 e 404)';

-- ===== Conferência (no mesmo Run): sem erro, e as cinco linhas do fim com ok = true =====
do $$
begin
  if to_regclass(current_schema() || '.colaborador_dados_pessoais') is null then
    raise exception 'mig 576: a tabela colaborador_dados_pessoais não existe';
  end if;
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'colaborador_dados_pessoais'
         and column_name in ('colaborador_id', 'tenant_id', 'cpf', 'sexo', 'data_nascimento', 'created_at', 'updated_at')) <> 7 then
    raise exception 'mig 576: as colunas de colaborador_dados_pessoais estão incompletas';
  end if;
  if not exists (select 1 from pg_indexes where schemaname = current_schema()
                  and tablename = 'colaborador_dados_pessoais' and indexname = 'uq_colaborador_dados_pessoais_cpf') then
    raise exception 'mig 576: o índice único do CPF por empresa não existe';
  end if;
end $$;

select 'tabela colaborador_dados_pessoais' as objeto,
       to_regclass(current_schema() || '.colaborador_dados_pessoais') is not null as ok
union all
select 'colunas (7)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'colaborador_dados_pessoais'
           and column_name in ('colaborador_id', 'tenant_id', 'cpf', 'sexo', 'data_nascimento', 'created_at', 'updated_at')) = 7
union all
select 'regras do CPF, do sexo e do nascimento (3)',
       (select count(*) from pg_constraint
         where conrelid = to_regclass(current_schema() || '.colaborador_dados_pessoais')
           and conname in ('ck_colaborador_dados_pessoais_cpf', 'ck_colaborador_dados_pessoais_sexo',
                           'ck_colaborador_dados_pessoais_nascimento')) = 3
union all
select 'índice único do CPF por empresa',
       exists (select 1 from pg_indexes where schemaname = current_schema()
                 and tablename = 'colaborador_dados_pessoais' and indexname = 'uq_colaborador_dados_pessoais_cpf')
union all
select 'RLS ligada',
       coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                  where n.nspname = current_schema() and c.relname = 'colaborador_dados_pessoais'), false);
