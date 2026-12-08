# Regem Edge — como funciona a atualização

> Documento **informativo** (fica no repositório; `.md` não vai para a loja): a lógica de
> como o servidor local recebe atualizações, quem faz o quê e por quê.

## Nuvem e servidor local: o mesmo código, entregues separados

- **Nuvem** (`api`/`app.dmsregem.com`): atualiza sozinha a cada merge na `main` que toca `backend/` ou `frontend/` (Dokploy, pelos Watch Paths).
- **Servidor local** (PC da loja): cópia empacotada do mesmo backend. Só muda quando a
  distribuição **publica um pacote** (`.zip`) e o gestor **instala** (ou agenda).

## Quem decide qual versão cada loja recebe

O servidor local pergunta `GET {nuvem}/edge/update-check?versao=<APP_VERSION>` mandando o
token do servidor (`x-sync-token`). A nuvem olha os releases publicados no **console da
distribuição** (tabela `edge_release`) e devolve **a MAIOR versão liberada para aquela loja**:

| Campo do release | Efeito |
|---|---|
| `percentual` | fatia das lojas que recebe (sorteio estável por empresa + versão; subir de 10% para 30% mantém quem já recebeu) |
| `lojas_piloto` | recebem antes, independente do percentual |
| `pausado` | ninguém novo recebe |
| `recolhido` | nunca mais é oferecido; quem está nele vê o aviso para atualizar ou reverter |

Servidor sem token (versões até a 1.29.x pelo endpoint direto) só vê release em 100%. O
heartbeat autenticado também leva o aviso e já respeita piloto/percentual.

Para "voltar" uma versão ruim em todas as lojas: **recolher** e publicar uma versão **maior**
(o servidor local recusa versão menor).

## Publicar uma versão (distribuição)

1. `.\edge\publicar.ps1 -Versao 1.30.0` → gera `regem-edge-1.30.0.zip` (com `node_modules.tar` e
   `web.tar`), confere o conteúdo e imprime o SHA-256.
2. Sobe o `.zip` no Supabase Storage (bucket `edge-updates`, nome exato).
3. `.\edge\publicar.ps1 -Versao 1.30.0 -SoAssinar -Url <url do zip>` → assina o MESMO arquivo
   (Ed25519 v1 + v2 com validade de 180 dias) com `edge/update-priv.pem` e confere com a chave
   pública.
4. Console da distribuição → Atualizações → **Publicar release**: versão, URL, SHA, as duas
   assinaturas e a validade; comece pelas **lojas piloto** e um percentual baixo. A API
   **recusa** release sem as duas assinaturas válidas.
5. Acompanhe na lista "servidores na versão" e na telemetria (`update_falha`,
   `update_revertido`); suba o percentual, pause ou recolha.

## Instalar na loja (gestor)

Tela **Servidor** → **Instalar agora** ou **Agendar**. A faixa de aviso do topo só leva até lá.

- Com **caixa aberto** (últimas 16 h) ou **pedido em produção** (últimas 3 h), "Instalar agora"
  pede confirmação; o agendamento espera a loja parar (até 12 h depois do horário).
- Instalar de novo uma versão que o gestor **reverteu** também pede confirmação.

## O que o `atualizar.ps1` faz (tarefa SYSTEM `RegemEdgeUpdate`)

1. **Preparação — a loja segue operando, nada instalado é tocado:** consulta a nuvem, confere a
   **assinatura** (obrigatória quando `edge\update-pub.pem` existe — `EDGE_ALLOW_UNSIGNED_UPDATE=true`
   só em bancada), baixa com teto de tamanho, confere o **SHA-256**, monta a versão nova INTEIRA
   em `..\atualizacao-<versão>\` (dependências e app extraídos dos `.tar`), valida o que precisa
   existir e faz o **backup do banco cifrado** (DPAPI). No backup fica também o **inventário** das
   partes que a troca vai guardar ali (`inventario.json`: os nomes do 1º nível de cada pasta, o
   SHA-256 de cada arquivo e o `BUILD_ID` da web — EDGE-R1-119). Qualquer falha aqui: nada mudou.
2. **Troca — serviços parados por 1–2 min:** só com a **parada confirmada dos 4** (EDGE-R1-87): o
   serviço que o Windows não para em 45 s cancela a troca — nenhum arquivo é movido, os que esta
   atualização parou voltam a rodar (na versão atual) e a tela diz qual não parou. Parados, renomeia
   o conjunto atual para `backup-<data>\` e o novo para o lugar (dist, node_modules, web, scripts,
   database, package*.json, manifesto, version.txt), sobrepõe os scripts do `edge\` (guardando os
   antigos), grava `APP_VERSION`, roda as migrations (conexão decifrada), completa o registro do
   serviço de impressão que ficou pela metade (os parâmetros que faltam — EDGE-R1-99), sobe os serviços.
3. **Saúde (`saude-local.mjs`):** `/ping` respondendo **na versão nova**, a **página de entrada da
   web** (`/entrar` na porta pública da instalação — a `PORT` do serviço `RegemEdgeWeb`, 3001 se não
   houver) respondendo **200 com conteúdo** (EDGE-R1-88), os 4 serviços de pé e cada um num processo
   NOVO (o que segue no processo de antes da parada reprova pelo nome) — de novo 30 s depois.
4. **Falhou na troca ou na saúde:** volta o conjunto inteiro, `APP_VERSION` e os scripts; sobe;
   confere a saúde da versão anterior; avisa a distribuição. O backup incompleto vira `falhou-*`; o
   de uma tentativa que nem trocou é apagado.

Uma atualização/reversão por vez (trava em `logs\atualizacao.lock`). Mantém os 2 últimos
`backup-*` **pela ordem da instalação** (`seq` do `instalacao.json`, que não depende do relógio);
cópias antigas sem essa ordem só nas vagas que sobram (EDGE-R1-98). Progresso em
`logs\update-status.json` (a tela lê).

O pedido da tela ou do agendamento (`logs\update-pedido.json`) leva a versão autorizada: se o
canal oferecer outra (ou nenhuma) quando o script começa, ele para ANTES de baixar, com o motivo
(EDGE-R6-02). O pedido vale por **15 min**: a tarefa que começa depois disso com um pedido que traz
a versão para antes de consultar o canal e de baixar, marca a tentativa como vencida
(`update_pedido_vencido`) e pede nova confirmação na tela (EDGE-R1-89). Pedido sem a versão
(pacote anterior) ou o script rodado à mão (sem o arquivo): vale a do canal.

## Reverter (`reverter.ps1`, tarefa `RegemEdgeRollback`)

Volta o conjunto inteiro do `backup-*` da versão ativa e o `APP_VERSION`; o banco fica (use
`-ComBanco` só se o problema for de dados). Marca a versão revertida e avisa a distribuição.
**Antes de parar qualquer serviço**, confere as partes guardadas no backup pelo inventário (cópia
sem inventário: o `dist` e, se o servidor tem a web, a web ou o `web.tar`) — faltando ou diferente,
para ali, com o servidor na versão atual; depois da troca, confere que o conjunto no lugar é o
guardado, a web também (EDGE-R1-119). Usa a mesma saúde da atualização e só troca com a parada
confirmada dos 4. Recusada ou interrompida antes da troca, religa só o que ELA parou — o serviço que
já estava parado fica parado (EDGE-R1-123).
As migrations são aditivas: o código anterior roda no banco novo. O `-ComBanco` restaura numa
transação única (`--single-transaction --exit-on-error`): ou a cópia inteira entra, ou nada muda e
o fim diz que o banco não foi restaurado (EDGE-R6-01).

## Transição a partir da 1.29.x

A loja na 1.29.x aplica o primeiro pacote novo com o `atualizar.ps1` ANTIGO (é o que está
instalado): ele não confere assinatura (não tem a chave) e ainda roda `npm ci` essa única vez;
as migrations passam porque o `apply-all-local.mjs` novo decifra a conexão. A partir dele, o
fluxo acima vale inteiro — e a assinatura passa a ser obrigatória.

## Troca da chave de assinatura

Acrescente a chave pública NOVA ao `edge/update-pub.pem` (o arquivo aceita vários blocos),
publique um release assinado com a chave ANTIGA; quando a frota estiver nele, passe a assinar
com a nova e depois tire a antiga do arquivo.
