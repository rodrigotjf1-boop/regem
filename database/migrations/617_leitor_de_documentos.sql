-- @cloud-only
-- 617 — LEITOR DE DOCUMENTOS, a fase LD1 (protótipo `mockups/regem-leitor-de-documentos.html`, LD-1 a LD-13; continua os
-- Vencimentos, mig 602). Só NUVEM (LD-13): as seis tabelas ficam em SO_NUVEM no `backend/edge/sync-daemon.mjs`, e nenhuma
-- tabela que sincroniza ganha coluna. ⚠️ NUVEM antes do merge.
--
-- `vencimento_ficha`: o que o Regem leu de um papel, em campos fechados por tipo (LD-2), cada um com a página e o trecho. Uma
--   por papel. `versao` é a do formato em que ela foi escrita; `perguntas` é o que ficou sem ler; `pede_por` põe o papel em
--   "Para conferir" (as linhas saem de regra fixa a cada abertura, com o dia e o cadastro de agora). O papel sem linha aqui está
--   "Ainda sem ler". O aditivo (`aditivo_de`) fica dentro do contrato que ele completa: cada papel guarda só o que está escrito
--   nele, e o que vale se junta na leitura. `conferidas` é o "Já conferi" de cada linha, com quem e quando.
-- `vencimento_data`: as datas de cada papel, com a conta de onde cada uma saiu. A que decide (`decide`) é a mesma de
--   `vencimento_papel.vence_em` e `folga_dias`: quem só lê aquela tabela continua certo. Papel sem linha aqui tem a data única
--   de sempre.
-- `vencimento_mandado`: a caixa do presidente (LD-5) — o papel que o gerente recebeu e não pode abrir. O arquivo só existe
--   enquanto espera; guardado ou descartado, sai daqui, com o que foi lido dele (`leitura`: a tela e o Mister leem uma vez só). As
--   fotos das páginas de um papel viram um arquivo: cada foto fica "juntado", apontando para ele, sem o arquivo dela.
-- `vencimento_consumo`: luz, água e gás, um por loja, tipo e mês (LD-8). A comparação é por dia de leitura.
-- `vencimento_leitura_ajuste`: os ajustes da leitura, um por empresa, só do presidente. Sem linha valem os de fábrica.
-- `ponto_afastamento`: quem, o primeiro dia e quantos dias (LD-9) — nunca o motivo, a doença nem a foto do papel.
-- Em `vencimento_papel` (mig 602, também só nuvem), o encerramento do auto de infração: a defesa entregue ou a multa paga, o dia e
--   o número do protocolo. Vale também para o auto que ninguém leu.
--
-- Idempotente; nada que apague objeto (LIC-171): os gatilhos por `create or replace trigger`. RLS ligada, com a regra por
-- empresa posta pelo bloco do fim (mig 615).

set local lock_timeout = '5s';

-- Primeiro, a tabela que já existe: a trava mais forte desta migration é a dela.
alter table vencimento_papel
  add column if not exists encerrado_como text,
  add column if not exists encerrado_dia date,
  -- Nulo: "não tenho o número".
  add column if not exists encerrado_protocolo text,
  add column if not exists encerrado_em timestamptz,
  add column if not exists encerrado_por uuid,
  add column if not exists encerrado_por_nome text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ck_vencimento_papel_encerrado' and conrelid = to_regclass('vencimento_papel')) then
    alter table vencimento_papel add constraint ck_vencimento_papel_encerrado check (
      case when encerrado_em is null then num_nonnulls(encerrado_como, encerrado_dia, encerrado_protocolo, encerrado_por, encerrado_por_nome) = 0
           else tipo = 'auto_infracao' and encerrado_dia is not null and encerrado_como is not null and encerrado_como in ('defesa', 'multa') end);
  end if;
end $$;

create table if not exists vencimento_ficha (
  papel_id uuid primary key references vencimento_papel(id) on delete cascade,
  tenant_id uuid not null references empresa(id) on delete cascade,
  -- Nula só no papel suspeito de um tipo que não tem ficha (uma taxa, uma licença).
  familia text,
  versao integer not null,
  campos jsonb not null default '[]'::jsonb,
  perguntas jsonb not null default '[]'::jsonb,
  -- O que ainda pede conferência, pela chave do campo: uma linha para o advogado, um item que falta no comprovante, uma pergunta
  -- sem resposta; 'data' quando falta a data que decide; 'suspeito'. No contrato com aditivo, o que um aditivo mais novo trouxe
  -- deixa de pedir.
  pede_por text[] not null default '{}'::text[],
  -- "Já conferi": { chave, marca, por, porNome, em }. A marca é a assinatura do motivo — outro motivo traz a linha de volta.
  conferidas jsonb not null default '[]'::jsonb,
  -- "Guardar como suspeito": o papel que diz ser de órgão público e pede Pix para uma pessoa. Sem data e sem conta.
  suspeito boolean not null default false,
  -- O papel traz uma frase que manda fazer alguma coisa: a gaveta avisa que ela foi tratada como texto.
  manda_fazer boolean not null default false,
  paginas integer,
  paginas_lidas integer[],
  -- 'ia': a leitura preencheu e a pessoa conferiu; 'pessoa': preenchido à mão, sem a IA.
  origem text not null default 'ia',
  -- "É um aditivo do contrato": o papel que este completa.
  aditivo_de uuid references vencimento_papel(id) on delete set null,
  criado_por uuid,
  criado_por_nome text,
  criado_em timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  constraint ck_vencimento_ficha_familia
    check (case when familia is null then suspeito else familia in ('auto_infracao', 'aluguel', 'seguro', 'conta', 'servico', 'convencao') end),
  constraint ck_vencimento_ficha_versao check (versao >= 1),
  constraint ck_vencimento_ficha_origem check (origem in ('ia', 'pessoa')),
  constraint ck_vencimento_ficha_paginas check (paginas is null or paginas between 1 and 5000),
  constraint ck_vencimento_ficha_listas
    check (jsonb_typeof(campos) = 'array' and jsonb_typeof(perguntas) = 'array' and jsonb_typeof(conferidas) = 'array')
);

alter table vencimento_ficha enable row level security;

create index if not exists ix_vencimento_ficha_empresa on vencimento_ficha (tenant_id);
create index if not exists ix_vencimento_ficha_aditivo on vencimento_ficha (aditivo_de) where aditivo_de is not null;

create table if not exists vencimento_data (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  papel_id uuid not null references vencimento_papel(id) on delete cascade,
  chave text not null,
  nome text not null,
  dia date not null,
  -- De onde a data saiu, como a gaveta escreve: "15 dias corridos depois de 21/12/2026", "Escrito na página 2".
  conta text,
  -- O último dia seguro desta data é `dia` menos a folga. Nula: a data só informa (não tem último dia seguro próprio).
  folga_dias integer,
  decide boolean not null default false,
  criado_em timestamptz not null default clock_timestamp(),
  constraint ck_vencimento_data_folga check (folga_dias is null or folga_dias between 0 and 365),
  constraint ck_vencimento_data_decide check (not decide or folga_dias is not null)
);

alter table vencimento_data enable row level security;

create unique index if not exists uq_vencimento_data_chave on vencimento_data (papel_id, chave);
-- Uma data só decide o papel.
create unique index if not exists uq_vencimento_data_decide on vencimento_data (papel_id) where decide;
-- A volta dos avisos: as datas que estão chegando.
create index if not exists ix_vencimento_data_dia on vencimento_data (dia);
create index if not exists ix_vencimento_data_empresa on vencimento_data (tenant_id);

create table if not exists vencimento_mandado (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid not null references unidade(id) on delete cascade,
  -- Que papel a leitura disse que é. Só o presidente recebe.
  tipo text,
  arquivo bytea,
  arquivo_nome text,
  arquivo_mime text,
  arquivo_bytes integer,
  arquivo_sha256 text not null,
  situacao text not null default 'esperando',
  papel_id uuid references vencimento_papel(id) on delete set null,
  por_onde text not null default 'web',
  mandado_por uuid,
  mandado_por_nome text,
  resolvido_em timestamptz,
  resolvido_por uuid,
  resolvido_por_nome text,
  criado_em timestamptz not null default clock_timestamp(),
  -- O que saiu da última leitura, e quando. Nulo: ninguém leu ainda.
  leitura jsonb,
  lido_em timestamptz,
  -- A vez de quem lê sozinho (o Mister), e quantas vezes tentou.
  lendo_em timestamptz,
  tentativas integer not null default 0,
  -- O arquivo em que esta foto entrou.
  junto_de uuid references vencimento_mandado(id) on delete cascade,
  constraint ck_vencimento_mandado_situacao check (situacao in ('esperando', 'guardado', 'descartado', 'juntado')),
  constraint ck_vencimento_mandado_junto check ((situacao = 'juntado') = (junto_de is not null)),
  constraint ck_vencimento_mandado_leitura check (leitura is null or (situacao = 'esperando' and lido_em is not null)),
  constraint ck_vencimento_mandado_por_onde check (por_onde in ('web', 'whatsapp')),
  constraint ck_vencimento_mandado_mime
    check (arquivo_mime is null or arquivo_mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  constraint ck_vencimento_mandado_arquivo
    check (case when situacao = 'esperando' then arquivo is not null and octet_length(arquivo) <= 10485760 else arquivo is null end)
);

alter table vencimento_mandado enable row level security;

-- O mesmo arquivo mandado duas vezes espera uma vez só.
create unique index if not exists uq_vencimento_mandado_arquivo
  on vencimento_mandado (tenant_id, unidade_id, arquivo_sha256) where situacao = 'esperando';
create index if not exists ix_vencimento_mandado_lista on vencimento_mandado (tenant_id, criado_em) where situacao = 'esperando';
create index if not exists ix_vencimento_mandado_papel on vencimento_mandado (papel_id) where papel_id is not null;
create index if not exists ix_vencimento_mandado_junto on vencimento_mandado (junto_de) where junto_de is not null;

create table if not exists vencimento_consumo (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid not null references unidade(id) on delete cascade,
  tipo text not null,
  mes date not null,
  dias integer not null,
  leitura_de date,
  leitura_ate date,
  consumo numeric(14, 3) not null,
  medida text not null,
  valor numeric(12, 2),
  papel_id uuid references vencimento_papel(id) on delete set null,
  criado_em timestamptz not null default clock_timestamp(),
  atualizado_em timestamptz not null default clock_timestamp(),
  constraint ck_vencimento_consumo_tipo check (tipo in ('luz', 'agua', 'gas')),
  constraint ck_vencimento_consumo_mes check (extract(day from mes) = 1),
  constraint ck_vencimento_consumo_dias check (dias between 1 and 366),
  constraint ck_vencimento_consumo_numeros check (consumo >= 0 and (valor is null or valor >= 0)),
  constraint ck_vencimento_consumo_medida check (medida in ('kwh', 'm3', 'kg'))
);

alter table vencimento_consumo enable row level security;

create unique index if not exists uq_vencimento_consumo_mes on vencimento_consumo (tenant_id, unidade_id, tipo, mes);
create index if not exists ix_vencimento_consumo_papel on vencimento_consumo (papel_id) where papel_id is not null;
-- A volta dos avisos: as contas guardadas há pouco, de todas as empresas.
create index if not exists ix_vencimento_consumo_novos on vencimento_consumo (atualizado_em);

create table if not exists vencimento_leitura_ajuste (
  tenant_id uuid primary key references empresa(id) on delete cascade,
  -- "Ler os papéis da loja por inteiro". Desligado: só tipo, número, quem emitiu e validade.
  ler_inteiro boolean not null default true,
  -- "Mostrar o preço antes de ler": acima de quantas páginas (0 = sempre).
  preco_acima integer not null default 10,
  -- O primeiro aviso da renovação do aluguel: 18 ou 13 meses antes do fim.
  aviso_aluguel_meses integer not null default 18,
  -- O primeiro aviso da renovação do seguro: 60 ou 30 dias antes do fim.
  aviso_seguro_dias integer not null default 60,
  -- "Consumo fora do normal": quando subir mais de 15% ou 25% por dia. Nulo: não avisar.
  consumo_acima integer default 15,
  -- "O papel que o gerente recebe vai direto ao presidente".
  gerente_manda boolean not null default true,
  atualizado_em timestamptz not null default clock_timestamp(),
  atualizado_por uuid,
  atualizado_por_nome text,
  constraint ck_vencimento_leitura_ajuste_preco check (preco_acima in (0, 5, 10)),
  constraint ck_vencimento_leitura_ajuste_aluguel check (aviso_aluguel_meses in (18, 13)),
  constraint ck_vencimento_leitura_ajuste_seguro check (aviso_seguro_dias in (60, 30)),
  constraint ck_vencimento_leitura_ajuste_consumo check (consumo_acima is null or consumo_acima in (15, 25))
);

alter table vencimento_leitura_ajuste enable row level security;

create table if not exists ponto_afastamento (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid references unidade(id) on delete set null,
  colaborador_id uuid not null references colaborador(id) on delete cascade,
  primeiro_dia date not null,
  dias integer not null,
  -- Quantos dias da escala saíram abonados quando ele foi anotado.
  dias_abonados integer not null default 0,
  anotado_por uuid,
  anotado_por_nome text,
  criado_em timestamptz not null default clock_timestamp(),
  constraint ck_ponto_afastamento_dias check (dias between 1 and 180),
  constraint ck_ponto_afastamento_abonados check (dias_abonados between 0 and dias)
);

alter table ponto_afastamento enable row level security;

create unique index if not exists uq_ponto_afastamento_dia on ponto_afastamento (tenant_id, colaborador_id, primeiro_dia);

-- A ficha segue o papel, venha a mudança de onde vier (a gaveta de hoje, a conversa do Mister, a retenção):
--   • o papel apagado, ou com outro arquivo no lugar, perde o que foi lido do arquivo anterior;
--   • a data mudada à mão muda também a data que decide, para a lista e os avisos não olharem a antiga; a que faltava deixa de
--     faltar, e a que saiu volta a faltar (menos no aditivo, em que valem as do contrato — apagado o contrato, a dele falta);
--   • o contrato renovado leva os aditivos dele para o histórico, no mesmo instante.
create or replace function vencimento_papel_leva_a_ficha() returns trigger
language plpgsql as $$
begin
  if new.substituido_em is not null and old.substituido_em is null then
    update vencimento_papel a set substituido_em = new.substituido_em, atualizado_em = clock_timestamp()
      from vencimento_ficha f
     where f.aditivo_de = new.id and a.id = f.papel_id and a.substituido_em is null and a.apagado_em is null;
  end if;
  if (new.apagado_em is not null and old.apagado_em is null)
     or (old.arquivo_sha256 is not null and new.arquivo_sha256 is distinct from old.arquivo_sha256) then
    delete from vencimento_ficha where papel_id = new.id;
    delete from vencimento_data where papel_id = new.id;
    delete from vencimento_consumo where papel_id = new.id;
    if new.apagado_em is not null then
      update vencimento_ficha f set pede_por = array_append(f.pede_por, 'data')
        from vencimento_papel a
       where f.aditivo_de = new.id and a.id = f.papel_id and a.vence_em is null and a.apagado_em is null
         and not f.suspeito and not ('data' = any (f.pede_por));
    end if;
  elsif new.vence_em is null and old.vence_em is not null then
    delete from vencimento_data where papel_id = new.id and decide;
    update vencimento_ficha f set pede_por = array_append(f.pede_por, 'data')
     where f.papel_id = new.id and not f.suspeito and not ('data' = any (f.pede_por))
       and not exists (select 1 from vencimento_papel c where c.id = f.aditivo_de and c.apagado_em is null);
  elsif new.vence_em is not null then
    if old.vence_em is null then
      insert into vencimento_data (tenant_id, papel_id, chave, nome, dia, conta, folga_dias, decide)
      select f.tenant_id, f.papel_id, 'vencimento', 'Vencimento', new.vence_em, 'Data escolhida por uma pessoa', new.folga_dias, true
        from vencimento_ficha f
       where f.papel_id = new.id and not f.suspeito
         and not exists (select 1 from vencimento_data d where d.papel_id = new.id and (d.decide or d.chave = 'vencimento'));
      update vencimento_ficha f
         set pede_por = array_remove(f.pede_por, 'data'),
             conferidas = (select coalesce(jsonb_agg(c), '[]'::jsonb) from jsonb_array_elements(f.conferidas) c where c->>'chave' <> 'data')
       where f.papel_id = new.id and ('data' = any (f.pede_por) or f.conferidas @> '[{"chave": "data"}]'::jsonb);
    end if;
    update vencimento_data d
       set dia = new.vence_em, folga_dias = new.folga_dias,
           conta = case when d.dia is distinct from new.vence_em then 'Data escolhida por uma pessoa' else d.conta end
     where d.papel_id = new.id and d.decide and (d.dia, d.folga_dias) is distinct from (new.vence_em, new.folga_dias);
  end if;
  return null;
end;
$$;

create or replace trigger trg_vencimento_papel_leva_a_ficha
  after update of apagado_em, arquivo_sha256, vence_em, folga_dias, substituido_em on vencimento_papel
  for each row
  when (old.apagado_em is distinct from new.apagado_em or old.arquivo_sha256 is distinct from new.arquivo_sha256
        or old.substituido_em is distinct from new.substituido_em
        or old.vence_em is distinct from new.vence_em or old.folga_dias is distinct from new.folga_dias)
  execute function vencimento_papel_leva_a_ficha();

-- A separação por empresa (mig 615): a regra de cada tabela nova. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
select t.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(t.nome) and c.relrowsecurity) as ok
  from (values ('vencimento_ficha'), ('vencimento_data'), ('vencimento_mandado'), ('vencimento_consumo'),
               ('vencimento_leitura_ajuste'), ('ponto_afastamento')) as t (nome)
union all
select 'o encerramento do auto em vencimento_papel',
       (select count(*) = 6 from information_schema.columns c
         where c.table_schema = current_schema() and c.table_name = 'vencimento_papel'
           and c.column_name in ('encerrado_como', 'encerrado_dia', 'encerrado_protocolo', 'encerrado_em', 'encerrado_por', 'encerrado_por_nome'))
       and exists (select 1 from pg_constraint c where c.conname = 'ck_vencimento_papel_encerrado' and c.conrelid = to_regclass('vencimento_papel'))
union all
select 'gatilho que leva a ficha',
       exists (select 1 from pg_trigger g where g.tgname = 'trg_vencimento_papel_leva_a_ficha' and g.tgrelid = to_regclass('vencimento_papel'))
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as seis tabelas têm a regra dela.
select 'a regra por empresa nas seis tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 6 from pg_policies p
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa'
              and p.tablename in ('vencimento_ficha', 'vencimento_data', 'vencimento_mandado', 'vencimento_consumo',
                                  'vencimento_leitura_ajuste', 'ponto_afastamento'));
