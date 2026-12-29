-- @cloud-only
-- 641 — MANUTENÇÃO PREVENTIVA, AS FASES M2 E M3 (protótipo `mockups/regem-manutencao-preventiva.html`, MT-1 a MT-14 na opção
-- recomendada; continua a mig 627): quanto cada aparelho já custou e a conta "consertar ou trocar?", os orçamentos lado a lado e o caso
-- do aparelho que queimou com a queda de luz.
--
-- A FICHA, A AGENDA E O PEDIDO DE CONSERTO continuam onde estavam (`aparelho`, `manutencao_servico`, `pedido_manutencao`), nos dois lados do
-- sync. Aqui fica só o que é da nuvem, e nada disto muda uma coluna de lá.
--
-- manutencao_ajuste — os ajustes desta parte, um por loja (os da M1 seguem em `manutencao_config`, que sincroniza). Sem a linha, valem os de
-- fábrica (os `default` daqui): a pergunta da queda nasce desligada.
--
-- aparelho_anotacao — o que se anota de cada aparelho, só acréscimo: o conserto (com o preço e a peça, ou "não sei"), o preço de um novo
-- igual com o dia, a decisão da pessoa e o "desfez". A soma dos dois anos, o percentual e a situação NÃO são gravados: saem sempre da mesma
-- conta (`consertos/conta-da-troca.ts`).
--
-- manutencao_orcamento e manutencao_orcamento_empresa — o que se pediu, para qual serviço da agenda ou aparelho, e cada empresa com o que ela
-- respondeu. A mensagem sai pelo envio numerado das compras (`compra_rascunho` e `compra_envio`, mig 623), que guarda o que foi, para onde e no
-- que deu. O que a empresa escreve é dado: só vira preço quando alguém da loja anota.
--
-- queda_de_luz — quando o servidor da loja sumiu e voltou (`origem` servidor: uma linha por queda) ou a hora que a pessoa informou, com a
-- resposta dela. É uma pergunta: a internet também cai.
--
-- caso_de_luz — o aparelho que queimou naquela queda. caso_de_luz_passo — "O que aconteceu", só acréscimo: o pedido, a vistoria, a resposta,
-- as fotos, com quem e quando, e o "desfez". Os prazos da distribuidora NÃO são gravados: saem dos passos, por uma conta só
-- (`luz/prazos-da-distribuidora.ts`).
--
-- manutencao_foto_da_conversa — qual foto a pessoa mandou ao Mister, para o toque dela pôr a certa no caso da luz ou na ficha de um aparelho novo.
-- Só o número da foto no WhatsApp e o resumo (sha-256) dela: a foto não fica aqui, e a linha vale por 24 horas.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas ficam em SO_NUVEM no sync-daemon). Os ids do que sincroniza e que aqui é só
-- lembrança (o pedido de conserto, a linha do desperdício) ficam sem chave estrangeira. Idempotente; nada que apague objeto (LIC-171): gatilho por
-- `create or replace trigger`. RLS ligada: só a API lê, e o arquivo termina com o bloco da separação por empresa dentro do banco
-- (`docs/rls-multitenant.md`). Cada `alter` logo depois do `create` da tabela, antes dos índices (a trava mais forte primeiro — ERR-539).
-- `criado_em` = clock_timestamp(): duas anotações da mesma transação não empatam (ERR-379).
set local lock_timeout = '5s';

create table if not exists manutencao_ajuste (
  id                uuid primary key,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  unidade_id        uuid not null references unidade(id) on delete cascade,
  -- "Mostrar a conta quando os consertos passarem de" (MT-7).
  limite_pct        integer not null default 50 check (limite_pct in (40, 50, 60)),
  -- Quem manda o pedido de orçamento: gerente = ele e o presidente (MT-6).
  quem_manda        text not null default 'gerente' check (quem_manda in ('gerente', 'presidente')),
  quantas_empresas  integer not null default 3 check (quantas_empresas between 1 and 3),
  -- "Perguntar se algum aparelho parou", e a partir de quantos minutos sem o servidor (MT-9).
  pergunta_queda    boolean not null default false,
  fora_minutos      integer not null default 5 check (fora_minutos in (2, 5, 15)),
  mudado_por        uuid,
  mudado_por_nome   text,
  criado_em         timestamptz not null default clock_timestamp(),
  updated_at        timestamptz not null default clock_timestamp()
);
alter table manutencao_ajuste enable row level security;

create unique index if not exists uq_manutencao_ajuste_loja on manutencao_ajuste (tenant_id, unidade_id);
-- A rotina da queda só olha as lojas que ligaram a pergunta.
create index if not exists ix_manutencao_ajuste_pergunta on manutencao_ajuste (unidade_id) where pergunta_queda;

create table if not exists aparelho_anotacao (
  -- O id nasce na tela de quem anota: a mesma tentativa é uma linha só (V149).
  id              uuid primary key,
  ordem           bigint generated always as identity,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  aparelho_id     uuid not null references aparelho(id) on delete cascade,
  tipo            text not null check (tipo in ('conserto', 'preco_novo', 'decisao', 'desfez')),
  -- O dia do conserto, o dia em que alguém viu o preço, ou o da decisão. Nunca o de quem digitou.
  dia             date,
  -- No conserto, nulo = "não sei quanto custou"; zero = não cobraram.
  valor_centavos  bigint check (valor_centavos is null or valor_centavos between 0 and 100000000),
  peca            text check (peca is null or length(peca) between 1 and 120),
  -- O pedido de conserto (`pedido_manutencao`, que sincroniza).
  pedido_id       uuid,
  decisao         text check (decisao in ('consertar', 'trocar')),
  -- Quanto dava a conta quando a pessoa decidiu: se passar disso, a pergunta volta.
  pct             integer check (pct is null or pct >= 0),
  desfaz_id       uuid references aparelho_anotacao(id) on delete cascade,
  por             uuid,
  por_nome        text,
  criado_em       timestamptz not null default clock_timestamp(),
  constraint ck_aparelho_anotacao_forma check (
    case tipo
      when 'conserto'   then dia is not null and num_nonnulls(decisao, pct, desfaz_id) = 0
      when 'preco_novo' then dia is not null and valor_centavos is not null and valor_centavos > 0 and num_nonnulls(peca, pedido_id, decisao, pct, desfaz_id) = 0
      when 'decisao'    then dia is not null and decisao is not null and pct is not null and num_nonnulls(valor_centavos, peca, pedido_id, desfaz_id) = 0
      else desfaz_id is not null and num_nonnulls(dia, valor_centavos, peca, pedido_id, decisao, pct) = 0
    end)
);
alter table aparelho_anotacao enable row level security;

create index if not exists ix_aparelho_anotacao_aparelho on aparelho_anotacao (aparelho_id, ordem);
create index if not exists ix_aparelho_anotacao_loja on aparelho_anotacao (tenant_id, unidade_id);
-- Cada anotação se desfaz uma vez.
create unique index if not exists uq_aparelho_anotacao_desfaz on aparelho_anotacao (desfaz_id) where desfaz_id is not null;

create table if not exists manutencao_orcamento (
  -- O id nasce na tela de quem pede (V149).
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  -- O serviço da agenda, ou o aparelho que precisa de conserto.
  servico_id       uuid references manutencao_servico(id) on delete cascade,
  aparelho_id      uuid references aparelho(id) on delete cascade,
  o_que            text not null check (length(o_que) between 1 and 200),
  ate              date,
  encerrado_em     timestamptz,
  encerrado_por    uuid,
  encerrado_por_nome text,
  versao           integer not null default 1,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp(),
  constraint ck_manutencao_orcamento_de_que check (num_nonnulls(servico_id, aparelho_id) = 1)
);
alter table manutencao_orcamento enable row level security;

create index if not exists ix_manutencao_orcamento_loja on manutencao_orcamento (tenant_id, unidade_id);
-- Um aberto por serviço e um por aparelho: as empresas novas entram nele, para as respostas ficarem lado a lado.
create unique index if not exists uq_manutencao_orcamento_servico on manutencao_orcamento (servico_id) where servico_id is not null and encerrado_em is null;
create unique index if not exists uq_manutencao_orcamento_aparelho on manutencao_orcamento (aparelho_id) where aparelho_id is not null and encerrado_em is null;

create table if not exists manutencao_orcamento_empresa (
  id                  uuid primary key,
  ordem               bigint generated always as identity,
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  orcamento_id        uuid not null references manutencao_orcamento(id) on delete cascade,
  -- Nulo: a pessoa falou com ela por fora, e o cadastro não a tem.
  fornecedor_id       uuid references fornecedor(id) on delete set null,
  nome                text not null check (length(nome) between 1 and 120),
  -- O texto numerado que sai pelo envio das compras. Nulo: ninguém mandou nada pelo Regem a ela.
  rascunho_id         uuid references compra_rascunho(id) on delete set null,
  preco_centavos      bigint check (preco_centavos is null or preco_centavos between 0 and 100000000),
  vem_em              date,
  inclui              text check (inclui is null or length(inclui) between 1 and 300),
  -- Ela respondeu que não faz, ou que não pode.
  nao_faz             boolean not null default false,
  anotado_em          timestamptz,
  anotado_por         uuid,
  anotado_por_nome    text,
  escolhida_em        timestamptz,
  escolhida_por       uuid,
  escolhida_por_nome  text,
  criado_em           timestamptz not null default clock_timestamp(),
  constraint ck_manutencao_orcamento_empresa_resposta check (
    case when anotado_em is null then num_nonnulls(preco_centavos, vem_em, inclui) = 0 and not nao_faz
         when nao_faz then num_nonnulls(preco_centavos, vem_em) = 0
         else preco_centavos is not null end),
  constraint ck_manutencao_orcamento_empresa_escolhida check (escolhida_em is null or preco_centavos is not null)
);
alter table manutencao_orcamento_empresa enable row level security;

create index if not exists ix_manutencao_orcamento_empresa_dele on manutencao_orcamento_empresa (orcamento_id, ordem);
create index if not exists ix_manutencao_orcamento_empresa_loja on manutencao_orcamento_empresa (tenant_id, unidade_id);
create unique index if not exists uq_manutencao_orcamento_empresa_uma on manutencao_orcamento_empresa (orcamento_id, fornecedor_id) where fornecedor_id is not null;
create unique index if not exists uq_manutencao_orcamento_empresa_rascunho on manutencao_orcamento_empresa (rascunho_id) where rascunho_id is not null;
create unique index if not exists uq_manutencao_orcamento_empresa_escolhida on manutencao_orcamento_empresa (orcamento_id) where escolhida_em is not null;

create table if not exists queda_de_luz (
  -- Do servidor: calculado dele e do instante do último sinal, para a mesma queda lida duas vezes ser uma linha só. Da pessoa: nasce na tela.
  id                 uuid primary key,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null references unidade(id) on delete cascade,
  servidor_id        uuid references equipamento(id) on delete set null,
  origem             text not null check (origem in ('servidor', 'pessoa')),
  caiu_em            timestamptz not null,
  voltou_em          timestamptz,
  -- Fora do horário da loja: só um caixa aberto dizia que ela estava aberta. A pergunta espera o servidor voltar, e a linha só fica se o caixa
  -- seguia aberto (quem fecha o caixa e desliga o computador não teve queda nenhuma).
  pelo_caixa         boolean not null default false,
  -- A resposta à pergunta: nenhum aparelho parou; não foi luz; algum parou (e o caso dele).
  resposta           text check (resposta in ('nada_parou', 'nao_foi_luz', 'parou')),
  respondida_em      timestamptz,
  respondida_por     uuid,
  respondida_por_nome text,
  versao             integer not null default 1,
  criado_por         uuid,
  criado_por_nome    text,
  criado_em          timestamptz not null default clock_timestamp(),
  constraint ck_queda_de_luz_volta check (voltou_em is null or voltou_em >= caiu_em),
  constraint ck_queda_de_luz_resposta check ((resposta is null) = (respondida_em is null))
);
alter table queda_de_luz enable row level security;

create index if not exists ix_queda_de_luz_loja on queda_de_luz (tenant_id, unidade_id, caiu_em desc);
create unique index if not exists uq_queda_de_luz_servidor on queda_de_luz (servidor_id, caiu_em) where origem = 'servidor' and servidor_id is not null;
-- A que ainda não voltou: a rotina olha a cada volta.
create index if not exists ix_queda_de_luz_sem_volta on queda_de_luz (servidor_id) where origem = 'servidor' and voltou_em is null;

create table if not exists caso_de_luz (
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid not null references unidade(id) on delete cascade,
  queda_id         uuid not null references queda_de_luz(id) on delete cascade,
  aparelho_id      uuid not null references aparelho(id) on delete cascade,
  o_que_houve      text not null check (length(o_que_houve) between 1 and 300),
  -- Guarda alimento ou remédio: muda o prazo da vistoria (art. 613). Nasce do tipo do aparelho, e a pessoa corrige.
  guarda_comida    boolean not null,
  -- O número que está na conta de luz.
  instalacao       text check (instalacao is null or length(instalacao) between 1 and 40),
  -- As linhas do desperdício que a pessoa escolheu (`desperdicio`, que sincroniza).
  comida           uuid[] not null default '{}' check (cardinality(comida) <= 200),
  versao           integer not null default 1,
  criado_por       uuid,
  criado_por_nome  text,
  criado_em        timestamptz not null default clock_timestamp()
);
alter table caso_de_luz enable row level security;

create index if not exists ix_caso_de_luz_loja on caso_de_luz (tenant_id, unidade_id);
create index if not exists ix_caso_de_luz_aparelho on caso_de_luz (aparelho_id);
-- O mesmo aparelho na mesma queda é um caso só.
create unique index if not exists uq_caso_de_luz_da_queda on caso_de_luz (queda_id, aparelho_id);

create table if not exists caso_de_luz_passo (
  -- O id nasce na tela de quem anota (V149).
  id              uuid primary key,
  ordem           bigint generated always as identity,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  caso_id         uuid not null references caso_de_luz(id) on delete cascade,
  tipo            text not null check (tipo in ('pedido', 'protocolo', 'vistoria', 'ninguem_veio', 'conserto_antes', 'pediram_papel', 'entreguei_papel',
                                                'resposta', 'pago', 'ouvidoria', 'aneel', 'foto', 'fim', 'desfez')),
  dia             date,
  hora            time,
  -- O protocolo do pedido, da Ouvidoria ou da ANEEL.
  numero          text check (numero is null or length(numero) between 1 and 60),
  -- vistoria: com_papel, sem_papel · resposta: sim, nao · pago: consertaram, trocaram, pagaram · fim: resolvido, desisti, engano ·
  -- foto: etiqueta, visor, comida, papel, outra.
  como            text,
  valor_centavos  bigint check (valor_centavos is null or valor_centavos between 0 and 100000000),
  -- O motivo que eles deram, ou o papel que pediram.
  nota            text check (nota is null or length(nota) between 1 and 300),
  foto_ref        text,
  desfaz_id       uuid references caso_de_luz_passo(id) on delete cascade,
  por             uuid,
  por_nome        text,
  criado_em       timestamptz not null default clock_timestamp(),
  constraint ck_caso_de_luz_passo_forma check (
    case tipo
      when 'desfez' then desfaz_id is not null and num_nonnulls(dia, hora, numero, como, valor_centavos, nota, foto_ref) = 0
      else desfaz_id is null and dia is not null
       and case tipo
             when 'pedido'     then num_nonnulls(como, valor_centavos, nota, foto_ref) = 0
             when 'protocolo'  then numero is not null and num_nonnulls(hora, como, valor_centavos, nota, foto_ref) = 0
             when 'vistoria'   then como is not null and como in ('com_papel', 'sem_papel') and num_nonnulls(hora, numero, valor_centavos, nota) = 0
             when 'resposta'   then como is not null and como in ('sim', 'nao') and num_nonnulls(hora, numero, valor_centavos) = 0
             when 'pago'       then como is not null and como in ('consertaram', 'trocaram', 'pagaram') and num_nonnulls(hora, numero, nota, foto_ref) = 0
             when 'fim'        then como is not null and como in ('resolvido', 'desisti', 'engano') and num_nonnulls(hora, numero, valor_centavos, nota, foto_ref) = 0
             when 'foto'       then como is not null and como in ('etiqueta', 'visor', 'comida', 'papel', 'outra') and foto_ref is not null
                                and num_nonnulls(hora, numero, valor_centavos, nota) = 0
             when 'pediram_papel' then nota is not null and num_nonnulls(hora, numero, como, valor_centavos, foto_ref) = 0
             when 'ouvidoria'  then num_nonnulls(hora, como, valor_centavos, nota, foto_ref) = 0
             when 'aneel'      then num_nonnulls(hora, como, valor_centavos, nota, foto_ref) = 0
             else num_nonnulls(hora, numero, como, valor_centavos, nota, foto_ref) = 0
           end
    end)
);
alter table caso_de_luz_passo enable row level security;

create index if not exists ix_caso_de_luz_passo_caso on caso_de_luz_passo (caso_id, ordem);
create index if not exists ix_caso_de_luz_passo_empresa on caso_de_luz_passo (tenant_id);
create unique index if not exists uq_caso_de_luz_passo_desfaz on caso_de_luz_passo (desfaz_id) where desfaz_id is not null;

create table if not exists manutencao_foto_da_conversa (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  -- Quem mandou: só ela põe a foto em algum lugar.
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  -- A ordem das fotos desta pessoa: é como a conversa diz qual é qual.
  numero          integer not null check (numero > 0),
  midia_id        text not null check (length(midia_id) between 1 and 64),
  sha256          text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  em              timestamptz not null
);
alter table manutencao_foto_da_conversa enable row level security;

-- A mensagem que chega duas vezes é a mesma foto.
create unique index if not exists uq_manutencao_foto_da_conversa_midia on manutencao_foto_da_conversa (colaborador_id, midia_id);
create index if not exists ix_manutencao_foto_da_conversa_empresa on manutencao_foto_da_conversa (tenant_id);
create index if not exists ix_manutencao_foto_da_conversa_em on manutencao_foto_da_conversa (em);

create or replace function manutencao_so_acrescenta() returns trigger language plpgsql as $$
begin
  raise exception '%: o histórico não muda depois de gravado', tg_table_name;
end;
$$;

create or replace trigger trg_aparelho_anotacao_so_acrescenta
  before update on aparelho_anotacao
  for each row execute function manutencao_so_acrescenta();
create or replace trigger trg_caso_de_luz_passo_so_acrescenta
  before update on caso_de_luz_passo
  for each row execute function manutencao_so_acrescenta();

do $$
declare t text;
begin
  foreach t in array array['manutencao_ajuste', 'aparelho_anotacao', 'manutencao_orcamento', 'manutencao_orcamento_empresa', 'queda_de_luz', 'caso_de_luz',
                           'caso_de_luz_passo', 'manutencao_foto_da_conversa'] loop
    if to_regclass(format('%I.%I', current_schema(), t)) is null then
      raise exception '641: a tabela % não entrou', t;
    end if;
  end loop;
end $$;

-- A separação por empresa dentro do banco (`docs/rls-multitenant.md`, "Tabela nova"): as oito tabelas têm `tenant_id` e ganham a regra
-- pela função. Enquanto ela não existir no banco, o bloco não faz nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- A conferência, no mesmo Run: as 8 tabelas com a RLS ligada, as colunas de cada uma, os índices e os gatilhos.
with minhas(nome) as (
  values ('manutencao_ajuste'), ('aparelho_anotacao'), ('manutencao_orcamento'), ('manutencao_orcamento_empresa'), ('queda_de_luz'), ('caso_de_luz'),
         ('caso_de_luz_passo'), ('manutencao_foto_da_conversa')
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
select 'indices', x.tablename::text, count(*)::text
  from pg_indexes x join minhas m on m.nome = x.tablename
 where x.schemaname = current_schema()
 group by x.tablename
union all
select 'gatilho', t.tgname::text, c.relname::text
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and t.tgname in ('trg_aparelho_anotacao_so_acrescenta', 'trg_caso_de_luz_passo_so_acrescenta')
 order by 1, 2;
