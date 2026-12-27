# Regem — Lógica de Negócio do ERP (fórmulas, contratos e integrações)

> Documento vivo, par do `decisoes-design.md`. Define **como se calcula** cada regra de dinheiro, estoque e jornada — e onde ela se encaixa nos módulos que já existem. Nomes de tabelas/campos seguem o schema Drizzle atual (`empresa/unidade`, `item_estoque`, `movimento_estoque`, `lote`, `ficha_tecnica`, `ficha_ingrediente`, `titulo_financeiro`, `lancamento_caixa`, `ponto_marcacao`, `escala_alocacao`).
> Regra de ouro (já em vigor): **saldos nunca são armazenados — sempre derivados de lançamentos imutáveis.** Estorno = lançamento inverso, nunca UPDATE/DELETE.

---

## 1. Estoque e produção

### 1.1 Custo Médio Ponderado móvel (CANÔNICO — já implementado no recebimento)

A cada **entrada com custo**:

```
novo_custo_medio = (saldo_antes × custo_medio_atual + qtd_entrada × custo_unitario_entrada)
                   ÷ (saldo_antes + qtd_entrada)
```

Regras:
- `saldo_antes` = soma do ledger ANTES da entrada (como já está em `recebimento.service.ts`) — sempre dentro da mesma transação.
- Saídas e ajustes **não alteram** o custo médio; apenas entradas com custo.
- Se `saldo_antes ≤ 0` (estoque zerado ou negativo por ajuste), `novo_custo_medio = custo_unitario_entrada`.
- Se `custo_medio_atual = 0` com saldo (o saldo foi contado sem custo — custo **desconhecido**, como a carga do estoque de
  25/11/2026), `novo_custo_medio = custo_unitario_entrada`. Antes, esse saldo pesava como R$ 0 e a primeira compra derrubava o custo
  (decisão do dono, 27/11/2026 — ERR-630).
- Entrada **sem custo informado** não altera o custo médio (movimento entra, custo fica).
- `item_estoque.custo_medio` é um **cache de leitura** recalculável; a verdade são os movimentos. Criar script `npm run recalc:custo-medio` que reprocessa o ledger em ordem cronológica e confere o cache (usar também como teste de integridade).

### 1.2 Explosão de ficha técnica (baixa por venda/produção)

Quando 1 unidade de uma `ficha_tecnica` é vendida ou produzida, baixa cada ingrediente:

```
qtd_baixa(ingrediente) = qtd_liquida × fc × qtd_vendida ÷ rendimento_da_ficha
```

- `fc` = fator de correção (perdas de limpeza/cocção) já presente em `ficha_ingrediente`.
- Gera 1 `movimento_estoque` tipo `saida` por ingrediente, `motivo = 'venda'` (ou `'producao'`), com `ref_tipo/ref_id` apontando à venda/produção (adicionar essas colunas se ainda não existem — ver §6).
- **Fichas aninhadas** (ficha que usa outra ficha como ingrediente): explosão recursiva com limite de profundidade 3 e detecção de ciclo (A usa B que usa A → rejeitar no cadastro).
- **Idempotência:** a explosão de uma mesma venda (`ref_id`) só pode ocorrer uma vez — índice único `(tenant_id, ref_tipo, ref_id, item_id)` no movimento ou verificação prévia na transação.
- Estorno/cancelamento de venda = movimentos **inversos** (`entrada`, motivo `estorno_venda`, mesma `ref`).
- **Unidade convertida** (08/10/2026): o produto do estoque tem UMA unidade (kg, fardo) e conversões (`1 kg = 72 unidade`). A linha da ficha pode ser informada na unidade convertida, mas é **gravada na unidade do estoque**: `qtd_liquida = qtd_informada × fator`, com `fator` = unidades de estoque por 1 unidade informada (1/72). O custo unitário gravado é o da unidade do estoque (`custo_informado ÷ fator`). A fórmula acima não muda. Custo por unidade convertida = `custo_medio × fator` (R$ 36 o fardo de 12 → R$ 3 a unidade).
- **Adicional com ficha** (08/10/2026): a opção do catálogo ligada a uma ficha técnica baixa, a cada vez que é escolhida, UMA porção dessa ficha: `baixa = Σ (qtd_liquida ÷ rendimento) × vezes_escolhida × qtd_do_item`. Só com código PDV e "Controlar estoque" ligados. Repetição vale onde a etapa permite (`varias_com_repeticao`), até o máximo da etapa. O custo do adicional é o custo de uma porção da ficha; no CMV real, o custo médio dos insumos que saíram.
- **Medidas fixas** (12/10/2026): `1 kg = 1000 grama` e `1 litro = 1000 ml` o sistema sabe sozinho — não se cadastra. Elas completam as conversões do produto: guardado em caixa, com `1 caixa = 6 kg` e `1 porção = 30 grama`, a porção vale `30 ÷ 1000 ÷ 6 = 0,005 caixa`. Produto em kg aceita a linha da ficha em grama (`30 grama = 0,03 kg`, a `custo_do_kg ÷ 1000`); em litro, em ml. Peso e volume só se ligam se o cadastro disser (`1 litro = 0,92 kg`). A conversão do cadastro que repete a medida é aceita; a que a contradiz (`1 grama = 1000 kg`) é recusada (400). Na ligação "1 por venda" (produto de revenda, adicional) a tela só oferece a unidade que o cadastro cita. A regra vive em `backend/src/common/conversao-unidade.ts` e, igual, em `frontend/src/lib/conversao-unidade.ts` (`npm run check:conversao` compara as duas).
- **Sub-receita com conversão** (14/10/2026, migs 319 e 320): a ficha tem as conversões do RENDIMENTO (`ficha_tecnica.conversoes`, ex.: `1 saco = 1,5 kg`), com as mesmas regras das do produto do estoque (unidades da lista; quilo e grama, litro e ml sem cadastro). A linha de outra ficha que a usa como sub-receita é informada em qualquer unidade que o rendimento alcança e **gravada na unidade em que a sub-receita rende**: `qtd_gravada = qtd_informada × fator` (200 grama de uma ficha que rende 10 saco, com 1 saco = 1,5 kg → 0,1333 saco). A venda, a produção e o custo seguem `qtd_gravada × FC ÷ rendimento` da sub-receita, como sempre. Mudou a unidade do rendimento ou uma conversão → as linhas de quem usa a ficha são refeitas para manter o que foi informado; a unidade que deixou de ser alcançada passa a ser a do rendimento, com a MESMA parte da receita (`qtd × rendimento_novo ÷ rendimento_antigo`). Linha numa unidade que a sub-receita não alcança conta na unidade do rendimento (a tela avisa). Até a 319 a unidade era só rótulo: "35 grama" de algo que rende em kg contava 35 kg (ERR-229) — a 320 (só nuvem) corrigiu as linhas grama × kg e ml × litro.
- **Margem de perda** (14/10/2026, mig 318): `ficha_tecnica.margem_perda` (%, opcional, de 0 a 100). `custo_da_ficha = (ingredientes + sub-receitas + embalagem da venda) × (1 + margem ÷ 100)` — no balcão e no delivery, cada um com a sua embalagem. A sub-receita entra com a margem DELA; a da ficha vale sobre o total; o produto feito na loja custa o da ficha dele, com a margem. Só custo: a baixa de estoque e o custo do que a produção registra NÃO mudam (perda na quantidade é o fator de correção de cada linha; os dois juntos contam a perda duas vezes, e a tela avisa). Vazio ou 0 = sem margem.
- **Embalagem por venda** (12/10/2026, mig 317): a linha da ficha é ingrediente (entra em toda venda), embalagem do DELIVERY (`somente_delivery`: só no pedido externo) ou embalagem do BALCÃO (`somente_balcao`: só na venda de balcão, mesa e totem). `custo_balcao = ingredientes + embalagem_do_balcao`; `custo_delivery = ingredientes + embalagem_do_delivery`; a baixa de estoque de cada venda segue a mesma regra. Chave da EMPRESA "mesma embalagem no balcão e no delivery" (`entitlement.modulo = 'ficha_mesma_embalagem'`, desligada de fábrica): ligada, `custo_balcao = custo_delivery = ingredientes + embalagem_do_delivery`, e a embalagem do balcão fica guardada, sem contar. Produção interna, custo do produto feito na loja, perda ainda na cozinha e "quantos dá para vender" olham só os ingredientes; o "Esgotado" do cardápio online ignora a embalagem do balcão. A regra vive em `backend/src/common/embalagem-da-ficha.ts` e, igual, em `frontend/src/lib/embalagem-da-ficha.ts` (`npm run check:embalagem` compara as duas).
- **Ligação direta com unidade** (08/10/2026, mig 309): produto de revenda e adicional do tipo insumo ligados a um item com conversão guardam o `fator` = unidades de estoque por 1 unidade escolhida (fardo de 12, por unidade → 1/12). `baixa = qtd_vendida × fator` (no adicional: `× vezes_escolhida`); `custo = custo_medio × fator`. Sem unidade escolhida, `fator = 1`. Componente de combo que é revenda: `qtd_do_combo × qtd_do_componente × fator`.
- **Produto feito na loja** (10/10/2026, mig 314): o item do estoque ligado à ficha que o produz (`item_estoque.ficha_id`; a ficha rende na unidade principal do item; sem ciclo). **A baixa não muda:** a linha da ficha que usa esse item baixa o SALDO DO ITEM (o produto pronto), e a produção repõe (entrada do `itemSaidaId`). **O custo teórico muda:** `custo_unitario(linha) = custo_total(ficha do item) ÷ rendimento(ficha do item)`, calculado na hora e de forma recursiva; se a ficha do item não tem custo, vale a regra da linha abaixo. O custo médio do item e o CMV real seguem vindo dos movimentos. Para o que é montado na hora (sem saldo próprio), usa-se a ficha como sub-receita — aí a baixa é dos ingredientes crus.
- **Custo de cada linha da ficha** (22/11/2026, `custoDaLinhaDaFicha`, a mesma regra na tela, na Curva ABC, na API de integração e no Mister): linha ligada a um item do estoque usa o **custo médio de hoje** (o da loja em uso, se houver; senão, o do cadastro); sem custo médio, o valor gravado na linha; linha sem item, o valor digitado. `ficha_ingrediente.custo_unitario` é a cópia de quando a ficha foi salva: a leitura não a regrava. Sem loja escolhida ("todas as lojas"), vale o custo do cadastro. **Ficha com algum ingrediente sem custo** (`fichaComCustoCompleto`) não tem custo conhecido na Curva ABC, na API de integração e no Mister: a soma parcial daria margem falsa. A tela da ficha mostra a soma do que já tem custo.

### 1.3 CMV teórico × CMV real (o KPI diferencial)

```
custo_teorico_porcao = Σ(qtd_liquida × fc × custo_medio_do_item) ÷ rendimento
cmv_teorico_%        = custo_teorico_porcao ÷ preco_venda × 100        (já na tela de fichas)

cmv_real_periodo     = estoque_inicial + compras_do_periodo − estoque_final
                       (valores a custo médio; estoque_inicial/final = snapshot do ledger na data)

desvio = cmv_real − cmv_teorico_consumido
```

- `cmv_teorico_consumido` = Σ(explosões do período a custo médio) — o que DEVERIA ter saído pelas vendas.
- **Desvio** = desperdício não registrado + porção fora do padrão + furo de contagem. Exibir no dashboard como "Desvio de CMV" ao lado do desperdício registrado (tela de desperdício já existe): `desvio − desperdicio_registrado = furo inexplicado`.
- Snapshots de estoque: job mensal grava `estoque_snapshot (tenant, unidade, item, data, saldo, custo_medio)` no fechamento — barato e torna o CMV real O(1).

### 1.4 Ponto de pedido e estoque de segurança (automatiza o "pedido antecipado")

```
consumo_medio_diario (CMD) = Σ saídas dos últimos 28 dias ÷ 28        (janela configurável)
estoque_seguranca (ES)     = CMD × dias_seguranca                     (default 2; por item)
ponto_pedido (ROP)         = CMD × lead_time_fornecedor + ES
qtd_sugerida               = (CMD × dias_cobertura_alvo + ES) − saldo_atual   (default cobertura 7d)
```

- `lead_time_fornecedor` = média de `recebimento.data − pedido.data` do fornecedor; enquanto não houver pedido formal, usar campo manual `fornecedor.lead_time_dias` (default 2).
- Job diário: itens com `saldo ≤ ROP` → alerta ao gerente + entra na lista "Pedido antecipado" (tela de estoque já tem o botão).
- Itens sem giro (CMD = 0) não geram sugestão.

### 1.5 Curva ABC (prioriza contagem e negociação)

Sobre o valor consumido no período (`Σ saídas × custo_medio`), ordenar itens desc e acumular:
- **A** = até 80% do valor (contar semanalmente; negociar preço)
- **B** = 80–95% (contar quinzenalmente)
- **C** = restante (contar mensalmente)

Exibir a classe na listagem de itens e usar para sugerir a **contagem programada** (job já previsto).

### 1.6 FEFO / PVPS por lote (já há tabela `lote`)

- Toda **saída** consome lotes em ordem de `validade ASC` (First-Expire-First-Out): decrementa o lote mais próximo do vencimento até zerar, passa ao próximo.
- Saldo por lote = quantidade de entrada − consumos atribuídos (tabela `lote_consumo` ou coluna `saldo` derivável; preferir derivado).
- Alertas: `validade − hoje ≤ 2 dias` → crítico (vermelho); `≤ 5` → atenção. Lote vencido com saldo > 0 → sugerir registro de desperdício com 1 clique (pré-preenchido: item, qtd, motivo `vencimento`, custo).
- Inconformidade PVPS (item "no fundo" com vencimento mais próximo) segue registro manual da vistoria — o sistema não tem como saber a posição física.

### 1.7 Correção e desfazer de lançamentos (frente "Movimentações do estoque", MV-1 a MV-14, aprovada 04/12/2026)

O razão `movimento_estoque` **só cresce**: nada se edita nem se apaga (no sync, UPDATE e DELETE não viajam). Corrigir é
**estornar e lançar de novo**, sempre pelo serviço `MovimentacoesService` (`POST /estoque/movimentos/:id/corrigir` e
`/desfazer`), com a migration 554 (`corrige_id`, `autorizado_por`).

- **Cadeia:** a linha original é a **raiz**. Cada correção grava duas linhas: o **estorno** E (mesmo tipo da linha viva,
  quantidade −q, o custo dela, `ref_tipo 'correcao_estorno'`) e o **novo** N (`ref_tipo 'correcao'`). Nas duas: `ref_id` = a
  linha viva, `corrige_id` = a raiz, `data` = a da raiz, `motivo` = o da correção, `autorizado_por` = quem liberou. Desfazer
  grava só E. A **linha viva** é o último da cadeia sem estorno (a raiz ou um N); sem nenhuma, está desfeita. O índice único
  `idx_movimento_ref` impede estornar a mesma linha viva duas vezes.
- **Ordem no razão:** a cadeia vale na **posição da raiz** (E e N herdam o lugar dela; E antes de N). Saldo e custo médio
  "depois de cada linha" na lista contam assim.
- **O que se corrige (pela origem da raiz):** entrada de nota (`compra_item`, `recebimento_item`: quantidade e custo), lançamento
  à mão (quantidade; o ajuste com sinal e ≠ 0), saldo contado (`saldo_contado`: o contado) e item de contagem (`contagem_item`:
  o contado, que também atualiza o `contagem_item`). Venda, estorno de venda, produção, desperdício e a planilha **não** se
  corrigem por aqui (cada um tem a sua tela).
- **Contagem depois (MV-6):** se o produto foi contado depois da raiz (outro `saldo_contado` posterior ou um `contagem_item`
  contado depois), a quantidade e o desfazer travam — a contagem já fixou o saldo. O custo ainda se corrige.
- **Custo médio refeito (MV-7):** a correção não refaz o razão inteiro: volta o custo de hoje passo a passo até antes da cadeia
  (`voltaDoCusto`, o inverso exato do §1.1) e pondera de novo com as linhas novas (`contaDoCustoRefeito`). Sem correção, a conta
  devolve exatamente o custo de hoje (identidade testada). Quando a volta não chega (estoque zerado no meio, custo desconhecido),
  o custo fica o de hoje. Na nuvem, a correção que sobe da loja refaz o custo pelo mesmo cálculo (`refazerCustoDasCorrecoesQueSubiram`).
- **Lote:** na entrada, a diferença vai ao lote dela (menos: consome primeiro esse lote; mais: devolve a ele). Na saída e no
  ajuste, devolve aos lotes da linha viva e consome de novo pelo FEFO.
- **Compras e CMV:** as linhas da correção levam o motivo da correção, então "o que foi comprado" (inteligência e CMV real) as
  reconhece pela raiz: `sqlEntradaDeCompra` = entrada com motivo `compra`/`recebimento` **ou** com `corrige_id` de uma raiz assim.
- **Senha de quem libera (MV-3, MV-4):** presidente, gerente ou supervisão; 5 erros em 10 minutos por pessoa travam por
  10 minutos (o contador é o `audit_log`). A prévia não pede senha.
- **Repetição (V149) e linha vista (V141):** a chave de intenção dá ids fixos às duas linhas — a mesma chave com o mesmo conteúdo
  devolve o que a primeira fez; com conteúdo diferente, 409. Se a linha viva mudou desde que a tela leu, 409 `LANCAMENTO_MUDOU`.
- **Avisos:** a conta a pagar não muda sozinha — se o total do item mudou (em centavos), avisa para conferir em Financeiro ›
  Contas a pagar (MV-8; sem "Ver valores em R$", sem o valor); e avisa o saldo que fica negativo (MV-10).
- **O recebimento inteiro (MV-9, M1b):** `POST /estoque/recebimento/pedidos/:id/desfazer` (o pedido recebido de Estoque ›
  Pedidos) e `/recebimento/notas/:id/desfazer` (a nota avulsa conferida de Estoque › Recebimento). Cada entrada **viva** do
  documento ganha o estorno da cadeia (o mesmo do "Desfazer" da linha), o lote zera, o custo médio é refeito e o documento volta
  a "aberto" para ser recebido de novo — o novo recebimento entra **na cadeia** da raiz de cada linha. A conta a pagar não muda.
  Uma contagem do produto depois de qualquer entrada do documento recusa o documento inteiro (nada é gravado). A mesma senha,
  chave de intenção e prévia da correção.
- **O contado de um item da contagem (M1b):** `POST /estoque/contagens/itens/:id/corrigir`. Com ajuste lançado, corrige pela
  cadeia dele (o contado, como no saldo contado); o item que **bateu** (sem lançamento) ganha o ajuste agora, ligado ao item. A
  contagem depois trava (MV-6).
- **"Entrada fora do custo" (MV-12, M2):** a entrada viva com custo (> 0) cujo custo ficou **abaixo da metade ou acima do dobro**
  do da entrada viva com custo **anterior** do mesmo produto na mesma loja (pela posição da raiz) leva o selo
  (`common/custo-fora-da-faixa.ts`). Aparece na linha da gaveta Movimentações (a anterior pode estar antes do período: o serviço
  semeia com a última de antes) e na lista de Estoque › Produtos (a última entrada contra a penúltima;
  `produtosComEntradaForaDoCusto`, uma consulta para a lista inteira). Só com "Ver valores em R$". Corrigir o custo para dentro
  da faixa tira o selo. É diferente da conferência do Mister na nota (M0), que compara com o **custo médio** antes de lançar.
- **O documento item a item (M3):** `GET /estoque/movimentacoes/documento?tipo=pedido|nota|contagem&id=` devolve o pedido
  recebido, a nota avulsa ou a contagem com o que cada item lançou: a linha da raiz (ou `null` quando nada entrou — divergência,
  item não contado), a correção com o antes, as ações e o motivo do bloqueio pela **mesma régua** da gaveta Movimentações
  (`acoesDaRaiz`: desfeita, contagem depois com só o custo na nota, recusa da espécie), o selo MV-12 (só com "Ver valores em R$")
  e, no pedido e na nota, se o recebimento inteiro ainda se desfaz (`desfazerTudo`: não recebido, ou uma entrada viva com contagem
  depois, recusam). O item da contagem que **bateu** vem com a linha `semLancamento` (o id é o do `contagem_item`): se corrige pela
  rota da contagem, e só com a contagem concluída, sem recontagem, com o saldo do sistema igual ao contado (o que ela gravou) e sem
  contagem depois. Tudo em lote (as cadeias, as contagens depois, o custo anterior, o saldo no instante da contagem) — nenhuma
  consulta por item. Com duas lojas ou mais, sem a loja do topo, 400 `LOJA_OBRIGATORIA`; documento de outra loja ou empresa, 404.
  As telas: "Corrigir" na linha do recebimento conferido (Estoque › Recebimento) e "Abrir" no histórico da contagem (Estoque ›
  Contagem › Histórico) abrem a gaveta do documento, com os diálogos da gaveta Movimentações e "Desfazer o recebimento inteiro".
- **A lista da gaveta (auditoria do Estoque, 07/12/2026):** `GET /estoque/movimentacoes?itemId=&dias=|desde=&tipo=&busca=&antesDe=&limite=|todas=1`.
  O **período** é pela data operacional da RAIZ (a que a linha mostra), no dia da loja: `desde` (AAAA-MM-DD, até 366 dias contando
  hoje) ou hoje − (dias − 1); os dois juntos, data inválida ou futura → 400. A **ordem** é a do razão (a posição da raiz); voltam as
  linhas desde a primeira do período nessa ordem, e as entradas de fora que ficam no meio contam na volta do custo médio e no selo
  MV-12 sem aparecer. A **busca** (até 100 letras, sem acento e sem caixa) procura no título, no documento, no motivo, no motivo da
  correção e em quem liberou, ANTES da página e das contagens. `todas=1` (a planilha) devolve o conjunto inteiro, sem `limite` nem
  `antesDe`. **Custo médio depois** em R$ 0 quando medido (a última entrada que pondera foi a R$ 0 — bonificação); o 0 do cadastro,
  a contagem sem custo e o custo zerado fora do razão são desconhecidos ("—"). O "esperado" da linha da contagem é o saldo do
  instante da leitura gravado na linha (`contagem_item.saldo_esperado`, mig 569), e a linha antiga, o da abertura.

---

## 2. Financeiro

### 2.1 Títulos e origem automática

- Recebimento de mercadoria **conferido** → gera `titulo_financeiro` tipo `pagar`, `origem='recebimento'`, `valor = Σ(qtd × custo_unitario)`, vencimento = data + prazo do fornecedor (campo `fornecedor.prazo_pagamento_dias`, default 28). Nunca duplicar: título único por recebimento (`ref_id`).
- Baixa (pagar/receber) = registro em `lancamento_caixa` vinculado ao título; **baixa parcial** permitida (saldo do título = valor − Σ baixas). Estorno de baixa = lançamento inverso.

### 2.2 Fluxo de caixa projetado (visão que o presidente mais usa)

```
saldo_projetado(dia D) = saldo_atual
                       + Σ titulos_receber com vencimento ≤ D (em aberto)
                       − Σ titulos_pagar   com vencimento ≤ D (em aberto)
```

- Série diária de 30/60/90 dias; títulos recorrentes projetam as próximas ocorrências dentro da janela.
- Recorrência: a próxima conta nasce quando a atual é quitada, ligada à anterior (`origem = 'recorrencia'`, `origem_id`; id
  pelo título anterior, nunca pela data). Mensal cai no **dia original da série** (31/01 → 28/02 → 31/03); a data posta por
  uma pessoa vira o dia novo. Reagendar a conta que já tem a próxima em aberto (sem baixa, na data da série) leva a próxima junto.
- `saldo_atual` = Σ `lancamento_caixa` (ledger, nunca campo).
- **A venda do delivery vale o que o cliente paga** (25/12/2026): ela nasce no caixa com a soma dos itens, "a receber", e na conclusão
  passa ao valor recebido, na forma e no turno de quem recebeu. No pedido **sem custo** (total R$ 0,00 com um desconto que explique o
  zero — `delivery/valor-na-porta.ts`) ninguém recebeu nada: ela fica com R$ 0,00, fora de qualquer turno.
- Destacar o **primeiro dia negativo** ("caixa fura em 14/08") — é o alerta de ouro.

### 2.3 Margem, markup e preço sugerido (evitar a confusão clássica)

```
margem_% = (preco − custo) ÷ preco × 100          (sobre o PREÇO)
markup   = preco ÷ custo                           (multiplicador sobre o CUSTO)
preco_sugerido = custo_porcao ÷ (meta_cmv_% ÷ 100) (inverso do CMV — já sugerido na tela de fichas)
```

Na ficha técnica, mostrar os três lado a lado ao digitar o preço; nunca rotular markup como margem.

### 2.4 DRE gerencial simplificada (por unidade, mensal)

```
Receita bruta (vendas)                              [futuro: PDV/integrações]
(−) CMV real (§1.3)
(=) Lucro bruto
(−) Pessoal (folha estimada: horas apuradas × custo/h da função — prévia gerencial)
(−) Despesas fixas (títulos pagos por categoria: aluguel, energia, etc.)
(=) Resultado operacional gerencial
```

Alimenta o comparativo da Visão C&O. Enquanto não há PDV, `Receita` pode ser lançamento manual mensal ou import.

### 2.5 Fechamento de caixa cego (quando houver PDV)

Operador informa o contado SEM ver o esperado; sistema calcula `diferenca = contado − esperado` por meio de pagamento (dinheiro, cartão, Pix) e a do TURNO, que é a soma delas. **Quem decide é a do turno** (desde 27/12/2026): só ela, acima do limite configurável, abre ocorrência automática (liga com a gamificação) e avisa a gestão. A diferença de uma forma compensada em outra — a venda registrada em dinheiro e paga na maquininha — fica na auditoria. Forma sem contagem é "não conferida", nunca zero.

```
esperado do turno = abertura + vendas (− estornos) + suprimentos − sangrias − outras saídas     (contaDoCaixa)
diferença do turno = Σ contado − Σ esperado, só das formas que foram contadas
bateu             = diferença do turno = 0 e nenhuma forma com movimento ficou sem contar
```

**A sangria tem tipo** (mig 640, `backend/src/common/tipo-de-sangria.ts`), da lista que a empresa cadastra em Financeiro › Sangrias e gastos:

```
tipo de uma sangria = o dito depois (sangria_correcao), senão o gravado na hora (lancamento_caixa.tipo_sangria_id), senão "sem tipo"
gasto               = sangria de tipo que conta como gasto + "Pagar entregador" (grupo Entregadores)
guardado            = sangria de tipo que não conta como gasto (cofre, banco)
resultado do mês    += os gastos, cada um na despesa do GRUPO dele; guardado e sem tipo ficam de fora
espera o depósito   = só a sangria guardada ou sem tipo (conciliação)
```

**Apuração do turno — uma conta só (`backend/src/common/apuracao-do-caixa.ts`, REL-R1-02 da auditoria de Relatórios, 07/12/2026).** O fechamento, a reconciliação e o cupom do turno em Relatórios › Turnos leem a mesma função:

```
esperado[forma] = Σ (entrada − saída) de TODOS os lançamentos da sessão, pela chave formaDoCaixa (vazia = dinheiro;
                  crédito e débito = cartão) + abertura (só no dinheiro)
movimento[forma] = venda (as entradas) + estorno (lançamento com estorno_de, no turno em que foi FEITO, com a forma dele)
                 + outras saídas (pagamento ao entregador…) + sangria + suprimento
líquido[forma]  = venda + estorno + outras saídas          → o que o cupom mostra por forma
líquido + sangria + suprimento + abertura (dinheiro) = esperado do fechamento
composição      = de cada comanda, só o líquido dela NESTE turno, dividido pela regra de faturamento (common/faturamento.ts)
```

O turno é do dia em que ABRIU (D1 do dono): a lista de turnos e o cupom. Operações de caixa não agrupa por turno — lista cada operação no instante dela, pelo relógio da operação (`noPeriodo`): o cancelamento por `cancelada_em` (a régua de Vendas), a sangria e o suprimento por `created_at`.

### 2.6 Indicadores financeiros do Mister (versão 7, V7f)

Regra geral: **sem dado, o indicador não aparece.** A resposta diz o que falta e o caminho do menu. Nunca R$ 0, nunca 100% de margem, nunca média do setor. A conta vive em `backend/src/modules/mister/mister-indicadores.ts`.

```
venda_oficial      = vendasOficiais do período (common/faturamento.ts; a mesma do Painel)
venda_de_produto   = comanda: faturamentoComanda · pedido: bruto − desconto da loja (sem taxa de entrega e de serviço)
venda_coberta      = parte da venda_de_produto (rateada pelo valor de cada linha) cujo produto tem custo completo
custo_teorico      = Σ quantidade × custo_da_porção × fator_da_variação

cobertura_%        = venda_coberta ÷ venda_de_produto × 100
cmv_%_do_período   = custo_teorico ÷ venda_coberta × 100
margem_bruta_%     = 100 − cmv_%
margem_bruta_R$    = venda_coberta − custo_teorico
```

- **Custo completo:** todo ingrediente que entra naquela venda (também na sub-receita) tem custo maior que zero, ou o produto tem o custo informado à mão (`produto.preco_custo`). **Ingrediente sem custo não é custo zero**: um só tira o produto da conta. Linha sem quantidade não pede custo; ciclo de sub-receita deixa a ficha incompleta.
- **Custo de hoje:** a linha ligada ao estoque usa o custo médio atual do item (o da loja, se houver; senão, o do cadastro) e, sem ele, o gravado na linha. Item feito na loja usa a ficha dele. Como não há histórico de custo por compra, a diferença entre dois meses vem de preço, desconto e do que foi vendido, e não se atribui a um insumo.
- **Fica fora da conta:** venda com adicional pago (o preço está na linha e o custo do adicional não entra), combo sem custo informado, produto de revenda sem ficha nem custo informado, variação com custo só à mão (não diz quanto cada tamanho usa).
- **Cobertura:** zero = sem margem. Abaixo de 50% = número **parcial**, sem comparar períodos. Só se compara com o período anterior quando os dois têm 50% ou mais.

```
inadimplência_%    = vencido em aberto ÷ total em aberto a receber × 100        (nome de cliente nunca sai)
prazo_de_pagamento = média(data do lançamento de caixa − data do recebimento ou da criação da conta)
                     (contas a pagar pagas no período, sem as estornadas; menos de 3 = pouco para concluir)
despesas_do_mês    = saídas do último mês completo − sangria que não é gasto, estorno, devolução e folha lançada + folha informada
dias_que_o_saldo_cobre = ⌊ saldo informado × dias do mês ÷ despesas_do_mês ⌋    (supõe a venda parada)
roi_%              = (margem das vendas da campanha − custo informado) ÷ custo informado × 100
sobra_do_mês       = entradas − saídas no extrato, sem transferência entre contas e sem "Não é da loja"
média_mensal       = média da sobra_do_mês dos 3 últimos meses fechados
burn_rate          = −média_mensal, só quando ela é negativa
runway_em_meses    = ⌊ saldo do último extrato × 10 ÷ burn_rate ⌋ ÷ 10    (para baixo; saldo zerado ou negativo = 0)
```

- **Dado informado na conversa** (`mister_dado_informado`, mig 492): saldo do banco, folha mensal e custo de campanha. Só de acréscimo; grava no toque em "Guardar"; só o presidente informa. Saldo e folha, e o que deriva deles, só o presidente vê. O saldo vale por 7 dias.
- **ROI:** vendas atribuídas pelo cupom da campanha (`cupom_uso.pedido_id`), cada pedido uma vez, só pedido que vale na conta oficial. Exige o custo de toda a venda de produto desses pedidos; sem ele, não há ROI, e o faturamento não entra no lugar da margem.
- **Burn rate e runway (R2 da versão 8):** só saem do extrato do banco, com os 3 últimos meses fechados completos em todas as lojas. Mês completo: os arquivos cobrem do dia 1 ao último, sem trecho de 5 dias ou mais sem lançamento em que a loja vendeu. Faltando um mês, o Mister diz qual e não estima. Loja que gera caixa não tem runway. O saldo do extrato vale por 7 dias; sem ele, sai o burn rate e não o runway, a não ser que haja saldo informado válido. O dinheiro que fica no caixa e não é depositado não aparece nessa conta.
- **Repasse da 99 (R4a da versão 8, mig 549):** a nuvem lê pela Financial API da 99 a fatura de cada pedido e o repasse semanal. O que a tela mostra é o que a 99 informou; o Regem não refaz a conta:

```
partes_do_repasse  = Σ por parte das linhas da fatura dos dias do repasse (centavos, com o sinal da 99):
                     vendas, taxa de entrega do cliente, gorjeta, promoções da loja e da 99, campanha de entrega grátis
                     paga pela loja e devolvida pela 99, comissão, entrega feita pela 99, taxa do pagamento online,
                     complemento do pedido mínimo   (parte zerada não aparece)
outros_ajustes     = repasse − Σ partes_do_repasse   (aparece só quando não é zero; nunca escondido)
casa com o crédito = mesmo valor E data do crédito entre (dia informado − 2) e (dia informado + 5) E mesma loja (ou o repasse
                     sem loja) E crédito "A conferir" ou "Só no banco", não retificado, sem outro repasse; havendo mais de um,
                     cada lado escolhe o mais perto do dia informado (empate: o mais antigo) e só casa o par que se escolheu
                     dos dois lados — o outro espera a próxima volta
"Esperado"         = repasse com valor e dia, sem crédito casado; fica fora do que entrou e do saldo
```

- **Falta dado até o Regem ler os repasses de iFood e cartão:** giro de recebíveis (a 99 já é lida, R4a). **Margem líquida** falta ainda pessoal, impostos e taxas dos canais.

---

## 3. Jornada e ponto (prévia gerencial — fechamento oficial valida com contador)

Sobre `ponto_marcacao` do dia × `escala_alocacao`/turno previsto:

```
horas_trabalhadas = (saida − entrada) − intervalo_real
extra             = max(0, horas_trabalhadas − jornada_prevista)
  → 50% em dia útil; 100% em domingo/feriado (tabela de feriados por unidade)
adicional_noturno = horas entre 22:00–05:00 × 20%
  → hora noturna reduzida: 52min30s contam como 1h (fator 60/52,5 ≈ 1,1428)
atraso            = max(0, entrada_real − entrada_prevista − tolerancia)   (tolerância default 5 min; CLT: 10 min/dia total)
DSR sobre extras  = (Σ extras do mês ÷ dias úteis) × (domingos + feriados)  → exibir como estimativa
intervalo mínimo  = jornada > 6h exige ≥ 1h de intervalo → sem marcação = alerta de conformidade (não bloquear)
```

- **O dia da jornada** (19/12/2026, ERR-1827; `backend/src/modules/ponto/jornadas.ts`): o turno que passa da meia-noite é UMA
  jornada, a do dia da entrada. A entrada é do turno da escala cuja janela a contém (de 3 h antes do início até o fim); sem
  turno, a entrada até 2 h depois da saída continua a jornada (a pausa batida como saída e entrada); senão, é do dia do
  calendário. O intervalo e a saída são da jornada aberta até 16 h depois da última entrada (ou a duração do turno + 3 h, se
  maior). Vale no espelho, no fechamento (a saída da madrugada do dia 1º é do último dia do mês anterior), no PDF, no envio ao
  contador, nas horas que o Mister lê e no "Ponto de hoje". O fator de domingo e feriado é o do dia da jornada. O previsto usa a
  hora ajustada na escala, quando há.
- Tudo rotulado na UI como **"prévia gerencial — confira com sua contabilidade"** (convenções coletivas alteram percentuais).
- Banco de horas: fora do MVP; registrar decisão quando entrar.
- Exportação AFD/AEJ (Portaria 671): próxima entrega do módulo ponto — os dados já suportam.

### 3.1 Regras da escala (montagem) — `backend/src/common/regras-escala.ts` (cópia igual em `frontend/src/lib/`)

```
horas_do_dia    = (saida − entrada) − pausa               (a pausa não conta: CLT art. 71 § 2º)
intervalo_min   = pelas horas_do_dia: > 6 h → 1 h; > 4 h → 15 min
regra(data)     = 44 h e 1 folga até 15/12/2026; 42 h e 2 folgas de 16/12/2026 a 15/12/2027; 40 h e 2 depois
semana          = segunda a domingo; limite = Σ regra(dia).horas ÷ 7 (a de 14–20/12/2026 = 42h34); folgas = ⌈Σ ÷ 7⌉ (2)
horas_semana    = Σ horas_do_dia > limite → aviso (na 12x36: Σ do mês > Σ regra(dia).horas ÷ 7 — dez/2026 = 190h17)
folgas_semana   = 7 − dias trabalhados < folgas → aviso (1 folga só com convenção/acordo coletivo; o mês ≥ ⌈2 × dias ÷ 7⌉)
folga_curta     = do fim do turno antes ao começo do turno depois dos dias sem turno < 24 × repousos + 11 h → aviso
                  (repousos = mín(dias sem turno, as folgas da semana): 35 h com 1, 59 h com 2; o dia a mais não conta)
dias_seguidos   ≥ 7 → aviso (a folga vem em até 6 dias de trabalho)
domingos        3 seguidos trabalhados → aviso (comércio: a folga num domingo 1 vez a cada 3 semanas)
domingo_mulher  com o sinal domingo_quinzenal da pessoa: 2 seguidos → aviso (as empregadas: 1 vez a cada 2 semanas)
                sinal = sexo 'F' nos dados pessoais (mig 576, só nuvem) → colaborador_regra_trabalho (mig 577, desce à
                loja); sexo não informado = sem o sinal = a regra do comércio (3); a dispensa por convenção coletiva,
                quando a contabilidade confirmar, vira um ajuste da empresa (domingoQuinzenalDe, common/domingo-quinzenal.ts)
mesmo dia       turnos com menos de 11 h entre si = UMA jornada: cruzar barra; sem intervalo nenhum e > 6 h barra;
                intervalo abaixo do mínimo avisa; vão > 2 h avisa; as horas somam no teto. Com 11 h ou mais: 2 jornadas
teto_do_dia     5x2 = regra.horas ÷ 5 (8h48 → 8h24 → 8h) · 6x1 e 5x1 = ÷ 6 (só até 15/12/2026) · 4x3 = 10 h · 12x36 = 12 h
6x1 e 5x1       só até 15/12/2026 (o servidor recusa gerar depois; a alocação avulsa de quem está cadastrado avisa o tipo)
bloqueia        descanso < 11 h entre dias; jornada > 6 h sem intervalo (um turno ou turnos colados); dois turnos ao
                mesmo tempo (na alocação avulsa, na troca de pessoa e na troca de horário; na geração, aviso)
```

Fontes: Emenda Constitucional 141/2026; Portaria MTE 2.041/2026 (compilada em 11/12/2026), arts. 3º, 4º, 5º (§ 3º: as
empregadas; § 4º: o comércio), 8º e 16; Lei 10.101/2000, art. 6º; CLT, arts. 59, 59-A, 66, 67, 71 e 386 ("Havendo trabalho
aos domingos, será organizada uma escala de revezamento quinzenal, que favoreça o repouso dominical"). Decisões:
`decisoes-design.md` §6, 14/12/2026 e 15/12/2026 (o domingo das empregadas, a pedido da contabilidade da loja piloto).

### 3.2 A conta do dia do intermitente — `backend/src/common/conta-do-turno.ts`, `horas-das-batidas.ts` e `inss-do-mes.ts`

A loja paga ao fim de cada turno (CLT, art. 452-A §6º). Tudo é calculado em **centavos inteiros**, com a metade para cima
(`arred`), e as marcações vêm de **uma fonte só por dia**: o ponto do Regem ou o cartão da Secullum (`fonteDoDia`).

1. **Os minutos.** As batidas se pareiam na ordem do tempo, e o turno que passa da meia-noite é um turno só. A noite é das
   22h às 5h. Até 5 min em cada ponta e 10 no dia, vale o horário convocado (CLT, art. 58 §1º). Batida que falta ou fora de
   ordem deixa a conta **incompleta**: nunca vira zero hora nem falta.
2. **As horas.** `h` é a hora do contrato. O minuto de relógio da noite vale 8/7 do de dia, porque a hora da noite tem
   52 min 30 s (CLT, art. 73 §1º): `horas = h × (7 × minDia + 8 × minNoite) ÷ 420`.
   - **O entregador de moto** tem a periculosidade (CLT, art. 193 §§1º e 4º): `periculosidade = 30% das horas`. O percentual é
     gravado na convocação, como o valor da hora (`common/motofrete.ts`: a função de entregador e o veículo do cadastro; sem o
     veículo informado, vale moto). O adicional noturno e a hora extra partem da hora já com ela (TST, SDI-1, OJ 259, e
     Súmula 132, I) \[confirmar com a contabilidade\].
3. **O adicional noturno.** São 20% das horas da noite. Se a hora da noite do contrato render mais, vale ela.
4. **A hora extra.** Passou de 8 h no dia (a hora reduzida conta), entra só o acréscimo de 50%. O da noite incide sobre a
   hora já com o adicional (TST, SDI-1, OJ 97) \[a base: confirmar com a contabilidade\].
5. **As outras parcelas,** sobre `base = horas + periculosidade + adicional + extra`:

   | Parcela | Conta |
   |---|---|
   | DSR | `base ÷ 6` |
   | Férias | `(base + DSR) ÷ 12` |
   | 1/3 de férias | `férias ÷ 3` |
   | 13º | `(base + DSR) ÷ 12` |
   | **Bruto** | a soma de tudo |

6. **O INSS (CI-3).** A tabela é progressiva e fecha no mês: `INSS da conta = INSS(bruto do mês até ela) − o já retido no mês`.
   O mês é o do **pagamento**, e a soma é da pessoa na empresa inteira \[confirmar com a contabilidade\]. As faixas se somam
   em centavos × pontos-base e se arredondam uma vez, no fim. O valor fica congelado no lançamento.
7. **O líquido** é `bruto − INSS`. O FGTS (8% do bruto) a loja paga à parte, e o imposto de renda só avisa acima de
   R$ 5.000,00 no mês \[confirmar com a contabilidade\]. O vale-transporte nunca entra no Pix.
8. **Desmarcar sem justo motivo** custa 50% da conta inteira do turno (CLT, art. 452-A §4º), em até 30 dias. A multa não leva
   INSS nem imposto de renda \[confirmar com a contabilidade\].

| Exemplo (hora de R$ 50,00, 1º pagamento do mês, tabela de 2026) | Bruto | INSS | Líquido |
|---|---|---|---|
| 8 h de dia | R$ 557,41 | R$ 41,81 | R$ 515,60 |
| Das 19h às 3h, com 1 h de intervalo antes das 22h | R$ 617,13 | R$ 46,28 | R$ 570,85 |
| Entregador de moto, das 18h às 23h | R$ 486,52 | R$ 36,49 | R$ 450,03 |

A conta paga não muda: se as marcações mudarem depois, fica a marca, e a diferença se resolve no fechamento do mês.

---

## 4. Integrações (mapa e prioridade)

| # | Integração | Via | Fase | Encaixe no código |
|---|---|---|---|---|
| 1 | **NF-e entrada (Distribuição DF-e)** | Hub fiscal API (PlugNotas/Focus/eNotas) | Próxima | XML da SEFAZ → pré-preenche `recebimento` + itens + custos; foto vira fallback |
| 2 | **NFC-e/SAT emissão** | Mesmo hub fiscal | Com PDV | Nunca falar direto com SEFAZ |
| 3 | **Pix dinâmico + conciliação** | API do PSP/banco | Com PDV | Webhook → `lancamento_caixa`; conciliar esperado × liquidado |
| 4 | **iFood (pedidos/cardápio)** | API oficial | Alta demanda | Pedido → explosão de ficha (§1.2) + fila do KDS + bot |
| 5 | **WhatsApp Business** | Cloud API (Meta) | Média | Bot + relatórios agendados no zap do dono |
| 6 | **Contábil** | Export layout Domínio + envio XMLs | Barata/alto valor | Job mensal |
| 7 | **Open Finance (extratos)** | Agregador (Pluggy/Belvo) | Depois | Conciliação automática do caixa |
| 8 | **Impressoras ESC/POS** | Nó local/terminal | Com etiquetas | Etiquetas PVPS e cupom |

Regras transversais de integração:
- **Todo webhook é idempotente**: chave única do evento (`provider_event_id`) gravada; repetido = ignorar com 200.
- Toda integração escreve nos **mesmos ledgers** (movimento_estoque, lancamento_caixa) com `origem` identificada — nunca cria caminho paralelo de saldo.
- Segredos de integração por tenant em tabela própria criptografada, nunca em código.
- Confirmar docs/planos atuais de cada provedor antes de implementar (mudam com frequência).

---

## 5. Jobs agendados (consolidação)

| Job | Quando | Faz |
|---|---|---|
| Expurgo LGPD fotos ponto | 03:00 diário | ✓ já existe |
| Ponto de pedido (§1.4) | 06:00 diário | alerta + lista de compra sugerida |
| Validades FEFO (§1.6) | 06:10 diário | alertas 2d/5d + vencidos → sugestão de desperdício |
| Snapshot de estoque (§1.3) | dia 1, 02:00 | grava `estoque_snapshot` |
| Curva ABC (§1.5) | segunda, 05:00 | reclassifica itens |
| Recorrência de títulos | 04:00 diário | base existe → garantir projeção no fluxo (§2.2) |
| Relatórios agendados C&O | conforme agenda | e-mail/WhatsApp |

(Instância única no Dokploy: manter os jobs idempotentes; se escalar horizontalmente, adicionar lock — ex.: `pg_advisory_lock`.)

---

## 6. Ajustes de schema necessários (migration única)

- `movimento_estoque`: + `ref_tipo` (venda|producao|recebimento|desperdicio|ajuste|estorno), `ref_id uuid`, índice único parcial `(tenant_id, ref_tipo, ref_id, item_id) where ref_id is not null` (idempotência da explosão).
- `fornecedor`: + `lead_time_dias int default 2`, `prazo_pagamento_dias int default 28`.
- `item_estoque`: + `dias_seguranca int default 2`, `classe_abc char(1)`.
- Nova `estoque_snapshot` (tenant, unidade, item, data, saldo, custo_medio) — PK composta.
- Nova `feriado` (tenant, unidade nullable, data, nome) para §3.
- (Com PDV) `venda`/`venda_item` mínimas para ancorar a explosão — definir quando chegar a fase.

---

## 7. Casos de teste obrigatórios (adicionar à suíte do P3)

1. Custo médio: estoque zerado → custo = custo da entrada; entrada sem custo não altera; sequência de 3 entradas bate com cálculo manual.
2. Explosão: venda de 2un de ficha rendimento 10 baixa `qtd_liquida×fc×2/10` de cada ingrediente; repetir a mesma `ref_id` NÃO duplica; ficha cíclica é rejeitada.
3. CMV real: EI + compras − EF confere com soma dos movimentos do período.
4. ROP: item com CMD 4/dia, lead 2d, ES 2d → ROP 16; saldo 15 dispara, 17 não.
5. FEFO: saída de 8 com lotes [5 vence dia 4, 10 vence dia 9] consome 5 do primeiro e 3 do segundo.
6. Fluxo projetado: identifica corretamente o primeiro dia negativo; recorrente projeta ocorrências na janela.
7. Jornada: 07:54–17:03 com intervalo 58min e previsto 8h → extra correta; hora entre 22h–5h aplica fator noturno.
8. Estorno: venda estornada zera efeito líquido no saldo E no CMV do período.

---

## 8. Ordem de implementação sugerida

1. Migration §6 + `ref_*` no ledger (destrava tudo).
2. Explosão de ficha (§1.2) com endpoint interno `POST /producao` (produzir X unidades de uma ficha → baixa insumos + entrada do produto com custo teórico) — valor imediato sem PDV.
3. Jobs de ROP + validades (§1.4/1.6) — automatiza compra e reduz perda.
4. CMV real + snapshot + desvio no dashboard (§1.3) — o KPI de venda do produto.
5. Fluxo de caixa projetado (§2.2) na tela financeiro.
6. Jornada calculada no espelho de ponto (§3) como prévia.
7. Integração 1 (DF-e via hub) — upgrade do recebimento.

## Changelog
| Data | Decisão | Motivo |
|---|---|---|
| 2026-07-03 | Documento criado; custo médio do recebimento declarado canônico | Base da fase ERP |
| 2026-07-03 | **Passo 1+2 implementados** (branch `feature/producao-explosao`): migration 024 (§6 — `ref_*` no ledger + campos ERP + `estoque_snapshot`/`feriado`); `POST /producao` com explosão de ficha (§1.2), idempotência por `refId` (índice único), entrada do produto ao custo teórico; funções puras `qtdBaixaExplosao`/`custoMedioPonderado`; testes §7 casos 1, 2, 8 verdes. | Ordem da §8 (destrava o motor sem PDV) |
| 2026-07-03 | **Passo 3** (branch `feature/jobs-estoque`, sem migration): ROP real no `/estoque/inteligencia` (ES = CMD × `dias_seguranca` + `qtdSugerida`); view **`/estoque/validades`** (FEFO por vencimento, status crítico/atenção/vencido); jobs **06:00 (ROP)** e **06:10 (FEFO)** emitem alerta em tempo real ao KDS/gestor conectado. Alertas **efêmeros** (persistência = migration futura); FEFO usa `lote.quantidade` (saídas ainda não decrementam lotes). | §8 passo 3 |
| 2026-07-03 | **Passo 4** (branch `feature/cmv-real`, sem migration): `POST /estoque/snapshot` + cron mensal (dia 1, 02:00) grava `estoque_snapshot`; `GET /estoque/cmv` calcula **CMV real** (EI+Compras−EF via snapshots; EF cai p/ valorização atual se sem snapshot) × **CMV teórico consumido** (saídas venda/produção) → **desvio**; card no `/estoque`. **Furo (desvio − desperdício) fica pendente:** desperdício não liga a item/custo. | §8 passo 4 — o KPI de ouro |
| 2026-07-03 | **Passo 6** (branch `feature/jornada`, sem migration — usa `feriado` da 024): `/ponto/espelho` agora traz **prévia gerencial** de jornada (§3): **extra** (50% dia útil, 100% domingo/feriado), **adicional noturno** (faixa 22h–5h, hora local BR UTC−3) e **DSR estimado sobre extras**; funções puras `minutosNaFaixaNoturna`/`fatorHoraExtra` (testes §7 caso 7); bloco + colunas no espelho PDF com disclaimer "confira com a contabilidade". **Passo 5 (fluxo de caixa) já existia** (Fase H2, `/financeiro`). | §8 passo 6 |
| 2026-07-03 | **Furo de CMV** (branch `feature/furo`, **migration 025**: `desperdicio` + `item_id`/`custo_unitario`): desperdício **com item** agora **baixa o estoque** (movimento saída `motivo='desperdicio'` ao custo médio, em transação) e é valorizado — corrige o desperdício nunca ter movido estoque. `GET /estoque/cmv` + `desperdicioValor` e **`furo = desvio − desperdício`** (§1.3); função pura `furoCmv` + testes (33 no total). Front: seletor de item opcional em `/operacao` + valor da perda; card CMV mostra Desperdício e Furo. Desperdício em texto livre segue só log (compatível). | Fecha o ciclo desvio→desperdício→furo |
| 2026-12-04 | **Correção e desfazer de lançamentos** (§1.7, migration 554; frente "Movimentações do estoque", M1): estorno + lançamento novo ligados à raiz (`corrige_id`), custo médio refeito pela volta exata do §1.1, lote, trava da contagem posterior, senha de quem libera com teto de tentativas, chave de intenção; lista `GET /estoque/movimentacoes` com o saldo e o custo depois de cada linha. | Pedido do dono de 03/12 (a nota do Mister com a embalagem errada) — protótipo aprovado 04/12 |
| 2026-12-05 | **O recebimento inteiro, o contado por item e o selo "Entrada fora do custo"** (§1.7; frente "Movimentações do estoque", M1b e M2, sem migration nova): desfazer o pedido recebido ou a nota conferida (cada entrada viva estornada, o documento volta a receber na mesma cadeia, a contagem posterior recusa o documento inteiro); corrigir o contado de um item da contagem (o que bateu ganha o ajuste agora); MV-12 contra a entrada anterior com custo, na gaveta e na lista de produtos. | Protótipo aprovado 04/12 |
| 2026-12-05 | **O documento item a item** (§1.7; frente "Movimentações do estoque", M3, sem migration nova): `GET /estoque/movimentacoes/documento` (pedido, nota ou contagem, cada item com a linha da raiz, a correção, as ações pela régua da gaveta e o "desfazer tudo"); "Corrigir" no recebimento conferido e "Abrir" no histórico da contagem abrem a gaveta do documento com os diálogos de corrigir, corrigir o contado, desfazer e desfazer o recebimento inteiro. | Protótipo aprovado 04/12 ("Pela nota e pela contagem") |
| 2026-12-25 | **A venda do pedido sem custo vale R$ 0,00** (§2.2, sem migration): o prêmio da fidelidade, o cupom ou o cashback cobriu o pedido inteiro. Antes, a soma dos itens seguia no saldo do caixa como dinheiro a receber (ERR-1998). | Pedido do dono, 25/12/2026 |
| _adicionar aqui_ | | |
