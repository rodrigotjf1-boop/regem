# Plano — escala montada pela conversa

> Versão 1, **APROVADA pelo dono em 21/12/2026 com as opções recomendadas** (EC-1 a EC-11). Protótipo:
> `mockups/regem-escala-pela-conversa.html`. **Fase E1 entregue** (mig 604): ver "5. A conferência do período".
> **Fase E2 entregue** (mig 606): ver "4. O montador" e "6.1 Como ficou na E2".
> **Fase E3 entregue** (sem migration nova): ver "6.2 Como ficou na E3".
> Pedido do dono (21/12/2026), depois de conferir à mão a escala de dezembro a fevereiro da loja-piloto:
> "as regras que ditei aqui, seria possível com uso de uma IA o usuário criaria as instruções como eu criei
> aqui, e o Regem criaria a escala de acordo com as regras determinadas via conversa, como se fosse um prompt,
> para definir escalas por períodos e facilitar a organização do presidente?"

## 1. O que o caso de 21/12 ensinou

- O dono ditou **sete regras** (5x2 das 19:00 às 03:40; domingo de folga emenda com a segunda; sem folga na sexta e
  no sábado; gerente e supervisora nunca de folga juntas; as vésperas de 24/12 e 31/12 fechadas; a chapeira cobre a
  auxiliar; o rodízio de domingo a partir de 01/01). Somadas à lei, elas se cruzam.
- A troca que parecia simples (a supervisora folgou um domingo fora da escala) pediu **mexer em quatro pessoas**
  (a gerente ↔ a supervisora e uma atendente ↔ uma chapeira, 32 + 55 lançamentos), e a necessidade da segunda troca
  só apareceu na terceira rodada de conferência, por um script à parte que usa `common/regras-escala.ts`.
- O Regem **não avisou** do domingo seguido das mulheres porque o sexo não está preenchido nos Dados pessoais
  (`colaborador_regra_trabalho.domingo_quinzenal`, migs 576/577) — o servidor usou a regra do comércio.
- Conclusão: o que falta não é só a conversa. Faltam **regras da loja** (entre pessoas, de cobertura), **um montador
  que olhe todas as pessoas juntas** e **a conferência do período inteiro** — o que fiz à mão.

## 2. O princípio (o mesmo do Mister v9/v10)

**A IA entende; o Regem monta, confere e grava; a pessoa publica.**

1. A IA traduz a frase em **regras estruturadas** (JSON de tipos fechados) e mostra "Entendi assim" — nunca escreve a
   grade.
2. Um **montador determinístico** (otimizador MILP) monta o período respeitando a lei e as regras obrigatórias, e
   tenta cumprir as preferências.
3. A **mesma conferência da lei das telas** (`conferirDias`/`avisosDaPessoa`) roda sobre o resultado, mais a
   conferência das regras da loja; nada aparece na prévia sem passar.
4. **Publicar** grava as alocações pelo caminho de sempre da escala, com o **PIN de aprovação** (mig 598).

Por que não a IA escrevendo a grade: o encaixe de 7 pessoas × 28 dias × 15 regras é um problema de satisfação de
restrições; o modelo de linguagem produz uma grade plausível que quebra uma regra cruzada (exatamente o erro que
cometemos no olho em 21/12) e não sabe dizer "não cabe, por causa de X". O otimizador não erra a conta e devolve o
conjunto de regras em conflito.

## 3. As regras

### 3.1 Tipos (fechados; a IA só escolhe entre eles)

| Tipo | Campos | Exemplo |
|---|---|---|
| `horario` | vagas/funções, turno (início, fim, pausa) | 19:00–03:40, pausa de 1 h depois das 22:00 |
| `tipo_escala` | pessoas, `5x2`/`6x1`/`12x36`… (`TIPOS_DE_ESCALA`) | todas 5x2 |
| `folga_dias_proibidos` | pessoas, dias da semana | ninguém folga sexta e sábado |
| `folga_domingo_emenda` | pessoas | domingo de folga emenda com a segunda |
| `domingo_rodizio` | pessoas, a cada N semanas, data de início | rodízio a partir de 01/01 |
| `nunca_juntas` | 2+ pessoas | gerente e supervisora |
| `minimo_do_dia` | grupo (funções/setor), quantidade, dias da semana | 1 na frente, 2 na cozinha |
| `quem_cobre` | função que cobre, função coberta, condição | a chapeira cobre a auxiliar se houver 2+ |
| `pausas` | grupo, no máximo N em pausa ao mesmo tempo | 2 da cozinha |
| `dia_fechado` | data ou período (usa os dias especiais, mig 512) | 24/12 e 31/12 |
| `fato` | pessoa, data, trabalhou/folgou/férias/afastada | a Rosa folgou 07/02 |
| `preferencia` | pessoa, o que prefere, peso | a Bia prefere folgar na quarta |

Cada regra tem: `forca` (`obrigatoria` | `preferencia`), `vale_de`, `vale_ate` (vazio = sempre), `frase` (o que foi
dito), `origem` (conversa, formulário, Mister, sugerida pelo Regem e aceita), `situacao` (`valendo`, `pausada`).

**A lei não é regra da loja**: vem de `common/regras-escala.ts` (42 h desde 16/12/2026, 2 folgas por semana, 11 h,
24 h, 6 dias seguidos, domingo das mulheres a cada 2 semanas e dos demais a cada 3, menor de 18 fora da noite, pausa,
teto do dia) e entra no montador sempre como obrigatória. A exceção que só vale com acordo coletivo só entra quando a
loja informa o acordo (EC-5).

### 3.2 Obrigatória × preferência

"Sempre", "nunca", "todo dia", "não pode" → obrigatória. "De preferência", "se der", "evitar", "prefere" →
preferência. Na dúvida, a IA **pergunta** antes de montar (EC-4). Preferência vira termo na função objetivo, com peso.

## 4. O montador

- **Motor:** HiGHS (código aberto, Universidade de Edimburgo), pelo pacote npm `highs` (WebAssembly, sem binário
  nativo, sem serviço à parte). Alternativas medidas na E2 se o tempo não bastar: `highs-solver` (ligação nativa).
  Licença conferida em 21/12/2026: MIT, sem dependências nem script de instalação, 4,6 MB (1.16.1).
- **Variáveis:** `x[p,d]` ∈ {0,1} — a pessoa `p` trabalha no dia `d` (o turno vem da vaga/função dela; troca de turno
  fica para depois). Dias passados e `fato` entram fixos.
- **Restrições:** a lei (folgas e horas por semana pela `regraDaSemana`, dias seguidos, domingo por pessoa), as
  regras obrigatórias da loja, os dias fechados (x = 0) e as férias/afastamentos.
- **Objetivo:** minimizar (furos × peso alto) + (preferências não cumpridas × peso) + (mudanças em relação à escala
  publicada × peso, na E3) + desequilíbrio de domingos/feriados entre as pessoas.
- **Furo em vez de quebra:** cada `minimo_do_dia` ganha uma variável de folga `f[g,d] ≥ 0` com peso alto. Não cabe →
  turno sem gente, com o motivo; a lei e as outras obrigatórias nunca quebram (EC-6).
- **Não cabe nem com furo** (duas regras obrigatórias se contradizem): o motor devolve inviável; o Regem roda de novo
  tirando uma regra da loja por vez (só as da loja, nunca a lei) e mostra o menor conjunto em conflito e as saídas
  (tela "Não cabe").
- **Conferência depois do motor:** o resultado passa por `conferirDias` + `avisosDaPessoa` (a mesma régua das telas,
  V74) e pela conferência das regras da loja; qualquer aviso da lei = defeito do modelo → não mostra, registra e
  devolve erro.
- **Onde roda:** na nuvem (`@CloudOnly`), numa linha de execução à parte (`worker_threads`), prazo total de 20 s
  (V106); uma montagem por loja por vez, reservada por gravação condicional (V151). O caso de 30 pessoas × 31 dias é um
  dos testes e tem de caber no prazo.

**Como ficou na E2 (21/12/2026):**

- O pacote `highs` numa linha de execução à parte, no máximo duas ao mesmo tempo no processo; quem espera a vez por mais de
  40 s recebe "o tempo acabou". Sem o otimizador terminar de provar, a melhor escala achada vale (ela cumpre a lei) e a prévia
  diz que o tempo acabou antes de testar tudo.
- O **posto** (a sigla da Escala) entra como limite: por função e turno, não trabalha mais gente do que os postos livres do dia.
  Cada uma fica no posto dela; duas com o mesmo posto de sempre vão para postos diferentes da função no dia em que as duas
  trabalham, e sem posto livre falta gente, com esse motivo.
- A **pausa** anda dentro do turno para cumprir "no máximo N em pausa", sem mudar a duração.
- O que já está publicado e a montagem não refaz (a pessoa que não entrou, o turno em outra loja, a presença já marcada) entra
  fixo e conta na lei e no mínimo do dia.
- **"Não cabe"**: as regras da loja que travam juntas (tira uma de cada vez e fica só com as que fazem falta), qual delas,
  sozinha, resolve, e a parte da lei que entra na conta.
- Um aviso da lei que a montagem tenha criado é defeito do modelo: vira erro ("a conferência da lei não aceitou o resultado"),
  nunca uma prévia. O aviso que já vinha da escala de antes aparece à parte.

## 5. A conferência do período (sem montar)

Botão **"Conferir"** na Escala da semana e a mudança à mão: lê o período, roda a lei para todas as pessoas e as
regras da loja, e devolve os avisos por pessoa e por dia, mais "Resolver pelo Regem" (o montador no modo "menor
mudança"). É a E1 — já entrega valor sem IA e sem o montador. Inclui o aviso do cadastro: sem o sexo, o domingo é
conferido pela regra do comércio (a cada 3 semanas).

**Como ficou na E1 (21/12/2026):**

- **A régua** é uma só: `backend/src/common/regras-da-loja.ts` (pura) lê e valida os 12 tipos de regra, escreve "O Regem
  entendeu" e confere o período; a lei continua no `common/regras-escala.ts`. O montador (E2) e a conversa (E4) usam a mesma.
- **"Conferir"** (`GET /escala/conferir?de&ate`, até 100 dias) lê as pessoas em TODAS as lojas da empresa (a lei é da pessoa; a
  regra é da loja), com uma margem de 6 semanas antes e 3 depois, para o rodízio do domingo e os dias seguidos não começarem
  do zero na borda do período. O dia especial "fechada" não conta como folga nem como falta de gente.
- **A mudança à mão** (EC-11): depois de "Gerar escala" e de remover uma alocação, a tela confere o período que mostra e diz o
  que há AGORA, sem afirmar que a mudança foi a causa. "Resolver pelo Regem" e "Desfazer a troca" vêm com o montador (E2/E3).
- **"O que foi dito"** é a frase da pessoa, guardada ao lado do que o Regem entendeu; na E1 ela é opcional e digitada.
- Mudar, pausar e excluir levam a versão lida (409 `REGRA_MUDOU` com a de agora); criar leva a loja que a tela mostrou
  (409 `LOJA_MUDOU`); até 200 regras por loja; tudo na auditoria. Presidente e gerente (o gerente, só a loja dele).

## 6. Fluxos

1. **Montar o período (tela):** Escalas › "Montar escala" — a conversa (E4) ou o formulário, o período, as pessoas
   (as de férias saem sozinhas), as regras → "Montar a escala" → a prévia.
2. **A prévia:** a grade por semana (cartões no estreito; nenhuma barra lateral — V45), a cobertura de cada dia, os
   domingos, os turnos sem gente com as saídas (oferecer aos intermitentes — frente 3 da Contratação; virar
   preferência; vaga CLT — mig 581), "O que muda" × a publicada.
3. **Publicar:** PIN de aprovação; grava as alocações numa transação, pela chave da montagem (V149); confere a versão
   da escala lida na montagem — mudou no meio → 409 e a faixa "Alguém mexeu na escala" com "Montar de novo com a
   troca" (V141).
4. **Mudou alguma coisa (E3):** "a Rosa folgou ontem" → `fato`; o montador refaz de amanhã em diante com a menor
   mudança; os próximos 7 dias só mudam se não houver outro jeito, marcados "em cima da hora" (EC-7); a opção "deixar
   como está" sempre aparece quando a lei e as obrigatórias continuam cumpridas; "quem precisa saber".
5. **No Mister (E5):** a mesma conversa e o mesmo motor; a prévia pelo link; publicar com o PIN; "quem cobre hoje?"
   consulta quem pode sem quebrar a lei e oferece o turno aos intermitentes.

### 6.1 Como ficou na E2 (21/12/2026)

- **Escalas › "Montar escala"** (`/escala/montar`; o botão na Escala da semana): o formulário — o período (o mês que vem já
  escolhido), quem entra, quem não entra e por quê, as regras da loja com "Mudar" e "＋ Nova regra", as 8 da lei. A conversa com
  IA entra no mesmo lugar na E4. O pedido vai com uma chave: a rede caiu, o mesmo pedido não monta duas vezes.
- A montagem fica no servidor e no endereço da tela: sair, voltar ou recarregar não perde a prévia. Só se guarda a última
  de cada loja que ainda serve; a pronta vale 24 horas e a não publicada sai depois de 7 dias.
- **Publicar** pede o PIN de aprovação (mig 598), com a frase secreta antes do campo: 5 erros por montagem e 10 por dia somados
  aos do Mister. Tudo numa transação: o turno que ficou igual não é regravado, o que tem presença marcada não sai, e a
  escala ou a regra que mudou no meio recusa (`ESCALA_MUDOU`, `REGRAS_MUDARAM`) sem gravar nada.
- **Turno sem gente** pode ficar como **vaga** na Escala ao publicar (a escolha vem marcada): é nela que o "Oferecer o turno" da
  frente 3 da Contratação chama os intermitentes. A oferta direto da prévia fica para a E3.
- **"Quem precisa saber"**: a lista de cada pessoa, com o antes e o depois, pronta para copiar. O Regem ainda não avisa cada
  uma, e não há tela em que o colaborador veja a própria escala: a EC-9 (o aviso no app) continua em aberto.
- **Diferenças do protótipo:** o "Oferecer aos intermitentes" da prévia virou a escolha das vagas no diálogo de publicar (o
  turno oferecido precisa de um lugar na Escala, e na prévia ele ainda não existe); a faixa "a escala mudou" não diz quem mudou
  nem a que horas; o "veem no app do colaborador" saiu, porque essa tela não existe; "Não montou" e "Não cabe" ficam na mesma
  tela, com o mesmo período e as mesmas pessoas ao voltar.

### 6.2 Como ficou na E3 (21/12/2026)

- **A escala que já existe** no período pergunta o que fazer com ela, em três modos (`modo`, gravado na montagem):
  - **Mudar só o necessário** (`menor_mudanca`, o padrão e o recomendado): só muda o que a lei, uma regra obrigatória ou um
    turno sem gente pede. A preferência que não cabe nisso fica sem cumprir, e a prévia diz qual.
  - **Cumprir também as preferências** (`preferencias`): aceita mexer em mais gente para cumprir a preferência.
  - **Refazer do zero** (`do_zero`): ignora a escala de antes, menos o que já passou e o que tem presença marcada.
- **Os pesos** (EC-7), por dia que muda: na menor mudança, 300 (longe) e 1.000 (nos próximos 7 dias), contra 200 de uma
  preferência e 20.000 de um turno sem gente. Nas preferências, 10, 30 e 500. A mudança dos próximos 7 dias aparece com
  "em cima da hora". A semana que já estava montada mantém o número de dias de cada pessoa, e o dia mantido fica como estava
  (o posto, a função, o horário mudado à mão, a pausa).
- **O que aconteceu** ("a Rosa folgou domingo") é a regra `fato`: ela vale para o passado (o rodízio do domingo e os dias
  seguidos contam a partir dela) e trava o dia no futuro. Ao anotar, a tela diz "Anotado. A escala não mudou." e oferece "Ver o
  que muda" (de amanhã até o fim da escala) ou "Deixar como está".
- **A prévia** abre com a conta da mudança: "A menor mudança que resolve: 2 pessoas mudam, em 11 dias". Com preferência sem
  cumprir, mostra os dois caminhos lado a lado ("Só a menor mudança" e "Cumprir a preferência") e "Ver a troca que cumpre" monta
  outra prévia. Sem nada para mudar: "Nada precisa mudar", e no lugar de "Publicar" há "Deixar como está".
- **"Resolver pelo Regem"**, no "Conferir" e na faixa da mudança à mão, abre o "Montar escala" com o período conferido (o que já
  passou vira amanhã).
- **O turno sem gente**, publicado como vaga, ganha "Oferecer o turno" na própria tela da publicação: é a gaveta da frente 3 da
  Contratação, para quem convoca.
- **Diferenças do protótipo:** "Resolver pelo Regem" abre o formulário já preenchido, em vez de montar sozinho (a pessoa vê quem
  entra e as regras antes); "Desfazer a troca" ficou fora (a troca à mão se desfaz na Escala); a preferência aparece pelo resumo
  da regra, sem os nomes de quem mudaria, porque só outra montagem sabe quem são; "no app do colaborador" saiu, porque essa tela
  não existe.

## 7. Dados (migrations, todas só na nuvem)

- **E1** (mig **604**): `escala_regra_loja` (`id`, `tenant_id`, `unidade_id`, `tipo`, `params`
  jsonb validado por tipo no serviço, `forca`, `vale_de`, `vale_ate`, `frase`, `origem`, `situacao`, `criado_por`,
  `criado_em default clock_timestamp()`, `updated_at`, `deleted_at`). `-- @cloud-only`; classificar `SO_NUVEM` no
  `sync-daemon.mjs` (V21). A montagem e a conferência rodam na nuvem; a loja recebe só as alocações publicadas, pelo
  caminho que já existe.
- **E2** (mig **606**; a 605 é de outra frente): `escala_montagem` (o período, `pessoas`, o `modo` da E3, a `chave` do pedido, `situacao`
  `montando|pronta|nao_cabe|erro|publicada`, `lido_escala` e `lido_regras` — o resumo do que foi lido, para o publicar conferir
  —, `resultado` e `publicacao` jsonb, `pin_erros`, carimbos). Índice único parcial: uma montando por loja. Vale 24 h; a
  publicada fica como histórico.
- Nenhuma mudança em `escala_alocacao`/`escala_regra`. As regras por pessoa (`escala_regra`) continuam do "Gerar
  escala"; o montador as lê como `tipo_escala`/dias de folga quando a loja não disse outra coisa.

## 8. Rotas (cada uma no `mister/mapa/mapa-do-regem.ts` — V81)

| Rota | Quem | Marca no mapa |
|---|---|---|
| `GET /escala/regras-da-loja` | presidente; gerente da loja dele | `le` |
| `POST/PATCH/DELETE /escala/regras-da-loja[/:id]` | idem | `botao` |
| `GET /escala/conferir` (período) | idem | `le` |
| `GET /escala/montar` (o que a montagem vai usar) | idem, com "criar" na escala | `le` |
| `POST /escala/montar` → montagem | idem | `tela` (a conversa do Mister é a E5) |
| `GET /escala/montagens/:id` | idem | `le` |
| `GET /escala/montagens/:id/pin` (qual PIN a tela pede) | idem | `interna` |
| `POST /escala/montagens/:id/publicar` | idem, com o PIN de aprovação | `tela` |
| `GET /escala/conversa` (ligada? quantas restam hoje?) | idem | `interna` |
| `PATCH /escala/conversa` (ligar e desligar) | presidente | `tela` |
| `POST /escala/entender` (frase → regras; não grava regra) | idem, com a conversa ligada | `interna` |
| `POST /escala/regras-da-loja/conjunto` (o "Está certo") | idem, com "criar"; pausar pede "editar" | `botao` |

RBAC no servidor: o gerente só a loja dele (`@UnidadeAtual()` + a régua das outras rotas da escala); supervisão e
execução não veem as regras da loja.

## 9. A conversa com IA (E4)

- Pela chave de IA da empresa (`IaEmpresaService`), recurso novo `escala`; nasce **desligada** em cada loja, com o preço
  ao lado (EC-10), e só o presidente liga (`escala_conversa`, na mig 606).
- **O gasto:** 60 mensagens por dia em cada loja, reservadas no banco antes de chamar a IA (V98, V129). É por mensagem, e não
  em dólar, porque a pessoa entende o limite. Acabou: 409 `LIMITE_DO_DIA`, e o formulário continua.
- **A IA recebe** as pessoas da loja (nome e função), as funções, os turnos, as regras que já valem, a lei, o calendário das
  semanas e a frase — sem documento, salário, sexo ou telefone. Tudo em códigos curtos (P1, F2, T1, R3): um código que não
  existe não vira regra.
- **Ela devolve** um JSON de formato fechado, com todos os campos sempre (V134): a resposta, uma pergunta, o período, quem fica
  de fora, o que deixa de valer e as regras. O Regem confere cada regra com a mesma função do formulário; a que não passa
  aparece em "Não virou regra", com o motivo. A frase só fica ao lado da regra se a pessoa a escreveu, e o afastamento fica sem
  frase (motivo de saúde). Se a resposta disser que já guardou ou publicou, o Regem troca o texto.
- **Corrigir no meio da conversa:** cada cartão tem um código (C1, C2…) que a tela manda de volta com as falas. "Não, é a Lia"
  tira o C1 e traz o cartão certo; o antigo aparece como "não entrou".
- **"Está certo"** guarda as regras marcadas e pausa as que deixam de valer, tudo ou nada, com a versão lida (409
  `REGRA_MUDOU`). A que já vale igual não entra de novo.
- **O modelo:** o Haiku 5.5 lê primeiro; o Sonnet 5.5 relê uma vez, só quando o formato quebrou ou alguma regra não passou. O
  prazo total é de 50 segundos.
- **A conversa não fica no servidor:** ela vive na tela (ir à prévia e voltar não perde; recarregar, sim). A auditoria guarda o
  modelo e as contagens, nunca o texto.
- "Montar" e "publicar" nunca saem da IA (V126): são os botões da tela, e publicar pede o PIN.
- **O preço mostrado:** cerca de R$ 0,01 por mensagem e, com as duas leituras, até uns R$ 0,20 (6 mil de entrada e até 8 mil de
  saída, pela tabela de `ia.regras.ts`, com o dólar a R$ 5,50). [medir com o uso]
- **Na "Nova regra"** (Regras da escala), a mesma leitura: "Escreva como você fala", e o formulário continua embaixo.
- **Diferenças do protótipo:** a conversa ligada fica ao lado do formulário (embaixo no estreito, primeiro a conversa); os
  cartões têm uma marca cada um, para guardar só parte; a regra corrigida continua à vista, como "não entrou".

### 9.1 Como ficou no Mister (E5, 21/12/2026)

- **Nasce desligado:** as três ferramentas só entram na conversa com `MISTER_ESCALA=1` no serviço `regem-api`. A avaliação de
  regressão do Mister (Console da DMS) as enxerga sempre: são os casos c154 a c162, numa loja de teste com sete pessoas.
- **`escala_do_periodo`** só lê e roda junto com as outras consultas: até 45 dias de cada vez; até 7 dias vão os nomes de quem
  trabalha, num período maior vai a conta por função. "Quanta gente falta" soma as vagas em aberto e o que fica abaixo do mínimo do
  dia (no mesmo grupo de funções vale o maior dos dois). Com `conferir`, vem a conferência da lei e das regras (a mesma do
  "Conferir"). Depois do último turno de uma pessoa, o dia é "sem escala", não folga.
- **Quem cobre** (`quem_faltou`): quem é da mesma função (ou cobre pela regra "quem cobre"), não trabalha no dia e cabe na lei e nas
  regras obrigatórias. O aviso da lei vai junto (o sábado que tira a 2ª folga da semana na 5x2, que a lei aceita com convenção ou
  acordo). Também vão quem está de folga mas é de outra função e os intermitentes, com o link "Oferecer o turno" para a tela Escalas.
  O Mister não põe ninguém no turno sozinho: para trocar, ele oferece a ação "trocar turno" que já existe.
- **`regras_da_escala`**: sem pedido, lista as regras que valem, e as da lei sempre. Com pedido, faz a mesma leitura da E4 (o Haiku
  5.5 e, se preciso, uma releitura pelo Sonnet 5.5), pela chave de IA da empresa e com o teto de gasto dela. Não conta as 60
  mensagens da tela e não depende de a conversa estar ligada na tela: quem liga no Mister é a `MISTER_ESCALA`. O "Vou fazer" é
  montado pelo Regem, só com o que a pessoa disse e ainda não vale: no máximo 8 regras e 850 letras. A sugestão da IA volta para ela
  oferecer, sem entrar. A regra só é guardada com o "Autorizar" de quem pediu, em até 15 minutos, conferido com o acesso de agora. Ela
  fica marcada "pelo Mister" (`origem = 'mister'`) e a frase sai só do que a pessoa escreveu. Pela conexão por QR Code não há botão,
  então a regra é recusada com o motivo.
- **`montar_escala`**:
  - `montar`: o período vai de amanhã até 100 dias, com quem fica de fora (pelo nome) e o modo da E3. O Mister espera a prévia por
    até 25 segundos e conta o resultado: as regras cumpridas, o que não foi cumprido, os turnos sem gente e quem muda. O link "Ver a
    prévia" (`/escala/montar?montagem=<id>`) abre a mesma tela. Nada muda na escala.
  - `publicar`: pega a última montagem da pessoa nas últimas 24 horas e monta o "Vou fazer" (o mesmo da página do PIN). A
    confirmação é pela página "Abrir para confirmar", com o PIN de aprovação, em até 30 minutos.
  - Na hora de fazer, confere de novo: quem pediu, o PIN, a chave ligada, o perfil e a loja de agora. A escala que mudou depois da
    montagem recusa sem gravar nada. A resposta traz "Quem precisa saber" (até 8 pessoas; o resto fica em Escalas).
- **Quem usa:** o presidente; o gerente com "Escalas" no perfil, na loja dele (montar e guardar pedem "criar"; publicar pede o PIN
  dele). As três esperam o PIN da sessão quando ela está pendente, como os outros dados de pessoas.
- **Diferenças do protótipo ("No Mister"):**
  - Montar com uma regra nova ("a Bia entra de férias de 08 a 21") leva dois passos: primeiro o "Autorizar" da regra, depois a
    montagem. O montador só usa a regra guardada (EC-3).
  - "Alguém folgou fora da escala" também pede o "Autorizar" antes de anotar, e não "Anotei" direto. As duas opções saem de "monta
    de novo" no modo das preferências.
  - "oferece" (o turno aos intermitentes) e "Ver a vaga sugerida" ficam na tela: o Mister manda o link, não oferece nem sugere a
    vaga CLT pela conversa.
  - Avisar cada pessoa continua com a loja (EC-9).

## 10. Fases

| Fase | O que entrega | Migration | Depende |
|---|---|---|---|
| **E1 · Regras e conferência** | "Regras da escala" (formulário, sem IA), "Conferir" o período, a troca à mão conferindo todas as pessoas | 1 (regras) | — |
| **E2 · O montador** | Montar o período, a prévia, os furos com as saídas, o "não cabe", publicar com o PIN | 1 (montagem) | E1 |
| **E3 · O dia a dia** | O fato vira trava, a menor mudança, "quem precisa saber", furo → oferecer o turno | — | E2, frente 3 da Contratação |
| **E4 · A conversa** | A IA na tela, "Entendi assim", as perguntas | na 606 | E1 |
| **E5 · No Mister** | Ler o período e quem cobre, as regras pelo "Autorizar", montar com a prévia pelo link e publicar com o PIN (§9.1); nasce desligado (`MISTER_ESCALA=1`) | — | E2, E4 |
| Depois | Mandar a escala publicada à Secullum; preferências pelo app do colaborador | — | Secullum ligada |

## 11. Decisões (a recomendada primeiro)

- **EC-1 · Quem monta:** o montador do Regem (HiGHS) | a IA escreve e o Regem confere | pessoa por pessoa.
- **EC-2 · Onde:** Escalas › "Montar escala" e o Mister, um motor | só Mister | só tela.
- **EC-3 · Regras guardadas** por loja, valendo nas próximas montagens e na conferência | cada montagem do zero.
- **EC-4 · Obrigatória × preferência** pelas palavras, a IA pergunta na dúvida | tudo obrigatório.
- **EC-5 · A lei** sempre obrigatória; acordo coletivo só informado pela loja | quebrar com aviso.
- **EC-6 · Não cabe:** turno sem gente com o motivo e as saídas | quebrar a preferência mais fraca.
- **EC-7 · Mudança depois de publicada:** fato + menor mudança, 7 dias protegidos | refazer tudo.
- **EC-8 · Publicar** com o PIN de aprovação, por quem já gera escala (presidente; gerente na loja dele) | sem PIN.
- **EC-9 · Avisar as pessoas:** a lista + o app do colaborador; WhatsApp desligado com o preço | WhatsApp ligado.
- **EC-10 · A conversa com IA** nasce desligada com o preço | ligada para quem tem o Mister.
- **EC-11 · Mudança à mão** continua, conferida na hora para todas as pessoas | só pela conversa/montador.

## 12. Testes previstos

- Montador: o caso de 21/12 (as 7 da loja-piloto, 21/12 a 28/02) reproduz uma escala sem aviso da lei e com as 7
  regras; o caso que não cabe ("três nunca juntas" + domingo das mulheres) devolve o conjunto em conflito; o prazo
  de 20 s com 30 pessoas × 31 dias; a equivalência com `conferirDias` (todo resultado passa).
- Rotas: RBAC (gerente de outra loja 403), o 409 da versão lida, a repetição da publicação pela chave, o PIN
  errado; contra Postgres real (V6, V44), `app-sobe.spec` e o `mapa-do-regem.spec` (V81).
- Tela: roteiro de tela nas 16 larguras com a gaveta e cada diálogo (V45, V145).

## 13. Fontes (busca de 21/12/2026)

- 7shifts — Auto Scheduler: https://7shifts.com/auto-scheduler
- Fourth — Automated restaurant scheduler: https://www.fourth.com/solution/workforce-management-software/automated-restaurant-scheduler
- Connecteam — AI employee scheduling: https://connecteam.com/e-ai-employee-scheduling/
- Capterra — AI employee scheduling for restaurants: https://www.capterra.com/resources/ai-employee-scheduling-software-for-restaurants/
- learnaifast — Como usar IA no restaurante (fornecedores, escala e posts): https://learnaifast.io/pt/blog/como-usar-ia-no-restaurante-fornecedores-escala-e-posts
- highs (npm) — HiGHS em WebAssembly: https://npmjs.com/package/highs
