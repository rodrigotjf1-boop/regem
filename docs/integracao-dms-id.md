# API de integração do Regem — a via do DMS ID (Hub DMS)

> Fonte da verdade do lado do Regem para a credencial nova do Padrão DMS de integração (Hub DMS, F3, parte A;
> migration 329). Vale para os produtos da DMS que chamam a API de integração (`/api/v1/integracao/*`). O token por
> loja (`rgm_it_…`, contratos em `integracao-regemcast.md`, `integracao-farol.md` e no Liame) **continua valendo ao
> lado**, sem mudança. A via **nasce desligada**: só funciona depois que a distribuição liga (`DMS_ID_LIGADO`).

## 1. O que muda

Em vez de um token só, cada chamada leva **duas** coisas:

| O quê | Onde vai | Diz |
| --- | --- | --- |
| Token do DMS ID | `Authorization: Bearer <jwt>` | **qual aplicativo** chama (vale até 1 hora; destino = o recurso do Regem) |
| Segredo da ligação | `DMS-Ligacao: dms_lg_regem_…` | **qual autorização da loja** vale |

Vazar um só não abre nada: o segredo só vale com o token do aplicativo dono dele, e o token sozinho não diz loja
nenhuma. A ligação é o **mesmo acesso** que o `rgm_it_` da loja (o mesmo id, a mesma loja, os mesmos escopos, quem
autorizou): o cursor, a chave de idempotência dos cupons, o aviso registrado e o limite por minuto seguem o mesmo
acesso pelas duas vias, e revogar o acesso (pela loja, pela distribuição ou pela própria integração) corta as duas na
chamada seguinte.

**Permissões:** valem as que a loja autorizou **e** que o token do DMS ID também tem (a menor das duas). Token do
DMS ID sem nenhuma permissão do Regem é recusado, mesmo com o destino certo.

## 2. A troca automática

O aplicativo que já usa o `rgm_it_` de uma loja troca por uma ligação, uma vez por loja:

```http
POST /api/v1/integracao/dms-id/ligacao
Authorization: Bearer <token do DMS ID do aplicativo>
Content-Type: application/json

{ "token_integracao": "rgm_it_…" }
```

```json
{
  "ligacao": "dms_lg_regem_…",
  "prefixo": "dms_lg_regem_Ab3dE",
  "loja_id": "6f1d…",
  "permissoes": ["pedidos.ler", "cupons.ler"],
  "segredo_em": "2026-10-21T01:12:03.114Z"
}
```

- O segredo aparece **só nesta resposta** (`Cache-Control: no-store`); o Regem guarda o resumo (SHA-256).
- **Repetir a troca gira o segredo:** o anterior para de valer na hora. Resposta perdida se resolve trocando de novo
  com o mesmo `rgm_it_`.
- Só troca o aplicativo que a distribuição cadastrou para o cliente do token (o do Liame não troca o token do Farol).
- Ligação revogada sozinha não volta pela troca.
- Limite: 60 trocas por minuto por endereço.
- A ligação que nasce de um token antigo avisa os presidentes da empresa por e-mail (Padrão §3): o alcance é o mesmo,
  e o acesso segue em Integrações › Aplicativos conectados.

## 3. Respostas de recusa

Todas em `application/problem+json` (`type` = `https://api.dmsregem.com/problemas/<nome>`). Todo 401 leva
`WWW-Authenticate: Bearer …` com o endereço dos metadados do recurso.

| Status e `type` | Quando | O que fazer |
| --- | --- | --- |
| 401 `token-invalido` | o token do DMS ID falta, está torto, vencido, é de outro destino, de outro emissor ou com a assinatura errada | pedir outro token ao DMS ID e repetir **uma** vez. É defeito do **aplicativo**: não desconecta a loja |
| 403 `escopo-insuficiente` | falta permissão: o token não tem nenhuma do Regem, ou a rota exige uma que a loja não deu ou o token não tem | o `WWW-Authenticate` traz **todas** as que faltam (`scope="…"`) |
| 401 `ligacao-invalida` | a ligação falta, não existe, foi revogada, é de outro aplicativo, ou o acesso da loja acabou (revogado, vencido, loja apagada) | a autorização **daquela loja** acabou: desconectar a loja (e, se ainda houver um `rgm_it_` válido, trocar de novo). A resposta é a mesma para todo motivo |
| 401 `ligacao-invalida` na troca | o `rgm_it_` informado não vale para este aplicativo | conectar a loja de novo |
| 429 `limite-de-chamadas` | 60 chamadas por minuto por acesso (as duas vias somam; contadas no banco, valem entre as cópias do serviço — mig 333) | esperar o `Retry-After` (segundos) |
| 503 `dms-id-indisponivel` | o Regem não conseguiu buscar as chaves do DMS ID (acabou de subir, ou o DMS ID está fora) e não tem a do token: não dá para dizer se ele vale | esperar o `Retry-After` e repetir com o **mesmo** token. Não é recusa do token nem da loja: não descartar nem desconectar nada |
| 404 `nao-encontrado` | a via está desligada neste ambiente | seguir no `rgm_it_` |

**Quem recusa decide pela via** (Liame, ERR-149): pela ligação, só `ligacao-invalida` é da loja; `token-invalido`
é do aplicativo. Pelo `rgm_it_`, todo 401 continua sendo da loja.

## 4. Metadados do recurso (RFC 9728)

`GET https://api.dmsregem.com/.well-known/oauth-protected-resource/api/v1/integracao` (fora do `/api/v1`):

```json
{
  "resource": "https://api.dmsregem.com/api/v1/integracao",
  "authorization_servers": ["<o emissor do DMS ID>"],
  "scopes_supported": ["pedidos.ler", "…"],
  "bearer_methods_supported": ["header"],
  "resource_name": "Regem (API de integração)"
}
```

## 5. Configuração (distribuição)

Variáveis do serviço da API (`regem-api`), no Dokploy — nada disso é da loja:

| Variável | Valor |
| --- | --- |
| `DMS_ID_LIGADO` | `true` liga a via (sem ela, tudo segue só no `rgm_it_`) |
| `DMS_ID_EMISSOR` | o `iss` dos tokens: o endereço `https` do DMS ID com `/oidc` |
| `DMS_ID_RECURSO` | o identificador do recurso do Regem no DMS ID, **exatamente** `https://api.dmsregem.com/api/v1/integracao` |
| `DMS_ID_APLICATIVOS` | JSON cliente → client_id dos aplicativos cadastrados no DMS ID, como `{"liame":"<client_id>"}` |
| `LIAME_ESCRITA_SO_PELA_LIGACAO` | `true`: o `rgm_it_` do Liame só lê — criar e desativar cupom vão só pela ligação (seção 13) |

Configuração torta não liga a via, e o log da API diz o que corrigir ("via do DMS ID desligada: …"). Tirar um
aplicativo de `DMS_ID_APLICATIVOS` corta as ligações dele na chamada seguinte. Trocar o aplicativo de um cliente
(outro client_id) também: a ligação pertence ao aplicativo que a trocou, e o novo troca de novo os `rgm_it_` das lojas.

No DMS ID, o recurso do Regem tem as permissões do catálogo (`escopos.ts`), e cada aplicativo recebe só as que usa.

## 6. Conformidade

O kit de testes do Padrão (`backend/test/dms/kit-conformidade.mts`, cópia igual à do hub) roda contra a API no
`dms-id.http.spec.ts`, no modo do DMS ID: token sem assinatura, adulterado, vencido, de outro destino e sem
permissão; ligação ausente, inexistente, revogada, de outro aplicativo e sem a permissão; o desafio em todo 401; o
formato dos erros; o limite. Ele roda no Node 22.6 ou mais; o CI (no Node 24.24.0, o mesmo das imagens) o roda no passo
dos testes, e lá pular é falha (`KIT_DMS_OBRIGATORIO`).

Desde o pacote 0.7.1 (F4, parte A), o kit também roda no modo do **manifesto**, pela porta (sem credencial) e pelo
arquivo do repositório. No modo do DMS ID, o `dms-id.http.spec.ts` pula só as conferências opcionais: as três da parte F
da F4 (a classe, a ligação suspensa e a parada) e as sete da conta, do cursor e da escrita, que pedem configuração
própria (kit da parte J), além da dos metadados da MCP. As três da parte F rodam (e passam) no
`integracao-parceiro.http.spec.ts`, com o hub de mentira e as credenciais de parceiro (seção 10).

**O manifesto da porta (Padrão §13):** `GET /.well-known/dms-manifesto`, sem credencial e fora do prefixo `/api/v1`, só
na nuvem. É a documentação pública da porta de integração: OpenAPI 3.1 com os campos `x-dms`, montado do próprio código
(`manifesto-integracao.ts`): os escopos (a frase da tela do clique; sem ela, o rótulo do console), a classe de cada um
(`dms` em todos; `parceiro` nos oito do teto da classe, `ESCOPOS_DO_PARCEIRO` em `escopos.ts`, o catálogo aprovado na
F4: os pedidos, o catálogo, as fichas, a produção, os cupons, a anonimização e, sensíveis, o telefone no pedido e o
custo; criar cupom, a lista de clientes, a 99Food e os usos de cupom ficam só `dms`; o Regem só aceita aplicativo de
parceiro com a chave `PARCEIROS_LIGADOS`, seção 10), o limite (60 por minuto por ligação, para todos; 300 por minuto por
empresa, que só o aplicativo de parceiro tem), as 19 rotas de `/integracao` com exemplos fictícios, os
7 avisos (o corpo sai de `corpoDoAviso`) e a credencial do DMS ID. Cada rota traz também os parâmetros de consulta
(`in: query`) com a obrigatoriedade, o formato e os limites do controller (INT-R1-90, 09/12/2026): `de` e `ate`
obrigatórios nos pedidos por bairro (dia AAAA-MM-DD, janela de até 92 dias); `cursor` e `limite` (1 a 500, padrão 200)
nas listas com cursor; `confirmados_desde` nas vendas e `desde` nos usos de cupom (só na primeira página); `versao` no
catálogo, nas fichas e na produção. O pacote comum ainda não gera parâmetro de consulta: o `manifesto-integracao.ts` os
põe depois de montar. Fora dele, de propósito: a troca pela ligação e o OAuth (o ciclo da credencial), as rotas do totem
e os avisos assinados ao GoGeM. O arquivo `docs/dms-manifesto.json` é o que o código monta; o teste
`manifesto-integracao.spec.ts` confere, lê as rotas, as permissões e os parâmetros de consulta dos decoradores do
controller (nenhum a mais nem a menos) e, com `ATUALIZAR_MANIFESTO=1`, regrava o arquivo.

## 7. Registro no hub e parada (F3, parte A2)

Vale para as duas vias (o `rgm_it_` e a ligação). Nasce desligado (`HUB_LIGADO`); a chave própria vale sem o hub.

- **Registro central:** cada chamada de `/api/v1/integracao/*` vai ao hub da DMS, em lote: quem chamou (o cliente,
  como `liame`), a credencial (`token_integracao` ou `dms_id`) e o prefixo visível dela, a loja e o nome comercial, a
  rota (`GET /integracao/pedidos`, nunca a consulta), o resultado, o problema da recusa, o status e a duração. Nunca o
  conteúdo nem o segredo. O código do registro é o `request_id` da resposta, quando tem a forma de código do hub.
- **Erros:** o 5xx da API de integração vai também à lista de erros do hub, sem as credenciais do Regem e sem dado
  pessoal.
- **Parada:** 503 `integracao-parada`, com `Retry-After: 60`. Vem da chave própria `ACEITAR_INTEGRACOES` (antes de
  qualquer conferência, sem banco e sem hub) ou da lista de parada do hub, depois de reconhecer quem chama:

  | Nível na lista do hub | Alvo |
  | --- | --- |
  | `geral` | tudo |
  | `aplicativo` | o cliente da integração: `liame`, `farol`, `regemcast`, `gogem` |
  | `ligacao` | o prefixo visível da credencial: `rgm_it_xxxxx` ou `dms_lg_regem_xxxxx` |
  | `ferramenta` | a rota, como `GET /integracao/loja` ou `POST /integracao/dms-id/ligacao` |

  **Para quem integra:** 503 `integracao-parada` não é desconexão nem recusa da loja. Esperar o `Retry-After` e
  tentar de novo, sem descartar a credencial.
- **Hub fora do ar:** nada muda para quem chama. A fila espera na memória do processo (até 5.000 chamadas), e vale a
  última lista de parada lida.
- **Fora daqui:** as seis rotas do totem (GoGeM), que também aceitam o `rgm_it_`, não passam pela parada nem pelo
  registro: elas lançam a venda do totem na loja, e parar a integração não pode parar o totem de vender.

| Variável | Valor |
| --- | --- |
| `HUB_LIGADO` | `true` liga o registro, os erros, a batida e a lista de parada |
| `HUB_URL` | o endereço `https` do hub |
| `HUB_RECURSO` | o identificador do recurso do hub no DMS ID (o destino do token) |
| `HUB_APLICATIVO` e `HUB_SEGREDO` | o aplicativo do Regem no DMS ID (client_id e segredo), com a função de produto no hub |
| `ACEITAR_INTEGRACOES` | ausente ou `true` aceita; qualquer outro valor para toda chamada de integração |

O emissor é o mesmo `DMS_ID_EMISSOR` da via. Configuração torta não liga o hub e não derruba a API: o log diz o que
corrigir ("hub desligado: …").

## 8. Os avisos no hub e a parada (F3, parte D)

Decisão F3-3: o hub vê e para, mas não entrega. Os avisos (os webhooks registrados em `PUT /integracao/webhook`)
continuam saindo do job do Regem; o que muda vale com o hub ligado (`HUB_LIGADO`), menos a chave própria, que vale
sempre.

- **Registro:** cada envio vai ao hub, por rota própria (`POST /api/v1/avisos`, pacote comum 0.4.0): o `webhook-id`
  daquele envio (o mesmo que o destino recebe; um por tentativa), o cliente que recebe, o prefixo visível do acesso (o
  da ligação do DMS ID, quando ativa; senão o do `rgm_it_`), a loja e o nome comercial, o tipo (`pedido.alterado`,
  `cupom.usado`, `catalogo.alterado`…), o resultado (`entregue`; `recusado` = o destino respondeu 4xx, menos 408 e 429;
  `falhou` = sem resposta, 5xx, 408, 429 ou redirecionamento; `pausado` = o Regem parou de mandar para aquele destino),
  o status, a duração, a tentativa e só a origem do destino. Nunca o conteúdo, o caminho do destino nem o segredo. O
  hub de antes responde 404 à rota, e o pacote para de mandar avisos por 30 minutos, sem mexer no registro das chamadas.
- **Parada:** conferida antes de cada envio, pela última lista lida.

  | Nível na lista do hub | O que acontece com o aviso |
  | --- | --- |
  | `geral` ou `aplicativo` (o cliente: `liame`, `farol`…) | nem entra na reserva: nada sai e nada se grava por loja |
  | `ligacao` (o prefixo do `rgm_it_` ou o da ligação do DMS ID) | a reserva daquela loja é solta e ela volta em 30 s |
  | `ferramenta` = `aviso <tipo>` (`aviso pedido.alterado`) | idem, só para aquele tipo |

  Parado, o aviso não sai, não conta como falha e não anda a posição (`avisado_ate`): sai quando a parada acaba, como
  um aviso atrasado. Para quem recebe, nada muda além do atraso: o aviso é só gatilho, e a leitura com cursor segue.
- **Chave própria:** `ACEITAR_INTEGRACOES` desligada segura também os avisos (decisão D-2, confirmada pelo dono em
  21/10/2026), com ou sem o hub, do mesmo jeito: nada sai e a posição de cada loja fica onde está.
- **O estorno do GoGeM (decisão D-1, 21/10/2026):** o pedido de estorno ao GoGeM (fila `aviso_integracao`,
  `gogem-aviso.service.ts`) aparece no registro do hub, e **nenhuma parada o segura**: nem a lista do hub nem a chave
  própria atrasam a devolução do dinheiro do cliente. Cada tentativa da nuvem ao GoGeM vai ao registro, pelos dois
  caminhos (o assinado, no endereço que o GoGeM registrou, e o do token de antes): o tipo `pedido.cancelado`, o código
  `aviso_<id do aviso>:<tentativa>` (o `webhook-id` é o mesmo em todas as tentativas, e no hub cada tentativa é uma
  linha), o prefixo do token de integração do GoGeM só no caminho assinado (o token do equipamento não tem prefixo
  público), a loja, só a origem do destino, o status e a duração. O sucesso é o do estorno, não o do HTTP (V30): um 200
  com o estorno que não saiu volta para a fila e no hub vale `falhou`, com o 200. O servidor da loja só repassa à
  nuvem e não registra nada; quem registra é a nuvem, no envio dela. No console do hub, a lista de ferramentas da
  parada pode oferecer `aviso pedido.cancelado`: parar por ali não segura o estorno.

## 9. A autorização por clique (F3, parte C; migration 336)

Padrão DMS §3, com as decisões do dono de 21/10/2026 (C-1 a C-5, todas na opção recomendada; protótipo aprovado no
hub, `prototipos/autorizacao-no-regem.html`). O contrato é o da B1 do RegemCast (`docs/mcp.md` de lá): os mesmos
campos, as mesmas frases de recusa para quem programa e o mesmo `iss` na volta, para o Liame usar o mesmo código nos
dois produtos. **Nasce desligada**: `AUTORIZACAO_POR_CLIQUE=true` liga, junto com `AUTORIZACAO_DMS_RAZAO_SOCIAL` e
`AUTORIZACAO_DMS_CNPJ` (a empresa dona dos aplicativos, que a tela mostra) e com a via do DMS ID ligada; configuração
torta deixa a autorização indisponível, com o motivo no log, sem derrubar a API. Só o Liame usa o clique (F3-1): o
Farol segue na página de 01/10, e a página e a troca de 01/10 continuam valendo para quem não usa o clique.

**O caminho:**

1. O servidor do Liame empurra o pedido (RFC 9126): `POST /api/v1/integracao/autorizacao/pedido`, com
   `Authorization: Bearer <token do DMS ID>`, em formulário ou JSON: `response_type=code`, `client_id` (opcional; o
   do token), `redirect_uri` (um dos cadastrados, `INTEGRACAO_LIAME_REDIRECT_URIS`), `scope` (separado por espaço;
   pode pedir menos), `state` (16 a 200 visíveis), `code_challenge` (S256, 43) e a conta que pede: `conta_nome`,
   `conta_cnpj` (opcional; as 14 posições do CNPJ, com ou sem a pontuação — números, ou letras e números no CNPJ
   alfanumérico, desde 16/12/2026), `conta_email`, `conta_marca` (opcional). Resposta **201** `{ request_uri, expires_in: 600 }`
   (`urn:ietf:params:oauth:request_uri:rgm_…`; uso único; só o resumo fica gravado).
2. A pessoa abre `https://app.dmsregem.com/integracoes/autorizar?client_id=…&request_uri=…`. A página lê
   `GET /api/v1/integracoes/autorizacao` (sessão do Regem) e recebe uma situação: `indisponivel`, `invalido` (vencido,
   usado, de outro aplicativo ou torto), `pausado` (o Liame na lista de parada do hub, ou a chave própria desligada),
   `nao_presidente`, `travada` (com os minutos) ou `escolha`, com a **tela montada no servidor** (os textos aprovados:
   quem pede, a conta que pede, as lojas, as necessárias, as opcionais nascendo desligadas — o custo também, C-1 —, o
   telefone num bloco próprio, o que o Liame não pode, a nota e o rodapé; com mais de uma loja, nenhuma vem marcada,
   C-2; a loja já conectada soma, e com todas conectadas e permissão nova a tela "pede mais").
3. O presidente autoriza: `POST /api/v1/integracoes/autorizacao` com `{ clientId, requestUri, senha, lojas,
   opcionais, confirmoOutraEmpresa }`. A **senha do Regem** de quem clicou (nunca o PIN), conferida ANTES da validade
   do pedido: errada → 422 com quantas faltam; 5 erradas em 15 minutos travam a autorização por 15 minutos (423; a
   entrada no Regem não muda). É a trava comum da confirmação com senha (`common/trava-da-senha.ts`, mig 578), contada
   na pessoa e reservada antes de conferir: as erradas da troca da própria senha e da senha do gestor que ela pede contam
   junto, e travada a senha nem é conferida. A conta de outra empresa — pela **raiz do CNPJ**, os 8 primeiros números (C-3); sem
   CNPJ conta como outra — exige a confirmação (400 sem ela). Opcional não pedida e custo sem "Ver valores em R$": 400.
   Pedido vencido ou usado: 410. Grava a prova (o texto mostrado, versão 1, com a decisão), gasta o pedido e devolve
   `{ redirect }`: o endereço cadastrado com `code`, `state` e `iss` (a origem da API do Regem). Recusar
   (`POST …/recusar`, qualquer nível) gasta o pedido e volta com `error=access_denied`, `state` e `iss`.
4. O servidor do Liame troca o código: `POST /api/v1/integracao/autorizacao/token` **com o token do DMS ID** (sem ele,
   é a troca de 01/10), `grant_type=authorization_code`, `code`, `code_verifier`, `redirect_uri`. O código é gasto
   antes de qualquer conferência (o PKCE errado ou o endereço diferente também gastam), e o código usado de novo
   desliga o que ele criou. Resposta `{ lojas: [{ loja_id, loja_nome, empresa_nome, fuso, moeda, escopos,
   cardapio_url, ligacao, prefixo, permissoes, segredo_em }] }`: **uma ligação por loja** (F3-4), o segredo só aqui.
   Por dentro, cada loja ganha uma linha de token com o segredo descartado (a 329 pede o mesmo id) e a ligação no mesmo
   id; o acesso ativo da loja com o Liame (o do console, o da página de 01/10, a ligação da troca automática ou um
   clique anterior) é trocado na mesma transação, e o que ele liberava continua (soma). Duas trocas da mesma loja ao
   mesmo tempo: o índice único decide, e a segunda recebe 400 ("terminou agora mesmo").

**Depois:** os presidentes da empresa recebem e-mail depois da troca ("foi autorizado" para loja nova; "passou a
receber" para a permissão a mais; renovar com o mesmo não manda nada). Em Aplicativos conectados, o acesso do clique
aparece com `via: 'clique'`, a autorização (quem, quando, a versão, o texto guardado, a conta que pede) e o histórico,
da auditoria. A limpeza dos códigos vencidos da página de 01/10 não apaga a prova do clique.

**As telas:** `/integracoes/autorizar` com `request_uri` abre a tela do clique; sem ele, a página de 01/10. A página não
monta texto: desenha a `tela` que o servidor manda (os mesmos textos que ficam guardados como prova) e cada situação;
depois de autorizar ou recusar, mostra "voltando ao Liame" e segue para o `redirect` (com o link para continuar se o
navegador não for sozinho). Aberta dentro do Instagram ou do Facebook, avisa para abrir no navegador — a volta ao Liame
pode cair no navegador de dentro do aplicativo. Antes do login, o aviso é genérico ("Entre para autorizar o
aplicativo"): o `client_id` do link não diz o nome, e a página não pergunta à API sem sessão. Em Aplicativos
conectados, **Detalhes** abre a gaveta do acesso, com "Ver o texto que você autorizou" para o acesso do clique.

**A migration 336 (só nuvem, sem `drop`):** `integracao_pedido`; a prova na `integracao_autorizacao` (pedido, conta que
pede, outra empresa, opcionais desligadas, texto e versão); `integracao_token_loja.autorizacao_id` com o índice único
de um acesso ativo do clique por loja e aplicativo; e `integracao_autorizacao_trava` (as senhas erradas, fora do
`colaborador`, que sincroniza com a loja; sem uso desde 16/12/2026 — a senha passou à trava comum, `senha_tentativa`
da mig 578).

## 10. O aplicativo de parceiro (F4, parte F; PRs R1a e R1b — nasce desligado)

Um **parceiro** é o aplicativo de outra empresa que a DMS aprovou no portal de parceiros (F4, partes B e C). A R1a (#732)
abre a **porta** para ele; a R1b, a **autorização por clique** que cria a ligação dele (seção 11); os avisos de parceiro
são a R2. Só nuvem.

**Quando ele entra:** só com `PARCEIROS_LIGADOS=true`, o hub ligado (`HUB_LIGADO`) e a via do DMS ID ligada. O cliente do
hub passa a ler também a lista de aplicativos aprovados (`GET /api/v1/aplicativos` do hub, com um token à parte, de
permissão `aplicativos.ler`): ao iniciar e quando a batida mostra versão nova. Nenhum parceiro vale antes de a lista de
parada ser lida uma vez pelo processo (senão um parceiro parado entraria enquanto o hub está instável). O client_id que
está em `DMS_ID_APLICATIVOS` é sempre da DMS, mesmo se aparecer na lista do hub. Da lista ficam de fora (com o motivo
no log): o client_id repetido, o nome de produto da DMS e o aplicativo sem nenhuma permissão necessária dentro do teto
e da etapa. Desligado, fora da lista ou com a ligação de outro cliente, a resposta é a mesma 401 `ligacao-invalida` de
sempre.

**Quem ele é no Regem:** o `cliente` das tabelas é `parceiro_` + 24 dígitos hex do SHA-256 do client_id (não leva o
client_id, que é da distribuição). No hub, ele é registrado e parado pelo **client_id** (a parada de nível
`aplicativo` e a suspensão automática da F4-7). O acesso dele só vale pela ligação: o `rgm_it_` de um acesso de
parceiro é recusado (401), também nas rotas do totem.

**O que ele pode:** as permissões da ligação E do token do DMS ID E as do teto da classe (`ESCOPOS_DO_PARCEIRO`) que o
hub aprovou; as sensíveis (o telefone no pedido e o custo) só na etapa de produção com dado pessoal aprovado — na de
teste, nunca. A lista do hub nunca passa do teto do código. **O "cliente esquecido" (`clientes.anonimizacao.ler`) só vale
junto com o telefone** (decisão do dono, 25/10/2026, a recomendada): sem o telefone o parceiro nunca recebe o id do
cliente, e o pedido de esquecer seria só ruído e um sinal das outras lojas da empresa (o cliente é da empresa inteira).
Vale sobre o que já vale — no teto (a etapa de teste nunca tem o telefone), na porta (a loja pode não ter ligado o
telefone, que é opcional) e na fila dos avisos (`semEsquecidoSemTelefone`). Os produtos da DMS não mudam.

**O que muda na resposta:** em `GET /integracao/pedidos`, o parceiro recebe só as vendas **confirmadas depois que a
autorização dele começou** (decisão do dono, 24/10/2026; a autorização contínua — `ler_desde`, seção 11 — ou, sem ela,
a criação do acesso) e **`origem: null`**: a origem do anúncio foi capturada com o aviso do
cardápio que nomeia o Liame (F4-13). Em `GET /integracao/clientes/anonimizados`, a mesma janela: só os pedidos de
esquecer feitos depois (dos de antes, ele nunca leu o cliente). `GET /integracao/producao` é a fila viva da cozinha (até
24 horas), não histórico: fica como é. A captura da origem passa a depender só do token do Liame (hoje já era assim, na
prática). Os avisos do parceiro estão na seção 12.

**Limite e suspensão:** além dos 60 por minuto por ligação, o parceiro tem 300 por minuto **por empresa** (todas as lojas
dele nela), contados na mesma ida ao banco (chave `emp:<cliente>:<empresa>` na `integracao_limite`). Só conta a chamada
que passou no limite da própria ligação, de parceiro aprovado e de ligação não suspensa: uma loja em laço não esgota a
cota das outras. A ligação de parceiro sem uso há 90 dias (a régua `situacaoChave` do pacote) responde 403
`ligacao-suspensa` — depois das recusas 401, para quem não tem a ligação não saber que ela existe; volta com um clique novo
da loja. O relógio dos 90 dias corre também enquanto o Regem recusa o parceiro (parado pelo hub, ou com a chave
desligada): 90 dias sem uso suspendem do mesmo jeito.

**Testes:** `parceiros.regras.spec.ts` (as regras puras) e `integracao-parceiro.http.spec.ts` (Postgres e HTTP, com o DMS
ID e o hub de mentira; as ligações de parceiro preparadas no banco), que roda também o kit no modo do DMS ID com as
credenciais de parceiro: a classe, a ligação suspensa e a parada passam.

**Para ligar (distribuição):** no hub, o papel do Regem com `aplicativos.ler` (feito em 24/10/2026); a migration 340 na
nuvem (seção 11); no Dokploy, serviço `regem-api`, `PARCEIROS_LIGADOS=true` e um novo Deploy. A autorização por clique também
precisa estar ligada (`AUTORIZACAO_POR_CLIQUE`, seção 9).

## 11. A autorização por clique do parceiro (F4, parte F, PR R1b; migration 340)

O mesmo clique da seção 9 (pedido empurrado com o token do DMS ID, a tela, a senha do presidente, o código, a troca por
uma ligação por loja), com o que é do parceiro:

- **Quem usa:** o client_id de `DMS_ID_APLICATIVOS` é da DMS e nunca vira parceiro (o Farol, o GoGeM e o RegemCast, que
  não usam o clique, ficam de fora mesmo se o hub os listar). O parceiro aprovado (seção 10) usa, com os endereços de
  volta da lista do hub que forem https, com nome (nunca `localhost`). Os textos do parceiro (o nome, o "para que serve",
  a razão social, os motivos) não podem ter caractere de controle ou de formatação (a inversão de sentido esconderia o
  texto do Regem), e o nome é comparado na forma de compatibilidade (letra matemática ou de largura cheia não imita um
  produto da DMS). Autorizar com todas as permissões desligadas responde 400 (vale para todos: antes, um 500).
- **A tela:** selo "Verificado pela DMS"; a empresa e o CNPJ (também o alfanumérico) são os conferidos pela DMS, no lugar
  dos da DMS; o "para que serve" vai entre aspas, nas palavras do parceiro; as necessárias e as opcionais pela marca dele
  (as opcionais nascem desligadas, F4-14), cortadas pelo teto e pela etapa; frases próprias (`FRASES_DO_PARCEIRO`: os
  pedidos sem a origem do anúncio; o catálogo, as fichas e a fila da cozinha com os textos do Farol) — o catálogo do
  clique e o manifesto não mudam; a **confirmação de outra empresa SEMPRE** ("os dados vão para a <razão social>,
  conferida pela DMS; a conta foi informada pelo próprio aplicativo"), exigida e gravada pela tela; e, no "não pode", a
  janela de leitura com a data de verdade ("desta autorização", ou "de antes de <data>" no modo "mais"). O texto tem a
  versão própria (`VERSAO_DO_TEXTO_PARCEIRO`) e a prova diz `classe: 'parceiro'`.
- **O texto que o presidente leu:** a tela do parceiro traz um resumo (SHA-256 do que ele lê), que a página devolve ao
  autorizar. Se a lista do hub mudou entre abrir e clicar (o nome, a empresa, as permissões), o servidor responde 409 e a
  página abre de novo, com o texto novo. A tela do Liame não muda (provado byte a byte, com a ordem das chaves).
- **As 3 lojas da etapa de teste (F4-12):** a conta que vale é a da **troca**, dentro da transação e sob a trava de
  transação do aplicativo (`pg_advisory_xact_lock`): as lojas com acesso vivo do parceiro em todas as empresas, fora as
  desta troca, mais todas as desta troca. Passou: 400 com a frase do limite, o código fica gasto e a empresa fica com o
  registro `integracao.troca_recusada`. Antes, só para a frase certa: a tela conta as lojas de OUTRAS empresas (vivas e
  autorizações pendentes) e as que ele já lê AQUI, e mostra as vagas para loja nova (a ligada pode ser marcada de novo:
  é trocada, não soma); sem vaga e sem loja ligada aqui — ou já acima do teto —, a situação `limite`; ao autorizar, as
  de outras empresas mais as ligadas e as marcadas daqui não podem passar do teto. A ligação suspensa (90 dias sem uso)
  não segura vaga.
- **A janela que atravessa a re-autorização (migration 340):** a troca grava `integracao_token_loja.ler_desde` na mesma
  transação — o do acesso que ela substitui, se ele estava vivo (o modo "mais" não reinicia a janela), ou agora. O acesso
  suspenso não passa a janela nem as permissões de antes: a loja recomeça (a tela a trata como nova e o e-mail é o de
  autorização nova). A porta só lê a coluna para o parceiro; os produtos da DMS não dependem dela.
- **Aplicativos conectados:** o nome e a empresa do parceiro saem do texto guardado do clique (a prova), nunca da lista do
  hub; o selo "Parceiro verificado pela DMS"; as frases do que ele recebe vêm do servidor; a situação "suspenso" para a
  ligação parada há 90 dias; "Revogar todos" aceita o parceiro (só nesta empresa, como sempre).
- **Os e-mails:** o nome e a empresa vêm da prova; o texto diz para onde os dados vão ("conferida pela DMS"), com as
  frases e o "não pode" do parceiro. Os do Liame não mudam.
- **A parada:** pelo client_id do parceiro (o pedido recebe 503 e a tela diz "pausado").

**A migration 340 (só nuvem, sem `drop`):** a coluna `integracao_token_loja.ler_desde` e o índice dos acessos ativos por
cliente (a conta das lojas), com a conferência no mesmo Run (duas linhas `ok`). Tem de estar na nuvem antes do merge.

**Testes:** `autorizacao-clique-parceiro.http.spec.ts` (o clique de ponta a ponta, as vagas, a corrida das 3 lojas na
troca com o cruzamento forçado — V72 —, a janela no modo "mais" e na suspensão, Aplicativos conectados, a parada, o
Liame que segue Liame), `parceiros.regras.spec.ts` (a tela e as regras do parceiro) e, na porta, o
`integracao-parceiro.http.spec.ts` (a janela pelo `ler_desde`).

## 12. Os avisos (webhooks) do aplicativo de parceiro (F4, parte F, PR R2 — sem migration; depende da 340)

O mesmo aviso dos produtos da DMS (Standard Webhooks, só gatilho "leia de novo", um por loja por minuto, assinado com o
segredo que o aplicativo registra), com o que é do parceiro. Nasce com a mesma chave da porta: só com
`PARCEIROS_LIGADOS`, o hub ligado, a parada lida e o aplicativo na lista de aprovados.

- **Registrar (`PUT /integracao/webhook`, pela ligação):** as bases são as `bases_dos_avisos` que a DMS aprovou para o
  aplicativo, na lista do hub de AGORA, cada uma passando na regra do pacote (`problemaDaBaseDeAviso`, sempre como
  produção) e fora dos domínios da DMS e dos serviços do próprio Regem (lidos do ambiente: a API, o app, o cardápio, o
  hub, o DMS ID, o Supabase…). O endereço é uma base + UM trecho (`[A-Za-z0-9_-]{1,64}`, `destinoAvisoPermitido`), com até
  500 caracteres já normalizado. E o nome tem de resolver só para IP público (o envio seguro, abaixo): o endereço que
  aponta para a rede interna é recusado já no registro (422 `endereco-nao-permitido`, com o motivo). A auditoria guarda só
  a origem do endereço (o trecho é o id interno da conexão no sistema do parceiro). Desligado ou fora da lista, a porta
  responde 401 `ligacao-invalida` antes de chegar aqui; aprovado sem base válida, 422.
- **A fila (um job PRÓPRIO, a cada 15 s):** o destino de um parceiro fora do ar nunca atrasa os avisos do Liame, do Farol e
  do GoGeM (outro relógio, outra trava), e a fila dos produtos da DMS nunca pega linha de parceiro. Na reserva, o acesso
  vale pela mesma régua da porta: o token e a ligação vivos (não revogados, da mesma empresa), a ligação do aplicativo
  aprovado usada nos últimos 90 dias, a loja e a empresa vivas. **A lista do hub é a fonte das permissões do aviso:** as do
  acesso E as que o hub aprovou dentro do teto da classe e da etapa — tirar uma permissão é na lista. O aplicativo parado
  pelo client_id (geral ou de aplicativo) fica de fora; a parada de ligação e a de tipo de aviso, como nos produtos da DMS.
- **A janela (M4) vale para o aviso:** a venda confirmada antes da autorização e o cliente esquecido antes dela não viram
  aviso (as mesmas expressões da leitura). E o cliente esquecido só vira aviso para o parceiro que tem o telefone (seção
  10), a mesma regra da leitura. Quando só há novidade de antes da janela, a posição anda sem mandar nada — e a
  busca seguinte não varre de novo; havendo as duas, o aviso diz a de dentro e a posição anda até a mais recente.
- **No envio, de novo:** o aplicativo ainda aprovado (caiu entre a reserva e o envio → volta em 30 s) e o endereço dentro
  de uma base da lista de hoje (saiu → pausa com o motivo, sem contar falha do destino; registrar de novo religa). E o
  **envio seguro** (`common/envio-seguro.ts`, cópia fiel do simulador do hub — vai para o pacote comum na 0.10): resolve o
  nome com prazo, recusa se QUALQUER IP for interno (as faixas do pacote e os túneis do IPv6), conecta só no IP conferido
  (o DNS que muda depois não leva a outro lugar), confere o certificado pelo nome, não segue redirecionamento, 5 s no
  total, lê no máximo 16 KB. **Disjuntor por servidor de destino:** uma fila por servidor (um envio por vez dentro dela)
  e até 8 filas ao mesmo tempo — um parceiro lento só segura a fila dele; o servidor que parece caído (sem resposta, 5xx
  ou 429) solta o resto da fila dele por 30 s, sem contar falha; o 404 de uma conexão apagada não derruba as outras do
  mesmo servidor. Com a via do DMS ID desligada (a chave de emergência da porta), a fila do parceiro também para.
- **O hub** registra cada envio pelo **client_id** do parceiro (como a porta), com só a origem do destino.
- **A troca do clique:** o aviso registrado do acesso VIVO trocado (o modo "mais") passa para o acesso novo — o mesmo
  endereço e segredo, a posição, as falhas e a pausa —, dentro da transação da troca, num ponto de salvamento (se a cópia
  falhar, só ela volta atrás: a troca segue), com a auditoria `integracao.webhook_mantido` só com a origem. O acesso
  suspenso (que recomeça a janela) não leva: o parceiro registra o aviso de novo.
- **A limpeza (a cada 10 min):** a linha de parceiro com a ligação revogada sai (com o segredo); a com a ligação parada há
  90 dias é pausada com o motivo. A do token revogado ou vencido sai pela limpeza de sempre.

**De carona (ERR-302):** a fila dos produtos da DMS também passou a conferir a loja e a empresa vivas — com a loja do
acesso apagada, o aviso continuava saindo, e com a venda da outra loja da empresa (que sobrava como "única").

**Testes:** `integracao-parceiro.http.spec.ts` (o registro, a fila — a janela, as permissões pela lista, quem não vale, a
limpeza —, a base que sai da lista, o hub pelo client_id, o disjuntor e o escopo do job, com um receptor TLS de verdade e
o certificado gerado na memória), `autorizacao-clique-parceiro.http.spec.ts` (o aviso na troca), `envio-seguro.spec.ts`
(portado do hub), `webhook-integracao.spec.ts` (as bases e o endereço do parceiro) e `integracao-webhook.http.spec.ts` (a
loja apagada; e o Liame sem mudança).

**Para ligar (distribuição):** o mesmo da seção 10 — a migration 340 na nuvem antes do merge e `PARCEIROS_LIGADOS`. Sem a
340 na nuvem, o job do parceiro para sozinho por 10 min de cada vez, com o aviso no log, e os dos produtos da DMS seguem.

## 13. A escrita sai do token antigo (F5, parte E — sem migration, nasce desligada)

A escrita que um produto da DMS faz na loja passa a ir **só pela ligação** (decisão F5-8): ali a pessoa da loja
autorizou com um clique, e a recusa por falta de aprovação não se contorna pelo token antigo.

- **Com `LIAME_ESCRITA_SO_PELA_LIGACAO=true`**, o `rgm_it_` do Liame continua lendo tudo o que lia, mas perde
  `cupons.criar` (criar e desativar cupom): 403 `escopo-insuficiente` com a frase "Este token só lê: cupons.criar vai só
  pela ligação da loja…" e o desafio `insufficient_scope`. As permissões que o token mostra (`GET /integracao/loja`) já vêm
  sem a escrita. A ligação da mesma loja não muda.
- **O GoGeM** segue gravando pelo `rgm_it_` (a venda e a pausa do totem) até a F6 (decisão F3-1); os outros aplicativos
  não gravam no Regem.
- **Onde:** `escrita-pela-ligacao.ts` (a lista do que sai de cada aplicativo e a chave), aplicado no
  `IntegracaoTokenGuard`, antes da conferência das permissões da rota. Testes: `escrita-pela-ligacao.spec.ts` e
  `dms-id.http.spec.ts` (o mesmo acesso pelo token e pela ligação, com a chave desligada e ligada).

**Para ligar (distribuição):** quando o Liame já grava pela ligação (`REGEM_PELA_LIGACAO=true` no `liame-api` e no
`liame-worker`), cada loja que cria cupom pelo Liame tem a ligação com a permissão de criar cupom, e um cupom de teste
criado pelo Liame JÁ SAIU pela ligação (no `audit_log`, `integracao.cupom_criado` com o prefixo `dms_lg_regem_`; até
11/11/2026, o único cupom por integração saiu pelo `rgm_it_`): no Dokploy, serviço `regem-api`,
`LIAME_ESCRITA_SO_PELA_LIGACAO=true` e um novo Deploy. Loja sem a ligação continua lendo pelo token, mas o
cupom pelo Liame só volta a sair depois do clique de autorização com "Criar cupom" marcado.

## 14. O anúncio da retirada da credencial antiga (F6, plano "Fim das portas antigas", P-3 — sem migration, nasce desligado)

Desde o GoGeM, os clientes da porta usam a ligação do clique. As credenciais antigas (o token colado `rgm_it_` e, na
nuvem, o caminho antigo do totem: `X-Sync-Token` com `X-Integrador: gogem`) saem com o aviso de 90 dias do Padrão DMS §12.
No dia do anúncio, **toda resposta** a elas passa a levar:

| Cabeçalho | Valor | Norma |
|---|---|---|
| `Deprecation` | `@<segundos>` do dia do anúncio (00:00 UTC) | RFC 9745 |
| `Sunset` | o último dia (data HTTP, 00:00 UTC) | RFC 8594 |
| `Link` | `<endereço>; rel="deprecation"` (só se configurado) | RFC 9745 §3 |

- Vale também na recusa (401, 403, 429): quem chama com a credencial antiga vê o aviso até quando ela já não abre a rota.
- **A ligação nunca leva** os cabeçalhos, e o **servidor da loja** também não: lá o `X-Sync-Token` fica (P-6).
- **Nada muda além dos cabeçalhos:** a credencial segue valendo até o `Sunset`. A recusa depois dele é outra peça (P-4).
- **Onde:** `common/retirada-credencial.ts`, chamado no `IntegracaoTokenGuard` (o `rgm_it_` nas rotas da porta) e no
  `CredencialDoTotemGuard` (o `rgm_it_` e o caminho antigo nas seis rotas do totem). Testes:
  `common/retirada-credencial.spec.ts` e `credencial-totem.spec.ts` ("o anúncio da retirada").

**Configuração (distribuição, Dokploy, serviço `regem-api`):**

| Variável | O que é | Sem ela |
|---|---|---|
| `INTEGRACAO_ANTIGA_ANUNCIO` | o dia do anúncio, `AAAA-MM-DD` | desligado (como hoje) |
| `INTEGRACAO_ANTIGA_SUNSET` | o último dia, `AAAA-MM-DD`, **90 dias ou mais** depois do anúncio | anúncio + 90 dias |
| `INTEGRACAO_ANTIGA_LINK` | a página que explica o caminho do clique (só `https`) | sem `Link` |

Data torta, `Sunset` a menos de 90 dias ou link que não é `https`: o anúncio **não liga** e o motivo vai ao log da API
(`RetiradaDaCredencialAntiga`), uma vez. Anunciar errado é pior que não anunciar. Junto com as variáveis, a nota da
retirada no hub (`docs/mudancas-nos-produtos.md`) e a publicação em Cadastro › Parceiros › Mudanças nas portas: o aviso
aos parceiros sai NO ANÚNCIO, não no dia de tirar.

## 15. O desligamento da credencial antiga (F6, P-4 — sem migration, nasce desligado)

Com `INTEGRACAO_ANTIGA_DESLIGADA=true` no Dokploy, serviço `regem-api` (só esse valor liga), a credencial antiga deixa de
valer na nuvem:

| O que | Antes | Desligada |
|---|---|---|
| `rgm_it_` nas rotas da porta (`IntegracaoTokenGuard`) | vale até ser revogado | 401 `token-invalido`, com a frase do clique, sem ir ao banco |
| `rgm_it_` e `X-Sync-Token` nas seis rotas do totem, **na nuvem** | valem | 401 `token-invalido`, com a frase do clique |
| `X-Sync-Token` nas seis rotas do totem, **no servidor da loja** | vale | vale (P-6: o totem fala com o servidor pela rede da loja) |
| A troca da página de 01/10 (`POST /integracao/autorizacao/token` sem `Authorization`) | entrega o token colado | 404 `nao-encontrado` |
| A troca automática (`POST /integracao/dms-id/ligacao`) | troca o token colado pela ligação | 404 `nao-encontrado` |
| A emissão pelo console da distribuição | emite o token colado | recusada (400), com a frase |
| A ligação do clique | — | **não muda** |

A recusa usa o tipo `token-invalido` do Padrão (não se criou tipo novo de problema): para quem chama, credencial
retirada é credencial que não vale. Volta atrás apagando a variável e clicando em Implantar.

**Sem os 90 dias do §12 (decisão do dono, 17/11/2026):** não havia parceiro de fora e todas as integrações da única
empresa em uso já estavam no clique (a recontagem do banco achou 6 acessos pela ligação e só a chave de teste do Orzuni,
de uma empresa de teste). O anúncio da seção 14 continua no código e o §12 continua valendo para quando houver parceiro.
**Onde:** `common/retirada-credencial.ts` (`credencialAntigaDesligada`), os dois guardas, `autorizacao-loja.service.ts`
(`trocar`), `ligacao-integracao.service.ts` (`trocar`) e `integracao-token.service.ts` (`emitir`). Teste:
`integracao-api/credencial-antiga-desligada.spec.ts`.
