-- 652 — O PEDIDO DO ANOTA AI AVISADO E CONFERIDO, E O BALCÃO DEPOIS DOS PEDIDOS (os três "sim" do dono, 28/12/2026).
--
-- 1. `cardapio_config.anotaai_avisa_pronto`: o "ficou pronto" da retirada feita pelo Anota AI vai pelo WhatsApp da loja. Nasce
--    DESLIGADO: noutra loja o próprio Anota AI pode já avisar, e fora da janela de 24 h o aviso usa um modelo pago da Meta.
-- 2. `retirada_espera.pronto_avisado_em`: a vez desse aviso, pega ANTES de mandar (uma por pedido). A tabela já é uma linha por
--    pedido de retirada, só a NUVEM escreve e ela só DESCE (mig 629).
-- 3. `cardapio_config.anotaai_confere_area`: o endereço do pedido do Anota AI que parece fora das áreas desenhadas vira um caso no
--    Atendimento e um aviso de 10 minutos na cozinha. Nasce DESLIGADO. O Regem nunca cancela nem fala com o cliente sozinho.
-- 4. `cardapio_config.horarios_balcao`: até que horas o balcão vende em cada noite, no formato de `horarios`. Vazio = o atendente
--    virtual não fala do balcão.
--
-- Colunas novas com padrão, sem CHECK (uma regra diferente entre a nuvem e a loja envenenaria a linha no sync — o serviço confere).
-- NÃO é @cloud-only: `cardapio_config` sincroniza nos dois sentidos e `retirada_espera` desce. ⚠️ Aplicar na NUVEM ANTES do merge.
-- Idempotente.
set local lock_timeout = '5s';

alter table cardapio_config
  add column if not exists anotaai_avisa_pronto boolean not null default false,
  add column if not exists anotaai_confere_area boolean not null default false,
  add column if not exists horarios_balcao jsonb not null default '[]'::jsonb;

alter table retirada_espera add column if not exists pronto_avisado_em timestamptz;

-- ===== Conferência (no mesmo Run): as duas linhas têm de vir com `ok = true` =====
select 'colunas em cardapio_config (3)' as objeto,
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'cardapio_config'
           and column_name in ('anotaai_avisa_pronto', 'anotaai_confere_area', 'horarios_balcao')
           and is_nullable = 'NO') = 3 as ok
union all
select 'coluna em retirada_espera (1)',
       (select count(*) from information_schema.columns
         where table_schema = current_schema() and table_name = 'retirada_espera'
           and column_name = 'pronto_avisado_em') = 1;
