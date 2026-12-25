# Paridade local ↔ nuvem — mapa das tabelas

> **Princípio (decisão do dono, 19/09/2026):** o banco da loja e o da nuvem têm de estar
> sincronizados. Há dado que nasce na nuvem e desce, e dado que nasce na loja e sobe. Com
> paridade, perder o computador não é perder dado — o servidor local existe pela agilidade
> (impressoras, ponto, PDVs conversando na LAN, menos carga na API da nuvem) e para operar
> quando a internet cai, não para ser um depósito exclusivo.
>
> **Regra de decisão** desta página, nesta ordem:
> 1. contém segredo, credencial, telemetria, licença ou dado de outra loja → **só-nuvem**;
> 2. é fila/estado da máquina ou valor recalculável → **descartável**;
> 3. o resto é dado de negócio da loja e **tem de sincronizar** — `desce`, `sobe` ou `ambos`.
>
> Levantado por varredura do código em 19/09/2026 (`origin/main` = `8867838`), com o banco
> do servidor local montado do zero a partir das migrations (`EDGE_MODE=true`): **146
> tabelas com `tenant_id`**, das quais 43 sobem hoje.

## 1. Como a trava funciona (já implementada)

`sync-daemon.mjs --pendencias` (e o `--descarregar`, que o instalador roda antes de apagar
o banco) varre o banco local e exige que **toda** tabela com `tenant_id` e pelo menos uma
linha esteja em uma destas situações:

| Situação | Onde está declarada | Efeito |
|---|---|---|
| Sobe para a nuvem | `PUSH_TABLES` (`backend/edge/sync-daemon.mjs`) | o `--descarregar` acabou de enviar |
| Volta da nuvem | `VOLTA_DA_NUVEM` (idem) | apagar é seguro: o pull rebaixa |
| Descartável | `DESCARTAVEL` (idem) | fila/estado da máquina ou recalculável |
| Dona é a nuvem | `SO_NUVEM` (idem) | a cópia local, se existe, é só para a consulta não quebrar |
| Legado sem uso | `LEGADO_SEM_USO` (idem) | tabela das migrations de fundação que nenhum código usa |

Qualquer outra tabela com dado **bloqueia o apagamento** (código de saída 3) e é listada
pelo nome. A regra é propositalmente ao contrário de uma lista de proibidas: **tabela nova
que ninguém classificou trava a reinstalação em vez de ser apagada em silêncio.**
Guardado por `backend/src/modules/sync/pendencias-wipe.spec.ts`.

**"Acabou de enviar" não é "está na nuvem" (EDGE-R3-01, auditoria do edge, rodada 3, 29/11/2026).** O envio anda por um
cursor de data (e de id nas tabelas sem a coluna): a linha gravada com data ANTERIOR ao cursor — uma transação longa que
confirmou depois de outra mais nova já ter subido, o relógio do Windows que voltou, o id aleatório menor num banco antigo —
nunca subia, e a descarga saía 0. Antes de liberar, o `--descarregar` faz a **conferência final pelo id**: para cada tabela
que sobe, manda à nuvem (`POST /sync/conferir-envio`, só nuvem, pelo token do servidor da loja, só a empresa dele) os ids da
página e a versão de cada um (a coluna do cursor, em milissegundo, como o envio a mandou); a nuvem devolve os que não tem ou
tem mais velhos (a linha que ela apagou — exclusão registrada — não falta). O que falta sobe de novo pelo envio de sempre
(o pai que falta vai para o reenvio, a recusa vai para a fila — os dois travam a limpeza); falta numa tabela que espera a
reconciliação de colunas trava (código 2); a nuvem sem a rota, ou a resposta incompleta, sai 1 (o banco fica). As exclusões
da loja (`sync_exclusao`) entram TODAS, com a linha alvo de cada uma (EDGE-R3-01, rodada 4, 30/11/2026 — a rodada 3 cortava
em 25 dias e a de 26 dias que o cursor pulou ficava de fora): a nuvem decide pelo alvo — a exclusão que está lá não volta
(nunca aplicada duas vezes); a que não está volta só se a linha ainda existe lá (nunca perdida, mesmo depois dos 30 dias da
retenção); a linha criada lá DEPOIS da exclusão é uma recriação e fica. A nuvem antiga (sem `porAlvo` na resposta) só decide
pelo id: a exclusão de mais de 25 dias que ela diz faltar não se prova e a descarga sai 1. Guardado por
`backend/src/modules/sync/descarga-r3.spec.ts`, `edge-r4-sync.spec.ts` e, contra o `SyncService` de verdade, por
`reinstalacao-simulada.spec.ts` e `edge-r4-sync.spec.ts`.

**A exclusão que desce tira da fila a cópia que esperava o pai (EDGE-R4-01, rodada 4).** A linha que chega antes do pai fica
na `sync_fila` ('orfao'; depois de 20 ciclos, 'descartado'). A exclusão dela que desce depois apagava só na tabela de destino
(zero linhas) e a cópia continuava na fila: quando o pai chegava, a loja INSERIA a linha já excluída (o pagamento de R$ 17).
Agora o `aplicarExclusoes` tira da fila, na mesma transação do cursor, as cópias da mesma linha (id, tabela, empresa) de versão
igual ou anterior à exclusão; a mais nova (recriação posterior) fica. Guardado por `edge-r4-sync.spec.ts`.

## 2. Classificação

### 2.1 Já sincronizam (43 tabelas)

Ver `backend/src/modules/sync/sync-config.ts`. Não repetidas aqui.

### 2.2 Descartáveis — apagar não perde informação

| Tabela | Por quê |
|---|---|
| `impressao_job` | Fila de impressão **desta** máquina, com reserva por lease. Descer de volta faria a impressora repetir pedido antigo e quebraria a guarda anti-reimpressão. |
| `impressao_edge_feito` | Marcador anti-reprocessamento local. Não tem `id` nem `tenant_id`. Se viesse de fora, marcaria como impressa uma comanda que nunca saiu. |
| `impressora_status` | Estado de operação da impressora (última impressão, falhas seguidas). A própria migration 269 declara que não entra no sync. |
| `sync_marcador` | Infraestrutura do próprio sincronismo. Sincronizá-lo corromperia o pull (o marcador de um lado sobrescreveria o do outro). |
| `edge_status` | Telemetria de frota; no banco da loja a tabela existe vazia. |
| `sync_exclusao` | Aviso de exclusão; sobe e é consumido. |
| `cardapio_senha_seq` | Contador de senha do canal online, só usado na nuvem. Sem uso para pedido novo desde 25/12/2026: o pedido do cardápio tem um número só, o do Regem (`pedido_externo.numero`). |
| `senha_contador` | **Gerador de sequência com trava.** Sincronizar por última-escrita-vence faria o contador andar para trás e a loja emitir senha duplicada. Ver §4. |
| `estoque_snapshot` | Derivado de `movimento_estoque` + custo médio, que já sincronizam. Ver §4. |
| `no_local` | Tabela morta (o conceito virou `equipamento` tipo `servidor_local`). |

### 2.3 Só-nuvem — nunca descem (regra de distribuição)

`api_client`, `webhook_subscription` (guardam segredo), `integracao`, `integracao_token`
(credencial de marketplace/gateway/n8n), `ativacao`, `revenda`, `reautorizacao_edge`,
`cadastro_pendente` (licença, 2º fator, anti-clone), `edge_heartbeat` (telemetria de frota),
`suporte_sessao` (console de distribuição), `campanha`, `campanha_envio`, `marketing_optout`,
`whatsapp_template`, `whatsapp_numero` (credencial Meta), `cliente_otp` (segredo de login),
`cliente_link`, `cardapio_evento`, `pedido_notificacao`, `bot_atendimento` e as onze
`entregador_*` (o app do entregador fala com a nuvem pela internet, não com a LAN da loja).

`relacionamento_config` e `relacionamento_envio` (mig 356, Onda 3 — as automáticas de Delivery › Marketing): os ajustes
das automáticas e o que cada uma separou e mandou (a trava "uma mensagem por vencimento" é o índice único). A migration é
`-- @cloud-only` e o WhatsApp e o cardápio moram na nuvem; estão em `SO_NUVEM` só para o `--pendencias` não travar se uma
instalação antiga tiver a tabela.

`cliente_aniversario` e `cupom_regra` (mig 357, Onda 3 — o aniversário): o dia e o mês do cliente com quando e por quem
foram informados (a proteção contra troca de data), e as regras de cupom que o `cupom` não guarda (o cupom PESSOAL das
automáticas e o "só aniversariantes"). À parte de `cliente` e de `cupom` de propósito: o `cliente` sincroniza por linha
inteira nos dois sentidos (a cópia da loja apagaria a data gravada na nuvem) e o `cupom` desce para a loja (coluna nova
pediria a migration da loja — ERR-029). O cadastro de clientes (Delivery › Clientes), o cardápio e o robô moram na nuvem:
`@cloud-only`, em `SO_NUVEM`.

`integracao_token_loja` (mig 295, trilha C): token de integração POR LOJA (Liame), guardado só
em hash. A migration é `-- @cloud-only` (o servidor da loja pula o arquivo), então a tabela nunca
existe no banco da loja — não entra no `sync-config.ts` nem nas listas do `sync-daemon.mjs`, e o
teste de cobertura (`pendencias-wipe.spec.ts`), que varre o schema do servidor da loja, não a vê.
O módulo que a usa (`IntegracaoApiModule`) não sobe no servidor da loja.

`integracao_versao`, `integracao_mudanca` e `integracao_carga` (mig 296, trilha C, C1c): versão e
cursor das vendas lidas pela API de integração, a fila de mudanças que os gatilhos anotam e o
controle da carga inicial. Também `-- @cloud-only`: não existem no banco da loja, não entram no
`sync-config.ts` nem nas listas do `sync-daemon.mjs`. Os gatilhos que as alimentam (em
`pedido_externo`, `comanda`, `comanda_item` e `cliente`) também só existem na nuvem — disparam
inclusive quando o push da loja aplica a linha, sem mudar nada do que o sync grava. O índice
`pedido_externo(comanda_id)` (mig 297) é só da nuvem.

`pedido_origem` (mig 299, trilha C, C3a/PR4): de onde veio o pedido do cardápio (link de anúncio),
gravada na nuvem logo depois do pedido online. `-- @cloud-only`: não existe no banco da loja e não
entra no `sync-config.ts` nem nas listas do `sync-daemon.mjs` — o pedido online nasce na nuvem e o
`CardapioModule` não sobe na loja. Sem FK para `pedido_externo`; o job diário da nuvem apaga os
códigos de clique aos 90 dias e a origem de pedido que não existe mais.

`integracao_cupom`, `integracao_idempotencia` e `integracao_carga_cupom` (mig 298, trilha C, C1c/PR3):
a marca do cupom criado pela API de integração (o Liame só desativa o que ele criou), a
`Idempotency-Key` das escritas (24 h) e o controle da carga inicial dos cupons. `-- @cloud-only`: não
existem no banco da loja e não entram no `sync-config.ts` nem nas listas do `sync-daemon.mjs`. Os
gatilhos novos em `cupom` e `cupom_uso` (versão e lápide da API) também só existem na nuvem —
disparam inclusive quando o push da loja apaga um uso pelo `sync_exclusao`, sem mudar nada do que o
sync grava. **O cupom criado pela API é um `cupom` como outro qualquer:** nasce na nuvem, sem coluna
nova, e DESCE para os servidores das lojas da empresa pelo sync de sempre (`cupom` desce, sem filtro
de loja; a desativação desce pelo carimbo `updated_at`).

`integracao_carga_janela` (mig 302, RegemCast), `integracao_autorizacao` (mig 303, autorização pela
loja), `integracao_webhook` (mig 304, avisos), `integracao_retrato_mudanca` e `integracao_retrato_marca`
(mig 316, avisos do Farol), `integracao_ligacao` (mig 329, Hub DMS F3: a ligação do DMS ID, a mesma
linha do token da loja) e `integracao_limite` (mig 333, Hub DMS F3-8: a contagem por minuto de cada acesso,
UNLOGGED): também `-- @cloud-only`, pelo mesmo motivo — a API de integração e a
autorização pela loja não sobem no servidor da loja. Não existem no banco da loja e não entram no
`sync-config.ts` nem nas listas do `sync-daemon.mjs`.

### 2.4 Entraram no sincronismo (migrations 272/273)

Passaram a sincronizar, com a coluna de data e os gatilhos que faltavam: `nota_fiscal` (sobe), `tarefa_def`, `checklist`, `checklist_item`, `pop`, `documento_controlado`, `ciencia`, `vistoria`, `ocorrencia`, `ponto_ajuste`, `guia`, `guia_passo`, `comunicado`, `comunicado_leitura`, as três de clima, `escala_regra`, `dia_especial`, `entitlement`, `janela_pico`, `contador`, `funcao_setor`, `colaborador_funcao`, `modulo_ativacao`, `categoria_item`, `item_fornecedor`, `item_conversao`, `forma_pagamento`, `comanda_pagamento`, `ordem_producao`, `mesa`, `alerta_estoque`, `produto_sugestao`, `produto_faixa_preco`, as quatro de destino de produção, `kds_cor_config`, `tef_config`, `pagamento_tef` (sobe), `cupom`, `cupom_uso`, `encomenda_regra_sinal`, `encomenda_recorrencia`, `banner`, `acerto_subpdv`, `pedido_manutencao` e `atendimento_chamado`.

**Ainda bloqueia a reinstalação:** nada — mas a afirmação anterior de que `fiscal_config` era "o último caso" estava ERRADA. Ao varrer o schema REAL do servidor local (e não o de dev, que tem forma de nuvem) apareceram mais cinco tabelas com `tenant_id` fora de toda lista: `ponto_fechamento` — que uma loja com a folha do mês fechada tem preenchida — e quatro herdadas das migrations de fundação que nunca foram usadas (`ausencia`, `equipe`, `equipe_membro`, `colaborador_unidade`). O fechamento de ponto virou só-nuvem (o cron e a rota ganharam guarda: no local ele fecharia o mês sobre a janela de espelho, ~60 dias) e as quatro entraram em `LEGADO_SEM_USO`. O que faltava era um teste que perguntasse "e as tabelas de verdade, estão TODAS classificadas?" — agora existe, em `pendencias-wipe.spec.ts`. O caso do `fiscal_config` foi resolvido na mig 278 (§4.1): ela desce da nuvem, `nota_fiscal` passou a voltar e o contador da numeração (`fiscal_serie`) é por ponto de emissão, descartável e auto-recuperável. Os demais saíram nas migs 272 a 277: cashback e fidelidade (§3), endereço e frete por bairro (§4.6), e tarefa e escala (§4.5).

### 2.4.1 O cadastro da loja sobe, com travas (fase 3B, 23/10/2026)

Pedido do dono de 22–23/10: as mudanças de configuração feitas no servidor da loja não chegavam à nuvem. Ele decidiu:
"sobe também, com travas". Três PRs:

- **#722 — exclusão vinda da loja.** A exclusão que vem do servidor da loja só vale em tabela de mão dupla
  (`TABELAS_EXCLUIVEIS_PELA_LOJA`). Antes, o apaga-e-insere dos vínculos e o perfil removido na loja apagavam a linha da
  nuvem, e essa exclusão descia para as outras lojas (ERR-292).
- **#723 — configuração de linha única.** `delivery_config`, `tef_config`, `kds_cor_config` e `entitlement` passaram a
  nascer com o id da chave (mig 339). Com id aleatório, a linha da mesma chave criada dos dois lados era recusada para
  sempre (ERR-293).
- **#724 — cadastro nos dois sentidos.** Passam de `desce` para `ambos`, entram na lista de envio do daemon e ficam em
  `TABELAS_CADASTRO_DA_LOJA`:
  - `unidade`, `setor`, `funcao`, `perfil_acesso`, `colaborador`, `turno` e `etiqueta`;
  - `kds_alerta_config` e `tipo_ocorrencia`;
  - `ficha_tecnica`, `ficha_ingrediente`, `produto_variacao` e `produto_combo_item`;
  - os vínculos `funcao_setor` e `colaborador_funcao`.

**Travas da nuvem no push** (`travasDoCadastro`). Da loja, a nuvem NÃO aceita:
- nível de presidente;
- `pode_nuvem` (fica o da nuvem);
- mudança no registro do presidente;
- colaborador bloqueado ou desligado voltando a ativo;
- loja nova ou apagada;
- desfazer a exclusão lógica feita na nuvem;
- exclusão de perfil, colaborador ou função do presidente, ou de loja.

**Continuam só descendo:**
- `empresa`, `modulo_ativacao` e `fiscal_config` — no servidor da loja, a rota de gravação é `@CloudOnly` e a tela fica
  só leitura;
- `bot_regra`, `feriado`, `cupom`, `encomenda_*`, `banner`, `pedido_logistica` e `pedido_chegada` (o "Cheguei" da retirada, mig 354; filtrada pela loja) — só a nuvem escreve nelas.
- `colaborador_regra_trabalho` (mig 577, 15/12/2026): o sinal do domingo a cada 2 semanas das empregadas (CLT, art. 386), que a
  nuvem deriva do sexo dos dados pessoais e grava junto — a escala do servidor da loja lê o sinal sem ter os dados. Uma linha
  por pessoa (o `id` é o da pessoa), inteira em toda loja (cadastro, sem filtro de loja). Os dados pessoais
  (`colaborador_dados_pessoais`, mig 576) são só-nuvem (`SO_NUVEM`) e nunca descem.

### 2.5 Fila de trabalho — referência completa

> As linhas marcadas como feitas em §2.4 já entraram (migrations 272/273). O restante segue valendo.

Esta é a lista de trabalho. "Migration" indica o que falta para a tabela **poder** entrar no
sincronismo — quase sempre uma coluna de data que sirva de marca-d'água.

| Tabela | Direção | Migration necessária | Por que importa |
|---|---|---|---|
| `nota_fiscal` | **ambos** (mig 278; era `sobe`) | `updated_at` + gatilho | NFC-e. Sobe porque a guarda de 5 anos morava num PC sem backup; **volta** porque a reinstalação apagava o arquivo fiscal da loja e porque é dela que o contador da numeração se recupera num banco novo. Loja e nuvem emitem em séries diferentes, então as duas pontas nunca disputam a mesma linha. |
| `tarefa_def`, `tarefa_instancia` | ambos | — (ver §4) | Tarefa delegada na gestão e executada na ponta. |
| `checklist`, `checklist_item`, `pop` | ambos | gatilho de exclusão em `checklist_item` | Item apagado ressuscita sem o gatilho. |
| `escala_alocacao` | ambos | — | Escala planejada na gestão, presença marcada na loja. |
| `escala_regra` | ambos | gatilho de carimbo | Sem ele, edição futura some do delta. |
| `dia_especial` | ambos | `updated_at` + gatilho | Só tem data de criação: edição e exclusão nunca sincronizariam. |
| `vistoria`, `ocorrencia` | ambos | — | Nascem na ponta e no fechamento de caixa. |
| `ponto_ajuste` | ambos | — | Abono/atestado é ato de gestão que o espelho local precisa ver. |
| `documento_controlado`, `ciencia` | ambos | `created_at` em `ciencia` | Ciência é prova de treinamento. |
| `guia`, `guia_passo` | ambos | gatilho de exclusão em `guia_passo` | Regravado por apagar e reinserir. |
| `comunicado`, `comunicado_leitura` | ambos | `updated_at` / `created_at` | Despublicar e fixar não chegam do outro lado. |
| `clima_pesquisa`, `clima_resposta`, `clima_participacao` | ambos | `updated_at` / `created_at` | A participação é a trava de voto duplo. Resposta é anônima por desenho. |
| `entitlement`, `janela_pico` | ambos | — | Toggles e configuração de pico, editados dos dois lados. |
| `funcao_setor`, `colaborador_funcao` | desce | gatilho de exclusão | Vínculo removido ressuscita sem o gatilho. |
| `modulo_ativacao` | desce | — | O edge precisa ler para cortar acesso offline, mas nunca escrever (senão reativa por última-escrita o que a nuvem desligou). |
| `item_fornecedor`, `categoria_item`, `item_conversao` | ambos | gatilho de exclusão; carimbo | Cadastro de insumo; sem conversão, o recebimento calcula quantidade errada. |
| `forma_pagamento` | ambos | `updated_at` + gatilho | É cadastro-mãe do caixa; hoje loja e nuvem têm listas diferentes. |
| `comanda_pagamento` | ambos (append) | — | Sem ela, o Financeiro na nuvem não vê como a conta foi dividida. |
| `ordem_producao` | ambos | carimbo/exclusão | Documento de produção que muda de estado. |
| `mesa` | ambos | `updated_at` + gatilho | A nuvem vê a comanda, mas não a mesa que a agrupa. |
| `alerta_estoque` | ambos | `updated_at` | Alerta resolvido na loja fica aberto para sempre na nuvem. |
| `produto_sugestao`, `produto_faixa_preco` | ambos | cursor (faixa não tem data nenhuma) | Sem a faixa, o PDV local cobra preço cheio no atacado. |
| `produto_destino_producao`, `setor_destino_producao`, `complemento_destino_producao`, `opcao_destino_producao` | ambos | incluir `kds` no filtro de `equipamento` (ver §4) | Roteamento de impressão e KDS. |
| `kds_cor_config`, `tef_config` | ambos | gatilho | Configuração espelhada, como impressora e cupom. |
| `pagamento_tef` | sobe | `updated_at` | Comprovante (NSU/autorização) nascido no terminal da loja. |
| `fiscal_config` | **desce** (mig 278) | gatilho + cursor | Configuração do emitente (CNPJ, IE, endereço, CSC, série de cada origem): master na nuvem. `proximo_numero` ficou como histórico — o contador vivo é `fiscal_serie`, por origem, e **não** sincroniza. Ver §4.1 e `docs/cupom-fiscal.md`. |
| `fiscal_serie` | **não sincroniza** (descartável) | — | Contador da numeração DESTE ponto de emissão. Sincronizar o número por última-escrita faria a sequência andar para trás e repetir chave de acesso. Num banco novo se refaz do maior número já emitido na série. |
| `cupom`, `cupom_uso` | desce / ambos | `updated_at`; gatilho de exclusão | Hoje o PDV local nem consegue validar cupom, e o estorno feito na loja não devolve o uso. |
| `encomenda_regra_sinal`, `encomenda_recorrencia` | desce | `updated_at` na recorrência | A loja precisa cobrar o sinal e produzir a assinatura. |
| `banner` | desce | gatilho de exclusão | Só importa se o edge servir cardápio/totem. |
| `cliente_endereco` | ambos | `updated_at` + rota no edge (ver §4) | Sem ela, o atendente redigita o endereço a cada pedido. |
| `cardapio_bairro` | ambos | tabela **sem data nenhuma** | Sem internet, o frete por bairro não é recalculado: cobrança errada, silenciosa. |
| `acerto_subpdv` | ambos | gatilho recomendado | Dinheiro pendente do garçom. |
| `pedido_manutencao` | ambos | gatilho recomendado | Nasce na loja; o C&O delega na nuvem, e a delegação não volta. |
| `contador` | ambos | gatilho recomendado | Cadastro do contabilista (destino do relatório de ponto). |
| `cashback_saldo`, `cashback_movimento`, `cashback_vale`, `fidelidade_cliente`, `fidelidade_ponto`, `fidelidade_resgate` | ambos | `updated_at` em 4 delas | **É dinheiro do cliente.** Ver §3. |
| `cashback_plano`, `cashback_produto_valor`, `fidelidade_plano` | desce | `updated_at` | Plano criado na loja não existe para o cliente; editado na nuvem não chega à loja. |
| `colaborador_unidade`, `equipe`, `equipe_membro`, `ausencia` | desce | cursor em duas delas | Tabelas da fundação, hoje sem nenhum código que escreva. |
| `ponto_fechamento` | desce | guarda para o cálculo só rodar na nuvem | Ver §4. |
| `atendimento_chamado` | ambos | `atualizado_em` | Nasce na nuvem e é resolvido na loja; o "resolvido" não volta. |

## 3. Dinheiro do cliente — cashback e fidelidade (RESOLVIDO na mig 274)

> **Feito em 20/09/2026.** As nove tabelas passaram a sincronizar e o saldo virou CACHE: ele é
> recalculado por gatilho a partir do extrato, que só anexa e não tem conflito. Número
> sincronizado por última-escrita-vence faria um crédito apagar o outro.
>
> - `cashback_movimento`, `cashback_vale`, `cashback_plano`, `cashback_produto_valor`,
>   `fidelidade_plano`, `fidelidade_ponto`, `fidelidade_resgate` e a nova `fidelidade_ajuste`: sincronizam.
> - `cashback_saldo` e `fidelidade_cliente`: **não** sincronizam — são recalculados.
> - O **ajuste manual de pontos** virou lançamento próprio (`fidelidade_ajuste`): antes era
>   escrito direto no número, não aparecia em lugar nenhum e sumiria no recálculo.
> - **Medido na produção antes de aplicar:** 2.428 saldos, 1 divergência real (R$ 3,06 de um crédito
>   apagado por gravação concorrente) e o resto poeira de ponto flutuante. A migration corrige de uma vez.
> - Dois defeitos que o gatilho criaria foram corrigidos junto: o serviço somava o crédito
>   de novo depois do gatilho (R$ 10 viravam R$ 20) e o prêmio saía um ponto antes da meta.

### 3.1 O diagnóstico que levou a isso


O crédito de cashback acontece **nos dois lados** (o painel de delivery roda no servidor
local), mas o **débito só existe na nuvem** (cardápio online). Como nenhuma das nove tabelas
sincroniza:

1. o cashback creditado num pedido atendido na loja **não existe** para o cliente — ele nunca
   consegue gastar, e os relatórios da loja e da nuvem divergem;
2. o **estorno** de um pedido cancelado na loja não chega à nuvem: o cliente fica com o
   cashback de um pedido cancelado e pode gastá-lo;
3. um prêmio marcado como usado de um lado continua disponível do outro — **uso duplo**;
4. plano de fidelidade criado no servidor local nunca aparece para o cliente, sem erro nenhum.

**Ressalva de desenho:** `cashback_saldo` é saldo materializado. Sincronizá-lo por
última-escrita-vence faz um crédito sobrescrever o outro. O caminho correto é sincronizar
`cashback_movimento` como razão (append-only, igual ao estoque) e **recalcular** o saldo.

## 4. Decisões que precisam do dono antes da implementação

1. **`fiscal_config.proximo_numero`** — **RESOLVIDO na mig 278: série por origem.** Era um
   contador único para a nuvem e a loja; com o link caído os dois andavam a mesma sequência
   às cegas e emitiam notas com o mesmo número — a mesma chave de acesso, rejeitada por
   duplicidade. Agora cada ponto de emissão tem a própria série (`fiscal_serie`, `origem` =
   'loja' | 'nuvem'), o que o Ajuste SINIEF 19/16, cl. 4ª, §1º permite sem comunicar ao
   Fisco. O contador **não** sincroniza (cada lado é dono do seu) e se refaz sozinho a
   partir do maior número já emitido na série — por isso `nota_fiscal` passou a **voltar**
   da nuvem, e não só subir. `fiscal_config` passou a **descer**: sem ela a loja não tinha
   CNPJ, endereço nem CSC para montar o cupom. Detalhe e base legal em `docs/cupom-fiscal.md`.
2. **`senha_contador`** — **RESOLVIDO na mig 275: prefixo por origem** (balcão `B-12`, delivery
   `D-07`). Cada origem numera a própria sequência, então não há nada a coordenar entre a loja
   e a nuvem — a duplicidade fica impossível por construção, inclusive com a internet caída
   (era exatamente quando acontecia: o PDV seguia no balcão e a nuvem assumia o delivery após
   3 minutos, e os dois chegavam ao mesmo número). O contador passou a ser por (empresa, loja,
   origem) e `comanda`/`producao_pedido` guardam de onde veio a senha; o contador em si segue
   fora do sincronismo, porque é sequência de máquina.
3. **`ponto_fechamento`** — o cron mensal roda nos dois lados, sem guarda. No servidor local
   ele calcularia sobre a janela de espelho (60 dias) e produziria um fechamento incompleto
   que venceria por última-escrita. Precisa de guarda antes de qualquer sincronismo.
4. **`estoque_snapshot`** — recalculável, mas o custo médio usado é o atual, não o da data.
   Ou aceita-se divergência de custo histórico, ou a tabela passa a descer da nuvem.
5. **`tarefa_instancia` e `escala_alocacao`** — **RESOLVIDO na mig 277.** As duas são
   materializadas por rotina, e a rotina roda nos dois lados: com `id` aleatório, cada lado
   criava a mesma tarefa do mesmo dia com um id diferente e o sincronismo, que casa linha por
   id, duplicaria em vez de conciliar. Agora o **id nasce da chave de negócio** (definição +
   loja + dia; loja + dia + turno + pessoa — a mesma conta em SQL e no código), então os dois
   lados chegam à mesma linha. Uma chave única parcial (ignora excluídas e vagas em aberto)
   barra a duplicata que venha por outro caminho, e a migration **aborta com mensagem clara**
   se encontrar duplicata já existente no banco.
6. **`cliente_endereco` e `cardapio_bairro`** — **RESOLVIDO na mig 276.** As duas passaram a
   sincronizar **e** a busca por telefone ganhou rota no módulo do Delivery, que é servido no
   servidor local (o módulo de clientes só existe na nuvem: a tela levava 404 e o erro era
   engolido em silêncio). Agora o atendente digita o telefone e vêm nome e endereços mesmo sem
   internet, e o frete por bairro volta a ser recalculado na loja — antes o pedido corrigido
   saía com a taxa antiga ou zero.
7. **`ativacao`** — o plano contratado é lido no edge, mas a tabela nunca é populada, então
   **o plano não limita nada na loja**. Ela não deve descer (carrega segredo): o certo é
   descer um derivado (lista de módulos do plano) junto com `empresa`.
8. **Volume** — com a paridade, a loja passa a guardar mais coisa. Recomendo o padrão do
   mercado: **a loja mantém os últimos meses de movimento, a nuvem guarda o histórico
   inteiro** (já existe a janela de espelho, `mirror_dias`).
9. **Filtro de `equipamento`** — o filtro atual exclui o tipo `kds`. Sincronizar as tabelas de
   destino de produção sem incluir `kds` mataria cada linha por chave estrangeira no outro
   lado.

## 5. Achados laterais (fora do sincronismo)

- `cadastro_pendente` é só-nuvem, mas três rotas públicas de cadastro não são marcadas como
  tal: um POST contra o servidor local devolve erro 500 (tabela inexistente).
- `integracao_token` estava declarada no schema, mas **nenhuma migration a cria** e nenhum
  código a usa. **Resolvido na trilha C (mig 295):** a declaração e as 3 chamadas mortas do front
  saíram; o token por loja vive na tabela nova `integracao_token_loja` (§2.3). O nome antigo não
  é reaproveitado — a tabela pode existir na nuvem com as colunas velhas. Conferir na nuvem
  (`select to_regclass('public.integracao_token')`); se existir vazia, `drop` numa migration futura.
  O `sync-daemon.mjs` ainda cita `integracao_token` em `SO_NUVEM` (inócuo; sai quando houver `.exe`
  por outro motivo).
- O botão "revogar acesso do suporte" não tem efeito quando acionado no servidor local: a
  tabela existe vazia lá.
