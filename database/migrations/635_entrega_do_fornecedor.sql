-- 635 — O DESTILADO QUE SÓ ENTRA COM A NOTA, E O QUE CHEGOU DIFERENTE DO PEDIDO (fase F4 de "Compras e fornecedores"; protótipo
-- `mockups/regem-compras-e-fornecedores.html`, CF-10 a CF-15 na opção recomendada).
--
-- Roda NAS DUAS PONTAS. A primeira parte viaja entre a nuvem e o servidor da loja, porque quem recebe a mercadoria pode estar lá, sem
-- internet. A segunda só existe onde as tabelas das compras prontas existem (mig 623, só na nuvem): o servidor da loja pula o bloco.
--
-- ── O QUE VIAJA ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- item_estoque.destilado     — cachaça, gin, vodca, uísque, rum, licor: 'sim', 'nao' ou vazio. VAZIO É "NINGUÉM DISSE", e o produto entra no
--                              estoque como sempre. Só o 'sim' de uma pessoa liga a exigência.
-- item_estoque.destilado_em  — desde quando. O que já estava na casa nesse dia entra pela primeira contagem; daí em diante, a contagem só
--                              sobe até o que saiu (`backend/src/common/destilado.ts`).
-- compra_item.foto_ref       — a foto do que veio diferente, no recebimento do pedido. A nota avulsa já tem a dela (`recebimento_item`).
-- destilado_entrada          — a prova de cada entrada: a chave de 44 números da nota, a foto do lacre, a do rótulo, o lote e as duas pessoas
--                              que abriram a caixa. `movimento_id` é a entrada no razão (a primeira linha, antes de qualquer correção).
--                              Desfeito o recebimento, `desfeita_em` recebe o dia, e a mesma nota pode entrar de novo.
-- As colunas novas de `item_estoque` e `compra_item` viajam com a linha inteira, como as da mig 628. `destilado_entrada` anda nos DOIS
-- sentidos (`sync-config` 'ambos' + `PUSH_TABLES` do `sync-daemon`: pede `.exe`). Sem `check` e sem chave para outra tabela além da empresa: um
-- valor que uma versão futura escreva não pode prender a linha no caminho.
--
-- ── SÓ NA NUVEM ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- compra_diferenca — o que chegou diferente da nota ou do pedido, uma por linha recebida (`linha_id` é a de `compra_item` ou de
--   `recebimento_item`). O pedido, o que chegou, o custo, a validade e a foto são o RETRATO do recebimento: enquanto ninguém cobrou, eles
--   acompanham a correção; depois de cobrada, o que mudou fica em `mudou`, e o valor cobrado não anda sozinho. `nota` (quanto a nota cobrou)
--   e `nao_serve` são de quem conferiu; vazio = ninguém disse, e sem isso não há valor (`falta` diz o quê). `rascunho_id`: a cobrança aberta que
--   a leva; `cobranca_id`: a última que saiu. O dia da cobrança, o que o fornecedor escreveu e se a mensagem chegou ficam em
--   `compra_envio`. `resposta_*`: como uma pessoa leu o que ele escreveu, com o texto guardado. `conta_id` e `abatido_centavos`: o crédito que já
--   saiu da conta a pagar.
-- compra_licenca — a licença sanitária que cada fornecedor mandou, com a foto. Vale a mais nova que ninguém tirou.
-- compra_ajuste, compra_fornecedor — os ajustes do grupo "A entrada da mercadoria" e a ficha do fornecedor (o que ele vende e por que a loja
--   compra dele). `ficha_versao` é a da ficha; `versao` continua a dos dias de entrega. `entrega_as_desde`: quando a hora combinada mudou pela
--   última vez; a entrega de antes não se mede pela hora de agora. Vazio = é a primeira hora combinada, e ela vale para trás.
-- compra_rascunho — 'cobranca' e 'licenca' já estavam na lista de tipos (mig 623). 'licenca' é o RECADO ao fornecedor: `dados.recado` diz qual
--   ('licenca', 'hora' ou 'contato'), e o dia em que a licença foi pedida sai do envio dele. A lista fechada não muda, para nenhuma trava ser
--   apagada.
-- vencimento_regra — a lei do plástico descartável na cidade e no estado de São Paulo, lida na fonte oficial em 27/12/2026. Quem avisa antes de
--   pedir lê daqui, e a DMS muda no console.
--
-- Idempotente; nada que apague objeto (LIC-171): gatilho por `create or replace trigger`. RLS ligada: só a API lê. NUVEM antes do merge.
set local lock_timeout = '5s';

alter table item_estoque
  add column if not exists destilado    text,
  add column if not exists destilado_em timestamptz;

alter table compra_item add column if not exists foto_ref text;

comment on column item_estoque.destilado is 'Destilado (mig 635): sim | nao | vazio. Vazio = ninguém disse. Com "sim", só entra no estoque com a chave da nota';
comment on column item_estoque.destilado_em is 'Quando virou destilado "sim" (mig 635): a primeira contagem depois disso diz o que já estava na casa';
comment on column compra_item.foto_ref is 'A foto do que veio diferente (mig 635)';

create table if not exists destilado_entrada (
  id               uuid primary key,
  tenant_id        uuid not null references empresa(id) on delete cascade,
  unidade_id       uuid,
  item_id          uuid not null,
  movimento_id     uuid not null,
  origem           text not null,
  origem_id        uuid not null,
  linha_id         uuid not null,
  chave            text not null,
  lote             text not null,
  foto_lacre_ref   text not null,
  foto_rotulo_ref  text not null,
  pessoa1_id       uuid not null,
  pessoa2_id       uuid not null,
  conferida_em     timestamptz not null default clock_timestamp(),
  conferida_por    uuid,
  desfeita_em      timestamptz,
  created_at       timestamptz not null default clock_timestamp(),
  updated_at       timestamptz not null default clock_timestamp()
);
-- A mesma nota no mesmo produto, a prova de uma entrada e as entradas de um produto na loja.
create index if not exists idx_destilado_entrada_item on destilado_entrada (tenant_id, item_id, conferida_em desc);
create index if not exists idx_destilado_entrada_movimento on destilado_entrada (movimento_id);

comment on table destilado_entrada is 'A prova da entrada de cada destilado (mig 635): a chave da nota, as fotos do lacre e do rótulo, o lote e as duas pessoas';

-- O cursor do sync (tenant, updated_at, id), o carimbo (mig 259: respeita `regem.sync`), a exclusão que chega ao outro lado (mig 262)
-- e o marcador que diz ao pull quando consultar a tabela (mig 264). O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['destilado_entrada'] loop
    execute format('create index if not exists %I on %I (tenant_id, updated_at, id)', 'idx_' || t || '_sync', t);
    execute format('create or replace trigger trg_bump_updated_at before update on %I '
                   || 'for each row execute function bump_updated_at()', t);
    execute format('create or replace trigger trg_sync_exclusao after delete on %I '
                   || 'for each row execute function registrar_exclusao_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_ins after insert on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_upd after update on %I '
                   || 'referencing new table as novas for each statement execute function marcar_mudanca_sync()', t);
    execute format('create or replace trigger trg_sync_marcador_del after delete on %I '
                   || 'referencing old table as removidas for each statement execute function marcar_mudanca_sync()', t);
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- ── A parte da nuvem ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
do $$ begin
  if to_regclass(current_schema() || '.compra_rascunho') is null then return; end if;

  alter table compra_ajuste
    -- Abaixo disso a diferença não abre cobrança sozinha: fica anotada e vai junto com a próxima. 0 = qualquer valor.
    add column if not exists cobrar_de_centavos integer not null default 2000 constraint ck_compra_ajuste_cobrar_de check (cobrar_de_centavos in (0, 2000, 5000)),
    add column if not exists pedir_licenca boolean not null default true;

  alter table compra_fornecedor
    -- alimento | outro. Vazio: ninguém disse, e a lista decide pelo que ele vende à loja.
    add column if not exists vende text constraint ck_compra_fornecedor_vende check (vende in ('alimento', 'outro')),
    add column if not exists criterio text,
    add column if not exists ficha_versao integer not null default 0,
    add column if not exists entrega_as_desde timestamptz;

  create table if not exists compra_diferenca (
    id                 uuid primary key default gen_random_uuid(),
    tenant_id          uuid not null references empresa(id) on delete cascade,
    unidade_id         uuid not null references unidade(id) on delete cascade,
    -- Vazio: a entrega não diz de quem veio. Sem fornecedor não há a quem cobrar.
    fornecedor_id      uuid references fornecedor(id) on delete cascade,
    item_id            uuid not null references item_estoque(id) on delete cascade,
    origem             text not null,
    documento_id       uuid not null,
    linha_id           uuid not null,

    -- O retrato do recebimento, na unidade do estoque.
    dia                date not null,
    conferida_em       timestamptz not null,
    conferida_por      uuid,
    nota_ref           text,
    motivo             text not null,
    pedido             numeric,
    chegou             numeric not null,
    custo              numeric,
    validade           date,
    foto_ref           text,

    -- O que uma pessoa disse.
    nota               numeric,
    -- recebimento (a nota avulsa) | sefaz (a nota confirmada) | pessoa
    nota_de            text,
    nao_serve          numeric,
    -- O recebimento não dizia, e uma pessoa disse aqui: enquanto ele não disser, vale o que ela disse. A foto dela vale sempre.
    preco_dito         boolean not null default false,
    fornecedor_dito    boolean not null default false,
    foto_dita          boolean not null default false,

    -- A conta.
    quantidade         numeric,
    valor_centavos     bigint,
    -- nota | quantas | preco | fornecedor
    falta              text,

    rascunho_id        uuid references compra_rascunho(id) on delete set null,
    cobranca_id        uuid references compra_rascunho(id) on delete set null,
    mudou              jsonb,
    falou_em           timestamptz,
    falou_por          uuid,

    resposta_diz       text,
    resposta_texto     text,
    -- O dia em que ele escreveu, e quando uma pessoa leu.
    resposta_dia       date,
    resposta_lida_em   timestamptz,
    resposta_por       uuid,
    -- envio (a resposta que chegou no Regem) | colada
    resposta_de        text,

    conta_id           uuid,
    abatido_centavos   bigint,
    acertada_em        timestamptz,
    acertada_por       uuid,
    -- abatida | pessoa | so_o_que_chegou (a nota cobrou só o que veio)
    acertada_como      text,
    acertada_texto     text,

    versao             integer not null default 1,
    created_at         timestamptz not null default clock_timestamp(),
    updated_at         timestamptz not null default clock_timestamp(),
    constraint ck_compra_diferenca_origem check (origem in ('compra', 'recebimento')),
    constraint ck_compra_diferenca_quanto check (chegou >= 0 and nota >= 0 and nao_serve >= 0 and quantidade >= 0 and valor_centavos >= 0),
    constraint ck_compra_diferenca_resposta check ((resposta_diz is null) = (resposta_lida_em is null) and (resposta_diz is null) = (resposta_texto is null)),
    constraint ck_compra_diferenca_abate check ((conta_id is null) = (abatido_centavos is null) and (acertada_como is distinct from 'abatida' or conta_id is not null)),
    constraint ck_compra_diferenca_acertada check ((acertada_em is null) = (acertada_como is null))
  );
  alter table compra_diferenca enable row level security;
  create unique index if not exists uq_compra_diferenca_linha on compra_diferenca (linha_id);
  create index if not exists ix_compra_diferenca_loja on compra_diferenca (tenant_id, unidade_id, dia desc);
  create index if not exists ix_compra_diferenca_fornecedor on compra_diferenca (fornecedor_id, dia desc);
  create index if not exists ix_compra_diferenca_rascunho on compra_diferenca (rascunho_id) where rascunho_id is not null;
  create index if not exists ix_compra_diferenca_conta on compra_diferenca (conta_id) where conta_id is not null;
  -- Os avisos do Mister olham as abertas de todas as empresas de minuto em minuto.
  create index if not exists ix_compra_diferenca_aberta on compra_diferenca (tenant_id) where acertada_em is null;

  -- Uma cobrança aberta por fornecedor em cada loja: a diferença nova entra nela. E um recado aberto de cada tipo.
  create unique index if not exists uq_compra_rascunho_cobranca on compra_rascunho (tenant_id, unidade_id, fornecedor_id)
    where tipo = 'cobranca' and situacao = 'aberto';
  create unique index if not exists uq_compra_rascunho_recado on compra_rascunho (tenant_id, unidade_id, fornecedor_id, (dados->>'recado'))
    where tipo = 'licenca' and situacao = 'aberto';
  -- Os avisos do Mister olham, de todas as empresas, o que foi mandado nestes dias: quem não respondeu e quem acabou de responder.
  create index if not exists ix_compra_envio_terminou on compra_envio (terminou_em) where situacao = 'mandado';

  create table if not exists compra_licenca (
    id             uuid primary key default gen_random_uuid(),
    tenant_id      uuid not null references empresa(id) on delete cascade,
    fornecedor_id  uuid not null references fornecedor(id) on delete cascade,
    numero         text,
    -- Vazio: a licença não tem prazo escrito.
    validade       date,
    foto_ref       text not null,
    guardada_em    timestamptz not null default clock_timestamp(),
    guardada_por   uuid,
    tirada_em      timestamptz,
    tirada_por     uuid
  );
  alter table compra_licenca enable row level security;
  create index if not exists ix_compra_licenca_fornecedor on compra_licenca (fornecedor_id, guardada_em desc);
  create index if not exists ix_compra_licenca_empresa on compra_licenca (tenant_id);
end $$;

-- A lei de cada lugar é dado da distribuição e mora em `vencimento_regra` (mig 605, só na nuvem). A que a DMS já escreveu no console fica.
do $$ begin
  if to_regclass(current_schema() || '.vencimento_regra') is not null then
    insert into vencimento_regra
      (id, tipo, abrangencia, uf, codigo_municipio, municipio, prazo_tipo, prazo_texto, norma, norma_url, observacao, conferida_em,
       conferida_por_nome, criado_por_nome)
    values
      ('0a7f5e0c-3d1b-4c7e-9a52-6f0b7d1c2e35', 'plastico_descartavel', 'cidade', 'SP', 3550308, 'São Paulo', 'texto',
       'Copo, prato, talher e agitador de bebida de plástico não podem ser entregues ao cliente. Pode o biodegradável, o compostável ou o reutilizável',
       'Lei municipal 17.261/2020, art. 1º',
       'https://legislacao.prefeitura.sp.gov.br/leis/lei-17261-de-13-de-janeiro-de-2020',
       'Vale para hotéis, restaurantes, bares, padarias e outros estabelecimentos. No lugar, material biodegradável, compostável ou reutilizável (art. 2º). A primeira autuação é advertência; a segunda, multa de R$ 1.000,00 (art. 5º).',
       date '2026-12-27', 'Distribuição', 'Distribuição'),
      ('5c2d9b14-8e6a-4f3d-b0c7-1a94e5d7f682', 'canudo_plastico', 'estado', 'SP', null, null, 'texto',
       'Canudo de plástico não pode ser entregue ao cliente. Pode o de papel, o comestível ou o biodegradável',
       'Lei estadual 17.110/2019, art. 1º',
       'https://www.al.sp.gov.br/repositorio/legislacao/lei/2019/lei-17110-12.07.2019.html',
       'Vale para hotéis, restaurantes, bares, padarias e outros estabelecimentos. No lugar, canudo de papel reciclável, comestível ou biodegradável, embalado um a um em envelope do mesmo material.',
       date '2026-12-27', 'Distribuição', 'Distribuição')
    on conflict do nothing;
  end if;
end $$;

-- A separação por empresa dentro do banco (mig 615, só na nuvem): as tabelas novas recebem a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` (no servidor da loja, a última diz que a parte da nuvem não é dele) =====
select e.tabela || '.' || e.coluna as objeto,
       exists (select 1 from information_schema.columns c
                where c.table_schema = current_schema() and c.table_name = e.tabela and c.column_name = e.coluna and c.data_type = e.tipo) as ok
  from (values ('item_estoque', 'destilado', 'text'), ('item_estoque', 'destilado_em', 'timestamp with time zone'),
               ('compra_item', 'foto_ref', 'text')) as e(tabela, coluna, tipo)
union all
select 'destilado_entrada (5 gatilhos, cursor do sync, RLS)',
       to_regclass(current_schema() || '.destilado_entrada') is not null
       and (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = current_schema() and c.relname = 'destilado_entrada' and not g.tgisinternal
               and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins', 'trg_sync_marcador_upd', 'trg_sync_marcador_del')) = 5
       and coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                      where n.nspname = current_schema() and c.relname = 'destilado_entrada'), false)
       and to_regclass(current_schema() || '.idx_destilado_entrada_sync') is not null
union all
select 'a parte da nuvem (só onde as compras prontas existem)',
       to_regclass(current_schema() || '.compra_rascunho') is null
       or ((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = current_schema() and c.relname in ('compra_diferenca', 'compra_licenca') and c.relrowsecurity) = 2
           and (select count(*) from information_schema.columns
                 where table_schema = current_schema()
                   and ((table_name = 'compra_ajuste' and column_name in ('cobrar_de_centavos', 'pedir_licenca'))
                     or (table_name = 'compra_fornecedor' and column_name in ('vende', 'criterio', 'ficha_versao', 'entrega_as_desde')))) = 6
           and to_regclass(current_schema() || '.uq_compra_rascunho_cobranca') is not null
           and to_regclass(current_schema() || '.uq_compra_rascunho_recado') is not null
           and to_regclass(current_schema() || '.ix_compra_diferenca_aberta') is not null
           and to_regclass(current_schema() || '.ix_compra_envio_terminou') is not null)
union all
select 'a lei do plástico (só onde as regras por cidade existem)',
       case when to_regclass(current_schema() || '.vencimento_regra') is null then true
            else coalesce((xpath('/row/n/text()', query_to_xml(format(
                   'select count(*) as n from %I.vencimento_regra where tipo in (''plastico_descartavel'', ''canudo_plastico'')', current_schema()), false, true, '')))[1]::text::int >= 2, false) end;
