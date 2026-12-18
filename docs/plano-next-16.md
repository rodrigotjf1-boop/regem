# Plano: o frontend do Regem do Next.js 15 para o 16

> Situação em 18/12/2026, lida na `origin/main`. Plano A APROVAR: nada aqui foi feito ainda.
> Cada fato de fora traz a fonte (lista no fim); o que ainda depende de prova no ramo está marcado **[conferir no ramo]**.

## Resumo

- O frontend (`frontend/`) está no **Next 15.5.29** (o lock), com React 19.3, TypeScript 5.5 e Tailwind 3.4.
- A linha 15 está em manutenção e recebe correções de segurança **só até 31/01/2027**. Depois disso, quem fica no 15 não
  recebe mais correção nenhuma. O 16 é a linha ativa (16.5 desde 02/12/2026), e o 17, previsto para o começo de 2027, tira o
  webpack (o Turbopack passa a ser o único montador).
- O Regem usa pouco do que o 16 quebra: sem middleware, sem rotas de API do Next, sem Server Actions, sem `next/image`, sem
  rotas paralelas, e os dois lugares que leem `params`/`searchParams` já esperam a promessa. O trabalho real está no
  **Turbopack no build** — na imagem da nuvem e no pacote do servidor da loja — e nos **roteiros de tela**.
- Recomendação: subir para o 16 em **janeiro de 2027, antes de 31/01**, num PR só, com o Turbopack no build.

## Antes do plano: a versão de manutenção da linha 15

A 15.5.31 (15/12/2026) é a versão de manutenção mais nova da linha 15. Ela entra antes e à parte,
num PR pequeno (só o `package.json` e o lock do frontend), assim que completar os 3 dias de publicada que a política das peças
pede (publicada em 15/12/2026 às 21:16 UTC → liberada a partir de 18/12/2026 às 18:16 de Brasília). É troca de correção, sem
mudança de comportamento esperada; o servidor da loja a recebe no próximo `.zip`.

## O que muda no 16 e o que toca o Regem

| Mudança no 16 (guia oficial) | No Regem hoje | O que fazer |
|---|---|---|
| Acesso síncrono a `cookies`, `headers`, `draftMode`, `params` e `searchParams` removido | `app/c/[token]/layout.tsx` e `app/integracoes/autorizar/page.tsx` já usam a promessa (`await`); nenhum uso de `next/headers` | Nada; o codemod confere |
| Turbopack é o montador padrão do `next build` (o webpack fica por `next build --webpack`); config `webpack` própria faz o build falhar | Sem `webpack` no `next.config.mjs`; `output: 'standalone'` | Provar o build com o Turbopack **[conferir no ramo]**: imagem da nuvem, pacote da loja e o tamanho do `.next/standalone` |
| `next lint` removido; `next build` não roda mais o lint | Script `"lint": "next lint"`; o ESLint nem está instalado e o CI não roda lint | Tirar o script (decisão N16-3) |
| Opção `eslint` do `next.config` removida | `eslint: { ignoreDuringBuilds: true }` no `next.config.mjs` | Tirar a opção |
| Padrões do `next/image` mudaram | Sem `next/image` | Nada |
| `middleware` vira `proxy` | Sem middleware | Nada |
| Rotas paralelas exigem `default.js` | Sem rotas paralelas | Nada |
| AMP, `serverRuntimeConfig` e `publicRuntimeConfig` removidos | Nenhum dos três | Nada |
| Node 20.9 ou mais novo; TypeScript 5.1 ou mais novo | Node 24.24.0 (imagem e CI); TypeScript 5.5 | Nada |
| O App Router usa o React com os recursos do 19.2 | React 19.3.1 | Conferir a faixa que o `next@16` pede ao instalar **[conferir no ramo]** |

### O ponto que pede mais cuidado: o pacote do servidor da loja

O `backend/edge/build-release.ps1` roda o `npm run build` do frontend e leva o `.next/standalone` no `.zip`. Na atualização, o
`Arquivos-DaEntrada` do `backend/edge/atualizacao-comum.ps1` monta o manifesto da página de entrada (`/entrar`) com o SHA-256 de
cada arquivo: o que o HTML pré-renderizado referencia em `/_next/static/`, as listas do `app-build-manifest.json` e do
`build-manifest.json`, e os arquivos do primeiro nível de `.next`, `.next\server` e `.next\server\chunks`. A reversão confere esse
manifesto antes de parar os serviços e depois de restaurar.

Com o Turbopack, os nomes e as pastas dos pedaços montados podem mudar, e o `app-build-manifest.json` pode não existir mais
**[conferir no ramo]**. A leitura dele está num `try` (não quebra), mas o manifesto pode ficar mais fraco sem ninguém ver. Por isso
a fase 3 abaixo prova o `.zip` numa loja simulada já instalada, conferindo a lista que o `Arquivos-DaEntrada` devolve com o build
novo (o JS da `/entrar` tem de estar nela) e a reversão de ponta a ponta.

## Passo a passo (um PR só)

1. **Ramo** pelo `espaco.mjs criar --worktree`, a partir da `origin/main`; `npm ci` no `frontend/` e no `frontend/roteiros/`.
2. **Codemod** do guia: `npx @next/codemod@canary upgrade latest` (só o que ele mexer de fato entra; o resto se revê à mão).
   Versão: a 16.5 mais nova com 3 dias de publicada (política das peças).
3. **Ajustes do Regem**: tirar o script `lint` e a opção `eslint` do `next.config.mjs`; manter o `overrides` do `postcss` e o
   `allowScripts` (rodar o `npm ci` com o npm 11 e conferir que nenhuma peça nova com script de instalação apareceu).
4. **Provas** (fase 2 e fase 3 abaixo). Só com tudo verde: PR → CI verde → merge → conferir o deploy do `regem-web`.
5. **`RELEASES.md`**: a pendência do `.zip` (o frontend novo chega à loja no corte seguinte; o `.exe` não muda por isto).

## Como provar

### Fase 2 — no PC e no CI

- `npm run build` com o Turbopack: sem erro e sem aviso novo; anotar o tempo e o tamanho do `.next/standalone` (antes × depois).
- `npm test` do frontend (todos os `check:*`).
- **Roteiros de tela completos** (`npm run build && npm run roteiros`): o KDS, a TV de senhas, os alertas e a Rota da cozinha,
  nas 16 larguras e nos dois temas. Subida de versão principal de biblioteca de tela pede os roteiros inteiros: tipo, build e
  `npm test` não veem atributo que o React passou a tratar diferente.
- Procurar atributo cru em texto vazio ou com `as any` nas telas (o caso do `inert: ''` da subida do React 19).
- O CI: o build da imagem do `regem-web` (Dockerfile com o `next build`).

### Fase 3 — o servidor da loja

- `build-release.ps1` → `.zip`; instalar a versão atual na loja simulada e **atualizar** para o `.zip` novo (a atualização roda
  na loja já instalada, nunca só na instalação nova).
- Conferir a lista do `Arquivos-DaEntrada` com o build novo, a página `/entrar` abrindo pelo HTTPS da loja, e a **reversão**
  (voltar à versão anterior com o manifesto conferido antes e depois).

## Se der errado

- Build com o Turbopack falha em algo que não se resolve no prazo: `next build --webpack` no 16 (o guia mantém o flag) e a troca
  do montador fica para a subida do 17, num PR próprio.
- Tela regrediu depois do merge: reverter o PR; na loja, a reversão do atualizador volta à versão anterior.

## Decisões para o dono

- **N16-1** Quando: **(recomendada) em janeiro de 2027, antes de 31/01**, quando acabam as correções de segurança da linha 15 ×
  esperar o 17 (ficaria sem correção entre fevereiro e a subida).
- **N16-2** Montador: **(recomendada) Turbopack já no 16** — o 17 tira o webpack, e a prova do pacote da loja se faz uma vez só ×
  `next build --webpack` no 16 e o Turbopack só no 17.
- **N16-3** Lint: **(recomendada) tirar o script `lint`** (o ESLint nem está instalado e o CI não roda lint) × passar ao ESLint
  pela linha de comando com o codemod `next-lint-to-eslint-cli` e pôr no CI.
- **N16-4** A 15.5.31 antes, num PR à parte: **(recomendada) sim**, assim que completar os 3 dias × esperar o Dependabot da
  segunda-feira.

Custo: um PR, sem migration, sem mudança de tela; o tempo maior vai nos roteiros e na prova da loja simulada.

## Fontes

- Guia de subida para o 16 (codemod, Turbopack e `--webpack`, `next lint` e a opção `eslint` removidos, Node 20.9 e TypeScript
  5.1, `next/image`, `proxy`, `default.js`): <https://nextjs.org/docs/app/guides/upgrading/version-16>
- Política de suporte (correções de segurança da linha 15 até 31/01/2027; o 16 em suporte ativo até o próximo principal):
  <https://nextjs.org/support-policy>
- Next.js 16.5 (02/12/2026): <https://nextjs.org/blog/next-16-5>
- O webpack sai no 17 (começo de 2027): <https://nextjs.org/blog/deprecating-webpack-support-as-nextjs-moves-to-turbopack>
- Datas de publicação no registro do npm (`npm view next time`): 15.5.29 em 03/11/2026, 15.5.31 em 15/12/2026 21:16 UTC,
  16.5.3 em 17/12/2026.
