-- @cloud-only
-- 613 — CONTAS A PAGAR: CONFERIR QUEM RECEBE E SEGURAR (fase C1, só o servidor; protótipo `mockups/regem-contas-a-pagar.html`,
-- decisões CB-1 a CB-15 com a recomendada). A 612 é das notas de compra pela SEFAZ, de outra frente.
--
-- O código de barras certo não prova quem recebe: o boleto falso também confere. Por isso a cobrança passa a ser comparada com
-- como cada um recebe de verdade ANTES de virar conta a pagar. O que não confere fica SEGURADO, com o motivo, e nada é lançado.
--
-- `fornecedor_recebe` — como cada fornecedor recebe: o CNPJ, o banco, a agência, a conta e a chave Pix, e o telefone e o e-mail do
--   cadastro (é no número daqui que a pessoa liga para conferir). Nasce como RETRATO do cadastro (`confirmado_em` nulo) e só muda
--   com o PIN de aprovação (CB-7): o CNPJ ou o telefone mudado em outro lugar aparece como diferença, nunca vira o certo sozinho.
--   A conta e a chave Pix ficam CIFRADAS (o banco recusa o texto em claro); a tela, a trilha e a auditoria só veem a máscara.
-- `fornecedor_recebe_historico` — cada mudança dela: quem, quando, de, para (mascarados), com quem falou. Só acréscimo.
-- `quem_cobra` — "Quem cobra de verdade": como cada um cobra, e por onde. `tenant_id` nulo = linha da DMS, com a fonte e o dia em
--   que foi lida (CB-14); com a empresa = a linha que a loja incluiu, com o PIN.
-- `conta_todo_mes` — as contas de todo mês de cada loja (CB-8): luz, água, gás e internet já nascem; o dia é aprendido das contas
--   que chegaram (`dia` só guarda o que a pessoa disse).
-- `conta_pagar` — cada cobrança que chegou: quem cobra, quem recebe, o que foi comparado e a situação:
--     segurada   não confere; nada foi lançado e só o presidente libera (CB-3);
--     conferir   falta o "sim" de alguém, com o PIN (CB-4);
--     lancada    virou `titulo_financeiro` (`titulo_id`) — a situação de vencida, vence logo ou paga sai do título;
--     descartada não é conta (com o motivo, guardada para o caso de a mesma cobrança voltar);
--     desfeita   foi lançada e saiu.
--   A mesma cobrança por dois caminhos é uma linha só: `identidade` é o código de barras, ou o resumo do Pix de cobrança.
-- `conta_pagar_evento` — "O que aconteceu" com cada conta. Só acréscimo.
-- `conta_pagar_baixa` — a prova de cada baixa (CB-5, CB-6): esperando o comprovante ("Já paguei"), feita pelo extrato, com o PIN ou
--   pelo cupom, e desfeita. A linha do extrato fica copiada aqui, como prova.
-- `conta_pagar_pin` — o teto de PIN errado de cada pessoa em cada coisa, reservado na mesma instrução que confere. O PIN nunca é
--   gravado.
-- `conta_pagar_ajuste` — desde quando a conferência vale nesta empresa: a conta de antes não é julgada.
--
-- `titulo_financeiro` e `fornecedor` sincronizam com o servidor da loja: NADA novo neles. Tudo o que é da conferência mora aqui.
--
-- ⚠️ SÓ NUVEM (CB-15): o servidor da loja pula o arquivo inteiro (as nove tabelas ficam em SO_NUVEM no sync-daemon). Idempotente;
-- nada que apague objeto (LIC-171): gatilho por `create or replace trigger`. RLS ligada e SEM política: só a API lê.
set local lock_timeout = '5s';

create table if not exists conta_pagar_ajuste (
  tenant_id  uuid primary key references empresa(id) on delete cascade,
  ligada_em  timestamptz not null default clock_timestamp()
);
alter table conta_pagar_ajuste enable row level security;

create table if not exists fornecedor_recebe (
  fornecedor_id        uuid primary key references fornecedor(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  cnpj                 text,
  telefone             text,
  email                text,
  banco                text,
  agencia              text,
  conta                text,
  conta_mascara        text,
  pix_tipo             text,
  pix                  text,
  pix_mascara          text,
  -- Nulo = o retrato do cadastro; com data = alguém confirmou, com o PIN.
  confirmado_em        timestamptz,
  confirmado_por       uuid,
  confirmado_por_nome  text,
  criado_em            timestamptz not null default clock_timestamp(),
  updated_at           timestamptz not null default clock_timestamp(),
  constraint ck_fornecedor_recebe_banco check (banco is null or banco ~ '^[0-9]{3}$'),
  constraint ck_fornecedor_recebe_pix_tipo check (pix_tipo is null or pix_tipo in ('cnpj', 'email', 'telefone', 'aleatoria', 'nao_tem')),
  constraint ck_fornecedor_recebe_conta_cifrada check (conta is null or conta ~ '^v[0-9]+:'),
  constraint ck_fornecedor_recebe_pix_cifrado check (pix is null or pix ~ '^v[0-9]+:')
);
alter table fornecedor_recebe enable row level security;
create index if not exists ix_fornecedor_recebe_empresa on fornecedor_recebe (tenant_id, cnpj);

create table if not exists fornecedor_recebe_historico (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  fornecedor_id   uuid not null references fornecedor(id) on delete cascade,
  o_que           text not null,
  -- [{ campo, de, para }] — a conta e a chave Pix sempre mascaradas.
  mudancas        jsonb not null default '[]'::jsonb,
  liguei          boolean not null default false,
  telefone_usado  text,
  falou_com       text,
  quem_id         uuid,
  quem_nome       text,
  perfil          text,
  criado_em       timestamptz not null default clock_timestamp(),
  constraint ck_fornecedor_recebe_historico_o_que check (o_que in ('recebe', 'contato'))
);
alter table fornecedor_recebe_historico enable row level security;
create index if not exists ix_fornecedor_recebe_historico on fornecedor_recebe_historico (fornecedor_id, criado_em desc, id);

create table if not exists quem_cobra (
  id                uuid primary key default gen_random_uuid(),
  -- Nulo = linha da DMS (vale para todas as lojas).
  tenant_id         uuid references empresa(id) on delete cascade,
  chave             text,
  nome              text not null,
  -- Como o nome aparece na cobrança: sem acento, em minúsculas, palavra inteira.
  termos            text[] not null default '{}',
  como_cobra        text,
  -- Os 3 primeiros números do boleto dele.
  banco             text,
  -- Por onde ele cobra (as linhas da loja).
  canal             text,
  -- O que ele nunca faz: a frase da pessoa, e os caminhos por onde nunca cobra (mensagem, telefone, email, pix, correio).
  nunca             text,
  nunca_por         text[] not null default '{}',
  -- A cobrança que não existe mais: chegou, não é de verdade.
  acabou_em         date,
  -- Onde a regra vale; nulo = em qualquer cidade.
  uf                text,
  codigo_municipio  integer,
  municipio         text,
  -- Da DMS: [{ codigo, texto, url }]. Da loja: a frase de quem incluiu.
  fontes            jsonb not null default '[]'::jsonb,
  como_sabe         text,
  conferida_em      date,
  criado_por        uuid,
  criado_por_nome   text,
  mudado_por        uuid,
  mudado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default clock_timestamp(),
  constraint ck_quem_cobra_dono check ((tenant_id is null) = (chave is not null)),
  constraint ck_quem_cobra_banco check (banco is null or banco ~ '^[0-9]{3}$'),
  constraint ck_quem_cobra_canal check (canal is null or canal in ('boleto_papel', 'boleto_portal', 'debito_automatico', 'boleto_email'))
);
alter table quem_cobra enable row level security;
create unique index if not exists uq_quem_cobra_dms on quem_cobra (chave) where tenant_id is null;
create unique index if not exists uq_quem_cobra_loja on quem_cobra (tenant_id, lower(btrim(nome))) where tenant_id is not null;

create table if not exists conta_todo_mes (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  tipo             text not null,
  nome             text not null,
  -- De quem ela vem: aprendido da conta que chegou.
  empresa          text,
  cnpj             text,
  codigo_empresa   text,
  -- O dia dito por quem incluiu; nulo = o Regem aprende das contas que chegaram.
  dia              integer,
  corta            boolean not null default false,
  de_fabrica       boolean not null default false,
  -- "Não vem mais": sai da lista e para de ser esperada.
  tirada_em        timestamptz,
  tirada_por       uuid,
  tirada_por_nome  text,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp(),
  constraint ck_conta_todo_mes_tipo check (tipo in ('luz', 'agua', 'gas', 'internet', 'outra')),
  constraint ck_conta_todo_mes_dia check (dia is null or dia between 1 and 31)
);
alter table conta_todo_mes enable row level security;
-- Luz, água, gás e internet nascem uma vez em cada loja.
create unique index if not exists uq_conta_todo_mes_de_fabrica on conta_todo_mes (unidade_id, tipo) where de_fabrica;
create index if not exists ix_conta_todo_mes_loja on conta_todo_mes (tenant_id, unidade_id);

create table if not exists conta_pagar (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid references unidade(id) on delete cascade,
  situacao            text not null,
  -- Por onde chegou: foto, mensagem, email, dda, recebimento, compra, digitada, servidor_da_loja.
  origem              text not null,
  -- O recebimento ou a compra de onde a conta nasceu.
  origem_id           uuid,
  -- A cobrança.
  quem                text not null,
  descricao           text not null,
  categoria           text,
  valor_centavos      bigint,
  vencimento          date,
  recorrencia         text not null default 'nenhuma',
  tipo_cobranca       text not null default 'sem_codigo',
  identidade          text,
  codigo_barras       text,
  linha_digitavel     text,
  banco               text,
  -- Quem recebe, como está na cobrança. O CPF só mascarado; a chave Pix, cifrada, com a máscara ao lado. `recebe_pix_tipo` diz que
  -- tipo de chave é (`cobranca` = o Pix que só traz o endereço, sem a chave), e `recebe_pix_nome`, o nome de quem recebe por ele.
  recebe_nome         text,
  recebe_cnpj         text,
  recebe_documento    text,
  recebe_pix_tipo     text,
  recebe_pix          text,
  recebe_pix_mascara  text,
  recebe_pix_nome     text,
  -- Com quem foi comparada.
  fornecedor_id       uuid references fornecedor(id) on delete set null,
  achado_por          text,
  quem_cobra_id       uuid references quem_cobra(id) on delete set null,
  todo_mes_id         uuid references conta_todo_mes(id) on delete set null,
  -- O resultado da conferência: os motivos e o que foi comparado, em dados (o texto sai na leitura, sem o valor de quem não vê).
  porque              text,
  motivos             jsonb not null default '[]'::jsonb,
  comparacao          jsonb not null default '[]'::jsonb,
  conferida_em        timestamptz,
  documento_id        uuid,
  titulo_id           uuid references titulo_financeiro(id) on delete set null,
  foto_ref            text,
  mandada_por         uuid,
  mandada_por_nome    text,
  mandada_perfil      text,
  mandada_em          timestamptz not null default clock_timestamp(),
  -- Como entrou nas contas: pin, sozinha (D-AG-62), recebimento, liberada.
  lancada_como        text,
  lancada_por         uuid,
  lancada_por_nome    text,
  lancada_em          timestamptz,
  liberada_por        uuid,
  liberada_por_nome   text,
  liberada_em         timestamptz,
  liberada_motivo     text,
  liberada_liguei     text,
  saiu_por            uuid,
  saiu_por_nome       text,
  saiu_em             timestamptz,
  saiu_motivo         text,
  -- O aviso de corte (quem grava é a fase C3): a data do aviso, quando chegou, a primeira data possível do corte e o último dia
  -- seguro para pagar.
  corte_aviso_em      date,
  corte_recebido_em   date,
  corte_a_partir_de   date,
  corte_ultimo_dia    date,
  criado_em           timestamptz not null default clock_timestamp(),
  updated_at          timestamptz not null default clock_timestamp(),
  constraint ck_conta_pagar_situacao check (situacao in ('segurada', 'conferir', 'lancada', 'descartada', 'desfeita')),
  constraint ck_conta_pagar_tipo check (tipo_cobranca in ('boleto', 'arrecadacao', 'pix', 'sem_codigo')),
  constraint ck_conta_pagar_valor check (valor_centavos is null or valor_centavos > 0),
  constraint ck_conta_pagar_banco check (banco is null or banco ~ '^[0-9]{3}$'),
  constraint ck_conta_pagar_pix_cifrado check (recebe_pix is null or recebe_pix ~ '^v[0-9]+:')
);
alter table conta_pagar enable row level security;

-- A mesma cobrança é uma linha só, por qualquer caminho.
create unique index if not exists uq_conta_pagar_identidade on conta_pagar (tenant_id, identidade) where identidade is not null;
-- Cada título tem no máximo uma conta conferida.
create unique index if not exists uq_conta_pagar_titulo on conta_pagar (titulo_id) where titulo_id is not null;
-- A lista: as que ainda não são conta (seguradas e a conferir).
create index if not exists ix_conta_pagar_abertas on conta_pagar (tenant_id, vencimento) where situacao in ('segurada', 'conferir');
-- As últimas contas do mesmo fornecedor (a média) e os bancos dos boletos pagos dele.
create index if not exists ix_conta_pagar_fornecedor on conta_pagar (tenant_id, fornecedor_id, mandada_em desc) where fornecedor_id is not null;
-- As chegadas de cada conta de todo mês.
create index if not exists ix_conta_pagar_todo_mes on conta_pagar (todo_mes_id, mandada_em desc) where todo_mes_id is not null;
create index if not exists ix_conta_pagar_documento on conta_pagar (documento_id) where documento_id is not null;

create table if not exists conta_pagar_evento (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references empresa(id) on delete cascade,
  conta_id    uuid not null references conta_pagar(id) on delete cascade,
  acao        text not null,
  quem_id     uuid,
  quem_nome   text,
  perfil      text,
  detalhe     jsonb not null default '{}'::jsonb,
  criado_em   timestamptz not null default clock_timestamp()
);
alter table conta_pagar_evento enable row level security;
create index if not exists ix_conta_pagar_evento_conta on conta_pagar_evento (conta_id, criado_em, id);

create table if not exists conta_pagar_baixa (
  id                       uuid primary key default gen_random_uuid(),
  tenant_id                uuid not null references empresa(id) on delete cascade,
  conta_id                 uuid not null references conta_pagar(id) on delete cascade,
  titulo_id                uuid not null references titulo_financeiro(id) on delete cascade,
  situacao                 text not null,
  -- "Já paguei": quem disse, quando e por onde. A conta para de avisar e a baixa espera a prova.
  ja_paguei_por            uuid,
  ja_paguei_por_nome       text,
  ja_paguei_em             timestamptz,
  ja_paguei_onde           text,
  -- A prova da baixa feita.
  prova                    text,
  lancamento_id            uuid,
  valor_centavos           bigint,
  pago_em                  date,
  comprovante_ref          text,
  feita_por                uuid,
  feita_por_nome           text,
  feita_em                 timestamptz,
  -- A linha do extrato (Banco e repasses), copiada: a prova não muda se o extrato for corrigido depois.
  banco_lancamento_id      uuid,
  extrato_descricao        text,
  extrato_data             date,
  extrato_valor_centavos   bigint,
  extrato_achado_em        timestamptz,
  desfeita_por             uuid,
  desfeita_por_nome        text,
  desfeita_em              timestamptz,
  criado_em                timestamptz not null default clock_timestamp(),
  updated_at               timestamptz not null default clock_timestamp(),
  constraint ck_conta_pagar_baixa_situacao check (situacao in ('esperando', 'feita', 'desfeita')),
  constraint ck_conta_pagar_baixa_prova check (prova is null or prova in ('extrato', 'pin', 'cupom')),
  -- Baixa feita sem prova não existe.
  constraint ck_conta_pagar_baixa_feita check (situacao <> 'feita' or (prova is not null and lancamento_id is not null and valor_centavos > 0 and pago_em is not null))
);
alter table conta_pagar_baixa enable row level security;
-- Um "esperando o comprovante" por título; cada lançamento do caixa tem uma prova só; e cada linha do extrato fecha uma conta só.
create unique index if not exists uq_conta_pagar_baixa_esperando on conta_pagar_baixa (titulo_id) where situacao = 'esperando';
create unique index if not exists uq_conta_pagar_baixa_lancamento on conta_pagar_baixa (lancamento_id) where lancamento_id is not null;
create unique index if not exists uq_conta_pagar_baixa_extrato on conta_pagar_baixa (banco_lancamento_id) where situacao = 'feita' and banco_lancamento_id is not null;
create index if not exists ix_conta_pagar_baixa_titulo on conta_pagar_baixa (titulo_id, criado_em desc);

create table if not exists conta_pagar_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default clock_timestamp(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table conta_pagar_pin enable row level security;

-- As duas trilhas só crescem: nenhuma linha muda depois de gravada (a empresa apagada leva a trilha junto).
create or replace function conta_pagar_so_acrescenta() returns trigger
language plpgsql as $$
begin
  raise exception '%: a trilha não muda depois de gravada', tg_table_name;
end;
$$;

create or replace trigger trg_conta_pagar_evento_so_acrescenta
  before update on conta_pagar_evento
  for each row execute function conta_pagar_so_acrescenta();
create or replace trigger trg_fornecedor_recebe_historico_so_acrescenta
  before update on fornecedor_recebe_historico
  for each row execute function conta_pagar_so_acrescenta();

-- ── A carga da DMS: as linhas de "Quem cobra de verdade" ─────────────────────────────────────────────────────────────────────
-- Lidas na fonte oficial em 14/12/2026 (os códigos AE são os do plano dos agentes). Conferidas a cada 180 dias.
insert into quem_cobra
  (tenant_id, chave, nome, termos, como_cobra, banco, nunca, nunca_por, acabou_em, uf, codigo_municipio, municipio, fontes, conferida_em, criado_por_nome)
values
  (null, 'ecad', 'Ecad', array['ecad', 'escritorio central de arrecadacao'],
   'Boleto do Bradesco, que começa com 237. Nunca em dinheiro.', '237', 'Nunca recebe em dinheiro.', '{}', null, null, null, null,
   '[{"codigo": "AE-9", "texto": "Ecad, serviços ao usuário: o boleto é sempre emitido pelo Bradesco e o código começa com os dígitos 237", "url": "https://www4.ecad.org.br/servicos-ao-usuario/"},
     {"codigo": "AE-10", "texto": "Ecad, Regulamento de Arrecadação, revisão de 10/08/2026, art. 36 (nunca em dinheiro)", "url": "https://www4.ecad.org.br/wp-content/uploads/2026/08/Regulamento-de-Arrecadacao_ago26.pdf"}]'::jsonb,
   date '2026-12-14', 'Distribuição'),
  (null, 'vigilancia-rio', 'Vigilância Sanitária do Rio', array['vigilancia sanitaria', 'licenciamento sanitario'],
   'Não cobra por mensagem, telefone nem e-mail.', null, 'Não entra em contato por mensagem, telefone nem e-mail para cobrar taxa.',
   array['mensagem', 'telefone', 'email'], null, 'RJ', 3304557, 'Rio de Janeiro',
   '[{"codigo": "AE-5", "texto": "Vigilância Sanitária do Rio, licenciamento sanitário: não entra em contato por mensagem, telefone ou e-mail para realizar cobrança de taxas", "url": "https://vigilanciasanitaria.prefeitura.rio/licenciamento-sanitario/"}]'::jsonb,
   date '2026-12-14', 'Distribuição'),
  (null, 'sao-paulo-tfe', 'Prefeitura de São Paulo, TFE', array['tfe', 'taxa de fiscalizacao de estabelecimento', 'taxa de fiscalizacao de estabelecimentos'],
   'O boleto da TFE não vem pelo correio.', null, 'Não manda o boleto pelo correio.',
   array['correio'], null, 'SP', 3550308, 'São Paulo',
   '[{"codigo": "AE-11", "texto": "Prefeitura de São Paulo, Taxas Mobiliárias: a TFE não vem mais pelo correio", "url": "https://prefeitura.sp.gov.br/web/fazenda/servicos/taxas/"}]'::jsonb,
   date '2026-12-14', 'Distribuição'),
  (null, 'sao-paulo-tfa', 'Prefeitura de São Paulo, TFA', array['tfa', 'taxa de fiscalizacao de anuncio', 'taxa de fiscalizacao de anuncios'],
   'A TFA acabou em 2023: cobrança dela não é de verdade.', null, 'Não existe mais.',
   '{}', date '2023-01-01', 'SP', 3550308, 'São Paulo',
   '[{"codigo": "AE-11", "texto": "Prefeitura de São Paulo, Taxas Mobiliárias: a TFA acabou em 01/01/2023", "url": "https://prefeitura.sp.gov.br/web/fazenda/servicos/taxas/"}]'::jsonb,
   date '2026-12-14', 'Distribuição')
on conflict do nothing;

do $$
declare
  t text;
begin
  foreach t in array array['conta_pagar_ajuste', 'fornecedor_recebe', 'fornecedor_recebe_historico', 'quem_cobra', 'conta_todo_mes',
                           'conta_pagar', 'conta_pagar_evento', 'conta_pagar_baixa', 'conta_pagar_pin'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '613: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A regra da separação por empresa nas tabelas novas (mig 615). No banco onde a função ainda não existe, não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- Conferência (no mesmo Run): as nove tabelas (com RLS), as colunas, os índices, os gatilhos e as linhas da DMS.
with minhas(nome) as (
  values ('conta_pagar_ajuste'), ('fornecedor_recebe'), ('fornecedor_recebe_historico'), ('quem_cobra'), ('conta_todo_mes'),
         ('conta_pagar'), ('conta_pagar_evento'), ('conta_pagar_baixa'), ('conta_pagar_pin')
)
select 'tabela' as o_que, c.relname::text as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname in (select nome from minhas) and c.relkind = 'r'
union all
select 'colunas', table_name::text, count(*)::text
  from information_schema.columns
 where table_schema = current_schema() and table_name in (select nome from minhas)
 group by table_name
union all
select 'indice', indexname::text, tablename::text
  from pg_indexes
 where schemaname = current_schema() and tablename in (select nome from minhas)
union all
select 'gatilho', trigger_name::text, event_object_table::text
  from information_schema.triggers
 where trigger_schema = current_schema() and event_object_table in (select nome from minhas)
union all
select 'linha da DMS', chave, coalesce(conferida_em::text, 'sem conferência')
  from quem_cobra where tenant_id is null
 order by 1, 2;
