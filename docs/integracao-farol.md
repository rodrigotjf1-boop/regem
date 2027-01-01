# Integração Regem → Farol (API de integração) — contrato v2

> Fonte da verdade do lado do Regem. O Farol (auditoria da operação por câmera, da DMS) consome
> exatamente isto. Mudou aqui → avisar o Farol antes do merge.
> Decisões do dono de 10/10/2026 (ver `docs/decisoes-design.md` §6).
> **v1** (11/10/2026): o catálogo e as fichas. **v2** (11/10/2026): a fila de produção (§6) — só
> acrescenta; nada da v1 mudou. **v2.1** (21/10/2026): §6 — na loja em estações, um pedido por KDS
> (mesmo `numero`) e, entre KDS, o `status` volta a `recebido`; os campos não mudaram. **03/12/2026**: §6 — o pedido numa
> etapa que a loja desligou anda para a próxima ligada (antes ficava preso); os campos não mudaram. **v2.2** (23/12/2026):
> §6 — por qual KDS cada pedido passou e quando (`kds`, `kds_id` e `passagens`, com o lado da tela dividida) — só
> acrescenta. **25/12/2026**: §6 — o que o cliente pede à cozinha depois de pedir entra no fim da `observacao` do item; os campos
> não mudaram.

O Farol confere, pela câmera da bancada, se o lanche foi montado como a ficha manda. Para isso ele
precisa saber **o que a loja vende, do que cada produto é feito e o que a cozinha tem para fazer
agora**. Ele só LÊ — e nunca recebe preço, custo, margem, CMV, cliente ou venda.

## 1. Acesso

- **Base:** `https://api.dmsregem.com/api/v1`
- **Token:** `Authorization: Bearer rgm_it_…` (50 caracteres), **um por loja**. Nasce na autorização
  pela loja:
  1. o Farol abre `https://app.dmsregem.com/integracoes/autorizar` com `cliente=farol`,
     `redirect_uri`, `state`, `code_challenge` e `code_challenge_method=S256` (PKCE);
  2. o **presidente** da empresa marca as lojas na página "Autorizar o Farol" e autoriza. Não há o
     que ligar ou desligar: as três leituras vão juntas;
  3. o Regem devolve a pessoa ao `redirect_uri` com `code` e `state`;
  4. o servidor do Farol troca o código em `POST /integracao/autorizacao/token`
     (`code`, `code_verifier`, `redirect_uri`, `client_id=farol`, `client_secret`). A resposta traz
     `{ lojas: [{ loja_id, loja_nome, empresa_nome, fuso, moeda, escopos, cardapio_url, token }] }` —
     o token de cada loja aparece **só aqui**. O código vale 10 minutos e uma tentativa.
- **O que a distribuição configura no Regem** (ambiente do serviço `regem-api`):
  `INTEGRACAO_FAROL_CLIENT_SECRET` (32 caracteres ou mais; sem ele a página responde "ainda não
  disponível" e a troca recusa todo mundo) e, se o endereço de volta não for o padrão,
  `INTEGRACAO_FAROL_REDIRECT_URIS` (lista separada por vírgula). Padrão:
  `https://app.monitorfarol.com.br/api/regem/retorno` — o endereço do **console** do Farol, que
  repassa ao servidor dele. É pelo console porque a sessão de quem pediu a conexão só existe lá, e
  é ela que garante que quem volta do Regem é quem começou.
- **Escopos do Farol:**

  | Escopo | Libera |
  |---|---|
  | `catalogo.ler` | `GET /integracao/catalogo` |
  | `fichas.ler` | `GET /integracao/fichas` |
  | `producao.ler` | `GET /integracao/producao` |

- **Limite:** 60 chamadas/min por token → `429` com `Retry-After` em **segundos**.
- **Erros:** `application/problem+json` (`type`, `title`, `status`, `detail`). `401` = token ausente,
  inválido ou revogado. `403` = falta o escopo da rota (`detail` diz qual).
- **Revogar:** o presidente, em **Configurações → Aplicativos conectados**; o próprio Farol, com
  `POST /integracao/autorizacao/revogar`; ou a distribuição, pelo console. Vale na chamada seguinte
  (não há cache). Autorizar de novo uma loja troca o token dela: o antigo passa a devolver `401`.
- **A loja vem do token.** Não existe parâmetro de loja nem de empresa.
- **O clique do Padrão DMS (F6 do Hub DMS, 15/11/2026; nasce parado).** O Farol pode pedir pela autorização por clique,
  a mesma do Liame e do Orzuni, no lugar da página acima (que segue valendo até o fim da F6): o pedido empurrado
  (`POST /integracao/autorizacao/pedido`, com o token do DMS ID do aplicativo do Farol), a página nova do Regem ("O
  Farol quer ler o cardápio, as fichas técnicas e a fila da cozinha"), a volta ao MESMO `redirect_uri` de hoje com
  `code`, `state` e `iss`, e a troca pelo token do DMS ID, que devolve a ligação `dms_lg_regem_…` de cada loja. Daí em
  diante cada chamada leva `Authorization: Bearer <token do DMS ID>` e `DMS-Ligacao: <ligação da loja>`; as três
  leituras, os avisos (registrados de novo pela ligação: ficam presos à credencial) e os erros não mudam. Trocar pelo
  clique faz a chave antiga daquela loja devolver `401`. Liga quando a distribuição põe o Farol em `DMS_ID_APLICATIVOS`
  do `regem-api`; o lado do Farol é outro PR, no repositório dele.

## 2. `GET /integracao/loja` (qualquer escopo)

```json
{
  "loja_id": "l1…",
  "loja_nome": "Centro",
  "empresa_nome": "Grupo Sabor",
  "fuso": "America/Sao_Paulo",
  "moeda": "BRL",
  "escopos": ["catalogo.ler", "fichas.ler", "producao.ler"],
  "cardapio_url": null
}
```

## 3. O retrato e a versão (as três leituras)

- Cada rota devolve o **retrato inteiro** da loja (na fila de produção, o da janela — §6), com a
  `versao` dele (32 caracteres).
- Mande a versão que você guardou em `?versao=`. Se nada mudou, a resposta é só
  `{ "versao": "…", "atualizado": false }`.
- A versão é a **impressão do conteúdo**, não uma data: muda quando qualquer campo do retrato muda,
  e não muda quando muda o que não está nele (preço, custo). Salvar um produto de novo troca os ids
  das variações e dos adicionais dele — e a versão muda junto.
- **O que entra:** o que é da loja do token e o que está cadastrado sem loja (a rede). Empresa de
  uma loja só: tudo. O apagado não sai; o inativo sai com `ativo: false`.
- **Quais ids são fixos:** produto, ficha, categoria, setor, a etapa reutilizável (`etapa_id`) e a
  opção reutilizável (`opcao_id`). **Mudam a cada salvamento:** a variação, o grupo de adicionais e
  a opção do produto (`id`). O ingrediente da ficha não tem id. Trate cada resposta como retrato
  inteiro e case a variação pelo produto e pelo código (ou nome).
- Sugestão de leitura do catálogo e das fichas: registre o **aviso** (§9) e leia quando ele chegar,
  mais uma vez por dia como rede de segurança — sempre com `?versao=`. Sem o aviso, uma vez a cada 5
  a 10 minutos por loja. A fila de produção pode ser lida de 15 em 15 segundos (o limite de 60
  chamadas por minuto é do token, somando as três rotas).

## 4. `GET /integracao/catalogo` (`catalogo.ler`)

```json
{
  "versao": "9f2c1a…",
  "atualizado": true,
  "gerado_em": "2026-10-10T23:10:00.000Z",
  "loja_id": "l1…",
  "categorias": [{ "id": "c1…", "nome": "Burgers", "categoria_pai_id": "c0…", "ordem": 2, "ativo": true }],
  "setores": [{ "id": "s1…", "nome": "Montagem" }],
  "produtos": [
    {
      "id": "p1…",
      "codigo": "XB",
      "nome": "X-Burger",
      "descricao": "Pão, blend e queijo",
      "tipo": "variavel",
      "unidade_medida": "un",
      "categoria_id": "c1…",
      "vai_para_producao": true,
      "setor_producao_id": "s1…",
      "tempo_preparo_min": 12,
      "ficha_id": "f1…",
      "ativo": true,
      "variacoes": [{ "id": "v1…", "nome": "Duplo", "codigo": "XB-D", "fator_ficha": 2, "ativo": true }],
      "combo": [],
      "adicionais": [
        {
          "id": "g1…",
          "etapa_id": "e1…",
          "nome": "Adicionais",
          "tipo": "adicionar",
          "min": 0,
          "max": 3,
          "obrigatorio": false,
          "ordem": 0,
          "opcoes": [
            {
              "id": "o1…",
              "opcao_id": "r1…",
              "nome": "Bacon",
              "codigo": "AD-BAC",
              "ordem": 0,
              "informativa": false,
              "acrescenta": { "tipo": "insumo", "insumo_id": "i9…", "nome": "Bacon fatiado", "quantidade_estoque": 0.02, "unidade_estoque": "kg" },
              "retira": null
            }
          ]
        }
      ]
    }
  ]
}
```

- `tipo` do produto: `simples`, `variavel` ou `combo`. No combo, `combo` lista os produtos que o
  compõem (`produto_id`, `quantidade`).
- `variacoes[].fator_ficha`: quanto da ficha do produto a variação usa (o "Duplo" usa 2).
- `setores`: os setores **da loja do token**. O `setor_producao_id` do produto é o do cadastro e
  pode ser de outra loja da empresa (aí ele não aparece em `setores`).
- `adicionais[].tipo`: `adicionar` ou `remover`.
- `opcoes[].informativa`: a opção não tem código PDV — é só uma observação ("ponto da carne"); não
  acrescenta nem retira nada.
- `opcoes[].acrescenta` (grupo de adicionar), um de:
  - `{ "tipo": "insumo", "insumo_id", "nome", "quantidade_estoque", "unidade_estoque" }` — o item do
    estoque e quanto dele sai a cada vez que a opção é escolhida, na unidade do estoque;
  - `{ "tipo": "ficha", "ficha_id" }` — a opção é um preparo com ficha (uma porção por escolha);
  - `{ "tipo": "produto", "produto_id" }` — a opção é um produto (a bebida do combo);
  - `null` — não acrescenta nada que o Regem saiba.
- `opcoes[].retira` (grupo de remover): `{ "insumo_id", "sub_ficha_id", "nome" }` — o ingrediente da
  ficha que deixa de entrar ("sem cebola").

## 5. `GET /integracao/fichas` (`fichas.ler`)

```json
{
  "versao": "41b7e0…",
  "atualizado": true,
  "gerado_em": "2026-10-10T23:10:00.000Z",
  "loja_id": "l1…",
  "mesma_embalagem": false,
  "fichas": [
    {
      "id": "f1…",
      "nome": "X-Burger",
      "categoria": "lanche",
      "rendimento": 1,
      "rendimento_unidade": "porção",
      "porcao_tamanho": 1,
      "porcao_unidade": "unidade",
      "setor_id": "s1…",
      "ativo": true,
      "ingredientes": [
        { "ordem": 0, "insumo_id": "i1…", "sub_ficha_id": null, "nome": "Pão brioche", "quantidade": 1, "unidade": "unidade", "quantidade_estoque": 1, "unidade_estoque": "unidade", "fator_correcao": 1, "so_delivery": false, "so_balcao": false },
        { "ordem": 1, "insumo_id": null, "sub_ficha_id": "f7…", "nome": "Blend da casa", "quantidade": 120, "unidade": "grama", "quantidade_estoque": 0.12, "unidade_estoque": "kg", "fator_correcao": 1, "so_delivery": false, "so_balcao": false },
        { "ordem": 2, "insumo_id": "i2…", "sub_ficha_id": null, "nome": "Queijo prato", "quantidade": 2, "unidade": "fatia", "quantidade_estoque": 0.04, "unidade_estoque": "kg", "fator_correcao": 1, "so_delivery": false, "so_balcao": false }
      ]
    }
  ]
}
```

- Os ingredientes vêm **na ordem da ficha** (`ordem`).
- `quantidade` e `unidade`: como a pessoa informou na ficha ("2 fatia"). `quantidade_estoque` e
  `unidade_estoque`: a mesma quantidade na unidade do estoque do insumo (0,04 kg) — é a que a venda
  baixa. **Sub-receita** (desde 14/10/2026): a mesma coisa na unidade em que a sub-receita RENDE —
  "120 grama" de um blend que rende em kg vem com `quantidade_estoque` 0,12 e `unidade_estoque` "kg"
  (antes vinha `null` e a quantidade como foi digitada). Insumo escrito à mão: as duas quantidades são
  iguais e `unidade_estoque` é `null`.
- `sub_ficha_id`: o ingrediente é outra ficha (sub-receita) — ela vem na mesma lista.
- `nome`: o nome ATUAL do produto do estoque ou da sub-receita (desde 14/10/2026: renomear o produto ou a ficha leva o nome
  às linhas, e a mudança chega pelo aviso `fichas.alterado`). Insumo escrito à mão: o texto como foi digitado.
- `so_delivery`: a linha só entra em pedido que sai da loja (a embalagem do delivery).
- `so_balcao` (desde 12/10/2026): a linha só entra na venda feita na loja — balcão, mesa e totem (a
  embalagem do balcão). Nunca vem junto com `so_delivery`.
- `mesma_embalagem` (no topo, desde 12/10/2026): a empresa usa a MESMA embalagem no balcão e no
  delivery. Com `true`, as linhas `so_delivery` valem para as DUAS vendas e as `so_balcao` não contam em
  nenhuma (ficam guardadas). Com `false`, cada venda usa a sua. Mudar a chave muda a `versao` das
  fichas, mas NÃO dispara o aviso `fichas.alterado` — chega na próxima leitura.
- `fator_correcao`: a perda no preparo (1 = sem perda).
- `rendimento`: quanto a ficha rende; o consumo de uma venda é
  `quantidade_estoque × fator_correcao ÷ rendimento`, vezes o `fator_ficha` da variação.

## 6. `GET /integracao/producao` (`producao.ler`)

A fila da cozinha da loja do token — o que o KDS mostra, sem o histórico.

```json
{
  "versao": "c07d5e…",
  "atualizado": true,
  "gerado_em": "2026-10-11T12:40:05.000Z",
  "loja_id": "l1…",
  "kds": [
    { "id": "k2…", "nome": "Despacho", "ativo": true, "canal": "balcao", "vai_para": null },
    { "id": "k1…", "nome": "Montagem", "ativo": true, "canal": "balcao", "vai_para": "k2…" }
  ],
  "pedidos": [
    {
      "id": "pp1…",
      "numero": 41,
      "origem": "mesa",
      "canal": null,
      "consumo": "local",
      "status": "preparo",
      "setor_id": "s1…",
      "tempo_preparo_min": 12,
      "alterado": false,
      "criado_em": "2026-10-11T12:30:00.000Z",
      "iniciado_em": "2026-10-11T12:32:00.000Z",
      "pronto_em": null,
      "entregue_em": null,
      "cancelado_em": null,
      "kds_id": "k2…",
      "passagens": [
        { "kds_id": "k1…", "pronto_em": "2026-10-11T12:38:10.000Z", "lado": "impar", "forcado": false }
      ],
      "itens": [
        {
          "id": "ppi1…",
          "produto_id": "p1…",
          "ficha_id": "f1…",
          "variacao": { "id": "v1…", "nome": "Duplo", "codigo": "XB-D", "fator_ficha": 2 },
          "descricao": "X-Burger · Duplo",
          "quantidade": 2,
          "observacao": "bem passado",
          "removido": false,
          "adicionais_texto": "+ 2x Bacon · sem Cebola",
          "adicionais": [
            {
              "tipo": "adicionar",
              "opcao_id": "r1…",
              "nome": "Bacon",
              "vezes": 2,
              "acrescenta": { "tipo": "insumo", "insumo_id": "i9…", "nome": "Bacon fatiado", "quantidade_estoque": 0.02, "unidade_estoque": "kg" },
              "retira": null
            },
            {
              "tipo": "remover",
              "opcao_id": null,
              "nome": "Sem cebola",
              "vezes": 1,
              "acrescenta": null,
              "retira": { "insumo_id": "i3…", "sub_ficha_id": null, "nome": "Cebola roxa" }
            }
          ]
        }
      ]
    }
  ]
}
```

- **A janela:** os pedidos **em produção** (`recebido` ou `preparo`) criados nas últimas 24 horas, e
  os **concluídos** (`pronto` ou `entregue`) ou **cancelados** nas últimas 2 horas. Vêm na ordem em
  que entraram na fila. Pedido que sai da janela some do retrato — e a versão muda.
- `status`: `recebido`, `preparo`, `pronto`, `entregue` ou `cancelado`. Cada loja usa as etapas que
  quiser: há loja que vai de `recebido` direto a `pronto`, e loja que não usa `entregue`. **Desde 03/12/2026** (auditoria do
  KDS, prompt único, KDS-R1-44): se a loja desliga uma etapa com pedidos nela (ex.: `preparo`), esses pedidos seguem para a
  próxima etapa que ela usa (`preparo` → `pronto`) — antes ficavam presos em `preparo` até religar a etapa. Quem avança
  é o **pedido inteiro** (em estações, o pedido de cada KDS); o item não tem etapa.
- **Cozinha em estações** (a loja escolhe os produtos de cada tela de KDS, desde 21/10/2026): uma venda
  vira **um pedido por KDS**, cada um com os itens daquele KDS e o **mesmo `numero`** — agrupe pelo
  `numero` do dia para ver a venda inteira. O item que nenhum KDS mostra (sai só em papel) não vem aqui.
  Com "vai para" entre KDS (Chapa → Montagem → Despacho), o pedido passa ao KDS seguinte quando fica
  pronto no anterior, e o `status` **volta a `recebido`** lá; `iniciado_em` continua o do primeiro KDS
  e `pronto_em` só chega quando ele termina no último (ou é liberado no despacho). **Desde 11/11/2026:** um
  KDS desligado no meio do caminho é pulado (o pedido vai ao seguinte ligado), a tela de entrega (só senhas)
  nunca recebe pedido em andamento, e a passagem também vale para a loja sem estações que ligou um KDS ao
  outro (o seguinte só vê o pedido depois que o anterior termina). Sem estações e sem "vai para", nada
  disso muda: um pedido por venda, que só avança. **Desde 29/11/2026 (auditoria do KDS, rodada 2):** numa empresa com
  várias lojas, o KDS **da rede** (sem loja) segue o "vai para" de **cada loja** — o pedido da filial B nunca passa a um KDS
  só da filial A; e o pedido que já passou de estação não volta à anterior quando a loja e a nuvem voltam a conversar (a
  passagem não se perde no sincronismo). O formato do retrato não muda.
- **Cliente alterando o pedido** (desde 28/11/2026, mig 517): enquanto o cliente confere pelo WhatsApp uma mudança no
  pedido já feito (até 10 minutos; com o Pix do item novo, até ele ser pago ou vencer), o "Pronto" da cozinha espera — o
  pedido fica em `recebido`/`preparo` nesse tempo e só depois avança. O retrato não muda de formato: é um pedido que
  demora mais na etapa, não um atraso da cozinha. **Desde 30/11/2026 (auditoria do KDS, rodada 2, conferência):** o
  "pronto" do pedido do canal espera a alteração que está sendo gravada (o pedido novo da cozinha da mesma venda conta) e,
  quando a cozinha terminou durante a conferência do cliente, sobe assim que ela acaba (antes o pedido do canal podia
  ficar "em produção" com a cozinha toda `pronto`).
- **Passagem e sincronismo** (desde 30/11/2026, a mesma conferência): o KDS desligado (revogado) no instante do "Pronto" da
  estação anterior não recebe o pedido — ele vai ao seguinte ligado (antes podia parar no desligado, fora de toda fila);
  e quando a loja e a nuvem gravam o mesmo pedido da cozinha na mesma hora, com o mesmo número de passagens e etapas
  diferentes, as duas ficam com a etapa mais adiantada. O formato do retrato não muda.
- **Retirada finalizada pelo canal** (desde 11/11/2026; ex.: a loja finaliza na Anota Aí): o pedido da cozinha sai como
  `entregue` mesmo quando a cobrança ainda fica no balcão do Regem (retirada a pagar) — antes ficava `recebido` para sempre.
- **Entrega do Anota Aí: "pronto para entrega" é pronto** (desde 22/12/2026, ERR-1885): o "Prontos para entrega" do Anota Aí
  deixou de levar o pedido do canal a "Em rota" — o eco do próprio "pronto" do KDS o despachava em segundos, sem
  entregador. Agora o pedido da cozinha de uma entrega do Anota Aí fica `pronto` até o despacho no Regem (Painel ou KDS de
  despacho) e só então vira `entregue` — antes virava `entregue` logo depois do "Pronto". O formato do retrato não muda.
- **Pedido que já saiu da loja, em qualquer ordem** (desde 29/11/2026, mig 521): o pedido da cozinha que nasce DEPOIS de
  o pedido do canal ter saído (despachado, entregue ou concluído) já vem `entregue` — não passa por `recebido`; e o pedido
  que chega ao Regem já concluído (ou é ligado à venda depois de sair) fecha os seus como `entregue`. O totem (`Totem`,
  também quando o canal é GoGeM) continua fora: segue `pronto` até o cliente buscar. **Desde 30/11/2026 (auditoria do
  KDS, rodada 3):** o pedido da cozinha gravado no mesmo instante em que o pedido do canal saía (cada gravação sem ver a
  outra) também fecha como `entregue` — uma conferência a cada minuto, pela mesma regra (o totem fora). Na janela de até
  um minuto o retrato ainda pode mostrá-lo aberto.
- **Despacho e alteração do pedido** (desde 30/11/2026, a mesma rodada): o "Entregue" do KDS de despacho só confirma quando
  TODOS os pedidos da cozinha daquela venda estão prontos — o item novo que a alteração do pedido pôs noutra estação no meio
  do toque fica `recebido` e nada vira `entregue`; e o despacho desligado no meio do "Pronto" não deixa o pedido `pronto`
  na estação para onde o desligar o mandou. A passagem de estação feita sem internet não apaga mais o aviso de "pedido
  alterado" gravado do outro lado (o `alterado` segue até o "Visto"). O formato do retrato não muda.
- **Loja e nuvem trocando cópias** (desde 01/12/2026, auditoria do KDS, rodada 4, mig 533): o pedido da cozinha em `preparo`
  não volta a `recebido` quando loja e nuvem trocam cópias (na mesma estação a etapa só anda); o pedido cujos itens foram
  todos retirados (um de cada lado) passa a `cancelado` depois do sincronismo; depois de uma alteração, o
  `tempo_preparo_min` é o do maior item que ficou; e o "Visto" de uma alteração antiga não cobre mais a alteração ou o
  cancelamento novos da outra ponta. O formato do retrato não muda.
- **O recado do cliente à cozinha** (desde 25/12/2026): "sem cebola", pedido pelo chat do iFood ou da 99 com o pedido já em
  produção, entra no FIM da `observacao` do item, depois do que já estava lá e separado por "; " — `bem passado; CLIENTE PEDIU
  20:41: sem cebola` (a hora é a da loja). Quando o cliente não diz de qual item fala, a nota vai em todos os itens do pedido, com
  `(pedido todo)` depois da hora. Pode haver mais de uma. O `alterado` vem `true`, nenhum item entra nem sai, e a `versao` do retrato
  muda. O formato do retrato não muda.
- **Primeiro item de cozinha numa venda que só tinha bebida** (desde 29/11/2026): o pedido que nasce pela alteração traz a
  `origem` e a senha da venda (a retirada vem `balcao`, não mais `delivery`).
- **Retirada ↔ entrega depois do pedido feito** (desde 01/12/2026, C9 do atendente): o pedido de canal que troca de tipo
  troca também a `origem` dos pedidos ainda abertos da venda — `balcao` → `delivery` (virou entrega) ou `delivery` →
  `balcao` (virou retirada) —, com `alterado: true` até o "Visto". O mesmo `id` e o mesmo `numero`: só a `origem` muda (o
  pedido `entregue` ou `cancelado` fica como estava). Quem agrupa por `origem` deve ler a de agora. O formato do retrato não muda.
- **Pedido alterado no meio do toque** (desde 02/12/2026, auditoria do KDS, rodada 6): o item que a alteração põe no MESMO
  pedido da cozinha depois de a tela ler (mesma etapa, mesma estação) não fica `pronto` junto com o resto — o toque é recusado
  e o pedido fica na etapa até a cozinha confirmar de novo (no KDS e no despacho; a ficha impressa sai com todos os itens).
  O item tirado no PDV sai da venda e do pedido da cozinha na mesma gravação (antes uma queda no meio deixava o item vivo na
  cozinha). O pedido novo que a alteração abre noutra estação traz a `origem` do tipo de agora (a do pedido ainda em
  andamento), não a de um pedido cancelado antes da troca entre retirada e entrega. O formato do retrato não muda.
- **Cada KDS recebe só o canal dele** (desde 21/12/2026, pedido do dono): o canal escolhido na tela do KDS (balcão ou
  entrega) passa a decidir para onde o pedido vai. Em estações, a venda de balcão (também mesa, comanda, totem e a
  retirada — `origem` diferente de `delivery`) só abre pedidos nos KDS do balcão (ou nos de "Tudo"), e a entrega
  (`origem` `delivery`) só nos do delivery; o item sem KDS do canal sai em papel (não vem aqui). Um canal pode estar em
  estações e o outro no modo comum (um pedido por venda). Antes, o produto marcado nas duas fritadeiras abria um pedido em
  cada uma, e o da fritadeira do outro canal ficava `recebido` para sempre. **Na troca retirada ↔ entrega**, além da
  `origem`, o pedido aberto que está num KDS do outro canal passa ao KDS equivalente do canal novo — o mesmo `id`, na etapa
  em que estava. Quando o canal novo junta dois pedidos num, o que sobra vira `cancelado` (os itens dele seguem no outro);
  quando divide, nasce um pedido novo com o mesmo `numero`; o item que passou a outro pedido aparece `removido: true` no de
  antes, e o que o canal novo não tem em KDS sai do retrato (vai ao papel). Quem soma os pedidos de uma venda agrupa pelo
  `numero` e não conta o `cancelado` como cancelamento de comida. O formato do retrato não muda.
- **Por onde o pedido passou** (desde 23/12/2026; pedido do dono: a câmera filma **uma** bancada, e quem confere por ela
  precisa saber quais pedidos foram feitos ali). Três campos novos; nada do que já existia mudou:
  - `kds`: os KDS de produção e de despacho da loja (os da rede, sem loja, também), com o nome que a loja deu. O desligado
    vem com `ativo: false`, porque um pedido da janela pode ter passado por ele. A tela só de avisos e a só de senhas não vêm.
    De cada um: `canal`, os pedidos que ele recebe (`delivery` = os de `origem` "delivery"; `balcao` = todos os outros, com a
    retirada; `null` = os dois), e `vai_para`, o KDS para onde o pedido segue quando fica pronto ali (`null` = termina ali; o
    KDS desligado no meio do caminho já vem pulado).
  - `pedidos[].kds_id`: o KDS em que o pedido está agora (ou em que terminou). `null` = o pedido **não foi mandado a um KDS
    só**: no canal que não separa a cozinha em estações, ele aparece em todos os KDS daquele canal, e o primeiro que tocar em
    "Pronto" o termina. O Regem não grava qual foi. (Uma loja pode ter o balcão em estações e o delivery não: os pedidos da
    entrega vêm todos com `null`.)
  - `pedidos[].passagens`: os KDS que já ficaram para trás, na ordem, cada um com a hora do **"Pronto" daquele KDS**
    (`pronto_em`). É a hora de quem montou: o `pronto_em` do pedido só chega no último KDS do caminho (com Montagem →
    Despacho, é a do despacho, minutos depois). **O último KDS não aparece aqui** — a hora dele é o `pronto_em` do pedido.
    Então, para saber quando o KDS X terminou o pedido, nesta ordem: a passagem com `kds_id` = X; o `pronto_em` do pedido, se o
    `kds_id` dele for X; e, com o `kds_id` nulo, o `pronto_em` do pedido se X atende o canal dele e termina ali (`vai_para`
    nulo) — aí é a melhor hora que existe, sem a certeza de que foi naquele KDS. O KDS que manda para outro sempre deixa
    passagem: o pedido sem ela não ficou pronto nele.
  - `passagens[].lado`: `par` ou `impar` quando a tela daquele KDS estava **dividida** em pares e ímpares no toque (a loja
    divide quando mais gente monta: cada metade é uma bancada). `null` = a tela estava inteira, quem tocou foi outra parte do
    sistema (ex.: "Finalizar todos"), ou o servidor da loja ainda não tem a versão que grava o lado (1.30.23). O pedido que
    termina no próprio KDS, sem seguir para outro, não tem passagem, e por isso também não tem lado.
  - `passagens[].forcado: true`: quem liberou foi o despacho, sem o "Pronto" do KDS. A hora não é a de quem montou.
- `origem`: `balcao`, `mesa`, `comanda`, `delivery` ou `totem`. `canal`: de onde veio o pedido de
  fora ("iFood", "Cardápio", "Totem"…), ou `null`. `consumo`: `local`, `viagem` ou `null`.
- `numero`: o número do pedido na fila da loja, no dia.
- `alterado`: o pedido mudou depois de entrar na fila (item acrescentado ou retirado; desde 25/12/2026, também o recado do
  cliente à cozinha). **Desde 04/11/2026 (pedido
  alterado, mig 362):** o item acrescentado entra no MESMO pedido enquanto ele está em produção (`recebido`/`preparo`);
  se o pedido de antes já ficou pronto, nasce outro pedido com o **mesmo `numero`** (antes nascia com outro número). O
  item retirado continua saindo com `removido: true` — inclusive enquanto a cozinha ainda não tocou em "Visto".
- `itens[].produto_id`, `ficha_id` e `variacao`: como ficaram **na venda**. A `variacao.id` muda
  quando o produto é salvo de novo — case pelo `codigo` (ou nome). Item que foi retirado da venda
  sai com `removido: true` e sem produto; item de canal que não casou com produto do catálogo sai
  só com a `descricao`.
- `itens[].descricao` é o texto que a cozinha lê. Desde 29/12/2026, o pedido do cardápio do Regem traz as escolhas em
  `adicionais_texto`, como os outros canais. Antes elas vinham entre parênteses no fim da `descricao`, com
  `adicionais_texto` `null` — e é assim que segue vindo da loja com servidor próprio até ela receber a 1.30.25, e nos
  pedidos antigos. Leia os dois.
- `itens[].adicionais`: as escolhas do item, com o mesmo formato de `acrescenta` e `retira` do
  catálogo (§4) e o mesmo `opcao_id` (fixo). `vezes` = quantas vezes a escolha foi feita naquele
  item; `quantidade_estoque` é de **uma** vez. `opcao_id: null` = opção criada só naquele produto.
- `itens[].observacao`: o que foi escrito para a cozinha, como veio. Desde 25/12/2026, o que o cliente pediu depois vem no fim dela,
  em notas que começam com `CLIENTE PEDIU HH:MM` (ver "O recado do cliente à cozinha", acima).
- **Atraso:** na loja que tem servidor próprio, a fila chega à nuvem pelo sincronismo — até um
  minuto depois. Na loja que roda só na nuvem, é na hora.
- **Não sai:** quem é o cliente (nome, telefone, CPF), a mesa, a senha de retirada, o motivo do
  cancelamento e qualquer valor.

## 7. O que NÃO sai, e por quê

| Não sai | Onde fica |
|---|---|
| Preço de venda, preço do adicional, preço promocional | no Regem |
| Custo do produto, do insumo e do ingrediente; margem; CMV e meta de CMV | no Regem |
| Cliente (nome, telefone, CPF), mesa, senha de retirada, motivo do cancelamento | no Regem |
| Venda, caixa, estoque (saldo), equipe, ponto | no Regem |

O teste `integracao-farol.http.spec.ts` monta um cadastro e uma venda cheios de preço, custo e dado
do cliente e varre as três respostas atrás de qualquer campo com nome de dinheiro ou de cliente e
de qualquer um daqueles valores. A leitura da fila nem toca a tabela da venda onde eles estão.

**O preço do iFood (migration 374, 06/11/2026)** só sai no catálogo para quem tem também a permissão
`catalogo.ifood.ler` (o Orzuni, `docs/integracao-orzuni.md`). O token do Farol não a tem e não pode tê-la: para ele, o
catálogo segue IGUAL, sem o nome dos campos e com a mesma versão (o teste `integracao-orzuni.http.spec.ts` confere).

**A disponibilidade (migration 429, 15/11/2026)** idem: `disponivel` e `indisponivel_por` no produto e no adicional, e
o aviso `disponibilidade.alterada`, só para quem tem `catalogo.disponibilidade.ler` (o RegeMBoard,
`docs/integracao-regemboard.md`). Para o Farol nada muda: nem os campos, nem a versão, nem os avisos (o teste
`integracao-retrato-aviso.http.spec.ts` confere).

O token do Farol **não liga a cópia das vendas** que serve ao Liame e ao RegemCast (o carimbador):
a empresa que só tem o Farol conectado não ganha carga de vendas, fila nem reconciliação.

## 8. O que vem depois

- **O aviso do Farol para a cozinha** (o KDS por produto com baixa automática, e os alertas) vai
  pela **rede da loja** — decisão do dono em 10/10/2026 — e tem plano próprio, apresentado antes.

## 9. Avisos: o Regem avisa quando o catálogo ou as fichas mudam (mig 316)

Pedido do dono em 11/10/2026: a mudança chega sozinha, em vez de o Farol ficar buscando. O aviso é
**só gatilho** — não leva dado nenhum: quem recebe lê as duas rotas com `?versao=`. Perdido,
repetido ou a mais, não muda nada (a leitura diária cobre).

**Registrar** — `PUT /integracao/webhook`, com o token da loja (qualquer escopo):

```json
{ "url": "https://api.monitorfarol.com.br/v1/regem/avisos/<id da conexão>", "segredo": "whsec_<base64 de 24 a 64 bytes>" }
```

- A `url` tem de ficar dentro do endereço do Farol registrado no Regem, com **um trecho só** depois
  dele (letras, números, `-` e `_`). Fora disso: `422 endereco-nao-permitido`.
- Registrar de novo com o mesmo endereço e o mesmo segredo é o normal do dia a dia (religa o que
  estiver pausado e não vira auditoria). `GET` devolve a situação (nunca o segredo); `DELETE` para.
- Token revogado: o Regem apaga o registro e não avisa mais.

**O aviso** — `POST` na `url`, assinado no padrão Standard Webhooks (`webhook-id`,
`webhook-timestamp`, `webhook-signature`: `v1,` + HMAC-SHA256 em base64 de `id.timestamp.corpo`),
com `user-agent: Regem-Integracao/1`:

```json
{ "tipo": "catalogo.alterado", "loja_id": "<a loja do token>" }
```

| `tipo` | escopo que libera | quando |
|---|---|---|
| `catalogo.alterado` | `catalogo.ler` | mudou algo que `GET /integracao/catalogo` devolve |
| `fichas.alterado` | `fichas.ler` | mudou algo que `GET /integracao/fichas` devolve |

- **Um aviso por loja por minuto, no máximo**, e ele vale por tudo o que mudou até ali: dez
  salvamentos seguidos são um aviso. Como ingrediente e insumo mudam as duas leituras, o `tipo` é o
  da mudança mais recente — **leia as duas rotas a cada aviso**, qualquer que seja o tipo.
- **Quanto demora:** de 15 a 45 segundos depois do salvamento (o job roda a cada 15 s e espera 15 s
  de segurança antes de avisar); com um aviso mandado há menos de um minuto, sai quando o minuto
  fechar.
- **A loja:** produto ou ficha da rede (sem loja) avisa todas as lojas conectadas da empresa; de uma
  loja, só a dela; empresa de uma loja só, sempre. Categoria, opção reutilizável, insumo e conversão
  de unidade valem para todas.
- **O que não avisa:** o que nenhuma das duas rotas devolve — preço, custo, pausa por estoque e
  custo médio. Pode chegar aviso sem que a versão mude (a resposta é `atualizado: false`); o
  contrário não acontece.
- **"Publicar nas integrações"** (Cadastros › Cardápio, desde 06/11/2026): o clique da gestão pede às integrações
  conectadas que leiam de novo — chega um `catalogo.alterado` ou `fichas.alterado` da loja em uso (ou de todas, se a
  pessoa está em "todas as lojas"), com as mesmas regras acima (no máximo um por minuto), **mesmo sem nada mudado**. É o
  caso do `atualizado: false`: nada a fazer além de ler.
- **O que vem do servidor da loja** (cadastro feito lá, que sobe pelo sincronismo) avisa igual.
- **Resposta esperada:** `2xx` = entregue. `404`/`410` por mais de uma hora = a conexão não existe
  mais: o Regem pausa o aviso até um registro novo. Qualquer outra coisa: tenta de novo em 1, 2, 5,
  15, 30 minutos e daí de hora em hora; três dias falhando, pausa.
- A fila de produção (`/integracao/producao`) **não** tem aviso: continue lendo.

## 10. Farol → Regem: os alertas na tela da cozinha (onda 3 da auditoria do KDS, mig 412)

No sentido contrário, o Regem é um **transporte** dos alertas do Farol (contrato do lado do Farol:
`docs/transporte-dos-alertas.md` e `contratos/transporte-dos-alertas.json`, Farol #244). O Regem **busca**; o Farol não
empurra.

- **Quem busca:** a nuvem do Regem (`backend/src/modules/kds/farol-alertas.service.ts`), a cada 10 s,
  `POST {FAROL_ALERTAS_URL}/v1/envios/reivindicar` com `Authorization: Bearer {FAROL_ALERTAS_TOKEN}` e
  `{ "limite": 20, "tipos": ["kds"] }`. Desligado enquanto faltar uma das duas variáveis (Dokploy, serviço `regem-api`).
  O token `fart_…` é emitido no Farol (`npm run provisionar -- transporte regem kds`) e não passa pelo chat.
- **Para qual loja:** `alerta.loja.regem_loja_id`. Só entra se a loja está **viva e ligada ao Farol** — a mesma régua da
  porta (§1: um acesso do cliente `farol` para a loja ou para a empresa dela, não revogado, não vencido, a ligação não
  revogada, a loja e a empresa vivas). Senão o resultado volta `{ "entregue": false, "erro": "esta loja do Regem não
  existe mais ou não está ligada ao Farol" }`.
- **O aviso na cozinha:** o título do Farol com o lugar (`onde`) entre parênteses e o detalhe; a cor pela severidade
  (emergência e crítico = urgente; atenção = alta; informação = info); fica até o "Ciente" a emergência e o que o Farol
  marcou como prioridade urgente, os outros correm 2 min na faixa. Em quais telas aparece decide cada KDS (o aviso
  "Farol" na aba Avisos) — também no KDS aberto pelo token do aparelho (a TV box da cozinha): desde a auditoria do KDS de
  03/12/2026 (KDS-R1-49) ele segue os tipos da estação dele; antes usava o padrão e mostrava o aviso do Farol mesmo com
  "Farol" desligado na estação.
- **Guardado:** cada envio vira uma linha de `alerta_kds` com o id tirado do id do envio (`uuidDeChave('farol-envio:',
  id)`): o reenvio do Farol (resultado perdido, 2 min) não aparece duas vezes. A loja com servidor recebe pela
  sincronização e o servidor da loja mostra o aviso quando a linha desce.
- **O resultado:** `POST /v1/envios/:id/resultado` logo depois de guardar — `{ "entregue": true }` só com a linha guardada.
  O envio que o Regem não conseguiu guardar volta `{ "entregue": false }` e **não aparece na tela**: aparece uma vez, na
  entrega (o reenvio) que guardar (auditoria do KDS, KDS-R1-31 — antes ia à tela das duas vezes).
  Credencial recusada (401/403) — na busca **ou ao devolver o resultado** —: o Regem espera 5 min antes de tentar de novo
  (e não manda os resultados que faltavam do lote: o Farol reenvia); outra falha, 30 s (KDS-R1-26).

## 11. Regem → Farol: o recorte do balcão e as câmeras (fase OL3 da "câmera e foto", mig 667)

O caso do caixa (`CAIXA_CONFERIDO=1`) já sabe a hora. O Regem pede ao Farol **a área daquele caixa naquela hora**; o
programa da loja corta a área, apaga a cabeça de todos ali mesmo e manda só isso. O vídeo não sai da loja, e a imagem
inteira da câmera nunca chega ao Regem. O contrato é um arquivo só, guardado nos dois repositórios, byte a byte:
`contratos/recorte-do-caixa.json` (Farol) e `backend/src/modules/camera-e-foto/recorte-do-caixa.farol.json` (Regem). Mudou
um lado, muda o outro no mesmo dia.

- **Quem pede:** a nuvem do Regem (`farol-recorte.cliente.ts`), em `{FAROL_ALERTAS_URL}` (a mesma dos alertas), com
  `Authorization: Bearer {FAROL_RECORTE_TOKEN}`. O token é outro, só para isto: no Farol,
  `npm run provisionar -- transporte regem-recorte recorte`. Sem uma das duas variáveis, nada é pedido, e a tela diz que
  a loja não está ligada.
- **Para qual loja:** a mesma régua da porta (§1): um acesso do cliente `farol` para a loja ou para a empresa dela, vivo.

| O quê | Rota do Farol |
|---|---|
| pedir | `POST /v1/integracao/recortes` `{ loja_regem_id, caixa, hora }`, com `Idempotency-Key` |
| saber se já veio, e a imagem | `GET /v1/integracao/recortes/{id}?loja_regem_id=` |
| apagar a cópia de lá | `DELETE /v1/integracao/recortes/{id}?loja_regem_id=` |
| como está cada câmera | `GET /v1/integracao/cameras?loja_regem_id=` |

- **Antes de pedir**, o Regem confere, nesta ordem: a conferência ligada, a equipe ciente de um aviso que fala da câmera, o
  relatório de impacto, a placa na área do caixa, a chave que cifra a imagem e a ligação com o Farol. Falta uma, e nada sai.
- **Uma linha do caso, um recorte:** a chave é `regem:<id do recorte>:<tentativa>`. A tentativa só anda quando o Farol já
  tinha respondido; o pedido que talvez não tenha chegado repete a mesma.
- **O que volta é conferido** (`recorte-do-caixa.ts`): é o pedido certo, a hora pedida, a imagem pelos bytes, no máximo
  1.500.000 bytes e 960 de lado, e a marca SHA-256. Fora disso, não é guardada.
- **Guardado e apagado:** o Regem cifra a imagem no banco da nuvem e manda o Farol apagar a cópia dele logo depois; sem a
  confirmação, a rotina repete de 2 em 2 minutos (lá, ela morre sozinha em 24 horas). Aqui, sai 30 dias depois do turno (15
  ou 60, no ajuste); a do caso aberto, quando ele fechar, e no máximo em 90 dias.
- **Quem vê:** só o presidente. As câmeras (com ou sem imagem, o relógio do gravador e a placa) também o gerente, da loja
  dele, sem nada do que é do caixa.
- **O relógio do gravador** (`relogio.adiantado_s`): nulo é "ninguém mediu". Nunca vira zero.
- **O Farol de antes** responde 404 `rota_nao_encontrada`: a tela diz que o Farol desta loja ainda não manda o recorte, e o
  caso segue só com a hora.
