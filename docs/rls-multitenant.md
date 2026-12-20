# Separação por empresa dentro do banco (Row-Level Security)

> Status: **o mecanismo das etapas E1 e E2 está no código e desligado**, e o laboratório da E2 aprovou o portão (AG0,
> A18; decisão D-AG-57: por etapas, com teste em cada uma). Nada muda em produção enquanto as duas variáveis abaixo não
> estiverem preenchidas. Objetivo: o filtro por
> empresa que o código faz em toda consulta ganha uma segunda conferência, no próprio banco.

## Contexto

O app conecta pelo pooler da Supabase em **modo transação** (Supavisor). Nesse modo, uma variável de sessão (`SET`) não
gruda entre comandos: a empresa só pode ser fixada **dentro de uma transação**, com `set_config('app.tenant', …, true)`.

## Como funciona (E1)

1. **Duas variáveis ligam o caminho**, as duas obrigatórias:
   - `DATABASE_URL_RLS`: a conexão do papel **sem bypass** (`regem_rls`). Sem ela, o caminho nem existe — é sempre
     assim no servidor da loja.
   - `RLS_EMPRESAS`: as empresas que passam pelo caminho, ids separados por vírgula, ou `*` para todas. Voltar uma
     empresa é tirá-la da lista.
2. **O interceptador** [`rls.interceptor.ts`](../backend/src/auth/rls.interceptor.ts) põe a empresa do token no contexto
   do pedido (um `AsyncLocalStorage`) quando ela está na lista. Ele **não abre transação**: nenhuma transação fica
   aberta pelo pedido inteiro, e a chamada à IA, à Meta ou ao iFood nunca acontece com transação aberta (V167).
3. **O proxy do DRIZZLE** [`drizzle.module.ts`](../backend/src/db/drizzle.module.ts) manda a consulta do pedido com a
   empresa no contexto para o db do papel sem bypass, e todo o resto (rotinas, console da distribuição, sync do servidor
   da loja, webhooks, portas de aparelho, guardas) para o db de sempre. Nenhum serviço muda.
4. **O pool com a empresa** [`pool-com-empresa.ts`](../backend/src/db/pool-com-empresa.ts):
   - a consulta solta vai **numa ida só** (desde a E2): o `set_config` e a consulta no mesmo lote do protocolo
     estendido, com um `Sync` só no fim. Tudo o que vem antes do `Sync` é uma transação implícita: a empresa vale para a
     consulta e acaba com ela, e a falha da consulta desfaz o lote inteiro. A consulta com nome preparado, com mais de
     um comando no texto (o protocolo estendido não aceita), que abre ou fecha transação ou que lê em páginas vai pelo
     jeito da E1: `begin; set_config(...)` numa ida, a consulta e o `commit`;
   - a transação do Drizzle (`db.transaction`) recebe o `set_config` na mesma ida do `begin` dela;
   - sem a empresa no contexto, a consulta recusa **antes** de pegar a conexão (nunca roda sem a empresa, e a recusa
     nunca deixa uma conexão emprestada);
   - a empresa vale só até o fim do lote ou o `commit`: a próxima entrega da mesma conexão não herda a anterior.
5. **As políticas** (mig 191, `TO regem_rls`): `tenant_isolation` nas tabelas com `tenant_id`, `app_global_read` nas
   sem. A etapa E3 as refaz com `nullif(current_setting('app.tenant', true), '')::uuid` (a conexão que volta ao pool
   fica com a variável vazia, e `''::uuid` dá erro) e com a lista das tabelas que a tela lê sem empresa.

A prova está em [`pool-com-empresa-pg.spec.ts`](../backend/src/db/pool-com-empresa-pg.spec.ts) (Postgres, com um papel
sem bypass do próprio teste) e em [`rls.interceptor.spec.ts`](../backend/src/auth/rls.interceptor.spec.ts).

## As etapas

| Etapa | O que faz | Muda a produção? |
|---|---|---|
| **E1** | O mecanismo acima, desligado | Não |
| **E2** | O laboratório (abaixo): o app inteiro pelo caminho novo num banco como o do CI, as gravações de dinheiro, documento e pessoa, toda rota GET sem parâmetro e a latência medida; a consulta solta numa ida só. **Feita em 19/12/2026, portão aprovado** | Não |
| **E3** | O papel `regem_rls`, a mig nova das políticas e as duas variáveis, só com a empresa de avaliação na lista | Só a empresa de avaliação |
| **E4** | A loja piloto e depois todas (`RLS_EMPRESAS`) | Sim, por empresa |
| **E5** | As rotinas e o sync por empresa, uma área por vez | Sim, por área |

O portão entre a E2 e a E3: o pedido sem piora maior que 10% no p95 e nenhuma falha de permissão aberta.

As conferências da E2, antes de pôr qualquer empresa na lista:

- **O que o pedido dispara e fica vivo depois dele.** O contexto da empresa é herdado por tudo o que o pedido inicia:
  um cache preguiçoso (`this.x ??= this.carregar()`), um `setInterval` ou um aviso de evento iniciados dentro de um
  pedido passariam a rodar para sempre com a empresa daquele primeiro pedido. Cada um desses pontos começa por
  `semEmpresaNoBanco(...)` (de `pool-com-empresa.ts`); a varredura procura `setInterval`, `setTimeout` de longa
  duração, `??=` com promessa e `emit`/`@OnEvent` chamados a partir de um controlador.
- **Quem entra com a empresa no token mas age sobre mais de uma.** O caminho sai do `tenantId` do token; um perfil que
  precise ver outra empresa (suporte) não pode depender disso — confirmar que ele usa o console da distribuição, que
  fica no caminho de sempre.
- **`this.db` dentro de `db.transaction`.** Fora a regra de sempre (tudo pelo `tx`), no caminho com a empresa a consulta
  solta de dentro da transação pega OUTRA conexão do mesmo pool; o tamanho do pool do papel sem bypass segue o do
  pool de sempre.

## Relatório da E2 (19/12/2026)

### Como foi medido

O laboratório [`laboratorio-rls.lab.spec.ts`](../backend/src/db/laboratorio-rls.lab.spec.ts) (pulado no CI; roda com
`LAB_RLS_URL` = um banco local montado como o do CI, com todas as migrations, e `LAB_RLS_SAIDA` = o arquivo do relatório):

1. Cria um papel **sem bypass** só do teste (some no fim) e põe política em **todas** as tabelas, com a expressão da E3
   (`nullif(current_setting('app.tenant', true), '')::uuid`).
2. Sobe o app inteiro (o `AppModule`, com as rotinas desligadas e a rede de fora bloqueada) e cria duas empresas pelo
   cadastro de verdade. A empresa A passa pelo caminho novo; a B, pelo de sempre.
3. As duas rodam o assistente do ramo e 13 gravações de dinheiro, documento e pessoa: fornecedor, conta a pagar e o
   pagamento, conta a receber e o recebimento, pessoa, desperdício, documento, a publicação e a ciência, checklist e
   item, e a abertura do caixa de entregas.
4. Chama **toda rota GET sem parâmetro** três vezes com a empresa A — sem a separação, com ela e sem de novo —, cada vez
   com uma sessão nova. A resposta igual nas duas sem a separação e diferente com ela seria do caminho.
5. Toda leitura feita pelo caminho novo roda de novo pelo de sempre: se o de sempre devolve mais linhas, a tela
   dependia de linha de outra empresa. Ficam de fora só as leituras que travam ou mexem em algo (repeti-las por outra
   conexão esperaria a primeira).
6. Conta as idas ao banco de cada pedido e mede o tempo de cada rota nos dois caminhos (3 vezes cada, em ordem
   alternada), sem ida simulada e com uma ida simulada em cada consulta.

### O que deu

| Item | Resultado |
|---|---|
| Rotas GET chamadas | 466 (de 581; as 115 com parâmetro ficam para as suítes de cada área) |
| Mesma resposta nos dois caminhos | 452 |
| Instáveis (mudam entre as duas rodadas **sem** a separação) | 14, todas da porta de integração: não são do caminho |
| Situação diferente / erro 5xx só com a separação | 0 / 0 |
| Leitura que dependia de linha de outra empresa | 0 |
| Recusa do banco (permissão, política) | 0 |
| Consulta sem a empresa dentro de um pedido com ela | 0 |
| Assistente e as 13 gravações | 201 em todas, nos dois caminhos |
| Leituras não repetidas (travam ou mexem em algo) | 15 |

### A latência e a correção

Na primeira medida, com a consulta solta da E1 (três idas), o pedido com a separação fazia +2 idas no p50 e +12 no p95,
e com a ida simulada o p95 foi de 110 para 254 ms (+131%): **reprovado** no portão. A correção é a consulta solta numa
ida só (item 4 de "Como funciona"). Medido de novo, em duas rodadas:

| Ida simulada por consulta | p95 sem a separação | p95 com a separação | Piora no p95 |
|---|---|---|---|
| nenhuma | 16,5 ms | 17,5 ms | +6% |
| 2 ms | 110,8 ms | 111,4 ms | +0,5% |
| 5 ms | 110,6 ms | 110,3 ms | −0,3% |

As idas extras por pedido ficaram em 0 no p50 e no p95. **Portão aprovado**: a piora no p95 fica abaixo de 10% e não há
falha de permissão aberta.

Limites da medida:

- O relógio do Windows tem passo de ~15 ms, por isso 2 e 5 ms dão o mesmo tempo. A conclusão vale porque, nos dois
  casos, a ida pesa mais que o resto do pedido.
- A ida real da API ao pooler não foi medida aqui; ela só aumenta o peso de cada ida, e as idas são as mesmas.
- A contagem do caminho de sempre perde a consulta que esperou conexão: o pg-pool a atende no contexto de quem devolveu a
  conexão. Por isso a rota com muitas leituras em paralelo aparece com idas a mais no caminho novo (no máximo 14); as
  consultas são as mesmas.

### Medir de novo

```bash
# um banco local vazio, com todas as migrations (como o do CI), e depois:
LAB_RLS_URL=postgres://…/regem_lab LAB_RLS_SAIDA=/caminho/relatorio.json \
  npm test -- src/db/laboratorio-rls.lab.spec.ts --runInBand --forceExit
```

O laboratório recusa um banco que não seja local nem chamado `regem_…`.

## Runbook da E3 (encenado, reversível)

### 1. Criar o papel sem bypass (Supabase → SQL Editor)

```sql
create role regem_rls login password 'TROQUE_por_senha_forte_alfanumerica' nobypassrls;
grant usage on schema public to regem_rls;
grant select, insert, update, delete on all tables in schema public to regem_rls;
grant usage, select on all sequences in schema public to regem_rls;
alter default privileges in schema public grant select, insert, update, delete on tables to regem_rls;
alter default privileges in schema public grant usage, select on sequences to regem_rls;
```

### 2. Aplicar a migration das políticas (a da E3, depois do passo 1)

### 3. Ligar só a empresa de avaliação

```text
Onde: Dokploy → serviço regem-api → aba Environment
DATABASE_URL_RLS = a mesma conexão do pooler da DATABASE_URL, com o usuário regem_rls.<id-do-projeto> e a senha do passo 1
RLS_EMPRESAS     = <o id da empresa de avaliação>
Salvar → Deploy. A DATABASE_URL de sempre NÃO muda.
```
O log do boot diz `Separação por empresa no banco: caminho pronto`.

### Voltar

Esvaziar `RLS_EMPRESAS` (ou apagar `DATABASE_URL_RLS`) → Deploy. As políticas podem ficar: o papel da API de sempre não
as usa.
