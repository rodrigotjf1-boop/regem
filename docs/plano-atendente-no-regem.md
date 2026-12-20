# Plano — o atendente virtual dentro do Regem (sai do n8n)

Pedido do dono (29/11/2026): "vamos fazer a troca e embutir no Regem". Base: a análise de 29/11 (latência medida, gargalos
e a comparação com as alternativas ao n8n). A VPS para São Paulo é uma troca à parte, que o dono faz na segunda ou na
terça à noite (o motor novo ganha com ela sem mudar nada).

## Por que sair do n8n

Medido na produção (whatsapp_mensagem, desde o Claude em 28/11): texto p50 18,5 s e p90 58,8 s; áudio p50 29,4 s.

| Onde o tempo e a qualidade se perdem hoje | O que o motor no Regem muda |
|---|---|
| Cada ferramenta é uma chamada HTTP do n8n (Campinas) à API (Boston), que remonta o cardápio no banco (São Paulo) | A ferramenta é uma chamada de função no mesmo processo, ao MESMO código das rotas `publico/bot/*` |
| 2–3 chamadas ao Claude por mensagem, ~16 mil tokens cada, sem cache | Cache marcado no fim das instruções (as variáveis — hora, cliente — ficam depois da marca) |
| A memória do n8n guarda só o texto; o modelo imita respostas "sem ferramenta" (ERR-663) | Cada vez antiga volta com as consultas e as ações feitas naquela hora (como o Mister, ERR-561) |
| Fluxo em JSON nos Documentos, importado à mão; regra em JavaScript dentro do n8n, fora do CI | Código no repositório, com testes, PR e CI; liga e desliga por loja sem importar nada |
| Erros só da cola (cabeçalho com `\n`, nó de ferramenta quebrado, pop do Redis, formato da voz) | Somem com a cola |

## O que fica igual (de propósito)

- As instruções (`robo-instrucoes.ts`, fluxo 2, versão do fluxo 2.9), as ferramentas e os textos — o motor pede as
  instruções e chama as rotas exatamente como o fluxo 2.9.2 do n8n chama.
- Tudo o que acontece ANTES do robô (junção das mensagens, porteiros da pausa e do comprovante, anotação da confirmação,
  resposta em andamento, "digitando") e a porta de saída (`RoboRespostaService.responder`, uma chamada por resposta).
- A trava do 2.9.2: resposta sem ferramenta com pedido aberto, ou com opções sem consulta, tenta de novo UMA vez com o
  aviso; vazia duas vezes vai ao caminho de falha (chama a equipe e avisa o cliente).
- A voz (`publico/bot/voz` pelo DMS Graph) e o "Prepara a resposta" (opções, reação, fala frase a frase, estilo da voz).

## Decisões (seguidas as recomendadas — regra do dono de 06/11)

| Nº | Decisão | Recomendada e seguida | Por quê |
|---|---|---|---|
| AT-1 | Liga como? | Variável `ATENDENTE_NO_REGEM` no `regem-api`: vazia = n8n (hoje); `1` = todas; lista de empresas (uuid) = só elas | Nasce desligado; o dono liga a loja de teste e volta atrás sem deploy |
| AT-2 | Quais canais primeiro? | Só o WhatsApp de telefone (API oficial e Evolution). Direct, Messenger, chat do iFood e da 99, comentários e o "Testar atendente" seguem no n8n até a A6 | São as conversas que montam pedido; os outros canais têm instruções próprias |
| AT-3 | De quem é a chave da IA? | A do `IaEmpresaService`, como o Mister: a da empresa, se cadastrada; senão a da distribuição. Soma em "IA e uso" com o recurso `atendente` | Decisão do dono de 12/11 (cada lojista paga os seus créditos) e o custo por loja fica visível |
| AT-4 | Modelo e esforço | `claude-haiku-5-5` com raciocínio adaptativo e esforço `low` (o mesmo do 2.9.2); `ATENDENTE_ESFORCO=medium` muda sem deploy | Mantém o comportamento de hoje; a doc da Anthropic diz que `low` em prompt longo tende a pular consulta — a troca para `medium` se decide medindo |
| AT-5 | Memória | Tabela nova `atendente_turno` (mig 519, só nuvem): as últimas 10 vezes da conversa nas últimas 6 h, com as consultas feitas; o texto sai em 30 dias | A memória sobrevive ao deploy (o Redis do n8n é de outro servidor) e leva as consultas (ERR-663) |
| AT-6 | Áudio | Transcrição pelo DMS Graph (`ouvir_audio`, com o tom), o mesmo do Mister | Já ligado na empresa; tira a chave do Gemini do n8n |
| AT-7 | Reserva | Sem o Gemini de reserva: falha da IA = o caminho de falha de hoje (chama a equipe e avisa o cliente) | O Gemini de reserva quase não rodou desde o 2.8; uma IA só, um cache só |
| AT-8 | Quantas respostas ao mesmo tempo | Até 30 por processo (`ATENDENTE_SIMULTANEOS`), as outras esperam a vez sem segurar conexão do banco | O pool do banco tem 10 conexões; a espera é quase toda pela IA |

## Fases

| Fase | O que entra | Migration | Liga |
|---|---|---|---|
| **A1** | O motor no Regem, desligado: ferramentas pelas rotas, laço com cache, trava do 2.9.2, memória, áudio, voz, resposta, caminho de falha, trilha (tempos e tokens, sem texto) no log e no turno | **519** `atendente_turno` (só nuvem) + `.exe` (o sync conhece a tabela) | Ninguém (variável vazia) |
| **A2** | **Em curso (29/11).** Ligado pelo dono; 1ª medição (7 respostas do teste dele, 16:48–16:54): todas respondidas, 0 falha, 0 trava, o esforço médio a partir do pedido aberto; texto 12,8–24,5 s, áudio 24–35 s (meta não batida ainda). A IA já está rápida (1,3–3 s por chamada); o tempo está nas consultas do Regem ao banco (instruções 3,2–4,3 s, contexto 3,8–7 s, `ver_pedido` 2,5–5,3 s, `mexer_no_pedido` 3,4–4,3 s — a ida e volta API Boston ↔ banco SP, que a troca da VPS resolve). Dois ajustes no motor: a "situação da loja agora" (tem a hora com os minutos) sai do trecho em cache — cada mensagem regravava ~29 mil tokens —, e o `ver_pedido` devolve o contexto já lido na resposta enquanto nada muda o pedido. **Sem clientes de verdade até a operação (dono, 29/11), a A2 fechou com a noite simulada** (seção abaixo): duas correções (ERR-874 e a vez sem resposta) e a conclusão — **a VPS em São Paulo antes da operação**. Falta só repetir a medição do teste do dono depois da troca | — | O dono pôs a empresa em `ATENDENTE_NO_REGEM` |
| **A3** | **Feito em 29/11.** (1) A mensagem que chega no meio entra na MESMA resposta (`tirarOQueChegou` na "resposta em andamento": o laço pergunta antes de cada volta e antes de fechar; a resposta cita a última mensagem; nada é jogado fora nem refeito). (2) Cada resposta fica registrada enquanto é preparada (mig **522** `atendente_resposta`): a entrega repetida da mesma mensagem não vira outra resposta; a que parou num reinício (pega vencida há 3 min) é retomada UMA vez pela rotina de 30 s, com o aviso de não refazer nenhuma ação, e na seguinte chama a equipe e avisa o cliente; a mensagem nova leva junto o texto da que morreu. Multi-processo (`for update skip locked`, o carimbo da pega é o dono). Sem desligamento gracioso global: a retomada cobre o reinício | **522** | — |
| **A4** | O cardápio montado uma vez por resposta (`common/memo-da-resposta.ts`: dentro da resposta do atendente, as instruções, o contexto e as ferramentas recebem uma cópia da mesma montagem; fora dela nada muda) — **feito em 29/11** | — | — |
| **A5** | **Parte 1 feita em 29/11: o esforço do raciocínio por momento** — `medium` com um pedido sendo montado (a doc da Anthropic: o `low` em prompt longo de agente pula consulta — o ERR-663), `low` no resto; `ATENDENTE_ESFORCO` força um valor só. **Parte 2 (depois da A2, com os números): instruções por momento** (núcleo fixo em cache + o trecho do momento) e o resumo da conversa quando a janela anda — pede antes uma avaliação automática do atendente (como a de 140 perguntas do Mister): mexe no `robo-instrucoes.ts`, que muda quase todo dia, e o cache já tirou o custo e a demora das instruções grandes | — | — |
| **A6** | Os outros canais e o "Testar atendente" pelo mesmo motor (`ATENDENTE_CANAIS`: vazia = só WhatsApp; `todos`; ou a lista `whatsapp, direct, messenger, chat, comentarios, teste`) — **feito em 29/11**. Eles chegam no mesmo formato e o Regem acha as instruções e a porta de resposta pela chave do canal; o fluxo 2.9.2 não usava nenhum campo próprio deles | — | O dono põe os canais em `ATENDENTE_CANAIS` |

## A noite simulada (A2, 29/11)

O Regem só recebe os testes do dono até a operação (prevista para a semana de 30/11). Para medir antes, a noite simulada
(`backend/src/modules/atendente/atendente-carga-pg.spec.ts`, fora do CI — roda com `CARGA_ATENDENTE=1`): o AppModule inteiro
como na nuvem, banco local montado como o da nuvem, a distância até o banco por um proxy que atrasa cada pacote
(`backend/scripts/atraso-tcp.mjs`: 60 ms por sentido ≈ Boston ↔ São Paulo; 1 ms ≈ a API em São Paulo), a Evolution e a IA de
mentira (1,3–3 s por chamada, como a medida). Cada cliente entra pelo webhook da Evolution e vai do "boa noite" ao "Pode
registrar" (9 mensagens), espera a resposta, pensa 4–12 s e segue; um em cada 4 manda o pedido em duas mensagens, um em cada 5
escreve no meio da resposta, um em cada 20 recebe a mesma mensagem duas vezes; duas lojas. A IA de mentira chama as ferramentas
de verdade e devolve as marcas das mensagens que recebeu: confere que nenhuma mensagem fica sem resposta, nenhuma sai em dobro e
nenhuma vai à conversa (ou à loja) errada.

| Rodada | Cliente espera (p50 / p90) | "Pode registrar" | Banco (10 conexões) | Resultado |
|---|---|---|---|---|
| 40 clientes em 20 min, atraso de hoje (Boston) | 16,0 s / 20,1 s (1ª mensagem 9,5 s) | 25,6 s | fila em 11% do tempo | 40 de 40 pedidos, nada perdido, misturado ou em dobro |
| 60 clientes em 2 min (pico de campanha), Boston | 75 s / 97 s | — | fila em 96% do tempo (até 96 consultas esperando) | **desaba**: 41 respostas estouram os 75 s e vão ao caminho de falha (chamam a equipe) |
| 60 clientes em 2 min, a API em São Paulo | 8,3 s / 12,3 s (1ª mensagem 5,5 s) | 11,5 s | quase sem fila | 60 de 60 pedidos, nada perdido, misturado ou em dobro |

- **Conclusão:** o motor está certo sob carga (nenhuma mistura, perda ou resposta em dobro em nenhuma rodada); o gargalo é a
  distância API ↔ banco, que segura cada uma das 10 conexões ~120 ms por consulta. Numa noite normal funciona já hoje, devagar;
  num pico (a resposta a uma campanha de WhatsApp para a base) desaba. **A VPS em São Paulo deve vir antes da operação**; até lá,
  nada de campanha para a base com o atendente no Regem. Com a API em São Paulo, a meta da A2 (p50 ≤ 10 s, p90 ≤ 20 s) é batida
  mesmo no pico (a IA real fica em 1,3–3 s por chamada).
- **Corrigido pela simulação:** (1) ERR-874 — a referência dita sozinha ("portão azul") voltava "Falta a rua e o número": a
  ferramenta manda `rua: ''` ("vazio se não muda") e o serviço lia com `??` — nenhum pedido de entrega fechava quando a IA seguia
  a condução ao pé da letra; (2) a entrega repetida da mesma mensagem (a plataforma reenvia depois de um reinício) deixava a vez da
  conversa aberta e a mensagem seguinte do cliente esperava os 90 s do prazo — agora `semResposta` fecha a vez na hora.
- **Para repetir depois da troca da VPS:** o banco vazio como o da nuvem (`DATABASE_URL=<banco> node scripts/apply-all-local.mjs`,
  sem `EDGE_MODE`) e `TEST_PG_URL=<banco> CARGA_ATENDENTE=1 CARGA_CLIENTES=60 CARGA_JANELA_S=120 CARGA_ATRASO_MS=1 npm test --
  src/modules/atendente/atendente-carga-pg.spec.ts --runInBand --forceExit` (o `CARGA_SAIDA` grava o relatório em JSON).

## Quando o n8n pode sair

- **O fluxo do atendente** ("Robô Regem (porta única) (atendente 2.9.2)") pode ser **arquivado** (desativado, não apagado) depois da **primeira noite de operação** (com clientes de verdade) com `ATENDENTE_NO_REGEM` e `ATENDENTE_CANAIS=todos` ligados sem falha nas linhas `Atendente` do log — com o `N8N_ROBO_WEBHOOK_URL` mantido por uma semana, para voltar atrás só apagando as duas variáveis. Até lá o Regem só recebe os testes do dono.
- **O serviço n8n continua necessário**: o fluxo "Consultar status" manda o código de confirmação do cardápio e os avisos do pedido das lojas na Evolution — também a partir do servidor da loja (`OTP_WEBHOOK_URL`, `delivery.notificarN8n`, `cliente.service`) —, e o fluxo do Monitor de Visão é de outro projeto. Tirar o n8n de vez é outra frente: levar esses envios para o Regem (que já fala direto com a Evolution no espelho de conversas).

## Como medir (A2)

- Por resposta (log `Atendente` e `atendente_turno.trilha`): tempo total, instruções, contexto, áudio, cada chamada da IA,
  cada ferramenta (nome e ms), tokens de entrada, escrita e leitura de cache, tokens de saída e se a trava agiu.
- Na tabela `whatsapp_mensagem`, a mesma conta da análise (entrada → primeira saída), separando as empresas ligadas.
- Meta da A2: texto p50 ≤ 10 s e p90 ≤ 20 s com as mesmas respostas do teste dos modelos.

## Situação e pendências do dono

✅ Migration 519 aplicada na nuvem e conferida (29/11). ✅ A1 no ar (#1457, 29/11 10:12 UTC). ✅ A4 e A6 (#1468). ✅ Variáveis
ligadas pelo dono (29/11 à tarde). ✅ A3 e A5 parte 1 (mig 522). ✅ A2: 1ª medição, dois ajustes e a noite simulada (duas
correções); falta a troca da VPS e repetir a medição do teste do dono depois dela.

0. **A VPS em São Paulo antes da operação** (a noite simulada: no pico de uma campanha, com a API em Boston, o atendente desaba).

1. Ligar: `ATENDENTE_NO_REGEM=<uuid da empresa>` (e, quando quiser os outros canais, `ATENDENTE_CANAIS=todos`) no `regem-api`
   (Dokploy, aba Environment) e um novo Deploy — de preferência fora do horário de serviço, conferindo pelo número de teste.
2. Depois da primeira noite de operação sem falha: desativar (arquivar) o fluxo do atendente no n8n; manter o "Consultar status".
3. O `.exe` acumula em `RELEASES.md` (o `sync-daemon.mjs` passa a conhecer as tabelas novas 519 e 522).
