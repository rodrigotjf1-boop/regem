-- @cloud-only
-- 625 — PRAZOS DAS PESSOAS E SINDICATO, a fase D1 (protótipo `mockups/regem-prazos-das-pessoas.html`, DP-1 a DP-15). Só NUVEM: as oito
-- tabelas ficam em SO_NUVEM no `backend/edge/sync-daemon.mjs`, e nenhuma tabela que sincroniza ganha coluna. ⚠️ NUVEM antes do merge.
--
-- `prazo_pessoa_dados`: os três dados que o cadastro não tem de quem já estava na loja (o dia em que entrou, o contrato e o salário), as
--   últimas férias, a licença do pai e até quando a pessoa tem proteção. Uma linha por pessoa, cada dado com de onde veio. Quem entrou
--   pela Contratação é lido de lá (`admissao`, mig 583) e não se repete aqui. O salário só o presidente recebe.
-- `prazo_pessoa_evento`: cada "já fiz", cada adiamento e cada recado, um por linha. Só cresce: desfazer é outra linha (`desfaz`). O que
--   está resolvido, adiado ou renovado sai daqui, pela `chave` do prazo — não há coluna de situação em lugar nenhum.
-- `prazo_pessoa_comprovante`: o comprovante do pagamento da rescisão, um por saída. Só o presidente abre.
-- `prazo_pessoa_ferias`: as férias combinadas, com o período a que pertencem. As datas que valem são as da Escala (`dia_especial`):
--   mudadas ou tiradas por lá, mudam aqui.
-- `prazo_pessoa_convencao`: a convenção que cada loja segue. O que o leitor de documentos leu mora na ficha do papel, em Vencimentos
--   (`vencimento_ficha`, mig 617), e o piso, em `funcao_piso` (mig 581). Aqui fica o que falta: qual é o papel, os itens digitados à mão
--   (com a cláusula e a página, pelas mesmas chaves da ficha), quem conferiu e quem disse que a contabilidade confirmou.
-- `prazo_pessoa_convencao_loja`: as lojas que seguem cada uma. Uma loja segue uma só.
-- `prazo_pessoa_ajuste`: os ajustes, um conjunto por empresa. Sem linha valem os de fábrica, os mesmos `default` daqui.
-- `prazo_pessoa_pin`: o teto de PIN errado de cada pessoa em cada coisa.
--
-- O motivo de um afastamento ou de uma proteção não é perguntado e não tem onde ser escrito: nenhuma destas tabelas tem texto livre sobre
-- uma pessoa.
--
-- Idempotente; nada que apague objeto (LIC-171): os gatilhos por `create or replace trigger`. RLS ligada, com a regra por empresa posta
-- pelo bloco do fim (mig 615).

set local lock_timeout = '5s';

create table if not exists prazo_pessoa_dados (
  colaborador_id       uuid primary key references colaborador(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  admissao             date,
  admissao_origem      text,
  contrato             text,
  contrato_origem      text,
  -- Por mês, em centavos.
  salario_centavos     integer,
  salario_origem       text,
  -- O primeiro dia das últimas férias já tiradas. `nunca_tirou`: a loja confirmou que ainda não houve nenhuma.
  ultimas_ferias       date,
  nunca_tirou          boolean not null default false,
  ferias_origem        text,
  -- Só o dia.
  protegida_ate        date,
  licenca_prevista     date,
  licenca_certa        date,
  licenca_anotada_em   date,
  criado_em            timestamptz not null default clock_timestamp(),
  -- A versão que a pessoa viu na tela sai daqui.
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  constraint ck_prazo_pessoa_dados_contrato check (contrato in ('clt', 'experiencia', 'intermitente')),
  constraint ck_prazo_pessoa_dados_salario check (salario_centavos between 1 and 10000000),
  constraint ck_prazo_pessoa_dados_ferias check (not (nunca_tirou and ultimas_ferias is not null)),
  constraint ck_prazo_pessoa_dados_origem check (
    (admissao is null) = (admissao_origem is null)
    and (contrato is null) = (contrato_origem is null)
    and (salario_centavos is null) = (salario_origem is null)
    and (ultimas_ferias is null and not nunca_tirou) = (ferias_origem is null)
    and coalesce(admissao_origem, 'informado') in ('informado', 'planilha')
    and coalesce(contrato_origem, 'informado') in ('informado', 'planilha')
    and coalesce(salario_origem, 'informado') in ('informado', 'planilha')
    and coalesce(ferias_origem, 'informado') in ('informado', 'planilha')),
  constraint ck_prazo_pessoa_dados_licenca check ((licenca_prevista is null and licenca_certa is null) = (licenca_anotada_em is null))
);
alter table prazo_pessoa_dados enable row level security;

create index if not exists ix_prazo_pessoa_dados_empresa on prazo_pessoa_dados (tenant_id);

create table if not exists prazo_pessoa_convencao (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  -- Como as frases a chamam: "a convenção do Rio".
  nome                 text not null,
  -- O papel guardado em Vencimentos, com o PDF e a ficha que o leitor montou. Nulo: tudo digitado.
  papel_id             uuid references vencimento_papel(id) on delete set null,
  -- O que foi digitado à mão: [{ chave, partes, clausula, pagina }].
  itens                jsonb not null default '[]'::jsonb,
  -- O dia da loja em que foi guardada: a data-base de antes dele não é cobrada.
  guardada_em          date not null,
  -- "Conferi campo a campo". `conferida_resumo` é a assinatura do que foi conferido: mudou uma cláusula, confere de novo.
  conferida_em         timestamptz,
  conferida_por        uuid,
  conferida_por_nome   text,
  conferida_resumo     text,
  -- "A contabilidade confirmou que é esta": quem anotou e quando.
  confirmada_em        timestamptz,
  confirmada_por       uuid,
  confirmada_por_nome  text,
  criado_por           uuid,
  criado_por_nome      text,
  criado_em            timestamptz not null default clock_timestamp(),
  atualizado_em        timestamptz not null default clock_timestamp(),
  atualizado_por       uuid,
  atualizado_por_nome  text,
  apagada_em           timestamptz,
  constraint ck_prazo_pessoa_convencao_nome check (char_length(nome) between 1 and 120),
  constraint ck_prazo_pessoa_convencao_itens check (jsonb_typeof(itens) = 'array'),
  constraint ck_prazo_pessoa_convencao_conferida check ((conferida_em is null) = (conferida_resumo is null))
);
alter table prazo_pessoa_convencao enable row level security;

create index if not exists ix_prazo_pessoa_convencao_empresa on prazo_pessoa_convencao (tenant_id) where apagada_em is null;
-- Um papel é uma convenção só.
create unique index if not exists uq_prazo_pessoa_convencao_papel
  on prazo_pessoa_convencao (papel_id) where papel_id is not null and apagada_em is null;

create table if not exists prazo_pessoa_convencao_loja (
  unidade_id     uuid primary key references unidade(id) on delete cascade,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  convencao_id   uuid not null references prazo_pessoa_convencao(id) on delete cascade,
  desde          timestamptz not null default clock_timestamp()
);
alter table prazo_pessoa_convencao_loja enable row level security;

create index if not exists ix_prazo_pessoa_convencao_loja_convencao on prazo_pessoa_convencao_loja (tenant_id, convencao_id);

create table if not exists prazo_pessoa_evento (
  id               uuid primary key default gen_random_uuid(),
  -- A ordem em que aconteceu: dois na mesma transação não empatam.
  ordem            bigint generated always as identity,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  -- De quem é o prazo. O reajuste é da convenção, e não de uma pessoa.
  colaborador_id   uuid references colaborador(id) on delete cascade,
  convencao_id     uuid references prazo_pessoa_convencao(id) on delete cascade,
  tipo             text not null,
  -- O prazo e a vez dele: o "já fiz" de um ano não vale para o seguinte.
  chave            text not null,
  acao             text not null,
  -- O dia do que foi feito: a conta chegou, o pagamento saiu, o primeiro dia das férias. `ate`: até quando foi adiado ou renovado, ou
  -- o último dia das férias.
  dia              date,
  ate              date,
  -- Do recado: sobre o que era. O texto que saiu não fica guardado.
  assunto          text,
  -- Dos dados completados: quais, sem os valores.
  campos           text[],
  -- A linha que esta desfaz.
  desfaz           uuid references prazo_pessoa_evento(id) on delete cascade,
  -- A repetição da rede: o mesmo pedido não grava duas vezes.
  pedido           uuid,
  -- O que fala de salário, piso, custo ou proteção: a gerência não recebe nem que aconteceu.
  so_presidente    boolean not null default false,
  quem_id          uuid,
  quem_nome        text,
  perfil           text,
  criado_em        timestamptz not null default clock_timestamp(),
  constraint ck_prazo_pessoa_evento_de_quem check (num_nonnulls(colaborador_id, convencao_id) <= 1),
  constraint ck_prazo_pessoa_evento_tipo check (tipo in
    ('falta', 'exper', 'rescisao', 'afasta', 'pai', 'piso', 'ferias', 'papel', 'pagar', 'base', 'saida', 'convencao')),
  constraint ck_prazo_pessoa_evento_chave check (char_length(chave) between 1 and 120),
  constraint ck_prazo_pessoa_evento_acao check (acao in
    ('feito', 'adiado', 'desfeito', 'renovou', 'segue', 'fica', 'normal', 'encerra', 'conta', 'pago', 'comprovante', 'exame', 'papeis',
     'recado', 'combinou', 'dados', 'protecao', 'licenca', 'guardou', 'mudou', 'conferiu', 'confirmou', 'apagou')),
  constraint ck_prazo_pessoa_evento_ate check (ate is null or acao in ('adiado', 'combinou', 'renovou')),
  constraint ck_prazo_pessoa_evento_adiado check (acao <> 'adiado' or ate is not null),
  constraint ck_prazo_pessoa_evento_assunto check ((acao = 'recado') = (assunto is not null)
    and (assunto is null or assunto in ('dados', 'renovacao', 'encerramento', 'rescisao', 'previdencia', 'piso', 'ferias', 'custo', 'convencao'))),
  constraint ck_prazo_pessoa_evento_campos check (campos is null or (acao in ('dados', 'licenca')
    and campos <@ array['admissao', 'contrato', 'salario', 'ferias', 'prevista', 'certa']::text[])),
  constraint ck_prazo_pessoa_evento_desfaz check ((acao = 'desfeito') = (desfaz is not null))
);
alter table prazo_pessoa_evento enable row level security;

-- Os de cada pessoa e os de cada convenção, na ordem.
create index if not exists ix_prazo_pessoa_evento_pessoa on prazo_pessoa_evento (tenant_id, colaborador_id, ordem) where colaborador_id is not null;
create index if not exists ix_prazo_pessoa_evento_convencao on prazo_pessoa_evento (tenant_id, convencao_id, ordem) where convencao_id is not null;
-- Uma linha só se desfaz uma vez.
create unique index if not exists uq_prazo_pessoa_evento_desfaz on prazo_pessoa_evento (desfaz) where desfaz is not null;
create unique index if not exists uq_prazo_pessoa_evento_pedido on prazo_pessoa_evento (tenant_id, pedido) where pedido is not null;

create or replace function prazo_pessoa_evento_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception 'prazo_pessoa_evento: o histórico não muda depois de gravado';
end;
$$;

create or replace trigger trg_prazo_pessoa_evento_so_acrescenta
  before update on prazo_pessoa_evento
  for each row execute function prazo_pessoa_evento_so_acrescenta();

create table if not exists prazo_pessoa_comprovante (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  -- A mesma chave da rescisão nos eventos: uma pessoa que voltou e saiu de novo tem dois.
  chave              text not null,
  arquivo            bytea not null,
  arquivo_nome       text not null,
  arquivo_mime       text not null,
  arquivo_bytes      integer not null,
  arquivo_sha256     text not null,
  enviado_por        uuid,
  enviado_por_nome   text,
  enviado_em         timestamptz not null default clock_timestamp(),
  constraint ck_prazo_pessoa_comprovante_mime check (arquivo_mime in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  constraint ck_prazo_pessoa_comprovante_tamanho check (octet_length(arquivo) between 1 and 10485760)
);
alter table prazo_pessoa_comprovante enable row level security;

create unique index if not exists uq_prazo_pessoa_comprovante_chave on prazo_pessoa_comprovante (tenant_id, chave);

create table if not exists prazo_pessoa_ferias (
  id                   uuid primary key default gen_random_uuid(),
  tenant_id            uuid not null references empresa(id) on delete cascade,
  colaborador_id       uuid not null references colaborador(id) on delete cascade,
  -- As férias na Escala.
  dia_especial_id      uuid not null references dia_especial(id) on delete cascade,
  -- Qual dos períodos de 12 meses da pessoa: o primeiro é o zero.
  periodo              smallint not null,
  comeca               date not null,
  termina              date not null,
  dias                 smallint not null,
  combinada_por        uuid,
  combinada_por_nome   text,
  combinada_em         timestamptz not null default clock_timestamp(),
  desfeita_em          timestamptz,
  desfeita_por         uuid,
  desfeita_por_nome    text,
  constraint ck_prazo_pessoa_ferias_periodo check (periodo between 0 and 80),
  constraint ck_prazo_pessoa_ferias_dias check (dias >= 1 and termina = comeca + (dias - 1))
);
alter table prazo_pessoa_ferias enable row level security;

-- As férias na Escala são de um combinado só. Duas no mesmo dia não se impedem por índice: se a Escala tirar ou mudar as férias por lá, o
-- registro daqui fica, e a mesma data tem de poder ser combinada de novo. Quem impede é a gravação, que confere a Escala na vez da empresa.
create unique index if not exists uq_prazo_pessoa_ferias_escala on prazo_pessoa_ferias (dia_especial_id) where desfeita_em is null;
create index if not exists ix_prazo_pessoa_ferias_pessoa on prazo_pessoa_ferias (tenant_id, colaborador_id);

create table if not exists prazo_pessoa_ajuste (
  tenant_id              uuid primary key references empresa(id) on delete cascade,
  -- Quantos dias antes do 45º e do 90º dia sai o primeiro aviso da experiência.
  aviso_experiencia      smallint not null default 10,
  -- Quantos dias antes do último dia do papel sai o primeiro aviso das férias.
  primeiro_aviso_ferias  smallint not null default 90,
  -- Com quantos dias somados o afastamento entra na lista.
  afastamento_com        smallint not null default 13,
  lembrar_reajuste       boolean not null default true,
  mostrar_meses          boolean not null default true,
  -- Pessoas de férias ao mesmo tempo, por loja. Zero = sem limite.
  ferias_juntas          smallint not null default 1,
  gerencia_ve            boolean not null default true,
  preparar_recado        boolean not null default true,
  atualizado_em          timestamptz not null default clock_timestamp(),
  atualizado_por         uuid,
  atualizado_por_nome    text,
  constraint ck_prazo_pessoa_ajuste_experiencia check (aviso_experiencia in (3, 10, 15)),
  constraint ck_prazo_pessoa_ajuste_ferias check (primeiro_aviso_ferias in (60, 90, 120)),
  constraint ck_prazo_pessoa_ajuste_afastamento check (afastamento_com in (10, 13)),
  constraint ck_prazo_pessoa_ajuste_juntas check (ferias_juntas in (0, 1, 2))
);
alter table prazo_pessoa_ajuste enable row level security;

create table if not exists prazo_pessoa_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default clock_timestamp(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table prazo_pessoa_pin enable row level security;

-- A separação por empresa (mig 615): a regra de cada tabela nova. No servidor da loja a função não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('prazo_pessoa_dados', 19), ('prazo_pessoa_convencao', 20), ('prazo_pessoa_convencao_loja', 4), ('prazo_pessoa_evento', 19),
         ('prazo_pessoa_comprovante', 12), ('prazo_pessoa_ferias', 14), ('prazo_pessoa_ajuste', 12), ('prazo_pessoa_pin', 5)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 5 from pg_indexes x
         where x.schemaname = current_schema()
           and x.indexname in ('uq_prazo_pessoa_convencao_papel', 'uq_prazo_pessoa_evento_desfaz', 'uq_prazo_pessoa_evento_pedido',
                               'uq_prazo_pessoa_comprovante_chave', 'uq_prazo_pessoa_ferias_escala'))
union all
select 'o gatilho do histórico que só cresce',
       exists (select 1 from pg_trigger g where g.tgname = 'trg_prazo_pessoa_evento_so_acrescenta' and g.tgrelid = to_regclass('prazo_pessoa_evento'))
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as oito tabelas têm a regra dela.
select 'a regra por empresa nas oito tabelas',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 8 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
