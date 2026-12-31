// Roteiro de tela — O AVISO NA HORA DE LANÇAR (regras do salão, ST2; mig 658 — `mockups/regem-salao-e-treino.html`): Balcão, Comandas, Mesas e o
// terminal do garçom, com o que a API devolveu em `GET /aviso-da-conta` (`regras-do-salao-simulada.mjs`).
//
//  • Em cada largura, no Balcão, os quatro diálogos ABERTOS: o couvert sem show, a consumação mínima, a multa e os 10%.
//  • Numa largura: a pessoa segue com o motivo ou desiste, e o corpo que vai é exatamente este; "Tem show hoje" e o motivo do pedido não se
//    perguntam de novo; na mesa, os 10% não avisam; com show marcado, o couvert não avisa.
//  • Em cada largura, na mesa: o preço de três e o de quatro algarismos inteiros no cartão do produto. Na comanda, a resposta que chega atrasada
//    não desfaz o produto já escolhido em seguida.
//  • O que não pode falhar: desligado, com a leitura recusada, num servidor da loja antigo ou com uma resposta fora do formato, as quatro telas
//    lançam na hora, com o corpo de sempre.
import { ate, botao, dormir, painel, PAINEIS, sumiu } from './medidas.mjs';
import { umaLinha } from './comum.mjs';
import { comOFoco } from './cozinha.mjs';
import { AVISO, COMANDA, DO_AVISO, envios, deQuem, LANCAR, NO_CARDAPIO, palco, R, segurar, servidor, tocar, VENDER, vezes } from './regras-do-salao-simulada.mjs';

const SHOW = 'Hoje não tem show marcado';
const MINIMA = 'Consumação mínima não pode ser cobrada';
const MULTA = 'Multa por comanda perdida não pode ser cobrada';
const BALCAO = 'No balcão, os 10% não se cobram';
const NAO_TRAVA = 'O aviso não trava a venda. O que você escolher fica anotado com o seu nome.';
/** O caixa já ligado a este computador: sem ele, o Balcão pergunta qual é antes de vender. */
const CAIXA = { regem_terminal: JSON.stringify({ id: 'term-1', nome: 'Caixa 1' }) };
const seguiu = (cobranca, motivo) => [{ cobranca, motivo }];

export default async function roteiroDoAvisoDaConta({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, foi } = palco({ nav, base, ok, foto, arquivo: 'aviso-da-conta' });
  const semDialogo = async (page, rotulo) => {
    await dormir(300);
    ok(!(await page.locator(PAINEIS).count()), rotulo);
  };

  // ── As quatro telas de lançar: como se abre a conta e como se lança um item nela ──
  const cartao = (page, nome) => page.getByRole('button', { name: new RegExp(`${nome}.*R\\$`) }).first();
  /** O que vai de um item: a comanda manda só o produto e a quantidade; a mesa e o garçom, também as escolhas. */
  const TELAS = {
    comandas: {
      caminho: '/comandas',
      entrar: (page) => tocar(page.getByRole('button', { name: /Mesa 7/ }).first()),
      lancar: async (page, { id }, S) => {
        // A tela só lê a comanda de novo depois de guardar o item e de limpar a escolha: escolher antes disso é escolher à toa.
        await ate(() => vezes(S, 'GET /vendas/comandas/:id') > envios(S, LANCAR).length, 12000);
        const grupo = page.getByRole('group', { name: 'Adicionar item', exact: true });
        await grupo.locator('select').first().selectOption(id);
        await tocar(botao(grupo, 'Adicionar'));
      },
      corpo: (id, mais) => ({ produtoId: id, quantidade: 1, ...mais }),
    },
    mesas: {
      caminho: '/mesas',
      entrar: (page) => tocar(page.getByRole('button', { name: /Mesa 7/ }).first()),
      lancar: (page, { nome }) => tocar(cartao(page, nome)),
      corpo: (id, mais) => ({ produtoId: id, complementos: [], quantidade: 1, ...mais }),
    },
    garcom: {
      caminho: '/garcom',
      entrar: (page) => tocar(page.getByRole('button', { name: /Mesa 7/ }).first()),
      lancar: (page, { nome }) => tocar(cartao(page, nome)),
      corpo: (id, mais) => ({ produtoId: id, complementos: [], quantidade: 1, ...mais }),
    },
  };
  const ITEM = {
    couvert: { id: DO_AVISO.couvert, nome: 'Couvert artístico' },
    minima: { id: DO_AVISO.minima, nome: 'Consumação mínima' },
    multa: { id: DO_AVISO.multa, nome: 'Multa por comanda perdida' },
    costela: { id: DO_AVISO.costela, nome: 'Costela no bafo' },
  };
  /** A leitura do aviso chegou à tela: o toque de antes dela é o de sempre. */
  const comOAvisoLido = async (S) => {
    await ate(() => vezes(S, AVISO) >= 1);
    await dormir(300);
  };
  async function abrirConta(w, tela, S = servidor()) {
    const t = await abrir(w, { S, caminho: TELAS[tela].caminho, espera: 'button:has-text("Mesa 7")' });
    await TELAS[tela].entrar(t.page);
    await comOAvisoLido(S);
    return t;
  }
  async function abrirBalcao(w, S = servidor()) {
    const t = await abrir(w, { S, caminho: '/pdv', espera: '[data-produto]', aparelho: CAIXA });
    await comOAvisoLido(S);
    return t;
  }

  const produto = (page, id) => page.locator(`[data-produto="${id}"]`);
  const linhas = (page) => page.locator('[data-linha]');
  const taxa = (page) => page.getByRole('checkbox', { name: /^Taxa de serviço 10%/ });
  /** Recebe em dinheiro e espera a venda; devolve o que interessa aqui do corpo que foi. */
  async function vender(page, S, n = 1) {
    await tocar(page.locator('[data-forma="f1"]'));
    await tocar(page.locator('[data-teste="receber"]'));
    await ate(() => envios(S, VENDER).length >= n, 6000);
    const v = envios(S, VENDER)[n - 1];
    return v && { itens: v.itens?.map((i) => [i.produtoId, i.quantidade]), taxa: v.taxaServicoPct, avisos: v.avisosDaConta ?? 'nenhum' };
  }

  // ── Os quatro diálogos, em cada largura ──
  for (const w of larguras) {
    await parte(async () => {
      const t = await abrirBalcao(w);
      const { page, S } = t;
      let d = await abrirPainel(
        page,
        produto(page, ITEM.couvert.id),
        SHOW,
        `${w}px, o couvert sem show`,
        ['O couvert artístico só vale com música ao vivo e com o valor avisado antes.', NAO_TRAVA, 'Não lançar', 'Tem show hoje'],
      );
      ok(await comOFoco(botao(d, 'Não lançar')), `${w}px: quem aperta Enter sem ler não lança`);
      ok(!(await d.getByText('Ou escreva', { exact: true }).count()), `${w}px: o couvert não pede motivo escrito`);
      await tirar(page, w, 'couvert');
      await esc(page, d, null, `${w}px, o aviso`);
      ok(!(await linhas(page).count()), `${w}px: e nada entrou no pedido`);

      d = await abrirPainel(page, produto(page, ITEM.minima.id), MINIMA, `${w}px, a consumação mínima`, [
        'com qualquer nome: vale, drinque ou brinde.', 'Se for lançar, por quê?', 'O gerente pediu', 'O cliente aceitou', 'O item é outra coisa', 'Ou escreva', NAO_TRAVA,
      ]);
      await botao(d, 'O gerente pediu').click();
      await conferir(page, `${w}px, com o motivo escolhido`, d);
      await tirar(page, w, 'minima');
      await botao(d, 'Lançar com o motivo').click();
      ok(await sumiu(d), `${w}px: o motivo lança e fecha o aviso`);
      ok(await ate(async () => (await linhas(page).count()) === 1), `${w}px: o item entrou no pedido`);

      d = await abrirPainel(page, produto(page, ITEM.multa.id), MULTA, `${w}px, a multa`, ['Multa por perder a comanda é abusiva.', 'Não lançar']);
      await botao(d, 'Não lançar').click();
      ok((await sumiu(d)) && (await linhas(page).count()) === 1, `${w}px: "Não lançar" deixa o pedido como estava`);

      d = await abrirPainel(page, taxa(page), BALCAO, `${w}px, os 10% no balcão`, ['Os 10% são opcionais e pagam o serviço de mesa.', 'O cliente quis pagar', 'Foi atendido na mesa', 'Deixar sem a taxa']);
      await tirar(page, w, 'dez');
      await botao(d, 'Deixar sem a taxa').click();
      ok((await sumiu(d)) && !(await taxa(page).isChecked()), `${w}px: a taxa fica desligada`);
      ok(!envios(S, VENDER).length, `${w}px: e nenhuma venda saiu no meio disso`);
      await fim(t, `${w}px, o aviso no Balcão`);
    });
  }

  // ── A comanda, a mesa e o garçom: o mesmo aviso, no celular e no computador ──
  for (const tela of Object.keys(TELAS)) {
    for (const w of [375, 1280]) {
      await parte(async () => {
        const t = await abrirConta(w, tela);
        const { page, S } = t;
        const { lancar, corpo } = TELAS[tela];
        const onde = `${tela}, ${w}px`;
        // o que não tem regra lança na hora, com o corpo de sempre
        await lancar(page, ITEM.costela, S);
        await foi(() => envios(S, LANCAR), [corpo(ITEM.costela.id)], `${onde}: o item comum vai na hora, com o corpo de sempre`);
        ok(deQuem(S, LANCAR) === COMANDA, `${onde}: e na comanda aberta`);
        await semDialogo(page, `${onde}: sem nenhuma pergunta`);

        await lancar(page, ITEM.multa, S);
        let d = painel(page, MULTA);
        await mostra(d, ['Multa por perder a comanda é abusiva.', 'Se for lançar, por quê?', NAO_TRAVA], `${onde}: a multa avisa antes`);
        await conferir(page, `${onde}, o aviso`, d);
        await tirar(page, w, tela);
        await botao(d, 'Não lançar').click();
        await sumiu(d);
        await dormir(300);
        ok(envios(S, LANCAR).length === 1, `${onde}: "Não lançar" não manda nada`);

        await lancar(page, ITEM.multa, S);
        d = painel(page, MULTA);
        const seguir = botao(d, 'Lançar com o motivo');
        ok(await seguir.isDisabled(), `${onde}: sem motivo, o botão de lançar não vai`);
        await d.getByLabel('Ou escreva', { exact: true }).fill('ok');
        ok(await seguir.isDisabled(), `${onde}: nem com duas letras`);
        await d.getByLabel('Ou escreva', { exact: true }).fill('  Combinado com o cliente ');
        await seguir.click();
        await foi(
          () => envios(S, LANCAR).slice(1),
          [corpo(ITEM.multa.id, { avisosDaConta: seguiu('multa', 'Combinado com o cliente') })],
          `${onde}: com o motivo, o item vai, e o motivo vai junto`,
        );

        // "Tem show hoje" vale para as próximas contas deste aparelho
        await lancar(page, ITEM.couvert, S);
        d = painel(page, SHOW);
        await botao(d, 'Tem show hoje').click();
        await sumiu(d);
        await ate(() => envios(S, LANCAR).length === 3);
        await lancar(page, ITEM.couvert, S);
        const comShow = corpo(ITEM.couvert.id, { avisosDaConta: seguiu('couvert', 'Tem show hoje') });
        await foi(() => envios(S, LANCAR).slice(2), [comShow, comShow], `${onde}: o segundo couvert da noite não pergunta de novo, e diz o motivo`);
        await semDialogo(page, `${onde}: e nenhum aviso ficou aberto`);
        await fim(t, onde);
      });
    }
  }

  // ── Na mesa, o preço inteiro no cartão do produto ──
  const CAROS = [['Barca para a mesa', 189.9], ['Festival da casa', 1234.56]].map(([nome, precoVenda], i) => ({ ...NO_CARDAPIO[0], id: `d0000000-0000-4000-8000-00000000000${i + 1}`, nome, precoVenda }));
  /** Cada preço dos cartões: quantos há, e os que passam do cartão ou quebram a linha. */
  const precosDosCartoes = (page) =>
    page.evaluate(() => {
      const fora = [];
      let vistos = 0;
      for (const el of document.querySelectorAll('button span')) {
        const texto = (el.textContent ?? '').trim();
        if (!/^R\$\s[\d.]+,\d\d$/.test(texto) || !el.getClientRects().length) continue;
        const escrito = document.createRange();
        escrito.selectNodeContents(el);
        const linhas = new Set([...escrito.getClientRects()].map((r) => Math.round(r.top))).size;
        const passa = Math.round(escrito.getBoundingClientRect().right - el.closest('button').getBoundingClientRect().right);
        vistos++;
        if (passa > 0 || linhas > 1) fora.push(`${texto}: ${linhas} linha(s), ${passa} px`);
      }
      return { vistos, fora };
    });
  for (const w of larguras) {
    await parte(async () => {
      const t = await abrirConta(w, 'mesas', servidor({ cardapio: [...NO_CARDAPIO, ...CAROS] }));
      const { page } = t;
      for (const { nome } of CAROS) await cartao(page, nome).waitFor();
      const { vistos, fora } = await precosDosCartoes(page);
      ok(vistos >= NO_CARDAPIO.length + CAROS.length, `${w}px: os ${vistos} preços na tela`);
      ok(!fora.length, `${w}px: cada preço inteiro no cartão, numa linha${fora.length ? ` (${umaLinha(fora.join('; '), 300)})` : ''}`);
      await cartao(page, CAROS[1].nome).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await tirar(page, w, 'precos');
      await fim(t, `${w}px, os preços na mesa`);
    });
  }

  // ── Na comanda, a resposta que chega atrasada não desfaz a escolha seguinte ──
  await parte(async () => {
    const t = await abrirConta(1280, 'comandas');
    const { page, S } = t;
    const { lancar, corpo } = TELAS.comandas;
    const LER = 'GET /vendas/comandas/:id';
    const grupo = page.getByRole('group', { name: 'Adicionar item', exact: true });
    const [escolhido, quantos] = [grupo.locator('select').first(), grupo.locator('input[type="number"]')];
    const soltar = segurar(S, LANCAR);
    await lancar(page, ITEM.costela, S);
    await ate(() => envios(S, LANCAR).length === 1);
    await escolhido.selectOption(ITEM.minima.id);
    await quantos.fill('3');
    const antes = vezes(S, LER);
    soltar();
    ok(await ate(() => vezes(S, LER) > antes), 'a resposta do primeiro item chegou');
    await dormir(300);
    ok((await escolhido.inputValue()) === ITEM.minima.id && (await quantos.inputValue()) === '3', 'e o produto e a quantidade escolhidos em seguida continuam lá');
    // sem escolha nova, a tela fica pronta para o próximo, como sempre
    await escolhido.selectOption(ITEM.costela.id);
    await botao(grupo, 'Adicionar').click();
    ok(await ate(async () => (await escolhido.inputValue()) === '' && (await quantos.inputValue()) === '1'), 'o item lançado limpa a escolha dele');
    await foi(() => envios(S, LANCAR), [corpo(ITEM.costela.id), { ...corpo(ITEM.costela.id), quantidade: 3 }], 'cada item com a sua quantidade');
    await fim(t, 'a comanda com a resposta atrasada');
  });

  // ── O Balcão: o motivo viaja com a venda ──
  await parte(async () => {
    const t = await abrirBalcao(1280);
    const { page, S } = t;
    await produto(page, ITEM.minima.id).click();
    await botao(painel(page, MINIMA), 'O cliente aceitou').click();
    await botao(painel(page, MINIMA), 'Lançar com o motivo').click();
    await ate(async () => (await linhas(page).count()) === 1);
    await produto(page, ITEM.minima.id).click();
    await semDialogo(page, 'no mesmo pedido, o mesmo item não pergunta duas vezes');
    await produto(page, ITEM.costela.id).click();
    ok(await ate(async () => (await linhas(page).count()) === 2), 'a segunda consumação somou na linha dela, e a costela entrou');
    await taxa(page).click();
    await botao(painel(page, BALCAO), 'O cliente quis pagar').click();
    await botao(painel(page, BALCAO), 'Cobrar com o motivo').click();
    ok(await ate(() => taxa(page).isChecked()), 'com o motivo, os 10% ligam');
    await foi(
      await vender(page, S),
      {
        itens: [[ITEM.minima.id, 2], [ITEM.costela.id, 1]],
        taxa: 10,
        avisos: [...seguiu('minima', 'O cliente aceitou'), ...seguiu('balcao', 'O cliente quis pagar')],
      },
      'a venda leva cada motivo uma vez só',
    );
    await mostra(page.locator('body'), ['Venda concluída'], 'e termina como sempre');
    // no pedido seguinte, tudo do começo
    await botao(painel(page, 'Venda concluída'), 'Nova venda').click();
    await produto(page, ITEM.minima.id).click();
    ok(await ate(() => painel(page, MINIMA).isVisible()), 'o pedido seguinte pergunta de novo');
    await botao(painel(page, MINIMA), 'Não lançar').click();
    await fim(t, 'a venda com motivo');
  });

  await parte(async () => {
    const t = await abrirBalcao(1280);
    const { page, S } = t;
    // na mesa, os 10% são do serviço de mesa
    await produto(page, ITEM.costela.id).click();
    await page.locator('[data-teste="consumo-mesa"]').click();
    await taxa(page).click();
    await semDialogo(page, 'com "Mesa" ligada, os 10% não avisam');
    await foi(await vender(page, S), { itens: [[ITEM.costela.id, 1]], taxa: 10, avisos: 'nenhum' }, 'e a venda vai sem motivo nenhum');
    await fim(t, 'os 10% na mesa');
  });

  await parte(async () => {
    const t = await abrirBalcao(1280);
    const { page, S } = t;
    // ligou no balcão, com o motivo, e depois disse que era mesa: o motivo do balcão não serve mais
    await produto(page, ITEM.costela.id).click();
    await taxa(page).click();
    await botao(painel(page, BALCAO), 'Foi atendido na mesa').click();
    await botao(painel(page, BALCAO), 'Cobrar com o motivo').click();
    await page.locator('[data-teste="consumo-mesa"]').click();
    await foi(await vender(page, S), { itens: [[ITEM.costela.id, 1]], taxa: 10, avisos: 'nenhum' }, 'virou mesa: a venda não leva o motivo do balcão');
    await fim(t, 'do balcão para a mesa');
  });

  // ── Com show marcado, o couvert é certo ──
  await parte(async () => {
    const t = await abrirConta(1280, 'mesas', servidor({ aviso: R['aviso · com show hoje'] }));
    const { page, S } = t;
    await TELAS.mesas.lancar(page, ITEM.couvert);
    await foi(() => envios(S, LANCAR), [TELAS.mesas.corpo(ITEM.couvert.id)], 'na noite do show, o couvert vai na hora, sem motivo');
    await semDialogo(page, 'e sem pergunta');
    await TELAS.mesas.lancar(page, ITEM.minima);
    ok(await ate(() => painel(page, MINIMA).isVisible()), 'a consumação mínima continua avisando');
    await fim(t, 'a noite do show');
  });

  // ── O que não pode falhar: sem o aviso, as telas de vender são as de sempre ──
  const SEM_AVISO = {
    'com a peça desligada': () => servidor({ aviso: R['aviso · desligado'], ligado: false }),
    'com a leitura que falhou': () => servidor({ proximas: { [AVISO]: [R['falha · de dentro']] } }),
    'num servidor da loja antigo': () => servidor({ proximas: { [AVISO]: [{ status: 404, corpo: { statusCode: 404, message: 'Cannot GET /api/v1/aviso-da-conta' } }] } }),
    'com uma resposta fora do formato': () => servidor({ aviso: { ligado: true, regras: 'x', produtos: [], noite: 7 } }),
    'com a resposta que se perdeu': () => servidor({ proximas: { [AVISO]: ['queda'] } }),
  };
  for (const [quando, novo] of Object.entries(SEM_AVISO)) {
    await parte(async () => {
      const t = await abrirBalcao(1280, novo());
      const { page, S } = t;
      ok(!(await page.getByRole('button', { name: 'Fechar aviso', exact: true }).count()), `${quando}: o Balcão abre sem nenhum recado sobre isso`);
      for (const nome of ['couvert', 'minima', 'multa']) await produto(page, ITEM[nome].id).click();
      ok(await ate(async () => (await linhas(page).count()) === 3), `${quando}: os três itens entram no toque`);
      await taxa(page).click();
      ok(await ate(() => taxa(page).isChecked()), `${quando}: os 10% ligam no toque`);
      await semDialogo(page, `${quando}: nenhuma pergunta`);
      await foi(
        await vender(page, S),
        { itens: [[ITEM.couvert.id, 1], [ITEM.minima.id, 1], [ITEM.multa.id, 1]], taxa: 10, avisos: 'nenhum' },
        `${quando}: a venda vai com o corpo de sempre`,
      );
      const corpo = envios(S, VENDER)[0] ?? {};
      ok(!('avisosDaConta' in corpo), `${quando}: e sem o campo novo (${umaLinha(Object.keys(corpo).join(', '))})`);
      await fim(t, `o Balcão ${quando}`);
    });
  }
  for (const tela of Object.keys(TELAS)) {
    await parte(async () => {
      const t = await abrirConta(1280, tela, SEM_AVISO['com a peça desligada']());
      const { page, S } = t;
      const { lancar, corpo } = TELAS[tela];
      await lancar(page, ITEM.multa, S);
      await foi(() => envios(S, LANCAR), [corpo(ITEM.multa.id)], `${tela}, com a peça desligada: o item vai no toque, com o corpo de sempre`);
      await semDialogo(page, `${tela}, com a peça desligada: nenhuma pergunta`);
      await fim(t, `${tela}, com a peça desligada`);
    });
  }
}
