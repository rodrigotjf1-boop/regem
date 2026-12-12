# Plano — Vagas e candidatos (página de candidatura + base de candidatos)

> Pedido do dono em 10/11/2026, com o cartaz "Pesquisa de interesse e disponibilidade" da Mr. Burguer como base.
> Protótipo navegável: [`mockups/regem-vagas.html`](../mockups/regem-vagas.html) (página do candidato + lado da loja).
> **Situação: APROVADO pelo dono em 10/11/2026** ("o restante aprovado… seguir com o plano para implementar"), com dois
> acréscimos: os horários (12x36 das 15h às 3h; o outro turno das 19h às 3h) e um termo, no fim da ficha, que autoriza
> receber mensagens e e-mails. Implementação começando pela F1.
>
> **Ajustes do dono (10/11/2026), já no plano e no protótipo:**
> - salários: chapeiro R$ 1.900, atendimento R$ 1.800, supervisão R$ 2.200, gerência R$ 2.500;
> - supervisão e gerência entram na lista de funções, que aceita várias marcações; a pergunta "interesse em liderança"
>   saiu, mas quem marca uma delas continua recebendo a pergunta de liderança na experiência;
> - transporte com várias opções e Uber, que pede o motivo;
> - o **valor** da condução (ida e volta) é o candidato que informa — o sistema não calcula; a estimativa de conduções
>   fica;
> - estudos: ainda estuda ou já encerrou → o que cursa ou até onde estudou, onde e o turno da aula. O mesmo vale para
>   cursos.

## 1. Em uma frase

A loja ganha uma **página de vagas** pública. O candidato chega por um QR code impresso na loja, pelo link de um post de
vaga ou pelo link que o robô manda. Lá ele preenche a ficha pelo celular, em 7 etapas curtas. As fichas vão para uma
**base dentro do Regem** (Pessoas › Candidatos), onde a gerência filtra, abre a ficha completa, marca entrevista e, ao
contratar, cria o colaborador com um clique.

## 2. Decisões (segui as recomendadas)

| Tema | Decisão | Por quê | O que ficou de fora |
|---|---|---|---|
| Onde fica | **Módulo do Regem** (por loja, ativável, nasce desligado) | Reaproveita o robô (o assunto "vaga de emprego" já existe no atendente virtual, `cardapio/assuntos-do-atendente.ts`), o cadastro da loja, o tema do cardápio online, Pessoas/colaborador, a auditoria e a VPS. Vale para todo cliente do Regem, não só para a Mr. Burguer | Um sistema avulso na VPS com banco próprio: começa mais simples, mas não fala com o robô, não vira colaborador e deixa duas bases para manter. O MuralJob é um marketplace de vagas (outro produto); fica como opção na F5, para publicar a vaga lá |
| Onde ficam os dados | **Banco do Regem (Supabase)**, em tabelas só da nuvem. A página e a API rodam na VPS (EasyPanel), como o resto do Regem | O banco gerenciado já tem backup e controle de acesso. A "base na VPS" fica atendida pelo serviço que roda lá | Banco novo na VPS: backup e segurança passariam a ser só nossos |
| Conduções e distância | ~~Google Routes API~~ → **sem Google (dono, 10/11)**: as conduções são a **resposta do candidato**; a **distância pela rua e o tempo de carro** vêm do **OSRM próprio da VPS** (+ ViaCEP e Nominatim para o ponto). O **valor** gasto é o candidato que informa | O dono não quer chave do Google: o mapa é o auto-hospedado. O OSRM é de carro — não conta ônibus nem baldeação | OpenTripPlanner próprio: o GTFS aberto do Rio só tem ônibus municipal e BRT (sem trem nem metrô) — a Penha fica no ramal de trem. Moovit: preço só sob orçamento |
| Guardar o resultado | **Guardar** (o OSRM é nosso) | Fica gravada a resposta do candidato e a distância e o tempo de carro do OSRM, com o ponto do endereço | — |
| Idade mínima | Ajuste da página, **padrão 18 anos** | O turno forte é à noite, há entrega de moto e venda de bebida: todos têm restrição para menor. Com 16, o menor de 18 só vê o turno do dia | — |
| Sexo | Pergunta **opcional**, com "Prefiro não dizer"; **não vira filtro** na lista | Nenhuma lei proíbe perguntar, mas o dado não pode servir de critério (Lei 9.029/1995) | — |
| Prazo de guarda | **12 meses** (a loja escolhe 6, 12 ou 24) e depois apaga sozinho; quem é contratado passa para o cadastro de colaborador | LGPD: guardar só enquanto houver finalidade | — |
| Visual da página | **Identidade da loja**: a página **puxa a logo que a loja já cadastra** em Configurações › Loja › Identidade ("Logo da loja", `cardapio_config.logo_ref`), e as cores seguem a logo. No protótipo, a logo em alta enviada pelo dono em 10/11 (verde `#106830`, laranja `#F89828`, marrom `#983818`, medidos na imagem) | Quem vê a página é o candidato, e ela tem a cara da loja. O Regem aparece só no rodapé. A logo da Mr. Burguer tem fundo transparente e contorno de adesivo, então vai em destaque direto sobre o bloco verde. Logo de outra loja com fundo branco pede um topo branco; a página escolhe pelo arquivo | — |

## 3. Como o candidato chega

- **QR codes impressos**: um por lugar (balcão, salão, fachada, banheiro). Cada um leva ao mesmo link com uma marca de
  origem (`?o=balcao`), para a base mostrar de onde veio cada ficha.
- **Post de vaga** (Instagram e outros): o link com `?o=instagram`.
- **Robô** (WhatsApp, Direct e Messenger): o assunto "vaga" ganha o modo **"Explica as vagas e manda o link"**. O robô lê
  as funções abertas, os salários e os benefícios da própria página de vagas, então não há texto duplicado para manter.
- Link: `app.dmsregem.com/v/<código-da-loja>`. O código é público (não é segredo) e a página só mostra o que a loja
  escolheu mostrar. Um endereço próprio (`vagas.misterburguer.com.br`, apontado na Cloudflare) pode vir depois.

## 4. A ficha: o que o candidato responde

A **capa** mostra as funções com o salário base (chapeiro R$ 1.900; auxiliar de cozinha, piso da categoria; atendimento
R$ 1.800; supervisor(a) de cozinha R$ 2.200; gerência R$ 2.500), os benefícios, "como funciona" e o botão "Quero me
candidatar".

| Etapa | Pergunta | Tipo | Obrigatória | Quando aparece |
|---|---|---|---|---|
| 1 Sobre você | Nome completo | texto | sim | sempre |
| | Data de nascimento (mostra a idade) | seletor de data | sim; abaixo da idade mínima não segue | sempre |
| | Sexo: feminino, masculino, outro, prefiro não dizer | escolha | não | sempre |
| | WhatsApp (com máscara; identifica a ficha) | telefone | sim | sempre |
| | E-mail | texto | não | sempre |
| 2 A vaga | Funções de interesse: chapeiro(a), auxiliar de cozinha, atendimento, **supervisor(a) de cozinha, gerência** (cartões com o salário; marca quantas quiser) | várias | ao menos uma | sempre |
| | Setores com facilidade: chapa, fritadeira, montagem, produção, atendimento, delivery, "ainda não tenho prática" | várias | sim | sempre |
| 3 Horários | Tipo de vaga: fixa, horista, tanto faz | escolha | sim | sempre |
| | Escala com o horário de cada uma: **12x36 das 15h às 3h**, **5x2 das 19h às 3h**, tanto faz (dono, 10/11). Não há turno de dia, então a pergunta "diurno ou noturno" saiu; o horário sai da escala | escolha | sim | vaga fixa ou tanto faz |
| | Aviso: "os horários terminam às 3h" (a volta de madrugada aparece na etapa 6) | informação | — | sempre |
| | Dias disponíveis, de segunda a domingo (sexta, sábado e domingo em destaque), e uma observação livre | várias + texto | sim | horista ou tanto faz (**quando não escolhe vaga fixa**) |
| 4 Experiência | Já trabalhou na área? Sim, em outra área, primeiro emprego | escolha | sim | sempre |
| | Experiências: onde, função, tempo, **vínculo (carteira assinada ou informal)**, se ainda trabalha lá, o que fazia | lista | ao menos uma | sim ou outra área |
| | Já trabalhou como supervisor(a), líder ou gerente? | escolha | sim | marcou supervisão ou gerência nas funções |
| | Experiências de liderança: cargo, empresa, tamanho da equipe, tempo, **vínculo (carteira ou informal)**, **descrição** do que fazia | lista | ao menos uma; descrição obrigatória | já liderou |
| 5 Estudos e cursos | Você ainda estuda? Sim, estou estudando / não, já encerrei | escolha | sim | sempre |
| | O que está cursando: fundamental, médio, supletivo (EJA), técnico, faculdade, pós | escolha | sim | ainda estuda |
| | Até onde estudou: fundamental incompleto ou completo, médio incompleto ou completo, técnico, faculdade incompleta ou completa | escolha | sim | já encerrou |
| | Onde estuda / onde estudou por último | texto | sim | sempre |
| | Turno da aula: manhã, tarde, noite, on-line | escolha | sim | ainda estuda (a lista e a ficha avisam quando a aula cai no turno da vaga) |
| | Faz ou já fez curso? Estou fazendo / já fiz / nunca fiz | escolha | sim | sempre |
| | Cursos: qual (com sugestões: manipulação de alimentos, cozinha, atendimento, barista, informática), onde, situação (fazendo agora, concluído, não terminei) | lista | ao menos um | fazendo ou já fez |
| 6 Onde mora | CEP (rua, bairro e cidade vêm sozinhos pelo ViaCEP), número, complemento, bairro, cidade | texto | sim (complemento não) | sempre |
| | Como viria: transporte público, **Uber ou app de corrida**, a pé, bicicleta, moto ou carro (**marca quantos quiser**) | várias | sim | sempre |
| | ~~Cartão das conduções (estimativa)~~ — saiu com o Google (10/11): o OSRM não conta ônibus | — | — | — |
| | Quantas conduções você pega? | escolha | sim | transporte público |
| | Por que usaria Uber: não passa ônibus perto, voltar de madrugada, mais rápido, segurança, outro (+ texto, obrigatório em "outro") | escolha + texto | sim | marcou Uber |
| | **Quanto gasta de condução**: ida (R$) e volta (R$), com o total por dia | valor | sim | transporte público ou Uber |
| 7 Para terminar | Está trabalhando agora? | escolha | sim | sempre |
| | Quando pode começar: imediatamente, em até 15 dias, em até 30 dias, depois do aviso prévio | escolha | sim | o "aviso prévio" só para quem trabalha hoje |
| | CNH categoria A e moto própria | escolha | sim | marcou delivery |
| | Pode trabalhar em feriados e datas de movimento? | escolha | não | pergunta extra (ligada) |
| | Já trabalhou na loja antes? | escolha | não | pergunta extra (ligada) |
| | Como ficou sabendo (já vem marcado pelo link) e quem indicou | escolha + texto | não | sempre |
| | Conte algo sobre você (até 400 letras) | texto | não | pergunta extra (ligada) |
| | Consentimento da guarda dos dados (prazo e direito de apagar) | caixa de marcar | sim | sempre |
| | **Termo de mensagens e e-mails** (dono, 10/11): "Quero receber mensagens e e-mails da loja sobre a minha candidatura, novas vagas e novidades", com o texto completo em "Ler o termo" (o que vem, por onde, como cancelar com SAIR) | caixa de marcar | **não** — começa desmarcada | sempre, por último |

No fim da etapa 7, um **resumo da ficha** mostra as respostas de cada etapa com um botão "Editar". Ele abre a etapa, e
"Salvar e voltar ao resumo" traz a pessoa de volta.

Depois do envio aparece a tela de **ficha recebida**, com o mascote da loja, o número da inscrição (ex.: MB-0427), o que
acontece agora e **"Conhece alguém? Compartilhar no WhatsApp"**: o link das vagas, marcado como indicação.
Quem preenche de novo com o mesmo WhatsApp **substitui** a ficha anterior; o histórico registra "ficha reenviada".

## 5. Perguntas de RH sugeridas (banco de perguntas)

### 5.1 No formulário: ligadas por padrão, a loja pode desligar
CNH A e moto, para quem marcou delivery; feriados e datas de movimento; já trabalhou aqui; como ficou sabendo e quem
indicou; "conte algo sobre você".
Estudos e cursos são fixos da ficha (etapa 5). A sugestão "manipulação de alimentos" aparece primeiro nos cursos porque
a RDC 216/2004 da Anvisa exige capacitação comprovada de quem manipula alimento.

### 5.2 No formulário: disponíveis, mas desligadas
Pretensão salarial (o salário já está publicado); horas extras em dia de pico; bag térmica ou baú (delivery);
disponibilidade para treinamento antes de começar.
Cada pergunta a mais diminui o número de pessoas que terminam a ficha.

### 5.3 Roteiro de entrevista
Fica **na ficha**, como "perguntas para a entrevista", e não no formulário. As respostas entram em "Anotações".
- **Para todos:** o que você fazia num dia normal no último trabalho; por que saiu; como lida com fila grande e cliente
  impaciente; uma vez em que errou um pedido e como resolveu; o que faz se vir um colega fora da regra de higiene; como
  volta para casa no horário de fechamento.
- **Chapeiro e cozinha:** ponto da carne e temperatura da chapa; organização da chapa no pico; PVPS (o primeiro que vence
  é o primeiro que sai); **teste prático** com um lanche.
- **Atendimento:** caixa e troco; oferecer combo ou adicional; como trata uma reclamação.
- **Supervisão e gerência:** montar a escala; conflito na equipe; CMV e desperdício; caixa com diferença no fechamento;
  como treina um novato; o maior resultado que entregou (situação → o que fez → resultado).
- **Delivery:** se conhece a região e há quanto tempo tem CNH. Para motofrete, a lei exige 21 anos, 2 anos de habilitação
  e curso especializado (Lei 12.009/2009). Trabalho em moto dá adicional de periculosidade (Lei 12.997/2014).

## 6. O que NÃO perguntar (e por quê)

| Não perguntar | Por quê | Base |
|---|---|---|
| Gravidez, plano de ter filhos, teste ou atestado | É **crime** | Lei 9.029/1995, art. 2º |
| Estado civil, filhos, situação familiar | Prática discriminatória na admissão | Lei 9.029/1995, art. 1º; CLT art. 373-A |
| Religião, opinião política, sindicato, raça ou cor | Dado sensível e discriminação | LGPD art. 5º II; CF art. 5º VIII e art. 7º XXX |
| Saúde, doença, deficiência (fora de vaga PcD) | Dado sensível. A aptidão sai no exame admissional e no controle de saúde da RDC 216 | LGPD art. 11 |
| Antecedentes criminais | Em hamburgueria gera dano moral, mesmo para quem não foi contratado | TST, Tema 1 (IRR-243000-58.2013.5.13.0023) |
| Orientação sexual | Dado sensível | LGPD art. 5º II |
| Foto obrigatória | Não serve para a triagem e expõe a loja a acusação de critério por aparência (recomendação, não proibição expressa) | — |

Também: a página e os posts **não podem pedir** sexo, idade, cor ou situação familiar (CLT art. 373-A). A idade entra só
para a regra da idade mínima; a proteção do menor é a exceção prevista na própria Lei 9.029. A base legal da triagem é
o art. 7º V da LGPD (passos antes do contrato, a pedido do candidato).

## 7. Conduções e distância até a loja: como calcula

> **Mudou em 10/11/2026 (dono): sem Google.** "Não precisamos de chave do Google Maps, usamos o mapa auto-hospedado na
> VPS." O mapa da VPS é o **OSRM com a base do Sudeste, perfil de CARRO** (`/route/v1/driving`): ele mede a distância
> pela rua e o tempo de carro, mas **não conhece ônibus, trem, metrô nem baldeação**. Contar conduções sem o Google pediria
> um roteador de transporte público próprio (OpenTripPlanner) com os horários das linhas (GTFS); o GTFS aberto da
> prefeitura do Rio só tem ônibus municipal e BRT — sem SuperVia nem metrô —, e a Penha fica no ramal de trem: a conta
> sairia errada com frequência. Recomendação seguida: **as conduções são a resposta do candidato** (como na F1) e a F2
> mede a **distância pela rua e o tempo de carro** no nosso OSRM.

1. **Origem**: o endereço do candidato (CEP pelo ViaCEP + rua, número, bairro e cidade), que vira ponto no mapa pelo
   Nominatim (OpenStreetMap) — o mesmo `common/geocode.ts` que o delivery já usa. **Destino**: o ponto da loja, de
   Configurações › Loja ("Ponto da loja no mapa"), o mesmo do frete por raio.
2. **OSRM próprio** (`OSRM_URL`, o do app do entregador e do frete): a distância pela rua (km) e o tempo de carro (min).
   Resultado nosso: fica gravado na ficha (`lat`, `lng`, `distancia_km`, `minutos_carro`).
3. **Quando mede**: logo depois de gravar a ficha, sem segurar a resposta ao candidato; o que falhar (OSRM fora, endereço
   que o Nominatim não acha) tenta de novo numa rotina com até 3 tentativas, no ritmo de 1 endereço por segundo (regra do
   Nominatim). Endereço mudou no reenvio → mede de novo.
4. **Na tela da loja**: "≈ 12 km da loja (25 min de carro)" na lista e na ficha, e o filtro "Distância até a loja" (até 5,
   10 ou 20 km). Sem medida: "distância ainda não medida" ou "não deu para medir este endereço" — a ficha nunca trava.
5. **Custo**: zero (OSRM nosso; Nominatim aberto, 1 por segundo).
6. **Valor da condução: o candidato informa** (pedido do dono). A ficha pergunta quanto ele gasta na ida e na volta,
   somando passagens e Uber, e mostra o total por dia. O sistema não calcula tarifa. Para a loja, o valor informado é a base do vale-transporte: ela paga o que
   passar de 6% do salário básico (Lei 7.418/1985). O vale-transporte não cobre Uber; por isso a ficha pede o motivo.
7. **Uber**: o candidato pode marcar transporte público e Uber juntos (por exemplo, ônibus na ida e Uber na volta de
   madrugada). Marcou Uber, a ficha pergunta o motivo: não passa ônibus perto, volta de madrugada, é mais rápido,
   segurança ou outro, com texto.

## 8. Base de dados

Todas as tabelas são **só da nuvem** (`-- @cloud-only`): a página é pública e roda na internet, não no servidor da loja.
No `sync-daemon.mjs` elas entram classificadas como **SO_NUVEM** (V21), com `@CloudOnly()` nas rotas (V1).

| Tabela | Para quê | Campos principais |
|---|---|---|
| `vaga_pagina` | Os ajustes da página, um por loja | `tenant_id`, `unidade_id`, `codigo_publico` (único), `ligada`, `titulo`, `frase`, `funcoes` jsonb `[{codigo, nome, salario_texto, lideranca, aberta}]`, `beneficios` text[], `tipos`, `escalas`, `turnos` jsonb `{diurno:{inicio,fim}, noturno:{…}}`, `dias_horista`, `idade_minima`, `guarda_meses`, `perguntas_extras` jsonb, `robo_modo`. Id pela loja (`idConfigDaLoja`, V42) |
| `vaga_qr` | Os pontos de QR (balcão, salão…) | `tenant_id`, `unidade_id`, `codigo`, `nome` |
| `candidato` | A ficha | `tenant_id`, `unidade_id`, `nome`, `nascimento` (date), `sexo` (pode ser nulo), `telefone` (só dígitos), `email`, endereço (CEP, rua, número, complemento, bairro, cidade, UF), `lat`/`lng`, `distancia_km`, `meios_transporte` (text[]: público, uber, pé, bicicleta, próprio), `conducoes_informadas`, `uber_motivo`, `uber_obs`, `valor_ida`/`valor_volta` (numeric(8,2), informados), `funcoes`/`setores`/`dias` (text[]; o interesse em liderança sai das funções supervisão/gerência), `tipo_vaga`, `escala`, `turno`, `obs_horarios`, `experiencia`, `liderou`, `estuda` (bool), `grau_estudo`, `escola`, `turno_estudo`, `cursos_situacao`, `trabalhando`, `comeca`, `respostas` jsonb (as perguntas extras), `origem`, `situacao`, `entrevista_em`, `colaborador_id`, `consentimento_em`, `consentimento_versao`, `comunicacao_aceita_em`/`comunicacao_versao`/`comunicacao_cancelada_em` (o termo de mensagens e e-mails; nulo = não autorizou), `expurgo_em`, `criado_em` (`clock_timestamp()`, V9) |
| `candidato_experiencia` | As experiências (trabalho e liderança) | `candidato_id`, `tenant_id`, `tipo` (trabalho \| liderança), `ordem`, `empresa`, `funcao`/`cargo`, `equipe`, `tempo`, `vinculo` (carteira \| informal), `atual`, `descricao` |
| `candidato_curso` | Os cursos | `candidato_id`, `tenant_id`, `ordem`, `nome`, `onde`, `situacao` (fazendo \| concluído \| não terminou) |
| `candidato_evento` | O histórico da ficha (só acrescenta) | `candidato_id`, `tenant_id`, `tipo` (recebida, reenviada, situação, anotação, entrevista, contratado), `de`, `para`, `texto`, `autor_id`, `autor_perfil`, `criado_em` |

- **Não duplicar**: índice único em (`tenant_id`, `unidade_id`, `telefone`). O reenvio com o mesmo WhatsApp atualiza a
  ficha (upsert, com o 23505 tratado — V24).
- **Situações**: novo → em análise → entrevista → aprovado → contratado, mais "banco de talentos" e "não seguiu".
- **Auditoria** (append-only, regra do projeto): mudança de situação, contratação, exclusão e alteração da página.
- **Expurgo**: uma rotina diária apaga a ficha não contratada com `expurgo_em` vencido, junto com as experiências e o
  histórico dela. Na auditoria fica só "ficha apagada por prazo", sem os dados. Idempotente (V42).
- **Migrations**: uma na F1 (tabelas e índices), no próximo número livre da `origin/main` na hora (a 388 já foi usada;
  em 10/11 seria a 389). O
  modo "manda o link" do robô vive no jsonb que o atendente já tem, sem migration (conferir na F3).

## 9. Segurança, LGPD e proteção contra abuso

- **Rotas públicas** (sem login, sob `/api/v1/publico/vagas/:codigo`):
  - `GET` — o que a página mostra;
  - `POST …/ficha` — o envio (a distância se mede depois, no servidor; não há rota pública de caminho).
  Proteções: limite por IP, campo-isca contra robôs, Cloudflare Turnstile no envio (o domínio já está na Cloudflare),
  tamanho máximo por campo e validação de tudo no servidor (a tela só ajuda).
- Telefone e endereço nunca vão na URL. A resposta do envio devolve só o número da inscrição.
- **Quem vê** (RBAC no servidor, loja por `@UnidadeAtual()`, V48): presidente e gerente; supervisão só com permissão;
  execução não. "Apagar dados" pede o motivo.
- **Consentimento** com a versão do texto aceita. A política de privacidade ganha a seção "candidatos": a loja é a
  controladora e o Regem, o operador. O botão "Apagar dados" atende o pedido de eliminação (LGPD art. 18).
- **Sem decisão automática**: a lista ordena e filtra, quem decide é a pessoa (LGPD art. 20). Sexo e idade não são filtro.

## 10. Robô

- O assunto `vaga` em `assuntos-do-atendente.ts` ganha o modo **`link`** ("Explica as vagas e manda o link"), ao lado de
  `hoje`, `recado` e `nao`. O texto sai da página de vagas: funções abertas, salários, benefícios e tipos de vaga.
- Com a página desligada, o robô volta ao modo que estava (recado).
- O link vai com a origem do canal: `?o=whatsapp`, `?o=direct` ou `?o=messenger`.
- Se a pessoa veio de uma conversa aberta (janela de 24 h do WhatsApp), o robô confirma: "Recebemos sua ficha nº
  MB-0427". Fora da janela, só com um modelo aprovado na Meta; isso fica para a F4.

## 11. Lado da loja (Pessoas › Candidatos)

- **No topo**: a loja em uso, com o mascote da logo.
- **Aba Candidatos**, no modelo de lista do Estoque:
  - quatro números no topo: fichas novas, entrevistas marcadas (com a próxima), aprovados que faltam contratar e fichas
    recebidas no mês;
  - contagem e situações com quantidade, que também filtram;
  - avatar com as iniciais em cada cartão (a ficha não pede foto);
  - busca por nome, bairro ou telefone;
  - filtros: função, tipo de vaga, turno, dia disponível, conduções, quando começa, experiência;
  - lista em cartões, com "Abrir ficha" e "WhatsApp" em cada um;
  - no cartão: conduções e outros meios (ex.: "1 condução + Uber"), o **valor por dia que o candidato informou**, a
    distância e o aviso "aula no turno da vaga" quando a aula cai no turno escolhido.
- **Ficha na gaveta**:
  - o que mostra: contato, vaga e horários, experiências com o selo carteira ou informal, liderança, **estudos** (grau,
    onde, turno da aula) e **cursos**, caminho até a loja (como vem, motivo do Uber, valor informado da ida e da volta e
    o trajeto recalculado ao abrir), anotações da entrevista e histórico;
  - no alto: avatar, nome e o essencial em etiquetas (conduções, valor por dia, quando começa, distância);
  - **funil da situação**: novo → em análise → entrevista → aprovado → contratado, com as etapas já passadas
    marcadas; "Banco de talentos" e "Não seguiu" ficam ao lado. "Contratado" passa pelo diálogo de contratar;
  - o que dá para fazer: mudar a situação, marcar entrevista (data e hora pelo seletor), chamar no WhatsApp com texto
    pronto, **Contratar** e **Apagar dados**.
- **Contratar** cria o colaborador com nome, telefone, função, vínculo (CLT ou intermitente) e jornada (5x2, 12x36 ou
  horista). São campos que a tabela `colaborador` já tem. A ficha fica ligada a ele; o resto se completa em Pessoas.
- **Aba Página de vagas**: os ajustes, no modelo do Regem ("N alterações ainda não salvas").
  - Primeiro grupo, "Identidade da página": a logo puxada de Configurações › Loja, as cores e o botão que leva até lá.
  - Ao lado fica a **prévia no formato de celular**, que muda na hora quando se troca título, salário ou função aberta.
- **Aba QR codes e links**: um QR por lugar e quantas fichas vieram de cada um.
  - "Cartaz para imprimir" abre o **cartaz A4**: logo da loja, "Estamos contratando!", funções abertas com salário,
    benefícios e o QR do lugar escolhido. Ele substitui o "QR code será ativado após a criação do Google Forms" do
    cartaz atual.

## 12. Fases

| Fase | O que entra | Migration | Pronto quando |
|---|---|---|---|
| **F0 — Aprovação** (agora) | Este plano e o protótipo (com os ajustes de 10/11) | — | O dono aprova e confirma horários, endereço e idade mínima (salários já confirmados) |
| **F1 — Página e base** | Tabelas; rotas públicas com as proteções; página `/v/[codigo]` com o tema da loja; ficha em 6 etapas (o candidato informa as conduções; o cálculo chega na F2); Pessoas › Candidatos (lista, filtros, ficha, situação, anotação, WhatsApp, apagar); aba Página de vagas; QR por lugar e cartaz; módulo ativável; expurgo diário; auditoria | 1 | Specs com Postgres verdes: envio, reenvio pelo mesmo WhatsApp, empresa e loja, RBAC, expurgo, `sync-config`, `app-sobe` (V81). Roteiro de tela sem rolagem lateral nas 16 larguras. CI verde, merge, deploy conferido |
| **F2 — Distância até a loja** (sem Google, 10/11) | Ponto do endereço (Nominatim) e distância pela rua + tempo de carro pelo OSRM próprio, medidos depois de gravar a ficha, com nova tentativa; na lista, na ficha e no filtro "Distância até a loja". As conduções seguem sendo a resposta do candidato | 1 (colunas na `candidato`) | Specs com Postgres (mede, falha e tenta de novo, endereço mudou → mede de novo); endereços reais conferidos no OSRM; a ficha nunca trava sem a medida |
| **F3 — Robô** | Modo "manda o link" no assunto vaga (WhatsApp, Direct, Messenger) e confirmação dentro da janela de 24 h | talvez | Conversa de teste do pedido de vaga até a ficha recebida |
| **F4 — Contratar e banco de talentos** | Contratar → colaborador; banco de talentos com "avisar quando abrir vaga" (modelo Meta, com consentimento); resumo diário de fichas novas | talvez | Ficha contratada aparece em Pessoas já preenchida |
| **F5 — Extras** | Relatório "de onde vêm as fichas" (abriu × enviou por QR); soma do gasto com condução informado pelos candidatos aprovados; publicar a vaga no MuralJob | — | — |

Nada aqui roda no servidor da loja: não há `.zip` nem `.exe` para gerar. A classificação no `sync-daemon.mjs` entra na
próxima atualização da loja, sem pressa, e a pendência fica registrada no `RELEASES.md` quando a F1 for mesclada.

## 13. Riscos e cuidados

- **A conta de conduções**: sem o Google, ninguém conta ônibus e trem automaticamente — vale a resposta do candidato, e a
  distância pela rua ajuda a julgar. Se um dia quiser a contagem, é um serviço novo na VPS (OpenTripPlanner + GTFS),
  com a falta do trem e do metrô no GTFS aberto do Rio.
- **Fichas falsas ou em massa**: Turnstile, limite por IP e uma ficha por WhatsApp.
- **Formulário longo derrubando quem termina**: são só 6 etapas, as extras se desligam, e a F5 mede "abriu × enviou".
- **Dado pessoal**: prazo de guarda, apagar com um clique, nenhum dado sensível.
- **Salário publicado abaixo do piso da convenção**: conferir com o contador (o auxiliar está como "piso da categoria").

## 14. Da sua parte

1. **Aprovar** este plano e o protótipo, ou dizer o que mudar.
2. **Conferir os dados da vaga** (os salários de chapeiro, atendimento, supervisão e gerência já estão confirmados):
   - o valor do "piso da categoria" do auxiliar: conferir com o contador a convenção de bares e restaurantes do RJ;
   - os benefícios;
   - ✅ horários: 12x36 das 15h às 3h; 5x2 das 19h às 3h (10/11). Pus o horista também das 19h às 3h — conferir;
   - os dias do horista.
3. **Endereço exato da loja**, ponto de chegada das conduções: conferir em Configurações › Loja ("Endereço do
   estabelecimento" e "Ponto da loja no mapa").
   **Logo**: a versão em alta (650 × 550, fundo transparente com contorno de adesivo) chegou em 10/11 e já está no
   protótipo. Falta subir esse mesmo arquivo em Configurações › Loja › "Logo da loja", para a página de verdade puxar
   ela. Para o cartaz impresso, um arquivo ainda maior (SVG, PDF ou PNG com 1.500 px ou mais) deixa a impressão mais
   nítida.
4. ✅ **Idade mínima 18** (aprovada). Com os horários até 3h, menor de 18 não pode trabalhar em nenhum (CLT art. 404).
5. ~~Na F2: a chave do Google Maps~~ — **não precisa** (dono, 10/11): a F2 usa o mapa auto-hospedado na VPS (OSRM).
   Só o "Ponto da loja no mapa" precisa estar certo em Configurações › Loja.
6. **Depois da F1 no ar**: imprimir os QR codes, que saem prontos da aba "QR codes e links".
