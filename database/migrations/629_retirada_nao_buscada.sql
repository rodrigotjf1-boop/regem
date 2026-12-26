-- 629 — A RETIRADA QUE NINGUÉM BUSCA (pedido do dono, 26/12/2026; protótipo `mockups/regem-retirada-nao-buscada.html`).
--
-- O contador no cartão da Retirada, o aviso ao cliente no primeiro prazo, o caso no Atendimento no segundo, e a conta de quem
-- pede e não vai buscar (1 atenção, 2 alerta, 3 bloqueado para retirar).
--
-- 1. `retirada_espera`: UMA LINHA POR PEDIDO (o `id` É o id do pedido) — o aviso que saiu, até quando o pedido fica guardado, o
--    que o cliente respondeu e o caso aberto. Só a NUVEM escreve (o WhatsApp e o Atendimento moram lá; o "Esperar mais 10 min"
--    da loja pede à nuvem) e a tabela só DESCE. À parte de `pedido_externo` pelo motivo da `pedido_chegada` (mig 354): o pedido
--    sincroniza pela última escrita da LINHA INTEIRA, e a loja mexendo nele apagaria o que a nuvem gravou.
-- 2. `retirada_nao_buscada`: a marca do pedido cancelado porque o cliente não veio, UMA POR PEDIDO (o `id` É o id do pedido), só
--    de inclusão. Cancela-se no computador da loja OU na tela da nuvem → SOBE E DESCE. Leva a CHAVE do telefone
--    (`common/telefone-chave.ts`), o número e o total: a loja conta sem depender do pedido antigo, que sai da janela do espelho.
-- 3. `retirada_cliente`: a decisão de uma pessoa sobre um cliente numa loja (liberado ou bloqueado), com o motivo e quem
--    decidiu. O `id` é a chave (empresa, loja, telefone): os dois lados chegam à MESMA linha. SOBE E DESCE. Liberado, só contam
--    os pedidos de depois de `em`.
-- 4. Os ajustes da loja em `cardapio_config` (sincroniza nos dois sentidos, como o "Cheguei"): o aviso ao cliente, o caso e o
--    bloqueio nascem DESLIGADOS. Sem CHECK: uma regra diferente entre a nuvem e a loja envenenaria a linha no sync — o serviço
--    confere.
--
-- Sem chave estrangeira para `pedido_externo` (como a 294 e a 354). NÃO é @cloud-only: a Retirada e Clientes do servidor da loja
-- leem daqui. ⚠️ Aplicar na NUVEM ANTES do merge. Idempotente; os gatilhos vão por `create or replace trigger`.
set local lock_timeout = '5s';

create table if not exists retirada_espera (
  id uuid primary key,                  -- o id do pedido (pedido_externo.id)
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid,                      -- a loja do pedido
  avisado_em timestamptz,               -- a vez do aviso foi pega (uma por pedido)
  aviso_saiu boolean,                   -- a mensagem saiu? nulo = não se aplica (canal que avisa pelo app dele) ou ainda saindo
  guardado_ate timestamptz,             -- o prazo que passou do segundo prazo normal: o cliente a caminho ou a loja esperando
  adiado_por text,                      -- 'cliente' | 'loja' | nulo
  respondeu text,                       -- 'a_caminho' | 'nao_vou' | nulo
  respondeu_em timestamptz,
  caso_em timestamptz,                  -- o caso no Atendimento foi aberto
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists retirada_nao_buscada (
  id uuid primary key,                  -- o id do pedido (pedido_externo.id)
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid,                      -- a loja em que aconteceu
  telefone_chave text,                  -- a chave de comparação do telefone; nulo = pedido sem telefone (não conta para ninguém)
  cliente_id uuid,                      -- o cadastro ligado ao pedido
  numero text,                          -- o número que o cliente recebeu
  total numeric not null default 0,
  canal text,
  em timestamptz not null default now(),-- quando foi cancelado
  por_id uuid,                          -- quem cancelou (colaborador)
  por_nome text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists retirada_cliente (
  id uuid primary key,                  -- a chave (empresa, loja, telefone)
  tenant_id uuid not null references empresa(id) on delete cascade,
  unidade_id uuid,
  telefone_chave text not null,
  situacao text not null,               -- 'liberado' | 'bloqueado'
  motivo text,
  em timestamptz not null default now(),-- a contagem recomeça daqui quando liberado
  por_id uuid,
  por_nome text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- O cursor do sync (tenant, updated_at, id) de cada uma e a conta de um telefone.
create index if not exists idx_retirada_espera_sync on retirada_espera (tenant_id, updated_at, id);
create index if not exists idx_retirada_nao_buscada_sync on retirada_nao_buscada (tenant_id, updated_at, id);
create index if not exists idx_retirada_nao_buscada_fone on retirada_nao_buscada (tenant_id, telefone_chave, em desc);
create index if not exists idx_retirada_cliente_sync on retirada_cliente (tenant_id, updated_at, id);
create index if not exists idx_retirada_cliente_fone on retirada_cliente (tenant_id, telefone_chave);

-- O carimbo de mudança, a exclusão que chega ao outro lado (mig 262) e o marcador que diz ao pull quando consultar (mig 264).
-- O teste do sync lê os nomes do `array[...]`.
do $$
declare t text;
begin
  foreach t in array array['retirada_espera', 'retirada_nao_buscada', 'retirada_cliente'] loop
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
    -- Só o app lê: sem política, a API do Supabase (anon/authenticated) não enxerga nada.
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;

-- Os ajustes da loja (Delivery › Configurações › Atendimento › "Retirada · pedido que ninguém busca").
alter table cardapio_config add column if not exists retirada_avisa_cliente boolean not null default false;
alter table cardapio_config add column if not exists retirada_abre_caso boolean not null default false;
alter table cardapio_config add column if not exists retirada_prazo1_min integer not null default 10;
alter table cardapio_config add column if not exists retirada_prazo2_min integer not null default 20;
alter table cardapio_config add column if not exists retirada_conta_de text not null default 'prometida';
alter table cardapio_config add column if not exists retirada_bloqueia boolean not null default false;
alter table cardapio_config add column if not exists retirada_bloqueia_com integer not null default 3;
alter table cardapio_config add column if not exists retirada_bloqueado_paga_antes boolean not null default true;

-- A separação por empresa dentro do banco (mig 615, só na nuvem): as tabelas novas recebem a regra.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): as cinco linhas têm de vir com `ok = true` =====
select 'tabelas (3)' as objeto,
       (select count(*) from information_schema.tables
         where table_schema = current_schema()
           and table_name in ('retirada_espera', 'retirada_nao_buscada', 'retirada_cliente')) = 3 as ok
union all
select 'gatilhos (5 em cada uma)',
       (select count(*) from pg_trigger g join pg_class c on c.oid = g.tgrelid
         join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema()
           and c.relname in ('retirada_espera', 'retirada_nao_buscada', 'retirada_cliente')
           and g.tgname in ('trg_bump_updated_at', 'trg_sync_exclusao', 'trg_sync_marcador_ins',
                            'trg_sync_marcador_upd', 'trg_sync_marcador_del')
           and not g.tgisinternal) = 15
union all
select 'RLS ligada nas três',
       (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = current_schema()
           and c.relname in ('retirada_espera', 'retirada_nao_buscada', 'retirada_cliente') and c.relrowsecurity) = 3
union all
select 'separação por empresa nas três (na nuvem)',
       to_regprocedure('public.barreira_por_empresa(text,text)') is null
       or (select count(distinct p.tablename) from pg_policies p
            where p.schemaname = current_schema()
              and p.tablename in ('retirada_espera', 'retirada_nao_buscada', 'retirada_cliente')) = 3
union all
select 'colunas do ajuste em cardapio_config (8)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'cardapio_config'
           and column_name in ('retirada_avisa_cliente', 'retirada_abre_caso', 'retirada_prazo1_min', 'retirada_prazo2_min',
                               'retirada_conta_de', 'retirada_bloqueia', 'retirada_bloqueia_com',
                               'retirada_bloqueado_paga_antes')) = 8;
