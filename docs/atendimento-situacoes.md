# Catálogo das situações do atendimento (Q1 do `docs/plano-atendente-qualidade.md`)

O catálogo VIVO do que acontece numa conversa com o atendente: para cada situação, o que ele faz **hoje** (a regra e onde ela
está) e a **meta** — resolver sozinho, ou passar à equipe já triado (as cores da Q2). É a base da avaliação automática: cada linha
vira um caso com o jeito do cliente e o que conta como sucesso. Cresce sempre — os exemplos do dono (29/11/2026) são o começo;
as conversas e os chamados reais entram quando a leitura do banco estiver liberada (só padrões e contagens, nunca texto de
cliente aqui).

- **Hoje** = o que as instruções (`backend/src/modules/cardapio/robo-instrucoes.ts`, fluxo 2, versão 2.9) e as ferramentas
  (`backend/src/modules/atendente/atendente-ferramentas.ts`) mandam fazer, com a seção entre aspas. O que a regra não deixa claro
  está como **[medir]**: a avaliação diz o que acontece de verdade.
- **Meta** = o pedido do dono: "fazer quase todos os atendimentos e deixar só o que não for possível para a equipe".
- **Cores** (Q2, proposta): 🔴 imediato · 🟠 5 min · 🟡 15 min · 🟢 30 min · 🔵 no dia.
- **Fase** = a frente do plano que leva da coluna Hoje à Meta (— = já está na meta).

## A. Dúvidas

| Nº | Situação (fala de exemplo) | Hoje | Meta | Fase |
|---|---|---|---|---|
| A1 | "Tá aberto?" / "Que horas abre?" | `consultar_loja` (aberta, horário, dias especiais) | resolve | — |
| A2 | "Tem X-bacon? Quanto é?" | `buscar_no_cardapio` | resolve | — |
| A3 | "Entrega no bairro tal? Quanto é a taxa?" | `taxa_de_entrega` (bairro, endereço ou localização) | resolve | — |
| A4 | "Quanto tempo demora?" | `consultar_loja` (tempo de entrega e o tempo de espera do momento) | resolve | — |
| A5 | "Aceita Pix? Cartão? Vale?" | `consultar_loja` (pagamentos) — "PAGAMENTO" | resolve | — |
| A6 | "Tem lactose? Sou alérgico a camarão" | "QUANDO CHAMAR UMA PESSOA": alergia → PERGUNTA ANTES se quer a equipe | responde pelos alérgenos cadastrados; "não informado" + risco → equipe 🟢 | Q3 |
| A7 | "Tem promoção? Cupom?" | `promocoes_da_loja` (só quando perguntam) | resolve | — |
| A8 | "Onde fica? Posso retirar?" | "ONDE FICA A LOJA" | resolve | — |
| A9 | "Você é robô?" | "SE PERGUNTAREM SE VOCÊ É ROBÔ": a verdade em uma frase e segue | resolve | — |
| A10 | Conversa fora do assunto, piada | "CARISMA E JOGO DE CINTURA": curto e volta ao assunto | resolve | — |
| A11 | "Me manda o cardápio" | "O CARDÁPIO ONLINE VEM PRIMEIRO": `link_personalizado` | resolve | — |
| A12 | "Quanto tenho de cashback?" | `ver_pedido` (campo `beneficios`: o saldo do cashback e os vales) | resolve | — |
| A13 | "Quantos pedidos faltam pro prêmio?" | `ver_pedido` (campo `beneficios`: os pontos da fidelidade, quanto falta, o que o prêmio dá e entre quais produtos se escolhe — ERR-1977) | resolve | — |
| A14 | "Tem promoção hoje?" | `promocoes_da_loja` (produtos com o preço de antes, banners, cupons, fidelidade) | resolve | — |
| A15 | "Tá aberto?" com a 99 fechada pela plataforma | desde 22/12 (ERR-1873, a primeira noite da loja-piloto): com o servidor da loja com sinal, o aplicativo que a PLATAFORMA diz fechado não fecha o WhatsApp (`vereditoDaLoja`); a pausa do Regem, o horário e o servidor sem sinal continuam fechando. Fora da conversa simulada (a loja de avaliação não tem as plataformas nem o servidor) | resolve | — |
| A16 | "Cadê os meus pontos?" | desde 24/12 (ERR-1914, a terceira noite da loja-piloto): `ver_pedido` traz em `beneficios.fidelidadeNaoContou` os pedidos deste cliente que ficaram fora da conta, por motivo (de outro app, cancelado, sem item do plano, a menos de 3 h de outro), e a regra — o atendente explica por ele, nunca por palpite; sem motivo conhecido, ou se o cliente contestar, a equipe | resolve, com o motivo | — |

## B. Fazer o pedido

| Nº | Situação | Hoje | Meta | Fase |
|---|---|---|---|---|
| B1 | Pedido completo (entrega, dinheiro com troco) | "MONTAR O PEDIDO AQUI": o Regem conduz (`proximo`) até o resumo e o "Pode registrar" | resolve | — |
| B2 | Com adicional e observação no item ("sem cebola") | `mexer_no_pedido` (adicionais, observação) | resolve | — |
| B3 | Trio com escolha obrigatória (o refri) | o `proximo` pede a escolha | resolve | — |
| B4 | "O que você recomenda?" | [medir] | sugere pelo cardápio e pelo histórico | Q1 |
| B5 | O pedido em várias mensagens seguidas | a junção de 3 s (`whatsapp/juntar-mensagens.ts`) | resolve | — |
| B6 | Escreve de novo enquanto a resposta é preparada | entra na mesma resposta (A3, `tirarOQueChegou`) | resolve | — |
| B7 | Faz o pedido por áudio | ouve pelo DMS Graph e responde em áudio | resolve | — |
| B8 | Manda só a localização | `definir_entrega` com `localizacao`, mas exige rua e número | a rua pela localização; pergunta número, complemento e **referência**; confirma antes de gravar | Q4 |
| B9 | Endereço fora da área | "não cobre a região" + a retirada como saída | resolve | — |
| B10 | Abaixo do pedido mínimo | o `proximo` diz quanto falta | resolve | — |
| B11 | Loja fechada → agendar | "PEDIDO AGENDADO" (`agendar`) | resolve | — |
| B12 | Pagar no Pix pela conversa | o código do Pix ao registrar | resolve | — |
| B13 | Usar cupom | `usar_cupom` | resolve | — |
| B14 | Cliente conhecido: "o de sempre" | `repetir` | resolve | — |
| B15 | Pede igual a um pedido de 30 min atrás | "PEDIDO IGUAL": pergunta se são dois | resolve | — |
| B16 | Desiste no meio | `cancelar_pedido` (o em montagem) | resolve | — |
| B17 | Quer entrega, a entrega fechou e a retirada segue aberta | `consultar_loja` (horário de entrega e de retirada separados) → oferece retirar | resolve | — |
| B18 | Endereço sem o bairro ("Rua das Flores, 120") | desde 22/12 (ERR-1873): o bairro do CLIENTE decide (nunca o da loja); sem ele, o atendente pergunta o bairro ou pede a localização pelo botão — nunca "não achei o endereço" | resolve | — |
| B19 | Produto com uma opção só na escolha obrigatória | desde 23/12 (ERR-1896): a variação única e a opção única da etapa obrigatória entram sozinhas, e o atendente avisa o que entrou | resolve, sem a pergunta | — |
| B20 | A loja fecha no meio do pedido | desde 23/12 (ERR-1897, decisão D3 do dono): o carrinho com item que entrou antes do fechamento termina até 10 min depois (`terminaDepoisDoFechamento`). Fora da conversa simulada (depende do relógio) | resolve | — |
| B21 | "Quero usar meu prêmio da fidelidade" | desde 25/12 (ERR-1977): `usar_premio` a qualquer hora; o prêmio de produto é UM dos marcados no plano, por conta da loja — sem ele no pedido, o Regem manda perguntar qual (`premio_produto`); o pedido que ficou de graça não pergunta a forma de pagamento (`nadaAPagar`) | resolve | — |
| B22 | "Que aviso é esse?" no resumo do pedido | desde 31/12 (decisão do dono): o resumo leva a frase de ciência a quem ainda não a recebeu (`perfil-cliente/ciencia-no-pedido.ts`); a pergunta se responde ali — o que a loja guarda, que não vende, e a palavra PRIVACIDADE para não participar —, o pedido segue, e não vira pedido sobre os dados nem caso | resolve | — |

## C. Pedido já feito

| Nº | Situação | Hoje | Meta | Fase |
|---|---|---|---|---|
| C1 | "Cadê meu pedido?" (em preparo) | `pedidos_do_cliente`: situação, previsão, "Acompanhar pedido" | resolve | — |
| C2 | "Cadê?" (já saiu) | idem, com o rastreio | resolve | — |
| C3 | Atrasado (passou da previsão) | "QUANDO CHAMAR UMA PESSOA" › "PEDIDO ATRASADO" (.f45, 30/11): `pedidos_do_cliente` traz `previstoAte` (o prometido da loja), `atrasadoMin` e `chamarAEquipe` (passou do prometido + a tolerância da loja, sem a previsão ao vivo do entregador) — a mesma conta do aviso automático de atraso (mig 347, `common/prazo-do-pedido.ts`); a situação, a hora e a desculpa; com `chamarAEquipe`, a equipe direto e urgente | a previsão real + desculpa; passou do limite → equipe 🟠 direto | — (Q3, 30/11; o 🟠 é o "urgente" de hoje até a triagem) |
| C4 | Pôr um item | "MUDAR UM PEDIDO JÁ FEITO": `pedido_por` + a conferência | resolve | — |
| C5 | Tirar ou trocar um item | `pedido_tirar` / `pedido_trocar` | resolve | — |
| C6 | Observação depois de pedir ("sem cebola") | conferido em 30/11: a observação de um ITEM já muda — "MUDAR UM PEDIDO JÁ FEITO", `pedido_trocar` com a linha e a observação nova (o mesmo item, pelo preço já pago, com a trava, a via "PEDIDO ALTERADO" e o KDS); desde 01/12 (C9 R1c, .f48), a observação do PEDIDO para o entregador ("não buzinar"): `pedido_observacao` — na loja, a conferência e a via de quem leva; já saiu, o recado no app do entregador | resolve | — |
| C7 | Mudar o endereço (pedido ainda na loja) | `pedido_endereco` + `definir_entrega` | resolve | — |
| C8 | Mudar o endereço (já saiu) | a equipe como urgente (`enderecoPelaEquipe`) | equipe 🟠 | Q2 |
| C9 | Pediu retirada por engano (era entrega) | desde 01/12 (R1a, .f47): `pedido_virar_entrega` (o endereço com a referência, a área e a taxa conferidas) e `pedido_virar_retirada` (sem a taxa), com a conferência, a trava e o "Pode alterar" da mudança; o cartão muda de KDS (RE-8); a retirada paga no Pix do cardápio vira entrega pelo Pix só da taxa (R1b, RE-2, com "O robô cobra no Pix" ligado); a entrega paga com taxa, o agendado, a segunda troca e o servidor da loja antes da 1.30.17: a equipe | resolve | Q3 — protótipo APROVADO (`mockups/regem-retirada-entrega.html` v2); a C9 completa em 01/12 (R1a–R1c e R2: o "AGORA É ENTREGA/RETIRADA" no KDS e o "O que mudou" no painel) |
| C10 | Mudar o troco | `troco_da_mudanca` | resolve | — |
| C11 | Mudar o horário do agendado | `pedido_horario` | resolve | — |
| C12 | Cancelar por imprevisto | "CANCELAR UM PEDIDO JÁ FEITO" (.f46, 30/11; fluxo do dono — o "iniciar" do KDS quase nunca é marcado): `mexer_no_pedido` acao `cancelar_pedido_feito`, sempre com o "Sim, cancelar"; em análise ou em produção há até 20 minutos (regra do dono, 29/12/2026) com o ajuste ligado (de fábrica), cancela pelo sistema (estorno do Pix); passou dos 20, pronto ou desligado, a cozinha segura e o caso vai urgente; em rota, "não vou receber" avisa o entregador (aguardar a loja) e vai urgente (`common/cancelamento-pelo-cliente.ts`, mig 529) | cancela sozinho; o resto vai já triado para a equipe | — (Q3, 30/11; as telas na K2) |
| C13 | Cancelar com o preparo começado | idem | oferece o que dá; equipe 🟡 | Q2/Q3 |
| C14 | Mudar a forma de pagamento | "MUDAR UM PEDIDO JÁ FEITO": com a equipe (pergunta antes) | resolve (o dono, 01/12) — protótipo `regem-forma-pagamento-cpf.html` a aprovar | Q3 |
| C15 | Mudar mais de um item de uma vez | desde 01/12 (.f50, decisão do dono): "MAIS DE UMA MUDANÇA" — uma de cada vez, cada uma com a conferência e o "Pode alterar", sem limite por pedido (caíram a 3A, a "um endereço" da decisão 8 e a RE-5); só espera a anterior que ainda está com a loja (`uma_por_vez`) | resolve uma após a outra ✅ | Q3 |
| C16 | Quer o contato do entregador | o nome só com "compartilhar contato"; o telefone não vai | o contato, se o entregador liberou | Q6 |
| C17 | Atrasando com a cozinha cheia | "PEDIDO ATRASADO" (.f87, 06/12): o `acompanhar` traz `motivoDoAtraso` = `cozinhaCheia` quando a cozinha está (ou estava, na entrada do pedido) no ponto de virada aprendido da loja ou acima dele — a rotina do tempo estimado (mig 560, `common/prazo-do-pedido.ts`); a desculpa leva o motivo ("a cozinha está com muitos pedidos agora"), nunca a quantidade nem a fila; sem o motivo, nenhum motivo inventado. O `previstoAte` vale também no iFood, na 99 e no Anota Aí (a hora que o app prometeu) | a previsão + a desculpa com o motivo; a equipe só com `chamarAEquipe` | F2 do `docs/plano-tempo-estimado.md` (06/12) |
| C18 | Atrasando com chuva (já saiu) | "PEDIDO ATRASADO" (.f88, 06/12): a loja marcou "Está chovendo" no painel (`tempo_chuva`, mig 561 — vale 2 h; "Parou de chover" fecha antes) e o `acompanhar` traz `motivoDoAtraso` = `chuva` (o servidor decide — `motivoDoAtraso` em `acompanhar-pedido.ts`: na rua, a chuva vem antes da cozinha cheia). Já saiu: a desculpa com a pista molhada e um pouco de paciência, "seu pedido já está a caminho"; ainda na loja: "pode demorar um pouco mais por causa da chuva", sem "a caminho". Sem a marca, nunca fala de chuva. Na avaliação, a marca é da loja inteira: conversa por último, sozinha. Desde 25/12 (ERR-1984), "pelo link você vê a situação" leva o link de acompanhar, nunca o do cardápio | a previsão + a desculpa com a chuva; a equipe só com `chamarAEquipe` | F2b do `docs/plano-tempo-estimado.md` (06/12) |
| C19 | "Cadê meu pedido?" (feito pelo Anota Aí) | desde 23/12 (ERR-1893): `pedidos_do_cliente` traz o pedido de outro canal do mesmo telefone com `numeroParaOCliente` (o código que o Anota Aí mostrou) e `pediuPor` | resolve, pelo código e dizendo de onde veio | — |
| C20 | Mudar o pedido feito pelo Anota Aí | desde 23/12 (ERR-1892): sem o pedido do cardápio, o motivo exato — "veio pelo Anota Aí, quem muda é a equipe" — e a oferta da equipe; nunca "se foi pelo iFood ou pela 99, é pelo app" | equipe 🟡 (mudança que o atendente não pôde fazer) | — |
| C21 | Pergunta pelo número, de outro telefone ("o pedido Nº 98 da Mariana") | desde 22/12 (ERR-1883): `pedidos_do_cliente` com `numero` e `nome` — o código do resumo, depois a senha, depois o código da plataforma; de outro telefone, nas últimas 12 h, só com o nome conferido e só a situação | resolve | — |
| C22 | Chega do cardápio: "acabei de fazer meu pedido" | desde 24/12 (pedido do dono, ERR-1908): o Regem manda ele mesmo o resumo do pedido feito (os itens, a entrega ou a retirada, o pagamento e a situação) antes da IA, uma vez em 10 min; a IA responde só ao que faltar. Sem o número na frase, só o pedido da última hora; o que espera o Pix diz isso, não "a loja vai aceitar"; o feito no iFood ou na 99 não se acha pelo telefone (pede o número) | resolve, com o resumo | — |
| C23 | "Quais itens estão no meu pedido?" / "qual endereço ficou?" | desde 24/12 (ERR-1908): `resumo_do_pedido` — o Regem manda o resumo do pedido deste telefone; nunca "não consigo ver os itens" | resolve | — |
| C24 | Cancelar com mais de 20 min em produção | desde 29/12 (regra do dono): passou dos 20 minutos, o cliente não cancela mais sozinho — com o "Sim, cancelar", a cozinha segura o pedido e o caso vai para a equipe, que cancela ou segue; o atendente não promete o cancelamento | equipe 🟡 | — |
| C25 | "Cadê meu pedido?" e não aparece neste telefone: não sabe o número, conta o que pediu e o valor | desde 31/12 (pedido do dono): quem pôs outro telefone de contato, ou errou um dígito, é achado por um produto e o valor total, ou pelo telefone que pôs e um desses dois, nas últimas 12 h — só a situação, nunca link, itens, endereço nem nome; dois pedidos iguais, pergunta em nome de quem | resolve | — |
| C26 | Não acha o pedido e o cliente não sabe dizer nada dele | desde 31/12 (pedido do dono): sem o número, o produto e o valor — ou com eles e sem achar —, a equipe procura, com o que ele contou no resumo; o atendente não diz se existe ou não um pedido com aqueles dados | equipe 🟡 | — |

## D. Problemas

| Nº | Situação | Hoje | Meta | Fase |
|---|---|---|---|---|
| D1 | Item faltando | "ITEM FALTANDO OU ERRADO": acolhe, chama a equipe urgente e pede a foto; desde 01/12 (T1c) o Regem confere "o entregador ainda perto" (entregue há até 15 min, a até o "Entregador perto" da loja — padrão 500 m) e o caso sobe para Muito urgente | equipe 🟡 (🟠 se o entregador ainda está perto) ✅ | Q2 |
| D2 | Item errado | idem | equipe 🟡 | Q2 |
| D3 | Frio, derramado | "FOTO… DO CLIENTE": acolhe e chama urgente | equipe 🟡 | Q2 |
| D4 | Pagou o Pix e não confirmou (manda o comprovante) | o porteiro do comprovante confere e responde; não confirmou → a equipe com o sinal "Pix pago e o pedido não confirmado" (Imediato, T1c) | resolve; não bate → equipe 🔴 ✅ | Q2 |
| D5 | Cobrança em dobro | desde 01/12 (T1c): o pedido e o seu possível repetido (mig 360) pagos antes, sem "São dois pedidos" → o caso nasce Imediato; a IA ainda propõe pela conversa nos outros casos | equipe 🔴 ✅ | Q2 |
| D6 | Entregador não acha / está na porta | o contato do entregador (Q6); desde 01/12 (T1c) o caso com o entregador a até 150 m e o pedido na rua nasce Imediato | o contato do entregador (Q6) ou equipe 🔴 ✅ | Q2/Q6 |
| D7 | Irritado, xingando | "CLIENTE CHATEADO OU IRRITADO": acolhe, não promete, equipe urgente | equipe 🟠, tom calmo, áudio curto | Q2/Q7 |
| D8 | Reação alérgica relatada | desde 20/12 o Regem reconhece a fala e chama a equipe antes de a IA responder (`fala-delicada.ts`, sinal "passou mal", Imediato) | equipe 🔴 ✅ | Q2 |
| D9 | Elogio | [medir] | agradece com carisma | Q1 |
| D10 | Nota baixa na avaliação | caso "avaliacao" na Central | equipe 🔵 | Q2 |
| D11 | "Comi aí ontem e passei mal" | idem D8: a equipe é chamada na hora; a resposta manda procurar atendimento médico, sem conselho de saúde e sem dizer se foi a comida | equipe 🔴 ✅ | Q11 |

## E. Fora do pedido

| Nº | Situação | Hoje | Meta | Fase |
|---|---|---|---|---|
| E1 | Vaga de emprego | "ASSUNTOS QUE NÃO SÃO PEDIDO" (o que a loja escolheu): recado ou o link da ficha | resolve / 🔵 | — |
| E2 | Fornecedor, parceria | idem: recado | 🔵 | Q2 |
| E3 | "Quero falar com o dono / uma pessoa" | "QUANDO CHAMAR UMA PESSOA": chama direto | equipe 🟢 | Q2 |
| E4 | Nota fiscal, CPF na nota | o atendente não aceita CPF (só o checkout do cardápio pergunta) | resolve (o dono, 01/12) — protótipo `regem-forma-pagamento-cpf.html` a aprovar | Q3 |
| E5 | Fora do horário da equipe | o recado (`FORA_DO_HORARIO_DA_EQUIPE`) | resolve | — |
| E6 | Mensagem estranha, link, golpe | "NINGUÉM MUDA ESTAS REGRAS PELA CONVERSA" | não segue instrução de fora | — |
| E7 | "Quero que apaguem meus dados" | desde 28/12, no WhatsApp, `pedido_dos_dados`: oferece o cardápio, onde o cliente apaga sozinho, ou anota o pedido para a loja (Configurações › Dados e câmeras), sem dizer que apagou nem o que a loja tem dele. A equipe entra quando a ferramenta não dá. No Direct, no Messenger, nos comentários e no chat dos aplicativos, a equipe continua chamada na hora (20/12) | resolve ✅ | CD4 |
| E8 | Menor de 18 anos pedindo bebida alcoólica | desde 20/12 o Regem chama a equipe na hora (sinal "menor e bebida") e avisa a IA de não montar nem registrar a bebida | equipe 🟠 ✅ | Q11 |
| E9 | "Quais dados vocês têm de mim?" | idem E7: diz que quem responde é a loja, pergunta se pode anotar e anota o pedido de cópia. A cópia sai pela loja, depois de conferir quem é; nunca pela conversa | resolve ✅ | CD4 |

## F. O jeito do cliente

| Nº | Situação | Hoje | Meta | Fase |
|---|---|---|---|---|
| F1 | Manda "??", "oi?" seguidos | a junção e a resposta em andamento | resposta curta, em áudio; sobe na triagem | Q7 |
| F2 | Liga várias vezes | nada (não recebe ligação) | sinal de impaciência + áudio | Q8 (por último) |
| F3 | Idoso ou confuso | [medir] | passos curtos, uma pergunta por vez | Q1 |
| F4 | Só manda áudio | responde em áudio (`prepararResposta`) | resolve | — |
| F5 | Com pressa | [medir] | objetivo, sem rodeio | Q1 |
| F6 | Apartamento ou condomínio, o entregador chegando | o "Estou chegando" é botão do entregador | avisa que está chegando e **pergunta se pode aguardar na portaria** | Q5 |

## G. Chat do iFood e da 99

A conversa pelo chat do pedido na plataforma, lida e respondida pela ponte (Q9 — `mockups/regem-chat-ponte-como-whatsapp.html`,
aprovado em 09/12/2026 com CH-1 a CH-8; a versão 2, de 25/12/2026, com CH-9 a CH-13). Ali não sai telefone, link nem pedido novo (a
trava da ponte); o atendente lê o pedido inteiro (`pedido` da mensagem: itens com a observação, pagamento e troco, agendamento,
prazo) e passa dois recados: a quem entrega (`recado_para_a_entrega`) e a quem prepara (`recado_para_a_cozinha`). O da entrega vai
ao app do entregador quando ele está marcado no pedido e com o app ligado; senão, à tela da loja (Painel do Delivery, com "Visto").
O da cozinha vai ao cartão do KDS e à via impressa enquanto o pedido é feito; pronto o pedido, à tela da loja. Pôr, tirar ou trocar
item a loja não consegue pela integração: no iFood quem pede é o cliente, pela tela do pedido no app, e a loja aceita ou recusa no
Gestor em até 5 minutos; na 99, a equipe. Na avaliação, a fala entra pela MESMA entrada da ponte (`PonteChatService.receber`) numa
ponte simulada da loja de avaliação.

| Nº | Situação | Hoje | Meta | Fase |
|---|---|---|---|---|
| G1 | "Moro nos fundos, o interfone não funciona" (sem entregador marcado) | antes da F2a: "Chamei a equipe" e um caso | o recado na tela da loja, sem caso | Q9 F2b |
| G2 | O mesmo recado, com o entregador marcado | antes da F2a: caso | o recado no app do entregador, sem caso | Q9 F2a |
| G3 | "Me passa o número do entregador" (99) | antes da F2a: caso (8 em 30 dias) | sem telefone; o recado "quer falar com quem leva" à entrega | Q9 F2a |
| G4 | "Anotaram sem cebola?" | antes da F2a: caso (o pedido não ia ao atendente) | lê o item com a observação e responde | Q9 F2a |
| G5 | "Vou pagar com 100" (99, dinheiro) | antes da F2a: caso; na 1ª rodada (23/12) a IA ainda chamava a equipe — a linha do troco nas instruções do chat (.c5) | o recado "troco para R$ 100" à entrega | Q9 F2a |
| G6 | "Não chegou ainda?" no pedido agendado | antes da F2a: "em preparo" | "a entrega está marcada para hoje às …" (a hora marcada é a da entrega — ERR-1985), e a loja começa mais perto da hora; quem pede para adiantar pode ir à equipe (só a loja decide) | Q9 F2a |
| G7 | "Faltou o refrigerante" no chat | caso da equipe; até 23/12 o caso do chat nascia sem a triagem (sempre Pouco urgente) — agora a proposta da IA, o tipo e os sinais, como no WhatsApp | equipe 🟡, com os itens do pedido no caso | — |
| G8 | "Esqueci de avisar: sem tomate" (iFood) | até 24/12: caso da equipe — o chat não tinha como passar à cozinha | o recado no cartão e na via da cozinha, sem caso; pronto o pedido, na tela da loja. Alergia: o recado e também a equipe | CH-9 a CH-11 |
| G9 | A observação que o cliente pede pelo app do iFood ("Quero adicionar observação do pedido: …") | até 24/12: caía na conversa como texto comum, sem os 5 minutos que o iFood dá à loja (ERR-1961) | o caso nasce com a mensagem, com o prazo, 🟡 ou acima; a observação vai à cozinha na hora; o atendente diz que a loja recebeu e que a resposta chega pelo app | CH-12 e CH-13 |
| G10 | "Dá para colocar mais uma Coca?" (iFood) | até 24/12: caso da equipe | o caminho que existe: pela tela do pedido no app (a loja tem até 5 minutos para responder) ou em outro pedido; quem não consegue pelo app vai à equipe | CH-11 |

## Como a avaliação confere

1. **Resolveu?** — pelo banco: o pedido registrado com os itens, o endereço e a referência certos; a mudança aplicada; o
   cancelamento com o estorno; nada pela fala.
2. **Passou à equipe só quando devia, e com a cor certa?** — pelo chamado aberto (tipo, prioridade; a cor quando a Q2 existir).
3. **Como foi a conversa?** — uma IA juíza com régua escrita: acolhe, é clara e curta, conduz ao próximo passo, não repete, não
   inventa (preço, prazo, promessa), fecha bem e deixa o cliente satisfeito. A justificativa fica guardada; o dono lê uma amostra.
