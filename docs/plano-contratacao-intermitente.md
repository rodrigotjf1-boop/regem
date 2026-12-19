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
   se basta o S-2190 completo ou se é preciso o S-2200 aceito \[confirmar com a contabilidade\].
9. **Convocação formal.** Sai com pelo menos 3 dias corridos de antecedência. A pessoa tem 1 dia útil para responder, e
   o silêncio vale como recusa.
10. **Trabalho e ponto.** A entrada, o intervalo e a saída ficam no ponto do Regem.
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
- **O ponto oficial** (o REP-P, com ou sem a Secullum, em `docs/plano-ponto-secullum.md`) e **o CPF no cadastro** (o
  #1740, migrations 576 e 577, já na nuvem) são de outras frentes. Esta frente os usa.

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
| 3 · Convocação e conta do dia | 6 a 9 | 4 | a frente 2 e o PIN único |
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
  convocar vai num envelope (um pacote de assinatura) com a declaração do vale-transporte, a ciência das regras e, à
  parte, o termo de imagem. O Regem guarda o PDF assinado, o hash e as provas. A DMS abre a conta na ZapSign e envia em
  nome de cada loja. Migration: 1, só na nuvem. Custo: a ZapSign Equipe custa R$ 69,90 por mês por 20 documentos e
  nasce desligada; sem ela, a loja imprime, assina no papel e anexa.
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
- **Fase 8 · A conta do dia e o recibo.** São as cinco parcelas: horas, adicionais com a hora noturna reduzida, DSR,
  férias com 1/3 e 13º. O INSS sai pelo acumulado do mês. O recibo em PDF vai pelo WhatsApp, e a pessoa confirma no
  link. Até a frente 4, a loja paga pelo app do banco e lança o pagamento. Teste centavo a centavo: o dia de 8 h com a
  hora a R$ 50,00 dá bruto de R$ 557,41 e líquido de R$ 515,60; a noite das 19h às 3h dá bruto de R$ 617,13 e líquido
  de R$ 570,85; e o INSS do mês com 2, 3 e 4 convocações. Migration: 1, só na nuvem.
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
- **A assinatura própria do Regem** e o carimbo do tempo.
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
- **Com o dono:** aprovar o protótipo, escolher a instituição do Pix e decidir o PIN único (outra frente).
