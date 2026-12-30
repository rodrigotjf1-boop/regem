-- @cloud-only
-- 643 — AS GUIAS E OS CONTRACHEQUES QUE O ESCRITÓRIO MANDA DE VOLTA (protótipo `mockups/regem-pacote-do-contador.html`, PC-11, fase P4). A tabela
-- `pacote_volta` já existe desde a 631; aqui entram as colunas que faltavam para receber, ler uma vez só e conferir. Nenhuma tabela nova.
--
-- pacote_volta
--   leitura        o que a IA leu da guia, uma vez, quando o presidente abriu. CIFRADO, como o arquivo: traz CNPJ, valor e código de pagamento.
--   lendo_em       quem abriu primeiro está lendo: a segunda tela espera, e o arquivo não gasta duas leituras. Vale por poucos minutos.
--   lida_em        a leitura acabou, com ou sem campos. Daí em diante ninguém lê de novo.
--   leituras       quantas vezes o arquivo já foi à IA. Soma na mesma instrução que toma a vez: a que falhou por acaso se tenta mais uma vez, e só.
--   aberta_em      a primeira vez que o presidente abriu ou baixou.
--   conferindo_em  a vez de "Conferir e guardar": dois toques guardam uma guia. Também vale por poucos minutos.
--
-- pacote_envio
--   mandou_dia, mandou_vezes   quantas vezes este link já tentou mandar arquivo hoje. A vez se toma ANTES de ler o arquivo, na mesma instrução
--                              que confere o teto, e conta também o que foi recusado.
--
-- ⚠️ O conteúdo do arquivo continua só em `pacote_volta.conteudo`, cifrado, e some: a guia, quando é conferida ou em 30 dias; o contracheque,
-- quando o link que o trouxe vence. A trilha (`pacote_evento`) guarda que chegou e quem mandou, nunca o que estava escrito.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro. Idempotente; nada que apague objeto (LIC-171). Um `alter` por tabela (ERR-539).
set local lock_timeout = '5s';

alter table pacote_envio
  add column if not exists mandou_dia date,
  add column if not exists mandou_vezes integer not null default 0;

alter table pacote_volta
  add column if not exists leitura text,
  add column if not exists lendo_em timestamptz,
  add column if not exists lida_em timestamptz,
  add column if not exists leituras smallint not null default 0,
  add column if not exists aberta_em timestamptz,
  add column if not exists conferindo_em timestamptz;

-- O que a empresa recebeu, do mais novo para o mais antigo: a lista da tela, a conta do dia e a volta que apaga.
create index if not exists ix_pacote_volta_empresa on pacote_volta (tenant_id, criado_em desc);

-- A regra por empresa já vale nas duas tabelas (mig 631); a função se repete sem mudar nada.
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;

-- ===== Conferência (no mesmo Run): todas as linhas têm de vir com `ok = true` =====
select 'pacote_volta: as 6 colunas novas' as objeto,
       (select count(*) = 6 from information_schema.columns i where i.table_schema = current_schema() and i.table_name = 'pacote_volta'
         and i.column_name in ('leitura', 'lendo_em', 'lida_em', 'leituras', 'aberta_em', 'conferindo_em')) as ok
union all
select 'pacote_envio: a conta do dia',
       (select count(*) = 2 from information_schema.columns i where i.table_schema = current_schema() and i.table_name = 'pacote_envio' and i.column_name in ('mandou_dia', 'mandou_vezes'))
union all
select 'o índice da empresa',
       exists (select 1 from pg_indexes x where x.schemaname = current_schema() and x.indexname = 'ix_pacote_volta_empresa')
union all
select 'a separação por empresa continua ligada',
       (select count(*) = 2 from pg_class c where c.oid in (to_regclass('pacote_volta'), to_regclass('pacote_envio')) and c.relrowsecurity);
