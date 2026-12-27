// Roteiro de tela: Vencimentos › FISCALIZAÇÃO (fase QF1, mig 633 — `mockups/regem-quando-o-fiscal-chega.html`, QF-1 a QF-14): os papéis que o fiscal
// deixou, cada um com o último dia e o dia seguro. O servidor é o de `fiscalizacao-simulada.mjs`, com as respostas gravadas da API.
//
//  • Em cada largura, com CADA peça ABERTA: a lista, a gaveta de cada papel e cada janela dela, "Guardar um papel", o papel que espera na caixa (com e sem
//    o leitor de documentos), o auto em Vencimentos, a parte da gerência, os ajustes e a tela sem nenhum papel — sem barra para o lado, nada fora da janela,
//    nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); só a resposta da última leitura (V64); a falha que não vira "nenhum papel" (V37); o
//    que outra pessoa já mudou (V141); a resposta que se perdeu e o toque repetido (V149); a peça desligada, com Vencimentos como sempre foi; e a gerência,
//    que nunca lê nada do papel (QF-11).
//
// O relógio do aparelho fica em OUTRO dia de propósito: o dia e a hora da tela são os da loja, que o servidor diz.
import { comALojaEscolhida, tokenFalso, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, dormir, espacos, focoEm, igual, painel, relogioEm, semAcento, semAvisos, sumiu } from './medidas.mjs';
import {
  ABRIR, AJUSTES, atender, CAIXA, CENTRO, comOConferido, comOQueChegou, consultas, CORRIGIR, envios, G, GUARDAR_NO_LEITOR, ID, imagem, L, LISTA, listar, MANDAR, NO_CASO, NO_PONTO,
  NORTE, O_AUTO, pdf, PORTA, R, SALVAR, salvarAjustes, segurar, semChave, servidor, UUID,
} from './fiscalizacao-simulada.mjs';

const AGORA = Date.parse('2027-02-27T23:50:00-03:00');
const HOJE = R.lista.hoje;
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const CAMINHO = '/vencimentos?parte=fiscalizacao';
const PARTES = '[aria-label="Partes de Vencimentos"]';
const SEM_RESPOSTA = 'Não tive resposta do Regem. Confira a internet e toque de novo: o que já foi feito não se repete.';
const FALTA = 'Confira os campos marcados.';
const NENHUM = 'Nenhum fiscal por aqui ainda';
const DE_ANTES = 'Não consegui atualizar agora. O que está na tela é da leitura anterior.';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Sérgio Lima' });
/** O gerente da Loja Norte. */
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Paulo Reis', uni: NORTE.id });
const de = (cat) => tokenFalso({ cat, perfil: cat, nome: 'Ana Exemplo', uni: CENTRO.id });

// ── o que cada resposta põe na tela ──────────────────────────────────────────────────────────
const naLista = (l) =>
  [
    l.faixa.titulo, l.faixa.texto, 'O que pede você', ...l.pede.flatMap((x) => [x.titulo, x.texto]), 'Os próximos dias', ...l.proximos.flatMap((x) => [x.quando, x.texto, x.qual]), 'Papéis do fiscal',
    ...l.itens.flatMap((x) => [x.orgao, `${x.que} · ${x.loja}`, x.assunto, x.chegou ?? 'Falta dizer', x.ultimo, x.seguro ?? 'Não tem', x.nome, x.nota]),
  ].filter(Boolean);
/** Tudo o que o servidor mandou do papel: a gaveta tem de mostrar cada pedaço. */
const doPapel = (g) =>
  [
    g.sub, g.topo.titulo, g.topo.texto, g.diz.titulo, ...[...g.diz.linhas, ...g.prazo].flatMap((x) => [x.rotulo, x.valor, x.nota]), g.lei?.frase, g.lei?.lei, g.caixa,
    ...(g.antesDePagar ? ['Antes de pagar', ...g.antesDePagar.itens.flatMap((x) => [x.titulo, x.detalhe, x.rotulo, x.fonte?.lei]), g.antesDePagar.dica] : []),
    ...g.pontos.flatMap((x) => [x.texto, x.detalhe, x.rotulo]), ...g.fotos.map((x) => x.nome), ...g.historia.flatMap((x) => [x.quando, x.texto]),
  ].filter(Boolean);
const daGerencia = (l) =>
  [
    l.faixa.titulo, l.faixa.texto, 'A sua parte', ...l.pontos.flatMap((x) => [x.texto, x.detalhe, x.rotulo]),
    ...(l.visitas ? ['As visitas da loja', ...l.visitas.flatMap((x) => [x.orgao, x.quando, x.soOrientou ? 'Só orientou' : 'Com o presidente'])] : []),
  ].filter(Boolean);
const BOTAO_DA_ACAO = {
  conferir: 'Conferir o papel', protocolo: 'Anotar o protocolo', decisao: 'Chegou a decisão', ponto: 'Pôr na lista da loja', editar: 'Corrigir', desfazer: 'Desfazer o último passo', descartar: /^(Descartar|Foi engano)$/,
};

/** Nada disto é da gerência: as palavras do papel, e cada valor que só a resposta do presidente tem. */
const COM_PAPEL = ['procon', 'vigi', 'trab', 'bomb', 'dez'].map(G);
const SO_DO_PRESIDENTE = [
  ...['auto de infração', 'pedido de informação', 'último dia', 'dia seguro', 'prazo escrito', 'prazo correndo', 'esperando a decisão', 'a loja soube em', 'urgente', 'defesa', 'multa', 'protocolo'],
  ...['advogado', 'contabilidade', 'dr. reis', 'rita', 'r$', '2026/88120', CENTRO.nome, R.lista.faixa.titulo, R.lista.faixa.texto],
  ...COM_PAPEL.flatMap((g) => [g.campos.numero, g.campos.assunto, g.topo.titulo, g.topo.texto]),
]
  .filter(Boolean)
  .map(semAcento);
/** O que a pessoa lê, e o que o leitor de tela diz dos botões e dos campos. */
const tudoNaTela = async (page) =>
  espacos(
    semAcento(
      await page.evaluate(() =>
        [...document.querySelectorAll('main, [role="dialog"], [role="alertdialog"], [aria-live]')]
          .flatMap((raiz) => [
            raiz.innerText,
            ...[...raiz.querySelectorAll('[aria-label], [placeholder], [title], [alt]')].flatMap((el) => ['aria-label', 'placeholder', 'title', 'alt'].map((a) => el.getAttribute(a) ?? '')),
          ])
          .join('\n'),
      ),
    ),
  );

export default async function roteiroFiscalizacao({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  /** Nenhum destes textos na tela, até o prazo: o que estava lá pode levar um instante para sair. */
  const semNada = async (loc, textos, rotulo) => {
    let achou = textos;
    await ate(async () => {
      const t = espacos(await loc.textContent().catch(() => null));
      achou = textos.filter((x) => t.includes(x));
      return !achou.length;
    }, 4000);
    ok(!achou.length, `${rotulo}${achou.length ? ` (apareceu: ${umaLinha(achou.join(' | '))})` : ''}`);
  };

  async function abrir(w, { S = servidor(), token = S.nivel === 'gerente' ? GERENTE : PRESIDENTE, loja, caminho = CAMINHO, espera = PARTES } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, loja ?? (S.nivel === 'gerente' ? NORTE.id : 'todas'));
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte: o erro nela aparece como falha, e as outras seguem. */
  async function parte(nome, abre, passos) {
    let t;
    try {
      t = await abre();
      await passos(t);
      await fim(t, nome);
    } catch (e) {
      ok(false, `${nome}: parou no meio (${umaLinha(e?.message, 300)})`);
      await t?.ctx.close().catch(() => {});
    }
  }

  /** A gaveta do papel está pronta quando aparece "O que aconteceu", a última parte dela. */
  async function aberta(page, g) {
    const peca = painel(page, g.titulo);
    await peca.getByRole('heading', { name: 'O que aconteceu', exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return peca;
  }
  async function abrirPapel(page, g) {
    await botao(page, `Abrir: ${g.titulo}, ${g.loja}`).first().click();
    return aberta(page, g);
  }
  /** O papel que o endereço abre: o aviso do Mister chega assim. */
  async function peloEndereco(w, S, g, id = g.id) {
    const t = await abrir(w, { S, caminho: `${CAMINHO}&abrir=${id}` });
    return { ...t, peca: await aberta(t.page, g) };
  }
  /** Abre uma janela pelo botão da gaveta. */
  async function janela(page, g, acao, titulo = acao, qual = painel) {
    await botao(g, acao).click();
    const d = qual(page, titulo);
    await d.waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }
  const escrever = async (d, id, texto) => {
    await d.locator(`#${id}`).fill('');
    await d.locator(`#${id}`).pressSequentially(texto);
  };
  /** Marca uma das escolhas pela caixa dela: embaixo do rótulo pode haver uma dica. */
  const escolher = (peca, rotulo) => peca.getByRole('radio', { name: new RegExp(`^${rotulo}`) }).check();
  /** A foto escolhida só vale depois da prévia. */
  const porAFoto = async (d, id, rotulo) => {
    await d.locator(`#${id}`).setInputFiles(imagem());
    await d.getByAltText(`Prévia: ${rotulo}`, { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
  };
  const paginas = async (g, arquivos) => {
    await g.getByLabel('Arquivo do papel', { exact: true }).setInputFiles(arquivos);
    await botao(g, arquivos[0].mimeType === 'application/pdf' ? 'Tirar o PDF' : 'Mais uma página').waitFor({ state: 'visible', timeout: 15000 });
  };
  const naParte = (page, nome) => botao(page.locator(PARTES), nome);
  const doFiscal = (S) => S.pedidos.filter((x) => x.includes('/fiscalizacao'));
  async function nadaDoPapel(page, onde) {
    const t = await tudoNaTela(page);
    const achou = SO_DO_PRESIDENTE.filter((x) => t.includes(x));
    ok(!achou.length, `${onde}: nada do papel para a gerência${achou.length ? ` (apareceu: ${umaLinha(achou.join(' | '), 300)})` : ''}`);
  }

  // ── o servidor simulado é fiel ao gravado ──
  for (const [nome, filtro] of [['lista', {}], ['lista · busca', { busca: 'camara' }], ['lista · Loja Centro', { lojaId: CENTRO.id }], ['lista · urgentes da Loja Norte', { situacao: 'urgente', lojaId: NORTE.id }]])
    foi(listar(R.lista, filtro), R[nome], `${nome}: o filtro refeito aqui bate com o do servidor`);
  foi(salvarAjustes(R.ajustes, { versao: 1, advogado: 7, gerenteVisitas: false }), R['ajustes · salvos'], 'os ajustes salvos aqui batem com os do servidor');

  // ── em cada largura, cada peça aberta ──
  async function naLargura(w) {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };
    const alta = (noCelular, noPc) => (w < 700 ? noCelular : noPc);

    // a lista
    const t = await abrir(w);
    const { page, main } = t;
    await mostra(main, naLista(R.lista), `${w}: a lista, o que pede você e os próximos dias`);
    const LEGENDA = 'Papéis do fiscal, com o último dia e o dia seguro';
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator(`ul[aria-label="${LEGENDA}"]`).count();
      tabela = await main.locator('table caption', { hasText: LEGENDA }).count();
      return w < 1024 ? cartoes === 1 && !tabela : cartoes + tabela === 1;
    }, 3000);
    ok(umaForma, `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
    await conferir(page, `${w}: a lista`, page.locator('#fiscal-papeis'), 'main');
    await tirar(page, 'lista', alta(3600, 1700));

    // o auto com o prazo correndo, e cada janela dele
    await botao(page, `Ver o papel: ${G('vigi').titulo}, ${G('vigi').loja}`).click();
    let g = await aberta(page, G('vigi'));
    await mostra(g, doPapel(G('vigi')), `${w}: o auto, inteiro`);
    await conferir(page, `${w}: o auto`, g);
    await tirar(page, 'auto', alta(3400, 2200));
    let d = await janela(page, g, 'Anotar o protocolo');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Escreva o número, ou marque que não deram.'], `${w}: sem o número, a janela pede ou ele ou a marca`);
    await conferir(page, `${w}: o protocolo, com o que falta`, d);
    await tirar(page, 'protocolo', alta(1200, 1000));
    await escolher(d, 'Paguei a multa, sem defesa');
    await mostra(d, ['Paga em', 'O Regem não paga nada: só anota o que você já pagou.'], `${w}: a multa paga`);
    await conferir(page, `${w}: a multa paga`, d);
    await esc(page, d, g, `${w}: o protocolo`);
    d = await janela(page, g, 'Corrigir');
    await d.locator('#fiscal-orgao').selectOption('outro');
    await d.locator('#fiscal-prazo-como').selectOption('data');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Escreva o nome do órgão.', 'Diga a data que está escrita.', FALTA], `${w}: corrigir, com o que falta marcado`);
    await conferir(page, `${w}: corrigir`, d);
    await tirar(page, 'corrigir', alta(1700, 1500));
    await esc(page, d, g, `${w}: corrigir`);
    d = await janela(page, g, 'Pôr na lista da loja');
    await botao(d, 'Pôr na lista').click();
    await mostra(d, ['Escreva o que é para arrumar, uma coisa por linha.'], `${w}: a lista da loja pede o que arrumar`);
    await conferir(page, `${w}: pôr na lista da loja`, d);
    await esc(page, d, g, `${w}: pôr na lista da loja`);
    const oPonto = G('vigi').pontos.find((x) => !x.feito).texto;
    d = await janela(page, g, `Já fiz: ${oPonto}`, 'Já fez?');
    await porAFoto(d, 'fiscal-feito-foto', 'foto de como ficou');
    await conferir(page, `${w}: já fez, com a foto`, d);
    await tirar(page, 'ja-fez', alta(900));
    await esc(page, d, g, `${w}: já fez`);
    d = await janela(page, g, `Tirar da lista: ${oPonto}`, 'Tirar da lista da loja?', alerta);
    await conferir(page, `${w}: tirar da lista da loja`, d);
    await esc(page, d, g, `${w}: tirar da lista da loja`);
    d = await janela(page, g, 'Avisar o advogado');
    await mostra(d, [G('vigi').recado.mensagem, 'Quem manda é você'], `${w}: o recado pronto`);
    await conferir(page, `${w}: o recado pronto`, d);
    await tirar(page, 'recado');
    await esc(page, d, g, `${w}: o recado pronto`);
    await esc(page, g, null, `${w}: o auto`);

    // os outros papéis: o pedido em horas, os dias úteis, a caixa do Ministério, a defesa entregue e a visita sem papel
    for (const nome of ['procon', 'bomb']) {
      g = await abrirPapel(page, G(nome));
      await mostra(g, doPapel(G(nome)), `${w}: ${nome}, inteiro`);
      await conferir(page, `${w}: ${nome}`, g);
      await tirar(page, nome, alta(3000, 1900));
      await esc(page, g, null, `${w}: ${nome}`);
    }
    g = await abrirPapel(page, G('trab'));
    await mostra(g, doPapel(G('trab')), `${w}: o pedido do Ministério, inteiro`);
    await conferir(page, `${w}: o pedido do Ministério`, g);
    d = await janela(page, g, 'Corrigir');
    await mostra(d, ['Entrou na caixa do Ministério em', 'O aviso vale como lido em 15 dias, mesmo fechado.'], `${w}: o papel do trabalho pergunta da caixa`);
    await conferir(page, `${w}: corrigir o papel do trabalho`, d);
    await esc(page, d, g, `${w}: corrigir o papel do trabalho`);
    d = await janela(page, g, 'Avisar a contabilidade');
    await conferir(page, `${w}: o recado à contabilidade`, d);
    await esc(page, d, g, `${w}: o recado à contabilidade`);
    await esc(page, g, null, `${w}: o pedido do Ministério`);
    g = await abrirPapel(page, G('dez'));
    await mostra(g, doPapel(G('dez')), `${w}: a defesa entregue, inteira`);
    await conferir(page, `${w}: a defesa entregue`, g);
    d = await janela(page, g, 'Chegou a decisão');
    await escolher(d, 'A multa ficou');
    await d.locator('#fiscal-novo-prazo-como').selectOption('dias');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Escreva o número que está no papel.', 'Conto do dia seguinte ao que chegou.'], `${w}: a decisão, com o que falta`);
    await conferir(page, `${w}: a decisão`, d);
    await tirar(page, 'decisao', alta(1400, 1200));
    await esc(page, d, g, `${w}: a decisão`);
    d = await janela(page, g, 'Desfazer o último passo', 'Desfazer o último passo?');
    await conferir(page, `${w}: desfazer`, d);
    await esc(page, d, g, `${w}: desfazer`);
    await esc(page, g, null, `${w}: a defesa entregue`);
    g = await abrirPapel(page, G('bal'));
    await mostra(g, doPapel(G('bal')), `${w}: a visita sem papel, inteira`);
    await conferir(page, `${w}: a visita sem papel`, g);
    d = await janela(page, g, 'Corrigir');
    await conferir(page, `${w}: corrigir a visita`, d);
    await esc(page, d, g, `${w}: corrigir a visita`);
    d = await janela(page, g, 'Foi engano', 'Esta visita foi engano?', alerta);
    await conferir(page, `${w}: a visita foi engano`, d);
    await esc(page, d, g, `${w}: a visita foi engano`);
    await esc(page, g, null, `${w}: a visita sem papel`);

    // guardar um papel: o que falta, e as páginas
    await botao(page, 'Guardar um papel').click();
    g = painel(page, 'Guardar um papel');
    await g.locator('#fiscal-de-quem').selectOption('outro');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Tire a foto do papel, ou escolha o arquivo.', 'Escolha a loja.', 'Diga em que dia o papel chegou.', 'Escreva o nome do órgão.', FALTA], `${w}: guardar um papel, com o que falta marcado`);
    await conferir(page, `${w}: guardar um papel, com o que falta`, g);
    await tirar(page, 'guardar', alta(1200, 1000));
    await paginas(g, [imagem('pagina-1.png'), imagem('pagina-2.png')]);
    await conferir(page, `${w}: guardar um papel, com duas páginas`, g);
    await tirar(page, 'guardar-paginas', alta(1500, 1200));
    await esc(page, g, null, `${w}: guardar um papel`);
    await fim(t, `${w}, os papéis`);

    // o papel que a gerência mandou espera o presidente conferir: sem o leitor de documentos, à mão
    const c = await abrir(w, { S: comOQueChegou() });
    g = await abrirPapel(c.page, G('chegou'));
    await mostra(g, doPapel(G('chegou')), `${w}: o papel que espera, inteiro`);
    await conferir(c.page, `${w}: o papel que espera`, g);
    d = await janela(c.page, g, 'Conferir o papel');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Diga o prazo que está escrito, ou que o papel não diz.', FALTA], `${w}: conferir pede o prazo`);
    await conferir(c.page, `${w}: conferir o papel`, d);
    await tirar(c.page, 'conferir', alta(1700, 1500));
    await esc(c.page, d, g, `${w}: conferir o papel`);
    d = await janela(c.page, g, 'Descartar', 'Descartar este papel?', alerta);
    await conferir(c.page, `${w}: descartar o papel`, d);
    await esc(c.page, d, g, `${w}: descartar o papel`);
    await fim(c, `${w}, o papel que espera`);

    // com o leitor, é na gaveta dele; e o auto, em Vencimentos, leva à Fiscalização
    const l = await abrir(w, { S: comOQueChegou({ leitor: true }) });
    g = await abrirPapel(l.page, G('chegou'));
    await botao(g, 'Conferir o papel').click();
    d = painel(l.page, 'A gerência mandou: Auto de infração');
    await mostra(d, ['Lido: PDF, 2 páginas', 'Nada é guardado antes de você conferir.'], `${w}: conferir com o leitor`);
    await semNada(d, ['Quantos dias antes é seguro'], `${w}: os dias de folga ficam na Fiscalização`);
    await conferir(l.page, `${w}: conferir com o leitor`, d);
    await fim(l, `${w}, conferir com o leitor`);
    const v = await abrir(w, { S: servidor({ leitor: true }), caminho: `/vencimentos?papel=${O_AUTO.id}` });
    g = painel(v.page, O_AUTO.nome);
    await botao(g, 'Abrir em Fiscalização').waitFor({ state: 'visible', timeout: 8000 });
    await semNada(g, ['a DMS sugere'], `${w}: a folga do auto não é mais a de Vencimentos`);
    await conferir(v.page, `${w}: o auto em Vencimentos`, g);
    await botao(g, 'Editar').click();
    d = painel(v.page, `Editar: ${O_AUTO.nome}`);
    await mostra(d, ['Os dias de folga deste papel ficam em Fiscalização › Ajustes.'], `${w}: editar diz onde ficam os dias de folga`);
    await conferir(v.page, `${w}: editar o auto em Vencimentos`, d);
    await fim(v, `${w}, o auto em Vencimentos`);

    // a parte da gerência
    const m = await abrir(w, { S: servidor({ nivel: 'gerente' }) });
    await mostra(m.main, daGerencia(R['lista · gerente']), `${w}: a parte da gerência`);
    await nadaDoPapel(m.page, `${w}: a parte da gerência`);
    await conferir(m.page, `${w}: a parte da gerência`, m.page.locator('#fiscal-sua-parte'), 'main');
    await tirar(m.page, 'gerencia', alta(1500));
    d = await janela(m.page, m.main, `Já fiz: ${R['lista · gerente'].pontos[0].texto}`, 'Já fez?');
    await nadaDoPapel(m.page, `${w}: a gerência diz que já fez`);
    await conferir(m.page, `${w}: a gerência diz que já fez`, d);
    await esc(m.page, d, null, `${w}: a gerência diz que já fez`);
    await botao(m.page, 'Mandar um papel ao presidente').click();
    g = painel(m.page, 'Mandar um papel ao presidente');
    await botao(g, 'Mandar ao presidente').click();
    await mostra(g, ['Tire a foto do papel, ou escolha o arquivo.', 'A foto vai direto ao presidente. Ela não fica com você, nem na lista da loja.', FALTA], `${w}: a gerência manda um papel`);
    await nadaDoPapel(m.page, `${w}: a gerência manda um papel`);
    await conferir(m.page, `${w}: a gerência manda um papel`, g);
    await tirar(m.page, 'gerencia-mandar', alta(1100));
    await fim(m, `${w}, a gerência`);

    // os ajustes
    const a = await abrir(w);
    await botao(a.page, 'Ajustes').click();
    await a.page.locator('#fiscal-ajustes-advogado').selectOption('7');
    await a.page.locator('#fiscal-ajustes-gerenteVisitas').click();
    await mostra(
      a.main,
      ['Ajustes da Fiscalização', 'Na hora da visita', 'Avisar você quando o fiscal chegar', 'Ligado', 'Muda em Mister › Avisos e relatórios', 'O do papel', 'Só presidente e C&O', 'Assinar, entregar a defesa ou pagar', 'Não faz', '2 alterações ainda não salvas'],
      `${w}: os ajustes`,
    );
    await conferir(a.page, `${w}: os ajustes`, a.page.locator('#fiscal-ajustes-titulo'), 'main');
    await tirar(a.page, 'ajustes', alta(2200, 1300));
    d = await janela(a.page, a.page, 'Salvar alterações', 'Salvar as alterações?');
    await mostra(d, ['Dias que o advogado precisa: 7 dias', 'Vê as visitas da loja dele, sem o papel: desligado', 'Vale também para os papéis que ainda estão com o prazo correndo.'], `${w}: salvar mostra o que muda`);
    await conferir(a.page, `${w}: salvar os ajustes`, d);
    await esc(a.page, d, null, `${w}: salvar os ajustes`);
    d = await janela(a.page, a.page, 'Voltar à Fiscalização', 'Sair sem salvar?', alerta);
    await conferir(a.page, `${w}: sair sem salvar`, d);
    await botao(d, 'Continuar editando').click();
    ok((await a.page.locator('#fiscal-ajustes-advogado').inputValue()) === '7', `${w}: continuar editando guarda o que mudou`);
    await fim(a, `${w}, os ajustes`);

    // nenhum papel ainda, com as quatro partes de Vencimentos ligadas
    const n = await abrir(w, { S: servidor({ governo: true, lista: R['lista · nenhum papel'] }) });
    await mostra(n.main, [NENHUM, 'Já tem um papel guardado na gaveta? Fotografe, e eu conto o prazo.'], `${w}: nenhum papel ainda`);
    foi((await n.page.locator(PARTES).getByRole('button').allTextContents()).map((x) => x.trim()), ['Papéis e prazos', 'Fiscalização', 'Caixas do governo', 'Diário da Justiça'], `${w}: as quatro partes de Vencimentos`);
    await conferir(n.page, `${w}: nenhum papel ainda`, n.main.getByText(NENHUM), 'main');
    await tirar(n.page, 'nenhum');
    await fim(n, `${w}, nenhum papel ainda`);
  }
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}: parou no meio (${umaLinha(e?.message, 300)})`));

  // ── daqui em diante, numa largura: o que vai em cada envio e o que a tela faz com cada resposta ──
  const W = 1280;
  const DO_AUTO = `${NO_CASO}protocolo`;
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: new RegExp(`^${nome}`) });
  const osPapeis = (main) => main.locator('section[aria-labelledby="fiscal-papeis"]');
  const desligado = async (b, rotulo) => ok(await ate(() => b.isDisabled(), 3000), rotulo);
  /** Quantas vezes a tela leu este papel. */
  const lidas = (S, id) => S.pedidos.filter((x) => x === `GET /fiscalizacao/casos/${id}`).length;
  /** O toque que abre um arquivo em outra aba. */
  async function abreAba(page, tocar, rotulo) {
    const [aba] = await Promise.all([page.waitForEvent('popup', { timeout: 8000 }), tocar()]);
    ok(await ate(() => /^blob:/.test(aba.url())), `${rotulo} (${umaLinha(aba.url(), 60)})`);
    await aba.close();
  }
  async function soOQueDa(peca, g, onde) {
    const tem = [];
    for (const [acao, nome] of Object.entries(BOTAO_DA_ACAO)) if (await peca.getByRole('button', { name: nome, exact: true }).count()) tem.push(acao);
    foi(tem.sort(), [...g.acoes].sort(), `${onde}: só os botões que o servidor deixa`);
  }

  // a peça desligada, de três jeitos: Vencimentos é o de sempre
  for (const [nome, disponivel] of [['desligada', R['recusa · desligada']], ['numa resposta de outro formato', []], ['sem a rota', { status: 404, message: 'Cannot GET', code: 'NAO_EXISTE' }]])
    await parte(`a Fiscalização ${nome}`, () => abrir(W, { S: servidor({ disponivel }), caminho: `${CAMINHO}&abrir=${ID.vigi}`, espera: 'main' }), async ({ S, page, main }) => {
      await mostra(main, L.lista.itens.slice(0, 3).map((i) => i.nome), `${nome}: os papéis de Vencimentos`);
      ok((await page.locator(PARTES).count()) === 0 && !(await main.textContent()).includes('Fiscalização'), `${nome}: sem a barra das partes e sem a palavra`);
      await page.goto(`${base}/vencimentos?papel=${O_AUTO.id}`);
      const g = painel(page, O_AUTO.nome);
      await botao(g, 'Já renovei').waitFor({ state: 'visible', timeout: 8000 });
      ok((await botao(g, 'Abrir em Fiscalização').count()) === 0, `${nome}: o auto continua com o "Já renovei" de sempre`);
      foi([...new Set(doFiscal(S))], [PORTA], `${nome}: a tela só pergunta se a peça está ligada`);
    });
  for (const cat of ['suporte', 'supervisao', 'execucao'])
    await parte(`quem não vê (${cat})`, () => abrir(W, { token: de(cat), loja: CENTRO.id, espera: 'main' }), async ({ S, page }) => {
      await ate(() => S.pedidos.length > 0);
      await dormir(500);
      ok(!doFiscal(S).length && (await page.locator(PARTES).count()) === 0, `${cat}: nada da Fiscalização pedido nem mostrado`);
    });
  await parte('a porta que falhou', () => abrir(W, { S: servidor({ falhas: { [PORTA]: 1 } }), espera: 'main' }), async ({ page, main }) => {
    await mostra(main, ['Não consegui ver agora a Fiscalização. Os papéis abaixo não dependem disso.', L.lista.itens[0].nome], 'a falha de passagem é dita, e os papéis continuam');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [R.lista.faixa.titulo], 'tentar de novo abre a parte que o endereço pediu');
    ok((await naParte(page, 'Fiscalização').getAttribute('aria-pressed')) === 'true', 'e a barra diz qual é');
  });

  // a lista: a falha que não vira "nenhum papel", os filtros e a resposta atrasada
  const lento = servidor({ falhas: { [LISTA]: 1 } });
  const soltarALista = segurar(lento, LISTA);
  await parte('a lista que não carregou', () => abrir(W, { S: lento }), async ({ S, page, main }) => {
    await mostra(main, ['Carregando os papéis do fiscal…'], 'a lista, abrindo');
    await desligado(botao(main, 'Guardar um papel'), 'sem as lojas, o papel espera');
    soltarALista();
    await mostra(main, ['Não consegui carregar os papéis agora. Os prazos seguem contando, e o aviso do dia seguro sai do mesmo jeito.'], 'a lista que não carregou diz que não carregou');
    await semNada(main, [NENHUM, 'Carregando os papéis do fiscal…'], 'a falha não vira "nenhum papel"');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, naLista(R.lista), 'tentar de novo lê a lista');
    foi(consultas(S), [{}, {}], 'uma leitura por toque');
    // a releitura que falha guarda o que já estava na tela
    S.falhas[LISTA] = 1;
    await botao(main, 'Guardar um papel').click();
    await page.keyboard.press('Escape');
    await mostra(main, [DE_ANTES, R.lista.faixa.titulo], 'a releitura que falhou guarda a de antes, e avisa');
    await botao(main, 'Tentar de novo').click();
    await semNada(main, [DE_ANTES], 'e tentar de novo tira o aviso');
  });
  await parte('a lista de outro formato', () => abrir(W, { S: servidor({ lista: [] }) }), async ({ main }) => {
    await mostra(main, ['Não consegui carregar os papéis agora.'], 'a resposta de outro formato é falha');
    await semNada(main, [NENHUM], 'e não "nenhum papel"');
  });
  await parte('os filtros', () => abrir(W), async ({ S, page, main }) => {
    const lista = osPapeis(main);
    const assuntos = (l) => l.itens.map((i) => i.assunto).filter(Boolean);
    const fora = (l) => assuntos(R.lista).filter((x) => !assuntos(l).includes(x));
    await mostra(lista, assuntos(R.lista), 'a lista inteira');
    await situacao(main, 'Urgente').click();
    await semNada(lista, fora(listar(R.lista, { situacao: 'urgente' })), 'a situação tira os outros');
    foi(consultas(S).at(-1), { situacao: 'urgente' }, 'a situação vai ao servidor');
    await page.locator('#fiscal-filtro-loja').selectOption(NORTE.id);
    await semNada(lista, fora(R['lista · urgentes da Loja Norte']), 'a loja também');
    foi(consultas(S).at(-1), { situacao: 'urgente', lojaId: NORTE.id }, 'e as duas vão juntas');
    const soltar = segurar(S, LISTA);
    await situacao(main, 'Prazo correndo').click();
    await ate(() => consultas(S).at(-1).situacao === 'corre');
    await situacao(main, 'Todos').click();
    await mostra(lista, ['Câmara fria e etiqueta de validade', 'Luz de emergência apagada'], 'a última escolha vale');
    soltar();
    await dormir(400);
    await mostra(lista, ['Câmara fria e etiqueta de validade'], 'a resposta atrasada não troca a lista');
    await page.locator('#fiscal-filtro-loja').selectOption('');
    await mostra(lista, assuntos(R.lista), 'todas as lojas de novo');
    const antes = consultas(S).length;
    await escrever(main, 'fiscal-busca', 'camara');
    await semNada(lista, fora(R['lista · busca']), 'a busca, sem o acento');
    foi(consultas(S).at(-1), { busca: 'camara' }, 'a busca vai ao servidor');
    ok(consultas(S).length - antes < 'camara'.length, 'uma leitura pela busca, e não uma por letra');
    await escrever(main, 'fiscal-busca', 'nada disso');
    await mostra(lista, ['Nenhum papel com esse filtro', 'Mude a busca, a loja ou a situação.'], 'nada com esse filtro');
    await semNada(main, [NENHUM], 'o filtro sem resultado não é loja sem fiscal');
    await mostra(main, ['O que pede você', R.lista.pede[0].texto], 'e o que pede a pessoa continua na tela');
    await botao(main, 'Limpar os filtros').click();
    await mostra(lista, assuntos(R.lista), 'limpar os filtros traz todos');
    foi(consultas(S).at(-1), {}, 'e tira tudo da consulta');
    ok((await page.locator('#fiscal-busca').inputValue()) === '' && (await page.locator('#fiscal-filtro-loja').inputValue()) === '', 'os campos voltam ao começo');
  });

  // cada papel só com os botões que o servidor deixa
  await parte('os botões de cada papel', () => abrir(W, { S: comOQueChegou() }), async ({ page }) => {
    for (const nome of ['chegou', 'procon', 'trab', 'bomb', 'bal']) {
      const g = await abrirPapel(page, G(nome));
      await soOQueDa(g, G(nome), nome);
      await page.keyboard.press('Escape');
      await sumiu(g);
    }
  });

  // o protocolo: a resposta que se perdeu, o toque repetido, a foto, desfazer e a multa paga
  await parte('o protocolo', () => peloEndereco(W, servidor({ perdidas: { [DO_AUTO]: 1 } }), G('vigi')), async ({ S, page, main, peca }) => {
    await soOQueDa(peca, G('vigi'), 'o auto');
    let d = await janela(page, peca, 'Anotar o protocolo');
    ok((await d.locator('#fiscal-entregue').inputValue()) === HOJE, 'o dia é o de hoje na loja, e não o do aparelho');
    ok(await d.getByRole('radio', { name: 'Dr. Reis', exact: true }).isChecked(), 'quem entregou já vem com quem responde');
    await d.locator('#fiscal-entregue').fill('2027-04-05');
    await escrever(d, 'fiscal-protocolo', ' P-7781 ');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Do dia em que o papel chegou até hoje.'], 'a entrega não é antes de o papel chegar');
    foi(envios(S, DO_AUTO), [], 'e nada vai ao servidor');
    await d.locator('#fiscal-entregue').fill(HOJE);
    await porAFoto(d, 'fiscal-comprovante', 'foto do comprovante');
    await botao(d, 'Guardar').click();
    await mostra(d, [SEM_RESPOSTA], 'sem resposta, a janela diz para tocar de novo');
    await botao(d, 'Guardar').dblclick();
    ok(await avisou(page, 'Guardado. O prazo parou de contar.'), 'o protocolo guardado');
    ok(await sumiu(d), 'e a janela fecha');
    const defesa = { versao: '2', como: 'defesa', dia: HOJE, quem: 'advogado', numero: 'P-7781', arquivo: 'papel.jpg' };
    foi(envios(S, DO_AUTO), [defesa, defesa], 'o protocolo vai campo a campo, e o toque duplo vale um');
    await mostra(peca, doPapel(G('vigi, entregue')), 'o papel passa a esperar a decisão');
    await soOQueDa(peca, G('vigi, entregue'), 'a defesa entregue');
    await mostra(main, naLista(R['lista · vigi, entregue']), 'e a lista também');
    ok(await focoEm(page, 'fiscal-caso'), 'o foco volta ao alto do papel');
    await semAvisos(page);
    d = await janela(page, peca, 'Desfazer o último passo', 'Desfazer o último passo?');
    await mostra(d, ['O prazo volta a correr.', 'As fotos continuam guardadas.'], 'desfazer diz o que volta');
    await botao(d, 'Desfazer').click();
    ok(await avisou(page, 'Voltou a ficar como estava antes.'), 'desfeito');
    foi(envios(S, `${NO_CASO}desfazer`), [{ versao: 3 }], 'desfazer leva só a versão');
    await mostra(peca, doPapel(G('vigi, de volta')), 'o prazo volta a correr');
    await semAvisos(page);
    d = await janela(page, peca, 'Anotar o protocolo');
    await escolher(d, 'Paguei a multa, sem defesa');
    await semNada(d, ['Número do protocolo', 'Quem entregou'], 'a multa paga não tem protocolo');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. O caso está encerrado.'), 'a multa paga encerra');
    foi(envios(S, DO_AUTO).at(-1), { versao: '4', como: 'multa', dia: HOJE }, 'e vai sem o número nem quem entregou');
    await mostra(peca, doPapel(G('vigi, multa paga')), 'o papel encerrado');
    await mostra(main, naLista(R['lista · vigi, multa paga']), 'e a lista');
  });
  await parte('a resposta sem número', () => peloEndereco(W, servidor(), G('trab')), async ({ S, page, peca }) => {
    const d = await janela(page, peca, 'Anotar o protocolo');
    await semNada(d, ['O que você fez'], 'o pedido de informação não tem multa');
    await escrever(d, 'fiscal-protocolo', '123');
    await d.getByLabel('Não me deram número', { exact: true }).check();
    ok((await d.locator('#fiscal-protocolo').inputValue()) === '' && (await d.locator('#fiscal-protocolo').isDisabled()), 'sem número, o campo esvazia e trava');
    await botao(d, 'Guardar').click();
    await mostra(peca, doPapel(G('trab, respondido')), 'a resposta entregue');
    foi(envios(S, DO_AUTO), [{ versao: '2', como: 'defesa', dia: HOJE, quem: 'contadora', semNumero: 'true' }], 'vai a marca no lugar do número');
  });

  // a decisão, de cada jeito
  const DECIDIR = `${NO_CASO}decisao`;
  const decidir = async (page, peca, como) => {
    const d = await janela(page, peca, 'Chegou a decisão');
    await desligado(botao(d, 'Guardar'), `${como}: sem dizer o que decidiram, não há o que guardar`);
    await escolher(d, como);
    await d.locator('#fiscal-decidido').fill('2027-04-07');
    return d;
  };
  const base4 = { versao: '4', dia: '2027-04-07' };
  await parte('a defesa aceita', () => peloEndereco(W, servidor(), G('dez')), async ({ S, page, main, peca }) => {
    await soOQueDa(peca, G('dez'), 'a defesa de dezembro');
    let d = await decidir(page, peca, 'A defesa foi aceita');
    await semNada(d, ['Prazo escrito no papel', 'Valor da multa'], 'a defesa aceita não tem prazo nem valor');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado.'), 'a decisão guardada');
    foi(envios(S, DECIDIR), [{ ...base4, como: 'aceita' }], 'vai o que decidiram e o dia');
    await mostra(peca, doPapel(G('dez, aceita')), 'o caso encerra');
    await mostra(main, naLista(R['lista · dez, aceita']), 'e a lista diz');
    await soOQueDa(peca, G('dez, aceita'), 'o caso encerrado');
    await semAvisos(page);
    d = await janela(page, peca, 'Desfazer o último passo', 'Desfazer o último passo?');
    await semNada(d, ['O prazo volta a correr.'], 'desfazer a decisão não promete prazo');
    await botao(d, 'Desfazer').click();
    await mostra(peca, doPapel(G('dez, de volta')), 'volta a esperar a decisão');
  });
  await parte('a multa que ficou', () => peloEndereco(W, servidor(), G('dez')), async ({ S, page, peca }) => {
    const d = await decidir(page, peca, 'A multa ficou');
    await d.locator('#fiscal-valor').fill('210000');
    await d.locator('#fiscal-novo-prazo-como').selectOption('dias');
    await escrever(d, 'fiscal-novo-prazo-quantos', '20');
    await porAFoto(d, 'fiscal-decisao', 'foto do papel');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado, com a foto do papel.'), 'a multa que ficou, com a foto');
    foi(envios(S, DECIDIR), [{ ...base4, como: 'multa', valor: '210000', prazoComo: 'dias', prazoQuantos: '20', arquivo: 'papel.jpg' }], 'vai o valor em centavos e o prazo para recorrer');
    await mostra(peca, doPapel(G('dez, a multa ficou')), 'o prazo para recorrer corre');
    await soOQueDa(peca, G('dez, a multa ficou'), 'a multa que ficou');
  });
  await parte('a multa sem prazo', () => peloEndereco(W, servidor(), G('dez')), async ({ S, page, peca }) => {
    const d = await decidir(page, peca, 'A multa ficou');
    await d.locator('#fiscal-valor').fill('210000');
    await d.locator('#fiscal-novo-prazo-como').selectOption('sem');
    await mostra(d, ['Sem prazo para recorrer, o caso encerra.'], 'a janela diz o que acontece sem prazo');
    await botao(d, 'Guardar').click();
    await mostra(peca, doPapel(G('dez, multa sem prazo')), 'o caso encerra');
    foi(envios(S, DECIDIR), [{ ...base4, como: 'multa', valor: '210000', prazoComo: 'sem' }], 'vai que o papel não diz prazo');
  });
  await parte('mais papéis', () => peloEndereco(W, servidor(), G('dez')), async ({ S, page, peca }) => {
    const d = await decidir(page, peca, 'Pediram mais papéis');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Diga o prazo que está escrito, ou que o papel não diz.'], 'o prazo novo é a pessoa que diz');
    await d.locator('#fiscal-novo-prazo-como').selectOption('data');
    await d.locator('#fiscal-novo-prazo-ate').fill('2027-04-01');
    await mostra(d, ['O último dia não pode ser antes de o papel chegar.'], 'e não é antes de o papel chegar');
    await d.locator('#fiscal-novo-prazo-ate').fill('2027-04-30');
    await botao(d, 'Guardar').click();
    await mostra(peca, doPapel(G('dez, mais papéis')), 'o prazo novo corre');
    foi(envios(S, DECIDIR), [{ ...base4, como: 'mais_papeis', prazoComo: 'data', prazoAte: '2027-04-30' }], 'vai a data que está escrita');
  });

  // o que a loja arruma: pôr na lista, tirar, fazer com a foto e voltar a abrir
  await parte('a lista da loja', () => peloEndereco(W, servidor(), G('procon')), async ({ S, page, peca }) => {
    const POR = `${NO_CASO}pontos`;
    let d = await janela(page, peca, 'Pôr na lista da loja');
    ok(await focoEm(page, 'fiscal-coisas'), 'o campo já vem pronto para escrever');
    const texto = 'Tirar do cardápio o que não tem nota\nGuardar as notas numa pasta só';
    await d.locator('#fiscal-coisas').fill(texto);
    await d.locator('#fiscal-coisas-ate').fill('2027-04-07');
    await botao(d, 'Pôr na lista').click();
    await mostra(d, ['A data é de hoje em diante.'], 'a tarefa não nasce no passado');
    await d.locator('#fiscal-coisas-ate').fill('2027-04-15');
    S.falhas[POR] = 1;
    await botao(d, 'Pôr na lista').click();
    await mostra(d, [SEM_RESPOSTA], 'a falha pede outro toque');
    await botao(d, 'Pôr na lista').dblclick();
    ok(await avisou(page, 'Está na lista da loja.'), 'está na lista');
    foi(envios(S, POR).map(semChave), Array(2).fill({ texto, ate: '2027-04-15' }), 'vai uma coisa por linha, com a data');
    const vezes = envios(S, POR).map((c) => c.chave);
    ok(new RegExp(`^${UUID.source}$`).test(vezes[0]) && vezes[0] === vezes[1], 'o toque repetido leva a mesma chave');
    await mostra(peca, doPapel(G('procon, mais duas coisas')), 'as duas coisas no papel');
    await semAvisos(page);
    const [primeira] = texto.split('\n');
    d = await janela(page, peca, `Tirar da lista: ${primeira}`, 'Tirar da lista da loja?', alerta);
    await mostra(d, [primeira, 'O papel do fiscal não muda.'], 'tirar diz de que é');
    await botao(d, 'Tirar da lista').click();
    ok(await avisou(page, 'Saiu da lista da loja.'), 'saiu da lista');
    await mostra(peca, doPapel(G('procon, uma a menos')), 'e do papel');
    ok(await sumiu(botao(peca, `Já fiz: ${primeira}`)), 'a coisa tirada sai do que a loja arruma');
    ok(await focoEm(page, 'fiscal-caso'), 'e o foco vai para o alto do papel');
    await semAvisos(page);
    const oGin = G('procon').pontos[0].texto;
    d = await janela(page, peca, `Já fiz: ${oGin}`, 'Já fez?');
    ok((await d.locator('#fiscal-feito-dia').inputValue()) === HOJE, 'o dia é o da loja');
    await porAFoto(d, 'fiscal-feito-foto', 'foto de como ficou');
    await botao(d, 'Já fiz').click();
    ok(await avisou(page, 'Guardado, com a foto.'), 'feito, com a foto');
    foi(envios(S, `${NO_PONTO}feito`), [{ dia: HOJE, arquivo: 'papel.jpg' }], 'vai o dia e a foto');
    await mostra(peca, doPapel(G('procon, nota achada')), 'o papel mostra a coisa feita');
    await abreAba(page, () => botao(peca, `Ver como ficou: ${oGin}`).click(), 'a foto abre em outra aba');
    await semAvisos(page);
    await botao(peca, `Voltar a abrir: ${oGin}`).click();
    ok(await avisou(page, 'Voltou para a lista, como aberta.'), 'e volta a abrir');
    await mostra(peca, doPapel(G('procon, nota de novo')), 'aberta de novo');
  });

  // conferir e corrigir: vai só o que a pessoa mudou
  await parte('conferir à mão', () => peloEndereco(W, comOQueChegou(), G('chegou')), async ({ S, page, main, peca }) => {
    await abreAba(page, () => botao(peca, 'Ver o papel').click(), 'o papel abre em outra aba');
    const d = await janela(page, peca, 'Conferir o papel');
    await escrever(d, 'fiscal-assunto', 'Mesa na calçada sem licença');
    await escrever(d, 'fiscal-numero', '88/2027');
    await d.locator('#fiscal-prazo-como').selectOption('dias');
    await escrever(d, 'fiscal-prazo-quantos', '999');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Vai até 365. Confira o número.', FALTA], 'o prazo grande demais é engano');
    await escrever(d, 'fiscal-prazo-quantos', '15');
    await d.locator('#fiscal-multa').fill('125050');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. O prazo já está na conta.'), 'conferido');
    foi(envios(S, `${NO_CASO}conferir`), [{ versao: 1, assunto: 'Mesa na calçada sem licença', numero: '88/2027', prazoComo: 'dias', prazoQuantos: 15, multa: 125050 }], 'vai só o que a pessoa escreveu');
    ok(await sumiu(d), 'o formulário fecha');
    await mostra(peca, doPapel(G('chegou, conferido')), 'o papel com as duas datas');
    await soOQueDa(peca, G('chegou, conferido'), 'o papel conferido');
    await mostra(main, naLista(R['lista · chegou, conferido']), 'e na lista');
  });
  await parte('corrigir', () => abrir(W, { S: comOConferido() }), async ({ S, page, main }) => {
    let peca = await abrirPapel(page, G('trab'));
    let d = await janela(page, peca, 'Corrigir');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Nada mudou.'), 'sem mudança, nada a guardar');
    foi(envios(S, CORRIGIR), [], 'e nada vai ao servidor');
    await semAvisos(page);
    d = await janela(page, peca, 'Corrigir');
    await escrever(d, 'fiscal-numero', 'DET 0099');
    await escrever(d, 'fiscal-prazo-quantos', '12');
    await d.locator('#fiscal-responde').selectOption('advogado');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado.'), 'corrigido');
    foi(envios(S, CORRIGIR), [{ versao: 2, numero: 'DET 0099', prazoComo: 'dias', prazoQuantos: 12, responde: 'advogado' }], 'vai só o que mudou, com a versão que a pessoa viu');
    await mostra(peca, doPapel(G('trab, corrigido')), 'as datas mudam com o prazo e com quem responde');
    await semAvisos(page);
    await page.keyboard.press('Escape');
    peca = await abrirPapel(page, G('bal'));
    d = await janela(page, peca, 'Corrigir');
    await d.locator('#fiscal-orgao').selectOption('outro');
    await escrever(d, 'fiscal-orgao-nome', 'Fiscal do meio ambiente');
    await escrever(d, 'fiscal-assunto', 'Lixo separado');
    await botao(d, 'Guardar').click();
    foi((await ate(() => envios(S, CORRIGIR).length === 2)) && envios(S, CORRIGIR)[1], { versao: 2, orgao: 'outro', orgaoNome: 'Fiscal do meio ambiente', assunto: 'Lixo separado' }, 'a visita sem papel, só com o órgão e o que ele pediu');
    peca = await aberta(page, G('bal, corrigido'));
    await mostra(peca, doPapel(G('bal, corrigido')), 'a visita corrigida');
    await semAvisos(page);
    d = await janela(page, peca, 'Foi engano', 'Esta visita foi engano?', alerta);
    await botao(d, 'Foi engano').click();
    ok((await avisou(page, 'A visita saiu da lista.')) && (await sumiu(peca)), 'a visita que foi engano sai, e a gaveta fecha');
    foi(envios(S, `${NO_CASO}descartar`), [{ versao: 3 }], 'com a versão que a pessoa viu');
    await semNada(osPapeis(main), ['Lixo separado'], 'e da lista também');
  });

  // guardar um papel, conferir pelo leitor e descartar o que veio errado
  await parte('guardar um papel', () => abrir(W), async ({ S, page, main }) => {
    await botao(main, 'Guardar um papel').click();
    let g = painel(page, 'Guardar um papel');
    ok((await g.locator('#fiscal-chegou').inputValue()) === '' && (await g.locator('#fiscal-loja').inputValue()) === '', 'o dia em que chegou e a loja, a pessoa diz');
    await paginas(g, [pdf()]);
    await g.locator('#fiscal-loja').selectOption(CENTRO.id);
    await g.locator('#fiscal-chegou').fill(HOJE);
    await g.locator('#fiscal-chegou-hora').fill('23:00');
    await g.locator('#fiscal-de-quem').selectOption('balanca');
    S.recusas[MANDAR] = [R['recusa · hora à frente'], R['recusa · papel de saúde'], R['recusa · não é foto']];
    for (const r of [...S.recusas[MANDAR]]) {
      await botao(g, 'Guardar').click();
      await mostra(g, [r.message], `${r.code}: o motivo fica na gaveta`);
    }
    ok((await g.locator('#fiscal-loja').inputValue()) === CENTRO.id && (await botao(g, 'Tirar o PDF').count()) === 1, 'e o que a pessoa já disse continua');
    await g.locator('#fiscal-chegou-hora').fill('');
    S.perdidas[MANDAR] = 1;
    await botao(g, 'Guardar').click();
    await mostra(g, [SEM_RESPOSTA], 'sem resposta, a gaveta continua com o papel');
    await botao(g, 'Guardar').dblclick();
    ok(await avisou(page, 'Este papel já estava aqui.'), 'o toque de novo não guarda duas vezes');
    foi(envios(S, MANDAR).slice(-2), Array(2).fill({ recebidoDia: HOJE, lojaId: CENTRO.id, orgao: 'balanca', fotos: ['papel.pdf'] }), 'o papel vai com o dia, a loja, o órgão e as páginas');
    g = await aberta(page, G('guardado agora'));
    await mostra(g, doPapel(G('guardado agora')), 'o papel guardado abre para conferir');
    await mostra(main, naLista(R['lista · guardado agora']), 'e já está na lista');
    await semAvisos(page);
    const d = await janela(page, g, 'Descartar', 'Descartar este papel?', alerta);
    await mostra(d, ['A foto sai do Regem e não volta.'], 'descartar diz que não volta');
    await botao(d, 'Descartar').click();
    ok((await avisou(page, 'O papel saiu do Regem.')) && (await sumiu(g)), 'descartado, a gaveta fecha');
    foi(envios(S, `${NO_CASO}descartar`), [{ versao: 1 }], 'com a versão que a pessoa viu');
    await mostra(main, naLista(R['lista · sem o descartado']), 'e a lista sem ele');
  });
  await parte('conferir pelo leitor', () => peloEndereco(W, comOQueChegou({ leitor: true }), G('chegou')), async ({ S, page, main, peca }) => {
    S.falhas[CAIXA] = 1;
    await botao(peca, 'Conferir o papel').click();
    ok(await avisou(page, 'Não consegui abrir o papel para conferir agora. Tente de novo.'), 'a caixa que não respondeu');
    await semAvisos(page);
    await botao(peca, 'Conferir o papel').click();
    let d = painel(page, 'A gerência mandou: Auto de infração');
    await mostra(d, ['Lido: PDF, 2 páginas'], 'o leitor leu o papel');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Guardado em Vencimentos: Auto de infração'], 'guardado pela gaveta do leitor');
    const { mandadoId } = G('chegou');
    foi(envios(S, GUARDAR_NO_LEITOR), [{ mandadoId, tipo: 'auto_infracao', ficha: L['mandado · lido'].leitura.ficha }], 'o papel da caixa vai por onde sempre foi');
    await botao(d, 'Ver o papel').click();
    d = await aberta(page, G('chegou, conferido'));
    await mostra(d, doPapel(G('chegou, conferido')), '"Ver o papel" mostra ele na Fiscalização');
    await mostra(main, naLista(R['lista · chegou, conferido']), 'e a lista já com as datas');
  });
  await parte('o papel que já saiu da caixa', () => peloEndereco(W, comOQueChegou({ leitor: true }), G('chegou')), async ({ S, page, peca }) => {
    Object.assign(S, { gavetas: { ...S.gavetas, [ID.chegou]: 'chegou, conferido' }, lista: R['lista · chegou, conferido'] });
    await botao(peca, 'Conferir o papel').click();
    ok(await avisou(page, 'Este papel já saiu da sua caixa. Veja como ele ficou.'), 'outra pessoa conferiu no meio');
    await mostra(peca, doPapel(G('chegou, conferido')), 'e a gaveta mostra como ele ficou');
  });

  // o papel que outra pessoa mudou, o que não abre e o que não existe
  await parte('o papel que mudou no meio', () => peloEndereco(W, servidor({ recusas: { [DO_AUTO]: [R['recusa · mudou']] } }), G('vigi')), async ({ S, page, peca }) => {
    const antes = [lidas(S, ID.vigi), consultas(S).length];
    const d = await janela(page, peca, 'Anotar o protocolo');
    await escrever(d, 'fiscal-protocolo', 'P-1');
    await botao(d, 'Guardar').click();
    ok((await avisou(page, R['recusa · mudou'].message)) && (await sumiu(d)), 'a tela diz que mudou, e fecha a janela');
    ok(await ate(() => lidas(S, ID.vigi) > antes[0] && consultas(S).length > antes[1]), 'e lê de novo o papel e a lista');
  });
  await parte('o papel que não abriu', () => abrir(W, { S: servidor({ falhas: { [ABRIR]: 1 } }), caminho: `${CAMINHO}&abrir=${ID.bomb}` }), async ({ S, page }) => {
    let g = painel(page, 'O papel do fiscal');
    await mostra(g, ['Não consegui abrir este papel agora.'], 'o papel que não abriu');
    await botao(g, 'Tentar de novo').click();
    g = await aberta(page, G('bomb'));
    await mostra(g, doPapel(G('bomb')), 'tentar de novo abre');
    S.falhas[ABRIR] = 1;
    const ponto = G('bomb').pontos[0].texto;
    S.recusas[`${NO_PONTO}desfazer`] = [R['recusa · não encontrado']];
    await botao(g, `Voltar a abrir: ${ponto}`).click();
    await mostra(g, ['O que você vê é da leitura de antes.'], 'a releitura que falhou guarda o papel de antes, e avisa');
    await botao(g, 'Tentar de novo').click();
    await semNada(g, ['O que você vê é da leitura de antes.'], 'e tentar de novo tira o aviso');
  });
  await parte('o papel que não existe', () => abrir(W, { caminho: `${CAMINHO}&abrir=00000000-0000-4000-a000-0000000000ff` }), async ({ page }) => {
    const g = painel(page, 'O papel do fiscal');
    await mostra(g, [R['recusa · não encontrado'].message], 'o papel que não existe');
    ok((await botao(g, 'Tentar de novo').count()) === 0, 'e tentar de novo não muda');
  });
  await parte('o endereço torto', () => abrir(W, { caminho: `${CAMINHO}&abrir=qualquer` }), async ({ page, main }) => {
    await mostra(main, [R.lista.faixa.titulo], 'o endereço torto mostra a lista');
    ok((await page.getByRole('dialog').count()) === 0, 'e não abre papel nenhum');
  });

  // o mesmo auto dos dois lados: de Vencimentos para cá, pelo id do papel, e a lista de lá relida quando ele muda aqui
  await parte('de Vencimentos para a Fiscalização', () => abrir(W, { S: servidor({ leitor: true }), caminho: `/vencimentos?papel=${O_AUTO.id}` }), async ({ S, page, main }) => {
    const g = painel(page, O_AUTO.nome);
    ok((await botao(g, 'Já renovei').count()) === 0, 'o auto não se renova');
    await botao(g, 'Abrir em Fiscalização').click();
    const peca = await aberta(page, G('dez'));
    ok(await sumiu(g), 'a gaveta de Vencimentos fecha');
    await mostra(peca, doPapel(G('dez')), 'o mesmo papel, na Fiscalização');
    foi(S.pedidos.filter((x) => x.startsWith('GET /fiscalizacao/casos/')), [`GET /fiscalizacao/casos/${O_AUTO.id}`], 'pelo id do papel');
    ok((await naParte(page, 'Fiscalização').getAttribute('aria-pressed')) === 'true', 'e a barra muda de parte');
    const d = await decidir(page, peca, 'A defesa foi aceita');
    const antes = S.pedidos.filter((x) => /^GET \/vencimentos(\?|$)/.test(x)).length;
    await botao(d, 'Guardar').click();
    ok(await ate(() => S.pedidos.filter((x) => /^GET \/vencimentos(\?|$)/.test(x)).length > antes), 'o que muda aqui relê a lista dos papéis');
    await semAvisos(page);
    await page.keyboard.press('Escape');
    await naParte(page, 'Papéis e prazos').click();
    await mostra(main, L.lista.itens.slice(0, 2).map((i) => i.nome), 'e a volta mostra os papéis');
  });

  // os ajustes: a falha, o que outra pessoa salvou no meio e sair sem salvar
  await parte('os ajustes', () => abrir(W, { S: servidor({ falhas: { [AJUSTES]: 1 }, recusas: { [SALVAR]: [R['recusa · ajustes mudaram']] } }) }), async ({ S, page, main }) => {
    const campo = (id) => page.locator(`#fiscal-ajustes-${id}`);
    const salvar = async () => botao(await janela(page, page, 'Salvar alterações', 'Salvar as alterações?'), 'Salvar').click();
    await botao(main, 'Ajustes').click();
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['O do papel', 'Só presidente e C&O'], 'os ajustes');
    ok((await campo('advogado').inputValue()) === '5' && (await campo('gerenteVisitas').getAttribute('aria-checked')) === 'true', 'os de fábrica');
    await campo('advogado').selectOption('7');
    await campo('gerenteVisitas').click();
    S.ajustes = { ...R.ajustes, versao: 2, contadora: 5 };
    await salvar();
    await mostra(main, [R['recusa · ajustes mudaram'].message], 'outra pessoa salvou no meio');
    ok(await ate(async () => (await campo('contadora').inputValue()) === '5'), 'o que ela mudou entra na tela');
    ok((await campo('advogado').inputValue()) === '7' && (await campo('gerenteVisitas').getAttribute('aria-checked')) === 'false', 'e o que esta pessoa mexeu continua');
    const antes = consultas(S).length;
    await salvar();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes salvos');
    const mudou = { advogado: 7, gerenteVisitas: false };
    foi(envios(S, SALVAR), [{ versao: 1, ...mudou }, { versao: 2, ...mudou }], 'vai só o que mudou, com a versão que a pessoa viu');
    await mostra(main, [`Última mudança: ${R['ajustes · salvos'].quem}, em ${R['ajustes · salvos'].quando}.`], 'quem mudou por último');
    await campo('contadora').selectOption('2');
    await botao(main, 'Descartar').click();
    ok((await campo('contadora').inputValue()) === '5', 'descartar volta ao que está salvo');
    await campo('contadora').selectOption('2');
    await botao(await janela(page, page, 'Voltar à Fiscalização', 'Sair sem salvar?', alerta), 'Sair sem salvar').click();
    await mostra(main, [R.lista.faixa.titulo], 'sair sem salvar volta aos papéis');
    ok(consultas(S).length > antes, 'com as datas lidas de novo');
    foi(envios(S, SALVAR).length, 2, 'e não manda nada');
  });

  // a gerência: a parte dela, do começo ao fim, e nada do papel
  await parte('a procura que acha', () => abrir(W), async ({ page, main }) => {
    await mostra(main, [R.lista.faixa.titulo], 'a lista do presidente');
    const t = await tudoNaTela(page);
    const achou = SO_DO_PRESIDENTE.filter((x) => t.includes(x));
    ok(achou.length > 12, `a mesma procura acha o papel na tela do presidente (${achou.length} de ${SO_DO_PRESIDENTE.length})`);
  });
  await parte('a gerência', () => abrir(W, { S: servidor({ nivel: 'gerente' }), caminho: `${CAMINHO}&abrir=${ID.vigi}` }), async ({ S, page, main }) => {
    const FEITO = `${NO_PONTO}feito`;
    await mostra(main, daGerencia(R['lista · gerente']), 'a parte da gerência');
    await nadaDoPapel(page, 'a parte da gerência');
    ok((await page.getByRole('dialog').count()) === 0, 'o endereço do papel não abre nada para ela');
    ok((await botao(main, 'Ajustes').count()) === 0 && (await main.getByRole('button', { name: /^(Abrir|Ver o papel|Tirar da lista)/ }).count()) === 0, 'sem os ajustes, sem abrir papel e sem tirar da lista');
    const { texto } = R['lista · gerente'].pontos[0];
    let d = await janela(page, main, `Já fiz: ${texto}`, 'Já fez?');
    await botao(d, 'Já fiz').click();
    ok(await avisou(page, 'Guardado.'), 'feito, sem a foto');
    await mostra(main, daGerencia(R['lista · gerente, sem a foto']), 'a coisa feita');
    await nadaDoPapel(page, 'a coisa feita');
    await semAvisos(page);
    d = await janela(page, main, `Pôr a foto: ${texto}`, 'Pôr a foto de como ficou');
    await desligado(botao(d, 'Guardar a foto'), 'sem a foto, não há o que guardar');
    await porAFoto(d, 'fiscal-depois', 'foto de como ficou');
    await botao(d, 'Guardar a foto').click();
    ok(await avisou(page, 'Foto guardada.'), 'a foto entra depois');
    await mostra(main, daGerencia(R['lista · gerente, com a foto']), 'com a foto');
    await semAvisos(page);
    await botao(main, `Voltar a abrir: ${texto}`).click();
    ok(await avisou(page, 'Voltou para a lista, como aberta.'), 'e volta a abrir');
    foi(envios(S, FEITO), [{ dia: HOJE }, { dia: HOJE, arquivo: 'papel.jpg' }], 'vai o dia, e depois a foto');
    await mostra(main, daGerencia(R['lista · gerente']), 'como era antes');
    await semAvisos(page);

    // o papel que o fiscal deixou vai ao presidente, e nada dele fica com ela
    for (const [resposta, aviso] of [['mandar · gerente', 'Mandado ao presidente. Quem confere e responde é ele.'], ['mandar · gerente, já estava', 'Este papel já estava com o presidente.']]) {
      S.mandar = resposta;
      await botao(main, 'Mandar um papel ao presidente').click();
      const g = painel(page, 'Mandar um papel ao presidente');
      ok((await g.locator('#fiscal-loja').count()) === 0, 'a loja é a dela');
      await paginas(g, [imagem('pagina-1.png'), imagem('pagina-2.png')]);
      await g.locator('#fiscal-chegou').fill(HOJE);
      await g.locator('#fiscal-chegou-hora').fill('09:50');
      await g.locator('#fiscal-de-quem').selectOption('prefeitura');
      await botao(g, 'Mandar ao presidente').click();
      ok((await avisou(page, aviso)) && (await sumiu(g)), aviso);
      await nadaDoPapel(page, aviso);
      await semAvisos(page);
    }
    foi(envios(S, MANDAR)[0], { recebidoDia: HOJE, recebidoHora: '09:50', lojaId: NORTE.id, orgao: 'prefeitura', fotos: ['papel.jpg', 'papel.jpg'] }, 'o papel vai com o dia, a hora, a loja dela e o órgão');
    ok(!S.pedidos.some((x) => /\/fiscalizacao\/(casos|ajustes)/.test(x)), 'e a tela dela nunca pede um papel nem os ajustes');
  });
  for (const [nome, lista, loja, tem] of [
    ['a gerência da outra loja', 'lista · gerente do Centro', CENTRO.id, daGerencia(R['lista · gerente do Centro'])],
    ['a gerência sem as visitas', 'lista · gerente, sem as visitas', NORTE.id, daGerencia(R['lista · gerente, sem as visitas'])],
    ['a gerência sem nada', 'lista · gerente, nada', NORTE.id, ['Nada para arrumar agora.', 'Nenhuma visita anotada ainda.']],
  ])
    await parte(nome, () => abrir(W, { S: servidor({ nivel: 'gerente', lista: R[lista] }), loja }), async ({ main }) => {
      await mostra(main, tem, `${nome}: a parte dela`);
      if (!R[lista].visitas) await semNada(main, ['As visitas da loja'], 'o presidente desligou as visitas');
    });
  await parte('a gerência sem resposta', () => abrir(W, { S: servidor({ nivel: 'gerente', falhas: { [LISTA]: 1 } }) }), async ({ page, main }) => {
    await mostra(main, ['Não consegui carregar a sua parte agora. Tente de novo em um minuto.'], 'a parte da gerência que não carregou');
    await nadaDoPapel(page, 'a parte que não carregou');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, daGerencia(R['lista · gerente']), 'e tentar de novo mostra');
  });
}
