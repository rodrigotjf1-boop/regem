-- 540 — A MODALIDADE da pausa da 99 gravada com o fim (auditoria de Integrações, rodada 3, INT-R1-22).
--
-- A 99 tem duas pausas diferentes: por DURAÇÃO (10, 20 ou 30 min — `pause_time` 1, 2, 3) e ATÉ O FIM DO DIA (`pause_time`
-- 4, a loja só volta no próximo horário dela). Até aqui o Regem gravava só o fim (`ate`) e DEDUZIA a modalidade pelo fim:
-- 23:59:00 em ponto = fim do dia (#1460, ERR-753). O clique de 10 min às 23:49:00 em ponto também termina às 23:59:00 — e
-- virava fim do dia: ia o código 4 e o "+10 min" era recusado (às 23:49:01 dava o código 1). Agora a pessoa escolhe e o
-- Regem GUARDA o que ela escolheu:
--   • `modalidade`     — 'duracao' | 'fim_do_dia' (só a 99 usa; nos outros canais fica nula);
--   • `modalidade_ate` — o fim para o qual a modalidade foi escolhida. Ela só vale enquanto `modalidade_ate = ate`: a linha
--     mudada por um servidor de loja AINDA SEM esta migration (pelo sync, que leva só as colunas que existem nos dois lados)
--     troca o `ate` e deixa a modalidade velha — que então não vale, e o Regem usa a regra de antes (a de 23:59:00).
-- Sem a modalidade (linhas antigas): a regra de antes. Quem lê: `common/pausa-do-canal.ts` › `modalidadeDaLinha99`.
--
-- NÃO é @cloud-only (a `pausa_canal` está nos dois lados; o painel do servidor da loja pausa e lê aqui). Coluna nova sem
-- `tenant_id`: a classificação do sync não muda (V21); o daemon e a nuvem levam as colunas que existem dos dois lados.
-- Sem `check` de propósito (como a 392): a linha de uma versão mais nova não pode travar o sync de um servidor mais antigo —
-- quem confere é o serviço. Idempotente; sem `drop` (V9).

alter table pausa_canal add column if not exists modalidade text;
alter table pausa_canal add column if not exists modalidade_ate timestamptz;

comment on column pausa_canal.modalidade is
  'Só a 99: duracao (10/20/30 min) ou fim_do_dia. Vale só com modalidade_ate = ate (INT-R1-22, mig 540).';
comment on column pausa_canal.modalidade_ate is
  'O fim (ate) para o qual a modalidade foi escolhida; diferente do ate = a modalidade não vale (linha de servidor antigo).';

-- ===== Conferência (no mesmo Run): as duas linhas têm de vir com `ok = true` =====
select 'pausa_canal.modalidade' as item,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'pausa_canal' and column_name = 'modalidade'
                  and data_type = 'text') as ok
union all
select 'pausa_canal.modalidade_ate',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'pausa_canal' and column_name = 'modalidade_ate'
                  and data_type = 'timestamp with time zone');
