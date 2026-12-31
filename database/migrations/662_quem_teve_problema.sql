-- @cloud-only
-- 662 — QUEM TEVE PROBLEMA E O REGISTRO DO MÊS, as fases RC3, RC4 e RC5 das avaliações com resposta (protótipo
-- `mockups/regem-avaliacoes-e-clientes.html`). Só NUVEM: a desculpa sai pelo WhatsApp da loja e o limite é da empresa inteira. As seis
-- tabelas ficam em SO_NUVEM no `backend/edge/sync-daemon.mjs`. Nenhuma tabela que já existe muda. ⚠️ NUVEM antes do merge.
--
-- Quem teve problema NÃO tem tabela própria: sai do pedido, da nota e do caso do Atendimento a cada leitura. Aqui fica só o que alguém fez:
-- `avaliacao_problema`: o que a loja conferiu ou decidiu de um pedido (uma linha por pedido).
-- `avaliacao_desculpa`: o livro das desculpas, com o que foi junto, o valor pelo preço do cardápio e quem deu. É dele que sai a conta do
--   limite: `mandando`, `mandada` e `incerta` contam; `falhou` não conta e não segura uma nova. `tentativa` é a chave do toque: a repetição
--   da rede não dá duas. `caso_id` é o prêmio mandado pelo botão do Atendimento, que entra na mesma conta.
-- `avaliacao_ajuste`: os ajustes da empresa. Os quatro limites são nulos até o presidente dizer quanto a loja pode dar: não há número
--   inventado. A linha é travada em cada concessão, e por isso dois gerentes não passam do último valor do mês ao mesmo tempo.
-- `avaliacao_reclamacao`: a que chegou por outro lugar (Reclame Aqui, balcão), escrita pela equipe, sem o nome do cliente.
-- `avaliacao_registro`: do Google, só o que é da loja: o dia, o assunto por uma lista fixa e o que ela fez. O texto e a nota dele somem em 30
--   dias, pela regra do lugar, e não entram aqui.
-- `avaliacao_motivo_decisao`: o que se fez do motivo que se repete, e até quando se olham as notas para saber se resolveu.
--
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada, com a regra por empresa posta pelo bloco do fim (mig 615). Os carimbos são
-- clock_timestamp(): dois da mesma transação não empatam (ERR-379).

set local lock_timeout = '5s';

create table if not exists avaliacao_problema (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid references unidade(id) on delete cascade,
  pedido_id           uuid not null,
  -- O que quem montou respondeu. "Ninguém lembra": na dúvida, a loja fica com o cliente.
  conferencia         text,
  conferida_em        timestamptz,
  conferida_por       uuid,
  conferida_por_nome  text,
  dispensa            text,
  dispensada_em       timestamptz,
  dispensada_por      uuid,
  dispensada_por_nome text,
  -- "Pedir uma foto", "Esperar a pessoa chamar" e "Pedir ao presidente".
  foto_pedida_em      timestamptz,
  espera_em           timestamptz,
  presidente_em       timestamptz,
  presidente_por      uuid,
  presidente_por_nome text,
  criado_em           timestamptz not null default clock_timestamp(),
  -- Sobe a cada mudança que a pessoa vê: o botão leva a versão que estava na tela.
  versao              integer not null default 1,
  constraint ck_avaliacao_problema_conferencia check ((conferencia is null) = (conferida_em is null) and (conferencia is null or conferencia in ('saiu_sem', 'saiu_certo', 'ninguem_lembra'))),
  constraint ck_avaliacao_problema_dispensa check ((dispensa is null) = (dispensada_em is null) and (dispensa is null or dispensa in ('falei', 'nao_foi_erro', 'outro')))
);
alter table avaliacao_problema enable row level security;

create unique index if not exists uq_avaliacao_problema_pedido on avaliacao_problema (tenant_id, pedido_id);

create table if not exists avaliacao_desculpa (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid references unidade(id) on delete cascade,
  pedido_id        uuid,
  caso_id          uuid,
  cliente_id       uuid,
  chave_telefone   text,
  tentativa        uuid not null,
  situacao         text not null default 'mandando',
  -- O que a pessoa escreveu e mandou.
  texto            text,
  compensacao      text not null default 'nada',
  -- O prêmio do Clube ou o produto do cardápio, e o cupom que saiu dele.
  premio_id        uuid,
  produto_id       uuid,
  direito_id       uuid,
  cupom_id         uuid,
  brinde_nome      text,
  valor_centavos   integer not null default 0,
  vale_ate         date,
  -- 'conversa' é de graça; 'modelo' é a mensagem paga, com o custo pelo preço da categoria, em milésimos de real.
  via              text,
  custo_milesimos  integer not null default 0,
  wamid            text,
  falha            text,
  -- O dia da loja em que saiu: é por ele que o limite do dia e o do mês se contam.
  dia              date not null,
  dada_em          timestamptz not null default clock_timestamp(),
  dada_por         uuid,
  dada_por_nome    text,
  constraint ck_avaliacao_desculpa_situacao check (situacao in ('mandando', 'mandada', 'incerta', 'falhou')),
  constraint ck_avaliacao_desculpa_de_quem check (pedido_id is not null or caso_id is not null),
  constraint ck_avaliacao_desculpa_compensacao check (
    compensacao in ('nada', 'premio', 'cupom') and valor_centavos >= 0 and (compensacao <> 'nada' or valor_centavos = 0) and (compensacao = 'nada' or brinde_nome is not null)),
  constraint ck_avaliacao_desculpa_via check (via is null or via in ('conversa', 'modelo')),
  constraint ck_avaliacao_desculpa_custo check (custo_milesimos >= 0)
);
alter table avaliacao_desculpa enable row level security;

create unique index if not exists uq_avaliacao_desculpa_tentativa on avaliacao_desculpa (tenant_id, tentativa);
-- Uma desculpa por pedido. A que falhou no envio não segura a seguinte.
create unique index if not exists uq_avaliacao_desculpa_pedido on avaliacao_desculpa (tenant_id, pedido_id) where pedido_id is not null and situacao <> 'falhou';
create unique index if not exists uq_avaliacao_desculpa_caso on avaliacao_desculpa (tenant_id, caso_id) where caso_id is not null and situacao <> 'falhou';
create index if not exists ix_avaliacao_desculpa_dia on avaliacao_desculpa (tenant_id, dia);
create index if not exists ix_avaliacao_desculpa_cliente on avaliacao_desculpa (tenant_id, chave_telefone, dia desc) where chave_telefone is not null;
create index if not exists ix_avaliacao_desculpa_wamid on avaliacao_desculpa (tenant_id, wamid) where wamid is not null;
create index if not exists ix_avaliacao_desculpa_saindo on avaliacao_desculpa (dada_em) where situacao = 'mandando';

create table if not exists avaliacao_ajuste (
  tenant_id              uuid primary key references empresa(id) on delete cascade,
  limite_caso_centavos   integer,
  limite_cliente_dias    integer,
  limite_dia_centavos    integer,
  limite_mes_centavos    integer,
  limite_em              timestamptz,
  limite_por             uuid,
  limite_por_nome        text,
  ler_google             boolean not null default true,
  -- Avisar na hora: a nota até este número. 5 = todas.
  avisar_ate             smallint not null default 2,
  tom                    text not null default 'proximo',
  quem_manda             text not null default 'gerente',
  so_conversa_aberta     boolean not null default true,
  resumo_semanal         boolean not null default true,
  atualizado_em          timestamptz not null default clock_timestamp(),
  atualizado_por         uuid,
  versao                 integer not null default 1,
  constraint ck_avaliacao_ajuste_limite check (
    num_nonnulls(limite_caso_centavos, limite_cliente_dias, limite_dia_centavos, limite_mes_centavos) in (0, 4)
    and (limite_caso_centavos is null or (limite_caso_centavos > 0 and limite_cliente_dias > 0 and limite_dia_centavos >= limite_caso_centavos and limite_mes_centavos >= limite_dia_centavos))),
  constraint ck_avaliacao_ajuste_avisar check (avisar_ate in (2, 3, 5)),
  constraint ck_avaliacao_ajuste_tom check (tom in ('proximo', 'formal')),
  constraint ck_avaliacao_ajuste_quem check (quem_manda in ('gerente', 'presidente'))
);
alter table avaliacao_ajuste enable row level security;

create table if not exists avaliacao_reclamacao (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null references unidade(id) on delete cascade,
  tentativa       uuid not null,
  lugar           text not null,
  chegou_em       timestamptz not null,
  o_que           text not null,
  feito           text,
  resolvida_dia   date,
  criada_em       timestamptz not null default clock_timestamp(),
  criada_por      uuid,
  criada_por_nome text,
  mudada_em       timestamptz,
  mudada_por      uuid,
  mudada_por_nome text,
  tirada_em       timestamptz,
  versao          integer not null default 1,
  constraint ck_avaliacao_reclamacao_lugar check (lugar in ('reclame_aqui', 'consumidor', 'balcao', 'telefone', 'outro')),
  constraint ck_avaliacao_reclamacao_resolvida check (resolvida_dia is null or feito is not null)
);
alter table avaliacao_reclamacao enable row level security;

create unique index if not exists uq_avaliacao_reclamacao_tentativa on avaliacao_reclamacao (tenant_id, tentativa);
create index if not exists ix_avaliacao_reclamacao_periodo on avaliacao_reclamacao (tenant_id, chegou_em desc);
create index if not exists ix_avaliacao_reclamacao_loja on avaliacao_reclamacao (unidade_id);

create table if not exists avaliacao_registro (
  avaliacao_id   uuid primary key,
  tenant_id      uuid not null references empresa(id) on delete cascade,
  unidade_id     uuid not null references unidade(id) on delete cascade,
  chegou_em      timestamptz not null,
  motivo         text not null,
  resolvida_dia  date,
  como           text,
  guardada_em    timestamptz not null default clock_timestamp(),
  constraint ck_avaliacao_registro_motivo check (motivo in ('murcha', 'faltou', 'atraso', 'frio', 'outro')),
  constraint ck_avaliacao_registro_como check ((resolvida_dia is null) = (como is null) and (como is null or como in ('respondida', 'falei', 'nao_respondeu')))
);
alter table avaliacao_registro enable row level security;

create index if not exists ix_avaliacao_registro_periodo on avaliacao_registro (tenant_id, chegou_em desc);
create index if not exists ix_avaliacao_registro_loja on avaliacao_registro (unidade_id);

create table if not exists avaliacao_motivo_decisao (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references empresa(id) on delete cascade,
  unidade_id   uuid references unidade(id) on delete cascade,
  motivo       text not null,
  decisao      text not null,
  -- Quantas notas havia quando se decidiu, e até que dia se olham as seguintes.
  notas        integer not null,
  dia          date not null,
  olhar_ate    date not null,
  em           timestamptz not null default clock_timestamp(),
  por          uuid,
  por_nome     text,
  -- O recado vai a quem cuida da loja, pelo Mister. Falso: quem decidiu já cuida dela, ou ninguém de lá recebe.
  recado       boolean not null default false,
  constraint ck_avaliacao_motivo_decisao check (decisao in ('avisada', 'agora_nao') and motivo in ('murcha', 'faltou', 'atraso', 'frio') and olhar_ate >= dia)
);
alter table avaliacao_motivo_decisao enable row level security;

create index if not exists ix_avaliacao_motivo_decisao on avaliacao_motivo_decisao (tenant_id, dia desc);
create index if not exists ix_avaliacao_motivo_decisao_loja on avaliacao_motivo_decisao (unidade_id) where unidade_id is not null;

-- A separação por empresa (mig 615): as seis ganham a regra pela função. No servidor da loja ela não existe.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
with minhas(nome, colunas) as (
  values ('avaliacao_problema', 19), ('avaliacao_desculpa', 26), ('avaliacao_ajuste', 17), ('avaliacao_reclamacao', 17), ('avaliacao_registro', 8), ('avaliacao_motivo_decisao', 12)
)
select m.nome as objeto,
       exists (select 1 from pg_class c where c.oid = to_regclass(m.nome) and c.relrowsecurity)
       and (select count(*) = m.colunas from information_schema.columns i where i.table_schema = current_schema() and i.table_name = m.nome) as ok
  from minhas m
union all
select 'os índices que não deixam repetir',
       (select count(*) = 5 from pg_indexes x join minhas m on m.nome = x.tablename
         where x.schemaname = current_schema() and x.indexname like 'uq\_%')
union all
-- Onde a separação por empresa existe (a nuvem, com a mig 615), as seis têm a regra dela.
select 'a regra por empresa',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(*) = 6 from pg_policies p join minhas m on m.nome = p.tablename
            where p.schemaname = current_schema() and p.policyname = 'barreira_empresa');
