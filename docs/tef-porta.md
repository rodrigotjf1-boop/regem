# A porta do TEF — o que cada rota aceita

Rodada 13 da auditoria do Financeiro (01/12/2026), achados FIN-R13-01 e FIN-R13-02 e a varredura da classe: **a API aceitava o que a
tela e o agente nunca mandam**. Cada rota do TEF lê o corpo (e a consulta) por `backend/src/modules/tef/porta-do-tef.ts`: só os campos
que quem chama manda de fato, cada um com a regra exata; o resto é recusado **antes de qualquer gravação**, com o código e o motivo.

Quem manda:

- **PDV**: `frontend/src/app/pdv/page.tsx` pelo `frontend/src/lib/api.ts`.
- **Painel**: `frontend/src/app/tef/page.tsx`, em Financeiro › TEF / maquininha.
- **Agente**: `backend/scripts/tef-worker.mjs`, no servidor da loja.

Os testes estão em `backend/src/modules/tef/tef-porta-pg.spec.ts`, salvo onde outro arquivo é indicado.

## `POST /tef/pagamentos` — criar a cobrança

O PDV manda `{ valor, forma, chave }`.

| Campo | Quem manda | Regra da API | Recusa | Teste |
|---|---|---|---|---|
| `valor` | PDV: número `centavos / 100` | Decidido em **centavos** (`Math.round(v*100)`, tolerância de 1e-6 de centavo): número finito que representa centavos exatos, de pelo menos 1 centavo e até R$ 999.999,99. Nada é arredondado calado. Antes (até a rodada 13), o "maior que zero" vinha antes do arredondamento, e um positivo abaixo de 1 centavo gravava R$ 0,00 (**FIN-R14-03**). R$ 0,01 passa. | 400 `TEF_VALOR_INVALIDO` | "criar" › valor negativo, zero, em texto, com 3 casas, acima do teto; "FIN-R14-03" › 0,004, 0,001, 0,000000001, 1e-7 (400), 0,01 e 45,90 (passam) |
| `forma` | PDV: `credito`, `debito` ou `pix` (`formaDaMaquininha`) | Exata. Antes, a inválida ou ausente virava crédito sem aviso. | 400 `TEF_FORMA_INVALIDA` | "criar" › forma inválida, forma ausente |
| `chave` | PDV: `<venda>:p<parte>:<tentativa>` | Sem a parcela (ou sem chave): a tela antiga. A chave que já existe devolve a mesma cobrança. | 409 `TEF_TELA_ANTIGA` | `tef-venda-r5-pg.spec.ts` › "FIN-R12 (I1)" |
| `parcelas` | ninguém | Ausente vale 1. No crédito, inteiro de 1 a `PARCELAS_MAXIMAS_NO_CREDITO`, que é 1 porque o PDV não parcela (a mesma regra dos dois lados, V74). Débito e Pix: só 1. Antes, `Number(x) \|\| 1` aceitava -3 e 999. | 400 `TEF_PARCELAS_INVALIDAS` | "criar" › -3, 999, 1,5, em texto, crédito em 2, débito em 2 |
| `unidadeId` | ninguém (a loja sai do terminal) | Uuid de uma loja viva desta empresa (V86). Com terminal, tem de ser a loja dele. | 400 `TEF_LOJA_INVALIDA` | "criar" › não é uuid, de outra empresa, apagada, diferente da do terminal |
| `comandaId` | ninguém (só o PDV antigo mandava) | Com a chave da parcela, a linha nasceria com a venda A e a comanda B (**FIN-R13-02**). Sem a chave da parcela, é a tela antiga. A inserção grava `comanda_id` nulo sempre; a venda se liga depois, pelo vínculo condicional. | 409 `TEF_COMANDA_NA_CRIACAO` ou 409 `TEF_TELA_ANTIGA` | "FIN-R13-02" (comanda que existe e que não existe) |
| `usarAnterior`, `anterioresConferidas` | a aba da rodada 11 | A tela antiga. | 409 `TEF_TELA_ANTIGA` | "criar" › a resposta do operador da aba antiga |
| qualquer outro campo | ninguém | — | 400 `TEF_CAMPO_NAO_ACEITO` | "criar" › campo de fora |
| corpo que não é objeto | ninguém | — | 400 `TEF_CORPO_INVALIDO` | "criar" › corpo que não é objeto |

## As outras rotas

| Rota | Campo | Quem manda | Regra da API | Recusa | Teste |
|---|---|---|---|---|---|
| `GET /tef/pagamentos` | — | painel | Sem parâmetros. A cobrança sem venda apta vem sempre (rodada 12). | — | `tef-venda-r5-pg.spec.ts` › "FIN-R12 (I5)" |
| `GET /tef/pagamentos/chave/:chave` | `:chave` | PDV | O formato da chave da cobrança. | 400 | `tef-maquininha-pg.spec.ts` › "FIN-R3-01" |
| `GET /tef/pagamentos/:id` | `:id` | PDV | Uuid. Antes, um texto chegava ao banco e voltava 500. | 400 `TEF_ID_INVALIDO` | "consulta: id que não é uuid" |
| `POST /tef/pagamentos/:id/vincular` | `comandaId` | PDV: `{ comandaId }` | Uuid de uma comanda desta empresa. O vínculo é condicional à chave da venda (rodada 12). | 400 / 404 / 409 | `tef-venda-filial-pg.spec.ts`; "vincular" |
| | outro campo, `:id` | ninguém | — | 400 `TEF_CAMPO_NAO_ACEITO` / `TEF_ID_INVALIDO` | "vincular: campo de fora", "id que não é uuid" |
| `POST /tef/pagamentos/:id/cancelar` | `soPendente` | PDV: `true` (tempo esgotado); painel: `{}` | Booleano de verdade. Antes, "true" em texto caía no cancelamento MANUAL. | 400 `TEF_CAMPO_INVALIDO` | "cancelar: soPendente em texto" |
| | (a cobrança sem venda) | — | **FIN-R13-01**: só o gestor cancela. Com `soPendente`, volta `cancelado: false` e `semVenda: true`, sem gravar. O manual de quem não é gestor é 403. A regra também na instrução (V43). A pendente moderna segue saindo pelo tempo esgotado e pelo operador. | 403 | "FIN-R13-01 (a)", "(b)", "(controle)" |
| | outro campo, `:id` | ninguém | — | 400 | "cancelar: campo de fora", "id" |
| `POST /tef/pagamentos/:id/simular` | `status` | painel (gestor): `aprovado` ou `negado` | Exato. Antes, qualquer outro virava "aprovado". | 400 `TEF_STATUS_INVALIDO` | "simular: situação desconhecida", "sem situação" |
| | (o provedor da cobrança) | — | Só a cobrança do provedor de teste (`mock`). A de verdade só recebe o resultado da maquininha. | 409 `TEF_SIMULADOR_SO_TESTE` | "simular" › provedor de verdade |
| | `nsu` e outros campos | ninguém | Antes, o NSU vinha do corpo. | 400 `TEF_CAMPO_NAO_ACEITO` | "simular: NSU no corpo" |
| `GET /tef/config/pdv`, `GET /tef/config` | — | PDV e painel | Sem corpo. | — | — |
| `PUT /tef/config` | `ativo` | painel: `{ ativo }` | Booleano (V15), obrigatório. | 400 | "configuração" › sem ativo, ativo que não é booleano |
| | `unidadeId` | ninguém | Loja viva desta empresa (V86). | 400 `TEF_LOJA_INVALIDA` | "configuração" › loja de outra empresa, apagada |
| | `provedor`, `terminalId` | ninguém: são da DISTRIBUIÇÃO | Antes, o provedor era ignorado e o terminal era GRAVADO. | 400 `TEF_CONFIG_DA_DISTRIBUICAO` | "configuração" › provedor, terminal; `tef-maquininha-pg.spec.ts` › "FIN-R2-30" |
| | outro campo | ninguém | — | 400 `TEF_CAMPO_NAO_ACEITO` | "configuração" › campo de fora |
| `GET /tef/pendentes` | `lote` | agente novo: `randomUUID()`; o antigo não manda | AUSENTE é o agente antigo. Presente: formato `[A-Za-z0-9_-]{8,64}`, inclusive o vazio ou só com espaços (`?lote=`), que é 400 antes de gravar (**FIN-R14-04**: o vazio caía no caminho do agente antigo, movia uma moderna para "processando" sem lote e a repetição voltava vazia). Antes, o inválido também caía calado no caminho do agente antigo. | 400 `TEF_LOTE_INVALIDO` | "agente" › lote curto, lote com caractere de fora; "FIN-R14-04" › vazio, só espaços, ausente e válido |
| | outra chave na consulta | ninguém | — | 400 `TEF_CAMPO_NAO_ACEITO` | "agente" › campo de fora na consulta |
| | (a reserva) | — | **FIN-R13-01**: nunca pega a sem venda (`chave_venda is not null` no `where`, V84) e nunca mais de 50 por leitura. A volta das reservas não confirmadas de OUTRO lote (2 min) devolve a sem venda a `pendente`, e ela segue fora da reserva. | — | "FIN-R13-01 (c)", "agente" › o teto; "FIN-R13-01 parcial" › a volta de outro lote |
| | (a RELEITURA do mesmo lote) | agente: o mesmo `?lote=` depois da resposta perdida | **FIN-R13-01 parcial (rodada 14, o lote retomado)**: a API antiga reservou a sem venda e ninguém confirmou. A releitura devolve o lote original, **sem a sem venda que ninguém confirmou** (`reserva_confirmada_em` nula). Ela fica `processando`, a loja segue parada e o gestor cancela. A já confirmada antes volta como sempre. | — | "FIN-R13-01 parcial (o LOTE RETOMADO)", nas duas versões do agente |
| `POST /tef/lote/:lote/recebido` | `ids` | agente: os ids da reserva | Lista de uuids, até 100. Antes, o inválido era tirado calado e a lista cortada. | 400 `TEF_CAMPO_INVALIDO` / `TEF_ID_INVALIDO` | "agente" › não é lista, id que não é uuid, mais de 100 |
| | (a PRIMEIRA confirmação de uma sem venda) | — | **FIN-R13-01 parcial**: a sem venda que ninguém confirmou não é confirmada (é a confirmação que a manda ao pinpad). A decisão e a gravação ficam numa transação, com as linhas travadas, e a regra também no `where` (V43). Nada confirmado no pedido. A já confirmada segue confirmada (a repetição do agente). | 409 `TEF_COBRANCA_SEM_VENDA` (com a lista) | "FIN-R13-01 parcial (o LOTE RETOMADO)" |
| | outro campo | ninguém | — | 400 `TEF_CAMPO_NAO_ACEITO` | "agente" › campo de fora |
| `POST /tef/:id/resultado` | `status` | agente: `aprovado` ou `negado` | **Exato no significado** (V20). Antes, qualquer outro virava "negado" e liberava. | 400 `TEF_STATUS_INVALIDO` | "agente" › situação desconhecida, em maiúsculas, sem situação, corpo que não é objeto; "agente ANTIGO" › `erro` |
| | `nsu` | agente novo: texto; agente antigo: o que o provedor devolveu (talvez número) | **Tolerante na forma**: o número vira texto e o longo é cortado em 64. **Não é obrigatório** na aprovação: recusar o registro de uma aprovação real é pior que aceitá-la sem NSU (o painel mostra sem NSU). | — (nunca recusa) | "agente ANTIGO" › NSU em número, aprovação sem NSU |
| | `autorizacao`, `bandeira` | agente: texto (o antigo: talvez número) | O número vira texto e o longo é cortado em 64. | — | "agente ANTIGO" › autorização em número |
| | `mensagem` | agente: texto | Cortada em 1.000 caracteres, não recusada. O agente novo já manda só o começo. | — | "agente ANTIGO" › mensagem longa |
| | outro campo | agente novo: nenhum (`camposDoResultado`); **agente ANTIGO: o resultado cru do provedor** | **Ignorado**: não grava e não dá 400. Só os NOMES vão ao log local (`TefService`). Motivo: o agente é copiado à mão no PC da loja (não vai no `.exe` nem no `.zip`) e toda versão dele vale. A loja que recebesse o `.zip` sem a cópia nova teria a aprovação real recusada e ficaria parada em `TEF_COBRANCA_EM_CURSO`. | — | "agente ANTIGO" › 2 campos a mais: só os 5 gravados, a aprovação liga normalmente; "o fluxo do agente passa" |
| | (a sem venda pendente) | — | **FIN-R13-01**: ninguém a mandou ao pinpad. Vale também na instrução. A sem venda já `processando` recebe o resultado real: o agente com o comprovante de antes o entrega sem chamar o provedor de novo (rodada 14, confirmada ou não). | 409 `TEF_COBRANCA_SEM_VENDA` | "FIN-R13-01 (c)"; "FIN-R13-01 parcial (controle)" |
| | (o REENVIO do mesmo comprovante) | agente: o resultado que a API não confirmou, repetido | A mesma resposta repetida devolve a linha, sem erro (FIN-R2-26). Os DOIS lados são comparados com a MESMA normalização (`textoNormalizado`: aparado, cortado em 64 e aparado de novo, V74). Assim é reconhecido o reenvio do NSU que a API ANTIGA gravou cru, com espaços no fim ou 65 caracteres (**FIN-R14-02**; antes dava 400 e ia à conciliação manual). A normalização é **idempotente** — normalizar o já gravado dá o mesmo (**FIN-R15-01**: o corte de um NSU longo que terminava em espaço gravava "…63 + espaço" e o reenvio do mesmo comprovante dava 400). Comprovantes realmente diferentes seguem recusados. | 400 "não está pendente" (o diferente) | "FIN-R14-02" e "FIN-R15-01", nas duas versões do agente |
| | `:id` | agente | Uuid. | 400 `TEF_ID_INVALIDO` | "agente" › id que não é uuid |

As outras rotas do agente (`GET /tef/pendentes` e `POST /tef/lote/:lote/recebido`) foram conferidas contra TODAS as versões do
`tef-worker.mjs` no histórico (a9378ec9, 75b4764d, e324c18f, 2f20319a, 8d07d14b e a da main):

- `pendentes`: as antigas não mandam nada; as do lote mandam `?lote=<randomUUID()>`.
- `recebido`: só as do lote chamam, sempre com `{ ids }` em uuids da própria reserva.

As duas regras acima passam para todas as versões.

## Loja com servidor ligado, pela nuvem (M-L1, auditoria do Edge, 08/12/2026)

Na nuvem, com o servidor da loja ligado, toda rota de ESCRITA desta porta responde 409 `TEF_PELO_SERVIDOR_DA_LOJA` ("Esta loja tem
servidor local: o TEF é feito pelo servidor da loja (abra o Regem pela rede da loja).").

- **Quais rotas:** `POST /tef/pagamentos`, `POST /tef/pagamentos/:id/vincular`, `/:id/cancelar`, `/:id/simular`, `GET /tef/pendentes`,
  `POST /tef/lote/:lote/recebido` e `POST /tef/:id/resultado`.
- **Qual loja decide:** a da cobrança (`edgeAtivo`). Na criação, vale a loja do terminal; no agente, a dele; sem loja, a empresa inteira.
- **Em que momento:** depois da leitura do corpo (400) e do 404 da cobrança, e antes de qualquer gravação.
- **O que segue igual:** as leituras e o `PUT /tef/config` (a configuração desce). No servidor da loja e na loja sem servidor, nada muda.
- **Por quê:** o `pagamento_tef` só SOBE da loja. O que a nuvem gravava ficava só nela, e a mudança seguinte da loja passava por cima.

A tela Financeiro › TEF / maquininha mostra a frase no aviso. Código: `backend/src/modules/tef/servidor-da-loja.ts`. Teste:
`backend/src/modules/tef/tef-servidor-da-loja-pg.spec.ts`.

## Os fluxos que têm de passar

Rodam no mesmo spec, como controle:

- **PDV e painel**: criar, repetir, consultar por id e por chave, receber o resultado, ligar a comanda, cancelar pela espera, listar, ligar o TEF e cancelar pelo gestor.
- **Agente novo**: os corpos que o próprio `tef-worker.mjs` monta, inclusive com o provedor devolvendo o NSU em número e campos a mais, entram na API.
- **Agente ANTIGO**: o resultado cru do provedor (NSU e autorização em número e 2 campos a mais) é aceito, grava só os 5 campos e a aprovação liga à venda dela.

Os dois passam no código antigo e no novo.

O `frontend/scripts/check-balcao.mjs` › "FIN-R13" confere o outro lado (V74): o corpo da criação no PDV tem só os campos que a porta
aceita, sem `parcelas` nem `comandaId`.
