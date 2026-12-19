# Plano — ponto oficial com a Secullum

Versão 1 · 15/12/2026 · decisões D-AG-80 a D-AG-85 aprovadas pelo dono em 16/12/2026, com as recomendadas; as perguntas à
Secullum esperam o envio pelo dono

Versão 1.1 · 19/12/2026 · a decisão do dono (a Secullum com o relógio que a loja já tem, seção 0A), o Blue da Portaria 1510
conferido pelas fontes oficiais, a PS-12 (a recomendada, para o dono aprovar) e o servidor da fase P1 no ramo (seção 14)

Versão 1.2 · 19/12/2026 · o protótipo da P1 (`mockups/regem-ponto-secullum.html`) APROVADO pelo dono com as recomendadas,
PS-1 a PS-12 (também a PS-12) — "2 aprovado"; as telas da P1 no ramo `feat/ponto-secullum-telas` (o cartão, a ligação, o
Ponto, as Pessoas na Secullum e o Console); a parte 2 do servidor (PS-4, PS-5 e PS-11) no fim deste plano, e as telas
dela no mesmo ramo das telas (o terminal e o "Meu ponto" com o aviso, e as marcações não gravadas na gestão)

> Versão 2.1 do plano dos agentes da DMS (decisões D-AG-80 a D-AG-85, mesma numeração). Público: a DMS. Os termos técnicos
> (API, NSR, AFD, AEJ, REP-P) ficam aqui de propósito; o que a loja vê está na seção 8, em linguagem de dono. Fontes lidas em
> 15/12/2026, na lista do fim. [confirmar] = sem fonte confiável; [proposta] = sugestão nossa; exemplo inventado leva
> "(exemplo)".

## 0. O pedido do dono (15/12/2026)

Adiantar a Secullum (Secullum RH) e integrá-la ao controle de ponto do Regem, para a loja ter o ponto oficial. O dono
lembrou três coisas, a conferir: tem API, custa cerca de R$ 6,50 por colaborador e é homologada pela Portaria 671.

- **API:** existe, pública e documentada, do plano Pro para cima [S4, S5, S6].
- **R$ 6,50:** por colaborador, não achei. Na tabela de uma revenda, R$ 6,50 é o atendimento presencial por relógio, acima
  de 5 relógios [R3]. O preço por funcionário vai à Secullum (pergunta 1).
- **"Homologada":** o REP-P não tem homologação no Ministério; ele precisa de registro no INPI [L2, Q12]. A Secullum diz ter
  o registro no atestado técnico e no comprovante (18/10/2026); o número não é público [S9] [confirmar].

**Em uma frase:** a batida nasce num coletor da Secullum; o Regem lê e mostra, e o Mister conta. A lei fica com a Secullum.

## 0A. A decisão do dono (19/12/2026)

"Vamos de Secullum e usar o equipamento que já temos." É o "pode" da fase P1 (só o servidor; as telas esperam o protótipo
`mockups/regem-ponto-secullum.html`).

- **O relógio:** o da loja-piloto é um RW Tech com a etiqueta "REP BLUE BioProx-C" (fabricado pela Enterplak, pela foto do
  dono). A RW Tech está na lista da Secullum: o Blue (Portaria 1510) e o Blue 671 (Portaria 671), os dois REP-C, ligados
  por USB ou pela rede (TCP/IP, porta 1001) e lidos pelo Agente de Comunicação da Secullum num computador da loja com
  Windows sempre ligado (Secullum, perguntas frequentes nº 39). O Regem só lê da Secullum.
- **Hoje a loja usa o EzPoint Web.** A troca para a Secullum tem duas dúvidas com o dono: a data de corte e o histórico que
  fica no EzPoint (o AFD, o AEJ e os espelhos dos meses antigos, pelo prazo legal).
- **O Blue da Portaria 1510 continua valendo.** A Portaria 671, art. 96: os modelos certificados pela 1510 "poderão
  continuar a ser fabricados, bem como utilizados pelos empregadores" [L1; o texto também está citado na FAQ da Portaria
  671 da Senior]. Nas Perguntas e Respostas do Ministério (atualizadas em 28/04/2025) [L2]: a pergunta 10 diz que o art. 96
  vale para a fabricação; a 11, que o REP-C antigo continua gerando o AFD no leiaute da época (art. 96, § 1º). Duas
  condições:
  - **o Atestado Técnico e Termo de Responsabilidade do REP-C fica com a loja** (art. 89, § 4º; L2, pergunta 7) — a loja
    confere se tem o do relógio dela;
  - **o fuso é da Secullum:** o AFD da 1510 não traz o fuso, e quem o põe no AEJ é o programa de tratamento (L2, pergunta
    53) [confirmar com a Secullum].
- **O PIS:** o AFD da 1510 grava o PIS em cada marcação [confirmar se o Blue aceita a pessoa pelo CPF], e a Secullum exige o
  PIS do funcionário na empresa com equipamento REP-A ou REP-C, salvo o ajuste "Desativar validação e obrigatoriedade de Nº
  PIS/PASEP" [S6]. Na loja com o relógio da 1510, o funcionário precisa do PIS na Secullum; o casamento Regem ↔ Secullum
  continua pelo CPF. O tipo do relógio de cada loja é informado pelo presidente ao ligar (seção 14), e a contratação o lê
  para pedir o PIS só no REP-C da 1510.

## 1. O que a Portaria 671 pede

| Tema | Regra | Fonte |
| --- | --- | --- |
| Quem é obrigado | Mais de 20 trabalhadores no estabelecimento: anotar entrada e saída, manual, mecânica ou eletronicamente | L6 (CLT, art. 74) |
| Quem escolhe o eletrônico | Usa REP-C, REP-A ou REP-P, sempre com o programa de tratamento (PTRP); pela leitura do artigo, vale também para quem tem 20 ou menos [confirmar com advogado trabalhista] | L1, art. 75 |
| REP-P | Programa em servidor dedicado ou em nuvem, com registro no INPI e os requisitos do Anexo IX; sem homologação no Ministério | L1, arts. 78 e 91; L2, Q12 |
| Coletores | Equipamentos, aparelhos ou programas que recebem a marcação e a mandam ao REP-P | L1, art. 75, p.u. |
| Princípios | Temporalidade, integridade, autenticidade, irrefutabilidade, pessoalidade e auditabilidade; não restringir horário, não marcar sozinho, não exigir autorização para hora extra, não alterar o que o empregado marcou | L7, art. 31; L1, art. 74 |
| Comprovante | NSR, empregador, local, nome e CPF, data e hora, número do INPI e o resumo SHA-256; impresso ou PDF assinado (PAdES); o trabalhador acessa depois de cada marcação | L1, arts. 79, 80 e 88; L2, Q30 e Q40 |
| AFD | No REP-P sai do armazenamento, com a marcação no registro tipo 7 (com o CPF) e a assinatura do desenvolvedor; o programa de tratamento não gera AFD para efeito legal | L1, arts. 81 e 88, Anexo IX; L4 |
| AEJ e espelho | O PTRP gera os dois; o tratamento só completa omissões ou indica marcação indevida, sempre com o horário contratual | L1, arts. 82 a 84; L2, Q55 a Q57 |
| NSR | Uma sequência por estabelecimento (CNPJ ou CPF), começando em 1 | L1, Anexo IX; L2, Q41 |
| Relógio e identificação | Hora Legal Brasileira, até 30 s de diferença; o coletor mostra hora, minuto e segundo; identificação "de forma inequívoca" | L1, Anexo IX, itens 2, 3 e 8.1 |
| Sem internet | Excepcional; a marcação vai ao REP-P assim que o coletor volta; não é obrigatório oferecer | L1, Anexo IX, itens 4 e 5; L2, Q52 |
| Atestado técnico | O fabricante entrega, assinado; o empregador só usa o sistema com ele | L1, art. 89; L2, Q45 |
| Outros sistemas | O Auditor-Fiscal pode pedir os dados de sistemas que permitam aferir a jornada | L1, art. 100 |
| LGPD | O empregador e quem trata os dados seguem a LGPD | L1, art. 101 |
| Vigência | Arts. 72 a 101 e Anexo IX em vigor no texto de 08/12/2026; só o parágrafo único do art. 83 foi revogado; a Portaria Consolidada MTE nº 1/2025 não revogou trecho do ponto | L1, L5 |

## 2. A Secullum

**A empresa.** Desde 1999, em Campo Bom (RS); mais de 800 revendas; diz que mais de 7 milhões de pessoas usam os sistemas
[S2, S12]. Uma matéria de 16/03/2026 cita mais de 150 mil empresas e mais de 100 funcionários [S11]. Venda e suporte pelas
revendas; quem não acha a revenda fala com a Secullum [S4, S7].

**Os produtos.** Secullum RH, o antigo Ponto Web, nos planos Basic, Pro e Ultimate [S1, S3]; a Central do Funcionário, que
ela descreve como "um REP-P para uso individual conforme a Portaria 671" [S3]; o Ponto Virtual, tablet com reconhecimento
facial que registra sem internet [S3]; a comunicação com relógios de várias marcas (Henry, Control iD, Topdata, Dimep, ZK,
Hikvision, Intelbras e outras), alguns "em modo REP-P" [S6]; e a Auditoria Preventiva por IA, de 2026 [S9, S11]. O antigo
Ponto Secullum 4 foi descontinuado; a licença comprada ficou sem a Portaria 671 [S10].

**O que ela cobre da Portaria** [S9]: o AFD de REP-P e o AEJ na "Geração de Arquivos Fiscais" desde 11/12/2022; o
comprovante de REP-P nas telas de Cartão Ponto e Ponto Diário desde 06/04/2026; o registro no INPI no atestado e no
comprovante, atualizado em 18/10/2026. A assinatura do cartão ponto é do plano Pro [S3] e não aparece na API [S5, S6].

**A API.**

- Swagger com 75 operações, manual de 78 páginas e programa de exemplo no GitHub [S5, S6, S8]. Só do Pro para cima, com TLS
  1.2 ou maior [S4, S5]; liga-se em "Manutenção > Integração com Sistemas" [S8].
- Entra com e-mail e senha de uma Conta Secullum (OAuth2 do tipo "password"). O manual e o swagger não mostram chave de
  aplicativo, conta de serviço nem aviso de volta (webhook) [S5, S6]; as perguntas 4 e 13 confirmam. A validade do token e
  a segunda etapa: [confirmar].
- Lê as batidas (`GET /Batidas`) e a fonte de dados (`GET /FonteDados/APartirDoId`, até 5.000 registros por vez, a partir
  de um id) [S5, S6].
- Calcula o espelho em números (`POST /Calcular` e `/Calcular/SomenteTotais`): uma pessoa e até um mês por chamada, 100
  chamadas por hora para o banco inteiro [S5, S6].
- Grava a inclusão de ponto, a batida manual e a desconsideração (com motivo), a justificativa e os cadastros [S5, S6].
- Não devolve o AFD nem o AEJ: eles saem da tela do sistema [S5, S9]. O manual e o swagger divergem em duas rotas (gravar
  horário e pendências) [confirmar].

## 3. Os quatro jeitos e a recomendação (D-AG-80)

| | A — a Secullum registra, o Regem lê | B — o Regem coleta, a Secullum registra | C — os dois | D — o Regem vira REP-P |
| --- | --- | --- | --- | --- |
| Onde se bate | App, tablet ou relógio da Secullum | Terminal do Regem | Os coletores da Secullum e o terminal do Regem | Terminal do Regem |
| REP-P e PTRP | Secullum | Secullum | Secullum | Regem |
| Os dados | O Regem lê a fonte de dados, as batidas e os cálculos | O Regem manda a marcação (`InclusaoPonto/Incluir`) e lê a situação | Os dois | Nada vai à Secullum |
| AFD, AEJ, comprovante, atestado | Da Secullum | Da Secullum, se ela aceitar a marcação como original [confirmar] | Da Secullum | Do Regem: INPI, ICP-Brasil, PAdES, CAdES e atestado |
| A Portaria | Uso normal de um REP-P registrado (arts. 75 e 78) | Programa pode ser coletor (art. 75, p.u.), com hora e segundos e identificação inequívoca (Anexo IX, 3 e 8.1) | Igual a A e B | Todo o Anexo IX e os arts. 79 a 91 |
| Risco legal (nossa leitura) | Baixo | Médio | Médio | Alto |

**D-AG-80 — recomendada:** o Jeito A agora. A batida nasce num coletor da Secullum (app, tablet ou relógio), e o Regem só
lê, mostra e o Mister conta. A lei fica inteira com a Secullum. O terminal do Regem como mais um coletor (Jeito C) só depois
das respostas por escrito da Secullum. O Regem
virar REP-P sozinho (Jeito D) fica fora. *A outra:* o terminal do Regem manda a batida à Secullum desde o começo (Jeito B).

- Com o ponto oficial ligado numa loja, o terminal do Regem não registra um segundo ponto nela: o Auditor pode pedir os
  dados de outros sistemas (art. 100), e dois registros diferentes viram prova contra a loja [inferência].
- No Jeito A, o ajuste do ponto oficial (esquecimento, desconsideração, abono) se faz na Secullum, e o Mister mostra o
  caminho. Se um dia o Regem gravar ajuste pela API, ele vai como batida manual com motivo, que é tratamento e aparece como
  incluída no espelho, nunca como batida do empregado (arts. 74 e 84; L2, Q55 e Q56).

## 4. Como o Regem lê sem aviso da Secullum

- **Sem aviso de volta** na documentação [S5, S6], o Regem lê de tempos em tempos. A leitura roda na nuvem da DMS, onde
  fica a credencial.
- **O cursor por id.** Por banco, o Regem guarda o último id lido da fonte de dados e pede a partir dele, em páginas de até
  5.000 [S6]. A rota devolve "id maior ou igual": o repetido sai pelo id. Até a Secullum confirmar que o id só cresce, também
  na marcação feita sem internet e processada depois (pergunta 13), o Regem relê uma janela para trás e casa pelo id.
- **O dia sai das marcações.** Quem bateu, os atrasos e as faltas do dia saem da leitura das marcações, e o Regem faz a
  conta contra a escala.
- **As horas e o pagamento saem do cartão tratado** (PS-12, seção 14): o cartão do dia com o ajuste do gerente na Secullum
  e o cálculo dela; a marcação bruta só diz quem bateu e alimenta os avisos.
- **Os totais por pessoa e por mês** saem do cálculo da Secullum: uma pessoa e até um mês por chamada, 100 chamadas por hora
  para o banco inteiro, que pode juntar várias lojas [S5, S6]. O cálculo entra numa fila, uma pessoa por vez, no fechamento
  do mês; o resultado fica guardado, e o Mister lê a cópia. Pergunta do Mister nunca vira chamada à Secullum. Uma rede de 3
  lojas com 30 pessoas em cada gasta 90 chamadas para fechar o mês (exemplo).
- **Muitas lojas ao mesmo tempo:** as empresas em paralelo, com limite; dentro de uma empresa, uma leitura por vez.
- **"Não li" não é "ninguém bateu".** A leitura que falha fica marcada como não lida, e a tela e o Mister dizem isso.
- A frequência de leitura aceita e os limites das outras rotas: [confirmar] (pergunta 13).

## 5. O mapa Regem → Secullum

| No Regem | Na Secullum | Quando |
| --- | --- | --- |
| Empresa | Banco da Conta Secullum [confirmar se uma rede usa um banco só] | P1 |
| Loja | Empresa (chave: o documento; marca o uso de REP-P ou REP-C) | P1 |
| Colaborador | Funcionário (CPF, PIS ou número da folha), casado pelo CPF; com o REP-C da 1510, o PIS na Secullum (seção 0A) | P1 |
| Entrada, saída do intervalo, volta e saída | Colunas Entrada1 a Saida5 (até 5 pares) | P1, só leitura |
| Espelho gerencial | `Calcular` e `Calcular/SomenteTotais` | P1, só leitura |
| Escala e turno | Horário (número) [confirmar a gravação e a escala variável] | depois das respostas |
| Esquecimento e desconsideração, com motivo | `CartaoPonto/Manual` e `DELETE /CartaoPonto` | depois das respostas |
| Atestado e abono | Justificativa ou Afastamento | depois das respostas |
| Batida no terminal do Regem | `InclusaoPonto/Incluir` | P2 |

## 6. O cadastro e a LGPD (D-AG-84)

**D-AG-84 — recomendada:** CPF no cadastro do colaborador, com a finalidade escrita e acesso restrito; o PIS só se a folha
ou a Secullum exigir; o CNPJ de cada loja decidido com o dono (da configuração fiscal da loja ou de um campo novo). *A
outra:* sem CPF, o que não serve: a Secullum identifica a pessoa por CPF ou PIS [S6], e a marcação do AFD leva o CPF [L4].

- **Finalidade** (LGPD, art. 6º, I): identificar a pessoa no ponto oficial da Secullum. O CPF não serve a outro fim.
- **Acesso:** a tela mostra o CPF mascarado; inteiro, só para quem tem a permissão de pessoas. Nunca vai ao Mister, à IA, ao
  WhatsApp nem a relatório [proposta].
- **Mínimo** (art. 6º, III): o CPF; o PIS só se exigido.
- **Base legal** (art. 7º): a obrigação legal do ponto ou a execução do contrato de trabalho [confirmar com o advogado].
- **Papéis:** a loja é a controladora; a DMS e a Secullum tratam em nome dela, com contrato de tratamento com a Secullum
  (CPF, foto, localização; L1, art. 101; pergunta 15). A Política de Privacidade do Regem descreve o envio à Secullum.
- O CPF já está no cadastro: `colaborador_dados_pessoais.cpf` (migration 576, só na nuvem; 11 dígitos, dígito conferido no
  serviço, único por empresa). O casamento com a Secullum lê essa coluna, sem coluna nova.

## 7. A credencial (D-AG-83)

**D-AG-83 — recomendada:** a loja cria na Secullum um usuário só para a ligação e informa uma vez; a DMS guarda no cofre.
Nunca a senha de uma pessoa da loja [confirmar na pergunta 4 se há chave de integração]. *A outra:* a loja informa a senha
de alguém.

- **A regra do projeto:** a loja informa, a DMS conclui. Ela não cria app nem guarda segredo: informa o mínimo, quando a DMS
  pede. A configuração, a guarda e a leitura são da DMS.
- **Como:** o usuário da ligação tem acesso só às empresas da loja (a Secullum tem usuário restrito por empresa [S6]). A
  loja informa o e-mail e a senha uma vez; a DMS confere na hora (lista os bancos), guarda cifrado do lado da distribuição, e
  o segredo nunca volta pela API nem aparece na tela. A loja vê só "ligado" ou "precisa religar".
- **Se a senha muda,** a leitura para; a DMS vê o erro no console, e a loja recebe só a frase 5 da seção 8.

## 8. O que a loja vê (D-AG-85)

**D-AG-85 — recomendada:** presença do dia, atrasos, faltas e horas extras do mês, em linguagem de dono, com o Mister
contando; e a frase honesta quando a leitura não chegou ("Ainda não recebi o ponto de hoje"). A situação técnica da ligação
fica com a DMS, salvo quando só a loja pode agir ("a senha da Secullum mudou"). *A outra:* mostrar tudo, inclusive a
situação técnica.

1. "Hoje, até as 10h, 12 de 14 bateram o ponto; ontem, na mesma hora, 14 de 14. Faltam a Ana e o João. Quer que eu pergunte
   a eles?" (exemplo)
2. "Esta semana houve 3 atrasos, de 9 minutos em média; na semana passada, 1. Dois foram no almoço. Quer ver a escala do
   almoço?" (exemplo)
3. "Novembro fechou com 18 horas extras e 2 faltas sem justificativa; outubro teve 12 horas e nenhuma falta. Quer ver as
   faltas?" (exemplo)
4. "Ainda não recebi o ponto de hoje. Assim que chegar, eu aviso." (exemplo)
5. "O ponto parou de chegar porque a senha da Secullum mudou. Peça a quem cuida da Secullum para religar." (exemplo)

- O número vai com a comparação da mesma base e o que fazer. O gerente vê só a loja dele. Nunca "ninguém bateu" quando a
  leitura não chegou. Nada de API, NSR, AFD, AEJ, REP-P ou "integração" na frase.
- Com o ponto oficial ligado, o espelho do Regem diz: "Prévia para a gestão. O ponto oficial da loja é o da Secullum."
  [proposta]
- Fica só com a DMS, no console: a última leitura, o erro, o limite, as divergências entre o Regem e a Secullum e a
  credencial.

## 9. O preço e quem contrata (D-AG-82)

- **A Secullum não publica valores.** Preço único até 10 funcionários; acima disso, por funcionário, mais barato quanto mais
  gente [S7]. Funções de RH só no Ultimate, cobradas à parte desde janeiro de 2025 [S7, S13]. Teste grátis de 15 dias [S1].
  A API exige o Pro; custo à parte da API: nenhuma fonte oficial fala nisso [confirmar].
- **Revendas, por mês:** Impacto, até 10 funcionários, R$ 79 (Basic), R$ 89 (Pro) e R$ 105 (Ultimate) [R1]; Loja do Ponto,
  Ultimate até 10, R$ 75 [R2]; Virtuall (tabela da RM Relógios, sem data), licença de R$ 39,90, R$ 49,90 e R$ 59,90 mais o
  atendimento remoto opcional de R$ 35, R$ 40 e R$ 45; de 11 a 50, licença de R$ 3,00, R$ 3,50 e R$ 5,00 e atendimento de
  R$ 2,00 por funcionário; Gestão de Arquivos, R$ 0,65 por pessoa [R3].
- **Conta para dimensionar** (tabela sem data [R3]): Pro com 25 funcionários = R$ 49,90 + 15 × R$ 3,50 = R$ 102,40 de
  licença, ou R$ 172,40 com o atendimento remoto (exemplo).
- **Falta confirmar** com a Secullum, por escrito: o preço por funcionário acima de 10, se há preço de R$ 6,50 por
  colaborador, se a API custa à parte e se a DMS pode ser parceira (perguntas 1 a 3).
- **D-AG-82 — recomendada:** a loja contrata direto (Secullum ou revenda); a DMS só faz a ligação e não revende no começo.
  *A outra:* a DMS vira revenda ou parceira. O preço da ligação no Regem é decisão do dono.

## 10. As 17 perguntas à Secullum (D-AG-81)

**D-AG-81 — recomendada:** mandar as 17 perguntas por escrito (a carta está pronta) e só ligar depois das respostas. *A
outra:* contratar o plano Pro e testar.

1. O preço por funcionário acima de 10 em cada plano, com as faixas. Há preço de R$ 6,50 por colaborador?
2. A API custa à parte ou vem no Pro? Há franquia de chamadas? O "Mais Cálculos Int. e Ext." tem a ver com o limite do
   cálculo?
3. A DMS pode ser revenda ou parceira de integração? Com que margem e obrigações?
4. Existe conta de serviço, chave de aplicativo ou acesso sem a senha de uma pessoa? Qual a validade do token? A segunda
   etapa derruba a integração?
5. Um usuário de revenda enxerga os bancos de vários clientes? Com que permissão?
6. Uma rede com várias lojas (CNPJs) usa um banco só, com uma "Empresa" por CNPJ? A sequência de NSR fica por CNPJ?
7. A marcação enviada por `InclusaoPonto/Incluir` entra como original do REP-P (registro tipo 7)? Com que identificador de
   coletor?
8. Essa marcação precisa de aprovação? O que a deixa pendente ou rejeitada?
9. O atestado técnico cobre a marcação vinda de um coletor de terceiro? Ele sai para o CNPJ matriz do cliente?
10. Como o funcionário recebe o comprovante da marcação enviada pela API?
11. Qual o número do registro do REP-P no INPI? O Ponto Virtual é REP-P ou coletor?
12. A rota `POST /Horarios` existe? A `/Pendencias` saiu? Como cadastrar escala variável (folgas que mudam, 12x36, 6x1)?
13. Quais os limites das outras rotas e a frequência de leitura aceita? Há aviso de volta (webhook) para marcação nova? Há
    cálculo de várias pessoas numa chamada? O id da fonte de dados só cresce, também na marcação processada depois?
14. Há rota, ou previsão, para o AFD, o AEJ e o espelho em PDF? A API mostra o saldo do banco de horas e a assinatura do
    cartão ponto?
15. Qual o contrato de tratamento de dados? Onde ficam os dados e por quanto tempo? Como sai a foto?
16. Se o cliente sair, como leva o histórico (AFD, AEJ, espelhos) pelo prazo legal?
17. Qual o acordo de disponibilidade da API e o canal de suporte técnico para quem integra?

## 11. As alternativas

"Homologado" é palavra de venda: o REP-P não tem homologação no Ministério [L2, Q12].

| Empresa | Porte declarado | Preço público | API | REP-P |
| --- | --- | --- | --- | --- |
| Pontotel (2014, grupo Sankhya) [A1] | +4 mil empresas | Essencial "até R$ 153,00" por mês de 1 a 10 | v4 documentada; marcações e escalas; 500 chamadas por hora; "em alguns planos" | Diz ter certificação do Laboratório Synergia (UFMG); INPI não citado [confirmar] |
| Oitchau (2017, por terceiros) [A2] | 500 mil usuários | Standard R$ 68 por mês, até 15 | Aberta nos três planos | "Certificado pelo INPI" |
| Ahgora (TOTVS desde 2023) [A3] | +18 mil clientes (2023) | [confirmar] | [confirmar] | [confirmar] |
| Sólides Ponto (antigo Tangerino) [A4] | +55 mil empresas na Sólides | Grátis até 10 | Não citada [confirmar] | Não diz [confirmar] |
| Pontomais (VR) [A5] | [confirmar] | R$ 60 por mês (terceiros) | REST com token, contratada à parte | [confirmar] |

## 12. As fases

Cada fase espera o "pode" do dono. Migration: a próxima livre na `origin/main`. Tela nova só com protótipo aprovado.

**Ponto P0 — a base.** A carta à Secullum e as respostas por escrito; o CPF no cadastro do colaborador, com a finalidade e o
acesso da seção 6. *Testa:* o CPF mascarado para quem não tem a permissão; o CPF fora do Mister e da IA.

**Ponto P1 — o Jeito A.** Ligar a conta da Secullum (a loja informa, a DMS guarda); ler as marcações pelo cursor e os totais
pela fila do cálculo; mostrar no Regem a presença do dia, os atrasos, as faltas e as horas extras; o Mister contar, com a
hora da leitura; o console mostrar a situação técnica de cada ligação. As tabelas novas são só da nuvem e entram na
classificação do sincronismo. O protótipo das telas vem antes. *Testa:* nenhuma página relida duas vezes vira marcação em
dobro; a leitura que falha aparece como "não recebi", nunca como falta; o cálculo nunca passa de 100 chamadas por hora no
banco; uma empresa não vê o ponto de outra; a senha trocada vira a frase 5, sem detalhe técnico.

**Ponto P2 — o Jeito C, só com as respostas por escrito.** O terminal do Regem como mais
um coletor: a marcação vai pela inclusão de ponto, com a hora do servidor e a situação de cada envio; o comprovante vem da
Secullum. *Testa:* a marcação aceita como original; a hora sempre a do servidor; o envio que falha fica pendente até o
desfecho, sem marcar duas vezes.

## 13. Os riscos

1. **Credencial por senha de usuário:** se a loja troca a senha, a leitura para. O usuário é só da ligação (D-AG-83), e a
   frase 5 diz o que fazer.
2. **Sem aviso de volta na documentação:** a leitura é periódica, e a frequência aceita não está escrita (pergunta 13).
3. **O limite do cálculo:** 100 chamadas por hora para o banco inteiro; a fila do fechamento, nunca chamada por pergunta.
4. **O manual e o swagger divergem** em duas rotas (pergunta 12).
5. **A escala do restaurante pode não caber no "Horário" da Secullum**, e o AEJ cobra o horário contratual (L2, Q57).
6. **Dependência de terceiro:** o ponto legal mora na Secullum, que já descontinuou um produto [S10]; a pergunta 16 cobre a
   saída.
7. **Suporte por revenda:** um problema pode passar por DMS, revenda e Secullum.
8. **Marcação sem internet com hora informada:** a API aceita qualquer hora nesse caso [S6]; no Jeito C, a hora é a do
   servidor.
9. **Dados pessoais:** CPF, foto e localização vão à Secullum; o contrato de tratamento vem antes (pergunta 15).
10. **Preço sem tabela pública:** sem a resposta por escrito, a loja não sabe quanto vai pagar (perguntas 1 e 2).

## 14. O servidor da fase P1 (ramo `feat/ponto-secullum-p1`, 19/12/2026)

Só o servidor; as telas esperam o protótipo aprovado. Segue a PS-2 e da PS-6 à PS-10 do protótipo.

- **Migration 588, só nuvem:** dez tabelas `secullum_*` — a ligação, as lojas, as pessoas, as marcações, os cartões, os
  dias lidos, as leituras, o cálculo, a fila do cálculo e as chamadas —, todas em `SO_NUVEM` no `backend/edge/sync-daemon.mjs`
  (a mudança do daemon pede o `.exe` no próximo corte).
- **A ligação, só do presidente (PS-2):** `POST /api/v1/ponto-oficial/ligacao` (o e-mail e a senha do usuário da Secullum;
  com um banco só, já devolve as lojas), `ligacao/banco`, `ligacao/lojas`, `ligacao/religar` e `ligacao/desligar`, e
  `GET ligacao/lojas`. O CNPJ de cada loja casa com a empresa da Secullum no servidor. A loja que passa a usar o ponto
  oficial pede o "ciente" de que o terminal do Regem para de marcar nela; o bloqueio do terminal é a PS-4, na parte 2. A
  recusa da Secullum não grava nada. A senha fica cifrada, nunca volta numa resposta e nunca vai à auditoria.
- **A leitura (PS-6):** a rotina roda a cada minuto, e cada empresa lê na hora gravada em `proxima_leitura_em`: em 5
  minutos com a loja aberta, em 30 com ela fechada. As batidas vêm pelo cursor, em páginas de 5.000, relendo os últimos 200
  Ids, com uma linha por Id: a página relida não dobra nenhuma batida. Os cartões de ontem e de hoje são relidos a cada 15
  minutos. Depois das 2 h da loja, a noite pede o cálculo do mês de cada pessoa e relê os cartões do mês. A senha recusada
  vira "Precisa religar" na hora, com uma tentativa a cada 30 minutos, e a leitura fica suspensa na 3ª recusa.
- **A fila do cálculo (PS-7):** o teto de 100 chamadas por hora é por banco. A vaga é reservada antes de cada chamada, com
  uma trava por banco. Sem vaga, a fila espera sem marcar nada; a pendência que falha 8 vezes desiste, e o console conta.
- **As consultas, do presidente e do gerente (o gerente vê só a loja dele):** `GET /api/v1/ponto-oficial/situacao`, `hoje`,
  `mes?competencia=AAAA-MM` (com `colaboradorId`, os dias da pessoa) e `pessoas`. O CPF sai sempre mascarado (PS-9). Sem
  leitura recente, a pessoa aparece "sem leitura", nunca "não bateu", e a falta só conta no dia que a Secullum respondeu. A
  prévia tolera 5 minutos por batida e 10 no dia (PS-8).
- **O console:** `GET /api/v1/distribuicao/ponto-oficial`, para a Diretoria e o Técnico. Mostra cada empresa só em contagens,
  sem e-mail, nome nem CPF (PS-10).

**O contrato para a contratação:** está em `backend/src/common/ponto-oficial-leitura.ts`. O módulo do ponto é `@Global` e
entrega `PONTO_OFICIAL_LEITURA`. Quem roda sem o módulo usa `PONTO_SEM_RELOGIO`, que responde "sem relógio".

```ts
tipoDoRelogioDaLoja(tenantId, unidadeId): Promise<'rep_c_1510' | 'rep_c_671' | 'rep_p' | 'rep_a' | null>
funcionarioNaSecullum(tenantId, unidadeId, cpf): Promise<{ existe: boolean; lidoEm: Date | null }>
```

O `cartaoDoDia` fica no `PontoOficialLeituraService`, fora da interface; a fase 8 da contratação o acrescenta:

```ts
cartaoDoDia(tenantId, colaboradorId, dataDoTurno): Promise<{
  situacao: 'lido' | 'incompleto' | 'sem_batida' | 'nao_lido';
  lidoEm: Date | null;
  batidas: Array<{ tipo: 'entrada' | 'saida_intervalo' | 'volta' | 'saida'; instante: string }>; // ISO com o fuso da loja
  horas: { normais: number; noturnas: number; extras: number } | null; // minutos inteiros, do cálculo da Secullum
}>
```

- `existe` não conta quem saiu da Secullum antes de hoje.
- `horas` é nulo sem o cálculo daquele dia, ou com o cartão mudado depois do cálculo.
- O CPF inválido recusa com 400; o colaborador de outra empresa, com 404.

**PS-12 · as horas e o pagamento saem do cartão tratado** (recomendada, para o dono aprovar). A conta do dia usa o cartão
como a Secullum o mostra depois do ajuste do gerente; isso vale para as horas e o pagamento, também os do intermitente. As
horas normais, noturnas e extras vêm do cálculo da Secullum para aquele dia. A batida como chegou do relógio só diz quem
bateu e alimenta os avisos. Cada batida sai com o fuso da loja e no dia do turno: a saída depois da meia-noite fica no dia
em que o turno começou. *A outra:* fazer a conta pela batida do relógio; sem o ajuste do gerente, a conta sai diferente da
Secullum.

**A confirmar:**

1. A hora noturna do cálculo da Secullum: já vem reduzida (52 minutos e 30 segundos) ou em minutos de relógio [confirmar
   com a Secullum].
2. O 404 da Secullum hoje vale como recusa do pedido [confirmar].
3. A validade do token: o manual não diz; sem o `expires_in`, o Regem supõe 1 hora [confirmar].
4. As rotas do ponto não pedem o módulo "Terminal de Ponto" ligado [confirmar com o dono].
5. Como a Secullum marca o dia do cartão no turno que passa da meia-noite, o ajuste de troca de dia [confirmar com a
   Secullum].
6. O fuso no AEJ: o AFD da 1510 não traz o fuso, e quem o põe é a Secullum (seção 0A) [confirmar com a Secullum].
7. Se o Blue da 1510 aceita a pessoa pelo CPF ou só pelo PIS (seção 0A) [confirmar].

**Os testes:**

- `regras.spec.ts`: as regras puras — o tipo de cada batida, o turno da madrugada, a tolerância e as horas por grupo.
- `ponto-oficial-pg.spec.ts`: Postgres de verdade e uma Secullum falsa local. Cobre a recusa sem gravar e a página relida
  sem dobrar; o teto de 100 por hora na corrida e na fila; "não li" ≠ "não bateu"; duas empresas separadas; as 3 recusas e o
  religar; o desligar; o CPF mascarado e a senha que nunca sai.

**Fica para a parte 2:**

- A PS-4: o terminal e o "Meu ponto" param nas lojas da Secullum.
- A PS-5: ao desligar, o presidente escolhe o terminal.
- As telas e a PS-11 (os avisos de ponto do Mister).
- O `.exe` pela mudança do `sync-daemon.mjs`.

## Fontes (lidas em 15/12/2026)

- **L1** Portaria MTP nº 671/2021, compilada em 08/12/2026:
  <https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/legislacao/portarias-1/portarias-vigentes-3/WORDPortarian671de8denovembrode2021compilada08.12.20261.pdf>
- **L2** Perguntas e Respostas da Portaria 671:
  <https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/fiscalizacao-do-trabalho/Perguntas%20e%20Respostas%20REP>
- **L4** Leiaute do AFD:
  <https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/fiscalizacao-do-trabalho/leiaute-do-arquivo-fonte-de-dados-afd.pdf>
- **L5** Portarias consolidadas:
  <https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/legislacao/portarias-1/portarias-vigentes-3/portarias-consolidadas>
- **L6** Lei 13.874/2019: <https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2019/lei/l13874.htm> · **L7** Decreto
  10.854/2021: <https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2021/decreto/D10854.htm> · **LGPD** (Lei 13.709/2018):
  <https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709.htm>
- **S1** <https://www.secullum.com.br/pt/produtos/secullum-rh> · **S2** <https://www.secullum.com.br/pt/sobre> · **S3**
  <https://www.secullum.com.br/pt/produtos/secullum-rh/ponto> · **S4** <https://www.secullum.com.br/en/canal-cliente/perguntas/833>
- **S5** swagger: <https://pontowebintegracaoexterna.secullum.com.br/swagger/v1/swagger.json> · **S6** manual:
  <https://github.com/Secullum/PontoWebIntegracaoExternaExemplo/blob/master/Integracao_Externa_Ponto_Web.pdf>
- **S7** <https://www.secullum.com.br/pt/perguntas-frequentes/1115> · **S8**
  <https://github.com/Secullum/PontoWebIntegracaoExternaExemplo> · **S9**
  <https://www.secullum.com.br/pt/perguntas-frequentes/1082> · **S10** <https://www.secullum.com.br/pt/perguntas-frequentes/1123>
- **S11**
  <https://www.jornaldocomercio.com/ge2/noticias/2026/03/1240836-ha-26-anos-no-mercado-startup-gaucha-voltada-a-solucoes-de-rh-lanca-primeira-ia.html>
  · **S12** <https://www.b2bstack.com.br/product/ponto-secullum-web> · **S13** <https://www.secullum.com.br/pt/perguntas-frequentes/1096>
- **R1** <https://loja.impactotecnologia.com.br/softwares-de-ponto/> · **R2**
  <https://lojadoponto.com.br/sistema-de-ponto-web-ultimate-ate-10-funcionarios-plano-mensal.html> · **R3**
  <https://virtuallsolutions.com.br/product.asp?k=0Wsd45S4T0H12Llg5Mj7sKM14hK0hy362xXkK2115bZb>
- **A1** <https://pontotel.com.br/sobre-nos/>, <https://www.pontotel.com.br/planos/> e
  <https://docs-api.pontotel.com.br/en/referencia/api/> · **A2** <https://www.oitchau.com.br/pricing/> e
  <https://www.b2bstack.com.br/product/oitchau>
- **A3** <https://neofeed.com.br/negocios/totvs-faz-ma-de-r-380-milhoes-e-reforca-seu-curriculo-na-area-de-rh/> · **A4**
  <https://solides.com.br/produtos/controle-de-ponto-digital/> e <https://solides.com.br/modulos-gratuitos/> · **A5** <https://documenter.gw.postman.com/view/metadata/RWMCvVxN> e
  <https://www.b2bstack.com.br/compare/ponto-secullum-web-vs-pontomais>

## 15. Parte 2 — PS-4, PS-5 e PS-11 (ramo `feat/ponto-secullum-p1`, 19/12/2026)

O dono aprovou o protótipo com as PS-1 a PS-12 recomendadas em 19/12/2026. Esta parte é só o servidor; as telas são feitas em
outra pasta, sobre este contrato.

**A marca que desce para a loja (PS-4).** A migration 588 é toda só da nuvem, e o servidor da loja precisa saber, sem internet,
que a loja bate o ponto na Secullum. Por isso a marca mora numa tabela que JÁ desce: a linha `modulo = 'ponto_oficial'` de
`modulo_ativacao` (`sync-config`: 'desce'; `sync-daemon`: VOLTA_DA_NUVEM; só a nuvem escreve). Assim nenhuma tabela nova chega à
loja e não há migration nova para ela (V1, V21, V53). Os estados:

- `ativo = true`: a loja bate o ponto na Secullum desde `updated_at`, que é o mesmo instante do `ligada_em` e do período.
- `ativo = false`: a loja saiu com "continua sem marcar" (PS-5).
- Sem a linha: normal.

A chave fica fora da lista dos módulos. A tela de módulos não a mostra (`estado()` filtra) e o `POST /modulos` a recusa com
"Módulo inválido.". A leitura é só por `common/ponto-na-secullum.ts`; o `ativo()` dos módulos nunca a lê.

**As portas (PS-4), na nuvem e no servidor da loja:**

- `POST /api/v1/ponto/marcar` (terminal, web e app) confere a loja em uso e a loja do corpo (`unidadeId`, a do terminal). A
  recusa vem antes do módulo do terminal: 409 com o corpo `{ code, message, desde }`.
  - Loja na Secullum: `code: 'PONTO_NA_SECULLUM'`, `message: 'O ponto desta loja é batido no relógio da Secullum.'`.
  - Loja que saiu com o ponto desligado: `code: 'PONTO_DO_REGEM_DESLIGADO'`, `message: 'O ponto do Regem está desligado nesta
    loja desde que ela saiu da Secullum. O presidente religa o Terminal de Ponto em Visão C&O › Módulos do produto.'`.
- `POST /api/v1/ponto/marcacao-manual` (a gestão e o Mister): a hora informada a partir da ligação é 409 `PONTO_NA_SECULLUM`, com
  a frase "O ponto desta loja é batido no relógio da Secullum: a marcação esquecida se inclui na Secullum, com o motivo.". Na
  nuvem, o mesmo vale dentro de um período antigo (`secullum_loja_periodo`). A hora de antes da ligação entra.

**A fila sem internet (PS-4).** O servidor da loja que gravou marcações antes de a marca descer manda-as pelo envio de sempre.
Na nuvem, o `push` de `ponto_marcacao` confere cada linha contra os períodos da loja (`secullum_loja_periodo`, mig 588):

- A hora do aparelho é corrigida pela hora da nuvem: `corrigida = marcado_em − desvio`. O desvio sai da hora da assinatura do
  envio (`ts`), só com a assinatura e a sequência conferidas, limitado a 15 minutos. Envio sem assinatura conta desvio 0.
- Dentro de um período, a marcação NÃO entra em `ponto_marcacao`. Vai para `ponto_marcacao_recusada` (mig 588, só nuvem; sem a
  foto; o id é o da loja), com o motivo `ponto_na_secullum`, o desvio e o início do período.
- A loja recebe no resultado do envio `{ recusadas, codigo: 'PONTO_NA_SECULLUM' }` (aditivo; o daemon ignora o que não conhece) e
  a nuvem registra no log.
- O reenvio não duplica (`on conflict (id) do nothing`). A conferência do envio por id (`/sync/conferir-envio`) conta a recusada
  como entregue, senão a descarga da reinstalação a reenviaria para sempre.
- A marcação feita antes da ligação entra como sempre.

No servidor da loja, a marcação que ele gravou nessa janela aparece como "não gravada" pela mesma régua: feita numa loja com a
marca ligada, com a hora corrigida pelo desvio que o daemon mede (`sync_state.relogio_desvio_s`), igual ou depois do `desde`.

**O que as telas leem (o contrato):**

| Onde | Rota | Campos |
|---|---|---|
| Terminal de ponto, antes de marcar | a resposta do `POST /api/v1/auth/pin`, a leitura que ele já faz (a sessão do PIN só abre a marcação e a foto) — da loja do terminal | `pontoNaSecullum` (boolean ou null = não leu), `pontoNaSecullumDesde` (ISO ou null), `pontoDoRegemDesligado`, `codigoDoPonto`, `fraseDoPonto`, `marcacoesNaoGravadas` (as da pessoa, 7 dias: `{ id, colaboradorId, unidadeId, tipo, marcadoEm, desde }`), `marcacoesNaoGravadasLidas` |
| "Meu ponto" | `GET /api/v1/ponto/situacao` (nova; a loja em uso) | `unidadeId`, `pontoNaSecullum`, `pontoNaSecullumDesde`, `pontoDoRegemDesligado`, `codigo`, `frase`, `marcacoesNaoGravadas`, `marcacoesNaoGravadasLidas` |
| Menu (PS-3) | `GET /api/v1/modulos/meus` | `ponto_oficial`: a loja da pessoa bate o ponto na Secullum; para o presidente sem loja fixa, alguma loja da empresa |
| Gerenciamento de ponto | `GET /api/v1/ponto-oficial/situacao` | `naoGravadas`: quantas foram recusadas em 30 dias, na loja em uso |
| Gerenciamento de ponto | `GET /api/v1/ponto-oficial/marcacoes-nao-gravadas` (nova; presidente e gerente, a loja em uso) | `{ total, maisDeCem, itens: [{ id, colaboradorId, nome, unidadeId, loja, tipo, origem, marcadoEm, dia, desde, recusadaEm, batidasNaSecullum }] }` — `batidasNaSecullum` são as batidas da pessoa no dia (HH:MM); nulo = sem a Secullum ligada, ou a pessoa sem CPF ou fora dela. O CPF nunca sai |

O terminal não tem leitura própria antes do PIN (o pareamento guarda só a loja). A tela de descanso pode guardar o último
`pontoNaSecullum` que o PIN trouxe e deixar o PIN à mão: o próximo PIN atualiza.

**PS-5 — ao desligar, o presidente escolhe o terminal.**

- `POST /api/v1/ponto-oficial/ligacao/desligar` passa a exigir `{ terminalVoltaAMarcar: boolean }`. Sem ele, 400 "Diga o que
  acontece com o terminal de ponto do Regem nas lojas que saem da Secullum: "terminalVoltaAMarcar" (true ou false). Nada foi
  gravado."; com outro valor, 400 'Informe "terminalVoltaAMarcar" (true ou false).'.
- A resposta: `{ estado: 'desligado', terminalVoltaAMarcar, lojas, terminalDesligadoNa: 'rede' | 'lojas' | null }`.
- Desligar tira as lojas do ponto oficial (o uso, o `ligada_em` e o período). Ligar de novo pede as lojas e o "ciente" outra vez.
- `true` (volta a marcar): a marca sai. O terminal segue o módulo Terminal de Ponto como estava.
- `false` (continua sem marcar, o recomendado):
  - A marca fica desligada e o Terminal de Ponto é desligado nessas lojas: por loja, ou na rede quando a empresa tem uma loja
    só. A tela de módulos, com uma loja só, mostra só a rede; por isso a exceção da loja sai.
  - O desligado entra na trilha dos módulos (`modulo_desativado`, motivo `saiu_da_secullum`).
  - O caminho que já existe para religar é **Visão C&O › Módulos do produto › Terminal de Ponto** (a rede, ou "Exceções por loja"
    com mais de uma loja). Ligar o Terminal de Ponto tira a marca das lojas em que ele ficou ligado de fato (a mesma precedência
    do `ativo`), e a auditoria leva `pontoDoRegemReligado`.
- `POST /api/v1/ponto-oficial/ligacao/lojas`: cada loja pode levar `terminalVoltaAMarcar`. A loja desmarcada sai com essa
  escolha; sem ela, o recomendado (continua sem marcar).

**PS-11 — o aviso de ponto esquecido do Mister nas lojas da Secullum.**

- A escala dessas lojas conta as batidas da CÓPIA lida da Secullum, pelo `PontoOficialLeituraService.batidasNasJanelas`, numa
  janela de 3 h antes a 6 h depois do turno. Nenhuma chamada à Secullum.
- Alguma batida conta como entrada; um número par de batidas, como saída (o "saiu" da consulta de hoje).
- A falta só abre com a leitura das batidas que deu certo DEPOIS do momento que ela cobre (`leituraCobreAFalta`): "não li" nunca
  vira "esqueceu". A pessoa sem CPF ou fora da Secullum fica de fora.
- O módulo do terminal não conta nessas lojas, e o texto diz "O ajuste é na Secullum, com o motivo.".
- O aviso do fechamento do mês (`ponto_do_mes`): ver a parte 3, abaixo.

**Migration 588 (só nuvem), parte 2:** `secullum_loja_periodo` (um período aberto por loja, índice único) e
`ponto_marcacao_recusada`. As duas entram em SO_NUVEM no `sync-daemon.mjs`, e a conferência no mesmo Run passa a contar 12
tabelas e 11 índices. Nenhuma tabela nem coluna nova no servidor da loja.

**Pede `.zip` e `.exe`:**

- O `.zip`: o servidor da loja roda o `PontoService`, o `AuthService` e o `ModuloService` novos (a trava sem internet, a resposta
  do PIN e o `/modulos/meus`).
- O `.exe`: o `sync-daemon.mjs` mudou (SO_NUVEM, também na parte 1).

**Os testes:**

- `ponto-oficial-pg.spec.ts`, Postgres e a Secullum falsa, cobre:
  - a marca, o período e o `ligada_em` no mesmo instante;
  - a recusa nas portas, na nuvem e com `EDGE_MODE`, para terminal, web e app, inclusive pela loja do terminal;
  - a outra loja marca;
  - a inclusão da gestão antes e depois;
  - a fila: antes entra, depois é recusada e guardada, e a hora corrigida pela assinatura (o relógio da loja 2 min adiantado);
  - o reenvio sem dobrar e a conferência por id;
  - a lista e a contagem da gestão, com as batidas da Secullum;
  - o "Meu ponto" e o PIN, na nuvem e no servidor da loja;
  - V130 (outra empresa não vê nada);
  - o aviso do ponto esquecido na loja da Secullum (abre com a leitura, não abre sem ela, fora quem não se sabe);
  - o desligar sem a escolha (400, nada gravado);
  - "continua sem marcar" com três lojas, até religar pela tela de módulos;
  - com uma loja só, o desligado na rede e o religar da rede.
- `mister-avisos.regras.spec.ts`: a régua `leituraCobreAFalta` e os textos.

**A confirmar:**

1. A frase da tela de descanso do terminal sem o PIN, pois o terminal não tem leitura antes dele; ver o contrato acima. Decisão
   das telas.
2. ~~O aviso do fechamento do mês do ponto na empresa com o ponto oficial~~ — feito na parte 3 (a PS-11 aprovada: o resumo
   da Secullum no lugar do arquivo do Regem, por loja).
3. ~~O aviso "a senha da Secullum mudou"~~ — feito na parte 3 (as conversas 4 e 5 aprovadas).
4. A marcação recusada guarda o registro, mas não a foto: a foto continua no disco da loja e sai pela retenção da LGPD de lá.
   A retenção de `ponto_marcacao_recusada`: 70 dias, como as cópias (parte 3).

### 15.1 Parte 3 — o arquivo do mês, o aviso da senha e a limpeza das recusadas (19/12/2026)

**O arquivo do ponto do mês nas lojas da Secullum (PS-11).** A decisão é por loja e por mês; a empresa pode ter as duas.

- A loja com período na Secullum em algum dia do mês (`secullum_loja_periodo`, pela meia-noite de Brasília) sai do arquivo do
  Regem daquele mês: do fechamento (`gerarFechamento` → `detectarPendenciasMes`), do espelho em PDF e do carimbo "ponto
  enviado" do `enviarEspelhoContador`. A loja da pessoa é a do cadastro (`colaborador.unidade_id`); a pessoa sem loja fica no
  arquivo. No servidor da loja (lá só roda o PDF; o fechamento é só da nuvem) vale a marca de agora.
- O aviso `ponto_do_mes` da empresa com loja na Secullum no mês junta duas partes:
  - a do Regem, quando há loja fora da Secullum: o fechamento, as pendências e o envio do arquivo do Regem à contabilidade;
  - "Pela Secullum (o arquivo oficial do ponto destas lojas sai da Secullum):", uma linha por loja, com as horas do CÁLCULO
    da Secullum (normais, extras e noturnas; nada em R$) das pessoas da loja que estavam na Secullum no mês, pelo CPF.
- Só conta o cálculo do mês INTEIRO (`ate` no último dia). Nenhum: "o resumo de <mês> ainda não chegou ao Regem." — nunca
  zero. Parte das pessoas: "k de n pessoas · … — o cálculo da outra (das outras N) ainda não chegou". A lista de pessoas da
  Secullum que nunca chegou também é "ainda não chegou"; lida, e ninguém da loja casa pelo CPF: "ninguém da loja está na
  Secullum pelo CPF.".
- Sem loja do Regem no arquivo (`dados.arquivoDoRegem: false`): sem o PDF e sem "Enviar ao contador" e "Ver antes". A empresa
  que já mandou o arquivo do Regem do mês não recebe a parte da Secullum (o aviso do mês terminou).
- A leitura: `PontoOficialLeituraService.resumoDoMes(tenantId, competencia)`, só do banco (nenhuma chamada à Secullum).
- No mês da troca, a loja conta como da Secullum no mês inteiro: as marcações do Regem antes da ligação não vão no arquivo do
  Regem (continuam no AFD do REP-P do Regem) [confirmar com o dono: separar o mês da troca pelo dia da ligação].

**O aviso "a senha da Secullum mudou" (conversas 4 e 5 do protótipo).**

- Tipo novo no catálogo: `ponto_oficial_parou`, grupo "Pessoas e ponto", título "A senha da Secullum mudou", ligado, ao
  presidente (só ele religa, PS-2). A tela Mister › Avisos e relatórios lê o catálogo pela API (`GET /api/v1/mister/avisos`):
  nada muda no front.
- Um aviso por EPISÓDIO. A 1ª recusa grava `secullum_ligacao.senha_recusada_desde`, e a chave do aviso leva esse instante: as
  novas tentativas e a suspensão na 3ª não abrem outro. Religar, a Secullum voltar a aceitar a senha guardada, ligar e
  desligar limpam a coluna: a situação some e o aviso fecha calado (sem "resolvido"). A recusa seguinte abre outro.
- O texto é fixo (o grupo "Pessoas e ponto" não é escrito pela IA): "O ponto parou de chegar porque a senha da Secullum mudou.
  Peça a quem cuida da Secullum para religar.".
- O botão "Como religar?", só pela API oficial: o id `perg:religar-secullum` não é de nenhum serviço, então o toque segue como
  uma mensagem da pessoa (o título e a citação do aviso) e quem responde é a IA, com o mapa do Regem — sem frase fixa. Pela
  conexão por QR o botão não vai: lá ele vira "1." e a resposta "1" chegaria à IA sem a citação. Nenhum serviço pode
  registrar um botão com o prefixo `perg:`.

**A limpeza das recusadas.** A rotina das 03:40 (`limparDesligadas`, só nuvem) apaga de `ponto_marcacao_recusada` as
marcações com mais de 70 dias (pela hora da marcação), o mesmo prazo das cópias, de toda empresa.

**Migration 588 (ainda não aplicada na nuvem):** mais a coluna `secullum_ligacao.senha_recusada_desde`, idempotente
(`add column if not exists`). Nenhuma tabela nova; a classificação do sync não muda.

**O que muda no contrato:**

- `GET /api/v1/mister/avisos` traz o tipo novo `ponto_oficial_parou`.
- O aviso `ponto_do_mes` ganha `dados.arquivoDoRegem` e `dados.lojasDaSecullum`, só na empresa com loja na Secullum no mês.
- O fechamento, o espelho em PDF (`GET /api/v1/ponto/fechamentos/:competencia/pdf`) e o envio ao contador deixam de fora as
  pessoas das lojas da Secullum no mês. Nenhuma rota nova.

**Para as telas:** o cartão do fechamento em Gerenciamento de ponto pode dizer que as lojas da Secullum ficam fora do arquivo
do Regem; quando a tela de religar existir, o caminho dela entra no guia de uso do Mister (`mister-guia-de-uso.ts`, V65), para a
IA responder o "Como religar?" com o caminho certo.

**Os testes:**

- `ponto-oficial-pg.spec.ts`: o episódio da senha pela recusa de verdade (abre na 1ª, o mesmo na 2ª e na 3ª, fecha ao
  religar, outro na recusa seguinte, fecha quando a Secullum volta a aceitar, outra empresa não vê); o arquivo do mês (só a
  Secullum sem fechamento, as duas partes, o cálculo que chega, o PDF sem as lojas da Secullum, o enviado encerra, a lista que
  não chegou, V130); a limpeza (71 dias sai, 69 fica, outra empresa fica, não roda no servidor da loja).
- `mister-pg.teste-spec.ts` (pela `ia-empresa-pg.spec.ts`): a volta manda UMA vez por episódio, só ao presidente, com o botão;
  fecha calado; a recusa seguinte manda de novo; o toque em "Como religar?" entra na fila como a pergunta; o catálogo com 28.
- `mister-avisos.regras.spec.ts` e `mister-ponto-do-mes.spec.ts`: a chave, a frase, o botão e as linhas do resumo.

### 15.2 Parte 4 — as lacunas da PR (19/12/2026)

O que faltava do protótipo aprovado (PS-1 a PS-12) e três decisões tomadas pela regra das recomendadas do dono. Sem migration
nova: a 588 (ainda não aplicada na nuvem) ganhou `secullum_ligacao.pausada_em`, `pausada_por` e `pausa_motivo` (com a regra
`ck_secullum_ligacao_pausa` — agora são 7 regras na tabela) e `secullum_pessoa.casado_em`.

**Feito (servidor e telas):**
- **"Meu ponto" na loja da Secullum** — `GET /api/v1/ponto-oficial/meu/batidas` (só nuvem; o colaborador do token, qualquer
  nível, sem parâmetro): os 7 dias da própria pessoa, hoje primeiro, com a escala, as batidas do cartão tratado e a situação
  (`lido`, `incompleto`, `sem_batida`, `nao_lido` — "não li" ≠ "não bateu", V37); sem ligação, o `motivo` (`sem_cpf`,
  `fora_da_secullum`, `sem_ponto_oficial`…). A tela esconde o bloco "Marcações de hoje" do Regem e mostra "As suas batidas na
  Secullum"; no servidor da loja, só a nota de abrir no Regem da nuvem.
- **Console da DMS** — `GET /api/v1/distribuicao/ponto-oficial/:tenantId` (a gaveta: a ligação, a leitura, o cálculo, as
  divergências só em contagens, a credencial, a pausa e a trilha "O que aconteceu" — da auditoria da empresa só a ação e o
  perfil, das ações da DMS sem o nome, das leituras a primeira, a última e as falhas) e as ações `POST …/ler-agora`,
  `…/pausar` (`{ situacaoVista, motivo }`, motivo de 1 a 300 letras), `…/retomar` e `…/tentar-de-novo` (a suspensa ganha UMA
  tentativa: recusas 2). Cada ação leva a situação que a tela mostrou e só age se ainda é ela (409 `SITUACAO_MUDOU` com a de
  agora); a auditoria da distribuição vai na MESMA transação (sem ela, nada muda); repetir o que já está feito devolve
  `jaEstava` sem gravar de novo. Pausada, a rotina não lê nem apaga; a loja vê a hora da última leitura. Diretoria e Técnico.
- **O que faltava na tela** — `situacao.ligadoPor`; as contagens de cada banco na escolha ("2 empresas · 17 funcionários",
  três bancos por vez, até 10; a falha vira "—"); o "Casou: pelo CPF, em …" (`casadoEm`, marcado pela leitura das pessoas) e o
  "Conferir de novo" (`POST /api/v1/ponto-oficial/pessoas/conferir`, presidente e gerente, um por minuto — 429 antes); o "há
  X min" de quem ainda não bateu (`esperadoEm` e o `agora` do servidor, V144); no mês, `diasTrabalhados` (dias com batida no
  cartão), `atrasoMin` (pela prévia) e `doCalculo` (as colunas "Trab.", "Atras." e "Faltas" quando a loja as configurou no
  cálculo da Secullum; nulas quando não existem — o swagger não fixa as colunas: dependem de cada loja).
- **Guia de uso do Mister** — a seção "Religar a Secullum" (Pessoas › Gerenciamento de ponto › cartão "Ponto oficial ·
  Secullum" › "Religar"), com a imagem do "como faço" gerada pelo roteiro `ponto-oficial`.

**Decisões pela regra das recomendadas (19/12/2026):**
- **4 · O mês da troca, cada dia de uma fonte só.** Antes do dia da ligação da loja, o arquivo e o fechamento do Regem; do dia
  da ligação em diante, a Secullum; o dia em que a loja sai da Secullum já volta ao Regem. Vale para as pendências, o
  fechamento, o PDF do espelho, o envio ao contador (a loja só sai do carimbo com o mês inteiro na Secullum) e o resumo do
  Mister (pelas linhas dos dias do `Calcular`; a linha da loja diz "(de 15/03 a 31/03; antes, no arquivo do Regem)"). A régua
  é uma só: `diasDaSecullumNoMes` (`common/ponto-na-secullum.ts`), pelos períodos na nuvem e pela marca no servidor da loja.
- **5 · A credencial que não abre com a chave da DMS** não culpa a senha: a tela e o aviso do Mister dizem "O ponto parou de
  chegar da Secullum. Para voltar, religue informando de novo a senha do usuário da Secullum."; o console mostra a causa
  (`credencial_nao_abre`).
- **7 · O cartão do fechamento do ponto**: a loja em uso (ou todas as lojas) na Secullum o mês inteiro mostra "O fechamento do
  ponto desta loja é feito na Secullum", sem os botões do Regem; na empresa mista, o fechamento do Regem segue e o cartão diz
  quais lojas ficam fora do arquivo (`GET /api/v1/ponto/fechamentos` ganhou `lojasDaSecullum`, `todasNaSecullum` e
  `lojaAtualNaSecullum`).

**Pendente:**
- **"Mudar as lojas depois de ligado"**: o servidor já aceita (`POST /ligacao/lojas`), mas o protótipo não tem o fluxo — não
  há tela. Hoje, para mudar as lojas: desligar e ligar de novo.
- Os itens "a confirmar com a Secullum" da seção 14 continuam (a hora noturna reduzida, a virada do dia, PIS × CPF no Blue,
  os nomes das colunas do cálculo de cada loja) — o teste com a conta real responde.
- O que pede: `.zip` (o servidor da loja roda o PDF e o fechamento com a régua nova) e o `.exe` que já estava pendente (o
  `sync-daemon.mjs` da parte 2).
