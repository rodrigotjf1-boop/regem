-- 593 — A senha provisória com troca no primeiro acesso (decisão do dono, 20/12/2026).
--
-- Toda senha que outra pessoa define (cadastro, edição, "Acesso & senha") serve só para o primeiro acesso: ao entrar com
-- ela, a pessoa cria a sua. `senha_provisoria_hash` guarda o MESMO resumo de `senha_hash`; enquanto os dois são iguais, a
-- senha é a provisória. Qualquer troca de `senha_hash` acaba com ela sozinha, também a feita por um servidor de loja de
-- versão anterior, que não conhece esta coluna. Vazio = senha própria: as senhas que já existem continuam valendo, sem
-- pedir troca.
--
-- `colaborador` sincroniza nos dois sentidos (a linha inteira): a senha criada na loja sobe, a definida na nuvem desce.

alter table colaborador add column if not exists senha_provisoria_hash text;

comment on column colaborador.senha_provisoria_hash is
  'Igual a senha_hash enquanto a senha é provisória (definida por outra pessoa): o primeiro acesso pede a senha nova. Vazio ou diferente = senha própria. Segredo como senha_hash: nunca sai da API.';

-- Conferência: a coluna existe e ninguém ficou com senha provisória por causa desta migration.
select
  (select count(*) from information_schema.columns
    where table_schema = current_schema() and table_name = 'colaborador' and column_name = 'senha_provisoria_hash') as coluna,
  (select count(*) from colaborador where senha_provisoria_hash is not null) as provisorias;
