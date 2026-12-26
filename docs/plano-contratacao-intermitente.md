# Plano — Contratação intermitente no Regem

> **Aprovado pelo dono em 17/12/2026** ("tudo autorizado com as recomendações"): as 27 decisões (CI-1 a CI-27) com a
> opção recomendada, a (a). A **CI-21** ficou no **modo híbrido**, escolhido pela contabilidade da loja no mesmo dia: o
> Regem envia a admissão ao eSocial e a contabilidade envia o resto (seção 4).
> Esta é a versão do repositório. Ela não traz dados da loja real, e os exemplos usam uma loja inventada, a "Burger da
> Praça". O levantamento completo, com as fontes de cada fato, as contas e as 19 perguntas à contabilidade, fica fora do
> git, com o dono.
> **Fase 0 (#1774):** o plano e o protótipo `mockups/regem-contratacao-intermitente.html` (versão 1), **APROVADO pelo dono
> em 18/12/2026** ("1 aprovado e seguir com recomendações").
> **Frente 1 (fases 1 e 2, num PR só):** a pré-entrevista pelo atendente e a vaga CLT que nasce da Escala, com as
> migrations **580** (a pré-entrevista, a decisão e os ajustes) e **581** (a vaga, o turno em aberto, o piso da função e o
> acordo coletivo), as duas só na nuvem. As frentes 2 a 5 esperam esta no ar. O que entrou e as diferenças do protótipo
> estão no changelog de 18/12/2026 em `docs/decisoes-design.md` §6. Ficam para a frente 2: o "Contratar" com o vínculo
> (hoje continua como horista), a medida da distância (a rota segue no servidor, sem uso na tela) e o "Avisar o banco de
> talentos" que hoje só lê a situação "Banco de talentos".
> **Frente 2 (fases 3 a 5, num PR só):** a admissão, o contrato e o registro no eSocial, com as migrations **582** (o
> vínculo "intermitente", a permissão `admissoes`, o módulo `contratacao` desligado e as marcas "menor de 18" e "admissão
> pendente", que descem à loja), **583** (a admissão pelo link seguro de 7 dias, os dados do S-2200, os documentos cifrados,
> a chave Pix cifrada e o ASO), **584** (o envelope do contrato, no papel ou pela ZapSign, que nasce desligada) e **585** (o
> envio ao eSocial, desligado em cada empresa) — as três últimas só na nuvem. O "Contratar" com o vínculo só funciona com o
> módulo ligado; o intermitente só é gravado com todos os servidores de loja da empresa na versão 1.30.22 (a loja sem a 582
> recusaria o vínculo novo). A Escala barra o menor de 18 entre 22h e 5h e quem ainda está em admissão. O que entrou e as
> diferenças do protótipo estão no changelog de 18/12/2026 em `docs/decisoes-design.md` §6. Ficam para depois: recontratar
> quem já passou pela empresa (o CPF é único na empresa, mig 576), os dependentes além dos códigos 01, 03 e 99 \[confirmar
> com a contabilidade\], os 90 dias até apagar os arquivos da admissão encerrada \[confirmar com o jurídico\], outro país além
> do Brasil na página do link e o termo aditivo da vaga CLT.
> **Frente 3 (fases 6 a 8, num PR só):** o turno oferecido, a convocação formal e a conta do dia com o recibo, com as
> migrations **589** (o turno oferecido, só as contagens, que descem à loja), **590** (os avisos, o link da página do
> trabalhador, a convocação e o PIS) e **591** (a conta do dia, o lançamento do pagamento, o histórico e o vale do turno) — a
> 590 e a 591 só na nuvem. A página do trabalhador é a `/t/<código>`, sem login. Até a frente 4, a loja paga pelo app do banco
> e lança o pagamento com o comprovante. O que entrou e as diferenças do protótipo estão no changelog de 19/12/2026 em
> `docs/decisoes-design.md` §6. **A fase 9 (o fechamento do mês) fica para um PR próprio:** ela depende de a contabilidade
> dizer o formato que o programa de folha importa e quem gera o comprovante do INSS e do FGTS (pergunta 8).
> **Frente 5 (fase 11, num PR só):** o entregador intermitente, com os 30% de periculosidade na convocação e na conta do
> dia, e o MEI no modo prestador: fora da Escala e do ponto, o pedido é oferecido e ele escolhe, o pagamento é por entrega e
> só sai com a NFS-e. As migrations são a **596** (o vínculo "mei", que desce à loja) e a **594** (o cadastro do entregador, o
> substituto, a pasta do motofrete, o km de cada saída, a oferta do pedido e a nota de serviço, só na nuvem). Ela foi
> construída antes da frente 4 e da fase 9, que esperam respostas de fora. O que entrou e as diferenças do protótipo estão no
> changelog de 20/12/2026 em `docs/decisoes-design.md` §6. Ficam com a contabilidade: a confirmação dos 30%, quando o km é
> pago, o que fazer com a diária e as taxas do intermitente e o laudo de periculosidade \[confirmar\].
> **Decisão do dono de 25/12/2026:** o app do entregador sai **sem as opções trabalhistas** até o recurso ser liberado para uso: a
> tela do MEI fica no código e fora do app gerado (`app-entregador/README.md`). O km de cada saída (CI-11) só é medido nas lojas
> com a Contratação ligada, e só das saídas que começaram depois de ligar.
> **Proposta de 19/12/2026, NÃO APROVADA:** a assinatura pelo próprio Regem, sem a ZapSign e sem custo por documento
> (seção 8). No mesmo dia, o dono manteve a ZapSign (CI-23): "vamos manter o zap singner e continuar o plano". A aba saiu
> do protótipo, que voltou à versão 1; ela continua no histórico do #1791.
> **Ponto oficial pela Secullum (19/12/2026):** o dono decidiu que o ponto oficial é a Secullum, lendo o relógio que a loja
> já tem (`docs/plano-ponto-secullum.md`). Isso muda os passos 8 e 10 e as fases 7 e 8: a convocação confere se a pessoa
> está no relógio, e as horas da conta do dia vêm do cartão do dia lido da Secullum.

## 0. O pedido do dono (15/12/2026)

"quero automatizar meu sistema de contratação de horistas ou diaristas, iremos contratar na forma de contratação de
jornada intermitente que apos o dia de trabalho podemos ja calcular o pagamento e transferir ao colaborador. verifique a
api esocial o que podemos usar, assinaturas do colaborador pelo docusin, para haver legalidade, faça buscas e pesquisas
para o processo se encaixar na legalidade e tratamento trabalhista vigente, para evitar passivos trabalhistas. a loja faz
a escala informa a disponibilidade de vagas nos dias com antecedencia e os colaboradores no banco disponiveis informam a
disponibilidade ou nao de trabalhar com antecedencia. [...] podemos usar o atendente para fora da area de atendimento ou
ate mesmo durante horario de atendimento, realizar uma pre entrevistas para triagem e contratação, levantando todos os
dados e pendencias, levando em conta ate gasto e transporte, para analise encaminhamento de documentos assinatura e
iniciar disponibilidade na base ou para jornadas intermitentes ou para preencher vagas que podem ser abertas no formato
clt e jornada disponivel [ 12x36 ou 5x2]."

**Em uma frase:** a pessoa passa uma vez pela admissão. Depois, cada turno da Escala vira uma convocação, uma conta e um
Pix no mesmo dia, e o mês fecha com a contabilidade.

## 1. Como fica: os 12 passos em três faixas

### Uma vez por pessoa, do interesse à admissão

1. **Ficha no banco.** O candidato preenche a ficha pelo QR ou pelo link do robô e entra no banco de talentos. Isso já
   existe: Pessoas › Candidatos (`docs/plano-vagas-candidatos.md`).
2. **Pré-entrevista.** O atendente virtual faz perguntas fixas, a qualquer hora, no número do atendimento. Ele grava as
   respostas na ficha e faz o resumo (a IA nasce desligada). CPF, documentos e chave Pix nunca passam pelo chat.
3. **O gerente decide.** Ele vê o resumo e as pendências e escolhe entre intermitente, vaga CLT 12x36 ou 5x2 e não
   seguir. A decisão leva um motivo de lista fechada e o PIN.
4. **Documentos e exame.** Os dados do eSocial e os documentos chegam pelo link seguro do Regem. O exame admissional (o
   ASO) é feito antes do 1º turno.
5. **Contrato por escrito.** O contrato traz o valor da hora e é assinado eletronicamente, pelo link enviado no WhatsApp.
6. **Registro no eSocial.** O Regem envia o S-2190 (registro preliminar) ou o S-2200 (admissão), na categoria 111 (a do
   intermitente), até a véspera do 1º turno. É o modo híbrido, seção 4.

### A cada turno, da Escala ao Pix no mesmo dia

7. **Turno oferecido.** A loja marca o turno na Escala com pelo menos 5 dias corridos de antecedência. Quem está na base
   diz em até 2 dias se pode; sobram os 3 dias corridos da convocação \[inferência\].
8. **Quem pode.** Só entra quem tem o contrato assinado, o ASO "apto" e o registro aceito no eSocial. Ainda não se sabe
   se basta o S-2190 completo ou se é preciso o S-2200 aceito \[confirmar com a contabilidade\]. Na loja com o ponto
   oficial ligado, a pessoa também precisa estar no relógio: o gerente a cadastra na Secullum (CPF e PIS) e cadastra a
   digital no próprio relógio antes do 1º turno.
9. **Convocação formal.** Sai com pelo menos 3 dias corridos de antecedência. A pessoa tem 1 dia útil para responder, e
   o silêncio vale como recusa.
10. **Trabalho e ponto.** A entrada, o intervalo e a saída ficam no ponto. Na loja com a Secullum ligada, a pessoa bate no
    relógio da loja, e o Regem lê o cartão do dia alguns minutos depois; ali o terminal do Regem deixa de marcar. Na loja
    sem a Secullum, vale o ponto do Regem.
11. **Conta e Pix no dia.** A conta soma as cinco parcelas e desconta o INSS. O gerente aprova com o PIN, o Pix cai na
    chave da própria pessoa e o recibo vai pelo WhatsApp. O vale-transporte vai no cartão, nunca no Pix.

### No fim do mês, o acerto com o governo

12. **Guias e eSocial.** O Regem entrega à contabilidade o resumo do mês de cada pessoa. A contabilidade transmite até o
    dia 15 o S-1200 (remuneração), o S-1210 (pagamentos) e o S-1299 (fechamento). O FGTS vai pela guia até o dia 20.

**Quando a vaga é CLT:** segue os passos 1 a 6 com o contrato CLT e a categoria 101. Depois, entra na Escala como
qualquer colaborador.

## 2. A base legal em resumo

As fontes completas, com os links oficiais, estão no levantamento. Aqui fica o que cada regra do Regem precisa respeitar.

- **O contrato intermitente:** CLT, art. 443, §3º, e art. 452-A. O contrato é escrito e traz o valor da hora, que não
  pode ser menor que a hora do mínimo nem a dos colegas da mesma função. A convocação sai por meio eficaz com 3 dias
  corridos de antecedência. A pessoa tem 1 dia útil para responder, e o silêncio vale recusa. A recusa "não
  descaracteriza a subordinação" (§3º), ou seja, recusar não desfaz o vínculo. Depois do aceite, a parte que descumprir
  sem justo motivo paga à outra 50% da remuneração que seria devida (§4º), seja quem falta, seja quem desmarca. Ao
  fim de cada período, a pessoa recebe a remuneração, as férias proporcionais com 1/3, o 13º proporcional, o DSR e os
  adicionais. A loja recolhe o INSS e o FGTS. A Portaria 671/2021 regula a convocação e o pagamento.
- **A jornada de 42 horas:** a Emenda Constitucional 141/2026 vale desde 16/12/2026 (40 horas a partir de 16/12/2027).
  O divisor da hora passa a ÷210 (CI-4). O STF formou maioria de 6 a 0 para manter o início em 16/12/2026; a
  proclamação oficial do resultado fica \[confirmar no portal do STF\]
  ([Congresso em Foco](https://www.congressoemfoco.com.br/noticia/132477/stf-forma-maioria-para-manter-fim-da-escala-6x1-nesta-quarta),
  [Brasil 61](https://brasil61.com/n/escala-5x2-stf-forma-maioria-para-manter-inicio-das-novas-regras-veja-o-que-muda-bras2617636)).
  O S-2206 com a jornada nova de quem já é registrado vai até 15/01/2027 e é da contabilidade (seção 4).
- **A hora noturna:** é a de 52 min 30 s, das 22h às 5h, paga com pelo menos 20% a mais (CLT, art. 73).
- **O vale-transporte:** vai em crédito no cartão de transporte, nunca em dinheiro ou Pix (Decreto 10.854/2021).
- **Os domingos:** Lei 10.101, Portaria 2.041 e CLT, art. 386.
- **A mudança de contrato:** só com acordo e sem prejuízo para o empregado (CLT, art. 468).
- **O MEI que faz entrega:** a LC 123, art. 18-B, §2º, põe na loja todas as obrigações quando há relação de emprego.
- **O pagamento por depósito:** CLT, arts. 464 e 465. Falta confirmar se o Pix vale como o depósito \[confirmar com o
  jurídico e a contabilidade\].
- **O menor de 18:** não trabalha à noite, das 22h às 5h (CLT, art. 404). A vaga com bebida alcoólica também exige 18
  anos; o fundamento está no levantamento (seção 07).

## 3. As 27 decisões aprovadas (17/12/2026)

Todas com a opção (a), a recomendada. CI quer dizer contratação intermitente.

| Código | Decisão | O que vale |
|---|---|---|
| CI-1 | O valor no contrato | O valor da **hora**, de dia e de noite |
| CI-2 | Quem já é registrado | Não converter para intermitente |
| CI-3 | O INSS de cada Pix | Reter pelo **acumulado do mês** (o total do mês menos o já retido) |
| CI-4 | O divisor da hora mínima | **÷210** a partir de 16/12/2026 |
| CI-5 | O transporte do convocado | Crédito no **cartão de transporte** antes do turno. A volta de madrugada sem ônibus fica \[confirmar com a contabilidade\] |
| CI-6 | O turno da 5x2 | Até **8 horas** |
| CI-7 | A base da 12x36 | Só com **convenção ou acordo coletivo** |
| CI-8 | Os domingos de folga | Homens a cada 3 semanas, mulheres a cada 2 |
| CI-9 | Do intermitente para a CLT | **Termo aditivo** no mesmo contrato, sem experiência |
| CI-10 | A forma do entregador | Intermitente para quem a loja chama; MEI só no reforço que escolhe as corridas, no modo "prestador" |
| CI-11 | A moto do entregador empregado | Ressarcimento **por km**, com o km de cada saída gravado |
| CI-12 | O número da pré-entrevista | O do **atendimento** |
| CI-13 | A forma da pré-entrevista | **Perguntas fixas** com botões e listas, resumidas pela IA (desligada, com o preço) |
| CI-14 | Os dados da ficha antes da decisão | Tirar nascimento, sexo, CEP, endereço e a distância; eles voltam pelo link da admissão |
| CI-15 | A guarda de quem não foi contratado | Conversa por 90 dias, decisão por 2 anos e banco de talentos por 12 meses com renovação \[confirmar com o jurídico\] |
| CI-16 | Onde guardar os dados da admissão | Na `colaborador_dados_pessoais`, só na nuvem |
| CI-17 | O menor de 18 | A Escala **bloqueia** o turno que passa das 22h; a vaga noturna ou com bebida exige 18 anos |
| CI-18 | Como chegam os documentos | Pelo **link seguro** do Regem |
| CI-19 | O termo de imagem e voz | **Opcional e separado** do contrato; recusar não trava nada |
| CI-20 | O exame antes do 1º turno | Só com o **ASO "apto"** registrado |
| CI-21 | Como começar o eSocial | **Híbrido** (escolha da contabilidade em 17/12/2026): o Regem envia a admissão, a contabilidade o resto |
| CI-22 | Quem assina o envio do Regem | **Procuração da loja para a DMS** no e-CAC; a DMS assina com o próprio e-CNPJ. Com o híbrido, passa a valer já na fase 5 |
| CI-23 | O provedor de assinatura | **ZapSign Equipe** |
| CI-24 | De quem é a conta de assinatura | Da **distribuição** |
| CI-25 | Por qual nível começar | O nível **mais barato**: a IA, a ZapSign e o Pix pela API desligados, com o preço ao lado, ligados loja a loja |
| CI-26 | A convocação com menos de 3 dias | O Regem **recusa sempre** |
| CI-27 | O candidato que pede uma pessoa | O atendente segue a qualquer hora; o pedido vai ao **gerente pelo Mister**, fora da fila dos clientes |

**Ficam fora da lista**, sem recomendação ou porque são de outra frente:

- **A instituição do Pix.** Efí, Inter, Mercado Pago, Asaas e Stark Bank foram comparados, e nenhum foi recomendado.
  Faltam os limites da Efí, o preço e a liberação do Mercado Pago para pagar empregados e a resposta do C6 Bank.
- **O PIN único na empresa.** Hoje o login pelo PIN entra com a 1ª pessoa cujo PIN confere
  (`backend/src/auth/auth.service.ts`). A correção está proposta ao dono desde 12/12/2026. A conta do dia e o Pix dependem
  dela.
- **O ponto oficial** e **o CPF no cadastro** são de outras frentes, e esta frente os usa. O ponto oficial é a Secullum
  lendo o relógio da loja, por decisão do dono de 19/12/2026 (`docs/plano-ponto-secullum.md`). O CPF veio no #1740
  (migrations 576 e 577, já na nuvem), e é por ele que a pessoa do Regem se liga à da Secullum.

## 4. O eSocial no modo híbrido (CI-21 e CI-22)

| Quem envia | Eventos |
|---|---|
| **O Regem**, por procuração da loja, assinado pela DMS | S-2190 (registro preliminar) e S-2200 (admissão; categoria 111 no intermitente, 101 no CLT) |
| **A contabilidade** | S-1200 (remuneração do mês), S-1210 (pagamentos), S-1299 (fechamento), S-2206 (alteração do contrato, inclusive a jornada de 42 h até 15/01/2027), S-2230 (afastamento), S-2299 (desligamento), S-2220 e S-2240 (saúde e segurança), a DCTFWeb e o FGTS |

A lista exata de cada lado fica \[confirmar com a contabilidade\] (o complemento das perguntas, itens 20 a 25).

**Como o envio funciona:** o eSocial recebe por web service SOAP 1.1, com o XML assinado (RSA-SHA256, `URI=""`), por TLS
1.2 e com certificado ICP-Brasil. Quem envia em nome de outra empresa precisa de procuração eletrônica no e-CAC, nos perfis
dos eventos; sem ela, o eSocial recusa com a ocorrência 411. O eSocial aceita um só S-1200 por CPF e mês, por isso a
folha fica com um dono só, a contabilidade. A montagem e a assinatura de um S-2200 foram provadas em 15/12/2026, sem
envio.

**O que o Regem precisa antes de ligar o envio** (ele nasce desligado em cada empresa):

1. a **procuração da loja para a DMS** no e-CAC, nos perfis desses eventos (o presidente faz uma vez);
2. o **e-CNPJ A1 da DMS**, guardado cifrado na nuvem (`backend/src/common/cifra-segredo.ts`); preço \[confirmar\];
3. **os dados que só a contabilidade tem:** a matrícula de cada pessoa, o estabelecimento, o cargo e o CBO de cada
   função e o CNPJ do sindicato da categoria;
4. o **teste na produção restrita**, o ambiente de teste do eSocial.

Há também um ajuste no código: o Regem recusa CNPJ com letras (`backend/src/modules/fiscal/certificado.ts`), e o CNPJ
alfanumérico já vale para empresas novas. A fase 5 corrige isso.

## 5. As frentes e as fases

Valem para todas as fases:

- **Protótipo antes do código.** O protótipo de cada frente é aprovado pelo dono antes do código. O desta fase 0 cobre
  todas as telas.
- **Um PR por frente.** As fases de uma frente se acumulam no mesmo ramo e se mesclam uma vez, no fim.
- **Migrations em sequência.** As desta frente começam no **próximo número livre depois da 579**, conferido na
  `origin/main` na hora de criar. Tabela com dado pessoal ou de pagamento leva `-- @cloud-only` e nunca desce ao PC da
  loja. O `colaborador` sobe e desce pelo `sync-daemon`, por isso CPF, raça/cor e Pix não vão nele (CI-16).
- **Segurança.** O perfil se confere no servidor. Dado pessoal só para presidente e gerente, por rota própria. Cada
  mudança vai à auditoria encadeada, sem os dígitos do CPF.
- **Integração.** A loja informa o mínimo e a DMS conclui. A loja nunca cria conta de desenvolvedor nem guarda segredo.
- **Custo.** O que custa ou usa IA nasce desligado, com o preço ao lado. O módulo novo declara o padrão desligado
  (`backend/src/modules/modulo/modulo.service.ts`).

| Frente | Fases | Migrations (estimativa) | Começa depois de |
|---|---|---|---|
| 1 · Vagas e pré-entrevista | 1 e 2 | 2 | a fase 0 |
| 2 · Admissão | 3, 4 e 5 | 4 | a fase 0 (a base já está na nuvem: a 576, os dados pessoais, e a 577, a regra de trabalho que desce à loja) |
| 3 · Convocação e conta do dia | 6 a 9 | 4 | a frente 2 e o PIN único; a fase 8 esperava também o ponto da Secullum (a P1) e a PS-12, que entraram no #1800 (19/12/2026) |
| 4 · Pix pelo Regem | 10 | 1 | a frente 3 e a instituição escolhida |
| 5 · Entregadores | 11 | 2 | a frente 3 |

### Frente 1 · Vagas e pré-entrevista

- **Fase 1 · Pré-entrevista pelo atendente.** São as perguntas fixas com botões e listas, no molde do formulário da nota
  do pedido (`backend/src/modules/avaliacao-pedido/formulario-da-nota.ts`). Uma ferramenta nova grava as respostas na
  ficha; nenhuma ferramenta de hoje grava candidato. O gerente decide com motivo de lista fechada e PIN, e o candidato
  recebe o retorno e um canal para pedir explicação. O assunto "vaga" do atendente ganha a forma "pré-entrevista"
  (`backend/src/modules/cardapio/assuntos-do-atendente.ts`). A ficha pública ganha o aceite do banco de talentos,
  desmarcado, e perde os dados da CI-14. Migration: 1, só na nuvem (as respostas, o resumo, a decisão e o aceite).
  Custo: a IA nasce desligada; o resumo custa menos de R$ 0,01 por ficha e a conversa inteira com IA, de R$ 0,07 a
  R$ 0,12 por pré-entrevista (estimativa). Teste: uma entrevista de ponta a ponta com resposta livre sobre estudos e
  transporte, que hoje pode cair no "fora do assunto" (`backend/src/modules/atendente/fora-do-assunto.ts`).
- **Fase 2 · A vaga CLT nasce da Escala.** O turno em aberto que se repete vira vaga 12x36 ou 5x2, com o salário em
  número. Antes de publicar, a vaga passa pelas regras da Escala (`backend/src/common/regras-escala.ts`) e pelo divisor da
  data. Migration: 1 (o salário da vaga em número; hoje é texto livre em `backend/src/modules/vagas/vagas.ts`).

### Frente 2 · Admissão

- **Fase 3 · O cadastro do intermitente e os dados da admissão.** O vínculo "intermitente" entra no cadastro e no
  "Contratar", que hoje grava `horista` ou `clt` (`backend/src/modules/vagas/vagas.ts`). O rótulo "Diarista" sai do
  cadastro novo. O link seguro recebe os dados do S-2200, os documentos e a chave Pix. O Regem guarda o ASO, e o sinal
  "menor de 18" desce à loja sem a data de nascimento. Migrations: 2. A primeira traz o vínculo, a permissão, o módulo
  desligado e o sinal do menor. A segunda, só na nuvem, os campos do S-2200 na `colaborador_dados_pessoais`, a chave Pix
  cifrada, o ASO, os documentos e o termo de imagem.
- **Fase 4 · Contrato e assinatura.** O contrato com o valor da hora de dia e de noite e o WhatsApp como meio de
  convocar vai num envelope (um pacote de assinatura) com a declaração do vale-transporte, o regulamento interno e, à
  parte, o termo de imagem. O Regem guarda o PDF assinado, o hash e as provas. Desde 20/12/2026 os textos são a versão 2
  (pedido do dono: "contrato bem amarrado"): o intermitente passou de 8 para 20 cláusulas (21 para quem entrega de moto),
  o regulamento vai junto do contrato e não dentro dele, e cada documento termina com o aviso de que a pessoa leu,
  entendeu e concorda. Desde 20/12/2026 à noite os textos são a versão 3 (pedido do dono: "sempre começam com contrato
  de experiência… cláusula sem brecha… leis trabalhistas, sindicatos locais e decisões judiciais"):
  - **O CLT (12x36 e 5x2) começa com a experiência de 45 + 45 dias**, com as datas escritas no contrato (CLT, arts. 443
    §2º "c", 445 parágrafo único e 451; TST, Súmula 188). A prorrogação é automática e uma vez só. O contrato não tem a
    cláusula do art. 481, e o S-2200 vai com `clauAssec` N. A data de início é obrigatória e não pode ter passado. Ela
    vem de "Registro no eSocial, com o recibo". Com o contrato montado, a data não muda: antes de assinar, cancela-se o
    envelope; depois de assinado, só por termo aditivo. O S-2190 e o S-2200 levam `tpContr` 2 e o `dtTerm` do 1º prazo
    (S-1.3), lidos do contrato montado (V74).
  - **Ficam sem experiência:** o intermitente, que é modalidade própria (arts. 443 e 452-A; não há fonte que aceite
    intermitente por prazo), e quem já foi admitido na empresa (pelo cadastro ou pelo CPF): experiência repetida para a
    mesma função a Justiça lê como fraude (TST, 3ª Turma, RR-10038-71.2018.5.15.0075; CLT, art. 452).
  - **O vale-transporte** é pago no cartão. Em dinheiro, só se a convenção da loja permitir (Decreto 10.854/2021, art.
    110). O desconto é de até 6% (art. 114), proporcional aos dias (art. 115). Declarar falso é falta grave (art. 112 §3º).
  - **O termo de imagem e voz** ficou com 6 cláusulas. Ele proíbe editar mudando o sentido, criar ou imitar a pessoa com
    IA e vender ou ceder a imagem. Vale 12 meses. Se a pessoa desistir, a loja tira tudo em 15 dias úteis, menos os
    impressos já distribuídos e o arquivo interno.
  - **O menor de 18 anos** assina só no papel, com o responsável legal ao lado (CC, arts. 4º I e 1.634 VII; CLT, art.
    439). O envelope sai com a linha do responsável e o aceite dele. O Regem recusa a assinatura pela internet e o termo
    de imagem do menor.
  - **Também entraram:** uniforme e saúde e segurança (arts. 166, 168, 158 e 456-A), sigilo, o local de trabalho
    (art. 469; Súmula 29) e a cláusula de que, se uma parte for anulada, o resto continua (CC, art. 184).

  A redação ainda não foi revisada pela contabilidade \[confirmar\]. As pendências da versão 3 estão na seção 7. A DMS abre a conta na ZapSign e envia em
  nome de cada loja. Migration: 1, só na nuvem. Custo: a ZapSign Equipe custa R$ 69,90 por mês por 20 documentos e
  nasce desligada; sem ela, a loja imprime, assina no papel e anexa. A assinatura pelo próprio Regem foi proposta em
  19/12/2026 e não foi aprovada; fica a ZapSign (seção 8).
- **Fase 5 · Registro no eSocial: o Regem envia a admissão (mudada pelo híbrido).** O Regem monta o S-2190 ou o S-2200,
  confere o XML contra o XSD da versão S-1.3 (o `xmllint-wasm`, hoje só nos testes), mostra o resumo a uma pessoa e
  envia, assinado pela DMS, por procuração. Ele guarda o lote, o protocolo, o recibo e a ocorrência, e a primeira
  convocação fica travada até o recibo. O S-2299 e os eventos do mês ficam com a contabilidade, que recebe do Regem o
  resumo para importar \[confirmar o formato\]. O envio nasce desligado e só liga depois da seção 4. Também aceita o CNPJ
  com letras. Migration: 1, só na nuvem (os envios e a configuração por empresa). Custo: o e-CNPJ da DMS \[confirmar o
  preço\]; nada para a loja. Teste: o XSD, a assinatura, o envio na produção restrita, o envio repetido que não duplica
  e a convocação recusada sem recibo. Tempo: o levantamento estimava de 9 a 12 semanas para admissão e saída pelo Regem.
  No híbrido, que só tem a admissão, o prazo é menor \[estimativa, sem medição\].

### Frente 3 · Convocação e conta do dia

- **Fase 6 · O turno oferecido.** A loja marca o turno na Escala e o Regem avisa quem já é intermitente da loja, pelo
  número principal. A pessoa responde "posso" ou "não posso", e isso é só um sinal, não aceite. A página do trabalhador
  abre por link com código, com rotas que mostram só o que é dele. Migration: 1.
- **Fase 7 · A convocação formal.** Ela sai com 3 dias corridos de antecedência (CI-26: menos que isso, recusa), contados
  pelo dia da loja e não pelo dia em UTC. A pessoa tem 1 dia útil para responder, e o silêncio vira recusa. Antes de
  mandar, o Regem confere contrato, registro, ASO, férias, menor de 18, o piso pelo ÷210 e as regras da Escala.
  Desmarcar sem justo motivo calcula a multa de 50%. A recusa não vira nota. A mesma pessoa nos mesmos dias gera o
  alerta com a oferta da vaga CLT (CI-9). Migration: 1, só na nuvem.
  - **Na loja com o ponto oficial ligado,** a convocação também confere se a pessoa está no relógio. A leitura é a
    `funcionarioNaSecullum` do ponto oficial, pelo CPF. "Nunca lido" quer dizer "não sei", e não "não existe". O aviso
    ao gerente pede o cadastro da pessoa na Secullum (CPF e PIS) e da digital no relógio antes do 1º turno.
  - **O PIS entra na admissão,** com o dígito verificador conferido, na migration desta fase. É obrigatório só na loja
    com relógio da Portaria 1510 (`tipoDoRelogioDaLoja` igual a `rep_c_1510`) e opcional nas outras, inclusive na loja
    sem ponto oficial.
  - As leituras saem do `PontoOficialLeituraService`, só da nuvem, pelo contrato `backend/src/common/ponto-oficial-leitura.ts`
    (o símbolo `PONTO_OFICIAL_LEITURA`), com os nomes combinados com a sessão do ponto em 19/12/2026. O arquivo entrou com
    a P1 do ponto no #1800. A leitura que falha (o CPF inválido também dá erro ali) vira "Não deu para conferir", que avisa
    e não trava.
- **Fase 8 · A conta do dia e o recibo.** São as cinco parcelas: horas, adicionais com a hora noturna reduzida, DSR,
  férias com 1/3 e 13º. O INSS sai pelo acumulado do mês. O recibo em PDF vai pelo WhatsApp, e a pessoa confirma no
  link. Até a frente 4, a loja paga pelo app do banco e lança o pagamento. Teste centavo a centavo: o dia de 8 h com a
  hora a R$ 50,00 dá bruto de R$ 557,41 e líquido de R$ 515,60; a noite das 19h às 3h dá bruto de R$ 617,13 e líquido
  de R$ 570,85; e o INSS do mês com 2, 3 e 4 convocações. Migration: 1, só na nuvem.
  - **As horas, na loja com a Secullum,** vêm do cartão do dia (`cartaoDoDia`): as batidas tratadas, com o ajuste do
    gerente feito na Secullum e o instante já no fuso da loja, e as horas normais, noturnas e extras do cálculo do dia.
    Isso é a PS-12, que entrou com a P1 do ponto no #1800. As noturnas do cálculo são a soma das colunas que a loja
    configurou na Secullum ("Not.", "Noturnas", "AdicNot"), em minutos (`grupoDaColuna` em
    `backend/src/modules/ponto-oficial/regras.ts`). Se elas vêm em minutos de relógio ou já reduzidas depende da
    configuração de cada loja. A recomendação é que a conta do dia faça a hora noturna reduzida pelas batidas (CLT,
    art. 73) e use a soma da Secullum só para conferir. Ficou assim na fase 8.
  - **A conta só fecha com o cartão "lido".** As situações "não lido", "incompleto" (sem a saída final) e "sem batida"
    deixam a conta pendente, e ela nunca vira zero hora nem falta.
  - **Ajuste depois do Pix:** se a Secullum mudar o cartão depois do pagamento, a diferença entra no fechamento do mês
    (fase 9).
  - **Na loja sem a Secullum,** as horas vêm do ponto do Regem.
  - **No mês em que a loja liga a Secullum,** cada dia vem de uma fonte só: antes do dia da ligação, o ponto do Regem; a
    partir dele, a Secullum. É a regra da P1 do ponto (#1800), e o resumo do mês da loja conta as horas da Secullum só
    dos dias dela.
- **Fase 9 · O fechamento do mês.** Por pessoa: dias, horas, verbas, pagamentos, o INSS e o FGTS previstos, o lembrete
  do dia 20 e o comprovante. Segue para a contabilidade, que transmite os eventos do mês. Migration: 1, só na nuvem.

### Frente 4 · Pix pelo Regem

- **Fase 10 · O Pix logo depois do dia.** O gerente aprova com PIN pelo Mister, até o teto por dia e por pessoa que o
  presidente define; acima dele, só o presidente. O Pix sai de uma conta PJ só para pagamentos, para a chave da própria
  pessoa, conferida. Cada dia convocado tem um só pagamento, com um número contra pagar duas vezes gravado antes da
  chamada. Sem resposta, o pagamento fica "a confirmar" e o Regem só consulta. Na 3ª falha, abre um caso urgente.
  Migration: 1, só na nuvem. A frente espera a escolha da instituição.

### Frente 5 · Entregadores

- **Fase 11 · O entregador intermitente ou MEI prestador.** Quem a loja chama entra como intermitente, com a
  periculosidade de 30% na conta do dia. O MEI de reforço ganha o modo "prestador", que fica fora da Escala e do ponto:
  o pedido é oferecido e ele aceita, o padrão é "só taxas por entrega", ele pode indicar substituto e o pagamento só sai
  com a NFS-e. Nas duas formas, uma pasta de documentos do motofrete com os vencimentos; no intermitente, o km de cada
  saída (CI-11). Migrations: 2.

## 6. O que fica para depois

- **A folha do mês pelo Regem** (S-1200 e S-1210), só quando o cálculo do Regem bater com o da contabilidade por alguns
  meses. O eSocial recusa um segundo S-1200 do mesmo CPF e mês.
- **A troca de categoria** (111 para 101) pelo S-2206 \[confirmar no leiaute\].
- **O ponto oficial** (REP-P, AFD e AEJ), que é de outra frente.
- **As guias.** O FGTS Digital não tem API pública, e a DCTFWeb é da contabilidade.
- **A assinatura própria do Regem** e o carimbo do tempo de terceiro. A assinatura própria foi proposta em 19/12/2026 e
  não foi aprovada (seção 8).
- **A saída e o contrato parado há mais de um ano** \[confirmar\].
- **O marco da IA** (PL 2.338/2023): se virar lei, põe o recrutamento em alto risco e a pré-entrevista terá de se ajustar
  \[confirmar\].

## 7. Pendências fora do código

- **Com a contabilidade:** as 19 perguntas do levantamento e o complemento do híbrido (20 a 25), que cobre a divisão
  exata, a matrícula, os dados da empresa no S-2200, a pessoa no programa de folha deles, a correção (retificação) e a
  procuração.
- **Com o jurídico:** a triagem com IA, a guarda dos dados, a reservista, o Pix como depósito e a convocação de última
  hora.
- **Com o sindicato:** se o contrato intermitente precisa ser depositado lá.
- **Contas que a DMS abre:** a ZapSign (se aceita várias empresas com remetente por loja), o e-CNPJ, os modelos de
  mensagem da Meta (aviso do turno, convocação, recibo) e a API da instituição do Pix, depois da escolha.
- **Da versão 3 dos textos (20/12/2026). O dono pediu para não esquecer:**
  1. ~~A conta do vale-transporte não é feita pelo Regem.~~ **Feita em 21/12/2026 (mig 600, só nuvem), a pedido do dono
     ("adicione o cálculo de vale-transporte logo"), sem esperar a contabilidade.** O que entrou:
     - **No intermitente**, a conta do dia desconta o vale do turno: até 6% das horas (sem os adicionais, o DSR, as
       férias e o 13º — Decreto 10.854/2021, arts. 114, I, e 117, I), nunca mais que o vale do dia (art. 116). O período
       é a convocação (CLT, art. 452-A, §6º). O recibo e a página do trabalhador mostram a linha. A conta paga antes da
       mig 600 fica com o desconto 0.
     - **No CLT 12x36 e 5x2**, a parte nova Pessoas › Contratação › Vale-transporte faz a conta do mês: o crédito = os
       dias na Escala do mês, menos as faltas injustificadas do mês anterior (o vale daqueles dias ficou no cartão), × o
       valor do dia; o desconto = o percentual × o salário dos dias de contrato no mês (CLT, art. 64), nunca mais que o
       crédito. A loja informa o valor do dia de cada pessoa (vence o da ficha) e a contabilidade lança o desconto na
       folha. Quem não entrou pela admissão do Regem fica fora (a v1 lê só a admissão).
     - **O percentual** vai nos Ajustes da Contratação, de 0% a 6% (6% de fábrica, o da lei). A lei autoriza o desconto, não
       obriga (art. 114, parágrafo único): a loja pode descontar menos, e deve se a convenção mandar.
     - O vale continua só no cartão, nunca no Pix (art. 110).
     As perguntas C10 a C14 da versão 3 foram respondidas pela lei, sem PDF novo à contabilidade (o dono, 21/12/2026:
     "não dá para ficar toda vez atualizando pdf com mais perguntas"). A C10 (vale em dinheiro): o art. 110 proíbe (a única
     exceção dele é o empregador doméstico); se a convenção da loja disser outra coisa, entra na C9. A C11 (quem faz a conta): o Regem. A C12 (a prorrogação no eSocial): o S-2206 com a data nova do fim,
     da contabilidade no híbrido. A C13 (quem volta à empresa): CLT, arts. 445 e 452. A C14 (o menor): Código Civil,
     arts. 4º e 1.634, e CLT, art. 439. Só a C9 (qual convenção vale em cada loja) fica para a conversa com a
     contabilidade.
  2. **O aviso do fim da experiência.** O Regem não avisa antes do 45º e do 90º dia. Também não manda à contabilidade o
     S-2206 da prorrogação ou da passagem para sem prazo. Pede protótipo. Até lá, a data está no contrato, no resumo do
     eSocial e no arquivo da contabilidade.
  3. **O responsável do menor assinando pela internet** (segundo assinante na ZapSign). Pede protótipo. Até lá, o menor
     assina no papel.
  4. **O termo de imagem e voz do menor.** O Regem não colhe a autorização do responsável. Até lá, o termo do menor não
     sai.
  5. **Qual convenção vale para cada loja** (cada sindicato tem a sua regra de vale-transporte, uniforme e multa). A
     contabilidade responde.
- **O termo do uniforme (21/12/2026; mig 607, só nuvem). Feito a pedido do dono:** "pode montar por favor, o uniforme hoje só
  conta com duas blusas personalizadas da loja, e uma touca personalizada que é usada em cima de uma touca descartável, calça
  preta e tênis é por conta do colaborador".
  - **O que entrou.** A loja escreve o uniforme em Pessoas › Contratação › Ajustes › Uniforme: as peças (nome, quantidade por
    pessoa e quanto a loja paga por uma nova), o prazo de uso, o que ela dá a cada turno e a roupa da própria pessoa. O botão
    "Começar com 2 blusas e 1 touca" preenche tudo, menos o valor. Com pelo menos uma peça, o envelope da admissão leva o
    "Termo de entrega e responsabilidade do uniforme" (`textos/uniforme-v1.ts`, 10 cláusulas) e a ficha de entregas. Sem
    peça, sai sem o termo, e a gaveta do contrato avisa.
  - **De graça, sem depósito** (TST, Precedente Normativo 115). A ideia de descontar o valor na entrega e devolver depois de 6
    meses não entrou: cobraria pelo uniforme que a loja exige.
  - **O prazo de uso** (3, 4, 6, 8, 10 ou 12 meses; 6 de fábrica) é proposta: a lei não traz prazo. No fim dele a loja troca
    de graça. O desgaste nunca se desconta (CLT, art. 2º).
  - **Dano e perda por culpa** se descontam, porque ficam combinados por escrito; de propósito, sempre (CLT, art. 462, §1º). O
    desconto é o valor da peça menos o tempo de uso: cada mês, inteiro ou começado, tira 1/prazo. No acerto do fim do
    contrato, até um mês de remuneração (CLT, art. 477, §5º).
  - **A calça preta e o tênis.** O termo diz "a roupa comum que já tem… de preferência preta", sem marca, modelo nem compra. A
    Justiça se divide: contra a loja, TST, SDI-1, E-RR-813-50.2013.5.09.0663 (2021); a favor, TRT-3, 3ª Turma, ROT
    0010490-69.2020.5.03.0132 (2022). As duas foram lidas por notícia, não no acórdão \[confirmar\]. Se a loja barrar quem não
    vier de calça preta, o risco volta.
  - **A troca de roupa na loja** conta como horário de trabalho (CLT, art. 4º, §2º, VIII; Anvisa, RDC 216/2004, item 4.6.3).
  - **A ficha de entregas** é de papel: no envelope de papel sai depois das assinaturas; no da internet, a loja imprime em
    "Imprimir a ficha de entregas".
  - **Fica para depois:** (1) o termo avulso para quem já trabalha na loja e não passou pela admissão do Regem; (2) a ficha
    no próprio Regem, com a conta do desconto pronta; (3) se a cozinha pede calçado de segurança, que é da loja (CLT, art.
    166) — responde quem cuida da segurança do trabalho \[confirmar\]; (4) o que a convenção da loja diz do uniforme (a
    pergunta C9).

## 8. Assinatura pelo Regem (proposta de 19/12/2026, NÃO APROVADA)

> **Não aprovada em 19/12/2026.** O dono manteve a ZapSign (CI-23): "vamos manter o zap singner e continuar o plano".
> Esta seção fica como registro da análise. A fase 4b não entra, e a aba "Assinatura pelo Regem" saiu do protótipo; ela
> continua no histórico do #1791. Uma parte vale também para a ZapSign: a cláusula em que a loja e a pessoa aceitam a
> assinatura eletrônica (a AS-7, base na MP 2.200-2/2001, art. 10, §2º). Ela entra numa versão 2 dos textos do contrato
> quando a contabilidade responder à pergunta 30.

### 8.1 O pedido

Em 19/12/2026 o dono mandou dois exemplos de sistemas que assinam com prova própria: "pessoal esta criando propria
documentação sem necessidade do docsin ou zapsing".

- **Um comprovante de assinatura de holerite feito por outro sistema.** Traz a declaração aceita, o telefone do convite, o
  CPF conferido, a abertura do documento em UTC, o IP de origem, o navegador e o aparelho, a localização e a selfie. Traz
  também o SHA-256 do documento, da selfie e das provas, e a conferência é feita pelo RH, com login.
- **O esboço de outra empresa para uma "assinatura com prova, sem pagar por envelope".** Traz o SHA-256, o código de 6
  dígitos pelo WhatsApp ou pelo e-mail, a selfie na hora, a latitude e a longitude, e a linha do tempo com o IP, o aparelho
  e cada evento. No fim sai um PDF com as provas, conferido pelo hash.

### 8.2 O que achei nos exemplos

1. **O IP gravado é de rede interna.** O comprovante mostra 172.16.0.1, que é da faixa privada (RFC 1918). Esse endereço é
   o próprio servidor ou o proxy do sistema, não a pessoa, e como prova não diz nada. O Regem já lê o IP de quem chama pelo
   cabeçalho da Cloudflare: é o `ipDe(req)` de `backend/src/modules/integracao-api/integracao-token.guard.ts`, com
   `TRUST_CLOUDFLARE=true`. Sem essa variável, ele usa o `req.ip` com o `TRUST_PROXY` do `main.ts` \[confirmar que a
   produção tem `TRUST_CLOUDFLARE=true` e que a origem só aceita a Cloudflare\].
2. **Só o RH confere, e com login.** A pessoa, o advogado dela ou o juiz não conseguem conferir sozinhos.
3. **O hash é calculado pelo próprio sistema.** Ele mostra que o arquivo mudou depois, mas quem controla o sistema pode
   refazer o arquivo e o hash juntos. O contrapeso tem de vir de fora: um selo com certificado da ICP-Brasil, que qualquer
   um confere, e a cópia nas mãos da pessoa já na hora.
4. **A selfie e a localização são dados pessoais a mais.** A selfie pode ser tratada como biometria, que é dado sensível
   (LGPD, art. 5º, II). A localização exata não ajuda a provar quem assinou.

### 8.3 Por que dá para fazer no Regem

- **A lei aceita a assinatura fora da ICP-Brasil quando as partes a admitem como válida** (MP 2.200-2/2001, art. 10,
  §2º). A Lei 14.063/2020, art. 4º, divide a assinatura em simples, avançada e qualificada. A avançada dispensa o
  certificado da ICP-Brasil, fica ligada a quem assina de forma única e mostra qualquer mudança posterior \[conferir a
  redação do art. 4º, II\]. Fonte: <https://planalto.gov.br/ccivil_03/_Ato2019-2022/2020/Lei/L14063.htm>
- **O STJ aceita a plataforma sem credenciamento na ICP-Brasil.** No REsp 2.159.442/PR (3ª Turma, 2024, um caso da
  Clicksign), a falta do credenciamento não invalidou, por si só, a assinatura avançada: contaram o acordo das partes e
  a confiabilidade do método, com vários elementos de verificação. Em 2026, a mesma Turma repetiu o entendimento para uma
  procuração. Fontes:
  <https://www.migalhas.com.br/quentes/416221/stj-valida-assinatura-eletronica-fora-do-sistema-icp-brasil> e
  <https://www.conjur.com.br/2026-abr-01/procuracao-sem-icp-e-valida-se-nao-houver-duvida-sobre-autenticidade//?print=1>
- **Na Justiça do Trabalho, o tema ainda se divide.** O TRT-GO fixou tese que aceita a assinatura sem ICP-Brasil e
  recusa a escaneada (<https://www.rotajuridica.com.br/?p=172458>). O TST é restritivo em procuração e recurso (IN
  30/2007, Súmula 383). Não se achou decisão do TST sobre contrato de trabalho assinado pela internet sem ICP-Brasil
  \[confirmar com o jurídico\].
- **Se a outra parte negar a assinatura, quem fez o documento prova que ele é autêntico** (CPC, art. 429, II
  \[confirmar\]). Por isso a loja precisa do pacote de provas, e ele tem de ser conferível fora do Regem.
- **A DMS não é parte no contrato.** Como a ZapSign, ela é só a plataforma entre a loja e a pessoa.
- **O Regem já tem as peças:**
  - o link seguro por código: `backend/src/modules/admissao/admissao-publico.controller.ts` e a tela
    `frontend/src/app/a/[codigo]`;
  - a câmera no navegador: `getUserMedia`, em `frontend/src/app/ponto-baixa/page.tsx`;
  - a foto com `consentimento_lgpd` e `data_expurgo`, no padrão do ponto;
  - o PDF do envelope: `gerarPdfDoEnvelope`, em `backend/src/modules/contrato/pdf-do-envelope.ts`, com o `pdfkit`;
  - o `conteudo_sha256`, o `pdf_sha256` e as `provas` do envelope (`contrato.service.ts`, mig 584);
  - o e-CNPJ da DMS cifrado: `abrirCertificadoDaDms`, em `backend/src/modules/esocial/certificado-da-dms.ts`, com o
    `node-forge`;
  - o WhatsApp da loja, que já leva o link.

### 8.4 As decisões (cada uma com a recomendada)

- **AS-1 · O modo eletrônico padrão.**
  - (a) **Recomendada:** pelo Regem, sem custo por documento. A ZapSign fica como opção que a DMS liga para quem
    preferir, e o papel continua.
  - (b) A ZapSign como padrão (R$ 69,90 por mês por 20 documentos).
  - (c) Só o papel.
- **AS-2 · Como a pessoa prova que é ela.**
  - (a) **Recomendada:** o CPF digitado antes de abrir os documentos e a confirmação pelo WhatsApp dela. A página mostra
    um código de 6 dígitos e o botão "Confirmar pelo WhatsApp", que abre o WhatsApp com a mensagem pronta para o número
    da loja; a pessoa só envia. A mensagem que chega do número dela, com o aviso da Meta, é a prova de terceiro. Ela não
    custa nada, porque é recebida, e abre a janela de 24 h para mandar o PDF assinado sem modelo pago \[confirmar na
    tabela de preços da Meta\].
  - (b) O Regem manda o código pelo WhatsApp e a pessoa digita. Usa o modelo de autenticação da Meta, pago por mensagem
    \[confirmar o preço\].
  - (c) Só o link.
- **AS-3 · A selfie.**
  - (a) **Recomendada:** só no contrato de trabalho, uma vez por pessoa, ligada de fábrica e desligável pelo
    presidente. Antes da câmera, um aviso diz para que serve, quem vê e até quando fica. A selfie é guardada só como
    foto, sem comparação automática do rosto. A miniatura vai no PDF; a foto inteira fica no Regem. Quem não tem câmera
    ou não quer assina no papel, sem perder nada. A base legal é a prevenção à fraude na identificação (LGPD, art. 11,
    II, "g" \[confirmar\]). A foto fica até 5 anos depois do fim do contrato \[confirmar o prazo com o jurídico\] e sai
    pela `data_expurgo`.
  - (b) Em todo documento.
  - (c) Nunca.
- **AS-4 · O selo do PDF.**
  - (a) **Recomendada:** o PDF final selado (PAdES) com o e-CNPJ da DMS, da ICP-Brasil, o mesmo da frente 2. Qualquer
    mudança quebra o selo, e qualquer um confere no validador do ITI (<https://validar.iti.gov.br>) \[confirmar no
    teste\]. A peça que monta o selo é nova e passa pela política das peças \[a escolher\]. O carimbo do tempo de
    terceiro fica para depois (o Serpro vende a quem tem o e-CNPJ, sem preço público). A hora vem do relógio do servidor,
    e a mensagem do WhatsApp com o PDF dá a hora vista de fora.
  - (b) Sem selo, só o SHA-256.
  - (c) Com o carimbo do tempo já.
- **AS-5 · Quem confere.**
  - (a) **Recomendada:** uma página pública, `app.dmsregem.com/v/<código>`, com o código impresso no PDF. Ela mostra
    o mínimo: o documento, a loja, quando e por quem, com o CPF escondido. O arquivo é conferido pelo SHA-256 calculado
    no próprio aparelho e não sai dele. A página não baixa o documento guardado. Há limite de tentativas por IP, e a
    resposta "não achei" é a mesma para o código que não existe e para o que venceu.
  - (b) Só o RH, com login, como no exemplo.
- **AS-6 · Quem assina pela loja.**
  - (a) **Recomendada:** no Regem, na gaveta do envelope, com o PIN, depois da pessoa. Assina o presidente ou quem
    ele escolher nos ajustes.
  - (b) Pelo mesmo link da pessoa, no WhatsApp de quem assina.
- **AS-7 · O aceite da assinatura eletrônica.**
  - (a) **Recomendada:** a cláusula em que a loja e a pessoa reconhecem a assinatura pelo Regem como válida (MP
    2.200-2/2001, art. 10, §2º), numa versão 2 dos textos do contrato; hoje os textos não têm (pergunta 30 à
    contabilidade). Antes de assinar, vem a tela "Concordo em assinar pelo celular", gravada como evento. Sem a cláusula
    publicada, o modo "Pelo Regem" não liga.
  - (b) Só a tela.
- **AS-8 · O que mais usa o mesmo motor.**
  - (a) **Recomendada:** a confirmação do recibo do dia (fase 8), sem selfie, e o termo aditivo da vaga CLT.
  - (b) Só o contrato.
- **AS-9 · As provas.**
  - (a) **Recomendada:** cada passo vira uma linha que só se acrescenta: o banco recusa mudar e apagar. Cada linha leva o
    resumo da anterior, uma corrente que mostra se alguém tirou uma linha do meio. Os passos: link aberto, CPF conferido,
    cada documento aberto, aceite, mensagem do WhatsApp recebida, selfie, assinatura da pessoa, assinatura da loja, PDF
    selado e cópia enviada. Cada linha guarda a hora do servidor (em UTC; a tela mostra a de Brasília junto), o IP
    público, o aparelho e o navegador. Sem localização: a lei pede só o necessário (LGPD, art. 6º, III \[confirmar\]), e
    a localização não prova quem assinou.
  - (b) Com a localização, se a pessoa permitir.
- **AS-10 · A cópia da pessoa.**
  - (a) **Recomendada:** o PDF assinado vai ao WhatsApp dela logo depois da assinatura, na janela aberta pela
    confirmação, e fica na página do trabalhador (frente 3).
  - (b) Só se ela pedir.

Valem também estas regras:

- **Os tetos de tentativa.** Com 5 CPFs errados, o link trava; o código vale 10 minutos. O teto é reservado na mesma
  instrução que o confere (V98).
- **O IP privado nunca entra como o da pessoa.** Se chegar um, a prova fica marcada como "IP não confiável".
- **O console da DMS vê só contagens,** nunca a selfie.

### 8.5 Fase 4b · Assinatura pelo Regem (frente 2b; não entra)

A fase não depende das respostas da contabilidade às perguntas 14 a 22 e 37. Para ligar, depende só da pergunta 30, a da
cláusula.

- **Servidor:**
  - o modo "regem" no envelope;
  - a página pública do link, com os passos: CPF, leitura, aceite, WhatsApp e selfie;
  - o recebimento da mensagem de confirmação antes do atendente, que não responde a ela;
  - a assinatura da loja com o PIN;
  - o PDF com a página das provas e o selo;
  - a cópia ao WhatsApp e a página `/v/<código>`.
- **Migration:** 1, só na nuvem, a partir da 588 (conferir o número na hora). Ela traz:
  - as provas que só se acrescentam, com o gatilho que recusa mudar e apagar;
  - a selfie com `consentimento_lgpd` e `data_expurgo`;
  - o código de conferência;
  - o modo da assinatura nos ajustes.
- **Testes:**
  - o PDF selado aprovado no validador do ITI (à mão, uma vez) e conferido pelo próprio teste;
  - o IP gravado nunca é privado;
  - os tetos de tentativa, com corrida (V98);
  - a prova não aceita `update` nem `delete`, e a corrente acusa a linha tirada;
  - a selfie sai na data;
  - a página `/v/` com o arquivo certo, com um byte trocado e com o código que não existe;
  - a mensagem de outro número não confirma, e o atendente fica calado na mensagem de confirmação.
- **Custo:** R$ 0 por documento. A mensagem recebida não é cobrada, e o PDF vai dentro da janela \[confirmar na tabela
  da Meta\]. O selo usa o e-CNPJ da DMS, o mesmo da frente 2.
- **Depois de aprovada:** o material da contabilidade (o passo a passo e as perguntas 22 e 30) passa a dizer "pelo
  Regem".
- **Com o dono:** aprovar o protótipo, escolher a instituição do Pix e decidir o PIN único (outra frente).
