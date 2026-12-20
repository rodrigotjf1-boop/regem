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
# NEXT_PUBLIC_* é embutido no bundle no BUILD — precisa estar presente aqui.
ARG NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
# Chave do Google Maps (mapa da loja + geocodificação). Passar como build arg.
ARG NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
ENV NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=$NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
# WhatsApp de suporte (landing/planos) e URL do instalador do servidor local.
ARG NEXT_PUBLIC_WHATSAPP_SUPORTE
ENV NEXT_PUBLIC_WHATSAPP_SUPORTE=$NEXT_PUBLIC_WHATSAPP_SUPORTE
ARG NEXT_PUBLIC_EDGE_INSTALLER_URL
ENV NEXT_PUBLIC_EDGE_INSTALLER_URL=$NEXT_PUBLIC_EDGE_INSTALLER_URL
RUN npm run build

# ---- runtime (Next.js standalone) ----
FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
WORKDIR /app
ENV NODE_ENV=production
# Necessário para o server standalone aceitar conexões do proxy do Dokploy.
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
# O servidor roda como o usuário sem privilégio da imagem (`node`), como o do backend: sem isto ele rodava como root
# (avaliação de segurança de 16/11/2026). A pasta e os arquivos são dele, para o Next gravar o que precisar em
# `.next/cache`; a porta 3000 não pede privilégio.
RUN chown node:node /app
# O npm que vem na base só serve para montar: na imagem que vai para o ar ele é peça a mais, sem uso.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-*
USER node
COPY --chown=node:node --from=build /app/.next/standalone ./
COPY --chown=node:node --from=build /app/.next/static ./.next/static
COPY --chown=node:node --from=build /app/public ./public
EXPOSE 3000
CMD ["node", "server.js"]
