-- @cloud-only
-- 659 — O VALE, A MAQUININHA E AS CONTAS DE CONSUMO (fases LP3, LP4 e LP5; protótipo `mockups/regem-lucro-do-prato-e-taxas.html`, LP-9 a LP-14 na
-- opção recomendada — continua a mig 645). A mensagem à operadora do vale, com o limite e o prazo da norma; por que a conta de luz mudou; as duas
-- fotos do relógio da água com a loja fechada; e as quedas da internet.
--
-- A taxa combinada, a cobrada e o dia do repasse NÃO se copiam: são da conciliação (mig 619). O consumo de cada mês é do leitor de documentos (mig
-- 617). A mensagem sai pelo caminho das compras (mig 623), com o número dele. Aqui fica só o que ninguém mais guarda.
--
-- vencimento_regra (mig 605) ganha uma linha: o limite da taxa e o prazo do vale, no Brasil inteiro, com a norma. Ela é da DISTRIBUIÇÃO e já foi
-- suspensa e voltou: a leitura vale só no DIA em que alguém da DMS a fez no Console, e sem ela nenhuma mensagem sai. Entra sem data: ninguém a leu
-- ainda. O prazo em palavras tem forma fixa ("Taxa de até 3,6% e repasse em até 15 dias corridos"), que o servidor lê.
--
-- lucro_ajuste ganha os ajustes desta parte: conferir os vales todo mês; a partir de quantos centavos reclamar; avisar da antecipação ligada; a
-- partir de quantos por cento o consumo por dia pede; pedir a foto da água toda semana; e somar as quedas da internet.
--
-- lucro_reclamacao — a mensagem a uma operadora sobre um mês de uma loja: o rascunho das compras em que ela sai, e, depois de mandada, os números
-- que foram, até quando esperar a resposta e o que deu. `espera_leitura_em`: a pessoa abriu a mensagem e a norma não tinha sido lida naquele dia; o
-- Console mostra quantas empresas esperam.
--
-- lucro_iluminacao — a iluminação da rua escrita na conta de luz de um mês, que o leitor não separa: sem ela, o consumo e o reajuste não se separam.
--
-- lucro_internet — o contrato da internet de cada loja: quanto custa por mês e até quando vai a fidelidade.
--
-- lucro_internet_queda — cada vez que o servidor da loja ficou sem falar com a nuvem, e o que se concluiu quando ele voltou: a internet caiu, o
-- computador é que desligou, ou não dá para saber. Só a primeira entra na soma.
--
-- lucro_relogio — o pedido das duas fotos do relógio da água e o que a pessoa conferiu em cada uma: o número (em centésimos de m³), a hora e quem
-- mandou. A foto não fica guardada.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). NUVEM antes do merge. Idempotente; nada que
-- apague objeto (LIC-171). RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa.
set local lock_timeout = '5s';

alter table lucro_ajuste
  add column if not exists conferir_vales      boolean  not null default true,
  add column if not exists reclamar_desde      integer  not null default 2000,
  add column if not exists avisar_antecipacao  boolean  not null default true,
  add column if not exists consumo_acima       smallint not null default 20,
  add column if not exists agua_semanal        boolean  not null default false,
  add column if not exists somar_quedas        boolean  not null default true;
do $$ begin
  if not exists (select 1 from pg_constraint where conrelid = 'lucro_ajuste'::regclass and conname = 'ck_lucro_ajuste_taxas') then
    alter table lucro_ajuste add constraint ck_lucro_ajuste_taxas check (reclamar_desde in (0, 2000, 5000) and consumo_acima in (10, 20, 30));
  end if;
end $$;

create table if not exists lucro_reclamacao (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  mes                date not null,
  -- O nome como o relatório escreve, e a forma de comparar (sem acento nem maiúscula).
  operadora          text not null,
  operadora_chave    text not null,
  rascunho_id        uuid references compra_rascunho(id) on delete set null,
  versao             integer not null default 1,
  espera_leitura_em  timestamptz,
  -- Os números que a pessoa viu e mandou.
  numeros            jsonb not null default '{}'::jsonb,
  enviada_em         timestamptz,
  enviada_por        uuid,
  enviada_por_nome   text,
  responder_ate      date,
  desfecho           text,
  desfecho_em        timestamptz,
  desfecho_por       uuid,
  desfecho_por_nome  text,
  criado_em          timestamptz not null default clock_timestamp(),
  constraint ck_lucro_reclamacao_mes check (extract(day from mes) = 1),
  constraint ck_lucro_reclamacao_operadora check (char_length(operadora) between 1 and 120 and char_length(operadora_chave) between 1 and 120),
  constraint ck_lucro_reclamacao_numeros check (jsonb_typeof(numeros) = 'object'),
  constraint ck_lucro_reclamacao_desfecho check (desfecho is null or (desfecho in ('resolveu', 'nao_resolveu') and enviada_em is not null)),
  constraint ck_lucro_reclamacao_enviada check ((enviada_em is null) = (responder_ate is null))
);
alter table lucro_reclamacao enable row level security;
create unique index if not exists uq_lucro_reclamacao_do_mes on lucro_reclamacao (tenant_id, unidade_id, mes, operadora_chave);
create index if not exists ix_lucro_reclamacao_rascunho on lucro_reclamacao (rascunho_id) where rascunho_id is not null;
create index if not exists ix_lucro_reclamacao_espera on lucro_reclamacao (espera_leitura_em) where espera_leitura_em is not null;
create index if not exists ix_lucro_reclamacao_resposta on lucro_reclamacao (responder_ate) where enviada_em is not null and desfecho is null;

create table if not exists lucro_iluminacao (
  unidade_id  uuid not null references unidade(id) on delete cascade,
  mes         date not null,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  centavos    integer not null,
  quem_id     uuid,
  quem_nome   text,
  em          timestamptz not null default clock_timestamp(),
  primary key (unidade_id, mes),
  constraint ck_lucro_iluminacao_mes check (extract(day from mes) = 1),
  constraint ck_lucro_iluminacao_valor check (centavos between 0 and 100000000)
);
alter table lucro_iluminacao enable row level security;
create index if not exists ix_lucro_iluminacao_empresa on lucro_iluminacao (tenant_id);

create table if not exists lucro_internet (
  unidade_id       uuid primary key references unidade(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  mensal_centavos  integer,
  fidelidade_ate   date,
  versao           integer not null default 1,
  quem_id          uuid,
  quem_nome        text,
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_lucro_internet_valor check (mensal_centavos is null or mensal_centavos between 1 and 10000000)
);
alter table lucro_internet enable row level security;
create index if not exists ix_lucro_internet_empresa on lucro_internet (tenant_id);

create table if not exists lucro_internet_queda (
  -- Calculado do servidor e do instante do último sinal: a mesma queda lida duas vezes é uma linha só.
  id             uuid primary key,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  unidade_id     uuid not null references unidade(id) on delete cascade,
  servidor_id    uuid references equipamento(id) on delete set null,
  caiu_em        timestamptz not null,
  voltou_em      timestamptz,
  conclusao      text,
  criado_em      timestamptz not null default clock_timestamp(),
  constraint ck_lucro_internet_queda_volta check (voltou_em is null or voltou_em >= caiu_em),
  constraint ck_lucro_internet_queda_conclusao check (conclusao is null or conclusao in ('internet', 'computador', 'sem_saber')),
  constraint ck_lucro_internet_queda_fim check ((voltou_em is null) = (conclusao is null))
);
alter table lucro_internet_queda enable row level security;
create index if not exists ix_lucro_internet_queda_loja on lucro_internet_queda (unidade_id, caiu_em desc);
create index if not exists ix_lucro_internet_queda_empresa on lucro_internet_queda (tenant_id);
create index if not exists ix_lucro_internet_queda_aberta on lucro_internet_queda (servidor_id) where voltou_em is null;

create table if not exists lucro_relogio (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  -- Por que pediu: a conta deste mês subiu, a foto de toda semana, ou o presidente quis ver.
  motivo             text not null,
  mes                date,
  dia                date not null,
  situacao           text not null default 'aberto',
  versao             integer not null default 1,
  pedido_por         uuid,
  pedido_por_nome    text,
  pedido_em          timestamptz not null default clock_timestamp(),
  fechou_centesimos  integer,
  fechou_em          timestamptz,
  fechou_por         uuid,
  fechou_por_nome    text,
  abriu_centesimos   integer,
  abriu_em           timestamptz,
  abriu_por          uuid,
  abriu_por_nome     text,
  -- O presidente viu e disse que resolveu.
  resolvido_em       timestamptz,
  resolvido_por      uuid,
  resolvido_por_nome text,
  constraint ck_lucro_relogio_motivo check (motivo in ('conta', 'semana', 'pessoa') and (motivo = 'conta') = (mes is not null)),
  constraint ck_lucro_relogio_situacao check (situacao in ('aberto', 'feito', 'cancelado')),
  constraint ck_lucro_relogio_leituras check (
    (fechou_centesimos is null) = (fechou_em is null) and (abriu_centesimos is null) = (abriu_em is null)
    and (abriu_centesimos is null or (fechou_centesimos is not null and abriu_centesimos >= fechou_centesimos and abriu_em > fechou_em))
    and coalesce(fechou_centesimos, 0) between 0 and 9999999 and coalesce(abriu_centesimos, 0) between 0 and 9999999),
  constraint ck_lucro_relogio_feito check ((situacao = 'feito') = (abriu_centesimos is not null))
);
alter table lucro_relogio enable row level security;
-- Um pedido aberto por loja, um por conta que subiu e um por semana: a rotina que passa duas vezes não pede duas.
create unique index if not exists uq_lucro_relogio_aberto on lucro_relogio (unidade_id) where situacao = 'aberto';
create unique index if not exists uq_lucro_relogio_conta on lucro_relogio (unidade_id, mes) where motivo = 'conta';
create index if not exists ix_lucro_relogio_loja on lucro_relogio (unidade_id, pedido_em desc);
create index if not exists ix_lucro_relogio_empresa on lucro_relogio (tenant_id);

comment on table lucro_reclamacao is 'Lucro de cada prato (mig 659): a mensagem à operadora do vale sobre um mês, com os números que foram e o que deu';
comment on table lucro_relogio is 'Lucro de cada prato (mig 659): as duas leituras do relógio da água com a loja fechada; a foto não fica guardada';
comment on table lucro_internet_queda is 'Lucro de cada prato (mig 659): as vezes em que o servidor da loja ficou sem falar com a nuvem, e o que se concluiu';

-- A norma do vale, sem a data da leitura. `on conflict do nothing`: reaplicar não troca o que a DMS já leu nem mudou.
insert into vencimento_regra (tipo, abrangencia, uf, codigo_municipio, municipio, prazo_tipo, prazo_texto, norma, norma_url, observacao, criado_por_nome)
values ('vale_limite', 'brasil', null, null, null, 'texto', 'Taxa de até 3,6% e repasse em até 15 dias corridos',
        'Decreto 12.712/2025 (altera o Decreto 10.854/2021)', 'https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/decreto/D12712.htm',
        'A última decisão da Justiça que lemos é de 26/11/2026, e é provisória.', 'Distribuição')
on conflict do nothing;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova").
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as dez linhas têm de vir com `ok = true` =====
select t.nome as objeto,
       exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                where n.nspname = current_schema() and c.relname = t.nome and c.relrowsecurity) as ok
  from unnest(array['lucro_reclamacao', 'lucro_iluminacao', 'lucro_internet', 'lucro_internet_queda', 'lucro_relogio']) as t(nome)
union all
select i.nome, to_regclass(current_schema() || '.' || i.nome) is not null
  from unnest(array['uq_lucro_reclamacao_do_mes', 'uq_lucro_relogio_aberto', 'uq_lucro_relogio_conta']) as i(nome)
union all
select 'os ajustes', count(*) = 6
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'lucro_ajuste'
   and column_name in ('conferir_vales', 'reclamar_desde', 'avisar_antecipacao', 'consumo_acima', 'agua_semanal', 'somar_quedas')
union all
select 'a norma do vale', exists (select 1 from vencimento_regra where tipo = 'vale_limite' and abrangencia = 'brasil');
