# Estudo — ligações no WhatsApp (API oficial × Evolution) para o Regem

Pedido do dono (29/11/2026): "faça também um estudo das ligações: o que temos hoje na API oficial e na gratuita; o que
conseguimos fazer em atendimento de ligação e ligar ao cliente" — "sem achismo, com precisão e base de conhecimento à mão".
Motivo: clientes impacientes ligam várias vezes seguidas e nem leem as respostas escritas.

Só leitura de fontes oficiais e do código, em 29/11/2026. As etiquetas [M…], [E…], [B…], [W…], [A…] e [R] remetem às fontes no
fim. Nenhuma página da Meta mostra data de "última atualização": a data de vigência de cada uma está na lista.

## O que o Regem tem hoje

- **Nenhum tratamento de ligação** — nem na API oficial nem na Evolution (busca no `origin/main` em 29/11). A Evolution é
  assinada só em `MESSAGES_UPSERT` e `CONNECTION_UPDATE` (`backend/src/modules/whatsapp/whatsapp.service.ts:45`) [R].

## Duas descobertas que mudam o plano

- **Número em coexistência não liga pela API.** Na coexistência (o número no app WhatsApp Business do celular e na API ao mesmo
  tempo), a Meta diz para "Voice and video calls": "Not supported" na Cloud API [M13]. O Regem tem esse caminho
  (`backend/src/modules/whatsapp/coexistencia-meta.ts`). Num número assim a ligação toca no celular e nada da seção 1 vale.
- **A Evolution não faz ligação de verdade.** `POST /call/offer/{instância}` é um esboço: devolve `{ id: '123', ... }` sem ligar
  para ninguém (o código real está comentado), nas versões 2.3.4, 2.3.6, 2.3.7 e 2.3.8 [E1].

## 1. API oficial — receber a ligação

- **Possível, e o Brasil está coberto**: a ligação iniciada pelo cliente vale em todo país da Cloud API [M1].
- **O que precisa ligar** [M1][M5][M8]: o número na Cloud API (não no app — a coexistência fica de fora); limite de mensagens
  ≥ 2.000 destinatários/dia; o app assinado no webhook `calls`; `POST /<PHONE_NUMBER_ID>/settings` com `calling.status=ENABLED`
  (vem desligado); uma linha de crédito ligada à conta. A verificação da empresa não é exigida; Graph mínima v17.0 (o Regem usa
  v25.0). Caminhos até 2.000: verificar a empresa, a verificação pelo parceiro, ou 2.000 modelos entregues a pessoas diferentes em
  30 dias [M14].
- **O webhook** [M2]: `event:"connect"` com `calls[].id` (`wacid…`), `from`, `to`, `timestamp`, `direction:"USER_INITIATED"`,
  `session.sdp`, `contacts[].wa_id` e `profile.name`; `event:"terminate"` com `status` `COMPLETED` ou `FAILED` (`start_time`,
  `end_time`, `duration` só se alguém atendeu). **Perdida = `COMPLETED` sem `duration`.** Na ligação feita pela loja há ainda
  `RINGING`, `ACCEPTED`, `REJECTED` [M3].
- **Ações**: `pre_accept`, `accept`, `reject`, `terminate`; 30–60 s para atender, depois o cliente vê "Not Answered" [M2].
- **Caixa postal** [M5]: a Meta atende sozinha (por `REJECT` ou `TIMEOUT` de 0 a 30 s), toca o nosso áudio (ogg/opus, < 60 s),
  grava o recado e o entrega como mensagem de áudio no webhook `messages`, com o `id` igual ao da ligação.
- **Responder depois**: a ligação abre/renova a janela de 24 h mesmo sem ser atendida [M6] → áudio livre como mensagem de serviço
  (1.000 grátis/mês por número [M15]).
- **Áudio por programa** [M1][M8][M9][M10]: Graph API + WebRTC (ICE, DTLS, SRTP, Opus) ou SIP (TLS + digest). A Meta não dá
  STUN/TURN nem mídia; o atendente pode atender no navegador. Sem limite de duração. Proibida a rede telefônica comum (PSTN) em
  qualquer trecho.
- **Custo**: "All user-initiated calls are free" [M6].
- **Risco**: a Meta espera que as ligações sejam atendidas; muitas sem atender → aviso por e-mail e depois o botão de ligar some [M5].

## 2. API oficial — ligar para o cliente

- **No Brasil é possível** (fora: EUA, Canadá, Egito, Vietnã, Nigéria) [M1], **só com a permissão do cliente** (sem ela, erro
  138006); a ligação sem permissão vale só para Colômbia e México [M3].
- **A permissão** [M4][M5]: mensagem interativa `call_permission_request` na janela, ou modelo aprovado fora dela;
  `callback_permission_status=ENABLED` (quem liga dá permissão temporária); ou o cliente pelo perfil da empresa.
- **Validade e limites** [M4][M1]: temporária 7 dias (168 h), permanente até revogar; 1 pedido por 24 h e 2 por 7 dias; até 100
  ligações completadas por 24 h por par empresa–cliente; 2 seguidas sem resposta avisam o cliente, 4 revogam. O pedido de
  permissão é cobrado como mensagem [M6].
- **Custo no Brasil** [M6][M7]: **R$ 0,0556/min** de 0 a 50.000 min/mês (US$ 0,0108); faixas seguintes R$ 0,035, 0,0227, 0,0175,
  0,0103 e 0,0093. Tabela oficial em BRL "effective October 1, 2026"; pulsos de 6 s; pelo código do país do número chamado.
  Ex.: 3 min = R$ 0,17.

## 3. Evolution (a "gratuita")

- **Evento de ligação**: `CALL` está entre os eventos aceitos [E1]; corpo `{event:"call", instance, data, date_time, sender, …}`;
  `data` com `chatId`, `from`, `id`, `date`, `isVideo`, `isGroup`, `status` (`offer`, `ringing`, `timeout`, `reject`, `accept`,
  `terminate`) [B1]. A Evolution trata só o 1º item do lote (`events.call[0]`).
- **Recusar com mensagem** [E1]: `rejectCall` (`POST /settings/set/{instância}`) recusa quando `status=offer`; `msgCall` manda
  **só texto**, independente da recusa; o `@lid` só vira telefone dentro do ramo do `msgCall` (sem ele, o `from` pode chegar `@lid`).
- **Contar ligações**: dá, pelo `from` com `status=offer` — trabalho nosso.
- **Atender ou ligar: não dá** [B1][E1]. O Baileys 7.0.0-rc.9 (da 2.3.8) só tem `rejectCall`. A única via é o "Wavoip", de
  terceiros, que recebe o QR e a identidade da sessão e age pela sessão da loja [E1] — conflita com "credencial é da distribuição".
- **Termos**: proíbem "bulk messaging, auto-messaging, auto-dialing" e "non-personal use … unless otherwise authorized" [W1].

## 4. Atendente de voz com IA

- **Permitido** [M8]: "Meta only provides the raw media stream"; vale o §4.7 dos termos — a IA "incidental ou auxiliar", a Meta
  julga [M16].
- **O que precisa**: servidor de mídia WebRTC (Opus 48 kHz, ptime 20 ms, uma SSRC, ICE completo, DTLS cliente) [M10] ou SIP
  (exemplos com Asterisk, FreeSWITCH, Janus [M11]); voz→texto, Claude, texto→voz em tempo real.
- **Latência**: a doc não dá números; recomenda o servidor de mídia na região do cliente [M8] (a favor da VPS em São Paulo).
- **Custo confirmado**: ligação recebida grátis [M6]; Haiku 5.5 US$ 0,10 / 0,50 por milhão de tokens (até 100 mil) [A1].
- **Gravação e transcrição da Meta** [M12]: grátis por ora, aviso falado em português, chegam DEPOIS da ligação (< 1 min) — não
  servem para conversar ao vivo.

## 5. Fases recomendadas

| Fase | Oficial | Evolution | Depende de |
|---|---|---|---|
| **F1 — detectar, contar, responder por áudio e subir na fila** | `calls` assinado + Calling ligado; caixa postal (`TIMEOUT` + `REJECT`, o recado chega como áudio que o atendente já lê) ou `reject` + áudio pela janela; `call_hours` com o horário da loja | `CALL` nos eventos; contar `status=offer` por telefone; áudio pelo envio do Regem (o `msgCall` é só texto); `rejectCall` opcional | número fora da coexistência e limite ≥ 2.000 (oficial) |
| **F2 — a equipe atende e liga pela plataforma** | WebRTC no navegador; `callback_permission_status` (quem ligou autoriza o retorno por 7 dias); R$ 0,0556/min | não há caminho | F1 |
| **F3 — voz com IA** | servidor de mídia ou SIP + voz→texto + Haiku + texto→voz, em São Paulo | não há caminho | F2, os termos §4.7, custo de voz→texto e texto→voz (não confirmado) |

## Não confirmado

- O que o cliente vê quando a loja usa `reject`.
- Se recusa e caixa postal contam como "não atendida" na regra de baixa taxa, e o limiar.
- Se chega algum webhook com o Calling desligado.
- O preço da mensagem de serviço no Brasil depois das 1.000 grátis.
- Se a permissão de app já aprovada cobre o Calling (a revisão pede vídeo).
- **Se o número do Mister Burger está em coexistência e qual o limite de mensagens dele.**
- Preços de voz→texto e texto→voz; se o Claude tem áudio nativo (a página de preços não lista áudio).
- Termos e preço do Wavoip (só o código lido).
- A política atual de banimento de cliente não oficial (só notícias).
- As páginas da documentação da Evolution que tentamos voltaram 404 — o que está aqui sobre a Evolution vem do código.
- Duas contradições no FAQ da Meta: o limite de ligações simultâneas (5.000 × 1.000) e "não oferece gravação/transcrição/caixa
  postal" × as páginas novas desses recursos.

## Fontes (lidas em 29/11/2026)

Prefixo `developers.facebook.com/documentation/business-messaging/whatsapp`:

- [M1] `/calling/` — pré-requisitos, disponibilidade, os 5 países de fora, limites; changelog até 23/03/2026.
- [M2] `/calling/user-initiated-calls/` — `connect`/`terminate`, ações, 30–60 s, perdida = COMPLETED sem duração.
- [M3] `/calling/business-initiated-calls/` — a ligação da loja; sem permissão só Colômbia e México.
- [M4] `/calling/user-call-permissions/` — permissão, validade, limites.
- [M5] `/calling/call-settings/` — desligado por padrão, ícone, horário, caixa postal, baixa taxa de atendimento.
- [M6] `/calling/pricing/` — a do cliente grátis, pulsos de 6 s, janela de 24 h; tabelas de 01/04/2026, BRL desde 01/07/2026,
  atualização de 01/10/2026.
- [M7] a tabela CSV "Cost per minute in BRL … effective October 1, 2026" ligada em [M6] (linha Brazil).
- [M8] `/calling/faq/` — IA de voz, navegador, sem STUN/TURN, v17.0, sem verificação obrigatória, linha de crédito, latência.
- [M9] `/calling/sip/` — TLS, digest, cabeçalhos.
- [M10] `/calling/integration-patterns/` — proibição de PSTN, requisitos de mídia.
- [M11] `/calling/integration-examples/` — Asterisk, FreeSWITCH, Janus.
- [M12] `/calling/call-recording/` e `/call-transcription/` — grátis por ora, aviso em português, depois da ligação.
- [M13] `/embedded-signup/onboarding-business-app-users/` — coexistência: ligações "Not supported".
- [M14] `/messaging-limits/` — caminhos até 2.000.
- [M15] `/pricing/` — 1.000 mensagens de serviço grátis; vigência 01/10/2026.
- [M16] facebook.com/legal/Meta-Terms-for-WhatsApp-Business-Platform §4.7 (23/09/2026).
- [W1] whatsapp.com/legal/terms-of-service ("Effective Date: January 4, 2021").
- [E1] github.com/evolution-foundation/evolution-api, tag 2.3.8 (23/11/2026): `whatsapp.baileys.service.ts` linhas 1883–1899
  (ligação, `rejectCall`, `msgCall`) e 2116–2124 (`offerCall` esboço); `event.controller.ts:162`; `webhook.controller.ts`;
  `voiceCalls/useVoiceCallsBaileys.ts` (Wavoip).
- [B1] github.com/WhiskeySockets/Baileys, tag v7.0.0-rc.9: `src/Types/Call.ts`, `src/Socket/messages-recv.ts`, README.
- [A1] platform.claude.com/docs/en/about-claude/pricing — Haiku 5.5.
- [R] código do Regem: `backend/src/modules/whatsapp/whatsapp.service.ts:45`, `coexistencia-meta.ts`.

## Base de conhecimento (fato → fonte)

- Ligação do cliente na oficial é grátis → [M6]
- Ligação do cliente, atendida ou não, abre a janela de 24 h → [M6]
- O Calling vem desligado e exige limite de 2.000 → [M5][M1]
- Coexistência não tem ligação pela Cloud API → [M13]
- `connect`/`terminate`; perdida = COMPLETED sem duração → [M2]
- 30–60 s para atender → [M2]
- Caixa postal: áudio < 60 s, gatilho 0–30 s, recado chega como áudio → [M5]
- Não atender muito esconde o botão de ligar → [M5]
- Ligação da loja no Brasil: permitida, só com permissão → [M1][M3]
- Permissão temporária 7 dias; 1 pedido/24 h e 2/7 dias; 100 ligações/24 h; 4 sem resposta revogam → [M4]
- R$ 0,0556/min (0–50 mil min/mês), vigência 01/10/2026, pulsos de 6 s → [M7][M6]
- IA de voz permitida; a Meta entrega só o áudio bruto → [M8]
- Nada de PSTN em nenhum trecho → [M10]
- Sem STUN/TURN da Meta; o atendente pode atender no navegador → [M8]
- Gravação e transcrição grátis por ora, só depois da ligação → [M12]
- Evolution: `CALL`, `rejectCall`, `msgCall` só texto → [E1]
- Evolution `offerCall` é falso (id "123") → [E1]
- Baileys só recusa; não atende nem liga → [B1]
- Wavoip recebe o QR e age pela sessão da loja → [E1]
- Haiku 5.5: US$ 0,10 / 0,50 por milhão de tokens → [A1]
