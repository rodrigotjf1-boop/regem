-- @cloud-only
-- 579 — O E-MAIL À DIRETORIA QUANDO UMA DEPENDÊNCIA VENCE (decisão do dono de 17/12/2026, "a sim": o Console ›
-- Dependências mostrava a dependência vencida só na tela; agora a Diretoria recebe o aviso no dia em que ela vence).
--
-- dependencia_vencida — uma linha por dependência VENCIDA agora: o EPISÓDIO. `item` é o id do inventário
--   (`backend/src/common/integracoes-em-uso.ts`) ou `ibpt`. A linha nasce quando a leitura do dia mostra a dependência
--   vencida (vencida ou vencendo, como a tela) e sai quando uma leitura CONCLUSIVA mostra que não está mais (em dia, a
--   conferir, manual); a leitura que falhou não abre nem fecha o episódio (V153). Sai UM e-mail por episódio, à
--   Diretoria ativa do console, depois do commit (V167), com dono na gravação (`pego_por`, V129/V151) e até 3 tentativas
--   (V147); o que ele leva fica em `textos` (as frases da leitura, da fonte oficial — nenhum dado de loja).
--   É dado da DISTRIBUIÇÃO: sem `tenant_id`, nunca vai para a loja.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. Sem `tenant_id`: não entra na classificação do sync-daemon.
-- Idempotente; nada que apague objeto (LIC-171). RLS ligada e SEM política (como a 423 e a 572).
set local lock_timeout = '5s';

create table if not exists dependencia_vencida (
  item           text primary key,                               -- o id da dependência no inventário (ou 'ibpt')
  nome           text not null,                                  -- o nome que o console mostra (vai no e-mail)
  textos         jsonb not null default '[]'::jsonb,             -- as frases da leitura que dizem por que venceu
  desde          timestamptz not null default clock_timestamp(), -- quando o episódio abriu
  email          text not null default 'pendente',               -- pendente | enviando | enviado | parcial | falhou | sem_chave
  tentativas     integer not null default 0,
  pego_por       text,                                           -- a marca da rodada que pegou a vez de mandar
  pego_em        timestamptz,                                    -- quando pegou (a vez parada há 10 min é pega de novo)
  avisado_em     timestamptz,                                    -- quando o e-mail saiu
  atualizado_em  timestamptz not null default clock_timestamp(),
  constraint ck_dependencia_vencida_email check (email in ('pendente', 'enviando', 'enviado', 'parcial', 'falhou', 'sem_chave')),
  constraint ck_dependencia_vencida_textos check (jsonb_typeof(textos) = 'array')
);
alter table dependencia_vencida enable row level security;

comment on table dependencia_vencida is 'Dependências vencidas (mig 579): o episódio de cada uma e o e-mail à Diretoria — só nuvem, da distribuição';

-- Conferência no mesmo Run (LIC-171): a tabela e as colunas existem.
do $$
begin
  if (select count(*) from information_schema.columns
       where table_schema = current_schema() and table_name = 'dependencia_vencida'
         and column_name in ('item', 'nome', 'textos', 'desde', 'email', 'tentativas', 'pego_por', 'pego_em', 'avisado_em')) <> 9 then
    raise exception 'mig 579: dependencia_vencida incompleta';
  end if;
end $$;
