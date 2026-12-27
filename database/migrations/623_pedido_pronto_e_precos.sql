-- @cloud-only
-- 623 — O PEDIDO PRONTO, O PREÇO DE CADA INSUMO, O ENVIO E A COTAÇÃO (fases F1 a F3 de "Compras e fornecedores"; protótipo
-- `mockups/regem-compras-e-fornecedores.html`, CF-1 a CF-15 na opção recomendada — a terceira peça da AG10 do plano do ecossistema
-- de agentes). O Regem vê o que acaba antes da entrega seguinte de cada fornecedor e deixa o pedido pronto; só manda depois que a pessoa
-- digita "enviar" e o número. Cobrar o que chegou diferente é da fase seguinte, na mesma numeração.
--
-- O consumo, o saldo, o mínimo, as embalagens e as notas NÃO se copiam: saem dos movimentos e do cadastro na hora da conta. Aqui fica
-- só o que a pessoa disse, o rascunho que ela viu e o preço público do mercado.
--
-- compra_ajuste — os ajustes de Configurações › Compras, um por empresa. Sem a linha, ou com `versao` 0, ninguém salvou nada ainda e
-- valem os de fábrica (os `default` daqui). `teto_dia_centavos`: quanto cada loja manda por dia só com o "enviar" e o número; 0 = sem
-- teto, e todo pedido pede também o PIN de aprovação. `ultimo_numero`: o contador dos rascunhos da empresa. Só cresce, também quando um
-- rascunho é apagado com o fornecedor dele: o número de uma mensagem velha nunca aponta para outro.
--
-- compra_fornecedor — os dias em que cada fornecedor entrega, a hora e até quando ele recebe o pedido. Fica FORA de `fornecedor`
-- porque ele sincroniza com o servidor da loja: a coluna nova teria de existir dos dois lados e subiria vazia da loja que ainda não
-- atualizou, apagando o que se escreveu na nuvem. `dias`: 0 = domingo … 6 = sábado. A véspera da entrega é o último dia de pedir.
-- `aceite_em`: o dia em que ele disse que aceita receber pelo WhatsApp da loja, e `aceite_chave`, em qual número: trocado o telefone no
-- cadastro, o "sim" do antigo não vale para o novo. A linha que nasce só do aceite tem `versao` 0 (a versão é a dos dias de entrega).
--
-- compra_insumo — o que a pessoa disse de cada insumo: qual produto da Conab é ele (a ligação é proposta, e sem o "é este" o mercado
-- não entra na conta; `nenhum` = não tem preço público) e "um fornecedor só, de propósito", que volta a perguntar em `um_so_ate`.
--
-- compra_cotacao — um insumo que a loja quer cotar, e quanto. Uma aberta por insumo e loja. O texto que vai a cada fornecedor é um
-- `compra_rascunho` de `tipo` 'cotacao'. Fecha quando vira pedido, quando a pessoa encerra ou em `vence_em`. `chave`: a repetição do
-- mesmo toque devolve a mesma cotação.
--
-- compra_rascunho — o pedido pronto de um fornecedor para uma loja, ou o texto da cotação para um fornecedor. `numero` sai do contador da
-- empresa e nunca volta a ser usado: é o que a pessoa digita ("enviar 4"). `versao` sobe a cada mudança do que vai: quem age diz qual viu.
-- `mexido_em`: alguém mudou as quantidades, e a conta não passa mais por cima. `situacao` do pedido: `aberto`; `virou_pedido` (foi para
-- Estoque › Pedidos, em `compra_lista_id`, e quem manda é a pessoa); `enviado` (o Regem mandou); `passou` (a hora de pedir passou);
-- `sem_itens` (a conta nova não pede nada); `descartado`. A da cotação: `aberto`, `enviado` ou `descartado`. `pediu_em`: passa do teto, e
-- quem não pode mandar pediu ao presidente. `cotacao_id`: a cotação de que o texto faz parte, ou de que o pedido nasceu. `dados`: na cotação,
-- a proposta que a pessoa conferiu. `tipo` já traz os da fase seguinte, na mesma numeração.
--
-- compra_rascunho_item — cada insumo do rascunho, também o que ficou de fora (quantidade zero), com a conta como a pessoa a viu.
-- Tudo na UNIDADE DO ESTOQUE; `embalagens` é o que ela lê e muda. Um insumo está em UM rascunho aberto por loja (`vale`, com índice
-- único): dois rascunhos nunca prometem o mesmo saldo.
--
-- compra_rascunho_loja — quando a conta de cada loja foi feita e quando se faz de novo: a rotina olha a hora gravada, e não o relógio
-- do processo, que recomeça a cada publicação. Nasce quando a empresa diz o primeiro dia de entrega.
--
-- compra_envio — cada mensagem que alguém mandou pelo Regem, com o texto, quem recebe e o canal como foram. A linha nasce ANTES do
-- envio, na transação que confere o teto do dia, e o `id` dela vai ao provedor do e-mail, que com ele não entrega duas vezes.
-- `situacao`: `mandando`; `mandado`; `nao_saiu` (o provedor recusou; o motivo ao lado); `nao_sei` (a resposta do provedor se perdeu: nada
-- sai de novo sozinho, e a pessoa confere com o fornecedor); `nao_entregue` (a Meta aceitou e depois avisou que não entregou). Um só de pé
-- por rascunho. `tentativa`: a repetição do mesmo toque. `valor_centavos`: o que conta no teto do `dia` da loja; vazio na cotação.
-- `email` e `telefone`: o contato do cadastro naquela hora, para saber se mudou. `respostas`: o que o fornecedor escreveu, só como dado.
--
-- compra_pin — o teto de PIN errado de cada pessoa em cada coisa, reservado na mesma instrução que confere. O PIN nunca é gravado.
--
-- conab_preco e conab_leitura — o preço público do mercado (os arquivos da Conab), por estado e por semana, e a situação da leitura de
-- cada arquivo. Dado de fora, sem empresa: uma leitura por dia para o Regem inteiro. A tela da loja só lê.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon), e os dois índices novos de
-- `movimento_estoque` servem só às leituras daqui. NUVEM antes do merge. Idempotente; nada que apague objeto (LIC-171). RLS ligada:
-- só a API lê, e o arquivo termina com o bloco da separação por empresa. Cada `alter` logo depois do `create` da tabela, antes dos
-- índices (ERR-539).
--
-- Os índices de `movimento_estoque` seguram a gravação enquanto são criados: menos de um segundo até algumas centenas de milhares de
-- linhas. Com milhões, criar os dois ANTES, fora deste arquivo, com `create index concurrently if not exists` e o mesmo texto.
set local lock_timeout = '5s';

create table if not exists compra_ajuste (
  tenant_id            uuid primary key references empresa(id) on delete cascade,
  -- Desligado: Estoque › Pedidos só sugere o que está abaixo do mínimo, como sempre.
  deixar_pronto        boolean not null default true,
  janela_semanas       smallint not null default 4,
  contar_eventos       boolean not null default true,
  -- A alta da nota menos a do mercado, em pontos.
  avisar_acima_pontos  smallint not null default 5,
  -- A partir de quantas altas seguidas; 0 = não avisar.
  altas_seguidas       smallint not null default 3,
  teto_dia_centavos    bigint not null default 0,
  -- O gerente manda o da loja dele, só dentro do teto.
  gerente_manda        boolean not null default true,
  -- email = e-mail, e WhatsApp se não houver; whatsapp = o contrário; so_email.
  mandar_por           text not null default 'email',
  -- Em quanto tempo de horário comercial o silêncio do fornecedor vira aviso.
  responder_em         text not null default '4h',
  cotar_com            smallint not null default 3,
  ultimo_numero        integer not null default 0,
  versao               integer not null default 0,
  quem_id              uuid,
  quem_nome            text,
  updated_at           timestamptz not null default clock_timestamp(),
  constraint ck_compra_ajuste_janela check (janela_semanas in (2, 4, 8)),
  constraint ck_compra_ajuste_pontos check (avisar_acima_pontos in (3, 5, 10)),
  constraint ck_compra_ajuste_altas check (altas_seguidas in (0, 3, 5)),
  constraint ck_compra_ajuste_teto check (teto_dia_centavos >= 0),
  constraint ck_compra_ajuste_mandar_por check (mandar_por in ('email', 'whatsapp', 'so_email')),
  constraint ck_compra_ajuste_responder_em check (responder_em in ('2h', '4h', '1d')),
  constraint ck_compra_ajuste_cotar_com check (cotar_com in (2, 3))
);
alter table compra_ajuste enable row level security;

create table if not exists compra_fornecedor (
  fornecedor_id    uuid primary key references fornecedor(id) on delete cascade,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  dias             smallint[] not null default '{}',
  entrega_as       time,
  pede_ate         time,
  versao           integer not null default 1,
  quem_id          uuid,
  quem_nome        text,
  updated_at       timestamptz not null default clock_timestamp(),
  aceite_em        date,
  aceite_chave     text,
  aceite_por       uuid,
  aceite_por_nome  text,
  constraint ck_compra_fornecedor_dias check (dias <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[] and cardinality(dias) <= 7),
  constraint ck_compra_fornecedor_aceite check ((aceite_em is null) = (aceite_chave is null))
);
alter table compra_fornecedor enable row level security;
create index if not exists ix_compra_fornecedor_empresa on compra_fornecedor (tenant_id);

create table if not exists compra_insumo (
  item_id           uuid primary key references item_estoque(id) on delete cascade,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  mercado_fonte     text,
  mercado_chave     text,
  mercado_nome      text,
  mercado_em        timestamptz,
  mercado_por       uuid,
  mercado_por_nome  text,
  um_so_ate         date,
  um_so_em          timestamptz,
  um_so_por         uuid,
  um_so_por_nome    text,
  updated_at        timestamptz not null default clock_timestamp(),
  constraint ck_compra_insumo_mercado check (
    case when mercado_fonte is null or mercado_fonte = 'nenhum' then mercado_chave is null
         else mercado_fonte in ('semanal', 'ceasa') and mercado_chave is not null end)
);
alter table compra_insumo enable row level security;
create index if not exists ix_compra_insumo_empresa on compra_insumo (tenant_id);

create table if not exists compra_cotacao (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  item_id           uuid not null references item_estoque(id) on delete cascade,
  situacao          text not null default 'aberta',
  versao            integer not null default 1,
  -- Quanto comprar, na unidade do estoque de quando ela nasceu.
  quantidade        numeric not null,
  unidade           text not null,
  -- Em que se pergunta o preço ("kg", "caixa"), e quantas unidades do estoque a medida traz.
  medida            text not null,
  medida_fator      numeric not null,
  chave             uuid not null,
  criada_em         timestamptz not null default clock_timestamp(),
  criada_por        uuid,
  criada_por_nome   text,
  vence_em          timestamptz not null,
  fechada_em        timestamptz,
  fechada_por       uuid,
  fechada_por_nome  text,
  constraint ck_compra_cotacao_situacao check (
    situacao in ('aberta', 'virou_pedido', 'encerrada', 'venceu') and (situacao = 'aberta') = (fechada_em is null)),
  constraint ck_compra_cotacao_quantidade check (quantidade > 0 and medida_fator > 0)
);
alter table compra_cotacao enable row level security;
create unique index if not exists uq_compra_cotacao_aberta on compra_cotacao (tenant_id, unidade_id, item_id) where situacao = 'aberta';
create unique index if not exists uq_compra_cotacao_chave on compra_cotacao (tenant_id, chave);
create index if not exists ix_compra_cotacao_vence on compra_cotacao (vence_em) where situacao = 'aberta';

create table if not exists compra_rascunho (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  fornecedor_id     uuid references fornecedor(id) on delete cascade,
  tipo              text not null default 'pedido',
  numero            integer not null,
  situacao          text not null default 'aberto',
  versao            integer not null default 1,
  -- A entrega deste pedido, a seguinte (até a véspera dela ele tem de durar) e o último momento de pedir.
  entrega_em        date,
  entrega_as        time,
  seguinte_em       date,
  limite_dia        date,
  limite_hora       time,
  -- A soma das linhas com preço de nota.
  total_centavos    bigint not null default 0,
  conta_em          timestamptz not null default clock_timestamp(),
  mexido_em         timestamptz,
  mexido_por        uuid,
  mexido_por_nome   text,
  pediu_em          timestamptz,
  pediu_por         uuid,
  pediu_por_nome    text,
  compra_lista_id   uuid references compra_lista(id) on delete set null,
  cotacao_id        uuid references compra_cotacao(id) on delete set null,
  dados             jsonb not null default '{}'::jsonb,
  criado_em         timestamptz not null default clock_timestamp(),
  fechado_em        timestamptz,
  fechado_por       uuid,
  fechado_por_nome  text,
  constraint ck_compra_rascunho_tipo check (tipo in ('pedido', 'cotacao', 'cobranca', 'licenca')),
  constraint ck_compra_rascunho_numero check (numero > 0),
  constraint ck_compra_rascunho_dados check (jsonb_typeof(dados) = 'object'),
  constraint ck_compra_rascunho_pedido check (
    tipo <> 'pedido' or (fornecedor_id is not null and entrega_em is not null and seguinte_em is not null and limite_dia is not null
      and seguinte_em > entrega_em
      and situacao in ('aberto', 'virou_pedido', 'enviado', 'passou', 'sem_itens', 'descartado')
      and (situacao = 'aberto') = (fechado_em is null))),
  constraint ck_compra_rascunho_cotacao check (
    tipo <> 'cotacao' or (fornecedor_id is not null and situacao in ('aberto', 'enviado', 'descartado') and (situacao = 'aberto') = (fechado_em is null)))
);
alter table compra_rascunho enable row level security;
create unique index if not exists uq_compra_rascunho_numero on compra_rascunho (tenant_id, numero);
create unique index if not exists uq_compra_rascunho_aberto on compra_rascunho (tenant_id, unidade_id, fornecedor_id)
  where tipo = 'pedido' and situacao = 'aberto';
-- Um texto por fornecedor em cada cotação.
create unique index if not exists uq_compra_rascunho_da_cotacao on compra_rascunho (cotacao_id, fornecedor_id) where tipo = 'cotacao';

create table if not exists compra_rascunho_item (
  rascunho_id          uuid not null references compra_rascunho(id) on delete cascade,
  item_id              uuid not null references item_estoque(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid not null references unidade(id) on delete cascade,
  embalagens           numeric not null default 0,
  quantidade           numeric not null default 0,
  -- O que a conta pedia: diferente de `embalagens`, alguém mudou.
  embalagens_da_conta  numeric not null default 0,
  preco_centavos       bigint,
  marca                text,
  conta                jsonb not null,
  vale                 boolean not null default true,
  mexido_em            timestamptz,
  mexido_por_nome      text,
  primary key (rascunho_id, item_id),
  constraint ck_compra_rascunho_item_quanto check (embalagens >= 0 and quantidade >= 0 and embalagens_da_conta >= 0),
  constraint ck_compra_rascunho_item_conta check (jsonb_typeof(conta) = 'object')
);
alter table compra_rascunho_item enable row level security;
create unique index if not exists uq_compra_rascunho_item_vale on compra_rascunho_item (tenant_id, unidade_id, item_id) where vale;

create table if not exists compra_rascunho_loja (
  unidade_id  uuid primary key references unidade(id) on delete cascade,
  tenant_id   uuid not null references empresa(id) on delete cascade,
  refeito_em  timestamptz,
  proxima_em  timestamptz not null default clock_timestamp(),
  falhas      smallint not null default 0
);
alter table compra_rascunho_loja enable row level security;
create index if not exists ix_compra_rascunho_loja_proxima on compra_rascunho_loja (proxima_em);

create table if not exists compra_envio (
  id              uuid primary key,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  rascunho_id     uuid not null references compra_rascunho(id) on delete cascade,
  fornecedor_id   uuid not null references fornecedor(id) on delete cascade,
  tentativa       uuid not null,
  -- A versão do rascunho que a pessoa mandou.
  versao          integer not null,
  canal           text not null,
  para            text not null,
  -- A forma de comparar o telefone de quem recebeu pelo WhatsApp: é por ela que a resposta acha o envio.
  para_chave      text,
  email           text,
  telefone        text,
  contato         text,
  assunto         text not null,
  texto           text not null,
  valor_centavos  bigint,
  dia             date not null,
  situacao        text not null default 'mandando',
  motivo          text,
  provedor_id     text,
  reservado_em    timestamptz not null default clock_timestamp(),
  -- Quando se soube no que deu.
  terminou_em     timestamptz,
  -- Quando o pedido desta mensagem entrou em Estoque › Pedidos como enviado. Nulo numa mensagem que foi: a rotina ainda completa.
  fechou_em       timestamptz,
  responder_ate   timestamptz,
  respondido_em   timestamptz,
  respostas       jsonb not null default '[]'::jsonb,
  quem_id         uuid,
  quem_nome       text,
  constraint ck_compra_envio_canal check (canal in ('email', 'whatsapp') and (canal = 'whatsapp') = (para_chave is not null)),
  constraint ck_compra_envio_situacao check (
    situacao in ('mandando', 'mandado', 'nao_saiu', 'nao_sei', 'nao_entregue') and (situacao = 'mandando') = (terminou_em is null)),
  constraint ck_compra_envio_respostas check (jsonb_typeof(respostas) = 'array')
);
alter table compra_envio enable row level security;
create unique index if not exists uq_compra_envio_de_pe on compra_envio (rascunho_id) where situacao in ('mandando', 'mandado', 'nao_sei');
create unique index if not exists uq_compra_envio_tentativa on compra_envio (tenant_id, tentativa, rascunho_id);
create index if not exists ix_compra_envio_rascunho on compra_envio (rascunho_id, reservado_em desc);
create index if not exists ix_compra_envio_dia on compra_envio (tenant_id, unidade_id, dia);
create index if not exists ix_compra_envio_fornecedor on compra_envio (fornecedor_id, reservado_em desc);
create index if not exists ix_compra_envio_telefone on compra_envio (tenant_id, para_chave, reservado_em desc) where para_chave is not null;
create index if not exists ix_compra_envio_provedor on compra_envio (provedor_id) where provedor_id is not null;
create index if not exists ix_compra_envio_por_completar on compra_envio (id) where situacao = 'mandado' and fechou_em is null;

create table if not exists compra_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  alvo            text not null,
  erros           integer not null default 0,
  erros_em        timestamptz not null default now(),
  primary key (tenant_id, colaborador_id, alvo)
);
alter table compra_pin enable row level security;

create table if not exists conab_preco (
  uf       text not null,
  fonte    text not null,
  nivel    text not null,
  chave    text not null,
  -- A segunda-feira da semana, e o último dia que o preço cobre.
  semana   date not null,
  data     date not null,
  nome     text not null,
  unidade  text not null,
  preco    numeric(12, 4) not null,
  primary key (uf, fonte, nivel, chave, semana),
  constraint ck_conab_preco_uf check (uf ~ '^[A-Z]{2}$'),
  constraint ck_conab_preco_fonte check (fonte in ('semanal', 'ceasa')),
  constraint ck_conab_preco_nivel check (nivel in ('atacado', 'varejo')),
  constraint ck_conab_preco_preco check (preco > 0)
);
alter table conab_preco enable row level security;

create table if not exists conab_leitura (
  fonte          text primary key,
  -- A última tentativa, e a última que deu certo (também a que respondeu "nada mudou").
  tentou_em      timestamptz,
  lido_em        timestamptz,
  erro           text,
  -- O carimbo do arquivo lido e os estados que ele deixou guardados: estado novo pede a leitura inteira de novo.
  etag           text,
  modificado_em  text,
  ufs            text[] not null default '{}',
  constraint ck_conab_leitura_fonte check (fonte in ('semanal', 'ceasa'))
);
alter table conab_leitura enable row level security;
insert into conab_leitura (fonte) values ('semanal'), ('ceasa') on conflict (fonte) do nothing;

-- O que saiu de uma loja num período (a venda, a produção e a perda).
create index if not exists ix_movimento_saida_da_loja on movimento_estoque (tenant_id, unidade_id, data) where tipo = 'saida';
-- As últimas entradas com preço de cada insumo, da mais nova para a mais antiga.
create index if not exists ix_movimento_entrada_com_preco on movimento_estoque (tenant_id, item_id, data desc)
  where tipo = 'entrada' and quantidade > 0 and custo_unitario > 0;

do $$
declare t text;
begin
  foreach t in array array['compra_ajuste', 'compra_fornecedor', 'compra_insumo', 'compra_cotacao', 'compra_rascunho', 'compra_rascunho_item',
                           'compra_rascunho_loja', 'compra_envio', 'compra_pin', 'conab_preco', 'conab_leitura'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '623: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"). As nove com `tenant_id` ganham a regra pela
-- função. As da Conab não têm empresa: são dado público que a tela da loja lê, e a regra delas é daqui, só de leitura.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'regem_rls') then
    if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'conab_preco' and policyname = 'barreira_so_leitura') then
      create policy barreira_so_leitura on conab_preco for select to regem_rls using (true);
      grant select on table conab_preco to regem_rls;
    end if;
    if not exists (select 1 from pg_policies where schemaname = current_schema() and tablename = 'conab_leitura' and policyname = 'barreira_so_leitura') then
      create policy barreira_so_leitura on conab_leitura for select to regem_rls using (true);
      grant select on table conab_leitura to regem_rls;
    end if;
  end if;
end $$;

do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 11 tabelas com a RLS ligada, quantas colunas tem cada uma e os índices, também os dois do movimento.
with minhas(nome) as (
  values ('compra_ajuste'), ('compra_fornecedor'), ('compra_insumo'), ('compra_cotacao'), ('compra_rascunho'), ('compra_rascunho_item'),
         ('compra_rascunho_loja'), ('compra_envio'), ('compra_pin'), ('conab_preco'), ('conab_leitura')
)
select 'tabela' as o_que, c.relname::text as nome, 'rls=' || c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join minhas m on m.nome = c.relname
 where n.nspname = current_schema() and c.relkind = 'r'
union all
select 'colunas', i.table_name::text, count(*)::text
  from information_schema.columns i join minhas m on m.nome = i.table_name
 where i.table_schema = current_schema()
 group by i.table_name
union all
select 'indice', x.tablename::text, x.indexname::text
  from pg_indexes x
 where x.schemaname = current_schema()
   and (x.tablename in (select nome from minhas) or x.indexname in ('ix_movimento_saida_da_loja', 'ix_movimento_entrada_com_preco'))
 order by 1, 2, 3;
