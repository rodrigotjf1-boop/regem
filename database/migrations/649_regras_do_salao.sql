-- @cloud-only
-- 649 — AS REGRAS DO SALÃO, AS FASES ST1 E ST2 (protótipo `mockups/regem-salao-e-treino.html`, ST-1 a ST-14 na opção recomendada): as placas
-- que a lei pede na cidade da loja, com a foto; a noite de show; o curso para ajudar a mulher em risco; e o que a loja decidiu sobre cada
-- cobrança que a regra não deixa. No fim, as regras em si, na tabela das regras por cidade (mig 605).
--
-- NADA AQUI MEXE NA CONTA DO CLIENTE NEM NA ESCALA. As situações das placas, as horas sem ninguém com o curso e os números das cobranças saem
-- sempre das mesmas funções (`regras-do-salao/contas-do-salao.ts`), das contas fechadas, da Escala e do Cardápio de papel que já existem.
--
-- salao_config — uma linha por loja: o que ela faz (nulo = ninguém respondeu), a lotação que a licença diz, os ajustes e o que cada item do
-- cardápio é (`itens`: [{ "id": produto, "tipo": couvert | minima | multa | nada }]). A loja marca; o nome do item só levanta a pergunta.
--
-- salao_placa_foto — a foto de cada placa no lugar dela, só acréscimo: vale a mais nova. "Ficou velha" (com o motivo) e "Tirar a foto" fecham a
-- linha. A foto substituída perde o arquivo depois de 12 meses (LGPD): `foto_ref` fica nulo.
--
-- salao_noite — a noite de show: a que horas toca, a que horas a casa abre e fecha, o couvert e quem conta as pessoas na porta. Uma por loja e
-- dia. Desmarcada antes, ou "não teve show" depois: a linha fecha, sem apagar.
--
-- salao_curso — o dia em que a pessoa fez a capacitação que a lei paulista pede todo ano. Só a data: nada sobre a pessoa além disso.
--
-- salao_cobranca — "Já resolvi" ou "Não era erro", com o motivo: vale para as contas fechadas até `ate`. A conta nova abre o caso de novo.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon); o que a loja precisa para avisar na
-- comanda desce pela 658. Idempotente; nada que apague objeto (LIC-171). RLS ligada: só a API lê, e o arquivo termina com o bloco da separação
-- por empresa dentro do banco (`docs/rls-multitenant.md`). Cada `alter` logo depois do `create` da tabela, antes dos índices (ERR-539).
-- `criado_em` = clock_timestamp(): duas anotações da mesma transação não empatam (ERR-379). O "hoje" vem sempre do serviço, no fuso da loja.
set local lock_timeout = '5s';

create table if not exists salao_config (
  unidade_id           uuid primary key references unidade(id) on delete cascade,
  tenant_id            uuid not null references empresa(id) on delete cascade,
  -- "O que a loja faz": as cinco respostas juntas, ou nenhuma.
  bebida               boolean,
  musica               boolean,
  varanda              boolean,
  quilo                boolean,
  ingresso             boolean,
  lotacao              integer check (lotacao between 1 and 50000),
  -- Os ajustes.
  foto_meses           smallint not null default 3 check (foto_meses in (3, 6)),
  avisar_preco         boolean not null default true,
  avisar_na_comanda    boolean not null default true,
  lista_da_noite       text not null default 'vespera' check (lista_da_noite in ('vespera', 'dois_dias')),
  baixar_som           text not null default '22:00' check (baixar_som in ('21:00', '22:00', '23:00')),
  recolher_varanda     text not null default '00:45' check (recolher_varanda in ('00:30', '00:45')),
  -- O dia da última pintura ou reforma: a foto de antes não vale mais.
  reforma_em           date,
  itens                jsonb not null default '[]'::jsonb check (jsonb_typeof(itens) = 'array'),
  versao               integer not null default 1,
  mudado_por           uuid,
  mudado_por_nome      text,
  criado_em            timestamptz not null default clock_timestamp(),
  updated_at           timestamptz not null default clock_timestamp(),
  constraint ck_salao_config_respostas check (num_nonnulls(bebida, musica, varanda, quilo, ingresso) in (0, 5))
);
alter table salao_config enable row level security;

create index if not exists ix_salao_config_empresa on salao_config (tenant_id);

create table if not exists salao_placa_foto (
  -- O id nasce na tela: a mesma tentativa é uma linha só (V149).
  id               uuid primary key,
  ordem            bigint generated always as identity,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  placa            text not null check (placa ~ '^[a-z]{2,20}$'),
  -- Nulo: a foto já saiu pelo prazo, ou alguém a tirou.
  foto_ref         text,
  -- O dia da loja em que ela chegou, e o instante.
  dia              date not null,
  criado_em        timestamptz not null default clock_timestamp(),
  por              uuid,
  por_nome         text,
  velha_em         timestamptz,
  velha_motivo     text check (length(velha_motivo) between 3 and 200),
  velha_por        uuid,
  velha_por_nome   text,
  tirada_em        timestamptz,
  tirada_por       uuid,
  tirada_por_nome  text
);
alter table salao_placa_foto enable row level security;

-- A foto que vale: a mais nova que ninguém tirou.
create index if not exists ix_salao_placa_foto_vale on salao_placa_foto (unidade_id, placa, ordem desc) where tirada_em is null;
create index if not exists ix_salao_placa_foto_empresa on salao_placa_foto (tenant_id, unidade_id);
-- A limpeza das que perderam a vez.
create index if not exists ix_salao_placa_foto_arquivo on salao_placa_foto (criado_em) where foto_ref is not null;

create table if not exists salao_noite (
  id                    uuid primary key,
  tenant_id             uuid not null references empresa(id) on delete cascade,
  unidade_id            uuid not null references unidade(id) on delete cascade,
  dia                   date not null,
  -- Relógio de parede da loja. O fim que vem antes do começo é da madrugada seguinte.
  toca_de               text not null check (toca_de ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  toca_ate              text not null check (toca_ate ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  abre                  text not null check (abre ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  fecha                 text not null check (fecha ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Nulo: sem couvert nesta noite.
  couvert_centavos      integer check (couvert_centavos between 1 and 1000000),
  -- Quem conta as pessoas na porta.
  na_porta_id           uuid references colaborador(id) on delete set null,
  versao                integer not null default 1,
  criado_por            uuid,
  criado_por_nome       text,
  criado_em             timestamptz not null default clock_timestamp(),
  updated_at            timestamptz not null default clock_timestamp(),
  -- Desmarcada antes, ou o show que não aconteceu (`nao_teve`): o couvert cobrado nessa noite vai para as cobranças.
  desmarcada_em         timestamptz,
  desmarcada_por        uuid,
  desmarcada_por_nome   text,
  nao_teve              boolean not null default false
);
alter table salao_noite enable row level security;

create unique index if not exists uq_salao_noite_dia on salao_noite (unidade_id, dia) where desmarcada_em is null;
create index if not exists ix_salao_noite_empresa on salao_noite (tenant_id, dia);
create index if not exists ix_salao_noite_porta on salao_noite (na_porta_id) where na_porta_id is not null;

create table if not exists salao_curso (
  id                 uuid primary key,
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  colaborador_id     uuid not null references colaborador(id) on delete cascade,
  -- O dia em que a pessoa terminou a capacitação. Vale 12 meses.
  dia                date not null,
  por                uuid,
  por_nome           text,
  criado_em          timestamptz not null default clock_timestamp(),
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text
);
alter table salao_curso enable row level security;

create index if not exists ix_salao_curso_pessoa on salao_curso (colaborador_id, dia desc, ordem desc) where desfeito_em is null;
create index if not exists ix_salao_curso_empresa on salao_curso (tenant_id);

create table if not exists salao_cobranca (
  id                 uuid primary key,
  ordem              bigint generated always as identity,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  tipo               text not null check (tipo in ('minima', 'couvert', 'balcao', 'multa', 'precos', 'sem_pedir')),
  -- O que ela decidiu: o dia do couvert, o item da multa, o preço da lista.
  chave              text not null check (length(chave) between 1 and 200),
  nome               text not null check (length(nome) between 1 and 300),
  situacao           text not null check (situacao in ('resolvida', 'naoera')),
  motivo             text check (length(motivo) between 3 and 300),
  -- O instante da última conta que a pessoa viu, e quantas eram.
  ate                timestamptz not null,
  contas             integer not null default 0 check (contas >= 0),
  por                uuid,
  por_nome           text,
  criado_em          timestamptz not null default clock_timestamp(),
  desfeita_em        timestamptz,
  desfeita_por       uuid,
  desfeita_por_nome  text
);
alter table salao_cobranca enable row level security;

create index if not exists ix_salao_cobranca_vale on salao_cobranca (unidade_id, tipo, chave, ordem desc) where desfeita_em is null;
create index if not exists ix_salao_cobranca_empresa on salao_cobranca (tenant_id);

comment on table salao_config is 'Regras do salão (mig 649): o que a loja faz, a lotação da licença, os ajustes e o que cada item do cardápio é';
comment on table salao_placa_foto is 'Regras do salão (mig 649): a foto de cada placa no lugar dela; vale a mais nova';
comment on table salao_noite is 'Regras do salão (mig 649): a noite de show da loja';
comment on table salao_curso is 'Regras do salão (mig 649): o dia da capacitação anual de cada pessoa';
comment on table salao_cobranca is 'Regras do salão (mig 649): o que a loja decidiu sobre uma cobrança, e até qual conta vale';

-- ── AS REGRAS. "Conferida em" é o dia em que a norma foi lida na fonte oficial. O que não foi confirmado entra sem data, e a loja vê "a DMS
-- está conferindo". O prazo em palavras é a frase que a loja lê; na observação, "Arte:" é o texto da placa (as linhas separadas por "|") e
-- "Dica:", o que ela precisa saber além da regra. `on conflict do nothing`: reaplicar não troca o que a DMS já mudou.
insert into vencimento_regra
  (tipo, abrangencia, uf, codigo_municipio, municipio, prazo_tipo, prazo_texto, norma, norma_url, observacao, conferida_em, conferida_por_nome, criado_por_nome)
values
  ('placa_couvert', 'brasil', null, null, null, 'texto',
   'O couvert artístico só vale com música ao vivo e com o valor avisado antes, na entrada.',
   'Lei 8.078/1990 (Código do Consumidor); orientação do Procon da Paraíba a bares e restaurantes',
   'https://procon.pb.gov.br/noticias/procon-pb-orienta-sobre-os-direitos-do-consumidor-em-bares-e-restaurantes',
   'Arte: Couvert artístico: {couvert} por pessoa | Só com música ao vivo, das {de} às {ate}',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_couvert', 'estado', 'SP', null, null, 'texto',
   'A casa com música ao vivo põe a placa com o valor do couvert artístico. Ele só vale com o show e com o valor avisado antes.',
   'Lei paulista 17.832/2023, art. 103; Lei 8.078/1990 (Código do Consumidor)',
   'https://www.al.sp.gov.br/repositorio/legislacao/lei/2023/lei-17832-01.11.2023.html',
   'Arte: Couvert artístico: {couvert} por pessoa | Só com música ao vivo, das {de} às {ate} Dica: A placa também mostra o valor do ingresso, quando houver.',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_mulher', 'estado', 'SP', null, null, 'texto',
   'Bar e restaurante avisam que ajudam a mulher em risco: num lugar fácil de ver e dentro de todo banheiro feminino.',
   'Lei paulista 17.621/2023; Decreto paulista 67.856/2023, art. 4º',
   'https://www.al.sp.gov.br/repositorio/legislacao/decreto/2023/decreto-67856-01.08.2023.html',
   'Arte: Você está em risco? Peça ajuda à nossa equipe | Quem ajuda nesta casa: ____________________ | Ligue 180. Emergência: 190 Dica: O estado define a forma do cartaz (protocolo Não se Cale). Se você já tem o modelo dele, use o dele.',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_lotacao', 'brasil', null, null, null, 'texto',
   'O número de pessoas que a licença permite fica na entrada. Deixar entrar mais gente que isso é crime.',
   'Lei 13.425/2017, arts. 11, 17 e 18',
   'https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2017/lei/l13425.htm',
   'Arte: Lotação máxima: {lotacao} pessoas | Pela licença da loja',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_alcool', 'brasil', null, null, null, 'texto',
   'Onde se vende bebida alcoólica, este aviso é obrigatório do lado de dentro, fácil de ler.',
   'Lei 9.294/1996, art. 4º-A',
   'https://www.planalto.gov.br/ccivil_03/leis/l9294.htm',
   'Arte: É crime dirigir sob a influência de álcool, punível com detenção',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_preco', 'brasil', null, null, null, 'texto',
   'Restaurante e bar põem a lista de preços também do lado de fora, na entrada.',
   'Decreto 5.903/2006, art. 8º, § 2º',
   'https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2006/decreto/d5903.htm',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_braile', 'cidade', 'SP', 3550308, 'São Paulo', 'texto',
   'Na capital paulista, o cardápio em braile é obrigatório: o nome do prato, o que ele leva e o preço, também das bebidas.',
   'Lei paulistana 12.363/1997, arts. 1º a 3º',
   'https://legislacao.prefeitura.sp.gov.br/leis/lei-12363-de-13-de-junho-de-1997',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_codigo', 'brasil', null, null, null, 'texto',
   'Um exemplar do Código do Consumidor fica à vista e fácil de pegar.',
   'Lei 12.291/2010, art. 1º',
   'https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2010/lei/l12291.htm',
   'Dica: O Código muda. Quando a edição da loja for antiga, imprima a de hoje, no site do Planalto.',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_crianca', 'brasil', null, null, null, 'texto',
   'O aviso fica à vista, em português, inglês e espanhol, com o telefone da denúncia.',
   'Lei 11.577/2007, art. 2º',
   'https://www.planalto.gov.br/ccivil_03/_ato2007-2010/2007/lei/l11577.htm',
   'Arte: EXPLORAÇÃO SEXUAL E TRÁFICO DE CRIANÇAS E ADOLESCENTES SÃO CRIMES: DENUNCIE JÁ! | SEXUAL EXPLOITATION AND TRAFFICKING OF CHILDREN AND ADOLESCENTS ARE CRIMES: REPORT NOW! | LA EXPLOTACIÓN SEXUAL Y LA TRATA DE NIÑOS Y ADOLESCENTES SON DELITOS: ¡DENUNCIE YA! | Disque 100',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('placa_menor', 'estado', 'SP', null, null, 'texto',
   'O aviso de que bebida alcoólica é proibida para menores de 18 anos fica à vista, com o texto que a lei manda.',
   'Lei paulista 14.592/2011, art. 2º, I; Decreto paulista 57.524/2011',
   'https://www.al.sp.gov.br/repositorio/legislacao/decreto/2011/decreto-57524-18.11.2011.html',
   'Dica: O modelo do aviso está no anexo do decreto. Imprima o de lá: aviso fora do modelo também dá multa.',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('cobranca_couvert', 'brasil', null, null, null, 'texto',
   'O couvert artístico só vale com música ao vivo e com o valor avisado antes.',
   'Lei 8.078/1990 (Código do Consumidor); orientação do Procon da Paraíba a bares e restaurantes',
   'https://procon.pb.gov.br/noticias/procon-pb-orienta-sobre-os-direitos-do-consumidor-em-bares-e-restaurantes',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('cobranca_minima', 'brasil', null, null, null, 'texto',
   'Consumação mínima é proibida. A casa pode cobrar a entrada e o que a pessoa pediu.',
   'Lei 8.078/1990 (Código do Consumidor), art. 39, I',
   'https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('cobranca_minima', 'estado', 'SP', null, null, 'texto',
   'Consumação mínima é proibida em todo o estado de São Paulo, com qualquer nome: vale, drinque ou brinde.',
   'Lei paulista 17.832/2023, art. 109',
   'https://www.al.sp.gov.br/repositorio/legislacao/lei/2023/lei-17832-01.11.2023.html',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('cobranca_multa', 'brasil', null, null, null, 'texto',
   'Multa por perder a comanda é abusiva. O controle do que foi pedido é da loja.',
   'Lei 8.078/1990 (Código do Consumidor), arts. 39, V, e 51, IV; orientação do Procon da Paraíba',
   'https://procon.pb.gov.br/noticias/procon-pb-orienta-sobre-os-direitos-do-consumidor-em-bares-e-restaurantes',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('cobranca_balcao', 'brasil', null, null, null, 'texto',
   'Os 10% são opcionais e pagam o serviço de mesa. De quem compra no balcão, não se cobra.',
   'Lei 8.078/1990 (Código do Consumidor), art. 39, V; orientação do Procon da Paraíba',
   'https://procon.pb.gov.br/noticias/procon-pb-orienta-sobre-os-direitos-do-consumidor-em-bares-e-restaurantes',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('cobranca_precos', 'brasil', null, null, null, 'texto',
   'Com dois preços para o mesmo item, vale o menor.',
   'Lei 10.962/2004, art. 5º',
   'https://www.planalto.gov.br/ccivil_03/_ato2004-2006/2004/lei/l10.962.htm',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('cobranca_sem_pedir', 'brasil', null, null, null, 'texto',
   'O que chega à mesa sem o cliente pedir é de graça.',
   'Lei 8.078/1990 (Código do Consumidor), art. 39, III e parágrafo único',
   'https://www.planalto.gov.br/ccivil_03/leis/l8078compilado.htm',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('salao_curso', 'estado', 'SP', null, null, 'texto',
   'Toda a equipe faz a capacitação uma vez por ano, e alguém com ela fica na casa durante todo o horário aberto.',
   'Lei paulista 17.635/2023, art. 1º; Decreto paulista 67.856/2023, arts. 5º e 6º',
   'https://www.al.sp.gov.br/repositorio/legislacao/decreto/2023/decreto-67856-01.08.2023.html',
   'Dica: Quem diz onde fazer é a Secretaria de Políticas para a Mulher do estado.',
   date '2026-12-30', 'Distribuição', 'Distribuição'),
  ('salao_varanda', 'cidade', 'SP', 3550308, 'São Paulo', 'texto',
   'Quem vende bebida não pode funcionar com varanda, terraço ou porta aberta entre 1h e 5h, a não ser com o som isolado.',
   'Lei paulistana 16.402/2016, art. 147',
   'https://legislacao.prefeitura.sp.gov.br/leis/lei-16402-de-22-de-marco-de-2016',
   null, date '2026-12-30', 'Distribuição', 'Distribuição'),
  -- A confirmar: a loja vê "a DMS está conferindo", e nada disto conta como falta.
  ('placa_fumar', 'estado', 'SP', null, null, 'texto',
   'O aviso de que é proibido fumar fica à vista, com o telefone e o endereço da Vigilância e do Procon.',
   'Lei paulista 13.541/2009, art. 2º, § 3º',
   'https://www.al.sp.gov.br/repositorio/legislacao/lei/2009/lei-13541-07.05.2009.html',
   'Falta confirmar: a Assembleia marca a lei com a eficácia suspensa no que contraria a lei federal (ADI 4249). A federal proíbe fumar, também debaixo de toldo, e não pede placa.',
   null, null, 'Distribuição'),
  ('placa_peso', 'brasil', null, null, null, 'texto',
   'Quem vende comida a quilo mostra ao cliente o peso do prato vazio.',
   'Inmetro, comida vendida a quilo', null, 'Falta ler o regulamento inteiro.',
   null, null, 'Distribuição'),
  ('placa_meia', 'brasil', null, null, null, 'texto',
   'Quem vende ingresso avisa que há meia-entrada e quem tem direito.',
   'Lei da meia-entrada', null, 'Falta ler a lei e o decreto.',
   null, null, 'Distribuição')
on conflict do nothing;

-- A separação por empresa dentro do banco (mig 615): as tabelas novas recebem a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
select t as objeto, to_regclass(t) is not null
       and coalesce((select c.relrowsecurity from pg_class c where c.oid = to_regclass(t)), false) as ok
  from unnest(array['salao_config', 'salao_placa_foto', 'salao_noite', 'salao_curso', 'salao_cobranca']) as t
union all
select 'uma noite por loja e dia', to_regclass('uq_salao_noite_dia') is not null
union all
select 'as regras do salão (22)', (select count(*) from vencimento_regra where tipo like 'placa\_%' or tipo like 'cobranca\_%' or tipo like 'salao\_%') >= 22;
