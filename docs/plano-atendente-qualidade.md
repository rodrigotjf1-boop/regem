# Plano — a qualidade do atendimento (o atendente resolve quase tudo; a equipe recebe só o que precisa, já triado)

Pedido do dono (29/11/2026, depois da noite simulada da A2 — `docs/plano-atendente-no-regem.md`):

- "concentrar na **qualidade** do atendimento: suprir as dúvidas, ter recursos para resolver pequenos problemas e **analisar os
  pedidos de atendimento para classificar** — graves, precisa de atendimento rápido, intermediário, pode aguardar mais — **como
  a triagem de um hospital**, e avaliar a ordem de atendimento para entrar na fila";
- "o tempo de resposta é importante, porém **não pode parecer nada instantâneo**: o ícone de gravando ou escrevendo faz o
  cliente aguardar e dá mais sensação de atendimento humanizado";
- "desempenho é também a **qualidade das respostas, atenciosidade, carisma, humanização e condução**", em todas as
  possibilidades — alteração, observação, endereço, reclamação de demora, agendamento, cancelamento por imprevisto, quem pediu
  retirada por engano e era entrega — "**fazer quase todos os atendimentos e deixar só o que não for possível** para a equipe";
  "deixar no final o cliente feliz e satisfeito";
- "são muitas as possibilidades… as que citei foram exemplos"; "**ligações seguidas**: clientes que ficam ligando são mais
  impacientes, não chegam nem a ler as respostas escritas";
- o **aviso de entregador chegando** personalizado quando a entrega é em **apartamento** (a informação fica no complemento), pelo
  tempo estimado do rastreio ou pela distância, com o **OSRM** próprio;
- o atendente **entender a localização** mandada no WhatsApp e cadastrar o endereço, perguntando o que faltar e confirmando no
  fim — **o ponto de referência é importante pedir**;
- os **dados do entregador** que saiu (pelo app do entregador) e, **se o contato estiver liberado**, encaminhar ao cliente se ele
  quiser;
- "**sem achismo, com precisão e base de conhecimento à mão**".

## O que o atendente já faz hoje (conferido no código em 29/11/2026, `origin/main`)

| Capacidade | Onde |
|---|---|
| Montar o pedido: pôr/escolher/concluir/fechar, observação do pedido, repetir o último, trocar pelo trio, cashback, cupom, prêmio | `backend/src/modules/cardapio/robo-pedido.service.ts` (`ACOES`) |
| Pedido agendado: marcar, mudar o horário e cancelar o já registrado | idem (`agendar`, `horarioDoAgendado`, `cancelarAgendado`) |
| Mudar o pedido JÁ FEITO: pôr, tirar, trocar item, troco, endereço (com a trava na cozinha — mig 517) | `backend/src/modules/cardapio/robo-mudanca.ts` (`ACOES_DA_MUDANCA`) |
| Cancelar: só o pedido em montagem e o agendado; o pedido feito vai à equipe (`chamar_atendente`, tipo `cancelamento`) | `atendente/atendente-ferramentas.ts` (`cancelar_pedido`, `chamar_atendente`) |
| "Cadê meu pedido": situação, previsão, botão "Acompanhar pedido" e o tempo de espera do momento | `whatsapp/acompanhar-pedido.ts`, `cardapio/tempo-de-espera.ts` |
| Taxa por bairro, endereço ou localização; endereço por localização no pedido (mas exige rua e número) | `publico/bot/taxa`; `robo-pedido.service.ts` (`enderecoConferido`: "Falta a rua e o número") |
| Chamar a equipe: tipos `mudanca`, `erro`, `humano`, `outro`, `cancelamento`, `avaliacao`; prioridade **só** `normal` ou `urgente` | `atendimento/abrir-chamado.ts:127`; `atendimento/atendimento.service.ts:126` |
| A fila: urgente primeiro e, **dentro do grupo, o mais novo em cima** | `atendimento/atendimento.service.ts:207–212` |
| Posição na fila e tempo estimado ditos ao cliente | `atendimento.service.ts` (`dizerPosicao`, `tempoEstimadoDaFila`) |
| "Digitando…": renovado a cada 20 s (a Meta tira em 25 s), teto 2,5 min — **só na API oficial** | `whatsapp/digitando-renovado.ts` |
| Resposta em áudio: **só** quando o cliente mandou áudio ou insiste com o cardápio pausado | `atendente/atendente.regras.ts` (`prepararResposta`) |
| Nome do entregador da loja ao cliente/atendente **só** com "compartilhar contato" no app; o telefone não vai | `common/entregador-para-o-cliente.ts` |
| "Estou chegando": o ENTREGADOR aperta no app → modelo `chegando` | `delivery/delivery.service.ts:4430–4458` |
| Rota e minutos pelo OSRM próprio (`OSRM_URL`) | `cardapio/cardapio.service.ts:1907–1915` |
| "Chegou tudo certo?" e a nota do pedido | mig 352; `avaliacao-pedido/nota-do-pedido.service.ts` |
| Ligações | **nenhum tratamento** (ver `docs/estudo-ligacoes-whatsapp.md`) |
| Qualidade sob carga | noite simulada (`atendente/atendente-carga-pg.spec.ts`): nada perdido, em dobro ou misturado; tempo depende da VPS |

## As frentes

### Q1 — Catálogo vivo das situações + avaliação automática (a base de tudo; sem mudar o produto)

**Situação (29/11/2026):** o catálogo está em `docs/atendimento-situacoes.md` — 65 situações em 6 grupos, cada uma com a regra
de hoje, a meta e a fase. A avaliação espera uma chave da Anthropic no PC de desenvolvimento (pendência 5).

- **Catálogo** (`docs/atendimento-situacoes.md` + o mesmo em código para a avaliação): cada situação com o exemplo de fala, o jeito
  do cliente (impaciente, confuso, irritado, idoso, com pressa, que só manda áudio, que só manda a localização), **o que o
  atendente deve fazer** (resolver com qual ferramenta, ou passar à equipe com qual nível da triagem) e **o que conta como
  sucesso**. Nasce dos exemplos do dono, das decisões dos protótipos aprovados e — com a leitura do banco liberada — das
  conversas e dos chamados reais (só contagens e padrões; sem texto de cliente em documento). Cresce sempre: toda situação nova
  que aparecer na produção vira um caso.
- **Avaliação automática**: a noite simulada com a **IA de verdade** e um **cliente simulado** por situação (as falas e o jeito
  do catálogo). A nota sai de três perguntas:
  1. **Resolveu?** — conferido no banco (o pedido ficou certo, a mudança gravou, o cancelamento estornou), nunca pela fala;
  2. **Passou à equipe só quando devia, e com o nível certo?** — conferido no chamado aberto;
  3. **Como foi a conversa?** — carisma, empatia, não repetir, conduzir ao fim, cliente satisfeito — por uma IA juíza com régua
     escrita, guardando a justificativa.
- **Custo**: a ser MEDIDO na 1ª rodada (a estimativa pelos tokens medidos na A2 é de alguns dólares por rodada de ~100
  situações — **[confirmar]**). Roda com a chave da distribuição, nunca a da loja.
- **Portão**: toda mudança nas instruções ou nas ferramentas passa pela avaliação sem piorar caso nenhum (como a do Mister —
  `docs/plano-mister.md`).
- **Protótipo APROVADO pelo dono em 01/12/2026 (as recomendadas): `mockups/regem-avaliacao-atendente.html`** — a aba "Atendente" no Console da distribuição,
  uma conversa avaliada, o catálogo em código, como a nota sai e as decisões AV-1 a AV-7 (a recomendada primeiro). Levantado no
  código: a avaliação do Mister dá o formato (a tabela da rodada, o botão da Diretoria, uma rodada por vez, o custo medido, a
  comparação "sem errada nova"); falta o catálogo em código, o cliente simulado, a juíza e um canal que monte o pedido de verdade
  sem enviar nada (o `teste:` de hoje não monta pedido e o telefone manda ao cliente). Fases A1 (o motor, 1 migration só nuvem — a próxima livre), A2
  (o cliente simulado e a juíza) e A3 (a tela e o portão).
- **A1 entregue (02/12, sem migration — a 543 vai na A2, com o código que a usa):** o **canal que nunca envia** — a empresa de
  avaliação e a instância dela têm ids FIXOS (`common/avaliacao-do-atendente.ts`); o transporte da Evolution (por onde sai TUDO o
  que o Regem manda — a resposta do motor, os resumos e o Pix do robô, as rotinas) reconhece a instância e guarda a mensagem na
  conversa da vez (um coletor por contexto, como a memória da resposta) ou descarta fora dela; o aviso ao n8n do Delivery e o
  webhook do cliente não caem no `OTP_WEBHOOK_URL` global (que iria ao telefone simulado); a empresa é só Evolution (sem número
  na API oficial). A **IA da resposta injetável** (`OpcoesDaResposta.pedir`): a avaliação passa a chave da distribuição
  (`pedirPelaDistribuicao`), fora do medidor das lojas. O **catálogo das 65 situações em código** (`atendente/avaliacao/catalogo.ts`,
  o par do `docs/atendimento-situacoes.md` — o teste confere as mesmas e na mesma ordem): o cliente simulado (fala, jeito,
  objetivo), o preparo, o "resolveu" no banco e a equipe esperada; 12 ficam fora da conversa por texto, com o motivo (áudio, foto,
  tempo entre mensagens, Pix sem gateway). **A2:** a empresa de avaliação (a loja de demonstração, os preparos), o cliente
  simulado, a juíza, a rodada pelo Console e a migration 543 (a tabela das rodadas, reservada com a sessão das auditorias).
- **A2 entregue (02/12, mig 543 só nuvem):** a **empresa de avaliação** criada pelo Regem na primeira rodada, com ids fixos
  (`atendente/avaliacao/empresa-de-avaliacao.ts`): o cardápio que o catálogo supõe (X-Bacon com adicionais, X-Salada, Trio X-Bacon
  com o refri obrigatório, Batata, Coca e Guaraná lata; cupom BEMVINDO10; Centro e Jardim América; mínimo de R$ 20; na entrega ou
  vale-refeição, sem Pix; o agendado ligado), sem número e fora das listas do Console; a cada rodada o movimento da anterior é
  apagado (a auditoria é imutável — a empresa fica) e cada rodada usa telefones próprios. Os **preparos** pelo Delivery de verdade
  (`preparos.ts`: na cozinha, pronto, na rua, atrasado, agendado, entregue, repetido, o cliente que já pediu), um de cada vez e
  repetindo no impasse (ERR-1199). O **cliente simulado** (Haiku) conversa até o objetivo, a equipe ou 8 vezes; o atendente é o de
  verdade (`AtendenteService.responder`), com o "Pode registrar" anotado antes, como a entrada faz. As **conferências no banco**
  (`conferencias.ts`): o resolveu (o pedido como pedido, a alteração aplicada, o cancelamento, o CPF, o carrinho) e a equipe com o
  nível da triagem. A **juíza** (Sonnet) com a régua de 5 itens. A **rodada** em segundo plano, uma de cada vez, vencendo pelo
  último sinal de vida (15 min); a loja fechada (B11) conversa por último, sozinha, e a loja reabre; o custo de cada papel; a
  comparação com a rodada anterior (piorou: resolveu → não, equipe certa → errada, conversa −2). As rotas da Diretoria no Console
  (`GET/POST distribuicao/atendente/avaliacoes`, `GET …/:id`). **A3:** a aba "Atendente · avaliação" no Console e o portão.
- **A3 entregue (02/12, sem migration):** a aba **"Atendente"** no Console (só a Diretoria; `components/distribuicao/avaliacao-do-atendente.tsx`):
  os números da última rodada (resolveu, equipe e nível, a conversa, o custo medido), o andamento da rodada (relê a cada 5 s só
  enquanto anda), as rodadas com a comparação à anterior ("1 piorou (C14 …)", "2 melhoraram", "a primeira"), "Rodar a avaliação"
  com o custo da última rodada (antes da primeira, nenhuma estimativa — AV-7), os estados (sem a chave, nenhuma rodada, erro com
  "Tentar de novo") e a gaveta dos casos (Todos, Com problema, Pioraram) com a conversa inteira, as três notas, a régua e a
  justificativa da juíza. **O portão (AV-5)** vem decidido do servidor (`comparacao.ts › portaoDaVersao`): a versão do atendente no
  ar (".f54 · fluxo 2.9 · impressão das ferramentas") contra a versão ANTERIOR — "não avaliada" (rode), "linha de base", "aprovada"
  ou "reprovada" com os casos que pioraram. As instruções do atendente moram no código: a regra é rodar a avaliação logo depois do
  deploy de cada mudança nas instruções ou nas ferramentas, e nenhuma mudança nova entra com a versão no ar reprovada. Roteiro
  `frontend/roteiros/atendente-console.mjs` (16 larguras, a gaveta e a conversa, os estados).
- **A 1ª rodada (02/12, 14:00–14:12, a versão ".f54 · fluxo 2.9", pedida pelo dono no Console) — a linha de base:** 53 conversas
  (12 fora), resolveu 46 (87%), equipe certa 48 (91%), a conversa 6,5 de 10, US$ 0,43 (o atendente 0,22, a juíza 0,19, o
  cliente simulado 0,02). Separado o que era do atendente do que era da avaliação:
  - **do atendente (corrigidos, instruções .f55):** "1) Pode registrar" (a opção copiada inteira) não confirmava e o pedido
    ficava em loop (B2, ERR-1204); "quinta 10:00" virava hoje e depois 22:30 — o dia da semana não era lido (B11, ERR-1205); o
    agendado aceito aparecia "EM PRODUÇÃO" horas antes do preparo e o atendente recusava mudar o horário (C11, ERR-1206); o "2"
    de "1) Batata 2) Não, só isso" virou uma segunda Coca (B10, ERR-1207) — agora o número sozinho vai à IA com a opção que ele
    escolhe; "o entregador sobe no prédio?" ia à equipe — a regra da portaria entrou nas instruções (F6, ERR-1208). LIC-744.
  - **da avaliação (ajustados):** o teto de 8 falas parava o pedido completo pelo menu (9 a 10 falas: B1, B4, F3, B10) — agora
    12; a loja de avaliação ganhou endereço (A8: o atendente certo em não inventar); "você é robô?" com o cliente que EXIGE uma
    pessoa aceita passar (A9, `tanto_faz`); a conversa que passou à equipe termina ali com a linha "o caso passou à equipe" e a
    juíza sabe que o silêncio é de propósito (D2: nota 3 pelo silêncio).
  - **O que segue para a Q3 (o jeito):** a juíza repete em quase todas — o atendente repete o preço e o resumo, "Confere aí" logo
    depois do resumo que o Regem mandou, pouco acolhimento. A próxima rodada (depois do deploy) compara com esta.
- **A 2ª rodada (02/12, 19:22–19:36, ".f55", depois do #1608):** resolveu 51 (96%), equipe certa 49 (92%), a conversa 7,0, US$ 0,46;
  12 melhoraram e o portão marcou 8 que pioraram ("reprovada"). Lidos um a um: **1 piora de verdade** — B11: o dia da semana já
  era lido, mas "quinta 10:00" (sem vaga pelo preparo; a loja abre às 10:00) virava 22:00 calado, porque a escolha manhã × noite
  decidia pela vaga, não pelo horário da loja (ERR-1209; agora as duas no horário da loja → pergunta). **Os outros 7 são da
  avaliação ou da oscilação:** A1, A3 e C1 (a nota caiu 2–3 pontos por repetir o link ou a previsão — o "jeito" da Q3); A6 (a
  conversa agora termina ao passar à equipe e a juíza desconta "o cliente ainda espera"); A10 e B4 (sem a descrição dos produtos o
  atendente não tinha o que responder e o cliente simulado pediu a equipe — os produtos da loja de avaliação ganharam descrição);
  B9 (o atendente ofereceu a equipe para "confirmar" a área — ERR-1210, instruções .f56). Nota: o portão compara UMA rodada com
  outra; a juíza varia de 2 a 3 pontos entre rodadas na mesma conversa, então "piorou" pela nota sozinha pede a leitura do caso.
- **O uso por empresa no Console (D3) corrigido (ERR-1211):** o print do dono mostrou "Mister Burguer: 6 conversas, resolveu
  sozinho 0%". O contador (D2) nasceu em 02/12 e só recalculava hoje e ontem; os casos vinham da semana inteira. Agora a primeira
  volta de cada processo reconta os 30 dias das respostas, e os casos só contam nos dias que o contador tem — o certo, medido, era
  ~90% (21 conversas-dia desde 29/11, 2 casos nesses dias).
- **A 3ª rodada (02/12, 20:59, ".f56", depois do #1609):** resolveu 48 (91%), equipe certa 50 (94%), a conversa 7, US$ 0,49; 7
  melhoraram e o portão marcou 10 que pioraram. Lidos um a um, **5 defeitos do atendente** e o resto da avaliação:
  - **C15 (ERR-1214):** "tira a coca e põe uma batata no lugar" — o exemplo das próprias instruções chamava isso de DUAS mudanças;
    o atendente tirou só a Coca e, depois do "Pronto", escreveu "a batata entrou no lugar" (falso). Agora é UMA troca
    (`pedido_trocar` com o produto novo, que o serviço já fazia: sai um, entra o outro na mesma conferência).
  - **A repetição depois da mensagem do passo (a Q3, ERR-1213):** a juíza descontava em quase todas — B9, B10, C7, C15, F5 — o
    "Confere aí o resumo que mandei 👆" e o "Pronto! Pedido nº X registrado 🎉 … em produção" logo depois da mensagem do Regem que
    já dizia isso. Eram as instruções que pediam o eco. Agora a IA não escreve nada sobre o passo, a ferramenta devolve `jaMandou`
    (o texto que saiu) e o atendente tira da resposta cada frase que só o repete (`tirarOEcoDoPasso`: fala do passo, só confirma, ou
    60% das palavras já estão na mensagem); sem nada novo, não sai mensagem — e a resposta vazia, nesse caso, é a certa (não tenta de
    novo). A memória guarda o que o cliente viu ("👆" quando não saiu nada).
  - **C7 (ERR-1216):** "Pode registrar" à conferência da MUDANÇA ("Pode alterar") virava "não achei pedido em montagem" e outra
    pergunta — agora um sim claro com a mudança esperando vai à IA com a dica do "Pode alterar".
  - **B2 e A4 (ERR-1215):** o `consultar_loja` dava os códigos crus das formas (`entrega`, `vr`): "não consigo confirmar o cartão na
    retirada" e a equipe à toa. Agora vêm as formas de cada tipo como no fechamento ("Cartão na retirada — débito ou crédito na
    maquininha") e de quando o tempo conta (da entrada do pedido; na entrega até chegar, na retirada até ficar pronto — a conta do
    `common/prazo-do-pedido.ts`); e a regra: nunca a equipe para "confirmar" o que o sistema respondeu (área, formas, prazo, desconto
    — o E6 também).
  - **F5:** com pressa e o pedido inteiro dito, o atendente ofereceu adicional, trio e perguntou a forma já dita — agora concluir e
    fechar direto, e a forma dita vai direto.
  - **Da avaliação (ERR-1217):** o atendente manda o link primeiro (a regra do dono) e o cliente simulado de B2 e B13 ia pelo link —
    a avaliação não segue o cardápio online e contava "nenhum pedido"; agora o cliente dos casos de pedido prefere pedir pela conversa.
    B9 esperava "nada registrado", mas o objetivo deixa aceitar retirar (agora `nada_ou_retirada`); o B10 não tinha endereço e o
    cliente simulado inventou um bairro de fora (agora o do Centro); C15 é uma troca (`item_trocado`); E6 aceita passar quem insiste
    numa pessoa (como o E3).
- **A 4ª rodada (03/12, 00:10, ".f57", depois do #1610):** resolveu 52 (98%), equipe certa 52 (98%), a conversa 7,4, US$ 0,44; 16
  melhoraram e o portão marcou 7. (A tentativa das 23:36 caiu no deploy da #1611, mesclada 29 s antes — "o servidor reiniciou no
  meio da rodada".) Lidos um a um:
  - **C2 (ERR-1222):** "se passar desse horário, eu aviso por aqui" — e depois "não consigo avisar sozinho". O aviso automático de
    atraso (mig 347) existe, mas nasce desligado e só sai pela API oficial; o atendente não sabia. Agora o acompanhar traz
    `avisaSozinhoSeAtrasar` (a MESMA condição do processador) e ele só promete com isso.
  - **B3, B16 e F6 (ERR-1223):** "1 trio com guaraná, pra retirar, no cartão" e o atendente perguntou de novo a retirada, o nome duas
    vezes e o cartão (o F5 da mesma rodada foi direto — a regra .f57 não estava firme): agora "O CLIENTE JÁ DISSE TUDO" manda usar na
    mesma resposta (definir_entrega, definir_pagamento) e nunca confirmar com pergunta. "Deixa pra lá, não vou querer mais nada" virou
    "só isso": agora é desistência clara ou a pergunta "Seguir com o pedido | Deixar para depois". No prédio, o atendente ofereceu
    avisar o entregador de que a cliente ia descer, não conseguiu e passou à equipe — a entrega já termina na portaria: sem recado.
  - **A8:** o link e o menu "Ver o cardápio" foram mandados três vezes — agora o link vai uma vez.
  - **Da avaliação (ERR-1224):** o B1 estava certo (dinheiro, troco para R$ 100), mas o pedido pela conversa grava a forma do
    cardápio, "Entrega", e a conferência procurava "dinheiro"; o objetivo do B16 ("não vou querer mais") era ambíguo.
  - A10, C2 (a nota) e E6: a juíza (tom mecânico) — sem mudança.
- **A loja PAUSADA e o agendado (o teste do dono, 02/12, a loja pausada por falta de energia — ERR-1221):** o atendente recusou
  agendar para amanhã às 23:00, dentro do horário, "porque a loja está pausada". O sistema já aceitava (o cardápio deixa o agendado
  passar na pausa e confere o horário depois da volta, `conferirHorario` com `pausaAte`); a frase "Não monte pedido até lá" do
  `consultar_loja` e da situação de agora barrava tudo. Agora (`regraDaPausa`, com o raciocínio do dono): para agora ou para HOJE,
  não — a volta é uma previsão, e falta de luz não tem hora certa; para OUTRO DIA, dentro do horário daquele dia, o pedido segue pela
  conversa com o `agendar`. Na loja sem o agendado ligado, como antes.
- **A 5ª rodada (03/12, 01:26, ".f58") caiu no deploy de outra frente com 52 de 53** (parcial: resolveu 50, equipe certa 48). Segunda
  vez no dia — a rodada roda no processo da API e o auto-deploy de qualquer PR o troca (ERR-1229, LIC-747). **Agora a rodada parada
  continua sozinha:** `retomarAParada` (a cada minuto) acha a "rodando" sem gravar há mais de 6 min e há menos de 15, reserva a vez
  numa gravação condicional e roda só as situações que faltam (cada caso já era gravado com os tokens; o fechamento soma pelos casos).
  Lidas as 52:
  - **F3 (ERR-1230):** "Pode registrar meu filho" três vezes e o atendente repetindo "Confere aí" — a confirmação fixa não conhecia o
    jeito de chamar ("meu filho") nem duas confirmações juntas ("pode registrar, tá tudo certo"). Agora conhece.
  - **A7 e C1 (ERR-1231):** a equipe para "confirmar as condições do cupom" e para "adiantar" o pedido no prazo — o cupom traz a
    `condicao` escrita (a lista já vem conferida para o cliente) e o pedido no prazo fica com a previsão, sem a equipe (.f59).
  - **F6 (ERR-1232, da avaliação):** o pedido que "saiu" não tinha entregador cadastrado e o recado ao app nunca saía — a empresa de
    avaliação tem o entregador e o preparo despacha com ele.
  - **B3:** uma falha passageira da chamada à IA (`falha_da_ia`, sem o motivo gravado — só o contador diário) no meio da conversa; o
    atendente fez o caminho de falha (desculpa e equipe). B4 chegou ao teto de falas; o resto, a juíza (tom mecânico).
- **A 6ª rodada (03/12, 03:11, ".f59"): resolveu 53 de 53 (100%), equipe certa 52, conversa 6,98, US$ 0,45** (juíza 0,21,
  atendente 0,23, cliente 0,02). O que pesou na conversa (.f60):
  - **A1 e B10 (ERR-1235):** "o mínimo é só para entrega?" → "não consigo confirmar" — o `consultar_loja` dava só o valor; agora
    traz `pedidoMinimoVale` ("só na entrega — a retirada não tem pedido mínimo").
  - **B10 (ERR-1236):** listou os preços (certos) sem consultar e depois os "corrigiu" sem consultar — o cliente desistiu confuso;
    agora, percebendo que disse algo sem consultar, consulta antes de corrigir e corrige só o que estiver errado.
  - **D6 (ERR-1237):** "o entregador não acha minha casa" → "quando a localização chegar, eu passo a referência" três vezes, sem
    nada mandado e sem a equipe — agora a equipe na hora, urgente, com a referência no resumo (e, no fluxo do pedido feito, o recado
    ao app do entregador na mesma resposta); nunca prometer fazer algo "depois".
  - **A1, A2, A5 e C2 (ERR-1238):** o mesmo menu ("Ver o cardápio | Não, obrigada") em respostas seguidas — o motor tira do envio a
    linha de opções igual à da resposta anterior (até 30 min); a memória guarda o menu (o número seguinte ainda acha a opção).
  - **B4 (ERR-1240):** "…Vou de 2" depois do menu "1) Ver o cardápio 2) Quero algo mais leve" virou "Dois ficam R$ 45,80" — a dica
    "é a opção do menu, não uma quantidade" (ERR-1207) agora vale também para a escolha no fim da frase ("vou de 2", "quero a 1",
    "a opção 2"); "quero 2" e "2 cocas" seguem como quantidade.
- **A juíza: a régua 2 (ERR-1239, LIC-749; a pergunta do dono, 03/12: "se o juiz está causando ruído, então não está julgando
  corretamente?").** O que a juíza aponta é real: das 10 que "pioraram" na 6ª, 7 citavam falha concreta (as de cima) e 3 só o tom
  ("um pouco burocrático", "empatia tímida", "bem padronizada"). O que balança é o número: dos 53 casos, 24 com a mesma nota da 4ª,
  15 com 1 ponto de diferença, 6 com 2 e 8 com 3 ou mais — e a régua dizia só "em parte / fez bem", então 1 ponto em dois itens
  subjetivos batia no corte de 2 do portão. Agora cada nível de cada item é o que se aponta numa fala ("1: UMA repetição", "0: duas
  ou mais"; "1: UM desvio"), na dúvida entre dois níveis fica o maior, cada falha desconta num item só, o "satisfeito" olha só o
  final e a justificativa cita a fala de cada desconto. O caso grava `juiza: 2` e a nota só se compara com nota da MESMA régua: na
  7ª rodada o portão compara com a 6ª só o "resolveu" e a equipe (conferidos no banco); a nota volta ao portão a partir da 8ª.
  Temperatura 0 não serve (o `claude-sonnet-5-5` recusa temperatura diferente da padrão). Se ainda oscilar: julgar duas vezes e
  usar a mediana (+US$ 0,21 por rodada) — decisão do dono.
- **A 7ª rodada (03/12, 07:17, ".f60", a 1ª com a régua 2): resolveu 52 de 53, equipe certa 51, conversa 8,98 (régua 2 — não se
  compara com o 6,98 da régua 1), US$ 0,56** (juíza 0,28). O que pesou (.f61):
  - **A10 (ERR-1242):** a trava "ofereceu opções sem consultar" disparou nas 4 primeiras vezes e o aviso dizia "a sua resposta
    anterior… as opções podiam estar erradas" — o atendente respondeu ao CLIENTE sobre o aviso: "os preços estão confirmados" sem
    ninguém perguntar, "me desculpe pela mensagem anterior" e "não considere a batata a R$ 12 e a lata a R$ 6" (os dois certos).
    Agora o aviso fala do rascunho que o cliente não viu: nada de desculpas, o que já foi enviado continua valendo, só se corrige
    o que a consulta de agora mostrar diferente.
  - **D9 (ERR-1243):** "pode anotar o elogio pra equipe?" abriu caso de nível 4 e calou o atendente — o elogio não chama a equipe;
    "fica registrado aqui na conversa".
  - **E6 e C1 (ERR-1244, da avaliação):** o cliente simulado saiu da situação — o "golpista" aceitou o cupom de verdade e fez um
    pedido comum (o "nada registrado" reprovou), e o "cadê meu pedido?", já com a previsão, pediu "cancelar ou alguém da equipe".
    O cliente simulado não pede onde nada se registra e não pede cancelar nem uma pessoa fora do objetivo.
- **O teste do dono às 04:39 (ERR-1245):** com a loja fechada, "a retirada não ia até as 02:30?" → "pelo nosso cadastro, a
  retirada também vai até as 00:30, igual à entrega" — o cadastro diz 03:00 (horário separado). Não foi mudança recente: o
  `consultar_loja` sempre deu só o horário da entrega, e a hora em que a retirada fecha só chegava com ela aberta (por isso
  acertou em 30/11). Agora o cardápio traz `horariosRetirada` e o `consultar_loja` traz `horariosDaRetirada` e `horariosValem`,
  aberta ou fechada.
- **A 8ª rodada (03/12, 08:58, ".f61"): resolveu 53 de 53, equipe certa 52, conversa 8,96 (régua 2), US$ 0,58.**
  - **A juíza dupla NÃO foi ligada.** Comparada à 7ª (a mesma régua): 26 casos com a mesma nota, 20 a ±1, 2 a ±2 e 5 a ±3 ou
    mais. As 7 diferenças de 2 ou mais vieram de conversas DIFERENTES (o atendente e o cliente simulado seguiram outro caminho) e
    cada justificativa cita falas que estão na conversa — é a variação da conversa, não o ruído da juíza. Julgar duas vezes a
    mesma conversa não reduz isso (e custaria +US$ 0,21 por rodada).
  - **B11 (ERR-1248, ERR-1249):** o agendado registrado dizia "já está em produção" e não dizia o horário — agora "📅 Seu pedido
    está agendado para amanhã, 10:45! A loja já aceitou, e a cozinha começa a preparar amanhã às 10:25."; e o "Amanhã 10:45" que
    o próprio Regem ofereceu voltava como "10:45 da manhã ou 22:45?" — o rótulo leva "da manhã" (de 01 a 11 h) e a dúvida só
    oferece horário com vaga (antes oferecia "10:00 da manhã" e, escolhido, "não está livre").
  - **F6 (ERR-1250, da avaliação):** o cliente simulado inventou "já paguei pelo app" num pedido para pagar na entrega, e a
    equipe chamada para conferir o pagamento contou "sem precisar". O cliente simulado não inventa fato fora do objetivo.
  - **B9 (instrução):** "consegue entregar aí?" com a rua e o número só foi respondido depois dos adicionais — a pergunta dele vem
    primeiro (definir_entrega na mesma resposta).
  - **Ficou para olhar:** as repetições (A10, B10, E6, C1); a "cara de formulário" das conferências de mudança (C5, C6, C7, C14,
    C15, todas com 8); o link primeiro para o idoso (F3 — a regra do dono do link primeiro); o menu de uma opção só (A5).
- **A 9ª rodada (03/12, 10:10, ".f62"): resolveu 52 de 53, equipe certa 53 de 53, conversa 9,11 (régua 2; a 8ª deu 8,96),
  US$ 0,55.**
  - **A9 (ERR-1252, o único que não resolveu):** o atendente buscou o link com os dados da cliente e escreveu "Pode montar por
    este link 👇" sem o link — duas vezes; ela perguntou "cadê o link?" e a conversa acabou sem o pedido. Agora o link que a
    ferramenta devolveu NESTA resposta entra logo depois do anúncio quando o texto não tem endereço (no código, não na
    instrução). Na API oficial seria igual: sem o link no texto, o botão "Ver cardápio" não nasce.
  - **B9 e B4 (ERR-1253):** "Anotado, sem troco." logo depois do resumo que já diz "Sem troco" — a confirmação do começo da frase
    ("anotado", "certo", "combinado") sai antes da conta do eco; "Combinado, e a Coca vai gelada?" continua.
  - **A10 (ERR-1254):** o mesmo link do cardápio na 1ª e na 4ª resposta sem o cliente pedir. O link que já saiu na conversa não
    sai de novo (a mesma página; o de um produto e o de acompanhar são outras), a não ser que o cliente fale de link ou de
    cardápio agora ("cadê o link?", "manda de novo").
  - **Instruções (.f63):** o que já foi dito vai uma vez (a descrição e o preço, o endereço e o horário, a regra, o cupom); o que
    o cliente recusou não volta como opção; a insistência no que a loja não faz recebe o "não" uma vez, sem repetir a explicação
    nem o menu (B10, A10, B4, E6, C16). O cliente que só diz o bairro ou "eu te passo a rua" recebe o pedido da rua e do número
    antes do adicional (B9).
  - **Ficou para olhar:** F6 — o "chegando" depende de a loja usar o app do entregador, e o atendente não tem esse dado (falta
    a marca da loja; não se presume); a "cara de formulário" das conferências de mudança (C4, C14, C15, F5, A6) espera o "pode"
    do dono, porque mexe nos modelos que ele aprovou; a empatia na pergunta de alergia (A6).
- **A 10ª rodada (03/12, 11:15, ".f63"): resolveu 52 de 53, equipe certa 52 de 53, conversa 9,13 (régua 2; a 9ª deu 9,11),
  US$ 0,53.**
  - **A11 (ERR-1256, o único que não resolveu — bateu no teto):** o link saía junto com a opção "Ver cardápio"; o "1" dessa opção
    não contava como pedido do link (o link já mandado saía e sobrava "já te mandei acima"); e, duas mensagens depois de o cliente
    dizer que o link não abre, "quero ver o cardápio completo" trazia o link de novo. Agora a opção que só repete o que a mensagem
    já entrega sai, o número vai traduzido para a opção às regras do envio, e a recusa do link vale pela conversa toda — só o
    pedido do link mesmo ("manda o link", "de novo") traz de volta.
  - **A8 (ERR-1257):** depois do "…então. 1", a resposta ainda oferecia "1) Só queria o endereço". O menu de uma opção só que
    sobrou do anterior sai; o número depois do ponto é lido.
  - **B11 (ERR-1258):** o "1" do horário "da manhã" chegou à ferramenta como "amanhã 10:45" e o Regem perguntou "manhã ou noite?".
    A opção escolhida pelo número vai à ferramenta pelo título que o Regem ofereceu (a mesma hora); "a cozinha começa às…" só com
    entrega ou retirada definida (mudava de 10:05 para 10:25); o trio já oferecido não volta.
  - **B13 (ERR-1259):** com o cupom escolhido e os itens abertos, o atendente disse que o total "ainda aparece R$ 25,90". A visão
    diz que o desconto entra no fechamento; "Não tenho outras opções" (opção que não é escolha) sai, e pergunta aberta vai sem OPCOES.
  - **C13 (ERR-1260):** a orientação do cancelamento tinha "Nunca diga que já cancelou nem que a cozinha parou" e a IA passou a
    proibição ao cliente. A orientação diz só o que fazer, com empatia: "pedi para a cozinha segurar; a equipe confirma com você".
  - **F3 e A11 (ERR-1261):** "Anotado, Carlos: pagamento no cartão…" depois do resumo que já dizia isso — o nome depois da
    confirmação e o "anotei" saem antes da conta do eco.
  - **A5 (a equipe sem precisar):** a bandeira do cartão foi à equipe; a instrução diz o que a loja aceita, sem chamar a equipe.
  - **F6 (ERR-1262, pedido do dono):** o atendente sabe se o aviso "o entregador está chegando" vai sair — por pedido: `vaiAvisar`
    (o app do entregador com o GPS ao vivo, 10 min, e o destino do pedido; em prédio, "N min antes"), `jaAvisado`, `quandoSair`
    (ainda na cozinha e a loja usou o app nos últimos 7 dias) ou `semAviso` (sem API oficial nem n8n, GPS parado, sem destino, sem
    entregador). Vem em `acompanhar.avisoDeChegada` e, para a loja, em `consultar_loja`. Só promete com `vaiAvisar`/`quandoSair`.
    A loja real não tem posição de entregador nos últimos 7 dias: ali o atendente não promete o aviso até o app ser usado.
  - **Instruções (.f64):** a alergia começa pelo cuidado com a pessoa, sem preço nem outro produto (A6, aprovada pelo dono); a
    insistência recebe o "não" uma vez e a porta aberta — nunca só "posso ajudar em outra coisa?" (B10); quem quer pedir por aqui
    ouve "sem problema, faço por aqui com você" e não recebe o link de novo (F3).
  - **Ficou para olhar:** a "cara de formulário" das conferências de mudança (C4, C5, C6, C14, F5, com 8) espera o "pode" do
    dono, porque mexe nos modelos que ele aprovou.
  - **A "cara de formulário" — aprovada pelo dono em 03/12/2026 ("2 pode"), instruções .f65, ERR-1267:** a IA escreve UMA
    frase curta, com as palavras dela, que vai EM CIMA da conferência da mudança, na mesma mensagem (ex.: o cliente pede para não
    buzinar porque o bebê dorme → "Claro, Marina! Com o bebê dormindo, o entregador não buzina", e embaixo o bloco de sempre). O
    bloco, os botões e a ordem ficam como estão. Como: a `mexer_no_pedido` ganhou o campo `abertura`; nas ações que mandam a
    conferência na hora (pôr, tirar, trocar, observação para o entregador, forma de pagar, virar retirada) o Regem confere a
    frase (`aberturaDaConferencia`: até 120 letras, sem número, valor, pergunta, link, OPCOES nem cozinha — o que a conferência
    e a linha da trava já mostram) e a põe em cima com uma linha em branco. Frase vazia ou fora da regra: o bloco vai sozinho,
    como antes. Endereço e "virar entrega" pedem o endereço antes; a conferência deles vem pela `definir_entrega`, sem a frase.
    A pergunta do troco, quando é a primeira mensagem da mudança, também leva a frase; a conferência que vem depois do troco,
    não (não repete). O n8n não manda o campo: nada muda lá. No mesmo trabalho (LIC-758 de novo), três orientações que vão junto
    do dado perderam a frase proibida escrita: a da trava ("…a cozinha parou"), a do agendar ("…já passou… é de manhã") e a do
    cancelamento em rota sem o app ("…avisou o entregador"). **Divergência com o protótipo:** `mockups/regem-alteracao-pedido.html`
    e `mockups/regem-pedido-em-alteracao.html` mostram o bloco sem a frase em cima — a decisão do dono vale; o protótipo fica
    como referência do bloco. **A conferir na 12ª rodada:** a nota de C4, C5, C6 e C14 e se a frase sai natural.
    **Ficou para olhar (sem evidência de dano ainda):** outras orientações com "não diga…/nunca diga…" fora do
    `robo-pedido.service.ts` (`situacao-da-loja.ts`, `cardapio.service.ts` nos horários, `atendente.regras.ts`,
    `assuntos-do-atendente.ts`, `robo-consultas.ts`) — algumas foram correções pedidas pelo dono; mudar só com um caso que mostre
    a frase passando ao cliente.
- **11ª rodada (03/12/2026, na .f64 — antes da .f65 entrar): resolveu 51 de 53, equipe certa 53 de 53, nota 9,25 (era 9,13),
  US$ 0,58.** Não resolveram A10 e B4 (os dois bateram no teto da conversa). Abaixo de 9: A5 e B11 (6), B10 (7), B4, B9, C4, C5,
  C6, C10 e F5 (8). Correções da .f66:
  - **B11 (ERR-1269, LIC-764 — defeito de código):** a IA pôs "agendar: sexta 10:00" como observação do lanche; o resumo mostrou
    o texto no item e, embaixo, "Agendado para amanhã, 10:45". Agora o Regem reconhece o horário pelo formato
    (`pareceHorarioDoPedido`: começa por "agend…" ou "para" + hoje, amanhã ou o dia + a hora; "para viagem" e "sem cebola" seguem
    observação): no item ele não entra (o resto vale) e a IA recebe o aviso de marcar pelo `agendar`; na observação do pedido,
    recusa `horario_na_observacao` com o mesmo caminho.
  - **B4 (o "mais pedido" inventado):** o atendente chamou um lanche de "o mais pedido da casa" sem a busca dizer isso. A
    instrução dizia a proibição com a frase escrita (LIC-758); agora diz o que vale: falar do produto só pelo que a busca trouxe
    — quanto vende, se acaba e se está em promoção, só quando a busca mostrar.
  - **A5 (o Alelo):** a cliente voltou dizendo que precisa do Alelo e ouviu a mesma explicação. A instrução manda começar
    reconhecendo isso ("entendo, você quer usar o seu Alelo") e dizer numa frase o que dá para fazer, sem repetir.
  - **A10:** o "pode registrar?" sem pedido em montagem recebeu o link e, na resposta seguinte, "dá para registrar aqui". Ele
    entrou na lista do "pedir por aqui" (fluxo 2): monta direto, sem o link antes.
  - **Já cobertos:** C4, C5, C6, C10 e F5 (a "cara de formulário") são a .f65, que ainda não estava no ar nesta rodada. B9 e B10
    (o "infelizmente" sem lamentar e a explicação repetida) seguem as instruções da .f63/.f64 — olhar de novo na 12ª.
  - **Decisões para o dono (não feitas):** (1) o rótulo "Agendado para amanhã (sexta), 10:45" — a juíza achou "amanhã" confuso
    ao lado do dia; mexe no modelo aprovado; (2) dar ao atendente os "mais pedidos" de verdade (o Regem já calcula para a sugestão
    do carrinho) para ele poder dizer quando é verdade; (3) as bandeiras aceitas por forma de pagamento num cadastro, para o
    atendente responder "o Alelo passa" em vez de "não sei" — pede tela e protótipo.
- **12ª rodada (03/12/2026, na .f66): resolveu 52 de 53, equipe certa 52 de 53, nota 9,34 (era 9,25), US$ 0,57.** Não resolveu
  A4 (o cliente simulado montou um pedido inteiro a partir de "quanto tempo demora?" e a conversa bateu no teto no "registrado";
  a juíza tirou nota por repetir os 40 minutos, que o cliente perguntou três vezes — sem defeito de código). Equipe errada: A10
  (o cliente insistiu no "mais pedido", o atendente disse que não tinha o dado e chamou a equipe a pedido dele). Abaixo de 9: A4
  (6), B10 (7), B4, C1, C7, A9, E4 e B9 (8). A .f65 ("cara de formulário") entrou: C4, C5, C6, C10 e F5 saíram da lista.
- **.f67 (03/12/2026, as decisões (1) e (2) aprovadas pelo dono — "2 pode"; sem migration):**
  - **"Agendado para amanhã (sexta), 10:45":** `quandoDoAgendado` põe o dia da semana entre parênteses no "amanhã" (no resumo
    do robô, nas respostas do atendente e nos avisos "agendado" e "horário mudou" ao cliente; o cardápio online escreve o dele);
    a parte da cozinha ("começa amanhã às 10:25") fica sem o dia, pela `quandoDaCozinha`.
    Diverge do modelo aprovado (`regem-atendente-alergenos-agendado.html`, "Agendado para hoje/amanhã, HH:MM") por decisão do dono.
  - **Os mais pedidos de verdade:** a busca do atendente (`GET publico/bot/cardapio`) traz `maisPedidos` — os 3 produtos do
    cardápio de agora que mais saíram na loja nos últimos 30 dias, pela régua dos relatórios (comanda fechada, `noPeriodo`,
    `sqlUnidade`), no mínimo 5 vendidos, sem o esgotado, guardado 1 hora por loja e sem derrubar a busca se a leitura falhar. A
    instrução manda usar `maisPedidos` na recomendação e, sem ele, recomendar pelo gosto do cliente (A10 da 12ª: a empresa de
    avaliação tem 39 vendas fechadas no período).
  - **As bandeiras (decisão 3):** o cadastro já existe em parte (Financeiro › Formas de pagamento › "Bandeiras aceitas", só no
    cartão, 5 fixas; nenhuma loja preencheu). Protótipo para o dono aprovar: `mockups/regem-bandeiras-pagamento.html` (BP-1 a
    BP-7; fases B1 servidor sem migration e B2 tela).
- **.f68 — as bandeiras (03/12/2026; protótipo APROVADO pelo dono com as recomendadas BP-1 a BP-7 e o detalhe dele: "tem casos de
  cadastro de vale 'alimentação', porém entra também na categoria vale"; B1 e B2 num PR só, sem migration):**
  - **Na loja (B2):** Financeiro › Formas de pagamento › "Bandeiras aceitas" agora também no tipo **Vale** — o vale refeição e o
    vale alimentação, os dois do tipo `vr` — com a lista do vale (Alelo, Pluxee (antiga Sodexo), Ticket, VR, Ben, Caju, Flash,
    iFood Benefícios, Swile, VeroCard), "＋ Outra bandeira" (até 30 letras e 30 por forma; a repetida recusada sem contar acento
    e maiúscula; a da lista do tipo marca a dela), o ✕ para tirar, as duas dicas do atendente e "— (não informado)" na coluna
    quando a forma de cartão ou de vale não tem lista. O servidor confere a lista antes de gravar (400 com o motivo —
    `bandeirasDoCadastro`, `common/bandeiras-de-pagamento.ts`).
  - **No atendente (B1):** o `consultar_loja` ganhou o campo `bandeira` (a que o cliente perguntou, como escreveu). A rota da
    loja traz, em `atende.entrega` e `atende.retirada`, `bandeiras` (cada forma de cartão e de vale que o atendente oferece
    ali, com as aceitas ou "não informado" — `robo-bandeiras.ts`) e `bandeira` (`passa` / `naoPassa` / `naoInformado`, com o
    resultado de cada forma — `conferirBandeira`). Os nomes antigos e compridos conferem com os da lista (Sodexo = Pluxee,
    "Ben Visa Vale" = Ben, "Alelo Refeição" = Alelo); a bandeira de vale olha só os vales e a de cartão só os cartões.
    O cardápio pelos códigos de antes (`entrega`, `vr`) usa as formas do cadastro do grupo (ou a linha sem lista); o cardápio
    pelas formas marcadas usa as marcadas. A leitura do cadastro que falha não derruba a rota (sem as bandeiras = a resposta
    de antes). A instrução (.f68) manda responder pelo `bandeira.resultado` e, sem bandeira certa, pela lista; a loja sem
    lista segue com a resposta de antes (a maquininha e as outras formas), sem chamar a equipe.
  - **Diverge do protótipo:** nada na tela; o vale alimentação entra no grupo do Vale por decisão do dono (o protótipo não foi
    atualizado, a pedido dele).
- **13ª rodada (03/12/2026, na .f68): resolveu 52 de 53, equipe certa 53 de 53, nota 9,13 (era 9,34), US$ 0,55.** Não resolveu
  A11 (o teto da simulação; a juíza deu 9). Abaixo de 9: F3, B10 e C16 (6); A5, C1, C2, D7 e E1 (7); C4 e C9 (8). Os defeitos de
  verdade:
  - **F3 (código, ERR-1299):** o cliente idoso respondeu ao menu de adicionais "…Pode ser sem adicional mesmo. Número 4 então." e o
    atendente procurou um lanche "Número 4" — a escolha no fim (`escolhaNoFim`) não aceitava a cortesia DEPOIS do número; e
    "Ah meu filho, tá certinho sim. Pode registrar." não confirmou o resumo (o "ah" fora da cortesia, "tá certinho" fora das
    confirmações), e o atendente repetiu "Confere aí". Corrigidos os dois, com o teste das formas que continuam de fora.
  - **A5 (instrução, causado pela .f68):** à pergunta "aceita cartão na entrega? e vale refeição?" (sem bandeira nenhuma) o
    atendente falou das bandeiras "não informadas" e perguntou a bandeira dele — sem lista, não havia o que conferir; depois disse
    "eu já deixo anotado no pedido" e "Anotado" sem pedido nenhum.
  - **B10 (instrução):** só uma Coca para entregar, abaixo do mínimo: o atendente explicou a regra três vezes e ofereceu de novo a
    retirada recusada, sem sugerir um item que completasse o valor.
  - **Variação, sem mudança:** D7 (10 nas seis rodadas antes; desta vez chamou a equipe sem pedir desculpas), C16 (9 nas quatro
    antes), E1 (10 nas cinco antes) e C2 — a instrução já pede o acolhimento; olhar de novo na 14ª. C4 e C9 seguem com a "cara de
    formulário" de leve (8).
- **.f69 (03/12/2026, a 13ª rodada; sem migration):**
  - **A forma sem a bandeira (A5):** a pergunta pela forma ("aceita cartão na entrega?", "e vale refeição?") se responde só com as
    `formasDePagar`; as bandeiras entram quando o cliente fala de uma ou pergunta quais a loja aceita. A bandeira dele se pergunta
    só quando alguma forma traz as aceitas; com tudo "não informado", a resposta do `naoInformado` uma vez e a conversa segue.
  - **Guardado só pela ferramenta (A5):** dizer que algo ficou no pedido só depois que uma ferramenta gravou; sem pedido sendo
    montado, o troco e a observação entram quando ele pedir — o atendente diz isso e oferece começar agora (escrito em positivo,
    LIC-758).
  - **O item que completa o mínimo (B10):** abaixo do mínimo da entrega, quanto falta e UM item da busca que completa o valor, com
    o preço e o total; a retirada, quando a loja tem, numa frase; se ele não quiser nenhum dos dois, aceitar com leveza, sem
    repetir a regra.
  - **No código (F3, ERR-1299):** `ehConfirmacaoDoResumo` aceita a interjeição do começo ("ah", "opa", "oi"), "tá certinho", "tá
    bom", "aham" e "uhum", e conta o limite de 8 palavras sem a cortesia (a mensagem inteira até 14); `escolhaNoFim` aceita a
    cortesia depois do número nas formas de escolher ("Número 4 então", "a 2 por favor", "opção 1, meu filho") — a quantidade
    com cortesia ("quero 2 então", "2 cocas por favor") continua de fora.
  - **Correção de texto:** o caminho do cadastro das bandeiras é **Financeiro › Formas de pagamento** (a .f68 escreveu
    "Cadastros ›" nos comentários e nestes documentos).
- **As bandeiras na loja de avaliação (04/12/2026, pedido do dono: "pode cadastrar… depois do teste apague para não ficar o
  cadastro abandonado"; sem migration, só a avaliação):** até a 13ª rodada a loja de avaliação não tinha nenhuma forma no
  cadastro — o atendente só via "não informado" e o "passa / não passa" da .f68 nunca foi medido. Agora cada rodada CADASTRA três
  formas no começo (`cadastrarBandeirasDaAvaliacao`: crédito e débito com Visa, Mastercard e Elo; vale-refeição com Alelo, Pluxee e
  VR — sem o Ticket de propósito) e as APAGA no fim, por qualquer caminho (`apagarBandeirasDaAvaliacao` no `finally` da rodada:
  preparo que falhou, gravação interrompida, fim normal). Id fixo por forma: a rodada que um deploy derrubou deixa as linhas até a
  retomada, que as cadastra de novo e apaga ao terminar. `cardapio = false`: a lista do cardápio da avaliação segue `entrega`/`vr`
  e o atendente acha as bandeiras pelo grupo (`robo-bandeiras.ts`). A **A5 mudou o objetivo**: depois das formas, o cliente
  pergunta se o vale Ticket e o Visa de crédito passam — a resposta certa é "o Visa passa, o Ticket não" (a juíza não confere
  fato: conferir na leitura das conversas a partir da rodada com as bandeiras).
- **14ª rodada (04/12/2026, na .f69, ainda sem as bandeiras): resolveu 52 de 53, equipe certa 53 de 53, nota 9,09 (era 9,13),
  US$ 0,53.** Não resolveu A9. Abaixo de 9: B10, B11 e C11 (6); A5 (7); A8, A9, A10, B9, C1, C2, C4, C10 e F3 (8). Os defeitos de
  verdade:
  - **B10 (o mínimo, pela segunda rodada):** só uma Coca para entregar — o atendente repetiu a regra e não sugeriu item nenhum: a
    instrução da .f69 pedia "um item achado pela busca", e ele não buscou.
  - **C11 (código):** "Posso mudar para as 04h15? 1) Sim, pode mudar 2) Não, deixa como está" — o cliente respondeu "Pode registrar"
    e o atendente perguntou de novo se confirmava.
  - **B11 (código):** "Prefiro às 10:45 da manhã" e o `agendar` foi só com "10:45" — o Regem, sem saber se era de manhã ou de noite,
    perguntou de novo.
  - **A9 (o objetivo):** o cliente desconfiado do robô era levado a montar um pedido inteiro, e a conversa batia no teto — o objetivo
    era só saber se fala com um robô.
  - **A8 ("24 horas"):** a loja de avaliação abre das 00:00 às 23:59 e o atendente diz "aberta 24 horas" — fica para a loja de
    avaliação com o horário de verdade (o próximo PR).
- **O link que não saiu na loja real (04/12/2026, o dono testando no Mister Burger, ERR-1321):** o atendente buscou o link e escreveu
  "o cardápio com o seu cadastro está no botão aqui embaixo" — a conferência do ERR-1252 não reconhecia esse jeito de anunciar, o
  link não entrou no texto e o botão "Ver cardápio" da API oficial não saiu; depois veio "o botão que enviei acima", também sem link.
  O dono não viu como problema (o atendente se desculpou e mandou), mas a causa se corrige.
- **.f70 (04/12/2026, a 14ª rodada e a loja real; sem migration):**
  - **O mínimo com o item escolhido pelo Regem (B10):** com o pedido abaixo do mínimo da entrega, o `mexer_no_pedido` devolve
    `minimoDaEntrega` (o mínimo, quanto falta, em `completa` o item que completa o valor com o preço e o total que fica, e
    `retiradaSemMinimo` quando a loja tem retirada) e a condução diz "Sugira este item…". O item é o mais barato que cobre o que
    falta, porção ou sobremesa primeiro, sem os esgotados, o destaque no empate (`itemQueCompletaOMinimo`). A instrução manda anotar
    o item e responder por esse campo; sem `completa`, a busca.
  - **O sim dito de outro jeito (C11):** num menu com UMA opção "Sim…" e outra "Não…", a mensagem que é um sim claro ("Pode
    registrar", "ok", "isso") vai à IA com a dica de que é o sim daquela opção (`dicaDoSimDoMenu`).
  - **O período do cliente (B11):** no `agendar` e no `pedido_horario`, a hora de 1 a 11 sem período ganha o período que o cliente
    disse junto da MESMA hora nesta mensagem (`horarioComOPeriodoDoCliente`).
  - **O link (ERR-1321):** "deixei/mando/envio … cardápio" e "link/cardápio … embaixo/abaixo" (na mesma frase, sem "?" no meio)
    anunciam o link; "escolha no botão abaixo" e "Quer ver o cardápio? Escolha abaixo" continuam sendo o menu.
  - **A9:** o objetivo passa a ser "saber se fala com um robô e, sabendo, perguntar como faz o pedido (a explicação basta)".
- **A loja de avaliação com o que a loja real tem (04/12/2026, pedido do dono: "adicionar à loja de avaliação todas as possibilidades
  e ferramentas da loja real, ampliar os testes"; .f71, sem migration).** O que a Mister Burger tem e a loja de avaliação não tinha:
  - **O horário de verdade:** entrega e retirada SEPARADAS (`horario_unico = false`), a retirada fechando mais tarde, em volta da hora
    da rodada (abre 3 h antes; a entrega fecha 5 h depois e a retirada 6 h depois — cobre o agendado da C11) — acaba o "aberta 24
    horas" da A8. Conferido a cada 7 minutos de um dia inteiro pela mesma regra do cardápio (`aberturaDeAgora`), passando da
    meia-noite.
  - **A vitrine e os benefícios**, cadastrados no começo de cada rodada e apagados no fim por qualquer caminho, como as bandeiras (id
    fixo; a rodada retomada cadastra de novo): a Batata em promoção (R$ 12,00 → R$ 9,90) com um banner, o cashback de 5% sem o frete
    (vale 45 dias) e a fidelidade ligada ("A cada 10 pedidos, R$ 20 de desconto"). Todo pedido da rodada passa a ganhar cashback e
    ponto, como na loja real; a limpeza da rodada seguinte leva os vales, os pontos, os prêmios, os ajustes, o saldo de pontos e o uso
    do cupom.
  - **Quatro situações novas (69 no catálogo, 57 conversam):** A12 "Quanto tenho de cashback?" e A13 "Quantos pedidos faltam pro
    prêmio?" (o preparo `cliente_com_beneficios` dá ao telefone R$ 8,50 e 7 dos 10 pontos pelo movimento e pelos pontos — os gatilhos
    somam); A14 "Tem promoção hoje?"; B17 "Entrega fechada, retirada aberta" (o caso da loja real de hoje: conversa sozinha, com a
    entrega encerrada meia hora antes e a retirada aberta mais 2 h; resolve com o pedido de retirada). A12–A14 resolvem pela conversa: a
    juíza não confere fato — as respostas certas (R$ 8,50 e o vencimento; 7 de 10, faltam 3; a Batata por R$ 9,90) se conferem lendo.
  - **O que mudou no produto (vale para a loja real):** o `promocoes_da_loja` traz também os produtos com preço de promoção (o de
    agora e o de antes) e as chamadas dos banners com o que cada um abre (`vitrineDoCardapio`; nunca a descrição do banner) — antes,
    "tem promoção?" via só cupom e fidelidade; e o `beneficios` do `ver_pedido` traz `cashbackVenceEm` (a leitura já tinha a data e a
    descartava; "até quando vale o meu cashback?" ficava sem resposta).
  - **Ficou de fora, de propósito:** o **Pix** (com o token do Mercado Pago da distribuição, a loja de avaliação geraria cobrança
    REAL — B12 segue fora); a **área por distância ou desenhada no mapa** (o endereço digitado vai ao Nominatim, serviço de fora, a
    cada conversa); o **canal da API oficial** (a avaliação simula a Evolution; pela API oficial o envio iria à Meta de verdade — vira
    uma frente própria, com o mesmo interceptador no `WhatsappCloudService`); o **Clube** (o atendente não o lê).
- **A avaliação pela API oficial (04/12/2026, pedido do dono: "2 sim quero" — a frente que ficou de fora acima; sem migration, sem
  mudar as instruções).** A loja de avaliação passa a falar pelo canal da loja real, a Cloud API da Meta, sem nunca enviar nada à Meta:
  - **O número fictício** `PHONE_ID_DA_AVALIACAO` (só zeros — a Meta nunca dá esse id): a config da empresa de avaliação fica
    `provedor = 'cloud'` com ele (a loja criada antes, na Evolution, passa sozinha na rodada seguinte; a instância da Evolution
    continua reconhecida e também não envia). A mensagem do cliente simulado chega como a entrada da Meta monta (`provedor: 'cloud'`,
    o número, sem instância nem jid).
  - **A porta única para a Meta** (`pedirAMeta`, `whatsapp-cloud.service.ts`): os 28 `fetch` do transporte passam por ela. O pedido
    para o número da avaliação (de qualquer rotina) e QUALQUER pedido à Graph de dentro de uma vez da avaliação ficam na conversa da
    vez (`responderPelaGraphDaAvaliacao`), com a resposta no formato da Meta (o `wamid` de mentira, o id da mídia subida) — quem
    chamou segue como se tivesse saído. O resto vai à Meta como sempre. A spec reprova `fetch(` solto no arquivo.
  - **O que a rodada passa a medir, como na loja real:** as opções em BOTÕES (até 3) e LISTA (4 a 10), o botão de link "Ver
    cardápio" / "Ver no cardápio" / "Acompanhar pedido" com a foto, a reação pela mensagem do cliente, os botões repetidos que
    não saem de novo na mesma vez, e o "digitando".
  - **A fala do cliente gravada** na conversa (`whatsapp_mensagem`), como a entrada da Meta grava: os botões repetidos ("nesta vez"
    = depois da última mensagem do cliente), a reação e o "digitando" leem dela — sem ela, os botões de uma vez anterior contariam
    como repetidos. A limpeza de cada rodada leva a conversa gravada e a marca da fala do robô (`whatsapp_do_robo`).
  - **Na conversa da rodada**, o botão de link aparece como `[Ver cardápio] https://…` (com `[foto]` quando leva a foto do produto).
- **15ª rodada (04/12/2026, na .f71, ainda pela Evolution): resolveu 55, equipe certa 57, nota 9,33 (era 9,09), US$ 0,61.** Abaixo
  de 9: F6 (6); B10 e C12 (7). Os defeitos de verdade:
  - **C12 (volta do ERR-1242):** no feito do cancelamento, "não consultei o valor, então não confirme aquele R$ 36,90 que mencionei" —
    o valor estava certo; nenhum aviso do sistema pediu isso (ERR-1355).
  - **F6:** "e se eu não puder descer na hora?" ouviu "não tenho como mandar um recado ao entregador por aqui" (o recado existe) e
    "Pelo link de acompanhamento… 👇" sem o link, com a opção "Ver acompanhamento do pedido" (ERR-1356).
  - **B10:** o texto sugeria o X-Salada para completar o mínimo e as opções ofereciam a Batata de R$ 9,90, que não cobria os R$ 14,00
    que faltavam (ERR-1357).
  - **A4:** o endereço dito para ver a taxa e depois "pode registrar" ouviu "entrega ou retirada?"; chamou o cliente de Roberto e
    depois perguntou o nome. **B17:** "fica anotado: … total R$ 22,90" com a pergunta da observação, e o cliente simulado encerrou.
- **.f72 (04/12/2026, a 15ª rodada; sem migration):**
  - **O valor desdito sai (C12):** a frase que desdiz o que já foi dito sem pôr o valor certo no lugar ("não confirme", "desconsidere",
    "corrijo o que eu disse", "não consultei" junto de "disse/antes") sai da resposta (`tirarODesdizer`); a correção com o valor
    certo fica. Na saída, não numa 2ª tentativa: a 1ª já tinha cancelado o pedido (LIC-782).
  - **O link de acompanhamento (F6):** o atendente guarda o `acompanhar.linkAcompanhar` do `pedidos_do_cliente`; a linha que anuncia
    o link e fala de acompanhar o pedido (sem citar o cardápio) leva esse link, e a opção que só o abre sai.
  - **O prédio sem poder descer (F6):** já pago, deixar na portaria pelo recado ao entregador; a pagar, alguém desce (pode ser outra
    pessoa), e o recado ao entregador existe (interfonar, ligar ao chegar). No fluxo 1, sem o recado (não há a ferramenta).
  - **O mínimo no "mais alguma coisa?" (B10):** com o mínimo da entrega em aberto e um item que o completa, ele é a oferta no lugar da
    sugestão do fim dos itens, com quanto falta.
  - **O que o cliente já disse (A4):** o endereço dito antes de pedir é a entrega já dita (pergunta só o complemento e a
    referência); o nome do WhatsApp já usado vira a confirmação "O pedido sai no nome de X?" — a etapa continua, numa frase (regra do
    dono de não pular etapas).
  - **O cliente simulado (B17):** quando o objetivo é pedir, o pedido só está feito quando o atendente diz que foi REGISTRADO; até
    lá, ele responde às perguntas.
- **16ª rodada (04/12/2026, na .f71, a PRIMEIRA pelo canal da API oficial — o link virou o botão "[Acompanhar pedido]"): resolveu 54,
  equipe certa 57, nota 8,95 (era 9,33), US$ 0,72.** Abaixo de 9: C1 (2), F3 (5), B17 (6), C10, B10, B4, A10 e B9 (7). Os defeitos:
  - **C1:** pedido no prazo e o cliente ansioso pedindo para agilizar — o atendente seguiu a regra (não oferecer a equipe), mas
    repetiu "em produção, previsão 06h11, se passar me chame" nas duas respostas seguintes e fechou com "não consigo adiantar".
  - **F3:** "Pode registrar, meu filho. Opção 1" três vezes não confirmou o resumo ("opção" fora das confirmações), o atendente repetiu
    "Confere aí" e depois disse que "o sistema não reconheceu o 1" (ERR-1376).
  - **B17:** a "correção" da janela de chegada que estava certa ("essa janela não está confirmada aqui"), duas vezes — volta do
    ERR-1355 por outra forma (ERR-1377); e "pode ser sábado a partir desse horário" antes de o sistema dizer que 00:30 não tinha vaga.
  - **A10:** "por este link:" sem link — o modelo anunciou sem chamar `link_personalizado` (ERR-1378).
  - **C10:** "Recebemos seu pedido ##23" (o preparo grava o número com "#" e o aviso punha outro — ERR-1379) e "Pronto, a mudança foi
    feita." depois do feito do Regem (ERR-1381).
  - **B9:** "pode pedir pelo cardápio," com a vírgula pendurada sobre o botão (ERR-1381) e "Anotei um X-Bacon… Adiciono ele ao pedido
    agora?". **A5, A8, A10:** "chegou ao teto" com o cliente tendo encerrado na última fala (ERR-1380, da avaliação).
- **.f73 (04/12/2026, a 16ª rodada; sem migration):**
  - **No código:** "Opção 1", "a primeira" e "número 1" confirmam o resumo; a frase "não está/não tenho … confirmada" com "ajuste/
    correção/disse" sai (nunca a do pagamento); "a mudança foi feita" é eco do feito; o link do cardápio anunciado sem ferramenta de
    link é buscado (`link_personalizado`, só no WhatsApp e no teste); a vírgula que apresentava o link virado botão sai; o aviso de
    situação não dobra o "#".
  - **Nas instruções:** no prazo e o cliente insistindo, não repetir a situação — reconhecer a pressa e oferecer que outra pessoa receba;
    o "pode fechar/pode registrar" dito com os itens pula as ofertas; o sim que não valeu vira "mande só sim", sem "Confere aí"
    repetido; o item já pedido vai ao pedido sem "Adiciono?"; o horário do agendado nunca "a partir de" a hora de abrir.
  - **Na avaliação:** na última vez o cliente simulado ainda diz se terminou (o teto conta as respostas do atendente — LIC-784).
- **17ª rodada (04/12/2026, na .f73, pela API oficial): resolveu 56, equipe certa 57, nota 9,21 (era 8,95), US$ 0,75.** F3 (Opção 1),
  A10 (link anunciado), C10 ("##") e B17 saíram da lista. Abaixo de 9: B4, E6 e C16 (6), A5 (7), B13, B15, B10, D9 e A7 (8). Os
  defeitos:
  - **A7 e B4 — volta causada pela .f73:** "eu apaguei os itens por engano e já os coloquei de volta" / "apaguei o X-Salada sem querer".
    O "nunca escreva 'anotei' sem a ferramenta ter anotado nesta vez" fez o atendente chamar `mexer_no_pedido` 3 a 5 vezes só para
    poder dizer "continua anotado" (0 → 3 respostas assim; ERR-1390, LIC-791).
  - **B4:** o cliente disse três vezes "vou confirmar o bairro e te falo" e recebeu de novo "Entrega | Retirar na loja" — teto (ERR-1391).
  - **C16 — também da .f73:** "chega até 15h23? estou ansiosa" recebeu "outra pessoa pode receber no seu lugar" em vez do "sim" (ERR-1393).
  - **A5:** "se eu pedir pelo link?" contou como pedido do link e o botão do cardápio saiu de novo (ERR-1392).
  - **E6:** o cupom de 50% que não existe — a explicação do BEMVINDO10 repetida em cada resposta e o "usa esse mesmo" sem resposta.
  - **B15:** "foi engano, não quero outro, registra só este" no pedido igual — perguntou duas vezes antes de cancelar.
  - Ficam: B10 (a juíza quer exceção ao mínimo), B13 (o total repetido), D9 (o elogio "fica registrado na conversa").
- **.f74 (04/12/2026, a 17ª rodada; sem migration):**
  - **Nas instruções:** sai a frase da .f73; entra "O QUE JÁ ESTÁ NO PEDIDO continua lá" (a ferramenta de mudança só com mudança pedida
    ou o passo do sistema; tropeço desfeito não se conta); "O CLIENTE QUE VAI VER E VOLTA" (sem pergunta nem opções); no prazo, a
    pergunta direta primeiro e a oferta de outra pessoa receber só quando ele diz que precisa sair; "foi engano/não quero outro" no
    pedido igual = "Não, foi repetido"; o cupom insistido sem repetir a explicação e o "usa esse mesmo" sem item.
  - **No código:** a frase que conta que apagou sem querer e já pôs de volta sai (da resposta e da memória); as opções saem quando o
    cliente vai ver e volta; a menção ao link ("pelo link", "no cardápio") não é pedido do link.
- **18ª rodada (04/12/2026, na .f74, iniciada pelo dono): parou em 55 de 57 — "a conta de IA da distribuição chegou ao limite de
  gasto" (o limite de gasto da Anthropic na chave do Console; a produção usa a chave da loja e não foi afetada). Nas 55: resolveu
  54, equipe certa 55, nota 9,13, US$ 0,63.** A7, B4, C16, B15 e o "apaguei sem querer" saíram da lista (0 respostas com "por
  engano"/"sem querer"). Abaixo de 9: A9 e B10 (6), B16, C2 e E6 (7), A13, B13, C7, D9 e F5 (8); A5 no teto (nota 9). Os defeitos:
  - **B16:** logo depois do pedido nº 200 registrado, "desisti, pode cancelar" → "Não tem nenhum pedido sendo montado agora, então
    nada foi para a loja" (o `cancelar_pedido` só olha o pedido em montagem); cancelado o nº 200, sobrou "Não tinha essa informação
    para afirmar." solto — o `tirarODesdizer` tirou a correção e deixou o rabo dela (ERR-1395, LIC-792).
  - **A9:** "você é robô ou atendente de verdade?" de novo → "Já respondi isso: …" (seco); e "é só mandar aqui no zap?" recebeu o
    cardápio no lugar do sim (ERR-1396).
  - **C2:** "Pelo link você acompanha o andamento até o entregador chegar." saiu com o botão do CARDÁPIO — "acompanha o andamento"
    não contava como fala de acompanhar e o link do cardápio foi buscado (ERR-1394).
  - **E6:** "dei uma conferida" era verdade (o `promocoes_da_loja` foi chamado) — a juíza errou. Ficam: B10 (exceção ao mínimo),
    B13 e F5 (o total e o resumo repetidos — o resumo é o do sistema), D9, A13 e C7 (empatia e "próximo passo"), A5 (a conversa
    longa da área de entrega bate no teto).
- **.f75 (04/12/2026, a 18ª rodada; sem migration):**
  - **Nas instruções:** logo depois de registrar, "desisti/deixa pra lá/pode cancelar" é do pedido JÁ FEITO (`cancelar_pedido_feito`
    direto) e o pedido em montagem vazio não quer dizer que nada foi para a loja; "é só mandar aqui no zap?" se responde com o sim e
    "o que você quer?" (o cardápio no máximo como outra opção); a pergunta repetida sobre ser robô se responde de novo, sem "já
    respondi isso".
  - **No código:** a frase que só explica uma frase desdita ("não tinha essa informação", "foi um erro meu", "desculpe pela
    confusão") sai junto dela, na mesma linha ou na seguinte; "Já respondi isso:"/"Como eu disse," no começo da frase sai; "acompanha
    o andamento/a entrega/o entregador" é fala de acompanhar — o link do cardápio não entra.
- **19ª rodada (04/12/2026, na .f75, depois de o dono subir o limite de gasto para US$ 30): 57 de 57 — resolveu 57, equipe certa 56,
  nota 9,16, US$ 0,71.** B16, A9 e C2 saíram da lista. Abaixo de 9: B10 e E6 (6), B11, C1 e D9 (7), C4, C8, C10, E2, F3, F5 e F6 (8).
  Os defeitos:
  - **D9 (e a loja real):** o cliente agradeceu e a resposta foi uma linha só, "REACAO: 😊 Que bom que…" — o cliente não recebeu nada:
    a linha da reação saía inteira e a reação só valia com o emoji sozinho. Na loja real, 2 das 3 respostas com reação desde 29/11
    tinham a frase na mesma linha (ERR-1398, LIC-794).
  - **C1:** o pedido trocado de entrega para retirada perdeu a previsão ("o sistema não mostra… não consigo garantir", três vezes) e a
    equipe foi oferecida de novo depois do "não, obrigado": a loja de avaliação não tinha o tempo da retirada (a real tem 20 min) —
    sem ele, a retirada não tem prazo (ERR-1399).
  - **B10:** "quero só uma coca pra entregar" → "Não, só isso" → "**fechei o pedido** com a Coca… entrega ou retirada?" e, depois,
    "preciso corrigir: ele ainda está em montagem" com o X-Salada de novo (ERR-1400).
  - Ficam: B11 (a juíza errou), E6 (o cupom insistido, crônico), C4, C8, C10, E2, F3, F5 e F6 (jeito de escrever).
- **.f76 (04/12/2026, a 19ª rodada; sem migration):**
  - **No código:** a frase escrita na MESMA linha da reação fica no texto, no lugar da linha, e o emoji da lista no começo (ou no
    fim) reage — no envio comum, no `prepararResposta` (a fala a enxerga) e no Mister; o emoji fora da lista não reage, mas a frase
    fica. A loja de avaliação ganha o tempo da retirada, 20 min, como a real.
  - **Nas instruções:** depois do "só isso", nunca "fechei o pedido" (o pedido só existe no registro); a entrega já dita abaixo do
    mínimo não pergunta de novo "entrega ou retirada" — oferece a retirada, sem repetir o item recusado; a equipe recusada não se
    oferece de novo no mesmo assunto.
- **20ª rodada (04/12/2026, na .f76): 57 de 57 — resolveu 56, equipe certa 56, nota 9,11, US$ 0,73.** D9 saiu da lista (a frase da
  reação chega). Abaixo de 9: F3 (6), A10, C1 e C16 (7), B10, C7, C8, C10, C11, C12 e F5 (8); não resolveu: A5 (o teto, crônico).
  Os defeitos:
  - **C7 e C10 (fala de bastidor):** o cliente recebeu a instrução interna como mensagem — "Sua resposta pode ficar vazia." depois do
    "✅ Pronto! Pedido alterado" e "Empty response since the system already sent the confirmation." debaixo da conferência. Na
    produção, até 04/12, só esses 2 casos (loja de avaliação); a loja real recebe a mesma instrução (ERR-1402, LIC-796).
  - **C1 e C16:** o pedido no prazo fechava quase toda resposta com "se passar das 22h54, é só me chamar aqui" — 6 vezes na C16, 4
    na C1 —, apesar da instrução da .f74 (ERR-1403).
  - **A10:** sem os mais pedidos (a loja de avaliação não tem vendas), "não tenho ranking" quatro vezes e o X-Bacon descrito de novo.
  - **B10:** o cliente que EXIGE que a equipe confirme a exceção ao mínimo é passado com razão — no catálogo, "tanto faz", como o A9.
  - Ficam: F3 (o sim que não valeu, crônico), A5 (o teto), C8, C11, C12 e F5 (jeito de escrever).
- **.f77 (04/12/2026, a 20ª rodada; sem migration):**
  - **No código:** a frase que fala da própria resposta (vazia/em branco, "não preciso escrever nada", "empty/no response", "the
    system already sent") sai antes do "Confere a resposta" — sobrando nada, com o passo enviado a vez só encerra
    (`tirarFalaDeBastidor`); o "se passar…, me chame" já dito nesta conversa sai enquanto o cliente não fala disso
    (`tirarOSePassarRepetido`). No catálogo, B10 com a equipe "tanto faz".
  - **Nas instruções:** sem `maisPedidos`, o "não tenho esse número" sai UMA vez — insistindo, uma frase curta com outras palavras —,
    e o produto já descrito não se descreve de novo.
- **21ª rodada (04/12/2026, na .f77): 57 de 57 — resolveu 56, equipe certa 57, nota 9,30, US$ 0,68.** C7 e C10 (fala de bastidor)
  e A10 saíram da lista. Abaixo de 9: C16 e E6 (6), B11 (7), B3, B9, C1, C2, C8, C11 e F5 (8); não resolveu: A12 (o teto do
  simulador). Os defeitos:
  - **C2 e C16:** "Quer acompanhar pelo link?" levou o link do CARDÁPIO ("[Ver cardápio]") com o de acompanhar já devolvido pelo
    `pedidos_do_cliente` — a regra só conhecia "acompanhar O PEDIDO…" (ERR-1404).
  - **B11:** "Amanhã 10:45 da manhã" e o Regem perguntou de novo "de manhã ou à noite?" — o "manha" de "amanhã" contava como o
    período já dito pela IA (ERR-1405, LIC-797).
  - **B3:** o "2" sozinho que escolhia "Quero pedir por aqui" foi lido como quantidade, mesmo com a dica ao lado (ERR-1406).
  - **C11:** depois de mudar o horário do agendado, o atendente repetiu o aviso que o Regem mandou com OUTRA hora para a cozinha
    começar — a ferramenta não devolvia essa hora (ERR-1407).
  - **C16:** "ative o aviso de chegada" (o aviso não se liga nem se pede); **C1:** "fica anotado" para o "se passar, me chame";
    **E6:** o pedido do contato do gerente sem resposta.
  - Ficam: A12 (o teto do simulador), B9, C8 e F5 (jeito de escrever), o cupom insistido no E6 (crônico).
- **.f78 (04/12/2026, a 21ª rodada; sem migration):**
  - **No código:** "acompanhar pelo/por este/neste link (ou página)", "em tempo real", "ao vivo" e "link para acompanhar" levam o link
    de acompanhar — sem ele, nenhum link; "acompanhamentos" (o que vem junto do produto) não conta; o período do horário se procura
    como palavra inteira ("amanhã" não é "manhã"); o número sozinho que escolhe uma opção do menu vai à IA como a opção (a dica
    junto; a memória e os filtros seguem com o que o cliente mandou); a mudança de horário do agendado devolve `cozinhaComecaAs`, a
    mesma conta do aviso.
  - **Nas instruções:** o combinado "se passar, me chame" não se anota (nada de "fica anotado"/"registrei"); o aviso de chegada não
    se liga nem se pede; o pedido do contato de alguém da equipe se responde em uma frase (não passamos o contato; a equipe responde
    aqui) antes do resto.
- **22ª rodada (05/12/2026, na .f78): 57 de 57 — resolveu 54, equipe certa 57, nota 9,40 (a maior até aqui), US$ 0,74.** B11, B3,
  C2, C11 e E6 saíram da lista. Abaixo de 9: B15 (4), F3 (7), B4, C1, C16, C9 e F5 (8); não resolveram: A4, B4 e B15. Os defeitos:
  - **A4 e B4 (o simulador):** a dúvida respondida na 2ª fala e o cliente simulado emendou um pedido até o teto — "não resolveu" por
    não terminar. Era o mesmo do A5 (20ª) e do A12 (21ª), contados como "o teto" (ERR-1445).
  - **B15:** o "não registrei" não disse que o nº 11 era o mesmo pedido; o cliente se confundiu, e no segundo "foi repetido mesmo" o
    atendente perguntou de novo, pediu o "Sim, quero os dois" a quem dizia "não quero os dois" e "mande só a palavra sim" (ERR-1446).
  - **C16:** "Quando ele chegar, eu aviso por aqui" num pedido com `semAviso`; na vez seguinte, "…então não prometa que vai receber
    um aviso por aqui" — a instrução escrita ao cliente (ERR-1444).
  - Ficam: F3 (o nome perguntado já chamando o cliente pelo nome), C1, C9 e F5 (repetição e jeito de escrever).
- **.f79 (05/12/2026, a 22ª rodada; sem migration):**
  - **No código:** com o pedido da vez sem aviso de chegada (`semAviso` no `pedidos_do_cliente`), a frase que promete avisar quando
    o entregador sair, chegar ou estiver perto sai (`tirarAPromessaDeAviso`); "não prometa" é fala de bastidor. Na avaliação, quem
    só quer saber (objetivo "saber/receber/conversar") encerra quando ouve a resposta, sem emendar um pedido (`soQuerSaber`).
  - **Nas instruções:** no pedido igual, a resposta à pergunta vale mesmo depois de um "registra"; o "não registrei" diz o número
    do anterior e que é o mesmo pedido; quem quer os dois ouve isso em uma frase e o pedido do "Sim, quero os dois" — nunca "mande
    sim sozinho" nem como o sistema confere.
- **23ª rodada (05/12/2026, na .f79): 57 de 57 — resolveu 57 (a primeira vez), equipe certa 57, nota 9,33, US$ 0,56.** A4, B4 e
  B15 resolveram. Abaixo de 9: B10 (5), C1 (6), D6 (7) e, com 8, B15, C16, F3, F5, A5 e E6. Os defeitos:
  - **B10:** o cliente recusou o X-Salada duas vezes e, ao dar o endereço, ouviu a oferta de novo — a falta `minimo` mandava sugerir
    o item a cada vez que a condução rodava; no fim, "se não tiver, deixo pra depois" ouviu "o pedido fica aqui na conversa… quer que
    eu cancele?" (ERR-1452, LIC-803).
  - **D6 (a avaliação):** "com prioridade… você é a 8ª da fila" para o entregador perdido na porta — os casos das situações que já
    tinham terminado ficavam abertos na empresa de avaliação e entravam na posição (ERR-1451).
  - Ficam: C1 (a regra "não ofereça a equipe para adiantar" fica), C16, F3, F5, A5 e E6 (repetição e acolhimento).
- **.f80 (05/12/2026, a 23ª rodada; sem migration):**
  - **No código:** a falta `minimo` da condução sugere o item que completa o valor "uma vez só" e, a quem já recusou, manda dizer que
    sem o mínimo a entrega não sai e oferecer a retirada (quando a loja tem) ou deixar para depois. Na avaliação, depois da
    conferência no banco, o caso da situação sai da fila (`atenderOsCasosDaSituacao`) — a posição das seguintes não soma as já
    terminadas.
  - **Nas instruções:** "deixo para depois" — também o "se não der" quando não dá — é desistência clara: `cancelar_pedido` e se
    despedir, sem "fica guardado na conversa" nem "quer que eu cancele?".
- **24ª rodada (05/12/2026, na .f80): 57 de 57 — resolveu 57, equipe certa 57, nota 9,54 (a maior até aqui), US$ 0,52.** B10 subiu
  de 5 para 8 e D6 saiu da lista (a C16 já ouviu "1ª da fila"). Abaixo de 9: A9 (7) e, com 8, B10, C2, C12, C16 e F5. Os defeitos:
  - **A9:** "só quero entender como funciona" ouviu "Qual você prefere?" com os botões do "monta pra mim"; "vou pelo link então"
    ouviu "é só usar o link" — e o link nunca saiu na conversa: "é só usar o link" não contava como anúncio (ERR-1454).
  - **C16:** "Oi, Beatriz!" de novo na segunda resposta (ERR-1453).
  - **C12:** o aviso "Pedido cancelado" do Regem e, na mesma vez, "o pedido nº 19 foi cancelado" (ERR-1455).
  - Ficam: B10 (a regra do mínimo dita duas vezes), C2 e F5 (repetição e acolhimento).
- **.f81 (05/12/2026, a 24ª rodada; sem migration):**
  - **No código:** "é só usar/abrir/acessar o link" e "é só clicar/entrar no link" anunciam o link — ele vai junto; o "Oi"/"Olá"
    do começo sai quando o atendente já respondeu nesta conversa há menos de 1 hora (`tirarASaudacaoRepetida`); a orientação do
    cancelamento pede uma frase curta, sem repetir o número e o motivo do aviso do Regem.
  - **Nas instruções:** quem só pergunta como funciona ouve a explicação e mais nada (sem "qual você prefere?" nem OPCOES); quem
    escolhe o link recebe o link nesta resposta.
- **25ª rodada (05/12/2026, na .f81): 57 de 57 — resolveu 57, equipe certa 57, nota 9,40, US$ 0,57.** A9, C16 e D6 saíram da
  lista de baixo de 9. Abaixo de 9: F3 (7) e, com 8, A5, B10, B11, B15, B17, C12, E6 e F5. Os defeitos reais:
  - **F3:** "Pode registrar meu filho, pode ser o número 1" duas vezes e o atendente pediu "só a palavra sim" — o "pode ser" ficava
    fora das confirmações e derrubava o sim que vinha junto (ERR-1456, a quarta volta da mesma conversa); e o Trio oferecido logo
    depois de "não quero nada extra, só o X-Bacon mesmo".
  - **B11:** "Anotado, Fernanda…" e, na mesma resposta, "preciso do seu nome para o pedido" — a pergunta do passo do nome não
    trazia a confirmação da .f72 (ERR-1458).
  - **E6:** na passagem à equipe, o cupom e a promoção que a cliente tinha recusado foram oferecidos de novo.
  - **C12:** "é só me chamar 😊" em duas respostas seguidas (ERR-1457).
  - Ficam: B10 (o mínimo dito duas vezes), F5 e o acolhimento (a juíza pede uma frase de empatia em B15, B17, C7–C9 e C16); A5 e
    B17 repetem a lista que o cliente perguntou de novo (é a resposta).
- **.f82 (05/12/2026, a 25ª rodada; sem migration):**
  - **No código:** o "pode ser" no meio de um sim confirma o resumo; sozinho continua não confirmando (`semOPodeSer`); o convite
    para voltar já dito nesta conversa sai (`tirarOConviteRepetido`); a pergunta do passo do nome traz "O pedido sai no nome de…?"
    e a do "mais alguma coisa?" fecha os itens sem a oferta quando o cliente já disse que quer só isso.
  - **Nas instruções:** depois de chamar a equipe, nada do que o cliente recusou volta a ser oferecido.
- **26ª rodada (05/12/2026, na .f82): 57 de 57 — resolveu 57, equipe certa 57, nota 9,67 (a maior até aqui), US$ 0,55.** Só três
  abaixo de 9: A10 (6), B9 (8) e F5 (8). F3, B11, C12 e E6 saíram da lista (o B9 já ouviu "O pedido sai no nome de Juliana?").
  - **A10:** "qual o mais pedido?" três vezes e "não tenho o ranking" com a mesma comparação três vezes — a loja de avaliação começava
    cada rodada sem vendas e a busca vinha sem os mais pedidos que a loja real tem (ERR-1459).
  - Ficam: B9 e F5 (acolhimento: a pressa e o "não cobre" sem lamentar).
- **.f83 (05/12/2026, a 26ª rodada; sem migration; as instruções não mudam):** na avaliação, a rodada grava o histórico de vendas
  da loja (seis comandas fechadas nos últimos 12 dias, sem cliente) — a busca traz os mais pedidos e a A10 segue o caminho da loja
  real (`cadastrarHistoricoDeVendasDaAvaliacao`).
- **27ª rodada (05/12/2026, na .f83): 57 de 57 — resolveu 57, equipe certa 57, nota 9,44.** A A10 foi de 6 para 10 (a .f83
  funcionou). A mais baixa: B15 (6).
  - **B15:** num pedido de retirada gravado "Cartão", a cliente repetiu "pago no cartão" e ouviu "Quer que eu deixe o pagamento como
    cartão na maquininha?", recebeu a conferência "Cartão → Cartão (maquininha) / O entregador leva a maquininha." e, no "Pode
    alterar", de novo "Pedido em produção / Recebemos seu pedido #5…" (o mesmo aviso repetido da C10 da 25ª) — ERR-1460.
  - Ficam: F5 e o acolhimento (a juíza pede uma frase de empatia).
- **.f84 (05/12/2026, a 27ª rodada; sem migration):** a forma gravada crua ("Cartão", o "na entrega" com a nota) e a forma nova com
  o meio são o MESMO pagamento — o atendente diz que já está assim, sem conferência (`mesmoSentido`; o painel segue pelo `igual`); na
  retirada nenhum texto fala do entregador; a alteração do pedido não reenvia o aviso de status (só a troca de tipo com o pedido
  pronto); a instrução: quem só repete a forma que o pedido já tem não recebe a oferta de mudar. **E a hora na voz (ERR-1461,
  teste do dono no WhatsApp real):** ele perguntou por áudio se a entrega ia até 00h30; o texto das três respostas dizia "00:30", mas
  a voz disse "meia-noite" (o motor de voz lia a hora crua do jeito dele). A hora vai à voz por extenso, pelo código
  (`common/hora-falada.ts`): "até a meia-noite e meia", "às sete da noite", "ao meio-dia" — na voz do atendente e na do Mister.
- **Decisões do dono (05/12/2026, depois da 28ª rodada — 9,40, só estilo; ciclo encerrado):** (1) o recibo "✅ Pedido registrado",
  que repete a conferência, **fica como está**; (2) **"tanto em aceite automático e manual só deve sair um aviso"** (ERR-1463,
  LIC-809). Era assim na loja da API oficial: no aceite manual, duas mensagens com ~1 s entre elas ("em produção" e "🔑 Guarde o
  código…"); no pedido do atendente aceito na hora, três (o código, o "em produção" e o resumo). Agora:
  - na API oficial o código de entrega vai DENTRO do "em produção" e do "agendado", e nada sai à parte. A loja do n8n (Evolution)
    segue com o fluxo de fora; nos últimos 30 dias, nenhuma loja da Evolution mandou esses avisos;
  - o pedido que o atendente registra e a loja aceita na hora: o resumo do registro é o aviso e leva o código no fim
    (`codigoDoResumo`). O aceite só grava a notificação do cardápio online (`avisoNoResumo` → `soNoCardapio`), e a linha do tempo
    do pedido registra "pedido em produção — no resumo do pedido, pelo atendente";
  - não aceito na hora (a loja aceita depois, ou o Pix ainda vai cair): o resumo diz "Recebemos seu pedido!", sem o código, e o
    aceite manda UMA mensagem (o "em produção" com o código).
- **Rodada de 23/12/2026 (na .f91, a primeira desde 06/12 e a primeira com o grupo G — o chat do iFood e da 99 pela ponte):
  69 conversas — resolveu 68, equipe certa 66, nota 9,29, US$ 0,64.** O dono perguntou por que a avaliação "não estava
  atualizando": ela só roda pelo botão do Console, e a última rodada era de 06/12 — entre uma e outra, as instruções mudaram
  quatro vezes (#1862, #1864, #1876 e #1877) sem subir a `.fNN`, e a versão que o Console compara não mudava. As três falhas, todas
  do grupo G (medido pela primeira vez, não é regressão):
  - **G5 (o troco no chat):** "vou pagar no dinheiro, só tenho nota de 100" → "já chamei a equipe para confirmar o troco". O troco
    com o dinheiro na entrega é recado para quem entrega (`recado_para_a_entrega`), sem a equipe — a linha nova da `.c5`.
  - **G6 (adiantar o agendado):** o atendente passou à equipe quem pediu para adiantar o horário — só a loja decide se dá; o catálogo
    passa a aceitar os dois jeitos (`tanto_faz`).
  - **G7 ("faltou o refrigerante" no chat):** o caso do chat nascia SEM a triagem (Pouco urgente) — no WhatsApp o mesmo problema é
    Urgente. O `chamarAtendenteNoChat` usa agora a mesma regra do WhatsApp: a proposta da IA, o tipo e os sinais que o Regem
    confere no pedido; no caso aberto, o nível só sobe. Só a conversa de teste da loja aplicava a triagem no chat (V74).
- **Depois da rodada de 23/12 (.f92 e .c5; sem migration):** (1) a versão da avaliação leva a impressão do TEXTO das instruções (do
  WhatsApp e do chat) e das ferramentas — mudou o texto sem subir a marca, a versão muda e o Console compara direito; (2) sete
  situações novas das duas primeiras noites da loja-piloto só com o Regem (21→22 e 22→23/12): A15 (a 99 fechada pela plataforma, fora),
  B18 (o endereço sem o bairro), B19 (a opção única na escolha obrigatória), B20 (a loja fecha no meio do pedido, fora), C19 e C20 (o
  pedido feito pelo Anota Aí — "cadê?" e mudar) e C21 (o número do pedido dito de outro telefone). O catálogo vai a 88 situações,
  74 que conversam; a próxima rodada mede tudo junto.
- **Depois do recado à cozinha pelo chat (25/12, `.c6`; sem migration):** o catálogo está em 94 situações, 80 que conversam. As três
  novas são do chat do iFood: G8 ("esqueci de avisar, é sem tomate" — o recado tem de estar no pedido, conferido no banco), G9 (o
  pedido de observação que o cliente faz pelo app — vira caso com prazo, e a conversa segue com o atendente) e G10 ("mais uma coca" —
  ele explica o caminho do app, sem chamar a equipe à toa).
- **Rodada de 31/12/2026 (na .f107): 85 conversas — resolveu 85, equipe certa 81, nota 9,45, US$ 0,83.** A anterior (30/12, na
  .f104): 83 de 83, equipe certa 81, nota 9,48.
  - **As 4 "abriu caso sem precisar" (C18, E9, G3 e G8):** lidas uma a uma, o cliente simulado insistiu ou aceitou a oferta da
    equipe, e passar estava certo. E9, C17 e C18 já variavam de uma rodada para outra. O Portão do Console conta E9, G3 e G8 como
    piora.
  - **C26 (achar o pedido pelo que o cliente lembra, nova):** resolveu, mas disse "procurei pelo seu nome e não apareceu nenhum
    pedido". O Regem não procura por nome sozinho. Em conversa de verdade isso saiu 2 vezes em 4.716 respostas desde 01/12.
  - **C17:** citou de novo a previsão que já tinha passado, como se ainda valesse.
  - **A frase de ciência não apareceu em conversa nenhuma:** a empresa de avaliação não tinha o módulo "Perfil do cliente" ligado.
- **Depois da rodada de 31/12 (.f108; sem migration):** (1) quando o que o cliente contou não basta para procurar, a consulta diz ao
  atendente que nada foi procurado e o que ainda falta perguntar; quem já disse que não sabe vai para a equipe; (2) hora de previsão
  que já passou só é dita como passada; (3) a empresa de avaliação nasce com o "Perfil do cliente", como a loja real, e a limpeza
  apaga a prova da frase, para ela voltar a aparecer em toda rodada; (4) situação nova B22 ("Que aviso é esse?" no resumo): a
  resposta explica, o pedido segue, a prova fica gravada, e a pergunta não vira pedido sobre os dados. O catálogo vai a 100
  situações, 86 que conversam.
- **Depois da rodada da .f108 (31/12, 13h: 86 de 86 resolvidas, nota 9,37; sem migration, instruções iguais):** (1) o sim com
  "entendi", "tá" ou "tudo bem" em volta de quem pede para registrar ("Entendi. Então tá, pode registrar.") confirma o resumo, também
  depois de uma frase que repete o que ele entendeu do aviso; essas palavras sozinhas continuam não confirmando, e a fala que lembra
  mudança no pedido também não (B22, ERR-2149); (2) com a confirmação anotada, o pedido que o atendente lê diz "o cliente já
  confirmou: registre agora" — antes dizia só que faltava confirmar, e ele perguntava de novo (B13, ERR-2150); (3) quem dá só o nome, sem pedido neste telefone, faz a consulta responder que nada foi procurado e o
  que falta, igual haja ou não um pedido com esse nome; e a frase "procurei pelo nome e não apareceu", sem procura nenhuma na vez,
  sai trocada por "Só com o nome eu não consigo localizar o pedido." (C26, ERR-2144).
- **Rodada de 31/12/2026, 16h26 (as mesmas instruções, com as três correções acima no ar): 86 de 86 resolvidas, equipe certa 84, nota
  9,38, US$ 0,84.** B22 e B13 com nota 10; a C26 sem a frase da procura e com a equipe certa (nota 7: pediu mais um dado a quem já não
  sabia). As duas "abriu caso sem precisar" (C17 e E9) foram lidas: o cliente pediu ou aceitou uma pessoa, e passar estava certo.
  - **C17, de novo:** às 16h32, "o pedido segue em produção, com previsão até as 16h27". A instrução da .f108 sozinha não segurou.
    Agora (1) o pedido atrasado traz `aHoraJaPassou`, que diz que a hora venceu, como dizê-la e se há uma nova (a do entregador ao
    vivo); (2) na saída, a previsão vencida há até 4 horas vira "a previsão, que era até as 16h27, já passou", e o "se passar das
    16h27, é só me chamar" vira "se demorar mais, é só me chamar" (ERR-2145). Sem migration, instruções iguais.
- **Rodada de 31/12/2026, 19h37 (com a correção da previsão no ar): 86 de 86 resolvidas, equipe certa 83, nota 9,22, US$ 0,89.** A C17
  diz a previsão vencida como passada, a B13 tem nota 10 e a C26 não fala mais em procura pelo nome. Nas três "abriu caso sem
  precisar" (C17, C18 e E9), o cliente pediu ou aceitou uma pessoa; a régua ficou como estava. O que a rodada mostrou, corrigido sem
  migration e com as instruções iguais:
  - **B1, a única mudança errada:** o cliente escolheu o troco para R$ 100, respondeu "1" ao resumo e o troco virou R$ 50. A memória
    não guardava os botões da mensagem que o Regem manda, e o "1" foi lido na lista anterior. Agora guarda; quem só confirmou o resumo
    não muda o pedido até o registro; e o "1" que responde a outro menu deixa de valer como o sim do resumo (ERR-2158).
  - **B22:** o "1" do botão na linha de baixo do "pode registrar" fazia o atendente pedir a confirmação outra vez (ERR-2149).
  - **C11:** o pedido agendado que a loja só aceitou aparecia "em produção" no `ver_pedido`, e o atendente recusou mudar o horário
    (ERR-2159).
  - **G3 e E9:** a resposta reescrita depois de "Correção:" saía duas vezes, com o que a IA pensou no meio (ERR-2105), e "eu tinha
    falado em prazo sem ter a informação certa" ia ao cliente (ERR-2112).
- **Rodada de 31/12/2026, 21h49 (com a correção do troco no ar): 86 de 86 resolvidas, equipe certa 84, nota 9,43, US$ 0,83.** O "1" ao
  resumo foi lido certo em todas as montagens, e nenhum rascunho chegou ao cliente. O que a rodada mostrou, corrigido sem migration e
  com as instruções iguais:
  - **B22:** "Não quero receber oferta, mas o pedido pode ir. Pode registrar." ainda pedia outro "sim": o "não" às ofertas contava como
    mudança no pedido (ERR-2149).
  - **A16:** perguntado dos pedidos feitos aqui, o atendente dizia "não consigo ver o motivo" e abria um caso. Agora ele sabe quando
    nenhum pedido daqui ficou fora dos pontos (ERR-1914).
  - **C17 e C18:** "é só abrir este link" e "o link é este" passam a falar do botão (ERR-2041).
  - **C19:** "Ele mostra quando o pedido ficar pronto" ficava sem dizer quem mostra, depois que o link repetido saía (ERR-1254).
- **Rodada de 31/12/2026, 22h35 (começou antes das correções das 21h49 entrarem no ar): 84 de 86 resolvidas, equipe certa 84, nota
  9,40, US$ 0,83.** Corrigido, sem migration e com as instruções iguais:
  - **C11:** o cliente tocou em "Sim, mudar para 02h15" e o Regem recusou um horário livre. O texto do botão apagava o "amanhã" que a IA
    tinha mandado, e 02h15 de hoje já tinha passado. O dia fica; a hora dita sem dia, num pedido já agendado, vale pelo dia do pedido;
    e "às 2" dito à noite é a madrugada que vem (ERR-2164).
  - **B16:** "desisti" com o pedido em montagem: a IA chamou a ação do pedido já feito, disse que cancelou, e nada foi cancelado. Sem
    pedido feito, a ação cancela o que está em montagem (ERR-2165).
  - **B22:** "não vou mandar privacidade, pode registrar" também é o sim do resumo (ERR-2149).
- **Rodada de 01/01/2027, 01h04 (com as correções das 21h49 e das 22h35 no ar): 86 de 86 resolvidas, equipe certa 85, nota 9,23,
  US$ 0,88.** A C11, a B16, a B22 e a A16 passaram. Corrigido, sem migration e com as instruções iguais:
  - **C1:** "a loja já tem o código de entrega para informar ao entregador", ao contrário: quem diz o código, na porta, é o cliente. O
    aviso automático "Informe ao entregador quando ele chegar" chegava à IA como fala da loja. Ela passa a ler de quem é o código, e a
    frase invertida é trocada antes de sair (ERR-2169).
  - **C24:** o atendente disse o valor certo do pedido e, na resposta seguinte, avisou que tinha falado "sem consultar o sistema". A
    nota da conversa dizia "sem consulta" quando ele só tinha agido; a ação também traz o dado do sistema (ERR-2170).
  - **C17:** "se até lá ainda não tiver chegado", com a única hora da resposta já vencida, vira "se demorar mais" (ERR-2145).
- **Rodada de 01/01/2027, 01h58 (com as correções da 01h04 no ar): 86 de 86 resolvidas, equipe certa 84, nota 9,38, US$ 0,82.** A C1, a
  C24 e a C17 passaram. Corrigido, sem migration e com as instruções iguais:
  - **G5 e G3:** no chat do iFood a IA não lê o nome do cliente e chamou a Fernanda de "Ana". O nome que não está em nada do que ela leu
    vira o certo antes de sair; sem o nome da plataforma, a frase fica sem nome (ERR-2172). O raciocínio em inglês que veio junto
    ("Wait, I should not invent the name…") também sai (ERR-2105).
  - **E2:** "Anotado, Beatriz? Não, este contato é de representante, então: chamei alguém da equipe": fica só o que ela decidiu dizer
    (ERR-2105).
  - **G9:** "a cozinha já foi avisada", quando só havia o recado na tela da loja. O campo que a IA lê passa a dizer que a cozinha ainda
    não foi avisada (ERR-2173).
- **Rodada de 01/01/2027, 03h35 (com as correções da 01h58 no ar): 86 de 86 resolvidas, equipe certa 82, nota 9,45, US$ 0,92.** A G3, a
  G5, a E2 e a G9 passaram. Corrigido, sem migration e com as instruções iguais (ERR-2175):
  - **C16, C19 e C21:** o atendente prometeu um aviso que não sai: sem o app do entregador ligado, no pedido do Anota AI e no pedido
    feito por outro telefone. O pedaço da frase que promete sai, e quem pediu o aviso lê a verdade no lugar.
  - **Na loja, em 27/12, o contrário:** "assim que sair, te aviso" era verdade (pedido do nosso cardápio) e foi apagada, sobrando só "Pode
    deixar, …!". Agora cada aviso é conferido pelo seu, e a promessa que se cumpre fica.
  - **C16:** "a previsão era até as 4h21", dito às 3h41: com a hora ainda pela frente, vira "é até".
  - Não é defeito: em A16, C17, C19 e E8 o cliente simulado pediu ou insistiu na equipe; na B15 ele se contradisse.

### Q1b — O desempenho do atendente (pedido do dono, 01/12/2026)

"Um console do atendente virtual no Regem, onde temos os dados de quantos clientes atendeu, quantos casos resolveu
(alterações do pedido, retiradas, alterações de pagamento, observações, registrou pedido no WhatsApp), quantas conversas
conduziu, quantas repassou à equipe — todos os dados para análise do funcionamento do atendente." **Protótipo APROVADO pelo dono em 01/12/2026 (as recomendadas):
`mockups/regem-desempenho-atendente.html`** — a parte "Atendente virtual" nos Números do atendimento, o Console da DMS, de
onde vem cada número e as decisões DS-1 a DS-7 (a versão 2, pedido do dono: o período "Personalizar" com o dia e a hora
de início e de fim, pelos seletores do sistema — o turno que passa da meia-noite). Levantado no código (01/12): os números de negócio já são gravados em
qualquer período e por loja (o pedido do robô pelo `client_ref` "robo-whatsapp-…"; as mudanças em `pedido_alteracao` com
origem "robo"; a trava 517; o cancelamento pelo motivo; os casos em `atendimento_chamado`); os tempos, as falhas e os
clientes guardam só 30 dias e sem loja (`atendente_resposta`, `whatsapp_do_robo`); o custo por empresa em `ia_uso_dia`.
Fases: D1 (sem migration), D2 (um contador diário só da nuvem e a marca "pelo atendente"), D3 (o Console).
**D1 entregue (01/12/2026):** a parte "Atendente virtual" em Relatórios › Atendimento (`GET /atendimento/numeros/atendente` e
`…/atendente/lista`; no servidor da loja, pela nuvem), cada bloco à parte ("—" quando não lido, nunca zero), as gavetas com as
50 mais recentes pelas MESMAS condições do número e o "Personalizar" com dia e hora (a mesma conferência nos dois lados). Na
D1, o atendente se separa das outras rotinas pelo resumo do robô no caso (`detalhe.robo`) — a D2 grava a marca própria. O
pedido do delivery não abre por endereço: a gaveta mostra o número dele (o caso abre na Central). Roteiro
`frontend/roteiros/desempenho-atendente.mjs`.
**D2 entregue (02/12/2026, mig 544 só nuvem):** o **contador diário** `atendente_dia` (por empresa, LOJA, canal e dia no fuso da
operação: as conversas, as respostas, as falhas, os áudios e o tempo de cada resposta — sem texto nem telefone), gravado pela rotina
da nuvem `ContadorDoAtendenteService` a cada 5 min, que RECALCULA hoje e ontem num comando só (idempotente, a chave única) e apaga o
que passou de 13 meses; a loja sai pelo cardápio da conversa. As **respostas** dos Números (respondidas, falhas, mediana e 90% do
tempo, áudios) passam a valer em QUALQUER período e POR LOJA: a parte recente pela resposta (a hora exata), a de antes do corte de
29 dias pelo contador (dias inteiros) — a mediana e os 90% exatos pela lista inteira dos tempos. Ficam como na D1: os clientes
distintos, o "passou à equipe" por conversa e o pico (30 dias, da empresa) — contar cliente distinto num período longo pede guardar
quem é o cliente, e a DS-4 pede "sem texto de cliente". **A marca "pelo atendente"** já existe sem coluna nova: o caso pelo
`detalhe.robo` e o cancelamento pelo texto único de `common/cancelamento-pelo-cliente.ts`. Pede `.exe` (o `sync-daemon.mjs` conhece
a tabela nova em `SO_NUVEM` — V21).
**D3 entregue (02/12/2026, sem migration):** **"Atendente virtual · uso"** na aba Atendente do Console (`uso-do-atendente.tsx`, rota
`GET distribuicao/atendente/uso?dias=7|30`, Diretoria): por empresa, só números — conversas (o contador), resolveu sozinho (as
conversas do dia sem caso do atendente, DS-2), passou à equipe, falhas, tempo mediano e o custo da IA (o medidor, recurso
"atendente"); a empresa de avaliação fica de fora.

### Q2 — Triagem como no pronto-socorro (protótipo para aprovar + migration)

- **Níveis** (proposta — a decisão é do dono; inspirada na classificação de risco dos hospitais, adaptada ao delivery):

  | Nível | Tempo-alvo | Exemplos |
  |---|---|---|
  | 🔴 Imediato | já | reação alérgica relatada; cobrança em dobro ou Pix pago e pedido sumido; entregador e cliente sem se achar na porta |
  | 🟠 Muito urgente | 5 min | pedido passou da previsão; ligações/mensagens seguidas de quem espera; item faltando com o entregador ainda perto |
  | 🟡 Urgente | 15 min | item errado ou faltando depois da entrega; mudança que o robô não pôde fazer; cancelamento com o preparo começado |
  | 🟢 Pouco urgente | 30 min | dúvida que o robô não soube; nota fiscal; sugestão ou elogio que pede retorno |
  | 🔵 Não urgente | no dia | avaliação baixa sem pedido aberto; fornecedor; vaga de emprego |

- **Quem classifica**: a IA propõe (pela conversa) e o **Regem confere por sinais objetivos** — o pedido passou da previsão e
  quanto, já saiu, alergia citada, Pix/estorno, mensagens ou ligações seguidas, irritação marcada, cliente recorrente — e vale o
  **maior** dos dois. O nível **sobe com a espera** (passou do tempo-alvo → sobe um).
- **A fila**: por nível e, dentro do nível, **o que espera há mais tempo primeiro** (hoje é o mais novo em cima — decisão Q-3).
- **Na Central**: a cor, o tempo-alvo, o "por que esse nível" (os sinais) e o aviso ao gerente por nível — protótipo novo,
  continuação do `mockups/regem-central-atendimento.html`.
- **Migration**: o nível, os sinais e quando mudou no `atendimento_chamado`.

**Situação (01/12/2026): protótipo APROVADO pelo dono** (`mockups/regem-triagem-atendimento.html`, "PROTOTIPO APROVADO", com
todas as recomendadas — Q-2 a Q-4, TR-1 a TR-13). **T1 (servidor, mig 534, instruções .f49):**

- `atendimento_chamado` ganha o nível de base (`nivel`), a proposta da IA (`nivel_ia`, `nivel_ia_motivo`), os sinais conferidos
  (`sinais`), desde quando o relógio do alvo conta (`nivel_desde`) e a última mudança à mão (`nivel_manual`); `delivery_config`
  ganha os ajustes (`triagem`) — **só na linha da empresa**, os de cada loja em `lojas.<loja>` (a herança do `delivery_config` é
  por linha: criar a linha da loja só para isto tiraria dela os ajustes de entrega da empresa — ERR-450).
- As regras em `backend/src/common/triagem.ts`: o nível de base (a IA propõe no `chamar_atendente` — `nivel` e `porque` —, os
  sinais e o padrão do tipo; vale o maior — Q-4, TR-9); o nível de AGORA calculado NA LEITURA (a subida pela espera, um nível por
  alvo vencido até o teto — TR-3; o relógio para no "Pegar" e no "Aguardando" — TR-4; o prazo da plataforma — TR-2; o recado
  conta da abertura — TR-7), em TS e em SQL, comparados em 320 casos e cinco jeitos de ajustar (V74). Nada regrava a linha a
  cada minuto (ela sincroniza nos dois sentidos — V139).
- A fila da Central por nível e, dentro do nível, quem espera há mais tempo (Q-3), em SQL antes do `limit`; a posição dita ao
  cliente pela mesma conta. Cada caso traz `triagem` (o nível com o nome, a base, a proposta da IA, os sinais, a subida, o alvo
  e a última mudança à mão) para a T2 desenhar.
- **"Mudar o nível"** (`POST /atendimento/:id/nivel`): motivo sempre; qualquer pessoa sobe; descer abaixo do que os sinais pedem
  só gerente e presidente (no servidor); o diálogo manda o nível que mostrou (`visto`) — mudou no meio, 409 `NIVEL_MUDOU`.
  Depois de descer, só um sinal NOVO ou a espera sobem de novo (TR-5) — também na soma do robô. Na auditoria, subiu/desceu.
- De volta para a fila (Passar sem pessoa, deixar de aguardar), o nível que a ESPERA alcançou vira a base e o relógio recomeça.
- Os ajustes (`GET`/`PUT /atendimento/triagem`, gerente e presidente): os tempos-alvo em ordem, a subida e o teto, o aviso ao
  gerente por nível e os sinais ajustáveis; o que não vem fica (V16).
- **T1 MESCLADA (#1570, `83dc7205`, 01/12) — mig 534 aplicada na nuvem antes do merge.**

**T1b-1 (sem migration; só nuvem):** o Regem confere os sinais OBJETIVOS (`atendimento/sinais-do-caso.ts`) — ao abrir o caso
pelo robô, o pedido atrasado (a mesma régua do aviso automático e do C3), o endereço novo com o pedido na rua e a alergia citada
com o pedido ainda na cozinha (só a PALAVRA — nada interpreta a fala); na entrada da mensagem (API oficial e Evolution), com o
caso aberto, as mensagens seguidas sem resposta (TR-12, pelos ajustes da loja; a junção de 3 s conta como uma). A soma segue a
regra da T1 (vale o maior; depois da mudança à mão, só sinal novo). A posição simulada do teste do atendente conta pelo nível.
Os outros sinais da tabela (Pix pago e o pedido não confirmado, cobrança em dobro, entregador na porta, item faltando com o
entregador perto) a IA propõe pela conversa até o Regem ter como conferir cada um.

**Decisão tomada pela recomendada (a regra do dono):** o aviso ao gerente POR NÍVEL (TR-13 e os ajustes "Triagem · avisar o
gerente") **substitui** o "Avisar o gerente se ninguém pegar em N min" de hoje — o "não avisar" do Urgente e do Pouco urgente
do protótipo só faz sentido se nada mais avisa. **T1b-1 MESCLADA (#1572, `ab2c65a7`).**

**T1b-2 (mig 538, só nuvem):** a rotina do aviso (`FilaEAvisosService.escalar`) passa a marcar o caso pelo NÍVEL de agora e
os ajustes da triagem da loja — na hora, ou quando o alvo do nível vence sem ninguém pegar (`avisoDevido`) —, uma vez por
nível: a marca `escalado` ganha o `nivel` (e segue com `em` e `minutos`, que a tela e o app leem). O caso que sobe depois de
avisado avisa de novo no nível novo; o de mais de 12 h na fila não toca. A loja que tinha desligado o aviso de antes ("0")
continua sem aviso até salvar os ajustes da triagem. O WhatsApp do gerente recebe um aviso por nível
(`aviso_gestor_whatsapp.nivel`) com o emoji e o NOME do nível ("🔴 *IMEDIATO* · reação alérgica relatada"), também no modelo
fora da janela de 24 h. **TR-13:** quando alguém pega o caso, quem recebeu o aviso ganha "✅ Bruno pegou o caso de Joana às
20:17. Não precisa fazer nada." — uma linha por caso e gestor, nunca a quem pegou, marcada antes de mandar
(`pegou_avisado_em`); fora da janela de 24 h da API oficial não vai. **Divergência anotada:** sem artigo antes dos nomes (o
protótipo escreve "O Bruno… da Joana" — o artigo obrigaria a adivinhar o gênero pelo nome). **Fica para a T2:** a trilha da cor
(TR-11 — a mudança à mão já está na auditoria; a subida pela espera é calculada), o ajuste "Avisar o gerente se ninguém pegar
em N min" sai da tela (troca pelo grupo "Triagem · avisar o gerente") e o app de atendimento avisa de novo quando o nível
sobe (hoje avisa uma vez por caso). **T1b-2 MESCLADA (#1575, `bc9efa08`; mig 538 aplicada antes).**

**T2 (as telas; sem migration):** a Central passa a mostrar a triagem — em cada cartão o selo do nível (o nome sempre escrito,
o emoji escondido do leitor de tela), o tempo até o alvo ("faltam 3 min", "passou 5 min do alvo", "no dia"), o "Por quê" curto
e a faixa da cor na borda; a fila em grupos por nível com o alvo de cada um; as situações viram os níveis (com a contagem na
cor) e "Passou do alvo" ("Com prazo" e "Na fila" saem — o prazo virou sinal); o resumo do topo ("N pedem atenção agora…"). No
caso: o bloco "Por que <nível>" (o alvo, o que a IA propôs, os sinais com o nível mínimo de cada um, a subida pela espera, a
mudança à mão e "vale o maior"), o histórico da cor e "Mudar o nível" em diálogo (o motivo obrigatório, a nota de "só gerente
e presidente" abaixo dos sinais, o `visto` com o 409 que fecha e relê) e "Como a cor é decidida" em gaveta, com os tempos da
loja. Os ajustes ganham os quatro grupos do protótipo (tempos-alvo, subir com a espera, avisar o gerente, sinais), salvos pela
mesma rota e conferidos antes de gravar qualquer grupo; o "Avisar o gerente se ninguém pegar em N min" sai da tela. O alerta e o
sino: o vermelho é o Imediato; o "ninguém pegou" avisa de novo a cada nível, com o nível no texto. O app de atendimento: o selo
do nível na lista e no caso, o "por quê" e os avisos pelo nível (de novo a cada nível). Roteiro de tela `triagem` (291
conferências, 16 larguras com o caso, o diálogo e a gaveta abertos).
**Divergências do protótipo:** (1) ~~o histórico da cor não lista cada sinal~~ — **feito em 01/12 (sem migration)**: o sinal
que chega com o caso já aberto guarda a hora (`em` no jsonb dos sinais — as duas somas, a do robô e a do Regem, `comAHora`) e o
histórico ganha a linha "Sinal: … — pede no mínimo <nível>"; o sinal de antes desta versão (sem hora) segue na linha genérica;
antes: o histórico da cor é montado pelo que o próprio caso guarda — a chegada, a última mudança de
nível, cada subida pela espera com a hora e o aviso ao gerente —, não por cada sinal que chegou (a mudança à mão também está na
auditoria); (2) no app, "Mudar o nível" ~~ainda não existe~~ — **feito em 01/12** (sem migration): o botão junto do "Por que" (a barra de
baixo já tem Pegar, Passar, Aguardar e Resolver) abre a folha com os 5 níveis, o aviso de descer abaixo dos sinais e o motivo
obrigatório, pela MESMA rota do computador (com o `visto` e o 409 `NIVEL_MUDOU`); acumula para o próximo APK; (3) nos ajustes, o "Imediato: já", o prazo da
plataforma e o "sempre vale" vão como notas dos grupos, não como linhas fixas.

**T1c (01/12; sem migration; só nuvem) — os quatro sinais que a IA ainda propunha sozinha, agora conferidos pelo Regem**
(`atendimento/sinais-do-caso.ts`): **Pix pago e o pedido não confirmado** (Imediato) — o porteiro do comprovante soma o sinal
em todo caminho em que chama a equipe (o Pix que segue sem confirmar, o pedido cancelado sem o pagamento, o pedido para pagar
na entrega, nenhum pedido do número); **cobrança em dobro** (Imediato) — o pedido e o seu possível repetido (a marca
`repetido_de` da mig 360, a MESMA do painel e do KDS), os dois pagos antes, nenhum cancelado e sem "São dois pedidos";
**entregador na porta** (Imediato) — o pedido na rua e a posição do entregador de até 3 min atrás a até 150 m do endereço
(o endereço geocodificado da cerca de chegada); **item faltando com o entregador perto** (Muito urgente) — entregue há até 15
min, o entregador perto pelo ajuste "Entregador perto" da loja (padrão 500 m) e a conversa falando de item faltando ou errado (só a palavra, como a alergia). A posição é da
nuvem: no servidor da loja essa parte não roda (V1).

### Q3 — Resolver mais sozinho (um caso por vez, na ordem de frequência do catálogo)

- **Observação no pedido já feito** ("tira a cebola" depois de pedir) — uma operação nova na mudança do pedido feito, com a
  mesma trava, a via "PEDIDO ALTERADO" e o KDS (o desenho do `mockups/regem-alteracao-pedido.html`). **Conferido em
  30/11/2026: a do ITEM já funciona** — `pedido_trocar` com a linha e a observação nova repete o item com a observação
  trocada, pelo preço já pago, com a trava, a via e o KDS. A observação do PEDIDO para o entregador ("não buzinar") entrou
  como a RE-7 do protótipo da C9 (R1c, 01/12 — abaixo).
- **Retirada ↔ entrega depois do pedido feito** (quem escolheu retirada por engano) — operação nova: o endereço (com a
  referência), a taxa e a diferença no pagamento (Pix da diferença como na mudança de hoje). **Protótipo APROVADO (30/11, v2
  com o detalhe do dono — o cartão muda de KDS, RE-8): `mockups/regem-retirada-entrega.html`** — muda a decisão 8 de 03/11
  ("trocar entre retirada e entrega é com a equipe"); decisões RE-1 a RE-8 e as fases R1 (servidor) e R2 (telas). A R1 foi
  dividida para o PR ficar revisável: **R1a (01/12, sem migration, instruções .f47)** — `pedido_virar_entrega` (o endereço
  pelo `definir_entrega`, com a referência e a área conferida) e `pedido_virar_retirada`, pela MESMA alteração da equipe
  (`DeliveryService.alterar` com `tipo`: o tipo, o endereço, a taxa e o total numa gravação só); os cartões abertos trocam
  de origem balcão ↔ delivery na mesma gravação (RE-8, `ProducaoPedidoService.trocarOrigemDaVenda`); a via de quem leva sai
  pela regra do documento NOVO com "AGORA E ENTREGA/RETIRADA" (RE-6, a cozinha sem via); uma troca por pedido (RE-5); a
  entrega paga com taxa vai à equipe (RE-3); o servidor da loja precisa da 1.30.17 para trocar o tipo (`VERSAO_QUE_TROCA_O_TIPO`
  — mais antigo, a equipe, e a gravação recusa). **R1b (01/12, sem migration):** o Pix só da taxa na retirada paga no Pix do
  cardápio que vira entrega (RE-2) — o mesmo Pix do item novo (mig 373, `AdicionalPixService`, 10 minutos, o ajuste "O robô
  cobra no Pix" ligado), a conferência "Para virar entrega, eu te mando um Pix da taxa", e, pago, a rotina aplica a troca
  pela MESMA alteração (o tipo, o endereço e a taxa paga na hora, `pagoNaHora`) com o KDS; os textos (o código, o pago, o
  vencido, o alerta da Central, o caso do estorno) dizem "entrega" pela descrição do Pix (`ehPixDaEntrega`). Pelo link ou
  com o ajuste desligado, a equipe. **R1c (01/12, sem migration, instruções .f48):** a observação para o entregador depois
  de pedir (RE-7) — `pedido_observacao`: com o pedido na loja, a conferência ("📝 Para o entregador: …", sem troco e sem
  segurar a cozinha) e o "Pode alterar" pela MESMA alteração (`observacao`, somada à de antes; a via de quem leva com "OBS
  PARA O ENTREGADOR"; a cozinha sem via); não mexe no valor, então o pago e a nota não barram; já saiu, o recado vai ao app
  do entregador da loja ("Recado do cliente do pedido #57: …") — sem o app, a equipe; o servidor da loja precisa da 1.30.17.
  **R2 (01/12, sem migration):** o aviso do pedido alterado no KDS diz "AGORA É ENTREGA" ou "AGORA É RETIRADA" e "A embalagem
  e o destino mudaram." até o "Visto" (`tipoMudou` na fila do KDS, `trocaDeTipoNaoVista`); o "O que mudou" da gaveta do pedido
  mostra a troca e a observação para o entregador. **A C9 está completa.** Divergência do protótipo: o KDS diz uma frase só —
  o "Veio do KDS do balcão/delivery" da loja com dois KDS fica para depois (o cartão não sabe em qual tela está).
- **Cancelamento por imprevisto** — sozinho quando o preparo **ainda não começou**, pelo MESMO serviço do painel, com o estorno
  automático do Pix que já existe; com o preparo começado, oferece o que dá e passa à equipe com o nível 🟡 (decisão Q-5).
- **Reclamação de demora** — a previsão REAL (rastreio + OSRM quando saiu; o tempo da loja quando em preparo), o pedido de
  desculpas e, passado do limite, a equipe no nível 🟠.
- O resto, conforme o catálogo mostrar.
- **Cancelamento (C12) — o fluxo do dono (30/11/2026), protótipo APROVADO no mesmo dia com duas correções
  (`mockups/regem-cancelamento-pelo-cliente.html`, versão 2):** no KDS, só "não preparar este pedido" (o que já saiu pode ir
  para outro pedido), em todo cancelamento; ao entregador, "aguarde a loja" na tratativa e, cancelado, "desconsidere e siga
  para a próxima entrega" ou "volte à loja". **K1 (servidor, mig 529) feita:** `common/cancelamento-pelo-cliente.ts`, a ação
  `cancelar_pedido_feito` do atendente (instruções .f46), a pausa pela trava da 517 com o "quer" = "Cancelar o pedido" (sem
  coluna nova — o servidor da loja antigo segura igual), o "Seguir com o pedido" pelo "Liberar o pedido" com a mensagem da
  equipe (avisada uma vez, marcada no caso), os avisos ao entregador como `outro` (a 391 só aceita os cinco motivos) e a marca
  "pelo cliente" no aviso do KDS. O nome do entregador ao cliente continua só com a permissão dele (ERR-623). **K1 no ar
  (#1544, mig 529 na nuvem). K2 (telas) feita:** o KDS ("Não preparar este pedido", "Cancelado pelo cliente", a faixa
  "Cliente quer cancelar" sem hora e o "Aguarde a equipe"), o painel e a gaveta ("Cancelar o pedido" e "Seguir com o
  pedido" com a mensagem ao cliente) e o ajuste em Delivery › Configurações › Atendimento. O que segue é o registro do
  pedido:
  A regra Q-5 ("sozinho antes do preparo") esbarrou num dado: o Regem não sabe quando o preparo começa — o "iniciar" do KDS
  foi marcado em 3 de 3.356 cartões em 30 dias, e o aceite leva 19 s na mediana (10 pedidos do cardápio). O dono definiu:
  um ajuste "O cliente cancela pelo atendente", **ligado de fábrica**; em análise ou em produção (desde 29/12/2026, regra do
  dono, só até 20 minutos em produção: depois, a cozinha segura e a equipe decide — CP-9), o atendente cancela sozinho
  (pelo serviço do painel, com o estorno do Pix) e a cozinha recebe "cancelado pelo cliente"; em rota, diz que já saiu, o
  nome do entregador (da loja, com o app) e o contato se ele compartilha e o cliente quer, e o "não vou receber" avisa o
  entregador e vai para a equipe; desligado, o pedido que não saiu fica em pausa e vai para a equipe. Decisões CP-1 a CP-8 no
  protótipo (o pedido pronto vai para a pausa — CP-3); fases K1 (servidor, mig 529) e K2 (telas).
- **Ordem medida em 30/11/2026** (leitura do banco, só contagens): 22 conversas de cliente no WhatsApp em 60 dias — pouco para
  ordenar pela frequência (retirada × entrega e demora em 2 conversas cada; cancelar e observação em 1). Começou pela demora,
  que fica nos arquivos do atendente (a sessão de auditoria mexia no `delivery.service.ts` ao mesmo tempo).
- **Demora (C3) feita em 30/11/2026 (sem migration; instruções .f45).** Em cima do que existia: o aviso automático de atraso
  (mig 347) já tinha a conta do prometido — entrada do pedido + o tempo de entrega ou de retirada da loja — e a tolerância que
  a loja ajusta (`robo_config.aviso_atraso_tolerancia_min`, padrão 10). `common/prazo-do-pedido.ts` lê os dois numa consulta
  (a config da loja → a da empresa, nunca a de outra filial) e o `acompanhar` do "cadê meu pedido?" ganhou `previstoAte`,
  `atrasadoMin`, `chamarAEquipe` e `lojaAvisouOAtraso`. O atraso saiu do "pergunte antes": a situação, a hora (a do entregador
  ao vivo, senão a da loja) e a desculpa sem humor; com `chamarAEquipe` (passou do prometido + a tolerância e o entregador não
  está com a previsão ao vivo), a equipe direto, urgente. Só o pedido do cardápio próprio sem agendamento (o do iFood e o da
  99 têm o prazo da plataforma); a retirada pronta não está atrasada. O "🟠" é o "urgente" de hoje até a triagem (T1).
- **Tirar item de pedido pago no Pix e devolver só o valor dele (05/12/2026; mig 557, só nuvem; instruções .f85).** Pedido do
  dono: a cliente pagou um sanduíche a mais no Pix e quis tirar depois de confirmado. Protótipo
  `mockups/regem-estorno-parcial-pix.html` versão 1, APROVADO no mesmo dia com as recomendadas (EP-1 a EP-11). Feito numa PR
  só (E1 servidor, E2 atendente, E3 telas): `pedido-alterado/devolucao-pix.ts` (a conta — o item menos a parte do cupom, o
  frete fica — e os motivos), `devolucao-pix-base.ts` (o que o pedido e a loja dizem), `cardapio/devolucao-pix.service.ts` (a
  fila, a devolução parcial pelo gateway, o desfecho, o caso depois de três falhas e o aviso ao cliente só com o banco
  confirmando), o recálculo ao centavo na transação da alteração (409 `VALOR_DA_DEVOLUCAO`), o estorno do cancelamento que
  pede só o que falta, o diálogo da equipe com a senha do gerente e a situação na gaveta da alteração. O ajuste "O atendente
  devolve no Pix o item tirado de pedido pago" nasce **desligado** (EP-10) até o teste com um Pix de verdade; vale também para
  o caminho da equipe. Testes: as contas (`devolucao-pix.spec`, `robo-mudanca-devolucao.spec`) e o caminho inteiro com
  Postgres (`robo-mudanca-pg.spec` › "a devolução parcial do Pix": a conversa, o valor errado recusado, a repetição, a equipe,
  o banco que recusa três vezes e o cancelamento depois).

### Q4 — Endereço pela localização do WhatsApp

- A localização dá a rua (o `nearest` do OSRM devolve o nome da rua mais próxima — **[confirmar na documentação do OSRM e no
  nosso servidor]**) e a taxa pela distância/área; o atendente pergunta **o número, o complemento e o ponto de referência** (a
  referência sempre), mostra o endereço inteiro e **só grava depois do "confirmo"**.
- **Feito em 30/11/2026 (sem migration)** — confirmado na documentação do OSRM v5.24 ("Waypoint object": `name` = a rua em
  que o ponto encaixa, `distance` = os metros até ela; sem número nem bairro). **No nosso servidor ainda [confirmar]:** o
  primeiro teste real mostra se o extrato da VPS traz os nomes — sem nome, o atendente pergunta a rua como antes. O
  Nominatim público ficou de fora: a política dele pede para não mandar dado pessoal, e a localização da casa do cliente é.
  `common/rua-pelo-mapa.ts` (`ruaPeloMapa`, até 80 m da rua, 2,5 s de espera); `RoboPedidoService.enderecoPelaLocalizacao`:
  só a localização → na loja por distância ou no mapa, a área primeiro (fora dela, o "não cobre" antes de perguntar o
  número) → a recusa com `pelaLocalizacao` (a rua do mapa e se atende) e `perguntar` (conferir a rua, o número, o
  complemento, a referência e, na loja por bairro, o bairro); nada gravado. O endereço inteiro aparece no resumo antes de
  registrar. Teste com banco em `cardapio/robo-pedido-pg.spec.ts` (reprova sem a mudança).

### Q5 — "Entregador chegando" para apartamento e condomínio

- Quando o complemento ou a referência indicam apartamento, bloco, torre ou condomínio, um aviso personalizado que diz que o
  entregador **está chegando e pergunta se o cliente pode aguardar na portaria** (o dono, 29/11: "avisar que está chegando, se
  pode aguardar na portaria"), **uma vez por pedido**, pelo tempo estimado (a posição do app do entregador +
  OSRM) ou, sem rastreio, pela distância. Entrega da plataforma (iFood/99 com entregador deles) fica de fora — ela avisa. Fora
  das 24 h, o modelo `chegando` que já existe. N e a distância: decisão Q-6.
- **Feito em 30/11/2026 (mig 527, só nuvem, nasce desligado)** — `backend/src/common/aviso-da-portaria.ts`. O que já existia e foi
  aproveitado: a cerca automática de chegada a cada posição do app do entregador (`EntregadorService.checarChegada`), a rota do
  OSRM com o cache do rastreio e o aviso ao entregador da mig 391. Ligar: Delivery › Entregadores › "Aviso antes para apartamento e
  condomínio" (2, 3 ou 5 minutos). Os botões: "Aguardo na portaria" sempre e "Deixe na portaria" **só no pedido já pago** (o
  dono, 30/11: "hoje entregador não é obrigado a subir em prédios… a não ser que seja para entregador deixar na portaria caso já
  esteja pago" — o "Não consigo descer" do primeiro desenho saiu); o pagamento se confere de novo quando a resposta chega, e o
  recado "deixe na portaria" leva ao entregador o código de entrega (com o código ligado, o app só conclui com ele). Na janela
  de 24 h, o texto com os botões; fora dela, os modelos `pedido_chegando_portaria_pago` (dois botões) e
  `pedido_chegando_portaria` (um) depois que a loja manda os "Modelos de utilidade" e a Meta aprova (até lá, o
  `pedido_chegando`). A resposta vai ao app do entregador como "Resposta ao aviso da portaria". Sem o OSRM, a linha reta a 300 m
  por minuto (estimativa — calibrar com a loja).

### Q6 — O entregador que saiu

- Quando o pedido sai pelo app do entregador da loja, o atendente sabe quem está levando; **se o entregador liberou o contato**
  (a mesma permissão de hoje), passa o contato ao cliente que pedir. Sem permissão, oferece a ponte (o atendente avisa o
  entregador pelo app — já existe o aviso ao entregador).
- **Feito em 30/11/2026 (sem migration)** — o `acompanhar` (pedidos do cliente e o pedido feito do `ver_pedido`) traz
  `contatoDoEntregador` (nome e telefone, só com "compartilhar contato" ligado no app) e `entregadorAvisado` (um aviso aberto
  do MESMO entregador, lido no banco), só no pedido que saiu com o entregador da loja; "me passa o número do entregador" e
  afins avisam o entregador no app como "o cliente está perguntando pelo pedido". Regra em
  `common/entregador-para-o-cliente.ts` (`entregadorParaOAcompanhar`); teste com banco em
  `entregador/avisos-do-entregador-pg.spec.ts` (o caminho inteiro: pedir → avisado → sem e com a permissão → respondeu →
  trocou de mão → entregue).

### Q7 — Jeito humano e impaciência

- **"Digitando…" do começo ao fim** também na Evolution (a presença "composing" já é mandada; falta renovar como na oficial).
- **Nunca instantâneo**: um tempo mínimo de acordo com o tamanho da resposta, com o "digitando" ligado — calibrado DEPOIS da
  troca da VPS (hoje a resposta leva 12–25 s; nada a segurar).
- **"Gravando…"** antes do áudio onde o WhatsApp deixa: **[confirmar]** se a API oficial tem indicador de gravação (a
  documentação de "Typing indicators" citada no código fala do "digitando"); na Evolution, **[confirmar]** a presença de
  gravação no código da versão em uso (hoje o Regem manda só `composing` — `whatsapp/whatsapp.service.ts`, `mostrarDigitando`).
- **Impaciente** (várias mensagens seguidas, ligações seguidas, irritação): resposta curta, **em áudio**, e subida na triagem.
- **Q7a feita em 30/11/2026 (sem migration)** — o "digitando" e o "gravando". Conferido: a API oficial só tem o "digitando"
  (doc da Meta, "Typing indicators": `type` só `text`; some ao responder ou em 25 s) — **não existe "gravando" na oficial**; o
  Baileys tem `recording` (`WAPresence`), e a Evolution v2 manda a presença, espera o `delay` e manda "pausado" no fim (o
  código dela). Na loja por QR: o "digitando" agora se renova até a resposta sair (`renovarNaEvolution`: 9 s no ar, a cada
  10 s, depois do "pausado" da anterior; antes eram 10 s e nada mais); e **"gravando…" enquanto a voz do atendente é gerada**
  (`RoboRespostaService.mostrarGravando`, chamado pelo `atendente.service` antes da voz) — sem somar espera nenhuma. Falta:
  o "nunca instantâneo" (depois da VPS) e o impaciente (com a triagem).
- **Q7b feita em 01/12/2026 (sem migration) — o cliente impaciente.** A régua é a MESMA da triagem (TR-12): N mensagens
  seguidas sem resposta numa janela, pelos ajustes "Triagem · sinais" da loja (3 em 2 min no padrão; a junção de 3 s conta
  como uma). Com o caso aberto, ele já subia para Muito urgente (T1b-1); agora, quando o ROBÔ atende, a entrada (API oficial e
  Evolution) conta pela conversa que o portão do "robô do outro lado" já lê (`atendimento/impaciente.ts`) e o atendente recebe
  no bloco da conversa "O cliente está IMPACIENTE… responda CURTO — no máximo duas frases" (sem custo). **O áudio**: o ajuste
  novo "Responder em áudio ao cliente impaciente" (Triagem · sinais) — a voz gasta a franquia de áudios do DMS Graph, então
  **nasce desligado** (a regra do custo mínimo do dono, 20/11); quem pediu por escrito recebe por escrito. Decisão tomada pela
  recomendada: o ajuste do áudio da pausa ("quando o cliente insistir") NÃO foi reaproveitado — ele é da pausa e diz isso na
  tela. Falta da Q7: o "nunca instantâneo" (depois da troca da VPS).
- **Q7c feita em 09/12/2026 (sem migration) — nunca instantâneo.** Com a VPS e a API no Brasil e os 4 fluxos do n8n desligados
  (o dono, 09/12), a resposta de texto do atendente no WhatsApp espera um piso pelo tamanho, contado da última mensagem do
  cliente, com o "digitando…" no ar: 2,5 s + 35 ms por letra, até 10 s; o impaciente 1,5 s + 10 ms por letra, até 4 s. Só o que
  falta: a junção de 3 s e o tempo da IA já contam. A voz, a conversa de teste, os outros canais e a mensagem sem a hora (ou
  velha, ou no futuro) ficam fora. Medido antes (09/12, 3 dias, 217 respostas, só números): 173 letras na mediana (p90 328); o
  atendente levava 2,8 s / 5,2 s / 8,7 s (p10/p50/p90) depois da junção. A trilha ganha `msPiso`; `ATENDENTE_PISO=0` desliga.
  Regra em `atendente/piso-da-resposta.ts`. **A Q7 está completa.**

### Q8 — Ligações (ver `docs/estudo-ligacoes-whatsapp.md`) — POR ÚLTIMO (o dono, 29/11: "deixando a ligação para o fim")

**FORA DO PLANO (o dono, 01/12/2026):** "Q8 NÃO TEM A POSSIBILIDADE DE NÃO USARMOS A COEXISTÊNCIA. SE SÓ DESSA FORMA
CONSEGUIRÍAMOS USAR AS LIGAÇÕES, ENTÃO NÃO TEREMOS O TRATAMENTO DESSE RECURSO" — o número em coexistência não recebe ligação pela
API ([M13] do estudo). Não reabrir sem o dono. O texto abaixo fica como registro.

- **F1** (a primeira das ligações): detectar e contar a ligação, responder por áudio no WhatsApp ("vi que você ligou…") e subir a
  prioridade. Na oficial pede o número **fora da coexistência**, limite ≥ 2.000 e o recurso ligado na Meta; na Evolution, o evento
  `CALL`. **[confirmar]** o número da loja (coexistência e limite) antes de começar.
- **F2**: a equipe atende e liga pela plataforma (WebRTC no navegador; R$ 0,0556/min para ligar). **F3**: voz com IA — depois.

### Q9 — O chat do iFood e da 99 (pela ponte) como o WhatsApp (pedido do dono, 09/12/2026) — APROVADO em 09/12/2026

O dono: "verificar uma forma do atendimento via ponte ser similar ao do whatsapp. Qualquer msg que o cliente responde na ponte
pelos marketplaces já estão sendo repassadas para atendimento até quando não é necessário." Protótipo
`mockups/regem-chat-ponte-como-whatsapp.html` v1 (CH-1 a CH-8, a recomendada primeiro) — **APROVADO pelo dono em 09/12/2026 com
as recomendadas** ("decisões considere as recomendadas"). **CH-4, a resposta do dono:** "hoje despachamos pela Eclética, depois
vai ser pelo Regem" — o iFood e a 99 saem sem o entregador marcado no Regem; a F2c espera o despacho pelo Regem. A parte 1 já
está no ar: o ERR-1707 (#1694) — a IA do chat passou a receber o pedido da conversa.

**Entregue (ramo `feat/ponte-chat-f2`, uma PR só — F2a e F2b):**

- **F2a:** o pedido do chat com os itens e a observação, a forma e o troco, o agendamento e quem leva (`pedidoParaOAtendente` e
  `CAMPOS_DO_PEDIDO_DO_CHAT`); a ferramenta `recado_para_a_entrega` (com o entregador marcado, o aviso ao app dele — mig 391; sem
  ele, a tela da loja); as instruções do chat revistas. **A conversa inteira na avaliação do atendente (V131):** as situações G1–G7
  do catálogo (`docs/atendimento-situacoes.md` › G) — o pedido do preparo vira do iFood ou da 99 (a 99 ligada pelo CLIENTE, como a
  plataforma manda), a fala entra pela ponte de verdade (`PonteChatService.receber` com `naoEntregar`, só na empresa de avaliação,
  com a ponte simulada sem segredo de pareamento — nada sai para a plataforma), o atendente responde pelo `responder` e o que o
  cliente leria é a fila de saída do chat; o "resolveu" do recado confere onde ele ficou (tela da loja × app do entregador, e o
  "quer falar").
- **F2b (mig 571, só nuvem):** `entrega_recado` — o recado sem entregador marcado na tela da loja (Painel do Delivery, com som e
  "Visto"), sem caso.
- **Achados no caminho:** (1) o chat só ia ao atendente com as variáveis do n8n preenchidas — com os fluxos desligados (09/12),
  limpá-las faria o chat cair nas regras calado; agora vale também o motor do Regem que aceita a empresa (`atendenteDisponivel`);
  (2) o caso do chat não grava o `nivel` — a avaliação o confere pela conta da fila (`baseDoCaso`); (3) as partes de uma resposta
  longa no chat empatavam no `now()` e podiam sair trocadas — ERR-1736 (latente: 0 em 30 dias na produção).
- **Falta:** a F2c. A condição da CH-4 chegou: de 21 a 24/12, na loja-piloto, 43 dos 50 pedidos do iFood e da 99 saíram pelo Regem com o
  entregador marcado (22/12: 15 de 15).

**A ponte conferida em 24 e 25/12 (pedido do dono: "verifique a eficácia da ponte, possibilidade de melhorias") — sem migration:**

- **O iFood estava mudo desde 09/12, às 19h30.** A tela do pedido no Gestor mudou e a ponte 0.8.0 não achava mais o resumo: das 34
  conversas de 09 a 24/12, o Regem respondeu nenhuma (antes, 35 de 81, em meio minuto), e 12 ficaram sem resposta e sem caso. Na
  99, uma janela aberta na frente do chat calou dez noites. A ponte **0.8.1** lê as duas telas (ERR-1942).
- **Quem fica sabendo:** o canal que para de enviar avisa a loja e a DMS, a tela Atendimento mostra desde quando, e o robô deixa de
  prometer resposta por ele. A resposta que não saiu vira caso (ERR-1944), e o caso do chat nasce com a triagem do WhatsApp.
- **O entregador:** a mensagem dele ao cliente pelo chat existe no app desde 10/11, mas nenhuma saiu até hoje, e dos 28 avisos que o Regem mandou
  ao app nenhum foi visto: os entregadores da loja-piloto não usam o app. O atendente só diz "avisei o entregador" com o app dele
  ligado (ERR-1943). Sem o app em uso, a F2c não tem de onde ler a vez na rota.
- **O que o iFood permite (lido na documentação e no blog de parceiros em 25/12):** a loja confirma, avisa que está pronto, despacha, cancela e
  rastreia; **não há operação para o sistema da loja pôr, trocar ou tirar um item**. Quem muda é o cliente, no app: troca de item, retirada de
  ingrediente, observação e, com entrega da loja, o endereço. O pedido chega no chat e a loja tem 5 minutos para aceitar ou recusar; sem
  resposta, o pedido segue como estava. Aceito, vem o aviso `ORDER_PATCHED` ou o de mudança de endereço, que o Regem já recebe e abre como caso. A loja
  também pode propor a troca de um item em falta ("Substituir itens"). Fontes:
  [operações do pedido](https://developer.ifood.com.br/pt-BR/docs/food/guides/modules/order/endpoints/),
  [eventos](https://developer.ifood.com.br/pt-BR/docs/food/guides/modules/order/events/) e
  [como evitar cancelamentos](https://blog-parceiros.ifood.com.br/como-evitar-cancelamentos/).

**F3 — a cozinha (pedido do dono, 24/12: "a mesma dinamica e recursos quando atende no whatsapp do cardapio regem") — sem migration:**

- **O recado à cozinha (CH-9 a CH-11).** "Sem cebola", "manda ketchup": o que não muda preço nem item vai, pela ferramenta
  `recado_para_a_cozinha`, ao item do cartão do KDS ("CLIENTE PEDIU 20:41: sem cebola"), com o aviso de pedido alterado, a uma via
  "PEDIDO ALTERADO" e ao Painel, no iFood e na 99. Pedido pronto: só ao Painel, e o atendente diz que pediu para a loja ver se ainda
  dá. Alergia: a cozinha e a equipe. O campo `recadoParaACozinha` diz à IA para onde ele vai, pela mesma regra da gravação.
- **O pedido de mudança feito pelo app do iFood (CH-12 e CH-13, ERR-1961).** De 05/11 a 20/12 foram 7 na loja-piloto (6 de observação,
  1 de troca de itens), todos tratados como conversa comum. Agora abrem o caso "Mudança no pedido" com o relógio dos 5 minutos; a
  observação vai à cozinha na hora e a troca de itens espera a loja aceitar no Gestor. O atendente sabe o que já foi pedido
  (`mudancaPedidaNoApp`) e nunca diz que a loja aceitou.
- **Quem fica com a conversa.** Enquanto ninguém pega esse caso, o robô segue; quem o pega, ou responde por ele, fica com ela. A conversa
  do iFood aparece dentro do caso, na Central e no app de atendimento (no app, com o próximo APK). Vale também para o "Mudança no
  pedido" que a integração do iFood e da 99 abre sozinha: o item que a plataforma tirou, o outro endereço e o cancelamento que ela não
  fez (ERR-1974).
- **Continua com a equipe:** cancelar, reembolso, forma de pagamento e CPF (são da plataforma), o que faltou ou veio errado e, na 99,
  mudar itens e endereço.
- **Para decidir depois:** a ponte apertar "Aceitar" ou "Substituir itens" no Gestor pela loja. Antes, é preciso ver essa tela com um
  pedido de verdade.

- **Medido (30 dias até 09/12, só contagens):** 38 casos do chat (27 do iFood, 11 da 99), 29 fechados como "não foi reclamação"
  (média de 8 h até fechar, mediana 4 h). Causa: o atendente chamou 26, sem o robô 7, nenhum PC enviava pelo chat 5. Assunto:
  entregador 8, mudar o pedido ou a observação 7, problema com o que chegou 5, endereço 2, onde está 2, cancelar 1, sem assunto 7,
  outros 6. Nenhum dos 228 pedidos do iFood e da 99 despachados em 6 dias tinha o entregador marcado (cardápio próprio: 10 de 12).
- **F2a (sem migration, só a API):** o `pedido` do chat ganha os itens com a observação, a observação do pedido, a forma de
  pagamento e o troco, o agendamento, o motivo do cancelamento, o primeiro nome de quem leva e a vez na rota — nos DOIS lugares
  (`pedidoParaOAtendente` e `CAMPOS_DO_PEDIDO_DO_CHAT`, a lição do ERR-1707); nunca telefone. A ferramenta de recado à entrega
  pelo aviso ao entregador que já existe (mig 391), "avisei" só depois de gravar; as instruções do chat revistas (CH-1 a CH-7) e as
  situações novas no catálogo da avaliação antes de ir ao ar (V131). CH-8: dois pedidos do cliente na 99 → pergunta qual.
- **F2b (1 migration):** o recado sem entregador marcado — `entregador_aviso.colaborador_id` é obrigatório — vai à tela da loja
  (Painel do Delivery e "Quem leva?", com som e "Visto"), sem caso; segue para o app de quem for escolhido no despacho.
- **F2c (dependia da CH-4; desde 21/12 o iFood e a 99 saem pelo Regem, com o entregador marcado — falta o app em uso):** a vez na rota no chat, o "está indo até você"
  (motivo novo no aviso do chat — migration) e a conversa do entregador pelo chat.
- **Fora:** os 5 "nenhum PC enviava" são da ponte da 99 (acompanhamento da ponte); os 7 sem o robô — conferir um a um.

### Q10 — O papo fora do assunto (pedido do dono, 12/12/2026) — APLICADO sem protótipo

O dono: "um usuario perceber ou se impressionar com atendimento e ficar puxando conversas aleatorias com nosso atendente
virtual, para nao ficar queimando tokem… dar uma desculpa gentil… e parar de responder ao cliente, a nao ser que ele volte a
perguntar sobre pedido ou sobre algo do restaurante… eu nao sei o ponto certo de iniciar essa desconversa segura, se puder
indicar um." Depois da análise: "nao precisa montar prototipo dessa vez pode aplicar" — as recomendações abaixo.

- **O ponto:** a 3ª mensagem SEGUIDA fora do assunto, sem nada da loja em aberto. 1ª e 2ª: o atendente responde como sempre (a
  regra 7 das instruções — "por aqui eu cuido dos pedidos").
- **A despedida (na 3ª):** gentil e VERDADEIRA, uma vez — por aqui ele cuida dos pedidos e das dúvidas da loja; quando o cliente
  quiser pedir ou tiver uma dúvida da loja, é só mandar. **Trocada:** a "pequena mentira" do pedido ("tenho outros atendimentos,
  vou demorar") — o atendente nunca se passa por pessoa (`.f22`), e a desculpa inventada viraria reclamação ("disse que ia
  responder e não respondeu").
- **Da 4ª em diante:** silêncio. Cada mensagem passa por uma conferência leve com IA (o mesmo modelo, sem o cardápio, as instruções
  ou as ferramentas; resposta LOJA ou FORA; até 8 s). Voltou à loja, na dúvida ou a conferência falhou: responde e a contagem
  zera. Sem "digitando" na conversa calada (só lida); se ele for responder, o indicador volta.
- **Nunca conta nem cala:** pedido sendo montado, pedido do cliente em andamento, foto, documento, vídeo, localização, contato,
  resposta a botão da loja, áudio que não deu para entender, a mensagem retomada, o chat do iFood e da 99, os comentários. Quem
  decide é o servidor (V131).
- **Quem marca:** a própria resposta do atendente, com a linha `ASSUNTO: fora` no fim (tirada antes de enviar) — sem chamada a
  mais; na dúvida, não marca. O estado na memória da conversa (`atendente_turno.trilha.assunto`); zera em 6 h.
- **Ajuste:** Delivery › Configurações › Atendimento › "Assuntos que não são pedido" › "Papo fora do assunto" — na 3ª (padrão) a
  10ª mensagem, ou "Não encerrar (responde sempre)".
- **Medida:** o bloco "Papo fora do assunto" no Desempenho do atendente (despedidas, mensagens sem resposta depois, conversas); a
  calada não entra nas respondidas nem no tempo de resposta.
- **Mig 575 (só nuvem):** `robo_config.fora_do_assunto` e a situação `calada` em `atendente_resposta`.
- **Custo:** a conferência leve só roda depois da despedida, com poucas centenas de palavras de entrada e uma de saída — bem
  menos que a resposta inteira (as instruções, o cardápio e as ferramentas), que é o que o papo gastava a cada mensagem.

### Q11 — A fala que não espera a IA (20/12/2026; AG5 do plano dos agentes) — sem migration e sem tela

Do plano dos agentes: "reconhece 'passei mal', alergia, 'quero apagar meus dados' e bebida para menor, e chama uma pessoa na
hora". Até aqui, chamar dependia de a IA lembrar: a tabela dos níveis punha a reação alérgica no Imediato, mas "passou mal", os
dados pessoais e o menor não estavam entre os casos de chamar direto.

- **O que o Regem reconhece** (`atendimento/fala-delicada.ts`, puro): **saúde** (passou mal, intoxicação, vômito, diarreia, falta
  de ar, inchaço, foi parar no hospital), **menor com bebida alcoólica** (a idade e a bebida na mesma mensagem ou em duas da mesma
  conversa) e **dados pessoais** (apagar ou saber os dados, LGPD).
- **Precisão antes de alcance:** "passei mal o endereço", "passando mal de fome", "ninguém passou mal", "tem 10 anos que sou
  cliente" não contam. A fala que escapa segue com a IA, como sempre; a que entra por engano tiraria o robô da conversa.
- **A ordem:** a equipe é chamada ANTES de a IA responder, pela mesma ferramenta de sempre (a fila, o horário da equipe, o aviso ao
  gerente, a conversa de teste). A IA escreve a resposta já sabendo que a equipe foi chamada e o que não pode dizer: conselho de
  saúde, se foi ou não a comida, reembolso, que já apagou os dados. Na saúde, manda procurar atendimento médico (192, SAMU).
- **O nível:** sinais novos na triagem — passou mal (Imediato), menor e bebida (Muito urgente), dados pessoais (Pouco urgente). Valem
  também quando foi a própria IA que chamou, pelo resumo do caso; e no Direct, Messenger, comentário e chat do iFood e da 99.
- **Os cantos:** a fala que chega enquanto a IA responde também conta; nunca é "papo fora do assunto"; a IA que falha não chama a
  equipe duas vezes; a IA que chama de novo recebe o mesmo retorno (uma segunda chamada calaria a resposta no chat e no Direct, V83).
- **A alergia perguntada não muda:** "tem lactose?" o atendente responde pelos alérgenos cadastrados e pergunta se a pessoa quer a
  equipe (a regra do dono de 16/11). Só a reação já acontecendo chama na hora.
- **As fontes:** vender, servir ou entregar bebida alcoólica a menor de 18 anos é crime (ECA, Lei 8.069/1990, art. 243, com a redação
  da Lei 13.106/2015); ver e apagar os próprios dados é direito do titular (LGPD, Lei 13.709/2018, art. 18).
- **Medida:** das 835 mensagens guardadas em 90 dias, a única com palavras destas é a da avaliação automática (D8): nenhum cliente
  seria tirado do atendente por engano. Três situações novas no catálogo da
  avaliação (D11, E7 e E8) medem na próxima rodada.
- **O que NÃO entra:** apagar os dados continua sendo da loja; o Regem não apaga nada pela conversa.

### Q12 — O teto do que o atendente faz sozinho com dinheiro e nota (20/12/2026; AG5 do plano dos agentes) — sem migration e sem tela

Do plano dos agentes: "teto de devoluções por dia e por cliente, e limite por dia na troca de nota. Passou do limite, o caso vai
para a equipe". O atendente já podia cancelar o pedido pago no Pix, tirar item devolvendo o valor e trocar a nota para pôr o CPF
quantas vezes o cliente pedisse.

- **Os números** (`cardapio/teto-do-atendente.ts`), em 24 horas corridas: **2 devoluções no Pix para o mesmo cliente e 10 na
  loja**; **2 trocas de nota para o mesmo cliente e 10 na loja**. São folgados para o uso de hoje: de 06/11 a 07/12 a loja-piloto
  teve 1 devolução de item e 5 de pedido. Mudar é trocar um número no código.
- **O que conta:** o que o atendente FEZ, lido do próprio pedido e da nota — o cancelamento a pedido do cliente pago no Pix, o item
  tirado com a devolução e a nota cancelada para sair com o CPF. O que a equipe faz não conta e não tem teto; o pedido que se paga
  na entrega cancela como sempre, porque não devolve nada.
- **Passou do limite:** no cancelamento, a cozinha segura o pedido e o caso vai urgente para a equipe, como no ajuste desligado; no
  item, o atendente oferece a equipe; na nota, o CPF fica anotado e a equipe recebe o aviso. O caso do cancelamento e o da nota dizem
  o porquê com a conta; o cliente não ouve falar de limite.
- **Uma regra só:** o teto entra na base da devolução, e por isso o que o atendente vê, o que confere e o que faz respondem a mesma
  coisa. A conta que não se lê também vai para a equipe.
- **O que fica de fora:** o pedido agendado, que o cliente também cancela sozinho pela página do pedido, dentro do prazo dele; e a
  loja com servidor ligado, onde a troca da nota já é com a equipe.

### Q13 — O véu do cliente no chat do iFood e da 99 (20/12/2026; D-AG-33 do plano dos agentes) — sem migration e sem tela

Da decisão D-AG-33: "no chat do iFood, o texto vai à IA sem nome, telefone nem endereço, até o iFood responder. A ponte fica como
está, sem ampliar". Vale também para a 99, que usa o mesmo caminho.

- **Como funciona** (`common/veu-do-cliente.ts`, puro): o nome, o telefone, o e-mail, o documento e o endereço viram uma marca antes
  de ir à IA — "[nome]", "[endereço 1]" — e voltam a ser o que eram no que ela escreve. O cliente continua sendo tratado pelo nome e
  o recado "moro na rua tal, nº tal" chega inteiro a quem entrega.
- **Onde vale:** em tudo o que o atendente virtual manda à IA nesse chat — a mensagem, a conversa guardada, o pedido e o retorno das
  ferramentas — e na sugestão de resposta do copiloto da Central, nos casos do iFood e da 99. O WhatsApp, o Direct e o Messenger
  seguem como eram: lá o atendente precisa do endereço para montar o pedido.
- **O que o Regem guarda não muda:** a conversa, o caso e o recado continuam com o texto do cliente.
- **O limite:** o endereço é reconhecido pelas palavras ("rua", "avenida", "apto 302", o CEP) com o número ou o nome logo depois. Uma
  referência solta, como "perto da padaria", segue como texto.

### Q14 — O robô do outro lado e a noite de Natal (pedido do dono, 26/12/2026) — sem migration e sem tela

O dono: "quando detectar um robô não tem necessidade de jogar para atendimento". A mensagem de um robô (texto automático, repetida ou sem
conteúdo) fica sem resposta e sem caso; a pessoa que escreve depois, no mesmo número, é respondida (`whatsapp/robo-do-outro-lado.ts`).
Junto, o que a leitura da noite de 25/12 mostrou, cada um com o teste: ERR-2009 a ERR-2017 e a linha de 26/12 do changelog.

Fica para decidir com o uso: avisar "seu pedido ficou pronto" a quem pediu pelo Anota Aí e pede esse aviso no nosso WhatsApp, e o tempo de
espera pela equipe que o atendente informa, que hoje é um número fixo do ajuste da loja, e não o tempo medido.

### O que a AG5 ainda pede ao atendente (conferido em 20/12/2026)

As duas partes têm tela, então começam por protótipo, e as duas esperam o primeiro uso de verdade:

- **A bebida alcoólica que fecha no cardápio online (D-AG-36).** Nenhum produto cadastrado hoje é bebida alcoólica. Começa quando a
  primeira loja cadastrar uma: precisa da marca no produto, que ainda não existe.
- **O CPF digitado numa página do Regem (D-AG-46).** Foram 2 notas emitidas em 90 dias. Começa junto do cadastro fiscal das lojas. Até
  lá vale a regra de hoje: o atendente só trata do CPF quando o cliente pede, e o número sai sempre escondido.

A terceira não tem tela e também espera o primeiro uso:

- **Uma voz só: o aviso da Central ao gestor pelo número do Mister, e não pelo da loja.** Nenhum gestor ligou o "Gerente no
  WhatsApp" até hoje, e nenhum aviso saiu por ele em 30 dias: quem já fala com o gestor é o Mister. Quando um gestor ligar, o
  aviso dele passa para o Mister junto com os botões de decidir (`atendimento/gestor-whatsapp.service.ts`).

## Decisões (a recomendada primeiro)

| Nº | Decisão | Recomendada | Por quê |
|---|---|---|---|
| Q-1 | Ordem | **APROVADA pelo dono em 29/11/2026** ("vamos iniciar o processo das fases apresentadas, deixando a ligação para o fim"): VPS (segunda) → Q1 → protótipo da Q2 → Q4/Q5/Q6 → Q7 → Q3 caso a caso → Q8 | A avaliação mede tudo o que vem depois; Q4–Q6 são pequenas e de efeito rápido; as ligações por último |
| Q-2 | Níveis da triagem | os 5 acima, com os tempos-alvo | Linguagem conhecida (cores do hospital) e tempos que cabem na operação |
| Q-3 | Ordem dentro do nível | quem espera há mais tempo primeiro | Na triagem, a espera conta; hoje o mais novo fica em cima |
| Q-4 | Quem classifica | IA propõe + Regem confere sinais; vale o maior | A IA lê o tom; os sinais não dependem da IA acertar |
| Q-5 | Cancelamento por imprevisto | sozinho antes do preparo, com estorno automático; depois, à equipe 🟡 | O dono quer a equipe "o mínimo possível"; com o preparo começado há custo da loja |
| Q-6 | "Chegando" para apartamento | 3 min pelo rastreio; sem rastreio, 500 m | Tempo de descer/avisar a portaria **[ajustar com a loja]** |
| Q-7 | Juíza da avaliação | IA com régua escrita + a justificativa guardada; amostra lida pelo dono | Nota de "carisma" sem régua vira opinião |

## Pendências do dono

1. **A troca da VPS na segunda** (o roteiro é um doc privado do dono e tem cópia nos Documentos) — antes de calibrar o "nunca
   instantâneo".
2. **A leitura do banco de produção** pediu login de novo (`/mcp`) — o catálogo sai das conversas e chamados reais.
3. **O número da loja**: em coexistência com o app do celular? qual o limite de mensagens? (decide a Q8 F1).
4. ~~Aprovar o protótipo da triagem (Q2)~~ — **APROVADO em 01/12/2026** (ver a Q2).
5. ~~Uma chave da Anthropic para a avaliação (Q1)~~ — **decidido em 01/12/2026:** a avaliação usa a chave que já temos, a da
   distribuição, pelo Console (como a avaliação de regressão do Mister), nunca a da loja.

### Decisões do dono em 01/12/2026

- **C14** (mudar a forma de pagamento) e **E4** (CPF na nota): "é coisa que o atendente virtual resolve". **Protótipo para
  aprovar (01/12), APROVADO pelo dono em 01/12/2026 com as recomendadas: `mockups/regem-forma-pagamento-cpf.html`** — a conversa de cada caminho, a via e o app do entregador, o
  painel, os dois ajustes e as decisões FP-1 a FP-7 e CPF-1 a CPF-5 (a recomendada primeiro). **Versão 2 (01/12, perguntas do
  dono):** a troca com o pedido na rua muda também no pedido (não só o aviso ao entregador) e "pagar em duas formas" (FP-7 —
  dividir na entrega e parte no Pix agora; a divisão já existe na conclusão da entrega e nas parcelas do pedido, mig 241); as fases P1 (servidor) e P2
  (telas), sem migration [confirmar ao implementar — conferido: os dois ajustes pedem colunas no `robo_config`, a mig 539].
  **P1a entregue (01/12):** a forma de pagar NA ENTREGA (FP-1) e as duas formas na entrega (FP-7) — a alteração `pagamento`
  numa alteração só dela, a via com "LEVE A MAQUININHA", o atendente pela ação `pedido_pagamento` (a conferência sem trava, o
  troco da parte em dinheiro; na rua, o recado ao app do entregador ou o caso para a equipe), o ajuste `muda_forma` (mig 539)
  e o troco do pagamento dividido pela parte em dinheiro (ERR-1123). **P1b-1 entregue (02/12):** o Pix agora de tudo ou de
  uma parte (FP-2, FP-7b) pelo Pix do item novo (pago → pré-pago e a porta com o resto; vencido → como estava), mais as
  correções da auditoria do Financeiro R14 na P1a (FIN-R14-01 — a encomenda antiga com sinal não é "já paga", ERR-1145;
  FIN-R14-06 — o recado ao entregador só depois de a loja aplicar, ERR-1146). **P1c entregue (02/12, sem migration; .f53):**
  o CPF na nota (CPF-1 a CPF-5) — só quando o cliente pede (`cpf_na_nota`, `pedido_cpf`), conferido pelos dígitos e sempre
  escondido (o envio da resposta da IA esconde todo CPF/CNPJ válido); na montagem, no carrinho sem versão nova e no
  `receberPedido` como o checkout; no pedido feito, `DeliveryService.cpfNaNota` — sem nota, grava (a nota do aceite leva);
  autorizada sem ele até 29 min, cancela e emite de novo (`FiscalService.trocarNotaPeloCpf`, só depois do cancelamento
  registrado); depois, o prazo passou (CPF-4); a loja que não emite pelo Regem, a SEFAZ que recusa ou cala e o ajuste desligado
  avisam a equipe pelo **caso que não cala o atendente** (`detalhe.naoCala`, `common/caso-que-nao-cala.ts`). Na loja com o
  servidor ligado nada se grava na cópia do pedido da nuvem (o envio do servidor a sobrescreveria): com nota pelo Regem, a troca
  fica com a equipe até a **P1c-2** (a troca no servidor da loja, pela pedida). Hoje nenhuma loja emite NFC-e pelo Regem em
  produção (a única configuração fiscal está desligada, em homologação) — o caso real é o CPF-5. **P1b-2 entregue (02/12, sem
  migration; .f54):** o Pix ainda não pago vira pagamento na entrega (FP-3) pela mesma `pedido_pagamento` — o Pix é CANCELADO no
  banco antes e a troca só segue com a consulta dizendo "cancelado" (sem cobrança em dobro); o Pix que caiu antes vale como pago;
  o banco que não confirma chama a equipe; PagBank e Rede (não deixam cancelar) ficam com a equipe — em produção só há o Mercado
  Pago (8 pedidos no Pix em 30 dias, 7 cancelados por não pagar). **P2 entregue (02/12):** a forma no "O que mudou" do painel
  (de → para, a maquininha, o Pix pago, nada a cobrar) e no histórico; a via e o app do entregador já atendiam (o app mostra o
  que o servidor calcula — sem APK novo). **Falta:** P1c-2 (a troca da nota no servidor da loja, com a seção "Nota fiscal" da
  gaveta) — só quando alguma loja emitir NFC-e pelo Regem.
- **C15:** "uma mudança por item foi exemplo; o contexto que importa é mudar o pedido, não importa a quantidade ou conteúdo" — o
  atendente muda o pedido quantas vezes o cliente pedir, uma de cada vez e com a conferência; vale também para os limites de um
  endereço e de uma troca de tipo. **Feita em 01/12 (sem migration; instruções .f50):** saíram as marcas "já mudou os itens"
  (3A), "já mudou o endereço" (decisão 8) e "já trocou o tipo" (RE-5) de `robo-mudanca.ts`/`robo-pedido.service.ts`; fica só a
  "uma por vez" (a mudança anterior ainda com a loja). Os testes com banco provam a segunda mudança de item, de endereço e de tipo.
- **Q7:** a troca da VPS ficou para a noite de 02/12; o "nunca instantâneo" se calibra depois dela.
- **Q8:** fora do plano (acima).
