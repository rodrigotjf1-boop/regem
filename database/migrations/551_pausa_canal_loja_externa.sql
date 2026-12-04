-- 551 — A LOJA DA 99 gravada com a INTENÇÃO de pausa (auditoria de Integrações, rodada 2, INT-R1-45 — falha que persistiu
-- depois do #1631).
--
-- A 99 é UMA integração por empresa, e o gestor pode ligá-la a OUTRA loja da 99 sem trocar a loja do Regem (o vínculo
-- confirmado de outra loja autorizada, as credenciais). O #1631 passou a conferir a loja do Regem da linha e a loja da 99
-- onde a pausa FICOU (a marca `pause_time:N@<resumo>` em `externo_id`) — mas a marca só existe depois da 1ª ida à 99: se a
-- loja da 99 mudava entre o clique e a 1ª ida, a pausa saía com o token da loja nova e, ao vencer, reabria a loja nova. Agora
-- o clique grava a loja da 99 que estava ligada quando a pessoa pausou:
--   • `loja_externa`    — o resumo do `app_shop_id` da 99 (`lojaDa99NaMarca`: sha256, 16 caracteres; nunca o id);
--   • `loja_externa_em` — o `pausado_em` da intenção a que ela pertence. Vale só enquanto `loja_externa_em = pausado_em`: a
--     linha pausada de novo por um servidor de loja AINDA SEM esta migration (pelo sync, que leva só as colunas que existem
--     nos dois lados) troca o `pausado_em` e deixa a loja velha — que então não vale, e o Regem usa a regra de antes (a loja
--     do Regem + a marca). Sem a loja (linhas antigas): a regra de antes. Quem lê: `common/pausa-do-canal.ts` ›
--     `lojaDaIntencao`; quem confere: `Food99Service.situacaoDaLoja` (antes de pausar E de reabrir).
--
-- NÃO é @cloud-only (a `pausa_canal` está nos dois lados; o painel do servidor da loja pausa e grava a intenção com a loja
-- que a nuvem informou). Coluna nova sem `tenant_id`: a classificação do sync não muda (V21); o daemon e a nuvem levam as
-- colunas que existem dos dois lados (como a 540). Sem `check` (como a 392/540): a linha de uma versão mais nova não pode
-- travar o sync de um servidor mais antigo. Idempotente; sem `drop` (V9).

alter table pausa_canal add column if not exists loja_externa text;
alter table pausa_canal add column if not exists loja_externa_em timestamptz;

comment on column pausa_canal.loja_externa is
  'Só a 99: o resumo do app_shop_id ligado quando a pessoa pausou. Vale só com loja_externa_em = pausado_em (INT-R1-45, mig 551).';
comment on column pausa_canal.loja_externa_em is
  'O pausado_em da intenção a que a loja_externa pertence; diferente do pausado_em = não vale (linha de servidor antigo).';

-- ===== Conferência (no mesmo Run): as duas linhas têm de vir com `ok = true` =====
select 'pausa_canal.loja_externa' as item,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'pausa_canal' and column_name = 'loja_externa'
                  and data_type = 'text') as ok
union all
select 'pausa_canal.loja_externa_em',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'pausa_canal' and column_name = 'loja_externa_em'
                  and data_type = 'timestamp with time zone');
