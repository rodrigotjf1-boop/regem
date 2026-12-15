# Plano — app do Mister (Android e iPhone)

Versão 2 · 15/12/2026 · A APROVAR

> Versão 2.1 do plano dos agentes da DMS (mesma numeração das decisões). Público: a DMS; o que a loja vê vai nos textos
> "(exemplo)". Fontes oficiais lidas em 14 e 15/12/2026 (seções 12 e 13). [confirmar] = sem fonte confiável; [proposta] =
> sugestão nossa; [conta] = conta nossa. Protótipo: `mockups/regem-mister-app.html`.

## 0. O pedido do dono (15/12/2026)

Um **app do Mister para Android e iPhone**, além do WhatsApp:

- conversa por texto e **principalmente por áudio**: a pessoa pode conversar só por áudio ou pedir, no meio da conversa, que
  ele escreva um texto específico;
- a resposta no próprio app, com **visualizações, relatórios e gráficos** modernos, amigáveis e didáticos (o WhatsApp
  limita: links, muito texto, sem clique nem navegação);
- um app de IA completo em que quem responde é o **Mister, apresentado como a IA do Regem**: o centro que se liga aos
  produtos DMS, com os acessos e as autorizações dele;
- a pessoa conversa **só com a própria loja (workspace)** e escolhe a unidade quando tem mais de uma;
- **entrada pelo número do telefone + segunda etapa**, que identifica a pessoa e as lojas dela: o mesmo acesso do Mister,
  autorizado pelo telefone do proprietário, ou reconhecendo o aparelho se for preciso;
- **recurso pago à parte**, quando comercializado.

E a regra do mesmo dia: presidente e C&O recebem resultado e fato do negócio, em linguagem de usuário; o que é da DMS
nunca aparece para a loja.

**À tarde, depois do protótipo** ("ela já está boa"), o dono pediu (versão 2, D-AG-88 a D-AG-93): mais ajustes; trocar de
loja também por voz ("quero alternar para a loja do Centro"); relatórios gerais das lojas, como o faturamento de cada uma
e "quantos hambúrgueres vendeu nos turnos de ontem em todas as lojas", com o agregado como opção; relatórios com mais
desenho, clicáveis; e foto e vídeo, como ver o vídeo do banner e editá-lo.

## 1. O que é (D-AG-71)

A recomendada da D-AG-71 (seção 2). A conversa é uma só no app e no WhatsApp: o que foi dito num vale no outro, e cada
resposta tem um destino só.

O app reaproveita o laço do Mister, o escopo de quem pergunta, o mapa do Regem, as propostas com botão e PIN, o áudio, o
plano do gráfico como dado e a base dos apps Flutter do Regem. Ele lê também o que os outros produtos DMS mandam ao Regem
pela ligação de clique, sem mostrar nada da distribuição.

## 2. As decisões (a recomendada primeiro)

| # | A pergunta | Recomendada | A outra |
| --- | --- | --- | --- |
| D-AG-71 | O que é o app | Uma conversa com o Mister (texto e voz), apresentado como "a IA do Regem", com respostas em cartões, gráficos e relatórios. O cérebro é o mesmo Mister do WhatsApp: as mesmas consultas, as mesmas permissões e o mesmo PIN. O WhatsApp continua | Um app de painéis próprios, com o Mister num canto |
| D-AG-72 | Como se vende | Recurso pago à parte, contratado com a DMS fora do app. O app é grátis na App Store e no Google Play e só abre para quem contratou. Dentro dele, nenhum preço, botão ou link de compra | Vender dentro do app (comissão de 15% a 30%) |
| D-AG-73 | Quem paga a IA do app | A DMS, dentro do preço do recurso, com uso justo por pessoa e o Mister escolhendo o modelo mais barato que resolve, como hoje | Cada empresa paga pela chave própria de IA |
| D-AG-74 | Quem entra | Presidente, C&O e gerente, com o Mister ligado e o app contratado. O servidor decide quais empresas e lojas cada um vê. O C&O vê a empresa inteira até existir o C&O de uma loja só (D-AG-61), e o app diz isso | Só o presidente na primeira fase |
| D-AG-75 | Como entra | O número do telefone e um código pelo WhatsApp oficial do Mister (SMS quando não há WhatsApp). Na primeira entrada, o aparelho fica registrado, e a digital ou o rosto do próprio celular abrem o app depois. O código volta em aparelho novo, reinstalação ou 60 dias sem conversa. O PIN do Mister só autoriza ação, nunca abre o app. A voz nunca é senha | SMS como caminho principal |
| D-AG-76 | A voz | Falar e digitar na mesma conversa. "Segurar para falar" por padrão (o corte no meio da fala é a queixa nº 1 do mercado), com "falar sem segurar" como opção. A resposta falada é curta, e o detalhe fica na tela. "Escreve isso" passa a resposta para texto. Primeiro, gravar e mandar (App F2); o modo só voz, em tempo real, vem depois de medir a F2 (App F6). IA de voz pronta "ao vivo", não: ela deixa de fora as consultas e o PIN do Mister | Começar já pelo modo ao vivo |
| D-AG-77 | O aviso no celular | O título sai sem valor em reais e sem dado sensível (regra 4.5.4 da Apple). O número aparece ao abrir, e a pessoa pode ligar o valor no aviso. O piso chega igual ao WhatsApp. Quem decide o que vira aviso continua a IA (regra de 14/12) | O valor no título por padrão |
| D-AG-78 | A ordem | Android primeiro, em Flutter, na mesma base dos apps do entregador e do atendimento; iPhone logo depois, compilado no executor macOS do GitHub (grátis em repositório público), com a conta Apple de US$ 99 por ano. Aviso pelo Firebase (sem custo por mensagem) e pelo serviço da Apple | Os dois juntos |
| D-AG-79 | A base antes do app | Fazer antes, na AG0: a base de segurança do acesso (o detalhe fica no plano da DMS), as instruções do Mister próprias do app e a tela "IA e uso" em linguagem de dono | Fazer junto com o app |
| D-AG-87 | Os métodos que só o app permite | Entram nas fases do app: o bom dia falado, o aviso com gráfico, o toque para ver o porquê, o placar do turno, o número na tela do celular, juntar o que não tem pressa, "você esteve fora" e "o que você abre ensina", com o valor em reais desligado de fábrica na tela bloqueada | Ficam para depois da primeira versão do app |
| D-AG-88 | Trocar de loja | Três jeitos, o mesmo efeito: o seletor do topo (com busca, as favoritas e as recentes primeiro), os atalhos das lojas logo abaixo do topo, e pedir ao Mister por voz ou texto ("quero alternar para a loja do Centro"). Ele troca, mostra "Agora você está na Loja Centro" com "Desfazer", pergunta quando o nome serve a duas lojas e explica quando a pessoa não tem acesso. Uma tela nunca mistura duas lojas sem dizer | Só o seletor do topo |
| D-AG-89 | Perguntar de outra loja sem trocar | Sim: "quanto vendeu a loja Norte ontem?" responde com o nome da loja no topo da resposta e oferece "Ir para a Loja Norte"; a mesma régua de acesso | Só a loja em uso |
| D-AG-90 | O relatório de todas as lojas | "Todas as lojas" como opção ao lado das lojas, só para quem tem acesso a mais de uma (presidente e C&O; o gerente, só nas lojas dele): o total e uma linha por loja, sempre com a comparação na mesma base. "Quantos hambúrgueres vendeu nos turnos de ontem em todas as lojas" responde com a tabela loja × turno e o total | Uma loja por vez |
| D-AG-91 | Relatórios clicáveis | Cada barra, ponto, linha ou cartão abre o próximo nível (todas as lojas → a loja → o turno → o produto → a hora), com o caminho no topo para voltar, "Ver como tabela", o período e a comparação trocados por toque, e o "Por quê?" do Mister. O que não tem próximo nível não parece clicável | Gráficos parados |
| D-AG-92 | Foto e vídeo no app | O app mostra a mídia que o Regem já mostra (os banners do cardápio, a foto do produto, a foto que o cliente mandou no atendimento), por endereço que vence. A pessoa manda foto ou vídeo pela câmera ou pela galeria para o Mister usar. O editor do banner no app (texto, imagem, animação, período, "ao tocar, abre", criar ou melhorar com IA com o preço visto antes) publica só com o toque em "Publicar", a mesma regra da tela do Regem. Vídeo no banner do cardápio só se o cardápio passar a aceitar vídeo [confirmar] | O app só mostra; editar, só no Regem na internet |
| D-AG-93 | Os ajustes do app | Os ajustes de cada pessoa ficam no app e valem em todos os aparelhos dela (guardados no servidor): a loja ao abrir, as favoritas, "Todas as lojas" ao abrir, a conversa (só voz ou voz e texto, segurar ou não, a velocidade e a voz do Mister, o tamanho da resposta), os relatórios (o período e a comparação de sempre), os avisos por assunto e por loja, o horário de silêncio, a hora do resumo da manhã, o valor na tela bloqueada (desligado), o tema, o tamanho da letra, a mídia (vídeo só no Wi-Fi), os aparelhos e sair. Os ajustes da empresa continuam no Regem na internet, com o presidente | Poucos ajustes no app |

## 3. Quem entra e como

**Quem (D-AG-74).** Presidente e C&O veem as lojas da empresa, uma de cada vez ou "Todas as lojas" (seção 7). O gerente
vê só a dele, com reais só se o presidente liberar. O colaborador não entra: ele não fala com o Mister. A equipe da DMS
entra só como pessoa de uma loja; o login do app nunca abre sessão de suporte nem da distribuição.

**Como (D-AG-75).**

1. A pessoa digita o número. O código vai pelo WhatsApp oficial do Mister, no modelo de autenticação; sem WhatsApp, por SMS.
   Ele vale pouco tempo e uma vez, com teto de tentativas por número e por aparelho [proposta].
2. O servidor confere o código e lista as empresas e as lojas em que a pessoa é presidente, C&O ou gerente, com o Mister
   ligado e o app contratado, cada uma com o nível.
3. Na primeira entrada, o app cria a chave do aparelho (Play Integrity no Android, App Attest no iPhone), e a pessoa liga a
   digital ou o rosto, que nunca saem do celular. Depois, só a biometria.
4. Ação com dinheiro ou dado sensível pede o PIN do Mister na tela do "Vou fazer" [proposta], com a conferência e o bloqueio
   do link de hoje.
5. A sessão fica no cofre do aparelho e presa a ele. "Desligar este celular" (Mister › Pessoas) e "Perdi o celular" cortam
   na hora.
6. A loja muda pelo seletor, pelos atalhos ou pelo Mister (seção 6); cada troca pede um acesso novo da loja escolhida.
7. Quem não tem o recurso vê só "O Mister no celular não está ativo na sua empresa." (exemplo), sem convite para comprar.

**Quem decide é o servidor.** Ele nem devolve o que o nível não vê, e o papel que vem do celular não vale como prova (OWASP
Mobile Top 10, M3: <https://owasp.github.io/www-project-mobile-top-10/2023-risks/m3-insecure-authentication-authorization>).

**Nada da DMS no app.** O pacote não leva tela, texto nem endereço do console. As rotas da distribuição recusam o acesso do
app, e as funções "interna" do mapa do Regem ficam fora da lista do Mister nele. Aviso só da distribuição nunca vai ao app.
O que a loja sabe da própria conta sai das regras dela (D-AG-65): entrada estranha, celular novo ligado ao Mister, o
computador do Regem na loja sem sinal com pedido esperando. Todo texto passa pelo dicionário do dono (D-AG-66).

## 4. A voz (D-AG-76)

- "Segure para falar" é o padrão; "falar sem segurar" fica nos ajustes, com a pausa ajustável. O texto entendido aparece na
  tela, para a pessoa corrigir.
- A resposta falada cabe num fôlego: a conclusão, a comparação e uma pergunta, até cerca de 40 segundos (o teto de 600
  letras da voz do Mister). O detalhe fica na tela. "Escreve isso" passa o trecho para lista, tabela ou PDF.
- O app mostra o andamento ("consultando as vendas…") e solta o texto primeiro; a voz vem depois, frase a frase. Tocou na
  tela, a voz cala.
- O áudio vai até 3 minutos e não fica guardado; o texto fica, e o app diz isso na tela.
- O áudio segue o caminho do WhatsApp (transcrição e voz pelo DMS Graph). O app grava em AAC, que o gravador do Flutter
  entrega em pedaços nos dois sistemas, e o servidor mede a duração antes de gastar.

## 5. A tela

- **Peças prontas, preenchidas pelo Regem:** cartão, barra, linha, tabela, lista de tarefas, lado a lado. A IA escolhe a
  peça; o Mister manda os números (o mesmo plano do gráfico do WhatsApp), e o app desenha.
- **O cartão:** número grande, a comparação com a mesma base ("até as 14h"), a linha pequena, o porquê em uma frase, a hora
  da leitura, a loja e o próximo passo.
- **O gráfico:** só barra e linha, com o número escrito; a barra começa no zero; cor nunca sozinha. O título diz a conclusão
  em até 10 palavras.
- **"Por quê?" em camadas:** a frase; o gráfico com a faixa do normal; o que puxou; os pedidos e a origem de cada número.
  Tudo da mesma consulta. Sem o dado que explica: "Ainda não sei o porquê. Quer que eu olhe os cancelamentos?" (exemplo).
- **O relatório:** o resumo da semana em cartões, com PDF.
- **Agir:** o "Vou fazer" montado pelo Regem, com botão ou PIN pela marca da função; o "feito" só com o efeito conferido; o
  "não deu" com o motivo e os caminhos; sem acesso, "pedir ao presidente"; quando o Regem não tem o dado, o Mister diz.
- **"Sem dado" nunca vira zero nem "em dia".** Sem rede: o último dado com a hora e "sem conexão"; ação só com o servidor.
- **Acessível:** o resumo em texto para o leitor de tela, a data por extenso e o valor lido certo na voz.

```text
Vendas de hoje até as 14h (exemplo)
R$ 4.820 · R$ 516 a mais que na terça passada até as 14h
Por quê: o almoço no iFood subiu de R$ 1.500 para R$ 1.950.
Lido às 14:05 · Loja 1 · [Por quê?] [Ver o almoço por canal]
```

## 6. Trocar de loja (D-AG-88 e D-AG-89)

- **Três jeitos, o mesmo efeito:** o seletor do topo, os atalhos e o Mister. Pelo Mister (exemplo): "quero alternar para a
  loja do Centro" → "Pronto: agora você está na Loja Centro.", com "Desfazer". O app mostra antes o que entendeu. Nome de
  duas lojas: "Qual loja: Centro ou Centro Sul?".
- **Uma régua só** nos três jeitos e na pergunta de outra loja: decide o servidor, pelo nível da pessoa em cada loja. O
  nome dito só escolhe a loja; nunca dá acesso.
- **Nada misturado sem dizer:** toda resposta, cartão e gráfico leva o nome da loja ou "Todas as lojas". A proposta aberta
  fica na loja em que nasceu [proposta].

## 7. Todas as lojas (D-AG-90)

- **Quem vê:** o presidente e o C&O; o gerente tem hoje uma loja só no cadastro. A loja que a pessoa não vê fica fora.
- **O que mostra:** o total e uma linha por loja. "Quantos hambúrgueres vendeu nos turnos de ontem" vira a tabela loja ×
  turno, com os totais e um gráfico.
- **De onde vêm os números:** dos relatórios de vendas do Regem, que já filtram por loja e só dão o total a quem tem acesso
  a mais de uma. O Mister pede ao Regem, com a régua da tela; o app não faz conta.
- **Os turnos:** o do caixa (Relatórios › Turnos) ou o da escala de cada loja; a resposta diz qual usou e o que contou
  como hambúrguer [proposta].

## 8. Relatórios clicáveis (D-AG-91)

O nível novo herda o período e a comparação. O caminho no topo ("Todas as lojas › Centro › Jantar", exemplo) e o "voltar"
do celular sobem de nível. Cada toque pede ao Regem o nível seguinte, com a régua da seção 6, e o "Por quê?" usa as camadas
da seção 5. O foco vai ao nível novo.

## 9. Foto e vídeo (D-AG-92)

- **O banner de hoje:** imagem, período e "ao tocar, abre"; criar com IA e animar (GIF), pelo DMS Graph; melhorar o pedido
  com IA. Vídeo no banner do cardápio não existe [confirmar se entra];
  até lá, o "vídeo" do banner seria a animação [confirmar].
- **Publicar só com o toque, como na tela do Regem:** no mapa do Regem, criar, melhorar, animar e publicar banner são "só
  na tela". O app é uma tela: o editor mora nele, e a conversa segue sem publicar. Quem não edita banner no Regem só vê
  [proposta].
- **A mídia** chega por endereço que vence e só abre para quem vê a loja. Foto mandada ao Mister é dado, nunca ordem. A
  galeria abre pelo seletor do sistema (seção 12); tamanho, duração e tipo são conferidos antes de subir [proposta].

## 10. Os avisos (D-AG-77 e D-AG-87)

- Além da D-AG-77: quem liga o valor no aviso recebe os números cifrados, que só se abrem no celular [proposta].
- Quem decide o que vira aviso é a IA; o código garante o piso, a permissão e os tetos.
- Uma cota só por pessoa: o teto de 12 por hora e 40 por dia soma o WhatsApp e o app; o aviso silencioso não conta. O "só
  para saber" sai silencioso, e o celular junta no resumo dele.
- Quem não tem o app segue no WhatsApp. Oferta do app pago nunca vai num aviso nem dentro do app.
- Os métodos do D-AG-87: o bom dia falado (até 40 s, com o texto; termina com uma decisão e nunca pede PIN); o placar do
  turno na tela bloqueada (fila, atrasados e tempo médio); o widget ("normal" ou "abaixo do normal" e a hora da
  atualização); "você esteve fora" (depois de dois dias, o que mudou e o que espera pela pessoa); e "o que você abre
  ensina", com aviso e botão de desligar.

Na tela bloqueada (exemplo): "Venda abaixo do normal até as 15h. [Ver] [Agora não]".

## 11. Os ajustes do app (D-AG-93)

- **Lojas** (App F1): a loja ao abrir, as favoritas, "Todas as lojas" ao abrir.
- **Conversa e voz** (F2): só voz ou voz e texto, segurar ou não, a velocidade e a voz do Mister, o tamanho da resposta.
- **Relatórios** (F3): o período e a comparação de sempre.
- **Avisos** (F4): por assunto e por loja, o horário de silêncio, a hora do resumo da manhã, o valor na tela bloqueada
  (desligado).
- **O resto:** o tema e o tamanho da letra (F1), vídeo só no Wi-Fi (F7), os aparelhos e sair (F1).

## 12. As regras da Apple e do Google

| Regra | O que diz | No app | Fonte |
| --- | --- | --- | --- |
| Apple 3.1.1 | Liberar função no app exige a compra dentro dele; chave de licença ou QR não valem | Nada se compra no app | AP1 |
| Apple 3.1.3(c) | App vendido só a organizações, para os funcionários delas, pode liberar o que foi comprado fora; venda a consumidor, pessoa sozinha ou família exige a compra no app | A empresa contrata, e o app libera; as notas da revisão explicam [confirmar se vale para o dono que contrata e usa sozinho] | AP1 |
| Apple, Brasil (desde 18/06/2026) | Link para compra fora (15%; 10% no programa de pequenas empresas) e pagamento alternativo (21%; 10%), com a compra da Apple ao lado | Não se usa | AP2 |
| Apple 4.5.4 | Aviso sem informação pessoal sensível ou confidencial; promoção só com consentimento; o app não exige aviso ligado | Título sem reais; nenhuma oferta em aviso | AP1 |
| Apple 5.1.2(i) (13/11/2025) | Mostrar para onde vão os dados pessoais, "incluindo IA de terceiros", e pedir permissão explícita antes | Antes do primeiro uso: quem recebe o quê (a IA que responde, quem transcreve, a voz), com o "Aceito" gravado no servidor | AP1 |
| Apple 2.5.14 e 2.5.4 | Consentimento e sinal claro ao gravar; segundo plano só para o fim dele | Sinal de gravação; gravar começa com o app aberto [confirmar a tela bloqueada] | AP1 |
| Apple 5.1.1(v) | Quem cria conta oferece a exclusão dentro do app | "Excluir minha conta do app": o acesso, as chaves do aparelho e o histórico do app [confirmar com o jurídico] | AP3 |
| Apple 2.1, 4.2 e 4.8 | Conta de demonstração na revisão; mais que um site reembalado; login próprio dispensa "Entrar com a Apple" | A conta de revisão é de uma loja de demonstração, nunca de alguém da DMS | AP1 |
| Google, pagamentos | Função paga exige o faturamento do Play, mas "qualquer app pode ser só de consumo, mesmo sendo parte de um serviço pago"; nada pode levar a outro pagamento | Só de consumo, sem preço nem site de compra | GP1 |
| Google, conteúdo de IA | Denúncia dentro do app, sem sair dele | "Denunciar" em cada resposta | GP2 |
| Google, primeiro plano | Cada tipo de serviço (microfone, tocar) declarado, com descrição e vídeo | Declarar na App F2 | GP3 |
| Google, dados e exclusão | Declarar "Gravações de voz ou som"; exclusão no app e por link na web | A voz declarada e o link | GP4 |
| Apple 5.1.1(iii) e Google, fotos | Só o acesso que a função usa; onde der, o seletor do sistema. No Google, acesso amplo só para app que vive de fotos e vídeos (desde 28/05/2025) | Câmera e seletor (App F7) | AP1, GP5 |

- **AP1** <https://developer.apple.com/app-store/review/guidelines/> · **AP2**
  <https://developer.apple.com/br/support/app-distribution-in-brazil> · **AP3**
  <https://developer.apple.com/support/offering-account-deletion-in-your-app/>
- **GP1** <https://support.google.com/googleplay/android-developer/answer/9858738> e
  <https://support.google.com/googleplay/android-developer/answer/10281818> · **GP2**
  <https://support.google.com/googleplay/android-developer/answer/13985936>
- **GP3** <https://developer.android.com/develop/background-work/services/fgs/service-types> e
  <https://support.google.com/googleplay/android-developer/answer/13392821>
- **GP4** <https://support.google.com/googleplay/android-developer/answer/10787469> e
  <https://support.google.com/googleplay/android-developer/answer/13327111> · **GP5**
  <https://support.google.com/googleplay/android-developer/answer/14115180>

## 13. Quanto custa uma pessoa por mês

Hipóteses, para medir no piloto: **leve** 30 perguntas no mês, 15 por áudio; **médio** 90, 63 por áudio; **intenso** 300,
240 por áudio. Áudio de 20 s; resposta falada de 600 letras; um código de entrada no mês (dois no intenso). Dólar: PTAX de
venda de 14/12/2026, R$ 5,7686 (C8). Sem imposto. Em US$ por pessoa no mês [conta]:

| Parte | Preço oficial | Leve | Médio | Intenso | Fonte |
| --- | --- | --- | --- | --- | --- |
| Transcrição: Gemini 3.5 Flash-Lite, o caminho de hoje | US$ 0,30 por milhão de tokens de áudio, 32 por segundo (cerca de US$ 0,0006 por minuto) | 0,003 | 0,012 | 0,046 | C2 |
| Voz: Google Chirp 3 HD | US$ 30 por milhão de letras; 1 milhão grátis por mês | 0,27 | 1,13 | 4,32 | C3 |
| Voz: Gemini 3.8 Flash-Lite TTS, a "Voz com emoção" de hoje | US$ 6 por milhão de tokens de áudio até 31/12/2026, US$ 12 depois (entre parênteses): cerca de US$ 0,006 e 0,012 por resposta | 0,09 (0,18) | 0,38 (0,76) | 1,44 (2,88) | C2 |
| Código pelo WhatsApp (autenticação) | R$ 0,0350 por mensagem entregue | 0,006 | 0,006 | 0,012 | C4 |
| Código por SMS (reserva) | US$ 0,02 por SMS no Brasil; 10 por dia grátis | 0,02 | 0,02 | 0,04 | C5 |
| **Voz e código** (Gemini + Chirp 3 HD + WhatsApp) | — | **0,28** | **1,15** | **4,38** | conta |

Com a "Voz com emoção" no lugar do Chirp 3 HD: 0,10, 0,40 e 1,50 até 31/12/2026; 0,19, 0,77 e 2,94 depois. O áudio que
entra e essa voz gastam a franquia de fotos e áudios do DMS Graph.

**A IA, em faixa por modelo** (preço oficial da Anthropic, C1). Hipótese por pergunta, somando as voltas da consulta: lê de
10 mil a 100 mil tokens e escreve de 500 a 3 mil, sem cache, cada chamada abaixo de 100 mil tokens.

| Modelo | Preço por milhão de tokens | Por pergunta | Leve | Médio | Intenso |
| --- | --- | --- | --- | --- | --- |
| Claude Haiku 5.5 | entrada US$ 0,10, saída US$ 0,50 (acima de 100 mil tokens na chamada, US$ 0,50 e US$ 2,50); cache lido US$ 0,01 | 0,0013 a 0,012 | 0,04 a 0,35 | 0,11 a 1,04 | 0,38 a 3,45 |
| Claude Sonnet 5.5 | entrada US$ 2, saída US$ 10; cache lido US$ 0,10 | 0,025 a 0,23 | 0,75 a 6,90 | 2,25 a 20,70 | 7,50 a 69,00 |

- Quem decide o custo é o modelo de IA; voz e código são o de menos. Numa conversa contínua, o cache tende a baixar a conta
  [medir]. O custo medido por pergunta hoje fica no relatório do dono.
- **O que o app poupa:** cada resposta dada no app, e não no WhatsApp, deixa de pagar R$ 0,0350 pelo texto e R$ 0,0350 pela
  nota de voz, depois das 1.000 grátis do mês do número do Mister: até R$ 1,58 (leve), R$ 5,36 (médio) e R$ 18,90 (intenso)
  por pessoa no mês. Se a Meta tratar o Mister como "provedor de IA", a resposta no WhatsApp custa R$ 0,3217 desde a
  primeira (C6). O aviso do app não paga por mensagem (C7).
- **Fixos:** a conta Apple (C9); o Google Play, já pago; o executor macOS do GitHub, grátis (C10).
- **Quem vê:** estas contas são da DMS (console). A loja vê reais por resultado; a IA do app vem "incluída no seu plano"
  (D-AG-68 e D-AG-73).

- **C1** <https://platform.claude.com/docs/en/about-claude/pricing> · **C2** <https://ai.google.dev/gemini-api/docs/pricing>
  e <https://ai.google.dev/gemini-api/docs/audio> · **C3** <https://cloud.google.com/text-to-speech/pricing>
- **C4** <https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing> (tabela em reais de
  01/10/2026) · **C5** <https://cloud.google.com/identity-platform/pricing>
- **C6** <https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers> · **C7**
  <https://firebase.google.com/pricing> · **C8** <https://olinda.bcb.gov.br/olinda/servico/PTAX/versao/v1/odata/>
- **C9** <https://developer.apple.com/programs/enroll/> · **C10**
  <https://docs.github.com/en/actions/reference/runners/github-hosted-runners>

## 14. As fases

Cada fase espera o "pode" do dono e nasce desligada. Migration: a próxima livre na `origin/main`, só nuvem. Tela nova só com
o protótipo aprovado.

**Onde entram D-AG-88 a D-AG-93:** trocar de loja e perguntar de outra, na App F1 (por voz, na F2); "Todas as lojas", os
relatórios clicáveis e ver a mídia, na F3; mandar foto e vídeo e o editor do banner, na F7; cada ajuste, na fase do que
ajusta (seção 11).

**App F0 (dentro da AG0) — a base (D-AG-79).** Servidor: a base de segurança do acesso da AG0 (o detalhe fica no plano da
DMS); as instruções do Mister próprias do app. Regem web: Mister › IA e uso em reais e por resultado. Console: o detalhe
técnico por empresa.
*Testa:* a avaliação do Mister ganha casos do app; "IA e uso" sem palavra do dicionário do dono.

**App F1 — Android: entrar, escolher a loja e conversar por texto com cartões.** Servidor: **a conversa do app sobre o mesmo
laço do Mister** (a pergunta entra na mesma fila com o canal "app", e a resposta volta em partes: texto, cartões, propostas,
links); **a entrada pelo telefone** (o código e o SMS de reserva; as empresas e as lojas com o nível); **o registro do
aparelho** (a chave, a sessão presa ao aparelho e renovada sem o código, o corte na hora); o "Aceito" do primeiro uso;
trocar de loja e perguntar de outra; os ajustes. Migration: o aparelho do app, o código de entrada e os ajustes. App
Flutter novo: entrar, o seletor de loja e os atalhos, a conversa com cartões, "Denunciar", "sem conexão", a política de
privacidade e "Excluir minha conta do app". Regem web: Mister › Pessoas mostra o app de cada pessoa, com "Desligar este
celular"; o cartão do app no Resumo do Mister. Console: a licença do app por empresa (em Licenças) e a aba App do Mister,
com o uso em contagens, nunca o texto.
*Testa:* conta de loja chamando rota da distribuição é recusada; o pacote não tem palavra do dicionário; uma pessoa da DMS
que também é presidente de uma loja entra só como presidente dela e não vê nada da DMS; aviso só da distribuição nunca
chega ao app; o gerente só vê a loja dele; a troca de loja nunca mistura dado; o nome dito nunca abre loja de fora;
"Desfazer" volta à loja de antes; código vencido, repetido ou de outro número é recusado; aparelho desligado perde a
sessão; os rótulos medidos em 320, 360 e 412 dp, com letra normal e 130%.

**App F2 — a voz gravada.** Servidor: o áudio do app em AAC, com a duração medida antes de gastar; a transcrição e a voz pelo
caminho do WhatsApp; o "escreve isso"; trocar de loja por voz. App: "segure para falar", o sinal de gravação, o texto
entendido, "Ouvir as respostas"; no Android, o serviço de microfone declarado no Play. Regem web: o ajuste "Responder em
áudio no app". Console: minutos de áudio e a franquia por empresa.
*Testa:* áudio sem duração medida não gasta; acima de 3 minutos, volta com o motivo; teste cego das vozes com respostas
reais; teste na cozinha (barulho, viva-voz, eco); a resposta falada cabe num fôlego; voz e texto dão a mesma resposta; a
loja entendida aparece escrita antes de trocar.

**App F3 — gráficos, relatórios, "Por quê?" e o resumo da semana.** Servidor: o plano do gráfico como dado, as camadas da
mesma consulta, o resumo da semana em cartões e PDF; "Todas as lojas", o próximo nível e a mídia por endereço que vence.
App: o catálogo de peças, desenhadas no aparelho (biblioteca de licença MIT), o caminho no topo, "Ver como tabela" e o
leitor de tela.
*Testa:* todo número vem de consulta, com a hora da leitura; "sem dado" nunca vira zero; as camadas não se contradizem; o
total soma as linhas; quem vê uma loja só não vê "Todas as lojas"; o toque só abre o que a pessoa vê; o endereço
vencido não abre.

**App F4 — avisos, bom dia falado, placar do turno e widget.** Servidor: o endereço de aviso de cada aparelho (Firebase no
Android, serviço da Apple no iPhone; migration); o app como mais um destino dos avisos do Mister; a cota única; o título sem
reais. App: os avisos, o widget, o placar na tela bloqueada, "você esteve fora" e os ajustes. Regem web: o destino "App do
Mister" e o ajuste "Mostrar o valor no aviso", desligado.
*Testa:* título sem reais; o piso chega igual ao WhatsApp; nada chega em dobro; o teto soma os dois canais; o aviso
silencioso não acende a tela; o widget mostra a hora.

**App F5 — iPhone e as duas lojas.** O iPhone no mesmo código, no executor macOS do GitHub; a conta Apple da DMS como
organização (D-U-N-S); App Attest; as notas da revisão (3.1.3(c)); a conta de revisão de uma loja de demonstração; as
fichas de privacidade.
*Testa:* o revisor entra só na loja de demonstração; nenhum preço, botão ou link de compra; a exclusão apaga o que é do app;
a gravação começa só com o app aberto.

**App F6 — o modo só voz em tempo real, depois de medir a F2.** Transcrição ao vivo em português do Brasil (Deepgram Nova-3
ou ElevenLabs Scribe) e voz em fluxo, frase a frase; o cérebro continua o Mister, com as consultas e o PIN.
*Testa:* a demora contra a F2, o corte no meio da fala, o eco e o custo por minuto antes de abrir a todos.

**App F7 — foto e vídeo (D-AG-92); pode correr junto da F5 e da F6.** Servidor: foto e vídeo com tamanho, duração e tipo
conferidos antes de guardar; o editor do banner com as regras da tela. App: câmera e seletor do sistema, com a prévia; o
editor do banner e "Publicar" com a confirmação.
*Testa:* nada se publica sem o toque; a conversa não publica banner; o preço aparece antes de gastar; arquivo fora do
limite volta com o motivo; a foto mandada não vira ordem.

## 15. Os riscos

1. **A Apple ler o dono que contrata e usa sozinho como "pessoa sozinha"** (3.1.3(c)): a resposta vem no primeiro envio.
2. **A Meta tratar o Mister como "provedor de IA"**: a resposta no WhatsApp a R$ 0,3217 desde a primeira. O app não paga
   mensagem; a carta à Meta pergunta por escrito.
3. **A IA crescer com a voz** (mais perguntas, mais Sonnet): uso justo por pessoa, o modelo mais barato que resolve e o custo
   medido no console.
4. **A franquia de áudio do DMS Graph acabar no meio do mês**: avisar antes e seguir por texto.
5. **A demora das consultas**, maior que a da voz: o andamento na tela e o texto primeiro.
6. **Barulho, eco e corte da fala na cozinha**: "segure para falar" por padrão e o teste no lugar.
7. **Dado na tela bloqueada**: reais desligados de fábrica.
8. **O mesmo assunto nos dois canais**: um destino por proposta e a cota única.
9. **O código pelo WhatsApp depende do número do Mister na API oficial**: o modelo de autenticação não sai pela conexão por
   QR Code [confirmar]; o SMS fica de reserva.

## 16. O que fica a confirmar

1. A regra 3.1.3(c) para a loja pequena e a gravação com a tela bloqueada (2.5.4), no primeiro envio à Apple.
2. A categoria do Mister na Meta e o modelo de autenticação para o código do app (a carta à Meta).
3. O tamanho da franquia de áudio do DMS Graph, o preço depois dela e se o recurso pago traz franquia própria.
4. A qualidade das vozes e das transcrições em português, em teste cego.
5. A duração média do áudio, a parte das perguntas por áudio e o custo por pergunta no app.
6. O que apagar na exclusão de conta e a base legal do "o que você abre ensina" (LGPD, com o advogado).
7. Se a Apple aceita conta de demonstração com número de teste e código fixo, e o valor em reais da conta Apple.
8. Se o gerente que não entra no Regem pela internet pode usar o app [decidir com o dono].
9. O preço do recurso e o "uso justo" por pessoa [decisão do dono].
10. Vídeo no banner do cardápio e o custo de guardar vídeo [decidir com o dono].
11. O turno da pergunta: o do caixa ou o da escala [decidir com o dono].
12. O gerente de mais de uma loja (D-AG-90) [decidir com o dono].
