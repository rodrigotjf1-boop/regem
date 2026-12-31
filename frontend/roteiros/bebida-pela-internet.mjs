// Roteiro de tela — BEBIDA ALCOÓLICA PELA INTERNET (migs 661 e 666 — `mockups/regem-lojas-nos-aplicativos.html`, AP-12 e AP-13): Cadastros ›
// Cardápio › "Bebida alcoólica", e o que o cliente vê no cardápio digital. As respostas são as do servidor (`bebida-pela-internet-simulada.mjs`),
// e a data da regra sai delas.
//
//  • Em cada largura, com CADA peça ABERTA: a aba do presidente, marcar um produto, as três escolhas com o PIN, os ajustes com a barra, cada
//    momento (já escolheu, a última semana, o último dia, e os três depois da data), a do gerente, os nomes compridos, nenhuma bebida, a leitura
//    que falhou; e, no cardápio do cliente, o aviso no produto, a bebida só para retirar no fechamento e a que saiu — sem barra para o lado, nada
//    fora da janela, nenhum texto vazando nem esmagado; o Esc fecha só o de cima.
//  • Numa largura: a escolha só sai com o PIN e com o corpo certo, campo a campo (V100, V158); o PIN errado e por criar; o que mudou no meio
//    (V141); a falha de dentro sem a frase dela e a resposta que se perdeu (V37, V142); marcar com a resposta que a pessoa via; a via do
//    entregador; depois da data, só apertar; os filtros; e quem não tem a aba.
import { umaLinha } from './comum.mjs';
import { ate, avisou, botao, esmagados, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import { A_VIA, CARDAPIO, deQuais, envios, ESCOLHER, MARCAR, menuCom, O_PIN, palco, QUADRO, R, segurar, servidor, tocar, vezes } from './bebida-pela-internet-simulada.mjs';

const PIN = '730951';
const DESENHO = R['quadro · presidente'];
const DEPOIS_SEM_ESCOLHA = R['depois · ninguém escolheu'];
const FRASE_SECRETA = R['pin · com o PIN'].frase;
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const NAO_ABRIU = 'Não consegui abrir as bebidas agora. Nada mudou.';
const RISCO = 'risco de multa, de até 10% do faturamento';
const daBebida = (nome, q = DESENHO) => q.bebidas.find((b) => b.nome === nome);
const NOMES = (q) => q.bebidas.map((b) => b.nome);
const [CAIPIRINHA, COMBO] = ['Caipirinha de limão', 'Combo do happy hour'].map((n) => daBebida(n));

/** Cada momento da regra: o quadro gravado, e o que a tela tem de dizer dele. */
const MOMENTOS = [
  ['escolher · tirar', ['Faltam 65 dias', 'Depois de 17/03, a bebida sai do cardápio digital.', 'Está guardado', 'Tirar do cardápio digital', 'Escolhido em', 'por Paulo']],
  ['escolher · só para retirar', ['Depois de 17/03, no cardápio digital a bebida é só para retirar na loja.', 'Só para retirar na loja']],
  ['quadro · na última semana', ['Faltam 5 dias', 'Você escolheu continuar vendendo.']],
  ['quadro · no último dia', ['Hoje é o último dia']],
  ['depois · ninguém escolheu', ['A regra já vale, e ninguém escolheu', `Desde 18/03/2027, tem ${RISCO}.`, 'O que fazer com a bebida', 'Tirar do cardápio digital agora']],
  ['depois · só para retirar', ['No cardápio digital, a bebida é só para retirar', 'No salão, no balcão e nos aplicativos, nada mudou.', 'O atendente só põe a bebida em pedido para retirar', 'Só para retirar', 'Falta um serviço de conferência de idade.']],
  ['depois · fora do cardápio digital', ['A bebida saiu do cardápio digital depois de 17/03', 'O atendente diz que a bebida é só na loja, e monta o resto do pedido', 'Fora do cardápio digital', 'Bebidas alcoólicas', 'Só na loja, para maiores de 18 anos.']],
];

export default async function roteiroDaBebida({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const lista = (main) => main.locator('section[aria-labelledby="bebidas-lista"]');
  const ajustes = (main) => main.locator('section[aria-labelledby="bebida-ajustes-titulo"]');
  const marcar = (main, b) => botao(lista(main), `${b.resposta ? 'Mudar' : 'Marcar'}: ${b.nome}`);
  const quantos = (main, n) => mostra(lista(main), [n], `a lista diz "${n}"`);
  const escolha = (main, nome) => main.getByRole('radio', { name: nome });
  const aba = (page, nome) => page.getByRole('button', { name: nome, exact: true });
  /** As situações do filtro, com a contagem de cada uma. */
  const fichas = async (main) => (await lista(main).getByRole('group', { name: 'Situação', exact: true }).getByRole('button').allTextContents()).map((x) => umaLinha(x)).join('|');
  const campoDoPin = (d) => d.locator('#bebida-pin');
  const desligado = (b) => ate(() => b.isDisabled());
  const vazio = (campo) => ate(async () => (await campo.inputValue()) === '');
  /** Da página até o diálogo da escolha, com o PIN pronto para digitar. */
  async function ateOPin({ page, main }, daEscolha, nome) {
    await tocar(escolha(main, daEscolha));
    await tocar(botao(main, 'Guardar a escolha'));
    const d = painel(page, nome);
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    return d;
  }
  /** O mesmo servidor, com outro quadro: a pessoa sai da aba e volta, e a tela lê de novo. */
  async function noMomento({ page, S }, nome) {
    S.quadro = typeof nome === 'string' ? R[nome] : nome;
    await aba(page, 'Opções').click();
    await sumiu(page.locator('#bebida-titulo'));
    await aba(page, 'Bebida alcoólica').click();
    await page.locator('#bebida-titulo').waitFor({ timeout: 8000 });
  }

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    await parte(async () => {
      const t = await abrir(w);
      const { page, main } = t;
      await mostra(
        main,
        [
          'Bebida alcoólica pela internet', '3 bebidas à venda pela internet', 'Faltam 65 dias', 'Até 17/03/2027, a loja confere a idade de verdade ou tira a bebida da internet.', 'Como fica em cada lugar', 'Cardápio digital', 'Até 17/03',
          'O atendente vende como no cardápio digital', 'Quem confere a idade é a loja, na entrega', 'Salão, balcão, mesa e totem', 'Não muda', `Na via do entregador sai: "${DESENHO.via.texto}"`, 'O que você escolhe', 'O que fazer depois de 17/03',
          'Tirar do cardápio digital depois de 17/03', 'Só para retirar na loja, com documento', 'Continuar vendendo e esperar a conferência de idade', `Depois de 17/03 tem ${RISCO}.`, 'Sem escolha, nada sai sozinho do cardápio digital.',
          'Como o cliente vê', DESENHO.cliente, 'As bebidas', ...NOMES(DESENHO), `Leva ${COMBO.leva[0]}`, 'Falta marcar', 'Só na loja', 'Sem álcool', '2 opções com nome de bebida não estão ligadas a um produto', 'Taça de vinho, em Combo do happy hour',
          'Ajustes', 'Escrever "pedir documento" na via do entregador', 'Igual ao cardápio digital', 'Cliente que diz ser menor', 'Nunca vende',
        ],
        `${w}: a aba com o que muda, a escolha, as bebidas e os ajustes`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label="As bebidas, com a marca de álcool e onde estão à venda"]').count();
        tabela = await main.locator('table caption', { hasText: 'As bebidas, com a marca de álcool e onde estão à venda' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      ok(!(await lista(main).getByRole('button', { name: new RegExp(`: ${COMBO.nome}$`) }).count()), `${w}: o combo não se marca: quem se marca é a bebida que ele leva`);
      await conferir(page, `${w}: a aba`, page.locator('#bebida-titulo'), 'main');
      await tirar(page, w, 'aba', w < 700 ? 4200 : 2300);

      let d = await abrirPainel(page, marcar(main, CAIPIRINHA), CAIPIRINHA.nome, `${w}: marcar a caipirinha`, [
        'Este produto', 'É bebida com álcool', 'Entra na regra da internet e pede documento na entrega.', 'Não tem álcool', 'É comida que leva álcool', 'Vale para a empresa inteira, no cardápio de todas as lojas.',
      ]);
      await tirar(page, w, 'marcar');
      await esc(page, d, null, `${w}: marcar`);

      for (const [daEscolha, nome, trechos] of [
        [/^Tirar do cardápio digital/, 'Tirar do cardápio digital', ['Depois de 17/03/2027, estas saem do cardápio digital:', 'Cerveja long neck', COMBO.nome, 'Vinho da casa, garrafa']],
        [/^Só para retirar na loja/, 'Só para retirar na loja', ['estas ficam só para retirar na loja:', 'Cerveja long neck']],
        [/^Continuar vendendo/, 'Continuar vendendo', [`A bebida continua à venda no cardápio digital. Depois de 17/03 tem ${RISCO}.`]],
      ]) {
        d = await ateOPin(t, daEscolha, nome);
        await mostra(d, [...trechos, 'Dá para mudar de ideia até a véspera.', FRASE_SECRETA, 'Digite o seu PIN de aprovação'], `${w}: "${nome}", com o que muda antes do PIN`);
        await semOTrecho(d, CAIPIRINHA.nome, `${w}: "${nome}" não promete mexer no que falta marcar`);
        await conferir(page, `${w}: "${nome}"`, campoDoPin(d));
        if (nome === 'Tirar do cardápio digital') await tirar(page, w, 'escolha');
        await esc(page, d, null, `${w}: "${nome}"`);
      }

      await tocar(ajustes(main).getByRole('switch', { name: 'Escrever "pedir documento" na via do entregador', exact: true }));
      await mostra(ajustes(main), ['1 alteração ainda não salva', 'Salvar alterações'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(main, 'Salvar alterações'), 'main');
      await botao(main, 'Descartar').click();
      ok(await sumiu(botao(main, 'Salvar alterações')), `${w}: descartar tira a barra`);

      // cada momento da regra, com a frase dele
      for (const [nome, trechos] of MOMENTOS) {
        await noMomento(t, nome);
        await mostra(main, trechos, `${w}: ${nome}`);
        await conferir(page, `${w}: ${nome}`, page.locator('#bebida-titulo'), 'main');
      }
      await tirar(page, w, 'fora', w < 700 ? 3600 : 2100);
      await noMomento(t, 'quadro · nomes compridos');
      await mostra(main, [...NOMES(R['quadro · nomes compridos']), '14 opções com nome de bebida não estão ligadas a um produto', '123.456'], `${w}: nomes compridos`);
      await conferir(page, `${w}: nomes compridos`, page.locator('#bebida-titulo'), 'main');
      await tirar(page, w, 'compridos', w < 700 ? 5600 : 2600);
      d = await ateOPin(t, /^Tirar do cardápio digital/, 'Tirar do cardápio digital');
      await conferir(page, `${w}: a escolha com nomes compridos`, campoDoPin(d));
      await esc(page, d, null, `${w}: a escolha com nomes compridos`);
      await noMomento(t, 'quadro · sem bebida');
      await mostra(lista(main), ['Nenhum produto do cardápio parece bebida com álcool. Quando cadastrar um, ele aparece aqui.'], `${w}: a loja sem bebida`);
      await semOTrecho(main, 'Faltam 65 dias', `${w}: e nenhuma contagem para quem não vende bebida pela internet`);
      await conferir(page, `${w}: a loja sem bebida`, page.locator('#bebida-titulo'), 'main');
      await fim(t, `${w}: o presidente`);
    });

    await parte(async () => {
      // o gerente confere e marca; não escolhe nem mexe nos ajustes
      const t = await abrir(w, { S: servidor({ quem: 'gerente', quadro: R['quadro · gerente'] }) });
      const { page, main } = t;
      await mostra(main, ['3 bebidas à venda pela internet · Loja Norte', 'Quem escolhe é o presidente. Você confere se falta marcar alguma bebida.', ...NOMES(DESENHO)], `${w}: a aba do gerente`);
      ok(!(await main.getByRole('radio').count()) && !(await botao(main, 'Guardar a escolha').count()) && !(await ajustes(main).count()), `${w}: sem a escolha e sem os ajustes`);
      await conferir(page, `${w}: a aba do gerente`, page.locator('#bebida-titulo'), 'main');
      await tirar(page, w, 'gerente', w < 700 ? 3400 : 1900);
      await noMomento(t, 'depois · fora, para o gerente');
      await mostra(main, ['A bebida saiu do cardápio digital depois de 17/03', 'por Paulo'], `${w}: e depois da data, o que o presidente escolheu`);
      await fim(t, `${w}: o gerente`);

      const falhou = await abrir(w, { S: servidor({ proximas: { [QUADRO]: [FALHA] } }), espera: 'main [role="alert"]' });
      await mostra(falhou.main, [NAO_ABRIU, 'Tentar de novo'], `${w}: a leitura que falhou`);
      await conferir(falhou.page, `${w}: a leitura que falhou`, falhou.main.locator('[role="alert"]'), 'main');
      await botao(falhou.main, 'Tentar de novo').click();
      ok(await ate(() => falhou.page.locator('#bebida-titulo').isVisible()), `${w}: e tentar de novo abre a aba`);
      await fim(falhou, `${w}: a leitura que falhou`);
    });

    await parte(async () => {
      // o cliente, no cardápio digital: a idade no produto e, só para retirar, as duas saídas antes de o servidor recusar
      const t = await abrir(w, { S: servidor({ quem: null, menu: menuCom('so_retirada') }), caminho: CARDAPIO, espera: 'text=Burgers' });
      const { page } = t;
      const pedir = async (nome) => {
        await page.getByText(nome, { exact: true }).first().click();
        const doProduto = page.locator('button.p-btn', { hasText: 'Adicionar' }).first();
        await doProduto.waitFor({ timeout: 8000 });
        if (nome === 'Cerveja long neck') {
          await mostra(page.getByRole('region', { name: 'Bebida alcoólica', exact: true }), [R['depois · só para retirar'].cliente], `${w}: a página da bebida diz a idade e que é só para retirar`);
          await tirar(page, w, 'cliente-produto');
        }
        await doProduto.click();
      };
      await pedir('Cerveja long neck');
      await pedir('Costela BBQ');
      await page.getByRole('button', { name: /Ver sacola/ }).first().click();
      await page.getByRole('button', { name: /^Continuar/ }).first().click();
      const nota = page.locator('[data-bebida-so-retirada]');
      await mostra(nota, ['Bebida alcoólica é só para retirar na loja', 'Cerveja long neck: na entrega não vai. Na retirada, traga um documento com foto.', 'Retirar na loja', 'Tirar da sacola'], `${w}: na entrega, a nota com as duas saídas`);
      const doRodape = async () => umaLinha(await page.locator('button.p-btn.falta, p.p-hint').first().innerText().catch(() => ''));
      ok(await ate(async () => (await doRodape()).includes('A bebida alcoólica é só para retirar')), `${w}: e o rodapé diz por que não avança (${await doRodape()})`);
      const [caixa, partidas, larga] = [await nota.boundingBox(), await esmagados(page, '[data-bebida-so-retirada]'), await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)];
      ok(caixa && caixa.x >= -1 && caixa.x + caixa.width <= w + 1 && !partidas.length && larga <= 1, `${w}: a nota inteira na tela${partidas.length ? ` (${umaLinha(partidas.join('; '))})` : ''}`);
      await tirar(page, w, 'cliente-fechamento');
      if (w % 2) await botao(page, 'Tirar da sacola').click();
      else await botao(nota, 'Retirar na loja').click();
      ok(await sumiu(nota), `${w}: a saída escolhida tira a nota`);
      await fim(t, `${w}: o cliente, só para retirar`);
    });
  }

  // ───────────────────────────────────────────── a escolha: só com o PIN, e com o corpo certo ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    ok(await desligado(botao(main, 'Guardar a escolha')), 'sem marcar nenhuma, não há o que guardar');
    S.proximas[ESCOLHER] = ['recusa · o PIN errado', FALHA, 'queda', 'escolher · tirar'];
    const d = await ateOPin(t, /^Tirar do cardápio digital/, 'Tirar do cardápio digital');
    ok(await desligado(botao(d, 'Confirmar')), 'sem o PIN, a escolha não sai');
    const confirmar = async () => {
      await campoDoPin(d).fill(PIN);
      await botao(d, 'Confirmar').click();
    };
    await confirmar();
    await mostra(d, [R['recusa · o PIN errado'].corpo.message], 'o PIN errado diz quantas tentativas restam');
    ok(await vazio(campoDoPin(d)), 'e o PIN digitado some');
    const lidas = vezes(S, QUADRO);
    await confirmar();
    const semResposta = 'Não consegui falar com o Regem. Digite o PIN e toque de novo: o que já foi guardado não se repete.';
    await mostra(d.getByRole('alert'), [semResposta], 'a falha de dentro diz que não se sabe');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase dela');
    ok(await ate(() => vezes(S, QUADRO) === lidas + 1), 'e a tela lê de novo: pode ter guardado');
    await confirmar();
    ok(await ate(() => vezes(S, ESCOLHER) === 3), 'a resposta que se perde no caminho');
    await mostra(d.getByRole('alert'), [semResposta], 'também não vira "guardado"');
    const soltar = segurar(S, ESCOLHER);
    await confirmar();
    ok(await desligado(botao(d, 'Um instante…')), 'enquanto guarda, o botão espera');
    soltar();
    ok(await sumiu(d), 'guardada, o diálogo fecha');
    ok(await avisou(page, 'Guardado. O Mister lembra uma semana antes.'), 'e diz que o Mister lembra');
    await foi(envios(S, ESCOLHER), Array(4).fill({ escolha: 'tirar', versao: 0, pin: PIN }), 'cada pedido leva a escolha, a versão que a pessoa viu e o PIN, e mais nada');
    await mostra(main, MOMENTOS[0][1], 'a página passa a dizer o que ficou guardado');
    ok(await focoEm(page, 'bebida-titulo'), 'o foco vai para o título');
    ok((await escolha(main, /^Tirar do cardápio digital/).isChecked()) && (await botao(main, 'Guardar a escolha').isDisabled()), 'a mesma escolha não se guarda de novo');
    await semAvisos(page);

    // antes da data, o presidente muda de ideia quando quiser; quem recebe a lembrança ouve que ela vem
    S.proximas[ESCOLHER] = ['escolher · só para retirar', 'recusa · mudou no meio'];
    let e = await ateOPin(t, /^Só para retirar na loja/, 'Só para retirar na loja');
    await campoDoPin(e).fill(PIN);
    await botao(e, 'Confirmar').click();
    ok(await sumiu(e), 'mudar de ideia também é com o PIN');
    await foi(envios(S, ESCOLHER).at(-1), { escolha: 'retirada', versao: 1, pin: PIN }, 'com a versão que a tela passou a mostrar');
    await semAvisos(page);
    // alguém mudou no meio
    const antes = vezes(S, QUADRO);
    e = await ateOPin(t, /^Continuar vendendo/, 'Continuar vendendo');
    S.quadro = R['escolher · tirar'];
    await campoDoPin(e).fill(PIN);
    await botao(e, 'Confirmar').click();
    ok(await avisou(page, R['recusa · mudou no meio'].corpo.message), 'o que mudou no meio é dito');
    ok((await sumiu(e)) && (await ate(() => vezes(S, QUADRO) === antes + 1)), 'o diálogo fecha, e a tela lê de novo');
    await mostra(main, ['Depois de 17/03, a bebida sai do cardápio digital.'], 'com o que está guardado agora');
    await fim(t, 'a escolha');
  });
  await parte(async () => {
    // quem não tem o PIN, e a leitura do PIN que falha
    const t = await abrir(1280, { S: servidor({ pin: R['pin · sem o PIN'], proximas: { [O_PIN]: [FALHA] } }) });
    const { page, main, S } = t;
    await tocar(escolha(main, /^Tirar do cardápio digital/));
    await botao(main, 'Guardar a escolha').click();
    const d = painel(page, 'Tirar do cardápio digital');
    await mostra(d, ['Não consegui abrir a autorização agora.', 'Tentar de novo'], 'sem conseguir abrir o PIN, o diálogo diz');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['Esta escolha pede o seu PIN de aprovação, e você ainda não criou.', 'Criar o PIN de aprovação'], 'quem ainda não tem o PIN é avisado');
    ok(!(await botao(d, 'Confirmar').count()) && !S.envios.length, 'e não tem o botão de confirmar');
    await fim(t, 'sem o PIN');
  });

  // ───────────────────────────────────────────── marcar o produto ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    S.proximas[MARCAR] = ['marcar · a caipirinha tem álcool', 'recusa · a marca mudou', FALHA];
    const MARCADO = R['marcar · a caipirinha tem álcool'];
    await marcar(main, CAIPIRINHA).click();
    let d = painel(page, CAIPIRINHA.nome);
    ok(await desligado(botao(d, 'Guardar')), 'sem responder, não há o que guardar');
    await d.getByRole('radio', { name: /^É bebida com álcool/ }).click();
    await botao(d, 'Guardar').click();
    ok((await sumiu(d)) && (await avisou(page, 'Caipirinha de limão: marcada como bebida com álcool.')), 'marcado, a tela diz o que ficou');
    await foi(envios(S, MARCAR), [{ resposta: 'tem' }], 'sem resposta de antes, ela não vai no pedido');
    await foi(deQuais(S, MARCAR), [CAIPIRINHA.id], 'no produto certo');
    await mostra(main, ['4 bebidas à venda pela internet'], 'e a conta do alto muda');
    await semAvisos(page);

    // mudar leva a resposta que a pessoa via
    const antes = vezes(S, QUADRO);
    await marcar(main, daBebida(CAIPIRINHA.nome, MARCADO)).click();
    d = painel(page, CAIPIRINHA.nome);
    ok((await d.getByRole('radio', { name: /^É bebida com álcool/ }).isChecked()) && (await botao(d, 'Guardar').isDisabled()), 'a gaveta abre com a resposta de hoje, e a mesma não se guarda');
    await d.getByRole('radio', { name: /^Não tem álcool/ }).click();
    await botao(d, 'Guardar').click();
    ok(await avisou(page, R['recusa · a marca mudou'].corpo.message), 'o produto que alguém mudou no meio é dito');
    ok((await sumiu(d)) && (await ate(() => vezes(S, QUADRO) === antes + 1)), 'e a lista é lida de novo');
    await foi(envios(S, MARCAR).at(-1), { resposta: 'nao', visto: 'tem' }, 'o pedido levou a resposta que a pessoa via');
    await semAvisos(page);
    await marcar(main, daBebida(CAIPIRINHA.nome, MARCADO)).click();
    d = painel(page, CAIPIRINHA.nome);
    await d.getByRole('radio', { name: /^É comida que leva álcool/ }).click();
    await botao(d, 'Guardar').click();
    await mostra(d.getByRole('alert'), ['Não consegui falar com o Regem. Toque de novo: o que já foi guardado não se repete.'], 'a falha de dentro fica no diálogo');
    await foi(envios(S, MARCAR).at(-1), { resposta: 'comida', visto: 'tem' }, 'com a terceira resposta');
    await fim(t, 'marcar');
  });

  // ───────────────────────────────────────────── a via do entregador ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ quadro: R['escolher · continuar vendendo'], proximas: { [A_VIA]: [FALHA, 'via · desligada', 'via · ligada'] } }) });
    const { page, main, S } = t;
    const chave = ajustes(main).getByRole('switch', { name: 'Escrever "pedir documento" na via do entregador', exact: true });
    const naVia = main.getByText(`Na via do entregador sai: "${DESENHO.via.texto}"`, { exact: true });
    const comA = (ligada) => ate(async () => (await chave.getAttribute('aria-checked')) === String(ligada));
    ok((await comA(true)) && (await naVia.count()) === 1, 'a linha na via vem ligada');
    await chave.click();
    await botao(main, 'Salvar alterações').click();
    await mostra(ajustes(main), ['tente de novo.'], 'a falha ao salvar é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    ok(await comA(false), 'e a mudança continua por salvar');
    await botao(main, 'Salvar alterações').click();
    ok((await avisou(page, 'Ajuste salvo.')) && (await sumiu(botao(main, 'Salvar alterações'))), 'salva na segunda');
    ok(await sumiu(naVia), 'a página para de dizer que a linha sai na via');
    await chave.click();
    await botao(main, 'Salvar alterações').click();
    ok(await ate(async () => (await naVia.count()) === 1), 'e ligar de novo a traz de volta');
    await foi(envios(S, A_VIA), [{ ligado: false }, { ligado: false }, { ligado: true }], 'o pedido leva só o ligado');
    await fim(t, 'a via do entregador');
  });

  // ───────────────────────────────────────────── depois da data ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ quadro: DEPOIS_SEM_ESCOLHA }) });
    const { page, main, S } = t;
    S.proximas[ESCOLHER] = ['recusa · voltar pede a conferência', 'depois · só para retirar', 'depois · fora do cardápio digital'];
    let d = await ateOPin(t, /^Continuar vendendo/, 'Continuar vendendo');
    await mostra(d, [`Tem ${RISCO}.`, 'Voltar atrás pede um serviço de conferência de idade.'], 'depois da data, o diálogo diz o risco e que não há volta');
    await campoDoPin(d).fill(PIN);
    await botao(d, 'Confirmar').click();
    ok((await avisou(page, R['recusa · voltar pede a conferência'].corpo.message)) && (await sumiu(d)), 'o que o servidor não deixa mais é dito, e a tela lê de novo');
    await semAvisos(page);
    for (const [daEscolha, nome, qual, opcoes] of [
      [/^Só para retirar na loja/, 'Só para retirar na loja', 'depois · só para retirar', 2],
      [/^Tirar do cardápio digital/, 'Tirar do cardápio digital', 'depois · fora do cardápio digital', 0],
    ]) {
      d = await ateOPin(t, daEscolha, nome);
      await campoDoPin(d).fill(PIN);
      await botao(d, 'Confirmar').click();
      ok(await avisou(page, 'Guardado. Já está valendo.'), `${nome}: depois da data, vale na hora`);
      await mostra(main, MOMENTOS.find(([m]) => m === qual)[1], `${nome}: a página diz como ficou`);
      ok(await ate(async () => (await main.getByRole('radio').count()) === opcoes), `${nome}: só sobra o que aperta (${opcoes})`);
      await semAvisos(page);
    }
    ok((await fichas(main)) === 'Todas 6|Falta marcar 1|Fora do cardápio digital 3|Só na loja 1|Sem álcool 1', `o filtro diz o mesmo que o selo: nenhuma conta mais como à venda pela internet (${await fichas(main)})`);
    await foi(envios(S, ESCOLHER), [{ escolha: 'seguir', versao: 0, pin: PIN }, { escolha: 'retirada', versao: 0, pin: PIN }, { escolha: 'tirar', versao: 1, pin: PIN }], 'cada escolha com a versão que estava na tela');
    await fim(t, 'depois da data');
  });

  // ───────────────────────────────────────────── os filtros, e quem não tem a aba ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { main } = t;
    const contadas = () => fichas(main);
    ok(await ate(async () => (await contadas()) === 'Todas 6|Falta marcar 1|À venda pela internet 3|Só na loja 1|Sem álcool 1'), `as situações contadas (${await contadas()})`);
    await lista(main).getByRole('button', { name: /^À venda pela internet/ }).click();
    await quantos(main, '3 de 6 produtos');
    await lista(main).getByRole('button', { name: /^Todas/ }).click();
    await lista(main).locator('#bebidas-grupo').selectOption('Cervejas');
    await quantos(main, '3 de 6 produtos');
    await lista(main).locator('#bebidas-grupo').selectOption('');
    await lista(main).locator('#bebidas-busca').fill('limao');
    ok(await ate(async () => (await marcar(main, CAIPIRINHA).count()) === 1 && (await contadas()) === 'Todas 1|Falta marcar 1'), 'a busca acha sem o acento');
    await lista(main).locator('#bebidas-busca').fill('nada disso');
    await mostra(lista(main), ['Nenhuma bebida com esse filtro'], 'a busca sem resultado diz');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await contadas()).startsWith('Todas 6|')), 'e limpar traz tudo de volta');
    await fim(t, 'os filtros');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ quem: 'supervisao' }), espera: 'text=Avisos ao cliente' });
    ok(!(await aba(t.page, 'Bebida alcoólica').count()) && !(await t.page.locator('#bebida-titulo').count()), 'quem não é presidente nem gerente não tem a aba, nem pelo endereço');
    ok(!vezes(t.S, QUADRO), 'e a tela nem pede as bebidas');
    await fim(t, 'quem não tem a aba');

    // a resposta fora do formato não derruba o cadastro, que é de todos
    const u = await abrir(1280, { S: servidor({ quadro: [] }), espera: 'main [role="alert"]' });
    await mostra(u.main, [NAO_ABRIU], 'a resposta fora do formato vale como falha');
    ok(await aba(u.page, 'Produtos').isVisible(), 'e o resto do cadastro continua ali');
    await fim(u, 'fora do formato');
  });

  // ───────────────────────────────────────────── o cardápio do cliente, em cada escolha ─────────────
  await parte(async () => {
    const noCardapio = (como) => abrir(375, { S: servidor({ quem: null, menu: menuCom(como) }), caminho: CARDAPIO, espera: 'text=Burgers' });
    const vende = await noCardapio('vende');
    await vende.page.getByText('Cerveja long neck', { exact: true }).first().click();
    await mostra(vende.page.getByRole('region', { name: 'Bebida alcoólica', exact: true }), [DESENHO.cliente], 'à venda, a página do produto diz a idade e o documento');
    await vende.page.locator('button.p-btn', { hasText: 'Adicionar' }).first().click();
    await vende.page.getByRole('button', { name: /Ver sacola/ }).first().click();
    await vende.page.getByRole('button', { name: /^Continuar/ }).first().click();
    await vende.page.locator('#lp-rua').waitFor({ timeout: 15000 });
    ok(!(await vende.page.locator('[data-bebida-so-retirada]').count()), 'e a entrega segue sem nota nenhuma');
    await fim(vende, 'o cliente, com a bebida à venda');

    const fora = await noCardapio('fora');
    ok(!(await fora.page.getByText('Cerveja long neck', { exact: true }).count()), 'fora do cardápio digital, a bebida não aparece');
    await mostra(fora.page.locator('p.p-ast').first(), ['Bebidas alcoólicas.', R['depois · fora do cardápio digital'].cliente], 'e o pé da página diz onde ela está');
    await fim(fora, 'o cliente, com a bebida fora');
  });
}
