# Deploy do Regem no Dokploy (VPS em Campinas/SP)

Desde **04/12/2026** o Regem roda no **Dokploy v0.31.7**, numa VPS da **Hostinger em Campinas/SP**. Antes, a hospedagem
era o EasyPanel numa VPS de Boston, hoje aposentada. O banco continua no **Supabase** (sem mudança).

Arquitetura: **frontend + backend** em contêineres Docker no Dokploy · **banco** no Supabase.

> Nada sensível neste arquivo: o endereço do painel, o IP da VPS, usuários, senhas, tokens e os identificadores internos
> do Dokploy ficam fora do repositório.

## 1. Os serviços (projeto `regem` no Dokploy)

| Serviço | Origem | Build | Porta do contêiner | Domínio | Autodeploy |
|---|---|---|---|---|---|
| `regem-api` | GitHub `regem`, branch `main` | Dockerfile `backend/Dockerfile`, contexto `backend` | 3000 | `api.dmsregem.com` (HTTPS pelo Let's Encrypt) | ligado · Watch Paths `backend/**` |
| `regem-web` | GitHub `regem`, branch `main` | Dockerfile `frontend/Dockerfile`, contexto `frontend` | 80 | `app.dmsregem.com` | ligado · Watch Paths `frontend/**` |

## 2. O que cada push implanta (Watch Paths)

O Autodeploy dos dois serviços está ligado, mas cada um só implanta quando o push na `main` muda arquivos do seu caminho:

| O push na `main` mexe em… | Implanta |
|---|---|
| `backend/**` | o `regem-api` (a API) |
| `frontend/**` | o `regem-web` (a tela) |
| `backend/**` e `frontend/**` | os dois |
| só fora dessas pastas (docs, `database/`, `mockups/`, `CLAUDE.md`, `RELEASES.md`…) | **nada** |

Fluxo obrigatório (ver `CLAUDE.md`): ramo → PR → CI verde → merge squash → o Dokploy implanta o que o merge tocou →
conferir (seção 5). Nunca dar push com build quebrado: `npm run build` em `backend/` e em `frontend/` antes.
Um push por vez: confira em **Deployments** que a implantação terminou antes do próximo.

## 3. Variáveis de ambiente

- **Onde:** Dokploy → projeto `regem` → serviço (`regem-api` ou `regem-web`) → aba **Environment**.
- **Para valer:** depois de mudar e salvar, é preciso um **novo Deploy** do serviço. Sem ele, o contêiner segue com os
  valores antigos.
- **`regem-web`:** as `NEXT_PUBLIC_*` são embutidas no build (o `frontend/Dockerfile` as recebe como `ARG`), então ficam no
  quadro **Build-time Arguments** da aba Environment; mudou, novo Deploy (é o rebuild). O `PORT=80` fica no quadro
  **Environment Settings**: o Dockerfile usa a 3000 por padrão e, sem o `PORT=80`, o domínio responde 502 com o contêiner
  saudável.
- **`regem-api`:** a lista, o formato e o erro comum de cada variável estão em [`docs/configuracao.md`](docs/configuracao.md).
- Toda variável é da **distribuição**: a loja nunca vê nem edita (regra em `CLAUDE.md`).

## 4. Registros de implantação e logs

- Dokploy → serviço → aba **Deployments**: cada implantação, com o registro do build.
- Dokploy → serviço → aba **Logs**: a saída do contêiner em execução (ex.: o log do `regem-api`).

## 5. Conferir depois de implantar

```bash
curl -s -o /dev/null -w "%{http_code}" https://app.dmsregem.com/entrar   # 200
curl -s https://api.dmsregem.com/api/v1/ping                             # resposta ok
```

**A API no ar é a `main`?** (desde 17/12/2026) O Dokploy ainda não passa o commit ao build, então o `npm run build`
grava a **impressão do código** (o SHA-256 dos arquivos que entram no build da API) e o `/health` a mostra:

```bash
curl -s https://api.dmsregem.com/api/v1/health                          # ..."versao":{"codigo":"<12 dígitos>","montadaEm":"..."}
node backend/scripts/impressao-do-codigo.js --git origin/main            # depois de um git fetch: a mesma impressão, pelo git
```

Os dois iguais = a API no ar foi montada da `origin/main`. Diferentes = a implantação ainda não terminou (ou falhou:
aba **Deployments**). `codigo: null` = o build não gravou o arquivo (o motivo fica no `dist/impressao.json`). Um
push que só mexe fora de `backend/src` e dos arquivos de configuração do backend não muda a impressão.

## 6. Publicação do edge

O release publicado pelo **console de distribuição** (grava `edge_release`) **vence as variáveis** do serviço
`regem-api` no Dokploy: o `update-check` lê o último release do banco e só usa as variáveis quando não há release
publicado. O passo a passo está em `CLAUDE.md` (Releases), em `RELEASES.md` e em `backend/edge/`.

## 7. Migrations

O banco segue no Supabase. Migration vai para a nuvem **antes** do merge — a pasta `database/` está fora dos Watch
Paths, então o merge de uma migration não implanta nada sozinho. Aplicação:
`node backend/scripts/apply-sql.mjs ../database/migrations/NNN_nome.sql` com o `.env` apontando para o banco de
produção, ou o SQL no editor do Supabase.

## 8. Recriar um serviço (referência)

Se um dia for preciso montar um serviço de novo, os valores são os da tabela da seção 1:

1. Dokploy → projeto `regem` → criar a aplicação com o nome do serviço.
2. Origem GitHub, repositório `regem`, branch `main`. Confira que o campo ficou exatamente `main`: o filtro da lista de
   ramos pode escolher outro ramo que contenha essas letras.
3. Build por Dockerfile, com o caminho e o contexto da tabela.
4. Aba Environment com as variáveis (seção 3).
5. Domínio com a porta do contêiner da tabela e HTTPS.
6. Autodeploy ligado, com os Watch Paths da tabela.
7. Deploy, e a conferência da seção 5.

## 9. Endereço de uma loja (a página de links da bio)

A página de links (`mockups/regem-pagina-de-links.html`) abre em `https://app.dmsregem.com/l/<código>` e, com o endereço
da própria loja, só pela raiz dele. O primeiro é `links.misterburguer.com.br`. Para pôr outro, nesta ordem:

1. No código: a loja em `PAGINAS` (`frontend/src/lib/pagina-de-links.ts`), a arte dela, e o endereço em `DOMINIOS_DE_LINKS`
   (`frontend/next.config.mjs`). O `check:pagina-de-links` confere que os dois batem. Mesclar e esperar a tela subir.
2. Na zona de DNS do domínio da loja: um registro **A** com o nome (`links`) apontando para o IP da VPS, o mesmo das
   outras entradas do Dokploy.
3. Dokploy → projeto `regem` → `regem-web` → aba **Domains** → novo domínio: o endereço inteiro em Host, a porta da tabela da
   seção 1, HTTPS ligado e certificado **Let's Encrypt**. O certificado só sai com o DNS já respondendo.
4. Conferir de fora: o endereço abre a página (200, cadeado válido) e qualquer outro caminho dele, como `/entrar`, volta à raiz.
