-- @cloud-only
-- 606 — A MONTAGEM DA ESCALA (fase E2 de `docs/plano-escala-pela-conversa.md`, aprovado pelo dono em 21/12/2026 com as
-- recomendadas, EC-1 a EC-11; protótipo `mockups/regem-escala-pela-conversa.html`, abas "Montar pela conversa" e "Prévia e
-- publicar"). A 605 é das regras por cidade dos vencimentos (fase V3), de outra frente.
--
-- escala_montagem — cada pedido de "Montar a escala" de uma loja: o período, quem entra, o que o montador devolveu e, publicada,
-- quem publicou. Nada vai para a escala antes de publicar com o PIN de aprovação.
--   • `situacao`: montando | pronta | nao_cabe | erro | publicada. Uma montagem por vez em cada loja (índice único parcial): a
--     segunda pessoa que pedir recebe 409 com quem está montando.
--   • `modo` (fase E3, EC-7): menor_mudanca (a escala que existe fica, e só muda o que precisa) | preferencias (muda também para
--     cumprir as preferências da loja) | do_zero (não olha a escala que existe).
--   • `chave`: a intenção de quem pediu (a tela gera); a repetição devolve a mesma montagem (V149).
--   • `lido_escala` e `lido_regras`: o resumo (sha256) do que a montagem leu — os turnos e as vagas do período; as regras, os dias
--     fechados, as férias e os sinais do cadastro. Publicar confere os dois de novo: mudou → 409, monta outra vez (V141).
--   • `resultado`: o que o montador devolveu (os turnos, os que faltam gente, o que trava) e os turnos que sairiam; `publicacao`:
--     o que foi gravado na escala.
--   • `pin_erros`: o teto de PIN errado desta montagem, reservado na mesma instrução que confere (V98). O PIN nunca é gravado.
--   As não publicadas saem na montagem seguinte da mesma loja, depois de 7 dias (a rotina é a própria criação).
--
-- escala_conversa — a conversa com a IA (fase E4, EC-10), por loja: `ligada` (nasce desligada; só o presidente liga, com o preço ao
-- lado) e as `mensagens` usadas no `dia` da loja — o teto do dia é reservado antes de chamar a IA (V98, V129). O texto da
-- conversa NÃO é gravado: fica a frase de cada regra que a pessoa aceitou, na `escala_regra_loja`.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (a tabela fica em SO_NUVEM no sync-daemon) e recebe só as alocações
-- publicadas, pelo caminho de sempre. Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 604): só a
-- API lê.
set local lock_timeout = '5s';

create table if not exists escala_montagem (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references empresa(id) on delete cascade,
  unidade_id          uuid not null references unidade(id) on delete cascade,
  chave               text not null,
  de                  date not null,
  ate                 date not null,
  pessoas             uuid[] not null,
  modo                text not null default 'menor_mudanca',
  situacao            text not null default 'montando',
  motivo              text,
  lido_escala         text,
  lido_regras         text,
  resultado           jsonb,
  montada_em          timestamptz,
  pin_erros           integer not null default 0,
  publicacao          jsonb,
  publicada_em        timestamptz,
  publicada_por       uuid,
  publicada_por_nome  text,
  criado_por          uuid,
  criado_por_nome     text,
  criado_em           timestamptz not null default clock_timestamp(),
  updated_at          timestamptz not null default clock_timestamp()
);
alter table escala_montagem enable row level security;

-- A repetição do pedido (a rede caiu antes da resposta) acha a mesma montagem.
create unique index if not exists uq_escala_montagem_chave on escala_montagem (tenant_id, chave);
-- Uma montagem por vez em cada loja (V151).
create unique index if not exists uq_escala_montagem_montando on escala_montagem (unidade_id) where situacao = 'montando';
-- A última da loja e a limpeza das antigas.
create index if not exists ix_escala_montagem_loja on escala_montagem (tenant_id, unidade_id, criado_em desc);

create table if not exists escala_conversa (
  unidade_id        uuid primary key references unidade(id) on delete cascade,
  tenant_id         uuid not null references empresa(id) on delete cascade,
  ligada            boolean not null default false,
  mudada_por        uuid,
  mudada_por_nome   text,
  mudada_em         timestamptz,
  dia               date,
  mensagens         integer not null default 0,
  updated_at        timestamptz not null default clock_timestamp()
);
alter table escala_conversa enable row level security;

do $$
begin
  if to_regclass(format('%I.escala_montagem', current_schema())) is null
     or to_regclass(format('%I.escala_conversa', current_schema())) is null then
    raise exception '606: as tabelas da montagem e da conversa da escala não entraram';
  end if;
end $$;

-- Conferência (no mesmo Run): as tabelas (com RLS), as colunas e os índices.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname in ('escala_montagem', 'escala_conversa')
union all
select 'coluna', table_name || '.' || column_name, data_type
  from information_schema.columns
 where table_schema = current_schema() and table_name in ('escala_montagem', 'escala_conversa')
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename in ('escala_montagem', 'escala_conversa')
 order by 1, 2;
