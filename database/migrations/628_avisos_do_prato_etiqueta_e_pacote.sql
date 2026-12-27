-- 628 · AVISOS DO PRATO, PRAZO DA ETIQUETA E O PACOTE DA ENTREGA (fase S2 da "Segurança dos alimentos"; protótipo
-- `mockups/regem-seguranca-dos-alimentos.html`, SA-7, SA-8, SA-9 e SA-13). Nas DUAS pontas (nuvem e loja): as quatro tabelas já
-- sincronizam nos dois sentidos pelo `updated_at` (sync-daemon e sync-config), a linha inteira. Nenhuma tabela nova.
--
-- O que entra (tudo nasce vazio ou desligado = como é hoje):
--   item_estoque.alcool — "contém álcool" do INSUMO: 'sim', 'nao' ou vazio. VAZIO É "NINGUÉM DISSE", nunca "sem álcool". Chega ao prato
--     pela ficha técnica, como os alérgenos (`backend/src/common/avisos-do-prato.ts`).
--   item_estoque.rotulo — o retrato da conferência do rótulo: { marcas[], fornecedores[], em, por, porNome, mudou: { oQue, em } }. É o
--     que faz o prato voltar para "falta conferir" quando entra marca ou fornecedor novo (`backend/src/common/rotulo-do-insumo.ts`).
--   produto.alcool — a mesma marca no PRATO: no produto sem ficha, é a resposta dele; no que tem ficha, só o 'sim' soma.
--   produto.cru — "cru ou mal passado": leva o asterisco e a frase no pé do cardápio. Vazio = ninguém disse.
--   produto.etiqueta e ficha_tecnica.etiqueta — { tipo, fabricante: { fechado, aberto } }: o tipo da comida, para comparar o prazo com
--     o máximo do estado da loja, e por quantos dias a pessoa disse que o prazo é o do fabricante
--     (`backend/src/modules/etiqueta-validade/prazo-da-etiqueta.ts`).
--   cozinha_config.avisar_etiqueta — avisar na hora de imprimir quando o prazo passa do máximo (nunca trava). Ligado de fábrica.
--   cozinha_config.frase_pacote — a frase do consumo imediato e a do lacre na via do pacote. Desligada de fábrica.
--   cozinha_config.pacote_impressora_id — a etiquetadora que imprime o bloco à parte; vazio = sai na própria via.
--
-- Sem `check` nas marcas de propósito: um valor que uma versão futura escreva não pode travar a linha inteira no sync. Quem lê trata o
-- valor desconhecido como "ninguém disse".
--
-- Sem instrução destrutiva. Idempotente. Coluna vazia ou com padrão fixo = só o catálogo muda (nenhuma linha é reescrita, e o
-- `updated_at` não anda); o `lock_timeout` desiste em vez de enfileirar escrita atrás da tabela.
set local lock_timeout = '5s';

alter table item_estoque
  add column if not exists alcool text,
  add column if not exists rotulo jsonb;

alter table produto
  add column if not exists alcool text,
  add column if not exists cru boolean,
  add column if not exists etiqueta jsonb;

alter table ficha_tecnica add column if not exists etiqueta jsonb;

alter table cozinha_config
  add column if not exists avisar_etiqueta boolean not null default true,
  add column if not exists frase_pacote boolean not null default false,
  add column if not exists pacote_impressora_id uuid;

comment on column item_estoque.alcool is 'Contém álcool (mig 628): sim | nao | vazio. Vazio = ninguém disse, e nunca "sem álcool"';
comment on column item_estoque.rotulo is 'O retrato do rótulo conferido (mig 628): marcas, fornecedores, quando, quem e a troca que pede outra conferência';
comment on column produto.alcool is 'Contém álcool (mig 628): no produto com ficha só o "sim" soma. Vazio = ninguém disse, e nunca "sem álcool"';
comment on column produto.cru is 'Cru ou mal passado (mig 628): leva o asterisco e a frase no pé do cardápio. Vazio = ninguém disse';
comment on column produto.etiqueta is 'O tipo da comida e o prazo do fabricante, para conferir o prazo da etiqueta (mig 628)';
comment on column ficha_tecnica.etiqueta is 'O tipo da comida e o prazo do fabricante, para conferir o prazo da etiqueta (mig 628)';
comment on column cozinha_config.avisar_etiqueta is 'Avisar na hora de imprimir a etiqueta com prazo acima do máximo do estado (mig 628). Nunca trava a impressão';
comment on column cozinha_config.frase_pacote is 'A frase do consumo imediato e a do lacre na via do pacote da entrega (mig 628)';
comment on column cozinha_config.pacote_impressora_id is 'A etiquetadora que imprime o bloco do pacote à parte (mig 628); vazio = sai na via do entregador';

-- ===== Conferência (no mesmo Run): as nove linhas têm de vir com `ok = true` =====
select e.tabela || '.' || e.coluna as objeto,
       exists (select 1 from information_schema.columns c
                where c.table_schema = current_schema() and c.table_name = e.tabela and c.column_name = e.coluna and c.data_type = e.tipo) as ok
  from (values ('item_estoque', 'alcool', 'text'), ('item_estoque', 'rotulo', 'jsonb'),
               ('produto', 'alcool', 'text'), ('produto', 'cru', 'boolean'), ('produto', 'etiqueta', 'jsonb'),
               ('ficha_tecnica', 'etiqueta', 'jsonb'),
               ('cozinha_config', 'avisar_etiqueta', 'boolean'), ('cozinha_config', 'frase_pacote', 'boolean'),
               ('cozinha_config', 'pacote_impressora_id', 'uuid')) as e(tabela, coluna, tipo);
