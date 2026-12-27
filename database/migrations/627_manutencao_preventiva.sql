-- 627 — MANUTENÇÃO PREVENTIVA (fase M1; protótipo `mockups/regem-manutencao-preventiva.html`, MT-1 a MT-14, nas opções
-- recomendadas).
--
-- A loja diz o que tem (a ficha de cada aparelho) e de quanto em quanto tempo cada coisa é limpa ou revista; o Regem lembra. A agenda
-- nasce VAZIA e o aviso nasce DESLIGADO em toda loja: sem usar, nada muda, nem na tela dos pedidos de manutenção.
--
-- aparelho             — o cadastro único da cozinha (mig 622) ganha a FICHA: marca e modelo, série, a compra, os meses de garantia, a
--                        potência do ar-condicionado e a foto da etiqueta. A garantia é CALCULADA, nunca gravada. O aparelho que muda
--                        de loja é outra linha, que aponta a de antes (`veio_de`): o que aconteceu fica na loja em que aconteceu.
-- pedido_manutencao    — `aparelho_id`: de qual aparelho é o conserto (antes, só pelo nome). `equipamento_id` é a dos computadores.
-- manutencao_config    — os ajustes da loja (uma linha por loja, com o id pela chave empresa + loja).
-- manutencao_servico   — o que tem data: de um aparelho ou de uma coisa que não é aparelho (a caixa de gordura, o óleo usado). Todo prazo
--                        diz DE ONDE VEIO; sem origem não há prazo, e a tela diz "Sem data" (MT-3). A próxima data NÃO é gravada.
-- manutencao_registro  — "já foi feito", "deu problema antes da hora" e o desfazer. Só se ACRESCENTA: errou, entra uma linha que
--                        aponta a de antes, com o motivo, e a data de antes volta a valer.
-- aparelho_parada      — "parou" e "voltou a funcionar", cada um numa linha, com o dia. Também só se acrescenta: é a prova de quando
--                        cada aparelho parou.
--
-- Os ids vêm de quem anota: a mesma anotação que chega duas vezes é a MESMA linha.
--
-- Sincroniza nos DOIS sentidos: a equipe anota no servidor da loja, com ou sem internet, e o presidente vê e muda de fora.
-- `sync-config` 'ambos' + `PUSH_TABLES` do `sync-daemon` (pede `.exe`). Sem CHECK nem chave para outra tabela além da empresa: uma
-- regra diferente entre os dois lados prenderia a linha no caminho. O papel (`papel_id`) mora em Vencimentos, que é só da nuvem: a
-- coluna aponta sem chave.
--
-- NÃO é só da nuvem: o servidor da loja lê e grava aqui. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente; os gatilhos vão por
-- `create or replace trigger` — nada que apague objeto.
set local lock_timeout = '5s';

create table if not exists manutencao_config (
  id                 uuid primary key,
  tenant_id          uuid not null references empresa(id) on delete cascade,
  unidade_id         uuid not null,
  lembrar            boolean not null default false,
  folga_equipe       integer not null default 3,
  prazo_curto        text not null default 'propor',
  gerente_ve_valor   boolean not null default false,
  tarefas            jsonb not null default '[]'::jsonb,
  mudado_por         uuid,
  mudado_por_nome    text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

create table if not exists manutencao_servico (
  id              uuid primary key,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null,
  aparelho_id     uuid,
  chave           text not null,
  nome            text not null,
  que             text not null,
  prazo_n         integer,
  prazo_unidade   text,
  origem          text,
  origem_texto    text,
  origem_url      text,
  empresa         boolean not null default false,
  empresa_nome    text,
  folga           integer,
  ultima_em       date,
  quando_encher   boolean not null default false,
  cabe            numeric(10,2),
  tem             numeric(10,2),
  tem_dia         date,
  tem_em          timestamptz,
  por_dia         numeric(10,2),
  papel_tipo      text,
  papel_id        uuid,
  em_uso          boolean not null default true,
  por             uuid,
  por_nome        text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists manutencao_registro (
  id              uuid primary key,
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid not null,
  servico_id      uuid not null,
  tipo            text not null,
  dia             date not null,
  quem_fez        text,
  valor_centavos  integer,
  foto_ref        text,
  nota            text,
  desfaz_id       uuid,
  em              timestamptz not null,
  por             uuid,
  por_nome        text,
  created_at      timestamptz not null default clock_timestamp(),
  updated_at      timestamptz not null default now()
);

create table if not exists aparelho_parada (
  id           uuid primary key,
  tenant_id    uuid not null references empresa(id) on delete cascade,
  unidade_id   uuid not null,
  aparelho_id  uuid not null,
  tipo         text not null,
  dia          date not null,
  nota         text,
  em           timestamptz not null,
  por          uuid,
  por_nome     text,
  created_at   timestamptz not null default clock_timestamp(),
  updated_at   timestamptz not null default now()
);

alter table aparelho
  add column if not exists marca_modelo    text,
  add column if not exists serie           text,
  add column if not exists comprado_em     date,
  add column if not exists garantia_meses  integer,
  add column if not exists btu             integer,
  add column if not exists etiqueta_ref    text,
  add column if not exists veio_de         uuid;

alter table pedido_manutencao
  add column if not exists aparelho_id uuid;

-- As leituras da tela: o ajuste e os serviços da loja, o que foi feito em cada um, a última parada de cada aparelho e o pedido aberto.
create unique index if not exists uq_manutencao_config_loja on manutencao_config (tenant_id, unidade_id);
create index if not exists idx_manutencao_servico_loja on manutencao_servico (tenant_id, unidade_id);
create index if not exists idx_manutencao_servico_aparelho on manutencao_servico (aparelho_id) where aparelho_id is not null;
create index if not exists idx_manutencao_registro_servico on manutencao_registro (servico_id, dia desc);
create index if not exists idx_manutencao_registro_loja on manutencao_registro (tenant_id, unidade_id, em desc);
create index if not exists idx_aparelho_parada_aparelho on aparelho_parada (aparelho_id, em desc);
create index if not exists idx_aparelho_parada_loja on aparelho_parada (tenant_id, unidade_id);
create index if not exists idx_pedido_manutencao_aparelho on pedido_manutencao (aparelho_id) where aparelho_id is not null;

-- O cursor do sync (tenant, updated_at, id), o carimbo (mig 259: respeita `regem.sync`), a exclusão que chega ao outro lado (mig 262)
-- e o marcador que diz ao pull quando consultar a tabela (mig 264). O teste do sync lê os nomes do `array[...]`. Só o app lê: sem
-- política, a API do Supabase não enxerga nada.
do $$
declare t text;
begin
  foreach t in array array['manutencao_config', 'manutencao_servico', 'manutencao_registro', 'aparelho_parada'] loop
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

comment on column aparelho.marca_modelo is 'A ficha (mig 627): marca e modelo, como na etiqueta';
comment on column aparelho.comprado_em is 'O dia da compra. A garantia é calculada (compra + meses), nunca gravada';
comment on column aparelho.garantia_meses is 'Meses de garantia. Zero = comprado sem garantia; nulo = ninguém disse';
comment on column aparelho.btu is 'A potência do ar-condicionado, em BTU/h (só ele tem)';
comment on column aparelho.etiqueta_ref is 'A foto da etiqueta';
comment on column aparelho.veio_de is 'A linha deste aparelho na loja em que ele estava antes: a história de lá fica lá';
comment on column pedido_manutencao.aparelho_id is 'O aparelho do cadastro único (tabela aparelho, mig 622). equipamento_id é a dos computadores';
comment on table manutencao_config is
  'Manutenção preventiva (mig 627): os ajustes da loja. O aviso nasce desligado. Id = uuidDeChave(''manutencao_config'', tenant_id, unidade_id)';
comment on column manutencao_config.prazo_curto is 'Duas vezes antes da hora: propor (um prazo menor) | avisar (só avisar)';
comment on column manutencao_config.tarefas is 'Os nomes das tarefas de todo dia que a agenda mostra (a tarefa nasce de novo a cada dia, em Tarefas: o que se repete é o nome)';
comment on table manutencao_servico is
  'Manutenção preventiva (mig 627): o que tem data. A próxima data é calculada da última vez, nunca gravada. Sem origem, não há prazo';
comment on column manutencao_servico.chave is 'O serviço da lista de sugestões; outro = escrito pela pessoa';
comment on column manutencao_servico.origem is 'De onde o prazo veio: manual | cidade (com a norma) | referencia (não é lei) | loja';
comment on column manutencao_servico.folga is 'Com quantos dias de antecedência avisa quando é uma empresa. Nulo na equipe: vale o ajuste da loja';
comment on column manutencao_servico.ultima_em is 'A última vez, contada por quem cadastrou, antes de haver registro';
comment on column manutencao_servico.quando_encher is 'O óleo usado: no lugar do prazo, quanto cabe, quanto tem e quanto entra por dia';
comment on column manutencao_servico.papel_id is 'O laudo ou certificado guardado em Vencimentos (vencimento_papel, só na nuvem)';
comment on table manutencao_registro is
  'Manutenção preventiva (mig 627): feito | falha (deu problema antes da hora) | desfez (aponta em desfaz_id a que deixa de valer). Só se acrescenta';
comment on column manutencao_registro.valor_centavos is 'Quanto custou. O servidor não manda ao gerente sem o ajuste do presidente';
comment on table aparelho_parada is
  'Manutenção preventiva (mig 627): parou | voltou, com o dia. Só se acrescenta: vale a última anotada';

-- A regra de cada lugar é dado da distribuição e mora em `vencimento_regra` (mig 605, só na nuvem): o servidor da loja não tem a tabela.
-- Lidas na fonte oficial em 27/12/2026. A DMS pode já ter escrito a dela no console: a que está lá fica.
do $$ begin
  if to_regclass(current_schema() || '.vencimento_regra') is not null then
    insert into vencimento_regra
      (id, tipo, abrangencia, uf, codigo_municipio, municipio, prazo_tipo, prazo_meses, norma, norma_url, observacao, conferida_em,
       conferida_por_nome, criado_por_nome)
    values
      ('d2961da0-4f6a-4951-95a2-4b411bc54980', 'termometro', 'cidade', 'SP', 3550308, 'São Paulo', 'meses', 12,
       'Portaria SMS 2.619/2011, item 3.4',
       'https://legislacao.prefeitura.sp.gov.br/leis/portaria-secretaria-municipal-da-saude-2619-de-6-de-dezembro-de-2011',
       'Os instrumentos de medição são calibrados todo ano, ou como o fabricante recomenda.',
       date '2026-12-27', 'Distribuição', 'Distribuição'),
      ('fd28fbe6-c711-49ea-8008-948e1626038c', 'termometro', 'estado', 'RS', null, null, 'meses', 12,
       'Portaria SES 799/2023, item 3.18',
       'https://www.estado.rs.gov.br/upload/arquivos/portaria-ses-799-2023.pdf',
       'A calibração dos instrumentos que medem a temperatura é feita, no mínimo, todo ano.',
       date '2026-12-27', 'Distribuição', 'Distribuição'),
      ('4efb01fc-11b6-468e-b326-e17ecfb049b9', 'pmoc', 'estado', 'RJ', null, null, 'meses', 12,
       'Lei estadual 4.192/2003, art. 1º',
       'https://vigilanciasanitaria.prefeitura.rio/wp-content/uploads/sites/84/2023/05/LeiEstadual4192de01.10.2003.pdf',
       'É a limpeza geral dos aparelhos de ar-condicionado e dos dutos de refrigeração central nos prédios comerciais, uma vez por ano. O plano de manutenção é outra exigência.',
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

-- ===== Conferência (no mesmo Run): as seis linhas têm de vir com `ok = true` =====
select t as objeto,
       to_regclass(current_schema() || '.' || t) is not null
       and (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
             join pg_namespace n on n.oid = c.relnamespace
             where n.nspname = current_schema() and c.relname = t and not g.tgisinternal
               and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                                'trg_sync_marcador_upd', 'trg_sync_marcador_del')) = 5
       and coalesce((select c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
                      where n.nspname = current_schema() and c.relname = t), false)
       and exists (select 1 from pg_indexes i where i.schemaname = current_schema() and i.tablename = t
                    and i.indexname = 'idx_' || t || '_sync') as ok
  from unnest(array['manutencao_config', 'manutencao_servico', 'manutencao_registro', 'aparelho_parada']) as t
union all
select 'a ficha em aparelho (7 colunas)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'aparelho'
           and column_name in ('marca_modelo', 'serie', 'comprado_em', 'garantia_meses', 'btu', 'etiqueta_ref', 'veio_de')) = 7
union all
select 'pedido_manutencao.aparelho_id',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'pedido_manutencao' and column_name = 'aparelho_id');
