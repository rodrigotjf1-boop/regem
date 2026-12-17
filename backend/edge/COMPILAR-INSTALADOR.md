# Regem Edge — gerar o instalador `.exe` (um clique)

> Você faz isto **uma vez** (ou a cada nova versão), **na sua máquina**. O resultado
> é um único **`RegemEdgeSetup.exe`** que a loja executa: ele faz **tudo local
> sozinho** e só pede 3 dados da nuvem numa tela. Formato: **Ação · Onde · Como · Confirmação**.

---

## ⚠️ REGRA DE OURO (nasceu do incidente do `.exe` 1.20 quebrado)

Um `.exe`/`.zip` **NUNCA** sai de uma árvore defasada nem de um `regem-edge-dist`
reaproveitado. O jeito certo é **um comando** que sincroniza com o `origin/main`,
rebuilda do zero, empacota e **verifica** antes de liberar o Inno:

```powershell
# na raiz C:\Regen — FECHE o `npm run dev` do frontend antes (next build corrompe o dev)
powershell -ExecutionPolicy Bypass -File backend\edge\build-release.ps1 -Versao 1.21.0
```

Ele só imprime **"TUDO OK — compile o .iss no Inno"** se o **preflight** passar
(`backend\edge\preflight-release.mjs`), que confere o que ninguém checou no 1.20:
HEAD == `origin/main` (0 commits atrás), **`web.tar` com `node_modules/next` dentro**
(senão o RegemEdgeWeb cai em loop *"Cannot find module 'next'"*), **`sync-daemon` com
keyset + don't-abort** (senão o transacional não desce ao edge), e `version.txt` ==
`.iss AppVer`. **Se reprovar, NÃO builde** — corrija o que ele apontou. Os Passos 1–4
abaixo são o detalhe manual do que esse comando faz.

---

## Passo 1 — Gerar o pacote do app

- **Ação:** compilar e montar a pasta distribuível.
- **Onde:** terminal na pasta `backend`.
- **Como:**
  ```bash
  npm ci
  npm run build
  node edge/package.mjs
  ```
- **Confirmação:** existe `..\regem-edge-dist` com `dist\main.js` e a pasta `edge`.

## Passo 1b — Empacotar a ponte do chat (desde 15/11/2026)

O instalador pergunta, logo depois de Servidor/Cliente, se instala a **ponte do chat** (o programa que traz o chat do
iFood e da 99 para o Atendimento do Regem). Ela vai **só no `.exe`** — o `.zip` de atualização não a leva — numa pasta
própria, fora do `regem-edge-dist`.

- **Ação:** montar a ponte com o Electron que ela já usa (sem dependência nova).
- **Onde:** terminal na raiz do repositório.
- **Como:**
  ```bash
  cd ponte-chat && npm ci && npm test && cd ..
  node ponte-chat/empacotar.mjs
  ```
- **Confirmação:** existe `regem-ponte-dist\Regem Ponte do chat.exe` (é o nome que o ícone "Regem neste PC" reconhece) e
  `regem-ponte-dist\versao-da-ponte.txt` com a versão do `ponte-chat/package.json`. Sem essa pasta o `.iss` **não
  compila** (de propósito: o `.exe` nunca sai oferecendo a ponte sem ela), e o preflight (seção 7) reprova pacote velho.
  A ponte soma ~105 MB ao `.exe`.

## Passo 2 — Baixar os binários portáteis (para não exigir nada pré-instalado)

- **Ação:** juntar Node, PostgreSQL e NSSM portáteis dentro de `edge\bundle\`.
- **Onde:** a pasta `backend\edge\bundle\` (crie-a).
- **Como:** baixe e extraia para estes 3 subdiretórios:
  - `edge\bundle\node\` → **Node.js 24.24.0 (ou mais nova da linha 24), Windows Binary (.zip x64)** de <https://nodejs.org/en/download> (o conteúdo do zip, com `node.exe` e `npm.cmd` na raiz dessa pasta), conferindo o resumo no `SHASUMS256.txt` da mesma versão. Abaixo da 24.24.0 o Node não tem a correção do boletim de 07/12/2026 (nem a do de 10/11/2026, a 24.22.3), e o `preflight-release.mjs` reprova. O `.zip` de atualização não troca o Node da loja: só o `.exe`.
  - `edge\bundle\pgsql\` → **PostgreSQL Binaries 17.12 (ou mais nova da linha 17), Windows x86-64 (.zip)** da EnterpriseDB (<https://www.enterprisedb.com/download-postgresql-binaries>) — o pacote INTEIRO (`bin`, `lib`, `share`), com `bin\initdb.exe`, `bin\postgres.exe`, `bin\pg_dump.exe` e `bin\pg_restore.exe` da mesma versão. **Nunca outra versão principal (18, 19…):** o banco da loja foi criado pela 17 (a mesma da nuvem) e não abre com outra principal — pede `pg_upgrade` ou dump e restauração; com o pacote de outra principal, a reinstalação não conectaria e cairia no "último recurso" (banco vazio, o antigo guardado ao lado). Trocar de linha é um projeto à parte. A versão menor nova da mesma linha é só trocar o pacote: o instalador para o `RegemEdgePg` e troca o conjunto inteiro (`ignoreversion`). O preflight (seção 8, regra em `edge\pg-do-instalador.mjs`) reprova a principal diferente, a menor abaixo da 17.12 e o `pg_dump`/`pg_restore` de outra versão. O `.zip` não troca esses executáveis: a loja recebe a versão nova com o `.exe`.
  - `edge\bundle\nssm\` → **`nssm.exe`** de <https://nssm.cc/download> (o `nssm.exe` de 64 bits direto nessa pasta).
  - `edge\bundle\vc_redist.x64.exe` → **Visual C++ Redistributable x64** de <https://aka.ms/vs/17/release/vc_redist.x64.exe> (o Postgres embutido depende dele; o instalador o instala silenciosamente). ~25 MB.
- **Confirmação:** existem `edge\bundle\node\node.exe`, `edge\bundle\pgsql\bin\initdb.exe`, `edge\bundle\nssm\nssm.exe` e `edge\bundle\vc_redist.x64.exe`.

> **Opcional:** se pular este passo, o instalador ainda funciona, mas **exige** Node/Postgres/NSSM já instalados no PC da loja. Com o bundle, não exige nada.

## Passo 3 — Editar as 2 constantes do instalador

- **Ação:** apontar o instalador para a sua nuvem e embutir a chave pública da licença.
- **Onde:** arquivo `backend\edge\regem-edge.iss`, no topo (`#define`).
- **Como:** ajuste:
  - `MyCloudApi` → a URL da sua API (padrão `https://api.dmsregem.com/api/v1`).
  - `MyLicensePubKey` → cole o **`LICENSE_PUBLIC_KEY_B64`** (o valor **público**, gerado por `node scripts/gen-license-keys.mjs`). **Não** é segredo e é o mesmo para todas as lojas.
- **Confirmação:** as duas linhas não têm mais os textos de exemplo (`COLE_AQUI...`).

## Passo 3.5 — Preflight (OBRIGATÓRIO antes do Inno)

- **Ação:** provar que o dist está bom **antes** de gastar um build quebrado na loja.
- **Onde:** terminal na raiz `C:\Regen`.
- **Como:**
  ```bash
  node backend/edge/preflight-release.mjs 1.21.0
  ```
- **Confirmação:** imprime `PREFLIGHT OK`. Se imprimir `PREFLIGHT FALHOU`, **pare** e
  corrija exatamente o que ele listou (dist velho, `web.tar` sem `next`, sync-daemon
  antigo, versão trocada). Nunca compile o `.iss` com o preflight vermelho.

## Passo 4 — Compilar no Inno Setup

- **Ação:** transformar tudo isso num único `.exe`.
- **Onde:** o programa **Inno Setup** (baixe em <https://jrsoftware.org/isdl.php> e instale).
- **Como:** abra o `backend\edge\regem-edge.iss` no Inno Setup → menu **Build → Compile** (ou `Ctrl+F9`).
  O `.iss` inclui o `assistente-nuvem.iss` (a conversa do assistente com a nuvem: login, loja e código de
  segurança antes de copiar): os dois ficam na mesma pasta.
- **Confirmação:** aparece `RegemEdgeSetup.exe` na pasta `Output\` (ao lado do `.iss`). Sem erros em vermelho.

## Passo 5 — Usar na loja (o "um clique")

- **Ação:** instalar o servidor local no PC da loja.
- **Onde:** o PC da loja (leve o `RegemEdgeSetup.exe` por pen drive/rede).
- **Como:** duplo-clique → aceite o **UAC** (Administrador) → na tela **"Dados desta loja"** preencha:
  - **ID da unidade** e **Token do servidor local** (Configurações → Equipamentos, tipo `servidor_local`);
  - **Token de ativação da licença** (tela `/frota`) — opcional, dá pra ativar depois.
  
  Clique **Instalar** e aguarde (Postgres, banco, certificado, serviços, migrations — tudo automático).
- **Confirmação:** ao final, o log diz `CONCLUIDO` e mostra o endereço `https://<IP>:3001`. Abra `https://localhost:3001/api/v1/ping` → retorna o JSON. A loja aparece **🟢 online** em `/frota`.

---

## O que ainda é manual (e por quê)

- **Confiar o certificado nos OUTROS aparelhos** (KDS/PDV/Ponto): cada aparelho é uma máquina diferente, então o `ca.pem` (em `C:\regem-edge\backend\edge\certs\`) precisa ser importado neles (passo 12 do `INSTALL-WINDOWS`). O instalador só confia **na máquina do servidor**.
- **Os 3 dados da nuvem**: são o que identifica e autoriza a loja — não dá para adivinhar. Todo o resto é automático.

## Atualizações

Depois de instalado, use `edge\publicar.ps1` (na sua máquina) + `edge\atualizar.ps1` (na loja) — veja `INSTALL-WINDOWS.md` › "Atualizar versão".
