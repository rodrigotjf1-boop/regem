-- 547 — Como cada KDS abre, configurado pelo presidente (pedido do dono, 02/12/2026; plano aprovado com os ajustes dele).
--
-- Em Configurações › Produção & KDS › "Telas de KDS", o presidente (e o gerente com a permissão "Como cada KDS abre"
-- liberada em Acessos & perfis) escolhe, para cada KDS cadastrado, como a tela carrega ao iniciar: canal, filtros do delivery
-- e do balcão, etapa, por pedido ou por item, itens iguais, resumo, tamanho da letra, tema, forma de uso e som. Só opções que
-- a tela do KDS já tinha no ⚙ e no topo (até aqui guardadas no próprio aparelho). Na cozinha, mudar essas opções pede a
-- senha de um gerente ou do presidente, e vale até fechar a tela.
--
-- ONDE: na `kds_tela_ajuste` (mig 338) — uma linha por KDS, o `id` é o do próprio KDS, sincroniza nos dois sentidos. Não em
-- `equipamento`: o uso do aparelho grava na linha dele (último uso, ping) e, no sync pela data, desfaria a escolha
-- (ERR-235). Cada escritor grava SÓ a sua coluna (o painel do Delivery, `mostra_mapa`; a gaveta do KDS, `avisos`; a gaveta
-- de Configurações, `abertura` — V82).
--
-- NULO = "Deixar o aparelho escolher": a tela abre como antes. As regras e os valores aceitos: `common/abertura-do-kds.ts`.
--
-- NÃO é @cloud-only (o KDS da rede da loja lê no servidor da loja). O sync copia só as colunas que existem dos dois lados:
-- a loja ainda sem esta migration (antes do `.zip`) só não recebe a coluna — e a linha que a nuvem configurou nesse meio
-- tempo NÃO desce de novo depois (a data dela não muda): configurar depois do `.zip`, ou salvar de novo. ⚠️ Aplicar na
-- NUVEM ANTES do merge: a lista das telas de KDS (`GET /producao/kds/telas`) e a fila do KDS físico passam a ler a coluna
-- (por `to_jsonb`, então o servidor de loja ainda sem a coluna não cai). Idempotente, sem `drop`.

alter table kds_tela_ajuste add column if not exists abertura jsonb;

comment on column kds_tela_ajuste.abertura is
  'Como este KDS abre (mig 547): {canal, filtroDelivery, filtroBalcao, etapa, ver, itensIguais, resumo, letra, tema, uso, som, em, por}. Nulo = o aparelho escolhe.';

-- ===== Conferência (no mesmo Run): as duas linhas têm de vir com `ok = true` =====
select 'coluna kds_tela_ajuste.abertura' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'kds_tela_ajuste'
                  and column_name = 'abertura' and data_type = 'jsonb') as ok
union all
select 'a coluna dos avisos (mig 408) continua',
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'kds_tela_ajuste' and column_name = 'avisos') as ok;
