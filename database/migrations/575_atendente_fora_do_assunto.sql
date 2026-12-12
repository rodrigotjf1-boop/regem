-- @cloud-only
-- 575 — ATENDENTE VIRTUAL: o PAPO FORA DO ASSUNTO (o dono, 12/12/2026 — "um usuário se impressionar com o atendimento e ficar
-- puxando conversas aleatórias… para não ficar queimando token… dar uma desculpa gentil… e parar de responder, a não ser que
-- ele volte a perguntar sobre pedido ou sobre algo do restaurante"). Aprovado sem protótipo, com as recomendações: na 3ª
-- mensagem SEGUIDA fora do assunto (sem nada da loja em aberto), o atendente se despede com a verdade — por aqui ele cuida dos
-- pedidos e das dúvidas da loja — e, dali em diante, cada mensagem nova passa por uma conferência leve: segue fora do assunto,
-- fica sem resposta; voltou à loja, ele responde. A regra está em `backend/src/modules/atendente/fora-do-assunto.ts`; o estado
-- de cada conversa mora na memória do atendente (`atendente_turno.trilha.assunto`, mig 519) — sem coluna nova lá.
--
-- 1. robo_config.fora_do_assunto — o ajuste da loja (Delivery › Configurações › Atendimento › "Assuntos que não são pedido"):
--    em que mensagem seguida fora do assunto o atendente se despede — 3 (o padrão), 4, 5, 6, 8 ou 10; 0 = nunca (responde
--    sempre, como antes). A regra de valores é a mesma do servidor (`OPCOES_DO_FORA_DO_ASSUNTO`).
-- 2. atendente_resposta.situacao ganha 'calada' — a mensagem que ficou sem resposta de propósito. Antes ela seria
--    'respondida' e entraria no tempo de resposta e na contagem das respondidas do Desempenho do atendente; agora fica fora
--    das duas (a conversa continua contada). A regra antiga (mig 522) sai e volta com a situação nova — `drop` + `add` da
--    mesma regra, na mesma transação.
--
-- ⚠️ SÓ NUVEM: o servidor da loja pula o arquivo inteiro (robo_config e atendente_resposta ficam em SO_NUVEM no sync-daemon).
-- Idempotente: a coluna com `if not exists`, as regras pelo nome no catálogo.
set local lock_timeout = '5s';

alter table if exists robo_config add column if not exists fora_do_assunto smallint not null default 3;

do $$
begin
  if to_regclass('robo_config') is not null
     and not exists (select 1 from pg_constraint where conname = 'ck_robo_config_fora_do_assunto'
                        and conrelid = to_regclass('robo_config')) then
    alter table robo_config add constraint ck_robo_config_fora_do_assunto check (fora_do_assunto in (0, 3, 4, 5, 6, 8, 10));
  end if;
  if to_regclass('robo_config') is not null then
    comment on column robo_config.fora_do_assunto is
      'Papo fora do assunto (mig 575): em que mensagem seguida fora do assunto o atendente se despede (3 a 10); 0 = nunca';
  end if;
end $$;

-- Só troca a regra se ela ainda não aceita 'calada' (reaplicada, não trava a tabela à toa). As duas instruções numa só
-- `alter table`: a trava forte é pedida UMA vez (ERR-539).
do $$
begin
  if to_regclass('atendente_resposta') is not null
     and not exists (select 1 from pg_constraint where conname = 'ck_atendente_resposta_situacao'
                        and conrelid = to_regclass('atendente_resposta')
                        and pg_get_constraintdef(oid) like '%calada%') then
    alter table atendente_resposta
      drop constraint if exists ck_atendente_resposta_situacao,
      add constraint ck_atendente_resposta_situacao
        check (situacao in ('respondendo', 'respondida', 'falhou', 'superada', 'calada'));
  end if;
end $$;

-- Conferência (no mesmo Run): a coluna com o padrão e as duas regras — só pelo catálogo (o arquivo roda também num banco
-- sem uma das duas tabelas; ler a `robo_config` direto quebraria lá).
select 'coluna' as o_que, column_name as nome, column_default || ' · ' || is_nullable as detalhe
  from information_schema.columns
 where table_schema = current_schema() and table_name = 'robo_config' and column_name = 'fora_do_assunto'
union all
select 'regra', conname, pg_get_constraintdef(oid)
  from pg_constraint
 where conname in ('ck_robo_config_fora_do_assunto', 'ck_atendente_resposta_situacao')
   and connamespace = (select oid from pg_namespace where nspname = current_schema())
 order by 1, 2;
