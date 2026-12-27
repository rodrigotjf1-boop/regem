// Roteiro de tela — os AVISOS AO CLIENTE (fase S2 da "Segurança dos alimentos", mig 628 — `mockups/regem-seguranca-dos-alimentos.html`, SA-8
// e SA-9): Cadastros › Cardápio › Avisos ao cliente, o cartão no editor do produto e o cardápio online nos quatro modelos. O prazo da etiqueta
// e o rótulo no cadastro do insumo têm o roteiro deles (`rotulo-e-etiqueta.mjs`). As respostas são as do servidor (`avisos-simulados.mjs`).
//
//  • Em cada largura, com CADA peça ABERTA: a aba com os pratos, o prazo e o pacote; a gaveta do prato de muitos insumos, a do combo com "Ver
//    todos", a do selo que contradiz e a do prato que responde por si; o diálogo do rótulo com a foto lida; e o editor do produto com a gaveta
//    por cima — sem barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima (V45).
//  • Numa largura: as situações, a busca e os filtros, com as contagens da resposta; o corpo de cada envio, campo a campo (V100, V158); a foto
//    que só soma, a que não deu e a que chega tarde (V64); a recusa dentro do painel, sem perder o que foi marcado; a leitura que falhou, que
//    nunca vira "não contém" (V37); quem não pode, com o motivo no lugar do botão; o pacote; e a loja que ainda não marcou nada.
//  • No cardápio do cliente, em cada modelo: o asterisco, o texto e a frase; e nada de novo no da loja que não marcou nada.
import { umaLinha } from './comum.mjs';
import { comOFoco } from './cozinha.mjs';
import { ate, avisou, botao, chega, dormir, painel, semAvisos, sumiu } from './medidas.mjs';
import { AVISOS, DO_PRATO, envios, escolha, FOTO, ligados, MUDAR_PRATO, PACOTE, palco, R, ROTULO, secao, segurar, servidor, TESTE, tocar, TOKEN, vezes } from './avisos-simulados.mjs';

const CHEIO = R['avisos · o cardápio cheio'];
const DO_CENTRO = R['avisos · Loja Centro'];
const doNome = (r, nome) => r.produtos.find((p) => p.nome === nome);
const insumo = (r, prato, nome) => doNome(r, prato).folhas.find((f) => f.nome === nome);
const CHURRASCO = 'Churrasco completo da casa para duas pessoas';
const PAO = insumo(DO_CENTRO, 'X-salada', 'Pão com gergelim');
const [CENTRO, NORTE] = R['pacote · as duas ligadas'].lojas;
const LISTA = 'O que o cardápio avisa de cada prato';
const DA_LISTA = 'Foto da lista de ingredientes';
const DO_CONTEM = 'Foto do "contém"';
const NAO_LEU = 'Não consegui ler os avisos do cardápio agora.';
const SEM_REDE = 'Sem conexão com o servidor. Verifique a internet.';

/** O que só existe na resposta nova. Sem isto, é a de um servidor que ainda não foi atualizado. */
const SO_DA_NOVA = ['aviso', 'falta', 'conferidoPor', 'alcool', 'cru', 'texto', 'aConferir', 'asterisco', 'seloContradiz'];
const DE_ANTES = { produtos: DO_CENTRO.produtos.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !SO_DA_NOVA.includes(k)))), fraseDeCautela: null };

export default async function roteiroAvisosAoCliente({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, abrirPainel, escolherFoto, tirar, conferir, esc, fica, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });

  /** O editor do X-salada, aberto pela lista da aba Produtos. */
  async function noEditor(w, S = servidor()) {
    S.produtos = S.produtos.filter((p) => p.nome === 'X-salada');
    const t = await abrir(w, { S, caminho: '/produtos', espera: 'button[aria-label="Ações de X-salada"]' });
    await tocar(botao(t.main, 'Ações de X-salada').first());
    await t.page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    return t;
  }
  /** Cadastros › Cardápio, já na aba dos avisos. `espera`: o que diz que a aba respondeu. */
  async function naAba(w, S = servidor(), espera = 'button[aria-label^="Abrir: "]') {
    const t = await abrir(w, { S, caminho: '/produtos', espera: 'text=Mostrar código PDV' });
    await botao(t.main, 'Avisos ao cliente').click();
    await t.main.locator(espera).first().waitFor({ state: 'visible', timeout: 15000 });
    return t;
  }
  async function abrirPrato({ page, main }, nome) {
    await tocar(botao(main, `Abrir: ${nome}`));
    return painel(page, nome);
  }
  async function abrirRotulo(page, g, botaoDoInsumo) {
    await botao(g, botaoDoInsumo).click();
    return painel(page, 'Conferir o rótulo');
  }
  /** Os pratos que estão na lista, pelo nome. */
  const naLista = (main) => main.getByRole('button', { name: /^Abrir: / }).evaluateAll((l) => l.map((b) => b.getAttribute('aria-label').slice(7)).sort());
  const conferi = (d) => d.getByLabel('Conferi o rótulo', { exact: true });
  const guardar = (d) => botao(d, 'Guardar');

  // ───────────────────────────────────────────── o servidor simulado é fiel ao gravado ─────────────
  await foi({ ...DO_CENTRO, faixa: null, produtos: [doNome(DO_CENTRO, 'X-salada')] }, R['prato · X-salada'], 'a leitura de um prato só, montada aqui, é a que o servidor devolveu');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t = await naAba(w, servidor({ avisos: CHEIO, pacote: R['pacote · as duas ligadas'], prazos: R['prazos · Loja Norte'] }));
    let { page, main } = t;
    await mostra(
      main,
      [
        CHEIO.faixa.titulo, CHEIO.faixa.texto, CHEIO.faixa.fontes[0], `${CHEIO.produtos.length} pratos`, 'Sem resposta, ele continua à venda e diz "não informado".', 'Hambúrguer ao ponto *', 'Marcado no próprio prato', 'Ninguém marcou ainda',
        'Contém trigo, ovos, soja, leite e castanha-de-caju; pode conter amendoim. Outros: não informado', 'Cru ou mal passado', 'Rum envelhecido parece ter álcool: confirme', 'O prazo da etiqueta', R['prazos · Loja Norte'].faixa.texto,
        'O pacote da entrega', 'A partir de 01/02, todo pacote leva o lacre e a frase.', 'Se o lacre estiver rompido, não consuma.', 'Ligada. Sai na via do pacote.',
      ],
      `${w}: a aba com os pratos, o prazo e o pacote`,
    );
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator(`ul[aria-label="${LISTA}"]`).count();
      tabela = await main.locator('table caption', { hasText: LISTA }).count();
      return cartoes + tabela === 1;
    }, 3000);
    ok(umaForma && (w >= 1280 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
    await conferir(page, `${w}: a aba`, main.getByRole('heading', { name: 'Avisos ao cliente', exact: true }), 'main');
    await tirar(page, w, 'aba', w < 700 ? 7200 : 2600);

    // o prato de muitos insumos, com o rótulo por cima
    let g = await abrirPainel(page, botao(main, `Abrir: ${CHURRASCO}`), CHURRASCO, `${w}: a gaveta do prato`, [
      'Falta informar: Chimichurri, Vinho tinto para cozinhar', 'O que falta sai como "não informado" para o cliente e o atendente.', 'Trocou de marca em 07/01. Falta conferir o rótulo novo.', 'Linguiça de pernil temperada com pimenta-biquinho',
      'Marcado em Vinho tinto para cozinhar', 'É do prato. Leva o asterisco', doNome(CHEIO, CHURRASCO).texto, 'No pé do cardápio, com o asterisco:', CHEIO.asterisco.texto, CHEIO.nosAplicativos, 'Ajustar no prato',
    ]);
    await tirar(page, w, 'prato', w < 700 ? 3600 : 2700);
    let d = await abrirPainel(page, botao(g, 'Conferir: Chimichurri'), 'Conferir o rótulo', `${w}: conferir o rótulo`, ['De qual insumo?', 'Chimichurri. Ninguém conferiu o rótulo ainda.', DA_LISTA, DO_CONTEM, 'Contém álcool?', 'Não informado']);
    await escolherFoto(page, d, DA_LISTA);
    await mostra(d, [R['foto · lida'].texto, 'Pode conter (está escrito no rótulo)', 'Tirar a foto daqui'], `${w}: a foto preenche, e o "pode conter" aparece`);
    await conferir(page, `${w}: o rótulo com a foto lida`, d.locator('label img'));
    await tirar(page, w, 'rotulo', w < 700 ? 2300 : 1900);
    await esc(page, d, g, `${w}: o rótulo`);
    await esc(page, g, null, `${w}: a gaveta do prato`);

    // o combo: o que está em aberto primeiro, e o resto atrás do "Ver todos"
    g = await abrirPainel(page, botao(main, 'Abrir: Combo da casa'), 'Combo da casa', `${w}: a gaveta do combo`, ['Vem de um produto do combo. Leva o asterisco', 'Ver todos os 11']);
    const linhas = secao(g, 'De onde vem').locator('li');
    await fica(() => linhas.count(), 6, `${w}: o combo abre com seis insumos`);
    await botao(g, 'Ver todos os 11').click();
    await fica(() => linhas.count(), 11, `${w}: "Ver todos" mostra os 11, cada um uma vez`);
    await conferir(page, `${w}: o combo com todos os insumos`, botao(g, 'Mostrar menos'));
    await esc(page, g, null, `${w}: a gaveta do combo`);

    // o selo que contradiz, e o prato que responde por si
    g = await abrirPainel(page, botao(main, 'Abrir: Iogurte da casa'), 'Iogurte da casa', `${w}: o selo que contradiz`, [doNome(CHEIO, 'Iogurte da casa').seloContradiz, 'Tire o selo do produto, no cadastro dele.']);
    await esc(page, g, null, `${w}: o selo que contradiz`);
    g = await abrirPainel(page, botao(main, 'Abrir: Molho picante'), 'Molho picante', `${w}: o prato que responde por si`, [
      'Completo', 'É uma marca do próprio prato: mude aqui quando a receita mudar.', 'Marcar neste prato', 'Este prato não leva insumo do estoque: quem responde ao cliente é esta marcação.', DA_LISTA, 'Conferi os alérgenos deste produto',
    ]);
    await tirar(page, w, 'por-si', w < 700 ? 2600 : 2000);
    await esc(page, g, null, `${w}: o prato que responde por si`);

    // o pacote da outra loja
    await main.getByRole('combobox', { name: 'Loja', exact: true }).selectOption(NORTE.id);
    await mostra(main, ['Ligada. Sai numa etiqueta, em Etiqueta do balcão.'], `${w}: o pacote da outra loja`);
    await conferir(page, `${w}: o pacote`, botao(main, 'Imprimir um teste'), 'main');
    await fim(t, `${w}: a aba`);

    // o editor do produto, com a gaveta por cima
    t = await noEditor(w);
    ({ page, main } = t);
    const cartao = main.getByRole('heading', { name: 'Avisos ao cliente', exact: true });
    await mostra(main, ['Abrir os avisos', doNome(DO_CENTRO, 'X-salada').texto, 'Pão com gergelim trocou de marca em 08/01'], `${w}: o cartão no editor do produto`);
    await cartao.scrollIntoViewIfNeeded();
    await conferir(page, `${w}: o editor do produto`, cartao, 'main');
    await tirar(page, w, 'editor');
    g = await abrirPainel(page, botao(main, 'Abrir os avisos'), 'X-salada', `${w}: a gaveta por cima do editor`, ['De onde vem', 'Conferido por Marina Lopes em 10/12.']);
    await esc(page, g, null, `${w}: a gaveta por cima do editor`);
    ok(await cartao.isVisible(), `${w}: o editor continua aberto`);
    await fim(t, `${w}: o editor do produto`);
  }

  // ───────────────────────────────────────────── as situações, a busca e os filtros ─────────────
  {
    const t = await naAba(1280, servidor({ avisos: CHEIO }));
    const { page, main } = t;
    const pratos = (f) => CHEIO.produtos.filter(f).map((p) => p.nome).sort();
    const total = CHEIO.produtos.length;
    const situacao = (nome, n) => botao(main, `${nome} ${n}`);
    for (const [nome, aviso] of [['Sem informação', 'sem'], ['Falta conferir', 'conferir'], ['Completos', 'ok']]) {
      const certos = pratos((p) => p.aviso === aviso);
      await situacao(nome, certos.length).click();
      await fica(() => naLista(main), certos, `"${nome}" mostra só os ${certos.length} dela`);
      await mostra(main, [`${certos.length} de ${total} pratos`], `"${nome}": a contagem do título`);
      ok((await situacao(nome, certos.length).getAttribute('aria-pressed')) === 'true', `"${nome}" fica marcada`);
    }
    await situacao('Todos', total).click();
    await fica(() => naLista(main), pratos(() => true), '"Todos" traz a lista inteira');

    const busca = main.getByPlaceholder('Buscar prato ou alérgeno', { exact: true });
    await busca.fill('amendoim');
    const comAmendoim = pratos((p) => p.podeConter.includes('Amendoim'));
    await fica(() => naLista(main), comAmendoim, 'a busca pelo alérgeno acha também quem só pode conter');
    ok((await situacao('Todos', comAmendoim.length).isVisible()) && !(await main.getByRole('button', { name: /^Completos/ }).count()), 'as situações contam só o que a busca achou, e a vazia some');
    await busca.fill('ALCOOL');
    await fica(() => naLista(main), pratos((p) => p.alcool.resposta === 'sim'), 'a busca por "álcool", sem acento, traz só quem contém: quem ninguém marcou fica de fora');
    await busca.fill('');
    const alergeno = main.getByLabel('Alérgeno', { exact: true });
    await alergeno.selectOption('Peixes');
    await fica(() => naLista(main), pratos((p) => p.contem.includes('Peixes')), 'o filtro do alérgeno');
    await alergeno.selectOption('Castanhas');
    await fica(() => naLista(main), pratos((p) => p.contem.includes('Castanha-de-caju')), 'o filtro "Castanhas" junta todas as castanhas');
    await alergeno.selectOption('');
    for (const origem of ['mao', 'nenhuma']) {
      await main.getByLabel('De onde vem', { exact: true }).selectOption(origem);
      await fica(() => naLista(main), pratos((p) => p.origem === origem), `o filtro "De onde vem" (${origem})`);
    }
    await busca.fill('pastel de feira');
    await mostra(main, ['Nada com esses filtros.'], 'nada com os filtros é dito');
    await botao(main, 'Limpar filtros').click();
    await fica(() => naLista(main), pratos(() => true), '"Limpar filtros" traz tudo de volta');
    ok((await busca.inputValue()) === '', '"Limpar filtros" esvazia a busca');

    for (const [nome, titulo] of [['Prazo da etiqueta', 'O prazo da etiqueta'], ['Pacote da entrega', 'O pacote da entrega']]) {
      await botao(main, nome).click();
      ok(await comOFoco(main.getByRole('heading', { name: titulo, exact: true })), `"${nome}" leva ao cartão dele, com o foco no título`);
    }
    await semOTrecho(main, 'Não contém álcool', 'a lista nunca diz "não contém álcool" de quem ninguém respondeu');
    await fim(t, 'as situações, a busca e os filtros');
  }

  // ───────────────────────────────────────────── conferir o rótulo que trocou ─────────────
  for (const w of [1280, 375]) {
    const t = await naAba(w, servidor({ depois: { [ROTULO]: [{ avisos: R['avisos · o pão conferido'] }] } }));
    const { page, S } = t;
    const g = await abrirPrato(t, 'X-salada');
    await mostra(
      g,
      [
        'Pão com gergelim trocou de marca em 08/01', 'O aviso antigo continua, com "a conferir", até alguém olhar o rótulo novo.', 'Pelo rótulo antigo, contém trigo, ovos e leite. Álcool: não informado.', 'Conferido por Marina Lopes em 10/12.',
        'A conferir: um ingrediente trocou de marca ou de fornecedor.', 'Falta responder: Pão com gergelim, Hambúrguer 150 g e Maionese pronta',
      ],
      `${w}: o prato com o rótulo trocado`,
    );
    const d = await abrirRotulo(page, g, 'Conferir: Pão com gergelim');
    await mostra(d, ['Pão com gergelim. Trocou de marca em 08/01. O rótulo novo pode dizer outra coisa.', 'O rótulo trocou: olhe o novo e marque "Conferi o rótulo".'], `${w}: o diálogo diz por que confere`);
    await fica(() => ligados(d), ['✓ Leite', '✓ Ovos', '✓ Trigo (glúten)'], `${w}: o que estava marcado vem marcado`);
    ok(!(await conferi(d).isChecked()) && (await guardar(d).isDisabled()), `${w}: o "conferi" vem desmarcado, e não há o que guardar`);
    await escolha(d, 'Contém álcool?', 'Não contém').check();
    ok(await guardar(d).isDisabled(), `${w}: com o rótulo trocado, a resposta do álcool sozinha não basta`);
    await conferi(d).check();
    await mostra(d, ['Guardo os alérgenos e a resposta do álcool.'], `${w}: a tela diz o que vai guardar`);
    await guardar(d).click();
    ok((await avisou(page, 'Rótulo conferido: Pão com gergelim.')) && (await sumiu(d)), `${w}: guardado, o diálogo fecha`);
    await foi(() => envios(S, ROTULO), [[PAO.itemId, { alergenos: { conferido: true, contem: ['Trigo', 'Ovos', 'Leite'], podeConter: [], gluten: 'sim', lactose: null }, alcool: 'nao', marcas: ['Pão da Vila'] }]], `${w}: o corpo do rótulo, uma vez só`);
    await mostra(g, ['Conferido por Marina Lopes', 'Volta para "Falta conferir" sozinho se um insumo trocar de marca ou de fornecedor.', 'Contém trigo, ovos e leite. Não contém álcool.', 'Conferido por Marina Lopes em 19/01.'], `${w}: a gaveta continua aberta e relida`);
    ok(await comOFoco(g.locator('[tabindex="-1"]').first()), `${w}: o botão tocado sumiu, e o foco foi para o alto da gaveta`);
    await foi(() => vezes(S, AVISOS), 2, `${w}: a lista foi lida ao abrir e depois de guardar`);
    await fim(t, `${w}: conferir o rótulo`);
  }

  // ───────────────────────────────────────────── a foto do rótulo ─────────────
  {
    const t = await naAba(1280, servidor());
    const { page, S } = t;
    let g = await abrirPrato(t, 'X-salada');
    let d = await abrirRotulo(page, g, 'Conferir: Pão com gergelim');
    await conferi(d).check();
    const soltar = segurar(S, FOTO);
    await escolherFoto(page, d, DA_LISTA);
    await mostra(d, ['Lendo a foto…', 'Espero a leitura da foto terminar.', 'Seguir sem a foto'], 'enquanto a foto é lida, a tela diz');
    ok(await guardar(d).isDisabled(), 'enquanto a foto é lida, nada é guardado');
    soltar();
    await mostra(d, [R['foto · lida'].texto, 'Olhe de novo no rótulo', 'Marcado aqui, e não achei na foto: leite.', 'Pode conter (está escrito no rótulo)'], 'a foto lida, com o que não bate');
    await fica(() => ligados(d), ['✓ Leite', '✓ Ovos', '✓ Soja', '✓ Trigo (glúten)'], 'a foto só soma: o que estava marcado continua');
    ok(!(await conferi(d).isChecked()) && (await guardar(d).isDisabled()), 'a foto que trouxe algo novo pede o "conferi" outra vez');
    await foi(() => envios(S, FOTO), [[null, { file: 'rotulo.png' }]], 'a foto vai uma vez, e só ela');

    // a segunda foto, em cada jeito de não dar
    for (const [resposta, texto] of [
      [R['foto · sem aviso'], R['foto · sem aviso'].texto],
      [R['foto · não deu'], R['foto · não deu'].texto],
      ['queda', `${SEM_REDE} Dá para marcar com o rótulo na mão.`],
      ['falha', 'A foto não foi enviada agora. Dá para marcar com o rótulo na mão.'],
    ]) {
      S.proximas[FOTO] = [resposta];
      await escolherFoto(page, d, DO_CONTEM);
      await mostra(d, [texto], `a foto que não deu: ${umaLinha(texto, 60)}`);
    }
    await fica(() => ligados(d), ['✓ Leite', '✓ Ovos', '✓ Soja', '✓ Trigo (glúten)'], 'a foto que não deu não mexe no que está marcado');
    await botao(d, `Tirar a foto daqui: ${DA_LISTA}`).click();
    await botao(d, `Tirar a foto daqui: ${DO_CONTEM}`).click();
    ok(await ate(async () => !(await chega(d, ['Olhe de novo no rótulo'], 0)).ok), 'sem a foto, a comparação com ela sai da tela');
    await fica(() => ligados(d), ['✓ Leite', '✓ Ovos', '✓ Soja', '✓ Trigo (glúten)'], 'tirar a foto não desmarca nada');
    await esc(page, d, g, 'o rótulo com as fotos');
    await esc(page, g, null, 'a gaveta do prato');

    // a leitura que a pessoa não esperou chega tarde
    g = await abrirPrato(t, 'Brownie de nozes');
    await mostra(g, ['Falta informar: Brownie pronto', 'O cliente e o atendente leem "não informado".', 'Alérgenos: não informado. Álcool: não informado.'], 'o prato que ninguém informou');
    d = await abrirRotulo(page, g, 'Conferir: Brownie pronto');
    const tarde = segurar(S, FOTO);
    await escolherFoto(page, d, DA_LISTA);
    await botao(d, `Seguir sem a foto: ${DA_LISTA}`).click();
    tarde();
    await dormir(600);
    await fica(() => ligados(d), [], 'a leitura que chegou depois do "Seguir sem a foto" não marca nada');
    await semOTrecho(d, R['foto · lida'].texto, 'nem diz que leu');
    await fim(t, 'a foto do rótulo');
  }

  // ───────────────────────────────────────────── só o álcool, e rever o que já estava conferido ─────────────
  {
    const t = await naAba(1280, servidor({ avisos: CHEIO }));
    const { page, S, main } = t;
    const [doce, rum] = ['Doce de leite', 'Rum envelhecido'].map((nome) => insumo(CHEIO, 'Affogato com rum', nome));
    const g = await abrirPrato(t, 'Affogato com rum');
    await mostra(g, ['Rum envelhecido parece ter álcool: confirme', 'O nome lembra bebida alcoólica. O cliente não lê nada sobre isso até alguém responder.', 'Falta responder: Doce de leite e Rum envelhecido'], 'o nome de bebida só vira pergunta');
    let d = await abrirRotulo(page, g, 'Conferir: Rum envelhecido');
    await mostra(d, ['Rum envelhecido. O nome lembra bebida alcoólica, e ninguém respondeu.', 'Nenhum alérgeno da lista.', 'Rever os alérgenos', 'Responda se este insumo tem álcool.'], 'com os alérgenos já conferidos, falta só o álcool');
    ok((await guardar(d).isDisabled()) && !(await escolha(d, 'Contém álcool?', 'Sim, contém').isChecked()), 'nada vem respondido pelo nome');
    await escolha(d, 'Contém álcool?', 'Sim, contém').check();
    await mostra(d, ['Guardo a resposta do álcool.'], 'só o álcool: a tela diz');
    // A releitura que falha deixa a última à vista, dizendo que é ela.
    S.proximas[AVISOS] = ['falha'];
    await guardar(d).click();
    ok((await avisou(page, 'Resposta guardada: Rum envelhecido.')) && (await sumiu(d)), 'a resposta do álcool guardada');
    await foi(() => envios(S, ROTULO), [[rum.itemId, { alcool: 'sim', marcas: rum.marcas }]], 'só o álcool vai, sem os alérgenos');
    await mostra(main, [`${NAO_LEU} Mostrando a última leitura.`, `${CHEIO.produtos.length} pratos`], 'a releitura que falhou não esvazia a lista');

    d = await abrirRotulo(page, g, 'Responder: Doce de leite');
    await mostra(d, ['Doce de leite. Falta dizer se tem álcool.', 'Conferido por Marina Lopes em 10/12. Contém leite.'], 'o insumo que só não respondeu do álcool');
    await escolha(d, 'Contém álcool?', 'Não contém').check();
    await d.getByLabel('De qual insumo?', { exact: true }).selectOption(rum.itemId);
    ok(await guardar(d).isDisabled(), 'trocar de insumo no diálogo não leva a resposta do outro');
    await d.getByLabel('De qual insumo?', { exact: true }).selectOption(doce.itemId);
    await botao(d, 'Rever os alérgenos').click();
    await fica(() => ligados(d), ['✓ Leite'], '"Rever os alérgenos" traz o que está gravado');
    await escolha(d, 'Contém álcool?', 'Não contém').check();
    await mostra(d, ['Guardo só a resposta do álcool. Para guardar os alérgenos, marque "Conferi o rótulo".'], 'sem o "conferi", só o álcool vai');
    await botao(d, 'Soja').first().click();
    await conferi(d).check();
    // As recusas ficam dentro do diálogo, com tudo como a pessoa deixou.
    S.proximas[ROTULO] = [R['recusa · o insumo saiu'], 'falha', 'queda'];
    for (const motivo of [R['recusa · o insumo saiu'].message, 'Não consegui guardar agora. Tente de novo.', SEM_REDE]) {
      await guardar(d).click();
      await mostra(d, [motivo], `a recusa fica no diálogo: ${umaLinha(motivo, 50)}`);
    }
    await fica(() => ligados(d), ['✓ Leite', '✓ Soja'], 'a recusa não perde o que foi marcado');
    await semAvisos(page);
    await guardar(d).click();
    ok((await avisou(page, 'Rótulo conferido: Doce de leite.')) && (await sumiu(d)), 'guardado na tentativa seguinte');
    await foi(
      () => envios(S, ROTULO).at(-1),
      [doce.itemId, { alergenos: { conferido: true, contem: ['Leite', 'Soja'], podeConter: [], gluten: null, lactose: null }, alcool: 'nao', marcas: doce.marcas }],
      'os alérgenos revistos e o álcool vão juntos',
    );
    await fim(t, 'só o álcool');
  }

  // ───────────────────────────────────────────── marcar e ajustar o próprio prato ─────────────
  {
    const t = await naAba(1280, servidor({ depois: { [MUDAR_PRATO]: [{ avisos: R['avisos · o molho marcado'] }] } }));
    const { page, S, main } = t;
    const molho = doNome(DO_CENTRO, 'Molho picante');
    let g = await abrirPrato(t, 'Molho picante');
    await mostra(g, ['Sem ficha técnica: marque no próprio prato', 'O cliente e o atendente leem "não informado".', 'Ninguém respondeu ainda'], 'o prato sem ficha técnica');
    ok(!(await secao(g, 'De onde vem').count()), 'sem insumo, não há "De onde vem"');
    const rodape = g.locator('footer');
    ok((await botao(rodape, 'Fechar').isVisible()) && (await botao(g, 'Salvar prato').isDisabled()), 'sem mudança, só há o que fechar');
    const marcar = secao(g, 'Marcar neste prato');
    await botao(marcar, 'Soja').first().click();
    await marcar.getByLabel('Conferi os alérgenos deste produto', { exact: true }).check();
    await escolha(marcar, 'Contém álcool?', 'Não contém').check();
    ok(await botao(rodape, 'Cancelar').isVisible(), 'com mudança, o pé oferece cancelar');
    const soltar = segurar(S, MUDAR_PRATO);
    await botao(g, 'Salvar prato').click();
    await mostra(rodape, ['Salvando…'], 'enquanto salva, o botão diz');
    soltar();
    ok((await avisou(page, 'Prato salvo.')) && (await sumiu(g)), 'salvo, a gaveta fecha');
    await foi(() => envios(S, MUDAR_PRATO), [[molho.id, { alergenosAjuste: { conferido: true, contem: ['Soja'], podeConter: [], gluten: null, lactose: null }, alcool: 'nao' }]], 'só o que mudou vai: o "cru" não vai em branco');
    await mostra(main, [R['avisos · o molho marcado'].faixa.titulo], 'a lista relida');

    // o ajuste no prato com ficha técnica, com as recusas
    S.proximas[MUDAR_PRATO] = [R['recusa · o álcool é dos insumos'], 'falha', 'queda'];
    g = await abrirPrato(t, 'X-bacon especial');
    await mostra(g, ['Conferido por Marina Lopes', 'O ajuste só soma cuidado, como o contato no preparo. O que um insumo diz se corrige no insumo.', 'Somar ao que vem da ficha: contém'], 'o ajuste só soma');
    ok(await botao(secao(g, 'Ajustar no prato'), '✓ Leite').isDisabled(), 'o que o insumo diz não se desmarca no prato');
    await g.getByLabel('Este prato leva álcool no preparo', { exact: true }).check();
    await escolha(g, 'Cru ou mal passado?', 'Sim').check();
    for (const motivo of [R['recusa · o álcool é dos insumos'].message, 'Não consegui salvar agora. Tente de novo.', SEM_REDE]) {
      await botao(g, 'Salvar prato').click();
      await mostra(g, [motivo], `a recusa fica na gaveta: ${umaLinha(motivo, 50)}`);
    }
    ok((await g.getByLabel('Este prato leva álcool no preparo', { exact: true }).isChecked()) && (await escolha(g, 'Cru ou mal passado?', 'Sim').isChecked()), 'a recusa não perde o que foi marcado');
    await semAvisos(page);
    await botao(g, 'Salvar prato').click();
    ok((await avisou(page, 'Prato salvo.')) && (await sumiu(g)), 'salvo na tentativa seguinte');
    await foi(() => envios(S, MUDAR_PRATO).at(-1), [doNome(DO_CENTRO, 'X-bacon especial').id, { alcool: 'sim', cru: true }], 'o ajuste leva só o álcool e o cru');
    await fim(t, 'marcar e ajustar o prato');
  }

  // ───────────────────────────────────────────── copiar o texto para os aplicativos ─────────────
  {
    const t = await naAba(1280, servidor({ avisos: CHEIO }));
    const { page } = t;
    const burger = doNome(CHEIO, 'Hambúrguer ao ponto');
    const g = await abrirPrato(t, 'Hambúrguer ao ponto');
    await botao(g, 'Copiar o texto').click();
    ok(await avisou(page, 'Texto copiado.'), 'o texto copiado é avisado');
    // O Windows devolve a quebra de linha da área de transferência com o "\r" na frente.
    await fica(async () => (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), `${burger.texto}\n* ${burger.asterisco}`, 'o que foi copiado é o texto do cliente, com a frase do asterisco');
    await fim(t, 'copiar o texto');
  }

  // ───────────────────────────────────────────── carregando, falhou, sem pratos e a resposta de antes ─────────────
  {
    const S = servidor();
    const soltar = segurar(S, AVISOS);
    let t = await naAba(1280, S, 'text=Carregando os pratos');
    await mostra(t.main, ['Avisos ao cliente—'], 'enquanto lê, a contagem não vira zero');
    await conferir(t.page, 'carregando', t.main.getByRole('heading', { name: 'Avisos ao cliente', exact: true }), 'main');
    soltar();
    await fica(() => naLista(t.main), DO_CENTRO.produtos.map((p) => p.nome).sort(), 'a lista chega');
    await fim(t, 'carregando');

    t = await naAba(1280, servidor({ proximas: { [AVISOS]: ['falha'] } }), `text=${NAO_LEU}`);
    await conferir(t.page, 'a leitura que falhou', botao(t.main, 'Tentar de novo'), 'main');
    ok(!(await naLista(t.main)).length, 'a leitura que falhou não mostra prato nenhum');
    await botao(t.main, 'Tentar de novo').click();
    await fica(async () => (await naLista(t.main)).length, DO_CENTRO.produtos.length, '"Tentar de novo" traz a lista');
    await fim(t, 'a leitura que falhou');

    t = await naAba(1280, servidor({ avisos: R['avisos · nenhum produto'] }), 'text=Nenhum produto no cardápio.');
    await mostra(t.main, ['Nenhum produto no cardápio. Cadastre na aba Produtos: cada um começa como "não informado".', '0 pratos'], 'o cardápio vazio');
    ok(!(await t.main.getByPlaceholder('Buscar prato ou alérgeno', { exact: true }).count()), 'sem pratos, não há filtros');
    await conferir(t.page, 'o cardápio vazio', t.main.getByRole('heading', { name: 'Avisos ao cliente', exact: true }), 'main');
    await fim(t, 'o cardápio vazio');

    // A tela no ar antes do servidor: o que falta na resposta é falha, e nunca "não contém".
    t = await naAba(1280, servidor({ avisos: DE_ANTES }), `text=${NAO_LEU}`);
    ok(!(await naLista(t.main)).length, 'a resposta sem as marcas é leitura que falhou, e nunca um prato completo');
    await semOTrecho(t.main, 'Completo', 'a resposta sem as marcas não vira "Completo"');
    await fim(t, 'a resposta de um servidor de antes');
  }

  // ───────────────────────────────────────────── quem pode ─────────────
  {
    let t = await naAba(1280, servidor({ quem: 'semEditar', pacote: R['pacote · da supervisão'] }));
    let g = await abrirPrato(t, 'X-salada');
    await mostra(g, ['Quem confere o rótulo é quem tem a permissão "Estoque: editar".', 'Falta conferir'], 'sem a permissão do estoque, o motivo vem no lugar do botão');
    ok(!(await g.getByRole('button', { name: /^(Conferir|Responder): / }).count()) && !(await botao(g, 'Mandar a foto do rótulo').count()), 'e não há botão que o servidor recusaria');
    ok(await botao(g, 'Salvar prato').isVisible(), 'as marcas do prato continuam com a gerente');
    await conferir(t.page, 'a gaveta sem a permissão', g);
    await mostra(t.main, ['Quem liga a frase é o gerente ou o presidente, em Configurações › Cozinha e alimentos.'], 'o pacote sem quem possa ligar');
    ok(!(await t.main.getByRole('link', { name: 'Ver o ajuste', exact: true }).count()), 'e sem o caminho do ajuste');
    await fim(t, 'sem a permissão do estoque');

    t = await naAba(1280, servidor({ quem: 'supervisao' }));
    g = await abrirPrato(t, 'X-salada');
    ok((await botao(g, 'Conferir: Pão com gergelim').isVisible()) && (await botao(g, 'Mandar a foto do rótulo').isVisible()), 'a supervisão que edita o estoque confere o rótulo');
    await botao(g, 'Mandar a foto do rótulo').click();
    await mostra(painel(t.page, 'Conferir o rótulo'), ['Pão com gergelim. Trocou de marca em 08/01.'], '"Mandar a foto do rótulo" abre no insumo que falta primeiro');
    await fim(t, 'a supervisão');
  }

  // ───────────────────────────────────────────── o pacote da entrega ─────────────
  {
    let t = await naAba(1280, servidor({ proximas: { [TESTE]: [R['recusa · sem impressora'], 'falha'] } }));
    let { page, S, main } = t;
    await mostra(main, ['Aqui a regra não pede o lacre. Ele ajuda quando o cliente diz que o pacote chegou aberto.', 'Pedido 4830 · Rede de teste do cardápio', 'Hambúrguer ao ponto · Milk-shake de doce de leite', 'Contém trigo, soja e leite', 'Produto para consumo imediato.', 'Desligada.'], 'como o pacote sai, e que está desligado');
    ok(!(await main.getByRole('combobox', { name: 'Loja', exact: true }).count()), 'com uma loja só, não há escolha de loja');
    ok((await main.getByRole('link', { name: 'Ver o ajuste', exact: true }).getAttribute('href')) === `/config/cozinha?loja=${CENTRO.id}`, 'o caminho do ajuste leva a loja');
    const testar = botao(main, 'Imprimir um teste');
    for (const motivo of [R['recusa · sem impressora'].message, 'Não consegui mandar o teste agora. Tente de novo.']) {
      await testar.click();
      await mostra(main, [motivo], `o teste que não saiu diz por quê: ${umaLinha(motivo, 50)}`);
    }
    await conferir(page, 'o teste que não saiu', testar, 'main');
    await testar.click();
    ok(await avisou(page, 'Teste mandado para Caixa delivery.'), 'o teste mandado diz para onde');
    await semOTrecho(main, 'Não consegui mandar o teste agora.', 'a falha de antes sai da tela');
    await foi(() => envios(S, TESTE), Array(3).fill([null, { lojaId: CENTRO.id }]), 'o teste leva só a loja');
    await fim(t, 'o pacote desligado');

    // a regra já valendo, duas lojas, e a impressora que saiu de uso
    const valendo = { ...R['pacote · Loja Centro'], regra: { ...R['pacote · as duas ligadas'].regra, obrigatoria: true, texto: 'Em São Paulo, todo pacote leva o lacre e a frase.' } };
    t = await naAba(1280, servidor({ pacote: valendo }));
    ok(await t.main.getByRole('link', { name: 'Ligar a frase', exact: true }).isVisible(), 'com a regra valendo e a frase desligada, o caminho é "Ligar a frase"');
    await fim(t, 'o pacote com a regra valendo');

    t = await naAba(1280, servidor({ pacote: R['pacote · as duas ligadas'] }));
    ({ page, S, main } = t);
    await main.getByRole('combobox', { name: 'Loja', exact: true }).selectOption(NORTE.id);
    await botao(main, 'Imprimir um teste').click();
    ok(await avisou(page, 'Teste mandado para Etiqueta do balcão.'), 'o teste da outra loja sai na etiquetadora dela');
    await foi(() => envios(S, TESTE), [[null, { lojaId: NORTE.id }]], 'o teste vai para a loja escolhida');
    await fim(t, 'o pacote das duas lojas');

    t = await naAba(1280, servidor({ pacote: R['pacote · a impressora saiu de uso'], proximas: { [PACOTE]: ['falha'] } }));
    ({ main } = t);
    await mostra(main, ['Não consegui ler o pacote da entrega agora.'], 'o pacote que não foi lido diz, e a lista continua');
    ok((await naLista(main)).length === DO_CENTRO.produtos.length, 'os pratos não dependem do pacote');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Ligada. A impressora escolhida saiu de uso, e a frase sai na via do pacote.'], 'a impressora que saiu de uso é dita');
    await fim(t, 'a impressora que saiu de uso');
  }

  // ───────────────────────────────────────────── o editor do produto ─────────────
  {
    const t = await noEditor(1280, servidor({ proximas: { [DO_PRATO]: ['falha'] } }));
    const { page, S, main } = t;
    await mostra(main, ['Não consegui ler os avisos deste produto agora.'], 'no editor, a leitura que falhou é dita');
    ok(await botao(main, 'Abrir os avisos').isDisabled(), 'sem a leitura, não há gaveta para abrir');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [doNome(DO_CENTRO, 'X-salada').texto], '"Tentar de novo" traz os avisos do produto');
    const nome = main.locator('#produto-nome');
    await nome.fill('X-salada da casa');
    await botao(main, 'Abrir os avisos').click();
    const g = painel(page, 'X-salada');
    S.depois[ROTULO] = [{ avisos: R['avisos · o pão conferido'] }];
    const d = await abrirRotulo(page, g, 'Conferir: Pão com gergelim');
    await conferi(d).check();
    await guardar(d).click();
    ok(await sumiu(d), 'conferido pelo editor do produto');
    await mostra(g, ['Conferido por Marina Lopes', 'Conferido por Marina Lopes em 19/01.'], 'a gaveta do editor é relida');
    await esc(page, g, null, 'a gaveta do editor');
    ok((await nome.inputValue()) === 'X-salada da casa', 'conferir o rótulo não mexe no que estava digitado no produto');
    await foi(() => vezes(S, AVISOS), 0, 'o editor lê só o produto dele, e não o cardápio inteiro');
    await foi(() => vezes(S, DO_PRATO), 3, 'o produto é lido ao abrir, no "Tentar de novo" e depois de guardar');
    await fim(t, 'o editor do produto');
  }

  // ───────────────────────────────────────────── a loja que ainda não marcou nada ─────────────
  {
    const t = await naAba(1280, servidor({ avisos: R['avisos · nada marcado'] }));
    const { main } = t;
    await mostra(main, ['2 pratos sem informação', 'o atendente responde "não informado".', 'Não informado', 'Sem ficha técnica: marque no próprio prato', 'Falta informar: Pão'], 'quem não marcou nada vê o que falta');
    const g = await abrirPrato(t, 'Cerveja lata');
    await mostra(g, ['Alérgenos: não informado.', 'Contém álcoolNinguém respondeu ainda', 'Não informado'], 'a cerveja que ninguém marcou é "não informado"');
    ok(!(await escolha(g, 'Contém álcool?', 'Sim, contém').isChecked()) && !(await escolha(g, 'Contém álcool?', 'Não contém').isChecked()), 'a resposta do álcool vem em branco: o nome não responde sozinho');
    await fim(t, 'a loja que não marcou nada');
  }

  // ───────────────────────────────────────────── o cardápio do cliente, nos quatro modelos ─────────────
  {
    /** O cartão do produto e o botão de fechar de cada modelo. */
    const MODELOS = { fluxo: ['button.t', 'Fechar'], galeria: ['.g-card', 'Fechar'], balcao: ['.b-row', 'Voltar'], oferta: ['.o-card', 'Fechar'] };
    const CARDAPIO = R['cardápio · Loja Norte'];
    /** O bloco e a frase inteiros, e a página sem barra. As faixas que rolam para o lado são do próprio cardápio. */
    const inteiros = (page) =>
      page.evaluate(() => {
        const doc = document.documentElement;
        const achados = doc.scrollWidth > doc.clientWidth + 1 ? [`página ${doc.scrollWidth}>${doc.clientWidth}`] : [];
        for (const el of document.querySelectorAll('.p-alerg, .p-alerg *, .p-ast')) {
          const r = el.getBoundingClientRect();
          if (el.scrollWidth > el.clientWidth + 1 || r.right > window.innerWidth + 1) achados.push(`"${(el.textContent ?? '').slice(0, 30)}" ${Math.round(r.right)} de ${window.innerWidth}`);
        }
        return achados;
      });
    for (const [tema, [cartao, sair]] of Object.entries(MODELOS)) {
      for (const w of larguras.filter((l) => [320, 390, 768, 1280].includes(l))) {
        const t = await abrir(w, { caminho: `/c/${TOKEN}?tema=${tema}`, espera: `${cartao}:has-text("Hambúrguer ao ponto")` });
        const { page } = t;
        const onde = `${tema}, ${w}`;
        const corpo = page.locator('body');
        const noCartao = (nome) => page.locator(cartao, { hasText: nome }).first();
        await mostra(noCartao('Hambúrguer ao ponto'), ['Hambúrguer ao ponto\u00A0*'], `${onde}: o prato cru leva o asterisco`);
        ok(!(await noCartao('X-salada').textContent()).includes('*'), `${onde}: os outros não levam`);
        await fica(() => page.locator('.p-ast').allTextContents(), [`* ${CARDAPIO.loja.asterisco}`], `${onde}: a frase dele está no pé, uma vez`);
        await fica(() => inteiros(page), [], `${onde}: a vitrine sem barra para o lado`);
        await tirar(page, w, `cardapio-${tema}`);
        for (const [nome, trechos] of [
          ['Hambúrguer ao ponto', ['Alérgenos e avisos', 'CONTÉM: TRIGO, SOJA, LEITE. Contém glúten. Contém lactose.', 'Vale para o produto como vem. Adicionais podem mudar.', `* ${CARDAPIO.loja.asterisco}`]],
          ['Costelinha ao bourbon', ['Alérgenos: não informado. Contém álcool.']],
          ['X-salada', ['CONTÉM: TRIGO, OVOS, SOJA, LEITE.', 'A conferir: um ingrediente trocou de marca ou de fornecedor.']],
        ]) {
          await tocar(noCartao(nome));
          const folha = page.locator(`[role="dialog"][aria-label="${nome}"]`);
          await mostra(folha.locator('section.p-alerg[aria-label="Alérgenos e avisos"]'), trechos, `${onde}: os avisos de ${nome}`);
          await fica(() => inteiros(page), [], `${onde}: os avisos de ${nome}, inteiros`);
          if (nome === 'Hambúrguer ao ponto') await tirar(page, w, `produto-${tema}`);
          await botao(folha, sair).first().click();
          ok(await sumiu(folha), `${onde}: ${nome} fecha`);
        }
        await semOTrecho(corpo, 'Não contém álcool', `${onde}: ninguém respondeu do álcool, e o cardápio não diz que não tem`);
        await fim(t, `${onde}: o cardápio com os avisos`);
      }

      // a loja que não marcou nada: o cardápio de sempre
      const t = await abrir(390, { S: servidor({ cardapio: R['cardápio · nada marcado'] }), caminho: `/c/${TOKEN}?tema=${tema}`, espera: `${cartao}:has-text("Cerveja lata")` });
      const { page } = t;
      await page.locator(cartao, { hasText: 'Cerveja lata' }).first().click();
      const folha = page.locator('[role="dialog"][aria-label="Cerveja lata"]');
      await folha.waitFor({ state: 'visible', timeout: 8000 });
      ok(!(await page.locator('.p-alerg, .p-ast').count()), `${tema}: sem nada marcado, não há bloco nem frase`);
      const tudo = (await page.locator('body').textContent()).toLowerCase();
      ok(!/não informado|alérgeno|álcool/.test(tudo) && !tudo.includes('\u00A0*'), `${tema}: sem nada marcado, o cardápio não fala do assunto`);
      await fim(t, `${tema}: o cardápio de quem não marcou nada`);
    }
  }
}
