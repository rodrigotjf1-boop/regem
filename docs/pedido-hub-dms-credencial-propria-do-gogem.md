# Pedido para a sessão do Regem — credencial própria do GoGeM, separada do token do servidor da loja

**De:** sessão do Hub DMS · **Em:** 14/10/2026 · **Base lida:** `origin/main` `1596664b` (conferido de novo em `bea02afe`)
**É tarefa com plano antes do código** (regra do `CLAUDE.md`): apresente o plano ao dono e espere o "pode".
**Anda junto com o GoGeM:** a parte de lá está em `C:\GoGeM\docs\pedido-hub-dms-token-do-regem-e-assinatura-mp.md`.

## O que o dono decidiu

No plano do Hub DMS, o dono escolheu (D10, 14/10/2026) **abrir já os pedidos de correção das brechas que existem hoje
nos produtos**. A do Regem foi classificada como risco médio e, no roteiro, anda junto com a F6 do hub.

## O que achei

- `backend/src/db/schema.ts`, tabela `equipamento`: `token: text('token').notNull().unique()` — o token de cada
  equipamento (KDS, ponto, servidor da loja, impressora) fica em texto puro.
- O token do equipamento `servidor_local` serve também de credencial do GoGeM: `X-Integrador: gogem`
  (`backend/src/modules/equipamento/equipamento.service.ts`, comentários das linhas 18 e 545 em `1596664b`) e
  `backend/src/modules/gogem/aviso-gogem.ts` (cabeçalho: "o GoGeM aceita UM por empresa — o do equipamento que ELE
  marcou ao chamar a nuvem com `X-Integrador: gogem`", mig 290, `credencial-gogem.ts`).
- O próprio cabeçalho do `aviso-gogem.ts` cita a ERR-108: reusar credencial de outro fim já causou erro.

## O risco

Uma credencial com dois usos. Trocar o token do servidor da loja (reinstalação, suspeita de vazamento) quebra a
integração do GoGeM, e vice-versa. E a leitura do banco entrega os dois de uma vez. Do lado do GoGeM, esse token fica
guardado sem cifra (pedido paralelo).

## A correção sugerida

1. Uma **credencial própria do GoGeM por empresa**, que não é a do equipamento: o GoGeM a usa na nuvem e o Regem a usa
   no aviso para o GoGeM. Ela segue o modelo da API de integração (`integracao_token_loja`): opaca, só o resumo
   guardado, com escopos, revogação e último uso.
2. Transição: a credencial nova e o `X-Sync-Token` + `X-Integrador` valem juntos até o GoGeM trocar; depois o
   `X-Integrador` deixa de marcar o equipamento.
3. **O que roda na rede da loja não muda:** o totem continua falando com o servidor da loja como hoje.
4. Depois de separar, guardar só o resumo do token dos equipamentos. Hoje não dá: o aviso ao GoGeM precisa do token em
   claro.

## O que conferir antes (registro de erros)

- V51 e ERR-220: "token ativo" não é "conectado a tudo". Achar quem trata o token do GoGeM como sinal de integração
  ativa (a regra "cancelamento com Regem ativo é só no Regem", o carimbo `X-Integrador` da mig 290, o envio do aviso).
- V21: tabela nova com `tenant_id` se classifica no `sync-daemon.mjs`.
- V9: migration idempotente, coluna antes do merge.

## Como provar

- A venda do totem continua chegando, e o cancelamento no Regem continua avisando o GoGeM, durante e depois da troca.
- Trocar o token do servidor da loja não derruba o GoGeM.
- Revogar a credencial do GoGeM não derruba o servidor da loja.

## Depois

Ao mesclar, informe o dono com o número do PR. A sessão do hub atualiza `C:\HubDMS\docs\trilha-paralela.md`.
