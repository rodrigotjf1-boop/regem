# Regem — Plano: o marketing do Liame no Mister (PC11)

> **Aprovado pelo dono em 28/11/2026 ("aprovados"), com o protótipo P49** (`mockups/regem-mister-marketing.html`) e as decisões D-PC-40 a D-PC-49 como recomendadas. É a PC11 do plano de conteúdo do Liame (`liame/docs/plano-conteudo.md`), aprovado pelo dono em 28/11/2026 com as decisões D-PC-1 a D-PC-18 como recomendadas. As que valem aqui:
> - **D-PC-12:** o Liame envia; o Regem guarda; o Mister lê do próprio banco.
> - **D-PC-13:** quem vê é o presidente; o gerente, só se liberado e sem dinheiro.
> - **D-PC-14:** na fase 1, o Mister mostra e manda o link.
>
> As decisões do protótipo, D-PC-40 a D-PC-49, estão na seção 4.

## 1. O que é

O presidente da loja não precisa abrir o Liame para saber como vai o marketing. O Liame calcula, por código, nove blocos (A a I, §9.2 do plano do Liame) e manda ao Regem; o Mister responde quando o presidente pergunta ("como foram os posts da semana?"), põe um bloco no resumo da semana e avisa quando algo pede atenção. O Mister é IA (regra do dono de 25/11): recebe os números e as sugestões com o motivo de cada uma e conversa com eles, sem frase pronta.

**O que nunca vem:** dado de cliente (nome, telefone), texto de comentário ou de Direct, segredo ou token. Só números agregados, os links dos posts da própria marca e as sugestões.

## 2. O que já existe

- **A ligação Regem–Liame pelo clique:** a página de autorizar fica em `/integracoes/autorizar`, fora do menu. O servidor monta a página em `backend/src/modules/integracao-api/autorizacao-clique.tela.ts`, com as regras e os textos em `autorizacao-clique.regras.ts`.
- **A gestão das ligações:** em Configurações › Aplicativos conectados (`/integracoes`), só para o presidente e só na nuvem. Hoje não dá para tirar uma permissão só, apenas revogar a ligação inteira.
- **O Mister:**
  - as consultas de leitura (o mapa em `mister/mapa/mapa-do-regem.ts`, V81);
  - o resumo do dia e o da semana (F3.2, migration 420);
  - os avisos com "Vai para" (F1.2, migration 419);
  - o modelo `mister_aviso` para fora das 24 horas.

## 3. O que muda (PC11)

| Peça | O que entra |
| --- | --- |
| **Permissão** | `marketing.resumo.enviar` em `escopos.ts`, com o texto em `PERMISSAO_NA_TELA` e em `APLICATIVOS_DO_CLIQUE.liame.opcionais` (motivos e "sem elas"); um grupo novo na tela de autorizar, "O que o Liame envia ao seu Regem" (é a única permissão que grava no Regem); `VERSAO_DO_TEXTO` de 1 para 2; o texto no front (`TEXTO_ESCOPO`) e no e-mail aos presidentes |
| **Rota de entrada** | A primeira escrita do Liame no Regem: pelo acesso da loja, conferindo a permissão; o corpo com decorador em todo campo (V100), até 64 KB, com a versão do formato e os links só do endereço do Liame; idempotente pela ligação, o tipo (semana, dia, aviso) e a referência, vencendo o mais novo pela hora em que o Liame gerou; a mesma régua de acesso das outras portas (V75); a permissão retirada devolve um código próprio |
| **Tabela `marketing_resumo`** | `-- @cloud-only`, com RLS. Colunas: tenant, loja e ligação; tipo, referência e período; `gerado_em`; `recebido_em` com `clock_timestamp()` (V9); os blocos em jsonb; a situação do aviso. Índice único pela ligação, o tipo e a referência. A rotina apaga com 13 meses e 30 dias depois da revogação. O número da migration sai da `origin/main` |
| **Sync** | A tabela como `SO_NUVEM` no `sync-daemon.mjs` (V21) e as suítes de `modules/sync/` com Postgres; não pede `.exe` |
| **Mister** | A consulta `marketing_da_loja`, com a data de cada resumo e a régua da loja; os blocos C e D cortados no servidor para o gerente; a linha no `mapa-do-regem.ts` (V81), com a marca de valores em C e D (V124); os casos na avaliação de regressão; o bloco no resumo da semana (F3.2) |
| **Avisos** | O grupo novo "Marketing (Liame)" em `TIPOS_DE_AVISO`, com cinco tipos. O tipo é texto, sem migration. Os quatro do Liame chegam pela rota (abrem e fecham pela chave); o quinto ("o Liame parou de mandar o resumo") vem de uma rotina do Regem. Fora das 24 h, pelo modelo `mister_aviso` |
| **Telas** | "Mister na loja": o cartão "Marketing (Liame)" no Resumo; o grupo em Avisos e relatórios com os dois ajustes ("O gerente vê o marketing da loja dele" e "Marketing no resumo da semana"); "Parar de receber o resumo" na gaveta do Liame em Aplicativos conectados |
| **Fora do código** | A Política de Privacidade do Regem ganha o recebimento do resumo. O manifesto DMS e o `openapi.json` ganham a permissão e a rota (mudança aditiva; skill `mudanca-produto-dms`) |

## 4. Decisões do protótipo (aprovadas em 28/11/2026, todas como recomendadas)

| Decisão | Pergunta | Recomendação |
| --- | --- | --- |
| **D-PC-40** | Como a permissão nasce? | Opcional e desligada. O texto: "Resumo do marketing para o Mister · Mandar ao Regem o resumo do marketing: os números do plano de conteúdo, das postagens e das campanhas, as sugestões e os avisos. Sem dado de cliente." A versão do texto da autorização sobe |
| **D-PC-41** | Onde ela aparece na tela de autorizar? | Num grupo próprio, "O que o Liame envia ao seu Regem", porque é a única que grava no Regem. "O que o Liame não pode" ganha "Falar pelo Mister" |
| **D-PC-42** | Um resumo por quê? | Por loja ligada (cada loja tem a própria ligação). O presidente vê as lojas somadas; o gerente, só a dele |
| **D-PC-43** | Como o presidente libera ao gerente? | Um ajuste da empresa em Mister › Avisos e relatórios, desligado. Os blocos C e D são cortados no servidor. Quando o perfil por hierarquia chegar (decisão do dono de 13/11), o ajuste vai para ele |
| **D-PC-44** | Quais avisos? | O grupo "Marketing (Liame)" com cinco avisos, todos para o WhatsApp do presidente. Quatro vêm do Liame: conta desconectada, publicação que falhou, aprovação vencendo e plano acabando. O quinto é do Regem, "o Liame parou de mandar o resumo", e vai também ao suporte da DMS |
| **D-PC-45** | O marketing entra nos resumos? | Num bloco no fim do resumo da semana, com ajuste para tirar. O resumo do dia não leva |
| **D-PC-46** | Quando o número é velho? | O Mister sempre diz a data do resumo. Fica "velho" quando a atualização do dia passa de 36 h ou o resumo da semana passa de 8 dias; com 8 dias sem nada, abre o aviso |
| **D-PC-47** | De onde vem o link da tela do Liame? | Pronto do Liame. O Regem só aceita link do endereço do Liame |
| **D-PC-48** | Como parar de receber? | "Parar de receber o resumo", em Aplicativos conectados, tira só essa permissão; depois serve às outras opcionais |
| **D-PC-49** | Por quanto tempo se guarda? | 13 meses. Se a permissão sai ou a ligação é revogada, os resumos daquela ligação saem em 30 dias |

## 5. Entregas

Cada entrega nasce desligada; a migration vai à nuvem antes do merge; build dos dois lados antes do push.

| Entrega | O que faz | Migration |
| --- | --- | --- |
| **PC11a** | A permissão e a tela de autorizar, a rota de entrada, a tabela e o sync | 1 |
| **PC11b** | A consulta do Mister, o mapa, os casos da avaliação e o bloco no resumo da semana | 1 (os dois ajustes da empresa) |
| **PC11c** | Os avisos, as telas do Mister e o "Parar de receber o resumo" | — |

**Depende do Liame:** a PC10 (o conjunto dos blocos A a I e o envio) e a PC8 (a medida de cada item). A PC11a pode vir antes, com a rota recebendo e guardando; o Mister só tem o que mostrar depois da PC10.

## 6. Andamento

| Entrega | Situação |
| --- | --- |
| Plano e protótipo P49 | Propostos e aprovados pelo dono em 28/11/2026 ("aprovados"), com as decisões D-PC-40 a D-PC-49 como recomendadas |
| PC11a | Feita no ramo `feat/pc11a-resumo-marketing` (01/12/2026), **migration 541** (só nuvem; troca as travas de escopo: vai pelo SQL Editor antes do merge). A permissão `marketing.resumo.enviar` (na ligação nova, opcional e desligada, no grupo "O que o Liame envia ao seu Regem"; no "pede mais", sozinha em "O que muda" e liberada pelo "Liberar o resumo", como o P49 aprovou; "Falar pelo Mister" no "não pode"; texto da autorização na versão 2), a rota `POST /integracao/marketing/resumo` (só pela ligação; 403 `permissao-retirada` sem a permissão; até 64 KB; formato 1 com o campo desconhecido recusado; links só do Liame; o mais novo vence pela hora de geração), a tabela `marketing_resumo` (a chave é a loja ligada + o aplicativo + o tipo + a referência: o id da ligação muda a cada autorização) com a rotina da guarda (13 meses; 30 dias sem a permissão) e o sync (`SO_NUVEM`). O formato do corpo, para a PC10 do Liame seguir, está no `docs/openapi.json` e no manifesto |
| PC11b | Feita no ramo `feat/pc11b-mister-marketing` (05/12/2026), **migration 558** (só nuvem, sem `drop`: vai pelo MCP antes do merge). **Formato:** `seguidores_ganhos`, `visitas_perfil`, `objetivo.realizado` e os `pedidos` e `receita_centavos` de cada campanha aceitam `null` = o Liame ainda não mede (mudança aditiva; manifesto e `openapi.json` acompanham). **A consulta `marketing_da_loja`** (`mister-marketing.ts` e `mister-marketing.leitura.ts`): lê o resumo GUARDADO, nunca o Liame; cada resumo com a data ("geradoPeloLiameEm") e "velho" (dia > 36 h, semana > 8 dias, D-PC-46); `null` sai "não medido pelo Liame", nunca zero; o presidente vê as lojas somadas (com mais de 2 lojas recebendo, só os números principais de cada uma), o gerente só a dele; C e D cortados no servidor para quem não é presidente com "Ver valores" (e para o presidente com o PIN da sessão pendente), com a sugestão e a meta que falam de dinheiro; sem o Liame, sem a permissão ou esperando o primeiro resumo, diz qual dos três; os links do Liame vão em "abrir" (depois do filtro de saída), nunca à IA. Nasce desligada pela chave `MISTER_MARKETING=1` da distribuição. **O ajuste** "O gerente vê o marketing da loja dele" (desligado) e "Marketing no resumo da semana" (ligado), colunas novas de `mister_conversa_config`, lidos a cada uso (V130); a tela é da PC11c. **O mapa:** a rota de leitura `GET /api/v1/marketing/liame` (`le`, `valores`), com a mesma régua e o mesmo corte. **A avaliação:** os casos c141 a c148 (blocos, gerente sem C e D, gerente não liberado, velho, sem permissão, esperando). **O resumo da semana** ganha o bloco "Marketing (Liame)" no fim; o do dia não |
| PC11c | Feita no ramo `feat/pc11c-mister-marketing` (06/12/2026), **sem migration** (o tipo do aviso é texto; os ajustes são da 558). **Os cinco avisos** (`mister-avisos.regras.ts`, `mister-avisos-marketing.ts`, passo 14 da volta dos avisos), com os títulos e as descrições do P49: os quatro do Liame abrem pela chave (a loja + a referência do Liame), uma vez, e fecham como "Resolvido" quando o Liame manda a mesma referência fechada — a referência fechada não reabre; o quinto, "o Liame parou de mandar o resumo", abre com mais de 8 dias sem resumo (desde o último, ou desde a liberação), só pela loja com o acesso dela, e fecha quando um resumo chega. De fábrica, ao WhatsApp do presidente; o quinto também ao suporte da DMS. O "Vai para" do grupo só aceita presidente, gerente e suporte da DMS (a tela, o KDS e o Atendimento → 400); o gerente só recebe com "O gerente vê o marketing da loja dele", relido a cada entrega (sem ele, o aviso vai ao presidente). Texto fixo, com os números e as datas do Liame (V132) e o link só do Liame. A régua de AGORA a cada volta (V130): sem a permissão, a ligação revogada, o acesso vencido, a loja ou a empresa apagada → o aviso fecha calado; sem ler, nada fecha; acima de 20 abertos numa loja, o que ficou fora da leitura não fecha. Com `MISTER_MARKETING` desligada, os abertos fecham calados. **As telas:** o cartão "Marketing (Liame)" no Resumo do Mister (rota nova `GET /marketing/liame/cartao`; o servidor decide a situação e corta os pedidos de quem não é presidente com "Ver valores"), com os estados recebendo, sem resumo novo, esperando o primeiro, não liberado, Liame não conectado, carregando e erro; a linha "Marketing do Liame" em "O que o Mister faz"; o grupo em Avisos e relatórios com os cinco avisos ("do Liame"/"do Regem"), os dois ajustes e as faixas (desligado na instalação; o Liame sem a permissão). **"Parar de receber o resumo"** (D-PC-48): na gaveta do acesso em Configurações › Aplicativos conectados, o bloco "Envia ao Regem" com a hora do último resumo de cada tipo e o botão, com a confirmação; `POST /aplicativos-conectados/:id/parar-de-receber` (só o presidente) tira só `marketing.resumo.enviar` numa gravação condicional (o acesso revogado ou a única permissão → 409; outra permissão ou campo a mais → 400; repetido → `jaRetirada`), auditado (`integracao.permissao_retirada`, também no histórico do acesso); a porta responde 403 `permissao-retirada` na chamada seguinte e a guarda (D-PC-49) conta os 30 dias. A lista do que se tira é `PERMISSOES_QUE_A_LOJA_TIRA`: serve às outras opcionais depois. **Divergências com o P49:** em `docs/decisoes-design.md` §6 (06/12/2026). O Mister só tem o que mostrar depois da PC10 do Liame |
| AG3 (agentes) | **O plano acabando, mais cedo e com dois prazos** (D-AG-19 do plano dos agentes da DMS; 20/12/2026), **sem migration**. O Liame passa a mandar o aviso 14 dias antes do fim, com o campo novo `decidir_ate` (o último dia para pedir o próximo plano sem perder a folga das fotos e dos vídeos; só no `plano_acabando`, opcional — mudança aditiva, o formato segue o 1). O Mister **segura até 7 dias antes** do último dia (`DIAS_DO_AVISO_DO_PLANO`; ou até o dia de decidir, se ele chegar antes), sempre a partir das 9h da loja, e a mensagem diz os dois prazos; passado o dia de decidir, só o do fim. A volta do caso (o próximo pedido recusado ou que falhou) não espera os 7 dias. É o ponto de partida até a IA escolher a hora de cada pessoa. **Ordem:** este lado primeiro — a porta recusa campo que não conhece. |
| P55 | **O próximo plano pedido pelo Mister** (D-PC-97 a D-PC-102, aprovadas pelo dono em 21/12/2026 com as recomendadas), **migration 603** (só nuvem; troca as travas de escopo: vai pelo SQL Editor se o MCP recusar). Feita no ramo `feat/mister-pedido-plano-liame` (21/12/2026). A permissão `marketing.plano.atender`, a tabela `marketing_pedido_plano`, o aviso assinado `marketing.plano.pedido`, as três rotas da porta, o botão "Pedir um igual", o desfecho só a quem pediu, o lembrete do dia de decidir e o cartão em "Para você". Nasce desligado (`MISTER_PEDIDO_DE_PLANO=1`). Detalhe na seção 7 |

## 7. P55 — pedir o próximo plano pelo Mister

> Aprovado pelo dono em 21/12/2026 com as recomendadas, D-PC-97 a D-PC-102 (o plano de conteúdo do Liame). Este é o lado do
> Regem; o lado do Liame (buscar, montar e responder) é do Liame.

**O caminho.** O aviso "o plano acaba em N dias" (AG3) ganha o botão **"Pedir um igual"**, no WhatsApp e em "Para você" — o
mesmo botão (`pla:i:<aviso>`). Só o presidente (D-PC-97), com a régua de agora. O Regem monta o pedido do resumo mais novo da
loja (`pedidoIgual`): o período seguinte ao plano de agora, do mesmo tamanho, os mesmos `planejados` de cada formato, o mesmo
objetivo e o mesmo produto em destaque; nunca a conversa (D-PC-98). Guarda em `marketing_pedido_plano` (um aberto por loja) e
manda ao Liame o aviso assinado `marketing.plano.pedido` — só o gatilho: `{ tipo, id, loja_id }`, `webhook-id`
`pedido-plano-<id>`, pelo endereço que o Liame registrou em `PUT /integracao/webhook`. Sem endereço, o Liame acha o pedido pela
lista; o aviso tenta de novo em 5 minutos.

**A porta** (só pela ligação da loja, com `marketing.plano.atender`; sem ela, 403 `permissao-retirada`):

| Rota | O que faz |
| --- | --- |
| `GET /api/v1/integracao/marketing/pedidos-de-plano` | Os abertos da loja (aguardando ou buscados, no prazo). Lê, não marca. |
| `GET /api/v1/integracao/marketing/pedidos-de-plano/{id}` | Um pedido. A primeira busca marca "buscado" e dá mais 1 hora para responder (uma vez). Outra loja ou número torto: 404 `pedido-nao-encontrado`. Passou do prazo: 410 `pedido-vencido`. |
| `POST /api/v1/integracao/marketing/pedidos-de-plano/{id}/resposta` | `{ situacao: pronto \| nao_deu \| ja_havia, motivo?, plano?: { inicio, fim, postagens, custo_usd, fotos_faltando, decidir_ate, link }, quem_pediu?, pedido_em? }`. O campo desconhecido: 422 `formato-invalido`; acima de 8 KB: 413; a mesma resposta: a mesma, com `Idempotent-Replayed: true`; outra: 409 `resposta-em-conflito`; depois do prazo: 409 `pedido-vencido`. O motivo do `nao_deu` vem da lista fechada (`montagem_falhou`, `limite_do_mes`, `limite_de_custo`, `formato_desligado`, `conta_desconectada`, `funcao_desligada`, `outro`); o link, só do Liame. |

**O desfecho.** Só a quem pediu (D-PC-102), conferido antes de dizer (a pessoa ainda presidente; no pronto e no já havia, o
acesso do Liame ainda com a permissão). Pronto: as postagens, o período, o custo e quantas fotos faltam, com o link. Não deu: a
frase do Regem para o motivo, com "Pedir de novo", "Lembrar amanhã" (às 9h da loja) e "Deixar para lá". Vencido (D-PC-100):
"o Liame não respondeu", com "Pedir de novo" e "Lembrar amanhã". Fora da janela de 24 horas, na pausa ou segurado pelo teto da
conversa: fica só em "Para você" (o cartão `plano:<id>`). O plano pronto sem aprovação é lembrado uma vez, no dia de decidir,
às 9h da loja (D-PC-101); aprovado antes (o resumo mais novo já mostra o plano novo), não.

**Como ligar.** Nasce desligado. Na nuvem, a variável `MISTER_PEDIDO_DE_PLANO=1` no serviço `regem-api` do Dokploy liga o botão e as
rotinas do Mister. A loja também precisa liberar a permissão no Liame (a ligação nova, ou o "pede mais" com "Liberar os pedidos
de plano"). A migration 603 vai na nuvem antes do merge. Para desligar: tirar a variável (o que já foi pedido segue pela porta;
o Mister para de pedir e de contar).

**Fase seguinte** (não entra agora): a conversa livre ("igual, mas com mais vídeo e só até 28/02") — os campos pela IA, com
"Pedir assim / Mudar mais / Desistir" (o "Mudar antes" do protótipo); o formato desligado no Liame ("Pedir sem Story"); e o teto
de custo antes de pedir ("Pedir com as minhas fotos"). O ponto de entrada está marcado em `MisterPedidoPlanoService.pedir` (o
`campos` já aceita um pedido que não seja o "igual").
