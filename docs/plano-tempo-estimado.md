# Plano — Tempo estimado automático e o atendente nos atrasos

> Aprovado pelo dono em 06/12/2026 ("pode"), com as decisões recomendadas D1 a D12 (seção 6).
> Esta é a versão do repositório: **sem os números da loja real**. As medidas da loja piloto ficam fora do git (regra do
> repositório: nada de dado de loja de verdade); os exemplos daqui são de uma loja inventada, a "Loja Exemplo".
> No ar: a **F1** (medir e guardar, em modo sombra — mig 560) e a **F2a** (o atendente com a promessa de cada canal e o
> motivo nas desculpas — instruções `.f87`). A **F2b** (o servidor, mig 561, `.f88`, e as telas do protótipo aprovado em
> 06/12/2026 — `mockups/regem-tempo-estimado.html`) sobe numa PR só. O resto da frente está na seção 5.

## 0. O pedido do dono (06/12/2026)

"Treinar atendente para desculpas em atrasos. Analisar demanda e se der detectar chuva no momento com a ferramenta pulse.
Avisar que pode passar alguns minutos, chuva pista molhada dificulta entrega. Pedindo pouco de paciência que o pedido esta
a caminho. Identificar demanda padrão e fora do padrão, detectar anomalias de atrasos que nao costumam acontecer,
guardando dados para analises, e assim ajustar automaticamente tempo de produção e entrega no cardapio e plataformas
digitais. em baixa demanda detectar tempo de preparo e sair e diminuir prazo de entrega automaticamente, com uma margem de
15 min a mais da media atual do momento. muitos pedidos em atraso, alta demanda, alertar clientes ja no inicio do pedido
[ com opção desse aviso ser opcional, se o usuario quiser enviar o aviso ou nao, informando no aviso que a estimativa e
ajustada de acordo com a quantidade de pedidos na cozinha]."

E a dica do mesmo dia: "em lojas novas isso vai se apresentar com o tempo, então temos que ter esses códigos para a
análise que o Regem vai fazer e gerenciar depois de um tempo de loja em funcionamento" (seção 4.9).

**Em uma frase:** o Regem mede a cozinha e a entrega a cada 5 minutos, guarda o histórico, separa o normal do fora do
normal e calcula o prazo de agora. O atendente fala com base nesse prazo, e o prazo vai ao cardápio e aos aplicativos
(F3 e F4). O que custa dinheiro ou age sozinho nasce desligado.

---

## 1. O que a medida da loja piloto ensinou (sem os números)

- **O relógio confiável da cozinha é o "saiu".** O KDS quase não é tocado ("Iniciar" e "Pronto" raros), e o "entregue" de
  alguns canais é o fechamento tardio, não a entrega.
- **O tempo até sair é estável até uma carga e depois sobe.** Esse é o **ponto de virada** — e ele é de cada loja.
- **Cada canal promete um tempo diferente para a mesma cozinha**, e o Regem não guardava a promessa de nenhum, só o tempo
  configurado do cardápio próprio.
- **Um canal sozinho fora do padrão costuma ser medida tardia** (o "saiu" marcado depois), não a cozinha. Atraso de
  verdade aparece em dois canais ou mais ao mesmo tempo.
- **A previsão do dia do Pulso não serve como sinal de chuva**: ela diz "chuva prevista" quase todo dia. Não há dado de
  "chovendo agora" em lugar nenhum.
- **O app do entregador quase não é usado**: a hora real da entrega só existe em parte dos pedidos (o concluído do iFood
  na entrega da loja e a logística da 99).

---

## 2. As peças

| Peça | Onde | Papel |
|---|---|---|
| Tempo de espera do robô (já existia) | `cardapio/tempo-de-espera.ts` | Mediana da última hora contra os 7 dias anteriores; as réguas mínimas do nível 1 vêm dele |
| **A promessa de cada canal** (F1) | `common/promessa-do-canal.ts` | Regra única: iFood `delivery.deliveryDateTime` (entrega) ou `takeout.takeoutDateTime` (retirada), o agendado (`SCHEDULED`) fora; 99 `expected_arrived_eta` (segundos); Anota Aí `time_max`; de 5 a 240 min; hora sem fuso é recusada. `pedidoAgendadoSql` é o "agendado" dos dois lados |
| **As réguas** (F1) | `common/tempo-estimado-niveis.ts` | Os níveis de cada loja, as faixas de carga, o ponto de virada, o fora do padrão, a demanda e os padrões do prazo — a rotina, a tela, o atendente e o Mister leem daqui (V74) |
| **As regras puras** (F1) | `modules/tempo-estimado/tempo-estimado.regras.ts` | Medir a loja, aprender a curva, calcular a foto, o prazo que publicaria, os episódios e o resumo por hora — sem banco |
| **A rotina** (F1) | `tempo-estimado.service.ts` e `.processor.ts` | Só na nuvem; uma volta por múltiplo de 5 min |
| **As tabelas** (F1) | `database/migrations/560_tempo_estimado.sql` | `tempo_loja_foto`, `tempo_loja_hora`, `tempo_loja_aprendizado`, `tempo_episodio`, `pedido_prazo` — só nuvem, SO_NUVEM no `sync-daemon` |
| **O prazo para o atendente** (F2a) | `common/prazo-do-pedido.ts` | O prazo de cada pedido em todos os canais e a "cozinha cheia" |
| **O acompanhar do pedido** (F2a) | `whatsapp/acompanhar-pedido.ts` | `previstoAte`, `atrasadoMin`, `chamarAEquipe` e o `motivoDoAtraso` |
| Aviso automático de atraso (já existia) | `delivery/aviso-de-atraso.processor.ts` | Só no cardápio próprio, um por pedido; no iFood e na 99 quem avisa é o app |

**Quem lê o tempo configurado e precisa ser revisto quando o prazo virar dinâmico (F3):** o `consultar_loja` do robô, o
`prazo-do-pedido.ts`, o aviso de atraso, o `acompanhar-pedido.ts`, o resumo do pedido ("Previsão de entrega: até N min"),
o "saiu" com "chega por volta das", o menu público e a `estimativaMin` do cardápio, as telas `vitrines.tsx`, `checkout.tsx`
e `confirmacao.tsx`, a roteirização do entregador e o pedido agendado.

---

## 3. O que falta para a análise completa

| # | Lacuna | Como fechar | Fase |
|---|---|---|---|
| L1 | Hora real da entrega na entrega da própria loja | O app do entregador (decisão do dono), a logística da 99, o concluído do iFood; sem nada disso, o trajeto estimado | F0, F1 |
| L2 | Nenhum histórico de tempo guardado | As fotos de 5 min, o resumo por hora e os episódios (4.5) | **F1 — no ar** |
| L3 | A promessa de cada pedido não era gravada | `pedido_prazo` na entrada, todos os canais | **F1 e F2a — no ar** |
| L4 | "Chovendo agora" não existe | Botão "Está chovendo" (R$ 0, F2b); estações automáticas do INMET pelo Pulso (token por e-mail, F5) | F2b, F5 |
| L5 | O Orzuni não tem ferramenta de tempo de preparo | Ferramentas novas no Orzuni sobre o `myPreparationTime` do iFood | F4 |
| L6 | 99: não se sabe se a API muda o tempo de preparo | O dono confere o portal; sem endpoint, o Mister avisa o gerente para ligar o "Modo Ocupado" | F0, F4 |
| L7 | Anota Aí: não se sabe se a API muda o tempo | Perguntar ao suporte de parceiros; sem endpoint, aviso ao gerente | F0, F4 |
| L8 | Dois tempos configurados (`cardapio_config` × `delivery_config.prep_*`) | O automático vira a referência; os dois campos viram o mínimo e o padrão sem dados | F3 |
| L9 | "Saiu" marcado tarde num canal só | Regra dos dois canais e o episódio "medida suspeita" (4.5) | **F1 — no ar** |

---

## 4. Como funciona

### 4.1 As três medidas da loja, a cada 5 minutos (na nuvem)

- **Preparo:** do pedido até pronto ou saiu. A mediana dos que saíram nos últimos 45 min (no mínimo 4 pedidos).
- **Trajeto:** de saiu a entregue, só na entrega da LOJA e só com a hora real. A mediana dos últimos 90 min (no mínimo 3);
  sem isso, a da mesma hora no histórico.
- **Carga:** pedidos que entraram nos 30 min anteriores, todos os canais da loja, sem os cancelados e os agendados.

**Mediana, não média (D2):** um pedido esquecido aberto não puxa o número.

### 4.2 A curva da loja

Toda segunda às 5h (e para a loja que ainda não tem), o Regem refaz, com as 8 semanas anteriores, a **curva carga →
preparo** de cada loja nas faixas fixas de carga (0–4, 5–9, 10–14, 15–19, 20–29, 30 ou mais). Dela saem:
- o **preparo esperado** para a carga de agora;
- o **ponto de virada**: a primeira faixa com pedidos que bastem em que o preparo passa o da carga baixa por pelo menos
  4 min e 30% (`VIRADA`). Na loja que nunca enche, nenhuma faixa passa — e "alta demanda" simplesmente não acontece.

### 4.3 O prazo de agora: a regra do dono

```
preparo = a medida recente; com a carga no ponto de virada ou acima, o maior entre ela e o esperado pela curva
prazo   = arredondado para cima de 5 em 5 ( preparo + trajeto + [extra da chuva] + margem )
```

- **Margem** = os 15 min do dono (D3: ajuste da loja, de 5 a 30 — a tela vem na F2b).
- **A chuva e a demanda SOMAM** (pergunta do dono, 06/12): a demanda entra pelo preparo, a chuva pelo extra, até o máximo.
  O extra da chuva cobre só o que o trajeto ainda não mostra: com o trajeto **medido agora** (as entregas recentes), a
  lentidão dele sobre o normal da hora desconta do extra — no começo da chuva entra inteiro; com as entregas já 6 min mais
  lentas, entram 4; com 10 ou mais, nada (`extraDaChuvaQueEntra`). Trajeto estimado ou do histórico: o extra inteiro.
- **Limites:** nunca abaixo do mínimo (o configurado − 10; sem configurado, 20) e nunca acima do máximo (90). Acima do
  máximo, a sugestão de pausar vai ao gerente; a pausa **nunca é automática** (D8).
- **Sobe rápido, desce devagar (D9):** sobe na hora em que a conta passa 5 min do publicado; desce só com duas leituras
  seguidas abaixo e 15 min depois da última mudança.
- **O pedido já feito guarda o prazo prometido.** Mudar o prazo de agora não muda o dos pedidos em andamento.

Exemplo inventado (Loja Exemplo, configurado 45 min, ponto de virada na faixa 20–29):

| Situação | Preparo | Trajeto | Conta | Prazo de agora |
|---|---|---|---|---|
| Carga baixa, cozinha normal | 11 | 14 | 11 + 14 + 15 = 40 | **40 min** |
| Carga baixa, cozinha rápida | 8 | 11 | 8 + 11 + 15 = 34 | **35 min** (o mínimo: 45 − 10) |
| Carga alta (faixa 20–29) | 26 | 16 | 26 + 16 + 15 = 57 | **60 min** |

**Por que o trajeto entra (D1):** só o "preparo e sair" + 15 prometeria menos do que a rua permite e dobraria os atrasos
na demanda baixa; com o trajeto, a demanda baixa só diminui o prazo quando a cozinha E a rua estão mais rápidas que o normal.

### 4.4 Para onde vai o prazo

| Destino | Como | Fase |
|---|---|---|
| Atendente | O prazo de cada pedido e o motivo do atraso (4.6); depois, o prazo de agora no `consultar_loja` | F2a no ar; o resto na F2b |
| Cardápio próprio | O menu, o checkout e a confirmação com o prazo de agora | F3 |
| iFood | Pelo Orzuni: `myPreparationTime` (de 5 a 70 min, sobrescreve a estimativa do iFood; `DELETE` devolve ao automático) | F4 |
| 99 e Anota Aí | Só se a F0 achar o caminho na API; senão, o aviso ao gerente | F4 |
| KDS | **Não muda** — a cozinha precisa de referência fixa | — |

Cada envio a um aplicativo vira pendência gravada até a resposta (V147); o que falhou aparece como "não publicado" com o motivo.

### 4.5 Padrão, fora do padrão e o que se guarda

Regras fixas, sem IA, R$ 0:

| Episódio | Abre | Fecha |
|---|---|---|
| **Alta demanda** | Carga no ponto de virada da loja ou acima (1 leitura) | 2 leituras abaixo |
| **Demanda acima do normal** | Pedidos da última hora acima dos 90% do mesmo horário e +50% (e +3 pedidos) | Volta à faixa |
| **Demanda abaixo do normal no pico** | Abaixo dos 10% do mesmo horário num horário de pico — "confira se os aplicativos estão abertos" | Volta à faixa |
| **Atraso fora do padrão** | Preparo recente acima do esperado + o maior entre 8 min e 50%, em 2 leituras seguidas e em dois canais ou mais | 2 leituras normais |
| **Medida suspeita** | Um canal sozinho fora do padrão e os outros normais — **não entra no prazo** | Volta |

Os dias especiais (feriado, evento) ficam fora do "normal". **O que se guarda** (só nuvem, sem dado pessoal — só
contagens e tempos):
1. `tempo_loja_foto` — uma linha a cada 5 min por loja com pedido nas últimas 3 h: carga, preparo, trajeto, o esperado, o
   regime, os sinais, a chuva ("não sei" até a F2b), o prazo calculado e o que publicaria. Vale 35 dias.
2. `tempo_loja_hora` — o resumo por loja e hora. Permanente: é a base do padrão.
3. `tempo_loja_aprendizado` — a curva, o ponto de virada, os padrões e o nível de cada loja (refeito toda segunda).
4. `tempo_episodio` — início, fim, tipo, canal e pico; a causa anotada pelo gerente vem com a tela (F2b).
5. `pedido_prazo` — por pedido: a promessa na entrada (de quem), o regime e a carga na entrada, o prazo que o automático
   prometeria (`prazo_sombra_min`), o fim real e o atraso. É daqui que sai o **acerto da estimativa** e o relatório do
   modo sombra ("se estivesse ligado").

### 4.6 O atendente

1. **O prazo de todos os canais (F2a, no ar).** O `acompanhar` do pedido tem `previstoAte` e `atrasadoMin` no cardápio
   próprio (o tempo da loja) e também no iFood, na 99 e no Anota Aí (a hora que o app prometeu, pela regra única de
   `promessa-do-canal.ts`). Na entrega feita pelo entregador da plataforma, nada — o app dela mostra a previsão ao vivo.
   O agendado nunca tem prazo (tem o horário dele).
2. **O motivo nas desculpas (F2a, no ar).** `motivoDoAtraso` vem do SERVIDOR, nunca da IA, e só no pedido atrasado:
   `cozinhaCheia` quando a última foto da loja (até 12 min) está na alta demanda ou quando o pedido entrou com a cozinha
   na alta (`pedido_prazo.regime`). O atendente põe o motivo na mesma frase da desculpa ("a cozinha está com muitos pedidos
   agora"), **nunca a quantidade de pedidos nem a fila**; sem motivo, nenhum motivo inventado (nem trânsito, nem chuva).
   Na prática, o motivo só aparece na loja que já tem a curva (nível 3).
3. **A chuva (F2b),** só com "chovendo" confirmado, com a fonte e a hora: pedido que já saiu → a frase do dono ("a pista
   molhada deixa a entrega mais lenta… pedimos um pouquinho de paciência, seu pedido já está a caminho"); na cozinha →
   "pode demorar um pouco mais por causa da chuva", sem "a caminho". Chuva "não sei" nunca vira resposta.
4. **O aviso no início, em alta demanda (F2b),** ajuste da loja **desligado de fábrica** (D5): o atendente ao montar o
   pedido, uma faixa no cardápio e uma linha no resumo — "a estimativa é ajustada automaticamente de acordo com a
   quantidade de pedidos na cozinha". O iFood e a 99 recebem só o prazo maior (F4).
5. **Avaliação:** a situação C17 ("Atrasando com a cozinha cheia") do `docs/atendimento-situacoes.md` mede a desculpa com
   o motivo, dentro da tolerância e sem chamar a equipe. As de chuva entram com a F2b.

### 4.7 A loja e o Mister (F2b e F6)

- Painel do Delivery: a faixa "Tempo agora" e o que foi publicado em cada canal; o botão "Está chovendo" (vale 2 h).
- Aviso do Mister "Cozinha fora do padrão", desligado de fábrica, com a sugestão de pausar (a pausa manual que existe) e
  de anotar a causa.
- A ferramenta `tempos_dos_pedidos` do Mister passa a ler os episódios e o acerto da estimativa; Relatórios › Tempos (F6).
- Tudo com protótipo aprovado antes da tela (CLAUDE.md).

### 4.8 Escala, servidor da loja e segurança

- **Roda na nuvem** (`ehServidorLocal()` sai na hora; as tabelas são `@cloud-only` e SO_NUVEM no `sync-daemon`).
- **Escala:** cada passo da volta é uma consulta para todas as lojas da volta; o cálculo é puro, em TS (V12, V166).
- **Loja sem internet:** a nuvem fica sem dado novo e a loja fica "sem dados" → vale o configurado (V153).
- **Fuso:** o horário e o dia da semana pelo fuso da loja (`common/fuso-sql.ts`, V46, V48).
- **Duas réplicas na mesma volta:** a foto é única por loja e instante; quem não gravou a foto não mexe nos episódios.

### 4.9 Lojas novas: o Regem aprende com o tempo

O código é o mesmo para todas as lojas; cada análise tem a sua régua de "pronta", medida por loja, e enquanto não está
pronta vale a anterior (no começo, o configurado). Os níveis são refeitos toda segunda com as 8 semanas mais recentes — a
loja que muda reaprende sozinha. **Nenhuma loja usa dado de outra.**

| Nível | O que a loja precisa ter | O que passa a valer |
|---|---|---|
| 0 · Começo | Nada | Grava tudo; vale o configurado |
| 1 · Medida recente | 20 pedidos com o preparo medido; na foto, 4 que saíram nos últimos 45 min | O preparo de agora entra na conta |
| 2 · Trajeto medido | 30 entregas com a hora real nas últimas 4 semanas | O trajeto medido (antes: o configurado − o preparo normal, no mínimo 10) |
| 3 · Curva da carga | 4 semanas e 30 pedidos em cada faixa de carga que a loja usa | O preparo esperado pela curva; "alta demanda" pelo ponto de virada DELA; o motivo `cozinhaCheia` |
| 4 · Padrão da semana | 8 semanas, com pedido em pelo menos 3 semanas no horário | Demanda acima ou abaixo do normal |
| 5 · Chuva aprendida | 20 horas de chuva com entregas medidas | O extra da chuva medido (antes: +10 fixo) |

Os testes usam lojas inventadas em cada fase de vida (dia 1, poucas semanas, loja pequena que nunca enche, loja que mudou
de padrão, o atraso de verdade em dois canais e a medida suspeita num canal só), nunca dado real.

---

## 5. Fases

| Fase | O que entra | Migration | Situação |
|---|---|---|---|
| F0 · Conferências | iFood (o concluído é a entrega? como o prazo se compõe com o `myPreparationTime`?), portal da 99, suporte do Anota Aí, token do INMET, app do entregador na piloto | — | Com o dono |
| **F1 · Medir e guardar (sombra)** | A rotina de 5 min, as cinco tabelas, a curva semanal, os níveis, os episódios, a promessa de cada pedido. **Não publica nada** (D4) | 560 | **No ar** |
| **F2a · Atendente** | A promessa de todos os canais no `acompanhar`, o motivo nas desculpas (`.f87`), a C17 na avaliação | — | **No ar** |
| F2b · Atendente e loja | Os ajustes (margem, mínimo, máximo, extra da chuva, aviso no início), o botão "Está chovendo", a faixa "Tempo agora", a causa do episódio, a chuva e o aviso no início no atendente, os casos de chuva na avaliação | 561 (os ajustes, a chuva e o que entrou na conta) | **Servidor e telas prontos no ramo** (abaixo) — uma PR só |
| F3 · Publicar no cardápio e no robô | O prazo de agora no menu, no checkout, na confirmação e no resumo. Liga e desliga por loja; nasce desligado, quem liga é o dono | — | Depois de 2 a 4 semanas de sombra |
| F4 · Aplicativos | O tempo de preparo no iFood pelo Orzuni; 99 e Anota Aí só se a F0 achar o caminho | Orzuni: a confirmar | Depois da F3 |
| F5 · Chuva automática | O Pulso lê as estações do INMET; o extra da chuva aprendido | Talvez 1 | Espera o token |
| F6 · Análises | Relatórios › Tempos, o Mister com os episódios, o resumo semanal | — | Com os dados |

**A F2b no servidor (06/12/2026, ramo `feat/tempo-estimado-f2b` — sobe com as telas, numa PR só):**

- **Mig 561 (só nuvem):** `tempo_loja_ajuste` (uma linha por loja; sem linha, o padrão — escrito no leitor,
  `common/tempo-estimado-ajustes.ts`) e `tempo_chuva` (a marca do "Está chovendo": vale 2 h, uma aberta por loja pelo
  índice único parcial; "Parou de chover" fecha com `parou`, a vencida fecha com `venceu`). Os "publicar" existem na
  tabela, mas a rota recusa até a F3/F4.
- **A conta da rotina** usa os ajustes da loja e a chuva valendo: preparo + trajeto + o extra da chuva + a margem, para
  cima de 5 em 5, entre o mínimo e o máximo (`prazoDaConta`). A foto guarda `chuva_fonte` e `chuva_em`. Nada é publicado.
  O extra da chuva desconta a lentidão que o trajeto medido já mostra (a chuva não conta duas vezes — 4.3).
- **As rotas** (`/tempo-estimado/…`): `GET agora` (o "tempo agora" do painel: a foto de até 12 min, a chuva, os
  episódios abertos e os ajustes), `POST chuva` (`{ chovendo }`, supervisão para cima), `PUT episodios/:id/causa`
  (supervisão para cima) — as três também no servidor da loja, que pede à nuvem com o token do sincronismo e mostra
  "sem conexão" quando não alcança; e `GET`/`PUT ajustes` (só nuvem; salvar: presidente e gerente; salva só o que mudou).
- **O atendente (`.f88`):** o `motivoDoAtraso` ganha `chuva` (com o pedido na rua, a chuva vem antes da cozinha cheia):
  saiu = a pista molhada e "seu pedido já está a caminho", pedindo um pouco de paciência; na loja = "pode demorar um
  pouco mais", sem "a caminho". O `consultar_loja` traz `avisoNoInicio` quando a loja ligou o aviso e a última foto
  está na alta: uma vez, no começo do pedido, "a estimativa é ajustada automaticamente de acordo com a quantidade de
  pedidos na cozinha" — sem quantidade e sem desculpa.
- **A avaliação:** a C18 (atrasando com chuva, já saiu) conversa por último, sozinha — a marca vale para a loja inteira.

**As PRs da frente:** a F1 e a F2a subiram juntas, antes do fim da frente, porque o modo sombra (D4) só tem valor com a
F1 rodando em produção 2 a 4 semanas antes da F3. Daqui em diante, as fases acumulam num ramo e sobem numa PR só
(regra do dono de 02/12/2026).

**Protótipo antes das telas:** aprovado pelo dono em 06/12/2026 com a opção recomendada (A) em T1–T6 — e a dúvida dele
respondida: o extra da chuva e o ajuste pela demanda **somam**, até o máximo. Está em `mockups/regem-tempo-estimado.html`
e na tabela do CLAUDE.md.

**As telas da F2b (06/12/2026, no mesmo ramo):**

- **Delivery › Configurações › "Tempo estimado automático"** (`components/delivery/tempo/ajustes-do-tempo.tsx`, no modelo
  de ajustes): "Publicar o prazo automático" com as quatro chaves travadas ("chega na próxima etapa" — a rota recusa até a
  F3); "A conta" (margem, mínimo, máximo, o extra da chuva) com o "Como fica agora" pela MESMA conta do servidor
  (`prazoDaConta`) e os números que a foto usou; "Avisar o cliente no início" travado até a curva ficar pronta, com a frase
  que o atendente usa de verdade; o cartão "O que o Regem já aprendeu desta loja" (os 6 níveis, o que falta e a barra de
  progresso) e o cartão "Modo sombra" com o relatório em gaveta. Presidente e gerente mudam; a supervisão só vê; no servidor
  da loja, "só pela nuvem".
- **O Painel do Delivery** (`faixas-do-tempo.tsx`, `botao-da-chuva.tsx`): as faixas aprendendo, modo sombra, cozinha mais
  lenta que o normal (o episódio "fora do padrão": "Anotar a causa" em gaveta e "Pausar o iFood 15 min?" em diálogo, pelo
  MESMO serviço da pausa por canal, motivo `cozinha`) e poucos pedidos no pico (os números da última hora × o normal do
  horário, "Ver os canais" e "Ciente"); a medida suspeita nunca vira faixa (T6). O "🌧 Está chovendo" para supervisão para
  cima (a chuva do INMET, quando vier, aparece como selo). Lê a cada 30 s só com a aba visível; a leitura mais nova vence.
- **O servidor para as telas:** a foto guarda a margem e o extra da chuva que ENTRARAM na conta (mig 561:
  `tempo_loja_foto.margem_min` e `chuva_extra_min`); o "tempo agora" traz o preparo medido, o normal e o esperado, de onde
  veio o trajeto, a última hora, o aprendizado da loja (a curva pronta e o que falta) e o normal do horário (o padrão da
  semana), e o pico de cada episódio; `GET /tempo-estimado/sombra` (só nuvem; supervisão para cima) compara, nas entregas
  terminadas das últimas 4 semanas, o prazo que a sombra daria × o que aconteceu, por situação da cozinha (mínimo de 20
  entregas para concluir).

**O que ficou diferente do protótipo (e por quê):**

1. **Relatórios › Tempos, os avisos pelo Mister e o que o cliente vê** ficam para as fases deles (F6 e F3): as telas da
   F2b são os ajustes e o painel.
2. **A confirmação de "publicar"** (o diálogo da T2) vem com a F3 — hoje as chaves estão travadas e a rota recusa.
3. **"Onde a conta erraria"** (no relatório do modo sombra) fica para depois: o relatório desta fase mostra o que
   prometeria e quantas chegariam no prazo por situação da cozinha.
4. **A faixa do prazo publicado** (para onde foi em cada canal) vem com a F3; a do modo sombra aponta "Ver em
   Configurações" em vez de "Ligar".
5. **O extra da chuva** aparece com "min a mais" ao lado, no lugar do "+" na frente do número.
6. **O "Ciente" da faixa de poucos pedidos** só esconde a faixa nesta tela (o ⚠ do topo e o aviso por pessoa vêm com os
   avisos do Mister, F6).

---

## 6. Decisões (aprovadas com as recomendadas)

| # | Decisão | Aprovada |
|---|---|---|
| D1 | O que é "a média do momento" | Preparo + saída + **trajeto** + a margem |
| D2 | Média ou mediana | **Mediana** |
| D3 | A margem de 15 min | Ajuste da loja, de 5 a 30, padrão 15 |
| D4 | Quando publicar | **Modo sombra de 2 a 4 semanas antes** |
| D5 | O aviso no início | Ajuste da loja, **desligado**; WhatsApp e cardápio próprio; iFood e 99 só pelo prazo |
| D6 | De onde vem a chuva | O botão "Está chovendo" na F2b + o INMET quando o token chegar |
| D7 | Tempo no iFood | O tempo de preparo pelo Orzuni |
| D8 | Alta demanda e pausa | **Nunca pausar sozinho**: avisar o gerente com a sugestão |
| D9 | Oscilação | Sobe rápido, desce devagar |
| D10 | Onde calcular e guardar | Na nuvem, tabelas só nuvem |
| D11 | Loja nova | Níveis por loja (4.9); o Mister avisa quando o automático fica pronto para ligar |
| D12 | A promessa de cada pedido | A do canal (iFood, 99, Anota Aí); no cardápio próprio, o tempo da loja |

---

## 7. Custos (regra do dono: começar em R$ 0)

| Item | Custo |
|---|---|
| Medir, guardar, padrão e anomalia, prazo, painel, relatório | R$ 0 (código nosso, dados que já temos) |
| Botão "Está chovendo" | R$ 0 |
| INMET (estações automáticas) | R$ 0; o token é pedido por e-mail [confirmar o endereço no INMET] |
| Atendente com os campos novos | Algumas dezenas de tokens a mais por consulta |
| Fonte estrangeira de chuva (só se o INMET falhar) | Nasce desligada, com o preço ao lado (os termos de uso comercial mudam: conferir na hora) |

---

## 8. Referências

- iFood, `myPreparationTime` (`GET/POST/PUT/DELETE /merchants/{merchantId}/myPreparationTime`, de 5 a 70 min, "sobrescreve
  as estimativas automáticas"): `developer.ifood.com.br/pt-BR/docs/guides/modules/merchant/endpoints.md` (lido em 06/12/2026).
- iFood, por pedido não há "vou atrasar"; o tempo a mais só existe na resposta à disputa (`ADDITIONAL_TIME`):
  `…/modules/order/endpoints.md`; no Regem, `integracoes/ifood/ifood-disputa.ts`.
- 99, "Modo Ocupado" e o aumento do preparo por pedido: os guias de restaurantes da 99Food (fonte secundária — as páginas
  recusaram a leitura automática).
- O mercado (Uber Eats "Busy mode", DoorDash "Busy" e o preparo por item, Toast "throttling"): todos fazem "base + extra
  pela carga" e o ajuste por pedido; iFood e DoorDash aprendem por loja. O plano segue o mesmo desenho, com a medida da
  própria cozinha somando todos os canais.

---

## 9. Pendências do dono

1. **INMET:** o e-mail pedindo o token da API de estações (o endereço a conferir no site do INMET).
2. **99:** no portal de desenvolvedor, a parte de loja (Shop) — existe tempo de preparo ("cooking time")?
3. **Anota Aí:** o suporte de parceiros — a API muda o tempo de entrega da loja?
4. **Entregadores:** os motoboys passam a usar o app do entregador ("Saiu" e "Entregue")? Com o app, o trajeto passa a ser
   medido em todos os canais.
5. ~~**Protótipo da F2b:** aprovar (ou pedir as trocas).~~ Aprovado em 06/12/2026 (a opção A em T1–T6).
