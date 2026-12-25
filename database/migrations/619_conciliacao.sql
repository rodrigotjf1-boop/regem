-- @cloud-only
-- 619 — CONCILIAÇÃO DE VENDAS, TAXAS E BANCO (fase CN1, só o servidor; protótipo `mockups/regem-conciliacao.html`, CN-1 a CN-18 na
-- opção A — a quinta peça da AG8 do plano do ecossistema de agentes). O Regem cruza, recebível por recebível, a venda, a taxa e o
-- que caiu no banco. Quase tudo é CALCULADO na leitura, das tabelas que já existem (o extrato da 499, os repasses da 99 da 549, as
-- vendas); aqui fica só o que não existe em outro lugar: o combinado, o que cada canal informar, e o que a pessoa decidiu.
--
-- conciliacao_config — os ajustes da empresa (uma linha): os dias de espera antes do "Não caiu" e os avisos. `resumo_email` é o endereço
-- que o presidente viu e confirmou com o PIN: o resumo do mês fechado só vai a ele, mesmo que alguém mude o cadastro do contador depois.
--
-- conciliacao_pin — o teto de PIN errado de cada pessoa nas decisões da conciliação, em 24 horas (V98). O teto do dia, somado com
-- o de todas as outras áreas, é o de `pinTravadoNoDia`.
--
-- taxa_combinada — o que a loja combinou com quem cobra, por forma e por loja (CN-4): a taxa em centésimos de 1% (2,49% = 249), o
-- prazo em dias, desde quando vale e o contrato em PDF (opcional). NUNCA se muda uma linha: a taxa nova entra com o "vale desde"
-- dela, e a que valia continua valendo para trás; no mesmo dia, a de antes fica com `substituida_em`. A do iFood e a da 99 não
-- entram aqui: moram em Taxas e margem (`catalogo_taxas`, mig 407).
--
-- conciliacao_informado — o que o canal, a maquininha, o provedor do Pix ou a operadora do vale INFORMA de cada recebível, já lido
-- (CN-3: nunca calculado pela tabela). `referencia` é a identidade da linha no canal (o lote do dia, o repasse): a segunda leitura
-- atualiza a mesma linha (V113). Quem escreve é a leitura de cada fonte — a porta financeira do iFood (CN3) e os arquivos (CN4).
--
-- conciliacao_informado_item — os pedidos, os cancelamentos e os ajustes dentro de um informado, para a prova da gaveta.
--
-- conciliacao_casamento — o casar à mão (CN-7): qual lançamento do extrato é de qual recebível. Um lançamento só pode estar em um
-- recebível (índice único parcial). Desfazer não apaga: marca quem, quando e por quê.
--
-- conciliacao_ajuste — o "Ajuste de conciliação" (CN-6 e CN-11): o que a pessoa aceitou, com o motivo, o valor e o PIN conferido.
-- SÓ ACRÉSCIMO: desfazer é um lançamento novo de estorno, que aponta o de antes (um estorno por ajuste). O único campo que muda no
-- de antes é `estornado_em`, na mesma transação. `versao` é a da linha que a pessoa viu: dois "Aceitar" da mesma tela valem um, e o
-- canal que refaz a conta depois deixa aceitar só o que mudou.
--
-- conciliacao_marca — o que a pessoa anotou sem mexer em valor: o Pix devolvido por golpe (CN-10), "não reconheço", "perguntei",
-- "contestei" e o "ciente" do prazo.
--
-- conciliacao_mes — a mãe do mês, uma por empresa: toda decisão trava esta linha antes de conferir e gravar (V111).
--
-- conciliacao_fechamento — cada vez que o mês fechou, com os totais; reabrir (CN-12) anota quem e por quê, e a próxima fecha outra
-- linha. No máximo um fechamento de pé por mês (índice único parcial). `resumo_para` diz que falta mandar o resumo à contabilidade
-- (CN-18: só os totais) e, depois de mandado, para onde foi; `resumo_em` é a hora em que saiu.
--
-- conciliacao_fechamento_item — a cópia de cada recebível como estava no fechamento. O mês fechado se lê DAQUI, nunca de novo do
-- extrato: o arquivo importado depois não muda nada — a tela mostra o que mudaria, e a pessoa decide se reabre.
--
-- ⚠️ SÓ NUVEM (CN-17): o servidor da loja pula o arquivo inteiro (as onze tabelas ficam em SO_NUVEM no sync-daemon). O dado do banco
-- não sai do Regem (CN-18). Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política da API pública: só o servidor
-- lê, pela regra da separação por empresa no fim. Cada `alter` logo depois do `create` da tabela (ERR-539). Dinheiro em centavos.
set local lock_timeout = '5s';

create table if not exists conciliacao_config (
  tenant_id               uuid primary key references empresa(id) on delete cascade,
  dias_de_espera          smallint not null default 5 check (dias_de_espera in (3, 5, 7)),
  aviso_minimo_centavos   integer not null default 500 check (aviso_minimo_centavos in (100, 500, 2000)),
  lembrar_extrato         text not null default 'segunda' check (lembrar_extrato in ('segunda', 'todo_dia_util', 'nao')),
  avisar_nao_caiu         boolean not null default true,
  avisar_taxa             boolean not null default true,
  avisar_golpe            boolean not null default true,
  avisar_mes_bateu        boolean not null default true,
  resumo_contadora        boolean not null default false,
  resumo_email            text,
  resumo_ligado_por       uuid,
  resumo_ligado_em        timestamptz,
  lembrar_fechar_dia      smallint default 5 check (lembrar_fechar_dia in (5, 10)),   -- nulo = não lembrar
  atualizado_por          uuid,
  atualizado_em           timestamptz not null default clock_timestamp(),
  check (not resumo_contadora or resumo_email is not null)
);
alter table conciliacao_config enable row level security;

create table if not exists conciliacao_pin (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null,
  pin_erros       smallint not null default 0,
  pin_erros_em    timestamptz,
  primary key (tenant_id, colaborador_id)
);
alter table conciliacao_pin enable row level security;

create table if not exists taxa_combinada (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  forma             text not null
                    check (forma in ('credito', 'debito', 'pix_maquininha', 'pix_cardapio', 'vr', 'va', 'anota')),
  quem_cobra        text not null check (char_length(quem_cobra) between 1 and 80),
  taxa_centesimos   integer not null check (taxa_centesimos between 0 and 10000),
  prazo_dias        smallint not null check (prazo_dias between 0 and 60),
  vale_desde        date not null,
  contrato          bytea,
  contrato_nome     text,
  contrato_bytes    integer,
  contrato_sha256   text,
  criado_por        uuid,
  criado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  substituida_em    timestamptz,
  constraint ck_taxa_combinada_contrato check (
    (contrato is null and contrato_nome is null and contrato_bytes is null and contrato_sha256 is null)
    or (contrato is not null and contrato_bytes between 1 and 5242880 and octet_length(contrato) = contrato_bytes
        and char_length(contrato_nome) between 1 and 200 and contrato_sha256 ~ '^[0-9a-f]{64}$')
  )
);
alter table taxa_combinada enable row level security;
create unique index if not exists uq_taxa_combinada_vale on taxa_combinada (tenant_id, unidade_id, forma, vale_desde)
  where substituida_em is null;

create table if not exists conciliacao_informado (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  canal             text not null check (canal in ('ifood', '99', 'maq', 'pix', 'vale', 'anota')),
  referencia        text not null check (char_length(referencia) between 1 and 120),
  modalidade        text,                                -- 'credito', 'debito', 'pix', 'vr', 'va'… (a forma, quando o canal separa)
  quem_cobra        text,
  periodo_de        date,                                -- os dias das vendas que ele paga
  periodo_ate       date,
  previsto_em       date,
  pedidos           integer,
  bruto_centavos    bigint not null default 0,           -- a venda, como o canal informou
  valor_centavos    bigint not null default 0,           -- o que ele disse que paga (líquido)
  retido_centavos   bigint not null default 0 check (retido_centavos >= 0),
  retido_motivo     text,
  taxa_centesimos   integer,                             -- a taxa COBRADA, em centésimos de 1%
  prazo_dias        integer,
  partes            jsonb not null default '[]'::jsonb,  -- [{ "chave", "rotulo", "centavos" }]: o que tirou (positivo) ou somou
  origem            text not null check (origem in ('api', 'arquivo')),
  arquivo_nome      text,
  lido_em           timestamptz not null default clock_timestamp(),
  criado_em         timestamptz not null default clock_timestamp()
);
alter table conciliacao_informado enable row level security;
create unique index if not exists uq_conciliacao_informado_ref on conciliacao_informado (tenant_id, unidade_id, canal, referencia);
create index if not exists ix_conciliacao_informado_dia on conciliacao_informado (tenant_id, previsto_em);

create table if not exists conciliacao_informado_item (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  informado_id    uuid not null references conciliacao_informado(id) on delete cascade,
  referencia      text not null check (char_length(referencia) between 1 and 120),
  tipo            text not null check (tipo in ('venda', 'cancelado', 'ajuste', 'golpe')),
  pedido          text,
  dia             date,
  bruto_centavos  bigint not null default 0,
  valor_centavos  bigint not null default 0,
  texto           text,
  entregue_em     timestamptz,
  cancelado_em    timestamptz,
  criado_em       timestamptz not null default clock_timestamp()
);
alter table conciliacao_informado_item enable row level security;
create unique index if not exists uq_conciliacao_informado_item on conciliacao_informado_item (tenant_id, informado_id, referencia);

create table if not exists conciliacao_casamento (
  id                 uuid primary key default gen_random_uuid(),
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid,
  chave              text not null check (char_length(chave) between 1 and 160),
  origem             text not null default 'mao' check (origem in ('mao', 'golpe')),
  lancamento_id      uuid not null references banco_lancamento(id) on delete cascade,
  valor_centavos     bigint not null,
  motivo             text,
  criado_por         uuid,
  criado_por_nome    text,
  criado_em          timestamptz not null default clock_timestamp(),
  desfeito_em        timestamptz,
  desfeito_por       uuid,
  desfeito_por_nome  text,
  desfeito_motivo    text
);
alter table conciliacao_casamento enable row level security;
create unique index if not exists uq_conciliacao_casamento_lancamento on conciliacao_casamento (lancamento_id) where desfeito_em is null;
create index if not exists ix_conciliacao_casamento_chave on conciliacao_casamento (tenant_id, chave) where desfeito_em is null;

create table if not exists conciliacao_ajuste (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid,
  mes              date not null check (extract(day from mes) = 1),
  chave            text not null check (char_length(chave) between 1 and 160),
  canal            text not null,
  tipo             text not null check (tipo in ('diferenca', 'taxa', 'golpe', 'retido', 'nao_caiu', 'estorno')),
  valor_centavos   bigint not null,                      -- o que faltou (positivo) ou sobrou (negativo); no estorno, o contrário
  motivo           text not null check (char_length(motivo) between 3 and 300),
  versao           text check (versao ~ '^[0-9a-f]{16}$'),
  estorna_id       uuid references conciliacao_ajuste(id) on delete cascade,
  estornado_em     timestamptz,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  constraint ck_conciliacao_ajuste_estorno check ((tipo = 'estorno') = (estorna_id is not null) and (tipo = 'estorno') = (versao is null))
);
alter table conciliacao_ajuste enable row level security;
create unique index if not exists uq_conciliacao_ajuste_vivo on conciliacao_ajuste (tenant_id, chave, versao)
  where tipo <> 'estorno' and estornado_em is null;
create unique index if not exists uq_conciliacao_ajuste_estorno on conciliacao_ajuste (estorna_id) where estorna_id is not null;
create index if not exists ix_conciliacao_ajuste_mes on conciliacao_ajuste (tenant_id, mes);

create table if not exists conciliacao_marca (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid,
  chave            text not null check (char_length(chave) between 1 and 160),
  tipo             text not null check (tipo in ('golpe', 'nao_reconheco', 'perguntei', 'contestei', 'ciente_prazo')),
  dados            jsonb not null default '{}'::jsonb,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  desfeita_em      timestamptz,
  desfeita_por     uuid
);
alter table conciliacao_marca enable row level security;
create unique index if not exists uq_conciliacao_marca_viva on conciliacao_marca (tenant_id, chave, tipo) where desfeita_em is null;

create table if not exists conciliacao_mes (
  tenant_id      uuid not null references empresa(id) on delete cascade,
  mes            date not null check (extract(day from mes) = 1),
  situacao       text not null default 'aberto' check (situacao in ('aberto', 'fechado')),
  criado_em      timestamptz not null default clock_timestamp(),
  atualizado_em  timestamptz not null default clock_timestamp(),
  primary key (tenant_id, mes)
);
alter table conciliacao_mes enable row level security;

create table if not exists conciliacao_fechamento (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  mes                 date not null check (extract(day from mes) = 1),
  recebiveis          integer not null,
  devia_centavos      bigint not null,
  caiu_centavos       bigint not null,
  partes              jsonb not null default '{}'::jsonb,   -- as partes da diferença, em centavos
  ajustes             integer not null default 0,
  taxas               jsonb not null default '[]'::jsonb,   -- as "Taxas do mês" como estavam: a taxa mudada depois não as muda
  extrato_ate         date,
  fechado_por         uuid,
  fechado_por_nome    text,
  fechado_em          timestamptz not null default clock_timestamp(),
  reaberto_por        uuid,
  reaberto_por_nome   text,
  reaberto_em         timestamptz,
  reaberto_motivo     text,
  resumo_para         text,
  resumo_tentativas   smallint not null default 0,
  resumo_tentado_em   timestamptz,
  resumo_em           timestamptz,
  foreign key (tenant_id, mes) references conciliacao_mes (tenant_id, mes) on delete cascade
);
alter table conciliacao_fechamento enable row level security;
create unique index if not exists uq_conciliacao_fechamento_de_pe on conciliacao_fechamento (tenant_id, mes) where reaberto_em is null;
create index if not exists ix_conciliacao_fechamento_resumo on conciliacao_fechamento (fechado_em)
  where resumo_para is not null and resumo_em is null and reaberto_em is null;

create table if not exists conciliacao_fechamento_item (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  fechamento_id   uuid not null references conciliacao_fechamento(id) on delete cascade,
  unidade_id      uuid,
  chave           text not null,
  canal           text not null,
  situacao        text not null,
  conta           boolean not null,                      -- entrou na conta do mês (a caminho, sem venda e falta o dado, não)
  devia_centavos  bigint,
  caiu_centavos   bigint not null default 0,
  lancamentos     uuid[] not null default '{}',          -- os lançamentos do extrato usados: não voltam em outro mês
  linha           jsonb not null                         -- o recebível inteiro, como estava
);
alter table conciliacao_fechamento_item enable row level security;
create unique index if not exists uq_conciliacao_fechamento_item on conciliacao_fechamento_item (fechamento_id, chave);

comment on table taxa_combinada is 'Conciliação (mig 619): o que a loja combinou com quem cobra, por forma e por loja. A taxa cobrada do CLIENTE é forma_pagamento.taxa_extra';
comment on table conciliacao_ajuste is 'Conciliação (mig 619): "Ajuste de conciliação", só acréscimo — desfazer é um estorno';
comment on table conciliacao_fechamento_item is 'Conciliação (mig 619): a cópia do mês fechado; o extrato importado depois não muda nada aqui';

-- A regra da separação por empresa nas tabelas novas (mig 615). No banco onde a função ainda não existe, não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;
