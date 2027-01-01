# O Regem na IA do dono — a porta, para quem vai testar a segurança dela

A porta deixa a IA que o dono já usa (Claude ou ChatGPT) **consultar** o Regem: vendas, pedidos, estoque e contas a pagar. Ela não muda, não paga e
não aprova nada. Está pronta e **fechada**: só abre com `IA_DO_DONO=1` no serviço da nuvem, e isso só depois do teste de invasão feito por gente de
fora (D-AG-58). O desenho é o `mockups/regem-ia-do-dono.html`; o código, `backend/src/modules/ia-do-dono`; as tabelas, a migration 655, só na nuvem.

Este documento diz o que existe, o que é recusado e por quê, e os limites. Não tem endereço de loja, conta nem segredo: a empresa de teste e os
acessos dela vão por fora, com quem contratar o teste.

## Como funciona

1. O presidente liga, em Configurações › Aplicativos conectados › A sua IA: escolhe a IA, a pessoa (ele ou um gerente) e os assuntos, e assina com o
   PIN de aprovação. O Regem mostra **uma vez** o endereço da ligação, que tem um código sorteado de 32 bytes.
2. A pessoa cola o endereço na IA dela. A IA lê os metadados e abre a página `/autorizar-ia` do Regem.
3. Com a conta dela aberta no Regem, a pessoa vê qual IA pede e o que ela vai poder ler, e autoriza.
4. A IA troca o código por um acesso de 1 hora e uma renovação, e passa a consultar.

A ligação vale 90 dias (30, 90 ou 180, à escolha do presidente) e só o presidente renova. Desligar vale na hora, também para o acesso já emitido.

## As rotas

Sem a chave, **todas** respondem 404, com o mesmo corpo de uma rota que não existe, antes do limitador e de qualquer guarda. No servidor da loja elas
nunca existem.

### Sem sessão do Regem (quem chama é o servidor da IA)

| Rota | O que faz | Limite por IP |
|---|---|---|
| `GET /.well-known/oauth-protected-resource/api/v1/conector/:codigo` | Os metadados do recurso (RFC 9728). Iguais para a ligação que existe e para a que não existe | 300 por minuto |
| `GET /.well-known/oauth-authorization-server/api/v1/conector` | Os metadados de quem autoriza (RFC 8414) | 300 por minuto |
| `POST /api/v1/conector/token` | Troca o código, ou a renovação, por um acesso. Só como formulário | 120 por minuto |
| `POST /api/v1/conector/:codigo` | A conversa do MCP: abrir, descobrir, listar e chamar uma consulta | 600 por minuto |
| `GET` e `DELETE /api/v1/conector/:codigo` | 405: a porta não guarda conversa | 600 por minuto |

### Com a sessão da pessoa (`/api/v1/ia-do-dono`)

O quadro, "O que ela leu", ligar, mudar os assuntos, renovar, religar, desligar, os ajustes, o pedido do gerente e as duas da página de autorizar
(`autorizar/ler` e `autorizar`). A sessão, o nível e a permissão são conferidos no servidor em cada uma. Ligar, mudar, renovar e religar são só do
presidente e pedem o PIN de aprovação, que trava depois de erros seguidos. Desligar não pede PIN: parar nunca é difícil. O gerente vê só a ligação
dele e pode pedir uma.

## O que é recusado, e por quê

**Na autorização**

- Cliente, endereço de volta, recurso, desafio e permissão são comparados **inteiros** com uma lista fechada no código. Nada é buscado na rede: o
  documento do cliente não é lido, e não há cadastro de cliente novo.
- Só PKCE com S256. Só a permissão `consultar`, que é a única que existe.
- Só a dona da ligação autoriza, com a conta dela. A ligação de outra empresa, a desligada e a que não existe recebem a mesma recusa.
- Um pedido que não confere nunca vira endereço de saída: a página mostra a recusa e fica no Regem.
- O código vale 5 minutos e uma apresentação, também quando o resto não confere. Usado duas vezes, os acessos caem e a ligação para.
- A renovação vale 30 dias e uma vez. Repetida, os acessos que nasceram com ela caem.

**Na porta**

- Sem acesso, com um acesso vencido, de outra ligação ou encerrado, a resposta é sempre a mesma: 401. O cabeçalho `WWW-Authenticate` leva o endereço
  dos metadados, como a especificação obriga; ele repete o endereço que foi chamado e não diz se a ligação existe.
- Página de outro site: 403, pela origem que o navegador manda. O acesso só vale no cabeçalho `Authorization`.
- Corpo acima de 64 KB, versão do protocolo que a porta não fala, cabeçalho que não bate com o corpo e mais de um pedido por vez: recusados.
- Consulta, campo ou valor fora da lista: recusado com o motivo, sem ler nada. O que a IA escreveu não volta na resposta nem vai para o registro.

**No que sai**

- A pessoa da ligação é conferida **a cada consulta**: quem saiu, foi rebaixado, perdeu a permissão ou mudou de loja perde o acesso na hora. A ligação
  do gerente só vê a loja dele.
- Cada consulta tem a lista dos campos que podem sair, e a resposta com um campo a mais é barrada antes de ir.
- Nunca saem: dado de cliente, salário e dado da equipe, texto escrito por outra pessoa, o nome de quem recebe uma conta, a venda do iFood, senha, PIN
  e chave. A venda da 99 só sai se o presidente ligar, com o PIN. Para o gerente, também ficam de fora aluguel, seguro e imposto. A resposta diz o que
  ficou de fora.
- Nome de produto e de loja é dado da loja: vai numa linha só, sem endereço de página nem sinal de marcação, cortado em 60 letras.
- A conta da equipe é reconhecida pelo nome e pela categoria que a loja escreveu. A que escapar sai como qualquer conta: valor, vencimento e situação,
  sem nome. É um limite conhecido.

## Os limites

- **Consultas:** 60 por hora em cada ligação (30, 60 ou 120, à escolha do presidente). Toda chamada conta, também a recusada. A que passa do limite
  para a ligação antes de ler, inclusive com muitas ao mesmo tempo, e só o presidente religa.
- **Por consulta:** até 31 dias e até 200 linhas.
- **Guardado:** o banco tem só a impressão (SHA-256) do código da ligação, do código de autorização, do acesso e da renovação. O log não leva
  endereço com código, e a trilha de auditoria não leva nenhum deles.
- **"O que ela leu":** cada consulta, com o que saiu e o que ficou de fora, por 90 dias. O acesso que só venceu (o dia a dia da renovação) fica no log
  do servidor, não no registro.

## O que vale olhar

A separação entre empresas e entre lojas; o que acontece depois de desligar, vencer, rebaixar ou trocar a loja da pessoa; o limite com consultas ao
mesmo tempo; o texto de terceiros que chega no nome de um produto; e a página de autorizar, que se abre por um endereço que outra pessoa pode mandar.

As provas de hoje estão em `backend/src/modules/ia-do-dono/*spec.ts` e rodam a cada envio, com o aplicativo inteiro e um banco de verdade. Elas não
substituem o teste de fora.

## A especificação seguida

Páginas oficiais lidas em 31/12/2026. Mudou uma delas, a porta se confere de novo antes de abrir.

- MCP, revisão 2026-07-28 (`https://modelcontextprotocol.io/specification/2026-07-28/`): autorização, transporte por HTTP, versões, descoberta e
  consultas. As versões de 2025 (03-26, 06-18 e 11-25) também são atendidas.
- RFC 6749 e 7636 (o código e o PKCE), 8414 e 9728 (os metadados), 8707 (o recurso) e 9207 (quem emitiu, na volta).
- Claude: `https://claude.com/docs/connectors/building/authentication`. ChatGPT: `https://developers.openai.com/apps-sdk/build/auth`. Os identificadores
  e os endereços de volta de cada um estão em `backend/src/modules/ia-do-dono/enderecos.ts`. Outra IA só entra depois de conferida, nesse arquivo.

## Abrir

1. O teste de fora aprovado, e o que ele achar corrigido.
2. Conferir de novo as páginas acima.
3. `IA_DO_DONO=1` no serviço da API na nuvem. Fechar é tirar a variável: todas as rotas voltam a responder 404, e nenhuma ligação se perde.
