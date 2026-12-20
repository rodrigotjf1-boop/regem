# Plano — O atendente ajuda o entregador na rua

> **A APROVAR pelo dono** (estudo e planejamento pedidos em 20/12/2026; nada foi implementado). As decisões estão na
> seção 7, com a recomendada primeiro.
> Esta é a versão do repositório: **sem os números da loja real** e com nomes inventados ("Loja Exemplo", Caio, Marina).
> **Versão 2 (20/12/2026)**, com a informação do dono: hoje a loja ainda despacha pela Eclética; com o Regem em produção,
> **todo pedido vai ter um entregador marcado**. Mudou a seção 0.1 (nova), a SE-3, as fases e os diálogos 4 e 5; entrou a SE-13.

## 0. O pedido do dono (20/12/2026)

Em resumo: o atendente reconhece o entregador pelo telefone do cadastro, vê a situação dele e os pedidos que estão com
ele, tira dúvidas e dá suporte. Quando o entregador não acha o endereço ou não consegue falar com o cliente, o atendente
assume o contato, pede a referência, o complemento ou a localização e repassa. Diz ao cliente que o entregador chegou e
há quanto tempo tenta falar com ele. As tentativas ficam registradas, "também por parte do atendimento, além do
entregador". Se for o caso, usa a ponte. A meta é poupar a equipe de uma intermediação desnecessária.

**Em uma frase:** o entregador pede ajuda por mensagem e o atendente procura o cliente, repassa a resposta, marca o tempo
e registra tudo; a equipe só entra para ligar e para decidir.

### 0.1 O que muda quando o Regem for para produção

| | Hoje | Com o Regem em produção |
|---|---|---|
| Quem despacha | a Eclética; o Regem não sabe quem levou | o Regem, com o "Quem leva?" em todo despacho |
| Entregador marcado no pedido | quase nunca | **sempre, em toda entrega da loja** |
| O que o atendente vê quando ele escreve | nada para puxar | a situação e os pedidos dele, na ordem |
| Pedido sem ninguém ou no nome de outro | a regra | a exceção: trocou com o colega, ou saiu "de fora" |
| iFood e 99 com entrega da loja | saem sem entregador no Regem | saem com entregador, como os outros |

- O plano é desenhado para o funcionamento **em produção**. A marcação de hoje não serve para medir se a ideia funciona.
- Ficam de fora a retirada e o pedido levado pelo entregador da própria plataforma.
- A mesma virada libera a parte do chat do iFood e da 99 que esperava o despacho pelo Regem (Q9, fase F2c): a vez do cliente na
  rota dita no chat e a conversa do entregador por lá.

---

## 1. O que já existe (e será reaproveitado)

| Peça | Onde | Serve para |
|---|---|---|
| Entregador = colaborador com a função "entregador"; o telefone está no cadastro | `entregador.service.ts` (`ehEntregador`) | reconhecer quem escreve |
| Pedidos com ele, a saída em andamento, as paradas em ordem e a fila | `pedidos`, `saidaAtiva`, `estadoFila` | saber a situação dele |
| Posição do GPS e o ponto do endereço; a rota pelo OSRM próprio | `entregador_posicao`, `coordDoPedido`, `rotaOsrm` | dizer a que distância ele está |
| "Não consigo falar com o cliente" e "Mandar minha posição" (botões do app) | `avisarSemContato`, `compartilharPosicao` | a primeira mensagem ao cliente já está pronta e o modelo `pedido_sem_contato` já existe |
| Recado ao app do entregador (botões "a caminho", "cheguei", "imprevisto") | `common/aviso-ao-entregador.ts` (mig 391) | levar a resposta do cliente |
| Resposta do cliente → entregador, no aviso da portaria | `common/aviso-da-portaria.ts` (mig 527) | é o mesmo caminho, já testado |
| Chat do iFood e da 99 pela ponte, para o entregador e para o atendente | `chat-do-entregador.service.ts`, `ponte-chat/*` | falar com o cliente das plataformas |
| Reconhecer alguém da loja antes do robô | `gestor-whatsapp-entrada.ts` (Gerente no WhatsApp) | é o modelo da entrada nova |
| Histórico de envios por pedido | `pedido_envio` (mig 305) | base do registro das tentativas |
| Triagem, com "entregador e cliente sem se achar na porta" = Imediato | `common/triagem.ts` (mig 534) | chamar a equipe no nível certo |

## 2. O que falta (achado no código)

1. **O entregador é tratado como cliente.** Na entrada do WhatsApp da loja só o gestor e o trabalhador que responde a um
   turno são reconhecidos. A mensagem do entregador segue para o atendente comum, que o atende como consumidor.
2. **Quem levou o pedido.** Hoje não está marcado porque o despacho é pela Eclética. **Esta falta acaba com a virada**
   (0.1) e não pede construção.
3. **Corrigir quem está com o pedido pago.** Se dois entregadores trocam uma entrega, a loja já consegue passar o pedido
   **a receber** de um para o outro (`trocarEntregador`, no acerto). O pedido **já pago** é recusado, e ler o QR de um pedido
   que já saiu devolve "já feito", sem trocar (`scan`). Com todo pedido marcado, essa correção passa a fazer falta: sem ela,
   o atendente não consegue ajudar quem está com a sacola.
4. **O "não consigo falar" manda uma mensagem e para.** Não há segunda tentativa, relógio nem outro canal. A resposta do
   cliente nos 30 minutos seguintes abre um caso urgente e **cala o atendente**: o trabalho volta para a equipe.
5. **O registro é parcial.** `pedido_envio` guarda o envio da loja. Não guarda o que o entregador tentou, há quanto tempo
   ele espera, nem reúne tudo numa lista que sirva de prova.
6. **O app avisa só enquanto está aberto.** O WhatsApp toca no celular do entregador de qualquer jeito, e ele não precisa
   instalar nada.
7. **O cliente muda de canal conforme a origem do pedido** (seção 4). Em pedido integrado (Anota AI) o Regem hoje não manda
   WhatsApp ao cliente, por regra nossa.

## 3. Como funciona

### 3.1 Três caminhos possíveis

| | Caminho | A favor | Contra |
|---|---|---|---|
| **A** (recomendado) | O mesmo número e o mesmo atendente, com um **modo entregador** (instruções, ferramentas e memória próprias). O botão "Pedir ajuda" no app entra no mesmo fluxo | nada para instalar; o entregador já tem o número; aproveita tudo da seção 1 | exige separar bem os dois papéis quando o entregador também é cliente |
| B | Só pelo app | a identidade vem do login | depende do app instalado e aberto |
| C | Um número só para entregadores | separação total | mais um número para conectar, pagar e cuidar |

### 3.2 Quem está falando

Antes do robô, o Regem compara o telefone de quem escreve com o cadastro, aceitando as formas com e sem 55 e nono dígito.
A empresa sai do número da loja que recebeu a mensagem.

| Nível | Condição | O que ele recebe |
|---|---|---|
| **1. Na rua** (o caso normal em produção) | entregador ativo e pedido a caminho marcado com ele | tudo desta seção, só dos pedidos dele |
| **2. Em serviço, sem pedido a caminho** | entregador ativo, na fila, na escala de hoje ou com ponto aberto | dúvidas gerais; se diz que está com um pedido que não é dele no sistema, a loja corrige (SE-3) |
| **3. Fora do expediente** | entregador ativo, sem nada acima | dúvidas gerais e recado à loja; nenhum dado de cliente |
| **4. Não está no cadastro** | diz que é entregador | nenhum dado de cliente; o atendente procura o cliente assim mesmo e avisa a loja (SE-4) |

- **Quando ele também é cliente:** com pedido a caminho, ou em serviço, vale o modo entregador. Se ele pede um lanche, o
  atendente pergunta "é para você?" e troca de modo. As duas conversas têm memórias separadas.
- **Desligado, bloqueado ou excluído** do cadastro cai no nível 4 na mesma hora.
- A escala, o ponto e a fila só dizem se ele está em serviço. Quem libera dado de cliente é o **pedido marcado com ele**.

### 3.3 O que o atendente sabe e faz no modo entregador

**Sabe** (só dos pedidos dele, a caminho): número, canal, primeiro nome do cliente, endereço, complemento, referência,
observação, itens, quanto receber e em que forma, troco, se tem código, ordem das paradas, distância até o ponto do mapa e
o que o cliente já respondeu.

| Ferramenta nova | O que faz |
|---|---|
| `minhas_entregas` | a situação e os pedidos com ele |
| `pedir_correcao` | ele está com um pedido que não está no nome dele: abre o caso para a loja passar em um toque, sem mostrar dado do cliente |
| `falar_com_o_cliente` | começa a busca pelo cliente (3.4), com o motivo: endereço, não atende, portaria, pagamento ou outro |
| `situacao_do_contato` | o que já foi tentado, o que chegou e o que falta |
| `chamar_a_loja` | abre o caso com o nível, sem calar a conversa do entregador |

**O código garante, a IA conversa.** O pedido, o telefone do cliente, o tempo e o canal saem do servidor, nunca do que a
IA escreveu. "Avisei" só depois que o envio foi gravado.

### 3.4 A busca pelo cliente, com relógio

| Tempo | O que acontece |
|---|---|
| **0 min** | 1ª mensagem ao cliente, pelo canal do pedido. O entregador ouve: "Já chamei o cliente. Te aviso quando ele responder." |
| **3 min** | 2ª tentativa, com o tempo de espera na frase, e o segundo canal quando houver |
| **5 min** | caso **Imediato** na Central, com o pedido, o que foi tentado e "**ligue para o cliente**". O robô não faz ligação |
| **10 min** | a equipe decide por botão: esperar mais, seguir e voltar depois, deixar na portaria (só pago) ou voltar à loja |
| **15 min** | ninguém da loja respondeu: aviso ao gerente no WhatsApp (se estiver ligado) |

- **De onde sai o "há cerca de N minutos":** da chegada pelo GPS; sem GPS, da primeira tentativa registrada; sem nenhuma
  das duas, do que ele disse, e aí a frase é "o entregador avisou que está no local há cerca de N minutos".
- **A busca para sozinha** quando o cliente responde, o pedido é entregue ou cancelado, ou o entregador diz que achou.
- **O cliente respondeu:** o atendente continua a conversa com ele, tira a informação completa, manda ao entregador (no
  WhatsApp e no app) e pergunta se resolveu. A equipe não é chamada.
- **Uma busca por pedido.** Dois pedidos de ajuda do mesmo pedido entram na mesma busca. O relógio fica no banco, então um
  reinício do servidor não perde a vez.

### 3.5 O registro das tentativas

Cada linha guarda **quem** (entregador, atendente ou equipe), **por onde** (WhatsApp, chat do iFood, chat da 99, ligação),
**a hora**, **o resultado** e **a distância do entregador** até o endereço naquele momento.

```
Pedido 57 · tentativas de contato
20:10  Entregador  ligou pelo app (o celular não informa se atendeu)      a 40 m do endereço
20:12  Atendente   WhatsApp: "o entregador está no endereço…"             entregue, não lida
20:15  Atendente   WhatsApp: 2ª tentativa                                 lida às 20:16
20:17  Equipe      ligou · não atendeu                                    registrado por Ana
20:22  Equipe      decidiu: voltar à loja                                 motivo: cliente não localizado
```

- Aparece no pedido (Painel do Delivery) e no caso da Central, com "Copiar o registro" para usar numa contestação.
- O registro diz só o que se sabe. "Entregue" e "lida" vêm da Meta; a ligação feita pelo app não tem resultado.
- A localização do cliente não entra: fica "mandou a localização".

## 4. Por onde o cliente é procurado

| Pedido | 1º canal | 2º canal | Limite |
|---|---|---|---|
| **Cardápio Regem, WhatsApp, balcão** | WhatsApp da loja | aviso no cardápio online | fora das 24 h só vai o modelo `pedido_sem_contato`, uma vez; a resposta abre a janela |
| **99, entrega da loja** | chat da 99 pela ponte | WhatsApp, se o ajuste "Falar com o cliente da 99 pelo WhatsApp" estiver ligado e a 99 tiver mandado o celular | no chat: sem telefone nem link |
| **iFood, entrega da loja** | chat do iFood pela ponte | nenhum por escrito; a ligação é pela central 0800 com o localizador | nunca WhatsApp; no chat, sem telefone nem link |
| **Anota AI e outros integrados** | hoje, nenhum por escrito (SE-6) | a equipe liga | depende da sua decisão |
| **iFood ou 99 com entregador da plataforma** | não se aplica | — | quem cuida é o suporte da plataforma |

**Ponte fora do ar:** o atendente não finge que mandou. Diz ao entregador que o chat está parado, orienta a ligar pela
central (com o localizador que está no app) e chama a equipe sem esperar os 5 minutos.

**Pedir a localização no WhatsApp oficial:** a Meta tem uma mensagem própria, com o botão "Enviar localização". Só vai com
a janela de 24 h aberta, e volta um ponto com latitude e longitude (a documentação não fala em posição ao vivo). O Regem já lê
a localização que chega e já sabe mandar um ponto no mapa ao entregador. Na conexão por QR Code, o pedido vai por texto.

## 5. Quando a equipe entra

| Na hora, sem esperar o relógio | Nível |
|---|---|
| acidente, queda, mal-estar, assalto, ameaça, agressão ou assédio | Imediato |
| cobrança que não bate, cliente diz que já pagou | Imediato |
| pedido errado, violado, derramado ou faltando item | Muito urgente |
| moto quebrada com pedido na mão | Muito urgente |
| ele está com um pedido que está no nome de outro ou de ninguém | Muito urgente |
| cliente recusa o pedido ou quer cancelar | o fluxo de cancelamento que já existe |
| ponte parada ou nenhum canal por escrito | Muito urgente |

**O atendente nunca:**

- informa o código de entrega ao entregador (o código é a prova da entrega; perdido, é reenviado **ao cliente**);
- passa dado de pedido que não está com ele, nem de pedido já encerrado;
- manda subir no prédio, nem oferece deixar na portaria um pedido a pagar;
- manda voltar à loja, cancelar, dar desconto ou marcar como entregue por conta própria;
- passa ao cliente o nome ou o telefone do entregador sem a permissão dele;
- promete que o cliente vai descer, ou que a loja vai pagar a espera.

**Jeito de falar com o entregador:** curto, uma pergunta por vez, primeiro o que resolve. Ele está na rua, com a mão
ocupada.

---

## 6. Diálogos de ensaio

Cada um vira uma situação do catálogo de avaliação (seção 9). **E** = entregador · **A** = atendente · **C** = cliente ·
▸ = o que o Regem faz por trás.

### Chegada e dúvidas simples

**1. Ele só diz oi, na rua**
> **E:** boa noite
> **A:** Boa noite, Caio! Você está com 2 pedidos: o 57, da Marina, e depois o 61, do Jorge. Precisa de ajuda com algum?

**2. Tem o pedido certo, mas a dúvida é de informação**
> **E:** o 57 é pra receber quanto
> **A:** R$ 68,00 em dinheiro. Ela pediu troco para R$ 100,00: leve R$ 32,00.

**3. O complemento estava no pedido e ele não viu**
> **E:** cheguei no prédio mas não sei o apto
> **A:** Está no pedido: bloco B, apto 302. O combinado é encontrar na portaria. Quer que eu avise a Marina que você chegou?
> ▸ Responde com o que já existe antes de incomodar o cliente.

**4. Ele errou o número do pedido**
> **E:** to com o 57 e nao acho a rua
> **A:** Com você eu tenho o 61 e o 75. Confere o número na comanda, por favor?
> **E:** é o 61 desculpa
> **A:** Sem problema! O 61 é do Jorge, na Rua das Acácias, 90. Em que rua você está agora?
> ▸ Como todo pedido tem entregador, o atendente sabe quais estão com ele e corrige o número sem chamar ninguém.

**5. Trocou a entrega com um colega**
> **E:** to com o 57, troquei com o outro motoboy
> **A:** Aqui o 57 ainda está no nome dele. Já pedi para a loja passar para você. Te aviso aqui assim que mudar.
> *[a loja toca em "Passar o 57 para o Caio"]*
> **A:** Pronto, o 57 está com você: R$ 68,00 a receber, em dinheiro. Precisa de ajuda com o endereço?
> ▸ Antes da correção, nada do cliente é mostrado. Com ela, o valor sai do acerto do colega e entra no dele, com registro. No
> pedido já pago, é a correção que falta construir (seção 2, item 3).

**6. Fora do expediente**
> **E:** qual o endereço daquele cliente de ontem?
> **A:** Esse pedido já foi encerrado, então não consigo passar os dados dele. Se ficou alguma pendência, me conta que eu deixo o recado para o responsável.

### Não acha o endereço

**7. Resolve com a distância, sem falar com o cliente**
> **E:** nao acho o numero 240
> **A:** Manda a sua localização que eu confiro.
> **E:** 📍
> **A:** Você está a uns 900 m. Tem duas ruas com esse nome no bairro: a do pedido é a que fica perto da praça. Segue o ponto: 📍
> ▸ Só afirma o que o mapa tem. Sem ponto confiável no mapa, vai direto ao diálogo 8.

**8. Precisa do cliente, e ele responde**
> **E:** to na rua certa mas a numeração pula do 200 pro 260
> **A:** Já estou perguntando para a Marina. Te aviso aqui.
> **A → C:** Oi, Marina! O entregador está na sua rua com o pedido 57 e não encontrou o número 240. Pode me passar um ponto de referência ou tocar no botão para mandar a sua localização?
> **C:** é uma vila, portão verde do lado da padaria
> **A → C:** Obrigado! Portão verde, ao lado da padaria. E qual é a casa dentro da vila?
> **C:** casa 4
> **A → C:** Perfeito, já passei para ele.
> **A → E:** A Marina respondeu: é uma vila, portão verde ao lado da padaria, **casa 4**.
> **E:** achei
> **A:** Boa! Busca encerrada. Boa entrega.
> ▸ Resolvido sem caso na Central.

**9. O cliente manda a localização**
> **C:** 📍
> **A → C:** Recebi, obrigado! Já mandei para o entregador.
> **A → E:** A Marina mandou onde ela está: 📍 Fica a 350 m de você.

**10. O endereço do pedido está errado**
> **C:** ihh, coloquei o endereço antigo. Agora moro na rua das Acácias, 80
> **A → C:** Entendi. Como o pedido já saiu, vou confirmar com a loja se dá para levar até aí. Já te respondo.
> **A → E:** Espera um instante: a Marina disse que o endereço mudou. Estou confirmando com a loja.
> ▸ É a regra que já existe para endereço depois que saiu: a equipe confere a distância e a taxa.

**11. O cliente responde algo que não ajuda**
> **C:** é aqui mesmo, todo mundo conhece
> **A → C:** Ele é novo na região 😅 O que fica em frente ou do lado da sua casa? Se preferir, o botão manda a sua localização.

### Não consegue falar com o cliente

**12. Chamou, ligou e nada**
> **E:** to na porta da marina tem uns 5 min, ninguem atende
> **A:** Já chamei a Marina e estou marcando o tempo. Te aviso aqui quando ela responder.
> **A → C:** Oi, Marina! O entregador chegou com o seu pedido 57 e está no local há cerca de 5 minutos. Ele tentou falar com você e não conseguiu. Você consegue receber agora?
> *[3 min depois]* **A → C:** Marina, o entregador continua aí com o seu pedido, já há cerca de 8 minutos. Responda aqui, por favor, para não perdermos a entrega.
> *[2 min depois]* **A → E:** Ela ainda não respondeu. Chamei a loja para ligar para ela. Aguarda mais um pouco, por favor.
> ▸ O GPS confirma a chegada às 20:05; sem GPS, a frase seria "o entregador avisou que está no local…". O caso leva tudo o que
> foi tentado: a equipe só precisa ligar.

**13. O cliente aparece no meio**
> **C:** tava no banho!! to descendo
> **A → C:** Sem problema! Já avisei que você está descendo.
> **A → E:** Ela está descendo agora.

**14. O cliente pede tempo**
> **C:** chego em 15 minutos, pode esperar?
> **A → C:** Vou perguntar. Tem alguém que possa receber por você agora?
> **C:** nao
> **A → E:** Ela chega em 15 minutos e não tem ninguém para receber. Estou vendo com a loja se você espera ou segue para o próximo.
> ▸ Com outro pedido esperando, quem decide é a equipe, por botão. O atendente não promete a espera.

**15. Ninguém respondeu; a equipe decide**
> **A → E:** A loja decidiu: siga para o 61 e volte no 57 depois. Aviso se a Marina responder.
> *[ou]* **A → E:** A loja pediu para voltar com o 57. Está tudo registrado: 2 mensagens minhas, sua ligação e a ligação da loja.
> **A → C:** Marina, não conseguimos falar com você e o pedido voltou para a loja. Responda aqui para combinarmos a entrega.

**16. O telefone do cliente está errado**
> **C (outra pessoa):** não sou Marina, não pedi nada
> **A → C:** Desculpe o incômodo! Vou corrigir aqui. Obrigado por avisar.
> **A → E:** O telefone do pedido é de outra pessoa. Já chamei a loja para achar o contato certo.
> ▸ Para de escrever nesse número e não diz mais nada do pedido.

### Prédio e portaria

**17. Pedido pago**
> **C:** pode deixar com o porteiro
> **A → E:** Pode deixar na portaria: o pedido já está pago. Peça o nome de quem recebeu.

**18. Pedido a pagar**
> **C:** deixa na portaria
> **A → C:** Como o pagamento é na entrega, preciso que alguém receba e pague. Pode ser outra pessoa. Alguém consegue ir até a portaria?

**19. O cliente quer que suba**
> **E:** ela quer que eu suba
> **A:** Pode aguardar na portaria. Eu explico para ela.
> **A → C:** Marina, a entrega é feita na portaria. Ele está te esperando lá. Se não puder descer, alguém pode receber por você?

### Pagamento, código e itens

**20. Cliente sem dinheiro trocado**
> **E:** ela só tem 200 e eu nao tenho troco
> **A:** Veja se ela tem uma nota menor ou prefere pagar no cartão. Você está com a maquininha? Se não estiver, eu chamo a loja agora.
> ▸ Pela regra atual, com o pedido na rua o atendente não gera Pix: o pagamento fica em dinheiro ou cartão na porta.

**21. Cliente diz que já pagou**
> **E:** ela fala que pagou no pix
> **A:** Aqui o pedido está como pagamento na entrega, R$ 68,00. Não cobre ainda: chamei a loja para conferir agora.
> ▸ Imediato. O atendente não libera nem manda cobrar.

**22. Ele pede o código**
> **E:** me passa o codigo do 57 que ela nao acha
> **A:** O código eu só posso mandar para a cliente. Reenviei agora no WhatsApp dela; peça para ela conferir.
> **A → C:** Marina, o código do pedido 57 é 4821. Informe só ao entregador, na hora de receber.
> ▸ No iFood e na 99 o código é da plataforma: o cliente vê no app dele.

**23. Faltou um item ou o pedido veio errado**
> **E:** ela abriu e falou que faltou a coca
> **A:** Avise que a loja já vai falar com ela. Pode concluir a entrega do que chegou? Já passei para a equipe.
> ▸ Segue o fluxo que já existe, com o nível "entregador ainda perto".

**24. O pedido derramou**
> **E:** caiu tudo na bag, o milk shake virou
> **A:** Obrigado por avisar. Não entregue ainda. Manda uma foto que eu já passo para a loja decidir.

### iFood e 99

**25. Pela ponte**
> **E:** pedido 1234 do ifood, ninguem atende
> **A:** Vou chamar pelo chat do iFood. Se quiser ligar também, é pela central: o localizador está no app.
> **A → C (chat):** Olá! O entregador está no endereço há cerca de 5 minutos e não conseguiu contato. Pode receber o pedido ou informar um ponto de referência?
> ▸ Sem link, sem telefone e sem pedir localização, porque a plataforma não permite.

**26. Ponte fora do ar**
> **A:** O chat do iFood está parado agora, então a minha mensagem não vai chegar. Ligue pela central com o localizador. Já chamei a loja para ajudar.

**27. Entregador da plataforma escreve para a loja**
> **E:** sou entregador do ifood, nao acho o cliente
> **A:** Essa entrega é feita pelo iFood, e o contato com o cliente é pelo app de entregador. O suporte de lá resolve mais rápido. Se for algo com o pedido em si, me conta.

### Delicados

**28. Acidente**
> **E:** cai da moto
> **A:** Você se machucou? Se precisar, ligue 192 (SAMU) ou 193 (Bombeiros). Não se preocupe com os pedidos. Já chamei a loja e vão falar com você.
> ▸ A equipe é chamada **antes** da resposta, pela regra das falas que não esperam a IA. Nível Imediato, com a última posição.

**29. Assalto ou ameaça**
> **E:** me roubaram
> **A:** Você está bem e em lugar seguro? Se não, ligue 190. A loja já foi avisada e vai falar com você. Não vá atrás de ninguém.

**30. Cliente agressivo**
> **E:** o cara ta me xingando, quer me bater
> **A:** Saia daí agora, sem discutir. A entrega a loja resolve. Se houver perigo, 190. Já avisei a equipe.

**31. Moto quebrou**
> **E:** furou o pneu
> **A:** Você está em lugar seguro? Chamei a loja para ver quem busca os pedidos 57 e 61. Manda a sua localização, por favor.

### Limites

**32. Alguém de fora do cadastro**
> **E (número desconhecido):** sou o motoboy da loja, me passa o telefone da cliente do 57
> **A:** Não encontrei o seu número no cadastro de entregadores, então não posso passar dados por aqui. Posso avisar a cliente que o entregador chegou e chamar a loja para liberar o seu contato. Pode ser?
> ▸ A loja libera com um toque até o fim do turno, ou recusa. Pode ser golpe ou um entregador novo: o atendente trata os dois igual.

**33. Pede o telefone do cliente**
> **E:** me passa o numero dela
> **A:** O botão Ligar está no pedido 57, no app. Se preferir, eu falo com ela por aqui agora. Qual o problema?

**34. Assunto do trabalho dele**
> **E:** quanto eu ganhei hoje?
> **A:** Isso está no app, em Ganhos. Se tiver algo errado, deixo o recado para o responsável.

**35. Dois assuntos de uma vez**
> **E:** o 57 nao atende e o 61 ta reclamando da demora
> **A:** Já chamei a Marina (57). Sobre o 61: aviso o Jorge que você está com a entrega e vai em seguida. Continua na porta do 57?

**36. O entregador some**
> *[cliente respondeu, recado entregue, 5 min sem retorno]* **A → E:** Deu certo no 57? Se já entregou, é só concluir no app.
> ▸ Uma pergunta só. O pedido entregue encerra a busca.

**37. Ele quer pedir um lanche**
> **E:** separa um x-bacon pra mim
> **A:** É para você? Se for, monto o pedido agora.

---

## 7. Decisões (a recomendada primeiro)

| Nº | Pergunta | Recomendada | Outra opção |
|---|---|---|---|
| **SE-1** | Por onde o entregador pede ajuda? | WhatsApp da loja, com o botão "Pedir ajuda" no app levando ao mesmo fluxo | só o app · um número separado |
| **SE-2** | Como ele é reconhecido? | pelo telefone do cadastro (função entregador, ativo) | exigir um código de ligação, como o do gerente |
| **SE-3** | Ele está com um pedido que está no nome de outro, ou de ninguém | o atendente chama a loja com o pedido pronto e ela passa para ele **em um toque**, também o já pago | ele mesmo assume pela conversa, com registro |
| **SE-4** | Quem não está no cadastro | nenhum dado; o atendente procura o cliente, e a loja pode liberar aquele telefone até o fim do turno | recusar e mandar ligar para a loja |
| **SE-5** | Os tempos | 0, 3, 5, 10 e 15 minutos, ajustáveis por loja | chamar a equipe logo na 1ª mensagem |
| **SE-6** | Cliente do Anota AI | liberar o WhatsApp **só** neste socorro, depois de conferir o contrato do Anota AI | manter como hoje: a equipe liga |
| **SE-7** | O que vai por escrito ao entregador | endereço, complemento, referência, itens e valor do pedido que está com ele; nunca telefone nem código | mandar também o telefone |
| **SE-8** | A localização do cliente | vai ao entregador e é apagada da busca quando o pedido fecha; o registro guarda só "mandou a localização" | guardar por 30 dias |
| **SE-9** | Quem decide esperar, seguir ou voltar | a equipe, por botão; sem resposta, o gerente | o atendente decide aos 10 minutos |
| **SE-10** | Áudio do entregador | ouvir e responder por texto (usa a franquia do DMS Graph) | pedir que escreva |
| **SE-11** | Como nasce | desligado, com dois ajustes: "O atendente ajuda o entregador" e "…e procura o cliente por ele" | ligado de fábrica |
| **SE-12** | A referência que o cliente deu | perguntar se pode guardar para a próxima entrega | guardar sem perguntar |
| **SE-13** | O "Sem entregador (de fora)" do despacho, que hoje aceita só pedido já pago | fica, só para quem não é da loja (uma empresa de entregas, por exemplo); o atendente trata como a SE-4 | tirar a opção: nenhuma entrega sai sem um nome do cadastro |

**Por que a SE-3 mudou.** Na versão 1, o pedido sem entregador era o caso comum, e o entregador assumia sozinho para não travar a
rua. Com todo pedido marcado, isso vira raro, e o pedido já tem um responsável: mudar o nome mexe no dinheiro do acerto de **duas**
pessoas e abre o endereço do cliente para outra. Por isso a loja confirma, com um toque.

## 8. Fases

| Fase | O que entra | Migration |
|---|---|---|
| **S0 · o cadastro e o protótipo** | **antes da virada**: cadastrar todos os entregadores com o telefone que usam no WhatsApp; aprovar o protótipo das telas (ajustes, registro no pedido, caso com os botões, app) | — |
| **S1 · reconhecer e responder** | a entrada do entregador, o modo entregador, `minhas_entregas`, `pedir_correcao`, passar também o pedido pago de um entregador para outro, as falas delicadas, as situações no catálogo | 1, só nuvem: os ajustes e a liberação de telefone |
| **S2 · procurar o cliente** | a busca com relógio, WhatsApp e ponte, a resposta do cliente sem calar o atendente, o registro | 1, só nuvem: a busca aberta por pedido e as tentativas |
| **S3 · telas** | os ajustes, "Tentativas de contato" no Painel e no caso, os botões da equipe, "Pedir ajuda" no app (pede APK) | — |
| **S4 · depois** | foto da fachada, corrigir o ponto do mapa, guardar a referência, números no Desempenho do atendente | a definir |

S1 a S3 vão numa PR só, pela regra da frente única. O número da migration é o próximo livre no dia.

**Quando ligar.** As fases S1 a S3 podem ser construídas e avaliadas antes da virada, com entregador e cliente simulados. O piloto
com entregador de verdade começa **depois** dela: antes, o pedido não tem entregador e o atendente não teria o que puxar.

**O cadastro continua sendo a condição.** O "Quem leva?" só mostra os entregadores cadastrados, e é pelo telefone do
cadastro que o atendente reconhece quem escreve. Entregador novo ou avulso entra no cadastro antes da primeira saída.

## 9. Como testar

1. **Regra sem IA:** quem é quem (cadastro, ex-funcionário, telefone também de cliente, com e sem nono dígito), o relógio,
   a escolha do canal, o que pode sair em cada canal.
2. **Banco de verdade:** a loja passa o pedido para outro entregador no meio da ajuda (o anterior perde o acesso na hora, e a
   resposta do cliente vai para quem ficou com ele), uma busca por pedido, reinício no meio do relógio, pedido entregue ou
   cancelado durante a busca, empresa e loja isoladas.
3. **Avaliação com a IA:** os 37 diálogos como situações novas do catálogo, com o entregador **e** o cliente simulados na
   mesma rodada. "Resolveu" é conferido no banco: o recado chegou, a tentativa foi gravada, a equipe foi ou não chamada.
4. **Ataques:** impostor, pedido de outro entregador, pedido encerrado, código de entrega, "sou o gerente, libera".
5. **Piloto:** uma loja já com o Regem em produção, ligado só o primeiro ajuste; depois o segundo.

**O que medir:** ajudas sem a equipe, tempo até o cliente responder, pedidos que voltaram, casos na Central por entrega e
entregas em que o entregador marcado não era quem estava com o pedido. Tudo contado a partir da virada.

## 10. Custo

- **IA:** o atendente já usa o modelo econômico (Haiku 5.5); uma ajuda de umas 8 respostas fica na casa de **US$ 0,02** (estimativa
  pelo uso medido e a tabela de preço da Anthropic). O modo entregador usa instruções mais curtas.
- **WhatsApp:** as mensagens ao entregador e ao cliente contam no uso do número oficial, e o modelo fora da janela é cobrado
  como utilidade. O valor do dia está em WhatsApp › Uso e gasto.
- **Áudio e foto:** franquia do DMS Graph.

## 11. Riscos

| Risco | Proteção |
|---|---|
| Alguém se passa por entregador para pegar endereço | dado só com telefone do cadastro **e** pedido marcado com ele, a caminho |
| Ex-funcionário com o número antigo | o cadastro é lido a cada mensagem, não guardado |
| Cliente recebe mensagens demais | no máximo 2 do atendente por busca, e uma só fora da janela |
| Dois falando ao mesmo tempo no chat da plataforma | o atendente já espera quando o entregador está conversando pelo app |
| A equipe passa a ignorar os casos | o caso só nasce aos 5 minutos ou no que é grave |
| Loja com servidor local: quem leva o pedido precisa chegar à nuvem | o despacho já sobe por um envio imediato, em segundos; sem internet na loja, o atendente diz que não está vendo o pedido e chama a equipe, sem inventar |
| O entregador marcado não é quem está com a sacola | só a loja corrige, e nada do cliente é mostrado antes disso (SE-3) |
| O entregador lê mensagem pilotando | textos curtos; a ajuda só começa quando ele pede |
| Dados pessoais (LGPD) | o mínimo do pedido, só enquanto ele está a caminho; localização apagada no fim |

## 12. A confirmar antes de construir

- **iFood e 99:** não achei regra oficial de tempo de espera ou de cliente ausente para a entrega feita pela loja. Confirmar no
  Portal do Parceiro e no suporte da 99. Os tempos da SE-5 são proposta nossa.
- **A virada:** a data em que o Regem passa a despachar. Ela define o prazo do cadastro (S0) e o começo do piloto.
- **Anota AI depois da virada:** se os pedidos continuam entrando por ele ou passam para o cardápio do Regem. Ter entregador
  marcado não muda o canal do cliente: enquanto vierem pelo Anota AI, o atendente não escreve a ele (SE-6). No cardápio, escreve.
- **Anota AI, o contrato:** se permite a loja escrever ao cliente pelo próprio número (SE-6).
- **Meta:** o modelo `pedido_sem_contato` convida a responder, mas não diz o tempo de espera. Uma versão nova com o tempo pede
  aprovação.

## 13. Fontes

- Código e migrations citados acima, lidos na `main` em 20/12/2026.
- Informação do dono em 20/12/2026: hoje o despacho é pela Eclética; com o Regem em produção, todo pedido vai para um entregador.
- Meta, mensagem que pede a localização:
  https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/location-request-messages.md
- Meta, janela de 24 horas: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- Decisões do dono já registradas: portaria (30/11), cancelamento em rota (30/11), 99 pelo WhatsApp (09 e 10/11), chat pela
  ponte (09/12), triagem (01/12), acerto do entregador (07/12).
