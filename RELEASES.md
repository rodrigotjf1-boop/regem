# RELEASES — fonte da verdade do que é empacotado/distribuído

> Instalador (`.exe`) e atualização (`.zip`) do **edge**, e **APKs**. **Consulte antes de gerar** qualquer artefato e **atualize ao mesclar** cada PR com mudança distribuível. Regras completas em `CLAUDE.md` › "Releases".

## Regras rápidas

- **Acumular, não empacotar a cada alteração.** Em criação/testes/correção, registre a pendência aqui e junte. Só **cortar release** (gerar `.zip`/`.exe`/`.apk`) quando acumular vários PRs **ou o usuário pedir**.
- **`.zip`** (atualização de backend/edge, não-destrutivo): a cada corte com mudança de backend/edge.
- **`.exe`** (instalador, reinstala limpo): só se tocou **`sync`/`edge`** (scripts `backend/edge/*`, `sync-config`/`sync-daemon`, deps embutidas, `.iss`) ou para manter instalação nova na versão corrente. Sai **sempre versionado** com o `AppVer` do `regem-edge.iss`.
- **Como cortar (OBRIGATÓRIO):** `powershell -File backend\edge\build-release.ps1 -Versao X.Y.Z` → só compilar no Inno / rodar `publicar.ps1` no **"TUDO OK"** do preflight. Nunca de árvore atrás do `origin/main`, nunca de `regem-edge-dist` reaproveitado.
- **Publicar `.zip`:** `edge/publicar.ps1 -Versao X.Y.Z` → sobe no Supabase Storage (bucket `edge-updates`, nome exato `regem-edge-X.Y.Z.zip`) → `edge/publicar.ps1 -Versao X.Y.Z -SoAssinar -Url <url>` (assina o MESMO arquivo, v1 + v2 com validade) → cola versão, URL, SHA e as assinaturas no console de distribuição, **começando pelas lojas piloto / percentual baixo**. O console recusa release sem as duas assinaturas válidas.
- **APK e `.aab` (apps Flutter):** antes de gerar, `C:\flutter\bin\flutter --version` tem de dar a mesma versão do
  `versaoEmUso` do Flutter em `backend/src/common/integracoes-em-uso.ts` — é o número que o Console › Dependências compara
  com a estável do Flutter (só a estável atual recebe correção de segurança). Atualizou o Flutter do PC → o número muda no
  mesmo PR do APK, junto do `FLUTTER_VERSAO` do `ios-entregador.yml` e do Gradle, do AGP e do Kotlin dos dois apps (o
  `integracoes-em-uso.spec.ts` confere os três; ERR-2148). A ponte do chat segue a mesma ideia pela linha do Electron (`linhaEmUso`), que o teste confere contra o
  `ponte-chat/package.json`.

## Acumulado (NÃO empacotado) — próxima release (1.30.28)

> O `.exe` 1.30.27 saiu em 31/12 da `origin/main` `2607148ac` (seção abaixo, depois do #1990) e **nenhum `.zip` foi
> publicado desde a 1.30.14**: tudo o que está aqui falta no `.zip`. No `.exe` 1.30.27 já está TUDO o que está listado aqui,
> inclusive o marcado "depois do `.exe` 1.30.26" — a loja que só atualiza pelo ícone não tem nada disto. O que entrar depois do
> #1990 vai marcado "**depois do `.exe` 1.30.27**".

- **O aplicativo do Mister, primeira versão: Android (App F1 do `docs/plano-app-mister.md`; mig 674, só nuvem; 02/01/2027) — depois do `.exe` 1.30.27; NÃO PEDE A LOJA.**
  **Precisa, no serviço da nuvem:** `APP_DO_MISTER=1`, e a empresa liberada em Console › App do Mister (só a Diretoria). **Com a chave desligada, nada muda:** as rotas
  do aplicativo não respondem, e Mister › Pessoas e o Resumo ficam como sempre. O servidor da loja não tem nada disto (rotas e tabelas só da nuvem).
  **Opcional:** pedir o modelo `mister_codigo_do_app` em Console › Mister › Modelos de mensagem. Sem ele, quem não falou com o Mister nas últimas 24 horas recebe o código
  depois de mandar a frase que o próprio aplicativo deixa pronta no WhatsApp.
  **APK "Mister" 1.0.0+1** (`app-mister/`, pacote `com.dmsregem.regem_mister`): gerado a pedido do dono ("pode iniciar o apk do mister") para o teste na loja dele, com a
  assinatura de teste do Android. sha256 `607481b9b5ca53b488a4275805866c8fa20b01d70546e91ce503294ac77570ab`, 50,6 MB, em `OneDrive\Documentos\Regem - app do Mister\`.
  245 testes do aplicativo passando (as telas em três larguras, com a letra até 200%, e as respostas gravadas do servidor); **falta provar num celular de verdade** a chave
  do cofre do Android e a digital. Antes da Google Play, ele precisa da chave de envio própria, e aí a instalação de teste sai do celular e entra a da loja de apps.

- **Cupons do balcão e do delivery, o Pix que volta com confirmação e a senha que não zera à meia-noite (ERR-2201 a ERR-2206 e ERR-2208; 02/01/2027; sem migration) —
  depois do `.exe` 1.30.27; A MAIOR PARTE PEDE A LOJA.**
  **Precisa do `.zip` (ou do `.exe`) na loja com servidor:** PDV · Balcão › Cupons só com balcão, mesa, totem e retirada, e a lista quando a senha se repete; a tela
  nova Delivery › Cupons; o aviso do Pix que volta, com a confirmação, em toda tela que cancela; a senha do balcão e do totem e o número do pedido recebido
  pelo servidor da loja, que passam a recomeçar às 6h; "+ 2x blend (1 em cada)" e a bebida em negrito nas vias; e o comprovante do cancelamento na impressora da via
  do delivery.
  **Só da nuvem, vale no merge:** as mesmas telas no navegador pela internet, e o número do pedido que nasce na nuvem (cardápio online, WhatsApp, iFood e 99), que
  também passa a recomeçar às 6h. Também só da nuvem: o pedido da 99 com adicional pago entra com o preço certo no item (ERR-2207).
  **Depois de atualizar a loja:** conferir em Configurações › Impressoras e cupons a linha nova "Cancelamento do delivery"; ela nasce em "Nas mesmas da via do
  delivery". A linha "Caixa do delivery" segue com o fechamento, o acerto e a lista. Nuvem nova com loja antiga funciona: a rota antiga da busca continua.
- **O atendente confirma que a cópia dos dados é entregue (ERR-2200; 02/01/2027; sem migration) — só da nuvem, vale no merge.** Antes, dizia ao
  cliente que não conseguia confirmar. Também diz como a loja confere a pessoa e por onde a cópia chega, não promete mais guardar o item de quem deixa
  para depois (ERR-2209) e não diz que o app do iFood mostra se a cozinha atendeu o recado (ERR-2210).
  A instrução `.f110` leva isso para toda mensagem da conversa, e o código de entrega já informado deixa de ser negado depois (ERR-2211).

- **A pausa deixa terminar quem já montava o pedido, e o aviso do bairro atendido só em parte (02/01/2027; sem migration) — só da nuvem, vale no
  merge.** Quem pôs item na sacola antes de a loja pausar termina em até 10 minutos, no cardápio online e no WhatsApp. O bairro com "parcial" ou
  "consultar" no nome mostra, antes do pagamento, que a entrega é só em parte dele, com o botão para perguntar à loja. O atendente confere o bairro dito na primeira mensagem antes de montar o pedido (ERR-2199).

- **O aviso que se repete não toma mais a vez do boleto e do resumo, no Mister (ERR-2198; 02/01/2027; sem migration) — depois do `.exe` 1.30.27;
  SÓ DA NUVEM: vale com o deploy do merge.** Numa noite com muitos pedidos parados, os avisos deles enchiam sozinhos o limite de 40 mensagens
  por dia, e o boleto que vencia e o resumo do dia ficavam segurados. Agora o assunto que se repete para em 30 no dia e 9 na hora, e as vagas que
  sobram ficam para os outros. O limite total continua 12 por hora e 40 por dia, e o aviso obrigatório segue fora dele. Nenhuma chave nova.

- **Dez acertos da noite de 01/01 (ERR-2187 a ERR-2197; 02/01/2027; sem migration) — depois do `.exe` 1.30.27; METADE PEDE A LOJA.**
  **Precisa do `.zip` (ou do `.exe`) na loja com servidor:** o pedido que virou Pix e foi pago deixa de aparecer como "cobrar" em Retirada /
  Encomendas; a pausa do cardápio e do iFood feita no PC da loja vale na hora, e não em até 1 minuto; o botão do chat do iFood e da 99 abre a
  conversa antes de o caso chegar à fila; e os motivos da disputa do iFood em português na tela do Atendimento.
  **Só da nuvem, vale no merge:** o troco respondido no cardápio, a pausa que não deixa agendar para o mesmo dia, a mensagem de pausa que não vai
  a quem já tem pedido, o link das vagas, o código de "Minha conta", o comprovante sem pedido, a busca pela descrição e os motivos do iFood no
  WhatsApp do gestor. **APK do atendimento:** os motivos do iFood em português no app (`app-atendimento/lib/modelo.dart`).

- **O que vai para o lixo, e o que ainda dá para salvar (fase QP3, a última da AG13; 01/01/2027; mig 673, nas duas pontas) — depois do `.exe` 1.30.27; a
  nuvem vale com o deploy do merge, desligada até `QUANTO_PREPARAR=1` no serviço `regem-api` (a mesma chave do "Quanto preparar"); a parte da loja pede
  `.zip` e `.exe` (toca `backend/edge/sync-daemon.mjs`).** O computador do Regem na loja não lê essa chave: lá, a pergunta e a doação só aparecem com o
  ajuste "Também no computador do Regem na loja", da empresa, que nasce desligado e desce pelo sincronismo.
  **Antes do merge:** a mig 673 na nuvem. A conferência dela devolve 5 linhas, todas com `ok = true`. Na loja ela entra com a atualização: a coluna
  `desperdicio.origem`, as respostas do fim do dia e as doações (sobem e descem), e o ajuste, o lote que se usa antes e a mudança em teste (só descem).
  **Estoque › Desperdício (presidente e gerente, só na nuvem):** a parte "O que vai para o lixo" mostra quanto foi no mês, sem contar o dia em que
  ninguém anotou como dia sem lixo; o que se repete por item, dia da semana e motivo, com a mudança proposta ("Fazer 1,5 kg a menos nas próximas 3
  terças"), que vale na lista do preparo e depois mostra se valeu; e o que vence em até 1, 2 ou 3 dias e deve sobrar, com "Usar primeiro" (a cozinha
  recebe na tela dela), "Prato do dia" (leva ao produto no cardápio) e "Doar". Nenhum preço, promoção ou mensagem a cliente muda sozinho.
  **"O que sobrou hoje?" (quem já registra desperdício; na nuvem e, com o ajuste, na loja):** perto de fechar, a tela pergunta item por item, com o palpite
  do que foi preparado menos o que saiu: "Guardei com etiqueta", "Foi para o lixo" ou "Não sobrou". O que foi para o lixo entra no Desperdício e baixa o
  estoque uma vez só; o que foi guardado desconta da lista de amanhã.
  **"Doações":** o que foi doado, para qual entidade e quando, com as duas confirmações (dentro da validade, na temperatura certa). Sai do estoque e não
  entra na conta do lixo. Produto vencido não se doa.
  **A análise, a pergunta, as doações, os avisos e o Mister não dizem quem anotou**, nem para o presidente; a lista de sempre, em "Registros", continua como
  era. Os reais só saem para quem tem "Ver valores em R$".
  **Ajustes (Tarefas › Pedidos de produção › Ajustes, grupo "O lixo"; só o presidente):** perguntar no fim do dia, com quantos dias avisar o que vence,
  oferecer a doação, e o da loja.
  **Mister:** dois avisos comuns, com botão ("o que vence e deve sobrar" e "o que sobrou hoje"), e a conversa responde o que foi para o lixo no mês e o que
  está para vencer. **Depois do deploy, com a chave ligada:** rodar a avaliação do Mister no Console (10 perguntas novas, c620 a c629).
  **Com a chave e o ajuste desligados, nada muda**, na nuvem e na loja. Sem outra variável, sem APK, sem modelo novo na Meta e sem custo fixo. **Falta o sim do
  dono para a QP-8:** hoje a sobra do dia entra com o motivo "Outro" e a origem dela; com o sim, o motivo próprio é uma linha em `desperdicio/motivos.ts`.

- **Cinco acertos em peças que já estavam no ar (01/01/2027; sem migration) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do merge, e a loja
  não instala nada por causa deles.** Nada de `backend/edge` mudou, e não há chave nova: cada um segue a chave da peça em que está.
  **A licença do fornecedor que vence** (`COMPRAS_PRONTAS=1`, com "Pedir a licença" ligado em Configurações › Compras): o Mister avisa 30 dias antes e no dia em
  que vence, uma vez cada, ao presidente e ao gerente. O tipo novo aparece em Mister › Avisos e relatórios, na área Compras, e cada um desliga o seu.
  **A câmera que tem imagem, mas o gravador não grava** (`CAIXA_CONFERIDO=1`): aparece como "Sem gravar" em Relatórios › Cancelamentos de itens › Caixa e câmera,
  com o pedido de manutenção próprio. O aviso é o da câmera sem imagem, que passa a se chamar "Uma câmera ficou sem imagem ou sem gravar".
  **O registro do mês conta o iFood e a 99** (`AVALIACOES_COM_RESPOSTA=1`): em Delivery › Avaliações › Registro do mês, entram o pedido de devolução e o
  cancelamento pedidos pelo aplicativo e a reclamação do chat que a equipe marcou, uma linha por pedido, com o motivo e como acabou. Sem o nome nem o texto do
  cliente, e o pedido que já tinha avaliação conta uma vez só.
  **Antes de apagar os dados de quem disse que passou mal** (sem chave): em Configurações › Dados e câmeras, a gaveta do pedido e o diálogo "Apagar os dados"
  avisam o presidente do dia em que foi e de que apagar tira o que a pessoa contou. É só aviso: o "Apagar" continua valendo. Olha os últimos 5 anos.
  **O pedido que o entregador de fora não conseguiu entregar** (`ENTREGADOR_DE_FORA=1`): a página do pedido do cliente diz que ele está voltando ou voltou para a
  loja, sem hora nem código; o atendente conta isso, pede desculpas e chama a equipe, que combina a nova entrega; e o pedido de cancelar vai direto à equipe.
  Volta ao de sempre quando alguém leva o pedido de novo.
  Sem variável nova, sem APK e sem modelo novo na Meta.

- **O salário mínimo de 2027 nas conferências do contrato (ERR-2186; 01/01/2027; sem migration) — depois do `.exe` 1.30.27; SÓ DA NUVEM.**
  A vaga CLT, o "Contratar", a convocação e a conta do dia passam a usar o mínimo da data (R$ 1.743,00 desde 01/01/2027), também quando o piso
  cadastrado ficou abaixo dele. O módulo Contratação roda na nuvem: no servidor da loja nada muda, e não há pressa de atualizar por isto.

- **O que os outros sistemas viram chega ao Mister (o que faltava da AG5, lado do Regem; 01/01/2027; mig 671, só nuvem) — depois do `.exe` 1.30.27;
  SÓ DA NUVEM, e desligado de fábrica: vale com `SUGESTOES_DE_FORA=1` no serviço da nuvem.** Sem a chave, a porta responde 404, a permissão não aparece no clique
  e nenhum aviso novo aparece em Avisos e relatórios. No servidor da loja nada muda: o único
  arquivo de lá tocado é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as duas tabelas novas (V21), que vai no próximo `.exe`, sem pressa. A migration
  vai antes do merge.
  **Quatro assuntos, e nenhum outro:** o Orzuni conta do item fora do ar no iFood; o GoGeM, do totem parado; o RegeMBoard, da TV parada; o RegemCast, da campanha
  que espera aprovação. Eles mandam só fatos: a frase é do Regem, que confere se ainda é assim antes de avisar. O que chega junto vai num aviso só.
  **Na tela e no WhatsApp:** o cartão em Mister › Para você diz de que sistema veio e a que horas ("Veio do Orzuni, às 19h42"), com "Religar no iFood", "Pedir a
  manutenção" ou "Abrir o RegemCast", "Deixar como está" e "Agora não". "O que os outros sistemas avisaram?" também se pergunta na conversa. Religar só vira
  "feito" depois que o iFood confirma. De fábrica, o item, o totem e a TV vão ao gerente da loja, e a campanha só ao presidente; muda em Avisos e relatórios.
  **A permissão:** opcional e desmarcada na hora de ligar. Em Configurações › Aplicativos conectados › Detalhes, "Parar de receber os avisos" tira só ela, e o
  aplicativo continua ligado. No console da DMS, aba Integrações (Diretoria), as recusas dos últimos 30 dias, só contadas.
  **Nada que mexa com dinheiro, preço ou publicação sai por aqui.** Sem variável obrigatória além da chave, sem APK e sem modelo novo na Meta. Nada foi chamado de
  verdade: WhatsApp, IA, iFood e os quatro sistemas foram simulados. Para começar a valer: o Hub cadastra a permissão `mister.propostas.enviar` nos quatro
  aplicativos, cada produto passa a mandar (contrato entregue à parte) e cada loja liga de novo pelo clique. Depois do deploy: a rodada da avaliação do Mister no
  Console (10 perguntas novas, c610 a c619) e o roteiro de tela `sugestoes-de-fora`.

- **O Mister na língua de quem tem loja, e "IA e uso" em reais (01/01/2027; D-AG-66 e D-AG-79; mig 672, só nuvem) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do
  merge, sem chave para ligar, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja nada disto existe: nem a tabela, nem as rotas. O único arquivo de lá que
  mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com a tabela nova (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 672 na nuvem. A conferência dela devolve 4 linhas, todas com `ok = true`.
  **O dicionário do dono:** os avisos, as ações e as telas do Mister dizem "computador do Regem na loja", "valor médio do pedido" e "gasto com insumos" no lugar das palavras de
  sistema, e uma varredura (`common/dicionario-do-dono.spec.ts`) reprova a palavra que voltar e diz onde. No que a IA escreve, essas três são trocadas na saída; as outras são
  contadas, e o Console › Mister › Qualidade mostra "Palavras que a loja não devia ler" (a palavra e quantas vezes, nunca o texto). A palavra que a própria pessoa usou pode voltar.
  **Mister › IA e uso:** o que foi feito ("Perguntas respondidas", "Fotos lidas", "Avisos escritos"), quantas vezes e quanto custou, em reais, com o mês até hoje ao lado do mesmo
  período do mês passado. O dólar é o de venda do Banco Central, lido uma vez por dia na nuvem; sem o de hoje vale o último, com a data, e sem nenhum os valores aparecem em dólar.
  Nos primeiros minutos depois do deploy pode aparecer em dólar: a primeira leitura é no primeiro minuto 40 depois do deploy. O "Para você" mostra o gasto do mês na mesma moeda.
  **Console › Mister › Uso da IA:** o que saiu da tela da loja — recurso, modelo, chamadas, falhas, tokens e o custo em dólar, por empresa e período —, para a Diretoria e o
  Técnico. O Técnico passa a ver a aba Mister, só com esse bloco.
  **Depois do deploy:** rodar a avaliação do Mister no Console (6 perguntas novas, c600 a c605). Sem variável nova, sem APK, sem modelo novo na Meta e sem custo fixo.

- **As câmeras pelo Mister, e o recorte que não se perde (fase OL4, a parte das câmeras; AG13; 01/01/2027; mig 670, só nuvem) — depois do `.exe` 1.30.27;
  SÓ DA NUVEM: vale com o deploy do merge, pela mesma chave de antes, `CAIXA_CONFERIDO=1` no serviço da nuvem.** Sem a chave, nada disto aparece: nem o aviso,
  nem a ação, nem o ajuste. No servidor da loja nada muda, e nada de `backend/edge` mudou. A migration vai antes do merge.
  **"Uma câmera ficou sem imagem":** aviso novo do Mister, com desde quando e quantas vezes parou em 7 dias, pelo que o Farol viu, e "Pedir a manutenção" em um
  toque. Vai ao gerente da loja; o presidente marca se quiser receber também. Três ou mais câmeras que param juntas vêm num aviso só. A mesma parada é um pedido
  só, pelo aviso, pela conversa ou pela tela. "Tem câmera sem imagem?" responde com o que o Farol viu, e diz quando não sabe.
  **"Me manda o vídeo das 23:46":** só para o presidente. O vídeo não sai da loja, e a imagem não vai pelo WhatsApp: a resposta diz a câmera, a hora que aparece
  no gravador (já com o relógio dele descontado), até quando o trecho fica lá, e traz o link "Ver o recorte", que abre a tela direto no caso.
  **"Pedir o recorte quando o caso nasce":** ajuste novo em Cancelamentos de itens › Caixa e câmera › Ajustes, desligado de fábrica. Com ele, a imagem do balcão do
  que o caixa não explica é pedida sozinha, antes de o gravador apagar: até 3 por turno, os de maior valor, e 10 por dia em cada loja. Só liga com a conferência
  ligada, a equipe ciente do aviso novo, o relatório de impacto, a placa e o Farol; faltou um, nada é pedido, e a tela diz o quê. O aviso à equipe ganhou a frase
  que conta disto: quem já publicou o aviso de antes publica o novo, todos leem de novo e, até lá, o recorte à mão também espera. A tela avisa antes.
  **"Fica lá até":** quando o Farol mede de quando é a gravação mais antiga (campo `gravacao`, opcional no contrato do Farol), vale o medido se ele acaba antes
  do que a loja contou: a tela e a conversa dizem "o gravador guarda perto de 40 horas", com a hora em que some, ou que ele não tem gravação daquela câmera. Sem o
  campo, a tela é a de antes.
  Sem variável nova, sem APK e sem modelo novo na Meta. O aviso nasce ligado só com a chave e se desliga em Mister › Avisos e relatórios. Nada foi chamado de
  verdade: WhatsApp, IA e Farol foram simulados. Depois do deploy: a rodada da avaliação do Mister no Console (8 perguntas novas, c590 a c597) e os roteiros de
  tela `recorte-do-balcao` e `caixa-conferido`.

- **As conversas do Mister sobre o preparo, a câmera e a foto, a IA do dono e o entregador de fora (fases QP4, OL4, VI4 e EF4; AG13; 01/01/2027; sem
  migration) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do merge.** Nenhuma chave nova: cada conversa nasce com a chave da peça dela
  (`QUANTO_PREPARAR=1`, `PADRAO_POR_FOTO=1`, `CAIXA_CONFERIDO=1`, `IA_DO_DONO=1`, `ENTREGADOR_DE_FORA=1`). Sem a chave, o Mister não sabe que a peça existe:
  nem consulta, nem ação, nem aviso, nem frase. No servidor da loja nada disto existe, e nada de `backend/edge` mudou.
  **Quanto preparar:** "o que preparo hoje?" e "por que tanto?", com a conta de cada item; "abre as ordens", com um toque, na quantidade que a pessoa disser e
  com o motivo dela; e "ontem acabou cedo", que acerta a conta daquele dia. Três avisos: a lista da manhã, o item que vai acabar
  antes do fim do turno (ao gerente) e o resumo da segunda (ao presidente). Quem recebe cada um se escolhe em Pedidos de produção › Preparo de hoje › Ajustes.
  **Câmera e foto:** a foto do checklist ao lado da certa, "manda a certa para a cozinha" e "pede outra foto"; e, só para o presidente, o turno fora do comum
  do caixa, com "explicar" em um toque. O nome de quem estava no caixa nunca é dito, nem quando se pergunta. O recorte do balcão se vê na tela, e a conversa
  diz isso ou o que falta para pedi-lo. Quatro avisos: a foto que não bateu, a que precisa de outra, a semana das fotos e o turno fora do comum. Nos ajustes
  das fotos há uma opção nova, "Avisar o gerente".
  **A IA do dono e a vitrine:** o que os assistentes encontram da loja, o que falta preencher, o que o Google mostra ao lado do cadastro e o que a IA ligada
  leu. Desligar é um toque; renovar pede o PIN; corrigir o Google continua só na tela, com o PIN. O endereço da ligação nunca vai pelo WhatsApp. Os dois
  avisos da ligação (parou, está vencendo) passam a ter botões e a sair pelo quadro de avisos do Mister.
  **O entregador de fora:** quem chega a tempo em cada pedido, o preço e a hora de cada serviço que a loja tem, e "chama", com o PIN, um pedido por vez. O
  gerente pede, e quem pediu sabe da resposta. Três avisos: o pedido pronto sem quem leve, o pedido do gerente e a corrida que não deu certo.
  **"Deixa chamar sozinho até tanto":** mais uma autorização de Mister › Autorizações (`MISTER_AUTORIZACOES=1`). Por mexer com dinheiro, só pode ser assinada
  depois de 60 dias das cinco primeiras sem erro. Até lá, o Mister diz ao presidente quanto falta. Com ela, o Mister chama um pedido por vez, dentro do limite por pedido, do
  limite por dia da frase e do limite da loja, e conta cada um.
  **Muda também, sem chave:** quando a resposta do Mister teve uma ação e nenhuma consulta, a memória da conversa passa a dizer as duas coisas certas; e, com o
  caixa conferido ligado, as outras consultas do Mister deixam de dizer ao presidente quem cancelou ou deu desconto no turno que está em conferência.
  Sem variável nova, sem APK e sem modelo novo na Meta. Os avisos nascem ligados só com a chave da peça e se desligam em Mister › Avisos e relatórios. O pedido
  do Mister à IA cresce com as peças ligadas, e fica igual com elas desligadas. Nada foi chamado de verdade: WhatsApp, IA, Google, iFood e Lalamove foram
  simulados. Depois do deploy: a rodada da avaliação do Mister no Console e os roteiros de tela `quanto-preparar`, `padrao-por-foto`, `ia-do-dono`,
  `mister-autorizacoes`, `entregador-de-fora` e `lalamove`. Falta da AG13: a QP3 (o lixo).

- **A loja comparada com o Google (fase VI2) e a Lalamove como segundo serviço de entregador de fora, com dois pedidos na mesma corrida (fase EF3)
  (AG13; 01/01/2027; mig 669, só nuvem) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do merge.** Nenhuma chave nova: o Google usa as das
  avaliações (`AVALIACOES_COM_RESPOSTA=1` e `GOOGLE_AVALIACOES=1`, com a loja ligada ao Perfil da Empresa) e a Lalamove usa `ENTREGADOR_DE_FORA=1`. Sem elas,
  as telas são as de hoje e nada se pergunta a ninguém. No servidor da loja nada disto existe; o único arquivo de lá que mudou é a lista `SO_NUVEM` do
  `backend/edge/sync-daemon.mjs`, com as duas tabelas novas: vai no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 669 na nuvem. A conferência dela devolve 7 linhas, todas com `ok = true`. São duas tabelas (`assistente_google` e
  `assistente_google_correcao`) e oito colunas nas tabelas do entregador de fora.
  **O Google (Delivery › Configurações › Integrações › Assistentes de IA):** ao lado do cadastro do Regem, o que o Google mostra da loja: o horário, o próximo
  feriado e o telefone. O Regem lê uma vez por mês, na semana de um feriado e no dia seguinte a uma correção. O presidente corrige uma informação por vez,
  vendo o antes e o depois, com o PIN naquela correção; o gerente vê e pede. O telefone do Regem nunca muda pelo que se leu no Google: número diferente é
  alerta. "Deixar assim" serve para a loja que põe no Google a hora do balcão e no Regem a da entrega. O que veio do Google some em 30 dias, e a tela passa a
  dizer "sem comparação". A falha desta leitura não mexe na das avaliações.
  **A Lalamove (Delivery › Quem leva?, Entregadores › De fora, Relatórios de entrega › De fora e os ajustes):** na loja que tem a chave, cada pedido mostra o
  preço e a hora dos dois serviços, e a loja escolhe nos ajustes: o mais barato que chega a tempo ou o que chega antes. A hora da Lalamove é conta do Regem, e
  a tela diz. O limite por pedido e por dia soma os dois serviços. Se a resposta do chamado se perder, o Regem nunca chama outra: diz "Não sei se foi" e espera
  a pessoa conferir no painel dela.
  **Dois pedidos na mesma corrida:** os dois prontos, no mesmo bairro, sem ninguém da casa a tempo, aparecem numa linha só quando a corrida dos dois sai mais
  barata que duas. Um PIN, uma corrida, a hora de cada porta. A pessoa ainda pode chamar só um deles.
  **No console da DMS, a aba nova "Entregador de fora" (Diretoria e Técnico):** guardar, trocar e tirar a chave da Lalamove de cada loja. O Regem pergunta à
  Lalamove antes de guardar, a chave fica cifrada e nunca volta à tela: só os 4 últimos.
  **Falta, antes de usar de verdade:** no Google, a liberação do acesso da DMS, que já é a das avaliações; na Lalamove, a conta de cada loja, com saldo (ela é
  pré-paga), e a chave guardada no console. Nada disto foi chamado de verdade: tudo foi provado com servidor simulado, contra os exemplos da documentação.
  Sem APK, sem modelo novo na Meta, sem custo de IA e sem aviso novo no celular. Depois do deploy: os roteiros de tela `ia-do-dono`, `entregador-de-fora` e
  `lalamove`. Ficam para depois: as conversas e os avisos pelo Mister (VI4 e EF4).

- **O resumo do Mister pelo expediente, para quem fecha de madrugada (01/01/2027; sem migration) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o
  deploy do merge, sem chave e sem ajuste novo; nada para a loja instalar.** A loja que atravessa a meia-noite passa a ter o dia contado das 6h às 6h
  em tudo o que o Mister responde de venda, pedido e caixa: o resumo, "como foi hoje?", "como foi ontem?", o gráfico, o PDF e o link do resumo, os mais
  vendidos, os cancelamentos, os tempos, os caixas e a análise. O Regem descobre pelo horário da semana (Delivery › Configurações › Horários) ou, sem
  ele, pelas noites em que o caixa abriu num dia e fechou na madrugada do outro. Quem fecha no mesmo dia não muda em nada.
  **O resumo do dia dessas lojas sai na hora escolhida ou 20 minutos depois de o último caixa fechar, o que vier por último:** marcado para 00:00, ele
  espera a loja fechar. O caixa esquecido aberto segura só até as 9h. O horário de ficar quieto de cada pessoa continua valendo.
  **Ele traz os turnos:** a que horas abriu o primeiro caixa, a que horas fechou o último e, com mais de um turno, o total e cada um.
  **Dia em que a loja não abriu não tem resumo,** em qualquer loja, e a IA não é chamada.
  **O Painel e os Relatórios continuam da meia-noite à meia-noite:** numa loja dessas, o número do Mister e o do Painel podem ser diferentes, e ele
  explica por quê.

- **O recorte do balcão sem rosto e "As câmeras": a fase OL3 da conferência pela câmera e pela foto (01/01/2027; mig 667, só nuvem; com o Farol,
  migration 070 de lá) — depois do `.exe` 1.30.27; nada para a loja instalar do Regem (a linha nova do `sync-daemon.mjs` só diz que as três tabelas
  não sincronizam, e viaja no próximo `.zip` e `.exe`).** Usa a chave que já existe, `CAIXA_CONFERIDO=1`, e uma variável nova no serviço da nuvem,
  `FAROL_RECORTE_TOKEN`. Sem ela, a tela diz que a loja não está ligada no Farol, e o caso do caixa segue só com a hora.
  **Antes do merge:** a mig 667 na nuvem. A conferência dela devolve 4 linhas, todas com `ok = true`. São três tabelas: `caixa_recorte`,
  `camera_leitura` e `caixa_recorte_ajuste`.
  **A ordem dos dois lados não importa:** o Regem novo com o Farol de antes diz "O Farol desta loja ainda não manda o recorte"; o Farol novo com o
  Regem de antes não recebe pedido nenhum.
  **No caso do caixa (só o presidente):** "Ver o recorte" em cada linha que o próprio caixa não explica. Abrir é pedir: o programa do Farol, no
  computador da loja, corta só a área do caixa naquela hora, apaga a cabeça de todos ali mesmo e manda a imagem. O vídeo não sai da loja. Ao lado, onde
  o trecho inteiro está no gravador, com o relógio dele já descontado, ou a frase de que ninguém mediu. A imagem fica cifrada no banco da nuvem, sai 30
  dias depois do turno (15 ou 60 no ajuste), a do caso aberto quando ele fechar, e nunca passa de 90 dias. A auditoria do recorte é só do presidente.
  **Antes de pedir, o Regem confere:** a conferência ligada, a equipe ciente de um aviso que fala da câmera, o relatório de impacto, a placa na área
  do caixa e o Farol ligado na loja. **O aviso publicado antes desta versão diz que não usa câmera:** quem já publicou precisa publicar o novo e a
  equipe confirmar de novo. A conferência do caixa continua ligando sem nada disso.
  **Em Configurações › Dados e câmeras › Câmeras:** "Como elas estão agora", com a câmera sem imagem, a de relógio errado e a sem placa; pedir a
  manutenção, como acertar o relógio e baixar a placa. O gerente vê as da loja dele, sem nenhuma palavra do que é do caixa.
  **O que falta para a loja ver a primeira imagem:** implantar a API do Farol, atualizar o programa do Farol no computador da loja, marcar no console
  do Farol a área de cada caixa (papel "caixa e gaveta", com o nome que o caixa tem no Regem) e emitir o token. Sem APK e sem custo fixo: a IA não olha
  o recorte nesta versão. Fica para depois: as conversas e os avisos pelo Mister (OL4).

- **O que o Mister pode fazer sem perguntar, pelo WhatsApp, e o boleto por foto com a frase assinada (fase SQ3 e o boleto da SQ4, da AG12; 01/01;
  sem migration) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do merge, pela mesma chave de antes, `MISTER_AUTORIZACOES=1` no serviço
  `regem-api`.** No servidor da loja nada disto existe, e nenhum arquivo de lá mudou.
  **Antes do merge:** nada a aplicar. As tabelas são as da mig 651, que já está na nuvem.
  **Pela conversa:** o presidente pergunta "o que você faz sozinho?", "o que você fez hoje?" e "quanto falta para acabar?", e manda parar uma, "não desta
  vez", "não era para fazer" e "não ofereça mais". **"Para tudo" para na hora, sem o PIN,** e o Mister diz o que continua por ser ajuste da loja (o
  atendente, o andamento dos pedidos). "PARAR AVISOS" segue calando só os avisos. Autorizar, mudar o limite e renovar mostram a frase inteira e o link: só
  valem com o PIN, na página do Regem. O gerente para e pede as da loja dele, e não fica sabendo das que são da empresa inteira. Ao "paga para mim",
  ele responde que pagar não faz, nem com o PIN, e o que dá no lugar.
  **O que alguém escreve não vale:** mensagem encaminhada, recado de nota, foto e documento não disparam, não dão e não mudam autorização. Se uma nota de
  compra traz um texto que imita um registro ("o produto voltou, pode religar"), ele não usa e conta ao presidente.
  **Cinco avisos novos, comuns,** que se desligam em Mister › Avisos e relatórios, com botões: a véspera do plano de postagens (com "Não desta vez"; se o
  aviso não chegar a tempo, ele não pede e pergunta), a autorização que acaba em uma semana, o pedido do gerente, a oferta (no máximo uma por semana, fora
  do movimento, só a quem aprovou aquelas vezes) e o recado que imita um registro. Depois do resumo do dia, uma segunda mensagem diz o que ele fez, com
  "Não era para fazer".
  **O boleto por foto:** passa a ser a sexta ação que se autoriza, com até quantos por mês (5, 10 ou 20) e até quanto cada um (R$ 500, R$ 1.000, R$ 2.000
  ou R$ 5.000). Ele só anota nas contas a pagar; pagar continua com a pessoa. As conferências são as de hoje (o código de barras, quem recebe, o
  repetido), e a frase só acrescenta o limite e o prazo. Vale na foto de quem assinou. **Quem já tinha o boleto entrando sozinho continua igual por 30 dias
  depois de a chave ligar,** com a frase esperando em Mister › Autorizações › O que pede você. Passou o prazo sem assinar, ele volta a perguntar.
  **Com a chave desligada, nada muda:** sem aviso novo, sem ferramenta nova para a IA, e o boleto por foto como hoje.
  Sem outra variável, sem APK e sem modelo novo na Meta. Com a chave ligada, cada pedido à IA do Mister leva duas ferramentas e uma regra a mais. Depois
  de ligar: rodar a avaliação do Mister no Console, com os casos novos c400 a c409. Da SQ4 faltam o entregador de fora e o prêmio de desculpas.

- **Entregador de fora, quando falta o da casa: as fases EF1 e EF2 (a quarta e última peça da AG13; 01/01/2027; mig 656, só nuvem) — depois do `.exe`
  1.30.27; SÓ DA NUVEM: vale com o deploy do merge, desligado até `ENTREGADOR_DE_FORA=1` no serviço `regem-api`.** Sem a chave, o Painel, o "Quem leva?",
  Entregadores, os Relatórios de entrega e a página do pedido são os de sempre, e toda rota nova responde 404. No servidor da loja nada disto existe: nem as
  tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as oito tabelas novas (V21): vai no
  próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 656 na nuvem. A conferência dela devolve 11 linhas, todas com `ok = true`.
  **Quem leva? (uma página nova, aberta pela faixa do Painel do Delivery):** os pedidos prontos, a hora prometida e quem da casa chega a tempo em cada um,
  pela posição do app do entregador, pela rota e pelo ponto de hoje. Quando ninguém chega, o preço e a hora do iFood Sob Demanda. Quando não dá para saber,
  a tela diz que não sabe e o que falta.
  **Chamar:** só o presidente, com o PIN de aprovação, um pedido por vez. O gerente pede. De fábrica, até R$ 15,00 por pedido e R$ 60,00 por dia em cada
  loja; o que passa não sai, nem com o PIN. Preço que mudou pede outro PIN. Se a resposta do iFood se perder, o Regem não chama outra: diz "Não sei se foi" e
  espera o aviso dele, ou a conferência da pessoa no Portal. Pedido a receber na porta nunca vai com o de fora; a tela oferece o Pix ao cliente.
  **As corridas (Delivery › Entregadores › De fora):** do chamado até a porta, com cancelar (o motivo sai da lista do iFood), conferir no Portal, mandar de
  novo o que voltou e a mensagem pronta para reclamar. Ninguém aceitou em 5 minutos: o Regem cancela lá, e o pedido volta a esperar os da casa.
  **Quanto custa (Delivery › Relatórios de entrega › De fora):** o de fora ao lado do da casa, por entrega, e a partir de quantas corridas por noite vale ter
  mais um da casa. Não mexe na escala, no acerto nem no caixa.
  **O cliente** lê no aviso de "saiu" e na página do pedido que quem traz é o entregador do iFood, com a hora e o mapa do serviço.
  **Falta do dono, antes de ligar a chave:** contratar o iFood Sob Demanda no Portal do Parceiro, em cada loja, e pedir ao iFood a homologação do Regem nessa
  porta (Shipping). Nada disto foi chamado de verdade: tudo foi provado com o iFood simulado, contra os exemplos da documentação dele.
  **Limite de hoje:** o Regem liga o iFood em uma loja só por empresa. Na rede, a outra loja aparece como "ainda não está ligada ao iFood no Regem".
  Sem outra variável, sem APK, sem modelo novo na Meta e sem custo de IA. Nenhum aviso novo no celular: o que pede a pessoa aparece na faixa do Painel.
  Falta a EF3 (Lalamove e dois pedidos na mesma corrida) e a EF4 (pelo Mister, e o limite assinado para o gerente chamar).

- **A loja nos assistentes de IA, e o Regem na IA do dono (fases VI1 e VI3 da terceira peça da AG13; 31/12; mig 655, só nuvem) — depois do `.exe`
  1.30.27; SÓ DA NUVEM: vale com o deploy do merge. A VI1 não pede chave; a VI3 nasce fechada até `IA_DO_DONO=1` no serviço `regem-api`.** No servidor
  da loja nada disto existe: nem as tabelas, nem as rotas, e o cardápio aberto lá não faz consulta nova. O único arquivo de lá que mudou é a lista
  `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as oito tabelas novas (V21): vai no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 655 na nuvem. A conferência dela devolve 11 linhas, todas com `ok = true`.
  **O que os assistentes encontram (já ligado):** em Delivery › Configurações › Integrações, o cartão **Assistentes de IA** mostra, por loja, o que o
  ChatGPT, o Claude, o Gemini e os outros leem no cardápio digital (horário, o próximo feriado, telefone, endereço, link, descrição dos pratos e alérgenos), o que
  falta e um "Preencher" que abre a tela certa. O gerente pede ao presidente o que não pode mudar. O presidente pode tirar um cardápio dos assistentes e
  das buscas; quem tem o link continua pedindo. O cartão também conta quantas visitas chegaram por cada assistente, no cardápio e na página de links: só
  o dia, o assistente e a loja, nunca quem.
  **O Regem na IA do dono (pronto e fechado):** em Configurações › Aplicativos conectados › **A sua IA**, o presidente liga o Claude ou o ChatGPT, dele ou
  de um gerente, com o PIN de aprovação. A IA só consulta: vendas, pedidos, estoque e contas a pagar. Não muda, não paga e não aprova. Nunca saem dado de
  cliente, da equipe, texto de outra pessoa nem a venda do iFood; a da 99 só se o presidente incluir, com o PIN. Vale 90 dias, até 60 consultas por
  hora; acima disso, para sozinha. Desligar é na hora, sem o PIN. "O que ela leu" mostra cada consulta por 90 dias.
  **Não ligue `IA_DO_DONO=1` ainda:** ela só abre depois do teste de invasão feito por gente de fora (D-AG-58). O que quem vai testar precisa saber
  está em `docs/ia-do-dono.md`. Sem a chave, toda rota da porta responde 404 e a tela diz "Esta parte ainda não abriu".
  **Dois avisos novos, comuns,** só ao presidente e que se desligam em Mister › Avisos e relatórios: a ligação que parou sozinha e a que vence em 7 dias.
  Só saem com a porta aberta.
  Sem outra variável, sem APK, sem modelo novo na Meta e sem custo de IA do nosso lado. Falta a VI2 (comparar com o Google) e a VI4 (pelo Mister).

- **Conferir pela foto e pelo caixa: as fases OL1 e OL2 (31/12; mig 654, nas duas pontas) — depois do `.exe` 1.30.27; a nuvem vale com o deploy do
  merge, desligada até `PADRAO_POR_FOTO=1` (as fotos) e `CAIXA_CONFERIDO=1` (o caixa) no serviço `regem-api`; a parte da loja pede `.zip` e `.exe`
  (toca `backend/edge/sync-daemon.mjs`).** O servidor da loja não lê nenhuma das duas chaves.
  **Antes do merge:** a mig 654 na nuvem. A conferência dela devolve 6 linhas, todas com `ok = true`. Na loja ela entra com a atualização: a tabela
  `foto_certa` (só desce) e a coluna `tarefa_instancia.fotos_marcas` (vai e volta com a tarefa). As outras quatro tabelas ficam só na nuvem.
  **As fotos (Checklist & registros › Fotos; presidente e gerente):** a pessoa guarda a foto certa de uma tarefa, com 1 a 5 pontos para conferir, e
  cada foto que a equipe já tira naquela tarefa é comparada com ela, ponto por ponto. O resultado é "igual", "diferente", "repetida" ou "não dá para
  ver"; na dúvida, "não dá para ver". A lista, a semana de cada loja, as fotos usadas no mês, "Mandar a certa" para a tela da cozinha, "Pedir outra"
  e "Está certo assim". Nenhuma tela diz quem tirou a foto, nem se a comida está boa. A foto com gente não aparece.
  **O caixa (Relatórios › Cancelamentos de itens › "Caixa e câmera"; só o presidente, e só na nuvem):** o turno que cancelou 4 vezes ou mais, e mais
  que o triplo do comum daquele dia da semana naquele caixa, aparece já sem o que o próprio caixa explica: o pedido refeito em até 10 minutos, o item
  que passou para outra comanda, a reclamação, a impressora parada. A sangria sem o tipo dito também aparece. O presidente anota a explicação ou a
  conversa. Nenhuma tela, rota, aviso ou arquivo diz quem estava no turno. Só liga depois da ciência da equipe e do relatório de impacto guardados.
  **O que muda na loja, com o `.zip` e o `.exe`:** a foto certa desce; a mesma foto em dois dias é vista antes de a tarefa fechar, sem internet e sem
  IA ("Tirar outra" ou "É esta mesmo"); a foto da tarefa que tem foto certa sobe para a nuvem comparar (as outras continuam só no disco da loja); o
  aviso com a foto certa na tela da cozinha traz "Ver a foto"; e tirar um item da comanda grava também o produto, a quantidade e o preço. Antes da
  atualização, a loja segue como hoje: a foto dela não sobe, então não é comparada, e o item retirado fica "sem valor" no caixa.
  **O que a loja precisa ter:** para as fotos, o DMS Graph ligado (Delivery › Configurações › Integrações) e a tarefa com foto; a leitura usa a
  franquia de fotos do plano, com 100 guardadas para os outros usos, e para quando ela acaba. Para o caixa, 4 turnos fechados do mesmo dia da semana,
  e os tipos de sangria (Financeiro › Sangrias e gastos) para a sangria entrar.
  **Com as chaves desligadas, nada muda**, na nuvem e na loja. Sem outra variável, sem APK, sem custo fixo. Fica para depois: o recorte do vídeo, as
  câmeras e a placa (OL3, que pede rota nova no Farol) e as conversas e os avisos pelo Mister (OL4).

- **Quanto preparar hoje, com a conta aberta e a prova de que ela erra menos: as fases QP1 e QP2 (31/12; mig 653, só nuvem) — depois do `.exe`
  1.30.27; SÓ DA NUVEM: vale com o deploy do merge, desligada até `QUANTO_PREPARAR=1` no serviço `regem-api`.** No servidor da loja nada disto
  existe: nem as tabelas, nem as rotas, nem as partes novas da tela. O único arquivo de lá que mudou é a lista `SO_NUVEM` do
  `backend/edge/sync-daemon.mjs`, com as cinco tabelas novas (V21): vai no próximo `.exe`, sem pressa. A ordem aberta pela lista é uma ordem de
  produção como as outras, e desce à loja como elas.
  **Antes do merge:** a mig 653 na nuvem. A conferência dela devolve 8 linhas, todas com `ok = true`.
  Com a chave ligada, Tarefas › Pedidos de produção ganha três partes em volta das de sempre. A página continua abrindo em "Ordens".
  **Preparo de hoje:** quanto fazer de cada item que a loja prepara, a que horas começar e o que tirar do freezer para amanhã. A conta sai da venda
  dos mesmos dias da semana nas últimas 8 semanas, pela ficha técnica, sem feriado, festa, chuva prevista nem loja fechada; soma a folga do item e
  tira o que já tem pronto. Cada linha abre a conta inteira, com os dias que entraram e os que ficaram de fora, e por quê. O dia em que o item acabou
  cedo é completado pela parte do dia que costuma sair até aquela hora. Com menos de 3 dias parecidos, a tela diz "ainda não dá" e quantos faltam.
  **As ordens com um toque:** a pessoa confere, muda a quantidade se quiser e abre todas de uma vez. Dois toques, ou duas pessoas ao mesmo tempo, dão
  uma ordem só. Se a lista mudou desde que ela foi aberta, a de agora aparece antes de abrir. **Quem abre é sempre uma pessoa.**
  **Previsto e real:** ontem, o erro da conta nos últimos 60 dias ao lado do erro de repetir a semana passada, os dias em que ela mais errou e o
  acerto de cada item. O item só oferece a ordem quando a conta ganha nos 60 dias refeitos e em mais 14 dias de uso; o que perde só mostra os
  números. Nenhuma tela diz quem errou.
  **Ajustes** (só o presidente): a hora em que a lista fica pronta, contar com a chuva e as datas, a folga e o tamanho do pacote congelado.
  **O que a loja precisa ter:** o item preparado ligado à ficha dele em Estoque › Produtos (campo "Feito na loja") e pelo menos 3 semanas de
  venda. A hora de começar pede a hora de ficar pronto (dita na gaveta do item) e 3 ordens iniciadas e concluídas na tela.
  **Com a chave desligada, nada muda.** Sem outra variável, sem APK, sem IA, sem custo fixo. Fica para depois: a sobra e o lixo (QP3, que espera o sim
  do dono no motivo "Sobra do dia") e o aviso e a conversa pelo Mister (QP4).

- **O que o Mister pode fazer sem perguntar: a pré-autorização assinada com o PIN, com limite, data para acabar e um botão de parar (fases SQ1 e SQ2
  da AG12; 31/12; mig 651, só nuvem) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do merge, desligada até `MISTER_AUTORIZACOES=1` no
  serviço `regem-api`.** No servidor da loja nada disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do
  `backend/edge/sync-daemon.mjs`, com as seis tabelas novas (V21): vai no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 651 na nuvem. A conferência dela devolve 11 linhas, todas com `ok = true`.
  Com a chave ligada, o Mister ganha a parte **Autorizações**, ao lado de "Para você". O presidente assina com o PIN de aprovação uma frase ("Sempre
  que uma impressora ficar 2 minutos parada com via esperando, o Mister pode reiniciar a impressão dela. Até 5 por dia. Vale até tal dia, na loja tal"),
  e o pedido que ele aprovaria com um toque passa a ser feito na hora, pela mesma porta de sempre. **São cinco, e só estas:** religar o produto que
  voltou, pedir o próximo plano de postagens, reiniciar a impressão parada, mandar a via de teste e consultar a nota de novo. Nenhuma paga, publica,
  manda dado para fora nem pede o PIN hoje. Cada uma vale até 90 dias e para sozinha com duas falhas seguidas, com dois "não era para fazer" em 30 dias
  ou quando quem assinou perde o acesso. Parar é na hora, sem o PIN; voltar pede o PIN. O gerente vê e para as da loja dele, e pede uma ao presidente.
  Depois de 6 aprovações seguidas da mesma coisa, o Mister oferece.
  **O que já sai sozinho:** um quadro só de leitura com o que a loja já deixava sair por ajuste (cancelar, devolver no Pix, trocar a nota, avisar o
  cliente), com quanto saiu no mês, hoje e o limite. O que ninguém registra aparece como "Ainda não conto", nunca zero.
  **O limite de cancelamentos do atendente:** em Delivery › Configurações › Atendimento › Pedido alterado, quantos pedidos por dia ele cancela sozinho em
  cada loja (3, 5 ou 10). Nasce em "Sem limite, como hoje": nenhuma loja muda sem alguém escolher. Passou do limite, o pedido vai para a equipe.
  **Um aviso novo, comum,** que se desliga em Mister › Avisos e relatórios: uma autorização parou sozinha (só ao presidente). O resumo do dia ganha uma
  linha com o que ele fez por autorização.
  **Para começar:** (1) o presidente cria o PIN de aprovação, em Mister › Pessoas ou na própria tela; (2) religar o produto pede um aplicativo, o totem ou a TV ligados;
  pedir o plano pede o Liame ligado, com o pedido de plano liberado.
  **Com a chave desligada, nada muda:** as mesmas perguntas de hoje, e a parte nova não aparece. Sem outra variável, sem APK, sem modelo novo na Meta,
  sem ferramenta nova de IA e sem custo. Falta a SQ3 (oferecer e parar pelo WhatsApp, o aviso da véspera e o resumo) e a SQ4 (as que mexem com dinheiro).

- **As vagas em ordem e as campanhas pela conversa com o Mister: as fases CV4 e CV5 das Campanhas com teto e vagas (31/12; mig 664, só nuvem) —
  depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do merge, desligada até `VAGAS_EM_ORDEM=1` (as vagas) e `CAMPANHAS_COM_TETO=1` (as
  campanhas pela conversa) no serviço `regem-api`.** No servidor da loja nada disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que
  mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as quatro tabelas novas (V21): vai no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 664 na nuvem. A conferência dela devolve 6 linhas, todas com `ok = true`.
  Com `VAGAS_EM_ORDEM=1`, Pessoas › Candidatos ganha a parte **Vagas abertas**. A vaga tem os dias e o horário, e as fichas dela aparecem **na ordem
  para olhar**, por uma conta de três respostas: a experiência na função, o horário e quando a pessoa pode começar. A ficha mostra a conta linha por
  linha. Nome, sexo, idade, endereço, foto e filhos nunca entram, nem o que a pessoa escreveu: a frase escrita para a IA aparece marcada e não muda
  nada. **Nenhuma ficha anda sozinha:** quem chama, aprova e recusa é o gerente ou o presidente, e a trava dos 18 anos é a de hoje.
  **A entrevista:** a loja abre os horários, convida, e a pessoa escolhe o dela por um link curto, sem senha e sem dado nenhum dela na página. O
  horário é de uma pessoa só, também com duas tocando ao mesmo tempo. Quando o número da loja não pode mandar, a conversa vem pronta para o WhatsApp de
  quem convidou. O lembrete vai na véspera e 2 horas antes.
  **Onde a vaga está:** o texto pronto de cada lugar, para copiar (o Regem não publica em site nenhum), com o que a lei não deixa dito na hora: sexo,
  idade, aparência, religião, filhos. **Onde as pessoas desistem:** de quantas abriram a página a quantas foram contratadas. As cinco perguntas da
  condução saem da pré-entrevista e vão para a admissão, onde o vale-transporte precisa delas.
  **O aviso ao banco de talentos** passa a mostrar quanto custa e a respeitar o teto das campanhas, e só sai com "enviar", o número e o PIN do
  presidente. Com a chave ligada, o botão antigo dá lugar a este.
  **No Mister:** três avisos novos, comuns, ligados de fábrica, que se desligam em Mister › Avisos e relatórios: a proposta de campanha que espera e a
  verba do anúncio que acaba antes (só ao presidente), e as fichas das vagas (quem espera resposta, quem escolheu o horário e quem não pode ir, ao
  presidente e ao gerente da loja). Pela conversa, o presidente vê as campanhas, o resultado e o anúncio, guarda uma campanha escrita por ele e manda uma com "enviar", o
  número e o PIN na página do Regem, pelo mesmo caminho da tela: a lista de quem recebe é refeita na hora, e o teto nunca é passado. O gerente vê a
  proposta e a loja dele sem nenhum valor em reais. Os dois perguntam das vagas e convidam com um toque.
  **Para começar:** (1) em Pessoas › Candidatos › Vagas abertas, dizer os dias e o horário de cada função aberta e abrir os horários de entrevista;
  (2) para as campanhas, o teto escolhido em Delivery › Marketing › Propostas; (3) no Console, depois do deploy, rodar a avaliação do Mister (20
  perguntas novas, c550 a c569).
  **Com as chaves desligadas, nada muda.** Sem outra variável, sem APK, sem modelo novo na Meta, sem IA para pôr as fichas em ordem e sem custo fixo.

- **A via do cliente da comanda na ordem em que os itens entraram (31/12; sem migration) — depois do `.exe` 1.30.27; na loja com servidor, só com o
  próximo `.zip` ou `.exe`.** Ao fechar a comanda, os itens eram lidos sem dizer a ordem: o item mudado podia ir para o fim da via. O valor e a baixa
  do estoque não mudam. A reimpressão já saía na ordem.
- **Contratos: a queda da internet que o Regem viu já vem com a hora, e três consertos pequenos (31/12; sem migration) — depois do `.exe` 1.30.27; SÓ
  DA NUVEM: vale com o deploy do merge.** Em Vencimentos › Contratos (`CONTRATOS_DA_LOJA=1`), "Anotar uma queda" traz as vezes em que o servidor da loja
  ficou sem internet neste mês e no passado, com o dia e a hora; a pessoa confirma, ou escolhe "Foi em outra hora" e digita. A que já foi anotada não
  volta, nem depois de tirada. As quedas são medidas pela peça do lucro (`LUCRO_DO_PRATO=1`): sem ela, a janela fica como é hoje.
  **Consertos:** o prêmio de desculpas e o prêmio da campanha não falham mais quando o cliente faz um pedido no mesmo instante e o cadastro dele nasce
  por lá; e, em Mister › Para você, dois recados do mesmo segundo ficam na ordem em que chegaram.

- **O treino da equipe, o curso que a lei pede com o certificado e o salão pela conversa com o Mister: as fases ST3, ST4 e ST5 das Regras do salão
  (31/12; mig 663, só nuvem) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do merge, desligada até `TREINO_DA_EQUIPE=1` (as aulas) e
  `REGRAS_DO_SALAO=1` (o curso, os recados, o som e os avisos) no serviço `regem-api`.** No servidor da loja nada disto existe: nem as tabelas, nem
  as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as cinco tabelas novas (V21): vai no próximo
  `.exe`, sem pressa.
  **Antes do merge:** a mig 663 na nuvem. A conferência dela devolve 8 linhas, todas com `ok = true`.
  Com elas ligadas, Checklist & registros ganha a parte **Treinos**. **As aulas de 2 minutos:** o gestor escolhe um procedimento que a casa já
  escreveu, a IA da empresa escreve até cinco passos e uma pergunta, ele lê, muda o que quiser e manda. A aula aparece em Tarefas e no Mural de quem
  está no turno, e só no turno. Ele vê quem já fez e quem falta; quem errou a pergunta não é gravado em lugar nenhum. Com o procedimento mudado, a
  aula para de chegar e pede para refazer. Quando o mesmo erro se repete no mês (3 vezes, de fábrica), o Regem propõe a aula do procedimento.
  **O curso que a lei pede** (ajuda à mulher em risco): quem tem, quando vence, a foto do certificado, com a pessoa conferindo o dia, a hora dos
  próximos 7 dias em que ninguém no turno tem o curso, com a troca que resolve, e o recado a uma pessoa. A troca só leva à Escala.
  **No Salão:** a lista da noite e o resumo das cobranças vão a um colega depois de ler e digitar "enviar" e o número; a pergunta sobre uma cobrança a
  quem estava no turno; e a reclamação do som, só com a hora, a vez no mês e quando baixou. Tudo chega em Tarefas, dentro do Regem, sem valor em reais.
  **No Mister:** cinco avisos novos, comuns, que se desligam em Mister › Avisos e relatórios: o que falta para o show (na véspera e 2 horas antes de
  abrir), as cobranças para conferir, o som (só ao presidente), o curso que vence e a aula esperando. Pela conversa, o presidente e o gerente com acesso
  a Checklist & registros perguntam de tudo isso, mandam a aula, dizem quem conta na porta e anotam a reclamação com um toque, e mandam a lista ou o
  resumo com "enviar" e o número. Ele não mexe em conta, não devolve dinheiro e não muda a Escala.
  **Para começar:** (1) escrever os procedimentos da casa em Documentos: sem procedimento, não há aula; (2) a chave de IA da empresa em Mister › IA e uso,
  para o texto da aula (sem ela, o gestor escreve à mão); (3) `LEITOR_DE_PAPEIS=1` para o dia do certificado sair da foto (sem ela, a pessoa digita);
  (4) no Console, depois do deploy, rodar a avaliação do Mister (20 perguntas novas, c530 a c549).
  **Com as chaves desligadas, nada muda.** Sem outra variável, sem APK, sem modelo novo na Meta e sem custo fixo. Escrever uma aula é uma chamada curta
  da IA da empresa, no modelo mais barato.
- **Dois consertos nas telas de vender (31/12; sem migration) — depois do `.exe` 1.30.27; na loja com servidor, só com o próximo `.zip` ou `.exe`.** Em
  Mesas e no terminal do garçom, o preço de R$ 100 ou mais passava da borda do cartão do produto: a grade agora decide quantos cabem pelo espaço dela.
  Em Comandas, com a internet lenta, a resposta do "Adicionar" limpava o produto que a pessoa já tinha escolhido em seguida.

- **APK "Regem Atendimento" 1.3.0+6 — GERADO em 31/12/2026 13:28 a pedido do dono** ("pode gerar novo app de atendimento"), do código da
  `origin/main` `a3b18ee01` com o montador do Android deste PR. Leva a tela limpa do Atendimento (#1983). Conferido no PC: `flutter analyze` sem
  aviso, `flutter test` 111 de 111 (+1 pulado de propósito), as 9 capturas da Play. `apksigner verify`: 1 assinante, a chave de debug do PC
  (`CN=Android Debug`, SHA-256 `5a88c94f…e83ee88e4`, a mesma do 1.2.1+4 e do 1.2.2+5: instala por cima, sem parear de novo). `aapt2`:
  `com.dmsregem.regem_atendimento`, versionCode 6, versionName 1.3.0, alvo SDK 36, só INTERNET, POST_NOTIFICATIONS e VIBRATE. 54.191.849 bytes, SHA-256
  `04bb5033241f3a0b282dd774739bdbab3c5179922e3a2f85642cf931601ca863`. Caminhos: `C:\Regen\app-atendimento\build\app\outputs\flutter-apk\app-release.apk` (no
  lugar do 1.2.1+4) e `OneDrive\Documentos\Regem - apps na Play (11-12)\Regem Atendimento 1.3.0+6 - TESTE.apk`. É o primeiro com o Flutter 3.50.3, e
  **falta abrir num celular de verdade**. Na pasta da Play, as 8 imagens e os textos também são os da 1.3.0; o `.aab` espera a chave de envio do dono.
- **O montador do Android dos dois apps em dia com o Flutter 3.50.3 (31/12; sem migration): nada vai no `.zip` nem no `.exe`.** O Flutter do PC subiu em
  19/12, e o `flutter build apk` passou a recusar o Gradle 9.1.0 do projeto. Agora: Gradle 9.5.0, AGP 9.3.2 (a 9.3.0 e a 9.3.1 param no lint com o Java
  17) e Kotlin 2.4.20, no atendimento e no entregador. O entregador (0.1.0+24) montou no PC só como prova e não foi distribuído. O Console › Dependências passa a comparar o
  Flutter pela versão certa (o `versaoEmUso` estava em 3.44.8). ERR-2148.
- **A tela limpa do Atendimento, no computador e no app (30/12; sem migration) — depois do `.exe` 1.30.26. Vale na nuvem com o deploy do merge; o
  servidor da loja só a mostra com o próximo `.zip` ou `.exe`; e o celular só com o APK novo do app de atendimento (1.3.0+6), GERADO em 31/12 (abaixo).**
  A fila fica com três abas, uma busca e um filtro; o caso, com três ações e a conversa ocupando a tela; Problema, Pedido e Entregador abrem em
  gaveta. O que tem prazo continua à vista, acima da conversa. Responder a um caso sem responsável passa a assumir o caso. No computador, "Só o
  atendimento" esconde a fila.
  Desde 31/12, cada linha da fila mostra de onde veio o pedido (logotipo, nome e número), o telefone ao lado do nome, e o caso abre o histórico do
  cliente: os outros pedidos e as reclamações.
  A API ganhou três leituras (`GET /atendimento/:id/pedido`, `GET /atendimento/:id/historico` e a que o servidor da loja faz à nuvem,
  `GET /atendimento/historico-da-loja`). O app 1.3.0 com a API de antes abre e atende igual; só o painel do pedido e o do histórico dizem que o servidor
  precisa ser atualizado.

- **Quem teve problema, o registro do mês e as avaliações pela conversa com o Mister: as fases RC3, RC4 e RC5 das Avaliações com resposta (31/12;
  mig 662, só nuvem) — depois do `.exe` 1.30.26; SÓ DA NUVEM: vale com o deploy do merge, desligada até `AVALIACOES_COM_RESPOSTA=1` no serviço
  `regem-api` (a mesma chave das fases RC1 e RC2), e a loja não instala nada, nem `.zip` nem `.exe`.** O único arquivo do `.exe` que mudou é a
  lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as seis tabelas novas (V21): vai junto no próximo, sem pressa.
  **Antes do merge:** a mig 662 na nuvem. A conferência dela devolve 8 linhas, todas com `ok = true`.
  **Quem teve problema** (Atendimento › Mais › "Quem teve problema"): quem pediu pelo cardápio e teve o atraso que o Regem viu, ou o erro que a equipe
  confirmou, nos últimos 90 dias. A mensagem vem escrita, e a pessoa lê antes de mandar. Com um brinde junto, pede o PIN de aprovação de quem manda
  (o presidente ou o gerente da loja); só a desculpa sai com um toque. O brinde é o cupom de um produto, com a validade, e só entra dentro do limite que o
  presidente definiu (por problema, por cliente, por dia em cada loja e por mês): sem limite definido, sai só a desculpa, e a que não saiu não gasta
  nada. Com a conversa fechada, a mensagem é paga: só vai depois do toque com o preço à vista, sem brinde, e com o texto que a Meta libera uma vez.
  Quem reclamou de ter passado mal não entra: isso é com a equipe. Cliente do iFood e da 99 não recebe mensagem nem brinde, e quem pediu SAIR também não.
  **Registro do mês** (Delivery › Avaliações › "Registro do mês"): o que foi reclamado neste mês e no anterior, em que lugar, o que a loja fez e em
  quantos dias, sem o nome do cliente, com a lista em PDF. A que chegou pelo Reclame Aqui, pelo consumidor.gov.br, no balcão ou por telefone a equipe anota ali.
  **Ajustes** (Mister › Avisos e relatórios › "Avaliações e clientes", só o presidente): o que ler, de que nota avisar, o tom da resposta, o limite,
  quem manda a desculpa e o resumo de segunda. **No Mister:** as notas, o motivo que se repete, quem espera a desculpa, o limite e o registro, pela conversa;
  a desculpa sem brinde sai por ali com um toque, a com brinde pede o PIN na página do Regem, e publicar a resposta de uma avaliação é só nessa página.
  O gerente vê a loja dele e nunca vê valor em reais.
  **Para começar:** (1) o presidente define o limite em Mister › Avisos e relatórios (a sugestão é R$ 15,00 por problema, 1 a cada 30 dias por cliente,
  R$ 60,00 por dia em cada loja e R$ 400,00 por mês); (2) cada pessoa que dá brinde cria o PIN de aprovação em Mister › Pessoas; (3) para a mensagem
  paga, pedir a liberação do texto à Meta, na gaveta de um cliente com a conversa fechada; (4) os avisos do Mister saem com `MISTER_AVISOS_LIGADOS=1`.
  O "Mandar um prêmio de desculpas" que já existia no Atendimento passa a gastar o mesmo limite, quando ele existe.

- **A ciência no pedido: o cliente fica sabendo que a loja guarda os pedidos dele (31/12) — depois do `.exe` 1.30.26; SÓ DA NUVEM: vale com o deploy
  do merge, para quem já tem `PERFIL_SO_COM_AVISO=1` e o módulo "Perfil do cliente" ligado; a loja não instala nada, nem `.zip` nem `.exe`.** O
  fechamento do cardápio mostra, logo acima do botão que envia, "Ao enviar, você fica ciente de que a loja guarda os seus pedidos…", com "Saiba mais".
  No pedido pelo atendente, a frase vai no resumo, só para quem ainda não a recebeu. Enviar ou registrar grava a prova, e a ficha do cliente em
  Delivery › Clientes passa a abrir com os pedidos antigos e os novos. Quem mandar PRIVACIDADE ou marcar "Não quero ser analisado" fica fora.
  O atendente explica o aviso a quem perguntar (instruções `.f107`). A rodada da `.f108` (31/12, 13h) mostrou a frase no
  resumo e a explicação certa. Quem entende e responde "Entendi. Então tá, pode registrar." passa a ter o pedido registrado na hora (antes, o
  atendente pedia a confirmação outra vez) — isto entrou no #1991, **depois do `.exe` 1.30.27, só nuvem**.
  A mig 665 (só nuvem) já está aplicada e ficou sem uso.

- **O atendente não diz mais uma previsão que já passou (31/12; sem migration; #1994) — depois do `.exe` 1.30.27; SÓ DA NUVEM: vale com o deploy do
  merge; a loja não instala nada, nem `.zip` nem `.exe`.** Quando a hora prometida do pedido já venceu, ela não sai mais como hora que ainda vale.

- **Contratos da loja, recados e pasta do advogado, e o caixa pela conversa: as fases CX3, CX4 e CX5 do Caixa dos próximos dias (31/12; mig 660, só nuvem) — depois do `.exe`
  1.30.26; SÓ DA NUVEM: vale com o deploy do merge, desligada até `CONTRATOS_DA_LOJA=1` no serviço `regem-api`, e a loja não instala nada, nem `.zip` nem `.exe`.** No
  servidor da loja nada disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as oito
  tabelas novas (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 660 na nuvem. A conferência dela devolve 11 linhas, todas com `ok = true`.
  Com ela ligada, Vencimentos ganha a parte **Contratos**: o aluguel, o seguro, a internet, a segurança, o que é emprestado, a marca e a proposta de exclusividade, cada um com a
  data que ainda dá para decidir. O aluguel avisa com 18, 13 e 12 meses, porque depois disso o direito de renovar PODE ter passado: a tela diz para perguntar ao advogado, e nunca
  dá parecer. O contrato que já estava guardado em Vencimentos aparece ali sozinho. A data que o Regem leu do papel só vale depois de a pessoa conferir, com o trecho ao lado; sem
  data, o contrato aparece como "Falta um papel", nunca como "em dia". O gerente vê só a internet, os serviços e o que é emprestado da loja dele, sem valor nenhum.
  **O boleto do aluguel** se confere contra o índice do contrato, que a pessoa digita com o mês e de onde tirou: o Regem não busca índice na internet nem usa outro no lugar.
  **Os recados** (o boleto errado, o desconto das quedas da internet, a carta de saída, o certificado da segurança, a devolução do que é emprestado) saem pelo mesmo caminho das
  Compras prontas, uma vez só, com "enviar" e o número, para o contato de Cadastros › Fornecedores; a carta de saída, a primeira mensagem a um contato e o contato que mudou pedem
  também o PIN de aprovação. Sem contato, o texto se copia. No **caixa**, o recado
  "Escrever ao fornecedor" também sai por ali, e o aluguel, o seguro e os serviços guardados entram na conta dos 90 dias, uma vez só, mesmo com a conta já lançada.
  **A pasta do advogado** vai por um link com código, só com "enviar", a quantidade e o PIN, e o que falta aparece com o motivo. Exame, atestado e papel de sócio não entram.
  **O caixa** ganha também o quadro "Esta conta tem acertado?" (este, com `CAIXA_90_DIAS=1`): o que a conta disse há 30 dias contra o que o extrato mostrou.
  **No Mister:** dois avisos novos, ligados de fábrica e que dá para desligar em Mister › Avisos e relatórios: "Aluguel: o prazo da renovação" (só ao presidente) e "Contratos: a
  data que chega" (ao presidente e, do que é dele, ao gerente da loja). Pela conversa, o presidente pergunta dos contratos, do caixa, do limite, de um empréstimo e das retiradas,
  diz o que foi uma retirada com um toque e manda o recado de um contrato com "enviar" e o número. Ele não assina, não renova, não pega empréstimo e não paga.
  **Para começar:** (1) guardar o aluguel e o seguro, e conferir as datas em "O que pede você"; (2) para o Regem mandar os recados, `COMPRAS_PRONTAS=1` e o e-mail ou o WhatsApp de
  cada empresa em Cadastros › Fornecedores; (3) para a pasta ir pelo Regem, `PACOTE_DO_CONTADOR=1` e o advogado com e-mail E WhatsApp em Vencimentos › Caixas do governo › Ajustes;
  sem isso, ela só se baixa; (4) o PIN de aprovação do presidente; (5) para o papel ser lido da foto, `LEITOR_DE_PAPEIS=1`; (6) no Console, depois do deploy, rodar a avaliação do
  Mister (20 perguntas novas, c510 a c529). Cada área funciona sem a outra: sem `CAIXA_90_DIAS`, os contratos avisam do mesmo jeito; sem `CONTRATOS_DA_LOJA`, o caixa é o de antes.
  **Com a chave desligada, nada muda.** Sem outra variável, sem APK, sem modelo novo na Meta e sem custo fixo. O Mister passa a ler um pouco mais em cada conversa só com as chaves
  ligadas (cerca de 8 mil letras com as duas).

- **A retirada avisada, o botão da conversa no pedido, o perfil Execução em Delivery › WhatsApp e as sangrias no turno (31/12; sem migration) — depois
  do `.exe` 1.30.26; o atendente e as telas na nuvem valem com o deploy do merge; na loja com servidor, o cartão da Retirada, os botões e o turno
  pedem o `.zip`.** Só código de `backend/src` e telas: nada em `backend/edge/`, então o `.exe` não precisa mudar por isto.
  Na loja, o cartão da Retirada passa a mostrar a hora em que o "Pronto" da cozinha avisou o cliente, ou por que o aviso não saiu, com o botão
  "Avisar de novo"; o Painel do Delivery ganha, depois da Situação, o botão que abre a conversa do pedido (o WhatsApp, ou o chat do iFood e da 99 em
  Atendimento, que a loja pede à nuvem); e Relatórios › Turnos lista as sangrias e os suprimentos com o motivo, quem fez e quem autorizou.
  **Quem precisa atualizar primeiro:** a nuvem. A loja nova pede à nuvem a conversa do pedido por uma rota que só existe depois deste merge; a loja de
  versão antiga continua como está. O perfil Execução entra em Delivery › WhatsApp com a permissão "Delivery" ligada em Configurações › Acessos & perfis; no
  servidor da loja, só com o `.zip`.
  **O que muda na conta da Meta:** quem pediu no cardápio e nunca escreveu para a loja recebe o "pronto para retirar" pelo modelo de utilidade já
  aprovado, cerca de 4 por semana na loja-piloto.
- **O pedido não sai da loja enquanto o cliente paga no Pix (31/12; sem migration; TR-9; ERR-2132 e ERR-2133) — depois do `.exe` 1.30.26; o que é da
  nuvem vale com o deploy do merge; no KDS e no despacho da loja com servidor, o texto novo e o "Pronto" livre pedem o `.zip`.** O cliente que pede ao
  atendente para trocar o pagamento da entrega pelo Pix agora segura o pedido da conferência até o pagamento cair ou o código vencer.
  **Na loja que ainda não atualizou, já segura:** a trava é a mesma de "o cliente está alterando" (mig 517) e desce pelo sincronismo. O KDS mostra
  "Cliente alterando" com "Pagar no Pix agora (R$ …): espere o pagamento cair antes de despachar", e o Painel recusa o despacho. Duas diferenças até o
  `.zip`: o "Pronto" também espera, e o KDS de despacho deixa dar "Entregue" no pedido travado.
  **Com a versão nova na loja:** a faixa "Cliente pagando no Pix" no KDS, "Aguarde o pagamento" no KDS de despacho, a marca "⏸ Pix" na lista do Painel, o
  aviso antes do "Quem leva?" e o "Pronto" livre. Vale para todas as travas: nenhum "Entregue" nem "Despachar" passa com uma viva.
  **Pela nuvem, sem a loja instalar nada:** "manda de novo" devolve o mesmo código do Pix; desistir cancela o código na hora; o atendente sabe do Pix que
  mandou; "faltou item" de um pedido que ainda está na loja é tratado como demora; e o link ensinado para um assunto não sai em outro. Instruções
  `.f105`: rodar a avaliação do atendente no Console depois do deploy. Sem variável, sem APK, sem modelo novo na Meta e sem custo.

- **Lucro de cada prato, fases LP3, LP4 e LP5: o vale e a maquininha com a pergunta à operadora, as contas de luz, água, gás e internet, e as
  conversas com o Mister (31/12; mig 659, só nuvem) — depois do `.exe` 1.30.26; SÓ DA NUVEM: vale com o deploy do merge, desligada até
  `LUCRO_DO_PRATO=1` no serviço `regem-api` (a mesma chave da LP1 e da LP2), e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da
  loja nada disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`,
  com as cinco tabelas novas (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 659 na nuvem, depois da 605 e da 645. A conferência dela devolve 10 linhas, todas com `ok = true`.
  **Vale e maquininha**, em Financeiro › Formas de pagamento › Taxas do mês, só do presidente: o que cada operadora do vale cobrou no mês e em
  quantos dias pagou, ao lado do limite que a DMS leu; a planilha das vendas; a antecipação ligada na maquininha, com o que ela custou e o texto
  para desligar; e a taxa da maquininha ao lado da média do mercado, com o texto para pedir duas propostas. A mensagem à operadora traz os números
  e pergunta, nunca acusa: sai uma vez por operadora e mês, só com "enviar 1" digitado pelo presidente, com o PIN de aprovação quando o contato é
  novo ou mudou. Sem o contato em Cadastros › Fornecedores, o texto fica pronto para copiar.
  **Contas de consumo**, aba nova do Financeiro: por que a conta de luz, de água ou de gás mudou, em partes que somam a diferença no centavo ("não
  deu para separar" quando a conta não diz); a iluminação da rua é a pessoa quem copia da conta; a tarifa branca é uma simulação; as duas fotos do
  relógio da água com a loja fechada, que mostram se correu água de noite; e as quedas da internet do mês, com o desconto a receber e a fidelidade
  do contrato. O gerente vê a loja dele sem nenhum valor em reais e manda as fotos do relógio; quem não tem o acesso ao Financeiro chega por um item
  próprio do menu. O aparelho queimado pela luz continua em Manutenção › Queimou com a luz, e a tela aponta para lá.
  **O Mister** responde sobre o lucro dos pratos, as taxas, as contas e se vale dar desconto no Pix, com os números das telas; mostra a mensagem à
  operadora e só a manda com o "enviar" e o número; e ganha três avisos comuns, ligados de fábrica com a frente (a taxa do vale acima do limite, a
  conta que subiu e as fotos do relógio), que se desligam em Mister › Avisos e relatórios. O preço mudado pela conversa passa a voltar por 30 dias.
  **Para começar:** (1) o vale e a maquininha pedem também `CONCILIACAO=1` e o relatório da operadora importado: sem isso, a parte diz o que falta
  ligar, sem número nenhum; (2) as contas pedem `LEITOR_DE_PAPEIS=1` e a conta guardada em Vencimentos; (3) mandar pelo Regem pede
  `COMPRAS_PRONTAS=1` e o contato da operadora em Cadastros › Fornecedores; (4) a foto do relógio usa a franquia do DMS Graph, e sem ele a pessoa
  escreve o número; (5) as quedas da internet só se contam na loja com servidor, pela batida que ele já manda hoje.
  **Na DMS:** o limite do vale entra em Console › Regras por cidade como "A confirmar". A leitura da norma vale só no próprio dia: sem uma pessoa da
  DMS ler naquele dia, nenhuma mensagem à operadora sai, e o Console mostra quantas empresas esperam. Se a Justiça suspender a norma, desligar a
  regra por ali para a comparação em todas as lojas.
  Sem outra variável, sem APK, sem modelo novo na Meta e sem custo fixo. Com a frente desligada, Formas de pagamento, o Financeiro e o Mister são os
  de sempre.

- **A loja certa em todos os aplicativos, fases AP3 a AP5: os cancelamentos que dá para contestar, a bebida alcoólica no cardápio digital e as
  conversas com o Mister (31/12; migs 661, só nuvem, e 666, na nuvem e no servidor da loja) — depois do `.exe` 1.30.26; as telas e o Mister valem
  com o deploy do merge; o "pedir documento" na via do entregador, na loja com servidor, pede o `.zip`.** Os cancelamentos e o Mister ficam desligados
  até `LOJAS_NOS_APLICATIVOS=1` no serviço `regem-api`, a mesma chave das fases AP1 e AP2. **A bebida não tem chave: a tela e as marcas aparecem com
  o deploy.** O único arquivo do `.exe` que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as duas tabelas novas (V21): vai junto
  no próximo, sem pressa.
  **Antes do merge:** a mig 661 e depois a 666 na nuvem. A conferência da 661 devolve 5 linhas, e a da 666, 1, todas com `ok = true`. Sem a 661, a
  aba "Arrumar nos aplicativos" para de abrir: ela passa a ler três colunas novas dos achados.
  **Cancelamentos para contestar** (Atendimento › Mais › "Cancelamentos para contestar"): os pedidos do iFood e da 99 cancelados sem que a loja tenha errado, na ordem do
  prazo (7 dias no iFood, 72 horas na 99), com a prova do que o Regem gravou, hora por hora, e o texto pronto para copiar, sem nome, telefone nem
  endereço do cliente. Quem contesta é a pessoa, no Portal: o Regem não entra lá e não manda nada. Ela anota "Já contestei", o que responderam e se o
  dinheiro voltou. No caso de disputa, aceitar um acordo avisa que aquele cancelamento deixa de poder ser contestado. O gerente vê a loja dele, sem
  valor em reais.
  **Bebida alcoólica pela internet** (Cadastros › Cardápio › Bebida alcoólica): a partir de 18/03/2027, vender bebida com álcool pela internet pede
  conferência de idade. A tela lista as bebidas, o que falta marcar e como fica em cada lugar, e o presidente escolhe, com o PIN: tirar do cardápio
  digital, só para retirar na loja ou continuar vendendo. **Sem escolha, nada sai sozinho.** O salão, o balcão, a mesa, o totem, o iFood e a 99 não
  mudam. Já com o deploy: a página da bebida no cardápio diz "Só para maiores de 18 anos. Pedimos documento com foto na entrega.",
  e a via do entregador do pedido com bebida ganha "PEDIR DOCUMENTO COM FOTO. Se for menor, não entregue a bebida." (dá para desligar
  na mesma tela). A via sem bebida sai igual à de hoje.
  **Com o Mister:** cinco avisos, todos ligados e todos comuns (dá para desligar): a loja fechada no aplicativo na hora de estar aberta, o produto sem
  estoque ou que voltou, o preço, a foto ou o horário diferente, o cancelamento que dá para contestar e a data da bebida. E as conversas: o que está
  diferente, abrir, pausar e religar com um toque, preço e foto com a prévia e o PIN, e os cancelamentos. O gerente pede ao presidente o que é dele.
  **Para começar:** (1) marcar as bebidas em "Falta marcar"; (2) o presidente escolher o que fazer com elas até 17/03/2027; (3) com a chave ligada,
  conferir cinco cancelamentos com o Portal antes de confiar na lista.
  Sem outra variável, sem APK, sem modelo novo na Meta e sem custo fixo; a conversa com o Mister usa a chave de IA da empresa, como hoje. Com a chave
  desligada, o Atendimento, a Gestão do catálogo e o Mister são os de sempre.

- **Mister: o quadro das 17 áreas da loja, "O que ele aprendeu de mim" e os casos do Atendimento pelo Mister (30/12; mig 657, só nuvem) — depois do
  `.exe` 1.30.26; SÓ DA NUVEM: vale com o deploy do merge, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja nada disto existe:
  nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as três tabelas novas
  (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 657 na nuvem. A conferência dela devolve 14 linhas: as três tabelas com `rls=true`, o gatilho com `O` e
  `perceber_jeito` com `false`.
  **O que aparece com o deploy, sem ligar nada:**
  - **Mister › Para você** ganha o quadro da loja: as 17 áreas com o que cada uma pede, o número da tela dela, a próxima data e o que falta
    preencher. O gerente vê as 11 da loja dele, sem valor em reais quando o perfil não deixa. A área que não deu para ler diz "não consegui ler
    agora", com "Tentar de novo", e nunca aparece como em dia. A mesma pergunta vale na conversa ("como está a loja?").
  - **Mister › Jeito e memória** ganha "O que ele aprendeu de mim": o que a pessoa disse sobre como quer ser atendida, por assunto, o que mudou nos
    últimos 30 dias, com "Desfazer", e "Apagar tudo". Só a própria pessoa vê, nem o presidente vê o de outro. Também dá para dizer, mudar, apagar e
    desfazer pela conversa. O que se faz em outro lugar é recusado, com a indicação: permissão, PIN, loja, horário de ficar quieto, saúde e dado de
    cliente nunca entram ali.
  - No cartão de Para você, o botão que termina no PIN passa a dizer "pede o PIN".
  **O que nasce desligado, e quem liga é o presidente, na tela:**
  - **"Perceber o meu jeito"** (Mister › Jeito e memória): de madrugada, a IA lê a contagem do que cada pessoa respondeu ao Mister, nunca o texto da
    conversa, e propõe como falar com ela. Nada vale antes do "É isso". Menos de R$ 1 por pessoa por mês na chave de IA da empresa, com teto de
    US$ 0,10 por dia na empresa inteira (`MISTER_PERFIL_TETO_USD`, opcional, muda o teto).
  - **"Caso que pede a sua decisão"** e **"Caso que ninguém pegou"** (Mister › Avisos e relatórios › Na loja): os casos do Atendimento passam a chegar
    pelo Mister. Quem recebe por ele não recebe o mesmo caso pelo número da loja; se o Mister não puder falar com a pessoa, sai pelo número da loja,
    como hoje. Responder pelo Mister pede o PIN.
  **Quem não ligar nada continua como está:** o "Gerente no WhatsApp" da Central não muda. Sem variável obrigatória, sem APK e sem custo fixo.

- **Campanhas com teto, fases CV1 a CV3: o teto do mês com tudo dentro, a proposta da semana, o que a lei não deixa mandar e o resultado somado
  (30/12; mig 650, só nuvem) — depois do `.exe` 1.30.26; SÓ DA NUVEM: vale com o deploy do merge, desligada até `CAMPANHAS_COM_TETO=1` no serviço
  `regem-api`, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja nada disto existe: nem as tabelas, nem as rotas. O único
  arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as seis tabelas novas (V21): vai junto no próximo `.exe`, sem
  pressa.
  **Antes do merge:** a mig 650 na nuvem. A conferência dela devolve 9 linhas, todas com `ok = true`.
  Com ela ligada, Delivery › Marketing ganha duas abas. Em **Propostas**: o que pede você, o teto do mês (o que já saiu, o marcado e o que ainda
  cabe, com as campanhas, o aniversário, "sentimos sua falta" e o cashback na mesma conta), por que agora, e a lista das campanhas. O Regem olha a
  venda, o estoque e as datas todo dia e propõe no máximo uma por semana (duas, se o presidente quiser): a gaveta mostra o motivo em números, o texto,
  quem recebe e quem fica de fora e por quê, quanto custa, quanto sobra de um pedido e com quantos pedidos a mais ela se paga. **Nada sai sem o
  presidente escrever "enviar" com o número e pôr o PIN de aprovação**, e a lista de quem recebe é refeita na hora: quem pediu para sair no meio
  tempo não recebe, e cada pessoa recebe no máximo 2 ofertas por mês. Em **Resultados**: quem recebeu contra quem ficou sem receber, o que sobrou já
  sem o custo das mensagens, as campanhas somadas ("é só uma pista" enquanto o número é pequeno) e o anúncio pago, só lido do resumo do Liame.
  **O preço da mensagem é o que a loja cobra:** se o prato mudar de preço, pausar ou sair do cardápio digital, a tela diz o que mudou, com o toque
  "Usar R$ X no texto"; o "enviar" é recusado antes do PIN; e a que já estava marcada não sai: fica na lista como "Não saiu", com o porquê, e o lugar
  dela no teto volta.
  **O teto nunca é passado:** a mensagem só sai se couber, e a mesma instrução confere e reserva. Chegou, a campanha espera até o dia 1º e a
  automática não sai; a tela mostra uma faixa, e o Mister avisa o presidente (aviso novo "O teto das campanhas chegou", comum, ligado de fábrica e sem
  valor).
  **O que a lei não deixa** (sorteio sem autorização, "atrasou, é grátis", prêmio por avaliação, bebida sem dizer que é para maiores e "só hoje" quando
  a oferta continua) fica segurado por regra fixa, com a norma, o motivo e um texto que dá para mandar, também na aba Campanhas. Bebida só vai a quem
  disse ter 18 anos ou mais.
  O gerente vê as propostas e os resultados da loja dele sem nenhum valor em reais, e pede ao presidente.
  **Para começar:** (1) o presidente escolhe o teto em Delivery › Marketing › Propostas, com o PIN; (2) pela API oficial, tocar em "Pedir a aprovação"
  uma vez: é um modelo NOVO na Meta, `oferta_da_loja`, de marketing (pela conexão por QR Code não precisa); (3) com `LUCRO_DO_PRATO=1`, a proposta
  mostra quanto sobra de um pedido; sem ele, ela diz que ainda não sabe; (4) o anúncio pago aparece com o Liame ligado e a permissão do resumo de
  marketing dada.
  **Sem teto escolhido, nada muda** nas campanhas nem nas automáticas; com a chave desligada, a página é a de sempre. Sem outra variável, sem APK, sem
  IA, sem chamada nova à Meta ou ao Google para anúncio, e sem custo fixo.

- **Quando o fiscal chega, fases QF3 e QF4: a pasta para quem responde ao fiscal, e as conversas com o Mister (30/12; mig 644, só nuvem) — depois do
  `.exe` 1.30.25; SÓ DA NUVEM: vale com o deploy do merge, desligada até `FISCALIZACAO=1` no serviço `regem-api` (a mesma chave da QF1 e da QF2), e a
  loja não instala nada, nem `.zip` nem `.exe`.** O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as sete
  tabelas novas (V21): vai junto no próximo `.exe`, sem pressa, porque a loja não cria tabela `@cloud-only`.
  **Antes do merge:** a mig 644 na nuvem, depois da 633 e da 642 (com a 643, em qualquer ordem). A conferência dela devolve 11 linhas, todas com
  `ok = true`.
  Com ela ligada, em Vencimentos › Fiscalização, **só o presidente** abre a pasta de cada papel, em três blocos: "O que vai", só o que aquele papel
  pede, com cada registro igual ao da tela dele (a planilha vai com os espaços em branco); "Só para você e quem responde", com o que falta e a conta do
  estoque; e "O que fica de fora". O texto vem pronto, montado sem IA, só com fatos e perguntas, e a pessoa muda antes de mandar. Pedir para tirar
  uma compra sem nota da conta não a tira: vira pergunta para quem responde. O nome, o telefone e o endereço de cliente só entram com a liberação do
  presidente para aquele papel, com motivo e PIN.
  Ela sai para o advogado ou para a contadora, num arquivo só com as duas partes separadas, por um link com código, e só com "enviar", o número e o
  PIN de aprovação; ao bombeiro, a resposta sai pronta para a pessoa assinar e entregar. Fica a cópia do que saiu, quem abriu e, depois, só o que
  mudou desde então. **Mandar a pasta não para o prazo:** só o número do protocolo. Também dá para baixar.
  **No Mister:** "o fiscal está aqui" devolve o que fazer e o que não fazer e, com o toque, abre a visita e avisa o presidente; dá para anotar o nome
  dele, o que ele perguntou e a saída, mandar a foto do papel, dizer que ele só orientou e dar como feito o que a loja arrumou, com a foto. O
  presidente pergunta das duas datas, do que pesa antes de pagar e do que falta na pasta, passa tarefas à loja e escreve a pergunta a quem responde. O
  gerente nunca recebe o papel, o valor nem a defesa: ouve "Esse papel fica com o presidente." e a parte dele. O Mister não manda a pasta, não recomenda
  pagar, não diz se a multa é justa e não guarda o que alguém acha do fiscal. Nenhum aviso novo.
  **Para começar:** (1) para mandar pelo Regem, `PACOTE_DO_CONTADOR=1` e, com ela, a contadora com o contato confirmado em Financeiro › Pacote do
  contador › Ajustes; o advogado precisa de e-mail E WhatsApp em Vencimentos › Caixas do governo › Ajustes. Sem isso, a pasta só se baixa; (2) o PIN
  de aprovação do presidente; (3) o que é de outra área entra se ela estiver ligada: as temperaturas, o curso e os procedimentos com
  `SEGURANCA_DOS_ALIMENTOS=1`, os treinos e o equipamento com `SAUDE_E_SEGURANCA=1`. Desligada, o item aparece como o que falta, nunca some; (4) para
  a foto do papel do fiscal ir pela conversa, `LEITOR_DE_PAPEIS=1`; (5) os toques pedem o WhatsApp pela API oficial: pela conexão por QR Code, o Mister
  diz o que fazer e aponta a tela.
  **Com a peça desligada, nada muda.** Sem outra variável, sem APK, sem modelo novo na Meta, sem IA na pasta e sem custo fixo. O Mister passa a ler um
  pouco mais em cada conversa só com a chave ligada (cerca de 6 mil letras), e a avaliação dele ganha 20 casos (c380 a c399).

- **Regras do salão, fases ST1 e ST2: as placas que a lei pede na cidade da loja, a noite de show e as cobranças que a regra não deixa, com o aviso
  na hora de lançar (30/12; migs 649, só nuvem, e 658, na nuvem e no servidor da loja) — depois do `.exe` 1.30.25; as telas valem com o deploy do
  merge, desligadas até `REGRAS_DO_SALAO=1` no serviço `regem-api`; o aviso na loja com servidor pede o `.zip` E o `.exe`.** A 658 e as rotas do
  aviso estão no `.zip`; quem traz a tabela da nuvem é o `backend/edge/sync-daemon.mjs`, que só o `.exe` troca. Até lá, a loja com servidor vende
  como sempre, sem aviso, e a tela de Ajustes diz isso. A versão que avisa está em `VERSAO_DA_LOJA_QUE_AVISA` (`regras-do-salao/ajustes.service.ts`),
  hoje `1.30.26`, a seguinte à 1.30.25: se ela sair sem isto, o número sobe junto.
  **Antes do merge:** a mig 649 e depois a 658 na nuvem. A conferência da 649 devolve 7 linhas, e a da 658, 4, todas com `ok = true`.
  Com ela ligada: em Checklist & registros, a aba **Salão**. Em **Placas e noites**, o que a lei pede na cidade de cada loja, com a norma e o dia
  em que foi lida, a arte pronta em PDF, a foto da placa no lugar dela (de 3 em 3 meses, ou de 6 em 6) e a que ficou velha, também quando o papel
  da porta está com um preço antigo; e a noite de show, com o que falta (a placa do couvert, quem conta na porta, o horário sem ninguém com o curso
  da lei) e a troca de turno sugerida, que só leva à Escala. Em **Cobranças da conta**, o que a regra não deixa cobrar nas contas dos últimos 30
  dias: couvert sem show, consumação mínima, multa por comanda perdida, 10% no balcão, dois preços do mesmo item e o que chega à mesa sem ninguém
  pedir, com as contas de cada caso. O Regem não mexe em conta nenhuma: devolver ao cliente continua na tela da conta, com a senha de hoje.
  **Na hora de lançar**, o Balcão, as Comandas, as Mesas e o terminal do garçom avisam antes do couvert sem show, da consumação mínima, da multa e
  dos 10% no balcão. O aviso não trava: a pessoa desiste ou segue com o motivo, que fica no registro da venda.
  **Para começar:** (1) cada loja diz "O que a loja faz" (vende bebida, tem música, a lotação da licença…): sem isso, nada vale e nada avisa; (2) em
  "O que é cada item do cardápio", a loja confirma qual item é o couvert, a consumação mínima e a multa; (3) a cidade da loja vem do cadastro dela.
  **Na DMS:** 22 regras entram na aba "Regras por cidade" do console, 19 lidas na fonte oficial em 30/12 e 3 a confirmar (proibido fumar em São
  Paulo, o peso do prato vazio e a meia-entrada), que a loja lê como "a DMS está conferindo". Conferir de novo a cada 180 dias: as 19 vencem em
  28/06/2027, e sem isso o aviso para sozinho.
  O Mister ainda não avisa (ST5), e os treinos vêm na ST3 e na ST4. Sem outra variável, sem APK, sem modelo novo na Meta, sem IA e sem custo fixo.
  Com a frente desligada, Checklist & registros e as telas de vender são as de sempre, também no servidor da loja.

- **`node-forge` 1.5.0 no backend (30/12; sem migration) — depois do `.exe` 1.30.25; vale na nuvem com o deploy do merge e, na loja, vai no `.zip`
  (o `node_modules.tar` da API leva a versão nova).** É a peça que lê o certificado da loja para a NFC-e e faz o certificado do servidor dela.
  Nenhuma mudança no uso.

- **A forma de pagamento não vem mais marcada no Balcão, na conta dividida, em Mesas e no pedido lançado à mão (30/12; sem migration; ERR-2124 e ERR-2125) — depois do
  `.exe` 1.30.25; é tela: na nuvem vale com o deploy do merge, e no servidor da loja com o próximo `.zip` ou `.exe`.** Até lá, no Balcão da loja a forma da venda
  anterior continua marcada na seguinte, e "Dividir conta › Por valor" continua abrindo com as duas primeiras formas do cadastro: é preciso olhar a forma antes de
  tocar em "Receber". **Avisar o caixa quando chegar:** o botão passa a dizer "Escolha a forma de pagamento" até a pessoa tocar numa,
  e os avisos do Balcão ("Venda registrada.", o que falta para receber) passam a sair no alto da tela, sem cobrir o "Receber".

- **Pacote do contador, fases P4 e P5: as guias e os contracheques que o escritório manda de volta pela página dele, e o pacote pela conversa com o
  Mister (30/12; mig 643, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge, desligada até `PACOTE_DO_CONTADOR=1` no
  serviço `regem-api` (a mesma chave das fases P1 a P3), e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja nada disto existe,
  e nenhum arquivo de lá mudou: a 643 só acrescenta colunas a duas tabelas que já são só da nuvem.
  **Antes do merge:** a mig 643 na nuvem, depois da 631. A conferência dela devolve 4 linhas, todas com `ok = true`.
  Com ela ligada, **na página do escritório** aparece "Mandar as guias de volta", com o que se espera daquela pessoa: até 5 arquivos por vez, de até
  10 MB, em PDF, JPG ou PNG. O mesmo arquivo não entra duas vezes, e a página diz "Chegou. A loja confere antes de lançar", nunca "lançada". Quem
  cuida só do fiscal não manda nem vê nada da folha.
  **Na loja, só o presidente:** a guia que chegou aparece em Financeiro › Contas a pagar › Impostos e obrigações, em "O que pede você", com quem
  mandou e quando. Abrir lê a guia uma vez, com a IA da empresa e dentro do teto do dia; "Conferir e guardar" segue o caminho de "Enviar a guia", e
  lançar continua pedindo o PIN. "Não é isto" devolve com o motivo, e o escritório lê só que a loja devolveu. O contracheque fica em Financeiro ›
  Pacote do contador enquanto o link vale, só se baixa e nunca passa pela IA. A guia que ninguém conferir sai em 30 dias, com aviso antes. A chave
  é "Receber as guias pela página", em Pacote do contador › Ajustes, ligada de fábrica.
  **No Mister, ao presidente:** o mês pronto ou o que falta, a pergunta do escritório, o recibo que não veio, a correção pronta e a guia que chegou.
  Mandar e corrigir pedem o PIN pela página dele; responder e cobrar, o toque, com o texto à vista antes. O primeiro envio da empresa continua só na
  tela, e o contato do escritório não muda pela conversa, nem com o PIN. **Ao gerente:** só o que falta da loja dele, sem valor, e ele conserta pela
  conversa a saída esquecida e o dia da volta de alguém. O motivo de um afastamento não fica guardado em lugar nenhum. São três avisos novos em
  Mister › Avisos e relatórios (Pacote do contador; O que o escritório de contabilidade escreveu ou mandou; O que falta da loja para fechar o mês),
  ligados de fábrica, e os três podem ser desligados.
  O aviso "Arquivo do ponto do mês" se cala na empresa em que o ponto já vai no pacote, e volta se deixar de ir.
  **Para começar:** (1) as fases P1 a P3 já ligadas e um mês mandado; (2) para conferir a guia no Regem, também `AGENDA_OBRIGACOES=1` (que pede
  `CONTAS_CONFERIDAS=1`): sem ela, a guia que chega só se baixa; (3) a chave de IA da empresa: sem ela, os campos abrem em branco para preencher.
  **Vale já no deploy, com a frente desligada:** nada muda. Sem outra variável, sem APK, sem modelo novo na Meta e sem custo fixo. O Mister passa a
  ler um pouco mais em cada conversa só com a chave ligada (cerca de 5 mil letras), e a avaliação dele ganha 15 casos (c365 a c379).

- **A loja certa em todos os aplicativos, fases AP1 e AP2: o que está diferente do cadastro no iFood, na 99, no totem e na TV, com desde quando,
  e o jeito de arrumar com um toque ou com o PIN (30/12; mig 646, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge,
  desligada até `LOJAS_NOS_APLICATIVOS=1` no serviço `regem-api`, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja nada
  disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as
  quatro tabelas novas (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 646 na nuvem. A conferência dela devolve 6 linhas, todas com `ok = true`.
  Com ela ligada: em Delivery › Gestão do catálogo, a aba **Arrumar nos aplicativos**, com a hora da última leitura de cada aplicativo. Ela mostra
  a loja fechada no aplicativo na hora de estar aberta, o produto sem estoque e à venda, o que voltou ao estoque e segue pausado, o preço, o
  horário e o feriado diferentes, o que vende bem e está sem foto, e o prato tirado de venda que continua no ar, do mais grave ao menos grave.
  **Com um toque:** abrir a loja, pausar, religar e tirar da TV, em todos os lugares de uma vez. **Com a prévia e o PIN de aprovação, só o
  presidente:** o preço, a foto e pausar a loja inteira. "Feito" só aparece quando o aplicativo responde. O que é de propósito a pessoa marca uma
  vez, e o que só se muda no Portal vem com o passo a passo. **O gerente** vê a loja dele, resolve o que é de um toque e não vê valores.
  Os ajustes ficam em Mister › Avisos e relatórios › Aplicativos. O "⏸ Pausar" do Painel do Delivery é o de sempre.
  **Para começar:** (1) o presidente cria o PIN de aprovação em Mister › Pessoas; (2) o preço, a pausa e a foto dependem de
  "Conferir com os apps", que a DMS liga por empresa no console: sem ela, a aba diz o que ficou sem conferir; (3) com mais de uma loja, a
  ligação da 99 precisa dizer de qual loja é, senão a aba não a compara. A lista se refaz de 5 em 5 minutos.
  O Mister ainda não avisa: isso vem na AP5. Sem outra variável, sem APK, sem modelo novo na Meta, sem IA e sem custo fixo. Com a frente
  desligada, a Gestão do catálogo e o Mister são os de sempre.

- **Avaliações com resposta, fases RC1 e RC2: o cardápio, o iFood e o Google na mesma lista, com o pedido ao lado, o prazo de cada lugar e a
  resposta escrita para a pessoa publicar com o PIN (30/12; mig 647, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do
  merge, desligada até `AVALIACOES_COM_RESPOSTA=1` no serviço `regem-api`, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja
  nada disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as
  quatro tabelas novas (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 647 na nuvem. A conferência dela devolve 6 linhas, todas com `ok = true`.
  Com ela ligada: Delivery › Avaliações abre em **Todos os lugares**, com o que falta responder, o que está com a equipe e o que já foi respondido
  em 90 dias, a nota do cardápio e a do iFood separadas, e o motivo que se repetiu na semana. Aberta a avaliação, a pessoa vê as horas do pedido
  ao lado do que o cliente escreveu e a resposta já escrita no jeito da loja, que ela lê e muda. Publicar pede o PIN de aprovação, do presidente
  ou do gerente da loja. O texto com nome, telefone, link, valor ou oferta é recusado, e a tela diz o que tirar. "Respondida" só com o iFood ou o
  Google confirmando; a que não saiu diz por quê e guarda o texto. A de quem fala de saúde, de menor de idade ou dos próprios dados não ganha
  resposta pronta, e leva ao caso. A tela de sempre continua ao lado, em "Só do cardápio". Em Atendimento, a resposta dada a uma avaliação do
  iFood passa pela mesma conferência do texto; quem pode responder ali é quem já podia.
  **Para começar:** (1) o iFood entra na lista a partir da ligação: a primeira leitura traz os últimos 7 dias, em até meia hora, nas lojas com
  "Avaliações do iFood na fila" ligado em Delivery › Configurações › Atendimento; (2) cada pessoa que publica cria o PIN de aprovação em Mister ›
  Pessoas; (3) o texto pronto usa a IA que a empresa já tem no Mister, até 40 por dia em cada empresa; sem ela, a pessoa escreve.
  **O Google fica para quando ele liberar:** até lá, a tela diz "Esperando o Google liberar". Precisa do pedido de acesso da DMS à API do Perfil da
  Empresa aprovado e, no serviço `regem-api`, de `GOOGLE_AVALIACOES=1`, `GOOGLE_AVALIACOES_CLIENT_ID` e `GOOGLE_AVALIACOES_CLIENT_SECRET`, com o
  endereço de volta `https://app.dmsregem.com/integracoes/google/volta` cadastrado lá. Depois, só o presidente liga cada loja, na página do Google.
  Sem APK, sem modelo novo na Meta e sem custo fixo. Com a frente desligada, a tela de Avaliações e o Atendimento são os de sempre.

- **Caixa dos próximos dias e quanto custa o dinheiro, fases CX1 e CX2 (30/12; mig 648, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale
  com o deploy do merge, desligada até `CAIXA_90_DIAS=1` no serviço `regem-api`, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor
  da loja nada disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do
  `backend/edge/sync-daemon.mjs`, com as sete tabelas novas (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 648 na nuvem. A conferência dela devolve 24 linhas: as 7 tabelas com `rls=true`, as colunas e os índices de cada uma,
  os 2 gatilhos e `bc_juro` com 4 taxas à espera da primeira leitura.
  Com ela ligada, só para o presidente: em Financeiro › Contas a pagar, no lugar do quadro "Fluxo de caixa projetado", o bloco **Caixa dos próximos
  dias**, com 90 dias em semanas, o dia em que falta dinheiro, por que falta, o "E se…" e o que resolve, da saída mais barata à mais cara; a outra
  parte dele, **Quanto custa o dinheiro**, com cada crédito em reais pela taxa do Banco Central, as propostas comparadas pelo total pago, o que sai
  sem ninguém ver (antecipação e juro do limite), o Pronampe, o Registrato e o BC Protege+; as **retiradas dos sócios** e a **reserva de dezembro**;
  e os **Ajustes do caixa**. O gerente vê "O caixa é só do presidente", sem nenhum valor. O Regem não paga, não antecipa, não contrata e não manda
  proposta: mudar uma data muda só a previsão deste caixa, e o recado ao fornecedor é texto para a pessoa copiar ou abrir no WhatsApp dela.
  O **Mister** ganha o aviso "Caixa dos próximos dias" (`caixa_dias`), só ao presidente e ligado de fábrica: o dia em que vai faltar, o juro do
  limite uma vez por mês e o Registrato a cada três meses. Onde ele tem a conta inteira, a agenda de impostos não fala da mesma falta.
  **De onde vem a conta:** o extrato que a loja já importa em Banco e repasses, a venda das últimas 8 semanas, as contas a pagar, a agenda de
  impostos, os pedidos e as compras de costume. Sem extrato que sirva, a tela diz até quando ele vai e pede o saldo de hoje; ela nunca mostra folga
  sem saldo. As taxas saem da lista pública do Banco Central, uma vez por dia, sem chave.
  **Para começar:** (1) importar o extrato, ou dizer o saldo de hoje; (2) conferir as contas que a tela diz que ficaram de fora; (3) dizer o que é
  cada retirada; (4) nos ajustes, pôr o mínimo que quer manter na conta. Com `CONTAS_CONFERIDAS`, `AGENDA_OBRIGACOES`, `COMPRAS_PRONTAS` e
  `CONCILIACAO` ligadas a conta fica mais completa; sem elas, funciona e diz o que ficou de fora.
  Vale já, sem chave: na lista de Contas a pagar, a data sai escrita como a gente lê e a linha cabe no celular.
  **Com a chave desligada nada muda** em Financeiro, para o presidente e para o gerente. Sem outra variável, sem APK, sem modelo novo na Meta, sem IA
  e sem custo fixo.

- **A ponte do chat 0.8.2: a página do iFood ou da 99 que não abriu é tentada de novo (30/12; sem migration; ERR-2103) — depois do `.exe` 1.30.24; a parte da
  nuvem vale com o deploy do merge; a ponte nova chega ao PC da loja com o próximo `.exe`.** Quando a ponte abre com a internet da loja fora, a 0.8.1 fica com as
  janelas do iFood e da 99 em branco até alguém fechar o programa, e as telas dizem "sem login". A **0.8.2** (`ponte-chat/`) tenta de novo sozinha, sem parar, e diz
  que a página não abriu. **O `.zip` não leva a ponte**: ela vai no `.exe`, ou trocando só a pasta `C:\regem-edge\ponte\resources\app` no PC da ponte (o mesmo
  Electron 45.8.2), com o dono. O `.exe` também leva a linha nova do ícone "Regem neste PC" (`backend/edge/bandeja/RegemEstacao.cs`: "iFood nao abriu").
  **Na nuvem, sem nada a empacotar:** Atendimento, Equipamentos e o aviso ao gerente dizem "a página não abriu" quando a ponte nova informa. Com a ponte de hoje, o
  "sem login" passa a dizer também o que fazer com a janela em branco: no ícone da ponte, com o botão direito, "Sair da ponte", e abrir de novo pelo atalho. A ponte
  antiga funciona com a nuvem nova, e a nova com a nuvem antiga.

- **O código de "Minha conta" pelo número oficial do WhatsApp, com o botão para pedir (pedido do dono, 30/12; sem migration; ERR-2115) — depois do
  `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge, e a loja não instala nada, nem `.zip` nem `.exe`.** O cardápio online e o WhatsApp
  oficial moram na nuvem. Na loja que já usa a API oficial, nada mais sai pelo número antigo (o do n8n); a loja da conexão por QR Code segue igual.

- **O aplicativo não finaliza mais a entrega que a loja ainda tem de receber (pergunta do dono, 30/12; sem migration; ERR-2110) — depois do `.exe` 1.30.24.**
  **Da nuvem, vale com o deploy do merge:** (1) quando o iFood, a Anota AI, a 99 ou o Cardápio Web dá a entrega por terminada e o cliente pagava na porta, o pedido fica
  "Entregue · conferir" até o atendente finalizar com a forma, e o caixa de entregas não fecha sem ele. O pago, o sem custo e o que o entregador do aplicativo levou seguem finalizando
  sozinhos. (2) Relatórios › Turnos mostra "Sem pagamento registrado" para o que já foi fechado assim, também nos turnos antigos.
  **No servidor da loja, com o `.zip` e o `.exe`** (mudou o `backend/edge/sync-daemon.mjs`): se o atendente finaliza no mesmo instante em que o aviso do aplicativo chega,
  a finalização dele vence. Com a versão de hoje, nesse instante o pedido volta para "Entregue" e basta finalizar de novo: o recebimento não entra duas vezes.

- **Lucro de cada prato, fases LP1 e LP2: quanto sobra de cada prato em cada lugar, o preço novo com a prévia e o PIN, a volta por 30 dias, o
  reajuste do ano e o aviso do custo que subiu na nota (30/12; mig 645, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do
  merge, desligada até `LUCRO_DO_PRATO=1` no serviço `regem-api`, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja nada
  disto existe: nem as tabelas, nem as rotas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as oito
  tabelas novas (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 645 na nuvem. A conferência dela devolve 11 linhas, todas com `ok = true`.
  Com ela ligada: em Delivery › Gestão do catálogo, a aba **Lucro de cada prato**, para o presidente. Quanto sobra de cada prato no salão, no
  cardápio digital, no iFood e na 99 (preço menos ficha, taxas, imposto, embalagem e entrega), quem dá prejuízo, o que pede uma decisão e quanto
  sobrou em 30 dias. O prato sem custo fica fora da conta, com o caminho para completar a ficha. O preço muda por ali, de um ou de vários, só com
  a prévia vista e o PIN de aprovação, e volta ao de antes por 30 dias. O iFood e a 99 recebem pelas filas de sempre, e a tela diz o que cada um
  fez. **O gerente** vê só as fichas a completar e as notas a conferir da loja dele, sem nenhum valor; ver o lucro é um ajuste do presidente, que
  nasce desligado. Os ajustes ficam na própria aba e em Mister › Avisos e relatórios.
  **O Mister** ganha um aviso, "Prato que ficou mais caro de fazer", só do presidente, ligado de fábrica com a frente: sai junto do aviso da nota
  de compra que subiu quando os dois são do mesmo insumo, e se desliga em Mister › Avisos e relatórios.
  **Para começar:** (1) conferir as taxas de cada loja em Taxas e margem e a combinada de cada forma em Financeiro › Formas de pagamento: sem
  elas, a conta usa as de referência, e a tela avisa; (2) completar as fichas dos dez pratos que mais vendem, que a própria aba lista. O reajuste do
  ano só começa a sugerir preço a partir de 11/11/2027, quando a trilha dos preços completa um ano. A inflação de comer fora vem do IBGE em até uma
  hora depois de ligada a chave (das 5h às 22h).
  Sem outra variável, sem APK, sem modelo novo na Meta, sem IA e sem custo fixo. Com a frente desligada, a Gestão do catálogo e o Mister são os
  de sempre.

- **Quem pede para acompanhar o pedido sempre recebe o link (30/12; sem migration; instruções do atendente .f104) — SÓ DA NUVEM: vale com o deploy do merge, nada a
  empacotar.** O toque em "Quero acompanhar meu pedido!" podia ouvir "Pode acompanhar por aqui:" sem link nenhum, e quem pedia de novo perdia o link por repetido
  (ERR-2104). O atendente também sabe que a página abre sem login, e a correção que ele faz para si mesmo não vai mais ao cliente (ERR-2105).
  Da noite de 29/12: "troco pra 50" com o pedido já feito vira a mudança do troco (ERR-2106); a mudança pedida logo depois do pedido fica anotada e sai quando ele
  entra no sistema, ou vai para a equipe (ERR-2107); e o Pix que venceu não avisa "Pedido cancelado" no WhatsApp a quem já fez outro pedido (ERR-2108).
  E o atendente sabe se o pedido pede código na porta (ERR-2111) e conta a novidade do pedido que andou sem dizer que errou (ERR-2112).

- **Acertos que foram com a saúde e segurança (30/12, ERR-2093, ERR-2098 a ERR-2101) — depois do `.exe` 1.30.24; valem na nuvem com o deploy
  do merge.** Quando o servidor falha por dentro, 16 telas dizem o que não deu, e não mais "Ocorreu um erro interno."; o `npm run
  check:falha-de-dentro` cobra isso das próximas. No cadastro, dois toques no botão do código não mandam mais refazer a conta já criada. No
  Mister, o "Me lembre" tocado duas vezes conta uma vez, o aviso antigo ainda aberto continua à vista, e a recusa fala da ação certa. As telas da
  loja que mudaram por isso vão no próximo `.zip`, sem pressa.

- **Saúde e segurança do trabalho, fases SS2 a SS4: o que a loja precisa ter, a ficha do acidente de trabalho até o número da comunicação e as
  conversas com o Mister (30/12; mig 642, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge, desligada até
  `SAUDE_E_SEGURANCA=1` no serviço `regem-api` (a mesma chave da SS1), e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja
  nada disto existe: nem as tabelas, nem as rotas, nem a régua da tarefa da máquina, nem a do texto que promete pressa. O único arquivo de lá
  que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as dez tabelas novas (V21): vai junto no próximo `.exe`, sem pressa.
  **Antes do merge:** a mig 642 na nuvem, depois da 631 e da 632. A conferência dela devolve 15 linhas, todas com `ok = true`.
  Com ela ligada: em Pessoas › Saúde e segurança, ao lado da Equipe, as partes **Loja** (o programa de riscos com as ações, quem usa a máquina
  perigosa, a pessoa da prevenção, a moto, a saída livre com foto, o aviso da vacina no mural, o banheiro e o vestiário, e a câmara fria) e
  **Acidentes** (a ficha, o prazo, o papel ao contador e o número da comunicação), para o presidente e para o gerente da loja com
  "Gerenciamento de ponto". Em Configurações › Saúde e segurança, cinco ajustes novos, só do presidente: não dar a tarefa da máquina a quem não
  tem o treino, lembrar a pausa da câmara fria na tela da cozinha, segurar o texto de promoção que promete pressa e deixar o gerente ver os
  acidentes da loja dele, os quatro ligados de fábrica; e o canal para reclamar sem dar o nome, que nasce em branco.
  Em **Tarefas e no Painel**, a tarefa de moedor, serra ou amaciador dada a quem não tem o treino nasce sem dono, com o motivo e quem pode, e um
  botão para passar. Em **Marketing, cupom, banner e cardápio**, "atrasou, é grátis" fica esperando a decisão do presidente.
  **Mandar o papel ao contador pede também `PACOTE_DO_CONTADOR=1`** e alguém com o contato confirmado em Financeiro › Pacote do contador ›
  Ajustes: o papel vai por um link com código, na mesma página do escritório (`/k/…`). Sem isso, a ficha funciona, e o texto fica para copiar.
  Nessa página, o link que para com ela já aberta passa a dizer o que houve (ERR-2109).
  **Para começar:** (1) abrir a parte Loja e responder o que falta, a começar pelo programa de riscos; (2) cadastrar quem recebe o papel no
  escritório; (3) escrever o canal de denúncia; (4) por último, "Lembrar dos exames, treinos e equipamentos", que nasce desligado e passa a
  valer também para o que é da loja. O aviso do prazo do acidente nasce ligado e pode ser desligado em Mister › Avisos e relatórios.
  **Vale já no deploy, com a frente desligada:** na tarefa aberta, "Editar" mostra pelo nome o responsável que é de outra função (antes o campo
  aparecia em branco), e a falha ao salvar uma tarefa diz "Não consegui salvar a tarefa agora. Tente de novo.". Sem outra variável, sem APK, sem
  modelo novo na Meta e sem custo fixo. O Mister passa a ler um pouco mais em cada conversa só com a chave ligada (cerca de 8 mil letras).

- **Delivery › WhatsApp: as conversas abrem na loja que usa a API oficial da Meta, mesmo com a conexão antiga do QR Code caída (29/12; sem migration; ERR-2102) — SÓ DA NUVEM:
  vale com o deploy do merge, nada a empacotar.** A tela dizia "WhatsApp não conectado" com o robô respondendo. A situação passa a seguir a forma que a loja usa; o servidor
  da loja repassa a pergunta à nuvem e volta junto.

- **Segurança dos alimentos, fases S3 a S5: o curso e os procedimentos da equipe, os produtos que a Anvisa manda recolher, o painel do "passei mal", "Tirar de venda" e as
  conversas com o Mister (29/12; mig 637, só nuvem) — depois do `.exe` 1.30.24; PEDE `.zip` e `.exe`; desligadas de fábrica (`SEGURANCA_DOS_ALIMENTOS=1` no serviço
  `regem-api`).** **A 637 entra na nuvem ANTES do merge.** Sem a chave, a aba, a leitura da Anvisa, o painel do caso, os avisos e as ferramentas do Mister não existem, e o
  pedido que vai à IA é letra por letra o de antes.
  **Com a chave ligada:** em Checklist & registros, a aba "Equipe e procedimentos": o curso de cada pessoa, a data do exame (só a data), o dia fora da comida (sem lugar para
  escrever o motivo), o manual e os procedimentos escritos com os dados da loja, para ler e assinar com o PIN de aprovação, as pias com o cartaz de lavar as mãos, o que
  falta para a regra do estado e a pasta do fiscal em PDF. Em Estoque › Validades, a parte "Recolhidos": a lista pública da Anvisa, lida toda manhã às 05:50 e comparada com
  o que cada loja comprou, para uma pessoa conferir o lote. No Atendimento, o painel do caso em que o cliente passou mal: o que a loja já sabe do pedido, o que fazer, o
  texto pronto e o telefone da Vigilância da cidade. E "Tirar de venda" com um toque do gerente ou do presidente, no caso e no recolhido: o prato e os combos que o levam
  saem de todos os canais que o Regem controla, nenhum pedido é cancelado, e só voltam com o PIN, em Cadastros › Cardápio.
  **No servidor da loja (por isso o `.zip` e o `.exe`):** a venda no balcão, a comanda, a mesa, o garçom, o totem e o pedido lançado à mão passam a recusar o prato tirado de
  venda, e o recálculo do estoque e o sincronismo nunca o põem de volta. **A loja que ainda está na versão anterior continua vendendo o prato no balcão**, e a tela de quem
  tirou diz isso e manda avisar o caixa. A primeira versão que obedece está escrita como **1.30.25** em `VERSAO_DA_LOJA_QUE_OBEDECE`
  (`backend/src/modules/seguranca-alimentos/canais-do-prato.ts`): **se a 1.30.25 sair sem esta entrega, subir esse número junto.** Sem prato tirado de venda, a venda grava e
  responde o mesmo de hoje, provado em 25 caminhos, com 1 leitura a mais por venda no balcão e por item na comanda.
  As fotos de tarefa, de perda e de vistoria dos dias de um caso aberto de "passei mal" não são mais apagadas pela limpeza por prazo; na loja isto vale sempre, e na nuvem, com
  a chave ligada.
  **O Mister**, com a chave: uma consulta nova e seis ações com botão (anotar a medida, o que houve com a comida, o prazo da etiqueta, pedir que alguém confira o lote, tirar um
  prato de venda e mandar o curso) e cinco avisos ligados de fábrica, em Mister › Avisos e relatórios, em "Na loja". São avisos comuns: dá para desligar, e eles respeitam o
  horário de ficar quieto. O recolhido e o "passei mal" esperam o sim do dono para virar obrigatórios.
  **Para começar:** (1) `SEGURANCA_DOS_ALIMENTOS=1` no `regem-api`; para anotar a data do exame, também `SAUDE_E_SEGURANCA=1`; para ler o certificado do curso pela foto,
  `LEITOR_DE_PAPEIS=1`; (2) em Configurações › Cozinha e alimentos, em cada loja, dizer que funções mexem com a comida, quem responde pela cozinha e o endereço do curso; (3) no
  Console › Regras por cidade, o telefone da Vigilância Sanitária de cada cidade com loja: sem ele, a tela diz que não tem; (4) no Console, depois do deploy e com a chave
  ligada, rodar a avaliação do Mister (20 perguntas novas, c305 a c324); (5) para o gerente e o presidente serem chamados no "passei mal", "Gerente no WhatsApp" ligado em
  Delivery › Configurações › Atendimento. A lista da Anvisa tem cerca de 100 MB, é baixada uma vez por dia para todas as lojas e não fica guardada: só os avisos de alimento
  dos últimos 24 meses. Sem APK.

- **Manutenção preventiva, fases M2 a M4: quanto cada aparelho já custou e a conta "Consertar ou trocar?", os orçamentos lado a lado, "Queimou com a luz" e as
  conversas com o Mister (29/12; mig 641, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge, sem chave para ligar.** **A 641 entra na
  nuvem ANTES do merge.** No servidor da loja nada disto existe: a agenda e os aparelhos seguem como estão, e Configurações › Manutenção diz que estes ajustes ficam
  na nuvem. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as oito tabelas novas (V21): vai junto no próximo `.exe`, sem
  pressa, porque a loja não cria tabela `@cloud-only`.
  **Em Tarefas › Manutenção › Aparelhos, cada aparelho guarda o que já quebrou:** o dia, a peça e quanto custou. Com o preço de um novo, que a pessoa informa, a ficha
  mostra a conta "Consertar ou trocar?": os consertos de 2 anos e o orçamento de agora contra o preço de um novo. Ela aparece a partir de 50% (dá para mudar por loja),
  e a decisão é da pessoa: o Regem não manda trocar. **Na Agenda e na ficha do aparelho, "Pedir orçamento"** escreve para até três empresas de cada vez, pelo WhatsApp
  ou pelo e-mail, com "enviar" e o número, e as respostas ficam lado a lado, com o preço, o dia e o que inclui. Contato novo ou mais de uma empresa pede também o PIN de
  aprovação.
  **A parte nova "Queimou com a luz"** junta as provas, escreve o pedido à distribuidora e conta os prazos da Resolução ANEEL 1.000/2021 (a vistoria, a resposta, o
  pagamento, a Ouvidoria), sempre com o artigo. Quem pede, leva o protocolo e conserta é a pessoa.
  **O gerente vê a loja dele e não vê os preços**, a não ser com "O gerente vê quanto custou" ligado na loja e "Ver valores em R$" no perfil dele.
  **Três avisos novos do Mister, ligados de fábrica** (Mister › Avisos e relatórios, em "Na loja"): "Queda de luz e prazo da distribuidora", "Orçamento da manutenção" e
  "Consertar ou trocar um aparelho" (este, só ao presidente). São avisos comuns: dá para desligar, e eles respeitam o horário de ficar quieto.
  **Pela conversa**, o Mister responde o que está na hora de fazer, como está cada aparelho, a conta e o caso da luz. Com um toque, ele anota o que foi feito, encurta o
  prazo que não está dando, abre o pedido de conserto, guarda as fotos do caso, anota o protocolo e a vistoria e cadastra o aparelho pela foto da etiqueta. O pedido de
  orçamento só sai com "enviar" e o número. Ele não contrata, não paga, não escolhe empresa, não abre protocolo, não desliga aparelho e não diz que algo está seguro.
  O texto e as ferramentas do Mister cresceram cerca de 4% em toda empresa que o usa.
  **Para começar:** (1) em Configurações › Manutenção, em cada loja com servidor, ligar "Perguntar se algum aparelho parou" (nasce desligado; a queda é vista pelo sinal do
  servidor da loja) e conferir quem manda o pedido de orçamento; (2) na ficha dos aparelhos que mais quebram, anotar os consertos e o preço de um novo; (3) para mandar o
  pedido pelo Regem, `COMPRAS_PRONTAS=1` no serviço `regem-api` (a chave das Compras), o contato em Cadastros › Fornecedores e o PIN de aprovação: sem isso, sai o texto
  para copiar; (4) no Console, depois do deploy, rodar a avaliação do Mister (23 perguntas novas, c325 a c347). Sem variável nova no serviço, sem `.zip` e sem APK.

- **"Pagamento online" no turno, e o frete grátis da loja fora do faturamento (pedido do dono, 29/12; sem migration; ERR-2087) —
  depois do `.exe` 1.30.24.** **Da nuvem, vale com o deploy do merge:** (1) em Relatórios › Turnos, "Pago fora do caixa" vira
  "Pagamento online" (iFood, 99, Anota AI e Pix do cardápio), com "Pago no totem" e "Pix transferido" à parte; o "Recebido neste caixa"
  passa a ser só o que entrou nele, sem o cupom que o aplicativo paga. (2) O cupom de frete grátis bancado pela loja no Anota AI e no
  iFood contava como venda em todos os relatórios, no Painel, na Visão C&O, no Mister e na venda mandada aos parceiros: os números
  de meses passados caem um pouco. Na loja, vai no `.zip`; não pede `.exe` nem APK.
- **Seis pontos da loja (pedido do dono, 29/12; sem migration) — depois do `.exe` 1.30.24. PEDE `.zip` E `.exe`: na loja com servidor, quase tudo aqui só muda com a
  versão nova.** **No servidor da loja:** (1) KDS: no pedido do cardápio do Regem, as escolhas e os adicionais saem em vermelho, numa linha própria, e não mais entre
  parênteses no nome (vale para o cartão que nascer depois da atualização); (2) Balcão › Retirada: "Cobrar e entregar" com as opções do balcão — as formas em botões, o
  dinheiro com o troco e "Dividir conta"; (3) Painel do Delivery: "Trocar entregador" (ou "Informar quem levou") no pedido que já saiu, também no pago.
  **Da nuvem, vale com o deploy do merge:** Relatórios › Turnos, para o presidente: o faturamento do turno e as vendas uma a uma, que não saem na impressão do fechamento.
  O faturamento usa as vendas que a loja já manda à nuvem: não espera a versão nova.

- **O link que a loja ensina ao atendente, e os pontos de outro aplicativo (29/12; sem migration; instruções do atendente .f103, .d12 e .fb8) —
  depois do `.exe` 1.30.24.** **Da nuvem, vale com o deploy do merge:** (1) o link escrito numa resposta ensinada sai como a loja escreveu (antes era trocado pelo do
  cardápio), só aquele endereço; (2) os pontos de outro aplicativo são tratados como outra conta, nunca somados aos do Regem; (3) o cliente que pergunta do código de
  entrega do resumo ouve que é para o entregador; (4) a avaliação passa a ler a fala com o botão de localização. Nada para o servidor da loja.
- **O prêmio que o cliente já ganhou, e a resposta que não aparecia no teste do atendente (29/12; sem migration; instruções do atendente .f102) —
  depois do `.exe` 1.30.24.** **Da nuvem, vale com o deploy do merge:** (1) quem completou os pontos da fidelidade e tem o prêmio pronto ouve do prêmio, e não "0 de
  10" (os pontos recomeçam quando o prêmio sai); (2) Atendimento › Testar o atendente: a tela segue lendo depois do aviso de ferramenta e mostra a resposta; (3) a correção de
  lançamento do estoque (corrigir, desfazer o recebimento, corrigir a contagem) é refeita sozinha quando o banco a derruba num impasse. **No servidor da loja (pede `.zip`):** só o (3).
- **O cliente cancela sozinho só até 20 minutos em produção, e o atendente depois da noite de 27/12 (29/12; sem migration; instruções do atendente
  .f101) — depois do `.exe` 1.30.24.** **Da nuvem, vale com o deploy do merge:** (1) regra do dono: o cliente cancela pelo atendente com o pedido em análise ou em
  produção há até 20 minutos; passou disso, a cozinha segura o pedido e o caso vai para a equipe (Atendimento), que cancela ou segue; (2) a mudança pedida segundos
  depois do pedido espera ele entrar (até 40 segundos) e a conferência sai na mesma conversa, no lugar de "mande de novo daqui a pouquinho"; (3) o atendente vê as mudanças
  que o cliente já fez, com o desfecho, e não volta atrás quando o total já conta com elas; (4) o nome de uma ladeira ou de um morro não é recusado antes de ele perguntar em
  que bairro fica; (5) "Pix 20 e o resto em dinheiro" na montagem recebe o caminho inteiro; (6) a frase em inglês que escapa não sai.
  **No servidor da loja (pede o `.zip` ou o `.exe`):** o "Avisar pronto" de Balcão › Retirada / Encomendas não manda outro aviso igual nos 2 minutos seguintes ao "Pronto" ou
  ao toque anterior, e a tela diz isso. Até lá, na loja com servidor o botão segue como estava.

- **Compras e fornecedores, fases F4 e F5: o que chegou diferente do pedido, a cobrança e o crédito, a bebida destilada que só entra com a nota, o fornecedor e
  as conversas com o Mister (29/12; mig 635, na nuvem E no servidor da loja) — depois do `.exe` 1.30.24. PEDE `.zip` E `.exe`, os da versão seguinte.**
  **A 635 entra na nuvem ANTES do merge:** o estoque e o recebimento da API nova leem as colunas dela.
  **Vale sem ligar nada, na nuvem com o deploy e no servidor da loja com o `.zip`:** em Estoque › Produtos, o produto que contém álcool ganha a pergunta "É bebida
  destilada?". O nome só propõe; quem responde é a pessoa. O marcado só entra no estoque com a chave da nota (digitada, colada ou lida pela câmera), a foto do lacre,
  a do rótulo, o lote e as duas pessoas que abriram a caixa, por qualquer caminho: o pedido, a nota avulsa, Movimentações, a correção, a contagem, a produção e a foto
  da nota no Mister, que diz o motivo e a tela. Sem a nota, "Devolver" tira só a bebida, e o resto entra. "Desconfiei desta bebida" junta o que já está guardado, monta
  a pasta em PDF e pausa o que leva a bebida. **Quem não marca nenhum produto recebe a mercadoria como hoje.** Vão junto, para todos: a chave de 44 posições de quem tem
  CNPJ com letras, na foto da nota e na câmera de "Notas de compra" (ERR-2076), e os botões do cartão de Estoque › Produtos, que passavam da borda.
  **Com `COMPRAS_PRONTAS=1` no serviço `regem-api` (só na nuvem):** Estoque › Recebimento ganha a parte "Diferenças" (o pedido, a nota e o que chegou, a cobrança, o crédito
  que o fornecedor prometeu e o "Abater na conta", com o PIN), e a conferência do pedido pergunta "Veio com problema?"; Cadastros › Fornecedores mostra a entrega de cada
  um, a licença sanitária e o contato, que passa a mudar só ali, pelo presidente com o PIN; Configurações › Compras ganha "A entrada da mercadoria" e o segundo modelo do
  WhatsApp; e o plástico que a lei do lugar proíbe é dito antes de mandar o pedido. No Mister, as perguntas e as mensagens ao fornecedor ("enviar" e o número, com o PIN
  quando passa do teto) e **cinco avisos novos, ligados de fábrica e comuns** (Mister › Avisos e relatórios, em "Documentos e dinheiro"). Sem a chave, nada disto aparece.
  **No servidor da loja:** o `.zip` leva a migration, a trava e as telas do recebimento; o `.exe`, a lista do `sync-daemon` com a prova da entrada (`destilado_entrada`, nos
  dois sentidos) e as duas tabelas que nunca descem (V21). A trava funciona sem internet. **A trava do destilado no computador da loja só vale depois da próxima versão
  dele:** até lá, a entrada feita na tela do servidor da loja não pede a nota; a feita pela nuvem pede.
  **Para começar:** (1) em Estoque › Produtos, responder os que o filtro "Parece destilado" mostra e, logo depois, contar esses produtos: a primeira contagem diz o que já
  estava na casa, e daí em diante a contagem só sobe até o que saiu; (2) em Cadastros › Fornecedores, conferir a hora em que cada um entrega (sem ela, o atraso não se
  mede) e se ele vende alimento; (3) depois do deploy da tela, em Configurações › Compras, mandar para a Meta o modelo da cobrança (`acerto_de_entrega`): sem ele, na API
  oficial, a cobrança pelo WhatsApp só chega a quem escreveu à loja nas últimas 24 horas, e pelo e-mail sai do mesmo jeito; (4) no Console, rodar a avaliação do Mister
  (vinte perguntas novas, c240 a c259). Sem variável nova no serviço, sem custo fixo e sem APK.

- **A gorjeta do mês e os prazos da equipe no Mister, fases D4 e D5 dos Prazos das pessoas (28/12; mig 636, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM:
  vale com o deploy do merge, desligada pela mesma chave das fases D1 a D3 (`PRAZOS_DAS_PESSOAS=1` no serviço `regem-api`).** **A 636 entra na nuvem ANTES do
  merge.** No servidor da loja nada disto existe; o único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as seis tabelas
  novas (V21): vai junto no próximo `.exe`, sem pressa, porque a loja não cria tabela `@cloud-only`.
  **Com a chave ligada, Pessoas › Prazos e sindicato ganha a parte "Gorjeta".** Em cada loja, o presidente diz como a gorjeta se divide (pelas horas e os pontos de
  cada função, ou por igual) e de onde vem essa regra; sem ela, o Regem só soma. A taxa é a mesma dos relatórios de venda, as horas são as do ponto, e a soma das
  partes é sempre o total, no centavo. Fechar o mês pede o PIN de aprovação e guarda a conta como estava: a venda ou a batida corrigida depois vira aviso, e o que já
  foi dividido não muda. A planilha para a contabilidade se baixa ali ou vai pelo WhatsApp da loja, com o PIN; com o Pacote do contador ligado, a divisão vai dentro
  dele, com uma folha que diz a regra. O gerente vê as horas e os pontos da loja dele e confere; a parte de cada um, só se o presidente ligar em Ajustes. Cada pessoa
  vê só a parte dela, em Meu ponto › Minha gorjeta, depois de fechado o mês.
  **Três avisos novos do Mister, ligados de fábrica** (Mister › Avisos e relatórios, em "Pessoas e ponto"): "Prazos da equipe", "Último dia seguro da rescisão e das
  férias" e "Gorjeta do mês" (este, só ao presidente). São avisos comuns: dá para desligar, e eles respeitam o horário de ficar quieto. **Pela conversa** dá para
  renovar ou encerrar a experiência, combinar as férias, anotar a data de uma licença, guardar o comprovante da rescisão paga, mandar o recado à contabilidade e
  fechar a gorjeta. O que decide contrato, manda dado para fora ou fecha o mês pede o PIN; o resto, um toque. Ele não diz quem deve sair, não diz à gerência quanto
  outra pessoa ganha, não muda salário e não pergunta nem guarda gravidez, doença ou motivo de afastamento.
  **O exame de saída é avisado uma vez só:** pela Saúde e segurança, na empresa em que o lembrete dela está ligado; nas outras, junto da rescisão.
  **Para começar:** (1) com a chave ligada, abrir a parte "Gorjeta" e, em cada loja, "Dizer como dividir" (a contabilidade sabe o que diz a convenção), com os pontos de
  cada função; (2) em Ajustes, conferir quem vê o quê; (3) no Console, depois do deploy, rodar a avaliação do Mister (15 perguntas novas). Sem variável nova no
  serviço, sem `.zip` e sem APK.

- **Dados pessoais e câmeras da loja, fases CD2 a CD4: as câmeras de cada loja, a folha do que ela guarda, o caso do que sumiu ou vazou, e o pedido pela
  conversa (28/12; mig 634, só nuvem; instruções do atendente .f100) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge, sem chave para ligar, e a
  loja não instala nada por causa dela.** **A 634 entra na nuvem ANTES do merge:** o cardápio digital lê três colunas novas de `dados_ajuste`. No servidor da loja
  a tela não existe; o único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as nove tabelas novas (V21): vai junto no próximo
  `.exe`, sem pressa, porque a loja não cria tabela `@cloud-only`.
  **Em Configurações › Dados e câmeras entram três partes.** **Câmeras** (o presidente e o gerente da loja): onde tem câmera, quem vê, por quantos dias o gravador
  guarda, o som, a placa para imprimir e o que falta acertar. O Regem não vê, não recebe e não guarda imagem de câmera, e recusa câmera em banheiro, vestiário,
  provador e dormitório. **Vazou** (os dois): o celular, o tablet ou o computador que sumiu, o WhatsApp clonado e o dado que foi parar com a pessoa errada, com os
  passos na ordem, os prazos e, só para o presidente, a decisão com o advogado, os textos prontos e o registro de 5 anos. **O que a loja guarda** (só o presidente):
  a folha por tipo de dado, também em PDF, com a cópia de segurança e as notas do mês numa linha por loja.
  **Três avisos novos do Mister, ligados de fábrica** (Mister › Avisos e relatórios, em "Documentos e dinheiro"): "Sumiu um aparelho ou vazou um dado", "Conferir
  as câmeras da loja" e "Conferir a folha do que a loja guarda". São avisos comuns: dá para desligar, e eles respeitam o horário de ficar quieto.
  **No WhatsApp da loja, o atendente passa a atender quem fala dos próprios dados:** oferece o caminho do cardápio (Sua conta › Perfil › Excluir conta) e, se a
  pessoa não quiser, anota o pedido em Dados e câmeras. Antes, chamava a equipe na hora. SAIR continua sendo SAIR. **O Mister** responde pelas câmeras, pelos pedidos
  e pelos casos, sem o nome de ninguém, e anota um pedido ou abre um caso com o toque de quem pediu.
  **Para começar:** (1) em cada loja, abrir Câmeras, dizer se tem câmera e imprimir a placa; (2) em Ajustes, pôr o contato do advogado (é o mesmo de Vencimentos ›
  Caixas do governo › Ajustes); (3) conferir a folha uma vez; (4) no Console, depois do deploy, rodar a avaliação do atendente (`.f100`, 96 situações) e a do Mister
  (14 perguntas novas). Sem variável nova no serviço, sem `.zip` e sem APK.

- **As peças da semana: a API, o tempo real, a tela e a conferência do GitHub (28/12; as atualizações do Dependabot #1945 a
  #1948 num PR só, com o `ws`; sem migration) — depois do `.exe` 1.30.24; vale na nuvem com o deploy do merge e, na loja, com o
  próximo `.zip`.** Nada muda para quem usa. O NestJS de 11.2.14 a 11.2.15, o `ws` (o tempo real) de 8.23.2 a 8.23.4, o SDK da IA
  (`@anthropic-ai/sdk`) de 1.22.0 a 1.25.0 (o atendente, o Mister e a avaliação), o lucide-react de 1.94.0 a 1.96.0 (só a tela) e o
  `harden-runner` de 2.24.0 a 2.24.1 (só os workflows). Nenhuma peça nova com script de instalação. Sem `.exe`: o sincronismo não usa
  nenhuma delas.

- **O pedido do Anota AI avisado e conferido, e o balcão depois dos pedidos (28/12; mig 652, NAS DUAS PONTAS; instruções .f98) — depois do `.exe` 1.30.24;
  a nuvem vale com o deploy do merge, com os dois ajustes desligados e o horário do balcão vazio.** O que já funciona sem instalar nada na loja: o aviso de "ficou pronto"
  da retirada do Anota AI, o caso "Endereço fora da área" em Atendimento, a pausa de 10 minutos na cozinha e o que o atendente diz do balcão.
  **O que só chega com o próximo `.zip` ou `.exe`:** os textos próprios da pausa nas telas do servidor da loja. Na 1.30.24 a cozinha já segura o pedido, mas a faixa
  diz "Cliente alterando" com "O cliente quer: Conferir o endereço antes de fazer: parece fora da área de entrega"; depois da atualização diz "Conferir o endereço" e
  "Aguarde a equipe". Também entram a mensagem de quem tenta despachar o pedido e as colunas da mig 652 (a loja recebe as linhas sem elas até lá, sem erro).
  **Para ligar (o presidente ou o gerente):** Delivery › Configurações › Atendimento › "Pedidos do Anota AI" (os dois ajustes; o grupo só aparece com a integração do
  Anota AI ligada) e Delivery › Configurações › Horários › "Balcão (venda na loja)". Rodar a avaliação do atendente no Console depois do deploy (instruções .f98).
- **Quando o fiscal chega, fases QF1 e QF2: o papel que o fiscal deixa, com o último dia e o dia seguro, e "O fiscal está aqui" (28/12; mig 633, só nuvem) —
  depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge, desligada até `FISCALIZACAO=1` no serviço `regem-api`, e a loja não instala nada, nem `.zip`
  nem `.exe`.** No servidor da loja ela não existe: nem as tabelas, nem as rotas, nem a parte nova de Vencimentos. O único arquivo de lá que mudou é a lista
  `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as seis tabelas novas (V21): vai junto no próximo `.exe`, sem pressa, porque a loja não cria tabela `@cloud-only`.
  Com ela ligada: Vencimentos › Fiscalização. O presidente vê cada papel com as duas datas e a conta delas, "O que pede você", "Os próximos dias", "Anotar o
  protocolo", "Chegou a decisão" e o que a loja tem de arrumar, que vira tarefa da loja; o gerente vê só as visitas da loja dele e a parte que é dele. "O
  fiscal está aqui" é para usar com o fiscal ao lado: quem veio, o que fazer, o que não fazer e os papéis para mostrar. O auto de infração que já está em
  Vencimentos aparece lá sem ninguém digitar de novo.
  **Dois avisos novos do Mister, ligados de fábrica e só ao presidente** (Mister › Avisos e relatórios, em "Documentos e dinheiro"): "O fiscal chegou à loja", em até
  um minuto, e "Papel do fiscal que espera o presidente", que pergunta a cada 30 dias se a decisão chegou. Eles só aparecem com a peça ligada. O último dia seguro
  do auto continua no aviso de Vencimentos.
  **O que muda em Vencimentos quando ela é ligada:** o dia seguro do auto passa a ser o da Fiscalização (5 dias antes para o advogado, 3 para a contabilidade),
  também nos que já estão guardados, em até 15 minutos; a folga dele se muda em Fiscalização › Ajustes; e na gaveta dele entra "Abrir em Fiscalização" e sai "Já
  renovei". Desligar depois não devolve a folga de antes.
  **Para começar:** (1) o contato do advogado (Vencimentos › Caixas do governo › Ajustes, da peça das certidões) e o do contador (Financeiro › Impostos e obrigações ›
  Ajustes, da agenda): sem eles, a tela diz "o advogado" e "a contabilidade", e a mensagem pronta abre sem o destinatário; (2) Fiscalização › Ajustes: de quantos dias
  cada um precisa, e se o gerente abre os papéis para mostrar; (3) o WhatsApp do presidente ligado em Mister › Pessoas: sem ele o aviso da chegada não sai, e a tela
  da loja manda ligar para o presidente; (4) mostrar "O fiscal está aqui" ao gerente de cada loja antes do dia em que ele precisar.
  Funciona com o leitor de documentos desligado: a pessoa confere o papel à mão. Sem outra variável, sem APK, sem IA e sem custo fixo (a mensagem do Mister fora das
  24 horas é cobrada pela Meta, como as outras). **Com a peça desligada, nada muda na tela nem nos avisos.**

- **O total decide o fechamento, e a sangria diz para que é o dinheiro (27/12; mig 640, das duas pontas) — depois do `.exe` 1.30.24; PEDE
  `.zip` E `.exe`** (as duas tabelas novas entram no `sync-config` e no `backend/edge/sync-daemon.mjs`, e só descem para a loja). O caixa roda no servidor
  da loja: **até a 1.30.25, nada muda no caixa da loja com servidor.** A nuvem recebe com o deploy do merge (a mig 640 aplicada antes: a conferência dela
  devolve cinco linhas com `ok = true`).
  **Muda para todos, sem ligar nada:** (1) o fechamento mostra primeiro "O caixa bateu", "Sobraram" ou "Faltaram", pela soma de tudo o que foi contado contra a
  abertura, as vendas, os suprimentos e as sangrias, com a conta embaixo; a venda registrada numa forma e paga na outra é dita sem cor de erro; (2) a
  ocorrência e o aviso à gestão saem só pelo total: a diferença de uma forma compensada em outra fica na auditoria; (3) zero em todos os campos, num turno que
  tem o que contar, vira a pergunta "O turno foi contado?"; (4) Relatórios › Turnos, o relatório de vendas, o papel do fechamento e o Mister leem a diferença de
  todas as formas, e não mais só a do dinheiro.
  **A sangria com tipo nasce vazia:** sem nenhum tipo cadastrado, o caixa pede o motivo como sempre. Para começar: Financeiro › Sangrias e gastos › Tipos de
  sangria › "Começar com os 9 sugeridos", ou criar os próprios. Daí em diante a sangria pede "Para quê?", e o que é gasto entra no resultado do mês, no grupo
  dele. ⚠️ **Com tipos cadastrados e a loja ainda na 1.30.24**, a sangria feita lá sobe sem tipo e espera em "Sem tipo": dá para dizer o tipo pela tela, na
  nuvem. O "Pagar entregador" passa a aparecer no resultado do mês como "Entregadores". Sem variável nova, sem APK.
- **Pacote do contador, fases P1 a P3: o mês junto em onze partes, mandado por um link com código, com o recibo de cada pessoa e o que mudou
  depois (27/12; mig 631, só nuvem) — depois do `.exe` 1.30.24; PEDE `.exe` só pela lista do `backend/edge/sync-daemon.mjs` (as 17 tabelas
  novas entram no `SO_NUVEM`); não pede `.zip`.** Vale na nuvem com o deploy do merge (a mig 631 aplicada antes: a conferência dela devolve 80
  linhas, e as 17 de `tabela` com `rls=true`). **Nasce desligado:** sem `PACOTE_DO_CONTADOR=1` no serviço `regem-api`, a aba não aparece, as
  portas respondem que a peça ainda não está disponível, a rotina não monta mês nenhum e o ponto do mês continua indo como hoje.
  **O que muda para todos, sem ligar nada:** Financeiro › Contas a pagar pergunta, ao abrir, se a peça está ligada; a Auditoria sabe o nome de
  onze ações novas; e, nas telas de ajustes, uma palavra comprida na explicação (um e-mail) quebra a linha em vez de passar da caixa.
  **Para ligar (o dono):** a variável `PACOTE_DO_CONTADOR=1` no `regem-api`, que já precisa ter a `SEGREDOS_CHAVE` (a mesma dos certificados:
  sem ela, a peça diz que não tem como guardar o pacote). Cada empresa precisa do PIN de aprovação do presidente e do WhatsApp da loja ligado,
  porque o código da página sai por ele. Daí, Financeiro › Contas a pagar › Pacote do contador: escolher quem recebe no escritório, e a própria
  pessoa confirma o contato com os dois códigos. O envio só abre depois disso. O gerente sem a permissão "Financeiro (DRE)", que é o de fábrica,
  ganha com a peça ligada o item Financeiro › Pacote do contador, com o que falta da loja dele.
  No servidor da loja a peça não existe, e nada muda lá, nem na versão anterior. Sem APK. A instrução e as ferramentas do Mister e do atendente
  não mudaram: entram no mapa do Mister as 29 rotas novas.

- **Saúde e segurança do trabalho, fase SS1: o que cada função pede, o exame, os treinos e o equipamento de proteção de cada pessoa (27/12;
  mig 632, só nuvem) — depois do `.exe` 1.30.24; SÓ DA NUVEM: vale com o deploy do merge, desligada até `SAUDE_E_SEGURANCA=1` no serviço
  `regem-api`, e a loja não instala nada, nem `.zip` nem `.exe`.** No servidor da loja ela não existe: nem as tabelas, nem as rotas, nem o item
  do menu, nem o bloco de Tarefas. O único arquivo de lá que mudou é a lista `SO_NUVEM` do `backend/edge/sync-daemon.mjs`, com as dez tabelas
  novas (V21): vai junto no próximo `.exe`, sem pressa, porque a loja não cria tabela `@cloud-only`.
  Com ela ligada: Pessoas › Saúde e segurança, para o presidente e para o gerente da loja que tem "Gerenciamento de ponto" no perfil,
  com a lista da equipe (Exame antes, Vence logo, Falta algo, Em dia), a gaveta de cada pessoa, o grupo de cada função, "Preencher as datas" e
  "Marcar o exame" — a mensagem à clínica abre no WhatsApp ou no e-mail de quem pede, e quem manda é a pessoa —; Configurações › Saúde e segurança, só do
  presidente; e, em Tarefas e na página do link da pessoa, o que só ela confirma: que leu o texto do extintor, fez o treino ou recebeu o equipamento.
  **Para começar:** (1) dizer o grupo de cada função e, se houver o programa de riscos, de quantos em quantos meses é o exame; (2) "Preencher as
  datas" do último exame de cada um (quem entrou pela Contratação já vem); (3) a clínica de cada loja, em Configurações › Saúde e segurança; (4) por
  último, ligar "Lembrar dos exames, treinos e equipamentos", que nasce desligado. Ao ligar, o que já venceu ou está perto avisa de uma vez, uma
  mensagem por pessoa, até o limite de mensagens do Mister; recebe quem já ligou o WhatsApp em Mister › Pessoas.
  **O pedido de confirmação no celular da pessoa** sai pelo WhatsApp oficial da loja, com o modelo que a convocação já usa (`convocacao_aviso`):
  nenhum modelo novo na Meta. Quem entra no Regem confirma em Tarefas, sem mensagem nenhuma.
  **Vale já no deploy, com a frente desligada:** só as frases gerais da página do link do trabalhador ("Página só sua · link seguro"), que passa a
  servir também a quem não é intermitente. Sem outra variável, sem APK, sem IA e sem custo fixo (a mensagem de modelo da Meta é cobrada por ela).

- **Manutenção preventiva, fase M1: a ficha de cada aparelho, a agenda das limpezas e revisões e o "já foi feito" (27/12; mig 627, das duas
  pontas, sincroniza nos dois sentidos) — depois do `.exe` 1.30.24; PEDE `.zip` E `.exe`.** Na nuvem vale com o deploy do merge (a mig 627
  aplicada antes: a conferência dela devolve seis linhas com `ok = true`). A agenda nasce vazia e o lembrete nasce desligado em toda loja:
  **quem não usar não vê diferença**, fora o nome do menu, que passa de "Pedidos de manutenção" a "Manutenção" (Tarefas), com três partes —
  Pedidos (a tela de sempre), Agenda e Aparelhos —, e o item novo Configurações › Manutenção, só do presidente.
  **O que muda para todos, sem ligar nada:** no pedido de manutenção, delegar, mudar a situação, decidir os 15 dias e excluir passam a valer
  só na loja em uso; os 15 dias contam pelo dia da loja; o pedido pode apontar o aparelho, e o aberto pela tela da cozinha já aponta. Em
  Vencimentos, um tipo de papel novo, "Calibração do termômetro", e duas regras por lugar: a calibração todo ano (cidade de São Paulo e Rio
  Grande do Sul) e a limpeza geral do ar-condicionado todo ano (estado do Rio: o papel desse tipo passa a mostrar 12 meses). Em Mister ›
  Avisos e relatórios, a linha "Manutenção na hora ou atrasada", que só avisa das lojas que ligarem o lembrete.
  **No servidor da loja:** o `.zip` leva a migration e as telas (a equipe anota sem internet); o `.exe` leva o `sync-daemon` com as quatro
  tabelas novas no envio (`PUSH_TABLES`). **⚠️ Sem o `.exe`, o que for anotado NO servidor da loja não sobe à nuvem, e o Mister lembraria do que
  já foi feito: só ligar o lembrete de uma loja com servidor depois do `.exe`.** O que já houver na nuvem desce inteiro
  (`TABELAS_DESDE_ZERO`). Loja com o servidor ainda na versão antiga: as telas novas funcionam pela nuvem, e no servidor da loja continua a
  tela de pedidos de sempre. A foto da etiqueta é lida só na nuvem, pelo DMS Graph, na mesma franquia das fotos dos clientes, com teto de 60
  por dia por empresa; sem internet, a foto fica guardada e a pessoa escreve. Sem variável nova no serviço. Sem APK.
  A instrução e as ferramentas do Mister NÃO mudaram (nada pela conversa nesta fase): muda o nome do menu no "como faço" e entram no mapa as
  rotas novas, todas "só na tela".

- **O caixa que bate e o Pix transferido (27/12, ERR-2061; migs 638, das duas pontas, e 639, só nuvem) — depois do `.exe` 1.30.24; PEDE `.zip` e
  `.exe`** (a tabela nova da 639 entra no `SO_NUVEM` do `backend/edge/sync-daemon.mjs`). O caixa, o Painel e a Retirada da loja rodam no servidor dela: **até a
  1.30.25, nada disto muda na loja com servidor.** Muda para todos, sem ajuste: (1) "Finalizar e pagar" e "Cobrar e entregar" abrem com a forma que o cliente
  escolheu no pedido, e não mais em Dinheiro; (2) o fechamento pergunta "Como a maquininha mostrou os valores?" e abre em "Um total só", quando a loja tem mais
  de uma forma que passa por ela; (3) Relatórios › Turnos explica o turno em que o total da maquininha foi digitado em Cartão, sem mudar o que foi gravado;
  (4) a comanda abre sem forma marcada e mostra as formas do cadastro. ⚠️ **O Pix transferido nasce desligado: o presidente só deve criar a forma
  (Financeiro › Formas de pagamento) depois de a loja estar na 1.30.25.** O servidor na versão anterior recebe a forma pela sincronização, mas não conhece a
  regra: o valor entraria na conta do turno. Sem variável nova, sem APK.

- **A instalação com banco novo não reimprime mais os cupons da noite (27/12, ERR-2060; sem migration) — depois do `.exe` 1.30.24; PEDE `.exe`
  e `.zip`.** Ao instalar a 1.30.24 no servidor da loja-piloto, em 27/12 às 06:35, a carga da nuvem trouxe as vendas da noite e 335 cupons
  saíram de novo no papel: a memória do que já foi impresso é só da máquina. Agora o serviço de sincronização anota quando o banco nasceu, antes
  de qualquer dado chegar, e a impressão ignora a venda fechada mais de 20 minutos antes disso. A venda feita na nuvem durante a instalação e a
  mesa paga depois ainda saem. **Banco que já existia não muda nada** (a atualização pelo `.zip` não cria a marca). **Até a 1.30.25:** instalar
  o `.exe` com banco novo menos de 12 horas depois de a loja vender ainda reimprime; ou se espera, ou se desligam as impressoras durante a carga.
  Sem variável nova, sem APK.
- **O combo que aparecia "Esgotado" no totem e "No ar" na Gestão do catálogo (27/12; sem migration) — depois do `.exe` 1.30.24; vale na nuvem com o deploy do
  merge; no servidor da loja, com o `.zip`.** O catálogo do totem diz quais etapas deixam repetir a opção; a Gestão mostra "Aparece esgotado" com o motivo; e o
  cardápio digital esgota o produto com etapa que não dá para completar. ⚠️ No totem, repetir a opção pede o app GoGeM 0.6.15; até lá, o combo que pede mais
  escolhas do que tem opções segue "Esgotado". Sem `.exe` e sem APK do Regem.

- **O que o prato avisa, o prazo da etiqueta e a frase do lacre no pacote da entrega (27/12; mig 628, das duas pontas, só colunas novas em
  tabelas que já sincronizam) — depois do `.exe` 1.30.24; PEDE `.zip`, e não pede `.exe`.** Na nuvem vale com o deploy do merge (a mig 628
  aplicada antes). **Quem não marcou nada não vê diferença nenhuma** no cardápio digital, no de papel, no em imagem, no PDF do WhatsApp, na
  página dos assistentes, na resposta do atendente, nas vias e nas etiquetas: provado contra as saídas de antes. O que muda para todos é a
  tela: em Cadastros › Cardápio, a parte "Alérgenos" vira "Avisos ao cliente"; em Estoque › Produtos, a pergunta "Contém álcool?" e, no insumo
  de todas as lojas aberto de dentro de uma, o que o rótulo diz salvo junto com o estoque mínimo (antes só o mínimo ficava, e a marcação dos
  alérgenos feita ali se perdia); em Estoque › Etiquetas, uma linha quando algum prazo passa do máximo do estado da loja; e, em Configurações ›
  Cozinha e alimentos, o grupo "Cardápio, etiqueta e entrega", com a frase do pacote desligada de fábrica. **A empresa que já marcou algum
  alérgeno** passa a mostrar "Alérgenos: não informado." nos pratos que ninguém marcou, no cardápio digital e no de papel (até aqui, nesses
  pratos, não aparecia nada).
  No servidor da loja, o `.zip` leva a migration, as telas e o bloco do pacote na via. **Loja com servidor ainda na versão anterior:** a venda,
  a via e a etiqueta seguem como hoje; a frase do pacote ligada pela nuvem só sai no papel depois da atualização, porque quem imprime é o
  servidor da loja; e o insumo copiado ("Duplicar") no PC da loja nasce sem a resposta do álcool, isto é, "não informado". A foto do rótulo é
  lida só na nuvem, pelo DMS Graph, na mesma franquia das fotos dos clientes, com teto de 150 por dia por empresa; sem internet, a pessoa marca à
  mão. Sem variável nova no serviço. Sem APK.
  A instrução e as ferramentas do atendente NÃO mudaram; o que muda é o conteúdo do campo dos alérgenos que ele já recebia, e só na empresa que
  responder do álcool ou marcar um prato cru: vale rodar a avaliação do atendente no Console antes de a primeira loja começar a marcar.

- **Prazos das pessoas e sindicato, fases D1 a D3 (27/12; mig 625, só nuvem) — depois do `.exe` 1.30.24; vale na nuvem com o
  deploy do merge, desligada até `PRAZOS_DAS_PESSOAS=1` no serviço `regem-api`; no servidor da loja não existe. ⚠️ Pede `.exe`: as
  oito tabelas novas entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21).** Com ela ligada: o item Pessoas › Prazos e
  sindicato, para o presidente e, se ele deixar, para o gerente da loja; as férias, a experiência, a rescisão, os afastamentos, a
  licença do pai, o piso e o reajuste, cada um com a data da lei e o último dia seguro; os papéis da renovação, do encerramento e do
  aviso de férias em duas vias; o recado à contabilidade pelo WhatsApp de quem manda; a conta de "Antes de desligar", só do
  presidente; os dados que faltam, na tela ou pela planilha; e a convenção do sindicato, conferida campo a campo, com o salário de cada
  função contra o piso. Vale já no deploy, com a frente desligada: na Auditoria, a gerência deixa de ver as linhas que são só do
  presidente (hoje, nenhuma existe), e em Pessoas › Gerenciamento de ponto as datas "De" e "Até" do Espelho cabem inteiras no campo
  (na tela do servidor da loja, só com o `.zip`). Sem APK. Os avisos do Mister e a gorjeta vêm nas fases seguintes.

- **O ajuste que a pessoa muda enquanto outro salva não se perde mais (27/12; ERR-2043) — depois do `.exe` 1.30.24; vale na nuvem com o
  deploy do merge; na tela do servidor da loja, com o próximo `.zip`.** Em 14 telas de ajustes (Atendimento, Contratação, Tempo estimado,
  Conferência fiscal, Certidões e caixas, Leitor de documentos, Mister, Clube, Página de vagas, Loja, Produção & KDS e Contas a pagar), a
  mudança feita antes de o "Salvar alterações" terminar voltava ao que era, sem aviso. Agora ela fica na tela, por salvar. Sem migration, sem
  `.exe` e sem APK.

- **Compras e fornecedores, fases F1 a F3: o pedido pronto por fornecedor, o preço de cada insumo, mandar o pedido pelo Regem e a cotação
  (27/12; mig 623, só nuvem) — depois do `.exe` 1.30.24; vale na nuvem com o deploy do merge, desligada até `COMPRAS_PRONTAS=1` no serviço
  `regem-api`; no servidor da loja não existe, e Estoque › Pedidos lá segue como hoje. ⚠️ Pede `.exe`: as 11 tabelas novas entram no
  `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21).** Com a chave: Estoque › Pedidos com "Prontos para mandar" (a conta de cada quantidade a
  um toque; "enviar" e o número manda; acima do teto do dia, também o PIN de aprovação); a aba Estoque › Preços, com a cotação (só para quem tem
  "Ver valores em R$"); Configurações › Compras (só o presidente); e "Quando entrega" em Cadastros › Fornecedores.
  **Para a conta sair, a loja preenche** os dias de entrega de cada fornecedor (Cadastros › Fornecedores › "Quando entrega"), a embalagem de
  compra e o mínimo de cada insumo (Estoque › Produtos) e a ficha técnica do que vende (é dela que sai o consumo); o preço do mercado usa o
  estado da loja (Configurações › Loja). O consumo começa a valer com o que já está gravado: não precisa esperar. A primeira leitura da Conab
  sai no dia em que a chave é ligada, na primeira hora cheia depois das 5h35.
  **Para o pedido sair pelo Regem:** por e-mail, o contato no cadastro do fornecedor e o `RESEND_API_KEY` com o `MAIL_FROM` que o serviço já usa
  nos outros e-mails; pelo WhatsApp da loja, o "sim" do fornecedor em "Quando entrega" e, na API oficial da Meta, o modelo `pedido_de_compra`,
  que o presidente manda para aprovar em Configurações › Compras › "Modelo do WhatsApp" (depois do deploy da tela: a Meta baixa dela o PDF de
  exemplo). O teto do dia nasce em zero: até o presidente pôr um valor, todo pedido pede o PIN de aprovação.
  Sem APK, sem chave nova além da variável, sem custo fixo (a mensagem de modelo da Meta é cobrada por ela, e "Ler a resposta" da cotação usa a
  chave de IA da empresa, só no toque).

- **O cursor depois de salvar, na Rota da cozinha e na parte "Para você" do Mister (27/12; ERR-1993) — depois do `.exe` 1.30.24; vale na nuvem com o deploy do merge,
  com ou sem a chave; a Rota da cozinha, na tela do servidor da loja, com o próximo `.zip`.** O cursor espera a tela mostrar a mudança e fica no
  botão ou no título certo, em vez de se perder. Sem migration, sem `.exe` e sem APK.

- **Dados pessoais da loja, fase CD1: o pedido, o prazo, quem é a pessoa, o apagar e a cópia (27/12; mig 624, só nuvem) — depois do
  `.exe` 1.30.24; vale na nuvem com o deploy do merge. PEDE `.zip` E `.exe`, os da versão seguinte à 1.30.24.** Configurações › Dados e
  câmeras só existe na nuvem; no servidor da loja o item não aparece no menu. **Só com o `.zip`, no servidor da loja:** a trilha dos pedidos
  passa a guardar o fato da mudança ("endereço novo") no lugar do texto, e a da decisão sobre a retirada (mig 629), só o tamanho do motivo;
  o Painel segue mostrando a alteração inteira. **Com o `.exe`:** o `sync-daemon` conhece as seis tabelas novas (`SO_NUVEM`, V21), que nunca
  descem. O que alguém pede para apagar na nuvem desce à loja pelas tabelas de sempre, sem esperar versão nova.
  **Da sua parte:** com o deploy, o cardápio e a página de vagas de toda loja com WhatsApp em Configurações › Loja
  passam a dizer com quem falar para ver, corrigir ou apagar os dados; o caminho (WhatsApp, e-mail ou os dois) se escolhe em Dados e câmeras ›
  Ajustes. Sem variável nova no serviço. Sem APK.
- **O atendente depois da noite de 26 para 27/12 (ERR-2049 a ERR-2057; sem migration) — depois do `.exe` 1.30.24; só na nuvem, com o deploy do merge.** Dividir o
  pagamento com "cartão", o Pix de novo, a mensagem corrigida, o horário por tipo, o motivo do cancelamento, o aviso de pronto, o pedido do Anota AI que ainda está
  entrando e os 15 minutos de silêncio quando ninguém da equipe aparece. Rodar a avaliação do atendente no Console depois do deploy (instruções .f97). A tela do
  servidor da loja leva o texto novo do ajuste com o `.zip`. Sem `.exe` e sem APK.

- **Achados do vigia de código (26/12; ERR-2034 a ERR-2038; sem migration) — depois do `.exe` 1.30.24; PEDE `.zip` E `.exe`.** **No servidor
  da loja:** a função de cada pessoa, o setor de cada função e o "Peça também" deixam de sumir depois de salvar o cadastro na nuvem — a loja adota a
  linha recriada (`edge/pull-chave-de-negocio.mjs`) e relê as três tabelas do zero UMA vez na primeira partida (`reparo_vinculos_de_funcao_v1`, poucas
  linhas), o que devolve os vínculos que ela já tinha pulado. **Na nuvem, com o deploy:** salvar o cadastro não recria mais o vínculo que não mudou (já
  basta para não perder outros, mesmo com a loja na versão antiga); o atendente avisa o que mudou na troca pelo trio (rodar a avaliação do atendente no
  Console depois do deploy); a entrega cancelada logo depois de sair volta a avisar o cliente; o código de entrega do iFood sai da telemetria. Sem APK.

- **O dia especial com uma hora para o delivery e outra para a retirada (26/12; ERR-2033; sem migration) — depois do `.exe` 1.30.24; vale na nuvem com o deploy do
  merge; a tela do servidor da loja leva com o `.zip`.** O dia salvo pela nuvem desce para a loja como duas linhas que a 1.30.23 já
  entende (uma da entrega, uma da retirada): o cardápio, a escala e a cozinha dela seguem certos. Até o `.zip`, a tela aberta pelo
  servidor da loja mostra esse dia em duas linhas e a caixa dela só aceita uma hora. Sem `.exe` e sem APK.

- **A resposta do atendente que saía cortada quando o link virava botão, e a bolinha das conversas (26/12; ERR-2041; sem migration) — depois do
  `.exe` 1.30.24; o atendente só na nuvem, com o deploy do merge; a tela do servidor da loja leva a bolinha com o `.zip`.** "Quer pedir pelo cardápio
  online? É só" volta a sair inteira ("É só pelo botão abaixo."). Na lista de Delivery › WhatsApp, o nome só de emoji mostra o emoji, e
  não "�", e o nome que não se vê mostra o telefone. Sem `.exe` e sem APK.

- **Certidões, caixas do governo e o Diário da Justiça, fases G1 a G3 (26/12; mig 621, só nuvem) — depois do `.exe` 1.30.23; vale na
  nuvem com o deploy do merge, desligada até `CERTIDOES_E_CAIXAS=1` no serviço `regem-api`; no servidor da loja não existe. ⚠️ Pede
  `.exe`: as tabelas novas entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21).** Antes de ligar: a avaliação do Mister no
  Console (quinze perguntas novas). **Sem a chave, nada muda** em Vencimentos nem no Mister. O `.zip` não acrescenta nada no servidor da
  loja. Sem APK.

- **As listas que passavam 1 a 3 px do cartão viram cartões, em vez de rolar para o lado (26/12; ERR-2031) — depois do `.exe` 1.30.23.**
  Só a tela mudou: na nuvem vale com o deploy, e a tela do servidor da loja, com o `.zip`. Sem migration, sem `.exe` e sem APK.

- **Agenda de impostos e obrigações, fases O1 a O3 (26/12; mig 620, só nuvem) — depois do `.exe` 1.30.23; vale na nuvem com o
  deploy do merge, desligada até `AGENDA_OBRIGACOES=1` no serviço `regem-api` (com `CONTAS_CONFERIDAS=1` ligada ANTES dela); no
  servidor da loja não existe. ⚠️ Pede `.exe`: as seis tabelas novas entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs`
  (V21).** Com ela ligada: a aba Financeiro › Impostos e obrigações, com a guia lida da foto ou do PDF e lançada com o PIN de
  aprovação, os números por dentro × por fora na janela do IBS e da CBS, o caixa dia a dia e o 13º ("Me lembrar todo dia 5"); a
  mesma guia e as perguntas pela conversa com o Mister; os oito avisos dele ao presidente, com o do último dia seguro obrigatório;
  "Mandar ao contador", pelo WhatsApp da loja; e "Avisar o presidente", para o gerente. O telefone e o e-mail do contador passam a
  mudar só nos ajustes da agenda, com o PIN. Vale já no deploy, com a agenda desligada: o calendário da loja (Delivery › Clientes ›
  Calendário de eventos) passa a contar o feriado da cidade no dia do salário e traz as parcelas do 13º no último dia com banco (a
  2ª parcela de 2026 em 18/12, e não no domingo, 20/12; ERR-1982). Não pede `.zip`: no servidor da loja nada muda. Sem APK.
  Antes de ligar: a avaliação do Mister no Console (12 casos novos).

- **A retirada que ninguém busca: o contador, o lembrete, o caso e o bloqueio de quem não vem (26/12; mig 629, das duas pontas) — depois do
  `.exe` 1.30.23; PEDE `.zip` E `.exe`.** Pedido do dono de 26/12. **Na nuvem, com o deploy (a mig 629 aplicada antes):** o lembrete ao
  cliente no primeiro prazo, o caso em Atendimento no segundo, o bloqueio no cardápio online e no atendente do WhatsApp, Delivery ›
  Clientes › Retiradas não buscadas e os 8 ajustes. **O lembrete, o caso e o bloqueio nascem desligados** (Delivery › Configurações ›
  Atendimento › "Retirada · pedido que ninguém busca"). **Só com o `.zip`, no servidor da loja, onde o balcão trabalha:** o contador no
  cartão de Balcão › Retirada / Encomendas (amarelo aos 10 minutos, vermelho aos 20), "Esperar mais 10 min" (pede à nuvem) e o motivo "O
  cliente não veio buscar" no cancelamento — o único que conta. **⚠️ Enquanto a loja cancelar pelo servidor na versão antiga, nenhum
  cancelamento conta para a classificação do cliente.** **O `.exe`** leva o `sync-daemon` com `retirada_nao_buscada` e
  `retirada_cliente` no envio (`PUSH_TABLES`) e `retirada_espera` na descida: sem ele, o que for marcado no servidor da loja não sobe.
  App de atendimento: o tipo "Retirada não buscada" e as respostas prontas vão no próximo APK (sem ele, o caso aparece com o nome
  genérico).
  **Decisão do dono de 26/12 (mig 630, das duas pontas):** o cliente bloqueado não retira, nem pagando antes no Pix; o ajuste nasce
  desligado. Na nuvem vale com o deploy; no servidor da loja a migration vai junto no `.zip` e no `.exe`.
- **O pedido de cancelamento da venda e as vias depois da noite de Natal (26/12; mig 626, das duas pontas; ERR-2018 a ERR-2026) — depois
  do `.exe` 1.30.23; quase tudo só vale na loja com o `.zip`; pede também o próximo `.exe`.** Dez pedidos do dono de 26/12. **Só com o `.zip`, no servidor da loja,
  onde o caixa e as impressoras trabalham:** a Execução pede o cancelamento em Cupons ou no Balcão, e quem libera responde (a migration 626
  vai junto); a bebida e a batata do combo uma vez só na via do entregador; "Pago no app" no iFood pago online; o localizador do iFood; a
  taxa de entrega com o desconto logo em seguida; "Pago em…" e "Pagamento recebido caixa" na retirada; a via do totem em dinheiro no PDV
  que recebeu; a sangria do delivery no delivery; o login no lugar do nome completo; e a via de produção da retirada quando o "Pronto"
  vem do Painel. **Na nuvem, com o deploy:** as mesmas telas para quem trabalha por ela. **Da sua parte, na loja:** ligar "Cupons" no
  perfil Execução (Acessos). A linha "Caixa do delivery" pode ficar no ATENDIMENTO 1: com esta versão a sangria não segue mais essa
  linha. Tocou `edge/sync-daemon.mjs` (a venda cancelada não volta a "fechada" pela cópia do outro lado): o `.zip` já o leva, e o
  próximo `.exe` também. Sem APK.
- **O pedido que o prêmio da fidelidade cobriu sai sem custo e sem forma de pagamento, e o desconto leva o nome do plano (25/12; sem
  migration; ERR-1998 a ERR-2002) — depois do `.exe` 1.30.23; na nuvem com o deploy do merge.** Pedido do dono. **Na nuvem, na hora:** o
  cardápio e o atendente ("Desconto plano fidelidade", "Nada a pagar", e a pergunta "como você quer pagar?" quando o cliente põe algo à
  parte num pedido de graça) e a retirada que a Anota AI diz finalizada. **Só com o `.zip`,
  no servidor da loja, onde o balcão trabalha:** a Retirada que entrega o pedido de R$ 0,00 com um toque, sem forma e sem caixa aberto
  (até lá ela segue "cobrando" R$ 0,00); o "Sem custo" no Painel, no "Quem leva?", no KDS e no relatório; a entrega de graça que finaliza
  sozinha em 30 minutos e sai do saldo do caixa; o pedido de graça reaberto, que volta a aceitar (e a cobrar) um item; o nome do desconto
  e "NADA A COBRAR" na via; o "Finalizar" de vários que diz quantos finalizou e o motivo de cada um que ficou; e a faixa "Caixa de
  entregas fechado" do Painel, que num celular estreito espremia o texto (ERR-2004). A forma de pagamento certa na nota fiscal vale nos
  dois lados. Sem `.exe` e sem APK.
- **A noite de Natal do atendente e o robô do outro lado (26/12; ERR-2009 a ERR-2017; sem migration) — só na nuvem, com o deploy do
  merge.** O robô de outra empresa não abre mais caso para a equipe; o pedido que começou antes do fechamento termina também com o
  agendado ligado; o horário do feriado dentro da semana; a retirada pronta com a loja fechada; o que a equipe respondeu; o bairro
  atendido só em parte; o link inventado; o comprovante do Pix de uma mudança; e a conta do resumo do Anota Aí. Nada a empacotar.
- **A reação de tchau do atendente chega ao cliente (25/12; ERR-2005; sem migration) — só na nuvem, com o deploy do merge.** O 👋 não
  estava na lista das reações: a linha saía e o cliente que se despediu não recebia nada. Nada a empacotar.
- **As medidas da cozinha: a temperatura com hora marcada, o pedido no KDS e a planilha do mês (25/12; mig 622, das duas pontas,
  sincroniza nos dois sentidos) — depois do `.exe` 1.30.23; PEDE `.zip` E `.exe`.** Nasce desligada em toda loja (Configurações ›
  Cozinha e alimentos): desligada, nada muda. Na nuvem vale com o deploy do merge (a mig 622 aplicada antes). No servidor da loja: o
  `.zip` leva a parte "Cozinha" de Checklist & registros, o bloco em Tarefas, o pedido no KDS com o teclado de números e a migration;
  o `.exe` leva o `sync-daemon` com as oito tabelas no envio (`PUSH_TABLES`). **⚠️ Sem o `.exe`, a medida anotada NO servidor da loja
  não sobe à nuvem, e a planilha vista de fora mostra em branco o que foi medido lá: só ligar a rotina de uma loja com servidor depois
  do `.exe`.** O que já houver na nuvem desce inteiro (`TABELAS_DESDE_ZERO`). Loja com o servidor ainda na versão antiga e a rotina
  ligada pela nuvem: a tela e a planilha funcionam pela nuvem, e o pedido no KDS só começa com a atualização (com o servidor ligado,
  quem pede é ele). A foto do visor é lida só na nuvem, pelo DMS Graph, na mesma franquia das fotos dos clientes; sem internet, a foto
  fica guardada e a pessoa digita. Sem variável nova no serviço. Sem APK.
  O procedimento de recebimento que o assistente por ramo sugere também muda, nos dois lados: os −12 °C ou menos do congelado passam a
  ser só os da chegada, e entra o passo "Guardar logo o que é do frio: na loja, o congelado fica a -18 °C ou menos."
- **As listas no celular: os botões do cartão descem de linha (25/12; ERR-1986) — depois do `.exe` 1.30.23; vale na nuvem com o
  deploy do merge.** Com três ações ou mais, ou um rótulo comprido, o texto de um botão ficava por cima do outro em tela estreita
  (Estoque › Pedidos e as outras listas em cartões). Só tela. **O `.zip` acrescenta, no servidor da loja:** o mesmo. Sem migration, sem
  `.exe` e sem APK.

- **Conciliação de vendas, taxas e banco, fases CN1, CN2 e CN5 (25/12; mig 619, só nuvem; ERR-1973 e ERR-1994) — depois do `.exe`
  1.30.23; vale na nuvem com o deploy do merge, desligada até `CONCILIACAO=1` no serviço `regem-api`; no servidor da loja não existe.
  ⚠️ Pede `.exe`: as onze tabelas novas entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21).** Financeiro › Banco e repasses,
  Formas de pagamento e o Mister só mudam com a chave; antes de ligar, a avaliação do Mister no Console. **Já vale com o deploy, sem a
  chave:** o arquivo baixado (o recibo, o documento do entregador, a planilha do fiscal) chega com o nome que o servidor deu. **O `.zip`
  acrescenta, no servidor da loja:** o mesmo nome do arquivo. Sem APK.

- **A marcação que a gestão lança segue a régua do ajuste do ponto (25/12; ERR-1987) — depois do `.exe` 1.30.23; vale na nuvem com
  o deploy do merge.** Em "Incluir marcação" (Pessoas › Gerenciamento de ponto), a pessoa é a da loja em uso ou quem trabalhou nela
  naquele dia, e a loja informada é da empresa; quem bate o ponto por outra pessoa segue podendo ser de outra filial. Sem migration.
  **O `.zip` acrescenta, no servidor da loja:** a mesma conferência. Sem `.exe` e sem APK.
- **O leitor de documentos, fases LD1 a LD4 (25/12; mig 617, só nuvem; ERR-1947, ERR-1948, ERR-1953 e ERR-1963) — depois do `.exe`
  1.30.23; vale na nuvem com o deploy do merge, desligado até `LEITOR_DE_PAPEIS=1` no serviço `regem-api`. ⚠️ Pede `.exe`: as seis
  tabelas novas entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21).** O papel lido em campos com a página, as datas dele em
  Vencimentos, a caixa do presidente, os avisos e as conversas do Mister só existem na nuvem e só com a chave; o dono liga depois do
  teste com 5 papéis de cada tipo (LD-12). **Já valem com o deploy, sem a chave:** "Anotar um afastamento" em Pessoas (quem, o primeiro
  dia e quantos dias; sem o papel e sem o motivo) e o ajuste do ponto sem a foto do atestado, com a pessoa conferida na empresa e na
  loja. **O `.zip` acrescenta, no servidor da loja:** o mesmo ajuste do ponto. O afastamento se anota na nuvem (a tela de lá diz isso), e
  o abono dele desce pelo sync de sempre. Sem APK.
- **O prêmio da fidelidade dito e cobrado como o plano dá (25/12; sem migration; ERR-1977 a ERR-1979) — depois do `.exe` 1.30.23; vale
  na nuvem com o deploy do merge.** O plano de 100% em produtos passa a ser "1 trio à sua escolha, por nossa conta" no cardápio e no
  atendente, com a lista para escolher, e a conta tira UM: o mais caro dos marcados, com os adicionais pagos cobrados (antes zerava
  todos). O fechamento diz o ponto que o pedido soma, 1 por pedido, e o pedido que o prêmio cobriu inteiro entra sem pedir Pix. O
  cardápio, o atendente e a pontuação são sempre da nuvem. Só `backend/` e `frontend/`. **O `.zip` acrescenta**, em Delivery ›
  Configurações › Plano de fidelidade do servidor da loja, o prêmio em palavras e a recusa do plano sem valor, acima de 100% ou sem
  produto. Sem `.exe`, sem APK. Junto, duas correções do atendente, só da nuvem: o link certo para quem pergunta pelo pedido (ERR-1984) e
  a hora da entrega no agendado do iFood (ERR-1985).

- **O dia especial na loja com um horário para o delivery e outro para a retirada (25/12; sem migration; ERR-1980 e ERR-1981) —
  depois do `.exe` 1.30.23; vale na nuvem com o deploy do merge.** Delivery › Configurações › Horários mostra o normal dos dois, avisa o
  que o "outro horário" tira de cada um e marca na lista o dia já salvo que "encurta a retirada". No cardápio e no atendente, que são
  sempre da nuvem, o dia especial só da entrega deixa de sair como "Fechado hoje". Só `backend/` e `frontend/`. **O `.zip`
  acrescenta** a mesma tela no servidor da loja; até lá, a dele diz só o normal do delivery. Sem `.exe`, sem APK.

- **O app do entregador sem as opções trabalhistas, e o km das saídas só com a Contratação ligada (25/12; sem migration; ERR-1976) —
  depois do `.exe` 1.30.23; o km vale na nuvem com o deploy do merge. NÃO pede `.zip` nem `.exe`.** Decisão do dono: o recurso
  ainda não foi liberado para uso. A tela do MEI prestador fica fora do app gerado (`app-entregador/lib/recursos.dart`), no
  Android e no iPhone. **O `.aab` 0.1.0+23 que está na Play é de 12/12, antes dessa tela: já não a tem e pode seguir.** O próximo
  `.aab` (0.1.0+24) passa pelo `ci/sem-opcoes-trabalhistas.sh` antes de ir à Play. A rotina do km e a tela Delivery › Entregadores só
  existem na nuvem.

- **O pedido do cardápio digital com um número só, o do Regem (25/12; sem migration) — depois do `.exe` 1.30.23; vale na nuvem com o
  deploy do merge.** O número que o cliente recebe na página do pedido e no WhatsApp passa a ser o do papel, do KDS e do Painel (antes o
  cardápio dava outro: "252" para o pedido 46). No Painel do Delivery, a coluna "Cód. ext." e a prévia mostram só o código do pedido que
  veio de outra plataforma. Só `backend/` e `frontend/`. **O `.zip` acrescenta, no servidor da loja:** a via, o cartão do KDS e o Painel
  dele sem o número repetido ao lado do canal ("Regem 46" junto de "PEDIDO #46" vira "Regem"). Até lá a repetição sai no papel sem
  atrapalhar: é o mesmo número. Sem `.exe`, sem APK.

- **O nome do arquivo enviado com acento chega certo (25/12; sem migration; ERR-1973) — depois do `.exe` 1.30.23; vale na nuvem com
  o deploy do merge.** "contrato de adesão.pdf" ficava gravado com as letras trocadas em todo envio de arquivo (Vencimentos, convenção
  coletiva, contrato assinado, comprovantes, planilhas de clientes e do estoque, fotos). Só `backend/`. A loja com servidor próprio
  recebe com o próximo `.zip` ou `.exe`.

- **A pausa do iFood passa a ser conferida lá, e o que não bate aparece na tela; o aviso do pedido que entra num dia fechado; e a
  recusa desse pedido, desligada (25/12; sem migration) — depois do `.exe` 1.30.23; vale na nuvem com o deploy do merge. Pede o Orzuni
  com a porta 1.4.0, no ar desde 25/12.** Quem leva a pausa ao iFood e à 99, confere, avisa e recusa é sempre a nuvem: nada disso espera
  o `.zip`. **O `.zip` acrescenta, no servidor da loja:** a faixa da pausa no Painel do Delivery e o cartão do canal no "Pausar pedidos"
  com o que não bateu ("a pausa ficou no iFood com outro horário", "a loja continua aberta lá", "reaberto pela equipe"), e a conta do
  "⏸ Pausados" e a faixa do KDS sem o canal que reabriu no aplicativo. Até lá, com a pausa valendo, a loja segue lendo "Pausado no iFood
  pelo Regem", e o problema chega pelo aviso na tela e pelo Mister; a pausa que o canal não confirma já aparece com o texto novo. **Um
  cuidado até o `.zip`:** quando a pausa acaba, a faixa "Pedindo a reabertura ao iFood…" pode trazer, por cerca de um minuto, o texto do
  problema da pausa ("Feche a loja no Gestor de Pedidos"): não é para fechar, a loja está reabrindo (ERR-1939). Sem `.exe`, sem APK.

- **Contas a pagar com a conferência de quem recebe, fases C1 a C3 (25/12; mig 613, só nuvem) — depois do `.exe` 1.30.23; vale na
  nuvem com o deploy do merge, desligada até `CONTAS_CONFERIDAS=1` no serviço `regem-api`; no servidor da loja não existe (a conta
  que nasce lá é conferida quando sobe). ⚠️ Pede `.exe`: as tabelas novas entram no `SO_NUVEM` do
  `backend/edge/sync-daemon.mjs` (V21).** Sem APK.

- **Desligamento: o acesso vai até o último dia de trabalho e termina sozinho (25/12; sem migration) — depois do `.exe` 1.30.23.**
  No aviso trabalhado e na saída com data por vir, a pessoa segue entrando e batendo o ponto até o último dia; ao meio-dia
  seguinte a rotina encerra o acesso (no servidor da loja e na nuvem). A justa causa e a saída de hoje encerram no registro. O
  registro segue a régua de pessoas dos Cadastros, ajusta a escala uma vez só e recusa a data ou o aviso que não servem. Na tela, o
  aviso começa no dia seguinte ao da conversa. Pede `.zip` (a rotina também roda na loja); sem APK.
- **Fiscal do restaurante, fases FR1 a FR4 (25/12; mig 614, só nuvem) — depois do `.exe` 1.30.23; vale na nuvem com o deploy do
  merge, desligada até `FISCAL_CONFERENCIA=1` no serviço `regem-api`; no servidor da loja não existe. ⚠️ Pede `.exe`: as tabelas
  novas entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21). ⚠️ E pede `.zip`: a emissão passa a recusar o NCM
  incompleto antes de gastar número (ERR-1925), e quem emite na loja é o servidor dela.** Depois do deploy, enviar de novo o ZIP do
  IBPT no Console (enche a descrição da tabela do NCM) e rodar a avaliação do Mister no Console (8 casos novos). Sem APK.

- **O recado do cliente à cozinha pelo chat do iFood e da 99, e o pedido de mudança feito pelo app do iFood (25/12; sem migration) —
  depois do `.exe` 1.30.23; vale na nuvem com o deploy do merge, sem nada a instalar.** "Sem cebola", dito no chat, vai ao cartão da
  cozinha, a uma via "PEDIDO ALTERADO" e ao Painel; o pedido de mudança que o cliente faz pela tela do pedido no app do iFood vira caso
  com o relógio dos 5 minutos (ERR-1961). Quem pega qualquer "Mudança no pedido" do iFood ou da 99 fica com a conversa, também o que a
  integração abre sozinha (ERR-1974). O servidor 1.30.23 já mostra o aviso no KDS e já imprime a via que a nuvem manda. **O
  `.zip` acrescenta:** a via "PEDIDO ALTERADO" que o próprio servidor da loja monta passa a levar as notas do cliente (até lá, elas
  ficam no cartão e na via da nuvem), e a Central aberta pelo servidor da loja mostra a conversa dentro do caso. **App de
  atendimento:** a conversa dentro do caso de mudança entra com o próximo APK; até lá, o caso aparece com o texto e o prazo.

- **O totem confere a venda antes de cobrar, e a senha dele aparece com a letra (25/12; sem migration) — depois do `.exe` 1.30.23.
  ⚠️ Pede `.zip`: o papel da cozinha e as telas do PDV saem do servidor da loja.** Vale na nuvem com o deploy do merge: a
  repetição do pedido do caixa mantém a senha, a venda refeita leva os adicionais à cozinha, a devolução que o Mercado Pago
  recusa diz quem devolve (o GoGeM ainda tenta × devolva por outro meio) e o Regem responde à pergunta que o totem faz antes de
  cobrar (`POST /vendas/externa-pdv/conferir`: item sem cadastro, total diferente, nota que não sairia, item que acabou, servidor
  da loja parado). ⚠️ Quem pergunta é o APK do totem **0.6.13 (44)**, do projeto GoGeM: com o anterior, ele ainda cobra sem
  perguntar. Com o `.zip`: MESA ou VIAGEM na comanda do pedido do totem **pago no caixa**, e "T-12" no lugar de "12" em PDV ›
  Retirada e na gaveta do pedido. Sem `.exe`.

- **A taxa de serviço em linha própria na via do cliente, com "(opcional)" (24/12; sem migration) — depois do `.exe` 1.30.23.
  ⚠️ Pede `.zip`: o papel sai do servidor da loja.** Na nuvem, vale com o deploy do merge. Sem APK.

- **A ponte do chat 0.8.1, o chat que para de enviar e o entregador sem o app aberto (25/12; sem migration) — depois do `.exe` 1.30.23;
  a parte da nuvem vale com o deploy do merge; a ponte nova chega ao PC da loja com o próximo `.exe`. ✅ Na loja-piloto desde 25/12,
  12h04, só com a troca da pasta, e provada na mesma noite no iFood: até as 21h45, os seis envios saíram, em
  segundos (falta provar na 99, fechada naquela noite, e a resposta do atendente a um cliente no chat do iFood).** Desde 09/12, às 19h30, nada
  do que o Regem escreve sai pelo chat do iFood: a tela do pedido no Gestor mudou, e a ponte 0.8.0 não acha mais o resumo (552
  mensagens perdidas até 24/12). Na 99, uma janela aberta na frente do chat cala a noite inteira. A **0.8.1** (`ponte-chat/`) lê a tela de
  antes e a nova, fecha sozinha as janelas da 99 que não pedem escolha e anota no diário a forma da tela que não reconheceu. **O `.zip`
  não leva a ponte**: ela vai no `.exe`, ou trocando só a pasta `C:\regem-edge\ponte\resources\app` no PC da ponte (o mesmo Electron
  45.8.2), com o dono. Na nuvem, sem nada a empacotar: o canal que para de enviar avisa a loja e a DMS (com e-mail à Diretoria), a
  resposta que não saiu vira caso, o caso do chat nasce com a triagem do WhatsApp, e o atendente só diz que avisou o entregador com o
  app dele ligado (ERR-1942 a ERR-1944). A ponte antiga funciona com a nuvem nova.
- **Notas de compra pela SEFAZ, fases N1 a N3 (24/12; mig 612, só nuvem) — depois do `.exe` 1.30.23; vale na nuvem com o deploy do
  merge, desligada até `NOTAS_SEFAZ=1` no serviço `regem-api` e a loja ligada pelo presidente; no servidor da loja não existe (a aba do
  Estoque diz que as notas ficam na nuvem). ⚠️ Pede `.exe`: as seis tabelas novas entram no `SO_NUVEM` do
  `backend/edge/sync-daemon.mjs` (V21).** `NOTAS_SEFAZ_AMBIENTE=2` aponta para a homologação da SEFAZ; sem ela, produção. O módulo
  `notas-compra` fica fora do servidor da loja (`edge-manifest.ts`). Sem APK.

- **A política completa da tela vale na nuvem, e a foto de outro endereço vai ao iFood pela cópia (24/12; sem migration) — depois
  do `.exe` 1.30.23; vale na nuvem com o deploy do merge.** Em `app.dmsregem.com`, o navegador barra o programa, a leitura e a
  moldura de endereço fora da lista do `next.config.mjs` (até aqui a política só relatava). No servidor da loja os cabeçalhos não
  mudam: com o próximo `.zip`, só o botão "Mandar esta foto ao iFood" (Delivery › Gestão do catálogo) passa a ler a foto de fora do
  armazenamento do Regem pela própria imagem e a mandar a cópia enquadrada. O `check:cabecalhos` confere também as leituras e as
  molduras, e os roteiros de tela rodam com a política valendo.

- **O cardápio de papel (24/12; mig 616, só nuvem; `mockups/regem-cardapio-de-papel.html`) — depois do `.exe` 1.30.23; vale na nuvem
  com o deploy do merge.** A folha da mesa, a lista de preços da porta e o texto para a gráfica de braile saem de Cadastros › Cardápio, na
  nuvem. No servidor da loja o botão aparece e aponta o endereço da nuvem (com o `.zip`). A tabela nova (`cardapio_papel`) é
  `@cloud-only` e entra no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21): **pede o `.zip` e o próximo `.exe`**, só por essa linha.

- **O pedido que está na loja é aceito por ela (24/12; mig 618, só nuvem) — depois do `.exe` 1.30.23; só na nuvem, com o deploy do merge:
  o `.zip` não muda nada na loja.** A marca de que o pedido já desceu é gravada e lida só pela nuvem; no servidor da loja o código novo
  sai na primeira linha, e o diálogo "já está com a loja" nunca abre lá (ERR-1921). A mig 618 desfaz as oito vendas que já tinham
  entrado em dobro (R$ 399,00, de 21/10 a 24/12); a loja com servidor recebe o cancelamento e o estorno pelo sync. Sem `.exe`.
- **A senha do delivery é o nº do pedido, a via de produção só em impressora de produção e o setor do produto novo (24/12; sem
  migration) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge; na loja com servidor, quem aceita os pedidos e
  imprime é ele: só com o `.exe` 1.30.23 (ou o próximo `.zip`).** Pedido do dono de 24/12. (1) O pedido de canal vira comanda
  com a senha D igual ao nº do pedido do Regem, em vez de tirar outro número da série D no aceite — no turno de 24/12 saíram
  duas "D-2" (o contador da nuvem e o do servidor da loja) e a "D-147" no pedido nº 151. O nº do app fica só para achar o pedido
  no app de onde veio, e a via, o KDS e a Retirada mostram o número uma vez. (2) A via de produção só sai nas impressoras com
  "Faz produção" — na venda, na ficha do "pronto" do KDS, na via completa do delivery e na reimpressão (recusada com o motivo);
  o KDS não aceita mais uma impressora de cupom; a loja sem nenhuma de produção imprime na que tem. (3) O produto novo nasce no
  setor da maioria dos produtos ativos da categoria dele. Até a 1.30.23 no servidor da loja: a senha continua da série D própria,
  e a via de produção marcada para uma impressora de caixa continua saindo nela.

- **O cashback de quem digita o telefone com "+55" (24/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o deploy
  do merge; no servidor da loja, com o próximo `.zip`.** O cliente que digita "+55 21 9…" no cardápio tinha o cashback gravado numa
  conta à parte, que nem a "Sua conta" nem o atendente liam. Agora vai para a conta do cadastro dele. Na loja com servidor, quem
  credita é o servidor, na hora do aceite: até o `.zip`, o crédito de quem digitar assim continua na conta à parte (ERR-1916). Do
  mesmo PR, só na nuvem e sem nada a empacotar: o resumo do pedido no WhatsApp, o pedido já aceito que o atendente dizia "chegando à
  loja", a mudança que o servidor já tinha feito, a reação do cliente, o motivo do ponto que falta e o ponto do pedido barrado por um
  Pix que não foi pago, e o "Pedir de novo" do cardápio (ERR-1917). No mesmo `.zip` vai o atalho de teclado do balcão, que quebrava — só
  no registro de erros, sem atrapalhar a venda — quando o navegador preenchia um campo sozinho (ERR-1918). Sem `.exe`.
- **A separação por empresa dentro do banco, etapa E3 (24/12; mig 615, só nuvem) — depois do `.exe` 1.30.22; desligada na nuvem
  até a variável `RLS_EMPRESAS` ter uma empresa, e inexistente no servidor da loja (com ou sem a variável): o `.zip` não muda
  nada lá.** A migration é `@cloud-only`; o código das leituras que olham outra empresa passa por `foraDaEmpresa`, que na loja
  roda como antes. A `DATABASE_URL_RLS` das etapas E1 e E2 deixou de existir. Sem `.exe`.

- **O turno de 23/12: a senha do totem com série própria, a via da retirada na entrega e o pedido achado pelo número que o
  cliente traz (24/12; sem migration) — depois do `.exe` 1.30.22; a série T vale na nuvem com o deploy do merge; o resto é
  também do servidor da loja e, na loja com servidor, só vale com o próximo `.zip`.** Pedido do dono de 24/12. (1) A venda do
  totem tira a senha da série **T** (T-01, T-02…), separada da **B** do PDV e da mesa avulsa. Em 23/12 o PDV (pelo servidor da
  loja) e o totem (pela nuvem, que é por onde o GoGeM vende) tiraram a MESMA B-163 com 33 s de diferença, e a mesma B-164 com 5 s
  — cada lado tem o seu contador e o maior número usado só chega ao outro pelo sincronismo. O totem que vende pela nuvem passa à
  série T com o deploy; o que vende pelo servidor da loja (o modo edge do totem), com o `.zip`. A TV de senhas mostra
  "B balcão · D retirada · T totem" (a TV antiga já mostra o T-5, só a legenda fica sem o T até o `.zip`). O recibo do GoGeM mostra
  só o número, sem a letra (mudar isso é no GoGeM). (2) Configurações ›
  Impressoras e cupons › "Onde cada documento sai" › Via da retirada ganha **"Quando sai"**: "Na chegada do pedido" (como hoje,
  o padrão) ou "Na entrega ao cliente" — a via sai na impressora de cupom do PDV que clica "Entregar" ou "Cobrar e entregar" em
  PDV · Balcão › Retirada / Encomendas, com "PAGO NO CAIXA" quando foi cobrada ali; na chegada não sai nada, e a via completa da
  produção da retirada fica para o KDS do balcão que imprime ao avançar (o "pronto" do despacho). As fichas dos setores continuam
  saindo na chegada. **Ligar o "Na entrega ao cliente" só DEPOIS do `.zip`:** o servidor antigo ignora a escolha e segue
  imprimindo na chegada, e o pedido que a nuvem aceitar enquanto o servidor estiver fora do ar poderia ficar sem via. (3) PDV ·
  Balcão › Retirada /
  Encomendas: o cartão destaca o número que o cliente recebeu (o do app ou do cardápio), com a senha do papel e o nº do Regem
  embaixo, e o campo novo "Buscar pedido" acha por qualquer um deles ou pelo nome do cliente; o "Pedido ##252" do aviso de
  cliente esperando vira "Pedido #252". A tela da loja com servidor é servida por ele: muda com o `.zip`. Sem `.exe`.

- **O lado da tela dividida no "Pronto" do KDS, e por onde cada pedido passou na fila do Farol (23/12; sem migration) — depois
  do `.exe` 1.30.22.** Na nuvem, com o deploy do merge, a fila que o Farol lê passa a dizer os KDS da loja (com o canal e para
  onde cada um manda o pedido), em qual KDS cada pedido está e a hora do "Pronto" em cada KDS por onde ele já passou — isso já
  vem da loja como ela está hoje. **O lado (pares ou ímpares) só com o próximo `.zip`:** quem o grava é o servidor da loja, com a
  tela que ele mesmo serve. Até lá, o Farol lê o pedido montado com a tela dividida como se ela estivesse inteira. Nada muda para
  quem usa o KDS. Sem `.exe`.

- **O texto da gorjeta do Simples com a regra de 2027 (23/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o
  deploy do merge; no servidor da loja, com o próximo `.zip`.** A Configuração fiscal › Taxa de serviço e as duas recusas da
  emissão diziam que, no Simples, a taxa de serviço sempre integra a receita da loja. A partir de 01/01/2027, só integra a que
  não é repassada inteira à equipe (Resolução CGSN 190/2026). Muda só o texto: o que a loja pode escolher e a nota que sai
  continuam iguais. Até o `.zip`, o modo local mostra o texto antigo.

- **A senha de quem libera no SUPRIMENTO (e na sangria) do perfil Execução (23/12; sem migration) — depois do `.exe` 1.30.22;
  vale na nuvem com o deploy do merge; no servidor da loja (o modo local), com o próximo `.zip`.** Pedido do dono: "pedidos de
  sangria e suprimentos não tinha onde colocar a senha, feitos pelos perfis de execução". Sem o caixa livre, o suprimento de quem
  não é gestor era recusado ("requer autorização de um gerente") e o diálogo não tinha o campo. Agora o turno diz à tela se cada
  movimento pede a senha, o diálogo mostra "Senha de quem libera (presidente, gerente ou supervisão)" no suprimento também, e o
  servidor aceita a senha nos dois (quem liberou vai à auditoria; o papel do suprimento segue só com valor, horário e quem fez).
  **Até o `.zip`, na loja:** o suprimento do Execução continua recusado no modo local — o gerente (ou o presidente) entra com o
  login dele no PC do caixa e lança. ERR-1901.

- **A noite de 22/12: o "Pedido entregue" em dobro e o que sai horas depois, o pedido de outro canal no atendente, o número
  do pedido e a localização mandada (23/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge; o
  código vai no próximo `.zip` por ser também do servidor.** (1) O "Pedido entregue" sai UMA vez: o `entregue` e o `concluido`
  davam o mesmo aviso e o acerto do entregador marca os dois; agora a passagem `entregue → concluído` não manda de novo, a
  trava vai pela ação do aviso e, antes de mandar, o Regem lê em `pedido_envio` o que já saiu (ERR-1890). Na nuvem as duas
  últimas camadas já resolvem; a primeira, no servidor da loja (o pedido que a loja finaliza), só com o `.zip`; (2) a entrega
  marcada mais de 2 h depois da saída (o acerto no fim do turno) não manda o "Pedido entregue", o "Chegou tudo certo?" nem o
  pedido de nota pelo WhatsApp — a página do pedido mostra "entregue" (ERR-1891); (3) o atendente, sem pedido do cardápio
  online, acha o pedido em andamento de outro canal deste telefone e diz o motivo certo (Anota Aí, lançado na loja: com a
  equipe; iFood, 99: pelo app) (ERR-1892); (4) o atendente chama o pedido pelo código que o cliente recebeu e diz de onde ele
  pediu (ERR-1893); (5) a localização que o cliente mandou vai à taxa de entrega mesmo quando a IA esquece (ERR-1894); (6) o
  "Avisar pronto" do PDV › Retirada com o pedido ainda em produção pede o "pronto para retirar" uma vez só — o avanço já avisava
  (ERR-1898; o botão roda no servidor da loja: vale lá só com o `.zip`); (7) a retirada cancelada mais de 2 h depois do pronto
  (o acerto do fechamento) não manda "Pedido cancelado" pelo WhatsApp de madrugada — a página do pedido mostra (ERR-1899; vale
  na nuvem com o deploy); (8) o aviso automático de atraso sai só com o pedido ainda na loja — 29 dos 30 da noite saíram com
  o pedido já na rua (ERR-1900; rotina só da nuvem: vale com o deploy). Sem `.exe`.

- **O preço no balcão e o preço no cardápio digital (22/12; mig 609, sincroniza) — depois do `.exe` 1.30.22; vale na nuvem com
  o deploy do merge (a mig 609 aplicada antes): o cardápio digital e o atendente, que cobram na nuvem, e as telas em
  app.dmsregem.com. No servidor da loja, com o próximo `.zip` (a migration entra pela atualização): até lá, as telas abertas pelo
  servidor da loja e o que ele calcula (o pedido lançado à mão no PC da loja, o item acrescentado ali) seguem só com o preço do
  balcão, como hoje.** Pedido do dono no primeiro dia do Mister só
  com o Regem: "tem que ter um preço balcão e um preço do delivery/cardápio digital" e "ao duplicar e criar produto não conseguia
  alterar os preços em Cadastros". O produto e a variação ganham o "Preço no cardápio digital" (em branco = o do balcão): vale no
  cardápio digital, no atendente do WhatsApp, na entrega lançada à mão, no item acrescentado a esses pedidos, no "Peça também", no
  PDF do cardápio e no vale de pontos; o balcão, a comanda e a mesa, o QR da mesa, o garçom e o totem seguem no preço do balcão.
  A promoção se mede contra o preço do cardápio. Cadastros › Cardápio edita os dois ao criar, ao editar e na cópia (o "Duplicar" já
  abre a cópia), com a auditoria de → para; a Gestão do catálogo mostra os dois na coluna "Regem". O QR da mesa deixa de mostrar a
  promoção que a comanda não cobrava (ERR-1874). Os preços das variações mudam só com "Ver valores em R$" e ficam na auditoria;
  as variações passam a ser atualizadas no lugar (não mais apagadas e recriadas a cada salvar). **Até a loja receber o `.zip`:**
  a variação que o PC da loja apaga e recria ao salvar um produto chega à nuvem sem o preço do cardápio, e a nuvem o copia da
  variação de mesmo nome (ou código) do mesmo produto; já a CÓPIA feita pelo "Duplicar" no PC da loja nasce com o preço do
  cardápio vazio, ou seja, o do balcão (P-3) — acertar o preço do cardápio dela pela nuvem (Cadastros › Cardápio ou Delivery ›
  Gestão do catálogo). Sem `.exe`.

- **Impressão: o papel do caixa do delivery na impressora escolhida, e a venda feita pela nuvem na USB do PDV que vendeu (22/12;
  sem migration; ERR-1888; #1871) — depois do `.exe` 1.30.22; parte na nuvem com o deploy do merge, parte só com o
  próximo `.zip` (que troca `backend/edge/impressao-fila.mjs` e `edge/comando-imprimir.mjs`; não pede `.exe`).** Pedido do dono:
  "o servidor que tem uma impressora USB não estava imprimindo, as vias estão saindo nas estações" e "via que cancela no PDV
  delivery e de fechamento no PDV delivery saia no PDV atendimento 1". **Na nuvem, com o deploy:** o documento novo "Caixa do
  delivery" em Configurações › Impressoras e cupons › Onde cada documento sai (cancelamento do pedido de ENTREGA, fechamento,
  sangria, suprimento, acerto do entregador e a lista dos pedidos), da empresa inteira; o papel do caixa feito pela nuvem com o
  servidor da loja ligado vai por comando a UM servidor por impressora, com o aviso "enviado ao servidor da loja… confira se o
  papel saiu"; o fechamento que não imprimiu avisa. **Só com o `.zip`:** a via da venda feita pela nuvem na impressora do PDV que
  vendeu (o servidor da loja refaz a via com o terminal), a conta da mesa no PDV do caixa que recebeu, e as vias da regra no papel
  que vem por comando (o servidor antigo imprime as do cadastro). **Da sua parte, na loja:** escolher a impressora do PDV
  ATENDIMENTO 1 na linha "Caixa do delivery" (até a versão com o ERR-2023, a sangria e o suprimento do delivery vão junto para lá). E a dica de Delivery › Configurações › Cashback diz que só o pedido do Regem ganha.

- **Caixa: em branco não é zero, o papel do fechamento por forma e o pedido de outro dia avisado (22/12; mig 611, das duas
  pontas, aplicada na nuvem antes do merge; ERR-1887; #1869) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do
  merge e, na loja, com o próximo `.zip` (que aplica a 611 no banco da loja).** Pedido do dono, com a foto do papel do
  fechamento: "verificar se pedidos de retiradas estão entrando no caixa… deu uma diferença". A forma deixada em branco no
  fechamento fica não conferida (antes, virava zero contado e a falta inteira); a tela pergunta "Fechar sem contar Pix" e a
  auditoria guarda a escolha. O papel, Relatórios › Turnos e o CSV mostram esperado · contado · diferença por forma. A abertura do
  caixa num diálogo que avisa quando o turno anterior fechou sem contar. O "Cobrar retirada" avisa antes quando o pedido é de outro
  dia, e o caixa e o papel contam esses recebimentos à parte. A retirada de total zero lança zero (o #93). A 611 é o índice dos
  lançamentos pelo turno (as leituras do caixa aberto liam o histórico inteiro). Sem `.exe`.

- **Delivery: os avisos vermelhos que não eram falha do envio (22/12; sem migration; ERR-1879; #1860) — depois do `.exe`
  1.30.22; vale na nuvem com o deploy do merge e, na loja, com o próximo `.zip`.** Pedido do dono: "sumir com avisos vermelhos
  de erros no delivery que ficam no topo da página". O "⚠ N envios falharam nas últimas 24 h" acendia com respostas do Anota Aí
  que não são falha (na nuvem, em 30 dias, 320 das 321): "já está finalizado" ao finalizar vira "enviado"; o HTTP 410 e o "já foi
  cancelado" viram "não enviado" com o motivo (o último pede para conferir a venda no Regem). A mesma regra lê as linhas antigas.
  E o erro de uma leitura do Painel do Delivery some quando a leitura seguinte dá certo, com "Tentar agora". **Na loja:** o envio
  ao Anota Aí sai pela nuvem e a loja grava o que a nuvem responde — as linhas novas já saem certas com o deploy; a regra na
  leitura das linhas antigas (até 24 h) e a faixa nova do painel, com o `.zip`. Sem `.exe`.

- **Cashback: só o pedido do Regem ganha (22/12; sem migration; ERR-1875; #1859) — depois do `.exe` 1.30.22; vale na nuvem com
  o deploy do merge e, na loja, com o próximo `.zip`.** Regra do dono: "cashback do cardápio Regem é só para compras no Regem,
  pedidos de outras plataformas não geram cashback". A lista de 21/12 (os que NÃO ganham: Anota AI e iFood) vira a lista dos que
  ganham — cardápio (com o atendente do WhatsApp), pedido manual do painel e totem. A 99, o Keeta, o Cardápio Web, o Rappi e todo
  canal novo ficam de fora. A rotina da nuvem tira, a cada 10 minutos, o crédito que o servidor da loja ainda der a outro canal até
  o `.zip`. A dica de Delivery › Configurações › Cashback acompanha no PR da impressão do caixa do delivery. Sem `.exe`.

- **O número do pedido procura o do Regem primeiro e o código da outra plataforma depois (22/12; sem migration; ERR-1876;
  #1858) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge e, na loja, com o próximo `.zip`.** Regra do dono:
  "pedido Regem procura o código, não achou vai para o pedido externo". O "pedido 22" do cliente achava o pedido do Anota AI de
  código 22 (o mais novo) em vez do pedido 22 do Regem, e o "0189" do iFood virava o pedido 189 do dia. Agora (`common/
  pedido-pelo-numero.ts`): 1º o número do dia (últimos 3 dias) ou o código do pedido feito no Regem; só sem nada, o código do
  iFood, da 99, do Keeta, do Anota AI, do Cardápio Web ou do Rappi. Vale no robô do WhatsApp (o telefone dentro da consulta), no
  pedido do caso do atendente e nas ferramentas do Mister. Sem `.exe`.

- **PDV › Balcão: letra e botões maiores e o botão Mesa ao lado do Viagem (22/12; sem migration; #1856) — depois do `.exe`
  1.30.22; vale na nuvem com o deploy do merge e, na loja, com o próximo `.zip` (as telas da loja são do servidor dela).** Pedido
  do dono: "adicionar outro botão de mesa", "aumentar as fontes", "os botões estão pequenos", "botões de pagamento pix dinheiro
  cartão maiores". Mesa e Viagem lado a lado (um exclui o outro); Mesa grava a venda como consumo na loja (a cozinha e a via
  mostram "Mesa"), com o número da mesa só com o módulo Mesas e comandas. As formas de pagamento com 56 px, letra de 16 px em
  negrito e o ícone; Receber com 56 px; o total com 30 px; o nome do item com 16 px; −, + e a lixeira com 44 px. O cinza do texto
  secundário do Balcão passa a #5B6B7B (contraste de 3,3:1 para 5,5:1), só no Balcão. Sem `.exe`.

- **App do entregador no iPhone, fase I1 (22/12; sem migration; ERR-1878; #1857) — fora do edge: não vai no `.zip` nem no
  `.exe`.** O app pronto para o iPhone (as frases da câmera e da localização, o modo de segundo plano só de localização, iOS 15)
  e gerado no Mac do GitHub pelo workflow `ios-entregador.yml` (o job "compilar" a cada push; o "enviar ao TestFlight" só à mão,
  esperando a conta da Apple da empresa e os 4 segredos no ambiente `testflight` — com o dono). O código em Dart que mudou (os
  ajustes do iOS nos avisos locais e o espaço de ~10 s entre os envios da posição) entra também no próximo APK do Android, onde
  não muda o comportamento (lá o envio já era a cada 10 s).

- **O Balcão abre para o operador de caixa de nível execução (22/12; sem migration; ERR-1884) — depois do `.exe` 1.30.22;
  vale na nuvem com o deploy do merge; no servidor da loja, só com o próximo `.zip`.** O perfil com "PDV · Balcão" e sem
  "Loja (perfil)" levava 403 na leitura dos produtos e o Balcão não abria ("Seu perfil de acesso não permite esta ação."):
  a lista, as categorias e o produto (`/produtos`) passam a aceitar `loja`, `pdv`, `mesas` ou `delivery` — o mesmo seletor
  da Mesa, do Garçom e do Novo pedido do Delivery —, e quem entra sem a `loja` e sem "Ver valores em R$" recebe o produto
  sem o custo manual. E o item **PDV · Balcão › Retirada / Encomendas** do menu (e a tela inicial) segue a MESMA
  permissão das rotas do servidor, a `delivery` (pedia `pedidos`: o perfil com "Delivery" não via o item, e o com
  "Pedidos · produção" sem "Delivery" via a lista sempre vazia); a tela diz "Não consegui ler os pedidos…" com o motivo
  em vez de "Nenhum pedido". **Até o `.zip`, na loja:** ligar "Loja (perfil)" no perfil Execução (Configurações › Acessos &
  perfis) e recarregar o Balcão em 1 a 2 minutos (a sincronização desce o perfil e o guarda relê as permissões a cada
  30 s) — e desligar depois do `.zip`; para o item da Retirada aparecer, ligar também "Pedidos · produção" e sair e entrar
  de novo (o menu lê as permissões no login; a janela do ícone não tem barra de endereço). **E o Finalizar do pedido em
  rota sem o código (ERR-1886):** com o pedido MARCADO na caixinha, o "FINALIZAR (1)" do Painel do Delivery só avisava
  "finalize um a um" e a janela do código nunca abria para o gerente (só o presidente finalizava); agora abre a janela do
  código do primeiro marcado (o código do cliente ou "O cliente está sem o código?" com a senha do gerente) e os outros
  seguem marcados para o próximo Finalizar. **Até o `.zip`, na loja:** desmarcar a caixinha, tocar no pedido e depois em
  Finalizar — a janela abre.

- **Delivery › WhatsApp: a busca acha o contato pelo nome e pelo número em todo o histórico, e a conversa mostra o áudio, o vídeo,
  o documento e a mensagem que a Meta não repassou (22/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem
  (app.dmsregem.com) com o deploy do merge e, na loja, com o próximo `.zip` (as telas da loja são do servidor dela).** Pedido do
  dono no primeiro dia de produção da Mister Burguer: "o filtro não pega a pesquisa de um contato por número ou nome" e "mídias
  não estão aparecendo na conversa". (1) A busca: o nome casava com TODAS as conversas (o filtro comparava os algarismos da busca,
  vazios num nome) e a lista só tinha as conversas das últimas 500 mensagens; agora a tela filtra certo e pergunta ao servidor,
  que procura no histórico inteiro pelo nome do contato, pelo nome do cliente no cadastro e pelo número com e sem o 55 e o 9 (o
  servidor da loja repassa a busca à nuvem; o servidor antigo, sem o `.zip`, devolve a lista de sempre). O caso do Atendimento
  acha a conversa do cliente antigo pelo número, e a Central casa o número digitado com parênteses ou traço. (2) A mídia: o áudio
  toca, o vídeo passa e o documento baixa (antes, só o rótulo), com o tipo conferido pelos bytes e até 16 MB; a fala com botão
  deixa de aparecer como "[mídia]"; a mensagem que a Meta entrega sem conteúdo diz o que fazer; e o servidor da loja espera a
  mídia até 60 s (antes 20). Com a revisão do mesmo dia: o número com o DDD nunca casa outro DDD pelos 8 últimos (o caso do
  Atendimento abre a conversa do MESMO número); o nome do cadastro procura nas conversas antes de qualquer limite; o áudio toca
  só depois do toque (a conversa que volta à tela não toca sozinha), o que o navegador não toca (AMR) diz o motivo e "Baixar o
  áudio", e a recusa definitiva (mais de 16 MB, tipo errado) não oferece "tentar de novo"; a aba guarda só os 8 últimos arquivos
  abertos; a Evolution para de ler o arquivo no limite; e a resposta da nuvem que chega pela metade dá 503 com o motivo (antes,
  200 vazio); e a conversa achada pelo nome mostra o nome também quando a leitura de 8 s só a tem sem ele (o cliente que só
  recebe os avisos do pedido). Sem `.exe`. Fica de fora: a mídia das conversas da ponte (o programa da ponte não captura a foto nem o áudio do
  iFood e da 99 — pede um `.exe` da ponte) e o app de atendimento (Android: a mídia e a escolha da conversa pelos 8 últimos).
- **O atendente: o bairro cortado pelas áreas desenhadas e o pedido pelo número (22/12; sem migration) — depois do `.exe`
  1.30.22; vale na nuvem com o deploy do merge; o código vai no próximo `.zip` por ser do servidor.** (1) O bairro dito só
  entra pelo nome quando o bairro INTEIRO (o contorno do mapa) está dentro das áreas desenhadas e com a mesma taxa; o bairro
  cortado pelas áreas, fora delas, com taxas diferentes ou sem contorno no mapa pede a rua e o número ou a localização — o
  ponto decide; (2) o pedido pelo número: o atendente procura pelo código do Regem (o do resumo e da página do pedido),
  depois a senha do dia, depois o código de outra plataforma; primeiro nos pedidos do telefone da conversa e, se não achar,
  nos pedidos das últimas 12 h de outros telefones só com o nome conferido, dizendo só a situação (ERR-1883). Sem `.exe`.
- **O atendente e o endereço: a rua que o mapa não acha, o bairro, o botão da localização, a loja aberta com a 99 fechada e
  a fila de quem quer pedir (22/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge (o
  atendente e o cardápio online rodam lá); o código vai no próximo `.zip` por ser do servidor.** Levantamento da primeira
  noite da loja-piloto com o atendente do Regem (21/12): (1) a rua era buscada no mapa com o bairro DA LOJA — agora vai com o
  bairro do cliente, presa à região da loja; a rua que o mapa não conhece entra pela área do bairro (ou pela lista de bairros
  da loja), com a taxa dela, o bairro marcado "(conferir o endereço)" e o ponto de referência obrigatório; "entregam no bairro
  X?" responde pela mesma regra; (2) o atendente pede a localização pelo botão do WhatsApp ("Enviar localização") e avisa que
  a localização em tempo real não chega; (3) com o servidor da loja com sinal, um aplicativo fechado pela plataforma (a 99)
  não fecha mais o WhatsApp — a pausa do Regem, o horário e o servidor sem sinal continuam fechando; (4) quem quer pedir e
  travou entra na fila como Urgente, e como Muito urgente com a entrega fechando em até 30 min (ERR-1873). Sem `.exe`.
- **O mesmo produto em várias categorias, com um código PDV só — "Também aparece em" (22/12; mig 610, que sincroniza com o
  servidor da loja) — depois do `.exe` 1.30.22; PEDE `.zip` E `.exe`.** Na nuvem vale com o deploy do merge (a mig 610 aplicada
  antes). No servidor da loja: o `.zip` leva a leitura (o PDV, o garçom e o cardápio pelo servidor mostram o produto em cada
  categoria) e a migration; o `.exe` leva o `sync-daemon` com a tabela nova no envio (`PUSH_TABLES`) — sem ele, o "Também
  aparece em" mexido NO servidor da loja não sobe à nuvem (o feito na nuvem desce pelo `.zip`, que traz o `sync-config`). A tabela
  vem desde o zero (`TABELAS_DESDE_ZERO`), então a loja recebe as ligações que já existiam na nuvem na primeira consulta depois
  do `.zip`. **O "Juntar a cópia ao original" fica recusado na nuvem enquanto o servidor da loja estiver abaixo da 1.30.23**
  (`VERSAO_MINIMA_CATEGORIAS_EXTRAS`; 409 `SERVIDOR_DA_LOJA_ATRASADO` com o nome do servidor e a frase "ponha a categoria no
  'Também aparece em' do original à mão"): o servidor antigo não conhece a tabela nova e a cópia inativada sumiria do balcão
  sem o original aparecer na categoria dela. Por isso o corte da 1.30.23 tem de levar ESTE PR. O "Juntar" inativa a cópia
  (`ativo = false`, os dois canais desligados), liga no original o canal em que só a cópia vendia, passa ao original a
  encomenda recorrente de cliente que levava a cópia (a recorrência anda o `updated_at` e desce ao servidor da loja como
  sempre — a rotina que gera o pedido roda só na nuvem), e o PDF do cardápio e o cardápio em imagem passam a pôr o produto em
  cada categoria dele. **No servidor da loja o "Juntar" é sempre recusado** (409
  `JUNTAR_SO_NA_NUVEM`, "é feito pelo Regem na internet (app.dmsregem.com)"): só a nuvem confere os servidores de todas as lojas
  e os usos que vivem só nela; o `.zip` leva a recusa (o servidor antigo nem tem a rota). O "Reativar" da cópia inativa é a rota
  própria `POST /produtos/:id/reativar` (auditada) — no servidor da loja, com o `.zip`.

- **Totem: o combo pago não é mais recusado por valor, e a via da cozinha diz MESA ou VIAGEM em letra grande (21/12; sem
  migration) — depois do `.exe` 1.30.22; a venda vale na nuvem com o deploy do merge; o PAPEL só muda na loja com o próximo
  `.zip` (a via nasce no servidor da loja).** (1) A batata e a bebida do combo têm o mesmo código do produto avulso: a venda do
  totem as lia como produtos, somava mais que o cobrado e era recusada (o GoGeM devolvia o cartão) — agora a linha que é opção
  do item anterior, com a quantidade dele e com vaga no grupo, entra como escolha (ERR-1866). (2) A via de produção abre com
  `MESA` (o "Comer aqui" do totem) ou `VIAGEM`, no maior tamanho da impressora (4x), centralizado e em negrito; antes só a
  viagem saía, e em letra dupla (ERR-1867). Sem `.exe`.
- **Quem pediu a quem: o Regem conta ao hub da DMS os pedidos que os agentes fazem a outros produtos (22/12; sem migration) —
  depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge e não muda nada no servidor da loja.** Quando o Mister lê o Pulso
  ou usa o DMS Graph (fotos, áudios e imagens), o pedido sai com o nome do agente e um rastro, e o hub recebe só os nomes, a hora,
  o resultado e a loja — nunca o conteúdo. O pedido que o agente de outro produto da DMS faz à porta de integração do Regem também
  é contado. Nada atrasa nem derruba o pedido: com o hub desligado, ou com o hub ainda sem a aba nova, nada muda. A cópia do pacote
  comum vai para a 0.17.0. O código vai no próximo `.zip` por ser do servidor, sem efeito na loja. Nada de `.exe`.

- **O complemento e a referência do endereço na via do caixa e na comanda do entregador (21/12; sem migration) — depois do `.exe`
  1.30.22; vale na loja com o próximo `.zip` (a via sai no servidor da loja) e na nuvem com o deploy do merge.** Pedido do dono:
  "só sai endereço sem complemento". O pedido do Anota AI, do iFood e da 99 saía só com a rua, o número e o bairro; agora a via
  imprime "Compl: …" logo abaixo da rua e "Ref: …" no fim, lidos do pacote do canal pelo mesmo adaptador do aceite (ERR-1869). Sem `.exe`.
- **O pedido do Anota AI e o do iFood não ganham mais o cashback do Regem, e o saldo da loja-piloto foi zerado (21/12; mig 608,
  só nuvem) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge e, na loja, com o próximo `.zip`.** Pedido do dono:
  "o Regem não pode pegar o uso de cashback dos pedidos do Anota AI, zere o cashback de todos os clientes". O iFood entra junto
  porque o telefone do pedido dele é sempre o 0800 da central (ERR-1868). Quem credita é quem aceita o pedido — na loja com servidor,
  o servidor da loja: até o `.zip`, ele ainda credita esses pedidos, e a nuvem tira o crédito a cada 10 minutos pelo mesmo estorno do
  cancelamento, que desce à loja pelo extrato. A 608 lançou o "zerado pela loja" em cada telefone com saldo da empresa da
  loja-piloto. Sem `.exe`.
- **Cozinha: cada KDS recebe só os pedidos do canal dele (21/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o
  deploy do merge e, na loja, com o próximo `.zip`.** O canal da tela do KDS (balcão ou delivery, em "Telas de KDS") passa a
  decidir para onde o pedido vai: o balcão, o salão, o totem e a retirada só nos KDS do balcão; a entrega só nos do delivery;
  as estações por canal (pode marcar só o balcão); a troca retirada ↔ entrega leva os cartões aos KDS do canal novo; a ficha
  da etapa sai só por um KDS armado do canal do cartão (a entrega não imprime mais na impressora do despacho do balcão). Na
  loja quem roteia é o SERVIDOR da loja: sem o `.zip`, ele segue com a regra antiga. Não mexe no `sync-daemon.mjs` nem no
  `edge/`: sem `.exe`.

- **O Mister, o leitor de fotos e o atendente virtual contam o que gastam e param sozinhos (21/12; sem migration) — depois do `.exe`
  1.30.22; vale na nuvem com o deploy do merge e não muda nada no servidor da loja.** Param no limite do dia, na chamada repetida, na
  rajada de recusas e quando a DMS manda. Com o Mister parado, os avisos obrigatórios continuam no WhatsApp e o resto fica em Mister ›
  Para você; com o atendente parado, a conversa entra na fila da equipe. Presidente e gerente veem a faixa no alto da tela; quem abre
  o Atendimento vê a do atendente. O código vai no próximo `.zip` por ser do servidor, sem efeito na loja. Nada de `.exe`.
- **O corpo grande demais volta 413, não 500 (21/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o deploy
  do merge e, na loja, com o próximo `.zip`.** O pedido com o corpo acima do limite (ou com uma codificação que a API não lê)
  respondia "erro interno"; agora responde 413 (ou 415) com a mensagem em português. O servidor da loja já tratava o 413 como
  "linha recusada" e a tirava do reenvio — com o 500, mandava a mesma linha de novo a cada ciclo. Sem `.exe`.

- **A API na linha 11 do NestJS, com o Express 5 (21/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o deploy
  do merge e, na loja, com o próximo `.zip`.** Nada muda para quem usa. O pedido sem corpo continua chegando às rotas como `{}`
  (`backend/src/common/corpo-vazio.middleware.ts`) e a consulta com colchetes (`?a[b]=1`) continua sendo lida. Sem `.exe`.

- **O próximo plano de conteúdo pedido pelo Mister (P55; 21/12; mig 603, só nuvem) — depois do `.exe` 1.30.22; vale na nuvem
  com o deploy do merge; PEDE `.exe`.** O presidente toca em "Pedir um igual" no aviso do plano acabando (no WhatsApp ou em
  "Para você") e o Liame monta o próximo plano; o Mister conta só a quem pediu. A permissão nova `marketing.plano.atender`
  (opcional e desligada), as rotas da porta e as rotinas são só da nuvem; nasce desligado pela marca `MISTER_PEDIDO_DE_PLANO=1`. A
  tabela nova (`marketing_pedido_plano`) é `@cloud-only` e entra no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21 — por
  isso o `.exe`). Nada roda no servidor da loja.

- **Mister: o PIN ou a senha escritos na conversa não ficam guardados (21/12; sem migration) — depois do `.exe` 1.30.22; vale na
  nuvem com o deploy do merge e não muda nada na loja.** O número vira "••••" antes de a pergunta ser gravada: não fica no banco,
  não vai à IA nem à memória, e não volta na resposta. O Mister avisa que o PIN só se digita na página do Regem.

- **As regras da escala e o "Conferir" (21/12; mig 604, só nuvem) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge.**
  Escalas ganha "Regras da escala" (o que vale na loja, por loja) e "Conferir" (a lei e as regras, para todas as pessoas do
  período); gerar ou remover na Escala confere na hora. Presidente e gerente, pela nuvem: no servidor da loja a tela só diz onde
  ver. **Pede o `.exe`** no próximo corte só por causa da linha nova no `sync-daemon.mjs` (a tabela classificada como só da
  nuvem, a V21): nada muda no sincronismo da loja, e a loja que ainda não atualizou não perde nada.
- **Montar a escala de um período (21/12; mig 606, só nuvem) — depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge.**
  Escalas › "Montar escala": o Regem monta o período com a lei e as regras da loja, mostra a prévia (os turnos sem gente com o
  motivo, o que muda, os domingos) e publica com o PIN de aprovação; quando não cabe, diz o que trava e as saídas. Com escala
  no período, muda só o necessário. A conversa com IA (desligada em cada loja; o presidente liga, com o preço ao lado) escreve
  as regras a partir da frase, e nada vale sem o "Está certo". No Mister (desligado de fábrica: `MISTER_ESCALA=1` no
  `regem-api` depois da avaliação de regressão), a mesma escala pela conversa: quem folga, quanta gente falta, quem cobre a
  falta, guardar uma regra pelo "Autorizar", montar com a prévia pelo link e publicar com o PIN. Só pela
  nuvem: a escala publicada desce à loja pelo caminho de sempre. **Pede o `.exe`** pela mesma razão da linha de cima (a
  `escala_montagem` e a `escala_conversa` classificadas como só da nuvem). O pacote da API cresce uns 4,6 MB com o otimizador (`highs`, MIT), que o
  servidor da loja não usa.
- **O IBS e a CBS na NFC-e do Simples (21/12; mig 601, das duas pontas) — depois do `.exe` 1.30.22; vale na nuvem com o deploy
  do merge e, na loja, com o próximo `.zip`.** A loja do Simples (CRT 1, sem o regime regular) passa a mandar na nota o IBS e a
  CBS de cada item (o grupo do Simples, com a alíquota do Anexo I pela RBT12), a atividade e o total; em produção, a partir de
  01/03/2027, a nota sem o grupo completo é recusada com o motivo. A Configuração fiscal ganha "IBS e CBS do Simples" (regime,
  atividade, RBT12 do PGDAS-D e a alíquota calculada) e o produto ganha a classificação (`cClassTrib`) no Fiscal. A nuvem calcula a
  alíquota e ela desce à loja na `fiscal_config`; as colunas novas da `produto` e da `fiscal_config` entram no servidor da loja pela
  reconciliação do sync (sem mudar o daemon). **Pede o `.zip`** (a nota do servidor da loja é montada pelo código dele) **antes de
  01/03/2027**. Sem `.exe`. A migration é das duas pontas: na nuvem ANTES do merge; na loja, entra com o `.zip`.
- **Vencimentos, fase V2: guardar o papel pela foto e a conversa com o Mister (21/12; sem migration) — depois do `.exe` 1.30.22;
  vale na nuvem com o deploy do merge.** Em "Guardar um papel", a foto ou o PDF preenche os campos (a IA da empresa lê, a pessoa
  confere antes de guardar; o papel de saúde para na leitura e a foto não fica). No WhatsApp, a foto do papel vira o "Guardar" do
  Mister (ou a baixa do papel que a loja já tem), o Mister responde sobre os papéis da loja e marca "Estou resolvendo", e o aviso
  do último dia seguro ganha "Estou resolvendo", "Já renovei" e "Ver o papel". Nada roda no servidor da loja (a tela de
  Vencimentos e o Mister são da nuvem) e nenhuma tabela nova: **não pede `.zip` nem `.exe`**.
- **Vencimentos, fase V3: as regras por cidade no console e a loja vendo o prazo e a norma dela (21/12; mig 605, só nuvem) —
  depois do `.exe` 1.30.22; vale na nuvem com o deploy do merge.** Aba nova "Regras por cidade" no console da distribuição (Diretoria
  e Técnico) com 13 regras de começo (Brasil, Rio de Janeiro e São Paulo); a loja passa a ver o prazo, a norma e quando foi
  conferida em "O que esta loja precisa ter", na gaveta do papel e ao guardar, com a folga sugerida pela regra e a próxima data ao
  dar baixa. Nada roda no servidor da loja (a tela de Vencimentos é só da nuvem) e a tabela não tem empresa, então o sincronismo não
  muda: **não pede `.zip` nem `.exe`**.
- **Vencimentos, fase V1: os papéis da loja com o vencimento e o último dia seguro (21/12; mig 602, só nuvem) — depois do `.exe`
  1.30.22; vale na nuvem com o deploy do merge.** Item novo do menu "Vencimentos" (presidente e gerente): a lista dos papéis com
  as duas datas, guardar com a foto ou o PDF, "Estou resolvendo", "Já renovei" com o comprovante, o pedido de manutenção e "O que
  esta loja precisa ter"; o aviso do último dia seguro pelo Mister. As tabelas são só da nuvem (o servidor da loja pula a
  migration e a tela diz que precisa de internet) e entram na lista só-nuvem do `sync-daemon.mjs`: **pede o `.zip` (o código do
  servidor) e o próximo `.exe`** (o daemon do sincronismo mudou).
- **A ponte do chat no Electron 45.8.2, os ícones da tela e o SDK da IA (21/12; #1838, as atualizações da semana do Dependabot
  num PR só; sem migration) — depois do `.exe` 1.30.22; a API e a tela valem na nuvem com o deploy do merge e pedem `.zip`; a
  ponte pede `.exe` (a ponte vai só no instalador; o `.zip` não a leva).** O Electron da `ponte-chat/` de 45.7.0 a 45.8.2 (versão
  menor da mesma linha 45; só o `package.json` e o `package-lock.json` da `ponte-chat/` mudaram), o lucide-react de 1.93.0 a
  1.94.0 (só a tela), o SDK da IA (`@anthropic-ai/sdk`) de 1.21.0 a 1.22.0 (a API: o atendente, o Mister e a avaliação) e os tipos
  do pdfkit (`@types/pdfkit` 0.17.7, só no build). O iFood e a 99 de verdade se conferem na loja, depois da instalação.
- **A biblioteca do banco (drizzle-orm) na versão 0.45 (20/12; sem migration) — depois do `.exe` 1.30.22; vale na nuvem com o
  deploy do merge e, na loja, com o próximo `.zip`.** Nada muda para quem usa. O erro e as datas do banco chegam aos serviços como
  antes, por um arquivo só (`backend/src/db/contrato-do-banco.ts`). Sem `.exe`: o sincronismo não usa essa biblioteca.
- **A pausa da 99 "até o fim do dia" vai até a loja fechar, não até 23:59 (20/12; ERR-1849; sem migration) — depois do `.exe`
  1.30.22; a garantia da nuvem vale com o deploy do merge.** Em 19/12 o Regem reabriu a 99 às 23:59 com a loja aberta até 00:30. O
  "⏸ Pausar", o Mister e a pausa do dia especial passam a usar a hora em que a loja fecha pelo horário da semana; a nuvem adia a
  reabertura da pausa "até o fim do dia" enquanto a loja está aberta (cobre a pausa feita pelo servidor da loja antigo); a recusa
  "fora do horário" da 99 ao pausar tenta de novo a cada minuto. **Pede o `.zip`** (a pausa feita no servidor da loja usa o código
  dele). Sem `.exe`.
- **Mister: o PIN só para aprovar, com a frase secreta (20/12; mig 598, só nuvem) — depois do `.exe` 1.30.22; vale na nuvem com o
  deploy do merge.** Presidente e gerente criam em Mister › Pessoas, com a senha de acesso, um PIN de 6 a 8 números que só serve para
  autorizar pelo Mister. Antes de pedir o PIN, a página mostra a frase secreta da pessoa. Na tela do Regem só ele autoriza; no link do
  WhatsApp, quem ainda não criou segue com o PIN do dia a dia. A migration é só da nuvem e a tabela nova entra na lista só-nuvem do
  `sync-daemon.mjs`: **pede o `.zip` e o próximo `.exe`**.
- **O vigia de código entrega na fila de achados do hub da DMS (20/12; mig 597, só nuvem) — depois do `.exe` 1.30.22; vale na
  nuvem com o deploy do merge, e começa a valer quando o hub tiver a fila dele.** É do console da distribuição: a loja não vê
  nada disto, e o código vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **Os outros vigias do Regem na fila de achados do hub (20/12; a mesma mig 597, só nuvem) — depois do `.exe` 1.30.22; vale na
  nuvem com o deploy do merge, e começa a valer quando o hub tiver a fila dele.** Dependências, incidentes do servidor da loja, o
  auditor dos agentes de IA e as provas do Mister e do atendente entregam de hora em hora o que está aberto. É da distribuição: a
  loja não vê nada disto, e o código vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **Mister › Para você: o que espera por cada pessoa, e quando ele pode falar com ela (20/12; mig 595, só nuvem) — depois do `.exe`
  1.30.22; vale na nuvem com o deploy do merge.** O Mister abre na parte nova, com o número também no Painel; o horário de ficar quieto,
  "Agora não" e "Não me mande isso" são de cada pessoa. **E a conversa com o Mister também na tela**, a mesma do WhatsApp, respondida
  ali mesmo. **E "por que você me mandou isso?" e "não me mande isso" pela conversa.** **E a IA que escolhe o que vira mensagem, em teste** (nasce desligada; só anota o que faria). A migration é só da nuvem (o servidor da loja pula) e as tabelas novas
  entram na lista só-nuvem do `sync-daemon.mjs`: **pede o `.zip` e o próximo `.exe`**. O Mister é da nuvem: na loja, a tela vai
  pelo `.zip`.
- **KDS: a tela dividida em pares e ímpares, os códigos do teclado (5555) e o cabeçalho do delivery sem "Senha" (20/12; mig 599,
  nos dois lados) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; PEDE O `.zip` em toda loja com servidor.** As
  telas do KDS da loja abrem pelo servidor dela, e é ele que imprime a via: até a atualização, nada muda ali. A migration
  (`kds_cor_config.codigos`) roda na atualização; a tabela já sincroniza nos dois sentidos, então o código trocado no app chega à
  loja. Junto: o Enter da senha com um botão em foco (ERR-1845) e a primeira configuração de "Como o KDS abre" com uma opção só
  (ERR-1846). Sem `.exe` (não toca `edge/` nem o sincronismo).
- **Mister: a loja sem o servidor oferece a pausa dos canais (20/12; sem migration) — depois do `.exe` 1.30.21; vale na nuvem com
  o deploy do merge.** O aviso "servidor sem sinal", que só sai com pedido esperando, ganha no WhatsApp o botão "Pausar os canais".
  O toque pede ao Mister; ele mostra o que vai fazer e só pausa depois da confirmação. Vai a quem tem o Delivery no perfil. O Mister
  é da nuvem: na loja nada muda, e o código vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **Mister: a venda bem abaixo de um dia igual e o fechamento de caixa que se repete (AG5, 20/12; sem migration) — depois do
  `.exe` 1.30.21; vale na nuvem com o deploy do merge.** Dois avisos novos em Mister › Avisos e relatórios, que nascem desligados
  e vão só ao WhatsApp do presidente e do gerente. A rotina roda na nuvem; na loja muda só a tela dos avisos, que vai no próximo
  `.zip`. Sem `.exe`.
- **⚠️ Com data: o desconto que o iFood banca vira desconto na NFC-e em 01/01/2027 (20/12; sem migration) — depois do `.exe`
  1.30.21.** Regra do próprio iFood para os pedidos feitos a partir desse dia. Vale na nuvem com o deploy do merge; **a loja que emite
  NFC-e pelo servidor dela precisa do `.zip` antes de 01/01** — sem ele, a nota do pedido com subsídio sai pelo valor cheio. Antes da
  data nada muda; faturamento e repasse nunca mudam. Sem `.exe`.
- **As respostas de conferência do WhatsApp, do Instagram e do Messenger saem como texto puro, e a mensagem que chega pela conexão
  por QR vale até 4.096 letras (20/12; sem migration) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge.** O limite é
  o mesmo da API oficial. A conferência da entrada do cliente no cardápio também ficou mais rígida. Tudo roda na nuvem; o código
  vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **O texto de fora entra na IA sempre como dado, entre marcas que quem escreveu não fecha (AG4, 20/12; sem migration) — depois
  do `.exe` 1.30.21; vale na nuvem com o deploy do merge.** Sugestão de resposta da Central, marcações do Instagram, resumo da
  pré-entrevista, legenda da foto do cliente e o nome do perfil no atendente. Tudo isso roda na nuvem: na loja nada muda, e o
  código vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **Rastreio do cliente e Vagas: o ponto da loja que não serve (0,0 ou fora do mapa) vale como não configurado (20/12; sem
  migration) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge.** A loja com o endereço errado no mapa usa o da
  empresa, e o mapa do rastreio e a distância do candidato deixam de apontar para o oceano. Os dois são da nuvem: na loja nada
  muda, e o código vai no próximo `.zip` por ser do servidor. Sem `.exe`. Junto, sem efeito para a loja: a queda curta do banco
  na confirmação das fichas vira aviso, e três testes que falhavam ao acaso.
- **Senha provisória: a senha que o gestor define só serve para o primeiro acesso (20/12; mig 593) — depois do `.exe` 1.30.21;
  PEDE O `.zip` em toda loja com servidor.** Quem trabalha na loja entra pelo servidor dela: até a atualização, a senha definida
  pelo gestor continua valendo como senha comum ali, e a tela "Crie a sua senha" só aparece com o `.zip`. A migration roda na
  atualização da loja, e a senha criada lá sobe para a nuvem. Junto: editar quem não tem usuário (ERR-1835) e a senha errada que
  dizia "Sessão expirada" (ERR-1836). Sem `.exe` (não toca `edge/` nem o sincronismo). O app do entregador não muda: com a senha
  provisória, ele mostra o recado para criar a senha no navegador.
- **Atendente: "passei mal", menor com bebida e "apaguem meus dados" chamam a equipe na hora (20/12; sem migration) — depois do
  `.exe` 1.30.21; vale na nuvem com o deploy do merge.** O Regem chama a equipe antes de a IA responder, e o caso entra na fila
  no nível certo (Imediato, Muito urgente ou Pouco urgente), em todos os canais. O atendente é da nuvem: na loja nada muda, e o
  código vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **Atendente: no chat do iFood e da 99, a IA não recebe nome, telefone nem endereço do cliente (20/12; sem migration) — depois do
  `.exe` 1.30.21; vale na nuvem com o deploy do merge.** O Regem troca por marcas e põe o dado de volta na resposta, no recado a
  quem entrega e no resumo do caso. O atendente e o copiloto são da nuvem: na loja nada muda, e o código vai no próximo `.zip` por
  ser do servidor. Sem `.exe`; a ponte do chat não muda.
- **Atendente: o teto de devoluções no Pix e de trocas de nota (20/12; sem migration) — depois do `.exe` 1.30.21; vale na nuvem
  com o deploy do merge.** Em 24 horas, o atendente faz sozinho 2 devoluções para o mesmo cliente e 10 na loja, e o mesmo na troca
  da nota com o CPF; a próxima vai para a equipe. O que a equipe faz não tem teto. O atendente é da nuvem: na loja nada muda, e o
  código vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **Mister: o "Resolvido" no resumo (20/12; sem migration) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge.** Com
  o resumo do dia ou o da semana ligado, o aviso que se resolve não vira mensagem: entra numa linha do próximo resumo da
  pessoa. O obrigatório continua na hora, e a empresa sem resumo ligado segue como estava. O Mister é da nuvem: na loja nada
  muda, e o código vai no próximo `.zip` por ser do servidor. Sem `.exe`.
- **Mister: as travas da conversa (19/12; mig 592, só nuvem) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge e
  pede `.zip` (a tela de avisos no servidor da loja) e `.exe` (a tabela nova classificada no `sync-daemon`).** O Mister para
  depois de 12 mensagens por hora ou 40 em 24 horas para a mesma pessoa, diz isso uma vez e avisa o suporte da DMS. O aviso
  obrigatório de quem respondeu PARAR AVISOS passa a aparecer na tela do Regem, só para o nível dela. Com a versão antiga, o
  servidor da loja não mostra esse aviso restrito a ninguém; no app da nuvem ele aparece.
- **Os PDFs do Regem na biblioteca nova, e a exportação de clientes em PDF (19/12; #1797, do Dependabot; sem migration) —
  depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge e pede `.zip` (a API).** O `pdfkit` vai de 0.19.1 a 0.21.0
  (o contrato, o espelho do ponto, o cardápio, os relatórios e o boleto em PDF). Os mesmos PDFs gerados com a versão antiga
  e com a nova têm o mesmo desenho. As peças novas são só ESM: o servidor da loja precisa do Node 22.12 ou mais novo, e o
  `.zip` não troca o Node (V69) — **antes de publicar o `.zip`, conferir o Node da loja** (os `.exe` recentes levam o 24).
  Delivery › Clientes › Exportar › PDF passa a funcionar (respondia erro), e o nome do arquivo, o "Exportado em" e o
  "Último pedido" saem no dia da loja depois das 21h. Os testes do backend rodam por `npm test -- <pasta>`, no Node 24.9
  ou mais novo. Sem `.exe`.

- **O PIN único por pessoa na empresa (19/12; #1799, A17 do plano de agentes, D-AG-60 A; sem migration) — depois do
  `.exe` 1.30.21; vale na nuvem com o deploy do merge e pede `.zip` (a API: o servidor da loja também confere o PIN no
  ponto, no app de atendimento e na ordem de produção).** Gravar (cadastro novo e edição) o PIN de outra pessoa da
  empresa dá 409 "Este PIN já é de outra pessoa da empresa. Escolha outro.", conferido na transação que grava com a
  trava da empresa; o ponto, o app de atendimento e a assinatura da ordem de produção comparam com todas as pessoas e,
  com mais de uma, recusam (403 "Este PIN é igual ao de outra pessoa. Peça ao gerente para trocar o seu.") e anotam
  `pin_repetido` na auditoria com quem são. Ao chegar à loja, quem tiver o PIN igual ao de outra pessoa para de
  marcar o ponto até o gerente trocar o de uma delas. O login passa a comparar com todas as pessoas com PIN (~0,24 s
  cada, medido no PR). Sem `.exe`.

- **O turno da madrugada no espelho do ponto do Regem (19/12; sem migration; ERR-1827 e ERR-1828) — depois do `.exe`
  1.30.21; vale na nuvem com o deploy do merge; pede `.zip`, sem `.exe`.** O turno que passa da meia-noite conta inteiro no
  dia da entrada: no espelho, no fechamento, no PDF, no envio ao contador e no "Ponto de hoje". O servidor da loja monta o
  espelho e o PDF com o `PontoService` e a tela dele — por isso o `.zip`. Até lá, a loja com servidor mostra a conta antiga na
  tela local; o fechamento do mês roda só na nuvem. O cartão "Ponto oficial" não derruba mais a página Pessoas com uma
  resposta fora do formato.

- **O ponto oficial pela Secullum: a ligação, a leitura, as telas e o terminal do Regem (19/12; #1800; mig 588 só nuvem) —
  depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; PEDE `.zip` + `.exe`.** O presidente liga a Secullum em
  Pessoas › Gerenciamento de ponto (cartão "Ponto oficial"), e a nuvem lê as batidas e o cálculo dela. As tabelas novas
  (`secullum_*` e `ponto_marcacao_recusada`) são `@cloud-only` e entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs`
  (V21 — por isso o `.exe`). Na loja ligada, o terminal e o "Meu ponto" recusam a marcação com `PONTO_NA_SECULLUM`: a marca
  desce à loja pela `modulo_ativacao` (`modulo = 'ponto_oficial'`), que já sincroniza, e o servidor da loja só recusa com o
  `.zip` (o `PontoService`, o `AuthService` e o `ModuloService` novos). O fechamento do ponto, o PDF do espelho e o envio
  ao contador do servidor da loja passam a tirar os dias das lojas da Secullum (cada dia de uma fonte só) — também no
  `.zip`. Sem efeito em loja nenhuma até o presidente ligar a Secullum.

- **Os ícones da tela e o SDK da IA (19/12; #1795 e #1796, do Dependabot; sem migration) — depois do `.exe` 1.30.21;
  vale na nuvem com o deploy do merge e pede `.zip` (o `web.tar` e a API).** O #1795 leva o lucide-react a 1.93.0 e os
  tipos do React a 19.3.4 (só a tela; versões menores, sem mudança de uso). O #1796 leva o SDK da IA
  (`@anthropic-ai/sdk`) de 1.1.0 a 1.21.0 (a API: o atendente, o Mister e a avaliação); as notas das versões 1.2 a 1.21
  não trazem mudança que quebre o uso do Regem, e a API não usa a parte beta do SDK. CI verde nos dois; API nova no ar
  às 08:22. Sem `.exe`.

- **As imagens da nuvem presas pelo digest (19/12; sem migration; AG0, A29) — só a nuvem: vale com o deploy do merge; não
  muda o `.zip` nem o `.exe`.** As quatro linhas `FROM` dos Dockerfiles da API e da tela passam a `node:24.24.0-alpine`
  com o digest do índice multiplataforma, e o Postgres do CI a `postgres:16` com o digest (os dois publicados há 3 dias ou
  mais). O `versao-do-node.spec.ts` passa a exigir o digest. O Dependabot ganha o grupo `imagens` (docker), que só renova
  o digest da mesma tag; a versão do Node continua mudando por decisão, junto com o CI e o instalador (V69).

- **Os dois apps Flutter no Flutter 3.50.3 (19/12; sem migration) — não muda o `.zip` nem o `.exe`; vale no próximo APK
  e `.aab` de cada app.** O Flutter do PC subiu de 3.44.8 para 3.50.3 (Dart 3.14.3). Desde a 3.47 o
  `package:flutter/material.dart` está obsoleto: o app de atendimento e o do entregador passam a importar o
  `package:material_ui/material_ui.dart` (pacote `material_ui` 1.14.0, do flutter.dev; o lock também traz o
  `cupertino_ui` 1.1.8 e as versões que o SDK novo pede, todas publicadas há 3 dias ou mais), e o `analysis_options.yaml`
  deixa `build/` e `android/` fora da análise. Conferido no PC (os apps não estão no CI): atendimento `flutter analyze`
  sem aviso e `flutter test` 59 de 59 (+1 pulado de propósito); entregador `flutter analyze` sem aviso e `flutter test`
  37 de 37. **Ao gerar o próximo APK/`.aab`:** o `versaoEmUso` do Flutter em `backend/src/common/integracoes-em-uso.ts`
  sobe para `3.50.3` no mesmo PR (regra do topo); até lá ele continua em 3.44.8, a versão dos APKs publicados.

- **Contratação, frente 2: a admissão, o contrato e o registro no eSocial (18/12; mig 582 nos dois lados e migs 583, 584 e
  585 só nuvem) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; PEDE `.zip` + `.exe`.** A 582 acrescenta
  o vínculo `intermitente` ao tipo `tipo_vinculo` e as marcas "menor de 18" e "admissão pendente" na
  `colaborador_regra_trabalho`, que descem à loja: o `colaborador` sincroniza nos dois sentidos e a loja sem a 582 recusaria
  o vínculo novo — por isso a nuvem só grava "intermitente" com TODOS os servidores de loja da empresa na 1.30.22
  (`servidoresAtrasados`), e o módulo `contratacao` nasce desligado. A Escala da loja (as regras na tela e no servidor) passa
  a barrar o menor de 18 entre 22h e 5h e quem ainda está em admissão — vai no `.zip`. As tabelas novas (`admissao`,
  `admissao_documento`, `admissao_evento`, `contrato_envelope` e as `esocial_*`) são `@cloud-only` e entram no `SO_NUVEM` do
  `backend/edge/sync-daemon.mjs` (V21 — por isso o `.exe`); os módulos `AdmissaoModule`, `ContratoModule` e `EsocialModule`
  ficam fora do servidor da loja (`edge-manifest.ts`). Sem efeito na loja até o presidente ligar o módulo.
- **Contratação: os textos do contrato, versão 2 (20/12; sem migration) — NÃO pede `.zip`, `.exe` nem APK.** O contrato
  mais completo, o regulamento interno no mesmo envelope e o aviso de aceite em cada documento. O contrato se monta e se
  imprime só na nuvem; vale com o deploy do merge. Envelope já montado guarda o texto dele (em 20/12 não havia nenhum).
- **Contratação: os textos do contrato, versão 3 (20/12; sem migration) — NÃO pede `.zip`, `.exe` nem APK.** O CLT começa com a
  experiência de 45 + 45 dias (as datas no contrato e no S-2190/S-2200), o menor de 18 assina no papel com o responsável, e o vale,
  o termo de imagem e voz e as cláusulas comuns sem brecha. Tudo do `ContratoModule` e do `EsocialModule`, que não sobem no
  servidor da loja (`edge-manifest.ts`); as duas telas mudadas (o Registro no eSocial e a gaveta do contrato) só funcionam na
  nuvem. Vale com o deploy do merge.
- **Contratação: o termo do uniforme (21/12; mig 607, só nuvem) — NÃO pede `.zip`, `.exe` nem APK.** O uniforme da loja nos
  Ajustes da Contratação, o termo no envelope da admissão e a ficha de entregas. Tudo do `ContratacaoModule` e do
  `ContratoModule`, que não sobem no servidor da loja (`edge-manifest.ts`); a coluna nova fica em `contratacao_ajuste`, que já é
  `@cloud-only` e está no `SO_NUVEM`. Vale com o deploy do merge.
- **Contratação: a conta do vale-transporte (21/12; mig 600, só nuvem) — NÃO pede `.zip`, `.exe` nem APK.** A conta do dia do
  intermitente desconta o vale do turno (até 6% das horas, nunca mais que o vale) e a parte nova Pessoas › Contratação ›
  Vale-transporte faz a conta do mês do CLT (crédito, desconto e o que a loja paga). As colunas novas ficam em tabelas que já são
  `@cloud-only` e estão no `SO_NUVEM` (`contratacao_ajuste`, `admissao`, `conta_do_dia`), e o `ContaDoDiaModule` não sobe no
  servidor da loja (`edge-manifest.ts`). Vale com o deploy do merge.
- **Contratação, frente 5: o entregador intermitente e o MEI prestador (20/12; mig 596 nos dois lados e mig 594 só nuvem) —
  depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; PEDE `.zip` + `.exe` (o `.aab` novo do entregador, não mais: desde
  25/12 a tela do MEI fica fora do app).** A 596 põe
  o valor `mei` no vínculo (desce à loja); como o intermitente, o MEI só é gravado com todos os servidores de loja da empresa na
  1.30.22. As seis tabelas da 594 (`entregador_cadastro`, `entregador_substituto`, `entregador_documento`, `entregador_km`,
  `entregador_oferta`, `entregador_nfse`) são `@cloud-only` e entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21 — por isso
  o `.exe`). No servidor da loja mudam a Escala, o ponto (o MEI fica fora dos dois) e o despacho (o pedido é oferecido ao MEI pela
  nuvem; sem internet, a tela diz). **No app do entregador:** "Disponível para pedidos", o pedido oferecido com "Aceitar" e
  "Recusar", e o substituto (versão 0.1.0+24) — **fora do app gerado desde 25/12, por decisão do dono** (a entrada do topo): enquanto
  for assim, não cadastrar entregador como MEI. Quando voltar, na "Segurança dos dados" da Play entra o nome de quem o MEI indica.
  Sem efeito até alguém ser cadastrado como MEI ou intermitente, menos o km, que mede também o entregador CLT e o horista (desde
  25/12, só com a Contratação ligada na loja). **Vale já no deploy, para todos:** o relatório por entregador sai em ordem alfabética, com "Dias com entrega", e o
  perfil de pagamento só se grava para pessoa da própria empresa (ERR-1837).
- **Contratação, frente 3: o turno oferecido aos intermitentes e a convocação (19/12; mig 589 nos dois lados e mig 590 só
  nuvem) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; PEDE `.zip` + `.exe`.** A 589 cria a
  `turno_oferecido` (só as contagens: avisados, pode, não pode), que só a nuvem grava e DESCE à loja (`sync-config`:
  'desce', recomeça do zero; `sync-daemon`: `VOLTA_DA_NUVEM`): a Escala do servidor da loja mostra as contagens no turno
  (a leitura da Escala muda — vai no `.zip`). As tabelas da 590 (`turno_oferecido_aviso`, `trabalhador_link`,
  `convocacao`, `convocacao_evento`) são `@cloud-only` e entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21 — por
  isso o `.exe`); o PIS entra nos dados pessoais (só nuvem). O `ConvocacaoModule` (a oferta, a convocação e a página
  `/t/<código>`) fica fora do servidor da loja (`edge-manifest.ts`). Sem efeito na loja até o presidente ligar o módulo
  `contratacao`.
- **Contratação, frente 3, fase 8: a conta do dia e o recibo (19/12; mig 591, só nuvem, depois da 589 e da 590) — depois do
  `.exe` 1.30.21; vale na nuvem com o deploy do merge; PEDE `.zip` + `.exe` (só pela lista do sync).** As tabelas da 591
  (`conta_do_dia`, `conta_do_dia_lancamento`, `conta_do_dia_evento`, `vale_transporte_do_turno`) são `@cloud-only` e entram no
  `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21 — por isso o `.exe`). O `ContaDoDiaModule` (Pessoas › Contratação ›
  Contas do dia, a rotina que faz a conta das marcações do ponto, o recibo pelo WhatsApp e "Suas contas" na página
  `/t/<código>`) fica fora do servidor da loja (`edge-manifest.ts`). A conta de um turno na loja com servidor espera ele falar
  com a nuvem depois do fim do turno: as marcações do ponto sobem pelo sync de sempre, sem mudança na loja. Modelo novo da
  Meta: `recibo_do_dia` (utilidade), pedido sozinho no 1º pagamento lançado. Sem efeito na loja até o presidente ligar o
  módulo `contratacao`.
- **A separação por empresa dentro do banco, etapas E1 (18/12) e E2 (19/12, #1788; sem migration) — depois do `.exe`
  1.30.21; desligada (desde a E3, acima, só a empresa em `RLS_EMPRESAS` liga, e só na nuvem) — o
  `.zip` e o deploy não mudam nada.** O caminho novo (`db/pool-com-empresa.ts`): o pool do papel sem bypass, a consulta
  solta numa ida só com a empresa do token (desde a E2: o `set_config` no mesmo lote do protocolo estendido; na E1 era uma
  transação curta em três idas), e a recusa antes de pegar conexão quando a empresa falta. A E2 traz o laboratório
  (`db/laboratorio-rls.lab.spec.ts`, pulado no CI) e o relatório com o portão aprovado em `docs/rls-multitenant.md`.
- **Peças de fora na correção publicada, dentro da mesma versão principal (19/12; sem migration) — depois do `.exe` 1.30.21;
  vale na nuvem com o deploy do merge; na loja, com o próximo `.zip` (só o `uuid`, que roda na API).** O
  `backend/package.json` pede, pela substituição de versão de cada pai (`overrides`), o `uuid` 11.1.1 sob o agendador do Nest
  e, só nas ferramentas de desenvolvimento e teste, o `glob` 10.5.0, o `webpack` 5.104.1 (com as peças que ele traz), o
  `tmp` 0.2.7 e o `picomatch` 4.0.4. Nenhuma peça com script de instalação; todas publicadas há mais de 3 dias.

- **O Electron e o Flutter vigiados no Console › Dependências (18/12; sem migration) — depois do `.exe` 1.30.21; vale na
  nuvem com o deploy do merge; o `.zip` não muda nada na loja (a vigia só roda na nuvem).** Duas fontes novas lidas todo dia:
  o índice de versões do Electron (as 3 linhas estáveis mais novas são as que recebem correção; a ponte do chat na linha 45
  está em dia) e a lista de versões do Flutter (só a estável atual recebe correção). A linha que sai da correção, ou o Flutter
  do PC abaixo da estável, vira "vencida", com o episódio e o e-mail à Diretoria da vigia de sempre.
- **Consertos pequenos da C6 (18/12; sem migration) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; na
  loja, com o próximo `.zip`.** O cardápio on-line mostra "Quem vende" (a razão social e o CNPJ) em "Informações da loja", e
  a resposta pública do cardápio passa a mandar só CNPJ no `documento` (nunca CPF) com a `razaoSocial` ao lado
  (`identidade-da-loja.ts`: a configuração fiscal da loja, a da empresa, o documento do cardápio). "(opcional)" ao lado da
  taxa de serviço de 10% na comanda e no caixa. Os modelos de POP de controle de pragas e de higienização da caixa-d'água, e
  −18 °C para o congelado guardado (−12 °C fica só no recebimento) nas sugestões de checklist e de documento. Dois avisos
  novos do Mister em "Pessoas e ponto", desligados de fábrica: a caixa do fiscal do trabalho (DET) toda segunda e o repasse
  do consignado dos empregados nos dias 10, 15 e 18 (`mister-lembretes-do-trabalho.ts`).

- **Os cabeçalhos de segurança da tela e a política completa em "só relatar" (18/12; mig 587, só nuvem) — depois do `.exe`
  1.30.21; vale na nuvem com o deploy do merge; na loja, com o próximo `.zip` (só os cabeçalhos que valem já).** Toda página,
  nos dois lados, passa a levar `object-src 'none'` e `base-uri 'self'` na política que vale (com a moldura negada, menos no
  cardápio), `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (câmera, microfone e localização só para
  a própria tela; pagamento, USB, serial, HID, bluetooth, MIDI e captura de tela para ninguém) e
  `Cross-Origin-Opener-Policy: same-origin-allow-popups`. Só no endereço da nuvem, a política completa (de onde vêm os
  programas, estilos, imagens, conexões e molduras) vai em `Content-Security-Policy-Report-Only`, com o relato em
  `POST /api/v1/csp/relato` (sem login, limite por IP só da rota, 204 sempre): a nuvem guarda só a contagem por dia, diretiva,
  origem do que saiu e primeira parte do caminho (`csp_relato`, mig 587 `@cloud-only`, teto de 300 linhas novas por dia).
  `npm run check:cabecalhos` (no `npm test` da tela) confere as regras página a página e que todo programa de fora carregado
  pelo código está no `script-src`.

- **O Next da tela vai da 15.5.29 para a 15.5.31, a versão de manutenção mais nova da linha 15 (18/12; sem migration) —
  depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge (`regem-web`); na loja, com o próximo `.zip` (a tela do
  servidor da loja é montada no pacote).** Só o `next` e as peças `@next/*` mudam no lock; nenhuma peça nova com script de
  instalação.

- **A auditoria com uma corrente por quem escreve, e a cabeça da corrente da nuvem (18/12; mig 586, nos dois lados) —
  depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; na loja, com o próximo `.zip` (e o `.exe` leva a linha
  nova do daemon).** Cada registro novo do log de auditoria leva a `cadeia` de quem o escreveu: `nuvem` na API da nuvem e
  `loja-<id>` em cada instalação do servidor da loja (escolhida na primeira gravação e mantida depois), com o número
  seguido e único dentro dela (índice único `tenant_id, cadeia, seq`) e a data da gravação dentro do resumo. A corrente
  da nuvem tem a cabeça em `audit_cadeia_cabeca` (travada na gravação; a conferência compara o fim da corrente com ela, e
  o elo tirado do fim aparece). Os registros de antes (sem `cadeia`) seguem conferidos elo por elo como antes. A tabela
  nova existe nos dois lados e só a nuvem grava nela: entra no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21) — a
  loja com o daemon antigo não é afetada, porque do lado dela a tabela fica vazia.

- **A cópia do pacote comum do Padrão DMS vai da 0.12.1 para a 0.13.0 (19/12; sem migration) — depois do `.exe` 1.30.21;
  vale na nuvem com o deploy do merge; na loja, com o próximo `.zip`.** Só acrescenta as peças dos agentes (quem pediu e o
  rastro nas chamadas entre produtos, o texto de terceiro marcado e a proposta com catálogo fechado), que nada usa ainda. O
  `docs/dms-manifesto.json` muda só o `x-dms-pacote`.

- **A cópia do pacote comum do Padrão DMS vai da 0.11.0 para a 0.12.1 (18/12; sem migration) — depois do `.exe` 1.30.21;
  vale na nuvem com o deploy do merge; na loja, com o próximo `.zip`.** A limpeza das mensagens de erro que vão ao hub passa
  a esconder também o CNPJ com letras (o CNPJ alfanumérico, a partir de 07/2026), com e sem pontuação. O kit de
  conformidade copiado ganha as versões publicadas até a 0.12.1 e o `docs/dms-manifesto.json` muda só o `x-dms-pacote`:
  nenhuma rota, permissão, aviso ou ferramenta muda para quem chama a API de integração.

- **Contratação, frente 1: a pré-entrevista pelo atendente do WhatsApp e a vaga CLT que nasce da Escala (18/12; migs 580 e
  581, só nuvem) — depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; PEDE `.exe`.** Tudo da frente é só da
  nuvem: as 7 tabelas novas (`pre_entrevista`, `candidato_decisao`, `contratacao_ajuste`, `vaga`, `turno_em_aberto`,
  `funcao_piso`, `acordo_coletivo`) são `@cloud-only` e entram no `SO_NUVEM` do `backend/edge/sync-daemon.mjs` (V21 — por
  isso o `.exe`: o daemon vai no instalador); os módulos `VagaCltModule` e `ContratacaoModule` ficam fora do servidor da
  loja (`edge-manifest.ts`), e o portão da pré-entrevista sai na hora no servidor da loja. Vai no `.zip` pelo código: o
  `ehDia` das regras da Escala confere a data pela ida e volta (30/02 passava e dava 500, ERR-1808) e o `divisorDaHora`
  novo nas mesmas regras (220 → 210 → 200) — a tela da Escala da loja usa a mesma cópia.

- **O e-mail à Diretoria quando uma dependência vence, e a versão do build no `/health` (17/12; #1767; mig 579, só nuvem) —
  depois do `.exe` 1.30.21; vale na nuvem com o deploy do merge; na loja nada muda além do campo novo no `/health` (com
  o próximo `.zip`).** O e-mail é só da nuvem (as rotinas saem na hora no servidor da loja e a 579 é `@cloud-only`). O
  `npm run build` grava `dist/impressao.json` (a impressão do código) também no pacote da loja: o `/api/v1/health` do
  servidor da loja passa a mostrar `versao`, sem mudar o `/ping` (o `saude-local.mjs` lê o `/ping`).

- **A preparação da empresa de avaliação do atendente repete no impasse (17/12; #1769; sem migration) — depois do `.exe`
  1.30.21; vale na nuvem com o deploy do merge; na loja nada muda (a avaliação é só da nuvem).** As 5 transações que
  montam e desfazem a loja de avaliação (`empresa-de-avaliacao.ts`) passam pelo `repetirNoImpasse` (V93): quando o
  Postgres derruba uma delas num impasse (40P01) ou numa falha de serialização (40001), ela volta inteira e é repetida,
  em vez de a rodada fechar como "a empresa de avaliação não ficou pronta". As cinco são idempotentes (gravam linhas de id
  fixo com `on conflict`, ou apagam e mudam só o que é da empresa de avaliação) e nada sai para fora antes do commit.

- **O 409 do CPF repetido dos dados pessoais sem o nome de quem é de fora da loja (17/12; #1770; sem migration) — depois
  do `.exe` 1.30.21; vale na nuvem com o deploy do merge; na loja nada muda (os dados pessoais são só da nuvem, rotas
  `@CloudOnly`).** Achado do vigia de código (15/12): o gerente da loja A que digitava, nos dados pessoais de alguém da loja
  dele, um CPF já cadastrado para uma pessoa da loja B recebia o nome dela (e, se inativa, "reative o cadastro dela").
  Agora o nome e a situação só vão a quem acharia a pessoa pela régua de loja da porta: o presidente vê a empresa inteira,
  e com a loja em uso só aparece quem é dela. Fora dela, a recusa diz "Este CPF já está no cadastro de outra pessoa da
  empresa, fora da sua loja. Fale com o presidente." (ERR-1803; V130 com o complemento e o `docs/verificacao-rapida.md`
  regerado).

- **A grade semanal da escala pedida sem data começa no dia da loja (17/12; #1772; sem migration) — depois do `.exe`
  1.30.21; vale na nuvem com o deploy do merge (conferido: o `/health` com a impressão da `main`, `a86c9ce2df12`); na loja
  nada muda na prática (a tela sempre manda a data e o Mister é da nuvem) — entra no próximo `.zip` por ser código do
  servidor.** O `GET escala/semana` sem `inicio` — o Mister chama assim, pelo mapa do Regem — usava o dia em UTC e, depois
  das 21h em São Paulo, devolvia a semana a partir do dia seguinte. Agora usa o `hojeISO()`, o dia no fuso da operação
  (ERR-1805, V46). Achado no levantamento da contratação intermitente.

- **O undici 8 no agente do servidor da loja com a nuvem, com o HTTP/1.1 de sempre (17/12; #1759, do Dependabot, refeito
  com a opção e o teste; sem migration) — depois do `.exe` 1.30.20; pede `.zip` E `.exe` (tocou o `edge/rede-regras.mjs`
  e a dependência do daemon: o `.zip` troca o conjunto inteiro, com os scripts do edge e o `node_modules`; o `.exe` deixa
  a instalação nova igual).** O undici 8 passou a oferecer o HTTP/2 por padrão; o
  agente agora diz `allowH2: false` nos dois níveis (`edge/rede-regras.mjs` e a cópia em
  `modules/edge/chamada-a-nuvem.ts`) — o do `connect` é o que vale para o conector que o daemon monta à parte. O
  `rede-nuvem.spec.ts` fala com um servidor TLS que aceita os dois: sem a opção sai HTTP/2; com ela, HTTP/1.1, no agente
  do painel e no conector do daemon; e as falhas de rede de verdade (abertura, recusa, prazo, conexão derrubada) caem
  na mesma regra de nova tentativa — o texto delas é o mesmo do undici 7. O undici 8 pede o Node 22.19 ou mais novo: a
  loja roda o 24.22.1 (`.exe` 1.30.19 e
  1.30.20; o `.exe` 1.30.21 leva o 24.24.0) e a nuvem o 24.24.0. O código só usa o agente próprio (nenhum despachante global), então a troca do
  despachante global do undici 8 não o alcança. **✅ No `.exe` 1.30.21** (17/12). **Na loja, depois do `.zip` (ou do `.exe`
  1.30.21):** a batida do sync (`conexoesNuvem`: as
  aberturas e as falhas da conexão com a nuvem em 30 min) igual à de antes. Ligar o HTTP/2 é decisão à parte, medida.

- **O Node 24.24.0 na nuvem e no CI, e a régua do Node do instalador (17/12; AG0, A24; sem migration) — depois do `.exe`
  1.30.20; vale na nuvem com o deploy do merge (a API e a tela trocam de imagem); o servidor da loja só com o `.exe`.** As
  quatro linhas `FROM` (`node:24.24.0-alpine`) e o CI (`'24.24.0'`) sobem para a versão do boletim de segurança do Node de
  07/12/2026, que traz também a correção do de 10/11/2026. As mínimas de cada linha (22.24.0, 24.24.0 e 26.15.0) estão no
  `versao-do-node.spec.ts` e no `preflight-release.mjs`, e o teste confere que as duas tabelas são a mesma. **No próximo
  `.exe`:** a pasta `backend/edge/bundle/node` com o Node 24.24.0 (Windows x64, o `.zip` de nodejs.org, conferindo o
  `SHASUMS256.txt`, como no `COMPILAR-INSTALADOR.md`) — o preflight passa a exigir. **✅ No `.exe` 1.30.21** (17/12; o `.zip`
  conferido pelo `SHASUMS256.txt`; o 24.22.1 e a pasta velha `node-v24.18.0` saíram da `bundle`). O `.zip` não troca o Node da loja. O
  Console › Dependências passa a vigiar o índice oficial do Node (a fonte `node-versoes`, só na nuvem): a correção nova de
  uma linha aparece como mudança, e o Node da API abaixo da correção da linha dele fica "vencida ou vencendo".

- **As bibliotecas da API: a assinatura da NFC-e, a validação das entradas, a senha e os cabeçalhos de segurança (17/12;
  #1762 e #1764, do Dependabot — o #1764 junta os #1763, #1760 e #1761; sem migration) — depois do `.exe` 1.30.20; vale na
  nuvem com o deploy do merge e pede `.zip` (o `node_modules.tar` da API leva as versões novas; o edge e o daemon não
  mudaram).** `xml-crypto` 6.4.0 (a assinatura da NFC-e: as correções da canonização da 6.3.2 e da 6.3.3 e os avisos do que
  a 7.0 vai recusar; o teste que refaz o digest e confere a assinatura sem a biblioteca passou), `class-validator` 0.15.1 (a
  validação dos corpos; a única quebra declarada é no `@IsIBAN`, que a API não usa), `bcryptjs` 3.0.3 (versão principal: a
  senha nova sai com o prefixo `$2b$`, as antigas continuam valendo, e o servidor da loja ainda sem o `.zip` confere as novas
  — o 2.4.3 aceita `a`, `b` e `y`) e `helmet` 9.0.0 (versão principal: só passa a recusar configuração inválida e pede o Node
  22; a API usa os padrões). O `undici` 8 (#1759) ficou de fora: liga o HTTP/2 por padrão e muda o despachante global, no
  agente que o servidor da loja usa para falar com a nuvem — vem com plano e teste na loja. Deploy do #1762 conferido: a API
  trocou de contêiner às 04:51 e voltou com o banco. Sem `.exe`.

- **Os ícones da tela no lucide-react 1.91 (17/12; #1756, do Dependabot; versão principal, 0.417 → 1.91; sem migration) —
  depois do `.exe` 1.30.20; vale na nuvem com o deploy do merge e pede `.zip` (o `web.tar`).** A 1.0 tirou os ícones de
  marca (a tela não usa nenhum) e passou a esconder do leitor de tela o ícone sem `aria-*`, `role` ou `title` nas props: só
  os decorativos; nenhum ícone da tela leva `<title>` como filho. O CI passou e os 48 roteiros de tela rodaram no PC contra
  o build do PR: tudo certo, menos duas conferências do console do atendente que liam o texto antes de a lista chegar
  (passaram ao rodar de novo; agora esperam o texto pelo `textoChega`). Tela nova no ar às 03:30. Sem `.exe`.

- **O tailwind-merge 2.6.2 (17/12; #1755, do Dependabot, grupo `tela`; sem migration) — depois do `.exe` 1.30.20; vale na
  nuvem com o deploy do merge e pede `.zip` (o `web.tar`).** Só a correção da peça que junta as classes do Tailwind; a
  versão principal (3) vem num plano à parte, junto com o Tailwind 4. Tela nova no ar às 02:29. Sem `.exe`.

- **As bibliotecas da API: o banco, o tempo real, a assinatura da NFC-e e o mDNS da loja (17/12; #1757, do Dependabot,
  grupo `api`; sem migration) — depois do `.exe` 1.30.20; vale na nuvem com o deploy do merge e pede `.zip` (o
  `node_modules.tar` da API leva as versões novas; o edge e o daemon não mudaram).** `pg` 8.23.1 e os tipos dele, `socket.io`
  4.8.4 (o tempo real), `node-forge` 1.4.5 (a assinatura da NFC-e e o certificado da loja pelo `gen-cert.mjs`),
  `bonjour-service` 1.4.4 (o anúncio do `regem.local` na rede da loja), `@nestjs/throttler` 6.8.0 (o limite de chamadas) e
  `stripe` 22.6.2, sem trocar versão principal. Deploy conferido: a API trocou de contêiner às 02:22, voltou com o banco e
  o aperto de mão do tempo real respondeu. Sem `.exe`.

- **As bibliotecas da tela: o desenho das áreas no mapa, o tempo real e as do build (17/12; #1750, do Dependabot, grupo
  `tela`; sem migration) — depois do `.exe` 1.30.20; vale na nuvem com o deploy do merge e pede `.zip` (o `web.tar` leva as
  versões novas; a API, o edge e o daemon não mudaram).** `@geoman-io/leaflet-geoman-free` 2.20.9 (desenhar a área de
  entrega no mapa), `socket.io-client` 4.8.4 (o tempo real), `autoprefixer` 10.7.1 e `postcss` 8.5.35 (o CSS do build) e os
  tipos (`@types/react`, `@types/leaflet`). Os 48 roteiros de tela rodaram no PC contra o build do PR: tudo certo, menos uma
  conferência de foco do KDS que olhava antes do `setTimeout` da tela (passou ao rodar de novo; os roteiros agora esperam o
  foco pelo `focoChega`). Sem `.exe`.

- **O Electron da ponte do chat na 45.7.0 (17/12; #1749, do Dependabot, grupo `ponte`; sem migration) — depois do `.exe`
  1.30.20; pede `.exe` (a ponte vai só no instalador; o `.zip` não a leva).** As correções do Chromium e do V8 da linha 45,
  sem trocar a versão principal; só o `package.json` e o `package-lock.json` da `ponte-chat/` mudaram. **✅ No `.exe`
  1.30.21** (17/12). Antes do corte, a ponte aberta no PC da compilação pelo `npm run observar` (`electron . --so-observar`,
  Electron 45.7.0, 30 s): subiu com a janela "Regem · Ponte do chat — Só observando (sem nuvem)", sem erro, e fechou limpa.
  O único aviso foi o `safeStorage.isEncryptionAvailable` marcado como obsoleto (usado em `ponte-chat/src/configuracao.js` e
  `src/fila-em-disco.js`): trocar pelo `isAsyncEncryptionAvailable` antes de uma versão do Electron que o tire. O iFood e a
  99 de verdade se conferem na loja, depois da instalação — o CI roda só os testes dela.

- **As bibliotecas da API e da tela nas versões corrigidas mais novas, sem trocar versão principal (16/12; ramo
  `fix/dependencias-a23`; sem migration) — depois do `.exe` 1.30.20; pede `.zip` (o `node_modules.tar` da API e o `web.tar`
  da tela levam as versões novas; o edge e o daemon não mudaram).** O `npm audit fix` sem `--force`, só com versões
  publicadas há pelo menos 3 dias (`--before`); os `package.json` não mudaram, só os `package-lock.json`. Na API, o que roda:
  `ws` 8.23.2, `engine.io` 6.6.13 e `socket.io-adapter` 2.5.9 (o tempo real), `semver` 7.8.6 e `node-forge` 1.4.4 (a
  assinatura da NFC-e e o certificado da loja); o resto é ferramenta de teste e de build (`jest` 30.5, `ts-jest` 29.4.15). Na
  tela, o `engine.io-client` 6.6.9 (o tempo real) e o `ws` 8.23.2; o resto é de build. Sem `.exe`.

- **A senha da autorização por clique na trava comum, contada na pessoa (16/12; ramo `fix/ag0-3c-trava-clique`; sem
  migration) — depois do `.exe` 1.30.20; SÓ NUVEM: vale no deploy do merge e não pede `.zip` (o código vai junto no próximo,
  sem efeito na loja).** A página em que o presidente autoriza um aplicativo confere a senha pela trava comum
  (`common/trava-da-senha.ts`, mig 578), contada na pessoa na porta da confirmação com senha (a mesma conta da troca da
  própria senha e da senha do gestor que ela pede). A régua não muda (5 erradas em 15 min travam 15 min), nem as respostas
  (422 com quantas faltam, 423 com o prazo) e a auditoria. A `integracao_autorizacao_trava` (mig 336) fica sem uso. Sem
  `.exe`.

- **O CNPJ com letras (alfanumérico) aceito em todo o Regem (16/12; ramo `fix/ag0-bloco4`; sem migration) — depois do `.exe`
  1.30.20; pede `.zip` (a API e a tela do servidor da loja; o edge e o daemon não mudaram).** A regra única em
  `common/cnpj.ts` (a tela espelha em `lib/br.ts`): o CNPJ de 14 posições com letras nas 12 primeiras e os 2 dígitos
  verificadores pela conta da Receita (ASCII − 48), guardado sem a pontuação e em maiúscula; o numérico continua igual. Passam
  a aceitar o criar conta, o CNPJ da empresa, os fornecedores (e a busca), a Configuração fiscal, o certificado A1, o boleto e
  a nota lidos pelo Mister, o cadastro de fornecedor pela conversa, os cliques do DMS Graph e do Orzuni, o documento do cliente
  dos canais e do totem; os limpadores de dado pessoal escondem também o CNPJ com letras. **A NFC-e ainda não** (leiaute da NT
  2026.004, vigência a confirmar — `docs/cupom-fiscal.md`, P28): o emitente com letras recusa a emissão com o motivo, e o
  cliente com CNPJ com letras não vai na nota (o cardápio, o atendente e o painel recusam na hora, com o motivo). Sem `.exe`.

- **A trava por conta nas senhas e o segundo fator obrigatório no console da distribuição (16/12; ramo `fix/ag0-bloco3`;
  mig 578, LOJA E NUVEM) — depois do `.exe` 1.30.20; pede `.zip` (a API e a tela do servidor da loja; o edge e o daemon não
  mudaram — a `senha_tentativa` não tem `tenant_id` e fica fora da varredura do sync, como a `sessao_encerrada`).** A **578**
  vai para a NUVEM ANTES do merge; na loja, chega com o `.zip` (sem a tabela, a senha é conferida como antes, com o aviso no
  log). O login (nuvem e servidor da loja) e a conta que instala ou autoriza o servidor da loja travam a conta por 15 min
  depois de 10 senhas erradas seguidas (a recusa genérica de sempre; a falha na auditoria); a troca da própria senha e toda
  "senha do gestor" (cancelar, reabrir, despachar sem estações, sangria, liberar a tela do KDS, entrega sem o código, a parte
  recebida por fora da maquininha…) travam para quem pede depois de 5 erradas em 15 min, por 15 min (423 com o prazo); o
  console da distribuição (só nuvem, vale no deploy do merge) pede o segundo fator sempre — quem ainda não o tem cadastra na
  própria entrada — e registra a senha e o código errados na auditoria da distribuição. Sem `.exe`.

- **"NÃO É DOCUMENTO FISCAL" no papel que não é a nota, e sem "Inutilizar" no AC, na BA e em SP (16/12; ramo
  `fix/ag0-bloco1`; sem migration) — depois do `.exe` 1.30.20; pede `.zip` (servidor e tela; o edge e o daemon não
  mudaram).** (1) A via do cliente do balcão e do totem, a via do delivery e a comanda do entregador trocam "Este documento
  nao tem valor fiscal" por "NÃO É DOCUMENTO FISCAL", sempre em negrito e na linha dele (o campo fica fixo nos perfis do
  cliente; o perfil gravado pela loja não o esconde); a via sem perfil e o cupom pelo navegador também. A térmica com página de
  código imprime o acento; sem ela, sai "NAO E DOCUMENTO FISCAL". (2) `POST /fiscal/inutilizar` recusa com 422 no Acre, na
  Bahia e em São Paulo (NT 2023.002 v1.02, serviço desligado desde 11/11/2026), e a tela de notas tira o botão com o motivo.
  Na mesma PR, só na nuvem: o resumo e as ideias da semana do Mister com espaço para o texto inteiro, e o relatório que não
  sai vira aviso ao suporte da DMS.

- **Os dados pessoais do colaborador e o domingo das empregadas na Escala (15/12; ramo `fix/escala-domingo-quinzenal`;
  migs 576, SÓ NUVEM, e 577, LOJA E NUVEM) — depois do `.exe` 1.30.20; pede `.zip` E `.exe` (o `sync-daemon.mjs` e o
  `sync-config.ts` mudaram: a tabela nova que desce e a só-nuvem classificadas).** A contabilidade da loja piloto mandou seguir
  o art. 386 da CLT: para as empregadas, a folga num domingo pelo menos 1 vez a cada 2 semanas. A **576** (`colaborador_dados_pessoais`:
  CPF, sexo e nascimento; só nuvem, não sincroniza) e a **577** (`colaborador_regra_trabalho`: o sinal `domingo_quinzenal`, gravado
  só pela nuvem, DESCE ao servidor da loja) vão para a NUVEM ANTES do merge; a 577 chega à loja com o `.zip` (o daemon antigo
  pula a tabela que ainda não existe e não anda o cursor; com o `.zip`, o histórico desce inteiro — `TABELAS_DESDE_ZERO`).
  As rotas `GET`/`PUT /colaboradores/:id/dados-pessoais` são `@CloudOnly` (no servidor da loja, a tela diz que se informam pelo
  Regem na internet); a escala da loja avisa o 2º domingo da empregada assim que o sinal desce. Cadastros › Colaboradores ganha a
  parte "Dados pessoais" (presidente e gerente) e o "Gerar escala" mostra a prévia com o sinal. No servidor da loja: o `.zip` leva
  a tela, a API (a escala lê o sinal) e a 577; o `.exe` leva o daemon com a classificação nova (sem ela, a reinstalação TRAVA ao
  achar a `colaborador_regra_trabalho` com dado — por desenho). **✅ No `.exe` 1.30.21** (17/12: a 577 e o daemon com a
  classificação nova).
- **A Escala com a jornada de 42 horas e 2 folgas por semana (14/12; ramo `fix/escala-42h-2-folgas`; sem migration) —
  depois do `.exe` 1.30.20; vai no `.zip` (a API e a tela do servidor da loja); a nuvem vale no deploy do merge.** A
  Emenda Constitucional 141/2026 começa em 16/12/2026: as regras da escala (`common/regras-escala.ts`, com a cópia da tela
  em `lib/regras-escala.ts`) passam a contar pela DATA — 44 h e 1 folga até 15/12/2026, 42 h e 2 folgas até 15/12/2027,
  40 h depois (a semana e o mês da virada somam o limite de cada dia: 42h34 em 14–20/12/2026). O teto do dia e o intervalo
  contam as horas trabalhadas, sem a pausa (5x2: 8h24); a 6x1 e a 5x1 saem da geração para dias a partir de 16/12/2026 (o
  servidor recusa com o motivo); avisos novos da semana acima do limite (na 12x36, a média do mês), da semana com menos de 2
  folgas, da folga curta (24 h + as 11 h entre jornadas), de 7 dias seguidos, do 3º domingo seguido sem folga e dos dois
  turnos no mesmo dia (almoço e jantar não barram mais como "descanso < 11 h"); a geração conta o que a pessoa já tem na
  escala; o dia removido volta ao gerar de novo; a troca de pessoa e a troca de horário conferem o horário de verdade e os
  vizinhos; o "Gerar escala" mostra o texto dos avisos e o Mister diz os avisos da troca de turno. Junto: a pessoa de outra
  empresa não entra na escala (ERR-1784); a API da escala aceita só datas de 2000 a 2099 (ERR-1785). ERR-1783 a ERR-1787.
  Sem `.exe`: não toca o edge nem o sync. **A conferir em 16/12:** o resultado do STF (`INICIO_42H` e o teto de 8h24 nos
  dois arquivos, se mudar).
- **A loja sem endereço no mapa não trava mais o "Entrar na fila" do app do entregador (12/12; ramo
  `fix/fila-loja-sem-coordenadas`; sem migration) — depois do `.exe` 1.30.20; só a nuvem: o controlador do entregador é
  `@CloudOnly()` e o app fala com `api.dmsregem.com`, então vale no deploy do merge; no servidor da loja o código vai junto
  no próximo pacote, sem efeito lá.** Achado ao preparar o vídeo da Play (ERR-1782, LIC-564 de novo): com a linha do
  `cardapio_config` sem `end_lat`/`end_lng`, o `Number(null)` virava 0 e a loja ia para o ponto 0,0 — a cerca de 150 m
  respondia "Você precisa estar na loja para entrar na fila (você está a ~5.000.000m)" de qualquer lugar, e o roteiro de
  várias paradas partia do mesmo 0,0. Agora o `coordenadaDoCadastro` (vazio, metade, fora do mapa ou 0,0 = sem endereço) é
  o leitor comum: o `centroDaLoja` passa por ele, a fila usa o `centroDaLoja` e o roteiro mantém a ordem dos pedidos quando
  a loja não tem endereço. A loja com endereço continua exigindo os 150 m. `fila-loja-sem-coordenadas.spec.ts` (10 casos; 4
  reprovavam no código antigo).
- **O aviso de localização do entregador separa o envio durante as entregas das leituras de uma vez, e a `/privacidade`
  diz o mesmo (12/12; ramo `fix/entregador-aviso-localizacao`; sem migration) — só app e a tela: nada vai no `.zip` nem no
  `.exe`; vai no `.aab` do entregador 0.1.0+23 (no lugar do 0.1.0+22, que não chegou a subir).** Um revisor achou antes do
  envio à Play: o aviso antes da permissão dizia "Fora das entregas, a sua localização não é enviada", e o "Entrar na fila"
  lê a posição uma vez e manda ao servidor sem entrega nenhuma; a política "Dados do usuário" da Play pede que a divulgação
  descreva os dados e como são usados e compartilhados, sem informação enganosa (ERR-1781, LIC-910). Agora o aviso "Como o
  app usa a sua localização" tem duas partes, cada uma com o nome anunciado como título ao leitor de tela: "Durante as
  entregas" (a cada 10 s, mais ou menos, inclusive com a tela apagada, com o aviso "Entrega em andamento"; a loja, o
  cliente, o aviso de chegada e a 99 nos pedidos da 99 que a loja entrega) e "Uma vez, quando você toca" (com o app aberto:
  a fila, a rota, mandar a posição ao cliente e o "Concluir entrega" sem código); a barra de rolagem fica à vista. A
  `/privacidade` diz o mesmo, com os nomes dos botões da tela, a rota e a 99. `test/aviso_cobre_cada_leitura_test.dart`
  amarra cada `LocationSender.posicaoAtual(`/`iniciar(` do código à frase do aviso e à política (uma leitura nova reprova —
  provado com um arquivo falso); V172 ampliada. Conferido no PC (os apps não estão no CI): entregador `flutter analyze` sem
  aviso, `flutter test` 37 de 37; frontend `npm run build` e `npm test` verdes. A captura 05 da Play foi refeita e trocada na
  pasta e na página da loja do Play Console (salva para o próximo envio à revisão).
- **Pacotes da Play do entregador 0.1.0+23 — GERADOS em 12/12/2026 13:12–13:23 do commit `247a0d9c` do ramo (em dia com a
  `origin/main` `590bae94`; o código do app é o mesmo que entra no merge)**, numa worktree, pela fila (`vez`); nenhum
  enviado (o envio à Play é do dono). **`.aab` 0.1.0+23 (PLAY):** `flutter build appbundle --release` com o
  `key.properties` e o `upload.jks` copiados do `C:\Regen\app-entregador\android` e apagados no fim; no manifesto,
  versionCode 23, versionName 0.1.0, alvo SDK 36; o `keytool` mostra o mesmo assinante do `.aab` 0.1.0+22 (a chave de envio); 62.363.979
  bytes, SHA-256 `e4b3b4bea37c66c13b6f2e8fdac0d79800fab75819dfe66514495e836f048b43`. **APK TESTE 0.1.0+23** (instalação
  direta, a chave de debug do PC): `aapt2` versionCode 23, alvo 36, sem `ACCESS_BACKGROUND_LOCATION`; 70.224.546 bytes,
  SHA-256 `117d7d8547c3ccab9d79725dfe9ad94e5d4be43a90276122bf60f47417dc4814`. O `.aab` e o APK
  TESTE 0.1.0+22 e o arquivo de textos da 22 nunca subiram: foram para a subpasta "Versões antigas (não enviar)", com a
  captura 05 antiga. Os textos da Play da 23 (notas, declaração do serviço em primeiro plano, roteiro do vídeo) em
  "Textos da Play - Regem Entregador 0.1.0+23.txt", na mesma pasta `OneDrive\Documentos\Regem - apps na Play (11-12)\`.
- **A política de privacidade DENTRO dos dois apps e a `/privacidade` com o que a Play declara (12/12; PR #1733,
  `bd1b4a74`; sem migration) — só apps e a tela: nada vai no `.zip` nem no `.exe`; vai no `.aab` do
  entregador 0.1.0+22 (no lugar do 0.1.0+21, que não chegou a subir) e no `.aab` do atendimento 1.2.2+5 (o APK TESTE 1.2.2+5
  de 12/12 cedo foi refeito com o link).** A política do Google ("Dados do usuário") pede a política no campo do Play Console
  E dentro do app, e nenhum dos dois apps tinha o link (ERR-1779, LIC-909). Agora o botão "Política de privacidade" abre
  `https://app.dmsregem.com/privacidade` (o mesmo endereço do console; sem navegador, um aviso com o endereço escrito): no
  atendimento, no "Primeira vez neste aparelho", no "Quem vai atender?" e na aba "Eu"; no entregador, na entrada, no fim da
  tela inicial e no aviso "Localização durante a entrega" (o aviso continua inteiro). A página `/privacidade` passa a citar
  o Messenger do Facebook e o chat dos pedidos do iFood e da 99 no atendimento (texto, foto e áudio; no Messenger, o nome do
  perfil), a identificação do aparelho pareado e a Meta com o Messenger — o que a "Segurança dos dados" do atendimento
  declara. Conferido no PC (os apps não estão no CI): atendimento `flutter analyze` sem aviso, `flutter test` 59 de 59 (+1
  pulado de propósito; o rótulo medido em 320, 360 e 412 dp com a letra normal e a 130%, com a Roboto); entregador `flutter
  analyze` sem aviso, `flutter test` 33 de 33. A tela entrou no ar no deploy do merge (12/12 08:24, conferida na página
  publicada).
- **Pacotes da Play — GERADOS em 12/12/2026 08:22–08:28 da `origin/main` `bd1b4a74` (depois do #1733)**, numa worktree,
  pela fila (`vez`); nenhum enviado ainda (o envio à Play é do dono). **`.aab` do entregador 0.1.0+22 (PLAY):** `flutter
  build appbundle --release` com o `key.properties` e o `upload.jks` copiados do `C:\Regen\app-entregador\android` e
  apagados no fim; no manifesto, versionCode 22, versionName 0.1.0, alvo SDK 36; o `keytool` mostra o mesmo assinante do
  `.aab` 0.1.0+21 (a chave de envio); 62.194.215 bytes, SHA-256
  `2d5c0f79063eb65a2e3c5ff96ecca3e49cf528f1fcf2037c391b5af304fc983a`. O `.aab` 0.1.0+21 (de 12/12 05:34, 62.192.451 bytes,
  SHA-256 `6238a3188e9a724cba2df2b3f02b4a77081f42f43fecbff4532005c125273641`) e o APK TESTE 0.1.0+21 nunca subiram: foram
  para a subpasta "Versões antigas (não enviar)". **APK TESTE do entregador 0.1.0+22** (instalação direta, a chave de debug
  do PC): `aapt2` versionCode 22, alvo 36, sem `ACCESS_BACKGROUND_LOCATION`; 69.913.250 bytes, SHA-256
  `9fd0adc055a8881a3541ae51be7f9863965ca359bbb32db897098428bdd848bd`. **APK TESTE do atendimento 1.2.2+5, refeito com o
  link** (a chave de debug do PC, instala por cima do 1.2.1+4): `aapt2` versionCode 5, alvo 36, só INTERNET,
  POST_NOTIFICATIONS e VIBRATE; 52.716.186 bytes, SHA-256 `d40ff335c4b7679633aca8148b6e31bc4d855cda8214656ed612835a90f0bc5b`
  (no lugar do de 12/12 07:48, sem o link: 52.716.086 bytes, SHA-256
  `b2106b3c4d5bd9a9a31c2c1a85f9514f76cfed0d0b3136c8bafd682fb7e8d962`). Os três em
  `OneDrive\Documentos\Regem - apps na Play (11-12)\`. O `.aab` do atendimento espera a chave de envio dele (o roteiro
  "Criar a chave de envio do Regem Atendimento.ps1", na mesma pasta, é do dono).
- **App de atendimento 1.2.2+5 para a Google Play: os botões cabem no celular estreito, o ícone adaptável e as imagens da
  Play (12/12; ramo `fix/atendimento-botoes-estreitos`; sem migration) — só app: nada vai no `.zip` nem no `.exe`; vai no
  `.aab` 1.2.2+5 da Play (e no próximo APK).** As capturas da Play mostraram a barra do caso com "Resolve / r" em duas
  linhas e "Aguarda" cortado, e o teclado do PIN com "Apaga / r", num celular de 360 dp (a 320 dp, "Pegar" em 3 linhas): a
  margem de 24 dp de cada lado do Material 3 com a letra 15 do tema. Agora os botões que dividem a linha (Pegar · Passar ·
  Aguardar/Voltar · Resolver, o teclado do PIN e "Voltar / Mudar o nível") têm margem curta e o rótulo encolhe em vez de
  quebrar (`RotuloQueCabe`, `lib/tema.dart`); `test/botoes_estreitos_test.dart` mede cada rótulo em 320, 360 e 412 dp com a
  letra normal e a 130% (falha no código antigo; ERR-1778). O ícone adaptável do Android 8+ (`mipmap-anydpi-v26`, fundo
  navy, a frente e a versão de uma cor do Android 13+); o ícone antigo fica para os Androids anteriores. A arte de origem (o
  ícone de 512 e a imagem de destaque da Play) em `app-atendimento/arte/`, e as capturas da Play dos dois apps saem dos
  testes `capturas_play/` (as imagens, fora do git: `play-imagens/`, `app-*/arte/saida/`). Conferido no PC (os apps não
  estão no CI): atendimento `flutter analyze` sem aviso, `flutter test` 56 de 56 (+1 pulado de propósito), as 6 capturas;
  entregador `flutter analyze` sem aviso (os 4 avisos eram do arquivo das capturas), `flutter test` 29 de 29, as 6 capturas.
  O entregador não tem botões lado a lado (conferido): não muda. Regra nova V172 na verificação rápida.
- **Ícone do Regem Entregador com a marca e a política com a localização certa (12/12; ramo `feat/entregador-icone-play`;
  sem migration) — vai junto do `.aab` 0.1.0+21 da Play.** O app ainda usava o ícone padrão do Flutter (o "F" azul): agora o R
  em órbita da marca com um alfinete de mapa no lugar do nó, nos `mipmap-*` (cantos redondos, como o do atendimento), no ícone
  adaptável do Android 8+ (`mipmap-anydpi-v26`, fundo navy) e na versão de uma cor só do Android 13+. A arte de origem (SVG,
  a imagem de destaque da Play e o roteiro que gera os tamanhos) fica em `app-entregador/arte/`. A política de privacidade
  (`/privacidade`) dizia "localização aproximada": o app manda o GPS na entrega em andamento, ao entrar na fila e ao finalizar,
  o cliente vê o entregador no link de acompanhamento quando o pedido dele é a próxima entrega, e pelo WhatsApp só com o
  "compartilhar minha posição" — o texto agora diz isso (a ficha de segurança dos dados da Play declara o mesmo). A tela sobe no deploy do merge; o ícone vai no próximo APK/`.aab` do entregador.
- **Os dois apps prontos para a Google Play (11/12; ramo `feat/apps-play-store`; sem migration) — depois do `.exe` 1.30.20.**
  **Entregador 0.1.0+21:** alvo SDK 36 (a Play exige desde 31/08/2026) e sem `ACCESS_BACKGROUND_LOCATION` — a localização vai
  pelo serviço em primeiro plano, que só começa com o app na tela (no Android 14+, começar por trás sem a permissão "o tempo
  todo" derruba o app); o aviso "Localização durante a entrega" antes do pedido do sistema (a divulgação em destaque que a
  Play pede): "Agora não" não insiste na volta automática, o toque mostra de novo; o pulso de 12 s nunca pergunta; o envio que
  caiu volta a abrir (antes ficava parado até reabrir o app); o fim das listas com o respiro da barra de gestos (alvo 35+
  desenha de ponta a ponta, LIC-152); geolocator 14.2.0. **Atendimento:** o app não muda (já no alvo 36, com SafeArea).
  **Assinatura (os dois):** o `.aab` da Play (`flutter build appbundle`) assina com a chave de envio de `android/key.properties`
  + o `.jks` (fora do git; sem eles o build para com a mensagem); o APK de instalação direta continua com a chave de debug do
  PC (instala por cima). **APK de TESTE do entregador 0.1.0+21** (para conferir no celular antes do `.aab`, não é release):
  `flutter analyze` sem aviso, `flutter test` 29 de 29, `apksigner` com a chave de debug, `aapt2` versionCode 21, alvo 36, sem
  `ACCESS_BACKGROUND_LOCATION`; 69.843.477 bytes, SHA-256 `45da4724907f06d378b8be7fc16f20160f9842f5fbfaf51c84e3f9621315e178`;
  cópia em `OneDrive\Documentos\Regem - apps na Play (11-12)\`. **A nuvem (no deploy do merge):** a variável
  `PLAY_REVISAO_ATENDIMENTO=0NNNNN:<id do aparelho>` do `regem-api` dá ao revisor do Google um código de pareamento fixo do app
  de atendimento — começa com 0 (os gerados vão de 100000 a 999999, nunca colidem), não vence nem se gasta e devolve sempre o
  mesmo segredo; só aparelho `atendimento` ativo e não revogado; auditado (`terminal_pareado`, `revisaoDaPlay: true`); sem a
  variável nada muda (`docs/configuracao.md`). Vai no `.zip` sem efeito na loja (o servidor da loja ignora a variável).
- **APK "Regem Atendimento" 1.2.1+4 — GERADO em 11/12/2026 22:11 a pedido do dono** ("vamos atualizar os dois"), da
  `origin/main` `043ec2f2` (depois do #1727) numa worktree: `flutter analyze` sem aviso, `flutter test` 51 de 51 (+1 pulado de
  propósito), `flutter build apk --release`. Leva a foto na conversa — ver (#1726) e mandar pela câmera ou galeria (#1727).
  `apksigner verify`: 1 assinante, a chave de debug do PC (`CN=Android Debug`, SHA-256 `5a88c94f…e83ee88e4`, a mesma do 1.2.0+3 —
  instala por cima, sem parear de novo); `aapt2`: `com.dmsregem.regem_atendimento`, versionCode 4, versionName 1.2.1, alvo SDK
  36, "Regem Atendimento". 52.668.538 bytes, SHA-256 `1534830ab7c48ff28f8f74a66f036528f5a7ad3d3d5c4b14162a208b0b92561d`. Caminho:
  `C:\Regen\app-atendimento\build\app\outputs\flutter-apk\app-release.apk` (no lugar do 1.2.0+3 de 01/12).
- **APK "Regem Entregador" 0.1.0+20 — GERADO em 11/12/2026 22:05 a pedido do dono** ("vamos atualizar os dois"), da
  `origin/main` `043ec2f2` com o `pubspec` em `0.1.0+20` (este PR): `flutter analyze` só com os 5 avisos antigos (`info`),
  `flutter test` 21 de 21, `flutter build apk --release`. Leva o cartão "A acertar com a loja" (AE-12, #1691). `apksigner
  verify`: 1 assinante, a chave de debug do PC (a mesma do 0.1.0+19, decisão do dono de 07/12 — instala por cima sem perder a
  fila offline); `aapt2`: `com.dmsregem.regem_entregador`, versionCode 20, versionName 0.1.0, alvo SDK 34, "Regem Entregador".
  69.810.241 bytes, SHA-256 `c878a16d98220eea2dd45006a8a71df97f7b7f649e9d45c8e713b2fb35146851`. Caminho:
  `C:\Regen\app-entregador\build\app\outputs\flutter-apk\app-release.apk` (no lugar do 0.1.0+19 de 07/12). ⚠️ Alvo SDK 34: serve
  para instalação direta; a Play exige o 36 desde 31/08/2026 — muda junto da ida à Play.

- **O papo fora do assunto no atendente virtual (12/12; aplicado sem protótipo, com as recomendações; ramo
  `feat/atendente-fora-do-assunto`; mig 575, só nuvem) — depois do `.exe` 1.30.20.** O atendente se despede com a verdade na 3ª
  mensagem seguida fora do assunto e, dali em diante, só responde quando o cliente volta à loja (conferência leve com IA).
  **A nuvem:** vale no deploy do merge — o atendente roda só na nuvem; a migration 575 entra antes do merge. **Vai no `.zip`** —
  a tela da loja: o ajuste "Papo fora do assunto" em Delivery › Configurações › Atendimento › "Assuntos que não são pedido" e o
  bloco "Papo fora do assunto" no Desempenho do atendente; a loja que ainda não atualizou segue com o padrão (a 3ª mensagem),
  mudado só pela tela nova. Nada pede `.exe` nem APK.
- **A foto na conversa do WhatsApp — MANDAR, a tela e o app (11/12; Fase 2 do protótipo `regem-foto-na-conversa.html`, FC-1 a
  FC-7 aprovadas; ramo `feat/foto-mandar`; sem migration) — depois do `.exe` 1.30.20.** A rota nova `POST whatsapp/enviar-foto`
  (presidente, gerente e supervisão): na API oficial sobe a foto à Meta e manda com a legenda, conferindo no servidor a janela
  de 24 h; pela conexão por QR Code (Evolution), `sendMedia`; mandada, o robô fica calado na conversa como depois do texto.
  **A nuvem:** vale no deploy do merge. **Vai no `.zip`** — o 📎 na tela da loja (Delivery › WhatsApp e a conversa do caso:
  escolher, colar ou arrastar → a prévia com a legenda) e a rota no servidor da loja, que repassa a foto à nuvem (prazo de
  60 s); a loja que ainda não atualizou não tem o 📎. **O APK "Regem Atendimento" 1.2.1+4** (o mesmo da Fase 1, GERADO em
  11/12 — acima) leva o 📷 — câmera ou galeria → a prévia; o `image_picker` entrou no app e o manifesto declara o app de câmera.
  Nada pede `.exe`.
- **A foto do cliente na conversa do WhatsApp — VER, a tela e o app (11/12; Fase 1 do protótipo `regem-foto-na-conversa.html`,
  aprovado com as recomendadas FC-1 a FC-7; ramo `feat/foto-na-conversa`; sem migration) — depois do `.exe` 1.30.20.** A leitura
  da foto pela Meta já está na nuvem desde a #1719; esta põe o motivo em português (a foto que passou dos 7 dias da Meta, a Meta
  fora do ar) — **a nuvem:** vale no deploy do merge, e nos PCs da loja a tela antiga já mostra o motivo, porque o servidor da
  loja repassa a foto à nuvem. **Vai no `.zip`** — a tela nova na loja (a miniatura com a legenda, ampliar, "Baixar a foto", o
  "tentar de novo" só quando adianta). **Pede o APK "Regem Atendimento" 1.2.1+4** (o mesmo APK leva o "Mandar foto" da Fase 2, acima) — o app mostra a foto (miniatura e tela cheia
  com zoom) no lugar de "[mídia — veja no computador]"; GERADO em 11/12 (acima). Nada pede `.exe`.

- **Mister — o valor em reais cortado no real conta como conta certa (11/12; o dono: "pode", depois da 1ª avaliação com o
  Sonnet; ramo `fix/mister-valor-truncado`; sem migration; ERR-1772) — depois do `.exe` 1.30.19. SÓ NUVEM:** vai no `.zip` sem
  efeito na loja (o Mister não roda no servidor da loja). O valor escrito sem centavos ("em torno de R$ 5.488" para R$ 5.488,62)
  vale arredondado OU cortado no real, na divisão e no valor da consulta; com centavos continua exato. Muda a nota "valor sem
  origem" da trilha e a avaliação (a c05 de 11/12 reprovava a conta certa); a resposta ao WhatsApp já saía inteira. Sem `.exe`
  nem APK.
- **O cardápio em imagem avisa que dá para pedir a foto de um produto pelo nome (11/12; pedido do dono — "se quiser ver a foto
  de algum produto so dizer o nome e pedir, ex 'Me envia a foto do trio 08'"; ramo `feat/cardapio-imagem-aviso-foto`; sem
  migration) — depois do `.exe` 1.30.19. SÓ NUVEM:** a legenda da última imagem ganha a linha "📷 Quer ver a foto de algum
  produto? É só pedir pelo nome, por exemplo: …", com o atendente ligado e um produto com foto de exemplo. Muda pelo deploy do
  merge; o `.zip` não tem efeito na loja. Sem `.exe` nem APK.
- **O cardápio em imagem no WhatsApp (11/12; pedido do dono — "um arquivo png… do cardápio da loja… para pessoas com
  dificuldades de acesso à internet"; PC-1 a PC-4; ramo `feat/cardapio-em-imagem`; sem migration; instruções do atendente
  `.f91`) — depois do `.exe` 1.30.19. SÓ NUVEM:** vai no `.zip` sem efeito na loja — o "Enviar cardápio" do servidor da loja
  já repassa à nuvem, e o atendente responde na nuvem. O botão manda o cardápio em 2 imagens (3 no máximo; o PDF de reserva) e
  o atendente as manda quando o cliente pede as fotos ou diz que o link não abre. Sem `.exe` nem APK.
- **Mister — o que ainda veio do Hermes Agent: H1, H2 e H3 (11/12; o estudo de 11/12 aprovado pelo dono — "vamos fazer a h1 h2
  e h3"; ramo `feat/mister-hermes-h123`; mig 574, só nuvem) — depois do `.exe` 1.30.19.** (H1) o cache da conversa: a última
  mensagem de cada chamada leva a marca de 5 min (a volta seguinte lê do cache), a marca de 1 hora nas instruções atrás de
  `MISTER_CACHE_1H=1` (nasce desligada) e o medidor conta a gravação de 1 hora pelo preço dela (`ia_uso_dia.tokens_cache_escrita_1h`);
  a guarda da repetição dentro da pergunta (a consulta igual não roda de novo, a falha igual não roda a 3ª vez) com o resumo da
  chamada na trilha; o "digitando" renovado a cada 20 s até 2 min; o retrato do tamanho das instruções e das ferramentas no
  teste. (H2) a avaliação do Mister roda como a produção: a análise e a tarefa em andamento no modelo maior, o custo de cada
  chamada pelo modelo dela (`MISTER_AVALIACAO_SO_HAIKU=1` volta ao jeito antigo). (H3) a resposta que CITA uma mensagem do Mister
  leva o texto dela à IA (a cópia do que o Mister manda fica 30 dias em `mister_enviada`; só a da mesma pessoa, telefone, loja e
  vínculo). **Só na nuvem** (o Mister não roda no servidor da loja): muda pelo deploy do merge. **`.zip` e `.exe`:** só a
  classificação da tabela nova no `sync-daemon.mjs` (`SO_NUVEM`, V21) — na loja não muda nada (a tabela não existe lá).
- **WhatsApp oficial: a mensagem que a Meta recusou aparece como "✕ não saiu" e a conversa fora das 24 h avisa antes de enviar
  (11/12; ramo `fix/whatsapp-janela-24h`; sem migration; ERR-1769, LIC-073) — depois do `.exe` 1.30.19.** O servidor: a lista de
  conversas da API oficial traz a janela de cada uma (`janela`, `janelaAte`, `ultimaEntrada`, pelo relógio do banco); o servidor da
  loja só repassa a lista à nuvem (sem efeito lá). A tela (Delivery › WhatsApp e a conversa do caso no Atendimento): a bolha
  recusada com o motivo em português e o aviso das 24 h acima do campo de escrever — no app da nuvem, na hora do deploy; nos PCs
  que abrem o app pelo servidor da loja, com o `.zip`.
- **Auditoria de Promoções R2 — PDF de `92c96562` (PROMO-R2-01; os 30 achados da R1 retestados como corrigidos; o auditor
  ENCERROU a auditoria do módulo), num PR (11/12; ramo `fix/aud-promo-r2-92c96562`; sem migration; ERR-1768) — depois do `.exe`
  1.30.19.** O resgate de pontos por vale (cardápio › Minha conta) procura o vale da MESMA chave, sob a trava do saldo de pontos,
  antes de conferir o plano ativo: com o plano desligado, finalizado ou removido depois da 1ª tentativa, o reenvio da mesma
  chave devolve o vale da 1ª, sem débito novo (antes: 404 "Produto não disponível para resgate" com o vale de R$ 12 já gravado e
  usável); a mesma chave com outro produto segue 409 `RESGATE_JA_FEITO`; a chave inédita com o plano desligado segue recusada.
  A tela não muda. **Vai no `.zip`** (a API do servidor da loja leva o mesmo serviço); sem `.exe` nem APK. **A nuvem** muda pelo
  deploy do merge (o cardápio público resgata pela nuvem).
- **O painel do ícone do servidor sem piscar (10/12; pedido do dono com a foto do painel — "tirar esses lotes de carregamento
  que faz a tela piscar"; ramo `fix/bandeja-sem-piscar`; sem migration; ERR-1758) — depois do `.exe` 1.30.19.** O painel do ícone "Regem — servidor da
  loja" deixa de ser refeito do zero a cada leitura (5 s): o que só corre com o relógio ("lido há 12 s", "nuvem sincronizada
  há 8 s", "visto pela última vez há 40 s") troca o texto no lugar; os controles só se refazem quando o que o painel mostra
  muda (um aparelho caiu ou voltou, o filtro, a busca, um grupo aberto), os velhos são descartados (antes ficavam vivos no
  processo, a cada leitura) e as partes refeitas se pintam de uma vez, sem os lotes. A aparência não muda (a imagem do painel
  sai idêntica à de antes, nos dois temas). **Pede `.exe`** — mudou o `edge\bandeja\RegemServidor.cs`. **Vai no `.zip`** — a
  atualização troca os ícones do servidor depois da saúde (`Trocar-Icones`) e o ícone aberto se reabre sozinho. **A nuvem**
  não muda.
- **A foto do cliente no WhatsApp oficial aparece na caixa de conversas e no caso do Atendimento (11/12; ramo
  `fix/whatsapp-foto-api-oficial`; sem migration; ERR-1767, LIC-901) — depois do `.exe` 1.30.19. SÓ NUVEM:** vai no `.zip` sem
  efeito na loja — o servidor da loja já repassa a foto à nuvem (`whatsapp/da-loja/midia`, #754). Na loja da API oficial, a
  lista devolve o tipo com o nome da tela (`imagem`, `figurinha`, `documento`) e o "Toque para ver a imagem" baixa a foto pela
  Meta (`midiaDaMensagem`: a mensagem desta empresa pelo `wamid`, só foto e figurinha); a Evolution segue igual.
- **Auditoria do Estoque R3 — PDF de `c2a85054` (o parcial EST-R1-87 e os novos EST-R3-14 e EST-R3-15), num PR (10/12; PR #1718; ramo
  `fix/aud-est-c2a85054`; sem migration; ERR-1764 a ERR-1766) — depois do `.exe` 1.30.19.** (1) A nota avulsa: a criação se
  serializa pela chave dentro da transação e relê a nota da chave antes das conferências do rascunho novo — duas tentativas que
  consultavam a chave antes de a nota existir não criam mais o 2º rascunho quando a validade vira obrigatória no meio. (2) Ordens ›
  Relatório: só a leitura mais nova pinta o "Planejado × produzido" (a resposta de 90 dias que chegava depois da de 7 trocava os
  totais sob "últimos 7 dias") e o rótulo sai do período dos dados mostrados. (3) O mesmo painel mostra a massa e o volume abaixo
  de 1 kg/litro em grama/ml e nenhum valor diferente de zero como "0" (0,4 g e 0,2 g eram "0 kg"). **Só `.zip`** (a API e a tela do
  servidor da loja andam juntas); sem `.exe` nem APK. **A nuvem** muda pelo deploy do merge.
- **Os achados do vigia de código de 10/12 — a 2ª leva (36 "Pedem atenção" no console), num PR (10/12; ramo
  `fix/vigia-achados-10dez-2`; sem migration; ERR-1763, complementos do ERR-1757 e do ERR-481; LIC-895) — depois do `.exe`
  1.30.19.** (1) A conferência por id (a final da descarga e a contínua) separa a cópia da nuvem CORTADA no milissegundo (a que
  um servidor de antes da 1.30.19 mandou) da lacuna de verdade: a nuvem devolve `cortadasNoMilissegundo` junto de `faltam`, o
  daemon reenvia as duas (alinha a versão), mas a frase e a telemetria — agora aviso — contam só a lacuna (a descarga da troca
  1.30.18 → 1.30.19 acusou 243 comandas "que NÃO estavam na nuvem" e 11 erros, sem faltar nada). (2) O 502/503/504 do gateway e
  o 520–524 da Cloudflare no ciclo do sync viram falha passageira (aviso até a 3ª seguida). (3) O carrinho do atendente refaz a
  transação no impasse do banco (40P01). (4) "Melhorar o pedido" do banner com a IA fora do ar vai como aviso
  (`terceiro_indisponivel`), não como `http_503`. **Pede `.zip` E `.exe`** — tocou `edge/sync-daemon.mjs` e
  `edge/sync-push-ritmo.mjs` (o daemon roda no servidor da loja; o `.exe` porque o instalador roda o daemon NOVO na descarga, e é
  ele que precisa da frase nova). **A nuvem** muda pelo deploy do merge (o campo novo da conferência é aditivo: o daemon antigo
  o ignora). Sem APK.
- **Auditoria do Estoque R2 — PDF de `5c7029a2` (os parciais EST-R1-87 e EST-R1-97 e os novos EST-R2-24 e EST-R2-25), num PR
  (10/12; PR #1715; ramo `fix/aud-est-5c7029a2`; sem migration; ERR-1759 a ERR-1762).** (1) A nota avulsa reenviada com a mesma chave
  devolve a nota já gravada ANTES das conferências do rascunho novo — a validade que passou a obrigatória depois da 1ª não recusa
  mais o reenvio idêntico (o envio seguinte criava o 2º rascunho); outro conteúdo, 409 com o gravado. (2) "Últimos 7/30/90 dias"
  de Vistorias, Desperdício, Recebimento, Pedidos e Ordens (o relatório e as encerradas) vão como `dias=N` e o servidor resolve o
  período no dia da loja (o fuso gravado dela) — em Manaus às 23h30 de 31/12 a lista pedia 26/12–01/01. (3) O relatório
  "Planejado × produzido" soma por unidade (grama em kg, ml em litro) e mostra cada grandeza numa linha — 1 kg + 1000 g eram
  "1.001". (4) "Exportar planilha" nas Movimentações leva a busca que está no campo, mesmo tocado antes de a lista aplicá-la.
  **Só `.zip`** (a API e a tela do servidor da loja andam juntas); sem `.exe` nem APK. **A nuvem** muda pelo deploy do merge:
  a API aceita o `dias` (sem ele, as datas valem como antes) — entre o deploy da tela e o da API, a lista pode vir sem o corte
  do período por alguns minutos (vem a mais, nunca a menos).
- **Totem (GoGeM) e TV (RegeMBoard) na Gestão do catálogo — protótipo `regem-catalogo-totem-tv.html` aprovado com as
  recomendadas TT-1 a TT-10 (10/12; PR #1714; mig 573 JÁ NA NUVEM, só nuvem, conferida pela leitura; F3 no RegeMBoard, PR #14 de lá).**
  Delivery › Gestão do catálogo ganha as colunas "Totem (GoGeM)" e "TV (RegeMBoard)", que aparecem só com a ligação viva na
  loja (`GET /integracoes/publicar/canais`). No totem: o preço de venda e "No ar / Pausado" (canal `gogem`), que publica na
  hora (`POST /integracoes/publicar/totem`) e diz "Publicado no totem às HH:MM" ou "Guardado no Regem…" com "Tentar de novo".
  Na TV: "À venda na TV / Esgotado na TV" (canal novo `regemboard`); a porta do catálogo devolve ao aplicativo da TV o motivo
  `pausado_na_tv`, e a 573 faz o aviso `disponibilidade.alterada` sair quando esse canal entra ou sai. "Pausar em todos" e o
  "Desfazer" com os dois; as situações "Pausados no totem" e "Esgotados na TV"; o editar publica o que é do totem ao salvar.
  **Vai no `.zip`** — a pausa com o canal `regemboard`, o Publicar do totem e a tela rodam no servidor da loja. **Não pede
  `.exe`** (não tocou `edge/` nem o sync). **Da loja:** até o `.zip`, a tela da loja com servidor segue sem as duas colunas.
- **Auditoria do Edge R7 — PDF de `f37aa0c3` (EDGE-R7-01; o auditor encerrou a auditoria do módulo), num PR (10/12; PR
  #1711; ramo `fix/aud-edge-r7-f37aa0c3`; sem migration; ERR-1756).** A reserva de espaço livre do TEMP do backup diário
  passa a ser comparada em BYTES (inteiro de 64 bits): o livre contra a reserva × 1 MB (antes do `pg_dump`) e contra a reserva
  × 1 MB + o tamanho da cópia (antes de cada decifragem). Antes, o livre era arredondado para MB inteiro (o `[int]` do
  PowerShell arredonda para o mais próximo) e até meio MB abaixo da reserva passava. O espaço que a unidade não informa é falha
  de medição (adia a conferência; o backup falha com o motivo). **Pede `.exe`** — mudou o `backup.ps1`. **Vai no `.zip`** — na
  loja já instalada, os scripts da pasta `edge\`. **Atenção (ERR-253):** o `backup.ps1` novo vale da primeira tarefa diária
  depois da atualização. **A nuvem** não muda (o deploy do merge sobe a mesma API).
- **As 5 suspeitas do vigia de código de 10/12 (ramo `fix/vigia-suspeitas-10dez`; sem migration).** (1) O aviso diário
  "IBPT sem tabela" agora só sai para o estado com loja que **emite de verdade** (o fiscal ligado, em produção) e **sem
  tabela própria vigente** — antes, a loja em homologação e a que tem a própria tabela pelo token também contavam, e o aviso
  saía todo dia sem ninguém para emitir. (2) O Cardápio Web que não responde à consulta dos pedidos entra na regra das falhas
  passageiras do leitor (aviso; erro só depois de 5 min sem resposta) — o cursor continua parado (ERR-763). (3) No servidor
  da loja, a falha do ciclo do sync por queda de rede, tempo esgotado ou impasse/serialização do banco vai à telemetria como
  **aviso** (`sync_falha_passageira`) nas 2 primeiras seguidas e como **erro** (`sync_erro`) da 3ª em diante; a falha de
  outro tipo continua erro desde a 1ª. A janela de 5 min do envio passou a separar pelo tipo (o erro da 3ª não fica calado
  atrás do aviso da 1ª). (4) Na tela, o "pedaço velho" depois de uma atualização (`ChunkLoadError`, módulo que não carrega,
  `undefined (reading 'call')`) recarrega a página UMA vez a cada 5 min, sem ir à telemetria, e a página de erro oferece
  "Recarregar a página". **Pede `.exe`** — mudou o `sync-daemon.mjs` e o `sync-push-ritmo.mjs`. **Vai no `.zip`** — os dois
  scripts do edge e a API e a tela da loja. **A nuvem** muda só pelo deploy do merge (o aviso do IBPT, o leitor do Cardápio
  Web e a tela).
- **Postgres do instalador na 17.12, nunca outra versão principal (10/12; ramo `feat/edge-pg-17`; sem migration).** O pacote
  `bundle/pgsql` de hoje é a **17.10**; a linha 17 está na **17.12** (12/11/2026, com as correções de segurança da 17.11 e da
  17.12 — entre elas a do `pg_restore` com arquivo corrompido, que a conferência do backup usa), e a **19.0** saiu em 19/11/2026.
  Fica na 17, a mesma da nuvem (Supabase 17.6): a versão principal nova não abre o banco da loja (pede `pg_upgrade` ou dump e
  restauração) e a reinstalação cairia no "último recurso" (banco vazio, o antigo guardado ao lado). Entram: a **seção 8 do
  preflight** (`edge/pg-do-instalador.mjs`) reprova o pacote de outra principal, abaixo da 17.12, com `pg_dump`/`pg_restore` de
  outra versão ou sem `lib`/`share`; o `.iss` troca o **conjunto inteiro** do Postgres (`ignoreversion`, ERR-323); o passo a
  passo e a V69 dizem a regra. Nada no banco da loja pede passo depois da troca (sem `pg_trgm`, `gist`, `bpchar`; o `pgcrypto`
  só em `digest`/`hmac`). **Antes do próximo `.exe`:** baixar o `postgresql-17.12-3-windows-x64-binaries.zip` da EnterpriseDB
  (386 MB) e extrair INTEIRO em `backend/edge/bundle/pgsql` — sem isso o preflight reprova o corte. **Pede `.exe`** (é ele que
  troca os executáveis do Postgres na loja); **o `.zip` não muda** (o módulo novo é ferramenta da distribuição e não vai para a
  loja). **A nuvem** não muda.
- **Auditoria do Edge R6 — PDF de `4019f579` (EDGE-R5-15 retestado como parcial e EDGE-R6-05), tudo num PR (10/12; PR
  #1709; ramo `fix/aud-edge-r6-4019f579`; sem migration; ERR-1753 e ERR-1754).** (1) Com o PostgreSQL do sistema (o
  `pg_dump` e o `pg_restore` no PATH, sem o embutido) e a falha antes da escolha das ferramentas (o `.env.local` que não dá
  para ler), o backup diário agora procura o `pg_restore` pela MESMA busca do caminho principal (o embutido, senão o do
  sistema) e confere as cópias pendentes — antes, procurava só o embutido e a saúde mostrava a falha e nenhuma cópia (ERR-1753).
  (2) A reserva de espaço livre do TEMP é medida dentro da conferência, antes de CADA decifragem, também quando a falha vem
  antes da medida do caminho principal; sem lugar (ou sem conseguir medir), a conferência fica para a próxima execução sem mexer
  no registro das cópias (ERR-1754). **Pede `.exe`** — mudou o `backup.ps1`. **Vai no `.zip`** — na loja já instalada, os
  scripts da pasta `edge\`. **Atenção (ERR-253):** o `backup.ps1` novo vale da primeira tarefa diária depois da atualização.
  **A nuvem** não muda (o deploy do merge sobe a mesma API).
- **Auditoria do Edge R5 — PDF de `cb7ad9c3` (EDGE-R5-14, EDGE-R5-15 e a marca antiga "verificada" só pelo índice), tudo
  num PR (10/12; PR #1707; ramo `fix/aud-edge-r5-cb7ad9c3`; sem migration; ERR-1750 a ERR-1752).**
  (1) A cópia de antes da atualização RECUSADA pela leitura integral do `pg_restore` agora PARA a atualização na preparação,
  antes de parar os serviços: a versão, as pastas e os serviços ficam como estavam, com o motivo próprio
  (`update_backup_recusado`). Corrige a R4, que dizia "a atualização para" e seguia sem cópia (ERR-1750). As outras falhas da
  cópia (prazo, `pg_dump` com erro, sem `pg_dump`, não conferida) continuam não fatais, como antes. (2) O backup diário
  confere as cópias pendentes também quando a cópia de hoje falha, sem trocar o erro de hoje e sem poda (ERR-1751). (3)
  "Verificada" só vale com a leitura integral gravada (`leitura: 'integral'`): a marca antiga, só do índice, volta a "não
  verificada", é conferida de novo e suspende a poda por idade até lá (ERR-1752). **Pede `.exe`** — mudaram o
  `backup.ps1`, o `atualizar.ps1` e o `marcador-backup.mjs`. **Vai no `.zip`** — na loja já instalada, os scripts da pasta
  `edge\`. **Atenção (ERR-253):** o `backup.ps1` e o `marcador-backup.mjs` novos valem da primeira tarefa diária depois da
  atualização; o `atualizar.ps1`, na atualização SEGUINTE à que o entrega. **A nuvem** não muda (o deploy do merge sobe a mesma API).
- **Auditoria do Edge R4 — PDF de `5de9a416` (o reaberto EDGE-R1-85, com os laterais da cópia de antes da atualização e da
  cópia final antes da reinstalação), tudo num PR (09/12; PR #1705; ramo `fix/aud-edge-r4-5de9a416`; sem migration; ERR-1749).**
  O backup só chama a cópia de "verificada" depois de o `pg_restore` lê-la INTEIRA (`--exit-on-error --file NUL`), não só o
  índice (`--list`): o dump cortado na metade passava e a retenção apagava a última cópia boa. Recusada, o backup falha com o
  motivo e a última cópia conferida fica. A mesma leitura na cópia de antes da atualização e na cópia final do instalador.
  **Pede `.exe`** — mudaram os scripts `backup.ps1`, `atualizar.ps1` e `instalar-tudo.ps1`. **Vai no `.zip`** — na loja já
  instalada, os scripts da pasta `edge\`. **Atenção (ERR-253):** o `backup.ps1` novo vale da primeira tarefa diária depois da
  atualização; o `atualizar.ps1`, na atualização SEGUINTE à que o entrega (a tarefa roda o já instalado); o `instalar-tudo.ps1`,
  no próximo `.exe`. **A nuvem** não muda (o deploy do merge sobe a mesma API).
- **Vigia de código no console da distribuição (09/12; ramo `feat/vigia-achados`; mig 572, só nuvem; protótipo
  `regem-vigia-de-codigo.html` aprovado).** **Não pede `.zip` nem `.exe`:** o módulo `vigia-codigo` é só da nuvem
  (`CLOUD_ONLY_MODULES`, `@CloudOnly`) e as tabelas `vigia_codigo_*` não existem na loja; vai no `.zip` seguinte junto com o
  resto do código, inerte. O que vale chega no deploy do merge: a porta `POST /vigia/voltas`, a aba "Vigia de código" e a
  rotina de 15 em 15 minutos (sem volta há 4 h, nova tentativa do e-mail, limpeza das voltas sem achado com 90 dias).

- **Auditoria do Edge R3 — PDF de `6062b7b7` (EDGE-R3-09 a 13, os parciais EDGE-R2-22, 23 e 27 e o reaberto EDGE-R1-123, com os
  laterais da Rota da cozinha, da tela de Impressoras e do "Novo PC com impressora"), tudo num PR (09/12; PR #1702; ramo
  `fix/aud-edge4`; sem migration; ERR-1737 a ERR-1747).**
  **Pede `.exe`** — mudaram o `sync-daemon.mjs` (a batida completa leva o ciclo `{ epoca, seq }`, EDGE-R3-11), o `saude-local.mjs`
  (a sonda reprova o JS da entrada vazio) e os scripts `backup.ps1`, `atualizacao-comum.ps1`, `reverter.ps1` e `atualizar.ps1`.
  **Vai no `.zip`** — na loja já instalada: o daemon e os scripts da pasta `edge\`, a API do servidor da loja (o histórico do IP que
  não se apaga na leitura que falha, EDGE-R3-13) e as telas (Equipamentos, Impressoras e cupons). **Atenção (ERR-253):** a tarefa
  da atualização roda o `atualizar.ps1` e o `atualizacao-comum.ps1` JÁ instalados — a régua de conteúdo da página de entrada no
  inventário (R2-23) e a reconsulta do estado inicial antes da parada (R1-123) valem na atualização SEGUINTE à que os entrega; o
  `reverter.ps1` novo vale assim que instalado; o `backup.ps1` novo, da primeira tarefa diária depois da atualização. **A nuvem
  recebe no deploy** (sem esperar a loja): o pull que não manda recomeçar na falha de leitura do status (R3-09), o salvar da Rota da
  cozinha pela internet que não grava numa loja com servidor quando a leitura do servidor falha (lateral A-L1), a oferta de
  atualização com a revisão da leitura (R2-27, corrige também os daemons já instalados) e a batida fora de ordem (R3-11 — até o
  daemon novo, as batidas chegam sem o ciclo e valem como antes).
- **A foto e a venda das opções no catálogo do totem (09/12; ramo `feat/sync-catalogo-foto-opcao`; sem migration).** Pedido do
  dono (a foto do adicional não aparecia no tema do totem; a opção pausada no Regem seguia à venda nele): o `GET /sync/catalogo`
  passa a mandar, em cada opção, a `imagem` (a da opção de origem, senão a do produto do mesmo código PDV) e o `disponivel`
  (`false` quando a opção de origem está inativa, esgotada, apagada ou pausada no Regem — `opcaoForaDeVenda`); o catálogo do
  totem pelo servidor da loja (`catalogoParaGogem`) leva a foto, tira a opção fora de venda, some com o grupo que ficou vazio e
  marca o produto indisponível quando a etapa obrigatória ficou sem opção. **A nuvem** recebe no deploy do merge (o GoGeM lê o
  catálogo da nuvem — a atualização dele grava foto e venda das opções a cada 5 min). **Só `.zip`** (o totem ligado direto ao
  servidor da loja); sem `.exe` nem APK.

- **O chat do iFood e da 99 como o WhatsApp — Q9, F2a e F2b (09/12; ramo `feat/ponte-chat-f2`; mig 571, só nuvem —
  `entrega_recado`).**
  **Pede `.exe`** (o `sync-daemon` classifica a tabela nova como só da nuvem) **e `.zip`** (as rotas do recado no servidor da
  loja — `GET /delivery/recados-da-entrega` e o "Visto", repassados à nuvem, onde a tabela mora — e o Painel do Delivery com o
  recado e o "Quem leva?" que o servidor da loja serve). Sem APK. **Até o `.zip`:** na loja com o servidor, o Painel de antes não
  mostra o recado sem entregador — ele fica gravado na nuvem e aparece depois da atualização; com o entregador marcado, o aviso vai
  ao app dele como antes. **A nuvem** recebe no deploy do merge: o atendente do chat com o pedido inteiro e a ferramenta do recado,
  as instruções do chat, o carimbo das partes da resposta no chat (ERR-1736), o chat ao atendente pelo motor do Regem (sem depender
  das variáveis do n8n) e as situações G1–G7 da avaliação do atendente. **Migration 571 na nuvem ANTES do merge.**

- **Caixa › Turnos: o título da lista passa a "Turnos fechados no período" (09/12; ramo `fix/caixa-turnos-titulo`; sem migration;
  só a tela).** Decisão do dono sobre a pergunta da auditoria de Relatórios R1: a lista continua pelo dia do FECHAMENTO, e o título
  diz isso. Só `.zip` (a tela do servidor da loja); sem `.exe` nem APK.
- **Auditoria de Integrações R1 — PDF de `d8e23ffe` (INT-R1-70 a 96), tudo num PR (09/12; PR #1698; ramo `fix/aud-int-r3`;
  sem migration; ERR-1708 a ERR-1735).**
  **Só `.zip`, não pede `.exe`** (nada do `edge/`, do `sync-daemon` nem do instalador) nem APK. **Vai no `.zip`** — na loja
  instalada: a entrada do pedido do Cardápio Web (o Pix automático pendente entra esperando o pagamento, sem aceite; o pronto
  como `prepared` e o agendado com o `start_preparation`; a observação geral; o número do dia sob trava), o adaptador do iFood
  (as escolhas dentro da opção do combo), a pausa nos canais (a faixa "Conferindo no canal" no Painel) e as telas que o servidor
  da loja serve (Gestão do catálogo › Conferir com os apps e Taxas e margem, o cartão da 99, Aplicativos conectados, os cartões
  do DMS Graph e do Orzuni, a volta do Graph). **Atenção até o `.zip`:** a tela de antes que o servidor da loja serve manda o
  "Usar o preço do app" sem o produto e o "Ligar" sem a prévia — a nuvem responde 409 ("o computador da loja precisa da
  atualização do Regem") e nada grava; o "Não é minha" da 99 sem o id recebe 400 e nada é apagado; o "Salvar" das taxas manda o
  conjunto inteiro (a mescla é sob trava, mas sobrescreve os campos que abriu).
  **A nuvem** recebe no deploy do merge: as rotinas do iFood (o cancelamento recusado — CARF — e o sem motivo viram caso na
  central; o código do motivo sai da lista do pedido; o fim da disputa com os minutos), da 99 (a fila do despacho adiado anda; a
  pausa marca a tentativa antes de mandar e a reabertura confere no canal) e do Anota Aí (o detalhe decide a situação, um caso por
  solicitação, a falha do caso não vira volta boa, o `success=false` é recusa); a porta de integração (o custo por peso exato, a
  soma por bairro com o atraso da lista, o manifesto com os parâmetros de consulta — `docs/dms-manifesto.json` regerado, contrato
  1.0.0) e a volta do Graph (`continuaLigada`).

- **Atendente — nunca responde instantâneo: o piso pelo tamanho da resposta (09/12; Q7c; sem migration;
  #1697).**
  A resposta de texto do WhatsApp espera 2,5 s + 35 ms por letra (até 10 s; o cliente impaciente, 1,5 s + 10 ms, até 4 s),
  contados da mensagem do cliente; `ATENDENTE_PISO=0` desliga. Vai no `.zip` sem efeito na loja (o motor do atendente não liga
  no servidor da loja); na nuvem vale com o merge. **Não pede `.exe`** (nada do `edge/`, do sync nem do instalador) nem APK.

- **Atendente — devolução parcial do Pix: o botão com o valor, o "Pronto" com o que saiu e o total, e as ações do caso que não
  saiu (09/12; sem migration; instruções .f90; #1696).**
  O botão da conferência mostra o valor que volta ("Devolver R$ 28,80"), o "Pronto" diz o que saiu e o total de agora, e o caso
  "Devolver R$ X no Pix" em Atendimento ganha "Conferir no banco", "Já devolvi à mão" e "Tentar de novo pelo Regem". Na nuvem
  vale com o merge (a fila da devolução e o atendente moram lá). **Vai no `.zip`**: a tela do caso no PC da loja e as rotas
  `atendimento/:id/devolucao-pix` do servidor da loja, que repassam à nuvem. **Não pede `.exe`** (nada do `edge/`, do sync nem
  do instalador) nem APK.

- **Auditoria do Edge R2 — PDF de `cdf7a7e3` (EDGE-R2-21 a 31 e os retestes EDGE-R1-87, 102 e 130), tudo num PR (09/12; PR #1695;
  ramo `fix/aud-edge-r3`; sem migration; ERR-1693 a ERR-1706).**
  **Pede `.exe`** — mudaram o `sync-daemon.mjs` (a conferência rápida dos pedidos com a continuação que falha; a oferta de
  atualização pela revisão da nuvem), o `saude-local.mjs` (pede os recursos da página de entrada) e os scripts `backup.ps1`,
  `atualizacao-comum.ps1`, `reverter.ps1` e `atualizar.ps1`: a instalação nova precisa deles.
  **Vai no `.zip`** — na loja já instalada: o daemon e os scripts da pasta `edge\`, a API do servidor da loja (o envio imediato que
  grava a pendência de cada parte, a oferta pela revisão, a idade pelo monotônico, o mDNS que sonda de novo com o nome em uso) e as
  telas (Equipamentos, o cartão da janela em Financeiro). **Atenção (ERR-253):** a tarefa da atualização roda o `atualizar.ps1` e o
  `atualizacao-comum.ps1` JÁ instalados — a parada confirmada só com o objeto do Windows (R1-87) e o manifesto da página de entrada
  (R2-23, formato 2 do `inventario.json`) valem na atualização SEGUINTE à que os entrega; a cópia feita ao instalar ESTA versão sai
  no formato 1 (coberta pela conferência de presença, sem SHA-256). O `reverter.ps1` novo vale assim que esta versão estiver
  instalada. O `backup.ps1` novo vale da primeira tarefa diária depois da atualização. Até o `.exe`/`.zip`, o daemon antigo grava a
  oferta sem a revisão (efeito limitado).
  **A nuvem** recebe no deploy do merge: a janela do espelho que não vira 60 calado (503 sem a leitura; a loja de hoje já tenta de
  novo no 503 e já descarta o arquivo sem `__fim`) e o "último sync" da frota pelo maior instante (`greatest`).

- **Atendente — no chat do iFood e da 99, a IA recebe o pedido da conversa (09/12; PR #1694; ERR-1707; sem migration; ramo
  `fix/atendente-chat-pedido`).**
  O resumo do pedido que a ponte monta (situação, quem entrega, saiu às, previsão) não chegava à IA, e ela passava à equipe o
  "já saiu?". Vai no `.zip` sem efeito na loja (o motor do atendente não liga no servidor da loja); na nuvem vale com o merge.
  **Não pede `.exe`** (nada do `edge/`, do sync nem do instalador) nem APK.

- **Delivery — o "Agora:" do resultado do acerto conta as entregas recebidas (09/12; PR #1693; o que ficou para depois no
  #1690; sem migration; ramo `feat/acerto-agora-entregas`).**
  **Vai no `.zip`** (só a tela): depois de "Receber N comandas", a linha "Agora:" diz quantas entregas recebidas entram no
  pagamento do entregador ("As 8 entregas recebidas agora entram no pagamento, e o #312 (pago online) entra quando finalizar
  sozinho, às 22:14."). **Não pede `.exe`** (nada do `edge/`, do sync nem do instalador) nem APK.

- **Auditoria do Edge — PDF de `345cb252` (EDGE-R1-80 a 132, os laterais das frentes e os do integrador), tudo num PR (08/12;
  PR #1692; ramo `fix/aud-edge-r2`; sem migration; ERR-1626 a ERR-1692).**
  **Pede `.exe`** — mudaram o `sync-daemon.mjs` (com o `sync-reconciliacao.mjs` e o `sync-pedidos-rapido.mjs` que vão nele), o
  `restauracao-estado.mjs` (novo), o `marcador-backup.mjs` e o `saude-local.mjs`, os scripts `atualizar.ps1`, `atualizacao-comum.ps1`, `reverter.ps1`,
  `backup.ps1`, `servicos-do-windows.ps1` e `instalar-servicos.ps1`, e o ícone do servidor (`RegemServidor.cs`): a instalação nova
  precisa deles. O EDGE-R1-125 (a mesma porta do app ao serviço web e à API) e o I-L2 (o instalador grava a porta sem apagar as
  outras variáveis da API) saem no MESMO `.exe` — nunca o 125 sem o I-L2.
  **Vai no `.zip`** — na loja já instalada: o daemon e os scripts da pasta `edge\` e os ícones da `edge\bandeja` (a atualização
  troca os dois), a API e a tela do servidor da loja (o envio imediato em partes, os avisos de erro pelo cliente da loja, o
  `regem.local` que acompanha a troca de IP, o "Endereço na rede", a tela Servidor local com a saúde em três estados, a oferta e
  a resposta perdida do instalar, Equipamentos). **Atenção (ERR-253):** a tarefa da atualização roda o `atualizar.ps1` JÁ
  instalado — as mudanças da frente H (a parada confirmada, a saúde com o `/entrar`, o pedido vencido, a retenção pelo `seq`)
  valem na atualização SEGUINTE à que as entrega (ou já com o `.exe`); o I-L1 (a porta da loja já instalada em outra porta) vale
  na mesma atualização quando a loja tem o `atualizar.ps1` da 1.30.17 ou da 1.30.18 (a piloto), e na seguinte com um anterior
  (a 1.30.14 do último `.zip`). O `backup.ps1` novo vale da primeira tarefa diária depois da atualização.
  **A nuvem** recebe no deploy do merge (antes do `.zip`): a conferência paginada (`GET /sync/pedidos-pendentes?apos=`; o daemon
  antigo, sem o `apos`, segue como antes), o desempate do push pela coluna de alteração com o microssegundo, o arquivo da
  restauração num retrato só e a janela do espelho com os dependentes, a oferta só da versão que a loja aceita, o 402 com o
  motivo, a visão da rede pela régua da tela, a batida de presença, o TEF da loja com servidor só pelo servidor (409), o alerta
  à distribuição pelo `fetchExterno` e o Mister pela régua da cópia de segurança.

- **Delivery — o cartão "A acertar com a loja" no app do entregador (08/12; PR #1691; AE-12 do protótipo
  `regem-acerto-entregador.html` v2; sem migration; ramo `feat/ae12-cartao-acerto`).**
  **APK do entregador `0.1.0+20` (GERADO em 11/12/2026 — a entrada no topo do Acumulado):** o cartão na tela inicial, antes de "Meus ganhos" — o que ele tem
  a apresentar por forma (com o troco que a loja deu), a soma de cada loja quando a empresa tem mais de uma, as comandas, "Nada em
  aberto ✓ · último acerto às HH:MM" e o aviso no lugar da soma com mais de 1.000 comandas. O APK 0.1.0+19 não tem o cartão; o novo
  com a API antiga (antes do deploy) o esconde. A rota `GET /entregador/acerto` só roda na NUVEM (`@CloudOnly`, como todo o app do
  entregador): sobe com o deploy da API e vai no `.zip` sem efeito na loja. **Não pede `.exe`** (nada do `edge/`, do sync nem do
  instalador; nenhuma tabela nova).

- **Delivery — o acerto do entregador com a loja (08/12; PR #1690; frente 2, protótipo `regem-acerto-entregador.html` v2, AE-1 a
  AE-15; sem migration; ramo `feat/acerto-entregador`).**
  **Vai no `.zip`** — na loja: o "Quem leva?" em todo despacho de entrega (Painel, um e vários, e o KDS de despacho; o pedido a
  receber só sai com um entregador; o que o entregador já pegou pelo QR na fila sai sem o diálogo, e a escolha que trocaria quem
  leu o QR é recusada — `JA_TEM_QUEM_LEVA`), a gaveta do acerto (Delivery › Entregadores e o "🧾 Receber do entregador" do Painel) com o
  recebimento conferido comanda por comanda, o aviso do "Finalizar e pagar" e o do "Fechar turno" do caixa de entregas,
  Delivery › Relatórios de entrega › Pedidos (com o "🖨 Reimprimir" e a lista impressa no caixa; só a loja em uso, com "Somar
  todas as lojas" para o presidente; sem "Ver valores em R$", sem os valores — também no papel) e a rotina que fecha sozinho o
  pedido PAGO 30 min depois de entregue (AE-14). Na loja com servidor, quem fecha é o servidor: até o `.zip`, o pedido pago
  entregue espera o "Finalizar", como hoje. **Não pede `.exe`** (nada do `edge/`, `sync-daemon`, `sync-config` nem do
  instalador mudou; nenhuma tabela nova nem `tenant_id` novo). **APK do entregador:** o cartão "A acertar com a loja" (AE-12) veio
  no #1691 (acima), com o APK 0.1.0+20.

- **Auditoria de Relatórios — PDF de `6fe4f369` (REL-R1-01 a 19 e os laterais L1 a L3), tudo num PR (08/12; ramo `fix/aud-rel-r1`;
  sem migration; ERR-1596 a ERR-1609 e ERR-1611 a ERR-1617).** **Vai no `.zip`** (servidor e tela) — na loja: os relatórios de
  vendas, o Painel e os "mais pedidos" do atendente pela mesma base das vendas que contam (sem a comanda de pedido cancelado
  pelo canal; pessoa e produto pelo id; ranking e Mais vendidos inteiros); o cupom e a lista de Turnos pela apuração do
  fechamento (o estorno do turno sai das formas; coluna "Estornos"); Operações de caixa pela data do cancelamento e pela hora do
  lançamento; o fim do período EXCLUSIVO em todas as abas, Turnos, Fidelidades, Cashbacks e Cancelamentos de itens (a venda das
  23:59:59,5 entra no dia); a cobertura do Estoque pelos dias do calendário; Cancelamentos de itens com a busca no servidor,
  "Mostrar mais" e a planilha inteira; a Conferência de valores e os Ganhos do entregador sem R$ para quem não tem "Ver valores
  em R$"; o relatório por entregador pela loja escolhida; as telas que guardam os números da última leitura quando o "Atualizar"
  falha de passagem. **Não pede `.exe`** (nada do `edge/`, `sync-daemon`, `sync-config` nem do instalador mudou; nenhuma
  tabela nem coluna nova). **Até o `.zip`:** a tela nova num servidor de loja ainda antigo manda Fidelidades e Cashbacks com
  a faixa de horário que ele recusa (400, com "Tentar de novo"); sem a faixa, tudo segue como antes.

- **Auditoria do Estoque — PDF de `c5dbae14` (EST-R1-72 a 106), tudo num PR (07/12; ramo `fix/aud-est-r2`; migrations 569 e 570, aditivas, nos dois lados; ERR-1548 a ERR-1595).**
  **Vai no `.zip`** — na loja: a entrada de mercadoria sempre numa loja física e no dia da loja; o produto excluído no meio recusado
  em toda entrada, perda, produção, contagem e movimento (409 `PRODUTO_EXCLUIDO`); a unidade que não muda com documento aberto; a
  categoria e o fornecedor da própria empresa; a ficha que mantém as linhas (a opção "Sem …" segue valendo) e confere a versão; a
  pausa por estoque só pelo que a venda baixa; a contagem pelo saldo esperado no instante da leitura; a ordem de produção com a
  unidade na conta e o lote do produzido; a etiqueta e a perda com o vínculo guardado; o período das listas e da gaveta
  Movimentações pelo dia da loja. **Não pede `.exe`** (nada do `edge/`, `sync-daemon`, `sync-config` nem do instalador mudou;
  nenhuma tabela nova nem `tenant_id` novo; as colunas novas sincronizam pela interseção das colunas dos dois lados).
  - **Migration 569** (`contagem_item.saldo_esperado`) e **570** (`desperdicio.lote_id`, `etiqueta_validade.item_fator`): aditivas,
    sem `drop`, valem nos dois lados; aplicadas na nuvem antes do merge; a loja as aplica com o `.zip`. Até lá, a loja grava a contagem
    sem a base nova (a linha sem `saldo_esperado` segue a régua de antes) e a etiqueta de revenda sem o vínculo (sem baixa na perda,
    como antes).
- **Cashback e pontos — o saldo NUNCA fica negativo: fica zerado (07/12; PR #1685; migration 567, só nuvem; ERR-1546).**
  **Vai no `.zip`** — na loja: o estorno da fidelidade zera a falta no mesmo passo, a pontuação grava sob a trava do saldo e a
  conta do "quanto resta do crédito do pedido" lê o `zerado` antes no empate. **Não pede `.exe`** (nada do `sync`/`edge`/daemon
  mudou; nenhuma tabela nova — o `zerado` é linha do extrato, que já sincroniza nos dois sentidos).
  - Cashback: só a NUVEM lança o `zerado` (antes de cada crédito e de hora em hora); o servidor da loja recebe pelo extrato.
  - **Migration 567** (só nuvem, sem `drop`; aplicada antes do merge): zera a soma negativa que já existia (um telefone com
    −R$ 15,12 na leitura de 07/12) com a mesma gravação das rotinas.

- **Delivery — a vez do cliente na entrega: o cliente só acompanha o entregador quando ele está vindo até ele, nunca as paradas
  (07/12; migration 568, só nuvem; ERR-1547; pedido do dono).**
  Na saída com mais de um pedido do mesmo entregador, quem não é o próximo recebe no "saiu" que o pedido **já está na rua**
  (com o link, sem a previsão), e a página do rastreio não mostra o entregador; quando a entrega de antes termina, chega
  **"o entregador está indo até você"** e a página passa a mostrá-lo. A rotina e o registro (`pedido_aviso_vez`) são **só da
  nuvem**. **Vai no `.zip`**: o servidor da loja passa a dizer à nuvem, no aviso de "saiu", se o pedido espera a vez
  (`aguardaAVez`) — sem ele, a nuvem decide pelo que já recebeu pelo sincronismo (funciona; só pode errar nos segundos em que
  o despacho de antes ainda não subiu). **PEDE `.exe`**: o `sync-daemon.mjs` classifica a tabela como SO_NUVEM (V21) — ela não
  existe no banco da loja, então o daemon antigo segue igual até o `.exe`. **Não pede APK** (o app do entregador não mudou: a
  regra é do servidor). **Na nuvem:** a 568 antes do merge; o modelo `pedido_indo_ate_voce` vai à Meta pelo "Reenviar" dos
  modelos de utilidade (o dono), e até a aprovação o aviso fora da janela de 24 h fica só no cardápio online.

- **Fidelidade — o mesmo telefone pontua em dois planos: sai o índice único antigo `(empresa, telefone)` (07/12; PR #1683;
  migration 566; ERR-1542).**
  **Vai no `.zip`** (a 566 entra na loja pelo apply-all-local; a 045 deixa de criar o índice). **Não pede `.exe`** (nada do
  `sync`/`edge`/daemon mudou; nenhuma tabela nova). **Na nuvem:** a 566 tem `drop` — o dono colou no SQL Editor antes do merge.
  - O saldo de pontos é por plano desde a 077, mas o índice da 045 ficou: o cliente com saldo num plano não ganhava ponto no
    segundo plano da mesma empresa (o 23505 derrubava a pontuação do pedido inteiro). Hoje nenhuma empresa tem dois planos.
- **Delivery — o pedido do Pix só aparece no painel depois de pago, a conclusão sem o código só com o presidente ou a senha de um
  gerente, e a loja no rastreio do cliente (07/12; sem migration; ERR-1543, ERR-1544, ERR-1545; o teste do dono com o pedido nº 22).**
  **Vai no `.zip`** — a loja com servidor só tem a correção com ele (o painel dos PCs da loja fala com o servidor da loja):
  - o quadro do painel (`GET /delivery/pedidos`) não traz mais o pedido que espera o Pix ou o sinal (nem o vencido sem pagar) e
    não traz o código do cliente;
  - as portas que concluem o pedido em rota — "Finalizar" e "Avançar" do painel, o "Entregar" do balcão e o app do entregador
    (o segundo toque no QR não conclui mais) — seguem a regra do código; a rota nova `POST /delivery/pedidos/:id/entregue-sem-codigo`
    (a senha de um gerente) e o diálogo do código e da senha no painel.
  O rastreio do cliente (`/r/…`, a loja no mapa e o texto novo) e os avisos do Mister são da nuvem: valem no deploy. **Não pede
  `.exe` nem APK** (não tocou `edge/`, o sync nem o app do entregador — a mudança do entregador é só no servidor).

- **Promoções — as pendências do dono da R1b: o cashback já gasto se perde, a variação obrigatória no servidor e o cupom
  desligado (07/12; PR #1682; migration 565, só nuvem; ERR-1539, ERR-1540, ERR-1541).**
  **Vai no `.zip`** (a API do servidor da loja). **Não pede `.exe`** (nada do `sync`/`edge`/daemon mudou; nenhuma tabela nova).
  - **Cashback (regra do dono, 07/12):** o cancelamento tira só o que AINDA resta do crédito do pedido no saldo — o que o cliente
    já gastou se perde, nunca vira dívida escondida; a alteração do pedido que baixa o valor segue a mesma regra.
  - **Migration 565** (só nuvem; aplicada antes do merge): tira dos 30 pedidos cancelados que ainda tinham o cashback creditado
    só o que restava no saldo, com a mesma conta do serviço (o id do estorno é o mesmo do serviço: nada em dobro).
  - **Fechamento do cardápio:** o produto com variação ativa exige a variação escolhida também no servidor (antes, só a tela); o
    cupom desligado entre a leitura e a reserva não gasta mais o uso.
- **O marketing do Liame no Mister — PC11c: os cinco avisos, as telas e o "Parar de receber o resumo" (06/12; sem migration).**
  Tudo só da nuvem: os avisos do grupo "Marketing (Liame)" correm na volta dos avisos (nuvem; dependem de `MISTER_MARKETING=1`
  na API), a rota do cartão `GET /marketing/liame/cartao` e a `POST /aplicativos-conectados/:id/parar-de-receber` são
  `@CloudOnly`, e as telas (o cartão no Resumo do Mister, o grupo em Avisos e relatórios, o bloco "Envia ao Regem" em
  Aplicativos conectados) só falam com elas. O `.zip` leva o código sem efeito na loja; **não pede `.exe`** (não tocou `edge/`
  nem o sync; nenhuma tabela nova).
- **Atendente — o motivo de tirar item ser com a equipe, no pedido pago no Pix (06/12; sem migration; ERR-1537; o pedido nº 84).**
  No pedido pago no Pix em que só dá para PÔR item, o `ver_pedido` agora passa à IA o motivo exato de tirar ser com a equipe — o
  mesmo texto que a gravação devolve (o ajuste desligado, o servidor da loja antes da 1.30.18, o pedido pronto, a nota emitida, dois
  Pix, cashback ou fidelidade) — com "sem acrescentar outro": a IA não inventa mais "já está em produção". Vai no `.zip` sem efeito
  na loja (o motor do atendente não liga no servidor da loja). **Não pede `.exe` nem APK.**

- **Auditoria de Promoções — 2º PDF da rodada 1 (PROMO-R1-27 a 56) (06/12; PR #1677; migrations 562, 563 e 564).**
  **Vai no `.zip`** (a API e as telas do servidor da loja). **Não pede `.exe`** (nada do `sync`/`edge`/daemon mudou).
  - **Migrations:**
    - **562** `campanha.assinatura_da_criacao` — só nuvem; aplicada antes do merge;
    - **563** `fidelidade_resgate.pontos_custo` + a função `fidelidade_pontos_do_extrato` com o custo de cada prêmio — **nuvem e loja**:
      a nuvem antes do merge, a loja ao atualizar (a **274** mudou junto: a loja reaplica todas e a correção 4b dela usa a mesma conta);
    - **564** `clube_direito.meta_regra` + `revogado_em` + o índice da fila — só nuvem; aplicada antes do merge.
  - **Cashback, pontos e vales:**
    - o cancelamento não desconta de novo a parte do cashback que já venceu (o estorno continua um só por pedido);
    - trocar pontos por vale debita e emite na mesma transação; a chave da intenção (`chave`) devolve o mesmo vale na repetição;
    - o crédito novo não encurta mais a validade do saldo que o cliente já ganhou (o gatilho do extrato é o único que grava a validade).
  - **Fechamento do pedido no cardápio:**
    - só os vales que abatem algo ficam usados (uma conta de benefícios para a prévia do robô e o fechamento);
    - o teto de cupom + cashback compara o cashback realmente usado depois do cupom;
    - o cupom de frete grátis não gasta o uso na retirada nem na entrega que já sai sem taxa;
    - a sugestão de cupons volta a mostrar o cupom que perdeu a condição de aniversário;
    - o preço anunciado com variação é o mesmo que o pedido cobra (o menor da variação ativa, sem "de").
  - **Vitrine do cardápio e banners:**
    - o cupom guardado pelo banner fica esperando o mínimo e entra quando os itens chegam lá; é conferido de novo antes de enviar;
    - a validade aparece no dia certo (data civil) e a vitrine mostra o teto ("50% off (até R$ 5,00)");
    - o seletor de cupons do banner separa "não li" de "vazio", com "Tentar de novo";
    - o banner de vagas abre a página da própria loja; a de outra loja só se for a única ligada da empresa.
  - **Fidelidade e clube:**
    - mudar a meta não muda o custo do prêmio já ganho; reativar o plano volta a pontuar; retirar mais pontos que o saldo dá 400 com o
      saldo; o desconto de % em centavos;
    - o prêmio surpresa desligado não concede mais nada novo; o cupom da meta que caiu com o cancelamento é revogado se ainda não foi usado
      (o usado fica — decisão adotada pela recomendada) por uma rotina da nuvem de 1 min; um mês dá selo em uma cartela só.
  - **Campanhas (Delivery › Marketing):**
    - criar campanha grava tudo numa transação com a chave da intenção (não monta duas filas);
    - o modelo Aniversário abre com os aniversariantes da semana; "Nova campanha" começa com o código limpo; o código é conferido antes
      de programar o envio (inexistente, vencido, esgotado, desligado ou com outro tipo/valor/validade);
    - "Campeões (3+ no mês)" = mês civil; a prévia e a criação separam o público pela mesma expressão;
    - o histórico e a lista de SAIR vão em páginas com o total real, "Em envio" para pausar, busca e "Tentar de novo";
    - as automáticas não perdem o que a pessoa mexeu enquanto o salvar anterior está pendente.
  - **Contratos que mudaram:** `GET /campanhas` e `GET /campanhas/optout` devolvem página (`{itens, total, …}`; a tela aceita o array
    antigo); rota nova `GET /campanhas/cupom`; `POST /campanhas` aceita `chave`; `POST :token/cupom` e `GET :token/cupons-disponiveis`
    aceitam `tipo` e `taxa`; `POST /publico/cardapio/:token/cashback/resgatar` aceita `chave`.

- **Auditoria do Estoque — 2º PDF da rodada 1 (EST-R1-51 a 71 e as variantes 45 e 46) (06/12; PR #1675; sem migration).**
  **Vai no `.zip`** (a API e as telas do servidor da loja):
  - **Venda e baixa:**
    - entregar o pedido já pago no totem não baixa o estoque de novo;
    - a venda baixa no dia da loja (`diaDaLojaDoEstoque`), também no estorno, no cancelamento e na perda;
    - a saída em lotes decimais não deixa resto de 0,0000000000000001 no último lote.
  - **Ordens e fichas:**
    - trocar a ficha na "Nova ordem" troca a saída; o produto de OUTRA ficha é recusado com 400 `SAIDA_DE_OUTRA_FICHA`;
    - quantidade, fator ou custo negativo na ficha é recusado na porta, no serviço e na tela;
    - a gravação da ficha lê pela conexão da transação, sem esgotar o pool.
  - **Etiquetas e vistorias:**
    - a etiqueta "Usado" vence pela mesma conta do "Novo → aberto", e a data inválida dá 400, não 500;
    - a gaveta abre pelo dia do servidor e só manda a fabricação que a pessoa escolheu;
    - a fonte excluída, desativada ou esgotada é recusada com 409 `FONTE_INDISPONIVEL`. **Contrato:** o lote excluído passa de 404 a 409;
    - a vistoria leva a chave da intenção, então a repetida devolve a gravada e não grava a 2ª.
  - **Contagem:**
    - criar lista em "Todas as lojas" numa empresa de várias lojas devolve 400 `CONTAGEM_ESCOLHA_A_LOJA`;
    - a lista antiga sem loja não inicia nem salva (400 `CONTAGEM_LISTA_SEM_LOJA`); o ajuste grava a loja da lista;
    - a lista não nasce vazia quando o único produto foi excluído no meio;
    - a chave reenviada em outra loja devolve 409 `LISTA_DE_OUTRA_LOJA`, sem os dados da outra;
    - o Mister recusa a lista sem loja pela mesma regra.
  - **Pausa por estoque e vitrine:**
    - o recálculo que esperava a vez relê o ajuste e não pausa se o gestor desligou no meio;
    - a vitrine do cardápio usa a regra do fechamento (`esgotadosAgora`), inclusive o produto de revenda.
  - **Painel do Estoque:**
    - o aviso de leitura some quando as leituras voltam;
    - o interruptor "Pausar no cardápio ao esgotar o estoque" só aparece com o valor lido do servidor ("Lendo…", "Não consegui ler…" com "Tentar de novo").
  - **Compras, recebimento, fornecedores e planilha:**
    - a nota por foto do Mister do mesmo código em outra unidade (G → KG) não herda a conta da anterior;
    - a conferência da compra soma e conta as contas a pagar pela regra do servidor (R$ 0 digitado vale; em branco = o do pedido);
    - o pedido recebido sem conferência mostra "estimativa · recebido sem conferência";
    - a chave do fornecedor reenviada com outros dados devolve 409 `FORNECEDOR_JA_CRIADO` com o gravado;
    - o detalhe do recebimento mostra o nome comercial da compra;
    - a marca com vírgula volta inteira do próprio arquivo do Regem (as marcas saem separadas por "; ").
  **Não pede `.exe`**: nada do `sync`/`edge` mudou e não há tabela nova. Até o `.zip`, o servidor da loja segue com as regras antigas.
  A tela nova que fala com ele:
  - manda a `chave` da vistoria, que o DTO antigo descarta (`whitelist`) sem quebrar;
  - mostra o rótulo antigo do pedido recebido, porque o servidor antigo não manda `conferida`.

- **Tempo estimado automático — F2b: o servidor e as telas (06/12; mig 561, só nuvem; protótipo
  `mockups/regem-tempo-estimado.html` aprovado; ramo `feat/tempo-estimado-f2b`, uma PR só).** Os ajustes de cada loja
  (`tempo_loja_ajuste`) e o "Está chovendo" (`tempo_chuva`) moram na nuvem; o `TempoAgoraModule` roda nos dois lados — **no
  servidor da loja ele pede à nuvem** (token do sincronismo) o "tempo agora", a chuva e a causa do episódio, e mostra "sem
  conexão" quando não alcança. As telas: Delivery › Configurações › "Tempo estimado automático" (só pela nuvem — no servidor
  da loja a tela diz isso) e as faixas e o "🌧 Está chovendo" no Painel do Delivery (estes também no servidor da loja, pela
  rota acima). **Vai no `.zip`** (o módulo novo na API do servidor da loja e a tela do painel; sem ele, o painel da loja com
  servidor não mostra as faixas) e **PEDE `.exe`**: o `sync-daemon.mjs` classifica as duas tabelas como SO_NUVEM (V21) — elas
  não existem no banco da loja, então o daemon antigo segue igual até o `.exe`.

- **Tempo estimado automático — F1 (medir e guardar, em modo sombra) e F2a (o atendente com a promessa de cada canal e o
  motivo nas desculpas) (06/12; mig 560, só nuvem; plano `docs/plano-tempo-estimado.md`, aprovado pelo dono em 06/12).**
  A rotina e as cinco tabelas são **só da nuvem**: no servidor da loja a rotina sai na hora (`ehServidorLocal()`) e as
  tabelas não existem. **Vai no `.zip`** só por levar o código novo do servidor (sem efeito na loja) e **PEDE `.exe`**: o
  `sync-daemon.mjs` classifica as cinco tabelas como SO_NUVEM (V21) — como elas não existem no banco da loja, o daemon antigo
  segue igual até o próximo `.exe`.

- **Estação de impressão — "Marcar todos" na fila antiga (06/12; sem migration; pedido do dono).** No painel do ícone "Regem
  neste PC", a faixa "Cupons que esperam há mais de 10 minutos" ganha **"Marcar todos"** (com tudo marcado vira "Desmarcar
  todos"; só marca — imprimir e descartar seguem nos botões dos marcados, com a pergunta); a lista refeita a cada leitura
  **guarda as marcas pelo id** (antes as apagava) e o cupom novo entra desmarcado; com a lista inteira marcada, "Imprimir os
  marcados" **pergunta** como o "Imprimir todos". **Vai no `.zip`** (muda a `RegemEstacao.cs`: a atualização troca o ícone do
  servidor da loja, que vale no próximo login) e **PEDE `.exe`** nos PCs com impressora (estação): neles o ícone só muda
  reinstalando.

- **Perda por PARTE no cancelamento: o combo, o trio e o item com opções (06/12; sem migration).** **Vai no `.zip`** (a API do
  servidor da loja: as rotas `GET /delivery/pedidos/:id/perda/partes` e `GET /vendas/cupons/:id/perda/partes`, o corpo da perda
  com `partes` e a conta por parte no `vendas.service`; a tela "O que se perdeu?" com "Escolher as partes"). **Não pede `.exe`**:
  nada do `sync`/`edge` mudou, as linhas de Desperdício e os movimentos são os de sempre (ids por `uuidDeChave`). Até o `.zip`, a
  tela nova que fala com um servidor de loja antigo não acha a rota das partes e volta à lista de antes (só o item inteiro).

- **Estoque — Movimentações do produto: corrigir e desfazer lançamentos, o recebimento inteiro, o contado por item e o documento
  item a item (04–05/12; mig 554; frente M0 a M3, protótipo `mockups/regem-estoque-movimentacoes.html` aprovado em 04/12).**
  **Vai no `.zip`** (a API do servidor da loja: as rotas `/estoque/movimentacoes`, `/estoque/movimentos/:id/corrigir|desfazer`,
  `/estoque/recebimento/{pedidos|notas}/:id/desfazer`, `/estoque/contagens/itens/:id/corrigir` e a leitura do documento; as telas
  — a gaveta "Movimentações" em Estoque › Produtos, "Corrigir" em Estoque › Recebimento e "Abrir" no histórico da Contagem; e a
  **mig 554**, que a loja aplica ao instalar: `corrige_id` e `autorizado_por` em `movimento_estoque`). **Não pede `.exe`**: o
  `sync-daemon.mjs` não mudou — ele lê as colunas do banco da loja (`colunas()`), então as duas novas viajam como as outras; na
  nuvem, a correção que sobe da loja refaz o custo dela pela mesma conta (`refazerCustoDasCorrecoesQueSubiram`, só com a 554 no
  banco). **Da loja:** até o `.zip`, o app aberto pelo servidor da loja não tem as rotas nem as telas novas. **Migration 554 na
  nuvem antes do merge.**

- **O Mister lê o marketing do Liame — PC11b (05/12; mig 558, SÓ NUVEM, sem `drop` — vai pelo MCP antes do merge).** A consulta
  `marketing_da_loja` (desligada até `MISTER_MARKETING=1` na API da nuvem), a rota de leitura `GET /marketing/liame`, os dois
  ajustes em `mister_conversa_config` e o bloco no resumo da semana. Tudo só da nuvem (o Mister e a rota são `@CloudOnly`): o
  `.zip` leva o código sem efeito na loja; **não pede `.exe`** (não tocou `edge/` nem o sync — `mister_conversa_config` já é
  `SO_NUVEM`).
- **Desempenho — auditoria R2 (05/12; mig 559; DES-R1-24 a 39 e os laterais; ERR-1470 a 1472, 1474, 1475).** **PEDE `.exe` E
  `.zip`.** **No `.exe`** (só ele troca): o `sync-daemon.mjs` — a descarga explícita pela chave primária, os avisos da
  telemetria do recebimento e da conferência rápida dos pedidos depois do commit (ERR-1470) e a deduplicação da telemetria
  que esquece a chave vencida. Nenhuma env nova. **No `.zip`**: a API (Curva ABC e ranking com os descontos só do período e
  com desempate; o Painel pelo intervalo do dia; a regra do canal pela comanda com a empresa — no servidor da loja era ela que
  lia a `pedido_externo` inteira, ERR-1474; a rota da venda só com equipamento da própria empresa, ERR-1471; a venda e a
  alteração do pedido lendo o módulo KDS pela própria transação, ERR-1472; destinos, opções, etiquetas e o contexto da venda
  em lote; o aviso do ponto por empresa; comanda, escolhas do checkout, ponderação das entradas e a memória das sessões) e as
  telas (WhatsApp, Painel de produção, Encomendas e Frota param de ler com a aba oculta; o resumo do KDS; a vitrine do
  cardápio; Delivery › Configurações carrega o painel de Atendimento sob demanda). **Migration:** a 559 (dois índices de
  período, sem `@cloud-only`) a loja aplica sozinha ao atualizar. Não pede APK.

- **O aviso do painel quando a devolução no Pix não vale manda cancelar e refazer, não "salvar sem devolver" (05/12; sem
  migration; ERR-1473).** **Vai no `.zip`** (a tela e a prévia do servidor da loja); **não pede `.exe`**. O botão "Salvar sem
  devolver" (e o texto "devolva pelo app do banco") saiu: o servidor recusa a gravação do pedido pago que mudaria de valor
  (PAGO_ONLINE). No lugar, "Cancelar o pedido" (o Pix volta inteiro) e o texto que manda refazer só com os itens que ficam;
  o item de R$ 0,00 salva como sempre. Na nuvem, vale com o merge.

- **O Pix das formas cadastradas é o Pix online no cardápio (05/12; sem migration; ERR-1468).** **Vai no `.zip`** (a API do
  servidor da loja com a mesma regra — o cardápio do cliente e o atendente leem a nuvem, então na nuvem vale com o merge);
  **não pede `.exe`**. A forma de Financeiro › Formas de pagamento do tipo Pix, marcada "Mostrar no cardápio digital", vira o
  Pix online (o QR na hora) na loja que cobra online; antes ia com o nome e o pedido nascia "na entrega".

- **Tirar item de pedido pago no Pix e devolver só o valor dele (05/12; mig 557, só nuvem; instruções do atendente .f85).**
  **PEDE `.zip` E `.exe`.** **No `.zip`**: a API do servidor da loja (o `alterar` do `delivery.service` que aceita
  `devolverNoPix`, confere ao centavo e grava `devolucaoPix` na alteração; a pedida da nuvem com a devolução só vai ao servidor
  na versão `VERSAO_QUE_DEVOLVE_NO_PIX = '1.30.18'` — **se a release sair com outro número, mudar a constante em
  `pedido-alterado/devolucao-pix.ts` antes**; abaixo dela a devolução fica com a equipe) e as telas (o diálogo "Tirar e
  devolver" no detalhe do pedido, a situação da devolução na gaveta da alteração — no servidor da loja, "não li a situação",
  porque a fila mora na nuvem). **No `.exe`**: o `sync-daemon.mjs` com `pedido_devolucao_pix` em `SO_NUVEM`. Na nuvem,
  tudo no ar com o merge; a loja com servidor fica com a equipe até o `.zip`.

- **Desempenho — auditoria R1 (05/12; migs 555 e 556; DES-R1-01 a 23).** **PEDE `.exe` E `.zip`.** **No `.exe`** (só ele
  troca): o `sync-daemon.mjs` (o reenvio da `sync_fila` com uma escrita por grupo; as buscas por id pela chave primária; a
  batida que conta só as impressões com erro e as que esperam) e o módulo novo `edge/sync-consultas.mjs` (o `package.mjs`
  copia a pasta `edge` inteira e o `.iss` leva `regem-edge-dist\*`, então ele entra sem mudar o empacotador). Nenhuma env
  nova. **No `.zip`**: a API (estoque por loja numa passada, painel e Retirada / Encomendas com o filtro antes do limite,
  mesa e cardápio em lote, KDS com os itens agrupados, o módulo de várias lojas numa consulta — `ModuloService.ativoNasLojas`)
  e as telas (tempo real com uma conexão por aba, releitura do KDS
  agrupada, leitura que para com a aba oculta, Delivery › Configurações com a leitura por seção). **Migrations:** a 555
  (três índices parciais — o da batida, `idx_impressao_situacao_viva`, é o que faz a contagem das impressões valer no Postgres 17
  da loja) a loja aplica sozinha ao atualizar; a 556 (tira três índices repetidos) também. As 139, 218 e 274
  deixaram de criar a cópia, sem efeito numa loja que já as rodou (a 556 apaga). Não pede APK.
- **Edge — auditoria R1 do prompt único (04–05/12; sem migration; ERR-1408 a ERR-1443 e ERR-1447 a ERR-1450; EDGE-R1-51 a 79).** **PEDE `.exe` E
  `.zip`** — e o dono pediu o `.exe` novo ao fim desta auditoria (memória `pedido-exe-fim-auditoria-edge`). **No `.exe`** (só ele
  troca): o `sync-daemon.mjs` (conferência por id contínua do dinheiro — envs novas `SYNC_CONFERENCIA_CONTINUA_MS` (0 desliga),
  `_MARGEM_S`, `_LIMITE_MS`, com padrão; o fim da reconciliação na transação; a fila ilegível ≠ vazia; o vínculo do cliente na
  `sync_fila`; a licença sem renovação com a tolerância; a ordem da restauração; a saúde para o painel), o
  `sync-reconciliacao.mjs`, o `contato-nuvem.mjs`, o `marcador-backup.mjs`, o `gen-cert.mjs`, o `RegemServidor.cs` (o ícone), o
  `backup.ps1`, o `instalar-tudo.ps1` (também o `Reautorizar-Edge` com a loja), o `parar-servicos.ps1`, o `assistente-nuvem.iss` e o `regem-edge.iss` (o instalador manda a
  loja), o `edge-web.mjs` e o `encaminhar-ao-app.mjs` (novo), e o `achar-servidor.mjs` da ESTAÇÃO DE IMPRESSÃO (a estação só troca
  com o `.exe`). **O `atualizar.ps1` novo (EDGE-R1-56: registrar o serviço de impressão que falta) só roda na atualização
  SEGUINTE** — a tarefa roda o script instalado (V52). **No `.zip`**: a API e as telas do servidor da loja (o envio imediato
  assinado com `rapido-<ms>`, a rota local `GET edge/saude`, o painel do servidor, Equipamentos, Impressoras, o "Lugar no fluxo"
  do KDS). **ORDEM (EDGE-R1-78): a nuvem com este código ANTES de a loja receber o `.zip`** — o envio imediato assinado só é
  reconhecido pela nuvem nova (o merge implanta a nuvem; o `.zip` vem depois, como sempre). **Licença:** a `ativacao` passa a
  ser uma por servidor de loja; a 1ª instalação do servidor de uma loja NOVA não pede o código da trava (decisão a confirmar
  com o dono). Não pede APK.
- **Estoque — auditoria R1 do prompt único (04/12; sem migration; ERR-1323 a ERR-1354; 30 achados).** O movimento à mão com a
  chave da intenção, a unidade vista e o dia da loja (rota nova `GET /estoque/hoje`); a conferência que bate grava o ajuste 0
  `saldo_contado` e a contagem antiga não a desfaz; o histórico pela loja do movimento; o insumo sem ficha viva se exclui; a
  unidade da ligação guardada mesmo valendo 1; "Reativar estoque" numa transação; a "Categoria" da planilha do Regem inteira;
  massa de opções com teto (400); a porção da ficha na unidade do rendimento; a ordem que não volta depois do desfecho e a
  recorrente com chave; a etiqueta só com lote da loja dela e a chave com trava; as validades no fuso da loja de cada lote e
  "validade a confirmar"; a perda que pede a loja e trava o custo médio; a vistoria no dia da loja (rota nova
  `GET /vistorias/hoje`); nota e pedido sem número negativo, o aviso de nota repetida pelo servidor, o pedido de compra inteiro
  com chave. Vai no `.zip` (as telas e os serviços do Estoque rodam também no servidor da loja). **Não pede `.exe`** (não toca
  `backend/edge/` nem o sync) **nem APK**.
- **KDS: os adicionais e a observação do item em vermelho e negrito (04/12; sem migration; pedido do dono).** Tom novo
  `destaque` nos dois temas (contraste medido ≥ 4,86:1), no cartão por pedido e por item e no KDS de despacho. **Vai no `.zip`**:
  a tela do KDS da loja (a TV box e o PC) é servida pelo servidor da loja — até o `.zip`, o KDS da loja segue com os adicionais
  na tinta; o KDS aberto pela nuvem já mostra o vermelho depois do deploy. Não pede `.exe` nem APK.
- **O Delivery Direto e o motor Open Delivery saem do Regem (04/12; sem migration; pedido do dono).** Saem o canal da lista de
  Delivery › Configurações › Integrações, o serviço e o poller `integracoes/open-delivery/`, o tradutor e o status back, os rótulos
  e as logos (painel e app do entregador). Nenhuma loja usava (nuvem conferida: zero integração, pedido e envio). As correções do
  Delivery Direto citadas nas rodadas 1 e 2 de Integrações abaixo não vão mais. **Vai no `.zip`** (o poller deixava de existir no
  servidor da loja; as telas). Não pede `.exe` (nada em `backend/edge/` nem no sync). **APK do entregador:** só a logo e o rótulo do
  canal saíram — foi no APK 0.1.0+19 de 07/12.
- **KDS: a abertura grava só o escolhido e o destino do setor/produto não some no sync (04/12; sem migration; ERR-1301 e
  ERR-1316).** Configurações › Produção & KDS › Telas de KDS: a gaveta "Como o KDS … abre" parte do que está salvo — a opção
  que ninguém escolheu fica sem marca ("cada aparelho usa o que estiver nele") e não vai ao salvar; antes a primeira gravação
  levava os 11 padrões (canal "Balcão / Salão") e o KDS passava a esconder o delivery. Os destinos do setor e do produto trocam
  só a diferença (a linha que continua não é regravada), e o par recriado com id novo entra adotando o par nos dois sentidos do
  sync (`PAR_UNICO_NO_ENVIO` na nuvem; `CHAVES_DE_NEGOCIO` do pull em `edge/pull-chave-de-negocio.mjs`). Vai no `.zip` (a
  gaveta e os gravadores rodam no servidor da loja). **Pede `.exe`** (toca `backend/edge/`: o pull da loja só adota com ele).
  Não pede APK.
- **Atendente — a avaliação pela API oficial (04/12; sem migration).** A loja de avaliação fala pelo canal da loja real (a Cloud
  API da Meta) com um número fictício que o transporte nunca envia: todo pedido à Meta do `whatsapp-cloud.service.ts` passa por uma
  porta única (`pedirAMeta`) que segura o número da avaliação e qualquer pedido de dentro de uma vez dela. Para as outras lojas nada
  muda. Vai no `.zip` sem efeito na loja (a avaliação roda só na nuvem). **Não pede `.exe` nem APK.**
- **Atendente — a 15ª rodada (04/12; sem migration; instruções .f72; ERR-1355 a ERR-1357).** A frase que desdiz um valor já dito
  sem dar o certo sai da resposta e da memória; a linha que fala de acompanhar o pedido leva o link de acompanhamento (não o do
  cardápio); na entrega abaixo do mínimo, o "mais alguma coisa?" oferece o item que completa o valor. Nas instruções: o prédio sem
  poder descer (pago, portaria; a pagar, outra pessoa desce e o recado vai pela observação) e o endereço dito antes de pedir vale
  como a entrega. Vai no `.zip` sem efeito na loja (o motor do atendente não liga no servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a 16ª rodada (04/12; sem migration; instruções .f73; ERR-1376 a ERR-1381).** "Opção 1" confirma o resumo; a
  "correção" que diz "não está confirmada" sobre o que já foi dito sai da resposta; o link do cardápio anunciado sem a ferramenta é
  buscado pelo código; a vírgula antes do link que vira botão sai; o aviso de situação não dobra o "#" ("##23"); na avaliação, o
  cliente simulado ainda diz se terminou na última vez. Nas instruções: o pedido atrasado com o cliente insistindo (sem repetir,
  outra pessoa pode receber), o "pode fechar" dito junto com os itens, o item já pedido vai ao pedido sem "Adiciono?" e o horário
  agendado sem "a partir de". Vai no `.zip` sem efeito na loja (o motor do atendente não liga no servidor da loja; o aviso de
  situação sai da nuvem). **Não pede `.exe` nem APK.**
- **Atendente — a 17ª rodada (04/12; sem migration; instruções .f74; ERR-1390 a ERR-1393).** Sai a frase da .f73 que fazia o
  atendente tirar e pôr de volta o que já estava no pedido; a frase "apaguei sem querer e já coloquei de volta" sai da resposta; o
  cliente que vai ver e volta não recebe opções; "pelo link" não é pedido do link. Nas instruções: a pergunta direta sobre a previsão
  primeiro, "foi engano" no pedido igual cancela direto e o cupom insistido sem repetir a explicação. Vai no `.zip` sem efeito na
  loja (o motor do atendente não liga no servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a 20ª rodada (04/12; sem migration; instruções .f77; ERR-1402 e ERR-1403).** A frase em que a IA fala da própria
  resposta ("Sua resposta pode ficar vazia.", "Empty response since the system already sent…") sai antes de ir ao cliente — vazou
  2 vezes na loja de avaliação, nenhuma na loja real até 04/12; o "se passar das 22h54, é só me chamar" já dito na conversa não se
  repete. Nas instruções: sem os mais pedidos, o "não tenho esse número" uma vez só. Vai no `.zip` sem efeito na loja (o motor do
  atendente não liga no servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a 21ª rodada (04/12; sem migration; instruções .f78; ERR-1404 a ERR-1407).** "Quer acompanhar pelo link?" leva o
  link de acompanhar, nunca o do cardápio; "amanhã" não conta como "manhã" no horário; o "2" sozinho que escolhe uma opção do menu
  vai à IA como a opção; a mudança de horário do agendado devolve a hora em que a cozinha começa (o `mudarHorarioDoAgendado` do
  cardápio devolve `comeca` a mais — campo novo, nada some). Nas instruções: nada de "fica anotado", nada de "ative o aviso de
  chegada" e o contato da equipe respondido. Vai no `.zip` sem efeito na loja (o motor do atendente não liga no servidor da loja).
  **Não pede `.exe` nem APK.**
- **Um aviso só no aceite do pedido (05/12; sem migration; ERR-1463; regra do dono).** Na loja da API oficial, o aceite manda UMA
  mensagem ao cliente: o "em produção" (ou o "agendado") com o código de entrega dentro. O código não sai mais à parte, e o pedido
  que o atendente registra e a loja aceita na hora é avisado só pelo resumo dele, com o código. Vai no `.zip`: no servidor da loja,
  a resposta "foi junto do aviso" da nuvem não vira registro de "código de entrega", e o aceite ganha as opções novas. A loja de
  versão antiga já recebe uma mensagem só, porque quem decide é a nuvem. **Não pede `.exe` nem APK.**
- **Atendente — a 27ª rodada (05/12; sem migration; instruções .f84; ERR-1460).** A troca da forma de pagamento para a MESMA forma
  ("Cartão" gravado cru → "Cartão (maquininha)") vira "já está assim", sem conferência; na retirada, nenhum texto diz "o entregador
  leva a maquininha"; a alteração do pedido (pela equipe ou pelo atendente) não reenvia mais o aviso de status "Recebemos seu
  pedido… em produção" ao cliente — só a troca de tipo com o pedido pronto. Vai no `.zip`: no servidor da loja, a alteração aplicada
  ali para de encaminhar o aviso repetido à nuvem. A hora por extenso na resposta em áudio (ERR-1461) é só da nuvem: a voz sai pelo
  DMS Graph, que o servidor da loja não chama. **Não pede `.exe` nem APK.**
- **Avaliação do atendente — a 26ª rodada (05/12; sem migration; versão .f83; ERR-1459).** A loja de avaliação ganha o histórico de
  vendas a cada rodada (a busca traz os mais pedidos, como a loja real). Só a avaliação na nuvem muda — nada vai à loja. **Não pede
  `.exe`, `.zip` nem APK.**
- **Atendente — a 25ª rodada (05/12; sem migration; instruções .f82; ERR-1456 a ERR-1458).** "Pode registrar, pode ser o número 1"
  confirma o resumo ("pode ser" sozinho continua não confirmando); o "é só me chamar" já dito não se repete; a vez do nome confirma o
  nome do WhatsApp já usado; o "só o X mesmo" fecha os itens sem a oferta do trio; na passagem à equipe, o que o cliente recusou não
  volta. Vai no `.zip` sem efeito na loja (o atendente e a confirmação do resumo só rodam na nuvem). **Não pede `.exe` nem APK.**
- **Atendente — a 24ª rodada (05/12; sem migration; instruções .f81; ERR-1453 a ERR-1455).** "É só usar o link" leva o link; o
  "Oi, Nome!" de novo no meio da conversa sai; o cancelamento confirma curto, sem repetir o aviso do Regem. Nas instruções: quem só
  quer entender ouve a explicação sem "qual você prefere?". Vai no `.zip` sem efeito na loja (o motor do atendente não liga no
  servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a 23ª rodada (05/12; sem migration; instruções .f80; ERR-1451 e ERR-1452).** O item que completa o mínimo da
  entrega é oferecido uma vez só (a quem recusou, a retirada ou deixar para depois); na avaliação, o caso de cada situação sai da
  fila quando ela termina. Nas instruções: "deixo para depois" cancela e se despede, sem "quer que eu cancele?". Vai no `.zip` sem
  efeito na loja (o motor do atendente não liga no servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a 22ª rodada (05/12; sem migration; instruções .f79; ERR-1444 a ERR-1446).** "Quando ele chegar, eu aviso por aqui"
  sai quando o pedido não tem aviso de chegada, e "não prometa" escrito ao cliente sai; na avaliação, quem só quer saber encerra sem
  emendar um pedido. Nas instruções: no pedido igual, "foi repetido" cancela direto e o anterior é dito como o mesmo pedido, nunca
  "mande sim sozinho". Vai no `.zip` sem efeito na loja (o motor do atendente não liga no servidor da loja). **Não pede `.exe` nem
  APK.**
- **Atendente — a 19ª rodada (04/12; sem migration; instruções .f76; ERR-1398 a ERR-1400).** A frase escrita na mesma linha da
  reação ("REACAO: 😊 Que bom!") fica no texto — antes o cliente não recebia nada, também na loja real (2 das 3 reações desde 29/11);
  vale para o Mister também. A loja de avaliação ganha o tempo da retirada. Nas instruções: nada de "fechei o pedido" depois do
  "só isso", a entrega já dita abaixo do mínimo oferece a retirada sem perguntar o tipo de novo, e a equipe recusada não volta. Vai no
  `.zip` sem efeito na loja (o motor do atendente e o Mister não ligam no servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a 18ª rodada (04/12; sem migration; instruções .f75; ERR-1394 a ERR-1396).** A frase solta que só explicava uma
  correção tirada sai junto; "Já respondi isso:" sai do começo da frase; "acompanha o andamento" não leva o link do cardápio. Nas
  instruções: o "desisti" logo depois do pedido registrado cancela o pedido já feito, "é só mandar aqui no zap?" recebe o sim e a
  pergunta repetida sobre ser robô se responde sem cobrar. Vai no `.zip` sem efeito na loja (o motor do atendente não liga no
  servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a loja de avaliação com o que a loja real tem (04/12; sem migration; instruções .f71).** O horário de verdade
  (entrega e retirada separadas), a promoção, o banner, o cashback e a fidelidade cadastrados só durante a rodada, e as situações
  A12, A13, A14 e B17. No produto: "tem promoção?" diz também o produto com preço de promoção e os banners; "até quando vale o meu
  cashback?" tem a data. Vai no `.zip` sem efeito na loja (o motor do atendente não liga no servidor da loja). **Não pede `.exe` nem
  APK.**
- **Atendente — a 14ª rodada e o link da loja real (04/12; sem migration; instruções .f70; ERR-1321).** Abaixo do mínimo da
  entrega, o `mexer_no_pedido` devolve `minimoDaEntrega` com o item que completa o valor (escolhido pelo Regem); "Pode registrar"
  num menu de Sim ou Não é o sim; o "da manhã" que o cliente disse vai junto do horário; "o cardápio está no botão aqui embaixo"
  leva o link (o botão "Ver cardápio" não saía). Vai no `.zip` sem efeito na loja (o motor do atendente não liga no servidor da
  loja). **Não pede `.exe` nem APK.**
- **Atendente — as bandeiras na loja de avaliação (04/12; sem migration).** Cada rodada da avaliação cadastra três formas com
  bandeiras na empresa de avaliação no começo e as apaga no fim; a A5 pergunta pelo vale Ticket e pelo Visa de crédito. Só a
  avaliação (nuvem): vai no `.zip` sem efeito na loja; não pede `.exe` nem APK.
- **Atendente — a 13ª rodada da avaliação (03/12; sem migration; instruções .f69; ERR-1299).** "Número 4 então" é a opção 4
  do menu e "Ah meu filho, tá certinho sim. Pode registrar." confirma o resumo; a pergunta pela forma de pagamento sem as
  bandeiras, a bandeira do cliente só quando a loja marcou alguma; "guardado no pedido" só depois da ferramenta; abaixo do
  mínimo da entrega, um item que completa o valor. Vai no `.zip` sem efeito na loja (o motor do atendente não liga no
  servidor da loja). **Não pede `.exe` nem APK.**
- **Bandeiras aceitas e o atendente (03/12; sem migration; instruções .f68; protótipo `regem-bandeiras-pagamento.html`
  aprovado).** Financeiro › Formas de pagamento: o tipo Vale (refeição e alimentação) ganha "Bandeiras aceitas", "＋ Outra
  bandeira" no cartão e no vale, e "— (não informado)" na coluna; o servidor confere a lista antes de gravar (400 com o motivo).
  O `consultar_loja` do atendente traz as bandeiras de cada forma e a resposta "passa / não passa / não informado". Vai no
  `.zip` (a tela e a conferência do cadastro rodam também no servidor da loja; o atendente é só da nuvem). **Não pede `.exe`
  nem APK.**
- **Atendente — "amanhã (sexta)" no agendado e os mais pedidos de verdade (03/12; sem migration; instruções .f67).** O rótulo
  do agendado diz o dia da semana no "amanhã" ("Agendado para amanhã (sexta), 10:45"); a busca do atendente traz os 3 mais
  vendidos da loja nos últimos 30 dias (`maisPedidos`). Vai no `.zip` (a busca do atendente é só da nuvem; o rótulo é da regra
  comum `common/pedido-agendado.ts`, que também escreve os avisos "agendado" e "horário mudou" ao cliente). **Não pede `.exe`
  nem APK.**
- **Atendente — a 11ª rodada da avaliação (03/12; sem migration; instruções .f66; ERR-1269; entra na `main` depois do corte
  da 1.30.17).** O horário do pedido escrito como observação ("agendar: sexta 10:00") não entra no item nem no pedido — a IA
  recebe o caminho do `agendar`; o produto só pelo que a busca trouxe (nada de "o mais pedido" sem fonte); a volta à bandeira
  reconhecida; "pode registrar?" monta o pedido aqui. Vai no `.zip` sem efeito na loja (o motor do atendente não liga no
  servidor da loja). **Não pede `.exe` nem APK.**
- **⚠️ O instalador parava no meio quando um serviço demorava a subir (03/12; sem migration; ERR-1268) → `.exe` (a 1.30.17
  tem o defeito: NÃO usar o `.exe` 1.30.17 em instalação nova — cortar a 1.30.18).** Na instalação da 1.30.17 no servidor da
  loja, a API demorou a subir e o NSSM escreveu "SERVICE_START_PENDING" no stderr; a partida era `& $Nssm start $s 2>&1` com o
  `Stop` do topo, e o PowerShell 5.1 transformou o stderr em erro: "Nao foi possivel concluir a instalacao do Regem Edge", a
  API no ar e o Sync, a Impressão e o Web PARADOS (a loja sem o app), e as tarefas `RegemEdgeUpdate` e `RegemEdgeRollback` sem
  registro. Agora toda partida do NSSM no instalador passa por `Chamar-Nssm` (`servicos-do-windows.ps1`: devolve o código,
  nunca lança) — a dos 4 serviços node e as 3 do Postgres no `instalar-tudo.ps1` (a da reinstalação que mantém o banco dava o
  mesmo erro com o Postgres já no ar); o fim segue decidindo pelo ESTADO do serviço. A atualização pelo `.zip` já era protegida
  (`Svc` do `atualizacao-comum.ps1`). Teste: `instalar-servicos-r5.spec.ts` (o NSSM falso com a frase da loja — reprova no
  código antigo). **Pede `.exe`; o `.zip` leva os scripts, sem efeito até a próxima instalação.**
- **Atendente — a frase antes da conferência da mudança (03/12; aprovada pelo dono; sem migration; instruções .f65;
  ERR-1267; #1628 — entrou na `main` depois do corte da 1.30.17).** A IA escreve uma frase curta que o Regem confere e põe em
  cima da conferência da mudança do pedido feito, na mesma mensagem; o bloco, os botões e a ordem não mudam. Três orientações
  que vão junto do dado (a trava, o agendar e o cancelamento em rota) dizem só o que fazer. Vai no `.zip` sem efeito na loja (o
  motor do atendente não liga no servidor da loja — `AtendenteService.onApplicationBootstrap`; sem o campo, como no n8n, o
  bloco sai como antes). **Não pede `.exe` nem APK.**
- **Atendente — a 10ª rodada da avaliação (03/12; sem migration; instruções .f64; ERR-1256 a ERR-1262; #1627 — entrou na
  `main` depois do corte da 1.30.17 e NÃO está no `.exe` dela).** O número que escolhe uma opção vai às regras do envio e ao
  `mexer_no_pedido` (o horário como o Regem ofereceu); a sobra do menu e as opções sem sentido saem; a recusa do link vale
  pela conversa; o atendente sabe se o aviso "chegando" vai sair (`avisoDeChegada`). Vai no `.zip` (o agendar do robô também
  roda no servidor da loja; lá as tabelas do entregador não existem e o aviso fica `semAviso`). **Não pede `.exe` nem APK.**

## Última release: `1.30.27` — gerada em 31/12/2026 às 14h36 da `origin/main` `2607148ac` (depois do #1990), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 231.016.053 bytes, SHA-256 `C4CD77AF0497F48EB95D167C6A913BF4007C3E5521B08D8D098A41AE79B32318`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; Node 24.24.0; Postgres 17.12; a ponte 0.8.2 com o Electron 45.8.2) e
Inno 7 (720 s); entregue ao dono em `Documentos\Regem - release 1.30.27 (31-12)` (`RegemEdgeSetup-1.30.27.exe`) com o `LEIA-ME.txt`; **sem `.zip`** e
nada publicado no console. **Por que outra:** a 1.30.26 ainda não tinha sido instalada quando a tela limpa do Atendimento e as entregas de 31/12 ficaram
prontas. **O que leva:** tudo o que está nas seções da 1.30.26 e da 1.30.25, logo abaixo, mais o que entrou do #1979 ao #1990. No servidor da loja, isso é:
a tela limpa do Atendimento, com a origem do pedido e o histórico do cliente (#1983); o aviso do "Pronto" no cartão da Retirada, o botão que abre a conversa
do pedido e as sangrias no turno, com o motivo e quem autorizou (#1982); o "Aguarde o pagamento" enquanto o cliente paga no Pix (#1981); e o "pedir documento"
na via do entregador (#1985). O resto do período é só da nuvem.
**Migrations que rodam na loja:** 627, 628, 635, 638, 640, 652, 658 e 666 (as outras novas são só da nuvem).

**INSTALADA no servidor da loja-piloto em 31/12 às 18:19:55**, com a loja fechada, de casa, por cima da 1.30.24: 8 migrations (627, 628, 635, 638,
640, 652, 658 e 666), os 5 serviços de pé, o `/ping` na 1.30.27 com o banco, Node 24.24.0, Postgres 17.12, as 3 tarefas do Windows, a carga da nuvem
completa às 18:21 (99.940 linhas, sem erro), o `edge_status` em `sync_ok` e a ponte do chat na 0.8.2, com o iFood e a 99 conectados. **Nenhum papel saiu
pelas impressoras do servidor** depois da carga, pelo registro do serviço de impressão e pelas filas do Windows (a correção do ERR-2060 está nesta versão;
a loja estava fechada desde a madrugada, então o caso com vendas recentes ainda não foi provado, e a estação do PC do delivery não foi lida). Os PCs com impressora não precisam reinstalar: a parte que imprime é a mesma da 1.30.22. **A partir desta versão, na loja:** a forma
"Pix transferido" (Financeiro › Formas de pagamento, só o presidente) e os tipos de sangria (Financeiro › Sangrias e gastos › Tipos de sangria)
passam a valer no caixa.

## Release anterior: `1.30.26` — gerada em 30/12/2026 às 17h19 da `origin/main` `51a3189f0` (depois do #1977), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 230.525.387 bytes, SHA-256 `4434CD6BF529F9FAEA064F73A253CDD0E0D2D8C5C5637257FB0055BE3CC8728F`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; Node 24.24.0; Postgres 17.12; a ponte 0.8.2 com o Electron 45.8.2) e
Inno 7 (742 s), na mesma worktree da 1.30.25; entregue ao dono em `Documentos\Regem - release 1.30.26 (30-12)`
(`RegemEdgeSetup-1.30.26.exe`) com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado no console. **Por que outra no mesmo dia:** a 1.30.25 ainda não
tinha sido instalada quando a correção da forma de pagamento (#1977) ficou pronta. **O que leva:** tudo o que está na seção da 1.30.25, logo abaixo,
mais o #1975 e o #1977. No servidor da loja, isso é: nenhuma tela de cobrança abre com a forma de pagamento marcada, e os avisos do Balcão saem no alto
da tela, sem cobrir "Receber" (#1977); o aviso na hora de lançar a conta, das regras do salão, que só aparece com `REGRAS_DO_SALAO=1` na nuvem, e o
`node-forge` 1.5.0 (#1975).
**Migrations que rodam na loja:** 627, 628, 635, 638, 640, 652 e 658 (a 644 e a 649 são só da nuvem).

**Instalação na loja-piloto:** não foi instalada em lugar nenhum; no dia seguinte, a 1.30.27 a substituiu (seção acima).

## Release anterior: `1.30.25` — gerada em 30/12/2026 às 15h34 da `origin/main` `ae546e966` (depois do #1974), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 230.380.408 bytes, SHA-256 `08CE7A65C1D295949D9A3106EBE9750CFD93FBFC47FFBF42396058CE164DA1A6`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; Node 24.24.0; Postgres 17.12; a ponte 0.8.2 com o Electron 45.8.2) e
Inno 7 (809 s), numa worktree off a `origin/main` com a `backend\edge\bundle` ligada à do `C:\Regen` por junção; entregue ao dono em
`Documentos\Regem - release 1.30.25 (30-12)` (`RegemEdgeSetup-1.30.25.exe`) com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado
no console. Pedido do dono de 30/12 ("crie o novo .exe e vamos instalar no servidor"). **O que leva:** tudo o que entrou na `main` desde a
1.30.24 até o #1974 (39 PRs) — as entradas "depois do `.exe` 1.30.24" do Acumulado acima (elas ficam lá porque o `.zip` não saiu). O que
muda no servidor da loja: o total que decide o fechamento, "Um total só" da maquininha e a forma do pedido em "Finalizar e pagar" (#1940 e
#1943); a sangria com tipo e o Pix transferido, que passam a valer no caixa dela (nascem vazia e desligado); a retirada recebida como no
balcão, as escolhas do cardápio em vermelho no KDS e "Trocar entregador" (#1959); a finalização do atendente que vence o aviso do aplicativo
(#1967); "Conferir o endereço" no pedido do Anota AI (#1950); a função, o setor e o "Peça também" que deixam de sumir (#1930); a carga que não
reimprime os cupons da noite (#1938); o prato tirado de venda recusado no balcão (#1963); a bebida destilada que só entra com a nota (#1956); os
avisos do prato e a frase do lacre (#1936); a agenda da manutenção (#1939); e a ponte do chat 0.8.2 (#1969). O resto é da nuvem.
**Migrations que rodam na loja:** 627, 628, 635, 638, 640 e 652 (as outras, 623 a 625, 631 a 634, 636, 637, 639, 641 a 643 e 645 a 648, são só da
nuvem).

**Instalação na loja-piloto:** não foi instalada em lugar nenhum; no mesmo dia, a 1.30.26 a substituiu (seção acima).

## Release anterior: `1.30.24` — gerada em 26/12/2026 às 23h30 da `origin/main` `4497d0833` (depois do #1931), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 227.788.625 bytes, SHA-256 `08BA3A2F7D79AB551018C2496C95C5E07E86D5BB32736CAC6810E71DB5CC181A`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; Node 24.24.0; Postgres 17.12; a ponte 0.8.1 com o Electron 45.8.2) e
Inno 7 (658 s), numa worktree off a `origin/main` com a `backend\edge\bundle` ligada à do `C:\Regen` por junção; entregue ao dono em
`Documentos\Regem - release 1.30.24 (26-12)` (`RegemEdgeSetup-1.30.24.exe`) com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado
no console. Pedido do dono de 26/12 ("pode deixar a próxima versão pronta e depois do expediente aplicamos"). **O que leva:** tudo o
que entrou na `main` desde a 1.30.23 até o #1931 (41 PRs) — as entradas "depois do `.exe` 1.30.23" do Acumulado acima
(elas ficam lá porque o `.zip` não saiu). O que muda no servidor da loja: o pedido de cancelamento da Execução em Cupons; o
localizador e "Pago no app" do iFood, a taxa de entrega com o desconto logo em seguida, a bebida do combo uma vez só, "Pago em…" e
"Pagamento recebido caixa", a via de produção da retirada sem o "Pronto" do KDS, a via do totem em dinheiro no PDV que recebeu, o
login no lugar do nome completo e a sangria do delivery no delivery; o contador da retirada, "Esperar mais 10 min" e o motivo "O
cliente não veio buscar"; o cliente bloqueado que não retira (mig 630); o totem conferido antes de cobrar, com MESA ou VIAGEM e a
senha com a letra; a taxa de serviço em linha própria; o pedido do cardápio com um número só e o que o prêmio cobriu, sem custo; a
pausa do iFood conferida, na tela; o acesso até o último dia de trabalho; o dia especial com dois horários; as medidas da cozinha
(desligadas); a recusa do NCM incompleto antes do número; e a ponte do chat 0.8.1. O resto é da nuvem. **Migrations que rodam na
loja:** 622, 626, 629 e 630 (as outras, 612 a 614 e 616 a 621, são só da nuvem). As tabelas só da nuvem estão no `SO_NUVEM` do
`sync-daemon.mjs`, as da retirada e das medidas da cozinha sobem e descem por ele, e a ponte vai só no instalador — por isso o
`.exe`. **Instalação na loja piloto:** a fazer, depois do expediente de 26/12; o resultado entra na próxima PR que mexer neste arquivo.
**Depois de instalar:** a linha "Caixa do delivery" (Impressão) volta à impressora do Atendimento 1, como o dono pediu em 22/12: em
26/12, às 18h54, ela foi para a Caixa delivery só para a sangria da 1.30.23 sair no lugar certo.

  **INSTALADA no servidor da loja-piloto em 27/12 às 06:35:36**, com a loja fechada, de casa, por cima da 1.30.23: 4 migrations (622, 626, 629 e
  630), os 5 serviços de pé, o `/ping` na 1.30.24 com o banco, Node 24.24.0, Postgres 17.12, as 3 tarefas do Windows, a carga da nuvem completa
  às 06:36 (91.121 linhas, sem erro) e o `edge_status` em `sync_ok`. A ponte do chat e o ícone foram reabertos às 06:42. A carga reimprimiu
  335 cupons da noite (ERR-2060).

## Release anterior: `1.30.23` — gerada em 24/12/2026 às 21h57 da `origin/main` `80c3f8f8c` (depois do #1888), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 226.706.618 bytes, SHA-256 `38EA09CDC3D0E42E92AB255E3E6DF5743E7EBC9FCEB3889F7968DFEC2423A508`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; Node 24.24.0; Postgres 17.12; a ponte com o Electron 45.8.2) e
Inno 7 (733 s), numa worktree off a `origin/main` com a `backend\edge\bundle` ligada à do `C:\Regen` por junção; entregue ao dono em
`Documentos\Regem - release 1.30.23 (24-12)` (`RegemEdgeSetup-1.30.23.exe`) com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado
no console. Pedido do dono de 24/12 ("ao final criar um novo .exe"). O corte vem depois da senha do delivery = nº do pedido
(#1888), que na loja com servidor só vale com este `.exe` (ou o próximo `.zip`), e leva o "Também aparece em" (#1875), cujo
"Juntar a cópia ao original" a nuvem recusa enquanto o servidor da loja estiver abaixo da 1.30.23. **O que leva:** tudo o que
entrou na `main` desde a 1.30.22
até o #1888 (63 PRs, do #1825 ao #1888) — as entradas "depois do `.exe` 1.30.22" do Acumulado acima (elas ficam lá porque o
`.zip` não saiu): a senha do delivery igual ao nº do pedido, a via de produção só nas impressoras com "Faz produção" e o setor do
produto novo; a senha do totem na série T, o "Quando sai" da via da retirada e o "Buscar pedido" da Retirada; cada KDS só com os
pedidos do canal dele e o lado da tela dividida no "Pronto"; o preço no balcão e o preço no cardápio digital; o mesmo produto em
várias categorias; a forma deixada em branco no fechamento do caixa como não conferida e o papel do fechamento por forma; a senha
de quem libera no suprimento e o Balcão e a Retirada do perfil Execução; o papel do caixa do delivery e a venda da nuvem na USB do
PDV que vendeu; o Balcão com letra e botões maiores e o botão Mesa; o IBS e a CBS na NFC-e do Simples (obrigatórios a partir de
01/03/2027); o cashback só do pedido do Regem e o de quem digita "+55"; o complemento e a referência do endereço na via; o combo
pago do totem e a MESA/VIAGEM na via da cozinha; a pausa da 99 "até o fim do dia" até a loja fechar; o "Pedido entregue" uma vez
só; a busca e a mídia do WhatsApp; a API no NestJS 11 com o Express 5 e o drizzle-orm 0.45; e a ponte do chat no Electron 45.8.2
(#1838). O resto (o Mister, os Vencimentos, a escala pela conversa, os vigias, a contratação, o atendente e a separação por
empresa, etapa E3) é da nuvem. **Migrations que rodam na loja:** 601, 609, 610 e 611 (as outras, 595, 597, 598, 600, 602 a 608
e 615, são só da nuvem; a 191, esvaziada no #1887, também). As tabelas só da nuvem do Mister (595, 598 e 603), dos Vencimentos
(602) e da escala pela conversa (604 e 606) estão no `SO_NUVEM` do `sync-daemon.mjs`, o "Também aparece em" (610) sobe pelo
`PUSH_TABLES` dele e a ponte do chat vai só no instalador — por isso o `.exe`. **Defeito conhecido que vai nele:** a ponte do
chat (0.8.0) não envia mensagem pelo iFood desde 09/12, porque o Gestor de Pedidos trocou a tela do pedido; já era assim na
1.30.22, e a correção (0.8.1) vem em PR própria. **✅ INSTALADA na loja piloto em 24/12
23:30–23:34**, com a loja fechada. O `.exe` foi conferido no servidor pelo SHA antes de abrir, e o dono seguiu o assistente
e fez o login do C&O. Reinstalação limpa: os dados locais conferidos na nuvem (3 linhas de função de colaborador que
o envio normal tinha pulado subiram ali), a cópia cifrada de antes, o banco novo e as migrations 601, 609,
610 e 611 `OK`. Resultado: `/ping` 1.30.23 com o banco, os 5 serviços no ar, as 3 tarefas prontas, `edge_status` 1.30.23
`sync_ok` e a 1ª carga com 83.081 linhas; a ponte 0.8.0 e o ícone abriram sozinhos. Depois dela, pela tela: Via da retirada ›
"Quando sai" em "Na entrega ao cliente", que o servidor antigo ignorava.

## Release anterior: `1.30.22` — gerada em 20/12/2026 da `origin/main` `2dfa01b19` (depois do #1824), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 224.657.945 bytes, SHA-256 `86CF12A6E45511A8731EC481CF777668CAB72AFE25F80C5FE71FF347F39BF220`), pelo `build-release.ps1` (preflight OK: o código
igual ao do GitHub; Node 24.24.0; Postgres 17.12; a ponte com o Electron da linha 45) e Inno 7 (598 s), numa worktree off a
`origin/main` com a `backend\edge\bundle` ligada à do `C:\Regen` por junção; entregue ao dono em
`Documentos\Regem - release 1.30.22 (20-12)` (`RegemEdgeSetup-1.30.22.exe`) com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado
no console. Pedido do dono de 20/12 ("ao final vamos criar um .exe para atualizar o servidor"), depois do KDS dividido (#1824). O
corte combinado com as outras sessões: a da contratação não tinha nada pendente; a dos agentes mesclou o #1822 antes e segurou os
merges até o pacote sair — os #1811, #1812 e #1815 (migs 595, 597 e 598, só nuvem) esperam o clique do dono e vão no próximo.
**O que leva:** tudo o que entrou na `main` desde a 1.30.21 até o #1824 — as entradas "depois do `.exe` 1.30.21" do Acumulado
acima (elas ficam lá porque o `.zip` não saiu): a contratação (frentes 1, 2, 3 e 5, e os textos do contrato v2), o ponto oficial
pela Secullum e o turno da noite no dia da entrada, o PIN único por pessoa (quem repete não marca o ponto até o gerente trocar), a
senha provisória, o desconto do iFood na NFC-e a partir de 01/01/2027, as travas e os avisos do Mister, a auditoria com uma
corrente por escritor, e o KDS dividido com os códigos do teclado e o delivery sem "Senha". **Migrations que rodam na loja:** 582,
586, 589, 593, 596 e 599 (as outras, da 579 à 594, são só da nuvem). As tabelas só da nuvem das frentes da contratação, do ponto
oficial e do Mister estão no `SO_NUVEM` do `sync-daemon.mjs` — por isso o `.exe`. **✅ INSTALADA na loja piloto em 20/12
20:19–20:22**, com a loja aberta, por escolha do dono. O dono seguiu os passos pela Área de Trabalho Remota: ligada só para o PC i7, e
desfeita no fim (a proteção de conta sem senha religada, a regra apagada, os serviços parados em Manual). O `.exe` foi copiado pelo
`scp -J farol-loja`, com o SHA conferido no servidor, e o assistente foi aberto por tarefa agendada interativa, apagada em seguida.
Resultado: `INSTALOU-OK`, as 6 migrations da loja OK, os 5 serviços no ar, `/ping` 1.30.22 e `edge_status` 1.30.22 `sync_ok`,
1ª carga com 75.268 linhas. Node 24.24.0, ponte 0.8.0, as 3 tarefas prontas. A ponte do chat estava fechada desde as 20:13 (antes do
instalador; provavelmente a janela foi fechada no acesso remoto) e foi reaberta às 20:57 na sessão da tela, com a 99 e o iFood
com login feito. Antes disso, o servidor ficou fora do ar das 18:34 às 20:02: desligado, causa não apurada.

## Release anterior: `1.30.21` — gerada em 17/12/2026 da `origin/main` `0581562d` (depois do #1766), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 225.322.065 bytes, SHA-256 `83BCC2792B1B16B18C26F93D6AE5CB72F448A11268CF9C0634CCE6B7DCD17EE1`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub, as migrations até a 578; o único aviso = o carimbo do `.iss`;
Node 24.24.0; Postgres 17.12; ponte 0.8.0 com o Electron 45.7.0) e Inno 7 (633 s), numa worktree off a `origin/main` com a
`backend\edge\bundle` ligada à do `C:\Regen` por junção; entregue ao dono em `Documentos\Regem - release 1.30.21 (17-12)`
(`RegemEdgeSetup-1.30.21.exe`) com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado no console. Pedido do dono de 17/12 ("da
para atualizarmos o .exe se comunique com a sessão para nao haver nenhum conflito"): o corte combinado com a sessão do AG0, que
segurou os merges dela até o preflight passar — o #1767 vai no próximo pacote. **Node do pacote trocado para o 24.24.0** (era
o 24.22.1; a régua do #1765 exige), com o sim do dono: o `node-v24.24.0-win-x64.zip` de nodejs.org (37.858.374 bytes, SHA-256
`97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc`, igual ao do `SHASUMS256.txt` oficial), extraído com o `tar`
do Windows (npm 11.21.3); o 24.22.1 e a pasta velha `node-v24.18.0` (sem uso) saíram da `bundle`. O `.iss` copia a
`bundle\node` por cima da `{app}\node`: no servidor fica um Node só. **INSTALADA no servidor da loja piloto em 17/12/2026
(18:01–18:13)**, com a loja fechada, a pedido do dono, que estava na loja ("estamos na mesma rede do servidor rode o instalador
la que eu prossigo com a atulização"): o `scp` direto pela rede da loja (40 s; tamanho e SHA-256 conferidos no servidor), o
assistente aberto na tela do servidor por uma tarefa agendada interativa (apagada logo depois) e os passos dele pelo dono.
Reinstalação limpa: a cópia cifrada `pre-reinstalacao-20261217-181034`, o banco novo com 346 migrations (a 577 e a 578 entre
elas; as 231 só da nuvem puladas), o certificado mantido (os aparelhos usam o `regem.local`), os serviços de pé às 18:11:47, o
"CONCLUIDO" às 18:11:59 e a primeira carga pela restauração por arquivo (75.281 linhas). Conferido: o `/ping` na 1.30.21 com o
banco e as rotinas, a página de entrada 200, os 5 serviços de pé e automáticos, um Node só (o 24.24.0, de onde rodam os 5
processos), o Postgres 17.12, a ponte 0.8.0 no Electron 45.7.0 e o ícone do servidor abertos na sessão da tela, as tarefas
`RegemEdgeUpdate`, `RegemEdgeRollback` e `RegemEdgeBackup` (SISTEMA), o KDS do 192.168.1.19 já na 1.30.21, e o `edge_status`
na 1.30.21 em `sync_ok` às 18:14:05, com o `conexoesNuvem` sem falha (o undici 8). A estação de impressão do PC do delivery
(`CX-DELIVERY`, 1.30.11) não aparecia desde as 03:25 (o PC desligado): confere-se quando ele ligar. O "tempo limite" do
registro do instalador antes do "app no ar" é a 1ª tentativa de abrir a página enquanto a tela subia (a seguinte deu 200).
**O que leva:** tudo o que entrou na `main` desde a 1.30.20 até o #1766 (34 PRs, do #1726
ao #1766; as entradas do Acumulado acima — elas ficam lá porque o `.zip` não saiu): a Escala de 42 horas com 2 folgas e
o domingo das empregadas a cada 2 semanas (#1738 e #1740; a classificação nova do sync só chega pelo `.exe`), a conta que trava
15 minutos depois de 10 senhas erradas e a senha do gestor depois de 5 em 15 minutos, o CNPJ com letras, o "NÃO É DOCUMENTO
FISCAL", a foto na conversa do WhatsApp nas telas da loja (#1726 e #1727), o papo fora do assunto no atendente, a ponte no
Electron 45.7.0, o undici 8 com o HTTP/1.1, o Node 24.24.0 e as bibliotecas. Migrations novas da loja: a **577**
(`colaborador_regra_trabalho`) e a **578** (`senha_tentativa`); a 575 e a 576 são só nuvem. **Não leva** o #1767 (a
dependência vencida por e-mail e a versão no `/health`; mig 579, só nuvem).

## Release anterior: `1.30.20` — gerada em 11/12/2026 da `origin/main` `11256275` (depois do #1725), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 224.686.341 bytes, SHA-256 `0D8CB39D288F85B83F36A63CFCA89EA9736865AF548C5AFBC4CF01A1DF0C5CC3`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; o único aviso = o carimbo do `.iss`; Node 24.22.1; Postgres
17.12; ponte 0.8.0) e Inno 7 (584 s), numa worktree off a `origin/main` com a `backend\edge\bundle` ligada à do `C:\Regen` por
junção (desfeita no fim, a original conferida); entregue ao dono em `Documentos\Regem - release 1.30.20 (11-12)` com o
`LEIA-ME.txt` e copiado pela rede da loja (`scp`, 77 s) para a Área de Trabalho do servidor
(`RegemEdgeSetup-1.30.20.exe`; tamanho e SHA-256 conferidos lá); **sem `.zip`** e nada publicado no console. Pedido do dono de
11/12 ("criar um .exe atualizado estamos na mesma rede do servidor vou atualizar ele"). **INSTALADA no servidor da loja
piloto pelo dono em 11/12, entre 17:09 e 17:39** (pelas batidas do `edge_heartbeat`: a última da 1.30.19 às 17:09, a primeira
da 1.30.20 às 17:39; em 17/12 o `edge_status` seguia na 1.30.20 em `sync_ok`). **O que leva:** tudo o que entrou na `main` desde a
1.30.19 até o #1725 — o painel do ícone do servidor sem piscar (#1713, só chega pelo `.exe`), a 2ª leva do vigia, o Estoque R3,
o Cashback R2, o aviso de "não saiu" e o das 24 horas na tela WhatsApp e as mudanças só da nuvem (#1717 a #1725; as entradas do
Acumulado acima). **Não leva** o #1726 e o #1727 (a foto na conversa nas telas da loja) — vão no próximo pacote. Nenhuma
migration nova da loja (a 574 é só nuvem).

## Release anterior: `1.30.19` — gerada em 10/12/2026 da `origin/main` `d0bd434d` (depois do #1715), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 224.566.999 bytes, SHA-256 `4B82B0CD175826637D751FC04E73C19CC41337991C5940CA108B0429EDD371FB`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; o único aviso = o carimbo do `.iss`; Node 24.22.1; ponte 0.8.0)
e Inno 7 (627 s), numa worktree off a `origin/main` com a `backend\edge\bundle` ligada à do `C:\Regen` por junção; entregue ao
dono em `Documentos\Regem - release 1.30.19 (10-12)` com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado no console. Pedido do
dono de 10/12 ("ao final das tarefas criar um .exe atualizado"). **Postgres do pacote trocado para a 17.12** (era a 17.10; a
seção 8 do preflight, do #1710, exige a linha 17 com a mínima 17.12): o `postgresql-17.12-3-windows-x64-binaries.zip`
da EnterpriseDB (386.250.119 bytes, SHA-256 `6ae2465747d38647b156ad2465b16a3e463e88e4b22bd8e154333144c7b04ef4`), baixado com o
sim do dono, assinatura "EnterpriseDB Corporation" válida no `postgres.exe`, `initdb`, `pg_dump` e `pg_restore`, e testado antes
(banco criado, extensão, cópia e leitura integral pelo `pg_restore`). Na `bundle\pgsql` só o que o `.iss` leva (`bin`, `lib`,
`share` e as licenças); a 17.10 ficou ao lado em `bundle\pgsql-17.10` para voltar, se preciso. ⚠️ Extrair com o `tar` do
Windows (ou o pacote inteiro): o `unzip` com padrão `'pgsql/share/*'` deixou as subpastas de fora e o `initdb` falhou sem o
`share\timezonesets`. A 17.12 não traz o `libwinpthread-1.dll` (a 17.10 trazia, só para o `libintl-9.dll`): nada da 17.12
depende dele. **INSTALADA no servidor da loja piloto em 10/12/2026 (11:41–11:47)**, com a loja fechada, de casa, a pedido do dono
("instalar o novo .exe no servidor acessar via i7"), como a 1.30.18: o `scp` pelo i7 (531 s; SHA-256 conferido no servidor), o
assistente aberto na tela do servidor por uma tarefa agendada interativa (removida), o dono pela Área de Trabalho Remota pelo
túnel do i7 (só para o 192.168.1.14, com NLA; a `LimitBlankPasswordUse` desligada só durante, com o aval do dono) — e no fim
tudo voltou (sessão devolvida à tela física pelo `tscon`, a proteção religada, a Área Remota desligada e em Manual, a regra do
firewall apagada, o túnel fechado). Reinstalação limpa: a cópia cifrada `pre-reinstalacao-20261210-114330`, o banco novo com as
migrations 559, 563, 566, 569 e 570 (as outras desde a 557 puladas, só nuvem), os serviços subiram sozinhos, a carga pelo retrato
(71.203 linhas em 11:46:27) e o primeiro "sync ok" às 11:47:52. Conferido: o `/ping` na 1.30.19 com o banco e as rotinas, o
Postgres da loja na 17.12, os 5 serviços de pé e automáticos, o app 200 na 3001, as tarefas `RegemEdgeUpdate`,
`RegemEdgeRollback` e `RegemEdgeBackup` (SISTEMA), o ícone do servidor e a ponte do chat abertos na sessão do console, os 9
usuários da loja no banco local, e o `edge_status` na 1.30.19 em `sync_ok` (11:47:54). **O que leva:** tudo o que entrou na
`main` desde a 1.30.18 até o #1715 (49 PRs; as entradas do Acumulado acima — elas ficam lá porque o `.zip` não saiu).

## Release anterior: `1.30.18` — gerada em 05/12/2026 da `origin/main` `d3353c03` (depois do #1665), **SÓ `.exe` COMPILADO**

(`RegemEdgeSetup.exe`, 223.650.861 bytes, SHA-256 `50DAC72B1CB3D6F311970B7876116D7D0D57F7C92226F3E08AFAC17D9ADEE391`), pelo
`build-release.ps1` (preflight OK: o código igual ao do GitHub; `VERSAO_QUE_DEVOLVE_NO_PIX` = 1.30.18) e Inno 7 (918 s), numa
worktree off a `origin/main` com a `backend\edge\bundle` ligada à do `C:\Regen` por junção (tirada antes de encerrar a pasta);
entregue ao dono em `Documentos\Regem - release 1.30.18 (05-12)` com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado no
console. Pedido do dono de 04/12 à noite ("ao fim da auditoria do módulo edge… crie um novo .exe"). Substitui o da 1.30.17 em
instalação nova (aquele tem o ERR-1268). **INSTALADA no servidor da loja piloto em 07/12/2026 (06:02–06:27)**, com a loja
fechada, de casa, a pedido do dono ("acesse o servidor através do i7 para instalarmos o novo .exe"): o instalador copiado pelo
`scp` pelo i7 (SHA-256 conferido no servidor) e aberto na tela do servidor por uma tarefa agendada interativa (removida); o dono
seguiu o assistente pela Área de Trabalho Remota por um túnel SSH pelo i7 — ligada só para o i7 (192.168.1.14) e com NLA; a conta
do servidor não tem senha, então a proteção "senha em branco só no console" (`LimitBlankPasswordUse`) ficou desligada só durante a
instalação, com o aval do dono — e no fim tudo voltou ao estado de antes (sessão devolvida à tela física pelo `tscon`, a proteção
religada, a Área Remota desligada, a regra do firewall apagada). Reinstalação limpa: o envio à nuvem sem pendência, a cópia
cifrada `pre-reinstalacao-20261207-060948`, o banco novo com as migrations 555 e 556 (a 557 pulada, só nuvem), e os serviços
subiram SOZINHOS (o ERR-1268 corrigido de fato). A carga veio pela restauração do retrato (70.976 linhas em 06:12:35), o
primeiro "sync ok" às 06:13:55. Conferido: o `/ping` na 1.30.18 com o banco e as rotinas, os 5 serviços de pé e automáticos, o
app 200 na 3001, as tarefas `RegemEdgeUpdate`, `RegemEdgeRollback` e `RegemEdgeBackup` (SISTEMA), o ícone do servidor e a ponte
do chat abertos na sessão do console, os 9 usuários da loja no banco local, e o `edge_status` na 1.30.18 em `sync_ok`.
**O que leva:** o que entrou na `main` desde a 1.30.17 até o #1665 — a correção do ERR-1268 (#1629), a auditoria do Edge R1, a de
Desempenho R1 (migs 555 e 556), a devolução parcial no Pix (mig 557, só nuvem; o servidor da loja passa a aceitar), o KDS
(vermelho, abertura, destino no sync), o Estoque R1 e o Pix das formas cadastradas; o resto (atendente, 99, Mister) é da nuvem.
Os itens continuam no Acumulado acima porque o `.zip` não saiu. **NÃO entrou:** o #1666 (ERR-1473) e a frente das Movimentações.

## Release anterior: `1.30.17` — gerada em 03/12/2026 da `origin/main` `1dd27666`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 223.559.900 bytes, SHA-256 `806b6c51630160a253c6d924cc706f58aea238e132688ddf55c4c715e9e64e81`), pelo `build-release.ps1` (preflight OK depois de ligar a `backend\edge\bundle` da worktree à do `C:\Regen` por junção — a worktree não tem a bundle, que não vai no git, e sem ela o `.exe` sairia calado sem o banco; Node 24.22.1; ponte 0.8.0) e Inno 7 (657 s); entregue ao dono em `Documentos\Regem - release 1.30.17 (03-12)` com o `LEIA-ME.txt`; **sem `.zip`** e nada publicado no console. **⚠️ Tem o ERR-1268 — não usar em instalação nova (cortar a 1.30.18).** **INSTALADA no servidor da loja piloto em 03/12 (16:54–16:56)**, na loja, com a loja fechada (o instalador copiado pela rede e aberto na tela do servidor por uma tarefa agendada interativa, removida no fim; o dono seguiu o assistente e fez o login do C&O): reinstalação LIMPA (os dados locais conferidos na nuvem antes, a cópia final cifrada do banco guardada, o banco novo, as migrations 546 e 547 aplicadas) — e PAROU na partida dos serviços (ERR-1268). Completado às 17:06 ligando o Sync, a Impressão e o Web (`Start-Service`). Conferido: o `/ping` na 1.30.17 com o banco e as rotinas, os 5 serviços de pé e automáticos, o app na 3001 (e por `regem.local`), o `edge_status` na 1.30.17 em `sync_ok` (17:07), a ponte 0.8.0 aberta, os 9 usuários da loja no banco local, e a primeira carga pelo próprio sync, em partes (a restauração por arquivo do passo 3.5 não foi pedida — ele vem depois do ponto da falha; o ERR-132 já grava a carga grande em partes). **Pendente no servidor:** as tarefas `RegemEdgeUpdate` e `RegemEdgeRollback` (o botão "Instalar atualização" e o "Reverter" do app dependem delas) — voltam com a instalação da 1.30.18 ou registradas como no `instalar-servicos.ps1`

- _(o #1360, Mister C6a, entrou na `main` logo depois do corte da 1.30.16 e não está no `.exe`; é só da nuvem; o #1362, C6b, também)_
- **Auditoria de Promoções, rodada 1 — num PR só (04/12; mig 553 JÁ NA NUVEM; ERR-1358 a ERR-1375 e ERR-1382 a ERR-1389, LIC-785 a LIC-790).**
  Cupons: o uso é reservado na mesma gravação do pedido — o cupom esgotado no meio desfaz o pedido com o motivo ao cliente; cupom
  negativo não aumenta o pedido; o desconto em % em centavos; cupom fora do prazo ou esgotado some da vitrine. Preço promocional:
  negativo ou zero recusado; maior ou igual ao preço de venda recusado (no cadastro, no lápis do preço e na leitura). Cashback e
  fidelidade: o cancelamento guarda o estorno de cada benefício como pendência durável e uma rotina (2 min, nos dois lados) termina o
  que falhou — cancelar de novo retoma (mig 553); o crédito novo não ressuscita o saldo vencido; pontos em centavos; a gorjeta fora da
  base; um plano de cada tipo vale (o de maior percentual) e a tela avisa; o prêmio resgatado vencido sai da lista; período dos
  relatórios no fuso. Clube e aniversário: o único prêmio do álbum/meta não vira produto grátis; o selo só no pedido que conta; a falha
  passageira não esconde o aniversário nem libera o cupom pessoal; loja e cliente anotando juntos não se sobrepõem. Campanhas e
  banners: validade do cupom no fuso; faixa que passa da meia-noite; só o início ou só o fim recusado; recuperação com dias inválidos
  recusada; A/B sem envio em dobro; prévia que falha não vira 0; banners: só grava a lista lida e o segundo gestor recebe "recarregue".
  Pedido do cardápio: dois pedidos juntos do telefone novo não dão mais erro depois do aceite. **Vai no `.zip`** (cupom, cashback,
  fidelidade, aniversário e a rotina do estorno rodam no servidor da loja; a 553 também) **e pede `.exe`** (o `sync-daemon.mjs`
  classifica a tabela nova `beneficio_estorno_pendente` como fila de saída — a pendência aberta trava a reinstalação). **Da loja:**
  até o `.zip`, o servidor da loja cancela como antes (três tentativas na hora).
- **Auditoria de Integrações, rodada 2 — num PR só (04/12; migs 551 e 552 JÁ NA NUVEM; ERR-1302 a ERR-1320, LIC-771 a LIC-776).**
  99: a pausa grava a loja da 99 no clique e confere antes de pausar e de reabrir — a conta trocada no meio não leva a pausa a outra
  loja (mig 551); pausa já vencida não sai; o pedido que chega já concluído com o servidor da loja ligado guarda a conclusão antes do
  "ok". Delivery Direto: pedido que chega já cancelado não é aceito nem confirmado; token em JSON (o contrato publicado); a confirmação
  não se repete no reenvio; o 404 persistente do detalhe encerra com registro. Anota Aí: o detalhe de OUTRO pedido não é aceito.
  Cardápio Web: salvar o cartão não troca a loja nem o ambiente (testes × produção); o adicional casa pela identidade da opção, mesmo
  com o código mudado (mig 552). Conferência: "Usar o preço do app" grava só o preço que a tela mostrou; "Ignorar" não esconde
  homônimo. Telas: "Pausar em todos" só com todos os canais conferidos; recusa de leitura não mostra conexão velha; iFood mostra
  "Remoção solicitada". **Vai no `.zip`** (a 551 e a 552 rodam no servidor da loja; as telas). Nada pede `.exe`. **Da loja:** até o
  `.zip`, o "Usar o preço do app" na tela LOCAL recusa (na nuvem funciona); quem usa o Cardápio Web reimporta o catálogo depois do `.zip`.
- **Auditoria do KDS, rodada 1 do prompt único — num PR só (03/12; sem migration; ERR-1285 a ERR-1298, LIC-768 a LIC-770).**
  "Finalizar todos" confere o que a tela viu: o cartão que outra tela mudou no meio fica onde está e volta "parado" (nunca concluído
  por engano); acima de 500, a tela manda em partes. Desligar a etapa "Em preparo" não prende os cartões que estavam nela (vão a
  "pronto"). Simulador da rota com o destino das opções; o mapa conta só os KDS ligados; resposta do Farol fora do formato = falha.
  Fila do KDS não fica presa na leitura velha; "Ciente" só com a confirmação gravada; a TV box respeita os tipos de aviso da estação.
  TV de senhas: o giro mostra todas as senhas antes de vencerem e lê todas as páginas. Rota da cozinha e cadastro de alertas: sem a
  rota de outra loja depois da troca, sem regra "desligada" por resposta velha, e a falha de leitura não vira "Nenhum KDS".
  **Vai no `.zip`** (API e telas); nada pede `.exe`. **Avisar o Farol** (`docs/integracao-farol.md` §6 atualizado; campos iguais):
  o cartão em "Em preparo" numa etapa desligada passa a "pronto", e a TV box não mostra o aviso do Farol com o tipo desligado.
- **Auditoria de Integrações, rodada 1 do prompt único — num PR só (03/12; sem migration; ERR-1270 a ERR-1284, LIC-765 a LIC-767).**
  iFood: o aceite que chega antes do pedido é guardado e aplicado quando o pedido chega (o painel não fica "aguardando" com o pedido
  já aceito no iFood). Delivery Direto: a confirmação do pedido que falha é repetida até dar certo (ou o canal dizer o estado); o
  cancelamento leva o `mode` e o código da lista oficial; a instrução do item ("Sem cebola") chega ao pedido. 99: a pausa e a
  reabertura conferem a loja do vínculo antes de enviar (nunca a outra unidade); o desvínculo só responde "ok" gravado. Anota Aí: a
  volta com detalhe falhando não conta mais como "ok". Cardápio Web: grupo obrigatório, reimportação que completa o grupo pela metade e
  as opções pelo id (sem posição). Conferência: ignorar um item não esconde outro de mesmo nome. Publicar: sem confirmação não diz
  "Publicado". Telas: a pausa diz "não deu para conferir" com "Tentar de novo" (não "desligada"); catálogo e Configurações mantêm a
  última leitura numa falha e o cartão da 99 ativa não oferece "Conectar". **Vai no `.zip`** (pausa no servidor da loja e as telas);
  o resto vale pelo deploy. Nada pede `.exe`. **Da loja:** os grupos e códigos já importados do Cardápio Web se acertam no próximo
  "Importar catálogo".
- **A pausa da 99 que acaba fora do horário da loja na 99 (03/12; sem migration; ERR-1255; #1626 — o commit do corte).** A
  reabertura recusada com o 58001 ("Illegal business hours") termina `reaberta`, com a nota `fora_do_horario_na_99` na
  auditoria, sem a faixa "Continua pausado no canal". Roda na NUVEM (a 99 só fala com a nuvem). **Não pede `.exe` nem APK.**
- **"Sem a marca" e "Marcar os que batem pelo código" (03/12; sem migration; ERR-1241).** Delivery › Gestão do catálogo: a
  conferência mostra o produto com o código certo e sem "Está no iFood/na 99", com o "Marcar" (uma linha ou todas) e o aviso em
  Produtos e preços; no editar do produto, a seção "99" no lugar do "Ativo no 99food". A marcação roda na NUVEM (no servidor da
  loja, a conferência já pede à nuvem); vai no `.zip` a tela nova. **Não pede `.exe` nem APK.**
- **Reembolso da 99 que a 99 já tinha decidido (03/12; sem migration; ERR-1218).** Com o "O pedido foi processado" (12202
  dentro do 10001), o Regem lê o detalhe do pedido e fecha o caso com o que ele mostra (reembolsado com o valor, ou sem
  reembolso), em vez de tentar a cada 10 min por 24 h. Roda na NUVEM (a rotina e a resposta à 99); vai no `.zip` só o texto
  "Como ficou" do caso na tela da loja. **Não pede `.exe` nem APK.**
- **99 — a revisão da documentação do portal (03/12; sem migration; ERR-1219, ERR-1220, ERR-1225 a ERR-1228).** O cancelamento
  pela loja vai com o motivo 1080 e o texto (era 1010, "item esgotado", em todo cancelamento); o cupom de entrega (12) é
  desconto da taxa; desconectar desvincula de verdade na 99 (POST); o "Exportar catálogo" manda o nome até 180 e a descrição
  até 1500; o troco do pedido em dinheiro (`change_for`); foto WebP/GIF não vai à 99 (só JPG ou PNG). Tudo roda na NUVEM (a
  integração da 99 só existe lá); vai no `.zip` sem efeito na loja. **Não pede `.exe` nem APK.**
- **99 — os repasses pela Financial API no Financeiro › Banco e repasses (03/12; mig 549, só nuvem; R4a da versão 8 do
  Mister).** A nuvem lê a fatura de cada pedido e o repasse semanal da 99; o repasse que ainda não caiu aparece como
  "Esperado" e casa sozinho com o crédito do extrato; a gaveta mostra as partes (a campanha de entrega grátis paga pela loja e
  a devolvida pela 99, a comissão, a entrega). As três tabelas novas (`repasse_99_*`) são só da nuvem e entram como `SO_NUVEM`
  no `sync-daemon.mjs` (a trava que confere pendências antes de apagar o banco local não as conta; no servidor da loja elas
  nem existem) — **vai no próximo `.exe`**; no `.zip`, a tela do banco, que no servidor da loja não abre (o banco é só da
  nuvem). **Não pede APK.** _Correção (03/12, ERR-1246):_ a leitura aceita a lista no corpo ou dentro de `data` e a janela
  vazia com o total zero; o erro de formato grava a forma da resposta. Depois, o erro no envelope `error_code` (HTTP 200, fora
  da doc) é lido como erro da 99, no token e na página, com o `request_id`. Só nuvem; sem efeito na loja.
- **99 — o nome das promoções pela tabela oficial (03/12; mig 548, só nuvem; ERR-1233).** O `promo_type` 3 passa de "Frete
  grátis por valor" a "Campanha de entrega grátis" (a entrega grátis do cliente novo, paga pela loja) e o código fora da tabela
  (1000) a "Promoção não listada pela 99 (tipo 1000)". A 548 troca o texto nos pedidos de antes, na nuvem; eles descem ao
  servidor da loja pela sincronização (a data anda). O valor e quem paga não mudam. Vai no `.zip` sem efeito na loja (o
  adaptador da 99 só roda na nuvem). **Não pede `.exe` nem APK.**
- **Atendente — a 9ª rodada da avaliação (03/12; sem migration; instruções .f63; ERR-1252 a ERR-1254).** O link que o atendente
  anuncia e não põe entra no envio; o link que já saiu na conversa não sai de novo sem o cliente pedir; "Anotado, sem troco."
  depois do resumo sai como eco; o que já foi dito vai uma vez. Vai no `.zip` sem efeito na loja (o atendente e a avaliação
  rodam na nuvem). **Não pede `.exe` nem APK.**
- **Atendente — a 8ª rodada da avaliação (03/12; sem migration; instruções .f62; ERR-1248 a ERR-1250).** O pedido agendado
  registrado pelo atendente mostra o horário (nunca "já está em produção" antes da hora); os horários que o atendente oferece
  levam "da manhã" e voltam sem a dúvida "manhã ou noite"; a dúvida só oferece horário com vaga. Vai no `.zip` (o resumo e o
  agendar também rodam no servidor da loja). **Não pede `.exe` nem APK.**
- **Atendente — a 7ª rodada da avaliação e o horário da retirada (03/12; sem migration; instruções .f61; ERR-1242 a ERR-1245).**
  O aviso da nova tentativa não leva mais o atendente a pedir desculpas e "corrigir" o que estava certo; o elogio não chama a
  equipe; o atendente sabe o horário da retirada também com ela fechada (o `menu` do cardápio ganha `horariosRetirada`, campo a
  mais). Vai no `.zip` (o `menu` também roda no servidor da loja; campo a mais, sem efeito nas telas). **Não pede `.exe` nem APK.**
- **Atendente — a 6ª rodada da avaliação e a régua 2 da juíza (03/12; sem migration; instruções .f60; ERR-1235 a ERR-1240).**
  O pedido mínimo só na entrega; o entregador que não acha o endereço leva a equipe na hora; o menu repetido sai do envio; "vou de
  2" é a opção do menu; a juíza com a régua ancorada e a nota comparada só na mesma régua. Vai no `.zip` sem efeito na loja (o
  atendente e a avaliação rodam na nuvem). **Não pede `.exe` nem APK.**
- **Atendente — a rodada da avaliação que continua depois do deploy e a 5ª rodada (03/12; sem migration; instruções .f59;
  ERR-1229 a ERR-1232).** A confirmação do resumo com "meu filho" e confirmações seguidas; o cupom com a condição; o pedido no prazo
  sem a equipe. Vai no `.zip` sem efeito na loja (o atendente e a avaliação rodam na nuvem; a confirmação do resumo é do robô da
  nuvem). **Não pede `.exe` nem APK.**
- **Atendente — o agendado com a loja pausada e a 4ª rodada da avaliação (03/12; sem migration; instruções .f58; ERR-1221 a
  ERR-1224).** Na pausa, o agendado para outro dia segue; "me avisa se atrasar?" só com o aviso automático ligado; o que o cliente
  já disse vai direto. Vai no `.zip` sem efeito na loja (o atendente e as consultas do robô rodam na nuvem — as rotas do robô são
  `@CloudOnly`; o prazo lê tabelas só da nuvem). **Não pede `.exe` nem APK.**
- **Atendente — a 3ª rodada da avaliação e o "jeito" (Q3) (02/12; sem migration; instruções .f57; ERR-1213 a ERR-1217).** Depois
  da mensagem do passo que o Regem manda (resumo, registro, mudança, Pix) a resposta da IA perde o que só a repete e pode não sair
  nada; "tira X e põe Y" é uma troca; o "Pode registrar" na conferência da mudança; as formas de pagar por tipo e de quando conta
  o tempo no `consultar_loja`. Vai no `.zip` sem efeito na loja (o atendente roda na nuvem; a rota do robô é `@CloudOnly`). **Não
  pede `.exe` nem APK.**
- **Atendente — as correções da 2ª rodada da avaliação (02/12; sem migration; instruções .f56; ERR-1209 e ERR-1210).** A escolha
  manhã × noite do horário dito ao atendente decide pelo horário da loja (pergunta quando as duas cabem). E o uso por empresa no
  Console (o contador reconta 30 dias na primeira volta; ERR-1211). Vai no `.zip` sem efeito na loja (o atendente e o contador
  rodam na nuvem). **Não pede `.exe` nem APK.**
- **Como cada KDS abre, configurado pelo presidente (02/12; mig 547, nos dois lados).** Configurações › Produção & KDS ›
  "Telas de KDS" (presidente; gerente só com a permissão nova "Como cada KDS abre"); a tela do KDS aplica ao abrir, na hora e
  sem rede, e a cozinha só muda as opções com a senha de um gerente. Vai no **`.zip`**: o KDS da loja com servidor fala com o
  servidor da loja, que precisa do código novo e aplica a 547 (só acrescenta a coluna `kds_tela_ajuste.abertura`). Não toca
  o `sync-daemon` (a tabela já sincroniza; a coluna vai junto) — **não pede `.exe`**. ⚠️ O que for configurado na nuvem ANTES
  de a loja receber o `.zip` não desce depois: configurar (ou salvar de novo) depois de instalar.
- **Atendente — as correções da 1ª rodada da avaliação (02/12; sem migration; instruções .f55; ERR-1204 a ERR-1208).** Vai no
  `.zip` sem efeito na loja: o atendente, a consulta de pedidos do robô e a avaliação rodam na nuvem. **Não pede `.exe` nem APK.**
- **Auditoria do Edge, rodada 1 do prompt único (02/12; sem migration; ERR-1201 a ERR-1203, LIC-742 e LIC-743). PEDE `.exe`.**
  Restauração por snapshot: os cursores saem das linhas que vieram da nuvem, e a linha que só existe na loja (um movimento
  de estoque sem venda) nunca fica atrás do cursor de envio. O "ã" partido entre dois blocos do arquivo não vira mais "�".
  A faixa "sem conexão com a nuvem" e o ícone da bandeja contam a queda pelo relógio que não volta (o acerto da hora do
  Windows não esconde a queda nem antecipa a faixa), e a falha de ENVIO com a batida em 200 não acende a faixa.
  **O `sync-daemon.mjs` e os dois módulos novos (`edge/snapshot-carga.mjs`, `edge/contato-nuvem.mjs`) vão no `.exe`;** a regra
  da faixa (API) vai no `.zip` e já lê a anotação do daemon de antes (com a guarda do instante no futuro).
- **Auditorias — rodada 6 de Estoque, Edge, KDS e Impressão + rodada 4 de Integrações, num PR único (02/12; mig 542, só nuvem;
  ERR-1151 a ERR-1198; regras V162 e V163).** **PEDE `.exe`:** a atualização e a reversão do servidor da loja (`reverter.ps1`
  restaura o banco numa transação única; `atualizar.ps1`/`atualizacao-comum.ps1` conferem a versão autorizada — vale a partir
  da atualização SEGUINTE; `reserva-atualizacao.mjs` grava as etapas da agenda) e a impressão no servidor da loja
  (`comando-imprimir.mjs`, `impressao-fila.mjs`, `impressao-daemon.mjs` — posse renovada a cada via, capacidade de agora antes de
  reservar —, `estacao-impressao.mjs`, `escpos.mjs` e os comandos de impressão do `sync-daemon.mjs`). **Vai no `.zip`:** o resto
  — Estoque (contagem pelo dia da loja, leitura mais nova, intenção pendente), KDS e TV de senhas, Fila de impressão e perfis de
  cupom, o `sw.js` do quiosque, a pausa da 99 (a recusa da reabertura no painel) e o aceite automático dos canais (roda também no
  servidor da loja). O resto de Integrações (Cardápio Web, iFood, Open Delivery, Anota Aí, 99, Orzuni, publicar) é da nuvem.
- **C14, fase P2 — a forma de pagar no "O que mudou" do painel (02/12; sem migration).** A gaveta do pedido mostra a forma
  de antes e a de agora, a maquininha, o Pix pago e o "nada a cobrar". **Vai no `.zip`** (o painel servido pelo servidor da
  loja); o app do entregador não muda (sem APK); nada pede `.exe`.
- **C14, fase P1b-2 — o Pix ainda não pago vira pagamento na entrega pelo atendente (02/12; sem migration).** O cliente que
  não consegue pagar o Pix do pedido paga na entrega: o Pix é cancelado no banco antes (só com o banco confirmando) e o pedido vai
  para a loja; o Pix que caiu antes vale como pago. **Nada no `.zip`:** é só da nuvem (o servidor da loja recebe o pedido não
  tocado já com a forma nova, pelo caminho de sempre); nada pede `.exe`.
- **Q1, fase A1 — o motor da avaliação automática do atendente (02/12; sem migration).** O canal que nunca envia (a empresa de
  avaliação no transporte da Evolution, no n8n do Delivery e no webhook do cliente), a IA da resposta injetável e o catálogo das
  65 situações. **Vai no `.zip` sem efeito na loja** (a trava só reconhece a empresa de avaliação, que é da nuvem); nada pede `.exe`.
- **Q1, fase A2 — a rodada da avaliação do atendente pelo Console (02/12; mig 543, `@cloud-only`).** A empresa de avaliação de
  verdade (o cardápio de demonstração, a limpeza a cada rodada), os preparos pelo Delivery, o cliente simulado e a juíza pela chave
  da distribuição, as conferências no banco e as rotas da Diretoria. **Vai no `.zip` sem efeito na loja** (a rodada só roda na
  nuvem e a 543 é pulada pelo servidor da loja); nada pede `.exe`.
- **Q1, fase A3 — a aba "Atendente" no Console e o portão (02/12; sem migration).** A tela da avaliação (números, rodadas com a
  comparação, a gaveta dos casos e a conversa) e o portão da versão no ar. Só o Console da distribuição: vai no `.zip` sem efeito
  na loja; nada pede `.exe`.
- **Desempenho do atendente, fases D2 e D3 — o contador diário e o uso por empresa no Console (02/12; mig 544, `@cloud-only`).**
  As respostas dos Números do atendente (tempo, falhas, áudios) em qualquer período e por loja; o uso por empresa no Console.
  **Pede `.exe`** só porque o `backend/edge/sync-daemon.mjs` passa a conhecer a tabela nova (`atendente_dia` em `SO_NUVEM`, V21);
  o `.zip` leva o mesmo arquivo. Nada muda na loja: a tabela e a rotina são só da nuvem (a 544 é pulada pelo servidor da loja).
- **Auditoria do Financeiro — ENCERRADA na rodada 15 (02/12); a pendência baixa FIN-R15-01 corrigida (sem migration; ERR-1150, LIC-740).**
  TEF: o NSU longo cujo corte em 64 caracteres terminava em espaço era gravado com o espaço, e o reenvio do mesmo comprovante (a
  1ª resposta perdida) dava 400 e ia à conciliação manual. Agora a normalização apara de novo depois do corte (idempotente).
  **Vai no `.zip`** (só a API); o `tef-worker.mjs` não mudou; nada pede `.exe`.
- **C14/E4, fase P1c — o CPF na nota pelo atendente (02/12; sem migration).** O cliente pede o CPF na nota pela conversa:
  na montagem ele vai no pedido; no pedido feito, a nota que ainda vai sair o leva, a já emitida há menos de 30 min é cancelada
  e emitida de novo com ele, e a loja que não emite pelo Regem recebe um aviso na Central que não cala o atendente. **Vai no
  `.zip`:** o módulo do Delivery passa a carregar o fiscal (`FiscalModule`) e o caso que não cala vale na regra da pausa; o
  servidor da loja não troca a nota ainda (fase P1c-2); nada pede `.exe`.
- **A forma de pagamento da 99 pelo `pay_channel` (02/12; sem migration; ERR-1149).** Cartão de crédito, débito e
  vale-refeição na maquininha da entrega deixam de entrar como "Dinheiro" (a 99 manda com o `pay_type` do dinheiro).
  **Vai no `.zip`** (o servidor da loja também recebe o pedido da 99). Os pedidos antigos não mudam.
- **O telefone do cliente da 99 (02/12; sem migration; ERR-1148, V161).** Desde 01/12 a 99 manda o número VIRTUAL no lugar do
  celular: o pedido guarda um "+" só (antes "++55"), sem o celular fica o número virtual com o localizador (tela, "Ligar" pela
  central), e o cadastro, o WhatsApp da loja e o código sem internet só usam o celular. **Vai no `.zip`** (o adaptador, o
  cadastro e as telas também rodam no servidor da loja). **APK do entregador (acumulado):** a janela "Ligar pela central"
  diz "O 99 não passa o número do cliente" no pedido da 99 (o texto dizia sempre "iFood"); a ligação em si já vem certa do
  servidor com o deploy.
- **Os pedidos da 99 de antes das correções (02/12; migs 545 e 546 — aplicadas na nuvem como 543 e 544, renumeradas pela
  colisão com as do atendente, ERR-526; ERR-1148, ERR-1149, ERR-1200).** A 545 (só nuvem) corrige a forma dos 132 pedidos da
  maquininha e os cadastros do número virtual; a 546 passa o cashback que caiu no número virtual para o celular do cliente.
  **Vai no `.zip`:** o aceite do servidor da loja passa a creditar o cashback no celular do cliente (`telefoneDoCashback`) —
  até lá, ele credita no número virtual —, e ao instalar o servidor reaplica a 546 e passa o que entrou até ali (com os
  mesmos ids da nuvem). Nada pede `.exe`.
- **Auditoria do Financeiro, rodada 14 — num PR único (02/12; sem migration; reincidência de ERR-863 e ERR-1121, LIC-740).**
  TEF: a cobrança sem venda de um lote reservado antes da atualização não volta na releitura do lote nem é confirmada (409) —
  fica parada até o gestor; o resultado de uma operação que já aconteceu segue entrando. O reenvio do mesmo comprovante gravado
  pela API anterior é reconhecido (o NSU é normalizado dos dois lados). Valor abaixo de 1 centavo → 400 antes de gravar.
  `?lote=` presente e vazio → 400 (ausente continua sendo o agente antigo). PDV: a cobrança sem venda numa sessão restaurada
  abre o aviso com o atalho ao painel TEF. **Vai no `.zip`** (API e PDV); o `tef-worker.mjs` não mudou; nada pede `.exe`.
  (FIN-R14-01 e FIN-R14-06 eram da C14 do atendente e foram corrigidos no PR dela.)
- **C14, fase P1b-1 — o Pix agora do pagamento pelo atendente (02/12; sem migration) + as correções FIN-R14-01 e FIN-R14-06
  da auditoria do Financeiro na P1a.** O cliente que ia pagar na entrega paga tudo ou uma parte no Pix pela conversa (o mesmo
  Pix de 10 minutos do item novo); pago, a parte vira pré-paga e a via "PEDIDO ALTERADO" diz "PAGO NO PIX" / "NAO COBRAR";
  vencido, como estava. A encomenda antiga com o sinal numa parcela só deixa de ser "já paga" (ERR-1145); o recado ao
  entregador da forma nova só sai com a loja tendo aplicado (ERR-1146). **Vai no `.zip`:** o servidor da loja aplica a forma
  com o Pix pago (`pagoNaHora` na pedida) e a quitação pelo saldo reconciliado; nada pede `.exe`.
- **Auditoria de Integrações, rodadas 2 e 3 — num PR único (01/12; mig 540; ERR-1124 a ERR-1144; regras V159 e V160).** A
  rodada 2 nunca tinha sido tratada; a 3 traz os 11 achados dela, os 5 parciais da rodada 1 e 4 novos. Cardápio Web: o aviso
  responde 200 só com o pedido gravado ou guardado como pendência (antes 201 e `{ok:true}` com a gravação falhando), o detalhe
  vence a lista, `canceling` vira caso na central (canal novo "Cardápio Web") e só `canceled` cancela, o agendado grava a hora,
  o pedido que falha no detalhe é retomado pelo id, o aviso forjado não vira pendência (teto 200). iFood e Open Delivery: o
  cancelado/concluído que chega antes do pedido fica guardado e aplicado na entrada, o alterado sem itens vira "detalhe
  incompleto", a disputa encerrada antes de aberta fica resolvida, o 429 não zera as falhas, as avaliações com reserva e
  cursor. 99: o 501º pedido é perguntado, o empate do entregador pelo detalhe, o parcial de tudo antes do pedido, a pausa com a
  modalidade gravada, a exportação que pausa o último produto, diz "1 de 4" e não devolve o preço antigo. Porta DMS: catálogo e
  fichas num retrato só. **Vai no `.zip`:** a pausa da 99 (o servidor da loja pausa e estende com este código; a migration 540
  — `pausa_canal.modalidade` e `modalidade_ate` — entra com o `atualizar.ps1`; o servidor ainda sem ela continua pausando pela
  regra antiga) e a central de atendimento; o resto é da nuvem. Nada pede `.exe` (não tocou `edge/` nem o sync).
- **C14, fase P1a — a forma de pagar na entrega pelo atendente (01/12; mig 539, só nuvem — aplicada antes do merge).** O
  cliente troca entre dinheiro, cartão na maquininha e vale-refeição, ou divide em duas formas, pela conversa (a conferência
  e o "Pode alterar"); a alteração grava as partes, o troco e a forma; a via "PEDIDO ALTERADO" do entregador sai com
  "PAGAMENTO NA ENTREGA" e "LEVE A MAQUININHA"; na rua, o recado ao app do entregador. E o TROCO do pagamento dividido passa a
  ser da parte em dinheiro (ERR-1123) — o app do entregador mostra certo sem APK novo. **Vai no `.zip`:** o servidor da loja
  aplica a forma pedida pela nuvem (a "pedida" — sem a 1.30.17, a nuvem recusa e a equipe faz); o `sync-daemon` não mudou
  (ele já copia o `pedido` inteiro) — nada pede `.exe`.
- **Auditoria do Financeiro, rodada 13 — num PR único (01/12; sem migration; ERR-1121, LIC-737, regra V158).** A porta da
  API do TEF aceita só o que o PDV, o painel e o agente mandam (`porta-do-tef.ts`; a tabela em `docs/tef-porta.md`): campo de
  fora ou valor fora da regra → 400/409 antes de gravar. A cobrança sem venda só o gestor cancela (o tempo esgotado do PDV e o
  operador não liberam mais a loja) e o agente nunca a pega; criar com `comandaId` → 409 `TEF_COMANDA_NA_CRIACAO`; o resultado
  da maquininha com situação desconhecida → 400 (antes virava "negado"); o simulador só na maquininha de teste; a loja não grava
  mais o provedor nem o terminal (são da distribuição). **Vai no `.zip`** (API, PDV e painel TEF); nada pede `.exe`. O
  `backend/scripts/tef-worker.mjs` mudou (manda só os campos do resultado) — **copiar à mão** no PC da loja que roda o agente da
  maquininha quando houver um; a API aceita também o agente antigo.
- **Desempenho do atendente virtual, fase D1 (01/12; sem migration; protótipo `regem-desempenho-atendente.html` v2 aprovado
  em 01/12).** Relatórios › Atendimento ganha a parte "Atendente virtual": conversas, resolveu sozinho, passou à equipe (por
  tipo e pelo nível), pedidos registrados e carrinhos, mudanças por tipo, o funil da conferência, áudio e foto, o custo da IA,
  por dia e o pico, as gavetas com as listas e o período "Personalizar" com dia e hora. Rotas novas
  `GET /atendimento/numeros/atendente` e `…/atendente/lista`; no servidor da loja, a conta inteira vem da nuvem (rotas
  `numeros-da-loja/atendente` e `…/lista`, só nuvem). **Vai no `.zip`** (a API e a tela do servidor da loja pedem à nuvem);
  nada pede `.exe` (não tocou `edge/` nem o sync).
- **O Regem recebe o resumo do marketing do Liame — PC11a (01/12; mig 541, SÓ NUVEM — aplicada pelo dono em 01/12 ainda com o número 539 — vai pelo SQL Editor antes do merge,
  troca as travas de escopo).** A permissão `marketing.resumo.enviar` na tela de autorizar (versão 2 do texto), a rota
  `POST /integracao/marketing/resumo`, a tabela `marketing_resumo` e a rotina da guarda. Tudo só da nuvem. **Pede `.exe`** só
  porque o `backend/edge/sync-daemon.mjs` passa a conhecer a tabela nova (`marketing_resumo` em `SO_NUVEM`); sem pressa: a loja
  não tem a tabela e o sync atual já a ignora. O `.zip` leva o mesmo arquivo, sem efeito na loja.
- **Auditoria do Financeiro, rodada 12 — num PR único (01/12; sem migration; reincidência de ERR-1093, LIC-735).** TEF: a
  cobrança SEM VENDA GRAVADA (de antes da 535 — medido na nuvem: zero cobranças) não se adivinha mais. Nada cria cobrança sem
  a venda e a parcela (aba do PDV antigo → 409 `TEF_TELA_ANTIGA`); ela nunca entra em venda nenhuma (sai o "É desta venda —
  usar"); enquanto existir uma apta na loja, criar cobrança e fechar venda param (409 `TEF_COBRANCA_SEM_VENDA`, com todas)
  até o gestor marcá-la cancelada em Financeiro › TEF / maquininha, que passa a listá-las no topo; o vínculo confere a venda
  na própria gravação. **Vai no `.zip`** (API, PDV e painel TEF); o `tef-worker.mjs` não mudou; nada pede `.exe`.
- **Auditoria do Financeiro, rodada 11 — num PR único (01/12; sem migration — as colunas da 535 bastam; ERR-1093,
  reincidência de ERR-1079, LIC-733).** TEF: a cobrança é identificada pela venda e pela parcela em TODOS os caminhos, não
  só na criação — recuperar (`porChave` devolve a cobrança da parcela, marcada `reaproveitada`), fechar (aprovação desta
  venda fora do recebimento → 409 `TEF_APROVACAO_SEM_VINCULO`; cobrança ainda na maquininha → 409 `TEF_COBRANCA_EM_CURSO`;
  aprovação de OUTRA venda → recusada, nada gravado) e a cobrança anterior à 535 (409 `TEF_CONFERIR_ANTERIOR`; o PDV
  pergunta "É desta venda — usar" / "É de outra venda — cobrar"). A trava da venda é a mesma na criação e no fechamento.
  **Vai no `.zip`** (API e PDV); o `tef-worker.mjs` não mudou; nada pede `.exe`.
- **A triagem — o histórico da cor com cada sinal (01/12; Q2; sem migration).** A hora de cada sinal que chega com o caso
  aberto e a linha "Sinal: …" no histórico. O servidor é **só nuvem** (as somas moram nela); a tela vai no próximo **`.zip`**.
- **APK "Regem Atendimento" 1.2.0+3 — GERADO em 01/12 19:35 por pedido do dono** ("vamos atualizar ao término das alterações
  desta sessão"), da `origin/main` `402ce6c1` (o app igual ao da main, conferido pelo `git diff`): `flutter test` 40/40 (+1 pulado de
  propósito) e `flutter analyze` sem aviso antes do build; 52.404.677 bytes (50,0 MB); SHA-256
  `5464465c02e94fcfe880aa333fc29f2b65b152e651a79b1bdc3fb774b3984386`. Leva a T2 da triagem no app (o selo do nível com o nome, o
  "por quê" e os avisos pelo nível — de novo a cada nível) e o "Mudar o nível" no caso (#1581). Mesmo pacote
  (`com.dmsregem.regem_atendimento`, versionCode 3) e mesma assinatura (a de debug do PC, SHA-256 `5a:88:c9:…:88:e4`) da 1.1.0 —
  instala por cima, sem parear de novo. Caminho: `C:\Regen\app-atendimento\build\app\outputs\flutter-apk\app-release.apk`
  (substituiu o 1.1.0+2 de 10/11, registrado abaixo com o SHA-256 dele).
- **Q7b — o cliente impaciente (01/12; sem migration).** A resposta curta quando o cliente manda as mensagens seguidas sem
  resposta, e o ajuste "Responder em áudio ao cliente impaciente" (desligado de fábrica) em "Triagem · sinais". O robô é **só
  nuvem**; a tela de ajustes vai no próximo **`.zip`**; nada pede `.exe` nem APK.
- **A triagem — T1c, os quatro sinais que faltavam (01/12; Q2 do atendente; sem migration).** Pix pago e não confirmado, cobrança
  em dobro, entregador na porta e item faltando com o entregador perto viram sinais conferidos pelo Regem. **Só nuvem** (o robô,
  o porteiro do comprovante e a posição do entregador moram nela) — sem `.zip` próprio nem `.exe`.
- **C15 — o atendente muda o pedido quantas vezes o cliente pedir (01/12; Q3; sem migration; instruções .f50).** Caem os
  limites de uma mudança de item, um endereço e uma troca de tipo por pedido; fica a "uma por vez". **Só nuvem** (o robô e as
  instruções moram nela; o `alterar` do servidor da loja não muda) — o texto do ajuste "O robô faz mudanças simples" vai no
  próximo `.zip` com as telas; nada pede `.exe` nem APK.
- **A triagem — T2, as telas (01/12; Q2 do atendente; sem migration).** A Central com o nível de cada caso, o tempo até o alvo,
  o "Por que", o histórico da cor e o "Mudar o nível"; os ajustes da triagem; o alerta e o sino pelo nível. **`.zip`** (as telas
  e a fila do servidor da loja). **APK do app de atendimento** (o selo, o "por quê" e os avisos pelo nível — `flutter test` 37/37
  e `flutter analyze` sem aviso): saiu no APK 1.2.0+3 de 01/12 (acima). **+ "Mudar o nível" no app**
  (01/12; a folha com os níveis e o motivo, pela rota do computador; `flutter test` 40/40) — no mesmo APK; sem `.zip`.
- **A triagem — T1b-2, o aviso ao gerente por nível e o "pegou o caso" (01/12; Q2 do atendente; mig 538, SÓ NUVEM — aplicada
  antes do merge).** O aviso segue o nível da triagem (Imediato na hora, Muito urgente ao passar do alvo, no padrão), um por
  nível, no app e no WhatsApp do gerente; "Fulano pegou o caso" a quem foi avisado. **Só nuvem** (a rotina, o WhatsApp do
  gestor e a tabela `aviso_gestor_whatsapp` moram nela) — sem `.zip` próprio nem `.exe`.
- **A triagem — T1b-1, os sinais que o Regem confere (01/12; Q2 do atendente; sem migration).** O pedido atrasado, o endereço
  com o pedido na rua, a alergia citada com o pedido na cozinha e as mensagens seguidas sem resposta sobem o nível do caso.
  **Só nuvem** (o robô, a entrada do WhatsApp e o teste do atendente rodam na nuvem) — sem `.zip` próprio nem `.exe`.
- **Auditoria do Financeiro, rodada 10 — num PR único (01/12; migration 535, nos dois lados, aplicada na nuvem em 01/12;
  ERR-1079, reincidência de ERR-1018, LIC-733, LIC-734).** TEF: cada parcela da venda tem no máximo uma cobrança em curso
  ou aprovada — a aba duplicada reaproveita a cobrança da outra, nova cobrança só depois da recusa confirmada e venda já
  registrada recusa cobrança nova (409 `VENDA_JA_REGISTRADA`; `pagamento_tef.chave_venda` + `parcela`, 535). **Vai no
  `.zip`** (API, PDV e a 535 na loja); o `tef-worker.mjs` não mudou. Extrato: a gravação sem o vínculo da prévia (aba com a
  tela anterior à rodada 9, que mandava a loja do cabeçalho — "cabeçalho B com prévia de A") é recusada com 409
  `EXTRATO_TELA_ANTIGA` e a tela pede recarregar. **Só nuvem**.
- **A triagem da Central de Atendimento — T1, o servidor (01/12; Q2 do atendente; mig 534, nos DOIS lados — não é só-nuvem;
  instruções .f49).** O nível de cada caso (Imediato a Não urgente), a fila por nível e espera, o "Mudar o nível" e os ajustes
  da triagem. **`.zip`** (a fila e o "Mudar o nível" do servidor da loja, e a mig 534 no banco dela: as colunas novas do
  `atendimento_chamado` e o `delivery_config.triagem`); sem `.exe` (nada no sincronismo — o daemon lê as colunas de cada lado:
  até a loja receber a 534, as colunas novas que descem da nuvem são ignoradas lá, e o que a loja envia não apaga o nível
  gravado na nuvem — a coluna que não vem fica como está, ERR-126).
- **Auditoria da rodada 4 — Edge, KDS e Impressão (01/12; um PR só; mig 533, nos DOIS lados; ERR-1020 a ERR-1078; V151 a
  V156).** **PEDE `.exe`:** `sync-daemon.mjs`, `mescla-do-kds.mjs`, `reserva-atualizacao.mjs` (novo), `comando-imprimir.mjs`,
  `impressao-fila.mjs`, `escpos.mjs`, `print-agent.mjs`, `estacao-impressao.mjs`, `bandeja/RegemEstacao.cs` e os scripts
  `atualizar.ps1`, `reverter.ps1`, `atualizacao-comum.ps1`, `servicos-do-windows.ps1`, `instalar-tudo.ps1`; o resto (API,
  telas, o `sw.js` do quiosque) vai no `.zip`, que também leva a mig 533 à loja. **Ordem:** a NUVEM primeiro (o merge já
  sobe a conferência das exclusões pela linha alvo, `conferir-envio` com `alvoTabelas`/`alvoIds`) e só depois o `.exe` — o
  daemon novo com a nuvem antiga faz a descarga sair 1 quando falta uma exclusão de mais de 25 dias. **O agente de impressão
  das lojas em modo nuvem** precisa da cópia nova de `print-agent.mjs` + `escpos.mjs`. Os passos novos do `atualizar.ps1`
  (o backup ligado à instalação, a volta conferida, o marcador da rotação do log do Postgres) só valem na atualização
  SEGUINTE à que entrega o script (ERR-253); o `reverter.ps1` e o `servicos-do-windows.ps1` valem logo. Até o `.exe` chegar,
  a estação de impressão ANTIGA recebe 409 no "Descartar todos" da fila antiga sem os ids (o ícone atual já manda os ids).
- **Auditoria do Estoque, rodada 5 — num PR único (01/12; migs 536 e 537, nos DOIS lados; ERR-1080 a ERR-1090; V157).**
  **Vai no `.zip`** (API e telas da loja), que também leva à loja a mig 536 (`comanda_item.consumo_registrado`: o que cada
  linha levou na venda, gravado nos 4 caminhos — a perda do cancelamento parte dele) e a 537 (`contagem_item.recontar_motivo`:
  o reenvio da contagem devolve o mesmo aviso de recontar); **sem `.exe`** (nada em `edge/` nem no sync). Até o `.zip`
  chegar, a venda feita na loja vai à nuvem sem o registro por linha e a perda dessas vendas segue a regra antiga (com 409
  `PERDA_AMBIGUA` no caso ambíguo, sem adivinhar). Também: o atacado conta as unidades sem o erro do ponto flutuante e pela
  composição escolhida da linha (variação e escolhas), o dia da contagem e da ordem recorrente é o da loja, e as gavetas de
  ordem, perda, etiquetas e nova lista guardam a intenção pendente na aba. **Fica para depois (EST-R2-01):** o custo médio
  do insumo que tinha saldo antes da 1ª compra e mais de 8.000 entradas — pede tabela só-nuvem, migration e `.exe`; o
  `custo-dos-novos-r5-pg.spec.ts` fixa o comportamento atual como "LIMITE CONHECIDO".
- **Recálculo da pausa por estoque repete no impasse (01/12; sem migration; ERR-1091, V93).** O recálculo derrubado pelo
  Postgres num impasse (40P01) repete na hora em vez de esperar a nova tentativa de 30 s (que deixava o cardápio vendendo o
  produto esgotado); os avisos ao KDS saem só da tentativa que gravou. **Vai no `.zip`** (o recálculo roda no servidor da loja).
- **Auditoria do Edge, rodada 5 — num PR único (01/12; sem migration; ERR-1094 a ERR-1107).** **PEDE `.exe`:**
  `sync-daemon.mjs` (exclusão recebida presa por vínculo fica na fila sem teto; o reparo da descarga manda as entradas em lotes;
  a medida de rede pelo relógio monotônico; a agenda da atualização sob a trava com revisão e a versão revertida conferida na
  partida), `rede-regras.mjs`, `reserva-atualizacao.mjs`, `estacao-impressao.mjs` + `bandeja/RegemEstacao.cs` (o teste atrasado
  do servidor antigo não troca o IP/latência mostrados) e `instalar-servicos.ps1` (só diz "no boot" com o início automático lido).
  **Vai também no `.zip`:** `reverter.ps1` e `atualizacao-comum.ps1` (a saúde reprova o serviço ausente; a reversão sem versão
  identificada para antes de trocar) — o `Checar-Saude` da ATUALIZAÇÃO só vale na atualização SEGUINTE à que o leva (ERR-253);
  o `sw.js` (o quiosque guarda a tela na 1ª visita) e o terminal de ponto (API fora ≠ "PIN inválido") na web da loja. **Só
  nuvem (no merge):** o vigia lê `conexoesNuvem` (abre "rede instável") e a API da atualização (consulta de caixa que falha =
  "não consegui conferir"; a agenda muda sob a trava `update_reserva` — protege também o daemon antigo até o `.exe`).
- **Auditoria do KDS, rodada 5 — num PR único (01/12; sem migration; ERR-1108 a ERR-1111).** **Vai no `.zip`** (sem `.exe`):
  a TV de senhas só junta páginas do mesmo quadro (a entrega no meio da leitura não faz a senha chamar de novo) e não volta ao
  quadro pela resposta atrasada depois de revogada/desligada; o KDS mantém "AGORA É ENTREGA/RETIRADA" até o Visto da troca
  (a troca grava a revisão em `pedido_alteracao.mudanca.tipo.em` — campo aditivo no jsonb que já sincroniza; troca antiga segue
  pelo `created_at`); o alerta condicional não conta pedido excluído. O recibo legado do Visto (KDS-R1-02) some com o `.exe`
  da 1.30.17 (a loja passa a mandar o recibo por evento).
- **Auditoria da Impressão, rodada 5 — num PR único (01/12; sem migration; ERR-1113 a ERR-1120).** **PEDE `.exe`:**
  `sync-daemon.mjs` (só os comandos de impressão: a espera da DANFE gravada em `danfe_esperando` até a confirmação aceita),
  `comando-imprimir.mjs` (a DANFE com o id só do comando; o "imprimir" recusa a impressora desativada/de outra loja; o teste
  pedido pelo Mister sai como etiqueta na ZPL/EPL) e `impressao-fila.mjs`. **Vai no `.zip`** (API e telas da loja): o despacho
  do KDS grava a ficha na transação da etapa (sem ficha, não anda); a Fila de impressão mostra a falha mesmo atrás de 300
  pendentes; o Reimprimir e a via do cliente nunca mandam cupom para etiquetadora (409 `IMPRESSORA_NAO_SERVE` no "Imprimir
  em…"). **Só nuvem (no merge):** as mesmas regras da fila, do despacho e da via para as lojas sem servidor local.
- **Auditoria do Financeiro, rodada 9 — num PR único (01/12; sem migration; ERR-1018, ERR-1019, reincidências de ERR-897
  e ERR-1015, LIC-732).** TEF e PDV: a parte recebida por fora da maquininha vira marca do pedido (chave, parte, forma,
  valor, guardada na aba) e nunca volta a ser cobrada; com o TEF religado, só entra com a senha do gestor (409
  `TEF_FORA_PEDE_GESTOR`; a auditoria grava quem liberou) — o diálogo ganhou os modos "A maquininha voltou…" e "Esta venda
  tem valor recebido por fora". **Vai no `.zip`** (API e PDV da loja); o `tef-worker.mjs` não mudou. Extrato: a gravação vai
  para a loja que a prévia conferiu (outra aba com outra loja → 409 pedindo nova conferência) e o OFX só com saldo de
  período longo volta a avisar o período sem lançamento com venda. **Só nuvem**.
- **Auditoria do Financeiro, rodada 8 — TEF e PDV (01/12; #1554, #1555; sem migration; ERR-1015 e reincidências de ERR-885
  e 897).** Com parte da venda aprovada na maquininha e o TEF desligado antes da outra, o servidor só grava a parte sem
  cobrança com a marca `recebidoForaDaMaquininha` (409 `TEF_PARTE_SEM_COBRANCA` sem ela) e o PDV não finaliza mais sozinho:
  abre "Receber o restante sem a maquininha?" (só "Recebi por outro meio" segue); a releitura e a confirmação do lote do
  agente ficam na filial certa. **Vai no `.zip`** (API e PDV da loja); o `tef-worker.mjs` não mudou.
- **Validação de identificadores (01/12; #1559; sem migration; ERR-1015 ampliado, LIC-730).** Os ids gerados por chave
  (`uuidDeChave`) eram recusados pelo `@IsUUID()` estrito em ~7 de cada 8 casos; 117 decoradores em 46 DTOs viraram
  `@IsUUID('loose')` e o `uuid-da-chave-nos-dtos.spec` reprova a volta do estrito. Nenhum id muda. **Vai no `.zip`**.
- **Auditoria do Financeiro, rodada 8 — extrato (01/12; #1556; sem migration; ERR-1014 e reincidências de ERR-963 e 991).**
  A prévia lê tudo num retrato só do banco (repeatable read); com hora nas posições e no movimento, a ordem vem do instante
  antes do dia escrito; o OFX só com saldo (dia sem movimento) grava a posição. **Só nuvem** (sem `.zip` nem `.exe`).
- _(#1557, conserto do `clube-pg.spec` na virada do mês — ERR-1016 —, é só teste: nada a distribuir.)_
- **Auditoria do Financeiro, rodada 7 — TEF e PDV (30/11; #1545, #1546; sem migration; reincidências de ERR-863, 895 e
  897).** A aba antiga do PDV (sem o total da tela) com aprovação da maquininha recusa qualquer diferença de centavos (409
  `VENDA_VALOR_MUDOU`) em vez de jogá-la no dinheiro; duas primeiras leituras do mesmo lote do agente devolvem as mesmas 20
  cobranças (lote não passa de 20); a parcela já aprovada continua valendo quando o TEF é desligado antes da seguinte.
  **Vai no `.zip`** (API e PDV da loja); o `tef-worker.mjs` não mudou.
- **Auditoria do Financeiro, rodada 7 — contas e boleto do Mister (30/11; #1548; sem migration; reincidências de ERR-893 e
  944).** Desfazer uma baixa ainda futura não mexe no caixa de hoje (o estorno vale no dia da baixa; resumo e projeção só
  mostram o título); dois "Lançar" simultâneos do boleto, com falha de um, terminam lançados e com a conta ligada. **Vai no
  `.zip`**.
- **Auditoria do Financeiro, rodada 7 — extrato (30/11; #1549; migration 532, só nuvem, aplicada em 30/11; ERR-991 e
  reincidências de ERR-880 e 963).** Arquivo que só traz saldo novo importa e grava a posição uma vez (conflito explícito
  quando a mesma posição chega com outro saldo); a cadeia de correções no mesmo OFX dá o valor final já no 1º envio, com a
  conta travada antes de ler; o horário do lançamento é gravado (`banco_lancamento.instante`, 532) e comparado com o do saldo
  ("dados não bastam" sem ele). **Só nuvem** (sem `.zip` nem `.exe`).
- **Auditoria do Estoque, rodada 4 (30/11; um PR só; mig 531, nos DOIS lados; ERR-992 a ERR-1013; V146 a V150).** **No servidor
  da loja:** a tabela nova `estoque_baixa_pendente` (mig 531) guarda a baixa que falhou na conclusão até o desfecho — a loja
  aplica com o `.zip`; ela fica na `FILA_DE_SAIDA` do `sync-daemon` (não sincroniza; a pendência aberta trava a reinstalação); o
  insumo nascido na loja sobe com TODAS as entradas, em lotes na mesma requisição (`custo-da-nuvem.mjs`). Rotina nova nos dois
  lados: `reconciliarAutoPausaMudada` (1 min, pela versão do ajuste da pausa automática). **Na nuvem (deploy):** a baixa refeita
  relê o cupom com a trava do cancelamento; atacado desconta o insumo já prometido às linhas anteriores; perda do cancelamento por
  linha (atribuição incerta = 409); ordem de produção com chave da intenção e quadro paginado; cardápio da rede loja por loja;
  desligar a pausa automática desfaz e ligar recalcula; conta a pagar da compra em centavos (0,500 kg × R$ 19,99 = R$ 10,00);
  bonificação só enquanto está no saldo; o dia da loja (fuso dela) na nota, no pedido, na perda, na planilha, na etiqueta e no
  aviso de contagem (rotas novas `GET /recebimentos/hoje` e `GET /desperdicios/hoje`); repetições pela chave comparam todo campo;
  contagem dividida entre aparelhos; etiquetas vivas com busca e página no servidor. **PEDE `.exe`** (`sync-daemon.mjs`,
  `custo-da-nuvem.mjs`); o resto vai no `.zip`. Adiados: EST-R1-04, EST-R1-08, EST-R3-13 (telas) e a edição posterior da
  validade da nota avulsa.
- **Auditoria da rodada 3 — KDS, Impressão, Edge e Estoque (30/11; #1541, um PR só; mig 530, nos DOIS lados; ERR-947 a ERR-961,
  ERR-964 a ERR-990, LIC-726; V139 a V144).** **No servidor da loja:** a descarga antes de reinstalar só libera apagar o banco
  depois da conferência POR ID com a nuvem (`POST /sync/conferir-envio` — **a NUVEM sobe antes do `.exe`**; com a nuvem sem a
  rota, a descarga sai 1 e o banco fica) e a resposta do envio cortada depois do 200 não tira nada da fila; a fila de órfãos e a
  de exclusões são lidas na conexão da transação; scripts — backup sem o `pg_restore` para conferir fica "NAO VERIFICADO", o
  `nssm set` recusado vira "política pendente", a reversão com destino exclusivo e cópia conferida por SHA-256, o `web.tar` antigo
  extraído e conferido ao lado (desfazer incompleto = serviços parados), o instalador só diz "API respondeu" com 200 e o certificado
  local conferido por delegate compilado (o `{ $true }` não rodava no PowerShell 5.1), e o `confiar-certificado.ps1` dos outros PCs
  da loja passa a baixar a CA (nunca funcionou no 5.1); o id da tentativa da atualização e o R2-07/R2-18 SÓ na atualização seguinte
  à que instala o `atualizar.ps1` novo (ERR-253); estação — o `hosts` mantém os outros nomes da linha do Regem, a busca atrasada não
  desfaz a troca confirmada; impressão — a reserva guarda a tentativa (`claim_por = quem#marca`, o aviso repetido não conta de
  novo), a entrega TCP incerta não repete ("confira a via", e o ícone mostra), a compactação da memória do que saiu é atômica, a
  falha passageira do banco no comando "imprimir" repete com o mesmo id, a varredura guarda a posição, o "Descartar todos" da
  estação antiga vale a última lista lida (muda a `RegemEstacao.cs`); KDS — a mescla do cartão separa o aviso de alteração, o
  Visto e o Ciente da passagem de estação (`mescla-do-kds.mjs`, nos dois lados). **Na nuvem (deploy):** o Entregue do despacho
  exige todos os cartões prontos; rotina de 60 s fecha o cartão de pedido que já saiu (nos dois lados); a troca de destino trava o
  produto/setor; a Rota antiga sem a leitura só renomeia; alertas do KDS (filial arquivada/módulo desligado, a última leitura boa
  dos fusos, o condicional não repete esperando o Ciente); a TV não chama senha vencida; reimprimir só o erro visto (409);
  Delivery › config e perfis de cupom pela loja escolhida (**muda**: o gerente de uma loja numa empresa com várias grava na linha
  da loja dele); a perda do cancelamento pelo que a venda baixou; o cardápio da rede esgota só sem saldo em todas as lojas; a nota
  avulsa exige a validade do produto obrigatório ("não sei" = lote pendente — mig 530); etiqueta (chave da leitura, código único
  sem índice, saldo na transação, fuso da loja); contagem (contado ≥ 0, relógio do servidor com margem, aviso por hora e minuto);
  agendar a atualização no fuso da loja; fornecedores com busca e página opcionais (as telas não mudaram). **Mig 530 vale nos dois
  lados:** a loja aplica com o `.zip` (até lá, as 3 colunas novas não existem na loja). **PEDE `.exe`** (`sync-daemon.mjs`,
  `mescla-do-kds.mjs`, `achar-servidor.mjs`, `estacao-impressao.mjs`, `impressora-estado.mjs`, `comando-imprimir.mjs`,
  `escpos.mjs`, `print-agent.mjs`, `atualizar.ps1`, `reverter.ps1`, `atualizacao-comum.ps1`, `servicos-do-windows.ps1`,
  `instalar-tudo.ps1`, `instalar-servicos.ps1`, `confiar-certificado.ps1`, `RegemEstacao.cs`); o resto vai no `.zip`. O agente das
  lojas em modo nuvem mudou de novo: copiar `print-agent.mjs` + `escpos.mjs` + `raw-print.ps1`. ⚠️ Avisar o Farol (V63):
  `docs/integracao-farol.md` mudou (o Entregue exige todos os cartões prontos; a rotina de 60 s fecha o cartão do pedido que saiu).
  Adiados: EST-R1-04 (consentimento LGPD da foto do desperdício/vistoria — pede migration e tela), EST-R1-08 (ponderação em lote,
  PR próprio), o "informar a validade depois" da nota avulsa (sem mockup), as telas do seletor de fornecedor (sem mockup) e o QR
  nativo em EPL (conferir a documentação do PPLB).
- **Auditoria do Financeiro, rodada 6 — TEF, PDV e caixa (30/11; #1537; sem migration; ERR-942, ERR-943 e reincidências de
  ERR-863, 886, 895 e 897).** Venda dividida com preço que mudou durante o cartão recusa (409 `VENDA_VALOR_MUDOU`) e pede a
  diferença antes de gravar, com a parcela aprovada preservada; cobrança nova com o TEF desligado na filial recusa (409
  `TEF_DESLIGADO`) e o PDV relê a configuração; a repetição da reserva do agente devolve o lote original; a janela de espera
  mostra o valor da parcela; fechamento da mesa, baixa do acerto do garçom e estorno com a data pelo fuso da loja; painel TEF
  com carregando/erro/ok separados. **Vai no `.zip`**; o `backend/scripts/tef-worker.mjs` mudou — **copiar à mão** no PC da
  loja que roda o agente da maquininha (não pede `.exe`).
- **Auditoria do Financeiro, rodada 6 — contas, DRE, formas e boleto do Mister (30/11; #1534, #1536; sem migration; ERR-944
  a ERR-946 e reincidências de ERR-864, 882, 883, 893 e 894).** Baixa com data futura fica fora do saldo de hoje; exclusão à
  mão da parcela recorrente não ressuscita; a mesma chave não troca baixa parcial por quitação; boleto lançado pelo Mister
  retomável depois de reinício (título por chave estável); o Mister mostra o saldo em aberto depois de baixa parcial; gorjeta
  da DRE em centavos por linha (rede = soma das filiais); a janela de Formas de pagamento é um diálogo de verdade (foco,
  fundo inerte) e a remoção que demora não fecha o editor de outra forma. **Vai no `.zip`**.
- **Auditoria do Financeiro, rodada 6 — Pix e extrato (30/11; #1538, #1539; sem migration; ERR-962, ERR-963 e reincidências
  de ERR-880, 890, 898 e 899).** A consulta de Pix adicional que falha não prende mais a fila das outras lojas e o Pix vencido
  segue conferido até o desfecho; estorno sem resposta do provedor fica "a confirmar" (não "falhou") e continua sendo
  relido; o valor devolvido do Mercado Pago só vale com o reembolso confirmado no pagamento; a conferência do extrato soma uma
  vez os movimentos entre os dois saldos (inclusive os de importação sem saldo); a retificação vale pela data de efeito; a
  cadeia de correções resolve em qualquer ordem e a exclusão sem o original não aparece como repetida. **Só nuvem** (sem
  `.zip` nem `.exe`).
- **Conferência da rodada 2 — KDS, Impressão, Edge e Estoque (30/11; um PR só; sem migration; ERR-901 a ERR-940, LIC-719 a
  LIC-721).** Os 115 itens da rodada 2 conferidos na main: 34 parciais, 1 descoberto e 30 achados de passagem corrigidos (fica
  de fora só o P-01 do KDS). **No servidor da loja:** o recebimento do sync não para mais com a mesma exclusão repetida
  (regressão do #1470); a descarga da reinstalação não libera apagar a tabela que subiu sem as colunas da reconciliação nem a
  linha recusada no reenvio; a reversão não apaga a cópia do banco que não se moveu; a atualização reinicia o RegemEdgePg uma vez
  para a rotação do log valer (SÓ na atualização seguinte à que instala o `atualizar.ps1` novo — ERR-253; a reinstalação pelo
  `.exe` já aplica); impressão — a reserva reconfirmada no servidor antes do papel (subir a NUVEM antes; PC novo com servidor
  antigo segue pelo relógio), o desconhecido volta marcado, a memória do que saiu separa confirmado de sem confirmação, a USB
  que trava pausa a impressora, "Imprimir todos" com os ids vistos (muda a `RegemEstacao.cs`), o comando "imprimir" de mais de
  48 h vira erro, o trabalho sem impressora não derruba mais a reserva; KDS — o desempate do cartão no sync igual nos dois
  lados; estoque — o daemon sobe o insumo novo junto com as entradas dele (até o `.exe`, a loja com o daemon antigo segue
  contando em dobro as entradas do insumo criado antes da primeira subida). **Na nuvem (deploy):** o custo das entradas do
  mesmo envio, o pronto do canal dentro da trava (varredura de 60 s), a baixa refeita da conclusão manual (rotina de 2 min nos
  dois lados — medido em 30/11: 0 pedidos a refazer), o disco da batida antecipada e a rota de renovar a reserva. **PEDE
  `.exe`** (`sync-daemon.mjs`, `custo-da-nuvem.mjs`, `impressao-daemon.mjs`, `impressao-fila.mjs`, `estacao-impressao.mjs`,
  `print-agent.mjs`, `escpos.mjs`, `comando-imprimir.mjs`, `reverter.ps1`, `atualizar.ps1`, `servicos-do-windows.ps1`,
  `RegemEstacao.cs`); o resto vai no `.zip`. O agente das lojas em modo nuvem mudou: copiar `print-agent.mjs` + `escpos.mjs` +
  `raw-print.ps1` juntos.
- **Auditoria do Financeiro, rodada 5 — TEF, PDV e caixa (30/11; #1530; sem migration; ERR-895 a ERR-897 e reincidências de
  ERR-884 e 886).** A parcela de cartão grava o valor APROVADO; preço que mudou no catálogo durante o débito recusa a venda
  (409 `VENDA_VALOR_MUDOU`) sem perder a aprovação, que segue no pedido; o TEF vale pela filial do terminal (filial → rede →
  padrão; rota `GET /tef/config/pdv`); com o TEF ligado, o servidor só aceita cartão/Pix com a aprovação (409
  `TEF_EXIGE_MAQUININHA`; a aba antiga aproveita a aprovação livre do mesmo operador e valor em 30 min ou pede atualizar a
  página); a data do caixa da venda do totem e do balcão no fuso da loja. **Vai no `.zip`**.
- **Auditoria do Financeiro, rodada 5 — contas, projeção e formas (30/11; #1527, #1528; sem migration; ERR-893, ERR-894 e
  reincidências de ERR-667, 864, 865, 868, 881 e 882).** Baixa com data até hoje no fuso da loja; conta coberta pelas baixas
  líquidas aparece e age como quitada (0 casos na produção); religar recupera a próxima cancelada pela versão antiga; trocar a
  frequência leva as próximas livres e a série inteira é percorrida; baixa e estorno repetidos com outra data ou outro
  lançamento dão conflito; projeção no dia da filial; a forma recém-criada não some ao desativar outra e a janela fecha depois
  de excluir. **Vai no `.zip`**.
- **Auditoria do Financeiro, rodada 5 — Pix, estornos e extrato (30/11; #1529, #1531; migration 528, só nuvem, aplicada em
  30/11; ERR-898 a ERR-900 e reincidências de ERR-875, 880, 890 e 891).** PagBank (e Mercado Pago/Rede) que já devolveu é
  conferido antes de mandar devolver à mão; o valor devolvido que faltou é relido sem repetir o estorno; protocolo sem data
  ganha a janela na primeira conferência; o saldo do extrato pelo instante entre importações (528); a correção do banco que
  chega antes do original (528); a conferência só até o saldo, e "dados não bastam" quando o saldo tem hora no meio do dia; a
  prévia mostra o efeito da correção. **Só nuvem** (sem `.zip` nem `.exe`).
- **Auditoria do Financeiro, rodada 4 — TEF, PDV, caixa e sync (29–30/11; #1515, #1516, #1517, #1518; migration 525, que vale
  nos DOIS lados — aplicada na nuvem em 30/11, a loja recebe no `.zip`; ERR-884 a ERR-889).** Uma aprovação, uma venda: o PDV
  não guarda, troca nem descarta o pedido com a maquininha cobrando, e a aprovação é ligada à venda na mesma transação (409 se já
  for de outra); a cobrança vai só à maquininha da filial do terminal (a antiga sem filial, numa rede, fica para conferência); o
  painel TEF não volta a "pendente"; sangria e suprimento no fuso da loja; o sinal do checkout antigo descontado na porta; o
  desempate do sync de dois caixas fechados também pelo esperado e pela diferença, e a trilha guarda os dois fechamentos
  inteiros (525). **#1517 PEDE `.exe`** (`sync-daemon.mjs`); o resto vai no `.zip`.
- **Auditoria do Financeiro, rodada 4 — contas, DRE e formas (29–30/11; #1509, #1511; sem migration; ERR-881 a ERR-883 e
  reincidências de ERR-864, 865 e 868).** Estornar uma baixa anterior à quitação com juros mantém a conta quitada se ela segue
  coberta, e saldo negativo de uma conta não abate as outras no resumo e no fluxo; religar a recorrência reabre a próxima
  cancelada pelo "Não repete"; reagendar move a cadeia de próximas livres; a DRE soma em centavos; o reenvio da mesma chave com
  outro conteúdo (conta ou forma) dá conflito com o gravado; a aba antiga sem versão e a lista velha não desfazem a forma.
  **Vai no `.zip`**.
- **Auditoria do Financeiro, rodada 4 — Pix, estornos, banco e OFX (29–30/11; #1510, #1514, #1520; migrations 524 e 526, só
  nuvem, aplicadas em 30/11; ERR-875 a ERR-880, ERR-890 a ERR-892).** A diferença de uma devolução menor gravada com o
  encerramento do estorno e o aviso reprocessado até sair (524); os 3 dias do estorno em processamento contam do protocolo (524);
  a vez do adicional por versão; o saldo do OFX pelo instante mais recente; Banco e repasses lido num estado só; a agência na
  identidade da conta; o período por resposta; a lacuna do extrato no fuso da loja; a retificação do banco (REPLACE/DELETE)
  aplicada uma vez, com histórico, e a linha trocada fora das somas (526). **Só nuvem** (sem `.zip` nem `.exe`).
- **Retirada ↔ entrega — R2, as telas (01/12; C9 do atendente; sem migration).** O KDS diz "AGORA É ENTREGA/RETIRADA" no aviso
  do pedido alterado; o painel mostra a troca e a observação no "O que mudou". **`.zip`** (o KDS, o painel e a fila do KDS do
  servidor da loja); sem `.exe`.
- **A observação para o entregador depois de pedir — R1c (01/12; C9 RE-7 do atendente; sem migration).** Com o pedido na loja,
  a observação entra no pedido pela mesma alteração e sai na via de quem leva; já saiu, vai como recado ao app do entregador.
  **`.zip`** (o `alterar` do servidor da loja recebe a observação na "pedida" — por isso também pede a 1.30.17); sem `.exe`.
- **Retirada ↔ entrega — R1b, o Pix só da taxa (01/12; C9 do atendente; sem migration).** A retirada paga no Pix do cardápio
  que vira entrega paga a taxa num Pix (o mesmo do item novo, com "O robô cobra no Pix" ligado); pago, a troca entra pela
  mesma alteração. **Só nuvem** (o Pix e a rotina são da nuvem; na loja com servidor a troca vai como "pedida", que a R1a já
  leva no `.zip`) — sem `.zip` próprio nem `.exe`.
- **Retirada ↔ entrega depois do pedido feito — R1a, o servidor (01/12; C9 do atendente; sem migration).** O atendente troca
  o pedido entre retirada e entrega pela mesma alteração da equipe (o tipo, o endereço, a taxa e o total), e os cartões
  abertos mudam de KDS (balcão ↔ delivery) na mesma gravação; a via de quem leva sai com "AGORA E ENTREGA/RETIRADA".
  **`.zip`** (o `alterar` e a cozinha do servidor da loja); sem `.exe` (nada no sincronismo nem no edge). **Esta release
  precisa sair como 1.30.17:** a nuvem só manda a troca de tipo ao servidor da loja a partir da 1.30.17
  (`VERSAO_QUE_TROCA_O_TIPO`) — a loja piloto, na 1.30.16, segue com a troca pela equipe até atualizar.
- **O cliente cancela pelo atendente — K2, as telas (30/11; sem migration).** O KDS diz só "Não preparar este pedido" no
  cancelado (e "Cancelado pelo cliente" quando foi ele) e mostra a pausa "Cliente quer cancelar" sem hora; o painel tem
  "Cancelar o pedido" e "Seguir com o pedido" com a mensagem ao cliente; o ajuste na tela. **`.zip`** (o KDS e o painel do
  servidor da loja); sem `.exe`.
- **O cliente cancela pelo atendente — K1, o servidor (30/11; migration 529, SÓ NUVEM — aplicada antes do merge, #1544).** Em análise
  ou em produção, o atendente cancela pelo cancelamento do sistema (o estorno do Pix pela rotina de sempre); pronto ou com o
  ajuste desligado, a cozinha segura (a trava da 517 com "Cancelar o pedido") e o caso vai urgente para a equipe; em rota, o
  "não vou receber" avisa o entregador e abre o caso; cancelado com ele na rua, "desconsidere e siga para a próxima" ou "volte
  à loja". **`.zip`** (no servidor da loja: a pausa acaba em qualquer cancelamento e o aviso do KDS leva a marca "pelo
  cliente"); sem `.exe` (nada no sincronismo nem no edge). As telas (o texto do KDS, a faixa, o painel, o ajuste) vêm na K2.
- **O aviso da portaria (30/11; migration 527, SÓ NUVEM — aplicar antes do merge).** O cliente de apartamento ou condomínio é
  avisado minutos antes do entregador chegar e responde se pode aguardar na portaria; a resposta vai ao app do entregador. Nasce
  desligado (Delivery › Entregadores). **Só nuvem** (as tabelas são `@cloud-only`; o servidor da loja não usa; sem `.exe`).
- **Atendente no Regem — a noite simulada da A2 (29/11; sem migration; ERR-874).** A referência do endereço dita sozinha não
  apaga mais a rua e o número; a entrega repetida da mesma mensagem não trava a conversa por 90 s. **Só nuvem** (as rotas do
  robô são `@CloudOnly`; sem `.zip` nem `.exe`).
- **Auditoria do Financeiro, rodada 3 — TEF, PDV, caixa e sync (29/11; #1500, #1501, #1502, #1503; migration 523, que vale
  nos DOIS lados — aplicada na nuvem em 29/11, a loja recebe no `.zip`; ERR-858 a ERR-863, LIC-717).** A chave da cobrança TEF
  nasce no PDV antes do 1º pedido (repetir não cria outra); o agente guarda o comprovante recusado e não cobra de novo; a
  reserva das cobranças por lote, confirmada antes da maquininha, e a não confirmada em 2 min volta à fila (523); loja e nuvem
  escolhem o mesmo vencedor entre dois fechamentos do caixa, e a contagem que perdeu fica na auditoria (523); o valor digitado
  não passa de um turno a outro; o suprimento repetido com outro valor é recusado com o gravado. **#1502 PEDE `.exe`**
  (`sync-daemon.mjs`); o resto vai no `.zip`. O agente TEF (`tef-worker.mjs`) roda à mão e não está no `.exe`.
- **Auditoria do Financeiro, rodada 3 — contas, DRE, formas e a tela do TEF (29/11; #1498, #1499, #1505; sem migration;
  ERR-864 a ERR-870, LIC-716).** Conta e baixa sem duplicar no clique repetido (baixa repetida com outro valor é recusada); a
  próxima da série pela conta anterior, no dia original (31/01 → 28/02 → 31/03), acompanhando o vencimento; "Não repete"
  cancela a próxima em aberto; a projeção com as séries antigas e teto de 366 dias; a DRE lida num instante só; contas em
  páginas de 100; formas de pagamento sem apagar a edição de outra tela; o "TEF ligado" não volta sozinho. **Vai no `.zip`**;
  até lá, o servidor da loja cria a próxima conta pela regra antiga.
- **Auditoria do Financeiro, rodada 3 — Pix, estornos e extrato (29/11; #1496, #1497, #1506; sem migration; ERR-850 a ERR-857,
  ERR-871 a ERR-873).** O sinal pago depois do cancelamento e o sinal da encomenda cancelada voltam por fila durável; estorno
  "em processamento" (Rede, Mercado Pago, Pix do adicional, guarda no PagBank) não vira "feito" — confere o desfecho a cada
  30 min e vira caso urgente em 3 dias; o "falhou" e o caso gravados juntos; a conciliação do Mister mostra "aguardando o
  banco"; o OFX com outra moeda, contas misturadas ou retificação do banco é recusado, dois meses no mesmo arquivo dão o
  período e o saldo certos, e o FITID repetido além da folga não esconde a linha nova. **Só nuvem** (sem `.zip` nem `.exe`).
- **Auditoria do Edge, rodada 2 — a descarga e o sync-daemon (29/11; #1470; sem migration; ERR-769 a ERR-774).** A
  reinstalação só libera apagar o banco depois de conferir que não sobrou nada depois do cursor, tabela por tabela (também a
  que espera a reconciliação); a falha ao gravar a recusa não deixa o cursor andar; o reenvio dos que esperavam o pai vai em
  blocos de até 4 MiB; cada exclusão num ponto de salvamento; as filas sem o teto de 5.000; o desvio de relógio medido de novo.
  **PEDE `.exe`** (`backend/edge/sync-daemon.mjs`).
- **Auditoria do Edge, rodada 2 — os scripts do servidor da loja (29/11; #1484, #1485; sem migration; ERR-817 a ERR-821).**
  A volta manual guarda os scripts antes e desfaz tudo no erro; a cópia do banco na atualização só vale com o `pg_dump` bem
  terminado e lido de volta, e o prazo encerra só o dela; o "Pronto" do instalador confere os quatro serviços de novo; a volta
  sem cópia não diz "guardada"; a política dos serviços (log de 10 MiB, reinício, dependências) é uma só
  (`servicos-do-windows.ps1`, novo) para instalador e atualização. #1485 (nuvem): os avisos de agendado e de atraso leem a
  config da própria loja → rede → padrão. **PEDE `.exe`**; a parte nova do `atualizar.ps1` só vale na atualização SEGUINTE.
- **Auditoria do Edge, rodada 2 — telas do servidor e a estação (29/11; #1489, #1490; sem migration; ERR-833 a ERR-837).**
  "Instalar agora" e "Reverter" acompanham só o progresso gravado depois do pedido (o resultado da instalação anterior não
  encerra a nova); disco sem medição fica "Medição indisponível", sem aviso de espaço; a leitura que falha não vira "nenhum
  servidor instalado"; "Testar agora" recebe a medição em curso; a dispensa do aviso de queda vale só para aquela queda; na
  troca de IP da estação, só o `regem.local` sai da linha antiga do hosts; o resumo das falhas do proxy por relógio monotônico.
  **#1489 PEDE `.exe`** (`backend/edge/achar-servidor.mjs`, `log-com-limite.mjs`, `sync-daemon.mjs`); #1490 vai no `.zip`.
- **Auditoria do Estoque, rodada 2 — custo, compras e notas (29/11; #1471, #1472; sem migration; ERR-780 a ERR-785).** O
  custo médio passa a ser calculado só pela nuvem, a partir dos movimentos (a loja aceita o que desce — `custo-da-nuvem.mjs`,
  novo); o custo acompanha a mudança do número de lojas ativas; bonificação de R$ 0 conta como custo conhecido; o recebimento
  de compra grava em lote; a perda esconde o custo de quem não vê valores; a nota sem nada recebido diz que nada chegou.
  **#1471 PEDE `.exe`** (sync-daemon) e vai no `.zip`; #1472 vai no `.zip`.
- **Auditoria do Estoque, rodada 2 — combo, pausa e fichas (29/11; #1483; sem migration; ERR-812 a ERR-816).** Edições
  simultâneas do combo e da ficha não se misturam; a baixa que falha na conclusão do canal é refeita uma vez; o checkout
  confere o saldo de agora; o recálculo da pausa serializado por empresa, e a pausa e o alerta gravados juntos. **Vai no
  `.zip`**.
- **Auditoria do Estoque, rodada 2 — lotes, etiquetas, contagem e planilha (29/11; #1491, #1492, #1493; sem migration;
  ERR-838 a ERR-849).** Etiqueta só de lote com saldo, gerada como conjunto e "impressa" só com via na fila; a perda repetida
  não baixa outro lote; contagem antiga ou com venda no meio pede recontagem em vez de ajustar; a prévia da planilha mostra as
  colunas que entram, lê CSV com título e não trava pela linha ignorada; a tela de Inteligência só aplica a leitura mais nova;
  o fornecedor não nasce em dobro. **Vai no `.zip`**.
- **Auditoria da Impressão, rodada 2 — a fila e o conteúdo no servidor (29/11; #1473, #1474; sem migration; ERR-775 a
  ERR-779).** A etiqueta pela própria filial → rede → empresa; o pedido aceito fora só marcado com caixa E produção na fila; as
  vias da alteração tudo ou nada; o erro atrasado não reabre o impresso; a limpeza conta da liberação; "Descartar todos" só os
  ids vistos; itens de mesmo nome sem trocar adicional; a via refeita com o adicional do canal e ENCOMENDA; o comando da nuvem
  com data e a espera no `sync_state`. **#1473 vai no `.zip` e PEDE `.exe`** (`RegemEstacao.cs`); **#1474 PEDE `.exe`**.
- **Auditoria da Impressão, rodada 2 — o PC da loja e o papel (29/11; #1478, #1479; sem migration; ERR-795 a ERR-801).**
  O PC anota as vias que já saíram e não reimprime; memória das vias por 48 h; USB com prazo de 60 s; impressora muda depois do
  cupom = entrega incerta, que a via seguinte não apaga; "Reimprimir o último" pela configuração atual; QR de contingência que
  cabe no 58 mm; endereço longo inteiro; a prévia é a do papel. **#1478 PEDE `.exe`** e a cópia à mão do agente das lojas em
  modo nuvem MUDOU (`print-agent.mjs` + `escpos.mjs` + `raw-print.ps1`, juntos); #1479 vai no `.zip`.
- **Auditoria do KDS, rodadas 1 e 2 (29/11; #1476, #1477, #1480–#1482, #1486–#1488; migration 521, que vale nos DOIS lados —
  aplicada na nuvem em 29/11, a loja recebe no `.zip`; ERR-787 a ERR-794, ERR-802 a ERR-811, ERR-822 a ERR-832).** Fila,
  avanço e despacho (o despacho confere o pedido inteiro, o Visto só do que a tela viu, a trava do cliente na gravação do
  Pronto, desligar uma estação leva os cartões adiante); o cartão de pedido que já saiu fecha em qualquer ordem e o GoGeM é
  totem (521); alertas por estação, sem repetir no reinício, no fuso de cada loja; sync que não volta o cartão à Chapa nem
  perde o Visto/Ciente (`mescla-do-kds.mjs`, novo); rota pela filial do cartão; a tela com a série da senha, Ciente/Visto só
  confirmados e a hora do servidor; a TV sem o corte na 60ª senha, sem pedir código na queda, no fuso da loja. **Vai no
  `.zip`**; **#1481 PEDE `.exe`** (sync-daemon). ⚠️ Avisar o Farol (V63): `docs/integracao-farol.md` mudou (o cartão que nasce
  depois de o pedido sair vem `entregue`; alerta não guardado não aparece).
- **Auditoria do Financeiro, rodada 2 — caixa e contas (29/11; #1447; sem migration; ERR-711 a ERR-718).** Suprimento,
  sangria, baixa e estorno reenviados entram uma vez só (a chave que a tela gera ao abrir o diálogo é o id do lançamento); o
  diálogo do caixa fica preso ao turno em que abriu; a conta com baixa parcial não muda de tipo, não desce abaixo do pago e só
  se exclui depois do estorno; o "Pagar" abre o diálogo com o valor e a forma da baixa; a contagem pede também as formas que
  entraram no turno; as pendências do delivery são conferidas dentro da trava do fechamento; a ocorrência de diferença de caixa
  passa a gravar (nunca gravava — ERR-711); a projeção soma as recorrências e lê saldo e contas no mesmo instante; o próximo
  vencimento sai igual em qualquer fuso (fim do mês = último dia). **Vai no `.zip`** (caixa e contas rodam no servidor da
  loja). Não pede `.exe`.
- **Auditoria do Financeiro, rodada 2 — o total da venda, o totem e o TEF (29/11; #1446, #1450; sem migration; ERR-723,
  ERR-724, ERR-729 a ERR-731).** Uma regra só do total em centavos (`common/total-da-venda.ts` e a cópia da tela) no balcão,
  troco, comanda, acerto do garçom, mesa, PDV e totem (R$ 10,95 + 10% = R$ 12,05 em todo lugar); o totem só registra a venda
  com o cobrado igual ao total; TEF: a venda em espera leva as cobranças e não cobra de novo, a troca de forma depois da
  aprovação trava até receber igual ou estornar, sem a configuração lida não recebe em cartão/Pix, o cancelamento automático
  só do que a maquininha não pegou, o agente guarda o resultado antes de entregar e não manda a mesma cobrança duas vezes, o
  painel não troca o provedor. **Vai no `.zip`**. Não pede `.exe`; o `backend/scripts/tef-worker.mjs` (roda à mão) precisa
  da cópia nova.
- **Auditoria do Financeiro, rodada 2 — Pix e sinal, DRE, extrato, sync e a taxa do iFood (29/11; #1451, #1452, #1453,
  #1458, #1461; migration 520 só nuvem, APLICADA em 29/11; ERR-736 a ERR-741, ERR-749).** O sinal de 100% quita na aprovação
  e o pré-pago fica fora da gaveta; o aviso repetido do Pix não marca o pedido inteiro como pago e o "Já paguei" responde o
  gravado; a fila do estorno não perde o cancelamento tardio e o resultado só grava quem tem a vez; a gorjeta de canal sai da
  receita da DRE; o extrato só em real e o FITID repetido casa pelo conteúdo; a taxa de serviço do iFood (receita dele) sai
  do faturamento, também nos pedidos antigos, pela consulta; a conta do banco pela identidade (a 520). **#1451 vai no `.zip`**
  (o recebimento roda na loja). **#1453 PEDE `.exe`** (`backend/edge/sync-daemon.mjs`: o caixa fechado sem internet não volta
  a aberto pelo sync). #1452, #1458 e #1461 são da nuvem (valem com o deploy).
- **Auditoria do Financeiro, rodada 2 — telas, via do delivery e a comanda alterada (29/11; #1462, #1463, #1464; sem
  migration; ERR-755 a ERR-760).** A taxa extra da forma digitada com vírgula não vira zero; Financeiro e Turnos só aplicam a
  leitura mais nova (também no CSV); a hora de Turnos e do TEF no fuso da loja; Formas de pagamento separa erro de vazio e não
  semeia em dobro; a via do delivery mostra a taxa de serviço, o desconto da loja e o que o canal pagou até fechar no total; a
  comanda de delivery alterada ajusta o caixa só pela diferença (sinal + resto viravam 100 + 100). **Vai no `.zip`** (a via
  sai no servidor da loja). Não pede `.exe`.
- **Auditoria de Integrações, rodada 1 — a entrada dos canais e o aceite (29/11; #1445, #1448; sem migration; ERR-719 a
  ERR-722, ERR-725 a ERR-728).** O Cardápio Web com adicionais entra pelo total da linha; Open Delivery: pago só com saldo
  zero, a taxa de entrega de `otherFees` e o horário do agendado; o iFood só recebe a confirmação de "pronto"/"cancelado"
  depois da venda ou do estorno feitos (o pedido fica em destaque na Chegada e repete); o código do produto vence o da
  variação e o cadastro recusa código de variação repetido; os totens a pagar não travam a fila do aceite. **Vai no `.zip`**
  (o aceite e a fila rodam no servidor da loja). Não pede `.exe`.
- **Auditoria de Integrações, rodada 1 — os eventos do iFood e da 99 (29/11; #1454, #1455; sem migration; ERR-743 a
  ERR-748).** Item tirado pelo iFood e pedido de mudança de endereço viram caso na central; a confirmação de leitura e o
  polling conferidos; avaliações até o fim da janela e a cada 30 min por loja mesmo com deploy; a 99: o fim que chega antes do
  pedido, o entregador fora de ordem e o parcial com o detalhe incompleto. Nuvem (pollers e avisos); vai no `.zip` só como
  parte do backend. Não pede `.exe`.
- **Auditoria de Integrações, rodada 1 — catálogo, pausas e conferência (29/11; #1459, #1460; sem migration; ERR-750 a
  ERR-754).** A publicação completa da 99 só com o marcado e disponível, o código PDV como identidade, a pausa só confirmada;
  "Sem preço no app" na conferência; Orzuni e GoGeM só "aplicado" com a confirmação; a pausa até o fim do dia; a venda de canal
  e a comanda alterada pela regra única do total. **Vai no `.zip`**. Não pede `.exe`.
- **Auditoria de Integrações, rodada 1 — Open Delivery, Cardápio Web, Anota Aí, porta DMS e telas (29/11; #1465, #1466,
  #1467; sem migration; ERR-761 a ERR-767).** O reconhecimento do Open Delivery no endereço certo; o Cardápio Web com as ações
  de preparo, despacho e entrega separadas e o cursor que não anda na falha; o Anota Aí tenta de novo o aceite que falhou e não
  anda o status sem a venda; a porta com microssegundos e data que não existe = 400; o Farol lê cabeçalho e itens no mesmo
  instante; as telas de integrações com a permissão exata, o religar pela via usada, "Ativos" × "Suspensos" e o selo do DMS
  Graph. **#1465 vai no `.zip`** (despacho e conclusão rodam na loja); #1466 e #1467 são da nuvem. Não pede `.exe`.
- **O atendente virtual dentro do Regem — fases A3 e A5 parte 1 (29/11; mig 522 `atendente_resposta`, só nuvem).** Só da
  nuvem. **Pede `.exe`** só porque o `backend/edge/sync-daemon.mjs` passa a conhecer a tabela nova (`atendente_resposta` em
  `SO_NUVEM`); a loja não tem a tabela e o sync atual já a ignora.
- **O atendente virtual dentro do Regem — fase A1, o motor desligado (29/11; mig 519 `atendente_turno`, só nuvem;
  `docs/plano-atendente-no-regem.md`).** Só da nuvem (o motor e a tabela não existem no servidor da loja). **Pede `.exe`**
  só porque o `backend/edge/sync-daemon.mjs` passa a conhecer a tabela nova (`atendente_turno` em `SO_NUVEM`); o `.zip` leva
  o mesmo arquivo. Nada muda na loja até lá: a tabela é só da nuvem e o sync atual já a ignora (não existe no banco da loja).
- **Auditoria da Impressão, rodada 1 — o total zerado pelo desconto do canal (28/11; sem migration; ERR-692).** A via do
  delivery e o comprovante do cancelamento imprimem R$ 0,00 quando o canal banca o desconto inteiro (antes, o subtotal ao lado
  de "PAGO - NADA A COBRAR"). **Vai no `.zip`** — a 1ª via do pedido de canal sai no servidor da loja. Não pede `.exe`.
- **Auditoria da Impressão, rodada 1 — o conteúdo das vias e as alterações (28/11; sem migration; ERR-697 a ERR-702;
  IMP-R1-11, 13, 14, 16, 20, 30).** A reimpressão e o teste de impressora olham o servidor da loja do trabalho (o de outra filial
  não barra mais); a via do caixa do pedido de canal traz o adicional sem código PDV que a comanda do entregador já mostrava; a
  linha de duas colunas que não cabe quebra o nome e mantém o valor (o preço da alteração não some no 58 mm); a etiqueta trocada
  ao abrir o pote só troca com a nova via na fila (sem impressora, a tela avisa); o direcionamento em lote conta só os produtos
  vivos e a tela diz "salvo em N de M"; o pedido alterado não manda a via nova à impressora que falhou a original. **Pede
  `.exe`** (`backend/edge/escpos.mjs`, que o servidor, a estação e o agente usam para montar o cupom) e vai no `.zip` (a API da
  loja: reimpressão, via do caixa, etiqueta, alteração, direcionamento). A estação e o agente instalados seguem cortando o valor
  até o pacote novo.
- **Auditoria de Impressão, rodada 1 — a limpeza diária guarda o retido da estação (28/11; sem migration; ERR-709; IMP-R1-22).**
  O cupom retido (fila antiga da estação) que espera a decisão de quem está no PC não é mais apagado com 2 dias; fica até a
  decisão, com teto de 30 dias. **Vai no `.zip`** — a limpeza roda também no servidor da loja (a fila é de cada banco); a nuvem
  vale com o deploy. Não pede `.exe`.
- **Auditoria do Financeiro, rodada 1 (28/11; #1425, #1428 a #1431; sem migration; ERR-665 a 667, 672 a 674, 676 a 680).**
  Contas a pagar com baixa parcial pelo saldo, estorno com a forma, valor digitado lido certo e projeção no dia da loja;
  suprimento e sangria só no turno da tela; a contagem do fechamento com as formas ativas do cadastro (vale-refeição etc.);
  Turnos pela diferença de todas as formas; a encomenda com sinal cobra o resto na porta; o prazo do Pix não cancela o pedido
  pago no meio; todas as lacunas do extrato com venda; a auditoria que falha vai ao log; o TEF do balcão com a forma escolhida,
  sem cobrar de novo e com o vínculo conferido. **Vai no `.zip`** — o servidor da loja roda o caixa, o PDV e as contas e serve
  as telas; até lá, o fechamento no servidor da loja segue com as três formas de sempre. O prazo do Pix, o checkout do cardápio
  e o Banco e repasses são da nuvem (valem com o deploy). Não pede `.exe`.
- **Auditoria dos serviços do edge, rodada 1 (28/11; sem migration; ERR-682, ERR-683, ERR-685 a ERR-690).** (1) A reinstalação
  limpa não apaga o banco com linha fora da nuvem: o `sync-daemon --descarregar` sai 2 com linha que espera o pai, que esgotou o
  reenvio (agora marcada, não some) ou que a nuvem recusou num processo anterior (a recusa fica na `sync_fila`); tenta de novo
  as recusadas antes de decidir; a batida manda `saude.filaPresa` e `saude.discoUnidade` (o disco medido é o da instalação). (2)
  `reverter.ps1 -ComBanco` com o `pg_restore` falhando termina em erro (não "restaurada"); a troca de versão registra a volta dos
  scripts do edge ANTES de copiar. (3) Os serviços com o script relativo à raiz (pasta com espaço) e o "Pronto" só com os 4
  rodando. (4) Backup diário com o `pg_dump` embutido primeiro. (5) O proxy do app registra a causa do 502. (6) O `.env.local` em
  UTF-8 sem BOM (caminho com acento). **Pede `.exe`** (o instalador, o `sync-daemon.mjs` do `-Limpar`, o `instalar-servicos.ps1`
  e o `proteger-env.ps1` só valem numa instalação nova) e vai no `.zip` (daemon, `edge-web.mjs` + `log-com-limite.mjs`,
  `disco-da-instalacao.mjs`, `backup.ps1`, `reverter.ps1`). O `atualizar.ps1` novo só vale na atualização SEGUINTE à que o
  entrega (V52). Os serviços JÁ instalados seguem com o caminho absoluto (funciona fora de pasta com espaço) até o `.exe`.
- **Auditoria de Impressão, rodada 1 — a fila e o PC da loja: reserva, confirmação, retomada e entrega incerta (28/11; sem
  migration; ERR-693 a ERR-695; IMP-R1-03, 04, 07, 09, 24).** Impresso e erro só gravam com a reserva do worker; o "impresso" que
  não grava fica em `logs\impressao-saiu-sem-registro.json` e não sai de novo; a falha depois de uma das vias volta com a marca
  de reimpressão (servidor, estação e agente — a API aceita `parcial` no `POST /impressao/:id/erro`); a conexão que cai depois
  de a impressora receber vira "confira a via"; o cupom certo tira o "sem resposta". **Pede `.exe`** (`impressao-daemon.mjs`,
  `impressao-fila.mjs`, `impressora-estado.mjs`, `impressos-sem-registro.mjs`, `estacao-impressao.mjs`, `print-agent.mjs`
  são de `backend/edge/`) e vai no `.zip` (a API da loja com o `parcial`). A estação e o agente instalados mandam o `parcial`
  só com o pacote novo; até lá a API trata o erro como antes.
- **Auditoria da Impressão, rodada 1 — as telas de impressoras (28/11; sem migration; ERR-703; IMP-R1-10, 25, 27, 28).** O
  "Novo PC com impressora" grava a regra de onde sai na loja escolhida (antes, com o seletor em "todas as lojas", ia para a rede
  e a loja com regra própria seguia na antiga); a leitura do estado das impressoras que falha mostra "estado não lido" com a hora
  da última leitura (não mais o verde "ativo"); repetir o passo depois de o código falhar não cria outra estação com o mesmo
  nome; a página de teste recusada pela fila aparece como falha, com "Enviar a página de teste de novo". **Vai no `.zip`** — o
  servidor da loja serve as telas. Não pede `.exe`.
- **Auditoria de Impressão, rodada 1 — o comando "imprimir" da nuvem e os instaladores (28/11; sem migration; ERR-704, ERR-705;
  IMP-R1-05, 06, 19).** O trabalho do comando nasce com o id do comando + impressora (duas ordens de texto igual são duas; o mesmo
  comando repetido não duplica); sem a impressora no banco da loja o comando espera sem confirmar até 20 min e depois vira erro
  com o motivo, e a impressora que espera vai à nuvem (`impressorasEsperando` na batida, `?esperando=` em `GET /edge/comandos`)
  para os comandos dela não tomarem a vez dos outros; os instaladores do agente e da estação conferem o serviço depois da
  partida (o `instalar-tudo.ps1` avisa o dono com `SERVICO-PARADO`). A parte da nuvem (o filtro na entrega dos comandos) vale
  com o deploy. **Pede `.exe`** (`sync-daemon.mjs`, `comando-imprimir.mjs`, `impressao-fila.mjs` e os três instaladores são de
  `backend/edge/`; o instalador só vale numa instalação nova) e vai no `.zip` (o daemon). Até lá, o servidor instalado segue
  confirmando "ok" o comando sem a impressora, como antes.
- **Auditoria do Estoque, rodada 1 — combo dentro de combo, ficha até 3 níveis, prévia da planilha e perda no lote (28/11;
  sem migration; ERR-668 a ERR-671).** A venda e o "esgotado" do combo seguem os produtos do combo de dentro; a ficha recusa
  cadeia de sub-receitas acima de 3 níveis; a prévia da importação marca "repetido" também pelo nome comercial; a perda aberta
  na aba Validades sai do lote da linha. **Vai no `.zip`** (o servidor da loja baixa o estoque da venda e serve as telas); não
  pede `.exe`.
- **Auditoria de Impressão, rodada 1 — o pedido que chegou já aceito (28/11; sem migration; ERR-696; IMP-R1-02 e 21).** A DANFE
  que entrou antes não impede mais a via do caixa e a produção; o pedido cuja impressão falhou sai da frente por 2 min e o
  seguinte é tentado. **Vai no `.zip`** (o processador roda na API do servidor da loja); não pede `.exe`.
- **Auditoria de Impressão, rodada 1 — o PC da loja: spooler, etiqueta pelo ícone, nomes com acento e a vez da fila (28/11;
  sem migration; ERR-706 a ERR-708; IMP-R1-08, 17, 18, 23).** O `raw-print.ps1` escreve até o último byte, aborta no spooler o
  trabalho que falha e devolve 3 ("confira a via", sem repetir) quando o fim do documento não é confirmado; o "reimprimir o
  último" da estação manda a etiqueta como etiqueta; os nomes das impressoras do Windows chegam com acento; o teste e a
  reimpressão do ícone esperam a vez da fila. **Pede `.exe`** (`raw-print.ps1`, `escpos.mjs`, `impressao-fila.mjs`,
  `impressao-daemon.mjs`, `estacao-impressao.mjs`, `print-agent.mjs` são de `backend/edge/`) e vai no `.zip`. O **agente**
  das lojas em modo nuvem é copiado à mão: levar juntos `print-agent.mjs`, `escpos.mjs` e `raw-print.ps1` (um sem o outro
  quebra o import).
- **Auditoria do Estoque, rodada 1 — a pausa por estoque acompanha a reposição (28/11; sem migration; ERR-675).** Compra
  recebida, contagem, perda, movimento manual, planilha e produção passam a avisar o recálculo da pausa; o recálculo lê o saldo
  sem o cache de 30 s e loga a falha com nova tentativa. **Vai no `.zip`** — na loja com servidor é ELE quem calcula a pausa
  da loja dele; até o `.zip`, a reposição por esses caminhos só despausa no próximo movimento da venda. Não pede `.exe`.
- **A trava do pedido enquanto o cliente altera — T1, o servidor (28/11; mig 517 `pedido_trava`, que SINCRONIZA nos dois
  sentidos — aplicar na nuvem antes do merge).** Pede `.zip` (o servidor da loja recusa o "Pronto", o "Despachar" e o "Pronto"
  do KDS com a trava que desce, e o "Liberar o pedido" daqui sobe) **e `.exe`** (o `sync-daemon.mjs` ganhou a tabela no
  `PUSH_TABLES` e a regra "encerrada não volta a ativa" no recebimento). **A versão do `.zip` tem de ser a 1.30.17**
  (`VERSAO_MINIMA_DA_TRAVA`): com o servidor da loja abaixo dela, o robô NÃO trava nem promete segurar (a conferência sai como
  antes); a loja sem servidor já trava pela nuvem com o deploy.
- **A trava do pedido — T2, as telas (28/11; sem migration).** A faixa "Cliente alterando" e o "Aguarde o cliente" no KDS e
  no despacho, o rodapé "Pausado", o ⏸ e o "Liberar o pedido" no painel do Delivery. Vai no mesmo `.zip` 1.30.17 da T1 (o
  servidor da loja serve o app). Não pede `.exe` além do da T1.
- _("8 horas" do agendado pelo horário de atendimento da loja e as instruções .f42 do atendente (28/11; sem migration; ERR-664):
  o atendente roda na NUVEM — vale com o deploy. Vai no próximo `.zip` só para o código da loja ficar igual; não pede `.exe`.)_
- **O pedido agendado na Retirada e na agenda (29/11; sem migration; ERR-732 a ERR-735).** PDV › Retirada / Encomendas mostra
  "🗓 Agendado" e "Agendado · começa HH:MM" (no fim da coluna, sem "Avisar pronto") até o começo do preparo, "Aguardando o Pix"
  no lugar do "Aceitar", e o detalhe volta a ter "Mudar o horário"; a agenda das Encomendas mostra o nome do cliente. **Vai no
  `.zip`**: o servidor da loja serve essas telas e a lista da Retirada. O horário antes do tipo, a hora por extenso, os botões
  que não se repetem e as instruções .f44 são do atendente, na NUVEM — valem com o deploy. Não pede `.exe`.
- **Custo manual, pausa por estoque e custo do combo (27/11; #1393 e #1394; mig 514 — JÁ aplicada na nuvem, só nuvem; ERR-635,
  ERR-636, V122).** Desligar "Controla estoque" tira a pausa por estoque na hora, em todas as lojas; o "Override manual" vazio
  limpa o custo; as importações (Anota Aí, Cardápio Web) não gravam mais 0 no custo; o custo do combo é a soma dos produtos do
  combo (lista, Curva ABC, Mister). **Vai no `.zip`**: o servidor da loja também salva o produto e calcula o custo — até lá,
  desligar o controle pelo servidor da loja ainda espera a próxima baixa ("Reativar estoque" resolve na hora). Não pede `.exe`.
- _(Códigos PDV dos adicionais pelo Anota Aí, mig 513 (#1389, 27/11): só dados da nuvem, já aplicada; o servidor da loja recebe
  os códigos pela sincronização do cadastro. Não pede `.zip` nem `.exe`.)_
- **Dias especiais do horário da loja — H1a, o servidor (27/11; mig 512 `horario_especial`, que SINCRONIZA nos dois
  sentidos).** Pede `.zip` (a regra do horário de uma data vale no servidor da loja: o aberto agora e o agendado) **e
  `.exe`** (o `sync-daemon.mjs` ganhou a tabela no `PUSH_TABLES`). Até o `.zip`, o servidor da loja segue pelo horário da
  semana — a tabela que ele ainda não tem dá "nenhum dia especial" (42P01 = nenhum). A tela (H1b) vem em outro PR.
- **Dias especiais sem o índice único do dia (27/11; mig 515 — só `drop index if exists` — e a 512 corrigida; ERR-640).**
  Vai no mesmo `.zip` da H1a: a loja recebe a 512 já sem o índice (a reaplicação a cada atualização não o recria) e a 515
  não faz nada lá. Não pede `.exe`.
- **Dias especiais — H1b, a tela e o cardápio (27/11; sem migration).** Delivery › Configurações › Horários com a lista e a
  gaveta, as faixas do cardápio e o dia fechado no "Para quando?". Vai no mesmo `.zip` da H1a (o app que o servidor da loja
  serve); não pede `.exe` além do da H1a.
- **Dias especiais — H2a, os feriados sem resposta (27/11; sem migration).** A rota nova e a faixa do topo valem também no
  servidor da loja (lei e Escala; o feriado da cidade só pela internet). Vai no mesmo `.zip` da H1a; não pede `.exe` além
  do da H1a.
- **Dias especiais — H3, o iFood e a 99 pausados sozinhos (27/11; sem migration).** A rotina é só da nuvem (e nasce
  desligada: `DIAS_ESPECIAIS_PAUSA_AUTOMATICA=1`); a lista dos dias especiais ganha os campos novos também no servidor da
  loja (lá a chave não aparece). Vai no mesmo `.zip` da H1a. Não pede `.exe`.
- **Dias especiais — H2b, o feriado pelo Mister (27/11; sem migration).** O Mister e o aviso são só da nuvem; o PATCH que
  mantém o que não veio (V16) vale também no servidor da loja e vai no mesmo `.zip` da H1a. Não pede `.exe`.
- **Reembolso da 99 respondido pelo app da 99 não fica mais preso no Atendimento (27/11; SEM migration; ERR-638, V123).** A
  rotina (janela das 24 h da 99, nova tentativa a cada 10 min) é só da nuvem e vale com o deploy — o caso preso de 22/11 fecha
  sozinho. O botão "Já respondi pelo app da 99" chega à loja com o `.zip` (o app que o servidor da loja serve, e o servidor
  passa o `peloApp` à nuvem). Não pede `.exe`.
- **Atendente: pôr item no pedido pago, Pix confirmado sem comprovante e o estorno no aviso de cancelado (26/11; SEM migration;
  ERR-626, ERR-627).** A versão do servidor e a conferência de minuto do Pix são só da nuvem. O texto do aviso de cancelado vai no
  próximo `.zip` por ser código comum (o servidor da loja que monta o aviso ganha a frase do estorno). Não pede `.exe`.
- _(Atendente — "cadê meu pedido?" com a previsão e o tempo de espera de agora, .f37 (26/11): SEM migration e só da nuvem — as
  rotas do robô e o `consultar_loja` não rodam no servidor da loja. Não pede `.zip` nem `.exe`.)_
- _(Atendente — a taxa pelo endereço e as promoções, .f38 (27/11): SEM migration e só da nuvem — as rotas do robô não rodam no
  servidor da loja. Não pede `.zip` nem `.exe`. O fluxo 2.6 do n8n traz as ferramentas; até lá, o 2.5 segue igual.)_
- _(Atendente — a situação da loja agora nas instruções e a memória por pedido, .f39 (27/11; ERR-629): SEM migration. As
  instruções e o `ver_pedido` são só da nuvem. O `fechaAs` novo do menu vai no próximo `.zip` por ser código comum, sem
  efeito na venda da loja. Não pede `.exe`.)_
- _(Atendente — carisma e jogo de cintura, .f41 (27/11): SEM migration e só da nuvem — as instruções do robô não rodam no
  servidor da loja. Não pede `.zip` nem `.exe`.)_
- _(Atendente — a voz pelo DMS Graph, `publico/bot/voz` (27/11): SEM migration e só da nuvem (`@CloudOnly`; o Graph só fala
  pela nuvem). Não pede `.zip` nem `.exe`. Vale com o Graph 0.13.0 implantado e o fluxo 2.7 do n8n importado.)_
- **Via do pedido alterado: "Descarte TODAS as vias anteriores" em letra dobrada (28/11; SEM migration; ERR-654).** A via é
  montada também pelo servidor da loja (a cozinha e o caixa imprimem por ele): vai no próximo `.zip`. O Pix do item
  adicionado com 10 min (ERR-653) é só da nuvem. Não pede `.exe`.
- _(Atendente — a 99 "fora do horário" dela não fecha mais a loja (27/11; ERR-631): SEM migration e só da nuvem — o veredito
  é do robô. Não pede `.zip` nem `.exe`.)_
- **Estoque: a unidade "fatia" e o "Duplicar" em Estoque › Produtos (27/11; SEM migration).** Vai no próximo `.zip`: a
  lista de unidades é conferida também no servidor da loja — até lá, o produto com "fatia" criado na nuvem desce pelo sync
  normalmente, mas editá-lo na tela do servidor da loja recusa a unidade. Não pede `.exe`.
- **Atendente: a voz que fecha as frases (.f36) e o nome do entregador só com a permissão dele (26/11; SEM migration; ERR-623).**
  O robô é só da nuvem. A lista de pedidos do cardápio público (`pedidosPorTelefone`) vai no próximo `.zip` por ser código
  comum: no servidor da loja a tabela da permissão não existe (só da nuvem) e o nome do entregador da loja deixa de aparecer —
  o lado seguro. Não pede `.exe`.
- _(Atendente — o Pix pela conversa, instruções .f35 (26/11): SEM migration e só da nuvem — a conversa do robô, o registro e a
  cobrança do Pix rodam na nuvem. Não pede `.zip` nem `.exe`.)_
- _(Atendente — menos espera e o "digitando…" renovado (26/11): SEM migration e só da nuvem — a entrada do WhatsApp e a resposta
  do robô não passam pelo servidor da loja. Não pede `.zip` nem `.exe`.)_
- **Mister C4a — fazer uma tarefa pelo mapa (26/11; SEM migration; o efeito é só na nuvem).** O bilhete do Mister
  (`auth/bilhete-do-mister.ts`) passa a guardar o método e o resumo do corpo, e o `JwtAuthGuard` confere os dois na escrita. Vai
  no próximo `.zip` só por ser código comum: no servidor da loja nenhum bilhete é emitido, o cabeçalho dá 401 e o resto não
  muda. Não pede `.exe`.
- _(Mister C4 Onda 1 — a rotina da loja pelo mapa (27/11): SEM migration. As marcas revisadas e as 35 tarefas novas são só da
  nuvem. O bilhete aceita o método DELETE: vai no próximo `.zip` por ser código comum, sem efeito no servidor da loja (lá
  nenhum bilhete é emitido). Não pede `.exe`.)_
- _(Mister C4 Onda 2 — delivery e cardápio pelo mapa (27/11): SEM migration e só da nuvem — o mapa e as tarefas do Mister. Não
  pede `.zip` nem `.exe`.)_
- _(Mister C4 Onda 3 — cozinha e ponto pelo mapa (27/11): SEM migration e só da nuvem. Não pede `.zip` nem `.exe`.)_
- _(Mister C4 Onda 4 — dinheiro e fiscal pelo mapa, tudo com PIN (27/11): SEM migration e só da nuvem. Não pede `.zip` nem
  `.exe`.)_
- _(ERR-637 — o Mister procura no mapa as tarefas para fazer (as instruções e as descrições das ferramentas) (27/11): SEM
  migration e só da nuvem. Não pede `.zip` nem `.exe`.)_
- _(ERR-639 — a avaliação do Mister responde à tarefa de PIN como a conversa (27/11): SEM migration e só da nuvem. Não pede
  `.zip` nem `.exe`.)_
- _(ERR-641 a ERR-644 — rodada 7 de segurança, bloco A, parte 1: o documento e a lista esperam o PIN, a sessão com PIN e o
  link presos à ligação do celular, a régua de acesso na execução e no link, a rotina dos 60 dias (27/11): SEM migration e só
  da nuvem. Não pede `.zip` nem `.exe`.)_
- _(ERR-645 e ERR-646 — rodada 7 de segurança, bloco B: comandas, comanda e mesa por id, janelas de pico e os ajustes de cores e
  senha do KDS ficam na loja de quem pede (27/11): SEM migration. As rotas rodam também no servidor da loja: entra no PRÓXIMO
  `.zip` (não pede `.exe`).)_
- _(ERR-650 — rodada 7 de segurança, bloco C: o mapa e as tarefas do Mister (o PIN no recebimento e no Pix prioritário, a loja
  e o alcance no "Vou fazer", a marca de agora na execução, as leituras de pessoa e de dinheiro) e três regras que valem também
  pela tela — a tarefa do dia de outra loja ou já concluída não se exclui, o checklist vigente não muda de item, o fechamento do
  ponto enviado ao contador não é recalculado (28/11): SEM migration. A tarefa do dia e o checklist rodam também no servidor da
  loja: entra no PRÓXIMO `.zip` (não pede `.exe`).)_
- _(ERR-651 — rodada 7, MIS-A-06: gerar o código de ligar o WhatsApp ao Mister pede a senha (5 erradas travam 15 min) e o
  celular antigo é avisado na troca (28/11; mig 516, só na nuvem): o Mister e a tabela são só da nuvem. Não pede `.zip` nem
  `.exe`.)_
- _(ERR-655 — rodada 7, bloco D: propostas, botões e página do PIN do Mister (o áudio do PIN fora da IA, a proposta nova a cada
  pedido diferente, o teto de PIN por pessoa, a execução parada, o link vencido sem o pedido, a loja e os valores de agora)
  (28/11): SEM migration e só da nuvem. Não pede `.zip` nem `.exe`.)_
- _(ERR-656 — rodada 7, bloco E: o que a IA do Mister recebe e o que sai (a memória e o gráfico pelo acesso de agora, exemplos só
  da própria pessoa, só o presidente anota na memória da empresa, relatório automático só consulta, a regra não liga na mesma
  vez da IA) (28/11): SEM migration e só da nuvem. Não pede `.zip` nem `.exe`.)_
- _(ERR-658 — rodada 7, bloco F: documentos, fotos e arquivos (o leitor de planilha com teto antes de crescer, o mesmo boleto não
  vira duas contas — mig 518, só na nuvem —, o Pix só do beneficiário, lançar sozinho só pelo CNPJ, a loja e os valores de agora na
  tela e no link, o código do link fora do log) (28/11): o Mister é só da nuvem, mas o leitor de planilha (importar clientes e
  produtos), o `urlParaLog` e o interceptador de telemetria da loja rodam no servidor da loja: entra no PRÓXIMO `.zip` (não pede
  `.exe`).)_
- _(ERR-659 — rodada 7, bloco G: o console da distribuição do Mister (a chave do console separada da das lojas, publicar com a
  candidata da tela, a auditoria na transação, conectar o número conferindo a conta e a assinatura, o QR desconectado não volta)
  (28/11): SEM migration e só da nuvem (o console e o Mister não rodam na loja). Não pede `.zip` nem `.exe`.)_
- _(ERR-660 — rodada 7, bloco H: custo e abuso do Mister (o teto do dia em US$ na IA incluída antes de chamar, a mídia dentro do
  teto, o dono da pega, o prazo total, as pendências, os toques do convite, a rodada pelo sinal de vida) (28/11): SEM migration e
  só da nuvem (a IA da empresa e o Mister não rodam na loja). Não pede `.zip` nem `.exe`.)_
- _(ERR-661 — rodada 7, bloco I: avisos e regras do Mister (a régua de agora na regra, no vigia, no aviso antigo e na supressão do
  aviso padrão, boleto e ponto só a quem pode ver, o ponto ao contador que o botão mostrou, a fonte "tarefas" com permissão, a loja
  no assistente da instalação, no "Ciente" e no KDS, o fornecedor da empresa no título) (28/11): SEM migration. O Mister é só da
  nuvem, mas a tela dos avisos do servidor da loja, o "Ciente" do KDS, o título a pagar e o ponto rodam no servidor da loja: entra
  no PRÓXIMO `.zip` (não pede `.exe`).)_
- _(ERR-662 — rodada 7, sobras dos blocos A e B: o segredo próprio do webhook do Mister na Evolution, o guarda dos módulos pela
  loja escolhida, o cache da loja única que cai ao criar loja, a tarefa do Mister conferida contra a rota) (28/11): SEM migration.
  O guarda dos módulos, o `@UnidadeAtual()` e o cadastro de lojas rodam no servidor da loja: entra no PRÓXIMO `.zip` (não pede
  `.exe`).)_
- **Mister C7 — aprender pela tarefa feita (26/11; mig 508, só na nuvem).** O `sync-daemon.mjs` ganhou `mister_aprendizado` na
  lista das tabelas só da nuvem (SO_NUVEM). Na loja não muda nada: a tabela não existe no banco dela e nada a escreve. Vai no
  próximo `.exe` por ter tocado o `sync-daemon` (sem pressa; o daemon antigo não lê a tabela).
- _(Mister C8 — as ideias da semana: SEM migration e só da nuvem — a rotina dos relatórios não roda no servidor da loja. Não
  pede `.zip` nem `.exe`.)_
- _(Mister C10c — imagem na conversa: mig 509 só da nuvem (a coluna em `mister_conversa_config`, já SO_NUVEM) e as rotas do
  Mister são `@CloudOnly()`. Não pede `.zip` nem `.exe`.)_
- _(ERR-628 — a nota por foto no Mister (a fração de embalagem pergunta, o "Aceitar as sugestões" vale para a linha inteira, "Os
  itens entram no estoque?", a conversão com a medida dita, a foto nova da mesma nota): SEM migration e só da nuvem. Não pede
  `.zip` nem `.exe`.)_
- _(mig 510 — a correção da nota da Rucas lançada em 27/11 com a conta errada (ERR-628): `@cloud-only`, só dados. A loja recebe o
  ajuste, o custo médio e o pedido pelo sync, sem `.zip` nem `.exe`.)_
- **ERR-630 — o custo médio com o saldo contado sem custo (27/11; mig 511, só da nuvem).** `custoMedioPonderado`
  (`common/regras-negocio.ts`): custo médio 0 com saldo = custo desconhecido, e a entrada vale sozinha. A mig 511 refez o custo dos
  insumos na nuvem, e a loja recebe pelo sync. Vai no próximo `.zip`: o servidor da loja calcula o custo dos recebimentos feitos
  nele, e até lá continua ponderando o saldo sem custo como R$ 0. Não pede `.exe`.
- _(ERR-633 — a nota pelo Mister ligada pelo nome comercial mostra os dois nomes do mesmo produto: só o Mister, da nuvem. Não pede
  `.zip` nem `.exe`.)_
- _(ERR-634 — o Mister guarda o código do boleto e a foto: as contas a pagar trazem a linha digitável e o Pix do documento lido
  por foto, e a foto do boleto e da nota fica na conta (`foto_ref`) e no recebimento (`nota_foto_ref`). SEM migration (as colunas
  já existiam) e só da nuvem: o Mister não roda no servidor da loja. A loja recebe o endereço da foto na conta pelo sync. Não pede
  `.zip` nem `.exe`.)_

## Release anterior: `1.30.16` — gerada em 26/11/2026 da `origin/main` `d6249543`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 223.038.515 bytes, SHA-256 `0c4ad6d66a7feb8e1138e6da911ed1c0ce770a8ccfa1818c57b1d2cfa9f5bd96`), pelo `build-release.ps1` (preflight OK; o único aviso = o carimbo do `.iss`; Node 24.22.1; ponte 0.8.0; `undici` 7.30.2 no pacote) e Inno 7 (1.076 s); entregue ao dono em `Documentos\Regem - release 1.30.16 (26-11)` com o `LEIA-ME.txt` (instalar por cima no servidor com a loja fechada — de casa pela Área de Trabalho Remota pelo i7, ou na loja); **sem `.zip`** e nada publicado no console — a loja que só atualiza pelo ícone segue na 1.30.14 até um `.zip`; **INSTALADA no servidor da loja piloto em 26/11 às 18:57**, com a loja fechada, de casa (o instalador aberto na tela do servidor por uma tarefa agendada interativa, removida no fim; o dono seguiu o assistente e fez o login do C&O). Conferido: o `/ping` na 1.30.16 com o banco, os 5 serviços de pé, a ponte 0.8.0 (6 processos, 1,5% de CPU, 413 MB), a hora pelo `a.ntp.br`, o `edge_status` na 1.30.16 em `sync_ok`. A Área de Trabalho Remota ligada para a instalação voltou ao estado de antes (não chegou a ser usada)

- _(o #1354, Mister C10b, que tinha ficado fora da 1.30.15, está neste `.exe` — é só da nuvem; e também o #1356 e o #1357, do
  Mister, só da nuvem)_
- **Mister C3 — ler qualquer tela (26/11; SEM migration; o efeito é só na nuvem).** O `JwtAuthGuard` ganhou o ramo do bilhete de
  uma leitura (`x-regem-bilhete`, `auth/bilhete-do-mister.ts`), e o limite de chamadas conta o bilhete pela empresa. Vai no
  próximo `.zip` só por ser código comum: no servidor da loja nenhum bilhete é emitido, então o cabeçalho dá 401 e o resto não
  muda. Não pede `.exe`.
- **A rede do servidor da loja (26/11; análise de rede de 25–26/11; ERR-616, 617, 618, 621; SEM migration) → `.exe` (mexe
  no daemon e no instalador; o `.zip` leva o daemon e o `undici`, não a ponte nem a hora certa).**
  - Sync: um agente do undici 7.30.2 (dependência nova, pinada) — keep-alive de 60 s, abertura de 3 s, nova tentativa na hora.
  - Batida com a rede: `saude.conexoesNuvem` (as conexões que o PRÓPRIO sync abriu para a nuvem em 30 min — aberturas, falhas
    de abertura, novas tentativas) decide o vigia `rede_instavel` e o selo "rede" do console (acima de 5% de falhas com 20+
    aberturas); `saude.tcp` (contadores do Windows, com a rede local junto) vai só como informação. Vale com o deploy da
    nuvem; a medida só chega com o daemon novo.
  - Pull: adoção do id da nuvem na chave de negócio (`item_fornecedor`) + reparo de cursor uma vez; o descartado fica em
    `sync_fila` (`descartado`) com telemetria.
  - Instalador: hora certa pelo NTP.br (`edge/hora-certa.ps1`, modo Servidor).
  - Ponte 0.8.0: a fila de mensagens em disco, cifrada (só no `.exe`).
  - Depois de instalar: conferir `w32tm /query /source` (a.ntp.br), o `saude.conexoesNuvem` na batida, os 4 vínculos produto ×
    fornecedor na loja e o `peso` da ponte com a loja em serviço.

## Release anterior: `1.30.15` — gerada em 26/11/2026 da `origin/main` `8df7de83`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 222.738.140 bytes, SHA-256 `b98d802f95e5a0780d64f97e422da6004cc164397d33d0062b967e0c1e48338b`), pelo `build-release.ps1` (preflight OK; o único aviso = o carimbo do `.iss`; Node 24.22.1; ponte 0.7.9) e Inno 7 (802 s); entregue ao dono em `Documentos\Regem - release 1.30.15 (26-11)` com o `LEIA-ME.txt` (instalar por cima no servidor, com a loja fechada); **sem `.zip`** e nada publicado no console — a loja que só atualiza pelo ícone segue na 1.30.14 até um `.zip`

- **Ponte do chat 0.7.9 — mais leve no PC da loja (25/11; ERR-619; SEM migration).** O diagnóstico da tela a cada 30 s e só
  com a janela do Gestor aparecendo (era a cada 3 s, varrendo a página inteira); a escuta da rede com limite (16 MB / 3 MB);
  o peso da ponte no `estado-da-ponte.json`. **Só no `.exe`** (o `.zip` não leva a ponte). Depois de instalar, conferir o
  `peso` com a loja em serviço (antes: 15% da CPU da máquina e 1,15 GB).

- **Importação de produtos casa também pelo nome comercial (25/11; ERR-615; SEM migration).** Regra do dono: lista de compras,
  pedidos e notas pelo nome comercial; o nome é o das fichas. A prévia e a gravação da importação por planilha comparam pelos dois
  (a planilha do Alô Chefia criaria em dobro 14 produtos renomeados). Vai no `.zip` (backend e tela); não mexe no edge.

- **Pedido e sincronização inteiros: aceite, benefício e o pagamento que espera o pedido (25/11; ERR-614; SEM migration).** Lote
  C3 da revisão do cardápio e delivery: a reserva do pedido, a venda e o vínculo da comanda entram numa transação só (uma queda não
  deixa pedido "confirmado" sem comanda); o prêmio de fidelidade e o cashback são consumidos antes do aceite e conferidos (o mesmo
  benefício não vale para dois pedidos); a nuvem diz quais linhas esperam o pai (`pendentes`) e o servidor da loja as reenvia (o
  pagamento de um pedido dividido não se perde mais). **Mexe no `edge/sync-daemon.mjs` → precisa do `.exe`** (o `.zip` não troca o
  programa de sincronização); o aceite também vai no `.zip`.

- **Estoque: unidade, conversões, produção, exclusão e CMV (25/11; ERR-613; SEM migration).** Lote E2 da revisão do estoque: a
  unidade principal não muda em produto com estoque (só a grafia); conversões que se contradizem são recusadas (na loja, a Mostarda
  tem "1 galão = 30 ml" e "1 galão = 3,3 litro" — a corrigir no cadastro); a produção só dá entrada no produto contado na unidade em
  que a ficha rende; produto em pedido de compra aberto não é excluído; o CMV respeita o fechamento de R$ 0, não conta duas vezes a
  produção que vira produto pronto e usa o mês da loja; a rotina diária fecha todas as lojas; a Curva ABC usa o custo da loja na
  revenda. **Vai no `.zip`** (estoque, produção e rotinas rodam no servidor da loja).

- **Cardápio: sinal devolvido, cartão online fora, categoria pelo horário da loja e robô que para (25/11; ERR-612; SEM migration).**
  Lote C2 da revisão do cardápio e delivery: o Pix do sinal aprovado depois do cancelamento volta ao cliente (uma vez só) e não sai
  "Encomenda confirmada"; o "Cartão online" sai da vitrine (não há cobrança de cartão — virava um QR de Pix); o produto de categoria
  fora do horário some do menu e não fecha pedido, e a janela é a do horário da loja (a nuvem roda em UTC); produto excluído não
  fecha pedido; com os balões ligados, o robô para quando alguém assume a conversa. Só a nuvem (cardápio e robô). **Vai no `.zip`
  sem efeito na loja.**

- **Caixa de entregas: o valor que o cliente pagou na porta (25/11; ERR-611; SEM migration).** Lote C1 da revisão do cardápio e
  delivery: a venda entra no turno com o total do pedido (com o frete e já sem o desconto), menos o que foi pago antes no canal —
  antes entrava a soma dos itens (na loja, 111 pedidos em 30 dias, R$ 171 a menos esperados); dinheiro a menos que o devido e
  divisão que não fecha são recusados; a divisão vira uma entrada por forma (casa com a contagem do fechamento); a Anota Aí com parte
  paga antes e parte na entrega fica a receber pelo resto, em qualquer ordem das parcelas. **Vai no `.zip`** (o recebimento roda no
  servidor da loja).

- **Estoque: o saldo e o custo não andam duas vezes (25/11; ERR-610; SEM migration).** Lote E1 da revisão do estoque: dois
  ajustes para o mesmo saldo contado, duas contagens da mesma lista e duas notas do mesmo insumo não se somam mais (o insumo é
  travado antes de ler o saldo ou o custo, sem segurar a venda); a saída à mão baixa também o lote; o lote da nota fica na loja da
  nota; a ficha técnica é gravada inteira ou nada (não fica sem ingrediente) e recusa rendimento zero ou negativo; a etiqueta já
  aberta vence pelos dias de aberto, duas aberturas juntas não criam dois códigos e a perda baixa o lote da etiqueta. **Vai no
  `.zip`** (estoque, contagem, fichas e etiquetas rodam no servidor da loja).

- **Recebimento do pedido sem impasse (25/11; EST-D-01 na compra, sugestão da revisão do estoque; SEM migration).** O "Conferir e
  receber" trava os insumos que vieram uma vez, em ordem, antes de dar entrada. Antes, dois pedidos com os mesmos insumos em ordem
  invertida, recebidos juntos, podiam fazer o Postgres derrubar um com impasse (a pessoa repetia). **Vai no `.zip`**: o recebimento
  roda no servidor da loja.

- **Validade obrigatória só no produto marcado, com "não sei" pendente (25/11; P1 de "Pedidos e recebimento"; mig 504 — já
  aplicada na nuvem).** O recebimento do pedido só exige a validade no produto marcado; "não sei" deixa pendente; Pedidos ganha
  "Validade pendente" e "Informar a validade". **Vai no `.zip`**: as colunas novas estão em `item_estoque`, `compra_item` e
  `lote`, que sincronizam com a loja (a 504 roda no servidor da loja com a atualização), e a tela de Pedidos roda lá.

- **"De onde veio" por item no recebimento, com uma conta a pagar por fornecedor (25/11; P2 de "Pedidos e recebimento", PR-4 e
  PR-5; mig 505 — aplicada na nuvem antes do merge).** No recebimento, cada item marcado diz o fornecedor ou o mercado de onde
  veio (vem o do pedido; "＋ cadastrar novo" para presidente e gerente); sai uma conta a pagar por fornecedor, e o lote leva o de
  cada linha. **Vai no `.zip`**: a coluna nova `compra_item.fornecedor_id` sincroniza com a loja (a 505 roda no servidor da loja com
  a atualização), e o recebimento roda lá. Enquanto a loja não recebe o `.zip`, o recebimento NELA segue como hoje (um fornecedor só).

- **Previsão de recebimento e o aviso do pedido atrasado (25/11; P3 de "Pedidos e recebimento", PR-6; SEM migration).** O aviso
  do Mister (às 10h do dia seguinte à previsão, uma vez por dia, com "Já chegou" e "Mudar a previsão") e a nova previsão pela
  conversa rodam só na nuvem. **Vai no `.zip` só a tela**: em Estoque › Pedidos, "Data de recebimento" virou "Previsão de
  recebimento", com a ajuda "o Mister avisa no dia seguinte", e a lista mostra "N dias de atraso".

- **PDV e números: valor digitado, relatórios, DRE, agendados do turno e o extrato sem duplicar (25/11; ERR-608; SEM migration).**
  Lote 5 da segunda volta da revisão do PDV: "12.34,56" é recusado no caixa e no balcão (um leitor só); o relatório de produtos
  separa produtos de mesmo nome histórico, cada um com o seu custo; as formas de uma venda dividida somam o faturamento sem o
  centavo a mais; o acerto baixado com R$ 0 não deixa a receita da DRE negativa; o fechamento do delivery confere TODOS os
  agendados (antes, só os 100 da tela); a calculadora de taxas conta o último segundo do dia; e a mesma transação do extrato OFX
  não entra duas vezes. **Vai no `.zip`** (caixa, relatórios e balcão do servidor da loja; o extrato é só da nuvem).

- **Caixa: a forma de pagamento confere no fechamento e mais seis brechas (25/11; ERR-607; SEM migration).** Segunda volta da
  revisão do PDV: "Dinheiro" (balcão) e "dinheiro" (contado) são a mesma linha no fechamento, na sangria e na reconciliação — 7 de
  9 fechamentos da loja mostravam diferença falsa; a contagem só fecha o turno da tela; o dinheiro da entrega e o estorno externo
  respeitam o caixa fechado; o estorno externo não duplica; o item lançado durante o fechamento da mesa não some. **Vai no `.zip`**
  (é o caixa do servidor da loja).

- **Mister: as 9 etapas de acesso de 24/11 (#1321 a #1328 e o da etapa 9; SEM migration).** Mesas e caixa, entregadores, encomendas, avaliações,
  ponto, pedido de compra, cardápio, campanhas, auditoria, manutenção, produção, candidatos e cashback pela conversa. Só na nuvem. Vai no
  `.zip` sem efeito na loja.

- **Delivery › Encomendas no dia da loja (24/11; ERR-605; SEM migration).** A agenda não some num dia com mais de 200 pedidos e a
  encomenda das 21h fica no dia dela. **Vai no `.zip`** (a tela também roda no servidor da loja).

- **GoGeM: avisos só assinados, fase 4 / P-7 (24/11; SEM migration).** O cancelamento do totem e o "Publicar no GoGeM" saem só para o endereço que o GoGeM registrou, sem o `X-Sync-Token`; sem registro, o aviso espera. Só a nuvem fala com o GoGeM: vai no `.zip` sem efeito na loja (o servidor da loja continua repassando à nuvem).

- **Devolução de delivery concluído pelo PDV (24/11; ERR-603; SEM migration).** D-03 da revisão do PDV: o pedido cuja venda foi
  cancelada no PDV sai do faturamento oficial (`pedidoVale`) e o cashback e os pontos voltam. O pedido segue "concluído" (o sync dá
  precedência a ele). **Vai no `.zip`.**

- **Relatórios e números oficiais (24/11; ERR-602; SEM migration).** Lote 2 da revisão do PDV (G-01, G-02, G-04, G-05, F-02, B-04):
  a venda do último segundo do dia entra no relatório, a venda dividida aparece em cada forma, a série por mês usa a conta oficial,
  a DRE não conta sangria, suprimento nem gorjeta, a comanda vazia da mesa não vira venda e a Visão C&O soma a venda sem loja. **Vai
  no `.zip`** (os relatórios também rodam no servidor da loja).

- **Venda, comanda, acerto e conta a pagar uma vez só (24/11; ERR-601; SEM migration).** Lote 1 da revisão do PDV (D-01, D-02, B-01,
  B-03, F-01, A-03, A-04): cancelar e fechar a mesma comanda em dois caixas vale uma vez, o item não entra em comanda fechada, o acerto
  do garçom não entra duas vezes nem depois do cancelamento, a conta paga não vira cancelada, a venda dividida soma exatamente o total e
  a quantidade 0 ou negativa é recusada. **Vai no `.zip`.**

- **Mister: a contagem do estoque pela conversa, versão 9 O3 segunda parte (24/11; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Mister: classificar o lançamento do extrato pela conversa, versão 9 O5 (24/11; SEM migration).** Só na nuvem (Banco e repasses é só da nuvem). Vai no `.zip` sem efeito na loja.

- **Mister: produto, fornecedor e escala pela conversa, versão 9 O5 segunda parte (24/11; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Mister: modelos de compra e apelidos, versão 9 O2 (24/11; mig 503 SÓ NUVEM; ⚠️ MEXE NO `sync-daemon` → pede `.exe` além do `.zip`).** A tabela nova `mister_apelido` entrou em SO_NUVEM no `edge/sync-daemon.mjs` (o servidor da loja não a tem e não a sobe). O resto é só na nuvem.

- **Mister: cupom e conta a pagar pela conversa, versão 9 O5 (24/11; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Mister: a lista de compras pela IA e pela conversa, versão 9 O4 (24/11; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Mister: cadastro pela conversa, versão 9 O3 (24/11; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Mister: IA mais forte nas tarefas, versão 9 O6 (24/11; mig 502, só nuvem, já aplicada).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Mister: ligar as linhas da nota pela IA, versão 9 O1 (24/11; mig 501, só nuvem, já aplicada).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Caixa: abrir, movimentar e fechar com o caixa travado (24/11; ERR-595; SEM migration).** Achados C-01 a C-06 da revisão do PDV:
  nada entra num caixa que fecha no meio, dois fechamentos ou duas aberturas juntas valem uma vez só, a sangria acima do esperado fica
  marcada na auditoria, o fechamento do delivery olha as entregas da empresa e a tela lê "1.200,00" certo. **Vai no `.zip`**: é no
  servidor da loja que o balcão abre e fecha o caixa.

- **Mister: o link para abrir a tela ou a notícia (24/11; SEM migration).** Ferramenta `abrir_no_regem`, só na nuvem e desligada até `MISTER_LINKS=1` no `regem-api`. Vai no `.zip` sem efeito na loja.

- **Mister: o cupom pela conversa e a foto lida primeiro pela Anthropic (24/11; ERR-594; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **IA: tetos de resposta (23/11; ERR-593; SEM migration).** Copiloto, foto do cliente, banner, Instagram e os recursos do Mister param de cortar a resposta no meio. Vai no `.zip`.

- **Mister: leitura de fotos, L1, L2a e L2b (23/11; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **As 16 vendas em dobro de agosto e setembro desfeitas (23/11; ERR-582; mig 500, só nuvem, já aplicada).** A loja recebe a comanda cancelada,
  o estorno e o cartão cancelado pela sincronização, sem depender do `.zip`.

- **Mister: burn rate e runway pelo extrato, R2 da versão 8 (23/11; SEM migration).** Só na nuvem. Vai no `.zip` sem efeito na loja.

- **Financeiro › Banco e repasses, R1 da versão 8 do Mister (23/11; mig 499, só nuvem).** Importar o extrato OFX, só para o presidente. A
  loja pula a migration e a rota não sobe nela. **Mexe no `sync-daemon`** (as 5 tabelas em `SO_NUVEM`): entra no próximo `.exe`.

- **Mister: aviso da véspera e linha "Amanhã", E3 da versão 8 (23/11; mig 498, só nuvem).** Só na nuvem: o Mister não roda no servidor
  da loja, e a loja pula a migration. Vai no `.zip` sem efeito na loja. Não mexe no `sync-daemon` (coluna nova em tabela só da nuvem).

- **Perguntar ao Mister sobre as notícias do ramo, fase N3 (23/11; SEM migration).** Só na nuvem e desligada até `MISTER_NOTICIAS_RAMO=1` no
  `regem-api`, depois da avaliação no console. A cópia do boletim passa a conferir hoje e os 2 dias anteriores. Vai no `.zip` sem efeito na loja.

- **Mister: clima e eventos na conversa, E1 da versão 8 (23/11; SEM migration).** Vale na nuvem assim que sobe. O `PulsoModule` entra na
  lista dos módulos só da nuvem: com o próximo `.zip` ele deixa de subir no servidor da loja, onde as rotinas dele já não faziam nada.
  Não mexe no `sync-daemon`.

- **Boletim do ramo no Mister, fase N2 (23/11; mig 496, só nuvem).** Só na nuvem: o Mister não roda no servidor da loja, e a loja pula a
  migration. Vai no `.zip` sem efeito na loja. Não mexe no `sync-daemon` (coluna nova em tabela que já é só da nuvem).

- **As 33 vendas em dobro desfeitas (23/11; ERR-582; mig 497, só nuvem, já aplicada).** A loja recebe a comanda cancelada, o estorno e o cartão
  cancelado pela sincronização, sem depender do `.zip`.

- **Relatórios: `credit_card` e `debit_card` como cartão (23/11; ERR-587; SEM migration).** Na nuvem vale assim que sobe, inclusive para
  as vendas antigas, porque o relatório traduz o código na hora. O relatório do servidor da loja recebe a mesma leitura com o próximo
  `.zip`. Não mexe no `sync-daemon` nem em dado gravado.

- **Relatórios › Notícias do ramo, fase N1 (23/11; mig 494, só nuvem).** Na nuvem vale assim que sobe. **Vale na loja:** a tela e a rota que
  pede o boletim à nuvem chegam com o próximo `.zip`; até lá, o item não aparece no servidor da loja. Não mexe no `sync-daemon`: a tabela
  nova não tem `tenant_id`, não existe na loja e a coluna nova é de `pulso_estado`, que já é `SO_NUVEM`.

- **O cashback só sai de quem provou quem é (23/11; ERR-586; SEM migration).** Vale na nuvem assim que sobe (o cardápio e o robô rodam lá):
  sem a conta confirmada ou o número da conversa, o pedido não usa saldo nem vale.

- **Separação entre empresas nas integrações (23/11; ERR-585; SEM migration).** Na nuvem vale assim que sobe: entregador só da empresa do
  pedido, instância da Evolution ligada só pelo suporte, loja da 99 e número oficial em uma empresa só, aviso da 99 sem assinatura só com a
  confirmação dela. O despacho do servidor da loja recebe a conferência do entregador com o próximo `.zip`.

- **Acessos do servidor da loja (23/11; ERR-583; SEM migration).** Na nuvem vale assim que sobe: conta excluída ou bloqueada não instala,
  o token do servidor pela tela é só do presidente, o `push` recusa perfil de outra empresa e token revogado não autentica. A mesma regra
  chega ao servidor da loja com o próximo `.zip`.

- **O aceite da loja não perde pela data (23/11; ERR-582; SEM migration).** Só na nuvem (`push` do sync): vale assim que sobe, sem depender
  do `.zip` e sem mexer no `sync-daemon`.

- **Pagamento online só com cobrança de verdade (23/11; ERR-581; SEM migration).** Vale na nuvem assim que sobe: loja sem gateway não
  aprova mais o pedido, não oferece Pix nem cartão online, e pedido cancelado ou concluído não recebe cobrança. O servidor da loja recebe a
  mesma regra com o próximo `.zip`.

- **Recebimento do pedido numa transação só (22/11; ERR-579; SEM migration).** **Vale na loja:** finalizar a entrega, "Receber pagamento"
  e "Cobrar e entregar" rodam no servidor da loja, então a correção só chega lá com o próximo `.zip`.

- **Custo da ficha pelo custo médio de hoje, custo não lançado sem valor e pagamento de entregador com loja (22/11; ERR-575 a ERR-578;
  SEM migration).** **Vale na loja:** a tela de fichas, a Curva ABC e o pagamento do entregador do servidor da loja só mudam com o próximo `.zip`.

- **Mister versão 7: os dois casos da avaliação real (22/11; ERR-574; SEM migration).** Só na nuvem: vai no `.zip` sem efeito na loja.

- **Mister versão 7, V7d: voz com emoção (22/11; mig 493, só nuvem).** Só na nuvem: vai no `.zip` sem efeito na loja (o Mister não
  roda no servidor da loja, e a loja pula a migration). Não mexe no `sync-daemon` (coluna nova em tabela que já é `SO_NUVEM`).

- **Mister versão 7, V7f: indicadores financeiros (22/11; mig 492, só nuvem; ERR-572).** O Mister só roda na nuvem. **Vale na loja:** a
  Curva ABC sem a margem falsa de 100% chega com o próximo `.zip`. **Próximo `.exe`:** o `sync-daemon.mjs` ganhou
  `mister_dado_informado` em `SO_NUVEM` (a tabela não existe na loja).

- **Mister versão 7, V7e: análises de venda (22/11; migs 490 e 491, só nuvem).** Só na nuvem: vai no `.zip` sem efeito na loja (o
  Mister não roda no servidor da loja, e a loja pula as duas migrations).

- **Mister versão 7, V7c: conversa natural e várias ações num botão (22/11; ERR-569; SEM migration).** Só na nuvem: vai no `.zip` sem
  efeito na loja (o Mister não roda no servidor da loja).

- **Relatórios › Vendas com o mesmo faturado do Painel (22/11; ERR-564; SEM migration).** **Vale na loja:** a tela do servidor da loja só
  muda com o próximo `.zip`. O "recebido" e a forma de pagamento continuam pelas comandas.

- **Conta recorrente e resultado do pinpad sem duplicar (22/11; ERR-566; SEM migration).** **Vale na loja:** o financeiro e o TEF rodam no
  servidor da loja, então a correção só chega lá com o próximo `.zip`.

- **Mister: as vendas pela conta oficial do Painel e a medida do atraso do Anota Aí (22/11; ERR-564; SEM migration).** Só na nuvem:
  vai no `.zip` sem efeito na loja (o Mister e o leitor do Anota Aí não rodam no servidor da loja).

- **Pagar o entregador sem risco de pagar em dobro (22/11; ERR-565; SEM migration).** Só na nuvem: o módulo do entregador não roda no
  servidor da loja.

- **Perfil do cliente — só abre depois do aviso (22/11; mig 489 só nuvem; nasce DESLIGADO em `PERFIL_SO_COM_AVISO`).** Só na
  nuvem: vai no `.zip` sem efeito na loja. A tabela = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou → o `.exe` da próxima release leva).

- **Cardápio digital: até 6 banners (22/11; SEM migration).** Pela nuvem, vale no deploy. O servidor da loja continua com o limite
  de 3 até o próximo `.zip` (não toca `sync` nem `edge`: não pede `.exe`): até lá, editar os banners só pelo app na nuvem.

- **Mister: a regra que junta os pedidos parados fica no lugar do aviso um a um, sem regra repetida (22/11; ERR-561; SEM migration).** Só
  na nuvem: vai no `.zip` sem efeito na loja (o Mister não roda no servidor da loja).

- **Cadastros › Cardápio — "Mostrar código PDV" (21/11; SEM migration).** Rota `PATCH /produtos/codigos-pdv` e a tela: chegam
  ao servidor da loja no próximo `.zip` (não toca `sync` nem `edge`: não pede `.exe`). Pela nuvem, valem no deploy.

- **Ponte do chat: a rotina "o atendente virtual não respondeu" repete no impasse do banco (21/11; ERR-559; SEM migration).** Só
  na nuvem: vai no `.zip` sem efeito na loja (no servidor da loja a rotina não roda).

- **Mister versão 6, M6j lote 10 — marcar uma conta como paga, com o PIN pelo link (21/11; SEM migration).** Só na nuvem (o
  Mister): vai no `.zip` sem efeito na loja. O título e o lançamento gravados na nuvem descem à loja pelo sync, como os da tela.

- **Mister versão 6, M6j lote 9 — mudar o horário da loja, com o PIN pelo link (21/11; SEM migration).** Só na nuvem (o
  Mister): vai no `.zip` sem efeito na loja. O horário gravado na nuvem desce à loja pelo sync de `cardapio_config`.

- **Mister versão 6, M6j lote 8 — mudar o preço por canal, com o PIN pelo link (21/11; SEM migration).** Só na nuvem (o
  Mister): vai no `.zip` sem efeito na loja. O preço gravado na nuvem desce à loja pelo sync, como o da Gestão do catálogo.

- **Banners — o GIF (21/11; mig 487, JÁ APLICADA na nuvem; vai à loja no próximo `.zip`).** Fazer o GIF é só da nuvem (rota
  `@CloudOnly`). Na loja entra a coluna `banner.imagem_animada_ref`; o sync copia só as colunas que a loja tem, então a loja
  sem a 487 segue com a imagem parada e passa a mostrar o GIF depois do `.zip`. Não toca em `sync` nem em `edge`: não pede `.exe`.

- **Banners, B2 — "Criar com IA" e o texto por cima da imagem (21/11; mig 485, JÁ APLICADA na nuvem; vai à loja no próximo
  `.zip`).** Criar a imagem é só da nuvem (rotas `@CloudOnly`). Na loja entram as 4 colunas de `banner`; o sync copia só as
  colunas que a loja tem, então a loja sem a 485 segue igual e passa a mostrar o texto por cima depois do `.zip`. Não toca
  em `sync` nem em `edge`: não pede `.exe`.

- **Mister versão 6, M6j lote 7 — lançar no estoque pelo WhatsApp (21/11; SEM migration).** Só na nuvem (o Mister): vai no
  `.zip` sem efeito na loja. O movimento gravado na nuvem desce à loja pelo sync, como o da tela.

- **Mister versão 6, M6l parte 1 — criar uma imagem pelo DMS Graph (21/11; SEM migration; nasce desligada em
  `MISTER_CRIAR_IMAGEM`).** Só na nuvem (o Mister): vai no `.zip` sem efeito na loja.

- **Mister: a diferença entre períodos sai pronta da consulta e a lista de contas avisa quando é parcial (21/11; SEM
  migration).** Só na nuvem (o Mister): vai no `.zip` sem efeito na loja.

- **DMS Graph: "Pedir mais" e o serviço de imagem (21/11; SEM migration).** Só na nuvem (o módulo graph): vai no `.zip` sem
  efeito na loja.
- **Mister versão 6, M6j lote 6 — os clientes em números (21/11; SEM migration).** Só na nuvem (o Mister): vai no `.zip`
  sem efeito na loja.

- **Mister versão 6, M6j lote 5 — as faltas e as horas de um período (21/11; SEM migration).** Só na nuvem (o Mister): vai
  no `.zip` sem efeito na loja.

- **Mister versão 6, M6j lote 4 — consultar as contas a pagar e a receber (21/11; SEM migration).** Só na nuvem (o Mister):
  vai no `.zip` sem efeito na loja.

- **Escala: o relatório de faltas respeita a loja (21/11; SEM migration; ERR-555).** O gerente de uma loja via quem faltou
  nas outras. Vai no `.zip` e **tem efeito na loja** (a rota também roda no servidor local); não toca o sync.

- **Mister versão 6, M6b (A1.0) — a conferência do aparelho, só observando (21/11; mig 484 só nuvem, JÁ APLICADA).** Só na
  nuvem (o Mister e o console): vai no `.zip` sem efeito na loja. `mister_numero` e `mister_vinculo` já estão em `SO_NUVEM`.

- **Mister: o valor em reais que a consulta escreveu em texto tem origem; a avaliação com 49 perguntas (21/11; SEM
  migration; ERR-553).** Só na nuvem (o Mister): vai no `.zip` sem efeito na loja.

- **Mister versão 6, M6j lote 3 — criar a tarefa de hoje pelo WhatsApp (20/11; SEM migration).** Só na nuvem (o Mister):
  vai no `.zip` sem efeito na loja.

- **Mister versão 6, M6j lote 2 — a tarefa do dia e a pausa do produto pelo WhatsApp (20/11; SEM migration).** Só na
  nuvem (o Mister): vai no `.zip` sem efeito na loja.

- **Pedido agendado: a janela das 00:00 e as da madrugada voltam (20/11; SEM migration; ERR-552).** O atendimento que
  atravessa a meia-noite era cortado em dois e a janela cujo preparo começa antes da meia-noite sumia. Vai no `.zip` (a
  conta das janelas também roda no servidor da loja).

- **O "hoje" das telas no fuso da loja (20/11; SEM migration; ERR-551).** Tarefas, Auditoria, Estoque, o mínimo da data de
  entrega no PDV e a fabricação da etiqueta usavam o dia em UTC (depois das 21h, o dia seguinte). Vai no `.zip`: a loja
  serve essas telas.

- **Clube — os resultados (20/11; SEM migration; fase A4 do `docs/plano-clube-e-banner.md`).** Marketing › Clube ›
  Resultados: o período, os prêmios dados, revelados e usados, o desconto, o vendido e as campanhas com prêmio (quem voltou
  em 15 dias, contra o grupo de controle desde 21/11). Só na nuvem e só leitura: no `.zip` só por acompanhar o código.

- **Mister versão 6, M6k lote 4 — os 7 últimos assuntos do "como faço", com imagem; M6k completa (20/11; SEM
  migration).** O guia é da nuvem; vai no `.zip` a correção da Visão C&O (ERR-550: "carregando" × "não li" × "nenhuma"),
  que a loja também serve.

- **Banners — "Ao tocar, abre" e o período (20/11; mig 482 — `banner.aparece_de` e `aparece_ate`, NUVEM E LOJA; fase B3
  do `docs/plano-clube-e-banner.md`).** Delivery › Configurações › Banners: o resumo de cada banner e a gaveta "Ao tocar,
  abre…" com os destinos novos (vagas da loja, o Clube, as páginas do Regem, nada) e o período. O cardápio público só
  mostra o banner no período. A `banner` desce para a loja: a migration vai no `.zip` (o sync da loja ignora as colunas
  que ela ainda não tem, então a loja sem a migration segue igual). O GIF fica para quando o DMS Graph animar imagens (B2).

- **Mister versão 6, M6k lote 3 — o guia "como faço" em mais 8 telas, com imagem (20/11; SEM migration).** O guia e as
  imagens são da nuvem: vai no `.zip` sem efeito na loja.

- **Mister versão 6, M6k lote 2 — o guia "como faço" em mais 8 telas, com imagem (20/11; SEM migration).** O guia e as
  imagens são da nuvem: vai no `.zip` sem efeito na loja.

- **Clube — a meta do mês (20/11; SEM migration — usa a `meta_desde` da 479; fase A3 do `docs/plano-clube-e-banner.md`).**
  Marketing › Clube › "Meta do mês" (até 3 níveis com os pedidos e os prêmios em gaveta, a validade 15 ou 30 dias) e a
  chave em Visão geral. Os pedidos do mês do cardápio online ou do robô, a partir do mínimo, depois de ligar; cada nível
  batido dá um prêmio no mês, que o cliente escolhe em Sua conta › Benefícios (o do mês anterior até o dia 7); a página
  do pedido mostra a barra. Só na nuvem: no `.zip` só por acompanhar o código. Nasce desligada.

- **Mister versão 6, M6k lote 1 — o guia "como faço" em mais 8 telas, com imagem (20/11; SEM migration).** O guia é da
  nuvem; vai no `.zip` a correção do React #418 (hidratação) do Mural & clima e das Contas a pagar (ERR-547), que a loja
  também serve.

- **Mister versão 6, M6j lote 1 — a porta `propor_acao` e as ações do Delivery (20/11; SEM migration).** Só na nuvem (o
  Mister): vai no `.zip` sem efeito na loja.

- **Clube — o álbum de selos (20/11; mig 479 SÓ NUVEM — `clube_config.album_desde` e `meta_desde`; fase A2 do
  `docs/plano-clube-e-banner.md`).** Marketing › Clube › "Álbum de selos" (selos para completar, validade de cada selo,
  os prêmios de quem completa em gaveta — sem o produto grátis —, arte automática) e a chave em Visão geral. Um selo por
  mês com pedido do cardápio online ou do robô, a partir do mínimo do clube, só depois de ligar; completo, o cliente
  escolhe o prêmio em Sua conta › Benefícios (vira cupom pessoal na hora) e o álbum recomeça; a página do pedido mostra
  "Você ganhou o selo de <mês>". Só na nuvem (os selos saem dos pedidos da nuvem): no `.zip` só por acompanhar o código.
  Nasce desligado.

- **Mister versão 6, M6f parte 2 — os padrões que o Mister percebe e as sugestões (20/11; mig 478 SÓ NUVEM —
  `mister_padrao`; nasce desligada, `MISTER_PADROES=1`).** Só na nuvem → vai no `.zip` sem efeito na loja; a tabela =
  SO_NUVEM no `sync-daemon.mjs` (o daemon mudou → o `.exe` da próxima release leva).

- **Clube — a campanha com prêmio surpresa (20/11; mig 477 SÓ NUVEM, aplicada — `campanha.clube_premio_id`; fase A1d do
  `docs/plano-clube-e-banner.md`).** Marketing › Clube › Prêmio surpresa: o gatilho "Em disparo (campanha)"; ligado, a
  criação da campanha oferece "🎁 Prêmio surpresa". No disparo, cada destinatário ganha o prêmio ANTES de a mensagem sair
  (sem o prêmio, nada sai) e o link rastreado leva ao link pessoal `/p/…`. Só na nuvem (campanhas não saem da loja): no
  `.zip` só por acompanhar o código. Nasce desligado.

- **Mister versão 6, M6d — a sessão com PIN (20/11; mig 476 SÓ NUVEM — duas colunas em tabelas só da nuvem; nasce
  desligada).** Só na nuvem: vai no `.zip` sem efeito na loja.

- **Clube — o prêmio pela classificação do marketing (20/11; sem migration; fase A1c do `docs/plano-clube-e-banner.md`).**
  Marketing › Clube › Prêmio surpresa: o gatilho "Pela classificação do marketing" (os segmentos do perfil do cliente com
  a contagem, o prêmio, 1 vez a cada 30/60/90 dias). A rotina da nuvem dá o prêmio a todos do segmento (fora quem pediu
  "não quero ser analisado" e quem não tem telefone); ele espera em Sua conta (link `/p/…`). Só na nuvem: no `.zip` só
  por acompanhar o código. Nasce desligado.

- **Mister versão 6, M6f parte 1 — a tela Mister › Regras (20/11; SEM migration).** Só na nuvem (as rotas do Mister são
  `@CloudOnly`): vai no `.zip` sem efeito na loja.

- **Mister versão 6, M6i — o gráfico refeito com os mesmos números e as formas tabela e linha (20/11; SEM migration).** Só
  na nuvem (o Mister): vai no `.zip` sem efeito na loja.

- **Mister versão 6, M6g — a lista de compras pela conversa e pela planilha (20/11; mig 475 SÓ NUVEM —
  `mister_lista_compra`).** Só na nuvem → vai no `.zip` sem efeito na loja (a lista criada entra em `compra_lista`, que
  sincroniza como sempre); a tabela = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou → o `.exe` da próxima release leva).

- **Mister versão 6, M6h — o cupom fiscal de compra com "Como deseja lançar?" (20/11; SEM migration; nasce desligado,
  `MISTER_CUPOM=1`).** Só na nuvem (os documentos do Mister): vai no `.zip` sem efeito na loja. Junto, o ERR-544 (a unidade
  impressa "UN" na nota por foto).

- **Clube — o prêmio de desculpas pelo caso do Atendimento (20/11; sem migration; fase A1b do
  `docs/plano-clube-e-banner.md`).** Marketing › Clube › Prêmio surpresa: o gatilho "Depois de uma reclamação" (os prêmios
  que a equipe pode escolher, o limite por cliente, quem manda). No caso do Atendimento, "🎁 Mandar um prêmio de desculpas":
  um por caso, o limite conferido sob trava, o cupom pessoal e a mensagem com o link `/p/…` pela conversa do WhatsApp.
  **Vai no `.zip`:** no servidor da loja, as duas rotas novas do Atendimento repassam à nuvem (`clube/da-loja`) — sem o
  `.zip`, a loja não mostra o quadro (a rota não existe lá e a tela esconde). Nasce desligado.

- **Mister versão 6, M6c — "Perdi o celular" (20/11; mig 473 NUVEM E LOJA — `sessao_corte`).** Corta todas as sessões do
  Regem de uma pessoa, em todos os aparelhos: a guarda e o tempo real recusam o token emitido antes do corte. Só a nuvem
  escreve a tabela; ela DESCE à loja (`direcao: 'desce'`), e a guarda do servidor da loja passa a recusar ali também. **Vai
  no `.zip`** (a guarda nova e a migration na loja); o `sync-daemon.mjs` ganhou `sessao_corte` em VOLTA_DA_NUVEM (o daemon
  mudou → o `.exe` da próxima release leva). Antes da atualização, a loja sem a tabela segue normal (a conferência não
  derruba a sessão).

- **Mister versão 6, M6e — as regras de aviso de cada pessoa (20/11; mig 472 SÓ NUVEM — `mister_regra` e
  `mister_regra_envio`).** A pessoa diz como quer ser avisada e o Mister monta a regra com os dados que lê (pedidos, contas,
  tarefas, impressoras e servidor, caixas, canais, vendas); o código confere, descreve e só liga no "Confirmar"; um motor
  avalia a cada minuto e manda pelo número do Mister; a regra pode tirar da pessoa um aviso da empresa (menos os críticos).
  Tudo só na nuvem → vai no `.zip` sem efeito na loja; as duas tabelas = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou →
  o `.exe` da próxima release leva).

- **Clube — o prêmio surpresa pelo pedido entregue (20/11; mig 474 SÓ NUVEM — `clube_direito`; fase A1 do
  `docs/plano-clube-e-banner.md`).** Marketing › Clube › "Prêmio surpresa": a forma (raspadinha ou roleta) e o gatilho
  "Pedido entregue" (liga com o prêmio; o produto grátis chega numa próxima entrega). Uma rotina da nuvem dá UM prêmio por
  pedido do cardápio online ou do robô entregue depois de ligar, a partir do mínimo do clube, como cupom pessoal; o cliente
  revela na página do pedido (`/r/…`) e vê "Prêmios para revelar" em Sua conta. Nasce desligado. A tabela entra como
  SO_NUVEM no `sync-daemon.mjs` (o `.exe` do próximo corte leva o daemon junto). Só na nuvem.

- **"Início do mês" nas Automáticas (21/11; mig 486 SÓ NUVEM — `relacionamento_config.inicio_mes_ativo` e o tipo novo em
  `ck_rel_envio_tipo`; F7.4c do `docs/plano-perfil-cliente.md`).** Delivery › Marketing › Automáticas ganha "Início do mês"
  (com o perfil do cliente ligado; nasce desligada). Nenhuma tabela nova e nada muda no `sync-daemon.mjs`. Só na nuvem.

- **"Viu e não pediu" na conversa do atendente (20/11; mig 481 SÓ NUVEM — `relacionamento_config.viu_ativo`,
  `cliente_lembrete_viu`; F7.4d do `docs/plano-perfil-cliente.md`).** Delivery › Marketing › Automáticas ganha "Viu e
  não pediu" (com o perfil do cliente ligado; nasce desligada): o atendente virtual sugere uma vez o produto que o cliente
  abriu e não pediu, sem dizer de onde veio, com o freio das ofertas. A tabela nova entra como SO_NUVEM no
  `sync-daemon.mjs` (o `.exe` do próximo corte leva o daemon junto). Só na nuvem.

- **Campanha na hora habitual de cada cliente (20/11; mig 480 SÓ NUVEM — `campanha.envio_habitual`,
  `campanha_envio.minutos_alvo`; F7.4b do `docs/plano-perfil-cliente.md`).** Marketing e o "Nova campanha" de
  Delivery › Clientes ganham "Quando enviar": num horário fixo (a de sempre) ou na hora habitual de cada cliente (de 30 a
  60 min antes da faixa em que cada um costuma pedir; sem histórico, o pico da loja; dentro da janela da campanha ou de
  8h–23h). Só com o perfil do cliente ligado e só o aceite clicado. As tabelas já são SO_NUVEM; nada muda no servidor da
  loja (a fila das campanhas só roda na nuvem).

- **O Regem lê o Pulso, a base nacional de eventos (20/11; mig 470 SÓ NUVEM, aplicada — `pulso_evento`, `pulso_estado`,
  `clima_municipio_dia`).** Módulo `pulso`: os eventos (leitura incremental), os municípios das lojas com o perfil ligado e
  o clima diário. Nasce desligado (`PULSO_LIGACAO` no regem-api). As tabelas entram como SO_NUVEM no `sync-daemon.mjs`
  (o `.exe` do próximo corte leva junto). Só na nuvem.

- **Clube de recompra — a base (20/11; mig 471 SÓ NUVEM — `clube_config`, `clube_premio`; fase A0 do
  `docs/plano-clube-e-banner.md`).** Delivery › Marketing › aba "Clube": a Visão geral (as três ferramentas — nenhuma liga
  ainda, cada uma chega na sua fase —, o pedido mínimo e as regras do clube) e o catálogo de Prêmios (desconto em %, em
  R$, frete grátis, produto grátis; lista, gaveta, excluir). Presidente muda, gerente vê. Só na nuvem; as duas tabelas
  entram como SO_NUVEM no `sync-daemon.mjs` (o `.exe` do próximo corte leva o daemon junto).

- **Catálogo: as cópias duplicadas dos trios inativas (20/11; mig 467 SÓ NUVEM, aplicada — decisão do dono).** As três
  cópias "cw…" que a importação do Cardápio Web criou ficam inativas e fora do balcão e do cardápio digital (o original com
  o código PDV fica); a mudança desce à loja pela sincronização do cadastro. Junto: o "seu de sempre" do cardápio não
  aponta mais para produto excluído. No `.zip` só por acompanhar o código.

- **Mister versão 6, M6a — a segurança do vínculo (20/11; mig 468 SÓ NUVEM — o motivo do desligamento em
  `mister_vinculo` e `mister_conversa`).** O WhatsApp de quem fica 60 dias sem conversar com o Mister sai sozinho (volta
  diária); todo telefone ligado avisa os presidentes, com "Não reconheço"; o console da DMS desliga o WhatsApp de uma
  pessoa, com o motivo na auditoria; a troca de celular diz o final do número antigo; quem escreve de um telefone que saiu
  ouve o motivo; a instrução do que nunca sai pelo WhatsApp. Tudo só na nuvem → vai no `.zip` sem efeito na loja (as
  tabelas já são SO_NUVEM; só colunas novas).

- **Atendimento: "Tempo médio para resolver um caso" (20/11; mig 469 SÓ NUVEM — `robo_config.tempo_medio_min`; fase C1
  do `docs/plano-clube-e-banner.md`).** Em Atendimento › Ajustes › Fila e avisos, com o tempo medido dos últimos 30 dias
  ao lado. Vazio (o padrão) = o robô não fala de tempo, como hoje; definido, o "chamar atendente" traz o `tempoEstimado`
  em faixas e as instruções (.f34, .d9, .fb5) dizem como falar, sem prometer. O robô e a `robo_config` só existem na
  nuvem — no `.zip` só por acompanhar o código.

- **Perfil do cliente — "Recomendações do meu jeito" vem ligada (20/11; SEM migration; D16, decisão do dono).** Legítimo
  interesse no lugar do consentimento: vale ligada para quem nunca mexeu, a entrada do cardápio mostra o aviso (não é mais
  caixa) e o Perfil desliga; desligar devolve os cliques ao anônimo. Só na nuvem; no `.zip` só por acompanhar o código.

- **Perfil do cliente F8 — o cardápio para o cliente identificado (20/11; SEM migration).** No cardápio Regem, para quem
  entrou com o código do WhatsApp: "seu de sempre" no topo e, com as recomendações ligadas, "Você viu" e as categorias na
  ordem do que ele mais abre (rota pública `/publico/cardapio/:token/para-voce`); o cálculo do perfil guarda a chave do
  "de sempre". Nasce desligado: só com `PERFIL_CARDAPIO_PARA_VOCE=1` na API (o dono liga). Só na nuvem e só com o
  módulo ligado; no `.zip` só por acompanhar o código.

- **Perfil do cliente F4b — o que o cliente olha no cardápio (20/11; SEM migration).** A ficha ganha a camada "O que
  olha no cardápio" (pontos de interesse e o "viu e não pediu") e Delivery › Clientes a aba "Olharam e não pediram"
  (também na campanha, só o aceite clicado). Desligar as recomendações ou pedir "não analisar" devolve os cliques do
  cliente ao anônimo. Só na nuvem; no `.zip` só por acompanhar o código.

- **Perfil do cliente F4 — os cliques no cardápio e a Saúde da base (20/11; mig 466 SÓ NUVEM — `cardapio_interacao`).**
  O cardápio Regem manda em lotes o produto aberto (com o tempo), o produto no carrinho e a busca (rota pública
  `POST /publico/cardapio/:token/interacoes`, só com o módulo ligado; anônimo, e o cliente só com o código do WhatsApp e
  "Recomendações personalizadas" ligado); apagados aos 90 dias pela rotina do perfil. Delivery › Clientes › Saúde da base
  (`/clientes/saude`, só o presidente): o resumo em frases, os itens que fazem voltar e os que levam a sumir, o que os
  clientes querem encontrar, as reclamações, as buscas sem resultado, os mais abertos e o dado de cada camada. O funil do
  cardápio (`cardapio_evento`) ganha o limite do `meta` e a limpeza aos 400 dias. Tudo só na nuvem; a tabela entra como SO_NUVEM no `sync-daemon.mjs` (o `.exe` do próximo corte leva junto).

- **Dependências: avisos de segurança do `qs` (backend) e do `postcss` (tela) corrigidos (20/11; SEM migration).** O
  `express` passa a usar o `qs` 6.16.2 e o `body-parser` 1.20.9 (pelo `overrides` do `backend/package.json`); o Next usa
  o `postcss` 8.5.33 do projeto, não a cópia 8.4.31 que vinha dentro dele. O `.zip` leva o `node_modules` novo do backend;
  o `.exe` não muda.

- **Campanhas e Clientes: o "hoje" e o "No mês" no fuso de Brasília (20/11; SEM migration; ERR-542).** O teto do dia,
  da semana e do mês da campanha e o "No mês" de Delivery › Clientes começavam às 21h da véspera na nuvem (sessão UTC);
  agora pelo `inicioDoPeriodo()`. No servidor da loja (banco no fuso da máquina) já dava certo — no `.zip` só por
  acompanhar o código.

- **Campanhas: o cliente que só pediu pela 99 volta a receber (19/11; SEM migration; decisão do dono).** Só o iFood fica
  de fora (`CANAIS_FORA_DAS_CAMPANHAS`); sem perfil para a 99; as automáticas não mudam. Campanha roda só na nuvem — no
  `.zip` só por acompanhar o código.

- **Perfil do cliente F7 parte 3 — o grupo de controle das campanhas (19/11; mig 465 SÓ NUVEM, aplicada —
  `relacionamento_config.grupo_controle`).** Nasce desligado. Só na nuvem.

- **Perfil do cliente F7 parte 2 — "sentimos sua falta" pelo ritmo de cada cliente (19/11; mig 464 SÓ NUVEM, aplicada —
  `relacionamento_config.volta_pelo_ritmo`).** Nasce desligado; só com o módulo "Perfil do cliente". Só na nuvem.

- **Perfil do cliente F7 parte 1 — o público pelo perfil nas campanhas (19/11; SEM migration).** As abas "Pelo perfil" em
  Delivery › Clientes e a campanha por elas (só o aceite clicado). Só na nuvem; no `.zip` só por acompanhar o código.

- **Perfil do cliente F3 parte 2 — o que move cada cliente (19/11; mig 463 SÓ NUVEM — `cliente_evento_sensibilidade`).**
  A sensibilidade a eventos medida na rotina noturna do perfil e mostrada na ficha. Só na nuvem e só com o módulo ligado;
  a tabela entra como SO_NUVEM no `sync-daemon.mjs` (o `.exe` do próximo corte leva junto).

- **Perfil do cliente F2 — o calendário de eventos da loja (19/11; mig 461 SÓ NUVEM — `evento_loja`,
  `calendario_loja_dia`).** Delivery › Clientes › Calendário de eventos (rotas `/calendario-da-loja`), a regra fixa de
  feriados e datas, os eventos da loja e a cópia por loja e dia na rotina noturna do perfil. Tudo só na nuvem e só com o
  módulo "Perfil do cliente" ligado; as duas tabelas entram como SO_NUVEM no `sync-daemon.mjs` (o daemon mudou: o
  `.exe` do próximo corte leva junto, como já leva o da F1a). Junto, a F3 parte 1 ("mexe na loja?" no calendário, só
  leitura) e o resto da F1c (as escolhas na entrada do cardápio e a palavra PRIVACIDADE no WhatsApp), que não entraram
  no #1177.

- **Perfil do cliente — o gatilho dos totais não espera a trava do cadastro (19/11; mig 460 NOS DOIS LADOS; ERR-539).** A
  função da 458 pega o cadastro com skip locked (feita por um diagnóstico errado do deadlock do CI — ERR-539; inofensiva). No servidor da loja
  entra com o `.zip`, junto da 458.

- **Perfil do cliente F1b + F1c (API) + F6 — a ficha na tela, as escolhas do cliente e o cartão do atendente (19/11; SEM
  migration).** A ficha em gaveta em Delivery › Clientes; `/publico/cardapio/:token/cliente/privacidade`; o `cartao` no
  `ver_pedido` (instruções .f33) e a trava na saída do robô. Tudo só na nuvem (cardápio, robô e Clientes moram lá) e só
  com o módulo "Perfil do cliente" ligado; no `.zip` só por acompanhar o código. Junto: o cartão do cliente no caso da
  Central (F6b), as três escolhas desmarcadas logo depois do código do WhatsApp na entrada do cardápio e a palavra
  PRIVACIDADE no WhatsApp (API oficial e Evolution, antes do robô; só com o módulo ligado) — também só na nuvem.

- **Perfil do cliente F1a — a base: o cálculo e a ficha pela API (19/11; mig 459 SÓ NUVEM — `cliente_perfil`,
  `cliente_escolha`, `cliente_declarado`, `perfil_cliente_execucao`).** Módulo ativável "Perfil do cliente" (nasce
  desligado); a rotina da manhã calcula o perfil dos clientes diretos de cada empresa com o módulo ligado. As quatro
  tabelas = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou → o `.exe` do próximo corte leva junto); o servidor da loja não
  tem o módulo (CLOUD_ONLY).

- **Perfil do cliente F1-0 — campanha só para cliente direto e totais do cliente sempre certos (19/11; mig 458 NOS DOIS
  LADOS; ERR-535 e ERR-536).** A regra de quem recebe campanha passa a excluir quem pediu só pelo iFood/99 (só nuvem). A
  mig 458 põe em `pedido_externo` os gatilhos que recalculam os totais do cliente ao cancelar, trocar o cliente do pedido
  ou apagar — no servidor da loja ela entra com o `.zip` (a parte única de correção roda só na nuvem). Sem tabela nova.

- **3ª rodada de segurança — "Sair" encerra a sessão no servidor (19/11; mig 457 NAS DUAS PONTAS — `sessao_encerrada`, sem
  `tenant_id`, fora do sincronismo; R3-01, ERR-534).** O servidor da loja também emite e confere os tokens dele: a migration,
  o guarda, o tempo real e a tela (que no servidor da loja passa a chamar `/auth/logout` com o Bearer ao sair) vão no
  `.zip`. O daemon não muda → sem `.exe`.
- **3ª rodada de segurança — o pedido público do cardápio (19/11; SEM migration; R3-H01 e R3-H02, ERR-316 e ERR-533).** A
  credencial de "Sua conta" só volta a quem provou quem é (a credencial do mesmo cliente ou o WhatsApp do robô), no
  fechamento do pedido e no reenvio; a quantidade de cada item só inteira de 1 a 9.999 (a negativa virava desconto). O
  cardápio online roda na nuvem — no `.zip` só por acompanhar o código.

- **A nota do pedido pelo formulário do WhatsApp oficial (19/11, fase A2; mig 456 SÓ NUVEM — `whatsapp_flow`).** A DMS
  cria e publica o formulário "Avaliar pedido" na conta da loja; o "Tudo certo 👍" do "Chegou tudo certo?" vira o convite
  com o botão; a resposta grava a nota pelo caminho da página. Tudo só na nuvem; `whatsapp_flow` = SO_NUVEM no
  `sync-daemon.mjs` (o daemon mudou → o `.exe` do próximo corte leva junto); o cartão do ajuste vai no `.zip`.

- **Atendente: o último pedido para repetir com a data (19/11; SEM migration; instruções .f32).** `ultimoPedido.comoFalar`
  e `canceladosDepois` no `ver_pedido` ("o último que chegou a sair"). O robô roda na nuvem — no `.zip` só por
  acompanhar o código.
- **Pedido agendado — os 2 achados do vigia de código (19/11; SEM migration; ERR-531, ERR-532).** (1) O aceite automático do
  Delivery saiu de dentro do `ingest` para `aceitarSeAutomatico` (mesma regra; todos os canais passam por ele como antes): o
  agendado com limite grava sem o aceite, confere o limite da janela e só então é aceito — antes, o pedido que estourava a
  janela recebia "encheu" e seguia na cozinha. (2) O horário que não existe volta 400, não 500. O `ingest` também roda no
  servidor da loja → vai no `.zip`.

- **Pedido agendado — D4c (19/11; SEM migration).** O atendente virtual agenda pelo WhatsApp: com a loja fechada pergunta o
  horário com os livres, marca o horário no pedido (`mexer_no_pedido` › `agendar`), só o Pix quando a loja tem o Pix online
  (o código sai sozinho ao registrar), o horário no resumo, mudar o horário e cancelar o agendado já registrado pela
  conversa (com a confirmação do cliente); instruções .f31 (a seção só com "Aceitar pedido agendado"
  ligado). O robô roda na nuvem — no `.zip` só por acompanhar o código; nada muda no servidor da loja.

- **Pedido agendado — D4b (19/11; SEM migration).** Mudar o horário (cliente pela página do pedido até o preparo; loja pela
  gaveta do painel), o cancelamento do cliente só antes do preparo, o aviso "horário mudou" e a pergunta dos agendados para
  depois ao fechar o turno do delivery (G8). O painel e o fechar turno também rodam no servidor da loja → vão no `.zip`.

- **Pedido agendado — D4a (19/11; protótipo `mockups/regem-atendente-alergenos-agendado.html`, parte 2; mig 455 NAS DUAS
  PONTAS — `cardapio_config.agendado_*` e `pedido_externo.agendado_preparo_avisado_em`).** Os ajustes em Cardápio digital ›
  Encomenda (nasce desligado), o "Para quando?" com o dia e as janelas de 15 min no cardápio online, o recebimento só Pix
  com o limite por janela, o cartão "Agendado" no KDS com o começo no tempo de entrega/retirada, a situação "Agendados" no
  painel e os avisos (confirmação no aceite; o "em produção" pela rotina da nuvem). Colunas novas em tabelas que já
  sincronizam (sem tabela nova; o daemon não muda) → a migration, o KDS e o painel vão no `.zip`.

- **Localização da loja pelo atendente virtual (18/11, D5; SEM migration; só nuvem).** A linha `LOCAL: loja` do robô vira o
  alfinete do mapa no WhatsApp, depois do endereço escrito (instruções .f30). O robô só roda na nuvem → vai no `.zip` sem
  efeito na loja.

- **Print de ajuda do atendente virtual (18/11, D3; SEM migration — usa `robo_config.print_ajuda` da 442; só nuvem).**
  "Mandar print de ajuda" em Atendimento › Fotos do cliente (nasce desligado), as seis imagens em `public/ajuda/` e a
  linha `PRINT:` do robô virando a imagem do passo no WhatsApp (instruções .f29). O robô só roda na nuvem → vai no `.zip`
  sem efeito na loja.

- **Alérgenos do cardápio (18/11, D2 do atendente; protótipo `mockups/regem-atendente-alergenos-agendado.html`, A1–A9;
  mig 454 NAS DUAS PONTAS — `item_estoque.alergenos`, `produto.alergenos_ajuste`, `cardapio_config.alergenos_cautela`).**
  O grupo "Alérgenos e restrições" na gaveta do insumo (Estoque › Produtos), a aba "Alérgenos" em Cadastros › Cardápio
  (conferência e gaveta do produto, com a herança pela ficha técnica e o ajuste à mão), o cartão no produto, o selo
  "S/ glúten"/"S/ lactose" que contradiz recusado (A6), a frase de cautela em Delivery › Configurações › Cardápio, o bloco na
  página do produto do cardápio online e o campo `alergenos` na busca do robô (instruções .f28). Colunas novas em tabelas
  que já sincronizam (sem tabela nova; o daemon não muda) → a migration e as telas vão no `.zip`; o servidor da loja sem o
  `.zip` segue sem as colunas (o cardápio online é da nuvem).

- **A nota do pedido pelo cliente (18/11, fase A1 do protótipo `mockups/regem-avaliacao-pedido.html`; mig 453 SÓ NUVEM —
  `pedido_avaliacao` e `robo_config.nota_*`).** "Como foi o pedido?" na página do pedido (`/r/…`) depois da entrega, a
  nota baixa vira caso "Avaliação" no Atendimento, Delivery › Avaliações (no servidor da loja, a tela pede à nuvem) e o
  ajuste "Pedir uma nota depois da entrega" (nasce desligado); o link do Google só na nota 5; o "Chegou tudo certo?" passa
  a barrar também o Anota Aí. `pedido_avaliacao` = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou → o `.exe` do próximo
  corte leva junto); a tela nova e a rota da loja vão no `.zip`.

- **O prazo da IA da empresa passa a ser TOTAL (18/11, ERR-525; SEM migration; só nuvem).** `IaEmpresaService` manda ao SDK da
  Anthropic o sinal do prazo total junto do `timeout` de cada tentativa: com `maxRetries: 1`, "15 s" chegava a ~30 s (o
  robô, a foto, o copiloto e o Mister esperavam o dobro). A IA só roda na nuvem → vai no `.zip` sem efeito na loja.

- **O motivo de não ler o gasto por modelo, na tela (18/11, G3b; mig 451 SÓ NUVEM — `whatsapp_gasto_leitura.modelos_erro`).**
  O "De onde veio" de WhatsApp › Uso e gasto diz "Não consegui ler o gasto por modelo na Meta" com o motivo, e a recusa
  só do custo cai para as entregues. Só nuvem → vai no `.zip` sem efeito na loja.

- **Mister com o jeito do atendente — versão 4 (18/11; protótipo `mockups/regem-mister-jeito-memoria.html`).** Entrega 1
  SEM migration (#1134, #1136, #1137: as consultas juntas, o formato e a reação do WhatsApp, as conversas anteriores);
  **M4a** mig 447 SÓ NUVEM (#1145: o perfil e o jeito da empresa em Mister › "Jeito e memória"); **M4b** mig 449 SÓ NUVEM
  (#1147, `mister_memoria`: "O que o Mister sabe", a ferramenta `lembrar` e a lista com Anotar, Mudar e Esquecer); **M4c**
  SEM migration (#1150: os avisos escritos pelo Mister, um ajuste por grupo, nascendo desligado); **M4d parte 1** mig 452
  SÓ NUVEM (#1153, `mister_vigia`: o "fica de olho" num pedido e o lembrete, nascendo desligado); **M4d parte 2** SEM
  migration (o "fica de olho" no caixa, na impressora e no canal). Tudo só na nuvem → vai no
  `.zip` sem efeito na loja; `mister_memoria` e `mister_vigia` = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou → o `.exe`
  do próximo corte leva junto).

- **Mister versão 5, M5a: a foto (e o PDF) que a equipe manda ao Mister, lida pelo DMS Graph (19/11; SEM migration;
  nasce DESLIGADO).** Com `MISTER_MIDIA=1` no `regem-api` (o dono liga) e a empresa ligada ao DMS Graph, a foto vai ao
  Graph (a IA da empresa de reserva, recurso `mister_foto`), o que ela mostra vira a pergunta e a resposta abre com
  "📷 Vi: …"; boleto e nota seguem pelos documentos. A legenda da foto passa a ser lida. Tudo só na nuvem (o Mister e o
  Graph não sobem na loja) → vai no `.zip` sem efeito na loja. **M5b (19/11, SEM migration):** a nota de voz vai à
  `ouvir_audio` do DMS Graph (contrato 1.1.0; o dono clica "Implantar" no Graph); a transcrição vira a pergunta e a
  resposta abre com "🎧 Entendi"; inaudível, franquia, acima de 3 min e AMR têm frase própria. Só nuvem → sem efeito na loja.
  **M5b.2 (19/11, só tela):** o quadro "Fotos e áudios · DMS Graph" em Mister › IA e uso (a franquia do mês); vai no
  `.zip` sem efeito na loja (a tela do Mister é da nuvem). **M5d.1 (19/11, sem migration):** o gráfico do insumo com o
  desenho novo na página, na imagem e no PDF (azul-marinho, a maior em dourado) — nuvem; vai no `.zip` sem efeito na loja.
  **M5d.2 (19/11, sem migration):** "me mostra em gráfico" — a consulta `mostrar_grafico` (dia, hora, canal, mais
  vendidos), a imagem antes do texto, nascendo desligada em `MISTER_MIDIA`; só nuvem → vai no `.zip` sem efeito na loja.
  **M5e (19/11, mig 462 SÓ NUVEM — o servidor da loja pula):** o resumo com "📄 PDF" e "📊 Ver gráficos", o PDF do resumo,
  a página do link com abas, o "📄 PDF" e o "🔗 Ver no link" do gráfico da conversa e o ajuste "Como mandar o resumo"; nasce
  desligado em `MISTER_MIDIA`; só nuvem → vai no `.zip`
  sem efeito na loja. **M5c (19/11, a coluna na mesma mig 462; Graph #7):** a resposta em áudio (a nota de voz depois do
  texto, quando a pergunta veio por áudio e "Responder em áudio" está ligado); só nuvem → vai no `.zip` sem efeito na loja.

- **O DMS Graph lê a foto do cliente, com a IA da empresa de reserva (18/11, G5a — só o servidor; mig 450 SÓ NUVEM —
  `graph_ligacao`, `graph_clique_pedido`; nasce DESLIGADO).** Com `GRAPH_LIGADO=true` no `regem-api` e a empresa ligada
  pelo clique do presidente, a foto que o cliente manda no WhatsApp vai primeiro ao DMS Graph (porta MCP) e a IA da
  empresa fica de reserva, nos mesmos 15 s; o pacote comum sobe para a 0.11.0. Tudo só na nuvem (a leitura da foto e o
  clique não sobem na loja) → vai no `.zip` sem efeito na loja: as duas tabelas = SO_NUVEM no `sync-daemon.mjs` (o
  daemon mudou → o `.exe` do próximo corte leva junto). **G5b (as telas, protótipo aprovado 18/11):** o cartão "DMS
  Graph" em Delivery › Configurações › Integrações, a página `/integracoes/graph/volta` e a linha "Quem lê as fotos
  agora" em Fotos do cliente; `GRAPH_EMPRESAS` (opcional) limita o piloto às empresas da lista. Só nuvem, sem efeito na loja.
  **GR-8 (19/11, sem migration):** `PATCH /empresas/cnpj` (só o presidente, só na nuvem) — a empresa sem CNPJ informa uma
  vez, na janela do DMS Graph. Só nuvem, sem efeito na loja.

- **Poller do iFood: o tempo de cada parte no log (18/11; SEM migration).** "polling X ms, gravação Y ms, confirmação Z
  ms" na linha de cada volta com eventos. Só medida; o poller roda só na nuvem → vai no `.zip` sem efeito na loja.

- **O gasto estimado da conta cobrada por parceiro, o Mister do gasto e o custo da campanha (18/11, G3; mig 448 SÓ NUVEM —
  `whatsapp_gasto_leitura.fonte_do_custo`).** A leitura do gasto estima o custo pelo preço publicado da Meta quando ela não
  mostra o custo da conta; a ferramenta "gasto do WhatsApp" do Mister; o custo da campanha em Delivery › Marketing. Tudo só
  na nuvem → vai no `.zip` sem efeito na loja.

- **Mister › Resumo: "Boletos e notas por foto" (18/11; SEM migration).** A linha do protótipo, com o estado que o
  servidor diz (em breve, desligado, precisa da chave de IA ou ligado). Só nuvem → vai no `.zip` sem efeito na loja.

- **Mister: o arquivo do ponto do mês (18/11, M3e parte 2; SEM migration).** O 12º aviso: no dia 1 às 06:00 da loja, o
  espelho do mês anterior em PDF ao presidente, com "Enviar ao contador" (o MESMO envio da tela, pelo WhatsApp da loja) e
  "Ver antes". Tudo só na nuvem (o agente e os avisos não sobem na loja) → vai no `.zip` sem efeito na loja; o daemon
  não mudou.
- **Os alertas de gasto do WhatsApp oficial pelo Mister (18/11, G2; mig 446 SÓ NUVEM — `mister_aviso_regra.valores`).**
  Dois avisos novos em Mister › Avisos e relatórios ("Gasto do WhatsApp oficial", com até 10 valores, nasce desligado; e
  "Atendimento grátis perto do fim", nasce ligado) e o cartão "Alertas de gasto deste mês" em WhatsApp › Uso e gasto. Tudo
  só na nuvem → vai no `.zip` sem efeito na loja (o Mister não roda no servidor da loja).

- **Mister: o recado no mural pela conversa (18/11, M3g parte 2; mig 444 SÓ NUVEM — `mister_recado`).** "Escreve um
  recado pro mural…": o Mister mostra o texto e pergunta, com "Publicar" e "Mudar o texto"; o "Publicar" publica pelo
  MESMO serviço da tela do Mural & clima, uma vez só, em nome de quem pediu. Tudo só na nuvem → vai no `.zip` sem efeito
  na loja (o comunicado desce pelo sync de sempre): `mister_recado` = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou →
  o `.exe` do próximo corte leva junto).
- **WhatsApp › Uso e gasto (18/11, G1 do protótipo `mockups/regem-whatsapp-gasto.html`; mig 445 SÓ NUVEM —
  `whatsapp_gasto`, `whatsapp_gasto_modelo`, `whatsapp_gasto_leitura`).** A nuvem lê na Meta, a cada 30 minutos, o gasto
  de cada conta oficial (`pricing_analytics`; na primeira vez, os 12 meses) e o gasto por modelo (de 3 em 3 horas); a tela
  nova WhatsApp › Uso e gasto (botão na tela de WhatsApp, só o presidente) mostra o mês, por tipo, por dia, de onde veio, a
  franquia de 1.000 do atendimento de cada número e os meses anteriores. Tudo só na nuvem → vai no `.zip` sem efeito na
  loja: as três tabelas = SO_NUVEM no `sync-daemon.mjs` (o daemon mudou → o `.exe` do próximo corte leva junto).

- **Atendimento sem as linhas "Too Many Requests" empilhadas: chave própria por peça do caso, o 429 em português e as
  leituras do caso só com a aba à vista (18/11; ERR-514; só tela, SEM migration) → vai no `.zip`.**

- **Mister: o link para encaminhar um relatório a quem não tem usuário (18/11, M3c; mig 443 SÓ NUVEM —
  `mister_link_publico`; nasce DESLIGADO).** Com `MISTER_LINK_PUBLICO=1` no `regem-api` (o dono liga), o presidente pede
  na conversa e o Mister devolve um endereço `/m/r/<código>` que abre sem login: a FOTO do relatório do insumo (só
  leitura, 7 dias, com "Baixar PDF"), na auditoria ao criar, ao abrir pela primeira vez e ao cancelar ("cancela os
  links"). Tudo só na nuvem → vai no `.zip` sem efeito na loja: `mister_link_publico` = SO_NUVEM no `sync-daemon.mjs`
  (o daemon mudou → o `.exe` do próximo corte leva junto). Na tela: os rótulos do gráfico de colunas deixam de se
  encostar em tela estreita (Relatórios e o relatório do Mister).

- **Atendente virtual: fotos do cliente (17/11; mig 442 SÓ NUVEM — `robo_config.fotos_ler`/`print_ajuda` e
  `robo_foto_lida`; nasce DESLIGADO).** "Ler as fotos que o cliente manda" por loja (Delivery › Configurações ›
  Atendimento › "Fotos do cliente"), até 5 fotos lidas por cliente por dia e "📷 O que a foto mostra" no caso. Antes,
  #1104: as respostas formatadas no WhatsApp (instruções .f25), a reação e os balões (`ROBO_BALOES=1`). Tudo só na nuvem
  → vai no `.zip` sem efeito na loja: `robo_foto_lida` = SO_NUVEM no `sync-daemon.mjs`.

- **Mister: a nota do fornecedor por foto (17/11, M3b parte 2; mig 441 SÓ NUVEM — `mister_de_para` e
  `mister_documento.recebimento_id`; nasce DESLIGADO).** Com `MISTER_NOTAS=1` (além do `MISTER_DOCUMENTOS=1`) no
  `regem-api` (o dono liga), a foto da nota do fornecedor vira conversa: cada item vai a um insumo (a sugestão pela
  descrição, a memória do fornecedor, "Cadastrar novo", "Fora do estoque"), a unidade que não converte é perguntada ("1 KG
  tem quantos pacote?"), e o resumo pede o "Lançar": a entrada pelo MESMO recebimento da tela e as contas a pagar pelo
  total da nota, uma por parcela. → vai no `.zip`: o `RecebimentoService.confirmar` ganhou a opção `semConta` (sem efeito
  na loja) e `mister_de_para` = SO_NUVEM no `sync-daemon.mjs`.

- **APK "Regem Entregador" 0.1.0+19 — GERADO em 07/12/2026 22:07 a pedido do dono (17/11, revisão do app; SEM migration,
  nada no servidor).** A fila offline não perde entrega (ERR-507), a sessão vencida volta ao login sem descartar a fila (ERR-508),
  prazo de 20 s nas chamadas, a lista se atualiza sozinha (30 s e ao voltar ao app), um envio de GPS por vez, dinheiro com
  vírgula, o nome "Regem Entregador", a lanterna no leitor; e, de depois de 17/11, o texto "ligar para a central" também na 99
  (#1599) e a saída da logo e do rótulo do Delivery Direto (#1643). **A chave (decisão do dono, 07/12): a mesma de teste deste
  PC** (`CN=Android Debug`, SHA-256 `5a88c94f6f02787c4debc62aa33cf2646753c7944fee3534679c317e83ee88e4`, a registrada e
  "Verificada" no Play Console › Verificação de desenvolvedor Android desde 24/09) — instala POR CIMA do 0.1.0+18 sem perder a
  fila offline; a chave própria fica para quando o app for para a Play. Gerado de uma worktree da `origin/main` `ccdd8ead`
  (o app igual ao da `901a2964`, conferido com `git diff`) por `flutter build apk --release` (365 s); `flutter analyze` só
  com os 5 avisos antigos (`info`); `flutter test` 10 de 10. `apksigner verify`: esquema v2, 1 assinante, a chave acima;
  `aapt2`: `com.dmsregem.regem_entregador`, versionCode 19, versionName 0.1.0, "Regem Entregador". 66,5 MB (69.761.049
  bytes), SHA-256 `454b654c62403ef531f0f8c099e57664cf6bee65488bae64107f10a382194178`. Caminho (o padrão do Flutter, no lugar
  do 0.1.0+18): `C:\Regen\app-entregador\build\app\outputs\flutter-apk\app-release.apk`.

- **Mister: o PDF do boleto lançado, com o código de barras (17/11, M3a parte 4b; SEM migration; só NUVEM).** "Ver o PDF"
  na conversa (no lançamento e no aviso de vencimento) e na gaveta da parte "Documentos": o que foi lido, de onde veio
  cada campo, a linha digitável e o código de barras desenhado (ITF, o padrão da FEBRABAN). Pela conversa, o arquivo sobe
  à Meta e vai pelo número do Mister (ou pelo Evolution). E o **Pix copia e cola impresso** no boleto: a IA transcreve, o
  CRC16 confere, vai na mensagem seguinte do aviso de vencimento e no PDF. A tela da loja vem no `.zip`, sem efeito lá.

- **Contas a pagar: pagar e estornar uma vez só (17/11, ERR-506; SEM migration) → vai no `.zip`** (a tela do Financeiro
  da loja usa o mesmo serviço). Dois "pagar" (ou dois "estornar") ao mesmo tempo lançavam a saída do caixa em dobro; agora
  a troca condicional da situação vem antes do lançamento.
- **Mister: o boleto perto de vencer com o "Já paguei" (17/11, M3a parte 4a; SEM migration; só NUVEM).** Aviso novo em
  Avisos e relatórios › "Documentos e dinheiro": às 9h da loja, 3 dias antes e no dia (ou 1 dia antes, ou só no dia), ao
  WhatsApp do presidente com a linha digitável e o botão "Já paguei" (dá baixa pelo mesmo pagar da tela, com "Desfazer");
  o vencido e não pago lembra uma vez. Vale com os avisos ligados (`MISTER_AVISOS_LIGADOS`) e os boletos por foto.

- **KDS pela TV box (token do aparelho): o cabeçalho mostra o nome do aparelho e o IP com que ele chegou ao servidor
  (17/11, pedido do dono; SEM migration; nada gravado) → vai no `.zip`** (a fila do aparelho e a tela do KDS são do
  servidor da loja). `GET /producao/aparelho/fila` ganha o campo aditivo `aparelho: { nome, ip }`; com pessoa logada, nada muda.

- **Etapa do produto: "até 1" é escolha única, o máximo trava e a obrigatória segura o "Adicionar" no PDV, na mesa e no garçom
  (17/11; ERR-505; só tela, SEM migration) → vai no `.zip`.**

- **PDV · Balcão: cartões grandes por padrão, "Compactos" por pessoa, e a ordem do "Organizar" gravada de verdade (17/11;
  ERR-504; SEM migration) → vai no `.zip`** (a tela e a rota das preferências são do servidor da loja).
  - O cartão grande: 6 por linha no monitor, foto 4:3, nome de 17 px, preço em destaque; "Compactos" ao lado do "Organizar".
  - O DTO das preferências aceita a ordem das categorias e o tamanho dos cartões (antes descartava a ordem).

- **PDV · Balcão: o cartão do produto com a foto em cima e a janela das etapas larga com a foto de cada opção (17/11, pedido
  do dono; SEM migration) → vai no `.zip`** (a tela e a leitura do produto são do servidor da loja).
  - O cartão: foto grande em cima (ou o ícone), nome em destaque, preço no pé; o painel do pedido não mudou.
  - A janela das etapas larga, opções em grade, a foto da opção (a do cadastro da opção; senão, a do produto do código).

- **Mister: o boleto e a conta por foto (17/11, M3a partes 1 e 2; mig 439 `mister_documento` SÓ NUVEM; nasce DESLIGADO).**
  Com `MISTER_DOCUMENTOS=1` no `regem-api` (o dono liga), o presidente manda a foto ou o PDF do boleto ao WhatsApp do
  Mister e ele lança nas contas a pagar (sozinho, com "Desfazer", só o boleto que confere de fornecedor cadastrado; o
  resto pergunta). Só NUVEM: vale com o merge. O `.zip` leva o código sem efeito na loja e a classificação
  `mister_documento` = SO_NUVEM no `sync-daemon.mjs` (a loja não pede a tabela).
  - **Parte 3 (mig 440 `mister_conversa_config` SÓ NUVEM):** o ajuste por empresa em Mister › Avisos e relatórios ›
    Conversa ("Lançar boletos por foto": ligado e "sozinho / pergunta antes"); a foto ruim pede outra foto OU o valor e o
    vencimento, e o texto da pessoa completa ("vence dia 30, 480 reais" → "Lanço assim?"); a parte "Documentos" com a
    gaveta e o "Desfazer o lançamento"; "Financeiro › Contas a pagar" no menu. `mister_conversa_config` = SO_NUVEM no
    daemon. A tela da loja vem no `.zip`, sem efeito lá (o Mister é só da nuvem).

- **Vias impressas: "SENHA 5 - BALCÃO", o canal embaixo da senha no delivery, caixa alta e o cupom maior (16/11, pedidos do
  dono; SEM migration) → vai no `.zip`** (quem imprime é o servidor da loja).
  - A senha por extenso em todas as vias; no cupom do delivery, a senha no alto e o canal ("iFood 6214") logo abaixo.
  - O cardápio próprio sai "Regem". Adicional e observação em maiúsculas.
  - "Tamanho do cupom inteiro" por perfil: o caixa 1 passo maior (~+40%), a produção 2 (o dobro), até o Grande.

- **Totem em dinheiro: o ícone em todos os PDVs, o "pronto e não pago" e a via "PAGO NO CAIXA" (16/11, pedidos do dono; SEM
  migration) → vai no `.zip`** (o PDV e a impressão da loja são do servidor da loja).
  - Ícone com a contagem desde a chegada do pedido; o clique abre Retirada / Encomendas; vermelho com pronto e não pago.
  - O "avançar" não conclui o totem em dinheiro não pago. O totem pago no totem sai só com a produção.
  - A via do caixa do dinheiro só depois do pagamento, com "PAGO NO CAIXA" e a forma cobrada.

- **PDV · Balcão sem o "Todos": abre na primeira categoria (16/11, pedido do dono; só tela, sem migration) → vai no `.zip`**
  (a tela da loja vem nele).
  - A barra de categorias perde o "Todos"; a tela abre na primeira categoria com produto, na ordem do "Organizar".
  - O produto de subcategoria aparece na categoria de cima; o sem categoria ganha a pílula "Sem categoria".

- **O atendente responde uma vez por vez — fim da "conversa picotada" (16/11, pedido do dono; SEM migration).** O cliente
  que manda outra mensagem enquanto a resposta é preparada recebe UMA resposta, que considera tudo: a velha é segurada e
  tudo vai de novo ao robô. Instruções `.f24`. Só NUVEM (o atendente é da nuvem): vale com o merge; `ROBO_SEGURAR_MS=0`
  desliga. O `.zip` leva o código sem efeito na loja.

- **KDS: o cartão cancelado sai pelo "Ciente" (botão ou senha + Enter); a senha vai no cartão que anda; adicionais e
  observação em caixa alta (16/11, pedido do dono; SEM migration) → vai no `.zip`** (a tela e o servidor da loja).
  - Antes, o cancelado ficava 30 min preso, sem botão, e o Enter da senha dizia "não está na fila".

- **Empresa inativa há 2 meses é desligada — a loja e as integrações (16/11, decisão do dono; SEM migration; nasce
  DESLIGADA).** Com `DESLIGAR_INATIVAS=1` na nuvem (o dono liga), uma rotina diária desliga a empresa sem nenhum sinal de
  uso há 60 dias: ação de uma pessoa, batida do servidor da loja, sinal de aparelho, venda, ou ação da distribuição
  sobre ela. Quem paga e a própria Regem nunca entram.
  - A empresa fica `bloqueado` (o mesmo estado do "Revogar" do console; volta pelo "Liberar") e as integrações ligadas
    dela são desligadas — credencial e configuração ficam, nada é apagado.
  - Fica o registro `desligou_por_inatividade` na auditoria do console, com os dias, o último sinal e quais integrações
    estavam ligadas.
  - Só NUVEM (as tabelas da distribuição são de lá): vale com o merge e a variável; o `.zip` leva o código sem efeito na
    loja.

- **Console › Licenças: o "Revogar" desliga também as integrações, e o "Liberar/Renovar" religa as mesmas (16/11,
  ERR-501, decisão do dono; SEM migration).** O bloqueio sozinho não parava as rotinas dos canais: a empresa revogada
  seguia recebendo pedidos que ninguém podia aceitar. Agora o "Revogar" desliga as integrações ligadas dela e guarda
  quais; o "Liberar/Renovar" religa as que o "Revogar" e a rotina de inatividade desligaram (a que a loja tinha desligado
  por conta própria fica como está). Credencial e configuração ficam. Empresa inexistente responde "Empresa não
  encontrada." em vez de um "ok" sem efeito.
  - Só NUVEM: vale com o deploy.

- **O aceite de pedidos não trava com o pedido que falha sempre (16/11, ERR-493; sem migration) → vai no `.zip`** (o
  aceite no servidor da loja); o resgate da nuvem vale com o deploy.
  - As duas primeiras falhas de um pedido tentam de novo no ciclo seguinte, como hoje.
  - A partir da terceira seguida, ele sai do lote por 2, 4, 6… minutos (teto de 10) e segue "novo" no painel.
  - O lote passa a ter ordem: quem espera há mais tempo primeiro; o parado há mais de 12 h por último.

- **O iFood sem login na ponte do chat avisa gente (16/11, ERR-497; SEM migration) → ponte 0.7.8 vai no próximo `.exe`.**
  No 1º dia da ponte no servidor da loja o iFood dela caiu para o login e ficou mais de duas horas sem ninguém saber.
  - **Nuvem (vale com o merge):** o aviso "iFood ou 99 desconectado" do Mister abre também com o chat do iFood sem ninguém
    respondendo e pedido em andamento; vai ao gerente pelo WhatsApp e à tela da loja, com onde clicar.
  - **Ponte 0.7.8 (só no `.exe`; o `.zip` não leva a ponte):** sem login por 1 minuto, mostra a janela do iFood sem tomar
    o teclado, pisca na barra de tarefas e solta o aviso do Windows; insiste a cada 10 minutos. O diagnóstico anota a
    chamada sem resposta e a recusa do iFood.
  - **Antes de gerar o `.exe`:** a prova de tela da ponte (a janela aparece sem virar a janela ativa; o aviso do Windows
    sai) — `REGEM_PONTE_LOGIN_CONFIRMAR_MS` e `REGEM_PONTE_LOGIN_REPETIR_MS` encurtam os prazos.
  - **Também na 0.7.8 (20/11, ERR-543; sem migration):** "Responder pela 99 neste PC" passa a vir LIGADO com a 99 aberta
    no PC da ponte — de onde a 99 está aberta sai a resposta, como no iFood. O servidor da loja, que estava só lendo a 99,
    passa a responder ao atualizar (os avisos com mais de 30 min são cancelados antes: nada velho sai). Até o `.exe`, na
    loja: menu do ícone da ponte › marcar "Responder pela 99 neste PC". A faixa do Atendimento e Equipamentos já dizem
    onde ligar (vale com o deploy da tela).
  - **Também na 0.7.8 (21/11, ERR-556; sem migration):** o diagnóstico guarda a frase exata da 99 quando a conversa não
    abre (`conversa_99_nao_abriu`) e os erros do chat dela (`im_99_falhou`, só o código). **A correção principal é da nuvem
    e vale com o deploy, para a ponte 0.7.7 da loja:** com o pedido aberto, a mensagem da 99 que não saiu volta para a fila
    e tenta de novo a cada 2 min por até 30 min; o Atendimento avisa que o chat da 99 não está abrindo.

- **Cardápio Web: o pedido despachado ou finalizado no painel de lá anda no Regem (16/11, ERR-496; sem migration).** Das
  12 situações da API do Cardápio Web, três não eram traduzidas: `released` (liberado para a saída) passa a virar
  despachado, `waiting_to_catch` (liberado para a retirada) vira pronto e `closed` (finalizado) vira concluído. Antes o
  pedido ficava parado na situação em que estava.
  - Só NUVEM (a rotina e o aviso do Cardápio Web rodam lá): vale com o deploy; o `.zip` leva o código sem efeito na loja.

- **Cardápio Web: o pedido do iFood que ele também devolve não entra quando o iFood está ligado direto no Regem (16/11,
  decisão do dono; sem migration).** A consulta do Cardápio Web devolve os pedidos que ele recebeu do iFood; a loja com o
  iFood ligado no Regem e dentro do Cardápio Web receberia o mesmo pedido duas vezes e viraria duas vendas. Com o iFood
  direto ligado na mesma loja (ou sem loja), a cópia não entra; o pedido que já tinha entrado segue sendo acompanhado; o
  resto do Cardápio Web (cardápio, portal, extensão do WhatsApp) entra como sempre. Não aconteceu em nenhuma loja.
  - Só NUVEM: vale com o deploy.

- **O atendente lê a foto que o cliente manda no WhatsApp (16/11, pedido do dono; SEM migration; nasce DESLIGADO).** Com
  `ROBO_FOTOS_IA=1` na nuvem (o dono liga), a foto que o contexto não reconheceu como comprovante vai a um modelo de visão,
  pela porta da IA da empresa (recurso `foto_do_cliente` no medidor), e o atendente recebe o que ela mostra.
  - Comprovante: cai no caminho do comprovante (as mesmas respostas).
  - Print da tela do cardápio com erro ou dificuldade: o atendente explica o que a tela diz e o próximo passo.
  - Foto do pedido recebido (errado, faltando): acolhe e chama a equipe com o que a foto mostra.
  - As instruções do atendente passam à versão `.f23` (valem já, com a leitura desligada: sem descrição, nada muda).
  - Só NUVEM (o atendente é da nuvem): vale com o merge e a variável; o `.zip` leva o código sem efeito na loja.

- **Segurança, segunda rodada da avaliação (16/11; SEM migration; só `.zip` — não toca `sync` nem `edge`).** Na NUVEM vale
  com o merge; na LOJA, com o `.zip` seguinte. O que muda no servidor da loja:
  - **O PIN só marca o ponto.** A sessão do `POST /auth/pin` (o terminal de ponto) passa a servir só para enviar a foto e
    marcar o ponto, para qualquer nível, também no servidor da loja (antes, na loja, ela abria a API inteira). Quem tem
    acesso à gestão entra com a senha. **Conferir depois de instalar:** bater o ponto pelo terminal com foto.
  - O tempo real não aceita a sessão do PIN nem a de quem foi excluído ou bloqueado.
  - O PIN confere um de cada vez por loja (em paralelo, a trava dos 10 erros deixava passar mais de 10).
  - O código do cliente no cardápio e o do cadastro: a tentativa é reservada antes de comparar; pedir código de novo
    dentro de um minuto não troca o código.
  - A exportação de clientes "Excel" sai como `.xlsx` (era `.xls`); o CSV não deixa o nome do cliente virar fórmula.
  - O guarda dos endereços que a loja cadastra recusa também as faixas especiais (NAT64, 6to4, reservadas).

- **Os avisos do sistema levam a loja do registro (16/11, ERR-494; sem migration) → vai no `.zip`** (as rotinas rodam
  também no servidor da loja); na nuvem vale com o deploy.
  - "Hora de contar o estoque", "Contagem concluída", "Compra recebida" e "Novo pedido de manutenção" saíam só com a
    empresa: numa rede de várias lojas, apareciam nas telas de todas.
  - "Etiquetas de validade" passa a ser um aviso por loja, com a conta de cada uma.
  - "Novo pedido de manutenção" passa a ser aviso de GESTÃO (decisão do dono, 16/11): saía sem tipo, caía em "loja" e
    tocava também nas telas de preparo. Agora as telas de preparo (e a loja de um KDS só) não recebem por padrão; o
    despacho, a entrega e a tela de avisos recebem — como a compra recebida e a contagem.
  - Numa empresa de uma loja só, o resto não muda.

- **A credencial antiga pode ser desligada (17/11, Hub DMS F6 P-4; SEM migration; nasce desligado; só `.zip`).** Vale na
  NUVEM, com `INTEGRACAO_ANTIGA_DESLIGADA=true` no `regem-api` (o dono liga). No servidor da loja nada muda: o
  `X-Sync-Token` do totem segue valendo lá (o código vai no `.zip` sem efeito na loja).

- **🔴 `.exe` — Mister: reiniciar o serviço de impressão pela loja (16/11, F4.4 de `docs/plano-mister.md`, a conversa 5 do
  protótipo `mockups/regem-mister.html`; sem migration).** Toca `backend/edge/sync-daemon.mjs` (o comando
  `reiniciar_impressao`) e cria `backend/edge/comando-reiniciar-impressao.mjs` → **vai no `.exe`** (a 1.30.14 tem de sair
  com `.exe`: a nuvem só oferece o reinício ao servidor que informar `APP_VERSION` ≥ 1.30.14 —
  `VERSAO_QUE_REINICIA_A_IMPRESSAO` em `mister-procedimentos.ts`; se a versão subir sem o `sync-daemon` novo, o comando
  volta "ignorado" e o Mister diz "não deu", sem quebrar nada). Na nuvem já vale: abaixo da 1.30.14 o aviso da impressora
  segue pedindo a via de teste. **Conferir no `.exe`:** o `RegemEdgeSync` (NSSM, conta do sistema) consegue
  `Restart-Service RegemEdgeImpressao` numa instalação nova.

- **O tempo real manda só o sinal no caso novo do Atendimento e na batida de ponto (16/11, ERR-495; sem migration) → vai
  no `.zip`** (o gateway roda também no servidor da loja); na nuvem vale com o deploy.
  - Antes, o caso inteiro (nome e telefone do cliente) e o comprovante do ponto (nome do colaborador, hora, NSR) iam a
    todo socket da empresa, inclusive aparelhos e perfis sem a permissão.
  - Nenhuma tela usava esse conteúdo: todas releem pela API, que confere a loja e o perfil.

## Release anterior: `1.30.14` — gerada em 16/11/2026 da `origin/main` `f7832ca0`, **SÓ `.zip`** (`regem-edge-1.30.14.zip`, 36.796.865 bytes, SHA-256 `d18ba769108d318b56ac65a995ae062a2fe2683d029b4554439d7c68521f7fa8`), conferido (preflight OK; o KDS pelo token do aparelho dentro do pacote) e assinado (v1 + v2, validade até 15/05/2027); entregue ao dono em `Documentos\Regem - release 1.30.14 (16-11)` com o `DADOS PARA PUBLICAR.txt`; publicação no console PENDENTE (o dono); sem `.exe`

- Pedido do dono (16/11): "pode gerar o .zip" — para a TV box da cozinha do Mister Burger mostrar os pedidos (ERR-489, #1068), que abre o servidor da loja.
- O corte: a `main` andava a cada 10–15 min e o `build-release.ps1` completo reprovava no preflight ("1 commit atrás"); o último passo foi pelo caminho curto (trazer a `main`, conferir que o front e a ponte não mudaram desde os builds deles, rebuildar só o backend, empacotar com o web já montado) e o MESMO preflight passou.
- O que só vai no `.exe` (Mister — reiniciar o serviço de impressão, F4.4) ficou no acumulado da 1.30.15.

### O que entrou na 1.30.14 (o acumulado desde a 1.30.13)

- **O KDS físico pelo token do aparelho mostra os pedidos (16/11, a TV box da cozinha do Mister Burger; SEM migration;
  não mexe no `sync-daemon`; ERR-489).** O KDS aberto com `?token=` (sem pessoa logada) ficava "online" e VAZIO: a tela
  relê a fila a cada pedido novo e a rota da fila só aceitava login. Agora a fila, o avanço e o "Visto" têm rotas do
  aparelho (`/producao/aparelho/*`, `X-Device-Token`), com a empresa, a loja e o KDS tirados do token. Na NUVEM com o
  merge. **No `.zip` 1.30.14:** o mesmo no servidor da loja — é o que a TV box da cozinha abre (`https://regem.local:3001/kds`);
  até lá ela segue vazia. Nada no `.exe`.

- **A foto do catálogo enviada pela loja sobe para a nuvem mesmo com imagens de fora no cadastro (16/11, ERR-490; sem
  migration) → vai no `.zip`.** A rotina só roda no servidor da loja; na nuvem nada muda.
  - Antes, o lote de 25 podia ser ocupado inteiro por imagens com endereço de outro sistema (catálogo importado), e a
    foto enviada pela loja não subia: o cardápio online ficava com a imagem quebrada.
  - Agora o lote só traz o que é arquivo local e anda em rodízio.

- **"É o servidor da loja?" num lugar só (16/11, V2 do registro; sem migration) → vai no `.zip`** (o código da API e o
  `backend/scripts/apply-all-local.mjs`, que aplica as migrations na loja).
  - As 26 comparações de `EDGE_MODE` feitas à mão viram `ehServidorLocal()`.
  - O script das migrations passa a aceitar os mesmos valores da API: "true" em qualquer caixa e "1".
  - Com o `EDGE_MODE=true` que o instalador grava, nada muda no comportamento.

- **Os cabeçalhos de segurança do app (16/11, avaliação interna; SEM migration; só `frontend/next.config.mjs`).** Na NUVEM
  com o merge: nenhuma tela pode ser embutida em outro site (menos o cardápio público `/c/...`), `nosniff` em tudo, HSTS
  só em `app.dmsregem.com` e sem `X-Powered-By`. No servidor da loja entra com o `.zip` (o front da loja usa o mesmo
  arquivo): moldura e `nosniff` iguais, SEM HSTS (a regra só vale para o endereço da nuvem). Nada no `.exe`.

- **A hierarquia no cadastro e na exclusão de colaboradores (16/11, avaliação de segurança, achados A-01 e A-02; SEM
  migration) → vai no `.zip`** (o servidor da loja roda o mesmo serviço — a falha existe lá também até o corte).
  - Gerente não cria mais colaborador com perfil de acesso do próprio nível ou acima (antes, criava um login de
    presidente escolhendo uma função de execução).
  - Gerente não exclui mais presidente nem outro gerente; ninguém exclui o próprio cadastro.
  - Nada no `.exe`.

- **O envio a endereço informado pela loja conecta no IP conferido (16/11, avaliação de segurança, achado A-05; SEM
  migration) → vai no `.zip`.** O webhook do robô de WhatsApp (o código do cliente e os avisos do pedido), o "Testar
  webhook", o aviso ao contador, a base do Open Delivery e as imagens buscadas de fora deixam de resolver o nome duas
  vezes: a conexão vai ao endereço que a trava conferiu. Para a loja nada muda na tela. Nada no `.exe`.

- **Dependências com falha conhecida, as que não mudam de versão maior (16/11, avaliação interna; SEM migration; só
  `package.json` e `package-lock.json` dos dois lados) → vai no `.zip`** (o pacote leva o `node_modules.tar` e o
  `web.tar`). Backend: `proxy-addr` 2.0.8, `node-forge` 1.4.3, `engine.io` 6.6.11, `socket.io-parser` 4.2.7, `qs` 6.14.3 e,
  por `overrides`, `body-parser` 1.20.9, `multer` 2.5.0, `js-yaml` 4.3.2 e `lodash` 4.18.1. Front: `postcss` 8.5.33,
  `nanoid` 3.3.20, `source-map-js` 1.2.2, `socket.io-parser` 4.2.7 e `lodash` 4.18.1 (por `overrides`). **Fica de fora, com
  plano próprio: o Next 14 → 15.5** (as falhas críticas do Next 14, entre elas a execução remota de código sem login em
  servidor Windows — o caso do servidor da loja; a nuvem roda em Linux) e o `drizzle-orm` 0.33 → 0.45 (a falha é de nome
  de coluna vindo do pedido, que o Regem não faz). Nada no `.exe`.

- **🔴 Next 14 → 15.5.29 e React 18 → 19.3.1 (16/11, avaliação de segurança; SEM migration; só `frontend/`) → vai no
  `.zip`, e é o motivo para cortar a 1.30.14 logo.** A linha 14 do Next não recebe mais correção; entre as falhas dela
  está a execução de código sem login num servidor **Windows** (GHSA-p293-qw3h-jr36) — o servidor da loja. A nuvem
  (Linux) atualiza com o merge. Na loja, só com o `.zip` (o `web.tar` leva o Next novo); até lá, vale separar o Wi-Fi
  dos clientes da rede do servidor (`docs/seguranca-edge.md`).
  - No código: duas páginas recebem `params`/`searchParams` do jeito novo (`/e/[token]`, `/integracoes/autorizar`);
    quatro tipos de referência; e o `inert` da Rota da cozinha, que no React 19 é booleano (ERR-486).
  - Conferido com o build, os testes do front, os 13 roteiros de tela e os cabeçalhos de segurança.
  - Nada no `.exe` (o empacotamento só usa `web/server.js` e `node_modules/next`, que não mudaram de lugar).

- **O anúncio da retirada da credencial antiga (16/11, #1054, F6 do Hub DMS; SEM migration; nasce desligado).** Só NUVEM
  na prática: os cabeçalhos `Deprecation`/`Sunset` saem no guarda da porta de integração (só da nuvem) e no guarda das
  rotas do totem, que também roda no servidor da loja — lá ele não anuncia (`ehServidorLocal()`). Os arquivos
  (`common/retirada-credencial.ts` e os dois guardas) vão junto no próximo corte, sem efeito na loja. Nada no `.exe`.

- **O envio das campanhas em rodízio e o cupom no modelo oficial (16/11, ERR-491; sem migration).** Só NUVEM (a rotina
  não roda na loja). Nada a empacotar.
  - Campanhas fora da janela ou com o teto batido não tomam mais o lote das outras empresas.
  - O botão "copiar cupom" do modelo oficial leva o código da campanha; antes sairia o texto fixo "CUPOM".

- **A landing de dentro do app (`/`) só promete o que o produto faz (16/11; só tela, sem migration).** Vale na nuvem com o
  deploy (é a página pública de `app.dmsregem.com`); acompanha o `.zip` por ser tela, sem efeito na loja.
  - Os planos e preços são os da tabela do app: 129 / 199 / 299.
  - Saem os números não medidos, o Metas L.T.D.A, "white-label" e os preços antigos; o TEF fica com "em breve".
  - O selo do plano em destaque vira "recomendado", também em Planos e assinatura.

- **O comprovante que o cliente manda no WhatsApp (16/11, pedido do dono; SEM migration).** O Regem reconhece o
  comprovante pelo contexto (sem ler a imagem), confere o pedido — consulta o provedor do Pix na hora — e responde: a
  mensagem positiva, "ainda não caiu", ou chama a equipe (pagar na entrega, cancelado, nenhum pedido com o telefone). Só
  NUVEM (o atendente é da nuvem): vale com o merge; o `.zip` leva o código sem efeito na loja.

- **O PIN do terminal de ponto, na nuvem, só abre o ponto para quem não tem o acesso online (16/11, avaliação de
  segurança, achado A-03; SEM migration).** Vale na NUVEM com o merge: o PIN de quem está com "acesso online" desligado
  gera uma sessão que só envia a foto e marca o ponto; antes, abria a API inteira com o perfil da pessoa. **No servidor
  da loja nada muda** (o PIN entra como sempre); os arquivos vão junto no próximo corte. Nada no `.exe`.

- **Estoque › Produtos › Importar — a conferência não rola mais para o lado (16/11, ERR-476; só tela, sem migration) → vai
  no `.zip`** (a tela da loja vem nele).
  - No passo 3, a lista fica em colunas quando cabe no diálogo e empilhada quando não cabe.
  - Antes, de 640 a ~704 px de tela (celular deitado), a tabela de 640 px rolava dentro do diálogo de 576.

- **A troca de 01/10 não aceita mais código da autorização por clique (16/11, avaliação de segurança, achado A-04; SEM
  migration).** Só NUVEM (a porta de integração é da nuvem): o código do clique apresentado à troca antiga é recusado sem
  ser gasto. Os arquivos vão junto no próximo corte, sem efeito na loja. Nada no `.exe`.

- **As rotinas agendadas, nuvem × loja (16/11, ERR-075; sem migration) → vai no `.zip`** (o servidor da loja roda os mesmos
  `@Cron`).
  - **Expurgo LGPD das fotos:** a loja passa a apagar só as fotos do disco dela, e a nuvem as do storage. Antes, o lado que
    não conseguia apagar zerava a referência, e o arquivo ficava órfão.
  - A referência só sai quando o arquivo saiu, e a fila vai em páginas.
  - A manutenção pendente há 15 dias roda só na nuvem, com o aviso de gestão da loja do pedido. Antes tocava no KDS de
    outra loja.
  - **Na loja, só com o `.zip`:** sem ele, o servidor da loja segue zerando a foto que é da nuvem.
  - **O alerta de estoque (ponto de pedido e validades) de cada loja nasce num lado só:** o servidor da loja calcula só a
    loja dele (`EDGE_UNIDADE_ID`), e a nuvem só as lojas sem servidor ligado. Antes os dois lados abriam o mesmo alerta, e o
    segundo esbarrava no índice do sync.
    - Na nuvem já vale.
    - Na loja, só com o `.zip`: até lá, a loja com servidor ligado calcula sozinha, como deve.
  - **🔴 `.exe` — a ordem de produção encerrada não reabre pelo sync** (V60). Toca `backend/edge/sync-daemon.mjs`
    (`ESTADOS_TERMINAIS` e `condicaoSobrescrever`).
    - A conclusão feita na loja sem internet, com a entrada no estoque, não volta mais a "pendência crítica" pela marca que
      a nuvem pôs depois. Antes, lançar de novo dobrava o estoque.
    - O envio para a nuvem já vale com o deploy.
    - A descida para a loja: a 1.30.14 saiu SÓ `.zip`, e o `.zip` leva o daemon (o `package.mjs` copia a pasta `edge`
      inteira e o `atualizar.ps1` a sobrepõe). A loja que atualizou já tem. Medido em 16/11 às 19:32: a loja piloto na
      1.30.14, reiniciada na atualização, os cinco serviços rodando. O `.exe` segue necessário para a instalação NOVA.

- **Vagas — o aviso ao banco de talentos pelo NÚMERO DE MARKETING, a fila (16/11, F4b parte 2 do protótipo
  `mockups/regem-vagas-talentos.html` aprovado; mig 438 `@cloud-only` — tabela nova `vaga_aviso`, com `tenant_id`: entra
  em `SO_NUVEM` no `backend/edge/sync-daemon.mjs` → vai no `.exe`).** Só NUVEM: "Avisar pelo número de marketing" põe na
  fila quem pode receber (a régua da parte 1), e a rotina manda uma por vez no ritmo das campanhas (Evolution 20 s,
  oficial 7 s, com o modelo `vaga_aberta` aprovado), conferindo de novo na hora. O pedido do modelo à Meta e a tela vêm
  junto/depois. **As respostas (sem migration):** pelo número de marketing, "Tenho interesse" leva a ficha a Em análise;
  "Não quero mais receber" tira das mensagens (a situação não muda); o SAIR faz o mesmo e sai também das ofertas — com as
  frases das cenas 3 e 4 do protótipo, uma vez por aviso. **A tela:** a gaveta "Avisar o banco de talentos" mostra por
  onde sai, marca quem recebe e "Avisar N pessoas" (e "Enviar o modelo à Meta" quando falta). Nada a empacotar além do
  `.exe` já anotado.

- **Marketing — o SAIR respondido ao NÚMERO DE MARKETING passa a valer (16/11, ERR-484; sem migration).** Só NUVEM (as duas
  entradas do WhatsApp e a conexão da instância de marketing): na API oficial, a resposta ao phone_id de marketing
  caía em "não vinculado"; no Evolution, a instância de marketing não tinha webhook. Agora SAIR, "Sair das ofertas" e "Não
  quero mais receber" tiram das ofertas e VOLTAR volta, com a confirmação pelo próprio número de marketing; o robô não
  responde por ele. A instância de marketing do Evolution que já existia ganha o webhook no próximo "Conectar" (só com a
  entrada pelo Regem). Nada a empacotar.

- **Mister — a conexão por QR Code no console e o número novo (16/11, Q2 e Q3 do protótipo `mockups/regem-mister-qr.html`
  aprovado; mig 437 `@cloud-only` — oito colunas na `mister_numero`, da distribuição, sem `tenant_id`: o `sync-daemon` não
  muda).** Só NUVEM (Console › Mister › "Como o Mister fala no WhatsApp"): o aceite do risco, o QR do Evolution da
  distribuição, conectado / caiu / bloqueado, a troca de forma e o "este é o novo número do Mister" para quem está ligado.
  A forma só vira o QR quando o celular conecta. Nada a empacotar.

- **Mister — a porta do provedor do número (16/11, Q1 do protótipo `mockups/regem-mister-qr.html` aprovado; mig 436
  `@cloud-only` — três colunas na `mister_numero`, da distribuição, sem `tenant_id`: o `sync-daemon` não muda).** Só NUVEM:
  o número do Mister pode falar pelo Evolution da distribuição (texto, botões numerados, link escrito, 20/min), a entrada
  do Evolution reconhece a instância do Mister, "1"/"2" respondem a autorização aberta, e sem janela os avisos e resumos
  vão com o texto. Nasce na API oficial: nada muda até a Diretoria trocar (o console é a Q2). Nada a empacotar.

- **Mister — as instruções candidatas (16/11, M2b do protótipo `mockups/regem-mister-mentor-parte2.html` aprovado; mig 435
  `@cloud-only` — tabela nova `mister_instrucao_troca`, da distribuição, sem `tenant_id`: o `sync-daemon` não muda).** Só
  NUVEM (Console › Mister › Instruções): o Mentor propõe a troca de uma linha, a avaliação roda com ela, "Publicar" só sem
  errada nova; o agente, os relatórios e a avaliação passam a usar o texto no ar (o do código com as trocas). Sem troca
  publicada, nada muda. Nada a empacotar.

- **Mister — a análise com IA da Segurança (16/11, S2 do protótipo `mockups/regem-mister-mentor-parte2.html` aprovado; mig
  434 `@cloud-only` — tabelas novas `mister_analise` e `mister_analise_proposta`, da distribuição, sem `tenant_id`: o
  `sync-daemon` não muda).** Só NUVEM (Console › Mister › Segurança): "Analisar os últimos 7 dias" pela chave da DMS, só
  metadados, as propostas com "Virou tarefa" e "Descartar". Nada a empacotar.

- **Mister — cancelar o pedido com o estorno pelo link com PIN (16/11, F4.2b; SEM migration).** Só NUVEM: o presidente
  pede ao Mister ("cancela o pedido 284"), recebe o link "Abrir no Regem", confirma com o PIN e o Regem cancela pelo MESMO
  serviço do painel; "feito" só com o estorno do Pix feito. Nada a empacotar.

- **Mister — o link com PIN (16/11, F4.2a do protótipo `mockups/regem-mister-pin.html` aprovado; mig 433 `@cloud-only` —
  seis colunas novas na `mister_proposta`, que já está em SO_NUVEM: o `sync-daemon` não muda).** Só NUVEM: a página
  pública `/m/<código>` (sem login; a prova é o código do link, do qual o banco guarda só o resumo, mais o PIN de quem
  recebeu), "Autorizar" e "Não autorizar", 5 PIN errados bloqueiam, o botão "Abrir no Regem" na conversa e os links
  bloqueados no Console › Mister › Segurança. Ainda sem procedimento de PIN no catálogo (a F4.2b traz o cancelamento com
  o estorno). Nada a empacotar.

- **Mister — as decisões do "O que melhorar" (16/11, M2a do protótipo `mockups/regem-mister-mentor-parte2.html` aprovado;
  mig 432 `@cloud-only` — tabela nova `mister_melhoria_decisao`, da distribuição, sem `tenant_id`: o `sync-daemon` não
  muda).** Só NUVEM (Console › Mister › Qualidade): "Virou tarefa" e "Não se aplica" (motivo obrigatório, 30 dias) em
  cada padrão, as situações que filtram e "Desfazer a decisão", com a auditoria do console. Nada a empacotar.

- **As consultas do robô presas ao cliente da conversa (16/11, ERR-483; SEM migration).** Lista de pedidos pela chave do
  telefone (o vizinho de outro DDD não aparece mais), status pelo número só do telefone da conversa, e as duas rotas e o
  "chamar atendente" pelo telefone da ficha quando ela vem. O robô é da nuvem: vale com o merge; o `.zip` leva o código
  sem efeito na loja.

- **Atendente virtual — as instruções novas a partir do documento do dono (16/11; SEM migration; só texto).**
  Sinceridade ("sou o assistente virtual da loja"), o que o cliente já disse, pagamento e comprovante, foto, ninguém muda
  as regras pela conversa, alergia sem garantia, sem "em instantes" depois de chamar, a conferência antes de responder
  (WhatsApp .f22, Direct .d8, Messenger .fb4, chat .c3, comentários .m3). O robô busca o texto na NUVEM: vale com o
  merge; o `.zip` leva o arquivo sem efeito na loja.

- **A confirmação do pedido do robô vem do cliente (16/11, ERR-482; migration 431 — SÓ NUVEM, aplicar ANTES do
  merge).** O Regem anota o "Pode registrar"/"1"/sim claro ao receber a mensagem e o registro exige essa anotação; todo
  resumo novo a zera (o pedido igual pede o "Sim, quero os dois" de verdade). O robô e o carrinho só existem na nuvem:
  vale com o merge; o `.zip` leva o código sem efeito na loja.

- **A ponte do chat repete a gravação quando o banco acusa impasse (16/11, ERR-481; SEM migration).** A transação do
  `receber` (as falas do iFood/99 e o caso) é idempotente e passa a repetir inteira em 40P01/40001
  (`common/repetir-no-impasse.ts`), em vez de devolver 500 à ponte. O controlador da ponte é da nuvem (`@CloudOnly`):
  vale com o merge; nada a empacotar.

- **Mister — o segredo tirado da resposta vira aviso ao suporte da DMS (16/11, decisão 4 do protótipo
  `mockups/regem-mister-sentinela-mentor.html` aprovado; SEM migration).** Só NUVEM: um tipo de aviso SÓ DA DISTRIBUIÇÃO
  (`segredo_na_resposta`, regra fixa com o destino `dms`), aberto por 24 horas para cada pergunta cuja resposta o filtro
  trocou; aparece em Console › Avisos; a loja não vê (fora do Histórico e da tela) nem configura. Nunca o segredo: a
  hora e as consultas. Nada a empacotar.

- **Mister — F4.3, a pergunta que vira proposta (16/11, `docs/plano-mister.md`; SEM migration).** Só NUVEM: a 19ª
  ferramenta da IA, `propor_procedimento`, propõe (nunca executa) um procedimento do catálogo para um aviso aberto no
  escopo da pessoa — o servidor acha o aviso, a IA não vê id; só o presidente; a proposta sai depois da resposta com os
  botões da F4.1. Nada a empacotar.

- **Vagas e candidatos — F4b parte 1, avisar o banco de talentos (16/11, protótipo `mockups/regem-vagas-talentos.html`
  aprovado; SEM migration — o aviso fica no histórico da ficha, `candidato_evento` tipo 'comunicacao').** Só NUVEM:
  a faixa "Vaga aberta" em Pessoas › Candidatos e a gaveta "Avisar o banco de talentos" pela via sem número de marketing
  (decisão 3): "Abrir no WhatsApp" com a mensagem pronta e "Marquei como avisado"; só quem autorizou mensagens e não
  saiu, uma vez por função a cada 30 dias. O envio pelo número de marketing (fila das campanhas, modelo `vaga_aberta`) é a
  parte 2. Nada a empacotar.

- **Vagas e candidatos — F5a, de onde vêm as fichas (16/11, protótipo `mockups/regem-vagas-talentos.html` aprovado; mig
  430 `@cloud-only` — tabela nova `vaga_abertura`; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM` → vai
  no próximo `.exe`).** Na NUVEM com o merge: a página pública soma uma abertura por aparelho por dia (cookie só com o dia,
  nada da pessoa) em `POST /publico/vagas/:codigo/abertura`, na origem que conta (QR da loja, canal do robô ou "sem
  origem"); Pessoas › Candidatos › QR codes e links mostra "De onde vêm as fichas" (7, 30 ou 90 dias) e a conta de cada
  QR. Na loja, só a classificação da tabela no daemon (`.exe`); o `.zip` leva o código, sem efeito na loja.

- **Vagas e candidatos — F4c, o resumo das fichas novas pelo Mister (16/11, protótipo `mockups/regem-vagas-talentos.html`
  aprovado; SEM migration — o tipo novo `fichas_novas` cabe na `mister_relatorio_regra`/`mister_relatorio` da 420).** Só
  NUVEM: um relatório a mais em Mister › Avisos e relatórios, que nasce DESLIGADO (09:00). Não usa a IA: lista as fichas
  recebidas desde a véspera no horário marcado (primeiro nome e inicial, função, escala, distância — sem telefone nem
  endereço) para o presidente e quem tem a permissão Candidatos, só das lojas que cada um vê e com o módulo de vagas;
  só no dia em que chegou ficha. Fora das 24 horas, o mesmo convite pelo modelo `mister_resumo_pronto`. Nada a empacotar.

- **Vagas e candidatos — F5b, a condução dos aprovados (15/11, protótipo `mockups/regem-vagas-talentos.html` aprovado;
  SEM migration).** Só NUVEM: a rota nova `GET /vagas/candidatos/conducao` (o valor da ida e da volta da ficha × os dias
  da escala — 12x36 = 15, 5x2 = 22, 6x1 = 26, horista = dias marcados × 4,3 — dos aprovados e dos contratados nos últimos
  30 dias) e, em Pessoas › Candidatos, os cinco indicadores do topo com "Ver por pessoa" em gaveta. O `Indicadores` dos
  relatórios ganhou `acao` e `largo` (aditivo). Nada a empacotar — a tela de Candidatos é `soNuvem`.

## Release anterior: `1.30.13` — gerada em 15/11/2026 da `origin/main` `1b467618`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 201.939.309 bytes, SHA-256 `0ef731217d91bfac801817f601d85bd8bb732ed873d6c83a1d123496a88fd4f3`) e entregue ao dono em Documentos; **sem `.zip`** e nada publicado no console

- **Pedido do dono (15/11):** "criar .exe atualizado; quando for escolhida a opção servidor, já instalar a ponte que
  controla o atendimento nos marketplaces" → depois: "após escolher entre servidor e PDV, na próxima etapa perguntar se
  deseja instalar a ponte (com breve descrição do que ela faz)". Entrou no #1024; o #1026 corrigiu o empacotamento.
- **Corte:**
  - 1ª tentativa (worktree `C:\regem-wt-13013` em `10fd4474`): parou no passo 5b — o `npm ci` da ponte trouxe o Electron
    45 sem o binário (ERR-478). Ao refazer à mão, o preflight reprovou certo: a `origin/main` tinha andado (#1025).
  - 2ª: o mesmo worktree na `origin/main` `1b467618` (com o #1026), `build-release.ps1 -Versao 1.30.13` inteiro → o 5b
    baixou o Electron sozinho → PREFLIGHT OK (único aviso: o `.iss` carimbado, sem commit) → TUDO OK → Inno 7 (713 s).
- **Conferido:**
  - HEAD == `origin/main` no fim do corte; migrations até a 428;
  - o `.iss` carimbado com BOM e sem acento estragado — diff de 2 linhas, sem o `carimbar-iss.cjs` (ERR-113);
  - a ponte 0.7.7 no pacote, com o mesmo código do `ponte-chat/`, só pt-BR/en-US;
  - `ProductVersion` 1.30.13; o `.exe` 108 MB maior que o da 1.30.11 (a ponte).
  - A ponte empacotada foi aberta no PR (pasta de dados de teste, só observando): sobe, e o `estado-da-ponte.json` traz o
    executável que o ícone "Regem neste PC" procura. A página do instalador foi fotografada.
- **Entregue** em `C:\Users\Usuário\OneDrive\Documentos\Regem - release 1.30.13 (15-11)\` (o `.exe` + LEIA-ME, SHA-256
  da cópia conferido).
- **Da parte do dono:** reinstalar o SERVIDOR por cima (mantém dados e pareamentos) com "Sim" na ponte; parear a ponte
  (Configurações › Equipamentos › Novo equipamento "Ponte do chat (iFood e 99, no PC)" › Gerar código), entrar no iFood e
  na 99 (conta principal) dentro dela, e fechar a ponte do notebook. Os PCs clientes não precisam.
- **O `.zip` 1.30.13 não foi gerado.** Para atualizar uma loja pelo console, gerar o `.zip` da mesma `origin/main` (ou o
  próximo corte).

### O que entrou na 1.30.13 (o acumulado desde a 1.30.12)

- **As propostas do Mister (15/11, F4.1; migration 428 só NUVEM; mexe no `sync-daemon` → nome na lista `SO_NUVEM`, vai
  no `.exe`).** O aviso que vai ao presidente (a nota sem resposta da SEFAZ; a impressora parada, quando a empresa a manda
  ao presidente) leva a pergunta e os botões "Autorizar" e "Não agora". Autorizado, o Regem executa pelo serviço da tela
  (a consulta da nota; a via de teste pelo servidor da loja) e o Mister só diz "feito" com o efeito conferido. Tudo da
  nuvem: na loja, só a classificação da tabela no daemon (`.exe`); o `.zip` leva o código, sem efeito na loja.

- **A ponte do chat no instalador (15/11, pedido do dono; SEM migration; PEDE `.exe` — mexe no `.iss`, no
  `build-release.ps1` e no preflight).** Depois de Servidor/Cliente, o instalador pergunta "Deseja instalar a ponte do
  chat neste computador?" com o resumo do que ela faz (sugere Sim no Servidor, Não no Cliente, Sim onde ela já está).
  Com Sim: `C:\regem-edge\ponte\` (o Electron da ponte com o executável `Regem Ponte do chat.exe`), atalhos, abre no fim
  e em todo login. A ponte sai de `regem-ponte-dist` (`ponte-chat/empacotar.mjs`, passo 5b do `build-release.ps1`, seção
  7 do preflight), FORA do `regem-edge-dist`: o `.zip` não leva a ponte (~105 MB a mais no `.exe`). No mesmo PR, o
  ERR-113 corrigido no repositório: o carimbo da versão lê e grava o `.iss` em UTF-8 com BOM (o `carimbar-iss.cjs` à
  mão deixa de ser preciso) e o preflight reprova `.iss` com acento estragado. Depois (ERR-478): o `empacotar.mjs` baixa
  o binário do Electron quando falta — o Electron 45 não baixa mais no `npm ci`, e o 1º corte parou no passo 5b.

- **O Relatório das Ordens de produção sem barra lateral (15/11, ERR-476 parte 2; SEM migration; só tela).** A tabela
  planejado × produzido passou para a lista do modelo do Estoque (tabela na tela larga, cartões no resto). Na nuvem vale
  com o merge; no servidor da loja, com o `.zip`.

- **Formas de pagamento e Relatórios de entrega sem barra lateral (15/11, ERR-476; SEM migration; só tela).** As duas
  tabelas viram cartões quando não cabem, e o cartão de pagamento online quebra a linha. Na nuvem vale com o merge; no
  servidor da loja, com o `.zip`.

- **Push do sync com linhas de colunas diferentes no mesmo lote (15/11, ERR-126; SEM migration; não mexe no
  `sync-daemon`).** A nuvem divide o lote por colunas: cada linha grava o que trouxe e a coluna que não veio fica como
  está (antes, o lote inteiro caía com erro de sintaxe e voltava a cada ciclo). É o lado da NUVEM do push: vale com o
  merge; o arquivo vai junto no `.zip`, sem efeito na loja.

- **As listas do painel do Delivery sem barra lateral (15/11, ERR-430; SEM migration; só tela).** "Pedidos pendentes" e
  "Entregas em andamento" escolhem pelo espaço a tabela inteira, a compacta (sem o código externo e a data, o bairro no
  lugar do endereço) ou os cartões — nunca rolam para o lado. Na nuvem vale com o merge; no servidor da loja, com o `.zip`.

- **A configuração da integração gravada por chave (15/11, ERR-475; SEM migration; não mexe no `sync-daemon`).** O fim
  do ciclo do Cardápio Web e do Anota AI, o token do Open Delivery, o vínculo da 99, o pedir/desligar do iFood e a tela de
  Integrações gravam só a própria chave do `integracao.config`, mesclando no banco. Antes, regravavam a cópia inteira e
  apagavam o que outro escritor gravou no meio: o token renovado, a conclusão da distribuição, um cancelamento pendente.
  Na nuvem vale com o merge; no servidor da loja (as integrações ficam na nuvem, mas o código vai junto), com o `.zip`.

- **Cancelamento pendente do iFood e da 99 por pedido (15/11, #1014, ERR-474; SEM migration; não mexe no
  `sync-daemon`).** Dois pedidos cancelados juntos com o canal fora do ar: os dois ficam para reenviar (antes, um apagava o
  outro). Na nuvem vale com o merge; no servidor da loja, com o `.zip`.

- **O mapa das faixas de distância maior e enquadrado (15/11; SEM migration; só tela).** Na nuvem vale com o merge; no
  servidor da loja, com o `.zip`.

- **Área de entrega DESENHADA NO MAPA (15/11, migration 425 — NOS DOIS BANCOS; mexe no `sync-daemon` → precisa do `.exe`).**
  O 3º modo da aba Área de atendimento (bairro, distância, desenhada): desenhar as áreas no mapa, cada uma com taxa, tempo,
  mínimo e frete grátis; fora delas o pedido do cardápio e do atendente não sai. A tabela `cardapio_area_entrega` sincroniza
  nos dois sentidos (como `cardapio_bairro`): o servidor da loja só recebe/envia as áreas com o **`.exe`** novo (o daemon
  ganhou a tabela) e a migration 425 aplicada pelo instalador/atualização; o **`.zip`** leva a tela e as rotas. Na nuvem vale
  com o merge.

- **Cardápio: pedido de entrega fora da área recusado antes de existir (15/11, ERR-470; SEM migration; não mexe no
  `sync-daemon`).** Além da maior faixa de distância (ou sem bairro da lista), o `receberPedido` recusa com `FORA_DA_AREA` /
  `BAIRRO_FORA_DA_AREA` / `ENDERECO_NAO_ENCONTRADO` antes de criar o pedido (logo, antes do Pix); a tela do cardápio trava a
  etapa do endereço com a distância. A rota pública tira o campo interno `_sistema`. O cardápio online é da nuvem (já no ar
  com o deploy); no servidor da loja vale **só no `.zip` 1.30.13**.

- **O RegeMBoard entra na autorização por clique do Regem: o esgotado na TV (15/11, F6 do hub; migration 429, SÓ NUVEM,
  pelo SQL Editor; não mexe no `sync-daemon`; nasce parado).** Na NUVEM com o merge: a permissão
  `catalogo.disponibilidade.ler` (os campos `disponivel`/`indisponivel_por` no catálogo da porta e o aviso
  `disponibilidade.alterada`), a ficha `regemboard` no clique e o cliente `regemboard` na porta. Nada muda até o RegeMBoard
  pedir pelo clique. **A 429 só existe na nuvem** (os gatilhos dela ficam em produto, pausa da loja e opção da NUVEM; a
  pausa que nasce na loja chega pelo sincronismo e dispara lá). **No `.zip`:** o código vai junto, mas no servidor da loja
  nada muda (a porta de integração é da nuvem). Nada no `.exe`.

- **O GoGeM entra na autorização por clique do Regem: o totem, que lança venda (15/11, F6 do hub; SEM migration; não mexe
  no `sync-daemon`; nasce parado).** Na NUVEM com o merge: a ficha do GoGeM no clique e o guarda das cinco rotas do totem
  aceitando a ligação (token do DMS ID + `DMS-Ligacao`); pelo acesso de integração, a pausa só no canal do totem. Nada
  muda até o GoGeM pedir pelo clique. **No `.zip`:** o guarda e o controlador da pausa vão junto, mas no servidor da loja
  nada muda (lá só vale o `X-Sync-Token`, e a ligação é só da nuvem). Nada no `.exe`.

- **O RegemCast entra na autorização por clique do Regem: a empresa inteira (15/11, F6 do hub; migration 426, SÓ NUVEM;
  não mexe no `sync-daemon`; nasce parado).** Na NUVEM com o merge: a ficha do RegemCast no clique, a página com o bloco
  "A empresa inteira", a troca que entrega uma ligação sem loja e o e-mail "autorizado na empresa"; o manifesto público
  muda só no texto (as frases dos clientes e da 99). Nada muda para loja nenhuma até o RegemCast pedir pelo clique. **No
  `.zip`:** nada a fazer na loja (a autorização por clique e a 426 são só da nuvem; o servidor da loja pula a 426); os
  arquivos vão junto no próximo corte. Nada no `.exe`.

- **O Farol entra na autorização por clique do Regem (15/11, F6 do hub; SEM migration; não mexe no `sync-daemon`; nasce
  parado).** Na NUVEM com o merge: a ficha do Farol no clique (as três leituras da página de 01/10) e as frases das fichas
  e da fila no catálogo do clique (o manifesto público muda só no texto). Nada aparece para loja nenhuma até a
  distribuição pôr o Farol em `DMS_ID_APLICATIVOS` no `regem-api`. **No `.zip`:** nada a fazer na loja (a autorização por
  clique é só da nuvem); os arquivos vão junto no próximo corte. Nada no `.exe`.

- **A faixa "sem conexão com a nuvem" no servidor da loja (14/11, F1.4 — o alerta local; SEM migration; não mexe no
  `sync-daemon`).** Depois de 2 min com o envio falhando (ou 5 sem nenhum envio certo), todas as telas do servidor da loja
  mostram a faixa: a venda local continua; o iFood, a 99 e o cardápio digital não chegam; "O que conferir"; quando volta,
  "✅ voltou" por 1 minuto. A regra (`situacaoDaNuvem`) lê a anotação que o daemon JÁ faz a cada batida
  (`sync_state.nuvem_contato`) e vem na resposta da presença do PC (a cada 30 s — nenhuma leitura a mais). É a MESMA regra
  do ícone "Regem neste PC" (ERR-468): o ícone já mostrava a nuvem e passa a ter a mesma folga de 2 min — o texto dele vem
  pronto do servidor (`edge/bandeja/estado`), então também muda com o `.zip`, sem `.exe`. **Só no `.zip` 1.30.13** (é tela
  e rota do servidor da loja; na nuvem não aparece).

- **Mister: o Histórico dos avisos e a aba Avisos do console (14/11, F1.4 parte B; SEM migration; não mexe no
  `sync-daemon`).** Mister › Histórico (só o presidente: a lista com a trilha de cada aviso) e Console da distribuição ›
  Avisos (Diretoria e Técnico: os de destino "Suporte da DMS" de todas as empresas). Só na NUVEM, com o merge. Nada no
  `.zip` nem no `.exe`.

- **Mister: os avisos na tela da loja — a faixa, o "Ciente" e a gaveta (14/11, F1.4 parte A; SEM migration; não mexe
  no `sync-daemon`).** A faixa abaixo do topo, para todos que estão logados na loja, com o aviso aberto mais recente,
  "Ciente" por pessoa (gravado na nuvem) e "Ver avisos"; o ⚠️ do topo depois do Ciente; a escala traz a faixa de volta.
  Na NUVEM com o merge. **No `.zip` 1.30.13:** o módulo novo `AvisosNaTelaModule` sobe no servidor da loja e PEDE À
  NUVEM com o token do sincronismo (`CLOUD_API`/`SYNC_TOKEN`, cache de 15 s por loja; sem internet, a faixa não aparece).
  Sem o `.zip`, a loja com servidor não vê a faixa (a rota não existe lá e a tela para de perguntar). Nada no `.exe`.

- **Mister: a conciliação — o que não fecha entre a venda, o dinheiro e a nota (14/11, F3.5; SEM migration; não mexe
  no `sync-daemon`).** A 16ª consulta: Pix de pedido cancelado sem o estorno feito, pedido cancelado com a venda de pé,
  pedido concluído sem o pagamento registrado, venda desfeita com a nota autorizada e nota recusada ou sem resposta. Só
  leitura. Na NUVEM com o merge; o agente só sobe na nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: os avisos, parte 2c — pedido parado (14/11, F1.2e; SEM migration; não mexe no `sync-daemon`).** O último
  dos nove avisos: o pedido sem aceite, aceito sem ficar pronto ou pronto de entrega sem sair além de 15, 20 ou 30 min.
  Nasce DESLIGADO. A loja com o servidor sem sinal não abre aviso novo, e o aberto só resolve quando o pedido anda. Na
  NUVEM com o merge; a rotina dos avisos só roda na nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: os modelos da Meta — avisos e resumos fora das 24 horas (14/11, F1.2d; SEM migration; não mexe no
  `sync-daemon`).** O console da distribuição pede à Meta a aprovação dos dois modelos do Mister (o texto mora no código)
  e mostra a situação de cada um. Fora das 24 horas, o aviso e o convite do resumo saem pelo modelo, e o toque no botão
  traz o texto inteiro (o resumo só é feito no toque). Na NUVEM com o merge; o número do Mister é só da nuvem. Nada no
  `.zip` nem no `.exe`.

- **Mister: os avisos, parte 2b — iFood ou 99 desconectado (14/11, F1.2c; SEM migration; não mexe no `sync-daemon`).**
  A busca de pedidos do iFood passa a anotar "sem resposta desde" na própria integração (só da nuvem; a resposta de erro
  era engolida e o token revogado ficava invisível); o aviso sai com 5 min, e o da 99 com o login recusado. O poller do
  iFood só roda na nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: os avisos, parte 2a — certificado perto de vencer e nota sem resposta (14/11, F1.2b; SEM migration; não
  mexe no `sync-daemon`).** Os dois avisos fiscais da tabela aprovada passam a funcionar (lembrete a cada marco do
  certificado). O fiscal só passou a exportar o número de reconsultas, sem mudar o comportamento. Na NUVEM com o merge;
  a rotina dos avisos só roda na nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: o guia de uso — "como faço…" (14/11, F2.5; SEM migration; não mexe no `sync-daemon`).** A 15ª consulta do
  Mister: um guia das telas principais, guardado no código da distribuição, com o caminho do menu, quem abre e o passo a
  passo; a spec confere cada caminho e cada botão contra o menu e as telas. Na NUVEM com o merge. O agente só sobe na
  nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: os relatórios, resumo do dia e da semana (14/11, F3.2; mig 420 `@cloud-only` — as tabelas
  `mister_relatorio_regra` e `mister_relatorio` entram em `SO_NUVEM` no `sync-daemon`; nascem DESLIGADOS por empresa).**
  Na NUVEM com o merge: o grupo "Relatórios" em Mister › Avisos e relatórios e a rotina (a cada 5 min). Entra DEPOIS dos
  avisos (#969, mig 419). **No `.zip`:** só a tela. **No `.exe`:** os nomes na lista `SO_NUVEM` do `sync-daemon` (V21)
  vão no próximo corte.

- **Mister: os avisos, primeira parte — para onde vai cada aviso (14/11, F1.2; mig 419 `@cloud-only` — as tabelas
  `mister_aviso_regra` e `mister_aviso` entram em `SO_NUVEM` no `sync-daemon`; a rotina nasce DESLIGADA —
  `MISTER_AVISOS_LIGADOS=1` no `regem-api`).** Na NUVEM com o merge: a parte "Avisos e relatórios" em `/mister` e a
  rotina (WhatsApp na janela de 24 h, KDS, Atendimento). O aviso do KDS desce ao servidor da loja pela tabela que já
  sincroniza (`alerta_kds`). **No `.zip`:** só a tela (a página do servidor da loja segue dizendo que o Mister funciona
  pela nuvem). **No `.exe`:** os nomes na lista `SO_NUVEM` do `sync-daemon` (V21) vão no próximo corte.

- **Mister: o Atendimento agora (14/11, F3.4; SEM migration; não mexe no `sync-daemon`).** A 14ª consulta do Mister: a
  mesma fila da tela Atendimento, sem o nome, o telefone nem a mensagem do cliente. Na NUVEM com o merge. O agente só sobe
  na nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: a conferência do cardápio com os apps (14/11, F3.3; SEM migration; não mexe no `sync-daemon`).** A 13ª
  consulta do Mister, pela última leitura guardada de "Conferir com os apps" (sem ler o app). Na NUVEM com o merge. O
  agente só sobe na nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: os canais e as integrações (14/11, F3.1; SEM migration; não mexe no `sync-daemon`).** A 12ª consulta do
  Mister: a pausa e o último pedido de cada canal, o login da 99, o WhatsApp da loja e a nota fiscal. Na NUVEM com o
  merge. O agente só sobe na nuvem. Nada no `.zip` nem no `.exe`.

- **Delivery: dois "pronto" seguidos não levam mais o pedido a "despachado" (14/11, ERR-463; SEM migration; não mexe
  no `sync-daemon`).** O `avancar` recebe a etapa que quem chamou viu (`de`): o KDS (todos os cartões prontos), o
  "Avisar pronto" e a tela do Delivery. Na NUVEM com o merge; **vai no `.zip`** (o `delivery.service` roda no servidor
  da loja — é lá que o KDS da loja chama o pronto). Tela nova com servidor antigo: o `de` é ignorado, tudo como antes.

- **Mister: as perguntas, parte 3 — conversa aberta de gestão, "por que o pedido atrasou" e os caixas esquecidos
  (14/11, F2.3, ERR-462; SEM migration; não mexe no `sync-daemon`).** Na NUVEM com o merge. O agente só sobe na
  nuvem. Nada no `.zip` nem no `.exe`.

- **Mister: as perguntas, parte 2 — cancelamentos, caixas e a equipe do dia (14/11, F2.2; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: três consultas novas do agente e os acertos da primeira conversa real
  (estoque em páginas, a regra de balcão × delivery de cada tela, a virada da meia-noite). O agente só sobe na nuvem.
  Nada no `.zip` nem no `.exe`.

- **O dia da operação nas leituras: validades, cupons do cardápio e Visão C&O (13/11, ERR-460; SEM migration; não mexe
  no `sync-daemon`).** Na NUVEM com o merge: das 21h à meia-noite o lote que vence hoje deixa de aparecer como
  vencido, o cupom válido até hoje continua na lista do cardápio e a Visão C&O não vira o mês três horas antes (o
  banco da nuvem roda em UTC). **No `.zip`:** a mesma correção no backend do servidor da loja — lá o banco costuma
  estar no fuso da loja e o defeito não aparecia, mas o código deixa de depender disso. Nada no `.exe`.

- **Mister: as perguntas — o agente de IA com ferramentas de leitura (13/11, F2.1 do plano do Mister; mig 418
  `@cloud-only` — a tabela nova `mister_pergunta` entra em `SO_NUVEM` no `sync-daemon`).** Na NUVEM com o merge: quem
  está ligado ao Mister pergunta pelo WhatsApp e o agente responde com os números das telas (Painel, Relatórios de
  vendas, Delivery, cozinha, Estoque, Servidor local), na empresa, na loja e com as permissões da pessoa. Em "IA e
  uso" o gasto aparece em "Mister · perguntas". O agente (`MisterAgenteModule`) só sobe na nuvem. **No `.zip`:** só o
  texto de abertura da página `/mister` e o nome do recurso em "IA e uso" (a página do servidor da loja segue dizendo
  que o Mister funciona pela nuvem). **No `.exe`:** o nome na lista `SO_NUVEM` do `sync-daemon` (V21) vai no próximo
  corte, sem pressa — na loja a tabela não existe, então não muda nada lá até lá.

- **Mister: a parte "Pessoas" — cada gestor liga o próprio WhatsApp (13/11, terceira entrega do protótipo; SEM
  migration; não mexe no `sync-daemon`).** Na NUVEM com o merge: a página `/mister` com as partes "Pessoas" e "IA e
  uso", o gerente entrando só em "Pessoas", o diálogo de ligar (código, câmera e link) e o desligar. O Mister só roda
  na nuvem. **No `.zip`:** o menu do servidor da loja passa a mostrar o item "Mister" também ao gerente (a página lá
  segue dizendo que o Mister funciona pela nuvem). Nada no `.exe`.

- **O Orzuni entra na autorização por clique do Regem (13/11, F6 do hub; SEM migration; não mexe no `sync-daemon`;
  nasce parado).** Na NUVEM com o merge: a ficha do Orzuni no clique, as frases das duas leituras do cardápio (o
  manifesto público muda só no texto) e o título "quer ler o cardápio". Nada aparece para loja nenhuma até a
  distribuição pôr o Orzuni em `DMS_ID_APLICATIVOS` no `regem-api`. **No `.zip`:** nada a fazer na loja (a autorização
  por clique é só da nuvem); os arquivos vão junto no próximo corte. Nada no `.exe`.

- **O manifesto da porta marca a rota dos pedidos por bairro como só de produto da DMS (13/11; pacote comum 0.10.2; SEM
  migration; não mexe no `sync-daemon`).** Na NUVEM com o merge: o manifesto público ganha `x-dms-classes` nessa rota e
  o portal de parceiros do hub deixa de listá-la. O comportamento da porta não muda. **No `.zip`:** só a cópia nova do
  pacote comum, que vai junto no próximo corte, sem pressa (a porta de integração é da nuvem). Nada no `.exe`.

- **Mister: o número da distribuição no console e a entrada do WhatsApp (13/11, segunda entrega do protótipo; mig 417
  `@cloud-only`, aplicada na nuvem antes do merge; MEXE no `sync-daemon`).** Na NUVEM com o merge: a aba "Mister" do
  console da distribuição (conectar o número, a chave geral — nasce DESLIGADA — e as empresas com o módulo) e a entrada
  das mensagens do número do Mister (ligar pelo código, resposta fixa a quem não está ligado, a pergunta da empresa,
  PARAR e VOLTAR AVISOS). Nada disso roda no servidor da loja. **No `.zip` e no `.exe`:** o `sync-daemon.mjs` passa a
  classificar `mister_vinculo`, `mister_conversa` e `mister_mensagem` em `SO_NUVEM` (a loja não tem essas tabelas; a
  classificação só importa para a trava de apagamento) e o guia da chave de IA com os nomes em português (ERR-459).

- **O presidente liga a loja ao Orzuni pelo clique (13/11, plano "Clique Regem → Orzuni" R2; mig 416 `@cloud-only` — a
  tabela nova `orzuni_clique_pedido` entra em `SO_NUVEM` no `sync-daemon`).** Na NUVEM com o merge: o cartão "Orzuni"
  em Delivery › Configurações › Integrações (só com o direito `ifood_pelo_orzuni`), a página `/integracoes/orzuni/volta`
  e as rotas `orzuni/clique/*` (presidente). **No `.zip`:** só a tela (no servidor da loja a janela manda abrir o Regem
  na nuvem — a ligação é só da nuvem). **No `.exe`:** o nome na lista `SO_NUVEM` do `sync-daemon` (V21) vai no próximo
  corte, sem pressa — na loja a tabela não existe, então não muda nada lá até lá.

- **WhatsApp oficial: cada modelo conferido na conta do número que o envia (13/11, ERR-458; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: o "Sincronizar" de Marketing › Modelos lê a conta do principal e a do
  marketing e confere cada modelo na do número que o envia; o que não está lá volta a rascunho. Só nuvem (o WhatsApp
  oficial não roda no servidor da loja): nada muda no `.zip`/`.exe`. Complemento (mesmo dia): "Modelos de utilidade" e
  "Modelos da Regem" passam a enviar também o modelo em rascunho; a mesma tela no servidor da loja só no `.zip`.

- **Visão C&O: a chave do módulo desligado aparece; o símbolo do Mister é o de IA (13/11, ERR-457; SEM migration; não
  mexe no `sync-daemon`).** Na NUVEM com o merge: a chave desligada deixa de ter a cor do cartão (não se via como ativar
  o Mister) e o módulo aparece com o ✨. **No `.zip`:** a mesma tela no servidor da loja. Nada no `.exe`.

- **Mister: o módulo que nasce desligado e a tela "IA e uso" (13/11, protótipo `mockups/regem-mister.html` aprovado; SEM
  migration; não mexe no `sync-daemon`).** Na NUVEM com o merge: o cartão "Mister" em Visão C&O › Módulos do produto
  (nasce DESLIGADO — nada muda até o presidente ligar) e, com ele ligado, o item "Mister" do menu do presidente com a
  chave de IA da empresa e o uso dela. **No `.zip`:** o servidor da loja ganha o módulo na lista (desligado) e a página,
  que lá só diz "o Mister funciona pela nuvem" (as rotas da IA são só da nuvem). Nada no `.exe`.

- **O aviso de cancelamento ao GoGeM diz quem cancelou (13/11, F5-10 do hub; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: o corpo do `pedido_cancelado` leva `canceladoPor: "pessoa"` (o GoGeM aceita
  desde o #154 dele; sem aprovação lá, só o cancelamento feito por uma pessoa estorna), inclusive no aviso que já estava
  na fila e no repasse de servidor da loja antigo. **No `.zip`:** o servidor da loja passa a gravar o campo no aviso e a
  mandá-lo no repasse — sem pressa: até lá a nuvem completa o que falta. Nada no `.exe`.

- **IA por empresa — a chave de IA do lojista e o medidor de uso (12/11, F2.0 do plano do Mister; mig 415 `@cloud-only`
  — tabelas novas `ia_credencial` e `ia_uso_dia`, só nuvem; no `sync-daemon` entram SÓ os dois nomes na lista
  `SO_NUVEM`).** Na NUVEM com o merge: as rotas do presidente `ia/chave` e `ia/uso` (sem tela ainda) e o copiloto do
  atendimento pedindo pela porta da IA da empresa — sem chave própria cadastrada ele segue na chave da distribuição,
  como antes, e cada sugestão passa a somar no medidor. **No `.zip`/`.exe`:** nada a fazer pela loja (não há IA no
  servidor da loja e as tabelas não existem lá); os nomes na lista do `sync-daemon` vão junto no próximo corte, sem
  pressa.

- **WhatsApp oficial: a coexistência de verdade no "Conectar com a Meta" (12/11, ERR-456; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: a pergunta antes do botão (coexistência × só na API), o `featureType` da
  coexistência na janela da Meta, o número pelo `is_on_biz_app` e o pedido da cópia dos dados do aplicativo em até 24 h.
  A conexão do WhatsApp é só da nuvem; a tela no servidor da loja muda no próximo `.zip`. Nada no `.exe`.

- **O Pix pago cujo aviso nunca chegou entra em vez de ser cancelado (12/11, ERR-454; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: antes de cancelar o pedido de Pix sem pagamento há 10 min, a rotina pergunta ao
  Mercado Pago ou ao PagBank — pago entra, provedor sem resposta espera até 1 h, o resto como antes. **No
  `.zip`/`.exe`:** nada a fazer pela loja (o cardápio online e essa rotina são só da nuvem).

- **A telemetria de erros passa a ser limpa (12/11, ERR-455; SEM migration; não mexe no `sync-daemon`).** Na NUVEM com o
  merge: a rotina das 04:50 apaga de `telemetria_evento` o que está há mais de 90 dias sem nova ocorrência (antes mirava
  uma tabela que não existe e nada saía). **No `.zip` 1.30.13:** só acompanha o código — o servidor da loja não tem essa
  tabela e a rotina segue sem fazer nada lá.

- **⚠️ PEDE O `.exe` — o lançamento de caixa alterado na loja chega à nuvem (12/11; mig 413; MEXE no `sync-daemon`;
  ERR-453).** O "Cobrar e entregar" aponta o lançamento da venda para o caixa de quem recebeu depois de gravado (e o pedido
  alterado muda o valor); a tabela subia só ao nascer e a nuvem ficou com 74 lançamentos de venda sem caixa. Na NUVEM com
  a 413 (antes do merge): `updated_at` na `lancamento_caixa` e os 74 corrigidos pelo caixa e pela forma do pedido; o push
  passa a "a mais nova vence". **No `.zip` 1.30.13:** a 413 no banco da loja. **No `.exe` 1.30.13:** o `sync-daemon` sobe
  a tabela pelo `updated_at` e reenvia UMA vez os lançamentos de venda que apontou para um caixa (180 dias). Só o `.zip`
  não basta: sem o daemon novo, a mudança segue sem subir.

- **O vigia do servidor da loja — incidentes por episódio (12/11, F1.1 do plano do Mister; mig 414 `@cloud-only` — tabela
  nova `vigia_incidente`, só nuvem; no `sync-daemon` entra SÓ o nome dela na lista `SO_NUVEM`).** Na NUVEM com o merge:
  nada muda até o dono ligar `VIGIA_LIGADO=1` no Dokploy (a rotina nasce desligada); ligada, a cada minuto a nuvem lê
  o sinal dos servidores (`edge_status`) e guarda os episódios, sem avisar ninguém. **No `.zip`/`.exe`:** nada a fazer
  pela loja (a tabela e a rotina não existem lá); o nome na lista do `sync-daemon` vai junto no próximo corte, sem
  pressa.

- **Autorização por clique, "pede mais": cada opcional nova com a sua chave (12/11, Hub DMS; SEM migration; não mexe
  no `sync-daemon`; só a tela).** Na NUVEM com o merge (a autorização por clique é só da nuvem); no `.zip` 1.30.13 só
  acompanha o código.

- **O cartão do pedido no KDS no padrão da foto do dono (12/11; SEM migration; não mexe no `sync-daemon`; só a tela).**
  Na NUVEM com o merge: a senha grande à direita do cabeçalho, as etiquetas à esquerda, a caixinha em cada item e o
  rodapé com o tempo, o prazo do preparo e o botão. **No `.zip` 1.30.13:** o mesmo no KDS da loja com servidor (a tela
  `/kds` vem do servidor da loja).

- **O turno aberto há mais de 24 horas pede o fechamento (12/11, pedido do dono; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: `GET /financeiro/caixa` diz há quantas horas o turno está aberto e se passou de
  24 h (relógio do servidor — `common/turno.ts`); o painel do caixa (PDV, Retirada e Delivery) fica em alerta e, ao abrir a
  tela, pergunta "Fechar turno agora?" — não trava a venda. **No `.zip` 1.30.13:** o mesmo no servidor da loja (é lá que o
  PDV da loja com servidor abre e fecha o turno).

- **Ponte do chat 0.7.7 — o "envio incerto" da 99 com explicação (12/11; sem migration, sem mudança na nuvem).** Só o
  programa `ponte-chat/`: o diagnóstico passa a anotar o envio que a página fez, a recusa da 99 (com o código), a queda na
  rede e, sem confirmação no prazo, o que houve; a confirmação que chega até 2 min depois vira `eco_99_tardio`. Nenhum
  comportamento muda. Neste PC vale ao reiniciar a ponte. Nada muda no `.zip`/`.exe` do Regem.

- **Os avisos do KDS guardados e o Farol na cozinha (onda 3 da auditoria do KDS; mig 412 — tabela nova `alerta_kds`, que
  sincroniza nos dois sentidos; MEXE no `sync-daemon` → pede o `.exe`).** Na NUVEM com o merge: todo aviso do rodapé do
  KDS fica guardado 90 dias (rotas `GET /kds/avisos/pendentes`, `GET /kds/avisos/historico`, `POST /kds/avisos/:id/ciente`)
  e a nuvem busca os alertas do Farol (`FarolAlertasService`, a cada 10 s, desligado enquanto faltar `FAROL_ALERTAS_URL` e
  `FAROL_ALERTAS_TOKEN` no Dokploy). **No `.zip` 1.30.13:** a migration 412 no banco da loja e o código — o servidor da
  loja guarda os avisos dele e mostra os da nuvem marcados para a loja (o Farol, o "Testar" feito na nuvem) quando descem.
  **No `.exe`:** o `sync-daemon` sobe as linhas da loja e não desfaz o "Ciente" dado na nuvem (sem o `.exe`, o histórico
  da loja não sobe e o "Ciente" da nuvem pode não descer; o Farol desce do mesmo jeito).

- **Ponte do chat 0.7.6 — a 99 lenta não para mais a fila de avisos (11/11; sem migration, sem mudança na nuvem).** Só o
  programa `ponte-chat/` (ainda sem instalador — gerar sob comando): com o portal lento, a conversa do pedido abria depois
  de a ponte desistir e ficava aberta, lida como alguém da loja — a fila da 99 parou das 20h47 até reiniciar (ERR-452).
  Agora a conversa atrasada é esperada (até 30 s) e usada, o número do pedido é esperado enquanto ela carrega, o "voltar"
  espera e fecha a que ainda vai abrir, a ponte fecha sozinha a conversa que ELA deixou (nunca a de alguém) e a conversa
  encerrada pela 99 ("pedido concluído") vira falha definitiva. Neste PC vale ao reiniciar a ponte. Nada muda no
  `.zip`/`.exe` do Regem.

- **A foto dos complementos na Gestão do catálogo (R3, fase G3; SEM migration; não mexe no `sync-daemon`).** Na NUVEM com
  o merge: a leitura da conferência devolve as fotos por complemento (`porOpcao`); a aba Complementos ganha o selo e a
  situação "Foto faltando num app"; a gaveta do complemento ganha a foto (rota nova `PUT /produtos/opcoes/:id/foto`, só a
  foto, auditada), as fotos dos apps, "Usar esta no Regem" e "Mandar esta foto à 99" (a fila da 99 com o alvo da opção:
  o `cadastro_item` do complemento é a foto). **No `.zip` 1.30.13:** o mesmo no servidor da loja (a rota da foto roda na
  loja; o "usar" e o "mandar à 99" pedem à nuvem).

- **"Usar esta foto no Regem" e "Ajustar o recorte" (R3, fases G1 e G2; SEM migration; não mexe no `sync-daemon`).** Na
  NUVEM com o merge: a rota `POST catalogo/conferencia/usar-foto` (a foto do app da última leitura vem para o armazenamento
  do Regem — o `ConferenciaModule` passa a importar o `MidiaModule`) e, na gaveta, o botão debaixo da foto de cada app e o
  diálogo do recorte à mão para o envio ao iFood. **No `.zip` 1.30.13:** o mesmo na tela do servidor da loja (a foto vem
  pela nuvem — ação `usar-foto`).

- **A foto que não serve ao iFood vai enquadrada (R3, fase F6c; SEM migration; só tela + a rota da F6b).** Na NUVEM com o
  merge: a gaveta recorta o quadrado do centro da foto (até 1200 px, JPG) e manda essa cópia só ao iFood; a foto do Regem
  não muda. **No `.zip` 1.30.13:** o mesmo na tela do servidor da loja (a cópia vai à nuvem pela ação `foto-ifood`, que
  também resolve a foto ainda só no servidor da loja).

- **Gestão do catálogo: "Mandar esta foto ao iFood" (R3, fase F6b; SEM migration; não mexe no `sync-daemon`).** Na NUVEM
  com o merge: a rota `POST catalogo/conferencia/foto-ifood` chama a porta do Orzuni na hora (`item_foto_definir`, com
  `catalogo.escrever` na ligação da loja) e a gaveta de editar ganha o botão, com a medida da foto. **No `.zip` 1.30.13:** o
  mesmo na tela do servidor da loja, que pede o envio à nuvem pela rota do token de sync (ação `foto-ifood`).

- **Rota da cozinha (onda 2 da auditoria do KDS; mig 410 — coluna nova `kds_cor_config.rota`, numa tabela que já
  sincroniza; não mexe no `sync-daemon`).** Na NUVEM com o merge: Configurações › Rota da cozinha (ver a rota, editar a
  ordem, "Por onde o pedido passa?") para a loja sem servidor; com o servidor da loja ligado, a nuvem só mostra. **No
  `.zip` 1.30.13:** a migration 410 no banco da loja e a tela no servidor da loja — é lá que a loja com servidor edita a
  rota; sem o `.zip`, ela vê a rota pela nuvem e não edita.

- **Cadastros › Cardápio depois da Gestão do catálogo (R3, fase F7; SEM migration; não mexe no `sync-daemon`).** Na NUVEM
  com o merge: a lista sem a chave de pausa ("pausado no Regem" e "Preço e pausa" no ⋮, que abre a Gestão com o produto
  na busca), o "Onde vende" (Regem, iFood, 99) ao criar e, ao editar, o preço só para ler e o salvar que manda só o que
  mudou (a pausa de cada canal um por vez — a rota `PUT /produtos/:id/pausa-canal` passa a aceitar os canais das outras
  integrações). **No `.zip` 1.30.13:** o mesmo na tela e no servidor da loja (sem o `.zip`, a tela da loja segue com a
  chave antiga, que funciona).

- **O "Pronto" do painel fecha a etapa na cozinha (auditoria do KDS, O11; SEM migration; não mexe no `sync-daemon`).**
  Na NUVEM com o merge: o "Pronto" marcado no painel do Delivery aberto pela nuvem. **No `.zip` 1.30.13:** o mesmo no
  servidor da loja (onde o painel da loja marca o pronto) — sem o `.zip`, lá os cartões seguem "a iniciar" e a TV em
  "Preparando".

- **Gestão do catálogo: a foto de cada app e "Mandar esta foto à 99" (R3, fase F6; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: os selos "sem foto no/na <app>" e "foto só no/na <app>" em Produtos e preços, a
  situação "Foto faltando num app", as fotos lado a lado na gaveta de editar e o envio da foto à 99 (`head_img` no
  `updateItem`, pela fila da 99). **No `.zip` 1.30.13:** o mesmo na tela do servidor da loja, que pede as fotos e o envio à
  nuvem pela rota do token de sync. A foto recém-trocada no servidor da loja só vai à 99 depois de subir para a nuvem (o
  envio diz isso).

- **Alertas do KDS: para quais KDS e até o "Ciente" (onda 2 da auditoria do KDS; mig 409 — colunas novas em
  `kds_alerta_config`, que sincroniza; não mexe no `sync-daemon`).** Na NUVEM com o merge: a tela de cadastro (loja, KDS,
  quanto tempo fica, prévia, "Testar" este alerta) e os alertas que a nuvem dispara. **No `.zip` 1.30.13:** a migration 409
  no banco da loja e o servidor da loja disparando para os KDS escolhidos e com o "até o Ciente" — sem o `.zip`, os
  alertas que ele dispara vão para todos os KDS da loja e saem pelo tempo, como antes.

- **Gestão do catálogo: a calculadora de preço e "％ Taxas e margem" de cada loja (R3, fase F5; mig 407 só nuvem; mexe no
  `sync-daemon` só na lista `SO_NUVEM`).** Na NUVEM com o merge: a gaveta das taxas, os números das vendas e a calculadora
  (Produtos e preços e Conferir com os apps). **No `.zip` 1.30.13:** as mesmas gavetas na tela do servidor da loja, que pede
  as taxas à nuvem pela rota do token de sync (sem o `.zip`, a tela da loja não tem a calculadora). O `.exe` já está
  pendente pelo O3/O14.

- **TV de senhas: medida pela largura em px e nenhuma senha escondida (onda 2 da auditoria do KDS, T1/T2; SEM migration;
  só tela).** Na NUVEM com o merge: a TV aberta pela nuvem. **No `.zip` 1.30.13:** a TV servida pelo servidor da loja (a
  TV de senhas da loja fala com ele) — sem o `.zip`, ela segue com o "+N senhas" e as medidas em `cqi`.

- **"Conferir com os apps": criar a opção do complemento no Regem (R3, fase F4c; SEM migration; só tela).** Na NUVEM com
  o merge. **No `.zip` 1.30.13:** a mesma gaveta na tela do servidor da loja (a criação de opção de sempre roda na loja).

- **"Conferir com os apps": criar no Regem, ligar a um produto e corrigir o código (R3, fase F4b; mig 406 só nuvem; não
  mexe no `sync-daemon`).** Na NUVEM com o merge: as três gavetas e a rota `catalogo/conferencia/ligar`. **No `.zip`
  1.30.13:** as mesmas gavetas na tela do servidor da loja (o "ligar" pede à nuvem pela rota do token de sync; o "criar" é a
  criação de produto de sempre, que roda na loja e sobe pelo sincronismo).

- **Gestão do catálogo › "Conferir com os apps" (R3, fase F4a; mig 405 só nuvem; nasce DESLIGADA — o direito
  `conferir_apps`, ligado pela distribuição).** Na NUVEM com o merge: a aba, a leitura do iFood (pelo Orzuni) e da 99, a
  comparação pelo código PDV e as ações da linha. **No `.zip` 1.30.13:** a aba no servidor da loja, que pede tudo à nuvem
  pela rota do token de sync (sem o `.zip`, a tela da loja não tem a aba; a da nuvem funciona para todas). Mexe no
  `sync-daemon` só na lista `SO_NUVEM` (as duas tabelas da 405, que a loja não tem): nada muda na loja por isso; o `.exe`
  já está pendente pelo O3/O14.

- **A 99 nos complementos — preço por código e pausa (R3, fase F3b; mig 404 só nuvem; SEM mudança na loja).** Tudo na
  NUVEM com o merge (o envio à 99 só sai da nuvem). Nada a empacotar por esta entrega: a pausa e o preço da opção gravados
  na loja chegam à nuvem pelo sincronismo, que enfileira lá.

- **Gestão do catálogo › Complementos — preço no grupo, preço do iFood e pausa por canal (R3, fase F3a; mig 403 só
  nuvem; não mexe no `sync-daemon`).** Na NUVEM com o merge: a aba, as rotas, o cardápio digital servido pela nuvem e o
  envio ao iFood. **No `.zip` 1.30.13:** o balcão, as comandas e o cardápio servidos pelo servidor da loja passam a
  esconder o complemento pausado no Regem. A nuvem só grava a pausa por canal com todos os servidores de loja da empresa
  na 1.30.13 (a coluna `opcao.canais_pausados` vem da mig 401, no mesmo `.zip`).

- **A 99 na Gestão do catálogo — preço, pausa, nome e descrição item a item (R3, fase F2; ⚠️ MIG 401 vai no `.zip`;
  a 402 é só nuvem).** Na NUVEM com o merge: a fila e o envio à 99 (`updateItem`/`updateItemStatus`), a coluna "99" em
  Produtos e preços, o "Exportar catálogo" com o preço na 99 — tudo atrás do direito `precos_na_99` (nasce desligado).
  **No `.zip` 1.30.13:** a mig 401 (`produto.preco_99`/`na_99`, `opcao.preco_99`/`canais_pausados`) no banco da loja e o
  código que lê e grava esses campos. ⚠️ **A distribuição só consegue ligar o direito numa empresa com servidor de loja
  depois de ele estar na 1.30.13** (`VERSAO_MINIMA_PRECOS_NA_99`, conferida no console). **Se o corte da 1.30.13 sair sem a
  mig 401, subir essa constante (`backend/src/common/precos-na-99.ts`) para a versão que a trouxer.** Mexe no
  `sync-daemon` só na lista `SO_NUVEM` (a fila `food99_envio`, que a loja não tem): nada muda na loja por isso; o `.exe`
  já está pendente pelo O3/O14.

- **KDS: os avisos de cada tela e a faixa da pausa dos canais (onda 2 da auditoria do KDS; mig 408 — coluna nova em
  `kds_tela_ajuste`, que sincroniza; não mexe no `sync-daemon`).** Na NUVEM com o merge: cada aviso ao KDS leva o tipo, a
  gaveta ⚙ tem a aba "Avisos" e a faixa da pausa aparece no KDS aberto pela nuvem. **No `.zip` 1.30.13:** a migration 408
  no banco da loja (sem ela, a escolha feita na nuvem não desce — o sync só copia as colunas que existem dos dois lados —
  e o KDS da loja usa o padrão do tipo de tela), a faixa da pausa no KDS servido pelo servidor da loja e o tipo nos avisos
  que ele manda.

- **KDS para a cozinha enxergar — a tela na versão 2 (onda 2 da auditoria do KDS; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: cartão neutro com a cor só no selo do tempo, letra maior, cabeçalho compacto
  (o do aparelho no ⚙), faixas claras, rodapé parado com "Ciente", aviso curto a cada toque, "Finalizar todos" em
  diálogo, encomenda com "começa HH:MM" e o resumo ao lado a partir de 900 px. **No `.zip` 1.30.13:** a mesma tela no KDS
  servido pelo servidor da loja e o horário da encomenda na fila dele (sem o `.zip`, o KDS da loja segue na versão de
  antes e a encomenda segue sem horário).

- **A senha não repete entre a nuvem e o servidor da loja (auditoria do KDS, O13; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: a senha que a nuvem dá (o delivery com o servidor da loja fora) sai acima da
  maior já usada no período naquela loja e origem — os cartões e as vendas que o servidor mandou. **No `.zip` 1.30.13:** o
  mesmo no servidor da loja (ao voltar, continua acima do que a nuvem deu enquanto ele estava fora). Sem o `.zip`, a loja
  ainda pode repetir uma senha D que a nuvem deu durante a queda.

- **Pedido cancelado pelo canal enquanto o servidor da loja aceitava + cartão cancelado mais velho (auditoria do KDS,
  O3 e O14; SEM migration; ⚠️ MEXE NO `sync-daemon` → pede `.exe` além do `.zip`).** Na NUVEM com o merge: o envio da
  loja não tira mais o pedido de 'cancelado' (só para 'concluido'), o 'cancelado'/'concluido' de maior precedência entra
  mesmo mais velho, e o cartão cancelado da loja entra mesmo mais velho. **No `.zip` 1.30.13 + `.exe`:** o
  `edge/sync-daemon.mjs` (o pull/restore deixa descer o cancelado mais velho do pedido e do cartão e guarda o vínculo do
  pedido com a venda daqui) e o `EdgePedidosProcessor` (desfaz a venda e o cartão do pedido que desceu cancelado). Sem os
  dois na loja, o cancelamento de canal que chega depois do aceite do servidor segue sem descer — a nuvem já não deixa o
  pedido voltar a "confirmado", mas a venda e o cartão da loja só são desfeitos com o servidor novo.

- **KDS — achados restantes (auditoria do KDS, onda 1, PR 5; SEM migration; não mexe no `sync-daemon`).** Na NUVEM com o
  merge. **No `.zip` 1.30.13:** no servidor da loja, o item de canal sem cadastro na cozinha (também na via que ele monta
  da venda da nuvem), o número no dia da operação, a fila do PDV com janela e a mesa do QR na própria loja.

- **KDS — tela (auditoria do KDS, onda 1, PR 4; SEM migration; não mexe no `sync-daemon`).** Na NUVEM com o merge. **No
  `.zip` 1.30.13:** a tela do KDS servida pelo servidor da loja (faixa de falha da leitura, "Finalizar todos" só o visível,
  letreiro inteiro, painel de entrega estável, áudio). Servidor velho ignora os `ids` do "Finalizar todos" (finaliza a
  fila inteira, como antes).

- **Alertas do KDS (auditoria do KDS, onda 1, PR 3; SEM migration; não mexe no `sync-daemon`).** Na NUVEM com o merge.
  **No `.zip` 1.30.13:** o KDS da loja com servidor fala com o tempo real DELE — a sala da loja, a prioridade normalizada e
  o condicional por loja só valem lá com o `.zip` (a tela nova manda `unidade` no handshake; servidor velho ignora).

- **Pagamento pendente, aceite e avanço do pedido (auditoria do KDS, onda 1, PR 2b; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge (entrada, aceite, resgate). **No `.zip` 1.30.13 — importante para a loja com
  servidor:** é o servidor da loja que aceita em 15 s os pedidos que descem; sem o `.zip` ele continua aceitando o Pix/cartão
  online ainda não pago e o aceite segue sem a trava (o resgate da nuvem já respeita).

- **Retirada finalizada pelo canal (auditoria do KDS, onda 1, PR 2a; SEM migration; não mexe no `sync-daemon`).** Na
  NUVEM com o merge (é lá que a Anota Aí e o Cardápio Web refletem o status): a retirada paga que o canal finaliza conclui
  (estoque e cartão); a "a pagar" fecha só o cartão da cozinha. O cartão fechado desce ao servidor da loja pelo sync. **No
  `.zip` 1.30.13:** o mesmo no servidor da loja quando é ele que lê o canal.

- **KDS — avanço e rota (auditoria do KDS de 11/11, onda 1, PR 1; SEM migration; não mexe no `sync-daemon`).** Na NUVEM
  com o merge (KDS que opera pela nuvem). **No `.zip` 1.30.13** (o KDS da loja com servidor fala com o servidor dela): o
  toque com a etapa vista (toque duplo não pula etapa), "Entregar" só no KDS de entrega pelo cadastro, o ticket da etapa no
  modo comum, a corrente sem estações, o KDS desligado pulado, o módulo KDS desligado mandando os itens ao papel, o
  despacho imprimindo no Entregue e a impressora do ticket conferida. A tela nova do KDS manda `de`; servidor velho
  ignora o campo (nada quebra).

- **A pausa dos pedidos — F5: o iFood (pelo Orzuni) e a 99 pausados pelo Regem (10/11; SEM migration; não mexe no
  `sync-daemon`).** Na NUVEM com o merge: o painel da nuvem pausa o iFood e a 99 e a rotina da nuvem leva ao canal (as
  credenciais só existem lá). **No `.zip` 1.30.13:** o painel do servidor da loja passa a mostrar os cartões do iFood e da 99
  (pergunta à nuvem pela rota `GET /delivery/pausas/canais/loja`, com o token do sync), a linha de tempo da 99 e a situação no
  canal nas faixas; a pausa feita no servidor da loja sobe pelo sync (a `pausa_canal` já sincroniza) e a nuvem leva ao canal.
  Sem o `.zip`, o servidor da loja segue mostrando só o cardápio digital (nada quebra). **11/11:** o cartão "Todos os
  canais" no diálogo (só tela) — no servidor da loja também só com o `.zip`.

- **A pausa dos pedidos — F4 (10/11; mig 396 NÃO cloud-only — `cardapio_config.pausa_audio`; não mexe no `sync-daemon`).**
  Na NUVEM com o merge (é lá que o atendente recebe; vale depois de o dono trocar a linha do n8n). **No `.zip` 1.30.13:** a
  396 no banco da loja (o `cardapio_config` sincroniza; o servidor da loja lê todas as colunas).

- **A pausa dos pedidos — F3 (10/11; mig 394 NÃO cloud-only — `cardapio_config.pausa_mensagem`; mig 395 `@cloud-only` —
  tabela `pausa_aviso_cliente`; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com o merge: a
  mensagem pronta que o atendente manda (é na nuvem que ele recebe), o ajuste do texto e o aviso do cardápio online com o
  texto da loja. **No `.zip` 1.30.13 e no próximo `.exe`:** a 394 no banco da loja (o `cardapio_config` sincroniza; o
  servidor da loja lê todas as colunas) e a classificação da tabela no `sync-daemon`; a prévia do diálogo no painel da loja.

- **A pausa dos pedidos — F2 (10/11; mig 393 NÃO cloud-only — duas colunas no `cardapio_config`: `pausa_aviso_min`,
  `pausa_som`; não mexe no `sync-daemon`).** Na NUVEM com o merge: o contador, "+10/+30 min", o aviso e o grupo de ajustes.
  **No `.zip` 1.30.13:** o painel do servidor da loja com o contador e o aviso (vem junto com a F1) e a 393 no banco da
  loja (o ajuste salvo na nuvem desce pelo `cardapio_config`).

- **A pausa dos pedidos por canal — F1 (10/11; mig 392 NÃO cloud-only — tabela nova `pausa_canal`, sincronizada nos
  dois sentidos; mexe em `backend/edge/sync-daemon.mjs` SÓ na `PUSH_TABLES`).** Na NUVEM com o merge: o cardápio online
  fecha com o aviso e recusa o pedido durante a pausa, e o painel da nuvem pausa. **No `.zip` 1.30.13 e no próximo
  `.exe`:** o painel do servidor da loja com o diálogo novo e a faixa (o painel da loja na versão de hoje ainda mostra o
  menu antigo, que só marcava a `delivery_config` e não fecha nada), a tabela e a subida dela pelo `sync-daemon` (a pausa
  feita no painel da loja chega à nuvem — é lá que o cardápio e o atendente leem).

- **Vagas e candidatos — F2, a distância até a loja (10/11; mig 397 `@cloud-only` — colunas novas na `candidato`, tabela
  só da nuvem; sem mexer no `sync-daemon`).** Só NUVEM: a rotina da API mede pelo OSRM da VPS e pelo Nominatim; a tela de
  Candidatos é da nuvem (`soNuvem`). Nada a empacotar — a tela nova vai no `.zip` 1.30.13 sem efeito na loja.

- **Vagas e candidatos — F1, a base (10/11; mig 389 `@cloud-only` — 6 tabelas novas: `vaga_pagina`, `vaga_qr`,
  `candidato`, `candidato_experiencia`, `candidato_curso`, `candidato_evento`; mig 390 NÃO cloud-only — a permissão
  `candidatos` nos perfis salvos; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com o merge
  (a página pública e as fichas moram lá; o módulo nem sobe na loja). **No `.zip` 1.30.13 e no próximo `.exe`:** a 390
  (a chave nos perfis da loja) e a classificação das tabelas no `sync-daemon`. Correção do mesmo dia (sem migration, só
  nuvem): o cartão "Funções e salários" em largura inteira (opção `largo` nova no componente de ajustes, sem efeito nas
  outras telas) e os QR de fábrica Instagram, Anúncios e Salão.

- **APK "Regem Entregador" 0.1.0+18 — GERADO em 10/11 06:29 a pedido do dono** ("vamos implementar o apk do
  entregador"; `flutter build apk --release`; o código do app idêntico ao da `origin/main` `41aa2ae7`, conferido com
  `git diff`; `flutter analyze` só com os 5 avisos antigos; 66,4 MB; SHA-256
  `2e2b4d3daa290389cf51731193e1d1a889a85de21ffffaddafb63bfcc81991dc`). Leva tudo do 0.1.0+17 e mais: os avisos do
  atendimento com notificação no celular, a tela do aviso e "Minhas entregas" (#888). Mesma assinatura (debug do PC) —
  instala por cima; na primeira abertura o Android 13+ pede a permissão de notificação. Caminho:
  `C:\Regen\app-entregador\build\app\outputs\flutter-apk\app-release.apk`.

- **Os avisos ao entregador e "Minhas entregas" (10/11; mig 391 `@cloud-only` — tabela nova `entregador_aviso`; mexe
  em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com o merge: o aviso automático (o cliente
  pergunta pelo pedido ou reclama da demora no WhatsApp da loja ou no chat do iFood/99, com o pedido a caminho), as
  rotas do app (`entregador/avisos`, `…/visto`, `…/responder`, `entregador/entregas`) e o bloco "Entregador do pedido"
  com "Avisar o entregador" no caso do Atendimento. **No `.zip` 1.30.13 e no próximo `.exe`:** a classificação da tabela
  no `sync-daemon` e a tela do Atendimento do servidor da loja (o bloco pede à nuvem por `entregador-da-loja`). **APK do
  entregador `0.1.0+18`:** os avisos no topo da tela inicial com notificação no celular (`flutter_local_notifications`
  22.3.3, desugaring no Gradle, permissão `POST_NOTIFICATIONS`), a tela do aviso (ligar, chat, WhatsApp do entregador,
  "a caminho / cheguei / imprevisto" com um toque) e "Minhas entregas" ao tocar em "Meus ganhos".

- **APK "Regem Entregador" 0.1.0+17 — GERADO em 10/11 02:49 por comando do dono** (`flutter build apk --release`; o
  código do app idêntico ao da `origin/main` `c5f839a8`, conferido com `git diff`; `flutter analyze` só com os 5 avisos
  antigos; 66,1 MB; SHA-256 `c3f0009c5fdbc1867749299af66a19b81196480226e4f640a8bd43775214cd0d`). Leva TODO o acumulado do
  app do entregador: o "Ligar" pela central do iFood com o localizador e direto na 99 (#882), o chat com o cliente do
  iFood/99 (#882), as logos dos canais (#882), o código da 99 sem sinal conferido pelo telefone (#883), o WhatsApp do
  próprio entregador na 99 (#886) e o que estava pendente desde 31/10 (o "não consigo falar", a resposta do cliente, a
  observação do pedido, a posição do toque no "Entregue" sem código). Mesma assinatura (debug do PC) do 0.1.0+16 —
  instala por cima. Caminho: `C:\Regen\app-entregador\build\app\outputs\flutter-apk\app-release.apk`.

- **O entregador e o cliente do iFood e da 99 (09–10/11; mig 388 `@cloud-only` — `robo_config.cliente_99_whatsapp` e a
  tabela `pedido_aviso_99`; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com o merge: o
  chat do entregador pela ponte (rotas `entregador/pedido/:id/chat`, o robô do chat fica quieto 15 min depois da fala do
  entregador), a ligação (`ligacao` no pedido: iFood = central + localizador; 99 e cardápio = direto, com "+"), o
  "compartilhar minha posição" (`entregador/pedido/:id/minha-posicao`), o ajuste "Falar com o cliente da 99 pelo
  WhatsApp" (nasce DESLIGADO; Delivery › Configurações › Robô de atendimento) com o "saiu" + rastreio pela rotina
  `AvisoDa99Processor`, o "chegando" e o "sem contato" da 99 pelo WhatsApp, a cerca de 70 m do marketplace só com
  endereço completo quando o pedido não traz a posição, a logo da loja na lista do app e a linha do código da 99 no
  rastreio `/r/`. **No `.zip` 1.30.13 e no próximo `.exe`:** a classificação da tabela no `sync-daemon` e o cartão do
  ajuste na tela do servidor da loja (lê e grava pela nuvem, como o aviso de atraso). **APK do entregador `0.1.0+17`
  (acumulado, sob comando):** "Ligar" pela central do iFood com o localizador em espera (o celular pergunta se manda os
  números) e direto na 99 com "+"; "Chat com o cliente" no pedido do iFood/99 (tela nova `chat_screen.dart`, respostas
  rápidas, reenvio sem duplicar, marca de mensagem nova na lista e no pedido); "Não acho o endereço: mandar minha
  posição"; o "não consigo falar" também na 99 quando a loja liga o ajuste; a logo do canal e o código do pedido no
  canal na lista, no roteiro e no topo do pedido (as logos do painel em `assets/canais/`).

- **O código da 99 sem internet (10/11; ERR-427; sem migration).** Na NUVEM com o merge: o pedido da 99 passa a
  `conferencia: 'online'` + `codigoOffline.hash` (os 4 últimos números do telefone do cliente). O APP INSTALADO hoje
  passa a tratar a 99 como o iFood (não guarda nada sem sinal) — já no ar com o merge, sem APK. **APK do entregador
  `0.1.0+17` (acumulado):** sem sinal, guarda só o código da 99 que bate com o telefone do cliente; o que não bate é
  recusado na hora ("confira com o cliente antes de sair").

- **O cliente da 99 pelo WhatsApp DO ENTREGADOR (10/11; sem migration).** O dono: a loja não inicia conversa com o
  cliente da 99 pelo WhatsApp dela (o ajuste "Falar com o cliente da 99 pelo WhatsApp" fica desligado) — trata pelo chat
  e pelo Atendimento; quem fala pelo WhatsApp é o entregador, do celular dele. Na NUVEM com o merge: o pedido leva
  `rastreioUrl` (o link do acompanhamento). **APK do entregador `0.1.0+17` (acumulado):** no pedido da 99, "Mandar o
  acompanhamento", "Não consigo falar" e "mandar minha posição" abrem o WhatsApp do entregador com o texto pronto.

- **As marcações do Instagram (09/11; mig 387 `@cloud-only` — tabela nova `instagram_marcacao` e dois ajustes em
  `instagram_conta`; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com o merge (o aviso da
  Meta, a IA e a resposta moram lá; a IA usa `ANTHROPIC_API_KEY` — sem ela, o agradecimento padrão e nenhuma sugestão).
  **No `.zip` 1.30.13 e no próximo `.exe`:** a classificação da tabela no `sync-daemon` e a tela do servidor da loja (a
  lista "Marcações" pede à nuvem por `instagram-marcacoes-da-loja`).

- **O Messenger do Facebook (08/11; mig 386 `@cloud-only` — `messenger_conta`, `messenger_mensagem`, `messenger_contato`,
  `messenger_escolha`; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com o merge (o login,
  o aviso da página, o robô e a Send API moram lá; precisa de `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` e
  `FACEBOOK_VERIFY_TOKEN` no `regem-api`; no app do tipo empresa, também `FACEBOOK_LOGIN_CONFIG_ID` — 09/11, ERR-415: só
  nuvem, nada muda na loja). **No `.zip` 1.30.13 e no próximo `.exe`:** a classificação das quatro tabelas
  no `sync-daemon` e a tela do servidor da loja (a conversa do caso pede à nuvem por `messenger-da-loja`).

- **"Corrigir" no WhatsApp (08/11; mig 385 `@cloud-only` — tabela nova `whatsapp_do_robo`; mexe em
  `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com o merge (o robô e a caixa moram lá). **No `.zip`
  1.30.13 e no próximo `.exe`:** a classificação da tabela no `sync-daemon`; no servidor da loja a lista pede à nuvem e o
  `doRobo` vem `false` (sem efeito de comportamento).

- **Os comentários do Instagram — F6 (08/11; mig 384 `@cloud-only` — tabela nova `instagram_comentario` e
  `instagram_conta.comentarios_robo`/`comentarios_fila`; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).**
  Na NUVEM com o merge (o aviso da Meta, o robô e a Graph moram lá). **No `.zip` 1.30.13 e no próximo `.exe`:** a
  classificação de `instagram_comentario` no `sync-daemon` e a tela do servidor da loja (o "💬 Comentários" pede à nuvem
  pelas portas novas `instagram-comentarios-da-loja`).

- **O atendente virtual no chat do iFood e da 99 — F5 (08/11; mig 383 `@cloud-only` — só colunas novas em tabelas que já
  são SO_NUVEM: `robo_config.chat_robo_modo`, `chat_plataforma_msg.robo_ia` e `robo_entregue_em`,
  `atendente_teste.plataforma`; sem `edge/`, sem mudança no `sync-daemon`).** Na NUVEM com o merge (o robô, a ponte do
  chat e a rotina dos 2 minutos moram lá). **No `.zip` 1.30.13:** só a tela — o ajuste "Quem responde no chat", o canal
  "Chat iFood/99" no teste do atendente, o "Corrigir" no caso do chat e o fundo recortado com diálogo do caso aberto
  (ERR-401) —, sem efeito de comportamento no servidor da loja. Ponte do chat: sem versão nova (segue a 0.7.3).

- **Treinar o atendente — F4 (08/11; mig 382 `@cloud-only` — `atendente_teste`, `atendente_teste_msg`,
  `atendente_conhecimento`, as três SO_NUVEM; mexe em `backend/edge/sync-daemon.mjs` SÓ na lista `SO_NUVEM`).** Na NUVEM com
  o merge. **No `.zip` 1.30.13 e no próximo `.exe`:** a classificação das três tabelas no `sync-daemon` (sem ela o sync
  da loja não sabe que são só da nuvem) e a tela do servidor da loja com o botão "🧪 Testar o atendente" (lá a gaveta
  diz que o teste é pela nuvem).

- **Os assuntos que não são pedido — F3 (07/11; mig 381 `@cloud-only` — só `robo_config.atendente_assuntos`, SO_NUVEM;
  nenhuma estrutura nova em `atendimento_chamado`: o recado vai em `detalhe.responsavel`; sem `edge/`).** Na NUVEM com o
  merge (nasce "Como hoje" nos três assuntos). **No `.zip` 1.30.13:** a tela do servidor da loja mostra "📋 Recados" e o
  grupo novo (lá os ajustes são "só pela nuvem").

- **O perfil do atendente virtual por canal — F2 (07/11; mig 380 `@cloud-only` — só a coluna `robo_config.atendente_perfis`,
  SO_NUVEM; sem `edge/`).** Na NUVEM com o merge (nasce em "Como hoje" — as instruções do robô ficam idênticas até a loja
  escolher, em Delivery › Configurações › Atendimento › Perfil do atendente virtual). **No `.zip` 1.30.13:** só o grupo novo
  na tela do servidor da loja (lá os ajustes do atendimento são "só pela nuvem").

- **O horário da equipe — F1 do atendente virtual (07/11; mig 379 `@cloud-only` — só colunas em `robo_config`, que já
  é SO_NUVEM; nenhuma estrutura nova em `atendimento_chamado`, que sincroniza: o recado vai em `detalhe.recado`; sem
  `edge/`).** Na NUVEM com o merge (nasce em "Sempre" — nada muda até a loja escolher "No horário da loja" em
  Delivery › Configurações › Atendimento › Horário da equipe). **No `.zip` 1.30.13:** a tela Atendimento do servidor da
  loja separa os recados da noite ("🌙 Para a abertura", o selo "Recado das HH:MM") e pede a fila com `comRecados`; a
  faixa "Fora do horário da equipe" não aparece lá (a `robo_config` é só da nuvem). O app Android não muda (não recebe
  o recado que espera).

- **O topo compacto da tela Atendimento (07/11; só tela, sem migration, sem `edge/`).** Na NUVEM com o merge. **No `.zip`
  1.30.13:** a mesma tela no servidor da loja (o teste grátis vira selo na barra do topo do Atendimento; as outras telas
  só ganham a barra que quebra a linha no estreito).

- **O robô responde no Direct do Instagram (07/11; mig 378 `@cloud-only` — só colunas em `instagram_conta`, que já é
  SO_NUVEM; sem `edge/`).** Na NUVEM com o merge (nasce DESLIGADO — Delivery › Configurações › Atendimento, grupo
  "Instagram Direct", "Robô responde no Direct"); o robô é o mesmo fluxo do n8n do WhatsApp (nada a importar). **No `.zip`
  1.30.13:** no servidor da loja, "Conversas agora" mostra o Direct com o robô e o "Assumir" do Direct (os dois pedem à
  nuvem, como os outros canais) e o grupo de ajustes novo. Junto, a política de privacidade com o Instagram (#862, só tela).

- **Instagram Direct na fila (06/11; mig 377 `@cloud-only`; toca `backend/edge/sync-daemon.mjs` — só a lista SO_NUVEM).**
  Na NUVEM com o merge, mas só funciona depois que a distribuição configurar o app na Meta (`INSTAGRAM_APP_ID`,
  `INSTAGRAM_APP_SECRET`, `INSTAGRAM_VERIFY_TOKEN` no `regem-api` do Dokploy; sem elas o grupo diz "A Regem está
  liberando o Instagram com a Meta"): Delivery › Configurações › Atendimento, grupo "Instagram Direct" (conectar a conta
  profissional da loja); a conversa do Direct vira caso e a gestão responde pelo Regem. **No `.zip`/`.exe` 1.30.13:** a lista
  das tabelas só da nuvem no `sync-daemon` e, no servidor da loja, a conversa e a resposta do caso pedem à nuvem.

- **Números do atendimento (06/11; sem migration; sem `edge/`).** Na NUVEM com o merge: a página Relatórios ›
  Atendimento (e o botão "Números do atendimento" no topo do Atendimento), só de gerente e presidente — o placar por canal
  (no chat do iFood, tempo médio e taxa de resposta, a régua que o iFood mostra ao cliente), as reclamações por motivo e
  por produto e quanto custou; e o passo opcional "O que aconteceu?" no "Resolver o caso" (grava `detalhe.classificacao`).
  **No `.zip` 1.30.13:** no servidor da loja a página pede a conta à nuvem pelo token do servidor (as mensagens do chat
  moram lá) e o "Resolver" passa a gravar o motivo no caso local (sobe com o sincronismo).

- **Copiloto do atendimento (06/11; mig 376 `@cloud-only`; dependência nova `@anthropic-ai/sdk` 1.1.0 no backend; sem
  `edge/`).** Na NUVEM com o merge (nasce DESLIGADO — Delivery › Configurações › Atendimento, grupo "Copiloto"; e só
  aparece com `ANTHROPIC_API_KEY` no serviço `regem-api` do Dokploy, a chave da DISTRIBUIÇÃO): o botão "✨ Sugerir
  resposta" no caso do WhatsApp e no chat do iFood/99 põe uma sugestão na caixa de escrever; nada é enviado sozinho. **No
  `.zip` 1.30.13:** só a dependência nova no `node_modules` do backend (a rota é só da nuvem; no servidor da loja o
  botão não aparece).

- **Dois salvamentos juntos das configurações de linha única não dão mais erro (06/11; ERR-391; sem migration, sem
  `edge/`).** As configurações da empresa/loja que ganharam o id da chave na 339 (`delivery_config`, `tef_config`,
  `kds_cor_config`, `entitlement`) têm dois únicos; gravar com `on conflict` de um só, ou "lê; atualiza ou insere",
  deixava o segundo salvamento ao mesmo tempo cair com 23505 (500 na tela). Agora: cria se não existe ("não faz nada") e
  grava pela chave — os liga/desliga de módulo por `common/gravar-entitlement.ts`. Na nuvem com o merge; **no `.zip`
  1.30.13** vale também no servidor da loja (as telas de ajuste salvam lá).

- **Gerente no WhatsApp, parte 5b — decidir pelo botão (06/11; sem migration, sem `edge/`).** Na NUVEM com o merge (dentro
  do ajuste da 5a, que nasce desligado): a decisão chega com botões (API oficial) ou enquete (conexão por QR), em passos
  — ação, motivo da lista da plataforma, insumos (cancelamento do cardápio), confirmar —, com o limite "Aceitar pelo
  WhatsApp até" (R$ 100,00 de padrão; só no aceitar). Executa pelos MESMOS serviços da tela (`responderComo` da disputa e
  da 99; `autorizadoPor` no `DeliveryService.cancelar`, que só o caminho do WhatsApp passa). **No `.zip` 1.30.13:** só o
  código novo do `cancelar` e do `decidirCancelamento` (parâmetro opcional no fim, sem efeito na loja — quem decide pelo
  WhatsApp é a nuvem).

- **Gerente no WhatsApp, parte 5a (06/11; mig 375 `@cloud-only`, toca `backend/edge/sync-daemon.mjs`).** Na NUVEM com o
  merge (nasce DESLIGADO — Delivery › Configurações › Operação › Atendimento, grupo "Gerente no WhatsApp"): cada gerente
  e presidente liga o próprio WhatsApp mandando "REGEM 123456" à loja; a decisão com prazo e o caso que ninguém pegou
  chegam ao WhatsApp dele com o link do caso. Tudo na nuvem (webhooks e rotina) — a loja não tem as tabelas. **No
  `sync-daemon.mjs` (vai no próximo `.zip`/`.exe`):** `gestor_whatsapp` e `aviso_gestor_whatsapp` na lista SÓ-NUVEM
  (classificação, sem efeito na loja, que não tem as tabelas). A tela de ajustes no servidor da loja segue "só pela nuvem".

- **Avaliações do iFood na Central de atendimento (06/11; sem migration, sem `edge/`).** Na NUVEM com o merge (nasce
  DESLIGADO — Delivery › Configurações › Operação › Atendimento, grupo "iFood · disputas e chat", "Avaliações do iFood na
  fila"; e só funciona depois de a distribuição liberar o módulo de avaliações no app do iFood): a rotina de 30 min traz a
  avaliação que pede uma pessoa como caso, e a gestão responde no caso. **No `.zip` 1.30.13:** a resposta dada na tela do
  servidor da loja (vai pela nuvem, `avaliacao-da-loja`) e a renovação do token do iFood sem apagar ajuste (V82 — sem
  efeito na loja, que não fala com o iFood).

- **Os eventos do iFood que o Regem ainda não trata vão à telemetria (09/11; sem migration — ERR-421).** Só nuvem (o poller
  do iFood não roda no servidor da loja): nada muda no `.zip`/`.exe`.

- **A saída da entrega da loja pelo app da 99 chega ao Regem (09/11; sem migration — ERR-419).** Nuvem: o poller da 99
  pergunta à 99 o estado dos pedidos de entrega da loja abertos e o que saiu pelo app da 99 vira "Em rota" (o aviso "saiu"
  do chat nasce). **No `.zip` (próximo corte):** só a gravação condicional do reflexo de status (`delivery.service.ts`) —
  o servidor da loja não fala com a 99; nada muda no `.exe`.

- **Ponte do chat 0.7.5 — o Gestor do iFood volta sozinho ao quadro "Pedidos" (09/11; sem migration, sem mudança na
  nuvem).** Só o programa `ponte-chat/` (ainda sem instalador): ao reiniciar, o Gestor abre em "Início" e a fila de saída
  do iFood esperava alguém clicar em "Pedidos" (ERR-418); agora, fora de "Pedidos" e com a tela parada há 60 s, a ponte
  clica no item do menu (só navegação). Neste PC vale ao reiniciar a ponte. Nada muda no `.zip`/`.exe` do Regem.

- **Ponte do chat 0.7.4 — o envio pela 99 destravado e o motivo da fila parada no diagnóstico (09/11; sem migration,
  sem mudança na nuvem).** Só o programa `ponte-chat/` (ainda sem instalador): fecha a notificação da 99 ("verifique sua
  conexão de internet") que ficava na frente do botão do chat — o envio pela 99 nunca saía —, e grava no diagnóstico
  cada mudança da situação da fila de saída. Neste PC (a ponte roda da pasta do repositório) vale ao REINICIAR a ponte
  (~1 min sem ler o chat — de preferência com a loja fechada). Nada muda no `.zip`/`.exe` do Regem.

- **Ponte do chat 0.7.1 — a 1ª fala da equipe numa conversa nova do iFood entra no Atendimento (06/11; sem migration,
  sem mudança na nuvem).** Só o programa `ponte-chat/` (ainda sem instalador — gerar sob comando): da conta da loja, só os
  avisos automáticos do iFood (pelo texto) ficam de fora. Nada muda no `.zip`/`.exe` do Regem.

- **O robô põe item no pedido JÁ PAGO no Pix e cobra a diferença (06/11; mig 373 `@cloud-only`).** Na NUVEM com o merge
  (nasce DESLIGADO — o dono liga em Delivery › Configurações › Operação › Atendimento, grupo "Pedido alterado", "O robô
  cobra no Pix o item posto em pedido já pago"): a
  conferência com o Pix de 5 min, o código, a faixa "Segure o pedido" no Atendimento e, pago, a mudança pela alteração da
  equipe — numa loja SEM servidor ligado, tudo já vale. **No `.zip` 1.30.13 (obrigatório para a loja com servidor):** o
  servidor da loja aplicar a alteração "pedida" com a diferença paga (`pagoNaHora` no `aplicarAlteracaoPedida`) e a faixa
  na tela do Atendimento de lá (lê da nuvem, `adicionais-pix-da-loja`). ⚠️ O robô só oferece o Pix quando o servidor está
  na versão que aplica a pedida (`VERSAO_QUE_APLICA_ALTERACAO` = 1.30.13); **se o corte 1.30.13 sair SEM este PR, subir a
  constante** para a versão que o tiver — senão o servidor antigo recusa a pedida e o Pix volta ao cliente. No
  `.exe`: só a classificação `pedido_adicional_pix` em SO_NUVEM no `edge/sync-daemon.mjs` (sem efeito na loja).

- **Estorno do Pix no cancelamento + o "Salvar" do aniversário (06/11; mig 372 `@cloud-only`; ERR-386, ERR-387).** Tudo na
  NUVEM com o merge: a rotina de minuto em minuto estorna o pedido cancelado pago online (o cancelamento feito na loja
  chega pelo sincronismo — a loja não precisa do `.zip` para isso); o cliente lê o aviso do estorno no cardápio e no robô; o
  botão do aniversário no cardápio online. **No `.zip`/`.exe` (o mesmo corte 1.30.13):** só a classificação
  `pedido_estorno` em SO_NUVEM no `edge/sync-daemon.mjs` (sem efeito na loja: ela não tem a tabela).

- **"Publicar nas integrações" no Cardápio (06/11; sem migration, sem `edge/`).** Na nuvem, no ar com o merge: o botão
  em Cadastros › Cardápio (GoGeM na hora, pedido de leitura ao Farol, situação do iFood) e o "Publicar no GoGeM" sai de
  Equipamentos. **No `.zip` 1.30.13:** a tela do servidor da loja ganha o botão (e perde o antigo) e o servidor da loja
  passa a pedir à nuvem (`/integracoes/loja/publicar`, token de sync) — o "Publicar no GoGeM" chamado NA LOJA dependia da
  credencial do GoGeM, que só existe na nuvem. Também na tela da loja: o "Conferir de novo" do "Último envio ao iFood".
- **"Ocultar" da lista do Cardápio voltou a funcionar (ERR-385) + "Ocultar" pausa no iFood (mig 371 `@cloud-only`) +
  "Pausado no iFood" (06/11; sem `edge/`).** Na nuvem, no ar com o merge. **No `.zip` 1.30.13:** a correção do PATCH do
  produto no servidor da loja (lá o "Ocultar/Retomar" e a tela de Catálogo seguem dando 400 até o `.zip`) e o botão
  "Pausado no iFood" na tela da loja. A pausa no iFood pelo "Ocultar" feito na loja já vale (a nuvem enfileira quando a
  mudança chega pelo sincronismo).

- **iFood pelo Orzuni — "Último envio ao iFood" na tela (R2b; 06/11; sem migration, sem `edge/`).** Na nuvem, no ar com o
  merge. **No `.zip` 1.30.13:** a tela do servidor da loja passa a mostrar a lista, que o servidor pede à nuvem
  (`/orzuni/loja/envios`, token de sync); sem o `.zip`, a tela da loja nem tem a seção (e o direito só liga com a 1.30.13).
- **Ponte do chat 0.7.0 — a ponte ENVIA pela 99 (Etapa 4b; 06/11; sem migration, sem mudança na nuvem).** Só o programa
  `ponte-chat/` (ainda sem instalador — gerar sob comando): "Responder pela 99 neste PC" (nasce desligado) e o envio
  automático pela 99 — busca o pedido, abre a conversa com clique de mouse, confere o número duas vezes, aperta o
  "Enviar" da conversa (nunca o "Cheguei" do resumo) e confirma pela resposta da 99; devolve a tela como estava. Nada muda
  no `.zip`/`.exe` do Regem.

- **iFood pelo Orzuni — o envio (R2a; 06/11; mig 370 `@cloud-only`).** Tudo na NUVEM (fila, gatilhos, despacho, console):
  a edição feita na loja chega pela sincronização e sai de lá — **a loja não precisa do `.zip` para o envio**. No `.zip`/
  `.exe` (o mesmo corte 1.30.13): só a classificação `orzuni_ligacao`/`orzuni_envio` em SO_NUVEM no `edge/sync-daemon.mjs`
  (sem efeito na loja: ela não tem as tabelas) e o texto novo da seção "iFood" na tela do servidor da loja.
- **Ponte do chat 0.6.0 — a ponte LÊ o chat da 99 (Etapa 4a; 05/11; sem migration).** Na nuvem com o merge: a mensagem
  da 99 liga ao pedido pelo cliente (`raw.receive_address.uid`), o id e o número do pedido saem do pedido ligado (também
  no iFood), o sinal "99 só lendo" aparece na faixa do Atendimento e em Equipamentos, e o robô não responde num canal em
  que nenhum PC envia (ERR-382 — vale já para o iFood com a ponte pausada ou sem login). **No programa `ponte-chat/`
  0.6.0** (ainda sem instalador — gerar sob comando): "Abrir a 99 (usuário extra)" numa janela própria, a leitura do IM da
  99, "Parar de ler a 99 neste PC" e a linha da 99 na janela do estado. Nada muda no `.zip`/`.exe` do Regem (o ícone
  "Regem neste PC" segue mostrando só o iFood até um `.exe` novo).

- **Ponte do chat 0.5.1 — o envio automático abre a conversa no Gestor de verdade (05/11; ERR-380; sem migration).** Só o
  programa `ponte-chat/` (ainda sem instalador — gerar sob comando): espera o resumo do pedido assentar antes de clicar no
  chat (o clique cedo se perdia) e clica de novo uma vez se nada abriu; fecha a conversa pelo `close-icon` e o resumo por
  "Fechar detalhes"; e reconhece o eco da 1ª mensagem de uma conversa nova (volta pela conta da loja — ERR-381). Nada muda
  no `.zip`/`.exe` do Regem nem na nuvem.

- **Preço no iFood e "está no iFood" no cadastro — R1 do Orzuni (05/11; mig 369, roda TAMBÉM no servidor da loja; sem
  `edge/`).** Colunas `produto.preco_ifood`, `produto.no_ifood` e `opcao.preco_ifood`; seção "iFood" no produto e campo na
  janela da opção, só com o direito `ifood_pelo_orzuni` ligado (nasce desligado; nada é enviado ao iFood). **No `.zip`
  1.30.13:** a migration e a tela no servidor da loja. ⚠️ **O direito só se liga numa empresa depois que TODOS os servidores
  de loja dela estiverem na 1.30.13** (a linha de ligar confere `edge_status.versao`) — antes disso o preço iFood editado
  na nuvem poderia voltar vazio da loja (ver a mig 369).
- **A ponte do chat no ícone "Regem neste PC" (05/11; sem migration; ⚠️ pede `.exe` novo nos PCs).** O ícone da estação
  (`edge/bandeja/RegemEstacao.cs`) lê o `estado-da-ponte.json` que o programa da ponte grava e, num PC onde a ponte roda,
  mostra a linha "Ponte do chat: responde o chat - iFood logado" (pausada, fechada, sem login…) e os itens "Abrir a ponte
  do chat" e "Pausar/Retomar a ponte do chat" (chama o programa da ponte com `--abrir`/`--pausar`/`--retomar`; só o
  executável da ponte). **Só chega aos PCs clientes com o `.exe` novo** (o ícone deles muda só reinstalando); o `.zip`
  troca o `edge\bandeja` apenas no PC do servidor. Nada muda no servidor nem na nuvem.

- **Ponte do chat — "Pausar a ponte" e a janela "Estado da ponte" (05/11; mig 368 só na nuvem: `chat_ponte.pausada_em`).**
  Na nuvem com o merge: a ponte pausada no PC não responde nem fica de reserva (a reserva assume), e Equipamentos, a faixa
  do Atendimento e os ajustes dizem "pausada neste PC" e onde retomar. **No programa `ponte-chat/` 0.5.0** (ainda sem
  instalador — gerar sob comando): "Pausar/Retomar a ponte neste PC" no menu do ícone e na janela nova "Estado da ponte"
  (o clique no ícone); a pausa fica guardada no PC; os comandos `--abrir`, `--pausar` e `--retomar` (o programa aberto
  atende) e o arquivo `estado-da-ponte.json` na pasta do programa — o canal com o ícone "Regem neste PC" (que passa a
  usá-los no próximo `.exe` — ver o item acima). **No `.zip` 1.30.13:** só as telas.

- **A faixa da ponte e "Conversas agora" no servidor da loja (05/11; sem migration).** Na nuvem com o merge: as rotas que
  o servidor da loja chama (`atendimento/ponte-da-loja`, `conversas-da-loja`, `conversas-da-loja/assumir`, token do
  servidor). **No `.zip` 1.30.13:** o servidor da loja passa a pedir à nuvem a faixa da ponte (guardada, sem a fila esperar
  a internet) e "Conversas agora"/"Assumir a conversa"; a tela de lá passa a mostrar os dois. Nada no `sync`/`edge`.
  **Conferir na loja depois de instalar.**

- **PIX do cardápio online pela Rede — e.Rede (05/11; sem migration).** Na nuvem com o merge: o cardápio online cobra o
  PIX pela Rede como 3º gateway (nasce desligado: a loja liga em Delivery › Configurações › Integrações › "Rede (e.Rede)"
  com o PV e a chave de integração; precisa de conta Itaú e do PIX habilitado no portal da Rede); a conferência de minuto
  e o prazo do PIX rodam só na nuvem. **No `.zip` 1.30.13:** só a tela — o rodapé do painel de Delivery deixa de listar
  os gateways de PIX como canal de pedidos, e o cartão da Rede em Integrações (as rotas são da nuvem); a integração
  `rede` (tabela `integracao`) não sincroniza; nada no `sync`/`edge`.

- **"Conversas agora" com o WhatsApp (05/11; sem migration).** Na nuvem com o merge: para quem atende a caixa do WhatsApp
  e com o robô dele ligado, a situação "Conversas agora" traz também as conversas do WhatsApp em que o robô está, com
  "Assumir a conversa". **No `.zip` 1.30.13:** a tela; no servidor da loja, pela nuvem (ver "A faixa da ponte e
  Conversas agora no servidor da loja", acima); nada no `sync`/`edge`.

- **Ponte do chat em Equipamentos (05/11; sem migration).** Na nuvem com o merge: em Configurações › Equipamentos, a
  ponte aparece no cartão do PC onde roda, com o papel de agora, os logins e o movimento de hoje, e a faixa "em ordem /
  aviso". **No `.zip` 1.30.13:** só a tela (no servidor da loja a ponte segue em "Outros aparelhos" e o aviso diz que o PC
  dela só aparece na nuvem); nada no `sync`/`edge`.

- **Ponte do chat — "Conversas agora" (05/11; mig 367 só na nuvem: a ordem das mensagens e dois índices).** Na nuvem com
  o merge: com a ponte ligada, a tela Atendimento ganha a situação "Conversas agora" — as conversas do chat do iFood e da
  99 da última hora sem caso aberto (o que o robô e os avisos atendem), com "Assumir a conversa" (gestão); a resposta do
  robô não aparece mais antes da pergunta (ERR-379). **No `.zip` 1.30.13:** a tela; no servidor da loja, pela nuvem (ver
  "A faixa da ponte e Conversas agora no servidor da loja", acima); nada no `sync`/`edge`; a 367 não vai à loja
  (`@cloud-only`).

- **Ponte do chat do iFood e da 99 — Etapa 3, o robô no chat (05/11; sem migration).** Na nuvem com o merge: com
  "Robô responde no chat" ligado (nasce DESLIGADO), o robô responde o "cadê meu pedido?" pelo dado do pedido e chama a
  equipe no resto (o caso nasce com o resumo dele). **No `.zip` 1.30.13:** só a tela (o campo novo no grupo da ponte, que
  o servidor da loja não mostra — os ajustes são da nuvem); o robô roda na nuvem; nada no `sync`/`edge`.

- **Ponte do chat do iFood e da 99 — Etapa 2 (05/11; sem migration).** Na nuvem com o merge: a fala do cliente no chat
  (trazida pela ponte) abre o caso "Mensagem no chat" na fila do Atendimento; a conversa do pedido aparece no caso
  (também na disputa e no pedido da 99) e a equipe responde por ali — a ponte digita no chat. Com a ponte desligada,
  nada muda. **No `.zip` 1.30.13:** a tela (o bloco do chat no caso) e as rotas do servidor da loja que leem e
  respondem pela nuvem (`atendimento/:id/chat` → `chat-da-loja`, V37); nada no `sync`/`edge`.

- **Ponte do chat do iFood e da 99 — parte B, versões 0.1 a 0.4 (04–05/11; sem migration).** O programa `ponte-chat/`
  (NOVO, Electron) — lê o chat com o pedido (0.2), tem o "Teste de envio" manual com ensaio (0.3) e, na **0.4, ENVIA
  SOZINHO o que a nuvem enfileira** (avisos "saiu"/"chegando"), só com a tela do Gestor livre, sem tomar o teclado, sem
  mexer em rascunho e sem envio em dobro (diário `envios.jsonl` + conferência no histórico da conversa); não abre a 99 —
  ainda **sem instalador**: gerar sob comando do dono (electron-builder NSIS + assinatura pela CA interna, no molde de
  `desktop/`); por enquanto roda do repositório (`npm start` / `npm run observar`). Na nuvem com o merge da 0.1:
  `ponte-chat/mensagens` não grava com a ponte desligada. Nada muda no `.zip`/`.exe` do servidor da loja. **Antes de
  instalar na loja:** o 1º envio automático no Gestor de verdade com o dono olhando (pendência da 0.4).

- **Ponte do chat do iFood e da 99 — parte A2 (04/11; sem migration).** Na nuvem com o merge: os avisos no chat
  ("saiu para entrega" pela rotina de 30 s, só na entrega da loja e com a previsão do rastreio; "o entregador está
  chegando" pela cerca e pelo botão do app do entregador, com a posição que o iFood e a 99 mandam no pedido; "obrigado"
  desligado), o grupo "iFood e 99 · chat pela ponte" em Delivery › Configurações › Atendimento e a faixa da ponte na
  tela Atendimento. Nasce DESLIGADO e só sai algo com o programa da ponte (PR B). O botão "Chat do iFood" passa a
  "Chat oficial do iFood". **No `.zip` 1.30.13:** só a tela (o nome do botão; a faixa e o grupo não aparecem no
  servidor da loja) — as rotas e a rotina são só da nuvem; nada muda no `sync`/`edge`.

- **Ponte do chat do iFood e da 99 — parte A1 (04/11; mig 366 SÓ NUVEM).** Na nuvem com o merge: o aparelho "Ponte do
  chat" em Configurações › Equipamentos (cadastra e pareia só na nuvem) e as rotas `ponte-chat/*` que o programa da ponte
  vai usar (nasce DESLIGADA nos ajustes). **No `.zip`/`.exe` (o mesmo corte 1.30.13):** `edge/sync-daemon.mjs` com
  `chat_ponte`/`chat_plataforma_msg` em SO_NUVEM e o tipo `ponte_chat` no `FORA_DO_ENVIO_SEGURO` (a cópia da loja não
  sobe nem trava a reinstalação), o filtro do `sync-config` (o aparelho desce como cópia) e a tela de Equipamentos do
  servidor da loja (mostra a ponte, sem oferecer cadastrar). **O programa da ponte** (PR B) será um instalador NOVO,
  próprio — gerar e publicar sob comando do dono.

- **Pedir avaliação no Google depois da entrega + a fila do "Chegou tudo certo?" (04/11; mig 365 SÓ NUVEM).** Na nuvem
  com o merge: o ajuste em Delivery › Configurações › Operação › Robô de atendimento (nasce DESLIGADO), a rotina que manda
  o pedido de avaliação pelo WhatsApp oficial (só canais da loja — iFood e 99 pedem pela plataforma) e o link
  `/publico/avaliacao/:id`; o "Chegou tudo certo?" passa a conferir a conversa aberta NA consulta (ERR-360 — os pedidos
  de quem não escreveu à loja não tomam mais a vez). **Na loja:** nada roda (as duas rotinas são só da nuvem); o `.zip`
  1.30.13 leva o cartão da tela e a classificação `avaliacao_pedida` em SO_NUVEM no `edge/sync-daemon.mjs` (sem efeito na
  loja, que não tem a tabela; o `.exe` já sai no corte pelo PR 2b).

- **O chat do iFood abre sozinho na tela Atendimento (04/11; só tela, sem migration).** Na nuvem com o merge. **Na loja:
  no `.zip` 1.30.13** (a tela Atendimento do servidor da loja). Não tocou `edge/`.

- **O endereço depois que o pedido saiu (PR 3b-2, 04/11; mig 364 — índice parcial, vai para a loja).** Na nuvem com o
  merge: o robô abre o caso urgente em Atendimento com o endereço novo, a distância e o entregador; a ação "Mudar o
  endereço e avisar o entregador"; a rotina da nuvem manda "Endereço atualizado!" ao cliente. **No `.zip` (o mesmo corte
  1.30.13):** o servidor da loja aplica a mudança pedida com o "depois que saiu" (`DeliveryService.alterar` com
  `depoisQueSaiu` e a taxa escolhida — `precoInformado` da pedida; sem via e sem cozinha) e a mesma ação pela tela do
  servidor da loja (a rota `POST /atendimento/:id/endereco-depois-que-saiu`); a **mig 364** entra pelo `.zip` (índice
  inofensivo na loja). Sem ele, a pedida do pedido que já saiu é recusada pelo servidor da loja ("Só dá para alterar um
  pedido aceito e ainda na loja") e a gaveta mostra a recusa. Não tocou `edge/`.

- **O robô muda o endereço do pedido em produção (PR 3b-1, 04/11; sem migration).** Na nuvem com o merge (loja sem
  servidor). **No `.zip` (o mesmo corte 1.30.13):** a taxa da área nova que o cliente conferiu com o robô vale quando o
  servidor da loja aplica a mudança pedida (`DeliveryService.alterar` com `endereco.taxa` e `precoInformado`) — sem ele, o
  servidor da loja cobraria a taxa do bairro do cadastro (no frete grátis e na entrega por distância, outra). Não tocou
  `edge/`.

- **O robô muda o pedido já feito (PR 3 do pedido repetido/alterado, 04/11; mig 363 SÓ NUVEM).** Na nuvem com o merge:
  o robô (que só roda na nuvem) põe, tira ou troca um item do pedido do cardápio, com a pergunta do troco e a
  conferência, pela MESMA alteração da equipe; a rotina da nuvem avisa o cliente da decisão do servidor da loja; o
  ajuste "O robô faz mudanças simples no pedido". **No `.zip` (o mesmo corte 1.30.13):** o preço que o cliente conferiu
  com o robô (o do cardápio — promoção e atacado) vale quando o servidor da loja aplica a alteração pedida pelo robô
  (`vendas.alterarItensExterno` com `precoUnitario` e o `aplicarAlteracaoPedida` com `precoInformado`). Sem ele, o
  servidor da loja cobraria o preço cheio do item posto. Não tocou `edge/` (o `.exe` já sai no corte pelo PR 2b).
  A correção seguinte (pago pelo link e nota sempre com a equipe; servidor antigo avisado antes da conferência; o ajuste
  em Atendimento › "Pedido alterado") é só da nuvem — nada a mais para a loja.

- **A alteração feita na nuvem (ou pelo robô) de loja com servidor ligado: o servidor da loja aplica (04/11; sem
  migration — usa a 362).** ⚠️ **A versão do corte tem de ser a 1.30.13** (`VERSAO_QUE_APLICA_ALTERACAO` em
  `pedido-alterado.ts`): a nuvem só manda a alteração ao servidor que informa essa versão ou maior; abaixo dela, a tela da
  nuvem segue recusando com o motivo. Se o corte sair com outro número, ajustar a constante ANTES. No `.zip`: o
  `EdgeAlteracoesProcessor` (aplica a "pedida" pelo mesmo `alterar` da equipe), o comando `alterar_pedido` e a regra "a
  decidida não volta a pedida" no `edge/sync-daemon.mjs` (+ o arquivo novo `edge/alteracao-pedida.mjs`) — **tocou `edge/`:
  o `.exe` novo sai no mesmo corte (V21)**.

- **Pedido alterado pela equipe, de ponta a ponta (PR 2 do pedido repetido/alterado, 04/11; mig 362 vai para a loja).**
  Na nuvem com o merge, para a loja SEM servidor ligado: a alteração numa gravação só (itens, total, cobrança e troco do
  entregador, cashback, histórico), a via "PEDIDO ALTERADO" nas impressoras que já imprimiram, o KDS com o aviso grande,
  NOVO/TIRAR e o "Visto", e o ajuste do som. **Na loja com servidor, só com o `.zip`:** a **mig 362** (`pedido_alteracao`,
  o "Visto" do cartão, `mudou_em` do item e o som em `kds_cor_config`) e todo o código — até lá, na tela da nuvem dessa
  loja a alteração é recusada com o motivo ("faça pelo painel no computador da loja"). **Tocou
  `backend/edge/sync-daemon.mjs`** (a tabela nova na lista de envio): o `.exe` novo sai no próximo corte (V21).

- **Pedido igual em até 30 min (PR 1 do pedido repetido/alterado, 03/11; mig 360 vai para a loja + mig 361 SÓ NUVEM).**
  Na nuvem com o merge: a pergunta no cardápio online e no robô, a marca "Possível repetido" nos pedidos dos canais de
  fora (entram pela nuvem) e o ajuste. No `.zip`: a **mig 360** (`pedido_externo.repetido_de`, a tabela
  `pedido_repetido_ok` e o ajuste em `cardapio_config`) e o código que mostra a marca no **KDS**, no **painel** e nas
  **vias** do servidor da loja, e o "São dois pedidos" feito no computador da loja. **Tocou `backend/edge/sync-daemon.mjs`**
  (a tabela nova na lista de envio): o `.exe` novo sai no próximo corte para a instalação nova (V21).

- **Delivery › Clientes em cartões no estreito (decisão do dono 4A, 03/11; sem migration).** Só tela: no ar na nuvem
  com o merge; no `.zip` vai a mesma tela para o servidor da loja.

- **A campanha pula quem recebeu oferta automática (decisão do dono 3B, 03/11; sem migration).** As campanhas são só
  da nuvem: no ar com o merge. No `.zip` só vai a tela (a linha "N ficam de fora" na prévia).

- **O saldo vencido sai do extrato + o saldo sem data ganha o prazo (decisões do dono 1 e 2, 03/11; mig 359 — SÓ
  NUVEM).** A rotina (de hora em hora) e a correção dos saldos sem data são da nuvem: no ar com o merge. No `.zip`: a
  leitura do saldo no servidor da loja passa a usar o MESMO id do "venceu" (último lançamento positivo do extrato) —
  sem isso, a loja e a nuvem poderiam lançar o "venceu" duas vezes — e a tela do plano de cashback com 30 dias de
  prazo por padrão.

- **"Sentimos sua falta" + os resultados das três automáticas (Onda 3, PR 4, 03/11; mig 358 — SÓ NUVEM).** Tudo no ar
  com o merge (a rotina, o WhatsApp e o cardápio moram na nuvem). No `.zip` só vai a tela (no servidor da loja a aba
  Automáticas explica que é pela nuvem). Sem mudança no sync: a 358 só acrescenta colunas na `relacionamento_config`, que
  já está em `SO_NUVEM`.

- **Aniversário do cliente + a proteção + o cupom pessoal e o "só aniversariantes" (Onda 3, PR 3, 03/11; mig 357 — SÓ
  NUVEM).** Tudo no ar com o merge (Perfil, confirmação, Benefícios, Delivery › Clientes, cupons, campanhas e a automática
  moram na nuvem). No `.zip` só vão as telas (no servidor da loja, as que são da nuvem explicam). `sync-daemon.mjs` ganhou
  `cliente_aniversario` e `cupom_regra` em `SO_NUVEM` (vai no `.exe` que o PR 1 já pede).

- **Automáticas de Marketing + "cashback vencendo" (Onda 3, PR 2, 03/11; mig 356 — SÓ NUVEM).** Tudo no ar com o merge
  (a aba, a rotina, o WhatsApp e o cardápio moram na nuvem). No `.zip` só vai a tela: no servidor da loja a aba
  Automáticas explica que é pela nuvem. `sync-daemon.mjs` ganhou as duas tabelas em `SO_NUVEM` (vai no `.exe` que o PR 1
  já pede).

- **Vencimento do cashback pelo extrato (03/11; mig 355 — NÃO é só-nuvem: vai no `.zip`).** O gatilho do saldo renova
  o vencimento no crédito de plano com prazo, também na linha que chega pelo sync; a correção de uma vez só estende datas.
  Nuvem com a migration (antes do merge); a loja recebe a mesma função na migration do `.zip` (sem código novo).

- **"Cheguei" na retirada (Onda 3, PR 1, 03/11; mig 354 — NÃO é só-nuvem: vai no `.zip`).** Nuvem no ar com o merge (o
  botão do cliente, o WhatsApp e os ajustes moram lá). Loja no `.zip`: a Retirada ("Clientes esperando" e a marca), o KDS
  (etiqueta e rodapé), o aviso em qualquer tela e a leitura da nuvem pelo token de sync. **`.exe` novo**: o
  `sync-daemon.mjs` ganhou `pedido_chegada` no `VOLTA_DA_NUVEM` (junto do que o #801 já pedia). Pelo QR, o fluxo do n8n
  da loja põe o campo `cheguei` no fim do aviso de pronto.

- **Acabamentos da Onda 2 (03/11, sem migration): nuvem no ar com o merge (os ajustes do iFood e os avisos da
  disputa moram lá); a loja no `.zip` (o som no sino, os avisos da disputa no computador com os padrões, a tela
  Atendimento que não troca de arranjo com um diálogo aberto); o APK do app de atendimento leva os avisos da disputa e
  o ícone com a marca (APK sob comando).**

- **APK "Regem Atendimento" 1.1.0+2 — GERADO em 10/11 01:48 por comando do dono** (da `origin/main` `ea311c36`: os 42
  arquivos do app conferidos um a um; `flutter test` 36/36 antes do build; 49,6 MB; SHA-256
  `4c548483467c8fe54f5741cee82a598588adfb3d96fac0df46676bd9a8eedaec`). As conversas do caso no app, como no computador:
  o chat do iFood e da 99 (pela ponte), o Direct do Instagram e o Messenger — ler é de todos; responder, de presidente,
  gerente e supervisão — e o "✨ Sugerir resposta" do copiloto em todas as conversas (inclusive a do WhatsApp). Sem
  mudança no servidor (as rotas são as da tela Atendimento). Mesmo pacote e mesma assinatura (debug do PC) da 1.0.0 —
  instala por cima, sem parear de novo. Caminho: `C:\Regen\app-atendimento\build\app\outputs\flutter-apk\app-release.apk`.

- **APK "Regem Atendimento" (`app-atendimento/`, 1.0.0+1) — GERADO em 04/11 por comando do dono, da `origin/main` com o
  bloco "endereço depois que o pedido saiu" no caso** (o mesmo do computador: a distância, a taxa da área nova, o
  entregador, "Manter / Cobrar a nova", "Mudar o endereço e avisar o entregador" — abre a mensagem pronta no WhatsApp do
  entregador —, "WhatsApp do entregador" e "Não dá: responder ao cliente"). Fala com a nuvem (servidor do #801, #802 e
  #821 no ar). Assinatura: a de debug do PC (como o do entregador). Caminho do APK:
  `C:\Regen\app-atendimento\build\app\outputs\flutter-apk\app-release.apk`. ⚠️ **Antes de instalar:** o pacote
  `com.dmsregem.regem_atendimento` precisa estar registrado na verificação de desenvolvedor Android (Play Console), com a
  chave de debug (SHA-256 `5a:88:c9:…:88:e4`) — sem isso, celular certificado no Brasil recusa a instalação. Antes de
  publicar na Play: a assinatura de release. Avisos com o app FECHADO dependem do projeto Firebase (do dono).

- **"Fila e avisos": o aviso ao gerente e a posição na fila (Onda 2, parte 2, 02/11, sem migration nova — usa a 353,
  já na nuvem): nuvem no ar com o merge (a rotina do aviso, os ajustes e a resposta ao robô moram lá); a loja no `.zip`
  (o selo "⏰ Gerente avisado" e o alerta para o gerente na tela Atendimento — a marca desce com o caso pelo
  sincronismo; a aba de ajustes no servidor da loja só explica).**

- **App "Regem Atendimento" — o servidor (Onda 2, parte 1, 02/11, mig 353 @cloud-only — aplicar na nuvem ANTES do
  merge): nuvem no ar com o merge (o app fala com a nuvem: a entrada com PIN, "Disponível / Ocupado" e o PIN de gerente
  na disputa e na 99 moram lá); a loja no `.zip` — e toca o `edge/sync-daemon.mjs` (o celular do app desce da nuvem como
  cópia e não sobe; reinstalar o servidor não trava por ele), então instalação NOVA pede o `.exe` do mesmo corte.** Em
  Equipamentos, tipo novo "App de atendimento (celular)", cadastrado, pareado e revogado SÓ na nuvem (no servidor da loja
  só aparece). O app (Flutter, `app-atendimento/`) vem no PR seguinte; o APK sai sob comando.

- **"Chegou tudo certo?" depois da entrega (B1, 02/11, mig 352 @cloud-only — aplicar na nuvem ANTES do merge): só
  nuvem (a rotina, a resposta e o ajuste moram lá; nasce desligado); a loja no `.zip` só a tela do ajuste.**

- **A conversa do WhatsApp dentro do caso (central, 02/11, sem migration, só tela): nuvem no ar com o merge; a loja no
  `.zip` (a tela; o envio repassa à nuvem pela caixa de conversas que já existe).**

- **O chat oficial do iFood na tela Atendimento (Onda 1, PR 5, 02/11, sem migration): nasce DESLIGADO — só aparece
  depois que a distribuição cadastrar o widget no Portal do Desenvolvedor do iFood e puser `IFOOD_WIDGET_ID` no
  `regem-api`; a loja no `.zip` (o botão e o "pedir à nuvem" da configuração).**

- **O robô preenche o caso da central (Onda 1, PR 4, 02/11, sem migration — usa a 351): nuvem no ar com o merge (a rota
  do robô e as instruções são da nuvem; o robô passa a escrever o resumo em três linhas e a dizer o lugar na fila); a
  loja no `.zip` (o bloco "O robô resumiu" na tela e o resumo dos casos do "sem contato" e do "robô do outro lado").**

- **Pedidos de cancelamento e de reembolso do cliente da 99 na central (Onda 1, PR 3, 02/11, sem migration — usa a 351):
  nuvem no ar com o merge (o aviso da 99, a resposta e a rotina são só da nuvem); a loja no `.zip` (a tela do caso, o
  "pedir à nuvem" da resposta e a aba Delivery › Configurações › Atendimento, que no servidor da loja só explica).** A
  resposta à 99 corrigida (`agree` booleano e os motivos da lista — ERR-344); o reembolso sem resposta o Regem recusa no
  tempo do ajuste (padrão 4 h); a configuração da 99 gravada por chave (ERR-345).

- **Disputas do iFood na central de atendimento (Onda 1, PR 2, 02/11, mig 351 NÃO só-nuvem — aplicar na nuvem ANTES do
  merge): nuvem no ar com o merge (o leitor do iFood é só da nuvem); a loja no `.zip` (mig 351, a tela da disputa e o
  "pedir à nuvem" da resposta e da foto).** O HSD vira caso com o prazo do iFood; o HSS encerra; a resposta (gerente ou
  presidente) sai pela nuvem. Teste novo `app-sobe.spec.ts` (ERR-343).

- **Central de atendimento — a tela "Atendimento" e o sino em todas as telas (Onda 1, PR 1b, 02/11, sem migration): nuvem
  no ar com o merge; a loja no `.zip` (a tela e a rota `GET atendimento/equipe`).** Item novo no menu; o alerta (aviso e
  bipe) passa a valer em todas as telas; o sino do painel do Delivery abre a tela nova e o painel de chamados antigo saiu
  (a decisão do cancelamento foi junto, igual). Precisa da mig 350 (PR 1a), que vai no mesmo `.zip`.

- **Central de atendimento — a fila no servidor (Onda 1, PR 1a, 02/11, mig 350 NÃO só-nuvem, aplicada na nuvem antes do
  merge): nuvem no ar com o merge; a loja no `.zip` — e toca o `edge/sync-daemon.mjs`, então instalação NOVA pede o `.exe`
  do mesmo corte.** O chamado ganha responsável, "aguardando o cliente", canal e prazo; rotas da fila (`GET
  atendimento/fila`, `fila/resolvidos`, `POST :id/pegar|passar|aguardar`). No servidor da loja: a mig 350 vai no pacote; o
  `sync-daemon` passa a não reabrir o chamado resolvido aqui por uma cópia da nuvem ainda aberta (`ESTADOS_TERMINAIS`).
  Sem tela ainda (vem no PR 1b) — nada muda para quem usa.

- **Lembrete do pedido que ficou pela metade no robô (Onda 0, 01/11, mig 349 @cloud-only aplicada na nuvem): só
  nuvem — no ar com o merge, DESLIGADO.** A loja liga em Delivery › Configurações › Robô de atendimento ("Lembrar o
  cliente do pedido que ficou pela metade"). A rotina da nuvem manda UMA mensagem ao cliente com itens no carrinho do
  robô parado há 30 min a 3 h, com a loja aberta, a conversa sem atendente e (na oficial) dentro da janela de 24 h. Nada
  na loja além do cartão novo da configuração, que vai no `.zip` com a tela.

- **O "saiu para entrega" diz quando chega (Onda 0, 01/11): só nuvem — no ar com o merge, sem efeito na loja.** "Chega
  por volta das 20h15" no texto da janela de 24 h e no aviso do cardápio, com a mesma conta da página de rastreio
  (posição ao vivo do entregador, roteiro, OSRM), arredondada para cima em 5 min; sem GPS ao vivo ou sem endereço, o
  texto de sempre. O aviso ao n8n (loja por QR) leva `previsaoChegada`. O modelo da Meta não muda. Sem migration.

- **A resposta do cliente ao "entregador sem contato" chega à equipe e ao entregador (Onda 0, 01/11): servidor só
  nuvem — no ar com o merge; o app, no PRÓXIMO APK.** A mensagem do cliente com um pedido a caminho e o "sem contato"
  enviado há menos de 30 min não vai ao robô: vira chamado URGENTE ligado ao pedido (o painel vê; na loja, pela
  sincronização dos chamados) e o cliente recebe uma confirmação por aviso (`sem_contato_resposta` no registro do
  pedido) — nas duas vias (oficial e QR), com o robô ligado ou desligado. Rota nova `GET entregador/pedido/:id/
  resposta-do-cliente`; a lista e o roteiro do entregador levam `respostaDoCliente`. **APK do entregador:** depois do
  "Não consigo falar com o cliente", a tela do pedido consulta a resposta a cada 15 s por até 30 min e mostra "💬 O
  cliente respondeu" (`pedido_screen.dart`, `api.dart`) — acumular; gerar só sob comando. **`.zip`:** só os rótulos da
  linha do tempo do pedido (`envios-pedido.ts`). Sem migration.

- **"Entregue" perto do endereço no pedido sem código (Onda 0, 01/11; complemento da mig 348): servidor só nuvem — no
  ar com o merge; o resto, no PRÓXIMO APK.** A rota do entregador aceita a posição do toque (`local`) e, no pedido da
  loja sem código, recusa o "Entregue" a mais de 300 m do endereço (com a precisão do GPS de folga). Sem a posição
  (APK de hoje) vale como antes e fica na auditoria (`entregue_sem_conferir_local`). **APK do entregador:** o
  "Entregue" manda a posição do toque, também pela fila sem internet (`pedido_screen.dart`, `api.dart`, `outbox.dart`)
  — acumular; gerar só sob comando. Nada no `.zip`.

- **Código de entrega opcional por loja (Onda 0, 01/11, mig 348 — NÃO só-nuvem: VAI NO `.zip`).** Ajuste "Usar o
  código de entrega" em Delivery › Configurações › Cardápio digital › Entrega (ligado de padrão). Na nuvem, no ar com o
  merge: o pedido do cardápio, do robô e o feito no painel da nuvem nascem sem código quando a loja desliga. **Na loja,
  só com o `.zip`:** a migration 348 (coluna + gatilho no banco da loja — o pedido feito no painel da loja passa a
  respeitar o ajuste; até lá ele nasce com código) e a tela com o item "Entrega". O sync ignora a coluna nova na loja
  até a migration chegar (filtra pelas colunas locais).

- **Código de entrega lembrado no "saiu", no "chegando" e no "sem contato" (Onda 0, 01/11): só nuvem — no ar com o
  merge, sem efeito na loja.** Na loja, o aviso já é pedido à nuvem, que monta o texto. Os modelos da Meta não levam o
  código (a Meta reprova modelo de utilidade com código de verificação). Sem migration.

- **Cardápio em PDF pela API oficial (Bloco 6, 01/11): só nuvem — no ar com o merge.** O "Enviar cardápio" da caixa
  de conversas (Delivery › WhatsApp) mandava só pela Evolution; na loja oficial dava erro. Agora o PDF sobe à Meta e
  vai como documento (dentro da janela de 24 h). Na loja, a caixa já repassa à nuvem: o `.zip` leva só a
  reorganização (`WhatsappService.pdfDoCardapio`), sem mudança de comportamento. Sem migration.

- **Entregador sem contato com o cliente (Bloco 3, 01/11) + o canal no "chegando" (ERR-342).** O servidor (rotas do
  entregador e o aviso, só nuvem) entra no ar com o merge. **APK do entregador:** o botão "Não consigo falar com o
  cliente" na tela do pedido (`app-entregador/lib/screens/pedido_screen.dart`, `api.dart` › `semContato`) — sai no
  PRÓXIMO APK (acumular; gerar só sob comando). **`.zip`:** o botão "📵 Sem contato" no detalhe do pedido do painel (no
  servidor da loja, ele pede à nuvem pelo `aviso-da-loja`) e o texto do botão "Modelos de utilidade". Sem migration.

- **Aviso automático de atraso ao cliente (Bloco 5, mig 347 @cloud-only aplicada na nuvem em 01/11): só nuvem — no ar
  com o merge, DESLIGADO.** A loja liga em Delivery › Configurações › Robô ("Avisar o cliente quando o pedido
  atrasar"); só no WhatsApp oficial. A rotina da nuvem avisa uma vez o pedido do cardápio próprio que passar do tempo
  prometido + a tolerância. Nada na loja (a tabela nova é só da nuvem, na lista `SO_NUVEM` do sync); o cartão novo da
  configuração vai no `.zip` junto com a tela.

- **"Estou chegando" do entregador pela API oficial (Bloco 5, ERR-341, 01/11): o app do entregador fala com a nuvem —
  no ar com o merge.** Na loja oficial, o aviso sai pelo próprio número (na janela, o texto com o entregador só se ele
  autorizou; fora, o modelo `pedido_chegando`, que a loja envia à Meta pelo botão "Modelos de utilidade"). Sem
  migration. **Na loja, o `.zip` leva só o texto do botão "Modelos de utilidade" (cita o "chegando").**

- **Robô de WhatsApp — adicionais repetidos (caminho A, 01/11): sem efeito na loja — nada a empacotar por isto.** O
  adicional que repete fica na lista com a quantidade ("Bacon extra (1)"), "2 ovos" entra duas vezes e o que a loja não
  deixa repetir é avisado ao cliente. Rotas do robô (`publico/bot/*`), só nuvem: no ar com o merge. Sem migration.

- **Robô de WhatsApp — robô do outro lado (Bloco 4, 31/10): a entrada das duas vias é só nuvem — no ar com o merge.**
  Dois sinais (texto de resposta automática, respostas compridas em poucos segundos, a mesma mensagem de novo) ou o
  teto de mensagens em 10 minutos → o robô cala na conversa e abre um chamado para a equipe conferir; resolver o
  chamado devolve a conversa ao robô. Sem migration. **Na loja, o `.zip` leva só uma reorganização sem mudança de
  comportamento:** a abertura de chamado saiu do `AtendimentoService` para `atendimento/abrir-chamado.ts`.

- **Robô de WhatsApp — cashback, prêmio da fidelidade e cupom (Bloco 1b, 31/10): o robô é só nuvem — no ar com o
  merge.** Antes do pagamento, o Regem pergunta do prêmio e do cashback que o cliente tem; o cupom entra quando o cliente
  fala; o resumo mostra os descontos e o cashback que o pedido dá. Sem migration. **Na loja, o `.zip` leva só uma
  reorganização sem mudança de comportamento:** a conta dos descontos do `receberPedido` virou `descontosDoPedido` e a
  do crédito do cashback virou `CashbackService.creditoDoPlano` (as mesmas contas, cobertas pelos testes do cardápio).

- **Robô de WhatsApp — primeiro contato (Bloco 1, 31/10): sem efeito na loja — nada a empacotar por isto.** Pedido em
  montagem continua (sem mandar o link); cliente conhecido pode repetir o último pedido; o "mais alguma coisa?" oferece
  trocar o lanche pelo trio e sugere o que o cliente costuma pedir. Rotas do robô (`publico/bot/*`), só nuvem: no ar com
  o merge. Sem migration.
- **`.zip` — aceitar o cancelamento pelo chamado pergunta o destino dos insumos (ERR-339, 31/10):** o "Aceitar
  cancelamento" do sino 🔔 (Delivery) passa a perguntar o motivo e, no pedido já aceito, "O que aconteceu com os
  insumos?" (reutilizados × perda, com a perda por item) — antes gravava "reutilizados" fixo e ainda escondia o
  "Registrar perda". Na loja, o chamado é resolvido no servidor local (tela e rota `atendimento`): só vale lá com o
  `.zip`. Sem migration; não pede `.exe`.
- **Pedido cancelado sai do roteiro do entregador (ERR-338, 31/10): sem efeito na loja — nada a empacotar por isto.** O
  cancelado ficava como parada pendente que não finalizava, e a saída nunca fechava (o entregador ficava preso, sem o
  botão da fila). Agora o roteiro tira o cancelado e fecha sozinho quando nada pende — também quando o cancelamento chega
  da loja pelo sync. As rotas do entregador são só da nuvem: no ar com o merge. Sem APK novo e sem migration.
- **Avisos de status ao cliente pela API oficial (ERR-337, 31/10): sem efeito na loja — nada a empacotar por isto.** Na
  loja oficial, nenhum aviso (confirmado, saiu, cancelado…) saía pelo WhatsApp: o telefone do pedido (sem 55) era
  comparado por igualdade com o da conversa (com 55). Agora o próprio Regem manda pelo número oficial (texto na janela
  de 24 h; modelo aprovado fora dela). O servidor da loja já pede o aviso à nuvem: no ar com o merge, sem `.zip`.
- **Robô de WhatsApp — o trio pedido por áudio e a lista do ingrediente (ERR-336, 31/10): sem efeito na loja — nada a
  empacotar por isto.** "trio 08" (também "trio oito") acha o TRIO 08 mesmo cadastrado em duas categorias; a busca
  entende o que chega do áudio e tira a palavra que o cardápio não tem; a lista pronta vem por categoria e com o resumo
  para a voz. Tudo na rota do robô (`publico/bot/*`), só na nuvem: no ar com o merge. Sem migration.
- **Robô de WhatsApp — a foto do produto pedido (ERR-335, 31/10): sem efeito na loja — nada a empacotar por isto.** O
  Regem confere o produto do link antes de mandar a foto (o cliente pediu a foto do trio 07 e foi a do lanche; um link
  inventado pela IA saía sem foto) e a busca do robô compara o número do nome ("07" = "7"). A resposta do robô
  (`publico/bot/responder`) e a busca (`publico/bot/cardapio`) rodam só na nuvem: no ar com o merge. O código vai junto
  no próximo corte, inerte na loja. Sem migration.
- **`.zip` — SEGURANÇA: o texto do pedido não vira comando da impressora (ERR-334, 31/10):** nome do cliente, endereço
  e observação do item passam por `textoNaVia` antes de virar linha da via (entregador, produção e caixa) — uma quebra
  de linha seguida de "@GAVETA" no texto do cliente abria a gaveta de dinheiro na impressão. As vias da loja são montadas
  no servidor da loja: a correção só vale lá com o `.zip` (na nuvem, no ar com o merge). Não pede `.exe`.
- **`.zip` — observação do pedido (mig 346, 31/10; NÃO é só nuvem):** a coluna `pedido_externo.observacao` e o que a
  mostra NA LOJA: o painel do delivery (detalhe, prévia e o 📝 na lista), a via do entregador ("OBS: …" logo abaixo do
  endereço; perfil já editado pela loja recebe o campo sozinho) e a página do QR do entregador. A migration vem no `.zip`
  (o `atualizar.ps1` aplica antes do código novo). Até lá a loja não tem a coluna: o sync ignora a coluna a mais que a
  nuvem manda (o pedido chega, sem a observação) e o envio da loja NÃO apaga a da nuvem (`sync.service.ts`). Depois do
  `.zip`, a reconciliação traz a observação dos pedidos recentes. Não pede `.exe`.
- **APK do entregador — observação do pedido (31/10):** o cartão "Observação do pedido" na tela do pedido
  (`app-entregador/lib/screens/pedido_screen.dart`); servidor antigo não manda o campo e nada aparece. Sai no próximo APK,
  sob comando do dono. Até lá o entregador vê a observação na página do QR e na via impressa.

- **`.zip` — robô de WhatsApp, Fases 0 e 1 (#752, #753 e o PR da caixa de conversas na loja, 29/10):**
  - a caixa Delivery › WhatsApp passa a abrir no servidor da loja: ele confere o login e a permissão do colaborador e
    repassa à nuvem (`whatsapp/da-loja`, com o token do servidor; a nuvem recusa servidor de outra empresa). Antes, na
    loja, a tela dizia "WhatsApp não conectado" e o "Responder no WhatsApp" do sino não abria nada;
  - o log de erro do servidor deixa de gravar senha, código e telefone inteiro do endereço (`urlParaLog`, ERR-318).

  O resto das Fases 0 e 1 (pausa do robô, chamado, senha do robô) é só da nuvem e já está no ar. Sem migration na
  loja (a 342 é só da nuvem).

- **`.zip` — chamado URGENTE (robô mais humano, F1, 30/10; mig 343 — VAI NA LOJA):** o robô abre o chamado do cliente
  irritado como urgente. Na loja, a tela Delivery passa a mostrar:
  - o urgente na frente da lista, em vermelho, com "🚨 Urgente · cliente chateado";
  - o sino 🚨 piscando e três bipes, com o som ligado.

  A caixa Delivery › WhatsApp marca a conversa com 🚨. F1.1 (30/10): o aviso do chamado na tela Delivery e a faixa do
  chamado na caixa mostram o RESUMO da dificuldade que o robô escreveu. A 343 só põe a coluna `prioridade` no `atendimento_chamado`,
  que sincroniza: o sync ignora a coluna que a loja ainda não tem, então o chamado chega igual antes do `.zip`, só
  sem o destaque. O resto da F1 é só da nuvem e entra no ar com o merge: as instruções do robô servidas pelo Regem, o
  "digitando…", o chamado repetido somado ao aberto, o limite do robô por loja e a base de conhecimento fora do JSON
  público (ERR-328).
- **Próximo corte (sem efeito na loja) — `sync-daemon.mjs`:** `robo_pausa` e `robo_config` (mig 342, só nuvem) entram no
  `SO_NUVEM` (ERR-329). As duas tabelas não existem no banco da loja, então nada muda lá; a classificação só deixa o
  teste da trava do apagamento correto. Não pede `.exe` nem `.zip` sozinha. Junto: `robo_carrinho` (mig 344, só nuvem
  — o pedido montado pelo robô, F3/F4), mesma situação.
- **Sem efeito na loja — o pedido pelo WhatsApp (robô F3/F4, 30/10; mig 344 só nuvem):** o robô monta e registra o
  pedido na conversa. Tudo é da nuvem (rotas `publico/bot/pedido*`, o carrinho e o resumo por escrito); o pedido entra
  pelo mesmo caminho do cardápio online e desce para a loja pelo sync de sempre. Não pede `.zip` nem `.exe`.
- **Sem efeito na loja — robô F5 (31/10; mig 345 só nuvem, ERR-332/333):** a condução do pedido, o resumo para conferir
  com botões, a foto do produto, as listas de opções e o código de entrega pela API oficial rodam na NUVEM. No servidor
  da loja muda só código que não roda lá (o código de entrega da loja continua indo à nuvem; a marca do "aviso
  automático" no `notificarN8n` não tem efeito sem a API oficial). Entra no próximo `.zip` por ser backend, sem pedir um.

- **`.zip` — a tela de atualização não fica mais presa (ERR-322):** um status de atualização que parou sem terminar
  (de uma versão antiga, PC desligado no meio) vai para a tela como "a última tentativa parou sem terminar" e libera
  "Instalar agora"; antes a tela mostrava "Iniciando… 2%" para sempre e desligava todos os botões. A loja que já está
  presa assim só recebe esta correção destravando à mão (renomear `logs\update-status.json`) ou pelo suporte.
- **Só no próximo `.exe` (servidor e estação) — os ícones trocados na reinstalação (ERR-323):** `ignoreversion` na
  cópia do sistema. Sem ele, reinstalar pelo `.exe` mantinha o `RegemServidor.exe`/`RegemEstacao.exe` da primeira
  instalação. Não pede `.exe` sozinho: o `.zip` já troca os ícones (`Trocar-Icones`). Junto: a série do certificado
  da loja sempre com 16 bytes (`gen-cert.mjs`, ERR-324 — só deixava um teste instável; o certificado já era válido).
- **Só no próximo `.exe` (servidor) — o resto do #742 (ERR-307):** a 1.30.12 leva o ícone que confere pela CA da
  loja. Duas partes só chegam reinstalando o servidor com um `.exe` cortado depois do #742:
  - o instalador que tira do Windows as "Regem Edge CA" antigas e confere a confiança de verdade;
  - o certificado novo com série única e SKI/AKI.

  Não pede `.exe` sozinho: o ícone já funciona sem elas. Entram no próximo `.exe` que se cortar.
- **Esperando o dono — o Terminal de Ponto no sincronismo (P1b do plano de 25/10):** hoje ele não sobe nem desce, e
  desde o #737 a reinstalação preserva o banco quando há um. Para sincronizar é preciso:
  - garantir a sequência do NSR depois de restaurar (as marcações só sobem; o NSR é `max+1` local);
  - resolver o REP-Software padrão que nasce dos dois lados.

  Pede desenho e migration (Portaria 671).
- **`desktop/` apagada em 17/12 (decisão do dono):** a casca Electron antiga nunca foi distribuída (o instalador abre o
  Edge/Chrome em modo app; não havia build dela nem registro aqui; a última mudança fora em 31/07, #246). Saíram os 4
  arquivos; a linha `desktop/signing/` do `.gitignore` fica (o `backend/edge/gerar-ca-assinatura.mjs` ainda grava ali, fora
  do git).

## Release anterior: `1.30.12` — gerada em 28/10/2026 da `origin/main` `b887655f`, **SÓ `.zip`** (`regem-edge-1.30.12.zip`, 32.169.780 bytes, SHA-256 `4eb8e215df975cf2b067afefab360a88f4d9a6c7f246084aeab068a687f7c9f4`); publicada no console em 29/10 04:23 (0% + a loja piloto) e **INSTALADA na loja piloto em 29/10 às 16:04**; sem `.exe`

- **Instalação na loja piloto (29/10):** o "Instalar agora" não fazia nada — a tela estava presa em "Iniciando… 2%" por
  um `update-status.json` de 20/10 (ERR-322). Com o arquivo velho renomeado, a 1.30.12 instalou em 2 min 30 s
  (16:02–16:04): assinatura v2, SHA-256, backup cifrado, troca, migrations, saúde e os dois ícones trocados. O ícone
  ABERTO não se reabriu: era o de 24/10, sem o "reabre sozinho" do #740, porque o `.exe` da 1.30.11 não trocou os
  ícones (ERR-323); foi fechado e reaberto pelo SSH na sessão do usuário.

- **Pedido do dono (28/10):** "fazer o .zip", depois do #750. Leva à loja o pedido de 28/10 inteiro (#743–#750) e o
  ícone do servidor (#742).
- **Corte:** `build-release.ps1 -Versao 1.30.12` na worktree `C:\regem-wt-13012` (branch `release/1.30.12`, junção do
  `bundle`).
  - O 1º preflight reprovou só na conferência do git: o `git fetch` ficou sem rede porque o PC suspendeu no meio do
    build (o `npm ci` "levou 6 h"). Com a rede de volta e a `origin/main` ainda em `b887655f`: PREFLIGHT OK (único
    aviso: o `.iss` carimbado, sem commit).
  - `publicar.ps1 -Versao 1.30.12 -SkipBuild` com `SKIP_WEB_BUILD` (o app do `build-release`, sem refazer o `next
    build`), o preflight de novo sobre o pacote (OK) e `-SoAssinar` com a URL definitiva do arquivo no bucket
    `edge-updates`. As assinaturas v1 e v2 (validade até 27/04/2027) foram conferidas com a chave pública; a chave
    privada só por variável de ambiente.
- **Conferido dentro do `.zip`:**
  - a 341 é a última migration;
  - o `RegemServidor.exe` é o novo do #742, que procura o `ca.pem`;
  - o código de #743–#749 está no `dist`, e o `version.txt` diz 1.30.12;
  - nenhum `edge/certs`, `bandeja.key`, `.env` nem ferramenta da distribuição.
- **Provado na loja simulada** (`C:\regem-e2e` na 1.30.7, com o atualizador da 1.30.11 — o mesmo que a loja real tem
  desde o `.exe` de 27/10 — e um ícone do servidor antigo ABERTO):
  - assinatura v2 e SHA-256 conferidos, versão nova montada ao lado, backup cifrado do banco, troca do conjunto;
  - migrations sem erro: a 341 entrou (o gatilho dos pontos no insert e no delete) e a 340, só da nuvem, foi pulada;
  - serviços de pé e `/ping` respondendo `1.30.12` em 2 min;
  - os dois ícones trocados: o aberto renomeado para `.antigo-…` (sai na atualização seguinte) e o novo no lugar.
- **Entregue ao dono** em `OneDrive\Documentos\Regem - release 1.30.12 (28-10)\`: o `.zip` e `DADOS PARA PUBLICAR.txt`.
  O texto cobre Storage, console com 0% + loja piloto e instalar no servidor pelo "Verificar atualização". Também diz o
  que conferir depois: o ícone, a fila do entregador, o cupom com "PEDIDO #N" e o "Redefinir padrão", e a perda no
  cancelamento.

Mudanças que entraram na 1.30.12:

- **O ícone do servidor confere o certificado pela CA da loja (ERR-307; #742) — vai no `.zip`, SEM
  reinstalar:** com a 1.30.11 o "R" dourado seguia dizendo "o certificado não é o da loja". O certificado estava certo
  (conferido pela rede em 27/10), mas o Windows do servidor guarda as "Regem Edge CA" antigas, todas com o mesmo nome e
  a série 01, e o .NET usava a errada.
  - **No `.zip`:** o `RegemServidor.exe` aceita o certificado assinado pela CA do arquivo `edge\certs\ca.pem`,
    conferindo validade e nome. A loja está na 1.30.11, então o `atualizar.ps1` instalado já troca os ícones (P3, #740)
    e o ícone se reabre sozinho.
  - **Só com o `.exe` (servidor):** o instalador tira do Windows as "Regem Edge CA" antigas e confere a confiança de
    verdade, avisando o dono se o Windows não confiar.
  - **Só em certificado novo:** série única e SKI/AKI (o da loja é mantido).
  - **Conferir na loja depois do `.zip`:** em até 30 s o ícone se reabre e lista os aparelhos.
- **Modo local: a fila do entregador e o código de entrega pela nuvem (ERR-308, ERR-309; #743) — vai no
  `.zip`:** o painel do delivery no servidor da loja passa a pedir a fila à nuvem (onde o app do entregador entra), e
  mostra "sem conexão com a nuvem" em vez de "fila vazia" quando não consegue. O código de entrega do Cardápio Regem,
  avisado no aceite, sai pela nuvem (que tem o robô de WhatsApp da loja); sem robô configurado, o pedido registra o
  motivo. A nuvem já atende no merge; a loja só depois do `.zip`.
  - **Conferir na loja depois do `.zip`:** entregador entra na fila pelo app → as iniciais aparecem no bloco "🛵 Fila"
    do Delivery › Painel em até 25 s.
- **Cupom do delivery com o número do pedido em destaque (pedido do dono de 28/10; #745) — vai no `.zip`:**
  na via do caixa (a que vai com o entregador) e na via de produção do pedido de canal, "PEDIDO #10" (o número do
  painel) em destaque e, logo abaixo e menor, o do canal ("iFood 6214", sem "#"). A via do caixa sai sem a senha; a de
  produção a traz pequena no fim do cabeçalho (é ela que o cartão do KDS mostra). No combo, cada escolha (batata,
  bebida…) sai numa linha própria, recuada e em negrito.
  - **Loja que já editou o modelo** em Configurações › Impressoras e cupons: os campos seguem como ela gravou (o texto
    "PEDIDO #10" e "iFood 6214" muda para todos); para ficar no padrão novo, "Redefinir padrão" no modelo "Cliente —
    delivery" e no "Produção — delivery".
  - **Conferir na loja depois do `.zip`:** aceitar um pedido do iFood → a via do caixa começa por "PEDIDO #N" (o mesmo
    número do Delivery › Painel) e, embaixo, "iFood <código>".
- **PDV: a venda de um pedido de delivery em andamento se cancela pelo painel (ERR-310; #744) — vai no
  `.zip`:** em "Cupons" e no "Buscar / cancelar cupom", a venda de um pedido de delivery ainda em andamento mostra o
  caminho Delivery › Painel (botão CANCELAR) no lugar do botão de cancelar, e o servidor recusa o cancelamento por ali —
  antes o pedido ficava ativo no painel e no canal, sem devolver cashback nem pontos. Totem e pedido concluído seguem
  cancelando pelo PDV.
- **Descontos no cancelamento (ERR-311, ERR-312, ERR-313; #746) — vai no `.zip`:** um estorno só de cashback
  e pontos em todo cancelamento (painel, sistema, canal e a baixa administrativa das pendências, que antes não estornava
  nada), com nova tentativa e, se falhar, aviso no log e na auditoria. O estorno do cashback não entra mais em dobro
  quando a loja e a nuvem estornam o mesmo pedido. O cupom se perde no cancelamento (decisão do dono, 28/10). O
  cancelamento vindo do Rappi/Delivery Direto (Open Delivery) passa a cancelar o pedido no Regem — esse roda na nuvem e
  vale no merge.
- **Painel do delivery legível (pedido do dono de 28/10; #747) — vai no `.zip` (a tela da loja):** o texto
  cinza do Delivery › Painel fica mais escuro (#7E90A2 → #5B6B7B: de 3,3:1 para 5,5:1 no branco), só no painel; na
  prévia e no detalhe do pedido, o produto em negrito e, embaixo, recuadas, as escolhas uma por linha (como no Anota AI).
- **Perda parcial no cancelamento do delivery (pedido do dono de 28/10; #748) — vai no `.zip`:** ao
  cancelar com PERDA (Delivery › Painel e Retirada do PDV), a lista dos itens do pedido, todos marcados — o que não se
  perdeu desmarca-se; só o marcado sai do estoque, pela ficha técnica, como DESPERDÍCIO (aparece em Estoque ›
  Desperdício, motivo "Cancelamento"; antes a perda saía como venda e nunca aparecia lá). O pedido que o canal, o cliente
  ou o sistema cancelou ganha o "Registrar perda" no detalhe (no painel, pelo "Cancelados N" do rodapé). Sem migration.
- **Perda parcial no cancelamento do balcão (pedido do dono de 28/10; #749) — vai no `.zip`:** em "Cupons"
  e no "Buscar / cancelar cupom" do PDV, o cancelamento pergunta o que aconteceu com o que já foi feito (reutilizado ou
  perda — antes não perguntava e tudo voltava ao estoque); na perda, a mesma lista dos itens: a venda volta ao estoque e
  só o marcado sai, como desperdício. Sem migration.
- **Pontos de fidelidade quando um prêmio é apagado (ERR-315; mig 341, #750) — vai no `.zip` (a
  migration):** o recálculo dos pontos passa a rodar também quando um prêmio é apagado. Antes, no lado que recebia pelo
  sync o estorno de um pedido que tinha completado a meta, o cliente podia ficar com 0 pontos até o próximo pedido. A
  nuvem recebe a 341 antes do merge; o servidor da loja, no `.zip` (o pacote leva as migrations até a 341). Nenhum saldo a
  corrigir (na nuvem, 28/10: nenhum cliente com pontos nem prêmio).

## Release anterior: `1.30.11` — gerada em 25/10/2026 da `origin/main` `0356f58b`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 94.119.254 bytes, SHA-256 `e4ee92e5b8d3e0b3d0408f22c8eb0248d215ede4d41b99dc036e97cf02edbba1`) e entregue ao dono para reinstalar **SÓ o servidor**; **sem `.zip`** e nada publicado no console

- **Plano do dono de 25/10 ("pode"):** depois da instalação da 1.30.10, corrigir o ícone do servidor e a instalação que
  parava; reinstalar sem perder pareamento (P1, P2); menos `.exe` (P3); o amarelo só com o caixa aberto; o backup na
  nuvem. Os PCs clientes não precisam reinstalar.
- **Corte:** `build-release.ps1 -Versao 1.30.11` na worktree `C:\regem-wt-13011` (junção do `bundle`), o `.iss`
  restaurado e recarimbado (`carimbar-iss.cjs`), Inno 7.
- **Provado:**
  - PREFLIGHT OK (único aviso: o `.iss` carimbado), Node v24.22.1, migrations até a 340, os dois ícones,
    `ProductVersion` 1.30.11;
  - no pacote: `marcador-backup.mjs`, `Trocar-Icones`, `Provisionar-NaNuvem`, `FORA_DO_ENVIO_SEGURO` e o
    `backup.ps1` sem BOM; nenhum `edge/certs` nem `bandeja.key`;
  - o `RegemServidor.exe` DO PACOTE chega ao certificado num HTTPS do Node (TLS 1.2: `TrustFailure` com um
    certificado de teste não confiado, e não mais o protocolo);
  - o daemon do pacote com o Node embutido: `--pendencias` 0.
- **Entregue** em `OneDrive\Documentos\Regem - release 1.30.11 (25-10)\`, com o `.exe` e o `LEIA-ME.txt`:
  - só o servidor, com o ícone marcado na última tela;
  - conferir o "R" dourado com a lista e o "caixa fechado";
  - os pendentes: IBPT até 31/10, perfis de cupom e o atalho no PC do delivery.
- **A partir desta versão, os `.zip` trocam os ícones do servidor** (P3).

Mudanças que entraram na 1.30.11:

- **O ícone do servidor não falava com o sistema (ERR-303) e o provisionamento sem nova tentativa (ERR-304) — achados
  na instalação da 1.30.10 na loja (25/10); #734; pede o `.exe` (reinstalar SÓ o servidor):**
  - o `RegemServidor.exe` força o TLS 1.2. Compilado pelo `csc` sem a marca de versão do .NET, ele oferecia só até o
    TLS 1.0, o sistema recusava e o ícone dizia "o certificado do sistema deste servidor não é o da loja (reinstale o
    servidor)" com os 5 serviços de pé. A conexão segura que não abre agora tem mensagem própria (sem "reinstale");
  - o provisionamento (`/provisionamento/instalar`) tenta de novo até 3 vezes, com conexão nova, quando a conexão cai
    sem resposta. Antes a instalação parava ("Uma conexão que deveria ser mantida ativa foi fechada pelo servidor"). A
    resposta da nuvem (escolher a loja, re-autorizar) não se repete;
  - o `.zip` não troca `edge\bandeja` (copia só os arquivos soltos de `edge\`): o ícone novo só chega reinstalando o
    servidor pelo `.exe`.
  - **Conferir na loja depois do `.exe`:** o "R" dourado abre a lista de aparelhos (sem "o sistema deste servidor não
    responde").
- **A atualização (`.zip`) troca também os ícones do servidor (P3 do plano do dono de 25/10; #740):**
  - **Como fica:** depois da saúde confirmada, a atualização troca `edge\bandeja` (`RegemServidor.exe`,
    `RegemEstacao.exe`). O ícone aberto é renomeado e o novo entra no lugar; o ícone do servidor percebe a troca (em até
    30 s), abre o novo e se fecha. O `publicar.ps1` reprova o `.zip` sem os dois ícones.
  - **Só vale a partir da atualização SEGUINTE à que trouxer isto** (ERR-253: a tarefa roda o `atualizar.ps1` já
    instalado). Como a 1.30.11 sai em `.exe`, a partir dela os próximos `.zip` trocam os ícones sem reinstalar.
  - O ícone da estação, no PC do servidor, passa a valer no próximo login (não se reabre sozinho). Nos PCs clientes nada
    muda: o `.zip` só atualiza o servidor.
- **Reinstalar não apaga mais, calado, o equipamento que não sobe (ERR-306; P1 do plano do dono de 25/10; #737):** a conferência antes de apagar o banco passa a contar os equipamentos de tipo fora do envio, hoje o
  Terminal de Ponto, inclusive o "REP-Software" que o servidor cria sozinho. Com um deles, a reinstalação PRESERVA o
  banco (o NSR do ponto continua), como já fazia com a NFC-e. O servidor e o totem seguem liberados (voltam pela nuvem).
  Vai no `.zip` (o daemon é arquivo solto de `edge\`) e no `.exe` (é o `--descarregar` do instalador que consulta).
- **O amarelo do ícone do servidor só com o caixa aberto (decisão do dono, 25/10; #736):** no ícone do
  servidor, o terminal de caixa que para de responder fica amarelo SÓ se o caixa (financeiro) dele estiver aberto, e
  enquanto estiver aberto (sem o limite de 1 h). Com o caixa fechado, o terminal desligado no fim do dia aparece
  "caixa fechado · visto pela última vez há …", sem alerta. KDS e estação seguem como antes.

  Vai no `.zip` e no `.exe`: é o sistema do servidor que monta o texto; o ícone só desenha.
- **O status do backup chega à nuvem (ERR-305; #735):** a nuvem via "backup falhou" em toda loja desde o
  #546, com o backup em dia. O `backup.ps1` gravava `ultimo-backup.json` com BOM e o daemon fazia `JSON.parse` sem
  tirar o BOM. Agora:
  - a leitura (`edge/marcador-backup.mjs`, que o daemon importa) aceita o arquivo com e sem BOM;
  - o `backup.ps1` grava sem BOM.

  Vai no `.zip` e no `.exe`: o daemon e o `backup.ps1` são arquivos soltos de `edge\`.
  - **Conferir depois:** no console de distribuição, o backup da loja aparece em dia (com a idade em horas).
- **A reinstalação simulada no CI (P2; #738):** só teste. O daemon e o SyncService de verdade descarregam, apagam e
  devolvem os 7 tipos de aparelho que sincronizam e as configurações, iguais.

## Release anterior: `1.30.10` — gerada em 24/10/2026 da `origin/main` `ad8a1501`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 94.097.238 bytes, SHA-256 `01a00351e089563a499cab0fedb7e4e14757cd0b71ebc7a6182ca01e5643111b`) e entregue ao dono; **sem `.zip`** e nada publicado no console

- **Decisão do dono (24/10):** cortar "Depois da parte 2" — um `.exe` só com o ícone do servidor (#726), o pareamento
  sem reinstalar completo (#727, #729) e a TV no sincronismo (#728).
- **Corte:** `build-release.ps1 -Versao 1.30.10` na worktree `C:\regem-wt-13010` (branch `release/1.30.10`, junção do
  `bundle`); o `.iss` restaurado do git e recarimbado só na linha `AppVer` (`carimbar-iss.cjs`) e compilado no Inno 7.
- **Provado:**
  - PREFLIGHT OK (único aviso: o `.iss` carimbado, sem commit): Node do `bundle` v24.22.1, migrations até a 339, os
    dois ícones (`RegemEstacao.exe`, `RegemServidor.exe`) no pacote, `ProductVersion` 1.30.10;
  - o pacote leva o atalho "Regem - parear este PC", o `CERT-TROCADO` do gen-cert, a confiança da CA nova na estação
    (D4) e a TV no filtro do daemon; nenhum `edge/certs` nem `bandeja.key` da máquina de build;
  - o daemon do pacote com o Node embutido, num banco de loja montado como o do CI: `--pendencias` → "Nada preso"
    (código 0); a estação do pacote abre no Node 24.22.1 (`--baixar-ca` sem servidor → falha tratada).
- **Entregue ao dono** em `OneDrive\Documentos\Regem - release 1.30.10 (24-10)\`: o `.exe` e `LEIA-ME.txt`
  (servidor com o ícone do servidor marcado na última tela; depois cada PC no modo Cliente, com o CÓDIGO EM BRANCO onde
  há impressora; conferir o atalho de parear, a versão de cada PC no ícone do servidor e a TV na nuvem; os dois
  pendentes da 1.30.9: "Redefinir padrão" nos 3 perfis e a impressora em "Produção — balcão").
- **Próximo `.zip`:** a 1.30.11 leva tudo isto para quem atualiza pelo console (o `.zip` não troca o Node nem
  `edge\bandeja`, nem cria o atalho).

Mudanças que entraram na 1.30.10:

- **Ícone do servidor da loja na bandeja (fase 4 do pedido de 22–23/10; #726):**
  - **Só com o `.exe` (reinstalar SÓ o servidor, modo "Servidor"):** o `RegemServidor.exe` e a chave Run "RegemServidor"
    (o `.zip` não mexe em `edge\bandeja` nem grava o registro).
  - **Também no `.zip`:**
    - a rota local `edge/bandeja/*` e a chave `bandeja.key`, que o sistema cria ao ligar;
    - a presença do KDS, da TV e do totem;
    - a versão da tela informada pelo caixa, garçom, KDS e TV;
    - o "último contato com a nuvem" no sync-daemon.
  - **Conferir na loja depois do `.exe`:**
    1. o ícone R dourado perto do relógio do servidor;
    2. o painel com os aparelhos e a versão do "PC do delivery";
    3. "Gerar código" no caixa;
    4. a auditoria com "pelo ícone do servidor".
- **A TV de senhas no sincronismo (decisão do dono de 24/10; #728):** a TV sobe para a nuvem e volta
  pareada depois de reinstalar o servidor. A TV que já existe é carimbada UMA vez pelo sync-daemon (`tv_no_envio`),
  inclusive no `--descarregar` do instalador. Vai no `.zip` e no `.exe`.
  - **Conferir na loja:** em Configurações › Equipamentos da NUVEM, a TV do servidor aparece.
- **Parear sem reinstalar, PR 1 (pedido do dono de 22/10; ERR-295; #727):**
  - **No `.zip` (servidor e telas):**
    - a recusa do terminal diz o motivo, e o caixa só esquece o pareamento na revogação (o servidor reinstalado não
      derruba mais os caixas: "Reconhecendo este caixa");
    - o código do caixa digitado no aparelho errado não é gasto;
    - "Gerar código" diz onde digitar;
    - "Novo PC com impressora" pareia de novo a estação que o PC já tinha.
  - **Só com o `.exe` (cada PC cliente):** a estação manda o tipo ao parear. Até lá, o código de caixa digitado no ícone
    da estação ainda é gasto, porque o servidor não sabe de onde veio.
- **Parear sem reinstalar, PR 2 (pedido do dono de 22/10; D4 do dono de 24/10; #729; ERR-296) — pede o `.exe`:**
  - **Só com o `.exe` (servidor e cada PC cliente):**
    - reinstalar o servidor com IP novo MANTÉM o certificado (os aparelhos usam o nome `regem.local`); se ele for
      trocado de verdade, o gen-cert diz `CERT-TROCADO` e o fim da instalação avisa o dono do que fazer em cada PC;
    - os avisos do fim da instalação se acumulam (antes um apagava o outro); o título vira "Instalado - leia o aviso
      abaixo";
    - o pacote não leva mais o `edge\certs` da máquina que monta (sobrescreveria o certificado da loja);
    - no PC cliente, o atalho "Regem - parear este PC" (área de trabalho e Menu Iniciar), que abre o "Parear com
      codigo..." do ícone; sai ao desinstalar;
    - D4: o "Parear com codigo..." num servidor NOVO (CA nova "Regem Edge CA") renova também a confiança do Windows
      (`certutil -addstore -f Root`), só depois de o servidor aceitar o código e só se a CA mudou;
    - o ícone da estação mostra "O servidor recusou esta estacao - pareie de novo com codigo" (com o aviso do Windows
      uma vez, que abre o pareamento) em vez de "sem servidor", e o código novo devolve a fila na hora (antes até 1 min).
  - **No `.zip` (telas):** a faixa "Trocou o servidor da loja de máquina?" da tela Equipamentos deixa de mandar reinstalar
    e parear tudo de novo; o "onde digitar" da estação cita o atalho.
  - **Conferir na loja depois do `.exe`:**
    1. no PC do delivery, o atalho "Regem - parear este PC" na área de trabalho abre a janela de parear;
    2. revogar a estação em Configurações › Equipamentos → o ícone diz "O servidor recusou esta estacao" e avisa uma vez;
    3. reativar ou gerar código e parear → o aviso some e a impressão volta em segundos.

## Release anterior: `1.30.9` — gerada em 23/10/2026 da `origin/main` `0a89c14e`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 94.076.891 bytes, SHA-256 `c16429f40570a10cb890c55d1e34fa66c1c7c2598e3aef6c4ecf4d23225e9551`) e entregue ao dono; **sem `.zip`** (pedido do dono) e nada publicado no console

- **Pedido do dono (23/10):** "preciso do .exe atualizado" — depois das fases 1 a 3 do pedido de 22–23/10 (vias,
  comprovantes, sangria, sincronismo da configuração e do cadastro) e do boletim de segurança do Node.
- **Node do instalador: 24.22.1** (era 24.18.0, afetado pelo boletim de 21/10/2026): o zip oficial `win-x64` de
  nodejs.org conferido contra o `SHASUMS256.txt` (`d2046d28c2c3dcd211ac5145c0bf30e2047ef9dfb306693c8c6e2eccd8b95fa5`),
  trocado na pasta `bundle/node` (a 24.18.0 ficou ao lado, em `bundle/node-v24.18.0`, fora do instalador).
- **Corte:** `build-release.ps1 -Versao 1.30.9` na worktree `C:\regem-wt-1309` (branch `release/1.30.9`, junção do
  `bundle`); o `.iss` restaurado do git e recarimbado só na linha `AppVer` (`carimbar-iss.cjs`) e compilado no Inno 7.
  ⚠️ Disparar o `build-release.ps1` com `*>` dentro do PowerShell 5.1 aborta no 1º aviso do `npm` (stderr vira erro
  com `ErrorActionPreference = Stop`): redirecionar por FORA do processo (`powershell -File ... > log 2>&1`).
- **Provado:** PREFLIGHT OK (único aviso: o `.iss` carimbado, sem commit) — Node do `bundle` v24.22.1, migrations até
  a 339, versão 1.30.9 no `.exe` (`ProductVersion`). O daemon DO PACOTE com o Node embutido, num banco de loja montado
  como o do CI: `--pendencias` → "Nada preso" (código 0); `--conferir-pedidos` sem nuvem → falha tratada (código 1). O
  pacote leva o cadastro da fase 3B no `PUSH_TABLES` e a regra do recebimento (`condicaoSobrescrever`); nenhum
  certificado da máquina de build (`edge/certs` ausente).
- **Entregue ao dono** em `OneDrive\Documentos\Regem - release 1.30.9 (23-10)\`: o `.exe` e `LEIA-ME.txt`
  (servidor; depois cada PC no modo Cliente, com o CÓDIGO EM BRANCO onde há impressora — reinstalar cada PC é o que
  leva o Node corrigido a ele; conferir a via do caixa com cabeçalho/rodapé; "Redefinir padrão" nos 3 perfis).
- **Próximo `.zip`:** a 1.30.11 leva tudo isto para quem atualiza pelo console (o `.zip` não troca o Node; a 1.30.10
  também saiu só em `.exe`).

Mudanças que entraram na 1.30.9:

- **As vias do pedido (#715, 23/10; ERR-281, ERR-282, ERR-283):** a via do caixa do pedido de canal passa a ser a VIA DO DELIVERY (nome,
  telefone, endereço, nº do pedido no canal, total com taxa e desconto, troco, sem "Venda balcão") e a VIA DE PRODUÇÃO
  COMPLETA sai nas impressoras marcadas no modelo de produção; "Redefinir padrão" nos perfis de cupom. Sem migration e
  sem tocar `edge/` → **só `.zip`**. Na nuvem vale com o merge; **na loja, só com o `.zip`** (é o servidor da loja que
  aceita o pedido e imprime). Depois de atualizar: na loja, Configurações › Impressoras e cupons › Perfis de cupom →
  "Redefinir padrão" em "Cliente — delivery", "Produção — delivery" e "Produção — balcão" (os da loja estão editados e
  seguem com o estilo antigo até redefinir) e marcar a impressora da via completa nos de produção.
- **Senha do gestor sem "Salvar senha?" (#716, 23/10; ERR-284):** cancelar e reabrir pedido, cancelar retirada e
  despachar sem todas as estações pedem a senha num campo que o navegador não oferece guardar; o "reabrir" virou
  diálogo (era `window.prompt`). Só tela → **só `.zip`** (o app servido pelo servidor da loja); na nuvem vale com o merge.
- **Comprovante de cancelamento e quem libera (#718, 23/10; ERR-285):** cancelar pedido de canal (painel, detalhe,
  retirada no PDV, cancelamento pedido pelo cliente) e venda do balcão imprime o comprovante (perfil "Caixa —
  cancelamento") na impressora do PC que cancelou; a senha da SUPERVISÃO também libera (decisão do dono); reabrir pedido
  vai para a auditoria com quem liberou; hora dos impressos no fuso da loja. Sem migration → **só `.zip`**.
- **Sangria pede senha por perfil (#719, 23/10):** chave "Sangria pede a senha de quem libera" em Acessos & perfis
  (nasce desligada); com ela, a sangria só sai com a senha de presidente, gerente ou supervisão, e o comprovante diz quem
  liberou; sangria e suprimento vão para a auditoria; comprovante do suprimento só com valor, horário e quem fez; a tela
  avisa quando o papel não sai. Sem migration → **só `.zip`**.
- **Manifesto da porta de integração (#717, 23/10; Hub DMS, F4 parte A):** `GET /.well-known/dms-manifesto` e a cópia do pacote
  comum 0.7.1 (e do kit). Só nuvem: no servidor da loja a rota não existe e o pacote não muda nada (a loja não fala com
  o hub). Vai no `.zip` do corte sem efeito na loja; não pede `.exe`.
- **O manifesto publica o teto da classe parceiro (#731, 24/10; Hub DMS, F4 parte F):** oito permissões ganham a classe
  `parceiro` no `/.well-known/dms-manifesto` (`ESCOPOS_DO_PARCEIRO`); só metadado, o guard não muda. Só nuvem: vai no
  `.zip` do corte sem efeito na loja; não pede `.exe`.
- **A porta de integração aceita o aplicativo de parceiro (R1a, 24/10; Hub DMS, F4 parte F; nasce desligada,
  `PARCEIROS_LIGADOS`):** o guard da API de integração, a lista de aprovados do hub, o teto por empresa, a suspensão aos 90
  dias, a janela das vendas e a cópia do pacote e do kit 0.9.0. Só nuvem (a API de integração não sobe no servidor da
  loja; a captura da origem no cardápio só ganhou `cliente = 'liame'`, que já era o único caso): vai no `.zip` do corte
  sem efeito na loja; não pede `.exe`.
- **A autorização por clique do aplicativo de parceiro (R1b, 24/10; Hub DMS, F4 parte F; mig 340 só nuvem; nasce
  desligada):** o clique do parceiro (a tela com a empresa conferida, a confirmação sempre, a janela no "não pode", o
  resumo do texto lido), as 3 lojas da etapa de teste na troca sob trava, a janela que atravessa a re-autorização
  (`ler_desde`), Aplicativos conectados e os e-mails do parceiro. Só nuvem (a tela de autorização por clique e a API de
  integração não rodam no servidor da loja; a mig 340 é `@cloud-only`): vai no `.zip` do corte sem efeito na loja; não
  pede `.exe`.
- **Os avisos (webhooks) do aplicativo de parceiro (R2, 25/10; Hub DMS, F4 parte F; sem migration, depende da 340; nasce
  desligado):** o registro pelas bases aprovadas pela DMS, o job próprio do parceiro com a janela, as permissões pela lista
  do hub, a ligação viva e o disjuntor por servidor, o envio seguro (`common/envio-seguro.ts`) e o aviso que acompanha a
  troca do clique; de carona, a fila dos avisos dos produtos da DMS confere a loja e a empresa vivas (ERR-302). Só nuvem
  (o módulo da API de integração não sobe no servidor da loja e o job se guarda com `ehServidorLocal`): vai no `.zip` do
  corte sem efeito na loja; não pede `.exe`.
- **O "cliente esquecido" do aplicativo de parceiro só com o telefone (25/10; Hub DMS, F4 parte F; decisão do dono, a
  recomendada):** no teto, na porta e na fila dos avisos. Só nuvem: vai no `.zip` do corte sem efeito na loja; não pede
  `.exe`.
- **🔴 Node do instalador com a correção do boletim do Node de 21/10/2026 (Brotli, CVE-2026-111497, alta, execução
  remota; e o nome do certificado quando o destino é IP, CVE-2026-106069/105483/106072 — o caso da estação e do PC
  cliente falando com o servidor por IP com `regem.local`; e as autoridades da eMudhra):** o servidor da loja e todo PC
  instalado pelo `.exe` rodam o `node.exe` da pasta `backend/edge/bundle/node` (fora do git), hoje **v24.18.0, afetado**.
  O `.zip` NÃO troca esse Node (o `package.mjs` deixa o `bundle` de fora e a atualização troca só o conjunto
  dist/node_modules/web/scripts/database): **só um `.exe` novo corrige a loja**. Preparado no PR do Node 24.22.1 da
  nuvem: o `COMPILAR-INSTALADOR.md` manda baixar a 24.22.1 (conferindo o `SHASUMS256.txt`) e o `preflight-release.mjs`
  reprova `node.exe` abaixo da versão corrigida da linha (22.23.4, 24.22.1, 26.12.1). **No corte:** trocar a pasta
  `bundle/node` pelo Node 24.22.1 (Windows x64, `.zip`) → preflight → `.exe` → reinstalar o servidor e os PCs da loja
  (sob comando do dono). Toca o que vai no `.exe` → **`.exe` obrigatório no corte**.
- **Endereço informado pela loja não leva a nuvem para a rede interna (#721, 23/10; SSRF, ERR-290):** trava anti-SSRF
  no teste e no envio do webhook do n8n, no aviso ao contador, na base do Open Delivery e nas imagens (card de campanha,
  fotos do cardápio em PDF); webhook sem seguir redirecionamento e imagem conferindo cada um. Só nuvem na prática (esses
  caminhos não chamam nada no servidor da loja); vai no `.zip` do corte sem efeito na loja e não pede `.exe`.
- **Exclusão vinda da loja só em tabela de mão dupla (#722, 23/10; fase 3A-1, ERR-292):** a nuvem deixa de aceitar do
  servidor da loja exclusão em tabela que só desce (perfil, vínculos de função e de colaborador, alertas do KDS) — ela
  apagava a linha da nuvem e descia para as outras lojas; linha recusada pelo banco no envio vai para o log. Só nuvem
  (o daemon da loja não muda): entra no deploy; vai no `.zip` sem efeito na loja e não pede `.exe`.
- **Configuração de linha única com o id da chave (#723, 23/10; fase 3A-2, ERR-293, mig 339):** `delivery_config`
  (cabeçalho e rodapé do cupom), `tef_config`, `kds_cor_config` e os liga/desliga (`entitlement`) passam a nascer com o
  id da chave (empresa + loja; empresa + módulo), e a mig 339 reescreve o id das linhas que existem preservando a data.
  **Nuvem:** migration aplicada antes do merge. **Loja: precisa do `.zip`** — a 339 roda no servidor da loja, reescreve
  os ids e zera UMA vez o cursor dessas quatro tabelas (marca `mig339_config_linha_unica` no `sync_state`): na volta, o
  servidor manda e recebe as linhas delas uma vez e a mais nova vence. É o que faz o cabeçalho/rodapé salvo na nuvem
  chegar à impressora da loja. Sem `.exe` (o daemon não muda).
- **🟡 Cadastro da loja sobe, com travas (#724, 23/10; fase 3B, decisão do dono "sobe também, com travas"):** loja,
  setor, função e seus setores, perfil, colaborador e suas funções, turno, etiqueta, alertas do KDS, tipo de ocorrência,
  ficha e ingredientes, variações e combos editados no servidor da loja passam a subir (a mais nova vence). A nuvem
  recusa da loja: nível de presidente, o acesso pela nuvem, mudança no registro do presidente, desfazer bloqueio/
  desligamento/exclusão feitos na nuvem, loja nova ou apagada. Módulos, configuração da empresa, configuração fiscal e
  criar conta ficam só da nuvem (no servidor da loja: 404 e tela só leitura). A preferência de tela não carimba mais o
  colaborador. **Nuvem:** as travas entram no deploy. **Loja: `.zip` (API: rotas só da nuvem, preferência) E `.exe`
  OBRIGATÓRIO** — a lista de envio do daemon (`PUSH_TABLES`) e a regra do recebimento (o bloqueio/exclusão da nuvem
  vale na loja mesmo com a cópia local mais nova) só chegam pelo `.exe`; no primeiro ciclo depois dele, o
  servidor manda TODO o cadastro uma vez (sem cursor de envio dessas tabelas) e a nuvem aplica a mais nova, com as
  travas.

## Release anterior: `1.30.8` — gerada em 22/10/2026 da `origin/main` `46e21292`, **SÓ `.exe` COMPILADO** (`RegemEdgeSetup.exe`, 93.633.216 bytes, SHA-256 `332e7b44ae06d78bc0057aabb51ca2368db4f912807072064d94801fdf9540ba`) e entregue ao dono para reinstalar o servidor e o PC do delivery; **sem `.zip`** (pedido do dono) e nada publicado no console

- **Pedido do dono (22/10):** "crie um .exe novo, não precisa do .zip, vou reinstalar o servidor e o pc do
  delivery" — depois do #711 (envio rápido fora da trava), #712 (ritmo do envio + download que retoma) e #713
  (conferência rápida dos pedidos).
- **Corte:** `build-release.ps1 -Versao 1.30.8` na worktree `C:\regem-wt-1308` (branch `release/1.30.8`, junção do
  `bundle`) → TUDO OK, PREFLIGHT OK (único aviso: o `.iss` carimbado, sem commit). O passo 2 do `build-release` estragou
  de novo o travessão e as reticências do `.iss` (lê como ANSI no PowerShell 5.1 e grava UTF-8 com BOM — inclusive o
  `StatusMsg` que o instalador mostra): `.iss` restaurado do git e recarimbado só na linha `AppVer` (`carimbar-iss.cjs`,
  rascunho da sessão); compilado no Inno 7 (`C:\Program Files\Inno Setup 7\ISCC.exe`).
- **Provado:** o pacote leva os módulos novos do daemon (`sync-push-ritmo.mjs`, `sync-pedidos-rapido.mjs`); o daemon
  DO PACOTE com o Node embutido (v24.18.0), num banco de loja montado como o do CI: `--pendencias` → "Nada preso"
  (código 0); `--conferir-pedidos` sem nuvem → falha tratada (código 1). Nenhum certificado da máquina de build no
  pacote (`edge/certs` ausente). Desde a 1.30.7 só mudaram em `backend/edge/` o daemon, os dois módulos e os scripts
  de atualização — o instalador é o mesmo que a loja instalou em 21/10.
- **Entregue ao dono** em `OneDrive\Documentos\Regem - release 1.30.8 (22-10)\`: o `.exe` e `LEIA-ME.txt` (fechar o
  Regem nos PCs durante a reinstalação do servidor; servidor; PC do delivery no modo Cliente com "Este PC tem
  impressora" e o CÓDIGO EM BRANCO — mantém a estação e as impressoras; parear sem reinstalar: "Gerar código" no
  equipamento que JÁ existe + "Parear com código..." no ícone ou "Código do terminal" no caixa).
- **Próximo `.zip`:** a 1.30.9 leva tudo isto para quem atualiza pelo console (o servidor reinstalado na 1.30.8
  ignora a 1.30.7 do console — anti-downgrade).

Mudanças que entraram na 1.30.8:

- **O envio rápido do servidor da loja fica fora da trava de push (ERR-278; sem migration):** só NUVEM — vale no
  deploy, nada a fazer na loja. O envio rápido (flash: pedido que muda de situação, produto que esgota, pausa) e o ciclo
  do daemon disputavam a mesma trava: no pico o ciclo levava 429, contava como falha, esticava o intervalo até 5 min e a
  nuvem deixava de ver o servidor como vivo (pedidos de canal levando 2 a 5,5 min para descer, medido em 21/10). Agora o
  envio rápido não pega nem solta a trava; o ciclo segue com ela. Conferir: a telemetria `sync_erro` "push HTTP 429" para
  de subir e o `syncFalhandoDesde` do servidor volta a vazio.
- **O envio do servidor da loja não repete em cima da própria trava, e o download da atualização retoma de onde
  parou (ERR-278 parte B, ERR-279; sem migration):** só SERVIDOR DA LOJA — no `.zip` e no `.exe` (toca `backend/edge/`).
  (B) `sync-daemon.mjs` + `edge/sync-push-ritmo.mjs` (novo): o envio (POST) que passou do tempo não se repete; o envio
  tem 90 s (`SYNC_PUSH_TIMEOUT_MS`); 429 "em curso" e tempo esgotado deixam o lote para o próximo ciclo sem contar falha
  (o log diz "sync ok … fica para o próximo ciclo"); o lote que passou do tempo volta com a metade das linhas; 10 ciclos
  seguidos adiados viram falha; o `--descarregar` sai 1 com lote pendente (a reinstalação NÃO apaga o banco). (D)
  `atualizar.ps1` + `Baixar-Pacote` no `atualizacao-comum.ps1`: 30 s sem nenhum byte → reconecta e pede só o que falta,
  até 20 vezes, com "retomando" na tela do servidor. ⚠️ O download novo só vale a partir da atualização SEGUINTE à que
  o instala (a tarefa roda o `atualizar.ps1` instalado — ERR-253): se a 1.30.8 parar em 2%, instalar pelo `.exe`.
  Conferir na loja: o log do sync sem "sync FALHOU: push HTTP 429"; numa atualização futura, a barra passa por
  "retomando" e termina.
- **Pedido de canal na loja em até ~30 s, pelo id (conferência rápida, ERR-280; sem migration):** as duas pontas. A
  NUVEM vale no deploy: `GET`/`POST /sync/pedidos-pendentes` (`@CloudOnly`) — a lista do que a loja precisa ter (novo
  sem venda das últimas 24 h + o que mudou em 5 min, id e versão) e as linhas pelo id (pedido, pagamentos, cliente). O
  SERVIDOR DA LOJA só no `.zip` e no `.exe` (toca `backend/edge/`): `sync-daemon.mjs` + `edge/sync-pedidos-rapido.mjs`
  (novo) perguntam a cada ~30 s (±20%; `SYNC_PEDIDOS_INTERVALO_MS`, 0 desliga), comparam com o que têm e gravam o que
  falta com a regra do pull — sem mexer no cursor; cliente e pagamento só são CRIADOS; o pedido que a loja já tocou
  (aceitou, cancelou) NUNCA é sobrescrito nem pedido (com o relógio da loja atrasado, o aceite pareceria mais velho que
  uma mudança da nuvem e voltaria a "novo" — venda em dobro). E o pedido SÓ AVANÇA nos dois sentidos do sync: o que saiu
  de "novo" não volta a "novo" — no envio que chega à nuvem (vale no deploy) e no pull da loja (`condicaoSobrescrever`,
  no `.zip`); o cancelamento continua descendo. Pedido que estava atrás do cursor
  do pull (não desceria nunca) vai para a telemetria `pedido_fora_do_cursor`; a saúde do servidor ganha
  `conferenciaPedidos` (última ok, falhas). Medido de ponta a ponta (nuvem e loja locais, ciclo em 10 min; duas
  rodadas): o pedido chegou à loja em 6–31 s (médias 15 e 14 s) e virou venda em 14–35 s (médias 23 e 18 s); com a
  "nuvem" mostrando um aceito como "novo" e mais novo, a loja manteve a venda. Conferir na loja: o log do sync com
  "pedidos: N pedido(s) gravado(s) pela conferência rápida"; o tempo entre `pedido_externo.criado_em` e a comanda.

## Release anterior: `1.30.7` — gerada em 21/10/2026 da `origin/main` `fb4d9ca0`, **`.zip` GERADO, conferido e assinado** (`regem-edge-1.30.7.zip`, 32.002.041 bytes, SHA-256 `e9d5beb7e19700935cc1b2c96eaeea8fd8fedc0af0a3159f2697957519066785`) e **`.exe` COMPILADO** (`RegemEdgeSetup.exe`, 93.627.382 bytes, SHA-256 `dd510d41474ab49b00939b2405d530f6b7b3e29e00e3e01dc5c0814b14d75487`); PUBLICADA no console em 21/10/2026 (0% + loja piloto) e INSTALADA na loja (o servidor informa `1.30.7` desde ~22h16 de 21/10; o `.zip` chegou a parar em 2% no download — ERR-279)

- **Pedido do dono (21/10):** "finalize a etapa 5 para criarmos um .exe novo e atualizado para instalar no servidor e
  no pdv de delivery" — depois do #709 (entrega 5, mig 338).
- **Corte:** `build-release.ps1 -Versao 1.30.7` na worktree `C:\regem-wt-1307` (branch `release/1.30.7`, junção do
  `bundle`) → TUDO OK, PREFLIGHT OK (único aviso: o `.iss` carimbado, sem commit); `.iss` recarimbado com
  `carimbar-iss.cjs` (BOM, acentos intactos — ERR-113) e compilado no Inno 7 (`ISCC /Q`); `publicar.ps1 -Versao 1.30.7
  -SkipBuild` (conteúdo conferido) e `-SoAssinar` com a URL definitiva do arquivo no bucket `edge-updates` — v1 e v2
  conferidas com a chave pública (validade da v2: 19/04/2027); a chave privada só por variável de ambiente.
- **Provado:** loja simulada (`C:\regem-e2e`, instalação na 1.30.6, com o `atualizar.ps1` dela): assinatura v2 e
  SHA-256 conferidos, versão nova montada ao lado, backup cifrado do banco, troca do conjunto, migrations sem erro (a
  338 entrou: tabela, 5 gatilhos e RLS conferidos no banco dela), serviços de pé e `/ping` respondendo `1.30.7` em
  3,5 min. O daemon do pacote leva a tabela nova e o cartão final que não reabre (#695). Desde a 1.30.6, só o
  `sync-daemon.mjs` mudou em `backend/edge/` — a estação de impressão do pacote é a mesma provada na 1.30.6.
- **Entregue ao dono** em `OneDrive\Documentos\Regem - release 1.30.7 (21-10)\`: o `.zip`, o `.exe`,
  `DADOS PARA PUBLICAR.txt` (Storage, console com 0% + loja piloto, instalar no servidor pelo `.zip`) e `LEIA-ME.txt`
  (PC do delivery no modo cliente; o `.exe` no servidor reinstala limpo — não hoje: a saúde do servidor dizia "sync
  falhando desde 16h30" em 21/10, com 429 "push em curso" de vez em quando).

Mudanças que entraram na 1.30.7:

- **Vendas em dobro desfeitas (mig 328, `-- @cloud-only`, #687):** só NUVEM, já aplicada (20/10): 178 comandas que sobraram dos pedidos aceitos pelos dois lados (07 a 20/10, R$ 8.365,96) canceladas, com estorno na data da venda e auditoria. O `.zip` leva o arquivo e o servidor da loja o pula; a loja recebe a correção pela sincronização. Nada a fazer na loja.
- **A via do DMS ID na API de integração (Hub DMS, F3 parte A; mig 329, `-- @cloud-only`):** só NUVEM e desligada até a distribuição ligar (`DMS_ID_LIGADO`). O código entra no `.zip` por tabela (o guard da API, o pacote comum do Padrão e o `main.ts`), mas no servidor da loja nada muda: a API de integração não sobe lá e a 329 é pulada. Não pede `.exe`. Nada a fazer na loja.
- **O cartão da cozinha fecha quando o pedido sai da loja; a fila do KDS mostra as últimas 12 horas (mig 330, auditoria do
  KDS de 20/10):**
  - **Nuvem (vale ao aplicar a 330, sem esperar o `.zip`):** gatilho no `pedido_externo` — despachado, entregue ou
    concluído fecha os cartões abertos da comanda (menos o totem); como a situação que o servidor da loja manda passa
    pela nuvem, o cartão fechado desce para a loja pela sincronização. Uma vez: os cartões abertos de pedido que já saiu
    e os com mais de um dia são fechados, com auditoria.
  - **Servidor da loja (`.zip`, sem `.exe`):** a 330 cria o mesmo gatilho no banco da loja (o fechamento único só roda na
    nuvem) e a fila do KDS passa a mostrar só os cartões abertos das últimas 12 horas (encomenda por fazer continua).
  - Na loja, conferir: a tela do KDS sem os cartões antigos; um pedido concluído na tela de delivery some do KDS em até
    30 segundos.
- **Código PDV dos canais nos produtos (mig 331, `-- @cloud-only`, ERR-257):** só NUVEM. Os 63 produtos da lista
  conferida pelo dono passam a ter o código PDV que a Anota Aí, o iFood e a 99 mandam (o item do iFood e da 99 chega à
  cozinha e baixa estoque; bebidas e molhos deixam de entrar como outro produto). O `.zip` leva o arquivo e o servidor
  da loja o pula; a loja recebe os códigos pela sincronização do cadastro. Nada a fazer na loja além de, se o cardápio
  estiver no totem (GoGeM), publicar de novo.
- **Cartão do KDS entregue ou cancelado não reabre pela sincronização (sem migration, auditoria do KDS):** nos dois
  sentidos — na nuvem ao receber da loja (`sync.service`) e no servidor da loja ao receber da nuvem (`sync-daemon`):
  cartão entregue/cancelado não volta à fila por uma cópia "mais nova" da outra ponta, e cancelado vence entregue. A parte
  da nuvem vale no deploy; a da loja, no `.zip`. Toca o `edge/sync-daemon.mjs`: instalação NOVA pede o `.exe` do mesmo
  corte.
- **KDS do servidor da loja conecta ao tempo real; cada KDS só apita pelos pedidos da própria fila (sem migration,
  auditoria do KDS):** só tela. O tempo real usa a mesma regra de endereço da API (`lib/origem-api.ts`) — no servidor
  da loja ele ficava sem endereço e batia na porta do app (404): o KDS de lá nunca conectava (sem som de pedido novo, até
  30 s de atraso, faixa "Sem conexão" fixa); a tela de mesas ganha o mesmo conserto. O som de pedido novo e o alerta de
  cancelado só valem para o cartão desta tela (fila deste KDS + sub-filtro). Nuvem: no deploy. Loja: no `.zip` (o app
  vai no pacote). Na loja, conferir: o KDS sem a faixa "Sem conexão"; pedido novo apita na hora; um KDS de outro canal
  não apita.
- **Cozinha em estações, entrega 1 — produtos por KDS e a reserva da cozinha (sem migration):** no KDS, ⚙ › "Este KDS"
  › "Produtos deste KDS" (gerência) escolhe os produtos que a tela mostra. Com algum KDS da loja com produtos: cada venda
  vira um cartão por KDS com os itens dele; o item de KDS não sai em papel (só numa impressora escolhida para ele); o
  item que nenhum KDS marcou vai num cartão de papel (fora do KDS) e sai na impressora — sem impressora, na PADRÃO da
  loja, mesmo com setor; o pedido do canal só fica pronto quando todos os cartões de KDS ficam prontos. O "Este KDS" do
  aparelho lista as telas para quem tem o módulo (antes pedia gerente). Sem KDS com produtos, nada muda. Nuvem: no
  deploy. Loja: no `.zip` (o servidor imprime com a mesma regra), sem `.exe`. Na loja, conferir: escolher os produtos de
  um KDS e vender um item dele (aparece só nele, não sai em papel) e um de nenhum KDS (sai na impressora da cozinha).
- **KDS no tema claro nas cores do Regem (sem migration, só tela):** o tema claro (o padrão do aparelho) passa à paleta
  do Regem: fundo base, cartão branco, tinta navy; os tempos em verde do Regem, amarelo com texto navy e vermelho; "Toque
  para entrar em tela cheia" e "Ir para o login" em dourado; o texto de falha do histórico fica legível no claro. O
  escuro segue como opção do aparelho (⚙). Nuvem: no deploy. Loja: no `.zip` (o app vai no pacote), sem `.exe`. Na
  loja, conferir: o KDS abre claro e as três cores de tempo se leem de longe.
- **Cozinha em estações, entrega 2 — fluxo entre KDS e despacho (mig 334, nas duas pontas):** no KDS, ⚙ › "Configurar
  este KDS" ganha "Lugar no fluxo": estação de preparo (com "quando ficar pronto, vai para" outro KDS ou "termina
  aqui") ou KDS de DESPACHO. O cartão passa de estação no PRONTO (antes pulava no primeiro toque) e começa no seguinte
  como recebido; o botão diz "Pronto → Montagem" e o cartão, "Veio de Chapa". O despacho mostra o pedido inteiro com o
  andamento de cada estação e só libera "Despachar" / "Pronto: chamar a senha" com todas prontas — antes disso, só com
  a senha de um gestor ("… assim mesmo", fica no histórico); bebida e molho vêm direto para ele (marcados como produtos
  do despacho). O pronto do pedido (canal, painel de delivery) sai no despacho, uma vez. A senha de gestor (também a do
  cancelamento e da reabertura do delivery) passa a recusar quem foi excluído, bloqueado ou desligado, e segue o nível de
  acesso. Sem KDS com "vai para" nem despacho, nada muda. Nuvem: migration antes do merge + deploy. Loja: no `.zip` (a
  mig 334 vai no pacote; o servidor da loja ignora o campo novo até lá), sem `.exe`. Na loja, conferir: Chapa → Montagem
  → Despacho com um pedido de lanche e bebida (o cartão anda no pronto, o despacho só libera no fim, sai um pronto só).
- **Cozinha em estações, entrega 3 — a forma de cada impressora de produção (mig 335, nas duas pontas):** em
  Configurações › Equipamentos › (impressora de produção) › "Como imprime a via de produção": "Só os itens desta
  impressora" (o padrão, como sempre) ou "Pedido completo, os desta em destaque" — os itens dela em negrito e, depois de
  "TAMBEM NO PEDIDO", os outros itens da venda em letra pequena, com o lugar para onde vão ("1x Refri (Despacho)"). Vale
  na venda da nuvem e no servidor da loja, com e sem estações, e na via com perfil da loja. De carona: o ticket que o KDS
  imprime na etapa sai com a origem da senha ("B-7", não "7"). Nuvem: migration antes do merge + deploy. Loja: no `.zip`
  (a mig 335 vai no pacote), sem `.exe` (a letra pequena, `@S`, já existe no servidor da loja desde agosto, #277). Na loja, conferir:
  pôr a impressora da cozinha em "pedido completo" e vender um lanche e uma bebida de outra impressora ou KDS.
- **Autorização por clique, telas + o Esc do diálogo sobre a gaveta (Hub DMS, F3 parte C; sem migration):** a tela nova do `/integracoes/autorizar` e a gaveta de Detalhes de Aplicativos conectados falam com rotas só da NUVEM e ficam desligadas com a autorização (`AUTORIZACAO_POR_CLIQUE`). Na loja, pelo `.zip` (o frontend vai no pacote), entra só a correção do Esc no componente comum das gavetas e diálogos: onde um painel abre por cima de outro, o Esc fecha só o de cima (ERR-275) — nas telas de antes, abrir o segundo painel já fechava o primeiro, então na loja nada muda na prática. Não pede `.exe`. Nada a fazer na loja.
- **Autorização por clique, servidor (Hub DMS, F3 parte C; mig 336 só nuvem):** só NUVEM (o módulo da autorização e a API de integração não sobem no servidor da loja; a 336 é `@cloud-only`) e desligada até a distribuição ligar (`AUTORIZACAO_POR_CLIQUE`). O código entra no `.zip` por tabela, mas na loja nada muda. Não pede `.exe`. Nada a fazer na loja.
- **Estorno do GoGeM no registro do hub (Hub DMS, F3 decisão D-1; sem migration):** só NUVEM (quem fala com o GoGeM é a nuvem; o servidor da loja só repassa) e desligado até a distribuição ligar (`HUB_LIGADO`); nenhuma parada nem a chave própria seguram o estorno. O código entra no `.zip` por tabela (o serviço do aviso ao GoGeM roda também na loja), mas na loja nada muda. Não pede `.exe`. Nada a fazer na loja.
- **Avisos da integração no registro do hub e sob a parada (Hub DMS, F3 parte D; sem migration):** só NUVEM (o job dos avisos e o cliente do hub não sobem no servidor da loja), desligado até a distribuição ligar (`HUB_LIGADO`); a chave própria `ACEITAR_INTEGRACOES` desligada passa a segurar também os avisos. O código entra no `.zip` por tabela (a cópia do pacote comum 0.4.0), mas na loja nada muda. Não pede `.exe`. Nada a fazer na loja.
- **Registro no hub e parada da API de integração (Hub DMS, F3 parte A2; sem migration):** só NUVEM e desligado até a distribuição ligar (`HUB_LIGADO`). O código entra no `.zip` por tabela (o filtro de problemas e as regras do hub, usados também pelas rotas do totem), mas no servidor da loja nada muda: a API de integração e o cliente do hub não sobem lá. Não pede `.exe`. Nada a fazer na loja.
- **KDS: item removido sai do cartão e os ajustes valem na loja (mig 332, auditoria do KDS):** o item tirado da comanda
  sai do cartão ativo e do resumo (o cartão mostra "Alterado"; no cancelado os itens ficam riscados); cores e etapas do
  KDS e o período da senha valem da loja e, sem ajuste próprio, da empresa (o "verde até 6 min" salvo passa a valer). O
  período da senha passa a morar no ajuste do KDS, que sincroniza — antes o servidor da loja nunca via o que a tela
  gravava. Nuvem: ao aplicar a 332 e mesclar. Servidor da loja: `.zip` (a 332 roda lá também), sem `.exe`. Na loja,
  conferir: tirar um item de uma comanda com cartão no KDS → o item some e o cartão fica "Alterado".
- **Limite de chamadas da API de integração no banco (Hub DMS F3-8; mig 333, `-- @cloud-only`):** só NUVEM. O código entra no `.zip` por tabela (a validação do token, usada também pelas rotas do totem), mas no servidor da loja nada muda: a 332 é pulada, e lá o token de integração nem é conferido (o totem fala com o servidor pelo token de sempre). Não pede `.exe`. Nada a fazer na loja.
- **Código PDV na opção do complemento, na tela do produto (ERR-272; sem migration):** em Cadastros › Cardápio › produto ›
  Complementos, o grupo que vem de uma etapa do catálogo só mostra (o código PDV e se controla estoque de cada opção, e onde
  se edita: Cadastros › Cardápio › Opções); o servidor recusa criar/apagar opção e apagar o grupo dele (a próxima montagem
  desfaria). No grupo próprio do produto, a opção nova leva código PDV e "Controlar estoque" (sem código ela é só
  observação: não cobra nem baixa), um código por opção do produto, e a empresa do grupo e do produto é conferida. Nuvem: no
  deploy. Loja: no `.zip` (servidor e tela), sem `.exe`. Na loja, conferir: abrir um produto com etapa do catálogo →
  Complementos → o grupo dela mostra os códigos e não tem "＋ opção".
- **Tela de senhas — a TV do balcão (Cozinha em estações, entrega 4; mig 337):** em Configurações › Equipamentos, o tipo
  "Tela de senhas (TV)": cadastrar → código de 6 dígitos → na TV, abrir `<endereço do Regem>/senhas` e digitar (sem
  login). Preparando e Pronto só com números, fundo branco com a logo e o nome da loja; "Ajustes da tela" com a prévia:
  tamanhos de cada TV, tempo em Pronto (padrão 10 min, ou "até o balcão entregar") e aviso sonoro de todas as telas. A TV
  recebe pelo tempo real só "as senhas mudaram" (sala própria, sem dado de pedido) e relê o quadro; desligar o KDS para a
  TV também. Nasce desligado: sem TV cadastrada, nada muda. Nuvem: migration antes do merge + deploy. Loja: no `.zip` (a
  337 vai no pacote; com o servidor da loja ligado, a TV se cadastra e pareia NELE, como o KDS), sem `.exe`. Na loja,
  conferir: cadastrar a TV no servidor da loja, parear, e ver uma senha com KDS passar de Preparando a Pronto.
- **O mapa dos entregadores num KDS, mandado pelo painel (Cozinha em estações, entrega 5; mig 338):** em Delivery › Mapa
  ao vivo, "Mostrar num KDS" abre a lista das telas de KDS da loja; a marcada troca os pedidos pelo mapa (pode ser mais de
  uma; "Tirar de todos" volta tudo aos pedidos), com auditoria e no Histórico do KDS. A escolha mora numa tabela própria
  (`kds_tela_ajuste`, uma linha por KDS), fora do `equipamento` (ERR-235), e sincroniza nos dois sentidos: painel e KDS no
  mesmo servidor trocam na hora (aviso em tempo real); do painel na nuvem para o KDS no servidor da loja, em até ~1 min.
  A chave da loja (mig 293) continua valendo: desligada, o KDS marcado mostra os pedidos até o gestor ligar. Nuvem:
  migration antes do merge + deploy. Loja: no `.zip` (a 338 vai no pacote). **Toca o `edge/sync-daemon.mjs`** (a tabela
  nova sobe da loja): instalação NOVA pede o `.exe` do mesmo corte. Junto: o mapa (Leaflet) deixa de cobrir o diálogo e a
  barra de baixo do celular, no Mapa ao vivo e na área de entrega (ERR-277). Na loja, conferir: marcar um KDS no Mapa ao
  vivo do servidor da loja e ver a tela dele trocar na hora; tirar e ver voltar aos pedidos.

## Release anterior: `1.30.6` — gerada em 20/10/2026 da `origin/main` `3f4db2af`, **`.zip` GERADO, conferido e assinado** (`regem-edge-1.30.6.zip`, 31.838.658 bytes, SHA-256 `168c67acb2aff280ff44ef737374413ddf82804df4fa65b7c0fb7ddddb794f41`) e **`.exe` COMPILADO** (`RegemEdgeSetup.exe`, 93.547.959 bytes, SHA-256 `31186dc63d90d50710cc6a247bc071c7560cbe7992aa5443f97f5e1dfd546441`); instalada na loja (o servidor informa `1.30.6` em 21/10/2026)

- **Pedido do dono (20/10):** "Cortar agora" — o `.zip` para o servidor e o `.exe` para o PC cliente (depois dos PRs #684 a #686).
- **Corte:** `build-release.ps1 -Versao 1.30.6` → TUDO OK, PREFLIGHT OK (único aviso: o `.iss` carimbado, sem commit); `.iss` recarimbado com `carimbar-iss.cjs` (BOM, acentos intactos — ERR-113) e compilado no Inno 7 (`ISCC /Q`); `publicar.ps1 -Versao 1.30.6 -SkipBuild` (conteúdo conferido) e `-SoAssinar` com a URL definitiva do arquivo no bucket `edge-updates` — v1 e v2 conferidas com `edge/update-pub.pem`; a chave privada só por variável de ambiente. Worktree da fonte: `C:\regem-wt-1306` (branch `release/1.30.6`, junção do `bundle`).
- **Provado:** loja simulada (`C:\regem-e2e`, instalação na 1.30.5, com o `atualizar.ps1` dela): assinatura v2 e SHA-256 conferidos, versão nova montada ao lado, backup cifrado do banco, troca do conjunto, migrations sem erro (51 só-nuvem puladas), serviços de pé e `/ping` respondendo `1.30.6` em 3 min. A estação do PACOTE (`regem-edge-dist/edge`) com o Node embutido (v24.18.0) no roteiro de troca de IP da `estacao-conexao.spec.ts` (5 de 5: acha o servidor pela nuvem e pelo IP novo, confere a loja pelo nome, recusa o impostor, aceita o endereço de emergência, baixa a CA). Ícone do Regem no instalador e no `RegemEstacao.exe`.
- **Entregue ao dono** em `OneDrive\Documentos\Regem - release 1.30.6 (20-10)\`: o `.zip`, o `.exe`, `DADOS PARA PUBLICAR.txt` (Storage, console com 0% + loja piloto, instalar no servidor) e `LEIA-ME.txt` (PC do delivery no modo cliente).

Mudanças que entraram na 1.30.6:

- **GoGeM, avisos assinados (fase 2 da credencial própria, sem migration):** só NUVEM. O código entra no `.zip` por
  tabela, mas no servidor da loja nada muda: lá o cancelamento continua sendo repassado à nuvem, e o registro do
  GoGeM nem é consultado (a tabela é só da nuvem). Não pede `.exe`.
- **Conexão PC ↔ servidor, parte 1 (sem migration):** o servidor da loja mede o próprio endereço na rede (IP da rota
  padrão, roteador, MAC) e anota a presença dos PCs (app aberto a cada 30 s; estação na batida). Entra no `.zip`. Toca o
  `edge/sync-daemon.mjs` (manda `rede` e `presenca` na saúde da batida): instalação NOVA pede o `.exe` do mesmo corte.
  Na loja, conferir depois de instalar: Configurações › Servidor local mostra o IP e "PCs conectados agora"; na nuvem,
  o mesmo cartão aparece em até 2 minutos.
- **Conexão PC ↔ servidor, parte 1b (sem migration):** no modo local, o indicador "● Servidor da loja" (topo, Balcão,
  Delivery, Garçom) e Equipamentos "Por PC" com "conectado agora". É tela: entra no `.zip` (o servidor da loja serve o
  app aos PCs — eles atualizam junto). Na loja, conferir: o PC do delivery mostra "Servidor da loja" verde e, em
  Equipamentos › Por PC, aparece com o terminal e a estação "conectado agora".
- **Conexão PC ↔ servidor, parte 2 (sem migration): "Regem neste PC" acha o servidor quando o IP muda — PEDE `.exe`.**
  Toca `backend/edge/` (`estacao-impressao.mjs`, novo `achar-servidor.mjs`, `bandeja/RegemEstacao.cs`, `instalar-tudo.ps1`,
  `instalar-estacao-impressao.ps1`, `regem-edge.iss`) e o servidor (rota NOVA só na nuvem `GET /impressao/estacao/servidor`,
  o IP do servidor para a estação). ⚠️ **No PC cliente o serviço roda o código copiado na instalação: a parte 2 só chega
  ao PC do delivery reinstalando o `.exe` NOVO no modo cliente** (o `.zip` atualiza só o servidor da loja; o servidor e a
  nuvem recebem a rota pelo `.zip`/deploy). O que muda no PC: a estação procura o servidor sozinha (configurado →
  regem.local → último IP bom → IP que a nuvem informa → a rede /24) e só aceita o da loja (certificado pelo nome
  `regem.local`, ERR-250); achou por IP e o nome não resolve → anota `IP regem.local` no hosts do Windows (D2); o ícone vira
  "Regem neste PC" (linha da conexão, "Testar conexão", "Trocar endereço do servidor…", "Parear com código…" sempre, avisos
  "O servidor mudou de endereço"/"Não acho o servidor"); o instalador instala o serviço em TODO PC cliente, mesmo sem
  impressora (D1), e passa a confiar o certificado da loja de verdade (ERR-249: o PowerShell 5.1 não baixava o `ca.pem`).
  Na loja, depois de instalar no PC do delivery: o ícone ao lado do relógio mostra "Ligado ao servidor - regem.local
  (IP)"; em Equipamentos › Por PC a estação aparece "conectado agora".
- **Pedido de canal aceito pela NUVEM com o servidor da loja ligado (ERR-251), sem migration:**
  - **Nuvem (vale no deploy, sem esperar o `.zip`):** com o servidor da loja ligado, a nuvem não aceita e não avança
    pedido 'novo'. Vale para o iFood (eventos CFM/RTP/DSP/CON; o evento adiado volta no polling), a Anota Aí e o
    cardápio próprio (que conferia a `edge_heartbeat` de 30 min). Quem aceita é o servidor, que já imprime a via no
    aceite: os pedidos do iFood e da Anota Aí voltam a sair no papel e param de virar venda em dobro.
  - **Servidor da loja (`.zip`, sem `.exe`):** imprime, uma vez, a via e a produção do pedido que chega JÁ ACEITO (a
    nuvem aceitou com a loja fora do ar). A falha da via no aceite passa a ficar no log.
  - Na loja, conferir depois do deploy: os pedidos do iFood e da Anota Aí saem na "Caixa delivery"; nenhuma venda nova
    em dobro (as 119 de 16 a 20/10 esperam a decisão do dono).
- **Via da retirada à parte (sem migration):** "Onde cada documento sai" ganha a "Via da retirada": pedido de canal que o
  cliente busca no balcão (Anota Aí, iFood, cardápio próprio, telefone; o totem fica fora). Sem escolha, sai nas mesmas
  do delivery, então nada muda até a loja escolher. O "Novo PC com impressora" ganha o uso "Via da retirada". Muda o
  servidor (`common/regras-impressao.ts`, o documento no aceite e no pedido que chega aceito) e a tela. Entra no `.zip`;
  na nuvem vale no deploy (a tela). Na loja: escolher a impressora do caixa em Impressoras e cupons › Onde cada documento
  sai › Via da retirada. Hoje o caixa não tem impressora no Regem (a "Caixa Regem" foi apagada em 18/10).
- **Atalhos com o ícone do Regem e login sem preenchimento automático (sem migration) — os atalhos PEDEM `.exe`:**
  - **Instalador (`.exe`):** todo atalho que ele cria sai com o ícone do Regem (`edge/regem.ico`, gerado da marca do app):
    no servidor, "Regem (servidor local)", PDV, KDS, Ponto, Garçom e "Regem (nuvem)"; no PC cliente, "Regem", que passa a
    abrir no login (`/entrar`) e não mais na página de apresentação (ERR-253). O instalador e "Aplicativos instalados"
    mostram o ícone; o `.exe` do "Regem neste PC" também (Gerenciador de Tarefas). Toca `instalar-tudo.ps1`,
    `regem-edge.iss` (`SetupIconFile`, `UninstallDisplayIcon`) e `package.mjs` (`-win32icon`).
  - **Atualização (`.zip`):** o `atualizar.ps1` troca o ícone dos atalhos "Regem…" que a instalação já criou (só o ícone).
    ⚠️ A tarefa roda o script da versão INSTALADA (LIC-401): no servidor da loja (1.30.5), os atalhos antigos ganham o
    ícone na atualização SEGUINTE à 1.30.6, ou já na reinstalação pelo `.exe`.
  - **Tela (`.zip` para o app local; na nuvem vale no deploy):** o navegador deixa de pôr sozinho o usuário e a senha
    (ERR-252): login, pareamento do terminal de ponto, senha do gestor (delivery, PDV › retirada, detalhe do pedido), PIN
    da ordem de produção, "senha atual" de Trocar senha, tokens das integrações e cadastro do colaborador. A senha que o
    Edge do PC já guardou deixa de entrar sozinha, mas continua guardada: apagar em cada PC (Edge › Configurações ›
    Senhas).
  - Na loja, conferir: no PC cliente reinstalado, o atalho "Regem" com a marca e abrindo no login; ao abrir qualquer
    atalho, usuário e senha em branco.

## Release anterior: `1.30.5` — gerada em 17/10/2026 da `origin/main` `02d36210`, **`.zip` GERADO, conferido e assinado** (`regem-edge-1.30.5.zip`, 31.735.344 bytes, SHA-256 `46852d32e16e45bf944be4e8c8df7329d4b6b61bb02d0478e4b4f7d47e093838`); publicação no console PENDENTE (o dono); sem `.exe`

- **Pedido do dono (17/10):** "fazer um .zip para atualizar o servidor e o pdv atual". O servidor da loja está na 1.30.4 (o `.exe` de 16/10). O PC do delivery não precisa de nada: a tela do PDV vem do servidor, e a estação não mudou desde o `.exe` 1.30.4 (do `impressao-fila.mjs` ela usa só `MARCA_REIMPRESSAO` e `resumoDoCupom`, que não mudaram).
- **Corte:** `build-release.ps1 -Versao 1.30.5` → TUDO OK, PREFLIGHT OK (único aviso: o `.iss` carimbado, sem commit); `publicar.ps1 -Versao 1.30.5 -SkipBuild` (conteúdo conferido) e `-SoAssinar` com a URL definitiva do arquivo no bucket `edge-updates` — v1 e v2 (validade até 15/04/2027) conferidas com `edge/update-pub.pem`; a chave privada só por variável de ambiente. Worktree da fonte: `C:\regem-wt-1305` (branch `release/1.30.5`, junção do `bundle`).
- **Provado na loja simulada** (`C:\regem-e2e`, instalação na 1.30.3, com o `atualizar.ps1` dela): assinatura v2 e SHA-256 conferidos, versão nova montada ao lado, backup cifrado do banco, troca do conjunto, migrations sem erro (a 327 aplicada), serviços de pé e `/ping` respondendo `1.30.5` em 2 min 30 s.
- **Entregue ao dono** em `OneDrive\Documentos\Regem - release 1.30.5 (17-10)\`: o `.zip` e `DADOS PARA PUBLICAR.txt` (Storage, console com 0% + loja piloto, instalar pelo "Verificar atualização" e o passo novo "Onde cada documento sai").

Mudanças que entraram na 1.30.5:

- **Central de impressão, fase 2 — parte 3: "Novo PC com impressora" em 3 passos — sem migration; MUDA SÓ A TELA (Equipamentos ganha o botão e a gaveta) — pede `.zip` (usa as rotas de sempre; não toca o servidor, `backend/edge/` nem o sync).** Decisão 3A do dono (17/10), que achou "complicado entender a parte de gerar códigos": nome do PC → o código fica na tela até o PC conectar (a tela confere a cada 3 s) → as impressoras do Windows dele aparecem para marcar e dizer para quê. Ao concluir: a impressora é criada já ligada à estação, com o nome exato do Windows, entra na regra do documento escolhido e sai a página de teste. É feito no servidor da loja (com servidor local, a nuvem recusa criar a estação e a impressora, como antes).
- **Central de impressão, fase 2 — parte 2: a tela "Onde cada documento sai" — sem migration (usa a 327); MUDA SÓ A TELA (Configurações › Impressoras e cupons ganha a parte nova) — pede `.zip` (não toca o servidor, `backend/edge/` nem o sync).** Para cada documento (via do cliente, via do delivery, comanda do entregador) marca-se uma ou mais impressoras de cupom, com as vias de cada uma; cada impressora diz onde está (USB numa estação, no servidor da loja, na rede). Sem regra, a tela avisa que a via do delivery sai em todas as de cupom. Mockup `mockups/regem-impressao-onde-sai.html`.
- **Central de impressão, fase 2 — parte 1: onde cada documento sai (regras no servidor) — migration 327 (NÃO é `@cloud-only`); MUDA O SERVIDOR (`common/regras-impressao.ts`, `enfileirarViaCliente`, a venda de balcão, a conta da mesa, o pedido de delivery aceito, a comanda do entregador, o salvar da configuração) e o `backend/edge/` (`impressao-fila.mjs`: as vias do job vencem as da impressora) — pede `.zip` (e `.exe` para instalação nova).** Decisões do dono (17/10): "1A 2A 3A" e "mais de um local para sair". Cada documento (via do cliente do balcão/mesa, via do delivery, comanda do entregador) pode ter uma LISTA de impressoras com as vias de cada uma (`delivery_config.impressao_regras`; `impressao_job.vias`). Sem regra, como sempre (1A); o entregador sai nas mesmas do delivery (2A); o totem fica fora. A tela é a parte 2.
  ⚠️ **Ordem de deploy:** mig **327 na NUVEM antes do merge** (a configuração e a fila leem as colunas novas). Na loja, o `.zip` aplica a 327 antes de subir o código; o servidor da loja ainda sem ela ignora a coluna no sincronismo.
- **Reimpressão sai num lugar só, com os adicionais (ERR-247) — sem migration; MUDA O SERVIDOR (`enfileirarViaCliente`, `reimprimirViasExterno`, as rotas de reimprimir do delivery e do cupom) e a TELA (Delivery, detalhe do pedido e Cupons dizem em qual impressora saiu) — pede `.zip` (é o servidor da loja que imprime; não toca `backend/edge/` nem o sync).** Teste do dono (17/10): a reimpressão pedida no PC do delivery saía na USB dele E no servidor — ia para todas as impressoras de cupom. Agora: a escolhida; senão a impressora de cupom do PC que pediu (terminal pareado); senão onde a via saiu antes; senão uma só, com aviso. A via reimpressa passa a levar os adicionais e a observação.
  ⚠️ **Na loja:** o terminal "Pdv delivery" aponta para a "Caixa deliv" antiga — trocar a "Impressora de cupom" dele para a "Caixa delivery" (Equipamentos), senão a reimpressão do PC do delivery sai na antiga.
- **Salvar opção/etapa do cardápio em ~2 s, não ~40 s (ERR-245) — sem migration; MUDA O SERVIDOR (`produto.service` — materialização em lote numa transação; `fichas.service` — `unidadesDosItens` com as 2 leituras juntas) — pede `.zip` (na loja o banco é local e a lentidão era pequena; entra por tabela). Não toca `backend/edge/` nem o sync.** Salvar uma opção regerava os grupos de cada produto que a usa, um produto e uma linha por vez (~250 idas ao banco para a "Carne 120 gr"); agora são 15 consultas, quantos forem os produtos. O que se grava é o mesmo.
- **Falha passageira dos canais vira aviso, não erro (ERR-244) — sem migration; MUDA O SERVIDOR (os 5 pollers: iFood, 99Food, Anota AI, Cardápio Web, Open Delivery; novo `common/falhas-do-poller.ts`) — sem efeito na loja (os pollers só rodam na nuvem); entra no `.zip` por tabela.** Falha de rede de uma volta = aviso com o motivo ("tempo esgotado", "ECONNREFUSED host"); a mesma integração 5 min sem resposta = erro no console (repetido a cada 30 min enquanto durar); voltou = uma linha no log.
- **A conversão aparece como foi cadastrada — sem migration; MUDA SÓ A TELA (Opções, produto do cardápio, ficha técnica) — pede `.zip` (não toca o servidor, `backend/edge/` nem o sync).** Pedido do dono (16/10): com "1 porção = 30 ml" num molho em galão, a tela diz "1 porção (30 ml)" e não "1 porção (0,0086 galão)", em todo lugar que lista as unidades do produto do estoque. O que se grava e se baixa não muda.

## Release anterior: `1.30.4` — gerada em 16/10/2026 da `origin/main` `e457d199`, **`.exe` COMPILADO** (`RegemEdgeSetup.exe`, 93.475.555 bytes, SHA-256 `5885bc94af083ca6d90b02bdeead98948159e3aae0bc58c835afc65dc5b29c57`) e entregue ao dono para o teste de impressão na loja; NÃO publicado (nem Storage, nem console); sem `.zip`

- **Corte:** `build-release.ps1 -Versao 1.30.4` → PREFLIGHT OK (único aviso: o `.iss` carimbado e não commitado). O carimbo estragou os acentos do `.iss` de novo (ERR-113) e foi refeito pelo carimbador que restaura do git e grava UTF-8 com BOM (diff de 2 linhas: BOM e `AppVer`). Compilado no Inno Setup 7 (`ISCC /Q`): "Versão do produto" 1.30.4. O pacote leva `edge/bandeja/RegemEstacao.exe` (o ícone, compilado no empacotamento) e `edge/instalar-estacao-impressao.ps1`; o `.cs` fica fora.
- **Pedido do dono (16/10):** reinstalar o servidor da loja e o PC do delivery/PDV para testar a impressão (estação USB com a MP-4200 TH). O passo a passo foi junto (`LEIA-ME.txt`): servidor primeiro (reinstalação LIMPA: sobe o pendente, refaz o banco e os dados voltam da nuvem); depois a estação cadastrada em Equipamentos; o PC no modo cliente com "Este PC tem impressora" + o código; o "Ligada em" da impressora; e os testes.
- **Console:** continua oferecendo a 1.30.3 (0% + loja piloto). Um servidor na 1.30.4 não a recebe: a nuvem só oferece versão maior (`compararVersao(ultima, atual) > 0`, `edge.service.ts`). O `.zip` (desta versão ou da próxima) se publica só sob comando, depois do teste.
- **Download público do instalador** (`instaladores/RegemEdgeSetup.exe`): segue na 1.30.2, não foi trocado.

Mudanças que entraram na 1.30.4:

- **Estação de impressão, PR 4b: o ícone na bandeja e o instalador — sem migration; MUDA o `backend/edge/` (instalador `regem-edge.iss`, `instalar-tudo.ps1`, novo `instalar-estacao-impressao.ps1`, `package.mjs`, novo `bandeja/RegemEstacao.cs`, `estacao-impressao.mjs`) — pede `.exe` (é o instalador) e `.zip`.** No modo cliente, a página "Impressora neste PC": "Este PC tem impressora" + o código da estação → instala o serviço `RegemEstacaoImpressao` (sobe com o Windows; pasta de dados `<app>\estacao`) e o ícone ao lado do relógio (abre em todo login; menu: painel, teste, reimprimir, pausar, parear com código; aviso do Windows com som quando para ou quando a fila antiga pede decisão). O código vai por arquivo e é apagado por .NET (ERR-243: o `Remove-Item` falhava no TEMP curto de usuário com acento — também o arquivo da senha do C&O). Código que falha não para a instalação: o aviso final manda parear pelo ícone.
  ⚠️ **Montar o pacote no Windows:** o `package.mjs` compila o ícone com o `csc.exe` do .NET Framework 4.8 e PARA se não achar.

- **Estação de impressão, PR 4a: a fila antiga e o painel local do PC — migration 326 (NÃO é `@cloud-only`; JÁ NA NUVEM em 16/10); MUDA O SERVIDOR (reserva da estação, rotas `GET/POST /impressao/estacao/retidos`, a batida devolve as impressoras, expurgo do `descartado`), a TELA (Fila de impressão: "descartado na estação") e o `backend/edge/` (`estacao-impressao.mjs`, `impressao-fila.mjs`, `decifrar-env.mjs`) — pede `.zip` E `.exe`.** Cupom com mais de 10 min não sai sozinho para a estação: espera "imprimir / descartar" no painel do PC (decisão do dono). O serviço da estação ganha o painel local (127.0.0.1:17311, com chave) para o ícone: estado, últimos cupons, teste e reimpressão locais, pausar, fila antiga e parear com código novo. `decifrar-env` passa a achar o decifrador ao lado de si (ERR-242: a pasta de dados da estação não tem `edge/`). O ícone e o instalador são o PR 4b.
  ⚠️ **No PC cliente** a estação roda o código copiado na instalação: ela se atualiza reinstalando o `.exe` no modo cliente (o `.zip` atualiza só o servidor da loja).

- **Falha de rede com o porquê nas chamadas ao GoGeM (ERR-239) — sem migration; MUDA O SERVIDOR (`gogem-publish`, `gogem-aviso`, `totem/gogem-proxy`, novo `common/causa-de-rede.ts`) — pede `.zip` (o aviso de cancelamento e o repasse do totem rodam também no servidor da loja; não toca `backend/edge/` nem o sync).** Em vez de só "fetch failed", o log, a mensagem do "Publicar no GoGeM", o `ultimo_erro` do aviso e o campo `motivo` do 503 do totem trazem a causa ("ENOTFOUND api-stg.gogem.com.br"). Nunca o token.
- **Revogar com o sinal real e "Reativar" (ERR-236) — sem migration; MUDA O SERVIDOR (lista de equipamentos, rota nova `PATCH /equipamento/:id/reativar`) e a TELA (Equipamentos) — pede `.zip` (não toca `backend/edge/` nem o sync).** Na loja: reativar impressora/KDS/estação é no servidor da loja; o PDV reativado na nuvem desce com o código novo pelo sincronismo.
- **Equipamento revogado sai do caminho — sem migration; MUDA O SERVIDOR (as 5 rotas que gravam destino de produção) e a TELA (Equipamentos, Direcionamento, Produção & KDS, destinos do produto e das opções, perfis do cupom) — pede `.zip` (não toca `backend/edge/` nem o sync).** Equipamentos abre em "Em uso"; destino de produção só KDS/impressora desta empresa e em uso, conferido antes de apagar os atuais (ERR-241).

- **Estação de impressão, PR 5: a estação na tela de Equipamentos — sem migration (usa a 324 e a 325); MUDA O SERVIDOR (lista de equipamentos, estado das impressoras, criar/gerar código) e a TELA (Equipamentos) — pede `.zip` (não toca `backend/edge/` nem o sync).** É no servidor da loja que o dono cria a estação, gera o código e escolhe o "Ligada em" (com servidor local ativo, a nuvem mostra a estação só para leitura). Lista: estação "no ar" / "fora · há N min" / "nunca conectou"; impressora com o que respondeu (sem papel, tampa aberta…) e "esperando a estação".
- **Restauração por arquivo não trava mais quando o download cai (ERR-234) — sem migration; MUDA o `sync-daemon.mjs` — pede `.zip` E `.exe` (toca o sync).** Em 14/10/2026 a restauração das 21h00 travou o servidor da loja por 2 h: o download era ligado ao descompactador com `.pipe()`, que não repassa o erro, e o daemon ficava esperando para sempre (sem batida, sem sincronismo). Agora é `pipeline` (a falha derruba a carga, que volta, e o ciclo segue), e o daemon limpa ao iniciar a marca "restaurando" que sobrava de uma restauração interrompida (prendia o botão "Restaurar agora" em "já em andamento").
- **Estação de impressão, PR 3: o serviço da estação — migration 325 (NÃO é `@cloud-only`); MUDA O SERVIDOR (rotas da fila, aviso da espera longa) e o `backend/edge/` (novo `estacao-impressao.mjs`, `decifrar-env.mjs`, `proteger-env.ps1`, `impressao-fila.mjs`, `sync-daemon.mjs`) — pede `.zip` E `.exe`; o programa da estação vai no instalador do PR 4.** `edge/estacao-impressao.mjs`: pareia pelo código de 6 dígitos (`--parear <codigo> --servidor <ip>`; o segredo fica cifrado com o DPAPI daquele PC), espera a fila na API do servidor da loja (`https://IP:3002/api/v1`, certificado da loja), imprime as impressoras ligadas nela (rede com estado; USB pelo spooler), avisa "parou no meio" (`POST /impressao/:id/interrompido`) e bate a cada minuto (`POST /impressao/estacao/batida`: versão, nome do PC, impressoras do Windows, estado de cada impressora). Tabela `estacao_status` (325, não sincroniza: DESCARTÁVEL); a saúde do servidor leva `estacoes`. O aviso do banco que acorda a espera longa passa a subir também no servidor da loja (cupom novo em ~1 s, era até 5 s — ERR-238).
  ⚠️ **Ordem de deploy:** mig **325 na NUVEM antes do merge** (a batida grava em `estacao_status`). Na loja, o `.zip` aplica a 325 antes de subir o código.
- **Estação de impressão, PR 2: o servidor pergunta o estado à impressora de REDE e o cupom interrompido sai de novo inteiro — sem migration (usa a 324); MUDA o `backend/edge/` (`impressao-daemon.mjs`, `impressao-fila.mjs`, `sync-daemon.mjs`, novo `impressora-estado.mjs`) — pede `.zip` E `.exe`.** Antes de cada via o servidor pergunta à impressora de rede (DLE EOT) se está pronta: sem papel, tampa aberta ou erro = nada é enviado e o cupom espera (antes eles iam para a impressora sem papel e viravam "impresso" — ERR-237). Depois confere durante o tempo provável do cupom: parou no meio = o cupom volta à fila sem gastar tentativa, com "*** REIMPRESSÃO ***" e o motivo no topo, uma vez só (decisão do dono). A fila daquela impressora confere de novo a cada 5 s e retoma ao trocar a bobina. O estado vai para `impressora_status` e para a saúde (`impressorasComAviso`). Impressora que não responde estado imprime como sempre; USB fica para a estação (PR 3).
- **Estação de impressão, PR 1 (fase 1 da central de impressão): credencial, roteamento e revogação absorvente — migration 324 (NÃO é `@cloud-only`); MUDA O SERVIDOR (fila de impressão, salvar impressora) e o `backend/edge/` (`impressao-fila.mjs`, `sync-daemon.mjs`) — pede `.zip` E `.exe` (toca o sync).** Desenho aprovado pelo dono em 15/10/2026. Tipo novo de equipamento `estacao_impressao`, pareado pelo código de 6 dígitos; credencial própria (`X-Estacao-Id` + `X-Estacao-Segredo`) aceita SÓ nas 5 rotas da fila (`FilaImpressaoGuard`, lista fechada). Impressora ganha "Ligada em" (`equipamento.estacao_id`): a estação pega só as dela; o servidor da loja e o agente antigo deixam de pegar as de estação. Revogação de equipamento passa a ser absorvente nos dois sentidos (ERR-235): a cópia "ativa" da loja não desfaz a revogação da nuvem, e a revogação desce mesmo com a cópia local mais nova; só um pareamento novo depois dela reativa. Ainda sem o programa da estação (PR 3/4) nem a tela (PR 5): nada muda na operação da loja até lá.
  ⚠️ **Ordem de deploy:** mig **324 na NUVEM antes do merge** (a fila e a lista de impressoras leem `estacao_id`; sem a coluna, a fila de impressão da nuvem responde 500). Na loja, o `.zip` aplica a 324 antes de subir o código.
- **Ficha técnica: margem de perda — migration 318 (NÃO é `@cloud-only`); MUDA O SERVIDOR (custo das fichas, catálogo) e a TELA (ficha técnica) — pede `.zip` (não toca `backend/edge/` nem o sync).** Pedido do dono em 14/10. Campo opcional "Margem de perda (%)" na ficha: o custo inteiro (com a embalagem da venda) sobe essa %, no balcão e no delivery. A baixa de estoque não muda. Fichas de hoje: sem margem, mesma conta.
  ⚠️ **Ordem de deploy:** mig **318 na NUVEM antes do merge** (a lista e o cadastro das fichas leem a coluna nova; sem ela, `/fichas` responde 500). Na nuvem ela também refaz os 3 gatilhos da 316 na `ficha_tecnica` (só a lista do que não avisa o Farol, com `create or replace`). No servidor da loja ela vem no próprio `.zip`.
  ⚠️ **Servidor da loja na 1.30.3:** a margem salva na nuvem desce para a loja, mas o servidor antigo não a conhece e mostra o custo sem ela até o próximo `.zip` (a venda e o estoque não mudam).
- **Ficha técnica: conversões do rendimento e sub-receita em qualquer unidade — migration 319 (NÃO é `@cloud-only`) e 320 (`@cloud-only`, correção de dados); MUDA O SERVIDOR (fichas, leitura do Farol) e a TELA (ficha técnica, cadastro do produto) — pede `.zip` (não toca `backend/edge/` nem o sync).** Pedido do dono em 14/10. A ficha ganha "Conversões do rendimento" (1 saco = 1,5 kg) e a linha de sub-receita passa a ser gravada na unidade em que a sub-receita rende (antes "35 grama" de algo que rende em kg contava 35 kg — ERR-229).
  ⚠️ **Ordem de deploy:** migs **319 e 320 na NUVEM antes do merge** (a lista e o cadastro das fichas leem a coluna nova; sem ela, `/fichas` responde 500). A 320 só roda na nuvem: as linhas corrigidas descem para a loja pelo sincronismo.
  ⚠️ **Servidor da loja na 1.30.3:** a venda e a produção já baixam certo (leem a quantidade gravada, que vem da nuvem convertida); só a tela antiga da loja mostra a linha nova com a quantidade gravada ao lado da unidade escolhida até o `.zip`.
- **Ficha técnica: a linha acompanha o nome do produto e da sub-receita — migration 321 (NÃO é `@cloud-only`, índices) e 322 (`@cloud-only`: gatilhos e correção de dados); MUDA O SERVIDOR (salvar a ficha) — pede `.zip` (não toca `backend/edge/` nem o sync).** Pedido do dono em 14/10 (ERR-231). Salvar a ficha grava o nome atual do produto ou da sub-receita; na nuvem, renomear leva o nome às linhas.
  ⚠️ **Ordem de deploy:** migs **321 e 322 na NUVEM antes do merge** (o código não depende delas, mas a correção e o gatilho têm de estar lá quando o servidor novo entrar). A 322 só roda na nuvem: as linhas descem para a loja pelo sincronismo.
  ⚠️ **Servidor da loja na 1.30.3:** o produto renomeado NA LOJA sobe para a nuvem, o gatilho de lá atualiza as linhas e elas descem; nada a fazer antes do `.zip`.
- **Credencial do GoGeM restrita às rotas dele (fase 0) — sem migration; muda o SERVIDOR, mas a regra só vale NA NUVEM.** Na loja não muda nada (lá a credencial do GoGeM não existe); entra no `.zip` só por tabela.
- **GoGeM com token próprio da API de integração (fase 1) — migration 323 (`@cloud-only`, troca as restrições de escopo: vai pelo SQL Editor). Muda o SERVIDOR (o guard das cinco rotas do totem) e a TELA (Aplicativos conectados, console).** Na loja: o guard novo só aceita o caminho antigo (o totem fala com o servidor pelo token de totem, como sempre); entra no `.zip` por tabela.
  ⚠️ **Ordem de deploy:** a 323 na NUVEM antes do merge (sem ela, emitir token do GoGeM dá erro de restrição; o resto segue).

## Release anterior: `1.30.3` — gerada em 13/10/2026 da `origin/main` `707f37d1`, **`.zip` GERADO, conferido, assinado e PUBLICADO** (`regem-edge-1.30.3.zip`, 31.629.413 bytes, SHA-256 `6361d5124ea10eeb02be7d0834e4facd928a6115c4b3e2567e3e703d7d709bde`); no console em 13/10/2026 21h37 (0% + loja piloto) e instalado na loja (o servidor informa 1.30.3); `.exe` não compilado (substituído pelo da 1.30.4)

- **Corte:** `build-release.ps1 -Versao 1.30.3` → PREFLIGHT OK (único aviso: o `.iss` carimbado e não commitado, como sempre); `publicar.ps1 -Versao 1.30.3` (conteúdo do `.zip` conferido) e `-SoAssinar` com a URL definitiva do arquivo no bucket `edge-updates` — assinaturas v1 e v2 (validade até 12/04/2027) conferidas com `edge/update-pub.pem`. Os valores para o console estão em `DADOS PARA PUBLICAR.txt`, ao lado do `.zip` entregue ao dono.
- **Provado na loja simulada** (`C:\regem-e2e`: instalação marcada como 1.30.2, com os scripts `atualizar.ps1`/`reverter.ps1`/`saude-local.mjs`/`sync-daemon.mjs` da 1.30.2 de verdade, `3e81449` — são eles que rodam na loja, e os de atualização não mudaram desde então; o código que estava instalado lá era um pacote de teste de setembro, e o banco estava sem as migrations de setembro para cá): assinatura v2 e SHA-256 conferidos, versão nova montada ao lado, backup cifrado do banco, troca do conjunto, migrations sem erro (as `@cloud-only` puladas; nenhuma tabela só da nuvem criada), serviços de pé e `/ping` respondendo `1.30.3` em 2 min 30 s; a API subiu sem erro no log.
- **Para a loja:** servidor na 1.30.x recebe pelo `.zip` (Configurações → Servidor local → "Verificar atualização" → "Instalar agora"). Publicar no console começando pela loja piloto (0% + a loja marcada como piloto).
- **`.exe` 1.30.3: não compilado — substituído pelo `.exe` 1.30.4 (16/10).** Este corte tocou `backend/edge/` (`escpos.mjs` — etiqueta de validade; `sync-daemon.mjs`), então instalação NOVA pede `.exe` novo; o servidor que já está na 1.30.x recebe os mesmos scripts pelo `.zip`. O `.iss` está carimbado (`AppVer 1.30.3`, UTF-8 com BOM, diff de 2 linhas — ERR-113 continua pendente no `build-release.ps1`) na worktree `C:\regem-wt-1303`, com a junção do `bundle`.

Mudanças que entraram na 1.30.3:

- **De onde veio o pedido do cardápio — Liame (trilha C, C3a/PR4, migration 299 `@cloud-only`): sem efeito na loja — nada a empacotar por isto.** O cardápio online guarda, só enquanto a aba estiver aberta, o link de anúncio pelo qual o cliente chegou (UTM, `lk`, ids de campanha/anúncio e código do clique) e o manda com o pedido; o aviso de privacidade aprovado aparece acima do botão, com "Saiba mais" e "Não registrar". Só na loja com ferramenta conectada (token ativo com `pedidos.ler`) e nunca no pedido da mesa. A tabela `pedido_origem` e o gatilho dela só existem na NUVEM (o servidor da loja pula a migration; o `CardapioModule` não sobe lá); a API devolve o campo `origem` em `GET /integracao/pedidos`; um job da nuvem (04:40) apaga os códigos de clique aos 90 dias, sem versão nova. A política de privacidade do Regem (`/privacidade`) ganhou a origem do pedido, as integrações autorizadas pela empresa e o armazenamento no navegador. Não toca `edge/` nem `sync-config`/`sync-daemon`. O código vai junto no próximo `.zip`, inerte na loja.
  ⚠️ **Ordem de deploy:** mig **299 na NUVEM antes do merge**, depois da 295 e da 296 (a 299 recusa rodar sem elas). Sem a 299, o carimbador para (aviso a cada 10 min), `/pedidos` responde 500 e o pedido do cardápio entra normalmente, sem a origem (o motivo vai para o log).
- **Cupom da plataforma de pedidos da loja para o Liame (trilha C, sem migration): sem efeito na loja — nada a empacotar por isto.** A leitura de vendas da integração (`GET /integracao/pedidos`) passa a mandar no campo `cupom` também o código do cupom dos pedidos do Anota AI e do CardápioWeb (o do desconto de cupom que o canal mandou); marketplace fica de fora. Só o carimbador e a leitura da integração, que rodam só na nuvem. O código vai junto no próximo `.zip`, inerte na loja.
- **Opt-out com o nono dígito e com histórico; telefone do cardápio sem duplicar cliente (ERR-134 e 135, migration 300 `@cloud-only` — PR 1 da integração com o RegemCast): sem efeito na loja — nada a empacotar por isto.** Campanha, WhatsApp, cliente e cardápio rodam só na nuvem (`CLOUD_ONLY_IMPORTS`); a tabela `marketing_consentimento` e a função `regem_telefone_chave` só existem na NUVEM (o servidor da loja pula a migration). A entrada de pedidos (`DeliveryService`, que roda na loja e por onde o GoGeM chega) não mudou. O código vai junto no próximo `.zip`, inerte na loja.
  ⚠️ **Ordem de deploy:** mig **300 na NUVEM antes do merge** (depende da 226). Sem ela, SAIR/VOLTAR pelo WhatsApp e o botão de opt-out do painel dão erro no log (o SAIR não entra na lista) — as campanhas em si seguem.
- **Totem em "Retirada / Encomendas": o pedido PAGO pode sair da lista quando a cozinha marca pronto; cartão/PIX em aprovação não tem mais Aceitar/Receber no balcão (ERR-136, migration 301 — NÃO é `@cloud-only`) — pede `.zip`.** Opção nova na coluna Totem (só gestor, auditada): "Pago sai da lista: ao ficar pronto | só ao entregar" (padrão = como antes). Ligada, o pronto do KDS conclui o pedido do totem JÁ PAGO com o mesmo "Entregar" do balcão (baixa de estoque idempotente); a senha segue no KDS/quadro. O pedido em cartão/PIX ainda em aprovação aparece como "Pagando no totem", e o servidor recusa aceitar/receber (ia para a cozinha sem pagamento ou era cobrado em dobro no caixa). `DeliveryService` e a tela rodam na loja → **`.zip`** (sem `.exe`: não tocou `edge/` nem o sync). Até a loja receber o `.zip`, o servidor dela segue como antes; a coluna nova sincroniza (servidor sem ela lê o padrão — leitura por SQL cru, fora do Drizzle, como a 217).
  ⚠️ **Ordem de deploy:** mig **301 na NUVEM antes do merge** (`delivery_config`, sincroniza com a loja; no servidor da loja ela vem no próprio `.zip`).
- **API de integração para o RegemCast — clientes e vendas da empresa inteira (PR 2 da integração com o RegemCast, migration 302 `@cloud-only`): sem efeito na loja — nada a empacotar por isto.** Token de EMPRESA (só para o RegemCast; o do Liame continua por loja), rota nova `GET /api/v1/integracao/clientes` e campos a mais em `GET /api/v1/integracao/pedidos` só para o token do RegemCast (a resposta do Liame não muda), no mesmo módulo só da nuvem (`@CloudOnly()`, fora do `CLOUD_ONLY_IMPORTS` no servidor da loja); a carga de 3 anos roda no carimbador (só nuvem). A tabela `integracao_carga_janela` e os gatilhos novos em `cliente`/`cliente_endereco`/`marketing_consentimento` só existem na NUVEM (o servidor da loja pula a migration). Console de distribuição: "Para quem" (Liame = uma loja; RegemCast = empresa inteira). Não toca `edge/` nem `sync-config`/`sync-daemon`, nem a entrada de pedidos (`DeliveryService`, por onde o GoGeM chega). O código vai junto no próximo `.zip`, inerte na loja.
  ⚠️ **Ordem de deploy:** mig **302 na NUVEM antes do merge**, depois da 295, 296, 298 e 300 (a 302 recusa rodar sem 295/296/300). Sem a 302, a carga do RegemCast para (aviso a cada 10 min), o console não emite o token do RegemCast (o do Liame segue) e nenhum token chega a ter `clientes.ler` — vendas e cupons do Liame seguem iguais.
- **Promoções pelo WhatsApp no cardápio — caixinha já marcada no primeiro pedido e chave no Perfil (PR 3 da integração com o RegemCast, sem migration): sem efeito na loja — nada a empacotar por isto.** Cardápio online, perfil do cliente e campanhas rodam só na nuvem (`CardapioModule` e `ClienteModule` públicos são `@CloudOnly()`/fora do `CLOUD_ONLY_IMPORTS` no servidor da loja); o histórico usa a `marketing_consentimento` da migration 300 (só nuvem). Rota nova `POST /api/v1/publico/cardapio/:token/cliente/promocoes`; o `GET /publico/cardapio/:token` ganha `loja.promocoes` e o perfil do cliente ganha `promocoes`. Telas mudadas: checkout do cardápio (`cart-sheet`), Perfil (`cliente-panel`), lista de exclusão em Marketing e `/privacidade`. Não toca `edge/`, `sync-config`/`sync-daemon` nem a entrada de pedidos (`DeliveryService`, por onde o GoGeM chega). **Não pede `.zip` nem `.exe`:** o código vai junto no próximo corte, inerte na loja (as telas do cardápio online não são usadas no servidor da loja). A marca `cliente.opt_out_marketing` que o cardápio passa a ligar/desligar já sincroniza com a loja hoje (coluna antiga) — servidor de qualquer versão recebe igual.
  ⚠️ **Ordem de deploy:** nenhuma migration. Depende das 300 e 302, já na nuvem.

- **Autorização pela loja — página "Autorizar o Liame" e tela "Aplicativos conectados" (trilha C, C1b, migration 303 `@cloud-only`): sem efeito na loja — nada a empacotar por isto.** O presidente autoriza o Liame em `app.dmsregem.com/integracoes/autorizar` (lojas e o que libera) e o Liame troca o código pelos tokens entre servidores; em Configurações → Aplicativos conectados ele vê quem lê os dados das lojas e revoga. As rotas (`/integracao-autorizacao`, `/integracao/autorizacao/token`, `/aplicativos-conectados`) são `@CloudOnly` e o módulo não sobe no servidor da loja; a tabela `integracao_autorizacao` só existe na NUVEM. As telas vão no pacote do front: no servidor da loja o item do menu não aparece e as duas páginas só dizem que isso é feito pela internet. O login ganhou o aviso "Entre para autorizar o Liame" e a volta para a autorização (só quando há uma esperando).
  ⚠️ **Ordem de deploy:** mig **303 na NUVEM antes do merge** (depende da 295) e **`INTEGRACAO_LIAME_CLIENT_SECRET` no ambiente do `regem-api`** (mínimo 32 caracteres; o mesmo valor do `REGEM_CLIENT_SECRET` do Liame). Sem a variável, a página responde "ainda não disponível" e nada mais muda; sem a 303, autorizar dá erro (o motivo vai para o log) e o resto da integração segue igual.
- **Avisos assinados para o sistema conectado — Liame (trilha C, C3b/PR6, migration 304 `@cloud-only`): sem efeito na loja — nada a empacotar por isto.** Rotas novas `PUT`/`GET`/`DELETE /api/v1/integracao/webhook` no mesmo módulo só da nuvem (`@CloudOnly()`, fora do `CLOUD_ONLY_IMPORTS` no servidor da loja) e um job da nuvem (a cada 15 s, guardado também por `ehServidorLocal()`) que manda ao Liame um aviso assinado quando há venda, cupom, uso de cupom ou cliente anonimizado novo — o Liame passa a ler em cerca de um minuto, em vez de a cada 15. A tabela `integracao_webhook` só existe na NUVEM (o servidor da loja pula a migration). Não toca `edge/`, `sync-config`/`sync-daemon` nem a fila `aviso_integracao` do GoGeM. O código vai junto no próximo `.zip`, inerte na loja.
  ⚠️ **Ordem de deploy:** mig **304 na NUVEM antes do merge** (depende da 295 e da 296; a 304 recusa rodar sem elas). Precisa da `SEGREDOS_CHAVE` no `regem-api` (já existe: é a mesma do certificado fiscal). Sem a 304, o job espera 10 min e avisa no log, e o registro do aviso dá erro; a leitura com cursor segue igual. Variável OPCIONAL `INTEGRACAO_LIAME_WEBHOOK_URLS` (só para teste/dev; em produção vale o padrão `https://api.agencialiame.com/v1/inbox/regem/`).
- **Cardápio online: o motivo de o pedido não sair aparece na tela (ERR-140, sem migration): sem efeito na loja — nada a empacotar por isto.** Quando o servidor recusava o pedido (loja fechada, item esgotado, cupom vencido, CPF com dígito errado), o cliente tocava em "Fazer pedido" e nada aparecia: a mensagem era guardada e nunca desenhada. Agora ela aparece acima do botão final do checkout (e acima da barra do carrinho, no envio direto do QR de mesa); salvar endereço que falha mantém o formulário aberto e mostra o motivo. Só as telas do cardápio online (`/c/[token]` e `cart-sheet`), que não são usadas no servidor da loja. **Não pede `.zip` nem `.exe`:** o código acompanha o próximo corte, inerte na loja.
- **Cardápio online: quatro modelos novos (Galeria, Balcão, Oferta e Regem Fluxo) em PRÉVIA pelo link `?tema=` (sem migration): sem efeito na loja — nada a empacotar por isto.** Checkout em etapas (Sacola → Entrega → Pagamento, com o motivo de cada bloqueio na tela), conta do cliente sempre no topo, frete "a calcular" antes do endereço e previsão de horário na confirmação. Nesta entrega o layout de antes continua valendo para todas as lojas: os modelos só abrem com `?tema=galeria|balcao|oferta|fluxo` no link do cardápio. O cardápio online roda só na nuvem (`CardapioModule` é `@CloudOnly()`); o `GET /publico/cardapio/:token` ganha `proximaAbertura` e o funil aceita `etapa_entrega`/`etapa_dados`. As telas vão junto no próximo `.zip`, inertes na loja.
  ⚠️ **Ordem de deploy:** nenhuma migration (`menu_theme` é `text` sem `check`).
- **Cardápio online: os modelos novos passam a valer — Galeria, Balcão, Oferta e Regem Fluxo no lugar de Clássico, Fast-food e Grade (sem migration): sem efeito na loja — nada a empacotar por isto.** Toda loja que estava num layout antigo abre no **Regem Fluxo**; em Delivery → Configurações o campo virou "Modelo do cardápio", com os quatro modelos, a linha "Indicado para…" e o link "Ver prévia". A troca é na leitura (a coluna `menu_theme` não muda); cor principal, cor do cabeçalho, logo, banners e as chaves de "Editar tema" continuam valendo. O cardápio online roda só na nuvem; as telas vão junto no próximo `.zip`, inertes na loja.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a tela de Configurações de lá continua mostrando os três layouts antigos até o próximo `.zip`. Salvar outras configurações por lá não muda o modelo (o servidor antigo mantém o valor que não conhece); mas TROCAR o layout naquela tela grava um valor antigo, que sobe pelo sync e faz o cardápio voltar ao Regem Fluxo. Até o `.zip`, o modelo se escolhe pelo painel da nuvem.
- **Cardápio online: eventos sazonais (Natal, Black Friday, Halloween, Dia de jogo e mais 9) que o presidente liga quando quiser (sem migration): sem efeito na loja — nada a empacotar por isto.** Tela nova em Delivery → Configurações → **Eventos**: agenda dos próximos 12 meses, uma chave por evento, período (dias antes/depois), título, texto e produtos da coleção, Dia de jogo por horário cadastrado e "Ver prévia". **Nenhum evento liga sozinho** e todos nascem desligados: nada muda no cardápio de nenhuma loja até o presidente ligar. Ligado e dentro do período, o cardápio ganha enfeite no topo, faixa com contagem, coleção, acessório nas fotos e animações; o checkout fica limpo e o pedido enviado é o mesmo. O cardápio online roda só na nuvem (`CardapioPublicoController` é `@CloudOnly()`); a configuração fica em `cardapio_config.tema_config.eventos` (tabela que já sincroniza). Rotas novas `GET/PUT /api/v1/cardapio/eventos` (gravar: só presidente, auditado); `GET /publico/cardapio/:token` ganha o campo `evento` e aceita `?evento=` (prévia). As telas e as rotas vão junto no próximo `.zip` — aí o painel da loja também ganha a aba Eventos.
  ⚠️ **Servidor da loja ainda na 1.30.x:** ele não tem a aba Eventos (configure pelo painel da nuvem) e a tela "Editar tema" dele regrava o tema inteiro que carregou — se alguém salvar o tema na loja logo depois de o presidente mudar os eventos na nuvem (antes de o sincronismo trazer a mudança), os eventos voltam ao que eram. Na nuvem e no próximo `.zip` isso não acontece: a rota geral de configuração deixou de gravar a chave `eventos`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Fechar turno com pedido pendente: o delivery barra, o balcão avisa, e o gerente baixa as antigas de uma vez (sem migration) — MUDA O FECHAMENTO DE TURNO NA LOJA; entra no próximo `.zip`.** Ao clicar em "Fechar turno", antes da contagem, a tela lista os pedidos do turno que ainda não foram concluídos nem cancelados. **Delivery** (entregas): o turno **não fecha** com pendência — o operador recebe a lista e a orientação de concluir/cancelar ou chamar o gerente; **gerente e presidente** podem fechar escrevendo o motivo (mínimo de 10 letras), que fica na auditoria (`fechou_turno_com_pendencias`, com os pedidos). O servidor confere de novo na hora de fechar (409), então pedido que chegou durante a contagem também barra. **Balcão** (retiradas e encomendas): é só **aviso**, com "Resolver agora" (vai para Retirada / Encomendas) ou "Deixar pendentes e fechar" — nada é barrado no servidor. Encomenda agendada para depois não conta. **Baixar pendências antigas** (só gerente e presidente): fecha de uma vez os pedidos parados há mais de 24 h — o que já tinha sido aceito vira **concluído**, o que nunca foi aceito vira **cancelado**; pedido em rota fica de fora. É só o registro: **não baixa estoque, não lança no caixa, não avisa o canal nem o cliente**, e não muda o faturamento (pedido aceito já contava pelo dia em que entrou; o nunca aceito nunca contou). Auditado (`baixou_pendencias_antigas`, com a contagem por canal). Rotas novas `GET /financeiro/caixa/pendencias` e `POST /financeiro/caixa/pendencias/baixar-antigas`; `POST /financeiro/caixa/fechar` aceita `justificativaPendencias`. Backend (`financeiro.service`, `delivery/pendencias-turno.ts`) e telas (`caixa-panel`, `pendencias-turno`) — vai no `.zip`; **não** toca `edge/` nem `sync-config`/`sync-daemon` (sem `.exe` por isto).
  ⚠️ **Servidor da loja ainda na 1.30.x:** o turno é fechado no servidor da loja, então lá o fechamento continua como antes (sem a conferência) até o próximo `.zip`. Quem opera só pela nuvem já tem.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Aviso no PDV: pedido do totem em dinheiro sem pagar há mais de 8 minutos (sem migration) — entra no próximo `.zip`.** Com a loja em "produzir só após o pagamento", o pedido que o cliente fez no totem para pagar no balcão fica parado até o operador cobrar. Passou de 8 minutos, as telas do grupo **PDV · Balcão** (Balcão, Retirada / Encomendas, Mesas e comandas) mostram uma faixa vermelha no topo com a senha, o valor e o tempo de espera de cada pedido, um bip quando entra pedido novo no aviso, o atalho "Receber na Retirada" e "Dispensar". Na Retirada, o cartão do pedido ganha o relógio "há N min" (vermelho depois dos 8). **Só leitura:** nada muda no pedido — não cancela, não aceita, não mexe em caixa nem em produção; o cartão/PIX em aprovação no totem fica de fora (continua expirando sozinho em 5 min) e, com a loja em "produzir antes de cobrar", o aviso não existe. Pedido esquecido há mais de 12 h sai do aviso e vira pendência do fechamento do turno. Só vê quem pode cobrar o pedido (permissão `delivery`). Rota nova `GET /delivery/totem/aguardando-pagamento`; `GET /delivery/retirada` ganha o campo `totemAlertaMinutos`. Backend (`delivery/totem-a-pagar.query.ts`) e telas (`components/pdv/totem-a-pagar-aviso.tsx`, encaixe no `shell`, cartão da Retirada) — vai no `.zip`; **não** toca `edge/` nem `sync-config`/`sync-daemon` (sem `.exe` por isto).
  ⚠️ **Servidor da loja ainda na 1.30.x:** o pedido do totem nasce e é cobrado no servidor da loja — o aviso só chega ao PDV da loja com o próximo `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Equipamentos virou item do menu Configurações, com histórico de quem mexeu (sem migration) — entra no próximo `.zip`.** A tela Equipamentos & Apps (terminais de PDV e de ponto, KDS, impressoras, servidor local) deixa de ser um cartão dentro de Cadastros e passa a ser **Configurações → Equipamentos** (visível para quem tem a permissão `servidor`, a mesma da API). **Auditoria:** sete alterações que não deixavam registro passam a deixar — parear terminal pelo token, trocar a impressora do terminal, impressão por etapa do KDS, próximo KDS, uso da impressora (cupom/produção), cadastrar/editar e excluir impressora. No fim da tela, **"Histórico de alterações"** mostra quem fez o quê (os 100 registros mais recentes, com o nome do equipamento, sem id nem token); a tela de Auditoria ganhou os nomes legíveis dessas ações. Rota nova `GET /equipamento/historico` (presidente/gerente com `servidor`). Os textos de ajuda que diziam "Cadastros → Equipamentos" foram corrigidos — inclusive em `backend/edge/INSTALL-WINDOWS.md`, `INSTALL-WINDOWS.html` e `COMPILAR-INSTALADOR.md` (**só texto de documentação**: não muda script, instalador nem sincronismo, e **não pede `.exe` por si** — vai junto no próximo que for cortado). Backend e telas vão no `.zip`.
  ⚠️ **Servidor da loja ainda na 1.30.x:** o cadastro de impressora e KDS da loja com servidor local é feito NO servidor local — o menu novo e a auditoria dessas alterações só chegam lá com o próximo `.zip`. Até lá, no servidor da loja a tela continua no cartão de Cadastros.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **KDS com auditoria e histórico na tela (sem migration) — entra no próximo `.zip`.** Passam a ficar na auditoria, com quem fez: **finalizar todos os pedidos da tela** (um registro só, com o KDS, quantos pedidos e as senhas — a confirmação avisa que fica registrado), mudança de **etapas e cores**, do **período da senha**, dos **destinos de produção** de produto e de setor, e **criar, editar, excluir e disparar alerta** do KDS. O cancelamento de pedido em produção, que já registrava, ganhou a loja e a senha. No cabeçalho do KDS, o botão **🕘 Histórico** abre o painel com os 60 registros mais recentes da loja (o que foi feito, o resumo legível e quem fez). **O toque de avançar um pedido não é registrado na trilha de auditoria**, de propósito: são centenas por dia por loja numa trilha encadeada que hoje tem ~80 registros em 14 dias — o registro por pedido fica para uma etapa própria, com tabela própria (decisão pendente do dono). Rota nova `GET /producao/historico` (mesmo acesso da fila do KDS). Backend (`producao-pedido`, `kds`, `auditoria`) e telas (`app/kds`, `components/kds/historico-kds`) — vai no `.zip`; **não** toca `edge/` nem `sync-config`/`sync-daemon` (sem `.exe` por isto).
  ⚠️ **Servidor da loja ainda na 1.30.x:** o KDS da loja roda no servidor local — o botão de histórico e os registros novos só chegam lá com o próximo `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Painel do Delivery: fim do erro de carga do relógio (ERR-143, sem migration) — só tela; entra no próximo `.zip`.** Toda abertura de `/delivery` jogava três erros no console (React #425/#418/#423) e a tela era montada duas vezes: a página é pré-renderizada no build e o relógio do topo nascia com a hora do build. O relógio agora aparece depois de a tela montar (`--:--` no primeiro instante). Nada muda no painel. Medidas na mesma rodada, sem erro: `/pedidos`, `/integracoes`, `/terminal/ponto`, `/pdv/retirada`, `/kds`, `/equipamentos`, `/painel`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Linha do tempo do pedido e registro do que é enviado ao canal e ao cliente (migration 305, NÃO `@cloud-only`) — entra no próximo `.zip`.** Cada vez que o Regem manda um status ao canal (aceitou, pronto, saiu, concluiu, cancelou — iFood, 99Food, Anota AI, Cardápio Web, Open Delivery) ou um aviso ao cliente (robô de WhatsApp, aviso no cardápio, pedido da loja para a nuvem avisar), fica gravado: **enviado**, **falhou** (com o código e o que o canal respondeu) ou **não enviado** (com o motivo: sem credencial neste servidor, saída adiada de pedido agendado…). **O envio em si não mudou** — nada é reenviado nem barrado; antes a falha era silenciosa. No detalhe do pedido (Delivery e Retirada / Encomendas), "Linha do tempo e envios ao canal" mostra os marcos do pedido e cada envio; no painel do Delivery, uma faixa avisa quando algum envio falhou nas últimas 24 h, com a lista e o atalho para o pedido. Tabela nova `pedido_envio` (não guarda corpo, token nem telefone; **não sincroniza** — cada servidor guarda o que ele mesmo tentou; expurgo diário aos 90 dias, às 04:20). Rotas novas `GET /delivery/pedidos/:id/linha-do-tempo` e `GET /delivery/envios/falhas` (permissão `delivery`). Backend (`common/chamadas-externas.ts`, `common/fetch-externo.ts`, `delivery/pedido-envio*.ts`, `delivery.service`, retorno de `cancelarComBlindagem` no iFood e na 99) e telas (`components/delivery/linha-do-tempo-pedido`, `falhas-envio-aviso`, `pedido-detalhe`) — vai no `.zip`.
  ⚠️ **Toca `backend/edge/sync-daemon.mjs` (uma linha) → o próximo corte leva `.exe` também.** A tabela nova entrou na lista `DESCARTAVEL` da trava do apagamento: é o diário desta máquina, e apagá-lo numa reinstalação não perde dado de negócio. Sem essa classificação, a reinstalação pelo instalador travaria numa loja que já tivesse registros (é o que o teste `pendencias-wipe.spec.ts` guarda). Nada muda no sincronismo: a tabela não sobe nem desce.
  ⚠️ **Servidor da loja:** a migration 305 roda sozinha na atualização por `.zip` (cria a tabela na loja). O registro da loja fica na loja; o da nuvem, na nuvem.
  ⚠️ **Ordem de deploy:** mig **305 na NUVEM antes do merge** — ✅ aplicada em 02/10/2026 (8 de 8 conferências).
- **CORREÇÃO: o servidor da loja não avisava o canal — agora a nuvem envia por ele (sem migration) — MUDA O SERVIDOR DA LOJA; entra no próximo `.zip`.** Aceitar, marcar pronto, despachar, concluir ou cancelar um pedido de canal (iFood, 99Food, Anota AI, Cardápio Web, Open Delivery) **no servidor da loja** chamava o canal sem credencial e nada saía, em silêncio: a credencial dos canais fica só na nuvem (a tabela `integracao` não desce para a loja — e não deve: segredo de integração é da distribuição). Agora, quando o envio não sai por falta da credencial, a loja **pede à nuvem que envie** (`POST /delivery/status-da-loja`, com o token do servidor — o mesmo caminho do aviso ao cliente), a nuvem roda o mesmo envio que faria pelo painel dela e responde o resultado; **os dois lados registram** na linha do tempo. Um pedido por vez e na ordem (o canal recusa "pronto" antes do "aceito"); tentativas por ~8 min se a nuvem não responder ou ainda não conhecer o pedido (409); repetição não duplica (a nuvem confere o que já enviou nos últimos 10 min); pedido que o canal já cancelou não recebe "pronto". Sem internet o envio fica como **falhou** na linha do tempo e na faixa de falhas do painel — não há fila durável (reenviar depois de horas mandaria status velho ao canal). Loja que tenha a credencial local continua enviando direto; a nuvem não muda. Só servidor de loja pede envio: a credencial do GoGeM recebe 403, e o servidor de uma loja não mexe no pedido de outra. Backend (`delivery.service`, `delivery-loja.controller`, `pedido-envio.ts`) e um texto da linha do tempo — vai no `.zip`; **não** toca `edge/` nem `sync-config`/`sync-daemon`.
  ⚠️ **Servidor da loja ainda na 1.30.x:** até o próximo `.zip`, mudança de status feita no servidor da loja continua sem chegar ao canal (e sem registro). A parte da nuvem já está no ar e fica esperando.
  ⚠️ **Ordem de deploy:** nenhuma migration. A nuvem sobe primeiro (merge); a loja, com o `.zip`.
- **Tela do KDS redesenhada: cor só no status do tempo, visão por item e forma de uso toque × teclado (sem migration) — só tela; MUDA O KDS DA LOJA; entra no próximo `.zip`.** A tela ficou neutra (tinta e cinza): a única cor é a do tempo — verde, amarelo e vermelho — no cabeçalho do cartão e no botão de avançar; cantos retos, cartões colados, senha e minutos maiores, etapa em português ("A iniciar", "Em preparo", "Pronto"), observação com a etiqueta "OBS". **Novo na barra:** `Por pedido | Por item` (por item = um cartão por item com a soma e os pedidos que o levam, sem botão de avançar), contadores por etapa que filtram (o de atrasados fica vermelho) e o **Resumo de itens** ao lado. **Novo na ⚙️ Configuração:** **Forma de uso — Toque ou Teclado**. No Teclado o campo da senha é o dono do foco: número digitado em qualquer lugar cai nele, Enter com número avança o pedido, Enter sem número leva o foco para o campo e nunca aciona o botão que estava em foco; depois de qualquer clique o foco volta. No Toque nada puxa o foco. O aparelho escolhe sozinho no primeiro uso (tela de toque = Toque) e guarda a escolha. Também na Configuração: "Cor do status" (cabeçalho ou cartão inteiro); as três cores escolhidas à mão (senha, produto, observação) saíram. **Sem conexão** vira faixa vermelha larga depois de 4 s; senha que não está na fila diz o motivo. Rotas, tempo real, limites de cor do gerente, histórico, mapa dos entregadores e atalho não mudaram.
  ⚠️ **Servidor da loja ainda na 1.30.x:** o KDS da loja é servido pelo servidor local — a tela nova só aparece lá com o próximo `.zip`. Quem abre o KDS pela nuvem já vê.
  ⚠️ **Ao instalar na loja:** conferir em cada KDS a **Forma de uso** (⚙️). KDS com teclado numérico = Teclado; tablet/tela de toque = Toque. A adivinhação automática erra em tela de toque com teclado ligado.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **CORREÇÃO: etiqueta de validade que o leitor não lia nem achava (ERR-153 e ERR-154, sem migration) — MUDA O SERVIDOR DA LOJA e toca `backend/edge/` → próximo `.zip` + `.exe`.** (1) **Barras cortadas:** em etiquetadora ZPL com modelo de até 45 mm de largura, as barras Code128 do código de 12 dígitos (334 pontos) passavam da largura do modelo (40 mm = 320 pontos) e saíam sem o fim — nenhum leitor lia (etiqueta real de 27/08/2026, papel de 60 mm com modelo 40x40). Agora, quando não cabe com a margem branca, o código só de dígitos sai compactado (`>;`, 202 pontos) e centralizado; se nem assim couber, sai em QR. Modelo de 46 mm para cima, EPL, bobina, EAN-13 e QR: saída **idêntica** à de antes (208 de 220 combinações conferidas byte a byte; as 12 que mudam são as que saíam cortadas). (2) **Modelo "Barras (EAN-13)" nunca era encontrado:** a impressora acrescenta o 13º dígito, o leitor devolve 13 e a busca comparava com os 12 gravados. `POST /etiquetas-validade/buscar` e `/ler` agora aceitam os 13 dígitos com verificador certo, o código que começa com zero lido como UPC-A, e tiram espaço/quebra de linha do leitor.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a etiqueta só sai certa na loja com o próximo `.zip`. Até lá, quem usa etiquetadora deve pôr no modelo o tamanho REAL do papel (com 50 mm ou mais as barras já cabem) ou usar o modelo QR. A busca com 13 dígitos já vale na nuvem.
  ⚠️ **Não conferido em etiquetadora de verdade:** o ZPL novo foi desenhado num emulador de ZPL e lido por decodificador; falta imprimir e ler uma etiqueta na loja depois do `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Etiqueta de validade: modelo MODERNO (migration 306 — NÃO é `@cloud-only`) — MUDA O SERVIDOR DA LOJA e toca `backend/edge/` → próximo `.zip` + `.exe`.** Opção nova em Estoque → Etiquetas → Modelo: "Clássico" (o de sempre, padrão) ou "Moderno" — faixa preta com o produto, quem manipulou e quando, QR ao lado do texto (com o número embaixo) e a validade com o dia da semana em caixa preta ao lado da data grande; etiqueta alta ganha rodapé com a situação e a loja. Passam a ser impressos a hora da manipulação, o responsável (o campo existia e saía vazio — corrigido também no clássico), o dia da semana e, na etiqueta nascida de um lote, o lote e o fornecedor. Vale de 40 × 25 a 100 × 150 mm; maior que 60 × 40 é o mesmo desenho ampliado. **Resolve o ERR-156** (no clássico, Mini-QR em etiqueta de 40 mm de altura sai cortado embaixo): no moderno o QR fica ao lado do texto. Desenho em **ZPL**; em **bobina** sai a mesma informação empilhada; **EPL** e papel menor que 40 × 25 seguem no clássico.
  ⚠️ **Servidor da loja ainda na 1.30.x:** escolher "Moderno" na nuvem NÃO muda a etiqueta da loja até o `.zip`: os dados do moderno viajam dentro do cabeçalho do job (`@ETIQUETA:60x40;v=2;d=…`), que o servidor antigo ignora, e ele imprime o clássico pelas linhas de sempre — conferido com o código antigo (24 de 24 saídas idênticas). Nada quebra no meio do caminho.
  ⚠️ **Não conferido em etiquetadora de verdade:** desenhado num emulador de ZPL e lido por decodificador em 8 tamanhos. Antes do corte, imprimir o arquivo `.zpl` de exemplo direto na etiquetadora da loja (`backend\edge\raw-print.ps1`) e ler com o leitor.
  ⚠️ **Ordem de deploy:** mig **306 na NUVEM antes do merge** (`etiqueta_template.modelo`, entra no schema do Drizzle; sincroniza com a loja — no servidor da loja ela vem no próprio `.zip`, e a reconciliação do sync preenche a coluna depois da atualização).
- **Estoque › Produtos: cadastro novo (lista com filtros, gaveta, exclusão, unidade em lista fechada, vários setores, importar/exportar planilha) — migration 307, NÃO é `@cloud-only` — MUDA O SERVIDOR DA LOJA; entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** A aba "Insumos" passa a se chamar "Produtos": busca por nome, filtro de categoria e fornecedor, botões de movimentar, editar e excluir em cada produto; criar e editar abrem numa gaveta ao lado da lista; unidade de medida e conversões escolhidas numa lista fechada de 23 (o que estava em texto livre — "L", "pacotes" — é reconhecido e corrigido ao salvar); mais de um setor por produto; estoque mínimo e saldo com a equivalência ("5 fardo = 60 unidade"); nome repetido recusado; exclusão (só gerente e presidente) recusada com o motivo quando há saldo, ficha técnica ou cardápio ligado; ajuste de estoque pelo saldo contado; importação de planilha Excel/CSV (reconhece o relatório do Alô Chefia; não repete o que já existe) e exportação.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com a tela antiga ("Insumos") até o `.zip`. Enquanto isso: produto criado ou editado na NUVEM com mais de um setor chega à loja só com o setor principal (o servidor antigo ignora a coluna nova — o sync filtra pelas colunas que o banco local tem); produto EXCLUÍDO na nuvem some da loja pelo sync, como qualquer `deleted_at`; e a loja ainda aceita unidade em texto livre e nome repetido até atualizar.
  ⚠️ **Ordem de deploy:** mig **307 na NUVEM antes do merge** (`item_estoque.setores_extras`, entra no schema do Drizzle e a lista de produtos a lê em SQL — sem ela a tela de Estoque da nuvem responde 500).
- **Estoque: Recebimento, Validades, Desperdício e Vistorias no modelo novo (contagem, situações, filtros, gaveta) — sem migration — MUDA O SERVIDOR DA LOJA; entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Cada aba ganhou o título com a contagem da lista, as situações com a quantidade de cada uma (clicar filtra), busca e filtros; registrar abre numa gaveta e confirmar num diálogo. Recebimento, Desperdício e Vistorias passam a pedir ao servidor só o período escolhido (padrão: 30 dias). Motivo do desperdício virou lista fechada (Validade, Preparo, Queda, Transporte, Outro). A vistoria passa a guardar quem registrou. Em Validades, o lote vencido tem o atalho "Registrar perda". O valor da perda em R$ só aparece para quem tem "ver valores em R$".
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas até o `.zip`. Vistoria registrada na loja antes da atualização sobe sem autor e aparece como "não identificado".
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Estoque: Contagem e Compras no modelo novo (contagem, situações, filtros, gaveta) — sem migration — MUDA O SERVIDOR DA LOJA; entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** As duas abas ganharam o título com a contagem, as situações com quantidade (para hoje / em dia / nunca contada; aguardando / atrasadas / recebidas), busca e filtros. Na Contagem dá para **editar a lista** e ver o **histórico** das contagens; contar abre num diálogo com busca e progresso. Em Compras, a lista mostra o **valor estimado** (para quem vê valores em R$), há "Ver itens", e "Conferir e receber" abre num diálogo. A escolha de produtos das duas tem busca, categoria e "só abaixo do mínimo".
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas até o `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Estoque: Etiquetas e Fichas técnicas no modelo novo (contagem, situações, filtros, gaveta) — sem migration — MUDA O SERVIDOR DA LOJA; entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Fecha as 8 abas do Estoque. **Fichas técnicas** virou aba de verdade (mesma faixa de abas, em `/fichas`): a lista vem primeiro, com a contagem, as situações (dentro da meta / acima da meta / sem preço), busca, categoria e sub-receita; o editor inteiro — ingredientes, custos de delivery, CMV, preço sugerido, markup e margem — abre na gaveta; excluir pede confirmação. **Etiquetas** mostra uma lista só das etiquetas vivas (vencidas / vencem até amanhã / em uso / fechadas), com abrir, baixar e perda na linha, o leitor no topo e "Gerar etiqueta" na gaveta; em Validades, o lote com validade ganhou o atalho "Etiqueta". Servidor: `GET /etiquetas-validade?situacao=vivas` devolve só as fechadas e em uso, em ordem de validade.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas até o `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Ficha técnica excluída não baixa estoque; ingrediente removido não esgota o produto — sem migration — MUDA O SERVIDOR DA LOJA; entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** A venda e a produção deixam de consumir os insumos de uma ficha excluída (também quando ela é sub-receita de outra), e o cardápio deixa de marcar "Esgotado" por insumo de ficha excluída ou por ingrediente que já saiu da receita.
  ⚠️ **Servidor da loja ainda na 1.30.x:** até o `.zip`, a venda feita NA LOJA continua baixando os insumos da ficha excluída (a exclusão desce pelo sync, mas quem decide a baixa é o código do servidor da loja).
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Configurações no modelo novo — entrega 1: Unidades, Alertas do KDS, Aplicativos conectados e Planos — sem migration, SÓ TELA (o servidor não mudou) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** As quatro telas ganharam o título com a contagem, as situações com quantidade, busca e filtros; criar e editar abrem na gaveta e as perguntas saíram da janela do navegador para diálogos. Alerta do KDS liga e desliga na linha, e "Testar" pede confirmação. "Ordens de produção" saiu do menu Configurações (continua em Tarefas → Pedidos de produção).
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas até o `.zip`. Aplicativos conectados e Planos só existem na nuvem.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Configurações no modelo novo — entrega 2: Loja, Produção & KDS, Config. por ramo e Servidor local — sem migration, SÓ TELA (o servidor não mudou) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Loja e Produção & KDS passam ao modelo de ajustes: grupos contados, "buscar ajuste" e uma só barra de "N alterações ainda não salvas". As duas telas mandam só o campo que mudou (antes regravavam o registro inteiro, por cima do que outra tela tinha salvo). O assistente por ramo conta o que está marcado em cada passo e confirma num diálogo. **Servidor local**: resumo de saúde no topo, e instalar, reverter e restaurar confirmam em diálogos com o mesmo aviso de antes.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas até o `.zip`. Os diálogos de instalar, reverter e restaurar só aparecem no servidor da loja — conferir na primeira instalação com este pacote.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Configurações no modelo novo — entrega 3: Impressoras e cupons, Direcionamento do catálogo e Ordens de produção — sem migration; MUDA O SERVIDOR (impressoras, direcionamento e ordens de produção) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** As três telas passam ao modelo de lista, com edição na gaveta e confirmação em diálogo. **Impressoras**: ativar na linha, "Imprimir teste" e salvar só o que mudou — salvar por esta tela deixava de fora os acentos, o papel de 58 mm e os setores atendidos configurados em Equipamentos. **Perfis de cupom**: um perfil por vez, com setas para ordenar. **Direcionamento**: marcar vários produtos e direcionar de uma vez; o servidor grava tudo numa transação. **Ordens de produção**: a lista mostra tudo o que está aberto (as pendências antigas não somem mais) e as encerradas do período; "Impressão" passa a pedir a impressora e imprimir; "Repetir todo dia" passa a funcionar.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas e com o servidor antigo (salvar impressora regrava tudo; "Repetir todo dia" é recusado) até o `.zip`.
  ⚠️ **Passa a sair papel onde antes não saía:** ordem de produção criada com "Impressão" marcada imprime a via da ordem na impressora escolhida. A ordem que se repete passou a imprimir no item "Ordem de produção que se repete", abaixo (decisão do dono em 07/10).
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Configurações no modelo novo — entrega 4 (última): Equipamentos e Acessos & perfis — sem migration; MUDA O SERVIDOR (equipamentos, fila de impressão e perfis) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** **Equipamentos**: lista com situações e filtros; "Novo equipamento" e "Configurar" na gaveta — agora dá para trocar o nome de qualquer equipamento, o setor e o escopo do KDS e o PDV principal do salão; token, código de pareamento (com contagem) e revogar em diálogos; a fila de impressão passa a mostrar todas as impressões que falharam (antes sumiam depois de 40 impressões). **Acessos & perfis**: três partes (Perfis, Pessoas, Suporte); permissões na gaveta, com busca; bloquear pessoa pede confirmação.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas e sem a rota de "Configurar" até o `.zip`. Com servidor local ativo, impressora e KDS se configuram NELE (na nuvem ficam só leitura) — conferir "Configurar" no servidor da loja na primeira instalação com este pacote.
  ⚠️ **"Novo perfil" só aparece para nível sem perfil:** o banco guarda um perfil por nível (mig 069). Vários perfis por nível é decisão em aberto (pede migration).
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Delivery → Configurações manda só o que mudou + tom do botão vermelho — sem migration, SÓ TELA — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Os três salvar do painel (seções, modo da área, banners) deixam de regravar a configuração do cardápio inteira por cima do que outra tela salvou. O vermelho dos botões de excluir/revogar/bloquear ficou um pouco mais escuro (#D64545 → #D33636) para o texto branco passar do contraste mínimo.
  ⚠️ **Ordem de deploy:** nenhuma migration.

- **Ordem de produção que se repete: escolher imprimir ou não, e a impressora — sem migration; MUDA O SERVIDOR (ordens de produção e rotinas) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Decisão do dono em 07/10. Com "Repetir todo dia" ligado dá para marcar "Impressão" e escolher a impressora; a via de cada dia sai uma vez, com espaço para a assinatura. Rotina nova, de 10 em 10 minutos (e logo depois de gerar a ordem do dia): grava a via das ordens de recorrência de hoje que pedem impressão, ainda não iniciadas, com impressora ativa. No servidor da loja quem imprime é ele; na nuvem, só para loja sem servidor local cadastrado. A ordem do dia de uma recorrência passa a nascer com id que sai da definição + o dia (era aleatório: a rotina roda na nuvem e no servidor da loja, e cada lado criava a sua).
  ⚠️ **Loja com servidor local ainda na 1.30.x: a via da ordem que se repete NÃO sai até o `.zip`.** A ordem do dia aparece normalmente na tela; só o papel espera o pacote (nessa loja quem imprime é o servidor dela, e o servidor antigo não tem a rotina). A ordem avulsa imprime como antes.
  ⚠️ **Enquanto a loja estiver na 1.30.x**, a rotina antiga dela ainda cria a ordem do dia com id aleatório; se a nuvem e a loja criarem a mesma ordem antes de sincronizar, a segunda é recusada pelo índice único (`uq_ordem_prod_def_dia`). Defeito anterior a este item; some com o `.zip`. Em 07/10 não havia nenhuma recorrência de produção cadastrada na nuvem.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Custo da ficha técnica só para quem tem a permissão "Fichas técnicas" — sem migration; MUDA O SERVIDOR (fichas) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Decisão do dono em 07/10. `GET /fichas` e `GET /fichas/:id` continuam abertas a quem está logado (produtos e ordens de produção escolhem a ficha por elas), mas o custo, o CMV, o preço sugerido, o markup, a margem e o custo de cada ingrediente só vão para quem tem a permissão (o presidente sempre). Para os outros a ficha vem com `custoOculto: true` e esses campos vazios; a aba Estoque → Fichas técnicas esconde as colunas de custo e de CMV e diz por quê. "Ver valores em R$" não libera o custo da ficha.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja o custo continua indo para qualquer perfil logado até o `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **KDS × delivery: cancelamento pelo canal, pronto com dois cards, cancelar só o card, "Voltar" cancelado e perda no estoque (auditoria de 02/10, cinco defeitos) — sem migration; MUDA O SERVIDOR (delivery, produção e vendas) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** (1) Pedido cancelado **pelo canal** (iFood, 99Food, Anota AI, Cardápio Web) ou pelo cliente (encomenda): além do pedido, a venda é estornada, a comanda cancelada e o card sai do KDS com o alerta de cancelado — antes a cozinha seguia e a venda continuava valendo; cupom, cashback e pontos do pedido voltam. Card de venda cancelada que ficou para trás sai da fila ao ser tocado. (2) Pedido com item acrescentado depois do aceite (dois cards) só vira "pronto" e avisa o canal quando o ÚLTIMO card fica pronto. (3) Cancelar só o card (Pedidos · produção) de um pedido de delivery, retirada ou totem é recusado, com o caminho certo na mensagem. (4) Pedido **cancelado não volta** ("Voltar" segue valendo para o concluído). (5) Cancelar com **PERDA** baixa o insumo do estoque quando a cozinha já tinha começado (a embalagem, só se o pedido já tinha saído da cozinha), e a resposta diz o que aconteceu com o estoque.
  ⚠️ **Passa a mexer em dinheiro e estoque onde antes não mexia:** o cancelamento que vem do canal estorna a venda sozinho (lançamento de estorno, fora de sessão de caixa, como no cancelamento do painel) e a PERDA passa a baixar estoque. O estoque NÃO é mexido no cancelamento que vem do canal: comida já feita se lança em Estoque → Desperdício.
  ⚠️ **Servidor da loja ainda na 1.30.x:** o cancelamento do canal é tratado na nuvem e desce pelo sincronismo (pedido, comanda e card cancelados); a trava do card ("sai da fila ao ser tocado"), a regra dos dois cards, a recusa de cancelar só o card e a perda no estoque só valem na loja depois do `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Data de registro no dia da OPERAÇÃO em vistoria, contagem, desperdício, recebimento, ocorrência, ajuste de estoque, saldo inicial da planilha e pagamento de entregador — sem migration; MUDA O SERVIDOR — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Quem gravava sem informar a data deixava o banco decidir (`default current_date`). O banco da nuvem roda em UTC (conferido em 07/10): das 21h à meia-noite de Brasília o registro saía com a data do dia seguinte e ficava fora do filtro "até hoje" — a vistoria de fechamento, a contagem da noite, a perda do fim do turno. Esses caminhos passam a gravar `hojeISO()`, o mesmo "hoje" do caixa e das vendas (corrigido em setembro). Quem informa a data continua valendo a informada. Guarda: `common/data-de-registro.spec.ts` (varre todo insert nessas tabelas e roda os serviços com o banco num dia diferente do da operação).
  ⚠️ **Registros antigos não mudam.** Nos 90 dias até 07/10 a nuvem não tinha nenhuma vistoria, contagem, desperdício, recebimento nem ocorrência gravados — nada a corrigir neles.
  ⚠️ **Servidor da loja:** o defeito depende do fuso do banco; o da loja não foi conferido. Com o `.zip`, nuvem e loja passam a gravar pela mesma regra, qualquer que seja o fuso do banco.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Relatórios no modelo novo — entrega 1: Turnos, Cancelamentos de itens e Mapa de calor + listas e abas SEM barra de rolagem horizontal — sem migration, SÓ TELA (o servidor não mudou) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** As três telas passam ao modelo de lista: nome igual ao do menu, período com atalhos (e a tela escreve de quando a quando, de qual loja e a que horas atualizou), contagem, situações, busca, filtros, "Exportar CSV" e erro de leitura com "Tentar de novo". Turnos: fechamento numa gaveta (diferença por forma de pagamento e observação) e "Reconciliar" com explicação antes e resultado por forma. **Vale para o app inteiro:** a lista do modelo novo (Estoque, Configurações, Relatórios) vira cartões quando a tabela não cabe no espaço, e a faixa de abas quebra a linha — nenhuma barra de rolagem horizontal ao dar zoom.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com as telas antigas até o `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Relatórios no modelo novo — entrega 2: Relatórios de vendas (as 11 abas) — sem migration, SÓ TELA (o servidor não mudou) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** As 11 abas continuam, na mesma ordem; turnos e resgates mostram a quantidade na aba. Um período para a tela inteira (atalhos, datas e faixa de horário) — Fidelidades e Cashbacks deixam de ter um período próprio. Cada parte lê e falha sozinha: a que não veio diz que não veio, com "Tentar de novo" (antes havia um erro só no topo e o bloco dizia "sem vendas"). Tabelas longas mostram as 10 primeiras linhas e dizem quantas são (a curva ABC cortava em 30 sem avisar). Gráficos com o maior valor escrito e "Ver em tabela". Cupom do turno numa gaveta. Quem não tem "Ver valores em R$" vê as quantidades e um aviso; quem não acessa Fidelidade ou Cashback vê "sem acesso" (era "0 resgates"). "Exportar CSV" em todas as tabelas. A tela abre na aba de `?aba=` e escreve de qual loja são os números.
  ⚠️ **O recorte por loja não mudou:** os relatórios de venda continuam somando a empresa inteira e só a aba Estoque obedece a loja em uso — agora a tela escreve isso (ERR-187, decisão do dono em aberto).
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja continua com a tela antiga até o `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Colaborador excluído perde a sessão e não entra por PIN (segurança) — sem migration; MUDA O SERVIDOR (login e verificação de sessão) — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Excluir em Cadastros é exclusão lógica (`deleted_at`) e deixa o `status` em "ativo". A verificação de sessão revalidava só o status: quem era excluído e já estava logado seguia com acesso no mesmo aparelho até o token vencer (12 h), e ainda entrava pelo PIN do terminal. Agora a sessão do excluído é recusada em até 30 segundos (a mesma janela do bloqueio) e o PIN dele é recusado. O login por senha já recusava.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja o defeito continua até o `.zip` — até lá, para tirar o acesso de alguém na hora, **bloquear** a pessoa antes de excluir.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Relatórios da LOJA EM USO (com "Somar todas as lojas"), dia e hora no fuso de Brasília e classe da curva ABC — sem migration; MUDA O SERVIDOR (relatórios, cancelamentos de itens, mapa de calor, produção) e a tela — entra no próximo `.zip` (não toca `backend/edge/` nem o sync).** Decisões do dono em 08/10. (1) **Loja:** as 13 rotas de `/relatorios/*`, `GET /vendas/remocoes` e `GET /delivery/mapa-calor` passam a obedecer a loja em uso — antes somavam a empresa inteira, e o gerente de uma loja via as vendas das outras. O presidente, em empresa com mais de uma loja, tem a opção "Somar todas as lojas" nas telas de relatório; quem é de uma loja recebe sempre a dele (regra do servidor). Fidelidades e Cashbacks continuam da empresa (o programa não tem loja). (2) **Dia e hora:** o período e os agrupamentos por dia, hora, semana e mês usam o relógio de Brasília — na nuvem (banco em UTC) a venda depois das 21h caía no dia seguinte e o gráfico "por hora" saía 3 horas adiantado. (3) **Curva ABC:** o produto que cruza os 80% (ou os 95%) fica na classe de cima — o campeão que sozinho passava de 80% caía na classe C.
  ⚠️ **Os números mudam:** quem tem mais de uma loja passa a ver, por padrão, só a loja em uso; e vendas feitas entre 21h e meia-noite mudam de dia nos relatórios da nuvem (passam para o dia em que aconteceram). Venda antiga gravada SEM loja (de antes de a empresa ter a segunda) só aparece no total.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja os relatórios continuam como antes até o `.zip`.
  ⚠️ **Ordem de deploy:** nenhuma migration.
- **Conversão de unidade na ficha técnica e custo por unidade convertida — migration 308 (NÃO é `@cloud-only`); MUDA O SERVIDOR (fichas, cadastro do produto do estoque) e a tela — pede `.zip` (não toca `backend/edge/` nem o sync).** Decisão do dono em 08/10 ("1 kg = 72 unidades (fatias); um produto com duas fatias de bacon"; "custo unitário = o do cadastro dividido por 12"). Na linha da ficha, produto com conversão cadastrada oferece a unidade: a do estoque (kg, fardo) ou a convertida (unidade). A linha é **gravada na unidade do estoque** (2 fatias = 0,02778 kg, a R$ 36 o kg) e devolvida como foi informada (2 unidade, a R$ 0,50) — então venda, produção e custo da ficha NÃO mudaram de conta. O cadastro do produto mostra o custo por unidade convertida; mudar a conversão refaz as linhas de ficha que a usam.
  ⚠️ **Ordem de deploy:** mig **308 na NUVEM antes do merge** (tira o limite de 3 casas de `ficha_ingrediente.quantidade` e de 4 de `custo_unitario`). Sem ela nada quebra, mas 2 fatias viram 0,028 kg (0,8% a mais por venda).
  ⚠️ **Servidor da loja ainda na 1.30.x:** a ficha desce da nuvem já na unidade do estoque, então a loja baixa a quantidade certa de grandeza — mas com **3 casas** (0,028 kg) até receber a migration 308 no `.zip`. Linha que desceu antes do `.zip` fica arredondada na loja até a ficha ser salva de novo: o ideal é **atualizar a loja antes de montar as fichas com unidade convertida**.
- **Adicional ligado a ficha técnica: baixa de estoque, custo e repetição — sem migration; MUDA O SERVIDOR (vendas, cardápio, cozinha, catálogo) e a tela — pede `.zip` (não toca `backend/edge/` nem o sync).** Decisão do dono em 08/10 ("no adicional o bacon é linkado à ficha técnica bacon para calcular baixas no estoque e CMV e controle"; "tem +1 fatia e repete +1 fatia"; "a ficha é o custo"). (1) A opção do catálogo do tipo "Preparado na loja (ficha técnica)" passa a baixar UMA porção da ficha a cada vez que é vendida — com código PDV e "Controlar estoque desta opção" ligados, a mesma regra do adicional ligado a insumo. Antes o vínculo era guardado e a venda o ignorava. (2) Adicional repetido conta: N preços e N baixas, só onde a etapa permite repetir; balcão e mesa engoliam a repetição (o cliente da mesa pelo QR escolhia 3 e a comanda cobrava 1). (3) Pedido do NOSSO cardápio passa a gravar as escolhas na venda: antes a conclusão baixava o produto sem o adicional e sem o "sem cebola". (4) Tela de opções: o custo do adicional com ficha é o de uma porção dela, e a tela diz o que falta para baixar estoque.
  ⚠️ **Servidor da loja ainda na 1.30.x:** lá a venda segue como era (adicional com ficha não baixa; repetição conta uma vez; pedido do cardápio sem as escolhas) até o `.zip`. Venda feita pela NUVEM já baixa certo.
- **Ligação direta ao produto do estoque com a unidade escolhida — migration 309 (NÃO é `@cloud-only`); MUDA O SERVIDOR (catálogo, vendas, cadastro do produto do estoque) e a tela — pede `.zip` (não toca `backend/edge/` nem o sync).** Decisão do dono em 08/10 ("na hora de ligar é só perguntar se vai calcular valor unitário ou do fardo"). (1) Produto de REVENDA do catálogo ligado a um item com conversão pergunta em que unidade a venda baixa (fardo ou unidade): baixa e custo passam a seguir a escolha (lata de um fardo de 12 a R$ 36 → baixa 1/12 de fardo e custa R$ 3,00; antes baixava 1 fardo). (2) ADICIONAL do tipo insumo faz a mesma pergunta (1 unidade de um bacon em kg → 1/72 kg; antes 1 kg). (3) Componente de combo que é revenda passa a baixar o estoque (não baixava). (4) Adicional de canal externo só baixa o insumo com "Controlar estoque" ligado e casa com a opção viva do catálogo. (5) Trocar o produto de ficha para revenda (ou tirar a ligação) agora chega ao servidor — antes a ficha antiga continuava ligada e era ela que baixava. Mudar a conversão no cadastro do estoque refaz o fator das ligações.
  ⚠️ **Ordem de deploy:** mig **309 na NUVEM antes do merge** (`produto.item_unidade`, `produto.item_fator`, `opcao.item_unidade`). Sem ela a API quebra ao ler produto e opção.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a venda feita NA LOJA segue baixando 1 unidade do estoque por venda de revenda até o `.zip` (o fator é coluna nova, que o código antigo não lê). O adicional por unidade já desce certo (a quantidade vai na coluna que existia). O ideal é **atualizar a loja antes de ligar produto de revenda por unidade convertida**.
- **Repetir o adicional no balcão e na mesa (− n +) — sem migration; MUDA A TELA (balcão, mesas, garçom, pedido manual do delivery) e o SERVIDOR (o produto devolve a regra de cada etapa) — pede `.zip` (não toca `backend/edge/` nem o sync).** Na etapa "com repetição" do complemento, o seletor do produto troca a caixinha por − n + (até o máximo da etapa), como já era no cardápio do cliente; as demais etapas continuam de marcar. Carrinho, comanda e cozinha escrevem "+ 2x Bacon". A conta da repetição no servidor entrou no item do adicional ligado a ficha (acima). Sem ordem de deploy.
- **Adicionais e variação nos caminhos que faltavam (totem, pedido manual do delivery, mesa pelo QR) e custo da opção por permissão — sem migration; MUDA O SERVIDOR (vendas, delivery, cardápio, catálogo) e a tela — pede `.zip` (não toca `backend/edge/` nem o sync).** O dono mandou medir e corrigir em 09/10 ("sim prossiga"). (1) **Totem:** o totem manda a opção com código PDV como uma linha depois do produto; o Regem procurava esse código entre os PRODUTOS e recusava a venda inteira ("Código(s) PDV não encontrado(s)") — no cartão, depois de o cliente pagar. A linha passa a valer como adicional do produto anterior (preço, venda, estoque), na venda paga, no pedido retido e no dinheiro cobrado no balcão. **Não precisa de versão nova do aplicativo do totem.** (2) **Pedido manual do delivery e "alterar pedido":** a variação e os adicionais escolhidos no seletor passam a ir para o servidor (antes o pedido nascia com o preço-base e o nome do produto). (3) **Nosso cardápio:** a variação escolhida chega à venda (a baixa usa o fator dela). (4) **Mesa pelo QR:** o pedido é conferido como o de entrega (opção do produto, etapa obrigatória, máximo). (5) **Variação:** tem de ser do produto, no balcão, na mesa e no cardápio. (6) **Custo da opção:** só para quem tem "ver valores em R$" — ver e alterar.
  ⚠️ **Servidor da loja ainda na 1.30.x:** o totem ligado ao servidor da loja segue recusando venda com adicional até o `.zip`. O totem ligado à nuvem já funciona.
- **Balcão no modelo novo e módulo "Mesas e comandas" — sem migration; MUDA A TELA (balcão, menu) e o SERVIDOR (módulos, rotas de mesa, venda do balcão) — pede `.zip` (não toca `backend/edge/` nem o sync).** Tela de venda do balcão refeita (escolha do dono em 09/10: protótipo A): busca por nome/código, editar item lançado, observação em qualquer item, botão de tirar, mesa pelo cabeçalho do pedido, pedido em espera, dividir conta por pessoas/valor/item, atalhos F2/F8/F9 e a lista de itens com a altura do cartão. Módulo novo `mesas` em Diretoria › Módulos (nasce ligado): desligado, some o menu "Mesas e comandas", o servidor recusa listar/abrir mesa e comanda e a venda do balcão com mesa. Corrige o menu, que nunca escondia item de módulo desligado.
  ⚠️ **Servidor da loja ainda na 1.30.x:** a loja segue com a tela antiga do balcão até o `.zip`. O liga/desliga do módulo desce para a loja pela sincronização (`modulo_ativacao`), mas o servidor antigo não o conhece: lá "Mesas e comandas" segue valendo mesmo desligado, até o `.zip`.
- **Unidade de medida sempre por lista — sem migration; MUDA A TELA (ficha técnica, ordem de produção, produto do catálogo) e o SERVIDOR (fichas, ordens, catálogo, rota da lista de unidades) — pede `.zip` (não toca `backend/edge/` nem o sync).** Pedido do dono em 09/10. Os quatro campos de unidade que eram texto livre viram lista (a mesma do produto do estoque); o que estava gravado de outro jeito abre convertido ("un" → unidade) e o servidor recusa texto inventado nesses campos.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja os campos seguem de digitar até o `.zip`. O que a loja gravar em texto livre sobe pela sincronização como está; na nuvem, apelido conhecido abre já como a unidade da lista e o resto aparece marcado como "antiga" para a pessoa escolher outra ao salvar.
- **"Viagem" de ponta a ponta — migration 310 (NÃO é `@cloud-only`); MUDA O SERVIDOR (vendas, produção, via impressa) e a TELA (balcão, cozinha) — pede `.zip` (não toca `backend/edge/` nem o sync).** Botão "Viagem" no balcão; a marca do balcão e do totem passa a chegar à cozinha: etiqueta "VIAGEM" no cartão e a linha `*** VIAGEM ***` no alto da via de produção (ERR-214: o totem já gravava a marca e ninguém lia).
  ⚠️ **Ordem de deploy:** mig **310 na NUVEM antes do merge** (`producao_pedido.consumo`). Sem ela a API quebra ao ler e ao criar pedido de produção (cozinha e vendas).
  ⚠️ **Servidor da loja ainda na 1.30.x:** a venda feita NA LOJA segue sem a marca até o `.zip` (o código antigo não a grava nem a imprime). Venda feita na nuvem para loja com servidor local: a marca desce com o pedido, mas a via impressa na loja só a mostra depois do `.zip`.
- **Produto do estoque com nome comercial e marcas — migration 311 (NÃO é `@cloud-only`); MUDA O SERVIDOR (estoque, compras, planilha) e a TELA (Estoque › Produtos, Compras, Recebimento) — pede `.zip` (não toca `backend/edge/` nem o sync: as três colunas são de tabelas que já sincronizam).** O produto ganha "Nome comercial" (o nome da compra; o nome do produto continua o da ficha técnica) e "Marcas". Na lista de compras o produto aparece pelo nome comercial e, com duas ou mais marcas, a marca é obrigatória; a marca vai até a conferência. Estoque e custo continuam um só por produto. Planilha de produtos: colunas "Nome comercial" e "Marcas" na exportação e na importação. Corrige a rolagem para o lado dos diálogos "Ver itens" e "Conferir e receber" em tela estreita (ERR-215).
  ⚠️ **Ordem de deploy:** mig **311 na NUVEM antes do merge** (`item_estoque.nome_comercial`, `item_estoque.marcas`, `compra_item.marca`). Sem ela a API quebra ao listar produtos e ao abrir lista de compras.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja o cadastro segue sem os dois campos e a lista de compras não pede marca até o `.zip` (o código antigo não os conhece). O que for cadastrado na nuvem chega à loja depois do `.zip`: ao criar as colunas, a sincronização busca de novo o que a loja ainda não tinha (reconciliação pós-atualização). Lista de compras feita NA LOJA até lá sai sem marca.
- **Compras: marcador de recebimento, falta, 2ª opção de marca e "lista do que faltou" — migration 312 (NÃO é `@cloud-only`); MUDA O SERVIDOR (compras) e a TELA (Estoque › Compras) — pede `.zip` (não toca `backend/edge/` nem o sync: colunas novas em tabelas que já sincronizam).** Na conferência cada item tem um marcador de recebido (sem marcar = não veio, sem pedir validade); veio uma parte, a falta fica à vista no item, na lista ("N itens com falta", situação "Com falta") e a tela oferece "Gerar lista com o que faltou" (lista nova só com a falta, mesmo fornecedor e marcas; uma por lista). Ao gerar a lista, o produto com duas ou mais marcas aceita uma 2ª opção de marca; a conferência registra a marca que veio.
  ⚠️ **Ordem de deploy:** mig **312 na NUVEM antes do merge** (`compra_item.marca_alternativa`, `compra_item.marca_recebida`, `compra_lista.origem_lista_id`, `contagem_item.por_marca`). Sem ela a API quebra ao listar e abrir listas de compras.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja a conferência segue a antiga (sem marcador, validade exigida em todas as linhas) e não há 2ª opção nem lista do que faltou até o `.zip`. Lista recebida NA LOJA sobe com a falta registrada (a quantidade recebida já existia) e a nuvem a mostra como "com falta".
- **Contagem de estoque por marca — sem migration nova (usa a coluna criada na 312); MUDA O SERVIDOR (contagem) e a TELA (Estoque › Contagem) — pede `.zip` (não toca `backend/edge/` nem o sync).** Ao contar, o produto com duas ou mais marcas pede a quantidade de cada marca; a soma é o contado do produto e ajusta o estoque, que continua um só; o histórico da lista mostra o detalhe por marca. Os diálogos "Contar" e "Histórico" deixam de rolar para o lado em tela estreita.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja a contagem segue com um campo por produto até o `.zip`. Contagem feita na nuvem com o detalhe por marca chega à loja depois do `.zip` (reconciliação da coluna nova).
- **A aba "Compras" vira "Pedidos": prévia ao lado, enviar ao fornecedor e conferente — migration 313 (NÃO é `@cloud-only`); MUDA O SERVIDOR (compras) e a TELA (Estoque › Pedidos) — pede `.zip` (não toca `backend/edge/` nem o sync: colunas novas em tabelas que já sincronizam).** A aba e os textos passam a falar em "pedido"; o novo pedido mostra ao lado o que já foi escolhido; "Enviar ao fornecedor" abre o WhatsApp ou o e-mail de quem está usando com o pedido em texto (sem valores) e a pessoa marca como enviado; o responsável pelo recebimento chama-se conferente.
  ⚠️ **Ordem de deploy:** mig **313 na NUVEM antes do merge** (`compra_lista.enviado_em`, `enviado_canal`, `nota_ref`; `compra_item.custo_pedido`). Sem ela a API quebra ao listar e abrir pedidos.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja a aba segue "Compras", sem prévia e sem envio, até o `.zip`. Pedido marcado como enviado na nuvem chega à loja com essa marca depois do `.zip` (reconciliação da coluna nova).
- **Os pedidos na aba Recebimento e os valores da nota na conferência — sem migration nova (usa as colunas criadas na 313); MUDA O SERVIDOR (compras) e a TELA (Estoque › Recebimento, conferência, Pedidos) — pede `.zip` (não toca `backend/edge/` nem o sync).** A aba Recebimento lista pedidos e notas avulsas juntos e o pedido se confere dali; na conferência cada item tem o valor unitário (vem o do pedido, acerta-se pela nota), o total conferido e o número da nota; o custo médio e a conta a pagar saem do valor conferido.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja o Recebimento segue só com as notas avulsas e a conferência sem valores até o `.zip` (o custo fica o do pedido). Pedido conferido na nuvem com valor da nota chega à loja completo depois do `.zip` (reconciliação das colunas novas).
- **Produto feito na loja (ligado à ficha técnica) e gaveta do cadastro mais larga — migration 314 (NÃO é `@cloud-only`); MUDA O SERVIDOR (estoque, fichas) e a TELA (Estoque › Produtos, Fichas técnicas, Pedidos de produção) — pede `.zip` (não toca `backend/edge/` nem o sync: coluna nova em tabela que já sincroniza).** O cadastro do produto abre numa gaveta de 760 px (era 560), com os campos em duas colunas, e ganha "Feito na loja — ficha técnica": a ficha que produz aquele produto. Ligado, o custo dele dentro das outras fichas passa a ser o custo da ficha dele ÷ rendimento, sempre atual; a lista de produtos mostra a ligação e o custo pela ficha; o pedido de produção já vem com o insumo de saída certo. A ficha tem de render na unidade principal do produto e não pode haver ciclo. **A baixa do estoque na venda não mudou** (sai o saldo do produto pronto; a produção repõe).
  ⚠️ **Ordem de deploy:** mig **314 na NUVEM antes do merge** (`item_estoque.ficha_id`). Sem ela a API quebra ao listar produtos.
  ⚠️ **Servidor da loja ainda na 1.30.x:** na loja o cadastro segue sem o campo e o custo das fichas segue o custo médio até o `.zip`. Ligação feita na nuvem chega à loja depois do `.zip` (reconciliação da coluna nova).
- **API de integração para o Farol — catálogo e fichas, sem preço nem custo (fase 1 da integração com o Farol, migration 315 `@cloud-only`): sem efeito na loja — nada a empacotar por isto.** Aplicativo novo `farol` na API de integração (token por loja; escopos `catalogo.ler`, `fichas.ler` e `producao.ler`) e duas rotas no mesmo módulo só da nuvem: `GET /api/v1/integracao/catalogo` e `GET /api/v1/integracao/fichas` — retrato inteiro com versão. O carimbador das vendas deixa de ser ligado por token que só tem leitura na hora (o do Farol); para o Liame e o RegemCast nada muda. Contrato em `docs/integracao-farol.md`.
  ⚠️ **Ordem de deploy:** mig **315 na NUVEM antes do merge** (depende da 295 e da 303; a 315 recusa rodar sem elas). Sem ela, autorizar ou emitir token para o Farol dá erro (o banco recusa os escopos novos); o Liame e o RegemCast seguem. A página "Autorizar o Farol" só abre depois de a distribuição pôr **`INTEGRACAO_FAROL_CLIENT_SECRET`** no ambiente do `regem-api` (mínimo 32 caracteres; o mesmo valor no `farol-api`) — sem a variável ela responde "ainda não disponível".
- **API de integração para o Farol — a fila de produção, só leitura (fase 2; sem migration): sem efeito na loja — nada a empacotar por isto.** Rota nova no módulo só da nuvem: `GET /api/v1/integracao/producao` (escopo `producao.ler`, que a mig 315 já aceita) — os pedidos em produção e os concluídos ou cancelados das últimas 2 horas, com o produto, a variação, as escolhas e a observação de cada item; sem o cliente, a mesa, a senha e sem valores. Contrato v2 em `docs/integracao-farol.md`. Nenhuma tabela, coluna ou rotina muda.
- **Farol — o endereço de volta da autorização passa a ser o do console dele (sem migration): sem efeito na loja — nada a empacotar por isto.** O padrão do aplicativo `farol` muda de `https://api.monitorfarol.com.br/v1/regem/retorno` para `https://app.monitorfarol.com.br/api/regem/retorno`. Só o módulo da nuvem; nenhuma autorização do Farol tinha sido feita com o endereço antigo. Se o `regem-api` tiver a variável `INTEGRACAO_FAROL_REDIRECT_URIS` preenchida, ela continua valendo por cima do padrão.
- **Farol — o cardápio e as fichas avisam quando mudam (migration 316 `@cloud-only`): sem efeito na loja — nada a empacotar por isto.** O aplicativo `farol` passa a poder registrar o aviso (`PUT /api/v1/integracao/webhook`, endereço padrão `https://api.monitorfarol.com.br/v1/regem/avisos/`), e o job dos avisos manda `catalogo.alterado` e `fichas.alterado` para a loja certa, no máximo um por minuto, quando muda algo que as duas leituras devolvem. A detecção é por gatilho nas 12 tabelas do cardápio e das fichas, que só anota para empresa com token de `catalogo.ler` ou `fichas.ler`; preço, custo, pausa por estoque e custo médio não avisam. Só o módulo da nuvem: não toca `backend/edge/` nem as listas do sincronismo (as duas tabelas novas não existem no banco da loja). O que é cadastrado NA LOJA avisa quando sobe pelo sincronismo.
  ⚠️ **Ordem de deploy:** mig **316 na NUVEM antes do merge, fora do pico** (depende da 295, da 304 e da 315; cria 36 gatilhos e pede uma trava rápida em cada uma das 12 tabelas — com `lock_timeout`, ela desiste em vez de segurar venda). Sem ela o passo novo do job se cala (um aviso no log a cada 10 min) e os avisos de venda e de cupom do Liame seguem iguais. `INTEGRACAO_FAROL_WEBHOOK_URLS` é opcional (teste e desenvolvimento). O registro do aviso depende da `SEGREDOS_CHAVE` da nuvem (sem ela responde 503).
- **Quilo e grama, litro e ml convertidos pelo sistema — sem migration; MUDA O SERVIDOR (fichas, cadastro do produto do estoque, catálogo, leitura da integração) e a tela — pede `.zip` (não toca `backend/edge/` nem o sync).** Pedido do dono em 12/10. Não se cadastra mais que 1 kg tem 1000 gramas: produto em kg aceita a quantidade da ficha em grama (em litro, em ml), e a conversão do cadastro que só chegava à unidade principal passando por kg↔grama passa a valer ("1 caixa = 6 kg" + "1 porção = 30 grama" → a porção aparece na ficha e vale 0,005 caixa). O cadastro avisa na linha a conversão que não se liga à unidade principal e o servidor recusa a que contradiz a medida. A linha da ficha continua gravada na unidade do estoque — venda, produção e custo não mudaram de conta.
  ⚠️ **Servidor da loja ainda na 1.30.x:** vale o mesmo aviso da conversão de unidade (migs 308 e 309), que vai no MESMO `.zip`: a ficha feita na nuvem com grama num produto em kg desce já em kg (a baixa na loja sai certa de grandeza, com 3 casas até a 308). Nenhuma ordem de deploy: sem migration.
- **Ficha técnica: embalagem do balcão e a chave "mesma embalagem no balcão e no delivery" — migration 317 (NÃO é `@cloud-only`); MUDA O SERVIDOR (fichas, vendas, produção, cardápio, leitura da integração) e a tela — pede `.zip` (não toca `backend/edge/` nem o sync).** Pedido do dono em 12/10. A ficha ganha o bloco "Embalagem do balcão" (coluna nova `ficha_ingrediente.somente_balcao`): a venda de balcão, mesa e totem passa a somar e a baixar a embalagem do balcão; o pedido externo continua com a do delivery. Chave da empresa, no alto da aba Fichas técnicas (`entitlement`, já sincroniza): ligada, o cadastro do delivery vale para as duas vendas. Fichas de hoje: mesma conta.
  ⚠️ **Ordem de deploy:** mig **317 na NUVEM antes do merge** (o cardápio e a leitura da integração citam a coluna nova em SQL; sem ela, `/fichas`, a venda e o cardápio respondem 500). No servidor da loja ela vem no próprio `.zip`.
  ⚠️ **Servidor da loja ainda na 1.30.x:** ele não conhece a coluna — a embalagem de balcão cadastrada na nuvem desce como ingrediente comum e seria baixada também no pedido externo concluído na loja; e a chave "mesma embalagem" não tem efeito lá. O certo é **atualizar a loja antes de cadastrar embalagem de balcão ou ligar a chave**.

## Release anterior: `1.30.2` — gerada em 30/09/2026 da `origin/main` `3e81449`, **.exe COMPILADO** e publicado (`instaladores/RegemEdgeSetup.exe`, 92.720.473 bytes, SHA-256 `91fdd1fd8b6b442c820222512f3d2ac0ae3f2e9ddad9e4ad84a03e7091ae90ad`, download público conferido); sem `.zip`

- **Sem `.zip`:** nenhuma loja na 1.30.x além da piloto, que vai pelo `.exe`.
- **Para a loja piloto:** instalar na máquina NOVA (a primeira carga da 1.30.1 entrou em laço — ERR-132).

Mudanças que entraram na 1.30.2:
- **Primeira carga do servidor da loja não entra mais em laço (ERR-132 e 133, sem migration) — pede `.exe` NOVO (urgente: a máquina nova da loja piloto está sem os dados):** (a) **sync:** a carga grande é gravada em partes (a cada 1.000 tentativas desfeitas, `SYNC_TETO_DESFEITAS`) — antes, a primeira carga do zero esgotava as travas do Postgres ("53200 out of shared memory"), era desfeita inteira e se repetia a cada ciclo; falta de recurso do banco derruba o ciclo em vez de pular a linha (nada se perde); o cursor anda na mesma transação das linhas; a batida leva desde quando o sync falha (`saude.syncFalhandoDesde`). (b) **instalador:** o Postgres da loja nasce com `max_locks_per_transaction = 256` (também na reinstalação que preserva o banco, com o Postgres reiniciado); banco novo — ou preservado sem a loja instalada — pede a restauração por arquivo sozinho; antes de dizer "concluído", confere se a loja e os usuários chegaram (até 5 min) e, se não, o assistente mostra o motivo ("Instalado - dados da loja a caminho") e a Telemetria recebe `install_aviso` com o nome da loja; o `-Restaurar` volta a funcionar (ERR-133: o script do node na pasta TEMP não achava o `pg` e lia o argumento errado). (c) **nuvem:** o resgate de pedido online não conta como vivo o servidor que bate mas não sincroniza há mais de 10 min (o servidor em laço segurava os pedidos). Tocou `edge/` e o sync → **`.exe`**; o `.zip` da 1.30.2 só é preciso se alguma loja estiver na 1.30.x sem reinstalar (hoje, só a piloto, que vai pelo `.exe`).
  ⚠️ **Ordem de deploy:** sem migration. O resgate da nuvem sobe no merge e vale para servidor de qualquer versão (sem o campo novo na batida, conta como antes). A loja piloto precisa do `.exe` 1.30.2 na máquina nova.
- **Pedido de canal cancelado pelo canal deixa de contar como balcão (A18, sem migration):** na regra única (`common/faturamento.ts`), a comanda ligada a QUALQUER pedido externo não é mais venda de balcão — antes, o cancelamento que vem do iFood/99Food/Anota Aí/Cardápio Web (e a encomenda cancelada pelo cliente depois de aceita) deixava a comanda `fechada` e ela entrava no balcão. Muda o Painel (balcão, faturamento, ticket médio), o detalhe de balcão e a coluna balcão × delivery do ranking de produtos, para trás, nos dias com esse cancelamento. `DashboardModule` e `RelatoriosModule` rodam na loja → **`.zip`** (sem `.exe`: não tocou `edge/` nem o sync). Até a loja receber o `.zip`, o Painel do servidor da loja mostra o número antigo e o da nuvem o novo nesses dias. A Visão C&O é só da nuvem (vale no deploy). O estorno de caixa/estoque desse caminho não mudou.
- **LGPD — "Excluir conta" do cardápio limpa os pedidos (A10, sem migration): sem efeito na loja.** O "esquecer" roda só na nuvem (`ClienteModule` e cardápio online são só da nuvem); a tela do cardápio vai junto no próximo `.zip` sem uso na loja. A limpeza chega ao servidor da loja pelo sincronismo de sempre (o pedido limpo desce com carimbo novo; a exclusão do cadastro pelo `sync_exclusao`) — nada a empacotar por isto.
- **Token de integração por loja — Liame (trilha C, C1a, migration 295 `@cloud-only`): sem efeito na loja.** Módulo `IntegracaoApiModule` e as rotas `/api/v1/integracao/*` são só da nuvem (fora do `CLOUD_ONLY_IMPORTS` no servidor da loja, `@CloudOnly()`), a tabela `integracao_token_loja` nunca existe na loja (o edge pula a migration; na nuvem nasce com RLS ligada e sem política, fora da API REST anônima) e não toca `edge/` nem o sync. O `CfThrottlerGuard` (que roda na loja) ganhou a isenção do limite por IP para token de integração já validado — na loja nenhum token é validado, então nada muda lá. O código vai junto no próximo `.zip`, inerte. Nada a empacotar por isto.
  ⚠️ **Ordem de deploy:** mig 295 na NUVEM **antes do merge** (o console lista a tabela; sem ela, a seção "Tokens de integração" dá erro — o resto do console segue).
- **Leitura de vendas da API de integração — Liame (trilha C, C1c/PR2, migrations 296 e 297 `@cloud-only`): sem efeito na loja.** Rotas novas `GET /api/v1/integracao/pedidos` e `GET /api/v1/integracao/clientes/anonimizados` no mesmo módulo só da nuvem (`@CloudOnly()`, fora do `CLOUD_ONLY_IMPORTS` no servidor da loja) e um job da nuvem (o carimbador, a cada 5 s, guardado também por `ehServidorLocal()`). As tabelas `integracao_versao`/`integracao_mudanca`/`integracao_carga`, os gatilhos em `pedido_externo`/`comanda`/`comanda_item`/`cliente` e o índice `pedido_externo(comanda_id)` só existem na NUVEM (o servidor da loja pula as duas migrations). Não toca `edge/` nem `sync-config`/`sync-daemon`. O código vai junto no próximo `.zip`, inerte. Nada a empacotar por isto.
  ⚠️ **Ordem de deploy:** migs **296 e 297 na NUVEM antes do merge**, depois da 295 (a 296 recusa rodar sem ela). Sem a 296, o carimbador para e avisa a cada 10 min (vendas, sync e Painel não dependem dele) e `/pedidos` responde 500. **A 297 também é obrigatória:** sem o índice, a regra `comandaEhDeCanal` varre `pedido_externo` inteira para CADA comanda — medido com 500 mil pedidos: 82 s para um lote de 300 comandas (o carimbador cai no limite de 20 s e nunca publica venda de balcão), contra 2,2 ms com o índice. De quebra, o "balcão do dia" do Painel caiu de 259 ms para 5,4 ms na mesma medição.
- **Cupons da API de integração — Liame (trilha C, C1c/PR3, migration 298 `@cloud-only`): sem efeito na loja — nada a empacotar por isto.** Rotas novas `GET /api/v1/integracao/cupons`, `GET /api/v1/integracao/cupons/usos`, `POST /api/v1/integracao/cupons` e `POST /api/v1/integracao/cupons/{id}/desativar` no mesmo módulo só da nuvem (`@CloudOnly()`, fora do `CLOUD_ONLY_IMPORTS` no servidor da loja). As tabelas `integracao_cupom`/`integracao_idempotencia`/`integracao_carga_cupom` e os gatilhos em `cupom`/`cupom_uso` só existem na NUVEM (o servidor da loja pula a migration). Não toca `edge/` nem `sync-config`/`sync-daemon`. **O cupom criado pelo Liame é um cupom comum e DESCE para os servidores das lojas pelo sync de sempre** — sem coluna nova (servidor da loja de qualquer versão recebe igual); a desativação desce pelo carimbo `updated_at`. **Correção junto (ERR-127, só nuvem):** o checkout do cardápio caía com 500 — e o PEDIDO não entrava — quando o cliente usava cupom com limite de usos ou com condição (1 por cliente, só cliente novo, dias sem compra), desde 10/07; volta a aplicar a regra (3 linhas em `cardapio.service.ts`; o `CardapioModule` não sobe na loja). O código vai junto no próximo `.zip`, inerte na loja.
  ⚠️ **Ordem de deploy:** mig **298 na NUVEM antes do merge**, depois da 295, 296 e 297 (a 298 recusa rodar sem elas). Sem a 298, só os cupons param: o carimbador avisa a cada 10 min (as vendas seguem), `GET /cupons` e `/cupons/usos` voltam vazios e as escritas respondem 500.

## Release anterior: `1.30.1` — gerada em 30/09/2026 da `origin/main` `c941892`, **.exe COMPILADO** e publicado (`instaladores/RegemEdgeSetup.exe`, 92.681.366 bytes, SHA-256 `be392cab551ed9a5c2e53335fa2b4284510f87eb2020cb981c6b8f49a6be7108`); sem `.zip`

- **Sem `.zip`:** nenhuma loja rodava a 1.30.0 — as lojas entram pelo `.exe`.
- **Incidente na loja piloto (30/09):** na máquina nova, o `.exe` refez o banco do zero e a primeira carga do sync entrou em laço (ERR-132) — o servidor local ficou sem os dados da loja. Correção no acumulado da 1.30.2.

Mudanças que entraram na 1.30.1:
- **Instalador — código de segurança da trava, loja e login resolvidos no assistente ANTES de copiar (sem migration, ERR-122 a 124) — pede `.exe` NOVO:** (a) a tela da conta consulta a nuvem; empresa com mais de uma loja escolhe a loja numa tela (antes era pergunta na janela preta, no fim); loja com servidor em OUTRO computador ganha a tela "Código de segurança" (envia o código, "Reenviar código", app autenticador) e o código é conferido ali — o servidor só muda de computador no fim da instalação, sem pedir o código de novo (vale 2 h); (b) o envio dos dados antigos antes da reinstalação: credencial recusada (401) para na 1ª requisição, em segundos — antes eram 14 min linha a linha, marcando como enviado o que não subiu —, e relógio fora não vira mais "tudo enviado"; (c) o instalador passa a LER o código de saída desse envio (vinha vazio no PowerShell 5.1 desde o #532, 17/09): **a reinstalação limpa volta a apagar o banco quando tudo foi conferido na nuvem** (com a cópia cifrada antes), como manda a regra do `.exe`; (d) toda recusa da nuvem aparece com a frase dela, e o aviso final não diz mais "Nada foi instalado".
  ⚠️ **Ordem de deploy:** sem migration. A nuvem (rotas `/provisionamento/verificar` e `/reautorizar/verificar`) sobe no merge; o `.exe` novo também funciona com a nuvem antiga (cai no fluxo de antes) e o `.exe` antigo segue funcionando com a nuvem nova. O `.zip` leva o `sync-daemon` (no servidor em operação nada muda: o pull já parava no 401).
- **O entregador na 99 (migration 294):** (a) **logística da 99** — o webhook `deliveryStatus` (antes só "ack") vira a situação do entregador da 99: quem é, telefone, "a caminho da loja / chegou na loja / saiu com o pedido…" e a previsão de chegada; aparece no painel do delivery (tabela, prévia e detalhe, com o código de coleta) e no card do KDS ("entregador da 99 chegou" também no quadro de senhas); ao sair com o pedido (140) o pedido anda para "em rota". (b) **entrega da loja pela 99** — o verificador da nuvem (a cada 30 s) avisa a 99 do "saiu para entrega" (`selfdelivery/dispatch`: nome, telefone do entregador SÓ com o "compartilhar contato" ligado, senão o telefone de contato da loja, e a previsão) — vale também para o despacho feito no servidor da loja; a posição do app do entregador vai para a 99 a cada 30 s (`updateCourierTrack`). Tabela `pedido_logistica` escrita só pela nuvem e que só DESCE (separada de `pedido_externo` para a última-escrita da linha não apagar o "chegou"). `sync-daemon.mjs`: `pedido_logistica` em VOLTA_DA_NUVEM. Toca delivery/produção (rodam na loja) e o front → **`.zip`** (+ `.exe`: tocou `edge/`, junto com o IBPT).
  ⚠️ **Ordem de deploy:** mig 294 na NUVEM **antes do merge** (tabela nova lida pelo painel; sem ela o painel segue — erro só no log — mas o webhook pede reenvio à 99).
- **NFC-e — valor aproximado dos tributos (Lei 12.741) pela tabela do IBPT (migration 291):** a nota passa a sair com `vTotTrib` por item e no total e com a frase no `infCpl`, impressa no cupom ("Trib aprox R$ X Federal e R$ Y Estadual (Lei 12.741/12). Fonte: IBPT/empresometro.com.br <chave>"); os valores ficam gravados na nota (`nota_fiscal.tributos_aprox`) e a reimpressão usa os gravados. Informativo: não muda total, imposto, relatório nem caixa; sem tabela vigente (ou antes da mig 291 no servidor da loja) a nota sai sem os valores e a venda segue. A tabela é da DISTRIBUIÇÃO (sem empresa, fora do sync): a Regem envia o ZIP baixado no site do IBPT na aba Atualizações do console; o servidor da loja baixa a da UF dele da nuvem (`GET /fiscal/ibpt/:uf`, token de sync) a cada 6 h e logo depois de subir. Verificador diário na nuvem avisa na telemetria a UF com loja sem tabela ou vencendo em até 7 dias sem a próxima. Toca a emissão e o módulo novo `IbptModule`, que rodam na loja → **`.zip`** (sem `.exe`: não tocou `edge/`).
  ⚠️ **Ordem de deploy:** mig 291 na NUVEM **antes do merge** (coluna nova em `nota_fiscal`: sem ela, toda consulta de nota dá 42703). No servidor da loja, a mig vem no próprio `.zip`. **Depois do deploy:** enviar a primeira tabela no console (a vigente do IBPT) — até lá as notas saem sem os valores, como hoje.
- **Confirmação da entrega com o código do iFood/99 confere o estado do Regem ANTES do canal** (sem migration): pedido já entregue/concluído responde "já feito" sem voltar ao canal (reenvio da fila offline do app); fora de rota é recusado antes de o canal concluir do lado dele. `delivery.service` roda na loja (painel) → **`.zip`**.
- **Mapa dos entregadores no KDS (migration 293):** chave da loja em Delivery → Configurações ("Mostrar o mapa dos entregadores no KDS", desligada por padrão, presidente/gerente, auditada) + escolha por tela no ⚙ do KDS ("Pedidos | Mapa dos entregadores", guardada no aparelho e no atalho). O servidor da loja pede as posições à nuvem (`GET /delivery/entregadores-ao-vivo/loja`, token de sync — só os entregadores DAQUELA loja), com cache de 10 s para várias telas não multiplicarem as chamadas; sem internet, o mapa mostra "sem conexão" centrado na loja. O mesmo repasse conserta o **Mapa ao vivo no servidor da loja** (antes vazio e com o aviso falso de "loja sem coordenadas"); na nuvem o mapa passa a filtrar por loja. Toca o módulo do delivery (roda na loja) e o front → **`.zip`**.
  ⚠️ **Ordem de deploy:** mig 293 na NUVEM **antes do merge** (coluna nova em `delivery_config`: sem ela, toda leitura da configuração do delivery dá 42703).
- **Token do IBPT do lojista — OPCIONAL (migration 292):** nova seção "Tributos aproximados no cupom" na Configuração fiscal (presidente). Sem token nada muda (vale a tabela da Regem). Com token, a nuvem testa na hora com o CNPJ do emitente (recusado = não guarda), guarda cifrado (`fiscal_credencial.ibpt_token_*`, tela vê só os 4 últimos) e, todo dia às 06:17, consulta a API do IBPT pelos NCMs dos produtos da empresa → tabela PRÓPRIA (`ibpt_versao.tenant_id`). A emissão usa a própria quando cobre TODOS os NCMs da nota, senão a da Regem inteira (nunca mistura). O servidor da loja baixa a própria em `GET /fiscal/ibpt/:uf/propria` (token de sync; 404 = apaga a cópia local). `sync-daemon.mjs`: `ibpt_versao` entrou em DESCARTAVEL (ganhou `tenant_id`; volta da nuvem pelo canal do IBPT) — **tocou `edge/` → a release que levar isto leva `.exe` também.**
  ⚠️ **Ordem de deploy:** mig 292 na NUVEM **antes do merge**; entre aplicar e o deploy terminar, **não enviar tabela do IBPT no console** (o código antigo usa a unicidade que a 292 troca — 42P10). A emissão não é afetada.

## Release anterior: `1.30.0` — gerada em 26/09/2026 da `origin/main` `67fcab6`, **.exe COMPILADO** e enviado ao Storage; instalação na loja piloto PENDENTE

- **Loja na 1.29.x sobe SÓ pelo `.exe`**: o `atualizar.ps1` dela aborta com qualquer `.zip` (ERR-110), e a nuvem não oferece pacote abaixo da 1.30.0. Na mesma máquina, o `.exe` mantém certificado, sessão e webhook (ERR-111) — a loja não reconfigura nada. **Não há `.zip` da 1.30.0**: os pacotes voltam na 1.30.1, para as lojas já na 1.30.0.

Mudanças **do edge** que entraram na 1.30.0:
- 🔴 **Reinstalação na mesma máquina mantém certificado e configuração + loja na 1.29.x só pelo instalador + mDNS que derrubava a API (sem migration, ERR-110 a 112):** tocou `edge/gen-cert.mjs`, `edge/instalar-tudo.ps1` e a API (`edge.service`, `release-selecao`) → **`.exe` e `.zip`**; a trava da nuvem sobe no autodeploy.
  - **Loja na 1.29.x NÃO se atualiza por `.zip` (ERR-110):** quem aplica o pacote é o `atualizar.ps1` já instalado, e o da 1.29.0 para a API antes do app, que depende dela. O Windows recusa, e o script aborta em "Parando serviços" sem trocar nada; a tela fica em 45% e cada clique deixa uma pasta `backup-*` (código, banco e app) e ~166 MB na pasta temporária. Reproduzido na loja simulada com o gerenciador de serviços fiel ao Windows (o falso antigo não tinha a dependência, e por isso a anotação do #543 abaixo dizia o contrário). A nuvem deixa de oferecer pacote a servidor abaixo da **1.30.0** (`VERSAO_MINIMA_PACOTE`). **Essas lojas sobem pelo `.exe`.**
  - **O `.exe` na mesma máquina mantém o que os aparelhos já conhecem (ERR-111):** o **certificado HTTPS** (antes toda instalação gerava CA nova, e caixas, totem e KDS tinham de voltar a confiar; o totem, ser pareado de novo), a **chave de sessão** (ninguém precisa entrar de novo) e o **`OTP_WEBHOOK_URL`** (era lido depois de o `-Limpar` apagar o `.env.local` e se perdia). Certificado novo só quando o atual não serve (vence em menos de 60 dias, o IP dele não é mais da máquina, arquivos trocados ou ilegíveis), com o motivo no log e o anterior guardado em `edge\certs\anterior-*`. Máquina nova segue reconfigurando os aparelhos, como antes.
  - **mDNS não derruba mais a API (ERR-112):** a falha de envio do anúncio (EHOSTUNREACH quando a rede oscila ou o Wi-Fi reconecta) virava exceção não tratada, e o NSSM reiniciava a API, deixando os caixas sem servidor. Reproduzido na loja simulada: a API caiu 6 minutos depois de subir. Agora vira aviso no log.
- **Totem GoGeM — o aviso de estorno da loja passa pela nuvem (migration 290, ERR-108):** o servidor da loja **não fala mais com o GoGeM** — o token da integração não mora na loja, e o `SYNC_TOKEN` dele o GoGeM recusava com 401 (o estorno do cartão/PIX de venda cancelada na loja nunca era pedido). Agora o aviso gravado com o cancelamento é repassado para a nuvem do Regem (`POST {CLOUD_API}/gogem/avisos/pedido-cancelado`, com o `SYNC_TOKEN`), que envia ao GoGeM com o token que o GoGeM marcou; sem internet, ele espera na fila da loja como antes (e segue travando a reinstalação até sair). Usa o `CLOUD_API` e o `SYNC_TOKEN` que o servidor já tem — nada a configurar. A migration 290 (duas colunas em `equipamento`) vem no próprio `.zip`; na nuvem, aplicar ANTES do merge. Toca a integração GoGeM e o delivery ("tem totem" passa a olhar o aparelho totem da loja) → **`.zip`**.
- **NFC-e — a fila da contingência não para inteira por causa de uma nota (sem migration, ERR-105):** o ciclo que transmite as notas de contingência parava no **primeiro erro**. Na nuvem a fila tem notas de todas as lojas, e o erro de UMA (certificado que não abre, certificado vencido, a conexão dela) parava a de todas — para sempre, porque a nota travada era sempre a primeira. Agora o silêncio tira do ciclo só a loja que o recebeu (a SEFAZ de uma UF só é dada como fora do ar com duas lojas mudas), o problema da loja fica anotado na nota dela, e o erro de uma nota não segura as outras; a fila anda **por vez** (a mais antiga de cada loja primeiro). O botão "transmitir agora" passa a rodar só a fila da **própria empresa** (rodava a da nuvem inteira e contava as notas de todas), e um ciclo não começa por cima do outro. **No servidor da loja** (uma loja só) o efeito é pequeno: uma nota com defeito deixa de parar as outras. Toca o módulo fiscal → **`.zip`**.
- **Totem GoGeM — cancelar no Regem devolve o dinheiro (mig 289):** o cancelamento de venda do totem (cupom, ou pedido `canal='totem'` no hub de Retirada) grava, junto com o cancelamento, um aviso ao GoGeM para estornar o cartão/PIX, e o envia na hora; sem resposta, o servidor da loja reenvia sozinho com recuo até o GoGeM confirmar. O operador vê o resultado (“estorno solicitado”, “devolva no balcão” ou “será pedido quando a conexão voltar”). A fila `aviso_integracao` é local e **trava a reinstalação** enquanto houver aviso não entregue (`FILA_DE_SAIDA` no `sync-daemon.mjs`). O servidor da loja usa o `SYNC_TOKEN` dele para falar com a nuvem do GoGeM (`GOGEM_CLOUD_URL`, o mesmo do repasse do totem). A migration vem no próprio `.zip`; na nuvem, aplicar ANTES do merge. Toca vendas, delivery, a integração GoGeM e o daemon de sync → **`.zip`**.
- **Totem GoGeM — o resultado fiscal da venda (sem migration):** a venda do totem com NFC-e passa a responder um de quatro casos — `null` (loja sem fiscal ou este totem desmarcado), **autorizada**, **contingência** ou **`nao_emitida`** com a etapa, o código da SEFAZ, o motivo e se a próxima venda vai falhar igual. A **cozinha só recebe depois da nota**; sem nota, a venda é **desfeita** (estoque, caixa, pedido cancelado com o motivo) e o totem estorna o pagamento. A autorização no totem tem **prazo total de 10 s** (depois disso, contingência) e a **repetição da liberação devolve a mesma nota com o DANFE**. Rotas novas no servidor local: `POST /vendas/:pedidoId/falha-impressao` (cupom que não saiu no papel: cancela a nota autorizada — 110111 — ou agenda o cancelamento da de contingência, que não se inutiliza) e o repasse `pagamentos/estorno` para a nuvem do GoGeM. **Certificado vencido passa a ser barrado antes de gastar número**, em todos os caminhos (antes a venda entrava em contingência com o QR assinado por um certificado vencido). ⚠️ **Ordem de publicação:** o app do totem com o tratamento de `nao_emitida` (estorno) tem de estar nas lojas ANTES deste `.zip` — um totem antigo não estorna, e a venda sem nota seria desfeita com o cliente cobrado. Toca o módulo fiscal, a venda do totem e o delivery → **`.zip`**.
- **NFC-e — cada estabelecimento escolhe (sem migration nova; usa a 288):** em Configuração fiscal, **quais terminais emitem NFC-e** (PDV e totem) — o terminal desmarcado vende com o comprovante "cupom não fiscal", para a loja poder operar com o sistema antigo e o Regem ao mesmo tempo sem a mesma venda sair com duas notas. Só **presidente e gerência** alteram (a rota exige, não só a tela), e cada mudança vai para a auditoria com o antes e o depois. No fechamento de comanda vale o caixa que recebe. E a **taxa de serviço** passa a ter lugar na nota: fora dela, linha tributada (Simples — a gorjeta integra a receita bruta) ou linha não tributada CST 41 (regime normal, até 10%; SP 15%). A linha sai no valor exato cobrado, e enquanto a loja não escolher, a nota de comanda com taxa é recusada — a decisão é do contador. Toca o módulo fiscal e as vendas de balcão, totem e comanda → **`.zip`**.
- **NFC-e — DANFE único (K6) com o rodapé do PROCON impresso (sem migration):** o texto do DANFE passou a morar num lugar só (`fiscal/danfe-texto.ts`), e a impressora do caixa e o totem GoGeM imprimem o mesmo documento. No RJ ele passa a trazer, **impresso**, o rodapé que a Lei estadual 5.817/10 exige — PROCON-RJ (151) e Comissão de Defesa do Consumidor da ALERJ (0800 282 7060); estar só no XML não cumpre. Junto vai uma correção de integração: os dois caminhos de **contingência** chamavam a impressora da loja direto, então a venda do totem em contingência deixava o cliente sem o cupom e imprimia a nota no balcão — agora os três caminhos entregam o DANFE do mesmo jeito. Toca o módulo fiscal e a venda do totem → **`.zip`**.
- **NFC-e — cancelamento comum de verdade (sem migration):** até aqui a rota existia e o transmissor real **recusava** — toda nota autorizada ficava autorizada para sempre, inclusive a da venda errada. Agora o botão "Cancelar" da tela de notas envia o **evento 110111** à SEFAZ: só para presidente e gerência, com justificativa de 15 a 255 caracteres, dentro dos **30 minutos** da autorização (o botão mostra quanto resta e some depois; fora do prazo a SEFAZ devolveria 501). A nota só vira `cancelada` quando a SEFAZ **registra** o evento, e o comprovante (`procEventoNFe`) fica guardado; se a SEFAZ não responder, a nota fica como está e o aviso manda consultar antes de tentar de novo. O leiaute foi validado contra o **XSD oficial** do pacote de cancelamento da NT 2018.004. Toca o módulo fiscal → **`.zip`**.
- **NFC-e — pronta para a venda real, parte 1: o documento (migration 288):** toda a homologação tinha sido uma nota de teste paga em dinheiro, e isso escondia três rejeições que a venda de restaurante produz no primeiro dia (ERR-097). Agora o pagamento em **cartão e PIX** leva o grupo `<card>` (sem ele, 391), a **bebida com substituição tributária** sai no grupo `ICMSSN500` (no grupo do 102 seria 225), e o cadastro fiscal de cada produto é conferido antes de gastar número — CSOSN 500 só com CFOP 5405 (386) e, no RJ, as **listas fechadas** de CFOP e CSOSN. No RJ a nota passa a levar o **FECP em `infAdFisco`** (texto definido pelo contador na Configuração fiscal; em produção, sem ele a emissão recusa) e o **rodapé do PROCON-RJ e da ALERJ** (Lei 5.817/10). Prato feito com NCM `00000000` é aceito, como o manual da SEFAZ-RJ prevê. A migration 288 também já traz as colunas das próximas partes (terminal que emite ou não, taxa de serviço). Toca o módulo fiscal → **`.zip`**. ⚠️ **A migration 288 precisa estar aplicada na nuvem ANTES do merge.**
- **Totem GoGeM vendendo pela rede da loja (sem migration):** o servidor local passa a atender o totem direto pela LAN — se a internet da loja cair, basta rotear um 4G **no servidor** e todos os totens seguem vendendo. Entram: credencial do aparelho `totem` (só vale no servidor local e só com loja definida); o cardápio traduzido do Regem, com as fotos servidas pelo próprio servidor; a venda pela LAN; o **pedido retido** — o pedido entra no Regem antes de cobrar, sem ir para a cozinha, e só vira venda quando a maquininha aprova (cartão/PIX expira em 5 min se o cliente for embora; dinheiro espera o balcão); a senha do totem na **série B** do balcão, sem repetir número do PDV; e o proxy das rotas que continuam na nuvem do GoGeM (pagamento, pareamento, telemetria). **Junto, três correções encontradas antes do merge:** o CPF digitado no totem chegava à nota vazio (ERR-096 — agora vai para o pedido e para a comanda); o retido de **cartão** ia para a cozinha em 15 s com a loja em "produzir ao aceitar" (reincidência do ERR-091 — reproduzido no Postgres real); e o job de expiração dos retidos passou a rodar **só no servidor da loja** (na nuvem ele poderia cancelar, por LWW, um pedido que a loja acabou de liberar). O cardápio do totem agora leva o **limite de identificação da UF** (R$ 2.000 no RJ): o totem exige o CPF acima dele ANTES da maquininha. Módulo novo e jobs no edge → **`.zip`**. ℹ️ **O que muda já na NUVEM com o merge** (totens que hoje vendem pela nuvem do GoGeM): (1) o pedido em **dinheiro** passa a sair com a senha da **série B do balcão**, a mesma do PDV — antes era a sequencial do próprio totem, que podia repetir número do PDV; (2) a venda paga passa a devolver o resumo completo da NFC-e (superconjunto do `{status, chave, numero}` de antes). As rotas do totem pela LAN ficam registradas na nuvem, mas a credencial `totem` é recusada fora do servidor local.
- **NFC-e — a 2ª via de papel da contingência virou opção, desligada por padrão (migration 287):** a mig 286 imprimia duas vias em toda venda de contingência — a do cliente e a "VIA DO ESTABELECIMENTO". Restaurante não arquiva cupom em papel, então era papel que ninguém guarda e fila de impressão dobrada justamente quando a loja está sem internet. O próprio MOC (Anexo IV, §4) aceita, no lugar da 2ª via, a **guarda eletrônica do XML** — que é o que já fazemos desde a emissão, com reimpressão pela tela de notas. Agora o padrão é imprimir **só a via do cliente**, e quem precisar do papel liga o interruptor em Configuração fiscal. ⚠️ Para usar a guarda eletrônica, a loja precisa lavrar o termo no livro Registro de Utilização de Documentos Fiscais (modelo 6) — isso é com o contador. Toca o módulo fiscal → **`.zip`**. ⚠️ **A migration 287 precisa estar aplicada na nuvem ANTES do merge.**
- **NFC-e — contingência off-line automática (migration 286):** quando a SEFAZ para de responder, o caixa **não trava mais**. A nota enviada sem resposta fica `pendente` e a venda sai numa nota NOVA, com `tpEmis=9`, assinada, com QR próprio de contingência — o cupom sai na hora, com a mensagem **"EMITIDA EM CONTINGENCIA"** e uma segunda via "VIA DO ESTABELECIMENTO". Enquanto durar, nenhuma venda tenta a SEFAZ (era essa espera que travava o caixa). A cada 5 minutos um job pergunta o status do serviço e, quando volta `107`, desliga a contingência e **transmite a fila** com o XML original — mesma chave, mesmo código numérico. Nota rejeitada na transmissão **continua na fila**, porque número emitido em contingência não pode ser inutilizado: tem de ser corrigido e reenviado com a mesma numeração. O prazo é o fim do primeiro dia útil seguinte (no RJ, não transmitir é multa de 5% do valor da operação), e a tela de notas mostra quanto resta por nota, com um botão para tentar agora. Toca o módulo fiscal e ganha um cron no edge → **`.zip`**. ⚠️ **A migration 286 precisa estar aplicada na nuvem ANTES do merge** (já está). ⚠️ Exige **QR Code v3** e certificado A1 na loja: em UF ainda em QR v2, a contingência é recusada com a mensagem, em vez de emitir um cupom que o consumidor não consegue consultar.
- **NFC-e — contingência off-line, parte 1 (sem migration):** a nota com `tpEmis=9` (`dhCont` + `xJust`) e o **QR Code v3 off-line assinado** — oito parâmetros, com assinatura RSA-SHA1 do conteúdo feita com o A1 da loja, que é o que substitui o CSC nessa versão. **Ainda não muda nada na emissão**: é a base para a parte 2 (entrar e sair da contingência sozinho quando a SEFAZ não responde) e a parte 3 (transmitir a fila até o fim do primeiro dia útil seguinte). Junto vai uma trava que faltava: a chave de acesso e o `ide` têm de concordar no `tpEmis`, que é o 35º dígito da chave. Toca o módulo fiscal → **`.zip`** (pode esperar as partes 2 e 3).
- **NFC-e — denegação separada da rejeição e o aviso da SEFAZ lido (sem migration):** nota **denegada** é gravada na base da SEFAZ, então aquele número está consumido para sempre — não se reaproveita **e não se inutiliza**. Até agora a denegação vinda da autorização era gravada como `rejeitada`, e o número apareceria no relatório de lacunas: o lojista pediria à SEFAZ a inutilização de uma numeração que ela já tem, e o pedido seria recusado sem explicação (ERR-094). Agora `110/301/302` gravam `denegada` com o protocolo do registro, e a mensagem diz que o número ficou consumido. A rejeição **781** ("Emissor não habilitado") continua sendo rejeição — é a mesma irregularidade tratada por outra UF, e essa não consome número. Junto vai o **aviso da SEFAZ ao emissor** (`cMsg`/`xMsg`, grupo do protocolo confirmado no XSD oficial): é assim que a SEFAZ fala sobre uma nota que ela **autorizou** (o caso do `cStat 120`) — agora ele entra no motivo da nota, que é o que a tela mostra, e sai no log. Toca o módulo fiscal → **`.zip`**.
- **NFC-e — destinatário, entrega a domicílio e intermediador (migration 285):** corrige um defeito que ainda não apareceu porque a loja-piloto não emite delivery: **toda nota de pedido com taxa de entrega da loja seria rejeitada** com *753 — NFC-e com Frete*, porque frete só existe em operação de entrega (ERR-092). Agora a nota sai de dois jeitos, decididos antes de reservar o número: com **CPF e endereço** vai `indPres=4` completo (destinatário, `enderDest`, transportador — que é a própria loja, como manda o manual da SEFAZ-RJ) e a taxa como frete; **sem CPF** sai declarada como presencial, sem frete e sem transportador, com a taxa em **outras despesas acessórias** (`vOutro`), para o total continuar batendo com o que o cliente pagou. A loja escolhe o que fazer nesse caso (**emitir como presencial** — padrão — ou **não emitir**) na tela de configuração fiscal, junto com o **valor a partir do qual o CPF passa a ser obrigatório** (parametrizado por UF: no RJ, R$ 2.000). O **`indIntermed`** passou a sair em toda nota (obrigatório desde 04/04/2022). No **cardápio do Regem o CPF é opcional**: só quem marca "quero cupom fiscal" informa, e aí é conferido pelo dígito verificador; nos canais externos (iFood, 99Food, Cardápio Web, Anota Aí) o documento e o endereço em partes passam a ser lidos do próprio pedido. O DANFE impresso passa a dizer `CONSUMIDOR: …` ou `CONSUMIDOR NAO IDENTIFICADO`. Toca o módulo fiscal, o delivery e o cardápio → **`.zip`**. ⚠️ **A migration 285 precisa estar aplicada na nuvem ANTES do merge** (já está). ⚠️ **Pedido de marketplace ainda NÃO emite**: falta o CNPJ do intermediador de cada canal (P26 de `docs/cupom-fiscal.md`) — e emitir declarando venda direta seria informação falsa à SEFAZ, então a emissão é recusada com o motivo.
- **NFC-e — duas notas para a mesma venda: cancelamento por substituição (migration 284):** é o caso que o nosso próprio fluxo cria — a nota ficou sem resposta, a consulta disse "não consta", emitimos a segunda para o cliente, e a primeira aparece autorizada depois. Agora a nota rejeitada por 217 continua sendo **re-consultada durante as 168 h** (o prazo legal), a tela mostra a **duplicidade com o tempo restante** e o botão cancela a que não acobertou a operação pelo **evento 110112**, referenciando a que o cliente levou. Fora do prazo a rota recusa antes de enviar. A tabela `fiscal_evento` guarda o comprovante (`procEventoNFe`) e **sobe da loja** como a nota sobe. Toca o módulo fiscal e o `sync-daemon` → **`.zip`**. ⚠️ **A migration 284 precisa estar aplicada na nuvem ANTES do merge** (ela já traz os gatilhos de sincronismo no mesmo arquivo).
- **NFC-e — inutilização de numeração e recuo entre consultas (migrations 282 e 283):** número reservado que não virou nota deixa buraco na sequência, e a lei manda pedir a inutilização **até o dia 10 do mês seguinte** (Ajuste SINIEF 19/16, cl. 16ª) — depois disso o Fisco presume venda em contingência não transmitida. Entram o serviço `NFeInutilizacao4` (pedido assinado, `102` = homologada, comprovante `procInutNFe` guardado), o **relatório de lacunas em faixas** na tela de notas e o botão de inutilizar (só presidente, com dupla confirmação — é irreversível). A faixa é conferida contra o banco antes de sair: nota `pendente` não conta como lacuna, e número com documento barra o pedido. **Reaproveitar número foi descartado**: o MOC veda para nota normalmente emitida cujo resultado não se confirmou. Junto vai a correção do **recuo entre consultas** — o intervalo fixo de 5 min dava 12 consultas/hora na mesma chave, e a SEFAZ bloqueia o WS de consulta da empresa inteira por 1 hora acima de 10 (rejeição 656, ERR-088); virou escada. Toca o módulo fiscal e o `sync-daemon` (a tabela nova sobe da loja) → **`.zip`**. ⚠️ **As migrations 282 e 283 precisam estar aplicadas na nuvem ANTES do merge.**
- **Senha do pedido: das 21h à meia-noite TODO pedido saía com senha 1 (sem migration):** o reset diário do contador comparava a data gravada pelo banco (dia da loja) com a data em UTC calculada no Node; a partir das 21h as duas discordam e o contador concluía "virou o dia" a cada pedido. Agora a decisão usa o dia da OPERAÇÃO (`common/data.ts`) e compara as datas como texto. A guarda de `data.spec.ts` passou a procurar pelo PADRÃO (`new Date().toISOString().slice(0,10)`) e não mais pelo nome do helper — foi o nome que deixou essa cópia passar. Toca `producao-pedido` (senha do balcão e do delivery, que nascem no edge) → **`.zip`**. Ver ERR-087.
- **NFC-e — a nota "pendente" se resolve sozinha (P18, migration 281):** `pendente` quer dizer "enviei e não sei o que virou" — e até agora ficava assim para sempre, travando o número e impedindo a venda de emitir outra. Agora a situação é **consultada pela chave** (`NFeConsultaProtocolo4`): autorizada grava o protocolo e monta o documento (`nfeProc`); **217 "não consta"** (com carência de 2 min, porque a SEFAZ pode ainda estar processando) conclui que ela nunca existiu; **denegada** marca o número como consumido para sempre; e código não conclusivo não decide nada. Tem **rota, botão na tela de notas e um job a cada 5 min que roda na loja E na nuvem** — cada lado só resolve as notas das séries dele. A **venda** passa a consultar antes de emitir, em vez de simplesmente recusar. Toca o módulo fiscal e ganha um cron no edge → **`.zip`**. ⚠️ **A migration 281 precisa estar aplicada na nuvem ANTES do merge** (ela também troca a unicidade do número de nota para ignorar as rejeitadas, que é a base do reaproveitamento do P19).
- **NFC-e — CEP do emitente e validação contra o XSD oficial (sem migration):** a primeira nota transmitida de verdade voltou com **225 — Falha no Schema XML** apontando `enderEmit/cPais`; o elemento apontado era o que apareceu **no lugar** do CEP, que é obrigatório e não estava sendo escrito (e nem era exigido antes de gastar o número). Agora o CEP sai sempre e é exigido no pré-voo, e o **complemento** ("LOJA 02"), que o builder recebia e ignorava, passou a ir no `xCpl`. Junto: os XSDs oficiais (PL_009_V4) entraram no repositório e a suíte **valida o XML contra eles** — rejeição de schema morre no teste, não na SEFAZ (dev dependency `xmllint-wasm`, não vai para a loja). Toca o módulo fiscal → **`.zip`**. ⚠️ Depois de subir, **a loja precisa ter o CEP preenchido na configuração fiscal** ou a emissão é recusada de propósito, com a mensagem dizendo o que falta.
- **NFC-e, etapa C2 do P2 — transmissão real à SEFAZ (sem migration):** a nota passa a ser **enviada** (`NFeAutorizacao4`, lote de uma nota com `indSinc=1`) e o resultado lido nos **dois níveis** (lote e nota); o que fica guardado é o `nfeProc` (nota + protocolo). A nota nasce `pendente` e só vira "autorizada" com protocolo da SEFAZ; **sem resposta ela continua pendente** e a venda não emite de novo às cegas. Junto: **QR Code v3** no RJ (NT 2025.001 — sem CSC), frase obrigatória de homologação no primeiro item, grupo `<infRespTec>` vindo das variáveis `RESP_TEC_*` do servidor, e duas correções que apareceram no caminho — a configuração fiscal gravada **no nível da empresa** voltou a valer para a loja (toda venda batia em "Configure o fiscal desta unidade", ERR-084) e a reserva **recusa usar em produção uma série já usada em homologação** (os números de teste virariam buraco na sequência de produção, ERR-085). Toca o módulo fiscal → **`.zip`**. ⚠️ **Antes de ligar a emissão automática em produção**, faltam as pendências P18 (concluir nota `pendente`) e P19 (número queimado por rejeição) de `docs/cupom-fiscal.md`.
- **NFC-e, etapa C1 do P2 — conexão com a SEFAZ (sem migration):** cliente SOAP 1.2 com o certificado A1 no TLS e o servidor verificado pela raiz ICP-Brasil v10 (embutida, com SHA-256 fixado — o Node não a traz); endereços oficiais da SVRS; consulta de status ("Testar conexão com a SEFAZ"), que não emite nada. Toca o módulo fiscal → **`.zip`**.
- **NFC-e, etapa B do P2 — assinatura digital (migration 280):** o XML passa a ser assinado (XML-DSig, padrão da SEFAZ) com o certificado A1 guardado, e a NFC-e ganha o grupo `<infNFeSupl>` — o builder recebia o QR Code e **nunca o escrevia** no XML, e a URL de consulta pela chave era a do QR reaproveitada (agora é campo próprio, `url_chave_*`, por UF e ambiente). Botão **"Testar certificado"**: assina uma nota de exemplo com o certificado real, sem SEFAZ. E a emissão com certificado passa a ser recusada ANTES de reservar número enquanto a transmissão (etapa C) não existe. **Dependências novas de produção:** `xml-crypto` e `@xmldom/xmldom` (vão no `node_modules.tar` do `.zip`). Toca o módulo fiscal → **`.zip`**. ⚠️ **A migration 280 precisa estar aplicada na nuvem ANTES do merge.**
- **NFC-e, etapa A do P2 — certificado A1 e CSC guardados CIFRADOS (migration 279):** tabela nova `fiscal_credencial`, que **não sincroniza** (cada servidor cifra com a SUA `SEGREDOS_CHAVE`, AES-256-GCM). Leitura do `.pfx` com escolha do certificado pela chave privada, conferência de senha, e-CNPJ, validade e raiz do CNPJ antes de guardar; um CSC por ambiente; tela de cadastro que nunca mostra segredo de volta. O CSC em texto puro da `fiscal_config` foi **esvaziado** (desde a mig 278 ele desceria para cada loja). As rotas de cadastro são **só-nuvem** — a entrega do certificado ao servidor local é a etapa seguinte. Toca o módulo fiscal e o `sync-daemon` (classificação) → **`.zip`**. ⚠️ **A migration 279 precisa estar aplicada na nuvem ANTES do merge.** ⚠️ **Na nuvem, sem a variável `SEGREDOS_CHAVE` no `regem-api`, o cadastro do certificado fica recusado** (de propósito: nunca guarda em texto puro) — não quebra nada mais.
- **Reinstalação sem trava escondida + preflight que confere de verdade (sem migration):** varrendo o schema REAL do servidor local, apareceram 5 tabelas com `tenant_id` fora de toda lista do sync — e tabela não classificada **trava** a reinstalação pelo `.exe`. A que importa é `ponto_fechamento`: o cron mensal e a rota de fechar o ponto rodavam também no servidor local, que só tem a janela de espelho (~60 dias), e gravavam um fechamento de mês INCOMPLETO que não saía dali — agora os dois são só-nuvem e a tabela é classificada como da nuvem. As outras 4 (`ausencia`, `equipe`, `equipe_membro`, `colaborador_unidade`) vêm das migrations de fundação e nunca foram usadas; ganharam a lista `LEGADO_SEM_USO`. Teste novo: **toda** tabela com `tenant_id` tem de estar classificada. **Preflight:** passa a reprovar build feito de branch NÃO MESCLADA (só medía o atrás), usa o `tar` do Windows (o do Git Bash lia `C:` como host remoto e reprovava release bom) e confere se o **dist está na mesma altura do repositório** pela última migration empacotada (o `regem-edge-dist` na pasta estava 8 migrations atrás e passava). **Instalador:** recusa `-Porta` diferente de 3002 (o app é compilado com a porta embutida — instalar com outra deixava API, firewall e navegador em três portas diferentes) e passa a porta certa para o firewall. Toca `sync-daemon`, instalador, jobs e ponto (rodam no edge) → **`.zip` + `.exe`**. Sem migration.
- **NFC-e: emissão que recusa em vez de fingir, e série por ponto de emissão (migration 278):** o emissor escolhia o transmissor SIMULADO sempre que faltava certificado — **inclusive com o ambiente em produção** — e gravava a venda como "autorizada" com protocolo inventado, imprimindo o cupom **sem** a tarja (a tarja só olhava o ambiente). Agora, sem certificado e sem `FISCAL_SIMULADO=true` em homologação, a emissão é **recusada**; a nota simulada fica marcada (`nota_fiscal.simulada`) e o cupom sai com tarja. Junto: **numeração por origem** (`fiscal_serie`, 'loja' e 'nuvem') — era um contador só, e com o link caído os dois lados andavam a mesma sequência e emitiriam notas com a **mesma chave de acesso**; o contador se recupera do maior número já emitido na série e há índice único de reforço. Corrigidos ainda o `dhEmi` (declarava UTC como horário de Brasília: 3 h no futuro; agora é o fuso da UF) e o grupo `enderEmit` (a UF ia no campo do município, faltava o bairro obrigatório). `fiscal_config` passou a **descer** para a loja e `nota_fiscal` a **voltar**. *(Correção: aqui dizia que com isso "nada mais bloqueia a reinstalação" — não era verdade; ver o item seguinte, que fecha o que faltava.)* Toca fiscal, vendas, `sync-config` e `sync-daemon` (rodam no edge) → **`.zip` + `.exe`**. ⚠️ **A migration 278 precisa estar aplicada na nuvem ANTES do merge.** Base legal e datas: `docs/cupom-fiscal.md`.
- **Tarefa e escala sincronizando sem duplicar (migration 277):** as duas sao materializadas por rotina, e a rotina roda nos dois lados — com id aleatorio, cada lado criava a mesma tarefa do mesmo dia com id diferente e o sync duplicaria (tarefa repetida no Meu Dia, pessoa escalada duas vezes no turno). O id passou a nascer da CHAVE DE NEGOCIO (mesma conta em SQL e no codigo), com chave unica parcial de reforco e ids antigos reescritos pela migration. Com isso a paridade fecha: so `fiscal_config` ainda trava a reinstalacao (pendencia da numeracao fiscal). Toca sync, escala, tarefa e ordem de producao (rodam no edge) → **`.zip` + `.exe`**. ⚠️ **A migration 277 precisa estar aplicada na nuvem ANTES do merge** — ela aborta com mensagem clara se encontrar duplicata ja existente.
- **Endereco do cliente e frete por bairro no servidor local (migration 276):** `cliente_endereco` e `cardapio_bairro` passam a sincronizar, e a busca de cliente por telefone ganhou rota no modulo do Delivery — que roda na loja. Antes a tela chamava o modulo de clientes (so-nuvem), levava 404 e o erro era engolido: o atendente redigitava nome e endereco a cada pedido de cliente conhecido, e o seletor de bairro ficava vazio (pedido corrigido saia com a taxa antiga ou zero). Toca delivery/sync (rodam no edge) → **`.zip` + `.exe`**. ⚠️ **A migration 276 precisa estar aplicada na nuvem ANTES do merge.**
- **Senha por origem (migration 275):** balcao `B-12`, delivery `D-07`. A senha era um contador so por loja e, com a internet fora, o PDV local e a nuvem (que assume o delivery apos 3 min) chegavam ao mesmo numero — duas senhas 47 no mesmo dia. Cada origem passou a numerar a propria sequencia (nada a coordenar, imune a queda de internet e de luz), e `comanda`/`producao_pedido` guardam a origem. KDS, cupom impresso e comprovante do PDV mostram o prefixo; a busca por senha no KDS aceita `12` ou `D12`. Toca vendas/producao (roda no edge) → **`.zip` + `.exe`**. ⚠️ **A migration 275 precisa estar aplicada na nuvem ANTES do merge.**
- **Dinheiro do cliente: cashback e fidelidade sincronizando (migration 274):** o crédito acontece nos dois lados e o gasto só na nuvem — o cashback ganho na loja não existia para o cliente, o estorno de pedido cancelado não chegava e o prêmio podia ser usado duas vezes. As nove tabelas entraram no sync e o SALDO virou cache recalculado por gatilho a partir do extrato (número sincronizado por última-escrita apagaria crédito). O ajuste manual de pontos virou lançamento próprio (`fidelidade_ajuste`, tabela nova). Toca `sync-config`, `sync-daemon` e os serviços de cashback/fidelidade → **`.zip` + `.exe`**. ⚠️ **A migration 274 precisa estar aplicada na nuvem ANTES do merge.**
- **Paridade do sincronismo (migrations 272 e 273):** 46 tabelas que a loja produz passam a sincronizar — NFC-e emitida no PDV, tarefas, checklists, POPs, guias, documentos e ciência, vistorias, ocorrências, mural e pesquisa de clima, regras de escala, dias especiais, ajuste de ponto, formas de pagamento, mesa, divisão da conta, ordem de produção, cadastros de insumo (categoria, fornecedor e conversão), destinos de produção (KDS entrou no filtro de equipamento), cupom e uso de cupom, encomendas, banner, acerto de subcaixa, pedido de manutenção, chamado de atendimento e comprovante de TEF. Toca `sync-config` e `sync-daemon` → **`.zip` + `.exe`**. ⚠️ **As migrations 272 e 273 precisam estar aplicadas na nuvem ANTES do merge.**
- **Serviço do banco local (RegemEdgePg) — pacote de correções:** o Postgres da loja passa a ser **afinado de verdade** (o `afinar-postgres.ps1` existia, era copiado para a loja e nunca era chamado; agora roda na instalação e em toda atualização — memória de consulta, vacuum mais frequente, fim do registro de checkpoint a cada 5 min). O **backup diário** ganha resultado em arquivo (`backups/ultimo-backup.json` e `logs/backup.log`), checagem de espaço livre, limite claro de tamanho, poda de logs antigos e passa a ser registrado **também pela atualização e pelo `corrigir-tasks.ps1`** (loja que só recebeu `.zip` nunca teve a tarefa, ou seja, nunca teve backup). O **daemon** manda no sinal de saúde: tamanho do banco, falhas de checksum, proximidade do limite de transações, idade e resultado do último backup e as tabelas presas só na loja. O **instalador** não apaga mais o banco quando o Postgres não conecta (guarda ao lado, renomeado) e passa a **proteger os segredos também na instalação limpa** (o `.env.local` ficava em texto puro em toda loja instalada pelo `.exe`). O **`/ping`** passa a conferir o banco: com o Postgres parado o app deixa de dizer "online" e a atualização é reprovada. Tocou `sync-daemon`, instalador e scripts do edge → **`.zip` + `.exe`**. Sem migration.
- **Trava do apagamento na reinstalação (`sync-daemon.mjs` + `instalar-tudo.ps1`):** o `--descarregar` passa a verificar TODA tabela com `tenant_id` e sai **3** quando há dado que não sobe nem volta da nuvem; o instalador trata 3 como "não apagar" e lista as tabelas. Novo comando `--pendencias` (só relata). Também: `pgdata` sem `.env.local` deixa de apagar o banco, e a cópia final vira `pre-reinstalacao-*.dump.enc` (fora da poda de 14 dias). Tocou `sync-daemon` e o instalador → **`.zip` + `.exe`**. Sem migration. Mapa das tabelas: `docs/paridade-sync-tabelas.md`.
- **Impressão de teste nuvem→local (`sync-daemon.mjs`):** novo comando remoto `testar_impressora` — a nuvem enfileira em `edge_comando`, o edge imprime um teste em TODAS as impressoras locais (fila `impressao_job`). Tocou `sync-daemon` → **`.zip` + `.exe`**. Cloud (autodeploy): `enfileirarTeste` com edge ativo passa a disparar o comando em vez do aviso F10.
- **Épico melhorias Delivery (split de pagamento):** o **PDV do edge** recebe pagamento de retirada/encomenda dividido em várias formas → grava em `pedido_externo_pagamento` (**migration 230**, NÃO cloud-only — precisa existir no edge). O backend do delivery (`delivery.service`) roda no edge → **`.zip`**. As demais frentes do épico (cupons/fidelidade/cashback/horário/área-OSRM/marketing/whatsapp/entregadores) são **cloud-only** (autodeploy).
- **Tarefas — horário final + prioridade + criador (#478):** `tarefa_def` ganha `horario_fim`/`prioridade`/`criado_por_id`/`criado_por_nivel` (**migration 235**, NÃO cloud-only — Meu Dia roda offline no edge; nuvem ✓ 10/09). Só schema aditivo — sem tocar `sync`/`edge` → basta **`.zip`** para o edge conhecer as colunas novas (o front/back de gestão é autodeploy).
- **WhatsApp avisos de status na oficial (#480 Frente A + #481 Frente B):** `whatsapp_template` += `evento` (**migration 236**) ⚠️ *correção set/2026: numa instalação nova do servidor local `whatsapp_template` NÃO existe — as migs 236 e 239 são puladas (42P01). O aviso de status no servidor local passou a ser pedido à nuvem (`/delivery/aviso-da-loja`).*. O **roteador de aviso** em `delivery.service` (Evolution → WhatsApp como hoje; oficial → n8n se o cliente já conversou, senão notificação in-app) roda no edge → **`.zip`** para o edge conhecer a coluna nova e o novo roteamento. A tabela **`pedido_notificacao` (migration 237) é CLOUD-ONLY** (`-- @cloud-only`) — o edge pula (o cliente acompanha na nuvem). O catálogo de utilidade/seed/endpoints do cliente é autodeploy.

- **Valores do pedido separados por origem (#502):** `pedido_externo` ganha 9 colunas (**migration 241**, NÃO cloud-only — `pedido_externo` existe no edge desde a mig 039 e o delivery roda lá; nuvem ✓ 13/09): `valor_bruto`, `desconto_loja`, `desconto_marketplace`, `descontos` (jsonb), `pagamentos` (jsonb), `taxa_entrega_dono`, `valor_pago_cliente`, `taxas_extras`, `taxas_extras_detalhe`. Os adaptadores de canal (`adapters.ts`) e o `ingest` do `delivery.service` rodam no edge → **`.zip`** para ele conhecer as colunas novas e gravar o detalhe. ⚠️ O sync descobre coluna nova sozinho (`information_schema`), mas **enquanto o edge não receber o `.zip` ele opera só com os campos antigos** — o pedido criado lá não terá o detalhe de desconto. Sem tocar `sync`/`edge` scripts → **não precisa de `.exe` novo**.

- **Faturamento unificado + NFC-e com frete/desconto + rateio nos itens:** **sem migration**. Toca três coisas que rodam no **edge** → **`.zip`**:
  1. **NFC-e (`nfce-xml.builder.ts` + `fiscal.service.ts`)** — a nota passa a declarar `vFrete` e `vDesc` (antes saíam sempre `0.00`), **rateados por item em centavos** porque a SEFAZ valida que o total é o somatório dos `det` (regras W14-10/W16-10). `vNF` e `vPag` acompanham; `modFrete` vira `0` quando há frete. Os valores vêm do `pedido_externo` vinculado à comanda (só o frete que é **da loja** e o desconto que a **loja** bancou). Base do PIS/COFINS passa a ser a líquida. Se a base do edge ainda não tiver as colunas da mig 241, o serviço cai no comportamento antigo (frete/desconto 0) em vez de falhar.
  2. **Cardápio próprio (`cardapio.service.ts` + `adapters.ts`)** — o checkout passa a gravar o detalhe por origem (cupom / resgate de fidelidade / cashback / frete grátis) nas colunas da mig 241. Era o **único canal** que ficava com desconto zero em todos os relatórios.
  3. **App do entregador (`entregador.service.ts` + `cobranca.ts`)** — "a receber" calculado do detalhe de pagamento (resolve pré-pago de marketplace e pagamento dividido) + troco.
  O resto (relatórios, painel, Visão C&O e a tela do entregador em Flutter) é **cloud/APK**, não entra no `.zip`. ⚠️ **Enquanto o edge não receber o `.zip`, a NFC-e emitida lá continua sem frete e sem desconto** e o pedido do cardápio criado no edge não grava o detalhe por origem. Sem tocar `sync`/`edge` scripts → **não precisa de `.exe` novo**.

- 🔴 **Estoque no edge — cadeia da ficha + ledger completo (migration 242, NÃO cloud-only):** dois defeitos que juntos faziam o **módulo de estoque não funcionar no servidor local**.
  1. **`ficha_ingrediente`, `produto_variacao` e `produto_combo_item` nunca estiveram na whitelist do sync.** A explosão de ficha lê exatamente essas três tabelas → no edge a ficha descia VAZIA, a venda não gerava movimento nenhum, e como `consumo` vazio é tratado como "ilimitado", **nada nunca esgotava**. Elas não tinham `updated_at` nem `deleted_at`, e a ficha é salva por `delete + insert` — só adicioná-las à whitelist trocaria "baixa zero" por "baixa duplicada". A **mig 242** dá às três o contrato das demais tabelas sincronizadas (cursor + soft-delete) e os serviços passaram a excluir por `deleted_at`.
  2. **`movimento_estoque` estava na janela `mirror_dias` (60 dias).** O saldo é a SOMA DE TODO O LEDGER e não há saldo materializado → o edge nascia com saldo errado pelo tamanho do histórico cortado (no banco de dev, 505 dos 509 movimentos estavam fora da janela). Removido da janela — vale para o pull contínuo **e** para o snapshot do restore.
  **`.zip` necessário** por dois motivos: (a) o edge precisa da mig 242 para reconhecer `deleted_at` — sem ela o servidor local recebe a linha excluída como viva e passa a baixar insumo a mais depois de cada edição de ficha; (b) `sync-daemon.mjs` ganhou `repararCursores` (marca `reparo_ledger_completo_v1`), que rebobina UMA VEZ o cursor de `movimento_estoque` para o edge rebaixar o histórico — sem isso, edge já instalado nunca busca o ledger anterior à janela. Não tocou `sync-config`/instalador → **não precisa de `.exe` novo**.
  ⚠️ **Ordem de deploy:** a mig 242 tem de estar na NUVEM **antes** do merge (o Drizzle nomeia todas as colunas no `select`; sem elas, toda query nas três tabelas dá 42703 — foi o incidente da mig 239).

- 🔴 **Documentos de estoque sincronizam (migration 243, NÃO cloud-only):** `recebimento(_item)`, `lote`, `desperdicio`, `contagem_*` (4), `compra_lista/_item` e **`titulo_financeiro`** nunca estiveram em `TABELAS_SYNC`. Os módulos que as escrevem rodam no **edge**, então o documento criado na loja ficava só lá: o `movimento_estoque` subia (o saldo batia na nuvem), mas a ORIGEM sumia — entrava estoque sem dizer de qual nota, contagem ou perda. E a **conta a pagar ao fornecedor** criada por `recebimento.confirmar()` nunca chegava ao Financeiro da nuvem. A **mig 243** dá às 11 o contrato do sync transacional: `updated_at` onde faltava (5 tabelas), `created_at` onde não havia timestamp nenhum (2) e o gatilho `bump_updated_at` em todas (**10 das 11 não tinham gatilho** — sem ele a MUDANÇA DE ESTADO não propaga: contagem fechada e título pago ficariam invisíveis do outro lado, exatamente a razão escrita na mig 095).
  **`.zip` obrigatório para o lado que sobe:** a lista de push é HARDCODED em `sync-daemon.mjs` (`PUSH_TABLES`), separada da whitelist do backend — foi assim que as 11 ficaram de fora sem nada falhar. O pull (nuvem → edge) funciona só com o autodeploy; o push (edge → nuvem) só com o `.zip`. Um teste novo compara as duas listas e quebra o CI se voltarem a divergir. Não tocou instalador → **sem `.exe` novo**.
  ⚠️ **Ordem de deploy:** mig 243 na NUVEM **antes** do merge (mesmo motivo da 242).

- **Contagem com hora por item (migration 244, NÃO cloud-only):** `contagem_item` += `contado_em` + índice `(tenant_id, item_id, created_at)` em `movimento_estoque`. O `ContagemModule` é EDGE_CORE e `contagem_item` sincroniza desde a mig 243 → o edge precisa da coluna. Só schema aditivo + serviço, sem tocar `sync`/instalador → **`.zip`**, sem `.exe`.

- 🔴 **Ordem de produção — baixa subdimensionada e conclusão sem trava:** **sem migration**. `OrdemProducaoModule` e `ProducaoModule` são **EDGE_CORE** (a produção é executada na loja) → **`.zip`**. Dois defeitos que só somem no edge com o pacote novo: (a) a conclusão dividia a quantidade pelo `rendimento` da ficha **duas vezes** (uma no multiplicador da ordem, outra na explosão), então a baixa saía `rendimento` vezes menor — ficha de 1000 ml consumia 0,5 g em vez de 500 g; (b) `concluir()` não travava a linha e nunca gravava `ref_id` na criação, então `produzir()` sorteava uma referência nova por chamada e o índice único da mig 024 não barrava nada: **três conclusões simultâneas baixavam o estoque três vezes**. ⚠️ **Enquanto o edge não receber o `.zip`, a produção lançada na loja continua subdimensionada e o duplo-clique continua duplicando a baixa.** Junto: escopo por unidade em listar/relatório/conclusão (loja A não age mais em ordem da loja B) e datas de recorrência no fuso da operação em vez de UTC. Não tocou `sync`/`edge`/instalador → **sem `.exe` novo**.

- **Recebimento confere o dono do item/fornecedor/unidade:** **sem migration**. `RecebimentoModule` é **EDGE_CORE** (a nota é conferida na loja) → **`.zip`**. `itemId` e `fornecedorId` vinham do corpo do request validados só como UUID, sem conferência de tenant nem de unidade — e é o recebimento que cria movimento de estoque, lote e conta a pagar. Enquanto o edge não receber o `.zip`, a nota lançada na loja continua aceitando id de outro dono. Sem tocar `sync`/`edge`/instalador → **sem `.exe` novo**.
- 🔴 **Etiqueta de validade sincroniza (migration 245, NÃO cloud-only):** quarto furo da mesma classe das migs 242/243. `EtiquetaValidadeModule` é **EDGE_CORE** e `etiqueta_validade`/`etiqueta_template` nunca estiveram em `TABELAS_SYNC` — a etiqueta impressa na loja ficava só no servidor local. A mig 245 dá às duas o **gatilho `bump_updated_at`** (tinham `updated_at` desde a mig 136 e gatilho nenhum), sem o qual o ciclo `fechado → em_uso → baixado → vencido` não propagaria. **`.zip` obrigatório para o lado que sobe:** `PUSH_TABLES` do `sync-daemon.mjs` é hardcoded e separada da whitelist do backend — o pull funciona só com o autodeploy, o push só com o `.zip`. Junto: `GET /lotes` passa a filtrar por loja e a tela de validades para de esconder insumo de unidade nula. Não tocou `sync-config`-do-instalador nem o instalador → **sem `.exe` novo**.
  ⚠️ **Ordem de deploy:** a mig 245 não adiciona coluna (não causa 42703), então o código pode subir antes sem quebrar — mas **enquanto ela não estiver na nuvem, a mudança de estado feita na NUVEM não propaga** (o `updated_at` não bumpa) e o sync leva só as criações.

- 🔴 **Conferência da compra + identidade do lote (migration 246, NÃO cloud-only):** `ComprasModule` e `EtiquetaValidadeModule` são **EDGE_CORE** — a compra é conferida na loja → **`.zip`**. `compras.receber()` lançava no estoque a quantidade **PEDIDA**: pediu 10, chegaram 7, entravam 10, e o custo médio ponderado saía em cima disso. Agora exige conferência linha a linha (o endpoint não recebia corpo nenhum), com validade obrigatória — data ou **"indefinida"** explícita — e é daí que nasce o `lote`, agora com código do fabricante, fornecedor e unidade. ⚠️ **Enquanto o edge não receber o `.zip`, a compra recebida na loja continua entrando pela quantidade pedida e sem lote.** ⚠️ **O front e o back mudam JUNTOS** (o botão passou a mandar a conferência no corpo) — não adianta `.zip` sem o autodeploy nem o contrário. Não tocou `sync`/`edge`/instalador → **sem `.exe` novo**.
  ⚠️ **Ordem de deploy:** a mig 246 **adiciona colunas** em `compra_item`, `lote` e `etiqueta_validade` — o Drizzle nomeia todas no `select`, então sem ela toda query nas três dá 42703 (incidente da mig 239). **Nuvem ANTES do merge.** ✓ aplicada 16/09.

- **Compra recebida vira conta a pagar (migration 247, NÃO cloud-only):** `ComprasModule` é **EDGE_CORE** → **`.zip`**. `compras.receber()` entrava com a mercadoria e não gerava dívida — só o `recebimento` gerava, e aquele fluxo tem ZERO notas na base. O título usa o valor **CONFERIDO** (mig 246), e a data de pagamento vem da criação da lista, do recebimento (que vence a da criação) ou do prazo cadastrado do fornecedor. `compra_lista` ganha `vencimento`. ⚠️ **Enquanto o edge não receber o `.zip`, a compra recebida na loja continua sem gerar conta a pagar.** Sem tocar `sync`/`edge`/instalador → **sem `.exe` novo**.
  ⚠️ **Ordem de deploy:** a mig 247 **adiciona coluna** em `compra_lista` — sem ela, toda query na tabela dá 42703. **Nuvem ANTES do merge.**

- **Etiqueta de validade sai do lote:** **sem migration** (`etiqueta_validade.lote_id` veio na mig 246). `EtiquetaValidadeModule` é **EDGE_CORE** → **`.zip`**. Etiquetar insumo comprado exigia uma data FIXA no cadastro do insumo, que nunca serve — cada compra chega com validade diferente. O lote da conferência vira a quarta fonte, com a validade daquela entrega, e a etiqueta guarda o vínculo (recall alcança o que já foi aberto). A etiqueta continua sendo impressa por uma pessoa, na quantidade que ela digita. ⚠️ **Enquanto o edge não receber o `.zip`, a loja não consegue etiquetar a partir de lote.** Sem `.exe` novo.
- 🔴 **PVPS/FEFO: a baixa consome o lote (migration 248, NÃO cloud-only):** Vendas, Produção, Desperdício e Contagem são **EDGE_CORE** — a baixa acontece na loja → **`.zip`**. `lote.quantidade` nunca era decrementado, então o alerta de validade falava da mercadoria que CHEGOU, não da que ainda está lá. Tabela nova `movimento_lote` (append-only, sobe junto com o ledger): o saldo do lote é o que entrou menos a soma dela, nunca um campo mutável — `lote` sincroniza com LWW e um saldo mutável perderia baixa concorrente. **`.zip` obrigatório para o lado que sobe:** `PUSH_TABLES` do `sync-daemon.mjs` é hardcoded e separada da whitelist do backend. ⚠️ **Enquanto o edge não receber o `.zip`, a baixa feita na loja não consome lote e o alerta de validade continua mentindo.** Não tocou instalador → **sem `.exe` novo**.
  ⚠️ **Ordem de deploy:** a mig 248 cria TABELA nova. O runner do edge pula 42P01, mas na NUVEM ela precisa existir **antes do merge** — sem ela toda baixa de estoque estoura ao tentar inserir em `movimento_lote`.

- 🔴 **RBAC na leitura do estoque + quarta/quinta/sexta cópia do `hojeISO`:** **sem migration**. `EstoqueModule`, `EtiquetaValidadeModule`, `CardapioModule` e `DesligamentoModule` rodam no edge → **`.zip`**. Três `GET` do estoque não tinham decorator de permissão nenhum (o guard libera quando não há `@RequirePerm`), então qualquer autenticado — inclusive o perfil de execução, que tem `CRUD_NONE` — lia itens, custo médio e o ledger de movimentos. Junto: a guarda de deriva do `hojeISO` só via `function hojeISO` e deixou passar três cópias em forma arrow, duas delas em UTC (etiqueta de validade e desligamento). ⚠️ **Enquanto o edge não receber o `.zip`, a API local continua servindo o estoque sem checar permissão e a etiqueta impressa à noite continua saindo com um dia a mais de validade.** Sem `.exe` novo.
- **Etiqueta que vira perda baixa o estoque + guarda do ciclo da etiqueta:** **sem migration**. `EtiquetaValidadeModule` e `DesperdicioModule` são **EDGE_CORE** → **`.zip`**. A perda gravava o desperdício sem movimento de estoque e com quantidade "1" fixa; passa pelo `DesperdicioService` (custo, saída e consumo FEFO do lote), com a quantidade informada por quem registra. Etiqueta já consumida ou já perdida não aceita mais perda nem finalização, sob trava de linha. O controller passa a respeitar o pacote de permissões. ⚠️ **Front e back mudam juntos** (o botão de perda passou a pedir a quantidade). ⚠️ **Enquanto o edge não receber o `.zip`, a perda de etiqueta na loja continua sem baixar estoque.** Sem `.exe` novo.
- **Produção não baixa mais embalagem de delivery:** **sem migration**. `ProducaoModule` é **EDGE_CORE** → **`.zip`**. As linhas `somente_delivery` da ficha eram puladas pela venda mas não pela produção: produzir baixava a caixa do estoque e somava o custo dela no item produzido (R$ 7 em vez de R$ 2 no teste). ⚠️ **Enquanto o edge não receber o `.zip`, a produção feita na loja continua consumindo embalagem e inflando o custo do produzido.** Sem `.exe` novo.
- **Alerta de estoque por loja + compras escopadas por loja (migration 249, NÃO cloud-only):** `JobsModule`, `EstoqueModule`, `ComprasModule` e o gateway de tempo real rodam no edge → **`.zip`**. Em rede com várias lojas, a loja não via alerta nenhum (o alerta era um por empresa, sem unidade); agora nasce um por loja, e o KDS só toca o alerta da própria loja. Compras filtram a loja em listar, abrir, sugerir, remover e receber. Sem efeito em rede de loja única. Sem `.exe` novo.
  ⚠️ **Ordem de deploy:** a mig 249 troca o índice único de `alerta_estoque`. Não adiciona coluna (sem 42703), mas **sem ela o alerta da segunda loja é descartado em silêncio** em rede multi-loja (o índice antigo barra e o insert tem `onConflictDoNothing`). **Nuvem antes do merge.**

- 🔴 **CMV real: compras entram, estoque inicial é a véspera, fechamento com hora configurável (migration 250, NÃO cloud-only):** `EstoqueModule` e `JobsModule` rodam no edge → **`.zip`**. As compras feitas pela lista (motivo `compra`) não entravam no CMV, o estoque final era um dia recém-começado e o estoque inicial contava o 1º dia duas vezes. `empresa.snapshot_hora` (padrão 06:00, editável pelo presidente no Financeiro). Sem `.exe` novo.
  ⚠️ **Ordem de deploy — CRÍTICA:** a mig 250 **adiciona coluna em `empresa`**, que é lida em praticamente toda requisição. Sem ela na nuvem, **a API inteira responde 42703**. **Nuvem ANTES do merge.**
- **Desperdício e ponto de baixa com permissão própria + rastro de ponto e quem (migrations 251 e 252, NÃO cloud-only):** `DesperdicioModule`, `EtiquetaValidadeModule` e `EquipamentoModule` rodam no edge → **`.zip`**. Permissão nova `desperdicio` (gestão ligada; execução só se o presidente liberar); tipo novo de equipamento `ponto_baixa`; o desperdício grava o ponto e quem registrou. **`.zip` obrigatório para o lado que sobe:** o filtro de tipo do `equipamento` no `sync-daemon.mjs` ganhou `ponto_baixa`. Sem `.exe` novo.
  ⚠️ **Ordem de deploy:** a mig 251 adiciona colunas em `desperdicio` (42703) e a **mig 252 grava a permissão nos perfis existentes** — sem ela, a gerência perde o registro de desperdício no deploy. **As duas na nuvem antes do merge.** ✓ 251 aplicada 16/09.

- 🔴 **Estoque por loja — fase A: todo movimento grava a loja (migrations 253 e 254, NÃO cloud-only):** o ledger é gravado no edge e na nuvem → **`.zip`**. `movimento_estoque.unidade_id` + gatilho que resolve a loja pela origem. As leituras ainda não mudam. Enquanto o edge não receber o `.zip`, os movimentos que ele envia chegam sem a coluna — **a nuvem resolve a loja deles pelo gatilho**. Sem `.exe` novo.
  ⚠️ **Ordem de deploy:** **253 antes do merge** (adiciona coluna usada em `select()` completo → 42703). **254 depois da 253**, pode rodar a qualquer momento e de novo sem efeito colateral.

- 🔴 **Estoque por loja — fase B1: saldo, lote, snapshot e CMV por loja (migrations 255 e 256, NÃO cloud-only):** o job de snapshot e as leituras de estoque rodam no edge → **`.zip`**. Sem `.exe` novo.
  ⚠️ **Ordem de deploy:** **255 e depois 256, as duas ANTES do merge** (sem a 256 o CMV soma o snapshot antigo sem loja com o novo por loja). No edge, o `.zip` aplica as duas na ordem.

- 🔴 **Estoque por loja — fase B2: custo médio, mínimo e dias de segurança por loja (migrations 257 e 258, NÃO cloud-only):** tabela nova `item_estoque_unidade` sincronizada nos dois sentidos → mexe em **`sync-config.ts` e `edge/sync-daemon.mjs`** (`PUSH_TABLES`) → **`.zip` e `.exe`**.
  ⚠️ **Ordem de deploy:** 257 e 258 já aplicadas na nuvem antes do merge. No edge, o `.zip` aplica as duas; enquanto o edge não atualizar, ele não envia a tabela e pondera o custo no cadastro (comportamento antigo) — sem erro, só sem separação até o `.zip`.

- 🔴 **Sync: reconciliação pós-atualização + fim do pingue-pongue + descarga antes da reinstalação (migration 259, NÃO cloud-only):** tocou **`sync-daemon.mjs`, `sync-reconciliacao.mjs` (novo), `instalar-tudo.ps1`** e o push da nuvem → **`.zip` e `.exe`**. Reproduzido de ponta a ponta (loja 1.29.0 → atualização): sem isto a primeira atualização **apaga na nuvem** a conferência da compra, o vencimento e a hora da contagem, e a loja fica sem o histórico de lote, o código do lote, a exclusão de ingrediente e o valor bruto do pedido.
  ⚠️ **Ordem de deploy:** a **259 pode ir a qualquer momento** (sem a marca de sessão o gatilho age como antes) — aplicar na nuvem já, porque sozinha ela já interrompe o pingue-pongue das lojas atuais. O código da nuvem sobe no merge (autodeploy).
  ⚠️ **COMO ENTREGAR ÀS LOJAS NA 1.29.0 — `.exe`, não `.zip`:** o `.zip` é aplicado pelo `atualizar.ps1` JÁ INSTALADO, e o da 1.29.0 aborta em "Parando serviços" (o fix #457 não está nele). O `.exe` roda o instalador novo, que primeiro **descarrega** o que só existe na loja (`sync-daemon --descarregar`) e só então reinstala limpo; se a descarga falhar (sem internet, nuvem fora, linha recusada), **reinstala sem apagar o banco** e a reconciliação completa os dados. Log em `logs\descarregar.*.log`. Recomendado: uma loja primeiro.
  ℹ️ No edge, as migs 236 e 239 são puladas (tocam `whatsapp_template`, cloud-only) — o runner já tolera (42P01), sem efeito.
- 🔴 **Pausa por falta de estoque por loja (migrations 260 e 261, NÃO cloud-only):** tabela nova `produto_pausa_estoque` sincronizada nos dois sentidos → mexe em **`sync-config.ts` e `edge/sync-daemon.mjs`** (`PUSH_TABLES`) → **`.zip` e `.exe`**. O cardápio e o esgotamento rodam no edge.
  ⚠️ **Ordem de deploy:** **260 e depois 261, as duas ANTES do merge** (tabela nova lida pelo cardápio). Enquanto o edge não receber o pacote, ele segue pausando pelo campo antigo do produto, que a nuvem passa a manter como "pausado em todas as lojas".

- 🔴 **Sync: exclusões e edições sem carimbo sincronizam; complementos e pagamento dividido entram no sync (migration 262, NÃO cloud-only):** tocou **`sync-daemon.mjs`, `sync-reconciliacao.mjs`, `sync-config.ts`** e o push da nuvem → **`.zip` e `.exe`**. Enquanto a loja não recebe o pacote, a exclusão feita nela não sobe e a exclusão feita na nuvem não desce (o comportamento de hoje); a nuvem já aplica as duas regras no deploy.
  ⚠️ **Ordem de deploy:** **262 ANTES do merge** (tabela `sync_exclusao` lida pelo push/pull). Depende da 259 (já aplicada).

- 🔴 **Sync: carga inicial sem perda e rápida + relógio vigiado:** **sem migration**. Tocou **`sync-daemon.mjs`** (pull em conexão reservada e em lote, fila de órfãos, push da instalação nova, medição do relógio) e a nuvem (registro aberto fora da janela; selo no console) → **`.zip` e `.exe`**.
  ℹ️ **Depois que TODAS as lojas estiverem no pacote novo:** ligar `SYNC_REQUIRE_SIG=true` no serviço `regem-api` do Dokploy (aba Environment e um novo Deploy; push sem assinatura passa a ser recusado — item da auditoria de segurança). Antes disso, uma loja antiga que não assina pararia de subir dados.

- **Pull por loja (CLOUD-ONLY, sem migration):** o servidor local de uma empresa com MAIS DE UMA loja passa a baixar só o transacional da própria loja (cadastro e configuração continuam inteiros). É tudo no backend da nuvem (`sync-config.ts`/`sync.service.ts`) → **autodeploy, sem `.zip`/`.exe`**. O daemon não muda.
  ℹ️ O que já foi baixado antes fica no banco da loja (não é apagado); é inofensivo e some numa reinstalação limpa. Empresa de uma loja: nada muda.

- 🔴 **Sync P0: exclusão vence, estado do edge, expurgo e reinicialização (migrations 263, 264 e 265, NÃO cloud-only):** tocou **`sync-daemon.mjs`** (rebobinar e pedir restauração) + nuvem → **`.zip` e `.exe`**. A parte da nuvem (exclusão vence, `edge_status`, expurgo diário) vale no deploy; a da loja, no pacote.
  ⚠️ **Ordem de deploy:** as três migrations são **aditivas e independentes do código** — podem ir para a nuvem antes. A 264 cria `sync_marcador`, `edge_status` e `sync_fila`; a 265 faz a primeira limpeza. ⚠️ Em base grande, os índices da 263 devem ser criados com `CREATE INDEX CONCURRENTLY`, linha a linha.

- 🔴 **Sync — desempenho (sem migration nova; usa a 264):** tocou **`sync-daemon.mjs`** (carona de comandos/atualização na batida, batida antecipada condicional, espalhamento e recuo) e a nuvem (marcador no pull, compressão) → **`.zip` e `.exe`**. A parte da nuvem vale no deploy; a da loja, no pacote.
  ℹ️ Medido: pull ocioso de 56 para 8 transações e de 40 ms para 6 ms; 1ª carga de 7,48 MB para 887 KB. Dependência nova no backend: `compression`.

- 🔴 **Sync — robustez (sem migration nova; usa `sync_fila` da 264):** tocou **`sync-daemon.mjs`** (transação na aplicação, filas em tabela, limpeza do escopo, trava de relógio) e a nuvem (trava do push no banco) → **`.zip` e `.exe`**.
  ℹ️ Na primeira execução após o pacote, o servidor local apaga o transacional de OUTRAS lojas (só em empresa com 2+ lojas e com `EDGE_UNIDADE_ID` definido).

- **Trava do envio por linha (migration 266, NÃO cloud-only):** só backend da nuvem → **autodeploy**; o daemon não muda (não precisa de `.zip` por causa disto).
  ⚠️ **Ordem de deploy:** 266 aditiva, pode ir antes do código.

- 🔴🔴 **Impressão: o worker do servidor local volta a imprimir + roteamento por loja e por máquina + espera longa do agente (migration 267, NÃO cloud-only):** tocou **`edge/impressao-daemon.mjs`, `edge/impressao-fila.mjs` (novo), `edge/sync-daemon.mjs`** (teste de impressora só da própria loja) e **`edge/print-agent.mjs`** → **`.zip` e `.exe`**, e a nuvem (fila, espera longa, ACK que aprende a máquina, limite por dispositivo) → autodeploy.
  🚨 **A 1.29.0 NÃO imprime pela fila local:** a consulta de reserva do worker falha em todo ciclo (`coluna c.criado_em não existe`, desde o #436). Nas lojas com servidor local, nada da fila sai sozinho (cupom, produção, etiqueta, fiscal, teste). Confirmação na loja: `C:\regem-edge\backend\logs\RegemEdgeImpressao.err.log`. **Por ser loja 1.29.0, entregar pelo `.exe`** (o `.zip` pelo `atualizar.ps1` da 1.29.0 aborta — ver item da mig 259).
  ℹ️ **Agente de impressão (lojas em modo nuvem):** o `print-agent.mjs` novo precisa ser copiado para a pasta do agente nos caixas (não vem pelo `.zip` do edge). Agente antigo continua funcionando contra a nuvem nova (rota `GET` mantida), só sem espera longa e sem o roteamento por máquina. Opcional no `.env` do agente: `AGENTE_MAQUINA` (padrão: nome do computador) e `AGENTE_IMPRESSORAS` (lista fixa separada por `|`, se o `Get-Printer` falhar).
  ℹ️ Medido: do insert ao papel em 12–46 ms (servidor local e espera longa); agente parado faz ~2 requisições/min (antes ~20); 10/10 jobs USB de cada caixa na máquina certa (antes 20 de 30 erradas); ACK perdido não reimprime.
  🔴 **Roteamento por loja na CRIAÇÃO do job (sem migration):** em empresa com 2+ lojas, o destino do produto/setor/opção, a "impressora única", o KDS por etapa, a DANFE e a etiqueta de validade escolhiam impressora de QUALQUER loja (reproduzido: a venda da loja B saía no forno da loja A; produto com destino nos dois fornos imprimia nas duas lojas). Agora só equipamento da loja da venda ou sem loja; setor de outra loja vira o setor de mesmo nome desta loja (sem equivalente → impressora padrão). A DANFE sai numa impressora só (a do cupom da venda). Roda no edge → vai no `.zip`. Empresa de uma loja: sem mudança.
  ℹ️ **Migration 268 (reimpressão avisa na hora):** o gatilho `trg_impressao_nova` passa a avisar também quando o job volta a `pendente` pronto para sair (reimprimir / "Imprimir em…"). Independente do código, pode ir a qualquer momento.
  ℹ️ **Migration 265 corrigida:** o `delete from edge_heartbeat` ganhou guard (tabela só-nuvem) — no edge o arquivo inteiro era pulado. Na nuvem não precisa reaplicar.
  ℹ️ **CI:** monta um banco com TODAS as migrations do zero (como o instalador, `EDGE_MODE=true`) e roda os testes de fila e roteamento contra ele — migration que quebra instalação nova passa a barrar o CI.
  🔴 **Uma fila por impressora + disjuntor (sem migration):** worker do servidor local e agente dos caixas atendiam TODAS as impressoras numa fila só — medido: via da cozinha 77 s atrás de três cupons de um caixa desligado. Agora cada impressora anda sozinha (0,3 s no mesmo cenário), a que não responde fica "fora do ar" 30 s→5 min e os jobs dela voltam à fila sem gastar tentativa; conexão com espera de 3 s (separada dos 8 s de envio).
  🔴 **Comandos remotos por servidor local (migration 269):** `edge_comando` era por empresa — com duas lojas, só o primeiro servidor recebia o comando (**inclui o ROLLBACK da distribuição** e o "testar impressora"). Agora uma linha por servidor, com `dados`.
  🔴 **DANFE de nota emitida na nuvem para loja com servidor local passa a sair (comando `imprimir_danfe`)**, e a DANFE agora traz o **QR Code desenhado** (antes, o endereço como texto).
  ℹ️ **Estado de cada impressora (migration 269, `impressora_status`):** última impressão certa / sem responder no painel de Equipamentos e na saúde enviada ao console. **Acentos por impressora** (`equipamento.codepage`: CP860/CP850; padrão sem acento). **Aviso** de produto cujo setor não existe na loja. Escolha manual de impressora (terminal do PDV, "Imprimir em…", ordem de produção) **recusa impressora de outra loja**.
  ℹ️ Tocou `sync-daemon.mjs` (comando DANFE + saúde), `impressao-daemon.mjs`, `impressao-fila.mjs`, `escpos.mjs`, `print-agent.mjs` → **`.zip` e `.exe`** (o agente dos caixas precisa ser copiado à mão). Front `/equipamentos` e o resto da nuvem → autodeploy.
  🔴 **Impressão criada na NUVEM para loja com servidor local agora sai (sem migration; usa a 269):** etiqueta de validade, ordem de produção e via de etapa do KDS iam para a fila da nuvem, que ninguém lê nessas lojas (reproduzido: etiqueta ficava pendente para sempre) — agora vão por comando `imprimir` ao servidor da loja. Vias de produção de venda feita na nuvem não são mais gravadas na nuvem (o servidor local gera as dele; com agente instalado junto saíam em dobro).
  ℹ️ **Ajustes medidos/confirmados:** DANFE, etiqueta e teste com 1 via (antes seguiam as N vias da impressora — medido 3); impressora desativada não imprime mais o que ficou na fila (erro "impressora desativada"); reimprimir zera as tentativas; espera longa do agente faz 2 consultas por espera em vez de 6 (contador de avisos, sem girar no mesmo milissegundo); painel da nuvem mostra estado e fila parada das impressoras de loja com servidor local (saúde do servidor); "testar impressora" só na clicada; devolução só por quem reservou; memória do agente só acrescenta linha (`.impressos.log`).
  ⚠️ **Ordem de deploy:** a **267 antes do merge** — o `select()` completo de `equipamento` passa a ler `agente_maquina` (sem a coluna, 42703 em toda tela de equipamentos/impressão). Aditiva. A **268** a qualquer momento. A **269 antes do merge** — o `select()` de `equipamento` também lê `codepage`.

- 🔴🔴 **API do servidor local — análise com a API real (sem migration):** backend roda no edge → **`.zip`**; tocou `edge/sync-daemon.mjs` → **`.exe`** também. Reproduzido e corrigido:
  - a **API da loja CAÍA** a cada mudança de status de pedido do cardápio próprio com WhatsApp oficial (rejeição sem tratamento + tabela só-nuvem). `main.ts` ganhou rede de segurança do processo; o aviso de status no edge passa a ser **pedido à nuvem** (`POST /delivery/aviso-da-loja`) — resolve também o aviso pelo n8n, que no edge não tinha a integração da loja;
  - **via da cozinha não saía** em impressora "da rede" (sem loja) — vale na nuvem também;
  - **cancelar venda sempre falhava** ("Abra o caixa") com caixa aberto no terminal; **estorno de caixa parcial e sem forma** (pagamento dividido);
  - **nível `atendente` inexistente** (back e front): operador de caixa com PDV levava 403 no caixa e não via o painel de caixa do delivery, e supervisão/execução **cancelavam venda e removiam item sem liberação** (trava nunca disparava);
  - 500 sem log local; `/impressao/avisos-roteamento` 500 (coluna inexistente, erro do #541); `/edge/telemetria` 500 no edge; mDNS com nome fixo; PDF do ponto com competência crua; consulta concorrente na mesma conexão no sync-daemon.
  - **2ª rodada (varredura das 383 rotas de escrita, loja e nuvem):** corpo vazio **desligava configurações** (desbloqueava o acesso do técnico, desativava forma de pagamento, tirava liberações, mudava o totem) — agora 400; "salvar chave" do Cardápio Web levava a loja de **produção para sandbox**; fechar caixa sem valores fechava como "contado R$ 0"; comanda sem loja; PIX prioritário trocado em silêncio; TEF vinculava comanda de outra empresa; dado malformado virava 500 (agora 400 com aviso no log). Resultado: 0 erros 500 nos dois modos.
  ⚠️ **Ordem de deploy:** nenhuma migration. A nuvem precisa estar no ar com esta versão para o edge novo pedir os avisos (rota nova); edge antigo segue como antes. Compatibilidade verificada: edge novo com nuvem sem a rota → 404 → cai no envio local na hora.

- **Importar clientes da Anota Aí por Excel ou CSV (migration 271, NÃO cloud-only):** Clientes → Importar contatos aceita `.xlsx` e `.csv` (além do `.vcf`; leitor de Excel próprio, sem dependência nova; PDF e `.xls` antigo recusados com instrução); lê as três listas da Anota Aí (ativos, inativos, potenciais), grava só os NOVOS (quem já existe no Regem fica intocado) com a procedência em `cliente.importacao`, e cria os públicos "Anota Aí · ativos/inativos/potenciais" e "Importados" no CRM e nas campanhas. ⚠️ A Anota Aí corta a exportação em 10.000 linhas (inativos: 13.290 no painel, 10.000 no arquivo). O CRM/campanhas são da nuvem (autodeploy); `cliente` sincroniza → o servidor local precisa da coluna → **`.zip`** (sem `.exe`).
  ⚠️ **Ordem de deploy:** mig 271 na NUVEM **antes do merge** (o `select()` completo de `cliente` passa a ler `importacao` → 42703 em toda tela de clientes sem ela).

- 🔴🔴 **Delivery: pedido de marketplace não se perde + código e retirada da 99Food + fallback da nuvem (sem migration):** pollers/webhooks e o fallback são da NUVEM (autodeploy). O `delivery.service` (status-back da 99, mensagem do código) e as telas de Retirada/detalhe também rodam no servidor local → **`.zip`** (não tocou `edge/`/instalador → sem `.exe`).
  - **código de entrega própria da 99 recusado** (campo `takeaway_code` → o certo é `delivery_code` numérico, doc oficial); a mensagem da 99 aparece na tela;
  - **retirada da 99 concluída** por `/order/order/finish` (prazo da 99: 12/10/2026) e código de retirada no card; entrega pela 99 não recebe mais `delivered`;
  - **nenhum pedido perdido em falha passageira:** iFood/Open Delivery só reconhecem o que gravou, Anota Aí grava antes de aceitar, a 99 recebe `errno 1` para reenviar, o Cardápio Web não avança o cursor com falha (reproduzido: Anota Aí aceitava no canal e não gravava; iFood perdia o pedido);
  - **fallback da nuvem** deixa de aceitar pedidos no lugar da loja (olhava só `edge_heartbeat`, gravada a cada 30 min; e agia até em loja sem servidor local — reproduzido).

- 🔴🔴 **Atualização, rollback e instalador seguros (migration 270, cloud-only):** tocou `edge/*` (atualizar, reverter, verify/sign, publicar, package, instalador, sync-daemon) → **`.zip` e `.exe`**. Reproduzido e corrigido:
  - **toda atualização por `.zip` falhava em loja protegida** (padrão): as migrations recebiam a conexão cifrada `enc:…` e o script revertia. O `apply-all-local` passou a decifrar sozinho (testado numa loja simulada com `.env.local` cifrado). ~~Por isso até o `atualizar.ps1` antigo (1.29.x) consegue aplicar este `.zip`~~ — **errado (ERR-110):** o script da 1.29.x aborta antes, em "Parando serviços"; a simulação não tinha a dependência entre os serviços;
  - o `.zip` ia **sem dependências** e a loja rodava `npm ci`, que **apaga o `node_modules` antes**: sem internet, a loja ficava fora do ar. Agora vai `node_modules.tar` no pacote (+0 MB perceptível: 27,5 MB no total);
  - **troca e rollback do conjunto inteiro** (dist, dependências, app, scripts, migrations, manifesto, scripts do edge) por renomear pastas, montando a versão nova ao lado com a loja operando; **saúde de verdade** (`/ping` na versão nova + serviços de pé, de novo 30 s depois); rollback automático testado com versão que cai no boot (voltou saudável em 38 s);
  - **assinatura passa a valer:** `update-pub.pem` vai no pacote; com a chave instalada a assinatura v2 (com validade) é **obrigatória**, independente do `EDGE_REQUIRE_SIGNED_UPDATE=false` gravado pelos instaladores antigos (o instalador não grava mais). O console **só publica release com as duas assinaturas conferidas**;
  - **distribuição escalonada:** percentual, lojas piloto, pausar e recolher por release; a loja recebe a MAIOR versão liberada para ela; o console mostra quantos servidores já estão em cada versão;
  - **instalar agora ou agendar**, com trava de operação (caixa aberto / pedido em produção) e aviso de versão revertida/recolhida; a faixa de aviso leva à tela Servidor (não instala mais com um clique); a **barra de progresso volta a funcionar** (o status tinha BOM e a API não lia);
  - reverter volta também o `APP_VERSION`; backups cifrados (DPAPI), só os 2 últimos; senha do banco fora do log; ferramentas da distribuição fora do pacote; `.zip` no padrão ZIP; cópia final cifrada do banco antes do `-Limpar`; limite das tarefas 45 min.
  ⚠️ **Ordem de deploy:** **migration 270 na NUVEM antes do merge** (o console lê as colunas novas; o update-check tolera a ausência). **Publicar o próximo `.zip` em 2 passos:** `publicar.ps1 -Versao X` → subir → `publicar.ps1 -Versao X -SoAssinar -Url <url>` → colar as 3 linhas no console. **Transição:** ~~a loja na 1.29.x aplica este `.zip` com o script antigo~~ — **errado (ERR-110):** o script da 1.29.x aborta em "Parando serviços". A loja na 1.29.x sobe pelo **`.exe`** (que na mesma máquina mantém certificado e configuração); a partir da 1.30.0, tudo pelo fluxo novo de `.zip`.

> **OSRM Fase 0/1 (#417) é CLOUD-ONLY** (rota no rastreio do cliente + backend por autodeploy) — **NÃO** entra no `.exe`/`.zip` do edge; sobe por autodeploy. Precisa de `OSRM_URL` no `regem-api`.

> **Épico trava anti-clone + suporte + self-service C&O é CLOUD-ONLY** (backend + front por autodeploy) — **NÃO** entra no `.exe`/`.zip`. Frentes: cadeado no console /distribuicao; suporte com "acesso total" opcional (presidente concede em config/acessos); self-service do C&O em /servidor (cadastra app autenticador); **trava anti-clone ON por padrão após a 1ª instalação**. Precisa da **migration 224** na nuvem (`empresa.suporte_acesso_total`). _(E — nuvem→edge de suporte — adiada.)_

Cortar quando o gestor pedir: `build-release.ps1 -Versao X.Y.Z` de worktree off `origin/main` (que já terá o #416 + o branch mesclado).

## App do entregador (APK — fora do edge)

O app entregador **não** é `.exe`/`.zip` do edge — é **APK de instalação direta** (AAB/Play adiado "até estar mais completo"). Última versão na Play = `0.1.0` (versionCode 7). Acumulado desde então:
- **Localização em 2º plano (#419):** `getPositionStream` + foreground service → envia a cada 10s com a tela apagada; manifest += `ACCESS_BACKGROUND_LOCATION`/`FOREGROUND_SERVICE(_LOCATION)`.
- **Rota OSRM no mapa in-app (#427):** "Ver rota" desenha a NOSSA rota (OSRM) num `flutter_map` + ETA; botão "Navegar" abre Waze/Maps p/ a voz. Consome `POST /entregador/pedido/:id/rota` (#426, cloud/autodeploy).
- **Ganhos estimados (#430):** ao confirmar a entrega com código, a taxa (real/por entrega ou fixa, pelo perfil) já entra em "Meus ganhos estimados" (inclui 'entregue' pendente de conferência); cancelamento no atendimento abate sozinho. Backend `ganhos()` (cloud/autodeploy) + rótulo no app.
- **Visual moderno + marca (`+14`):** tema Regem coeso (Material 3, ouro/navy), monograma **R.O. em órbita**, nome "Regem / ENTREGADOR" no login e no topo; só layout.
- **Fila + máquina de estados do botão (Frentes 2b/2d, `+15`):** o botão vira `Entrar na fila` (geofence ~150m) → `Nº da fila` → `Procurar pedido` (só o 1º da fila) → `Iniciar entrega(s)` (roteiriza + avisa o 1º cliente) → `em entrega` (roteiro). **Scan do 1º da fila = modo carrinho** (reserva no batch, sem teto — o lote é alvo, não trava); fora da fila despacha na hora (retrocompatível). **Alerta de pronto:** som + haptic + banner quando surge pedido pronto e eu sou o 1º. Consome os endpoints de fila (cloud). ⚠️ **Push em 2º plano (tela apagada) = follow-up (FCM/Firebase).**

- **Código de entrega do iFood/99 — o servidor decide, nada some calado (`+16`, 29/09/2026):** o backend passa a dizer como cada pedido se conclui (`modoEntrega`, `codigoDoCanal`, `conferencia`) e o app obedece (mantém a dedução antiga pelo `raw` para servidor antigo). Escanear o cupom de um pedido em rota **abre o pedido já no campo do código**; o campo diz de quem é o código ("Código de entrega do iFood"/"da 99"), só dígitos. **Sem internet** (decisão do dono): **iFood não finaliza** — o código só é conferido online, na hora; **99 guarda** e confere quando o sinal volta; código da loja segue pelo hash. A fila offline **não descarta mais recusa calada** (`{valid:false}` e 4xx viram aviso ao entregador, o pedido segue em rota — LIC-073/LIC-039); o pedido guardado aparece "Aguardando confirmação". **Plano B da 99:** localizador do pedido (toque para copiar) + botão "Abrir página de entrega da 99". Backend (nuvem, autodeploy): pedido de marketplace nunca cai no código de 4 dígitos do Regem; fila/procurar/próxima saída não puxam pedido que o entregador do iFood/99 leva; scan desse pedido é recusado com o motivo. ⚠️ Um trecho vai também no `.zip` da loja (ver Acumulado): a confirmação por código confere o estado do pedido ANTES de chamar o canal.

**Build de teste `0.1.0+15`** (03/09) para sideload em **`app-entregador/build/app/outputs/flutter-apk/app-release.apk`** (~65 MB, **release assinado com chave de debug** → instala direto; se não instalar por cima do anterior, **desinstalar** o app antes). **Convenção:** o APK fica no caminho padrão de build do Flutter — `app-entregador/build/app/outputs/flutter-apk/` (`app-release.apk` = último build) — **não** copiar pra Downloads nem criar pastas novas. **Play/AAB** só quando o app amadurecer (aí wire do `upload.jks` no `build.gradle.kts` + bump do versionCode).

> **Épico delivery-fila (Frentes 1–4) — lado NUVEM é autodeploy** (rastreio `/r/[token]` sem "Você"/"Parada X-Y" + casinha; fila do atendente em `/delivery`; ciclo/tempo por entrega; relatórios `/delivery/relatorios`; **fix do "Lote/entregador"** que voltava sozinho pra 2). **NÃO** entra no `.exe`/`.zip`. Precisa da **migration 223** na nuvem (`entregador_fila` + `pedido_externo.reservado_em`) — sem ela os endpoints de fila dão erro.

## F1/F2/F3 — ✅ cortado no 1.24.0 (31/08)

Programa **Gestão de Frota Edge** (`docs/plano-frota-edge.md`) — mesclado e **empacotado no 1.24.0**:
- **F1 — saúde da frota (#397/#398):** `sync-daemon.mjs` enriquece o heartbeat (`coletarSaude`/`statusServicosEDisco`/`fpEdge` + unidade). → **`.zip` + `.exe`** (tocou `sync-daemon`). Cloud: **migration 219** (`edge_heartbeat` += `unidade_id`/`fingerprint`/`saude`) — _aplicada na nuvem._
- **F2 — impressão por unidade (#401/#402):** `impressao-daemon.mjs` + processadores escopados por `EDGE_UNIDADE_ID` (matriz não imprime em filial). → **`.zip` + `.exe`** (tocou `impressao-daemon`). Cloud: só código.
- **F3 — trava de instalação anti-clone (#403/#404/#405):** `instalar-tudo.ps1` trata `reauthRequired` (2FA e-mail/TOTP) e move o edge rotacionando o token. → **`.exe`** (instalador). Cloud: **migration 220** (`ativacao` += `reauth_*` + `reautorizacao_edge`) — **⚠️ aplicar na nuvem** (código já deployado lê essas colunas). Console em `/frota` (autodeploy).

> Empacotado no **1.24.0** (abaixo). Migrations: **219 (F1)** e **220 (F3)** aplicadas na nuvem (31/08).

## Release anterior: `1.29.0` — cortada (03/09/2026), **.exe COMPILADO** ✅

`.exe` completo (**88 MB**) em `backend/edge/Output/RegemEdgeSetup.exe`, cortado de worktree off `origin/main` (`b0b2725`), preflight **"TUDO OK"**. Empacota tudo que estava acumulado + **2 fixes de incidente** (edge quebrava na instalação/operação):

- **Tratamento de erros no edge — Blocos 4/5 (#443):** sync push keyset composto `(cursor, id)` (fim da perda silenciosa) + reenvio linha-a-linha/dead-letter; handlers `unhandledRejection`/`uncaughtException` nos 3 daemons + NSSM `AppExit/AppThrottle/AppRestartDelay`; ACK do `print-agent` com retry.
- **Seed de cursor no restore + log carimbado (#444):** `sync-daemon.mjs`.
- **Robustez de impressão P0–P4** (claim/lease **mig 221**, já na nuvem) + **reimpressão QR (#416)**.
- 🔴 **FIX mig 222 (#445):** `delete from entregador_localizacao` ganhou guard `if exists` — a tabela é **cloud-only** e não existe no edge; o delete direto **ABORTAVA toda a instalação** (`42P01`).
- 🔴 **FIX backend ipv4first (#446):** `setDefaultResultOrder('ipv4first')` no `main.ts` — o backend não resolvia `api.dmsregem.com` no serviço Windows (IPv6 não rota) → quebrava a validação de licença. Mesmo fix que o `sync-daemon` já tinha desde a 1.22.

**Sem migration nova na nuvem** (222/223 já aplicadas; 221 já aplicada; ipv4first é código). O `.exe` reinstala limpo + re-sync. `.zip` (`publicar.ps1`) opcional para testar update por zip.

> **⚠️ Notas de corte (aprendido no 1.29.0):** (1) o `next build` do release **PENDURA no ambiente automatizado** por estado acumulado (processos/locks zumbis) — um **restart do PC limpa** e o build roda; NÃO é limite headless. (2) ISCC (Inno CLI, compila o `.exe` sem GUI) em `C:\Program Files\Inno Setup 7\ISCC.exe`. (3) O `bundle/` (node/pgsql/nssm, **975 MB**) **NÃO está no git** → no worktree usar **junction** de `C:\Regen\backend\edge\bundle` (senão o `.exe` sai ~16 MB SEM os binários — o `.iss` usa `skipifsourcedoesntexist` e pula em silêncio). Remover a junction com `.Delete()`/`rmdir` (NÃO recursivo) antes de apagar o worktree, senão apaga o bundle real.

## Última release: `1.26.0` — cortada (01/09/2026), **.exe COMPILADO** ✅ (SNAPSHOT)

**Restore por SNAPSHOT (arquivo)** substitui a paginação linha-a-linha (#411) — decisão do
gestor: o page-by-page não carregava local e era frágil (502/FK/cursor).
- **Nuvem (F1):** `GET /sync/snapshot` (escopo por tenant do token) streama todo o
  transacional da loja como **NDJSON gzip opaco** (Cloudflare-safe: `/sync/` no skip +
  stream escapa do 524). Deploy por **autodeploy** no merge.
- **Edge (F2):** `restaurarSnapshot()` baixa o arquivo e carrega numa **transação com FK
  desligada** (`session_replication_role=replica`) — sem ordem pai/filho, sem "sem pai (FK)";
  só commita com o `__fim`. O gatilho do restore chama **só** o snapshot (paginação removida).
- **`.exe`** = dist 1.24 (web.tar/backend íntegros) **+ daemon novo** + version 1.26.0;
  preflight OK; compilado no Inno (88 MB). Sem migration. **F1 precisa estar deployado** na
  nuvem antes de reinstalar/disparar (autodeploy).

## Release anterior: `1.25.0` — cortada (01/09/2026), .exe compilado

Fix do **restore** que destravou o edge (incidente potitjf, ~1 semana sem testes): o edge
ficava com snapshot velho — o transacional recente (pedidos ativos, vendas de hoje) não
descia; `Restaurar` imprimia "solicitada" e **nunca puxava**.
- **Causa (#409):** o restore fazia `push` (upload) **ANTES** de baixar → com a nuvem em 502
  + fila grande, segurava o download; e usava `restore_cursor` **adiantado** → concluía com 0.
- **Fix:** restore **baixa primeiro** (push best-effort no fim) + **sempre completo** (desde
  1970; o servidor limita à janela `mirror_dias`=60) + **log por página** (nunca mais cego).
- Só mudou `sync-daemon.mjs` → dist = 1.24.0 **+ daemon novo** (web.tar/backend idênticos).
  O `build-release` travou no `next build` (hang conhecido) → dist montado por
  reaproveitamento + **preflight OK** → `.exe` compilado no **Inno (`ISCC.exe`)** →
  `backend\edge\Output\RegemEdgeSetup.exe` (**88 MB**, AppVer 1.25.0).
- **Cloud:** nenhuma migration. **`.zip` a publicar** (`edge\publicar.ps1`) p/ os demais edges.
- **Trilha 2 (durável):** snapshot em arquivo (`docs/plano-snapshot-restore.md`) — implementado
  no código (não empacotado ainda; será o 1.26.0 após testes).

## Release anterior: `1.24.0` — cortada (31/08/2026), dist VERIFICADO

`build-release.ps1 -Versao 1.24.0` de **worktree off `origin/main`** (`e1c1c52`) — preflight **TUDO OK** (web.tar 26.7 MB c/ next, sync keyset+don't-abort, `version.txt == .iss == 1.24.0`). Dist em `C:\Regen\regem-edge-dist` + `.iss` carimbada. **`.exe` a compilar no Inno** (`backend\edge\regem-edge.iss` → `Output\RegemEdgeSetup.exe`); **`.zip` a publicar** (`edge\publicar.ps1`). **Superset do 1.23** — leva tudo:
- **sync (1.22):** `ipv4first` + `fetchT` retry (rede + 5xx GET) + `causaErro()` — fim do `fetch failed` cego; `reset-restore.ps1`.
- **sync (1.23):** restore acumula FK-órfão entre páginas + varredura final + `restore_progresso`.
- **F1** saúde da frota no heartbeat (#397/#398) — mig **219** (nuvem ✓).
- **F2** impressão por unidade (#401/#402) — matriz não imprime em filial.
- **F3** trava anti-clone + instalador trata re-auth 2FA e-mail/TOTP (#403/#404/#405) — mig **220** (nuvem ✓ 31/08).
- **blindagem** migration-lag (#407): instalar não cai 500 se a migration cloud-only ainda não subiu.

## Estado anterior do edge

- **`1.23.0` — cortada (~30/08):** restore FK-órfão acumulado (restauração de instalação nova conclui).
- **`1.22.0` — cortada (~30/08):** fecha o `fetch failed` (IPv4-first + retry + causa real; `reset-restore.ps1`).
- **`1.21.0` — cortada (29/08):** web.tar+next (RegemEdgeWeb sobe) + pull keyset/don't-abort; **sync ainda batia fetch failed** (corrigido no 1.22 — era IPv6 que o serviço não roteia + socket keep-alive morto).
- **`1.20.0` — QUEIMADA:** build 158 commits atrás + web como pasta (MAX_PATH). Fechada pela disciplina `build-release.ps1` + `preflight-release.mjs`.

## Histórico

| Versão | Data | Tipo | Notas |
|---|---|---|---|
| 1.28.0 | 01/09/2026 | .exe ✅ + .zip (a publicar) | **rebase de seq** (para o flood de "REGRESSÃO" na reinstalação) + **time-box no push** (20s/ciclo → o pull roda e o pedido novo desce) (#414); nuvem (seq) por autodeploy |
| 1.27.0 | 01/09/2026 | .exe ✅ + .zip (a publicar) | **carga do snapshot em LOTE** (500/bloco → restore em segundos, não 10 min) + **push set-based** na nuvem (mata o 502 do upload) + **UI de restore** (barra/progresso/erro) (#413) |
| 1.26.0 | 01/09/2026 | .exe ✅ + .zip (a publicar) | **restore por SNAPSHOT** (arquivo NDJSON gzip por tenant, carga com FK off) substitui a paginação (#411); F1 nuvem por autodeploy + F2 edge no .exe (88 MB) |
| 1.25.0 | 01/09/2026 | .exe ✅ + .zip (a publicar) | fix restore paginado: baixa-primeiro + sempre completo + log por página (#409) — page-by-page ainda não carregava local → aposentado no 1.26 |
| 1.24.0 | 31/08/2026 | .exe + .zip (a compilar/publicar) | F1 saúde + F2 impressão/unidade + F3 trava anti-clone/instalador 2FA + blindagem migration-lag; superset dos fixes de sync 1.22/1.23 (#397–#407); migs 219+220 na nuvem |
| 1.23.0 | ~30/08/2026 | .exe + .zip | restore FK-órfão acumulado (instalação nova conclui) |
| 1.22.0 | ~30/08/2026 | .exe + .zip | fetch failed: IPv4-first + retry (rede + 5xx GET) + causa real; reset-restore.ps1 (#395, #396) |
| 1.21.0 | 29/08/2026 | .exe + .zip | web.tar+next (RegemEdgeWeb sobe), pull keyset+don't-abort, hardening PG; **sync ainda batia fetch failed** (corrigido no 1.22) |
| 1.20.0 | 29/08/2026 | ❌ queimada | build de árvore defasada; web sem next; transacional travado |
| 1.19.0 | — | baseline | último estado bom no origin/main antes da disciplina de build |
