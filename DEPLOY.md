# Deploy do Regem — documento obsoleto ⚠️

> **Este runbook está OBSOLETO.** Ele descrevia um deploy antigo em
> **Vercel + Render**, que não é mais usado. Foi mantido só para não quebrar links.

O deploy **real e atual** do Regem é:

- **Frontend + Backend:** Dokploy na VPS da Hostinger em Campinas/SP (serviços `regem-api` e `regem-web`, Docker) — desde 04/12/2026; antes, EasyPanel
- **Banco:** Supabase
- **Auto-deploy:** por Watch Paths — push em `main` que toca `backend/**` sobe a API, `frontend/**` sobe a tela; push só de documentação não implanta nada (CI verde antes do merge)

👉 **Siga [`DEPLOY-DOKPLOY.md`](DEPLOY-DOKPLOY.md)** (fonte da verdade do deploy)
e as regras em [`CLAUDE.md`](CLAUDE.md).

O edge (servidor local on-premise) tem seu próprio fluxo de publicação/atualização —
ver [`backend/edge/`](backend/edge/) e a documentação de distribuição em [`docs/`](docs/).
