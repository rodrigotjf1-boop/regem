-- @cloud-only
-- 602_marketing_pedido_plano.sql — o presidente PEDE o próximo plano de conteúdo ao Mister e o Liame o monta (P55 do plano de
-- conteúdo do Liame, aprovado pelo dono em 21/12/2026 com as recomendadas, D-PC-97 a D-PC-102; continua a 541, PC11a).
--
-- O QUE ENTRA
--   1. Um escopo novo nas duas travas de escopo — a do acesso/ligação (`integracao_token_loja`, migs 295/302/315/323/374/
--      398/429/483/541) e a do código de autorização (`integracao_autorizacao`, migs 303/323/374/398/429/483/541), a MESMA
--      lista de `escopos.ts`:
--        • `marketing.plano.atender` — o Liame lê os pedidos de plano da loja (`GET /integracao/marketing/pedidos-de-plano` e
--          `…/:id`) e responde (`POST …/:id/resposta`). Opcional e desligada na autorização; só pela ligação do clique.
--      Os `check` novos CONTÊM os antigos: toda linha que já existe continua valendo (o `add constraint` confere cada linha e
--      recusa o arquivo inteiro se alguma não couber).
--   2. A tabela `marketing_pedido_plano`: o pedido guardado.
--        • o `id` é o NÚMERO do pedido: o Liame cria UM plano por número (o aviso ou a busca repetidos dão o mesmo plano);
--        • a loja é a da ligação (`tenant_id`, `unidade_id`, `cliente`); `pedido_por` é o presidente que pediu (D-PC-97) e
--          `nome_de_quem_pediu`, o nome que o Liame mostra; `aviso_id`, o aviso do plano acabando onde ele tocou;
--        • só os campos do pedido (D-PC-98): o período, quantas postagens de cada formato, o objetivo e o produto em destaque.
--          NUNCA a conversa;
--        • `situacao`: aguardando (a busca), buscado, pronto, nao_deu (com o `motivo` da lista fechada), ja_havia ou vencido;
--          um pedido ABERTO por loja e aplicativo (o índice único parcial, V24: o 23505 vira "já há um pedido em andamento");
--        • `vence_em`: 1 hora para o Liame buscar; buscado, mais 1 hora para responder (D-PC-100). Vencido, o Mister pergunta
--          de novo;
--        • a resposta do Liame (`resposta`, só campos conferidos) e o resumo dela (`resposta_hash`: a repetição igual responde
--          o que a primeira fez, outra → 409);
--        • o aviso assinado ao Liame ("há um pedido para buscar"): a próxima tentativa, as tentativas, a entrega e o último
--          código HTTP;
--        • o lado do Mister: quando o desfecho foi contado a quem pediu (D-PC-102), o lembrete do plano sem aprovação (uma vez
--          só, no dia de decidir — D-PC-101), o "Lembrar amanhã" e o "Deixar para lá".
--      Toda hora gravada pelo Regem usa `clock_timestamp()` no default (V9: a hora real da gravação).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as tabelas da 295 e da 303 nunca existem lá; `marketing_pedido_plano`
--    fica em SO_NUVEM no `sync-daemon.mjs`, V21). RLS ligada e SEM política (como a 519, a 522 e a 541): a API grava com o dono.
-- ⚠️ Troca as restrições (`drop constraint if exists` + `add constraint`) — inevitável: um `check` não se altera no lugar. Pelo
--    MCP, tenta-se UMA vez; se vier `declined` (LIC-171, ERR-225), vai pelo SQL EDITOR do Supabase, como a 374, a 398, a 429,
--    a 483 e a 541. Aplicar na NUVEM ANTES do merge. É uma transação só no SQL Editor; o `lock_timeout` faz a migration
--    desistir sem mudar nada se a tabela estiver presa. Idempotente (rodar de novo não muda nada). Nada em tabela quente.
set local lock_timeout = '5s';

do $$
begin
  if to_regclass(current_schema() || '.integracao_token_loja') is null
     or to_regclass(current_schema() || '.integracao_autorizacao') is null
     or to_regclass(current_schema() || '.marketing_resumo') is null then
    raise exception 'A 602 depende da 295 (tokens), da 303 (autorização) e da 541 (o resumo do marketing): aplique-as antes.';
  end if;
end $$;

alter table integracao_token_loja drop constraint if exists ck_integracao_token_loja_escopos;
alter table integracao_token_loja add constraint ck_integracao_token_loja_escopos check (
  cardinality(escopos) > 0
  and escopos <@ array['pedidos.ler', 'clientes.telefone.ler', 'custos.ler',
                       'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler',
                       'cupons.criar', 'clientes.ler', 'vendas.99food.ler',
                       'catalogo.ler', 'fichas.ler', 'producao.ler',
                       'totem.catalogo.ler', 'totem.produtos.pausar', 'totem.vendas.lancar',
                       'catalogo.ifood.ler', 'atendimento.canais.ler',
                       'catalogo.disponibilidade.ler', 'clientes.audiencias.ler',
                       'marketing.resumo.enviar', 'marketing.plano.atender']::text[]
);

alter table integracao_autorizacao drop constraint if exists ck_integracao_autorizacao_escopos;
alter table integracao_autorizacao add constraint ck_integracao_autorizacao_escopos check (
  cardinality(escopos) > 0
  and escopos <@ array['pedidos.ler', 'clientes.telefone.ler', 'custos.ler',
                       'clientes.anonimizacao.ler', 'cupons.ler', 'cupons.uso.ler',
                       'cupons.criar', 'clientes.ler', 'vendas.99food.ler',
                       'catalogo.ler', 'fichas.ler', 'producao.ler',
                       'totem.catalogo.ler', 'totem.produtos.pausar', 'totem.vendas.lancar',
                       'catalogo.ifood.ler', 'atendimento.canais.ler',
                       'catalogo.disponibilidade.ler', 'clientes.audiencias.ler',
                       'marketing.resumo.enviar', 'marketing.plano.atender']::text[]
);

create table if not exists marketing_pedido_plano (
  id                   uuid primary key default gen_random_uuid(),      -- o número do pedido: UM plano por número
  tenant_id            uuid not null references empresa(id) on delete cascade,
  unidade_id           uuid not null references unidade(id) on delete cascade,
  cliente              text not null,                                    -- o aplicativo que atende (o Liame)
  pedido_por           uuid not null references colaborador(id) on delete cascade, -- o presidente que pediu (D-PC-97)
  nome_de_quem_pediu   text not null,                                    -- o nome que o Liame mostra (só o nome)
  aviso_id             uuid,                                             -- o aviso do plano acabando onde ele tocou
  periodo_de           date not null,
  periodo_ate          date not null,
  formatos             jsonb not null,                                   -- [{formato, quantidade}] — só os campos (D-PC-98)
  objetivo             text,                                             -- a chave do objetivo do plano atual
  produto_destaque     text,                                             -- o nome do produto em destaque
  situacao             text not null default 'aguardando',
  motivo               text,                                             -- só no nao_deu: a chave da lista fechada
  resposta             jsonb,                                            -- a resposta do Liame, só campos conferidos
  resposta_hash        text,                                             -- o resumo do corpo: a repetição igual devolve o mesmo
  criado_em            timestamptz not null default clock_timestamp(),
  vence_em             timestamptz not null,                             -- 1 h para buscar; buscado, mais 1 h (D-PC-100)
  buscado_em           timestamptz,
  respondido_em        timestamptz,
  fechado_em           timestamptz,                                      -- respondido ou vencido
  aviso_proximo_em     timestamptz default clock_timestamp(),            -- o aviso ao Liame: a próxima tentativa (null = feito)
  aviso_tentativas     smallint not null default 0,
  aviso_enviado_em     timestamptz,
  aviso_ultimo_http    smallint,
  contado_em           timestamptz,                                      -- o desfecho contado a quem pediu (D-PC-102)
  contado_por          text,                                             -- whatsapp | para_voce | ninguem
  conta_tentativas     smallint not null default 0,
  conta_proxima_em     timestamptz,
  decidir_em           timestamptz,                                      -- o dia de decidir às 9h da loja (o lembrete sai a partir dele)
  lembrete_em          timestamptz,                                      -- o lembrete do plano sem aprovação, feito (D-PC-101)
  lembrar_em           timestamptz,                                      -- "Lembrar amanhã": quando
  lembrado_em          timestamptz,
  encerrado_em         timestamptz,                                      -- "Deixar para lá": sai de "Para você"
  constraint ck_marketing_pedido_plano_cliente check (cliente ~ '^[a-z][a-z0-9_-]{1,39}$'),
  constraint ck_marketing_pedido_plano_nome check (char_length(nome_de_quem_pediu) between 1 and 60),
  constraint ck_marketing_pedido_plano_periodo check (periodo_de <= periodo_ate and periodo_ate - periodo_de < 92),
  -- A mesma régua de `formatosValidos` (marketing-pedido-plano.regras.ts): uma lista de 1 a 5 itens, cada um com um dos
  -- formatos da lista e a quantidade inteira de 1 a 100. O `case` garante que o tamanho só se mede numa lista.
  constraint ck_marketing_pedido_plano_formatos check (
    case when jsonb_typeof(formatos) = 'array' then
      jsonb_array_length(formatos) between 1 and 5
      and not jsonb_path_exists(formatos,
        'lax $[*] ? (!(@.formato == "foto" || @.formato == "carrossel" || @.formato == "reels" || @.formato == "stories" || @.formato == "video"))')
      and not jsonb_path_exists(formatos,
        'lax $[*] ? (!(@.quantidade.type() == "number" && @.quantidade >= 1 && @.quantidade <= 100 && @.quantidade.floor() == @.quantidade))')
    else false end
  ),
  constraint ck_marketing_pedido_plano_objetivo check (objetivo is null or objetivo ~ '^[a-z][a-z0-9_]{0,39}$'),
  constraint ck_marketing_pedido_plano_produto check (produto_destaque is null or char_length(produto_destaque) between 1 and 80),
  constraint ck_marketing_pedido_plano_situacao check (
    situacao in ('aguardando', 'buscado', 'pronto', 'nao_deu', 'ja_havia', 'vencido')
  ),
  constraint ck_marketing_pedido_plano_motivo check (
    (situacao = 'nao_deu' and motivo ~ '^[a-z][a-z_]{1,39}$') or (situacao <> 'nao_deu' and motivo is null)
  ),
  constraint ck_marketing_pedido_plano_resposta check (
    (situacao in ('pronto', 'nao_deu', 'ja_havia') and jsonb_typeof(resposta) = 'object' and resposta_hash ~ '^[0-9a-f]{64}$'
       and respondido_em is not null and fechado_em is not null)
    or (situacao not in ('pronto', 'nao_deu', 'ja_havia') and resposta is null and resposta_hash is null)
  ),
  constraint ck_marketing_pedido_plano_fechado check ((situacao in ('aguardando', 'buscado')) = (fechado_em is null)),
  constraint ck_marketing_pedido_plano_contado check (contado_por is null or contado_por in ('whatsapp', 'para_voce', 'ninguem'))
);
-- Um pedido ABERTO por loja e aplicativo (V24): o segundo toque no "Pedir um igual" recebe o 23505 e vira "já há um pedido em
-- andamento" — nunca dois planos.
create unique index if not exists uq_marketing_pedido_plano_aberto on marketing_pedido_plano (tenant_id, unidade_id, cliente)
  where situacao in ('aguardando', 'buscado');
-- As rotinas (V84: a condição no `where`, com índice; os conjuntos ficam pequenos):
--   o aviso ao Liame devido…
create index if not exists ix_marketing_pedido_plano_aviso on marketing_pedido_plano (aviso_proximo_em)
  where aviso_proximo_em is not null;
--   …o prazo dos abertos…
create index if not exists ix_marketing_pedido_plano_vence on marketing_pedido_plano (vence_em)
  where situacao in ('aguardando', 'buscado');
--   …o desfecho ainda não contado a quem pediu…
create index if not exists ix_marketing_pedido_plano_conta on marketing_pedido_plano (fechado_em)
  where fechado_em is not null and contado_em is null;
--   …o lembrete do plano pronto (D-PC-101)…
create index if not exists ix_marketing_pedido_plano_lembrete on marketing_pedido_plano (decidir_em)
  where situacao = 'pronto' and lembrete_em is null and decidir_em is not null;
--   …o "Lembrar amanhã"…
create index if not exists ix_marketing_pedido_plano_lembrar on marketing_pedido_plano (lembrar_em)
  where lembrar_em is not null and lembrado_em is null;
--   …e a guarda (13 meses pela hora do pedido).
create index if not exists ix_marketing_pedido_plano_criado on marketing_pedido_plano (criado_em);
-- "Para você": os pedidos de cada pessoa, o mais novo primeiro.
create index if not exists ix_marketing_pedido_plano_pessoa on marketing_pedido_plano (tenant_id, pedido_por, criado_em desc);
alter table marketing_pedido_plano enable row level security;

comment on table marketing_pedido_plano is
  'O pedido do próximo plano de conteúdo feito ao Mister (mig 602, P55): um aberto por loja; o Liame busca e responde pelo número; só nuvem; sai com 13 meses';

-- Conferência no MESMO Run: todas as linhas têm de vir com `ok = true`. (Procura só neste schema: o banco de teste tem
-- outros schemas com os mesmos nomes.)
with ns as (select oid from pg_namespace where nspname = current_schema()),
     def as (
       select c.conname, pg_get_constraintdef(c.oid) as d from pg_constraint c
        where c.connamespace = (select oid from ns)
          and c.conname in ('ck_integracao_token_loja_escopos', 'ck_integracao_autorizacao_escopos')
     ),
     tab as (
       select c.oid, c.relrowsecurity from pg_class c
        where c.relnamespace = (select oid from ns) and c.relname = 'marketing_pedido_plano' and c.relkind = 'r'
     )
select 'token: aceita marketing.plano.atender (e os de antes)' as objeto,
       coalesce((select d like '%marketing.plano.atender%' and d like '%marketing.resumo.enviar%' and d like '%pedidos.ler%'
                   from def where conname = 'ck_integracao_token_loja_escopos'), false) as ok
union all
select 'autorização: aceita marketing.plano.atender (e os de antes)',
       coalesce((select d like '%marketing.plano.atender%' and d like '%marketing.resumo.enviar%' and d like '%pedidos.ler%'
                   from def where conname = 'ck_integracao_autorizacao_escopos'), false)
union all
select 'marketing_pedido_plano: a tabela, com RLS', coalesce((select relrowsecurity from tab), false)
union all
select 'marketing_pedido_plano: as 34 colunas',
       (select count(*) = 34 from information_schema.columns
         where table_schema = current_schema() and table_name = 'marketing_pedido_plano')
union all
select 'marketing_pedido_plano: criado_em com clock_timestamp()',
       coalesce((select column_default like '%clock_timestamp()%' from information_schema.columns
                  where table_schema = current_schema() and table_name = 'marketing_pedido_plano' and column_name = 'criado_em'), false)
union all
select 'marketing_pedido_plano: um pedido aberto por loja (o índice único parcial)',
       exists (select 1 from pg_index i join pg_class x on x.oid = i.indexrelid
                where i.indrelid = (select oid from tab) and x.relname = 'uq_marketing_pedido_plano_aberto'
                  and i.indisunique and i.indpred is not null)
union all
select 'marketing_pedido_plano: os índices das rotinas e de "Para você"',
       (select count(*) = 7 from pg_class x join pg_index i on i.indexrelid = x.oid
         where i.indrelid = (select oid from tab)
           and x.relname in ('ix_marketing_pedido_plano_aviso', 'ix_marketing_pedido_plano_vence', 'ix_marketing_pedido_plano_conta',
                             'ix_marketing_pedido_plano_lembrete', 'ix_marketing_pedido_plano_lembrar',
                             'ix_marketing_pedido_plano_criado', 'ix_marketing_pedido_plano_pessoa'));
