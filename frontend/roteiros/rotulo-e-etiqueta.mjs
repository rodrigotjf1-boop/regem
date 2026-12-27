// Roteiro de tela — O RÓTULO NO CADASTRO DO INSUMO e O PRAZO DA ETIQUETA (fase S2 da "Segurança dos alimentos", mig 628 —
// `mockups/regem-seguranca-dos-alimentos.html`, SA-7 a SA-9): Estoque › Produtos, Estoque › Etiquetas e o cartão do prazo em Cadastros ›
// Cardápio. As respostas são as do servidor (`avisos-simulados.mjs`), e o dia é 02/02/2027, com a regra de São Paulo valendo.
//
//  • Em cada largura, com CADA peça ABERTA: a aba das etiquetas com o aviso, a lista dos prazos inteira, o produto de nome comprido, o diálogo
//    de mudar o prazo, a gaveta "Gerar etiqueta" com o aviso e com a pergunta do tipo, e o cadastro do insumo com o rótulo trocado e com o nome
//    de bebida — sem barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima (V45).
//  • Numa largura: o que o "Salvar" do cadastro manda do rótulo, que é só o que mudou (V100, V158); a marca nova que pede outra conferência; o
//    cadastro de todas as lojas, em que a marca não muda daqui; a cópia, que nasce sem ela; mudar o prazo, com a falha, a recusa e a lista relida (V141); o tipo da comida; o prazo do fabricante; a hora de
//    imprimir, que avisa e nunca trava; quem não pode, com o motivo; e a leitura que falhou, que não atrapalha a lista nem o "Gerar" (V37).
import { umaLinha } from './comum.mjs';
import { comOFoco } from './cozinha.mjs';
import { ate, avisou, botao, chega, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import {
  doCadastro, EM_FEVEREIRO, envios, escolha, GERAR, ligados, MUDAR_ITEM, NOVO_ITEM, palco, PRAZO, PRAZO_DA_FICHA, PRAZOS, R, secao, segurar, servidor, tocar, vezes,
} from './avisos-simulados.mjs';

/** O código muda a cada gravação das respostas: vem delas, nunca escrito aqui. */
const CODIGO = R['etiquetas · lista'].etiquetas[0].codigo;
const DO_NORTE = R['prazos · Loja Norte'];
const DEPOIS_DO_ARROZ = R['prazos · o arroz com 3 dias'];
const DEPOIS_DO_DOCE = R['prazos · o doce é doce'];
const DO_FABRICANTE = R['prazos · o ketchup é do fabricante'];
const doPrazo = (nome, uso = 'fechado', r = DO_NORTE) => r.prazos.find((p) => p.nome === nome && p.uso === uso);
const ARROZ = doPrazo('Arroz cozido');
const DOCE = doPrazo('Doce de leite da casa');
const KETCHUP = doPrazo('Ketchup', 'aberto');
const COMPRIDO = 'Maionese de alho com ervas finas da casa';
const TITULO = 'O prazo da etiqueta';
const TROCAR_O_ARROZ = 'Mudar o prazo: Arroz cozido?';
const TROCAR = 'Mudar o prazo vale para esta e para as próximas etiquetas, em todas as lojas.';
const NAO_LEU = 'Não consegui conferir os prazos das etiquetas agora.';
const QUEM_MUDA = 'Quem muda o prazo é quem tem a permissão “Estoque: editar”.';
const SEM_REDE = 'Sem conexão com o servidor. Verifique a internet.';
const LEMBRAM = '2 passam do máximo se a comida for do tipo que o nome lembra.';
/** O que só existe na lista do estoque de agora. O servidor da loja na versão anterior não manda. */
const SO_DA_NOVA = ['alcool', 'rotuloConferido', 'trocaDoRotulo', 'pareceAlcool'];

export default async function roteiroRotuloEEtiqueta({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, abrirPainel, tirar, conferir, esc, fica, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });

  const nasEtiquetas = (w, S = servidor({ prazos: DO_NORTE })) => abrir(w, { S, caminho: '/operacao?aba=etiquetas', espera: `text=${CODIGO}`, agora: EM_FEVEREIRO });
  const noEstoque = (w, S = servidor()) => abrir(w, { S, caminho: '/operacao?aba=produtos', espera: 'button[aria-label="Editar Cheddar"]', agora: EM_FEVEREIRO });
  /** A lista dos prazos, pela linha da aba. */
  async function osPrazos({ page, main }) {
    await tocar(botao(main, 'Conferir os prazos'));
    return painel(page, TITULO);
  }
  async function gerar({ page, main }) {
    await tocar(botao(main, 'Gerar etiqueta'));
    return painel(page, 'Gerar etiqueta de validade');
  }
  /** Escolhe o produto ou a ficha na gaveta "Gerar etiqueta". */
  const daFonte = (e, p) => e.locator('#etq-fonte').selectOption(`${p.fonte}:${p.id}`);
  /** O aviso que a pessoa vê; o que só o leitor de tela diz fica fora dele. */
  const oAviso = (e) => e.locator('form > div', { hasText: 'Dá para imprimir assim mesmo.' });
  const semAviso = (e) => ate(async () => !(await oAviso(e).count()) && !(await chega(e, ['Dá para imprimir assim mesmo.'], 0)).ok, 4000);
  /** O nome em cada linha da lista, na ordem. */
  const naLista = (g) => g.locator('li').evaluateAll((l) => l.map((li) => li.querySelector('button').textContent.trim()));

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t = await nasEtiquetas(w);
    let { page, main } = t;
    await mostra(main, [DO_NORTE.faixa.texto, LEMBRAM, 'Etiquetas de validade'], `${w}: a aba com o aviso do prazo`);
    await conferir(page, `${w}: a aba das etiquetas`, botao(main, 'Conferir os prazos'), 'main');
    await tirar(page, w, 'aba');

    const g = await abrirPainel(page, botao(main, 'Conferir os prazos'), TITULO, `${w}: os prazos`, [
      DO_NORTE.faixa.texto, LEMBRAM, ARROZ.texto, DOCE.texto, 'depois de aberto', 'ficha técnica', DOCE.sugestao.texto, 'É isso', 'Mudar para 3', 'Ver todos os 13', DO_NORTE.faixa.fontes[0],
    ]);
    await fica(() => g.locator('li').count(), 8, `${w}: a lista abre com oito`);
    await botao(g, 'Ver todos os 13').click();
    await fica(() => g.locator('li').count(), 13, `${w}: "Ver todos" mostra os 13`);
    await mostra(g, ['Do fabricante', 'Dentro', doPrazo(COMPRIDO).sugestao.texto], `${w}: os que não pedem ninguém também aparecem`);
    await conferir(page, `${w}: os 13 prazos`, botao(g, 'Mostrar menos'));
    await tirar(page, w, 'prazos', w < 700 ? 2600 : 1900);

    let p = await abrirPainel(page, botao(g, COMPRIDO).first(), COMPRIDO, `${w}: um produto`, [
      'Que comida é esta?', 'Ainda não escolhido', 'Sem o tipo, comparo com o prazo da comida pronta.', 'Fechado', 'Depois de aberto', doPrazo(COMPRIDO).texto, 'O tipo e o prazo valem para todas as lojas.', 'em Cadastros › Cardápio.',
    ]);
    await tirar(page, w, 'produto');
    await esc(page, p, g, `${w}: um produto`);
    p = await abrirPainel(page, botao(g, 'Mudar para 3: Arroz cozido'), TROCAR_O_ARROZ, `${w}: mudar o prazo`, ['Hoje', '5 dias', 'Fica', '3 dias', ARROZ.maximo, 'As próximas etiquetas, em todas as lojas', DO_NORTE.dicaDaTroca]);
    await tirar(page, w, 'mudar');
    await esc(page, p, g, `${w}: mudar o prazo`);
    await esc(page, g, null, `${w}: os prazos`);

    const e = await abrirPainel(page, botao(main, 'Gerar etiqueta'), 'Gerar etiqueta de validade', `${w}: gerar etiqueta`, ['A validade sai da fonte escolhida']);
    await daFonte(e, ARROZ);
    await mostra(oAviso(e), [ARROZ.aviso, 'Mudar para 3 dias', 'O prazo é do fabricante', `Dá para imprimir assim mesmo. ${TROCAR}`], `${w}: o aviso na hora de imprimir`);
    await conferir(page, `${w}: gerar com o aviso`, botao(e, 'Mudar para 3 dias'));
    await tirar(page, w, 'gerar');
    await daFonte(e, doPrazo(COMPRIDO));
    await botao(e, 'Usado (aberto)').click();
    await mostra(oAviso(e), [doPrazo(COMPRIDO, 'aberto').sugestao.texto, 'É isso'], `${w}: a pergunta do tipo na hora de imprimir`);
    ok(!(await botao(e, 'Mudar para 3 dias').count()) && !(await chega(oAviso(e), [TROCAR], 0)).ok, `${w}: dentro do prazo, só a pergunta`);
    await conferir(page, `${w}: gerar com a pergunta do tipo`, botao(e, 'É isso'));
    await esc(page, e, null, `${w}: gerar etiqueta`);
    await fim(t, `${w}: as etiquetas`);

    // o cadastro do insumo, por quem muda o estoque e não cria nem exclui: é a gaveta que se mede aqui, e não a lista
    t = await noEstoque(w, servidor({ quem: 'soEdita' }));
    ({ page, main } = t);
    let c = await abrirPainel(page, botao(main, 'Editar Cheddar'), 'Editar produto', `${w}: o rótulo que trocou`, [
      'Alérgenos, álcool e restrições', 'Olhe o rótulo novo', 'Entrou marca nova em 07/01/2027, depois da conferência do rótulo. Enquanto ninguém confere, o que o antigo diz que não contém deixa de valer.', 'Conferi com o rótulo novo', 'Contém álcool?',
      'Em branco, fica "não informado".', 'Este insumo', 'Cadastro compartilhado: nesta loja só são salvos o estoque mínimo e o que o rótulo diz.',
    ]);
    await tirar(page, w, 'rotulo', w < 700 ? 3700 : 2500);
    await esc(page, c, null, `${w}: o rótulo que trocou`);
    c = await abrirPainel(page, botao(main, 'Editar Vinho tinto para cozinhar'), 'Editar produto', `${w}: o nome de bebida`, ['O nome lembra bebida alcoólica, e ninguém respondeu. Responda abaixo.']);
    await esc(page, c, null, `${w}: o nome de bebida`);
    await fim(t, `${w}: o cadastro do insumo`);
  }

  // ───────────────────────────────────────────── o rótulo no cadastro do insumo ─────────────
  {
    const RESPOSTAS = ['alergenos', 'alcool', 'rotuloConferido'];
    /** O que foi mandado do rótulo: o resto do corpo é do cadastro, e não destas conferências. */
    const doRotulo = (corpo) => Object.fromEntries(Object.entries(corpo).filter(([k]) => RESPOSTAS.includes(k)));
    const parte = (c) => c.locator('section[aria-labelledby="item-estoque-alergenos-titulo"]');
    const conferiu = (c) => c.getByLabel('Conferi com o rótulo novo', { exact: true });
    const t = await noEstoque(1280);
    const { page, S, main } = t;
    /** Abre o insumo, mexe, salva, e compara o que foi mandado do rótulo. Devolve o corpo inteiro. */
    async function salvar(nome, mexer, esperado, rotulo) {
      await tocar(botao(main, `Editar ${nome}`));
      const c = painel(page, 'Editar produto');
      await c.waitFor({ state: 'visible', timeout: 8000 });
      const antes = envios(S, MUDAR_ITEM).length;
      await mexer(c);
      await botao(c, 'Salvar alterações').click();
      ok((await avisou(page, 'Produto atualizado.')) && (await sumiu(c)), `${rotulo}: salvo`);
      await semAvisos(page);
      const mandou = envios(S, MUDAR_ITEM).slice(antes);
      await foi(() => mandou.map(([id, corpo]) => [id, doRotulo(corpo)]), [[doCadastro(nome).id, esperado]], `${rotulo}: o que foi mandado do rótulo`);
      return mandou[0]?.[1] ?? {};
    }
    const doCheddar = doCadastro('Cheddar').alergenos;
    await salvar('Cheddar', async () => {}, {}, 'mudar outra coisa do cadastro');
    await salvar('Cheddar', (c) => conferiu(c).check(), { alergenos: doCheddar, alcool: null, rotuloConferido: true }, 'conferir o rótulo novo');
    await salvar('Cheddar', (c) => botao(parte(c), 'Soja').click(), { alergenos: { ...doCheddar, contem: ['Leite', 'Soja'] }, alcool: null }, 'marcar de novo os alérgenos do rótulo que trocou');

    const comMarca = await salvar(
      'Pão de leite da casa',
      async (c) => {
        await mostra(parte(c), ['Rótulo conferido por Marina Lopes em 19/01/2027.'], 'o cadastro diz quem conferiu o rótulo');
        await semOTrecho(c, 'Cadastro compartilhado', 'o insumo é só desta loja: o cadastro dele muda inteiro daqui');
        const marca = c.locator('#marca-nova');
        await marca.fill('Forno Novo');
        await semOTrecho(c, 'Olhe o rótulo novo', 'a marca em digitação ainda não pergunta nada');
        await botao(c, 'Adicionar').first().click();
        await mostra(parte(c), ['Olhe o rótulo novo', 'A marca Forno Novo entrou depois da conferência do rótulo.'], 'a marca nova pede outra conferência');
        ok(!(await conferiu(c).isChecked()), 'e ninguém conferiu por ela');
        await botao(c, 'Remover a marca Forno Novo').click();
        await mostra(parte(c), ['Rótulo conferido por Marina Lopes em 19/01/2027.'], 'tirada a marca, a conferência volta a valer');
        await marca.fill('Forno Novo');
      },
      {},
      'a marca nova sem a conferência',
    );
    await foi(() => comMarca.marcas, ['Casa do Pão', 'Forno Novo'], 'a marca só digitada entra ao salvar, e o servidor diz que falta conferir');

    // o cadastro de todas as lojas: a resposta que vem com a marca nova é recusada com o motivo, e nada do que a pessoa pôs se perde
    {
      const recusada = R['recusa · o cadastro é de todas as lojas'];
      S.proximas[MUDAR_ITEM] = [recusada];
      await tocar(botao(main, 'Editar Pão brioche'));
      const g = painel(page, 'Editar produto');
      await g.locator('#marca-nova').fill('Forno Novo');
      await botao(g, 'Adicionar').first().click();
      await conferiu(g).check();
      const naoContem = escolha(g, 'Contém álcool?', 'Não contém');
      await naoContem.check();
      await botao(g, 'Salvar alterações').click();
      await mostra(g, [recusada.message], 'a marca nova num cadastro de todas as lojas: o motivo');
      ok((await conferiu(g).isChecked()) && (await naoContem.isChecked()), 'e o que a pessoa respondeu continua na gaveta');
      const antes = envios(S, MUDAR_ITEM).length;
      await botao(g, 'Remover a marca Forno Novo').click();
      await botao(g, 'Salvar alterações').click();
      ok((await avisou(page, 'Produto atualizado.')) && (await sumiu(g)), 'tirada a marca, a resposta é salva');
      await semAvisos(page);
      const mandou = () => envios(S, MUDAR_ITEM).slice(antes).map(([id, corpo]) => [id, corpo.marcas, doRotulo(corpo)]);
      await foi(mandou, [[doCadastro('Pão brioche').id, ['Casa do Pão'], { alcool: 'nao' }]], 'só com o que o rótulo diz');
    }

    const emBranco = async (c) => (await escolha(c, 'Contém álcool?', 'Sim, contém').isChecked()) || (await escolha(c, 'Contém álcool?', 'Não contém').isChecked());
    await salvar('Vinho tinto para cozinhar', async (c) => ok(!(await emBranco(c)), 'o nome de bebida não responde sozinho'), {}, 'a pergunta do álcool sem resposta');
    await salvar('Vinho tinto para cozinhar', (c) => escolha(c, 'Contém álcool?', 'Sim, contém').check(), { alcool: 'sim' }, 'só a resposta do álcool');

    // a cópia é do mesmo produto de outra marca: o rótulo dela ninguém olhou
    await tocar(botao(main, 'Duplicar Pão brioche'));
    let c = painel(page, 'Novo produto');
    await mostra(c, ['Alérgenos, álcool e restrições', 'Não informado'], 'a cópia abre sem a conferência');
    await fica(() => ligados(parte(c)), ['✓ Leite', '✓ Ovos', '✓ Trigo (glúten)'], 'a cópia leva o que o original contém');
    await semOTrecho(c, 'Rótulo conferido por', 'a cópia não diz que alguém conferiu');
    ok(!(await c.getByLabel('Conferi o rótulo', { exact: true }).isChecked()), 'e o "conferi" vem desmarcado');
    await botao(c, 'Cadastrar produto').click();
    ok((await avisou(page, 'Produto cadastrado.')) && (await sumiu(c)), 'a cópia cadastrada');
    await semAvisos(page);
    await tocar(botao(main, 'Novo produto'));
    c = painel(page, 'Novo produto');
    await c.locator('#nome').fill('Azeite');
    await botao(c, 'Cadastrar produto').click();
    ok((await avisou(page, 'Produto cadastrado.')) && (await sumiu(c)), 'o produto novo cadastrado');
    await foi(
      () => envios(S, NOVO_ITEM).map(([, corpo]) => [corpo.nome, doRotulo(corpo)]),
      [
        ['Pão brioche (cópia)', { alergenos: { conferido: false, contem: ['Trigo', 'Ovos', 'Leite'], podeConter: [], gluten: 'sim', lactose: null }, alcool: null }],
        ['Azeite', { alergenos: null, alcool: null }],
      ],
      'a cópia nasce "não informada", e o produto novo sem resposta nenhuma',
    );
    await fim(t, 'o rótulo no cadastro');

    // a tela no ar antes do servidor: o que ele não manda não vira pergunta nem resposta
    const deAntes = R['estoque · itens'].map((i) => Object.fromEntries(Object.entries(i).filter(([k]) => !SO_DA_NOVA.includes(k))));
    const a = await noEstoque(1280, servidor({ itens: deAntes }));
    for (const nome of ['Pão com gergelim', 'Vinho tinto para cozinhar']) {
      await tocar(botao(a.main, `Editar ${nome}`));
      const d = painel(a.page, 'Editar produto');
      await mostra(d, ['Contém álcool?'], `${nome}, num servidor de antes: a gaveta abre`);
      await semOTrecho(d, 'Olhe o rótulo novo', `${nome}, num servidor de antes: nada a perguntar`);
      await semOTrecho(d, 'O nome lembra bebida alcoólica', `${nome}, num servidor de antes: nada a sugerir`);
      await botao(d, 'Salvar alterações').click();
      ok(await sumiu(d), `${nome}, num servidor de antes: salvo`);
      await semAvisos(a.page);
    }
    await foi(() => envios(a.S, MUDAR_ITEM).map(([, corpo]) => doRotulo(corpo)), [{}, {}], 'num servidor de antes, o cadastro não manda nada do rótulo');
    await fim(a, 'o cadastro num servidor de antes');
  }

  // ───────────────────────────────────────────── mudar o prazo ─────────────
  {
    const t = await nasEtiquetas(1280, servidor({ prazos: DO_NORTE, proximas: { [PRAZO]: ['falha', 'queda'] }, depois: { [PRAZO]: [{ prazos: DEPOIS_DO_ARROZ }] } }));
    const { page, S, main } = t;
    const g = await osPrazos(t);
    await fica(() => naLista(g), DO_NORTE.prazos.slice(0, 8).map((p) => p.nome), 'quem pede alguém vem primeiro');
    await botao(g, 'Mudar para 3: Arroz cozido').click();
    const d = painel(page, TROCAR_O_ARROZ);
    const mudar = botao(d, 'Mudar');
    ok(await comOFoco(mudar), 'o diálogo abre com o foco no "Mudar"');
    for (const motivo of ['Não consegui mudar agora. Tente de novo.', SEM_REDE]) {
      await mudar.click();
      ok((await avisou(page, motivo)) && (await d.isVisible()) && (await mudar.isEnabled()), `sem resposta, o diálogo fica para tentar de novo: ${umaLinha(motivo, 50)}`);
      await semAvisos(page);
    }
    const soltar = segurar(S, PRAZO);
    await mudar.click();
    await mostra(d, ['Mudando…'], 'enquanto muda, o botão diz');
    soltar();
    ok((await avisou(page, 'Prazo mudado para 3 dias.')) && (await sumiu(d)), 'mudado, o diálogo fecha');
    await foi(() => envios(S, PRAZO), Array(3).fill([ARROZ.id, { uso: 'fechado', de: 5, para: 3 }]), 'cada tentativa leva o prazo que a tela mostrava e o novo');
    await mostra(g, [DEPOIS_DO_ARROZ.faixa.texto], 'a conta do alto acompanha');
    ok(!(await botao(g, 'Mudar para 3: Arroz cozido').count()), 'o arroz não pede mais nada');
    ok(await comOFoco(g.locator('p[tabindex="-1"]')), 'o botão tocado sumiu, e o foco foi para o alto da lista');
    await foi(() => vezes(S, PRAZOS), 1, 'a resposta da mudança já é a lista: ela não é lida outra vez');
    await esc(page, g, null, 'os prazos');
    ok(await comOFoco(botao(main, 'Conferir os prazos')), 'fechada a lista, o foco volta a quem a abriu');
    await fim(t, 'mudar o prazo');
  }

  // ───────────────────────────────────────────── alguém mudou antes ─────────────
  {
    const t = await nasEtiquetas(1280);
    const { page, S } = t;
    const g = await osPrazos(t);
    await botao(g, 'Mudar para 3: Arroz cozido').click();
    const d = painel(page, TROCAR_O_ARROZ);
    // A lista relida falha uma vez: a última continua à vista, dizendo que é ela.
    Object.assign(S, { prazos: DEPOIS_DO_ARROZ, proximas: { [PRAZO]: [R['recusa · o prazo mudou']], [PRAZOS]: ['falha'] } });
    await botao(d, 'Mudar').click();
    ok((await avisou(page, R['recusa · o prazo mudou'].message)) && (await sumiu(d)), 'o prazo que outra pessoa mudou: a tela diz, e não insiste');
    await mostra(g, [`${NAO_LEU} Mostrando a última leitura.`, DO_NORTE.faixa.texto], 'a releitura que falhou não esvazia a lista');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, [DEPOIS_DO_ARROZ.faixa.texto], 'a lista relida mostra como ficou');
    await semOTrecho(g, 'Mostrando a última leitura.', 'e o aviso da leitura sai');
    await foi(() => vezes(S, PRAZOS), 3, 'lida ao abrir, depois da recusa e no "Tentar de novo"');
    await fim(t, 'alguém mudou antes');
  }

  // ───────────────────────────────────────────── o tipo da comida e o prazo do fabricante ─────────────
  {
    const depois = { [PRAZO_DA_FICHA]: [{ prazos: DEPOIS_DO_DOCE }, { prazos: DEPOIS_DO_ARROZ }, { prazos: DEPOIS_DO_DOCE }], [PRAZO]: [{ prazos: DO_FABRICANTE }, { prazos: DEPOIS_DO_DOCE }] };
    const t = await nasEtiquetas(1280, servidor({ prazos: DEPOIS_DO_ARROZ, depois }));
    const { page, S } = t;
    const g = await osPrazos(t);
    await botao(g, 'É isso: Doce de leite da casa é doce ou sobremesa').click();
    ok(await avisou(page, 'Tipo da comida: doce ou sobremesa.'), 'o tipo que o nome lembra, com um toque');
    ok(await comOFoco(botao(g, 'Doce de leite da casa').first()), 'o "É isso" some, e o foco fica no nome da linha');
    await semAvisos(page);

    await botao(g, 'Doce de leite da casa').first().click();
    let p = painel(page, 'Doce de leite da casa');
    await mostra(p, ['Bolo, pudim, recheio, preparação com leite', 'Fechado', 'Depois de aberto', doPrazo('Doce de leite da casa', 'fechado', DEPOIS_DO_DOCE).texto], 'a ficha técnica, com o tipo e os dois prazos');
    await semOTrecho(p, 'Cadastros › Cardápio', 'a ficha técnica não manda ao cadastro do produto');
    const tipo = p.getByLabel('Que comida é esta?', { exact: true });
    await tipo.selectOption('');
    await mostra(p, ['Sem o tipo, comparo com o prazo da comida pronta.'], 'sem o tipo, a tela diz com o que compara');
    await botao(p, 'Guardar o tipo').click();
    ok((await avisou(page, 'Tipo da comida em branco.')) && (await comOFoco(tipo)), 'o tipo pode voltar a ficar em branco, e o foco fica no campo');
    await tipo.selectOption('doce');
    await botao(p, 'Guardar o tipo').click();
    ok(await avisou(page, 'Tipo da comida: doce ou sobremesa.'), 'e ser escolhido na lista');
    ok(await ate(async () => !(await botao(p, 'Guardar o tipo').count())), 'guardado, não há mais o que guardar');
    await foi(() => envios(S, PRAZO_DA_FICHA), ['doce', null, 'doce'].map((v) => [DOCE.id, { tipo: v }]), 'só o tipo vai');
    await esc(page, p, g, 'a ficha técnica');
    await semAvisos(page);

    await botao(g, 'Ketchup').first().click();
    p = painel(page, 'Ketchup');
    const [fechado, aberto] = [secao(p, 'Fechado'), secao(p, 'Depois de aberto')];
    await mostra(fechado, [doPrazo('Ketchup').texto, 'É um produto comprado pronto, ligado ao estoque e sem ficha técnica. Enquanto está fechado, vale a data que o fabricante imprimiu.'], 'o comprado pronto, fechado: vale o do fabricante');
    ok(!(await fechado.getByRole('button').count()), 'e não há o que mudar nele');
    await botao(aberto, 'O prazo é do fabricante').click();
    ok(await avisou(page, 'Anotado: o prazo é do fabricante.'), 'o prazo do fabricante, dito pela pessoa');
    await mostra(aberto, ['Hoje, 10 dias. É o prazo do fabricante.', 'Alguém da loja disse que este é o prazo do fabricante. Se o número mudar, pergunto de novo.'], 'e a tela diz de onde veio');
    await botao(aberto, 'Não é do fabricante').click();
    ok(await avisou(page, 'Anotado: o prazo não é do fabricante.'), 'dá para desfazer');
    await foi(() => envios(S, PRAZO), [true, false].map((v) => [KETCHUP.id, { uso: 'aberto', de: 10, fabricante: v }]), 'a resposta vale só para o prazo daquele número');
    await botao(aberto, 'Mudar para 3 dias').click();
    const d = painel(page, 'Mudar o prazo: Ketchup, depois de aberto?');
    await mostra(d, ['10 dias', '3 dias'], 'de dentro da gaveta também se muda o prazo, e o diálogo diz qual dos dois');
    await esc(page, d, p, 'mudar o prazo de dentro da gaveta');
    await fim(t, 'o tipo e o fabricante');
  }

  // ───────────────────────────────────────────── a hora de imprimir ─────────────
  {
    const depois = { [PRAZO]: [{ prazos: DEPOIS_DO_ARROZ }], [PRAZO_DA_FICHA]: [{ prazos: DEPOIS_DO_DOCE }] };
    const t = await nasEtiquetas(1280, servidor({ prazos: DO_NORTE, depois }));
    const { page, S } = t;
    const imprimir = (e) => botao(e, 'Gerar e imprimir');
    let e = await gerar(t);
    await semOTrecho(e, 'Dá para imprimir assim mesmo.', 'sem produto escolhido, nada a avisar');
    await daFonte(e, ARROZ);
    await mostra(oAviso(e), [ARROZ.aviso], 'o prazo que passa do máximo é avisado');
    await fica(() => e.locator('p[role="status"]').textContent(), ARROZ.aviso, 'e o leitor de tela diz a mesma frase');
    ok(await imprimir(e).isEnabled(), 'o aviso não trava a impressão');
    await imprimir(e).click();
    ok((await avisou(page, '1 etiqueta(s) gerada(s)')) && (await sumiu(e)), 'a etiqueta sai com o prazo do cadastro');
    await foi(() => envios(S, PRAZO), [], 'imprimir assim mesmo não muda o prazo');
    await semAvisos(page);

    e = await gerar(t);
    await daFonte(e, ARROZ);
    const soltar = segurar(S, PRAZO);
    await botao(e, 'Mudar para 3 dias').click();
    ok(await ate(() => botao(e, 'Mudando o prazo…').isDisabled().catch(() => false)), 'com a troca a caminho, a impressão espera a resposta');
    soltar();
    ok(await avisou(page, 'Prazo mudado para 3 dias.'), 'o prazo mudado com um toque');
    ok((await semAviso(e)) && (await focoEm(page, 'etq-fonte')), 'o aviso sai, e o foco volta ao produto');
    await foi(() => envios(S, PRAZO), [[ARROZ.id, { uso: 'fechado', de: 5, para: 3 }]], 'o que foi mandado da troca');
    await semAvisos(page);

    await daFonte(e, KETCHUP);
    ok(await semAviso(e), 'o ketchup fechado sai com a data do fabricante: nada a avisar');
    await botao(e, 'Usado (aberto)').click();
    await mostra(oAviso(e), [KETCHUP.aviso, 'Mudar para 3 dias', 'O prazo é do fabricante'], 'depois de aberto, conta o prazo de aberto');
    await botao(e, 'Novo (fechado)').click();
    await daFonte(e, DOCE);
    await mostra(oAviso(e), [DOCE.aviso, DOCE.sugestao.texto], 'a ficha técnica sem o tipo: o prazo e a pergunta');
    await botao(e, 'É isso').click();
    ok(await avisou(page, 'Tipo da comida: doce ou sobremesa.'), 'o tipo respondido na hora de imprimir');
    await mostra(oAviso(e), [doPrazo('Doce de leite da casa', 'fechado', DEPOIS_DO_DOCE).aviso], 'o aviso passa a falar do tipo');
    ok(!(await botao(e, 'É isso').count()), 'e a pergunta sai');
    await foi(() => envios(S, PRAZO_DA_FICHA), [[DOCE.id, { tipo: 'doce' }]], 'só o tipo vai');
    await semAvisos(page);
    await imprimir(e).click();
    ok(await sumiu(e), 'a etiqueta da ficha técnica sai');
    await foi(
      () => envios(S, GERAR).map(([, { chave, ...corpo }]) => [/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(chave), corpo]),
      [
        [true, { produtoId: ARROZ.id, tipoUso: 'novo', quantidade: 1 }],
        [true, { fichaId: DOCE.id, tipoUso: 'novo', quantidade: 1 }],
      ],
      'o que vai ao gerar é o de sempre: nada do prazo',
    );
    await fim(t, 'a hora de imprimir');
  }

  // ───────────────────────────────────────────── nada a avisar, e a leitura que falhou ─────────────
  {
    for (const [prazos, onde] of [
      [R['prazos · Loja Centro'], 'todos dentro do prazo'],
      [R['prazos · nenhum'], 'nenhum prazo cadastrado'],
    ]) {
      const t = await nasEtiquetas(1280, servidor({ prazos }));
      await foi(() => vezes(t.S, PRAZOS), 1, `${onde}: os prazos foram lidos`);
      const e = await gerar(t);
      await daFonte(e, ARROZ);
      ok(await semAviso(e), `${onde}: a hora de imprimir é a de sempre`);
      await esc(t.page, e, null, onde);
      ok(!(await botao(t.main, 'Conferir os prazos').count()), `${onde}: a aba é a de sempre`);
      await fim(t, onde);
    }

    // o ajuste "Avisar na impressão da etiqueta" desligado: a lista continua avisando
    let t = await nasEtiquetas(1280, servidor({ prazos: { ...DO_NORTE, avisarAoImprimir: false } }));
    let e = await gerar(t);
    await daFonte(e, ARROZ);
    ok(await semAviso(e), 'com o ajuste desligado, a hora de imprimir não avisa');
    await esc(t.page, e, null, 'com o ajuste desligado');
    ok(await botao(t.main, 'Conferir os prazos').isVisible(), 'e a aba continua avisando');
    await fim(t, 'com o ajuste desligado');

    t = await nasEtiquetas(1280, servidor({ prazos: DO_NORTE, proximas: { [PRAZOS]: ['falha'] } }));
    await mostra(t.main, [NAO_LEU, CODIGO], 'a leitura que falhou é dita, e a lista das etiquetas continua');
    await conferir(t.page, 'a leitura dos prazos que falhou', botao(t.main, 'Tentar de novo'), 'main');
    e = await gerar(t);
    await daFonte(e, ARROZ);
    ok((await semAviso(e)) && (await botao(e, 'Gerar e imprimir').isEnabled()), 'gerar a etiqueta não depende da leitura dos prazos');
    await esc(t.page, e, null, 'gerar sem a leitura dos prazos');
    await botao(t.main, 'Tentar de novo').click();
    await mostra(t.main, [DO_NORTE.faixa.texto], '"Tentar de novo" traz os prazos');
    await fim(t, 'a leitura que falhou');
  }

  // ───────────────────────────────────────────── quem pode ─────────────
  {
    let t = await nasEtiquetas(1280, servidor({ quem: 'semEditar', prazos: DO_NORTE }));
    ok(!(await botao(t.main, 'Gerar etiqueta').count()), 'sem "Estoque: editar" não se gera etiqueta, como antes');
    const g = await osPrazos(t);
    await botao(g, 'Ver todos os 13').click();
    await mostra(g, ['Passa do máximo', 'Dentro', 'Do fabricante', QUEM_MUDA], 'quem não muda vê a situação de cada um, e o motivo');
    ok(!(await g.getByRole('button', { name: /^(Mudar para|É isso)/ }).count()), 'e não há botão que o servidor recusaria');
    await botao(g, 'Ketchup').first().click();
    const p = painel(t.page, 'Ketchup');
    await mostra(p, [KETCHUP.texto, QUEM_MUDA], 'na gaveta do produto também');
    ok((await p.getByLabel('Que comida é esta?', { exact: true }).isDisabled()) && !(await p.getByRole('button', { name: /^(Mudar|O prazo é|Não é|É isso|Guardar)/ }).count()), 'sem nada para mudar');
    await conferir(t.page, 'a gaveta de quem não muda', p);
    await fim(t, 'quem não muda');

    t = await nasEtiquetas(1280, servidor({ quem: 'equipe', prazos: DO_NORTE }));
    ok((await t.main.locator('#etiquetas-leitor').isVisible()) && !(await botao(t.main, 'Conferir os prazos').count()), 'a equipe lê as etiquetas como sempre');
    await foi(() => vezes(t.S, PRAZOS), 0, 'e a tela dela nem pergunta os prazos');
    await fim(t, 'a equipe');
  }

  // ───────────────────────────────────────────── o cartão em Cadastros › Cardápio ─────────────
  {
    const noCardapio = async (S) => {
      const t = await abrir(1280, { S, caminho: '/produtos', espera: 'text=Mostrar código PDV', agora: EM_FEVEREIRO });
      await botao(t.main, 'Avisos ao cliente').click();
      return { ...t, titulo: t.main.getByRole('heading', { name: TITULO, exact: true }) };
    };
    let t = await noCardapio(servidor({ prazos: DO_NORTE, proximas: { [PRAZOS]: ['falha'] }, depois: { [PRAZO]: [{ prazos: DEPOIS_DO_ARROZ }] } }));
    await mostra(t.main, [NAO_LEU], 'no cardápio, a leitura que falhou é dita no cartão');
    await botao(t.main, 'Tentar de novo').click();
    await tocar(botao(t.main, 'Mudar para 3: Arroz cozido'));
    const d = painel(t.page, TROCAR_O_ARROZ);
    await botao(d, 'Mudar').click();
    ok((await avisou(t.page, 'Prazo mudado para 3 dias.')) && (await sumiu(d)), 'o mesmo prazo muda pelo cartão do cardápio');
    await foi(() => envios(t.S, PRAZO), [[ARROZ.id, { uso: 'fechado', de: 5, para: 3 }]], 'com o mesmo corpo');
    await mostra(t.main, [DEPOIS_DO_ARROZ.faixa.texto], 'o cartão acompanha');
    ok(await comOFoco(t.titulo), 'e o foco vai para o título do cartão');
    await fim(t, 'o cartão do cardápio');

    t = await noCardapio(servidor({ prazos: R['prazos · nenhum'] }));
    await mostra(t.main, [R['prazos · nenhum'].faixa.texto], 'sem prazo cadastrado, o cartão diz');
    await conferir(t.page, 'o cartão sem prazo nenhum', t.titulo, 'main');
    await fim(t, 'o cartão sem prazo nenhum');
  }
}
