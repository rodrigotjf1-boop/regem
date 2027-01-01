# Separação por empresa dentro do banco (Row-Level Security)

> Status: **as etapas E1 a E3 estão prontas, com a empresa de teste usada na nuvem, e a medida da E4 passou** (31/12/2026). O
> caminho vale só para as empresas que a variável `RLS_EMPRESAS` lista (AG0, A18; decisão D-AG-57: por etapas, com teste em
> cada uma). Objetivo: o filtro por empresa que o código faz em toda consulta ganha uma segunda conferência, no próprio banco.

## Contexto

O app conecta pelo pooler da Supabase em **modo transação** (Supavisor). Nesse modo, uma variável de sessão (`SET`) não
gruda entre comandos: a empresa só pode ser fixada **dentro de uma transação**, com `set_config('app.tenant', …, true)`.

## Como funciona

1. **Uma variável liga o caminho:** `RLS_EMPRESAS`, as empresas que passam por ele, ids separados por vírgula, ou `*` para
   todas. Voltar uma empresa é tirá-la da lista. No servidor da loja o caminho não existe: é uma empresa só, e o banco
   dela não tem o papel.
2. **O interceptador** [`rls.interceptor.ts`](../backend/src/auth/rls.interceptor.ts) põe a empresa do token no contexto
   do pedido (um `AsyncLocalStorage`) quando ela está na lista. Ele **não abre transação**: nenhuma transação fica
   aberta pelo pedido inteiro, e a chamada à IA, à Meta ou ao iFood nunca acontece com transação aberta (V167). A rota da
   distribuição (`DistribuidorGuard`) fica sempre no caminho de sempre: ela age sobre outras empresas com o token da dela.
3. **O proxy do DRIZZLE** [`drizzle.module.ts`](../backend/src/db/drizzle.module.ts) manda a consulta do pedido com a
   empresa no contexto para o db da separação, e todo o resto (rotinas, console da distribuição, sync do servidor
   da loja, webhooks, portas de aparelho, guardas) para o db de sempre. Nenhum serviço muda.
4. **O pool com a empresa** [`pool-com-empresa.ts`](../backend/src/db/pool-com-empresa.ts) entra no banco com o **login de
   sempre** e, dentro da transação de cada consulta, fixa a empresa e assume o papel `regem_rls`
   (`set_config('role', …, true)`, o jeito do PostgREST). Não há senha a mais, nem um segundo grupo de conexões no pooler:
   - a consulta solta vai **numa ida só** (desde a E2): o `set_config` e a consulta no mesmo lote do protocolo
     estendido, com um `Sync` só no fim. Tudo o que vem antes do `Sync` é uma transação implícita: a empresa e o papel
     valem para a consulta e acabam com ela, e a falha da consulta desfaz o lote inteiro. A consulta com nome preparado,
     com mais de um comando no texto (o protocolo estendido não aceita), que abre ou fecha transação ou que lê em páginas
     vai pelo jeito da E1: `begin; set_config(...)` numa ida, a consulta e o `commit`;
   - a transação do Drizzle (`db.transaction`) recebe o `set_config` na mesma ida do `begin` dela;
   - sem a empresa no contexto, a consulta recusa **antes** de pegar a conexão (nunca roda sem a empresa, e a recusa
     nunca deixa uma conexão emprestada);
   - se o papel não pode ser assumido (a migration não rodou naquele banco), o começo do lote falha e a consulta não roda:
     nunca segue sem a separação;
   - a empresa e o papel valem só até o fim do lote ou o `commit`: a próxima entrega da mesma conexão não herda a anterior.
5. **As regras** estão na migration 615 (abaixo). A 191, de um desenho anterior que não chegou a ser usado, deu lugar a ela.

A prova está em [`barreira-por-empresa.spec.ts`](../backend/src/db/barreira-por-empresa.spec.ts) (a migration de verdade
num banco à parte e as varreduras do código), [`pool-com-empresa-pg.spec.ts`](../backend/src/db/pool-com-empresa-pg.spec.ts)
e [`rls.interceptor.spec.ts`](../backend/src/auth/rls.interceptor.spec.ts).

## As regras de cada tabela (migration 615)

A função `public.barreira_por_empresa()` põe a regra do papel `regem_rls` em cada tabela que ainda não tem:

| Tabela | O que o pedido da empresa pode |
|---|---|
| Com `tenant_id` | Ler e gravar só as linhas dela. A linha sem empresa não aparece |
| `empresa` | Ler e mudar a própria linha (criar e apagar empresa é da distribuição) |
| `ibpt_versao`, `ibpt_aliquota`, `quem_cobra` | Ler a da distribuição (sem empresa) e a própria; mudar só a própria |
| `clima_municipio_dia`, `edge_release`, `mister_instrucao_troca`, `pulso_boletim`, `pulso_evento`, `vencimento_regra` | Só ler: é conteúdo da distribuição que toda loja vê |
| `senha_tentativa`, `sessao_encerrada`, `integracao_pedido` | Só os comandos que as portas usam |
| As demais sem `tenant_id` | Nada: são da distribuição |

A tabela sem regra ou fechada responde **erro de permissão (42501)**, nunca uma lista vazia calada.

### Tabela nova

A migration que cria tabela termina com este bloco (no servidor da loja a função não existe, por isso a pergunta antes):

```sql
do $$ begin
  if to_regprocedure('public.barreira_por_empresa(text,text)') is not null then
    perform public.barreira_por_empresa();
  end if;
end $$;
```

- Com `tenant_id`, a regra sai sozinha.
- Sem `tenant_id`, decida: ela é da distribuição (fica fechada e entra na lista `FECHADAS` de
  `barreira-por-empresa.spec.ts`, com os arquivos que a usam) ou o pedido de uma loja precisa dela (a migration cria a
  regra `to regem_rls` e o `grant` antes do bloco; a função não toca em tabela que já tem regra do papel).

A varredura do teste reprova a migration sem o bloco e a tabela sem decisão.

### Quem lê fora da empresa do pedido

Algumas conferências olham de propósito as outras empresas: o e-mail de entrada e o código do equipamento, únicos no
sistema; a loja de um canal já ligada a outra empresa; o certificado e o número da DMS. No caminho com a empresa o banco
só mostra as linhas dela, e a conferência passaria sempre. Elas usam:

- `foraDaEmpresa(db, executor, fn)`: no caminho, `fn` roda na conexão de sempre; fora dele nada muda, roda com o executor
  de quem chamou (a transação dele, se houver);
- `dbForaDaEmpresa(db)`: o db do serviço que é inteiro da distribuição, mesmo chamado no pedido de uma loja.

A varredura do teste reprova a comparação com outra empresa sem a saída e a tabela fechada usada num arquivo novo.

## As etapas

| Etapa | O que faz | Muda a produção? |
|---|---|---|
| **E1** | O mecanismo acima, desligado | Não |
| **E2** | O laboratório (abaixo): o app inteiro pelo caminho novo num banco como o do CI, as gravações de dinheiro, documento e pessoa, toda rota GET sem parâmetro e a latência medida; a consulta solta numa ida só. **Feita em 19/12/2026, portão aprovado** | Não |
| **E3** | O papel `regem_rls`, a migration 615 com as regras, as saídas explícitas no código e a variável só com uma empresa de teste. **Código feito em 23/12/2026** (relatório abaixo); a empresa de teste usada na nuvem em 31/12/2026, sem nenhuma recusa | Só a empresa de teste, depois da variável |
| **E4** | A loja piloto e depois todas (`RLS_EMPRESAS`). **Medida com o volume de uma loja em 31/12/2026, portão aprovado** (relatório e roteiro abaixo) | Sim, por empresa |
| **E5** | As rotinas e o sync por empresa, uma área por vez | Sim, por área |

O portão entre uma etapa e a seguinte: o pedido sem piora maior que 10% no p95 e nenhuma falha de permissão aberta.

O que vale para qualquer código novo no caminho com a empresa:

- **O que o pedido dispara e fica vivo depois dele.** O contexto da empresa é herdado por tudo o que o pedido inicia:
  um cache preguiçoso (`this.x ??= this.carregar()`), um `setInterval` ou um aviso de evento iniciados dentro de um
  pedido passariam a rodar para sempre com a empresa daquele primeiro pedido. Cada um desses pontos começa por
  `semEmpresaNoBanco(...)` (de `pool-com-empresa.ts`).
- **Quem entra com a empresa no token mas age sobre mais de uma.** O caminho sai do `tenantId` do token. A rota da
  distribuição já fica fora; outra que precise ver outra empresa usa `foraDaEmpresa`.
- **`this.db` dentro de `db.transaction`.** Fora a regra de sempre (tudo pelo `tx`), no caminho com a empresa a consulta
  solta de dentro da transação pega OUTRA conexão do mesmo pool; o tamanho dele segue o do pool de sempre.

Antes da E4 (a loja piloto), medir com o banco grande: com a regra ligada, o Postgres só usa no índice a condição cuja
função é marcada como segura contra vazamento (`leakproof`). As de igualdade e de intervalo comuns são; o índice por
expressão (`coalesce(unidade_id, …)`, `upper(codigo)`, `lower(usuario)`) passa a valer só pela parte do `tenant_id`. Com
poucas linhas por empresa não se nota.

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

## Relatório da E3 (24/12/2026)

O mesmo laboratório da E2, agora com o papel e as regras **de verdade** (a migration 615 aplicada junto com todas as outras num
banco local vazio) e a API assumindo o papel dentro da transação da consulta.

### O que deu

| Item | Resultado |
|---|---|
| Rotas GET chamadas | 511 (de 658; as 147 com parâmetro ficam para as suítes de cada área) |
| Mesma resposta nos dois caminhos | 496 |
| Instáveis (mudam entre as duas rodadas **sem** a separação) | 15, as da porta de integração: não são do caminho |
| Situação diferente / erro 5xx só com a separação | 0 / 0 |
| Leitura que dependia de linha de outra empresa | 0 |
| Recusa do banco (permissão, regra) | 0 |
| Consulta sem a empresa dentro de um pedido com ela | 0 |
| Assistente e as 13 gravações | 2xx em todas, nos dois caminhos |
| Leituras não repetidas (travam, gravam ou mexem em algo) | 16 |

### O tempo

Com 2 ms de ida simulada em cada consulta, em 302 pedidos de cada lado:

| | p50 | p95 |
|---|---|---|
| sem a separação | 31,5 ms | 124,6 ms |
| com a separação | 31,4 ms | 123,4 ms |

A razão por rota ficou em 1,00 no p50 e 1,04 no p95, e as idas extras por pedido em 0 no p50 e no p95. **Portão aprovado**: a
piora no p95 fica abaixo de 10% e não há recusa aberta. Os limites da medida são os mesmos da E2.

### A função nas tabelas

Num banco com o esquema inteiro (416 tabelas), a primeira passada pôs 393 regras em 391 tabelas em 0,28 s; a segunda, sem nada a
fazer, levou 10 ms.

### Na nuvem

A migration 615 foi aplicada em 24/12/2026, com a loja fechada: as quatro linhas da conferência vieram com `ok = true` e nenhuma
tabela estava ocupada. Nada mudou na API: ninguém usa o papel até o passo 2 do roteiro.

### Medir de novo

```bash
# um banco local vazio, com todas as migrations como na nuvem (apply-all-local.mjs sem EDGE_MODE), e depois:
LAB_RLS_URL=postgres://…/regem_lab LAB_RLS_SAIDA=/caminho/relatorio.json LAB_RLS_ATRASOS=0,2,5 \
  npm test -- src/db/laboratorio-rls.lab.spec.ts --runInBand --forceExit
```

O laboratório recusa um banco que não seja local nem chamado `regem_…`. `LAB_RLS_ATRASOS` vazio deixa só as respostas e as
recusas, sem a medida do tempo. `LAB_RLS_VOLUME=1` enche a empresa de teste com o volume de uma loja com cinco meses de uso (`4`
= quatro vezes isso) e explica cada leitura nos dois caminhos; `LAB_RLS_VEZES=5` repete mais vezes a medida do tempo.

## Relatório da E4 (31/12/2026)

O laboratório da E3 media com poucas linhas por tabela: provava as respostas e as recusas, não o plano que o banco escolhe numa
tabela cheia. Com a regra ligada, o Postgres só leva ao índice a condição cuja função é segura para isso; uma consulta que hoje
acha as linhas pelo índice poderia passar a ler a tabela inteira. A medida da E4 enche a empresa com dado inventado
(`laboratorio-rls-volume.teste-spec.ts`) e compara, leitura por leitura, quantos blocos o banco toca sem e com a separação: é a conta que não
depende do relógio.

### O que deu

| Item | Volume de uma loja (20 mil vendas) | Quatro vezes isso (80 mil) |
|---|---|---|
| Rotas GET chamadas | 735 | 735 |
| Mesma resposta nos dois caminhos | 714 | 714 |
| Instáveis (mudam também **sem** a separação) | 21 | 21 |
| Situação diferente, erro 5xx só com a separação, recusa do banco, leitura fora da empresa | 0 | 0 |
| Assistente e as 13 gravações | 2xx em todas | 2xx em todas |
| Leituras explicadas nos dois caminhos | 864 | 864 |
| Blocos lidos, sem → com | 164 mil → 152 mil | 694 mil → 674 mil |
| Leituras que tocam bem mais blocos com a separação | 1 | 3 |
| p95, sem → com (sem distância do banco) | 24,2 → 21,9 ms | 160,8 → 176,4 ms (+9,7%) |
| p95, sem → com (2 ms de ida em cada consulta) | 172,4 → 173,4 ms (+0,6%) | não medido |
| Soma de todas as rotas | 20.269 → 20.112 ms (−0,8%) | 11.970 → 12.297 ms (+2,7%) |

A soma do volume de uma loja é a da medida com 2 ms de ida; a de quatro vezes, sem distância. **Portão aprovado**: nenhuma
recusa e o p95 abaixo de 10% nas duas.

- **As leituras que pioram** são as três somas de `GET /estoque/cmv` (movimento × insumo × custo da loja): de 18 para 136 blocos no
  volume de uma loja e de 153 para 509 no maior, sempre abaixo de 5 ms. As junções delas não levam a empresa; levá-las é
  a correção, se um dia pesar.
- **A primeira rodada deu +10,7% no p95 com 2 ms de ida**, com três repetições: o p95 é o tempo de UMA rota, e o relógio do
  Windows anda de ~15 ms. Por isso a medida ganhou as repetições e a soma de todas as rotas, que não depende de uma só.
- **As idas extras por pedido** seguem em 0 no p50 e no p95; as 17 de uma rota são o limite de contagem já descrito na E2.

O que a medida não cobre: as rotas com parâmetro (as suítes de cada área), vários pedidos ao mesmo tempo e a distância de verdade
entre a API e o banco. É o que a semana de observação da loja piloto responde.

## Roteiro da E4 (reversível)

1. Com a loja fechada, pôr a empresa da loja piloto em `RLS_EMPRESAS`, separada por vírgula da que já está lá, e fazer o Deploy.
   O log do início diz `Separação por empresa no banco: caminho pronto`.
2. Por uma semana, conferir todo dia a telemetria e o log da API: nenhuma linha nova com `42501` nem `SemEmpresaNoBanco`, e o
   tempo das telas igual ao da semana anterior.
3. Sem nada em aberto, trocar a lista por `*` (todas as empresas).

Para voltar uma empresa, tirá-la da lista e fazer o Deploy: muda a variável, não o código.

## Runbook da E3 (reversível)

### 1. Aplicar a migration 615 (Supabase, antes do merge)

Com a loja fechada: a regra pede a tabela inteira por um instante. O arquivo termina com a conferência, e as quatro linhas
têm de vir com `ok = true`. Se alguma tabela estava em uso, o aviso diz qual; rodar de novo completa:

```sql
select * from public.barreira_por_empresa();
```

Sem nenhuma linha, está tudo com a regra. Nada muda na API até o passo 2.

### 2. Ligar só uma empresa de teste

Uma que tenha login de pessoa: o caminho vale para o pedido de quem entrou na tela. A empresa de avaliação do atendente não
serve sozinha, porque não tem login (as rodadas dela correm como rotina, fora do caminho).

```text
Onde: Dokploy → serviço regem-api → aba Environment
RLS_EMPRESAS = <o id da empresa de teste>
Salvar → Deploy
```

O log do início diz `Separação por empresa no banco: caminho pronto`. Se disser que o papel não existe ou que falta regra
em alguma tabela, volte ao passo 1.

### 3. Conferir

Entrar com a empresa de teste e usar as telas do dia: abrir e fechar o caixa, lançar uma venda, um pedido, uma conta a
pagar, uma contagem e uma escala. No log da API, nenhuma linha com `42501` (permissão) nem `SemEmpresaNoBanco`.

### Voltar

Esvaziar `RLS_EMPRESAS` → Deploy. O papel e as regras podem ficar: o login da API tem o atalho das regras e segue como
hoje.
