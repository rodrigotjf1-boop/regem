# Versão EXATA do Node, igual à do CI (.github/workflows/ci.yml): a tag flutuante deixa o construtor do deploy
# reaproveitar a camada antiga do cache. 24.24.0 = a correção do boletim do Node de 07/12/2026 (e a do de
# 10/11/2026, a 24.22.3: HTTP/2, HTTP e TLS); antes, a 24.22.1 do boletim de 21/10/2026 (Brotli e as
# autoridades da eMudhra). O Node 20 saiu de suporte e não recebe correção.
# ---- build ----
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build
WORKDIR /app
# O .npmrc vai junto com o package.json, antes do npm ci: a imagem instala com a mesma política de peças do CI (script
# de instalação só o revisado no "allowScripts" do package.json; nada de git nem de endereço solto) — AG0, A45.
COPY package*.json .npmrc ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime ----
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json .npmrc ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# O npm que vem na base só serve para montar: na imagem que vai para o ar ele é peça a mais, sem uso.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
# Segurança: NÃO roda como root. O usuário 'node' (uid 1000) já existe na imagem
# oficial; na nuvem o app só lê (mídia→Supabase, dados→Postgres, logs→stdout).
USER node
# Render/Fly injetam a porta via env PORT; o app lê process.env.PORT.
EXPOSE 3000
CMD ["node", "dist/main.js"]
