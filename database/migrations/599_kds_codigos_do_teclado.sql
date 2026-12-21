-- 599 — Os códigos do teclado do KDS (pedido do dono, 20/12/2026).
--
-- Na tela do KDS, quem está na cozinha digita um código no teclado numérico e aperta Enter: a configuração liga; digitando o
-- mesmo código de novo, desliga. O primeiro é "Dividir a tela em pares e ímpares", que nasce com 5555. O presidente troca os
-- códigos em Configurações › Produção & KDS › "Códigos do teclado" (o gerente, só com a permissão "Como cada KDS abre").
--
-- ONDE: na `kds_cor_config` (o ajuste do KDS, que sincroniza nos dois sentidos), SÓ na linha da EMPRESA (`unidade_id` nulo) —
-- um código vale para todos os KDS dela. Nunca numa linha da loja: nas cores do KDS a linha da loja vence a da empresa
-- inteira, e uma linha criada só para isto passaria por cima das cores que a empresa ajustou (ERR-450). Cada escritor grava só a
-- sua coluna (V82). As regras e os padrões: `common/codigos-do-kds.ts`.
--
-- NULO (ou chave ausente) = o padrão de cada código; texto vazio = o código está desligado.
--
-- NÃO é @cloud-only (o KDS da rede da loja lê no servidor da loja). A leitura é por `to_jsonb`: um servidor de loja ainda sem a
-- coluna não cai e usa os padrões. ⚠️ Aplicar na NUVEM ANTES do merge (salvar os códigos grava nesta coluna). Idempotente,
-- sem `drop`.

alter table kds_cor_config add column if not exists codigos jsonb;

comment on column kds_cor_config.codigos is
  'Códigos do teclado do KDS (mig 599), só na linha da empresa: {dividir, porItem, somar, resumo, som, escuro}. Ausente = o padrão (dividir 5555); vazio = desligado.';

-- ===== Conferência (no mesmo Run): as duas linhas têm de vir com `ok = true` =====
select 'coluna kds_cor_config.codigos' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'kds_cor_config'
                  and column_name = 'codigos' and data_type = 'jsonb') as ok
union all
select 'a coluna da rota da cozinha (mig 410) continua',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'kds_cor_config' and column_name = 'rota') as ok;
