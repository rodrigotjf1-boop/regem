# Plano — preço no balcão e preço no cardápio digital

Versão 1 · 22/12/2026 · as recomendadas (P-1 a P-11), aprovadas pela regra do dono (seguir sempre a recomendada).
Protótipo: `mockups/regem-preco-balcao-cardapio.html`. Migration: **609** (roda também no servidor da loja). Uma PR só.

## 1. O pedido do dono (22/12/2026)

No primeiro dia do Mister Burguer só com o Regem:

> "Tem que ter um preço balcão e um preço do delivery, preço do cardápio digital, uma forma de diferenciar. Ao duplicar e
> criar produto não conseguia alterar os preços em Cadastros, somente na Gestão do catálogo no Delivery, porém lá alterava
> o preço também no PDV."

Três problemas num pedido só: (1) a loja quer cobrar no delivery um preço diferente do balcão; (2) depois de criado — e a
cópia do "Duplicar" já nasce criada —, Cadastros não muda o preço; (3) a Gestão do catálogo muda o preço do PDV junto.

## 2. O que achei no código

- **Um preço só.** O produto tem `preco_venda` (e a variação, o dela). Quem lê:
  - o PDV, a comanda e a mesa — `vendas.service.ts` (`adicionarItem` e a montagem da venda);
  - o cardápio digital — `cardapio.service.ts` › `precificarItensDoPedido` (com a promoção: `precoComPromocao(precoVenda,
    precoPromocional)`; a variação usa o preço dela, sem promoção), a vitrine (`montarMenu`) e o "Peça também"
    (`pecaTambem`);
  - o atendente do WhatsApp — pelo mesmo cardápio (`robo-pedido.service.ts` chama `precificarItensDoPedido`);
  - o pedido lançado à mão no Painel do Delivery — `delivery.service.ts` › `criarManual` → `vendas.itemDeOrigemInterna`
    (o preço do balcão, entrega ou retirada); a alteração do pedido usa a mesma função;
  - o PDF e as imagens do cardápio mandados pelo WhatsApp — `whatsapp.service.ts` lê o `preco_venda`;
  - o vale do cashback por pontos — `cashback.service.ts` › `resgatarProduto` (o valor do vale = `precoVenda`);
  - o totem (GoGeM) — lê o `preco_venda` a cada 5 min ou pelo "Publicar nas integrações";
  - a 99 sem preço próprio — o "Exportar catálogo" manda o `preco_venda`;
  - o Mister — `mudar_preco` com o canal `regem` ("balcão e cardápio digital") em `mister-acoes.ts`.
- **Cadastros não muda o preço depois de criado.** `frontend/src/app/produtos/page.tsx`, ao editar, tira do corpo
  `precoVenda` e `precoIfood` ("R3 F7, decisão 14 do protótipo"), e `produto-form.tsx` mostra o preço só para ler, com
  "Muda em Delivery › Gestão do catálogo". O "Duplicar" (`produto.service` › `duplicar`) copia tudo e fecha o formulário:
  a cópia é um produto já criado, então o preço dela também só muda na Gestão. É a **decisão 14** do
  `mockups/regem-conciliacao-ifood.html` ("depois de criado, o preço muda só na Gestão do catálogo").
- **A Gestão muda o PDV junto.** Em `frontend/src/app/catalogo/page.tsx`, a coluna "Regem" tem um lápis (`PrecoNoLugar`,
  "de venda") que grava o `preco_venda` pela rota `PUT /produtos/:id/preco-canal` (canal `regem`); a gaveta de editar
  (`components/catalogo/editar-produto.tsx`) diz "Preço de venda (Regem) — Balcão e cardápio digital".
- **Defeito: o QR da mesa.** Em `cardapio.service.ts`, o pedido com `cfg.modo === 'mesa' && dto.mesa` vai para a comanda
  por `vendas.adicionarItem`, que cobra o `preco_venda` sem promoção; a vitrine do mesmo cardápio mostra a promoção. O
  cliente lê "de R$ 30 por R$ 20" e a comanda cobra R$ 30. Vira um ERR no `ERROS-CONHECIDOS.md` com a correção (P-5).
- **A promoção só existe no cardápio**: a tela do PDV nunca lê o `preco_promocional`.
- **O Farol não lê preço** (`docs/integracao-farol.md` §4: o catálogo dele não tem campo de preço). A TV (RegeMBoard) só
  recebe "à venda / esgotado".
- **Sincronismo:** `produto` e `produto_variacao` sincronizam nos dois sentidos; coluna nova chega à loja que ainda não a
  tem pela reconciliação de colunas (`edge/sync-reconciliacao.mjs`: a nuvem guarda as colunas que a loja não tem e
  relê depois da atualização; o envio da loja vai sem a coluna nova até lá).

## 3. Decisões (as recomendadas)

- **P-1 · Preço no balcão** = o `preco_venda` de hoje: PDV (balcão), comanda e mesa, garçom, QR da mesa (o cardápio aberto
  com o número da mesa, loja em modo mesa) e totem (GoGeM). A TV (RegeMBoard) e o Farol não mudam.
- **P-2 · Preço no cardápio digital** = `preco_cardapio` (novo, mig 609; no produto e em cada variação), opcional. Vale
  no pedido do cardápio digital (entrega, retirada e consumo no local sem mesa), no atendente do WhatsApp, no pedido de
  ENTREGA lançado à mão no Painel do Delivery (o de retirada à mão é balcão), no item acrescentado pela equipe num pedido
  do cardápio digital ou de entrega lançado à mão, no "Peça também" e no PDF e nas imagens do cardápio mandados pelo
  WhatsApp.
- **P-3 · Em branco = o do balcão** (na variação, o balcão da variação). Nada muda para quem não preencher.
- **P-4 · Complementos e opções** seguem com um preço só nesta fase.
- **P-5 · A promoção** ("de/por") vale só no cardápio digital (o PDV nunca cobrou promoção) e se mede contra o preço do
  cardápio digital (o próprio ou, em branco, o do balcão): o "por" tem de ser menor que ele. No QR da mesa, a vitrine
  passa a mostrar o preço do balcão, sem promoção — o que a comanda cobra.
- **P-6 · Cadastros › Cardápio › produto:** "Preço no balcão" e "Preço no cardápio digital (opcional)" ao criar, ao
  editar e na cópia (o "Duplicar" copia os dois e a cópia se edita); as variações com os dois. Ao editar, só o preço que
  a pessoa mudou vai ao servidor, com a auditoria de → para (a mesma da Gestão). O iFood e a 99 seguem só na Gestão do
  catálogo. **Muda a decisão 14** do `regem-conciliacao-ifood.html` (§ 6 abaixo).
- **P-7 · Gestão do catálogo › Produtos e preços:** a coluna "Regem" mostra DOIS preços com rótulo — "Balcão" e
  "Cardápio digital" —, cada um com o lápis; o cardápio em branco mostra "igual ao balcão" e o lápis aceita branco. A
  pausa do Regem continua UMA (decisão 12), no chip embaixo dos dois — por isso não viraram duas colunas. A gaveta de
  editar ganha os dois campos ("Preço no balcão" e "Preço no cardápio digital", este com "Em branco: o mesmo do balcão")
  e o "Ao salvar" diz cada um.
- **P-8 · iFood, 99, GoGeM, RegeMBoard e Farol não mudam:** o totem segue o balcão; a 99 sem preço próprio segue
  mandando o do balcão no "Exportar catálogo"; o Farol não lê preço.
- **P-9 · O vale do cashback por pontos** vale o preço do cardápio digital (é no cardápio que ele é usado).
- **P-10 · O Mister:** a ação "mudar o preço" ganha o canal do cardápio digital, ao lado do balcão, do iFood e da 99
  ("balcão", "PDV" e "loja" = o balcão; "cardápio" e "cardápio digital" = o cardápio). "No Regem" sem dizer qual: com o
  cardápio em branco, é o balcão (e o cardápio segue junto); com preço próprio no cardápio, o Mister pergunta qual dos dois
  antes de propor. A proposta, o PIN e a confirmação são os de sempre; se o cardápio mudou de "segue o balcão" para "preço
  próprio" (ou o contrário) entre a pergunta e o PIN, a confirmação recusa e pede de novo. *(Ajustada na revisão de 22/12:
  antes, o Mister só mudava o balcão e avisava.)* Um preço diferente em cada canal ("30 no balcão e 35 no cardápio
  digital") vai numa proposta SÓ, com um par canal → preço por canal: um link e um PIN, e a proposta, a página do PIN e a
  confirmação dizem os dois. A releitura entre a pergunta e o PIN vale para cada par. Dois passos de preço do mesmo produto
  num plano são recusados com a frase de como juntar. *(2ª revisão de 22/12: antes, a segunda proposta trocava a primeira e
  a resposta prometia as duas.)* Os pares vão ao banco numa gravação só, tudo ou nada: um recusado e nada muda, e a
  confirmação diz o motivo. Se a gravação não responde até o fim (a conexão cai no commit), o Mister relê o produto e diz
  o que ficou gravado; se nem a releitura responde, diz que não deu para saber e aponta Cadastros › Cardápio — nunca
  "nada foi feito" sem conferir. *(4ª revisão de 22/12: antes, qualquer falha virava "não mudou".)* Antes do PIN, o par final (o balcão e o cardápio como vão ficar) é conferido contra a
  promoção, pela mesma regra da tela. O cardápio em branco com o mesmo valor do balcão segue o balcão (não ganha preço
  próprio), e a proposta diz assim — a frase e a gravação saem da mesma função. *(3ª revisão de 22/12: antes, cada par
  era gravado sozinho, e um recusado deixava o outro gravado.)* A avaliação do Mister confere o canal e o valor que a proposta recebeu (os argumentos da
  chamada), não as palavras da resposta; o c167 é o caso dos dois preços.
- **P-11 · O preço do cardápio digital:** maior que zero, até R$ 999.999,99, 2 casas; o zero é recusado ("sairia de graça
  para o cliente: informe o preço ou deixe em branco — vale o do balcão"). Conferido no servidor: no DTO, no serviço e
  na restrição do banco.

## 4. Migration 609

- `preco_cardapio numeric(12,2)` (nulo = o do balcão) em `produto` e em `produto_variacao`, com a restrição "nulo, ou
  maior que zero e até 999.999,99". Idempotente (`add column if not exists`; a restrição com guarda pelo nome).
- **Não é só-nuvem:** roda também no servidor da loja (a venda do balcão e o pedido lançado à mão no PC da loja são
  montados lá). As duas tabelas já estão no sincronismo nos dois sentidos; a coluna nova passa pela reconciliação de
  colunas enquanto a loja não tem a 609 — nada de classificação nova no `sync-daemon.mjs` (V21 não se aplica: não é
  tabela nova nem `tenant_id` novo).
- **A loja com servidor precisa do `.zip`** com a 609 para cobrar o preço do cardápio digital no que o PC da loja mesmo
  monta (o pedido de entrega lançado à mão e o item acrescentado); até lá, esses saem com o preço do balcão. O cardápio
  digital e o atendente do WhatsApp rodam na nuvem e usam o preço novo desde o deploy.
- Aplicada na nuvem antes do merge, conferida pela leitura (colunas e restrição).

## 5. Fases — uma PR só

1. **Servidor:** a migration; o schema do Drizzle; o DTO (criar, editar, variação) com a conferência da P-11; um
   leitor único do "preço de cada lugar" (balcão × cardápio digital, com a promoção medida contra o cardápio) usado por
   `precificarItensDoPedido`, a vitrine, o "Peça também", o PDF e as imagens do WhatsApp, o pedido de entrega lançado à
   mão e o item acrescentado (o de retirada fica no balcão), o vale do cashback e o resumo do Mister; o QR da mesa com o
   preço do balcão e sem promoção na vitrine; a rota `preco-canal` com o canal novo (cardápio digital, aceita branco) e
   a mesma auditoria de → para; o "Duplicar" copiando os dois.
2. **Telas:** Cadastros › Cardápio (os dois preços ao criar, ao editar e na cópia; as variações com os dois; ao editar,
   só o preço que mudou vai, pela mesma gravação da Gestão) e a Gestão do catálogo (os dois preços na coluna "Regem",
   cada um com o lápis, "igual ao balcão", a pausa única; a gaveta com os dois campos e o "Ao salvar" de cada um).
3. **Testes:** o preço de cada lugar (balcão, mesa, QR da mesa, totem, cardápio, atendente, entrega e retirada à mão,
   item acrescentado, "Peça também", PDF, vale); a promoção contra o cardápio; o zero e o teto recusados nas três
   camadas; a auditoria de → para; o "Duplicar"; o Mister avisando; e o roteiro de tela da Gestão, se houver.

## 6. A decisão 14 mudou

A decisão 14 do `regem-conciliacao-ifood.html` (versão 8, 11/11/2026) pôs o preço num lugar só — a Gestão do catálogo —
para ter a auditoria de → para e não desfazer o que a Gestão mudou no meio de uma edição em Cadastros. Com dois preços,
o dono precisa ajustar o produto que acabou de criar ou duplicar sem sair de Cadastros. A proteção continua por outro
caminho: o editar de Cadastros manda só o preço que a pessoa mudou, pela mesma gravação (e auditoria) da Gestão. O iFood
e a 99 seguem só na Gestão do catálogo.

## 7. Fica de fora (para depois)

- Complementos e opções com dois preços (P-4).
