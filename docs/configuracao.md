# Regem — Guia de configuração (para não errar e perder horas)

> Toda variável de ambiente, **onde vai**, **o que faz**, **formato**, **exemplo**
> e o **erro comum**. Antes de mexer em config, ache a variável aqui.

## Mapa: 3 lugares diferentes

| Onde | O quê | Como muda |
|---|---|---|
| **`regem-api`** (Dokploy · nuvem) | backend da nuvem | aba **Environment** → salvar → novo **Deploy** (sem ele não vale) |
| **`regem-web`** (Dokploy · nuvem) | frontend Next.js | **`NEXT_PUBLIC_*`** no quadro **Build-time Arguments** da aba Environment → novo **Deploy** (é o rebuild; não basta reiniciar!) |
| **`.env.local`** (PC da loja · edge) | servidor local | editar o arquivo → reiniciar serviços |

> ⚠️ **Regra de ouro nº 1:** `NEXT_PUBLIC_*` é "assado" no **build** do frontend.
> Mudou? Tem que **REBUILD** do `regem-web`, não só restart. (Foi o que travou a
> chave do Google Maps.)

---

## 1. `regem-api` (nuvem) — variáveis

| Variável | O que faz | Formato / Exemplo | Erro comum |
|---|---|---|---|
| `DATABASE_URL` | Postgres da nuvem (Supabase) | `postgresql://user:senha@host:5432/db` | senha com `@`/`:` sem URL-encode |
| `JWT_SECRET` | assina os tokens de login | texto **≥ 16 chars** | fraco/curto → o app **não sobe** |
| `CORS_ORIGIN` | origens liberadas (obrigatório em prod) | `https://app.dmsregem.com` (vírgula p/ várias) | faltando em prod → **não sobe** |
| `NODE_ENV` | ambiente | `production` | — |
| `SWAGGER_ENABLED` | liga o /docs em prod | `true` (opcional) | — |
| `VIGIA_LIGADO` | liga o vigia do servidor da loja (mig 414): a cada minuto a nuvem lê o sinal dos servidores e guarda os incidentes em `vigia_incidente`. **Nasce desligado**; nesta entrega não avisa ninguém | `1` ou `true` (opcional) | ligar antes de aplicar a mig 414 na nuvem → a volta falha e só registra no log |
| `ANTHROPIC_API_KEY` | a chave de IA da **distribuição**: atende o copiloto do atendimento e as marcações do Instagram. Desde a mig 415, no copiloto ela só atende a empresa que **não** cadastrou a própria chave de IA | segredo (opcional) | faltando → sem IA para quem não tem chave própria |
| `IA_CHAVE_DA_DISTRIBUICAO_DESLIGADA` | IA por empresa (mig 415): com `1`, a chave da distribuição deixa de atender a empresa sem chave própria — só usa IA quem cadastrou a sua. **Sem a variável, nada muda** | `1` (opcional) | ligar antes de as lojas cadastrarem a chave → o copiloto some para todas |
| `SEGREDOS_CHAVE` | cifra os segredos guardados no banco (certificado, CSC, tokens e, desde a mig 415, a chave de IA do lojista) | 32 bytes em base64 | faltando → nenhuma chave de IA é guardada (recusa clara, nunca texto puro); trocar a chave → o que já está guardado não abre |
| `OTP_WEBHOOK_URL` | fallback global do OTP | URL do **workflow de STATUS** do n8n | apontar pro workflow do **bot** (não envia OTP) |
| `EVOLUTION_API_URL` | base da Evolution (WhatsApp) | `https://sua-evolution` | com `/` no fim → ok (tratado) |
| `EVOLUTION_API_KEY` | apikey global da Evolution | segredo | — |
| `N8N_BOT_WEBHOOK_URL` | webhook do workflow multi-tenant (a Evolution manda DIRETO a ele enquanto `EVOLUTION_PELO_REGEM` estiver desligado) | URL do n8n | — |
| `N8N_ROBO_WEBHOOK_URL` | o fluxo NOVO do robô (Fase 3): recebe do Regem as mensagens das DUAS vias já com as travas aplicadas, no formato único, assinadas (`x-regem-assinatura: sha256=<hmac do corpo com BOT_RESOLVER_SECRET>`) | URL do n8n | sem ela, a API oficial segue no `N8N_BOT_CLOUD_WEBHOOK_URL` e a Evolution pelo Regem não entrega a ninguém |
| `EVOLUTION_PELO_REGEM` | `true` = ao conectar/reconectar o QR, a instância passa a avisar o REGEM (`publico/whatsapp/evolution/webhook`, com a assinatura da instância em `x-regem-evolution`), que aplica pausa, SAIR, robô ligado e mensagem repetida e repassa ao `N8N_ROBO_WEBHOOK_URL`; também pausa o robô quando alguém responde pelo celular da loja | `true` (o dono liga quando o fluxo novo estiver importado) | ligar sem o `N8N_ROBO_WEBHOOK_URL` = robô mudo na Evolution. Instância já conectada só muda ao clicar "Reconectar (QR)" |
| `PUBLIC_API_BASE` | endereço público da API (o webhook da Evolution aponta para ele) | `https://api.dmsregem.com/api/v1` (padrão) | — |
| `ROBO_JUNTAR_MS` | quanto o Regem espera por mais mensagens do MESMO cliente antes de entregar ao robô (mensagens seguidas viram uma) | `3000` (padrão; `0` desliga, máx. 15000) | alto demais deixa o robô lento para responder |
| `ROBO_SEGURAR_MS` | uma resposta por vez em cada conversa do WhatsApp (16/11/2026): com uma resposta do robô em preparo, o texto novo do cliente espera; a resposta que ficou velha não sai e tudo vai de novo ao robô. Este é o quanto a resposta pode demorar antes de o Regem soltar o que esperava | `40000` (padrão; `0` desliga, máx. 120000) | baixo demais solta a mensagem enquanto a IA ainda responde (volta a resposta picotada); `0` volta ao comportamento de antes |
| `ROBO_FOTOS_IA` | o atendente virtual lê a foto que o cliente manda no WhatsApp (16/11/2026): com `1`, a foto que o contexto não reconheceu como comprovante vai a um modelo de visão pela IA da empresa (a chave dela ou a `ANTHROPIC_API_KEY`), e o atendente recebe o tipo e a descrição. **Nasce desligado** — sem a variável, a foto chega ao atendente só como aviso, como sempre | `1` (opcional) | ligar sem chave de IA (nem a da empresa, nem a da distribuição) → nada é lido e nada quebra; ligada, a foto do cliente vai ao provedor de IA (não é guardada) |
| `ROBO_FOTOS_MODELO` | o modelo de visão da leitura da foto | `claude-haiku-5-5` (padrão; opcional) | modelo sem visão ou nome errado → a leitura falha e a foto segue sem descrição (aviso no registro) |
| `BOT_RESOLVER_SECRET` | senha do robô de WhatsApp: protege as rotas `publico/bot/*`, o link do cliente (`publico/cardapio/:token/cliente/link`) e o chamado do robô (`publico/cardapio/:token/atendimento`) | segredo | **tem que bater** com a do n8n. O n8n manda no cabeçalho `x-regem-robo-segredo`; `?secret=`/`secret` no corpo ainda vale só para os fluxos antigos. Sem ela configurada, as rotas recusam tudo |
| `IFOOD_WIDGET_ID` | o widget do chat oficial do iFood (tela Atendimento › "💬 Chat oficial do iFood"), cadastrado pela distribuição no Portal do Desenvolvedor do iFood (Widgets › Cadastrar Widget; o id está no "Código de Incorporação") | UUID | sem ela (ou com um valor que não é UUID), o botão do chat não aparece em nenhuma loja. Não é segredo (vai para o navegador), mas é da distribuição — a loja não informa |
| `IFOOD_SUBSIDIO_NA_NOTA_DESDE` | a partir de que pedido o desconto bancado pelo iFood (carrinho e item) entra como desconto na NFC-e (`docs/cupom-fiscal.md` §4.4) | o dia (`2027-01-01`) ou data e hora com o fuso; padrão: 01/01/2027, meia-noite de Brasília | só mexer se o iFood mudar a data; valor ilegível = a data padrão |
| `RECUSAR_PEDIDO_EM_DIA_FECHADO` | as lojas que recusam sozinhas o pedido do iFood, da 99 ou da Anota AI que cai num dia especial "Fechada" (com "Pausar o iFood e a 99" ligado no dia): ele nasce cancelado no Regem e o aplicativo recebe "Loja fechada" (ERR-1939). **Nasce desligada** | o id de cada loja (`unidade.id`), separados por vírgula ou espaço; vazia = nenhuma | pôr o id da **empresa**, `1` ou `todas` → é ignorado e nenhuma loja liga. Recusar cancela o pedido do cliente no aplicativo: ligar loja por loja. O pedido que chega já aceito (aceite automático no Gestor de Pedidos do iFood ou no app da 99) não é recusado, só avisado; e, se o aplicativo não responde em 4 segundos se a pausa ainda está lá, o pedido entra |
| `LICENSE_PRIVATE_KEY_B64` | **assina** o lease de licença | base64 (do `gen-license-keys.mjs`) | **NUNCA** colocar isto no edge! |
| `LICENSE_PUBLIC_KEY_B64` | verifica o lease | base64 (pública) | — |
| `LICENSE_KID` | id da chave (rotação) | `k1` | trocar a chave sem trocar o kid |
| `EDGE_LATEST_VERSION` | última versão do edge publicada (E-D) | `1.4.0` | esquecer de subir → edge nunca é avisado |
| `EDGE_UPDATE_URL` | url do pacote assinado do edge | `https://.../regem-edge-1.4.0.zip` | opcional |
| `EDGE_UPDATE_SHA256` | hash do pacote (integridade) | `a1b2…` | opcional |
| `EDGE_UPDATE_NOTAS` | nota curta da versão | `corrige X` | opcional |
| `APP_URL` | base dos links (cardápio/robô) | `https://app.dmsregem.com` | — |
| `PLAY_REVISAO_ATENDIMENTO` | o acesso do **revisor do Google Play** ao app "Regem Atendimento" (12/2026, `equipamento/revisao-da-play.ts`): um código de pareamento FIXO, que não vence nem se gasta, preso a UM celular de atendimento cadastrado na empresa de teste da DMS (Configurações › Equipamentos). Cada pareamento devolve o mesmo segredo (derivado do `JWT_SECRET`), então vários revisores usam o mesmo cadastro; depois do código, o revisor ainda entra com o PIN de uma pessoa da empresa de teste. Só na nuvem. **Sem a variável, não existe** | `0NNNNN:<id do equipamento>` — o código começa por **0** (os gerados vão de 100000 a 999999 e nunca coincidem) | sem o 0 na frente ou id que não é uuid → ignorada (aviso no registro); id de outro tipo de equipamento ou revogado → "Código não encontrado"; trocar o código ou o `JWT_SECRET` desliga os celulares que já parearam |

## 2. `regem-web` (nuvem) — variáveis (⚠️ build-time)

| Variável | O que faz | Exemplo | Erro comum |
|---|---|---|---|
| `NEXT_PUBLIC_API_URL` | base da API | `https://api.dmsregem.com/api/v1` | mudou e **não deu rebuild** |
| `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` | mapa/geocodificação | a chave do Google | setar e **não rebuildar** → mapa não aparece |

> A chave do Maps é **opcional** (sem ela, CEP + GPS + OSM funcionam). Precisa de
> **rebuild** do `regem-web` pra valer (o Dockerfile já a repassa como build arg).

## 3. Edge (`backend/.env.local` no PC da loja)

| Variável | O que faz | Exemplo | Erro comum |
|---|---|---|---|
| `DATABASE_URL` / `EDGE_DATABASE_URL` | Postgres **local** | `postgresql://postgres:senha@localhost:5432/regem_local` | usar o banco da nuvem por engano |
| `JWT_SECRET` | login local | segredo forte | — |
| `PORT` | porta do edge | `3001` | mudar e não atualizar os clientes |
| `EDGE_MODE` | liga o mDNS + modo edge | `true` | esquecer → não anuncia `regem.local` |
| `EDGE_UNIDADE_ID` | id da loja | uuid da unidade | — |
| `APP_VERSION` | versão (telemetria) | `1` | — |
| `EDGE_TLS_CERT` / `EDGE_TLS_KEY` | HTTPS local | caminho do `server.crt`/`.key` | sem eles → HTTP → **sem câmera/SW** |
| `LICENSE_PUBLIC_KEY_B64` | verifica o lease **offline** | base64 **pública** | colocar a **privada** aqui (grave falha) |
| `LICENSE_KID` | id da chave | `k1` | não bater com a nuvem |
| `LICENSE_GRACE_DAYS` | dias offline até bloquear | `30` | — |
| `CLOUD_API` | base da nuvem (sync) | `https://api.dmsregem.com/api/v1` | esquecer o `/api/v1` |
| `SYNC_TOKEN` | token do equipamento `servidor_local` | do cadastro de Equipamentos | usar token de outro tipo |
| `SYNC_INTERVAL_MS` | intervalo do sync | `30000` | — |

---

## Erros comuns (a lista que economiza horas)

1. **`NEXT_PUBLIC_*` sem rebuild** → o frontend continua com o valor antigo. **Rebuild** o `regem-web`.
2. **Chave PRIVADA da licença no edge** → falha de segurança grave. No edge vai **só a pública**.
3. **OTP apontando pro workflow do bot** → o código não chega. Aponte pro workflow de **status**.
4. **`BOT_RESOLVER_SECRET` diferente** entre a nuvem e o nó do n8n → resolver recusa.
5. **Dois pushes seguidos na `main`** → no EasyPanel (a hospedagem até 04/12/2026) o segundo **cancelava o build anterior** (`context canceled`). No Dokploy, mantenha **um push por vez** e confira em **Deployments** que a implantação terminou.
6. **Telefone com/sem `55`** no bot: o `remoteJid` vem `5521...`; o cardápio usa `21...`. O nó do n8n tira o `55` (`.replace(/^55/,'')`) — senão vira cliente duplicado.
7. **Migration não aplicada** antes do deploy → erros de coluna inexistente. Aplique **antes** de mesclar/deploy.
8. **Edge com `DATABASE_URL` da nuvem** → o edge vira um cliente da nuvem (perde o offline). Confira que aponta pro **localhost**.
9. **Cert local não confiado** nos clientes → aviso de segurança + câmera/SW não funcionam. Importe o `ca.pem` em cada equipamento.

## Checklist antes de um deploy
- [ ] Migration nova? **Aplicada** na nuvem (e no edge, se for o caso).
- [ ] Mexeu em `NEXT_PUBLIC_*`? **Rebuild** do `regem-web`.
- [ ] CI **verde** e **um push por vez**.
- [ ] Segredos novos setados no serviço **certo** (api ≠ web ≠ edge).
- [ ] Chave **privada** da licença só na `regem-api`.

## Como gerar as chaves da licença
```bash
cd backend
node scripts/gen-license-keys.mjs
```
Cole a **privada** em `regem-api` (`LICENSE_PRIVATE_KEY_B64`), a **pública** em
`regem-api` **e** no edge (`LICENSE_PUBLIC_KEY_B64`), e `LICENSE_KID=k1`.
Guarde a privada num cofre; se vazar, gere `k2` e rotacione.
