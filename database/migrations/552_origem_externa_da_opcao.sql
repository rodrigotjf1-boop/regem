-- 552 — A identidade da opção no canal de origem (INT-R1-51, auditoria de Integrações, rodada 2, 04/12/2026).
--
-- O adicional do Cardápio Web liga à opção do produto pelo código (`complemento_opcao.codigo_pdv`). Mas o código PDV é do DONO:
-- é o código único nos três canais (a 513 trocou os das opções pelos do Anota Aí), e o importador não pode sobrescrevê-lo. Quando
-- a loja preenchia, trocava ou tirava o `external_code` de um adicional no Cardápio Web, o pedido passava a chegar com o código
-- novo (ou com a chave estável `<item>g<grupo>o<opção>`), a opção no Regem ficava com o de antes, e a venda não achava a opção —
-- o adicional não cobrava nem baixava estoque. A auditoria pediu: "conciliar pelo identificador estável da opção na origem e
-- atualizar o vínculo na mudança do código; preservar as referências dos pedidos já recebidos".
--
-- A coluna guarda a identidade da opção LÁ — no Cardápio Web, `cardapio_web:<option_group_id>:<option_id>` (os ids do contrato:
-- docs.cardapioweb.com › Catálogo › "Consultar catálogo completo" e Pedidos › "Consultar detalhes do pedido"; "uma opção pode
-- estar em mais de um grupo", por isso o grupo entra). Quem grava: só o importador do catálogo (nuvem). Quem lê: a venda do canal
-- (`resolverComplementosPorCodigo`), que casa o adicional pela identidade da origem antes do código — o código pode mudar dos dois
-- lados sem desligar nada, e a opção continua a MESMA linha (os pedidos já recebidos seguem apontando para ela).
--
-- NÃO é @cloud-only: a venda do pedido aceito no servidor da loja lê a coluna. O sync copia só as colunas que existem dos dois
-- lados: a loja ainda sem esta migration (antes do `.zip`) só não recebe a coluna (e casa pelo código, como antes); a nuvem não
-- deixa a loja apagar o valor (a coluna é só da nuvem no envio da loja — `sync.service`). A linha que a nuvem acertou antes do
-- `.zip` não desce de novo sozinha: reimportar o catálogo depois do `.zip` refaz a identidade. Sem índice: a busca é dentro dos
-- grupos de UM produto (o índice do grupo). ⚠️ Aplicar na NUVEM ANTES do merge (o importador e a venda passam a ler a coluna).
-- Idempotente, sem `drop`.

alter table complemento_opcao add column if not exists origem_externa text;

comment on column complemento_opcao.origem_externa is
  'Identidade da opção no canal de origem (mig 552): Cardápio Web = cardapio_web:<option_group_id>:<option_id>. Só o importador grava; a venda do canal casa por ela antes do código PDV.';

-- ===== Conferência (no mesmo Run): a linha tem de vir com `ok = true` =====
select 'coluna complemento_opcao.origem_externa' as objeto,
       exists (select 1 from information_schema.columns
                where table_schema = current_schema() and table_name = 'complemento_opcao'
                  and column_name = 'origem_externa' and data_type = 'text') as ok;
