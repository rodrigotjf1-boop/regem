-- @cloud-only
-- 595 — MISTER "PARA VOCÊ" (fase AG2, passos 1 e 2; protótipo `mockups/regem-mister-para-voce.html`, aprovado em 20/12/2026
-- com as recomendadas, CP-1 a CP-9): o horário de ficar quieto, o "não me mande isso", o "agora não" e os sinais.
--
-- mister_preferencia — uma linha por pessoa que fala com o Mister: quando ele pode falar com ela.
--   • `quieto_das` / `quieto_as`: o horário de ficar quieto, no fuso da operação ('22:00' a '07:00'; passa da meia-noite).
--     Os dois nulos = sem horário (é como nasce: ninguém fica quieto sem ter pedido).
--   • `fim_em`: até quando o fim do silêncio já foi tratado (a mensagem única sai uma vez por noite).
--   • `guardei_em`: a segunda-feira em que "o que eu guardei esta semana" já foi tratado.
--
-- mister_calado — o que a pessoa pediu para não ir ao WhatsApp dela. Continua na tela. Nunca cala o aviso obrigatório.
--   • `escopo`: caso (um aviso) | tipo (todos daquele aviso, "só hoje") | area (tudo de Estoque, de Marketing…).
--   • `motivo`: nao_mande | agora_nao. O "agora não" com `ate` VOLTA na hora marcada; sem `ate`, não fala mais do caso.
--   • `lembrado_em`: a área calada é lembrada uma vez por mês, dentro da lista da semana.
--
-- mister_sinal — o que a pessoa fez com o que o Mister mandou (só o código grava; a IA lê, nunca escreve). Guarda o mínimo:
--   quem, quando, o assunto, o código e o tipo do sinal. NUNCA texto de conversa nem telefone. A linha não muda; apagar é
--   livre (é dado da pessoa, e ela pode mandar apagar tudo). A limpeza do dia tira o que passou de 180 dias.
--
-- mister_tela — a CONVERSA com o Mister na tela do Regem (D-AG-13: a mesma do WhatsApp, para não depender só dele). A pergunta
--   feita na tela mora na mesma fila (`mister_pergunta`, com `origem = 'tela'`); aqui fica o que voltou para a tela.
--   • `de`: mister, ou pessoa (o botão que ela tocou, o PARAR AVISOS: o que não é pergunta).
--   • `proposta_id`: a autorização que pede o PIN. O link com o código nunca entra aqui.
--   • `link`: { titulo, url } com a url CIFRADA (SEGREDOS_CHAVE): o link de encaminhar abre sem login.
--   • `arquivo`: o gráfico ou o PDF da resposta, até 5 MB. `com_valores`: quem o recebeu via valores em reais na hora.
--   • `nivel` e `unidade_id`: os da pessoa na hora. Rebaixada ou mudada de loja, ela não relê o que já não alcança.
--   Some em 30 dias, com o texto das perguntas.
--
-- mister_diario.regra — qual ordem da PESSOA segurou a mensagem, quando `barrou = 'pausa'`: nula = PARAR AVISOS (como na 592);
--   silencio = o horário de ficar quieto; calado = o "não me mande isso".
--
-- mister_decisao — a IA que escolhe o que vira mensagem, EM TESTE (passo 3): para cada aviso que o Mister mandou, o que ela teria
--   feito. Nada sai diferente. Nasce desligada (`mister_conversa_config.ia_decide`); os modos `sem_risco` e `tudo` já cabem na
--   restrição, e o servidor só aceita os dois primeiros por enquanto.
--   • `importa`, `sem_fazer`, `espera_h`: a leitura 1 (o fato, sem a pessoa). `destino`, `quer`, `motivo`, `pesou`: a leitura 2.
--   • `pesou`: memoria:<id> | fato | numeros | hora | partida — o que decidiu, pelo código, nunca uma explicação inventada.
--   • `situacao`: lendo (pega em `pega_em`) | decidida | sem_ia (com a `falha`). Some com a linha do diário (180 dias).
--
-- mister_avaliacao.conjunto — a rodada é das perguntas (como sempre) ou da decisão (os casos inventados, por perfil).
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (as cinco tabelas ficam em SO_NUVEM no sync-daemon).
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 419). Ordem no tempo por
-- `clock_timestamp()` (V9, ERR-379).
set local lock_timeout = '5s';

create table if not exists mister_preferencia (
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  quieto_das      text,
  quieto_as       text,
  fim_em          timestamptz,
  guardei_em      date,
  atualizado_em   timestamptz not null default clock_timestamp(),
  primary key (tenant_id, colaborador_id),
  constraint ck_mister_preferencia_quieto check (
    (quieto_das is null and quieto_as is null)
    or (quieto_das ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and quieto_as ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and quieto_das <> quieto_as))
);
alter table mister_preferencia enable row level security;

create table if not exists mister_calado (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  escopo          text not null,
  alvo            text not null,                       -- o id do aviso | o tipo do aviso | o nome da área
  motivo          text not null,
  ate             timestamptz,                         -- NULL = até a pessoa desfazer
  criado_em       timestamptz not null default clock_timestamp(),
  voltou_em       timestamptz,                         -- o "agora não" que já voltou
  desfeito_em     timestamptz,
  lembrado_em     timestamptz,
  constraint ck_mister_calado_escopo check (escopo in ('caso', 'tipo', 'area')),
  constraint ck_mister_calado_motivo check (motivo in ('nao_mande', 'agora_nao')),
  constraint ck_mister_calado_alvo check (char_length(alvo) between 1 and 80)
);
-- Uma ordem viva por alvo e pessoa: dizer de novo renova a mesma linha.
create unique index if not exists uq_mister_calado_vivo
  on mister_calado (tenant_id, colaborador_id, escopo, alvo) where desfeito_em is null and voltou_em is null;
-- O "agora não" que está na hora de voltar, lido a cada minuto.
create index if not exists ix_mister_calado_volta
  on mister_calado (ate) where motivo = 'agora_nao' and ate is not null and desfeito_em is null and voltou_em is null;
alter table mister_calado enable row level security;

create table if not exists mister_sinal (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  em              timestamptz not null default clock_timestamp(),
  sinal           text not null,
  onde            text not null,                       -- tela | whatsapp
  assunto         text not null,                       -- o tipo do aviso, o procedimento, a área…
  ref             text,                                -- o id do aviso, da autorização, da linha do diário…
  constraint ck_mister_sinal_sinal check (sinal in ('ciente', 'aceitou', 'recusou', 'adiou', 'calou', 'voltou_a_querer', 'fez_falta', 'tudo_bem', 'tocou')),
  constraint ck_mister_sinal_onde check (onde in ('tela', 'whatsapp'))
);
create index if not exists ix_mister_sinal_pessoa on mister_sinal (tenant_id, colaborador_id, em desc);
create index if not exists ix_mister_sinal_em on mister_sinal (em);
alter table mister_sinal enable row level security;

create or replace function mister_sinal_nao_muda() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  raise exception 'o sinal do Mister não muda: só entra ou sai' using errcode = 'P0001';
end $$;

create or replace trigger tg_mister_sinal_nao_muda
  before update on mister_sinal
  for each row execute function mister_sinal_nao_muda();

alter table mister_pergunta add column if not exists origem text not null default 'whatsapp'
  constraint ck_mister_pergunta_origem check (origem in ('whatsapp', 'tela'));

create table if not exists mister_tela (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  unidade_id      uuid,                                -- a loja da pessoa na hora (NULL = todas as lojas da empresa)
  nivel           text not null,
  com_valores     boolean not null default true,
  pergunta_id     uuid references mister_pergunta(id) on delete cascade,
  de              text not null default 'mister',
  em              timestamptz not null default clock_timestamp(),
  texto           text not null default '',
  botoes          jsonb,
  proposta_id     uuid,
  link            jsonb,
  arquivo         bytea,
  arquivo_nome    text,
  arquivo_tipo    text,
  endereco        text,                                -- uma imagem pública do Regem (a tela do "como faço")
  constraint ck_mister_tela_de check (de in ('mister', 'pessoa')),
  constraint ck_mister_tela_nivel check (nivel in ('presidente', 'gerente')),
  constraint ck_mister_tela_texto check (length(texto) <= 8000),
  constraint ck_mister_tela_arquivo check (
    (arquivo is null and arquivo_tipo is null)
    or (arquivo_tipo in ('image/png', 'image/jpeg', 'application/pdf') and octet_length(arquivo) between 1 and 5242880))
);
create index if not exists ix_mister_tela_pessoa on mister_tela (tenant_id, colaborador_id, em desc);
create index if not exists ix_mister_tela_pergunta on mister_tela (pergunta_id) where pergunta_id is not null;
create index if not exists ix_mister_tela_em on mister_tela (em);
alter table mister_tela enable row level security;

alter table mister_diario add column if not exists regra text
  constraint ck_mister_diario_regra check (regra is null or (regra in ('silencio', 'calado') and barrou = 'pausa'));

alter table mister_conversa_config add column if not exists ia_decide text not null default 'desligada'
  constraint ck_mister_conversa_ia_decide check (ia_decide in ('desligada', 'teste', 'sem_risco', 'tudo'));

alter table mister_avaliacao add column if not exists conjunto text not null default 'perguntas'
  constraint ck_mister_avaliacao_conjunto check (conjunto in ('perguntas', 'decisao'));

create table if not exists mister_decisao (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references empresa(id) on delete cascade,
  unidade_id      uuid,                                -- a loja do assunto (NULL = a empresa)
  colaborador_id  uuid not null references colaborador(id) on delete cascade,
  diario_id       uuid not null references mister_diario(id) on delete cascade,
  em              timestamptz not null,                -- quando o Mister mandou: é essa hora que a IA julga
  origem          text not null,
  assunto         text not null,
  ref             text not null,
  fase            text,
  situacao        text not null default 'lendo',
  pega_em         timestamptz not null default clock_timestamp(),
  tentativas      smallint not null default 1,
  importa         smallint,
  sem_fazer       text,
  espera_h        smallint,
  destino         text,
  quer            smallint,
  motivo          text,
  pesou           text,
  modelo          text,
  versao          text,
  falha           text,
  decidida_em     timestamptz,
  constraint ck_mister_decisao_situacao check (situacao in ('lendo', 'decidida', 'sem_ia')),
  constraint ck_mister_decisao_destino check (destino is null or destino in ('agora', 'junto', 'tela', 'perguntar')),
  constraint ck_mister_decisao_notas check ((importa is null or importa between 0 and 100) and (quer is null or quer between 0 and 100)),
  constraint ck_mister_decisao_coerente check ((situacao = 'decidida') = (destino is not null) and (situacao = 'sem_ia') = (falha is not null))
);
-- Uma decisão por linha do diário: é ela que impede pagar a mesma leitura duas vezes.
create unique index if not exists uq_mister_decisao_diario on mister_decisao (diario_id);
create index if not exists ix_mister_decisao_pessoa on mister_decisao (tenant_id, colaborador_id, em desc);
-- A leitura 1 do mesmo aviso, para as outras pessoas que o receberam.
create index if not exists ix_mister_decisao_ref on mister_decisao (tenant_id, ref) where importa is not null;
create index if not exists ix_mister_decisao_lendo on mister_decisao (pega_em) where situacao = 'lendo';
alter table mister_decisao enable row level security;

comment on table mister_decisao is 'Mister (mig 595): o que a IA faria com cada aviso, em teste; nada sai diferente; só nuvem';
comment on table mister_preferencia is 'Mister (mig 595): quando ele pode falar com cada pessoa (o horário de ficar quieto); só nuvem';
comment on table mister_calado is 'Mister (mig 595): o que a pessoa pediu para não ir ao WhatsApp dela; continua na tela; só nuvem';
comment on table mister_tela is 'Mister (mig 595): a conversa na tela do Regem (o que voltou para a tela), 30 dias; só nuvem';
comment on table mister_sinal is 'Mister (mig 595): o que a pessoa fez com o que ele mandou — sem texto nem telefone, 180 dias; só nuvem';

-- Conferência (no mesmo Run): as tabelas (com RLS), as colunas, os índices, as restrições, o gatilho e a coluna nova.
select 'tabela' as o_que, c.relname as nome, c.relrowsecurity::text as detalhe
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = current_schema() and c.relname in ('mister_preferencia', 'mister_calado', 'mister_sinal', 'mister_tela', 'mister_decisao')
union all
select 'colunas', table_name, count(*)::text
  from information_schema.columns
 where table_schema = current_schema() and table_name in ('mister_preferencia', 'mister_calado', 'mister_sinal', 'mister_tela', 'mister_decisao')
 group by table_name
union all
select 'indice', indexname, tablename
  from pg_indexes
 where schemaname = current_schema() and tablename in ('mister_preferencia', 'mister_calado', 'mister_sinal', 'mister_tela', 'mister_decisao')
union all
select 'restricao', conname, contype::text
  from pg_constraint
 where conrelid in (to_regclass('mister_preferencia'), to_regclass('mister_calado'), to_regclass('mister_sinal'), to_regclass('mister_tela'), to_regclass('mister_decisao'))
    or conname in ('ck_mister_diario_regra', 'ck_mister_pergunta_origem', 'ck_mister_conversa_ia_decide', 'ck_mister_avaliacao_conjunto')
union all
select 'gatilho', tgname, tgenabled::text
  from pg_trigger
 where tgrelid = to_regclass('mister_sinal') and not tgisinternal
union all
select 'coluna nova', column_name, data_type
  from information_schema.columns
 where table_schema = current_schema() and ((table_name = 'mister_diario' and column_name = 'regra') or (table_name = 'mister_pergunta' and column_name = 'origem')
        or (table_name = 'mister_conversa_config' and column_name = 'ia_decide') or (table_name = 'mister_avaliacao' and column_name = 'conjunto'))
 order by 1, 2;
