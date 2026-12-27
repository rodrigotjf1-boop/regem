// Roteiro de tela: Vencimentos com as CERTIDÕES, as CAIXAS DO GOVERNO e o DIÁRIO DA JUSTIÇA ligados (mig 621 —
// `mockups/regem-certidoes-e-caixas.html`, CG-1 a CG-16). Sem a chave, a tela é a de sempre, e quem a guarda é o `vencimentos.mjs`; com o
// leitor de documentos, o `leitor-de-documentos.mjs`. O servidor é o de `certidoes-e-caixas-simulada.mjs`, com as respostas gravadas.
//
//  • Em cada largura, com CADA peça ABERTA: a lista junta com "O que pede você" e "Quem depende", as certidões, as gavetas de cada situação
//    e os diálogos delas, o envio lendo, conferido, de outra certidão, positivo, que não saiu e que não serve, "O que a empresa precisa
//    ter", as caixas e o "Já olhei", o relatório do Banco Central, o Diário e os ajustes com o PIN — sem barra para o lado, nada fora da
//    janela, nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima.
//  • Em duas larguras, as ações na ordem em que a spec gravou, com o corpo de cada envio (V100, V158) e o que a tela mostra depois.
//  • Numa largura: o gerente (CG-12), a chave desligada, a falha que não vira "vazio" (V37), o que outra pessoa já mudou (V141), o toque
//    duplo e a resposta que se perde (V149), só a última leitura (V64), a empresa que está começando e os endereços que abrem a gaveta.
import { comALojaEscolhida, tokenFalso, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, dormir, focoEm, igual, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';
import {
  AJUSTES, CAIXAS_DA_TELA, CENTRO, DEPENDENCIAS, DIARIO, DISPONIVEL, LER, LISTA, NA_CERTIDAO, NA_PUBLICACAO, NORTE, PAPEIS, R, RELATORIO, SEM_PAPEIS, atender, certidao, consultas, envios, listarCaixas,
  listarCertidoes, listarDiario, publicacao, segurar, semOLeitor, servidor, servidorDoComeco,
} from './certidoes-e-caixas-simulada.mjs';

/** O relógio do navegador fica no dia das respostas: o "hoje" da tela sai dele. */
const AGORA = Date.parse(`${R.hoje}T14:30:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const diaBr = (d) => d.split('-').reverse().join('/');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const PERM = { ponto_gerencial: { ver: true, editar: true }, ponto: { ver: true, editar: true }, financeiro: { ver: true }, ver_financeiro: true };
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Dona Exemplo', perm: PERM });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Rui Gerente', uni: CENTRO.id, perm: PERM });
/** A frase não é gravada (sem a chave, o banco de teste não a abre), e sem frase o campo do PIN não aparece. */
const COM_FRASE = { tipo: 'aprovacao', frase: 'o bolo da vó' };
const PIN = '246810';
/** O que o servidor diz numa falha dele: a peça repete, com o nome dela em cima. */
const ERRO_INTERNO = 'Ocorreu um erro interno.';

const pdf = (nome) => ({ name: nome, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4 ${nome}`) });
/** A janela de envio: o título muda com a certidão que a leitura achou. */
const envio = (page) => page.getByRole('dialog', { name: /^Enviar a / });
const nomeDe = (c) => `${c.nome} · ${c.loja ?? 'Empresa toda'}`;
const [FEDERAL, TRABALHISTA, FGTS] = ['federal', 'trabalhista', 'fgts'].map(certidao);
const [ESTADO_CENTRO, ESTADO_NORTE, CIDADE_CENTRO, CIDADE_NORTE] = ['estado, Loja Centro', 'estado, Loja Norte', 'cidade, Loja Centro', 'cidade, Loja Norte'].map(certidao);
const [NOVA, DA_EMPRESA, NAO_ERA] = ['nova', 'da empresa', 'não era'].map(publicacao);
const nomeNoDiario = (p) => `a publicação de ${diaBr(p.dia)}, ${p.tribunal}`;
const [BANCO] = R['certidões'].dependencias;
const doEnvio = (nome) => NA_CERTIDAO + nome;
const daOlhada = (caixa) => `POST /governo/caixas/${caixa}/olhada`;
const daPergunta = (caixa) => `POST /governo/caixas/${caixa}/perguntar`;

export default async function roteiroCertidoesECaixas({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  /** O último envio da rota, campo a campo. A chave de cada tentativa é sorteada: só se confere que é uma. */
  const levou = async (S, rota, esperado, rotulo) => {
    await ate(() => envios(S, rota).length > 0);
    const { chave, ...corpo } = envios(S, rota).at(-1) ?? {};
    foi(corpo, esperado, rotulo);
    if (chave !== undefined) ok(UUID.test(chave), `${rotulo}: com a chave da tentativa`);
  };

  // ── o servidor simulado é fiel ao gravado ──
  foi(listarCertidoes(R['certidões']), R['certidões'], 'a lista das certidões, sem filtro, conta como a gravada');
  foi(listarCertidoes(R['certidões'], { busca: 'fgts' }), R['certidões · busca'], 'e com a busca');
  foi(listarCertidoes(R['certidões'], { loja: CENTRO.id }), R['certidões · Loja Centro'], 'e com a loja');
  foi(listarCertidoes(R['certidões'], { loja: 'empresa' }), R['certidões · empresa toda'], 'e com a empresa toda');
  foi(listarCaixas(R.caixas), R.caixas, 'a lista das caixas também');
  foi(listarDiario(R['diário']), R['diário'], 'e a do Diário');
  foi(listarDiario(R['diário'], { dias: '7' }), R['diário · 7 dias'], 'o período do Diário deixa a que espera a resposta');

  async function abrir(w, { S = servidor(), token = S.nivel === 'gerente' ? GERENTE : PRESIDENTE, caminho = '/vencimentos', espera = '#venc-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, S.nivel === 'gerente' ? CENTRO.id : 'todas');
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

  const titulo = (g, nome) => g.getByRole('heading', { name: nome, exact: true });
  const escolher = (d, arquivo) => d.getByLabel('O PDF da certidão', { exact: true }).setInputFiles([pdf(arquivo)]);
  /** A gaveta aberta de uma linha da lista, com o que aconteceu (o fim dela) já na tela. */
  async function abrirLinha(page, linha, nome) {
    await botao(page.locator('main'), `Abrir: ${linha}`).first().click();
    const g = painel(page, nome);
    await titulo(g, 'O que aconteceu').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  const abrirCertidao = (page, c) => abrirLinha(page, nomeDe(c), c.nome);
  const abrirCaixa = (page, caixa) => abrirLinha(page, R[`caixa · ${caixa}`].nome, R[`caixa · ${caixa}`].nome);
  const abrirPublicacao = (page, p) => abrirLinha(page, nomeNoDiario(p), p.tipo);
  const parte = async (page, nome, id) => {
    await botao(page.getByRole('group', { name: 'Partes de Vencimentos', exact: true }), nome).click();
    await page.locator(`#${id}`).waitFor({ state: 'visible', timeout: 8000 });
  };
  const caixasDoGoverno = (page) => parte(page, 'Caixas do governo', 'caixas-titulo');
  const oDiario = (page) => parte(page, 'Diário da Justiça', 'diario-titulo');
  /** A janela da ação: abre pelo botão e volta aberta. */
  async function janela(page, g, pelo, nome, abre = painel) {
    await botao(g, pelo).click();
    const d = abre(page, nome);
    await d.waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }
  const ajuste = (page, id) => page.locator(`#gov-ajustes-${id}`);

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const S = servidor({ pin: COM_FRASE });
    const t = await abrir(w, { S });
    const { page, main } = t;
    const tirar = async (nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
    };
    /** Abre, mede, e o Esc fecha só ela. */
    const janelaMedida = async (g, pelo, nome, rotulo, abre = painel) => {
      const d = await janela(page, g, pelo, nome, abre);
      await conferir(page, `${w}: ${rotulo}`, d);
      await esc(page, d, g, `${w}: ${rotulo}`);
    };

    // a lista junta, com os dois quadros
    await mostra(
      main,
      ['O que pede você', '4 certidões pedem algo seu, na ordem.', ...R['certidões'].pedeVoce.map((p) => p.frase), 'Quem depende das certidões', BANCO.nome, 'Vence antes', 'Vale em 15/01/2027', nomeDe(CIDADE_NORTE)],
      `${w}: a lista com o que pede você e quem depende`,
    );
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await main.locator('ul[aria-label="Papéis e prazos"]').count();
      tabela = await main.locator('table caption', { hasText: 'Papéis e prazos' }).count();
      return w < 1280 ? cartoes === 1 && !tabela : cartoes + tabela === 1;
    }, 3000);
    ok(umaForma, `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
    await conferir(page, `${w}: papéis e certidões juntos`, page.locator('#venc-titulo'), 'main');
    await tirar('lista-junta', w < 700 ? 5200 : 2600);

    // só as certidões
    await page.locator('#venc-tipo').selectOption('certidao');
    await mostra(main, ['Certidões', '7 certidões', 'Você, no site da Caixa', 'a última, venceu'], `${w}: o tipo Certidão mostra só elas`);
    await conferir(page, `${w}: as certidões`, titulo(main, 'Certidões'), 'main');
    await tirar('certidoes', w < 700 ? 4600 : 1800);

    // a que não saiu, com os diálogos dela
    let g = await abrirCertidao(page, FGTS);
    await mostra(g, [FGTS.faixa.texto, 'Alguém depende', 'Se a certidão não sair', 'segurada pela Loja Norte', FGTS.regra], `${w}: a gaveta da que não saiu`);
    await conferir(page, `${w}: a gaveta da que não saiu`, g);
    await tirar('gaveta-fgts', w < 700 ? 4200 : 2600);
    await janelaMedida(g, 'Ver o caminho', 'Como tirar a certidão do FGTS', 'o caminho até o site');
    await janelaMedida(g, 'Perguntar ao contador', 'Perguntar ao contador', 'a mensagem ao contador');
    await janelaMedida(g, 'Anotar que não saiu', 'A certidão não saiu', 'anotar que não saiu');
    await janelaMedida(g, 'Marcar quem depende', 'Quem depende das certidões', 'marcar quem depende');
    await esc(page, g, null, `${w}: a gaveta da que não saiu`);

    // a em andamento, a "quando pedirem" e a em dia, cada uma com o que é dela
    g = await abrirCertidao(page, ESTADO_CENTRO);
    await janelaMedida(g, 'Mudar a data', 'Estou tirando', 'estou tirando, com a data');
    await esc(page, g, null, `${w}: a gaveta da em andamento`);
    g = await abrirCertidao(page, ESTADO_NORTE);
    await janelaMedida(g, 'Mudar o modo', 'O modo desta certidão', 'o modo');
    await esc(page, g, null, `${w}: a gaveta da "quando pedirem"`);
    g = await abrirCertidao(page, CIDADE_CENTRO);
    await conferir(page, `${w}: a gaveta da em dia`, g);
    await janelaMedida(g, 'Tirar do gerente', 'Tirar do gerente?', 'tirar do gerente');
    await janelaMedida(g, 'Apagar o arquivo', 'Apagar este arquivo?', 'apagar o arquivo', alerta);
    await esc(page, g, null, `${w}: a gaveta da em dia`);

    // enviar: lendo, conferida, positiva, de outra empresa, que não saiu e que não serve
    let d = await janela(page, main, 'Enviar a certidão', 'Enviar a certidão');
    await conferir(page, `${w}: enviar a certidão`, d);
    const soltar = segurar(S, LER);
    await escolher(d, 'cidade-norte.pdf');
    await mostra(d, ['Lendo a certidão…'], `${w}: lendo`);
    await conferir(page, `${w}: lendo`, d.getByText('Lendo a certidão…', { exact: true }));
    soltar();
    d = envio(page);
    await mostra(d, ['Enviar a certidão da cidade', ...R['ler · cidade, Loja Norte'].confere.map((x) => x.frase), 'Confere', 'cidade-norte.pdf'], `${w}: a certidão conferida, com o que bateu`);
    await conferir(page, `${w}: a certidão conferida`, d.getByLabel('Vale até', { exact: true }));
    await tirar('enviar', w < 700 ? 1500 : 1100);
    for (const [arquivo, trechos] of [
      ['positiva.pdf', [R['ler · positiva'].confere[1].frase, 'Não bate', 'Anotar que não saiu', 'o Regem não a guarda']],
      ['de-outra-empresa.pdf', [R['ler · de outra empresa'].confere[2].frase, 'Não bate']],
      ['cardapio.pdf', ['Este arquivo não serve aqui', R['ler · não é certidão'].motivo, 'É a certidão: preencher à mão']],
    ]) {
      await botao(d, 'Trocar o arquivo').click();
      await escolher(d, arquivo);
      await mostra(d, trechos, `${w}: ${arquivo} diz o que não bate`);
      await conferir(page, `${w}: ${arquivo}`, d.getByText(trechos[0], { exact: true }));
    }
    await botao(d, 'Escolher outro arquivo').click();
    await escolher(d, 'nao-saiu.pdf');
    await mostra(d, ['Enviar a certidão do FGTS', 'A certidão não foi emitida', 'O arquivo diz: "Constam débitos em aberto".', 'Qual certidão'], `${w}: a tela do órgão, com o motivo que está nela`);
    await conferir(page, `${w}: a certidão que não saiu`, d);
    await esc(page, d, null, `${w}: enviar`);

    // o que a empresa precisa ter
    d = await janela(page, main, 'O que a empresa precisa ter', 'O que a empresa precisa ter');
    await mostra(d, ['As certidões', 'Os papéis de cada loja', 'Guardada', 'Faltando'], `${w}: o que a empresa precisa ter`);
    await conferir(page, `${w}: o que a empresa precisa ter`, botao(d, `Não se aplica: ${nomeDe(CIDADE_CENTRO)}`));
    await esc(page, d, null, `${w}: o que a empresa precisa ter`);

    // as caixas do governo
    await caixasDoGoverno(page);
    await mostra(main, ['Sem a procuração: o Regem não sabe', 'Caixa da Justiça', 'Relatório do Banco Central', 'Falta a procuração'], `${w}: as caixas`);
    await conferir(page, `${w}: as caixas`, page.locator('#caixas-titulo'), 'main');
    await tirar('caixas', w < 700 ? 3600 : 1500);
    g = await abrirCaixa(page, 'justica');
    await mostra(g, ['Por que o Regem não abre', R['caixa · justica'].porQueNaoAbre, 'O recesso', 'Pior caso', 'Último dia seguro'], `${w}: a caixa da Justiça diz por que ninguém abre por ela`);
    await conferir(page, `${w}: a gaveta da caixa`, g);
    await tirar('gaveta-justica', w < 700 ? 3600 : 2400);
    await janelaMedida(g, 'Ver o caminho', 'Como olhar: caixa da Justiça', 'como olhar');
    d = await janela(page, g, 'Já olhei', 'Já olhei: caixa da Justiça');
    await d.getByLabel('Tinha mensagem e eu abri', { exact: true }).check();
    await conferir(page, `${w}: já olhei, com o prazo da mensagem`, d.getByLabel('Até quando a mensagem dá de prazo (opcional)', { exact: true }));
    await esc(page, d, g, `${w}: já olhei`);
    await esc(page, g, null, `${w}: a gaveta da caixa`);
    g = await abrirCaixa(page, 'banco_central');
    await conferir(page, `${w}: o relatório do Banco Central`, titulo(g, 'BC Protege+'));
    d = await janela(page, g, 'Já li o relatório', 'Já li o relatório');
    await botao(d, 'Incluir uma conta ou dívida').click();
    await d.getByLabel('Banco', { exact: true }).fill('Cooperativa de Crédito de Exemplo');
    await d.getByLabel('Não conheço', { exact: true }).check();
    await conferir(page, `${w}: já li o relatório, com uma conta`, d.getByRole('group', { name: 'Cooperativa de Crédito de Exemplo', exact: true }));
    await tirar('relatorio', w < 700 ? 1500 : 1100);
    await esc(page, d, g, `${w}: já li o relatório`);
    await esc(page, g, null, `${w}: o relatório do Banco Central`);

    // o Diário da Justiça
    await oDiario(page);
    await mostra(main, [R['diário'].leitura.frase, 'Um cuidado', R['diário'].cuidado, 'Para fazer', '4 publicações', NOVA.porque], `${w}: o Diário`);
    await conferir(page, `${w}: o Diário`, page.locator('#diario-titulo'), 'main');
    await tirar('diario', w < 700 ? 3600 : 1700);
    g = await abrirPublicacao(page, NOVA);
    await mostra(g, ['É a sua empresa?', NOVA.trecho, NOVA.processo, 'O texto da publicação é dado', 'Há mais 1 publicação deste processo no Regem.'], `${w}: a publicação pergunta "é a sua empresa?"`);
    await conferir(page, `${w}: a publicação`, g);
    await tirar('publicacao', w < 700 ? 2600 : 1700);
    await janelaMedida(g, 'É da empresa', 'É da empresa?', 'é da empresa');
    await janelaMedida(g, 'Não é', 'Não é a sua empresa?', 'não é, com o motivo');
    await esc(page, g, null, `${w}: a publicação`);
    g = await abrirPublicacao(page, DA_EMPRESA);
    d = await janela(page, g, 'Mandar ao advogado', 'Mandar ao advogado');
    await conferir(page, `${w}: a mensagem ao advogado`, d);
    await esc(page, d, g, `${w}: a mensagem ao advogado`);
    await esc(page, g, null, `${w}: a da empresa`);

    // os ajustes, com a barra, o PIN e a saída sem salvar
    await botao(main, 'Ajustes').click();
    await titulo(main, 'Ajustes das certidões e das caixas').waitFor({ state: 'visible', timeout: 8000 });
    await ajuste(page, 'folgaLonga').selectOption('45');
    await ajuste(page, 'whatsapp').fill('(11) 97777-0003');
    await mostra(main, ['2 alterações ainda não salvas', 'A consulta oficial (Serpro)', 'R$ 0,8788 por consulta'], `${w}: os ajustes, com a barra das alterações`);
    await conferir(page, `${w}: os ajustes`, botao(main, 'Salvar alterações'), 'main');
    await tirar('ajustes', w < 700 ? 6400 : 3000);
    d = await janela(page, main, 'Salvar alterações', 'Salvar 2 alterações?');
    await mostra(d, ['30 dias', '45 dias', '(11) 97777-0003', 'A sua frase secreta', COM_FRASE.frase], `${w}: o que muda, com a frase secreta`);
    await conferir(page, `${w}: salvar com o PIN`, d.locator('#gov-ajustes-pin'));
    await esc(page, d, null, `${w}: salvar com o PIN`);
    d = await janela(page, main, 'Voltar ao Diário', 'Sair sem salvar?', alerta);
    await conferir(page, `${w}: sair sem salvar`, d);
    await botao(d, 'Sair sem salvar').click();
    ok(await focoEm(page, 'diario-titulo'), `${w}: sair dos ajustes volta ao Diário, com o foco no título`);
    await fim(t, `${w}`);
  }

  // ── as ações, na ordem em que a spec gravou ──
  for (const w of [1440, 375]) {
    const S = servidor({ pin: COM_FRASE });
    const t = await abrir(w, { S });
    const { page, main } = t;
    const r = (oQue) => `${w}, as ações: ${oQue}`;
    /** O aviso do canto, que depois sai da frente dos botões. */
    const avisa = async (texto, rotulo) => {
      ok(await avisou(page, texto), r(rotulo));
      await semAvisos(page);
    };

    // perguntar ao contador: a mensagem pronta, e quem manda é a pessoa
    let g = await abrirCertidao(page, FGTS);
    let d = await janela(page, g, 'Perguntar ao contador', 'Perguntar ao contador');
    await mostra(d, ['Para: Contabilidade Exemplo', 'Quem manda é você'], r('a mensagem ao contador sai pronta'));
    ok((await d.locator('p.whitespace-pre-wrap').textContent()) === R['contador · fgts'].mensagem, r('com o texto que o servidor escreveu'));
    ok((await d.getByRole('link', { name: 'Abrir o WhatsApp' }).getAttribute('href')) === R['contador · fgts'].link, r('e o link do WhatsApp dele'));
    await levou(S, doEnvio('contador'), {}, r('perguntar não leva nada no corpo'));
    await botao(d, 'Fechar').last().click();
    await esc(page, g, null, r('a gaveta do FGTS'));

    // guardar, com o que o Regem leu
    d = await janela(page, main, 'Enviar a certidão', 'Enviar a certidão');
    await escolher(d, 'cidade-norte.pdf');
    d = envio(page);
    await mostra(d, ['Confere', 'O CNPJ é o da Loja Norte'], r('a leitura achou a certidão e a loja'));
    ok((await d.getByLabel('Qual certidão', { exact: true }).inputValue()) === CIDADE_NORTE.id, r('com ela já escolhida'));
    await botao(d, 'Guardar').click();
    await avisa('Guardada. O Regem leu a validade e refez o último dia seguro.', 'a certidão é guardada');
    await levou(
      S, doEnvio('enviar'),
      { arquivo: 'cidade-norte.pdf', emitidaEm: '2026-12-22', valeAte: '2027-06-20', numero: '77/2026', tipo: 'cidade', cnpj: '12.345.678/0002-76', resultado: 'efeito_negativa' },
      r('guardar leva o arquivo e o que foi conferido'),
    );
    ok((await ate(() => S.envios.at(-1).p === `/governo/certidoes/${CIDADE_NORTE.id}/enviar`)), r('para a certidão certa'));
    g = painel(page, CIDADE_NORTE.nome);
    if (await g.count()) await esc(page, g, null, r('a gaveta da guardada'));

    // estou tirando, e desfazer
    g = await abrirCertidao(page, FEDERAL);
    d = await janela(page, g, 'Estou tirando', 'Estou tirando');
    await botao(d, 'Anotar').click();
    await avisa('Anotado. Se o PDF não chegar até a data, o Mister pergunta.', 'estou tirando');
    await levou(S, doEnvio('tirando'), { versao: FEDERAL.versao, ate: '2026-12-28' }, r('com a data e a versão que estava na tela'));
    await mostra(g, [R['estou tirando'].certidao.faixa.texto, 'Você tira até'], r('a gaveta mostra o combinado'));
    d = await janela(page, g, 'Mudar a data', 'Estou tirando');
    await botao(d, 'Não estou mais tirando').click();
    await avisa('Anotado: você não está mais tirando.', 'e desfaz');
    await levou(S, doEnvio('tirando'), { versao: 3, ate: null }, r('sem a data, com a versão nova'));
    await esc(page, g, null, r('a gaveta da federal'));

    // o modo e a liberação
    g = await abrirCertidao(page, ESTADO_NORTE);
    d = await janela(page, g, 'Mudar o modo', 'O modo desta certidão');
    ok(await botao(d, 'Salvar').isDisabled(), r('sem mudar o modo, não há o que salvar'));
    await d.getByLabel('Sempre em dia: o Regem avisa antes do último dia seguro', { exact: true }).check();
    await botao(d, 'Salvar').click();
    await avisa('Modo mudado.', 'o modo muda');
    await levou(S, doEnvio('modo'), { versao: ESTADO_NORTE.versao, modo: 'sempre' }, r('com o modo novo'));
    await mostra(g, ['Vencida', 'Sempre em dia'], r('sempre em dia, ela passa a valer como vencida'));
    await esc(page, g, null, r('a gaveta da "quando pedirem"'));
    g = await abrirCertidao(page, TRABALHISTA);
    d = await janela(page, g, 'Liberar ao gerente', 'Liberar ao gerente?');
    await mostra(d, ['Quem é gerente de qualquer loja da empresa passa a ver'], r('a da empresa toda diz a quem libera'));
    await botao(d, 'Liberar').click();
    await avisa('Liberada ao gerente.', 'liberar ao gerente');
    await levou(S, doEnvio('liberar'), { versao: TRABALHISTA.versao, liberar: true }, r('com o liberar'));
    await mostra(g, ['Você e os gerentes', 'Tirar do gerente'], r('a gaveta mostra quem vê'));
    await esc(page, g, null, r('a gaveta da trabalhista'));

    // não saiu, com as palavras do órgão e a loja que segurou; e a que se resolveu
    g = await abrirCertidao(page, FEDERAL);
    d = await janela(page, g, 'Anotar que não saiu', 'A certidão não saiu');
    ok(await botao(d, 'Anotar').isDisabled(), r('sem o motivo, não anota'));
    await d.getByLabel('O que o órgão ou o contador disse', { exact: true }).fill(' Há uma guia em aberto. ');
    await d.getByLabel('Foi uma loja que segurou? (opcional)', { exact: true }).selectOption(NORTE.id);
    await botao(d, 'Anotar').click();
    await avisa('Anotado: não saiu.', 'não saiu');
    await levou(S, doEnvio('pendencia'), { dia: R.hoje, motivo: 'Há uma guia em aberto.', unidadeId: NORTE.id }, r('com o dia, o motivo e a loja'));
    await mostra(g, [R['não saiu'].certidao.faixa.texto, 'segurada pela Loja Norte', 'Perguntar ao contador'], r('a gaveta diz que a causa é do órgão'));
    await esc(page, g, null, r('a gaveta da federal'));
    g = await abrirCertidao(page, FGTS);
    await botao(g, 'Já se resolveu: a de 21/12/2026').click();
    await avisa('Anotado: já se resolveu.', 'já se resolveu');
    await levou(S, `${doEnvio('pendencia')}/:id/resolvida`, {}, r('sem nada no corpo'));
    await mostra(g, [R['já se resolveu'].certidao.faixa.texto], r('sem a pendência, volta a valer a data'));
    await esc(page, g, null, r('a gaveta do FGTS'));

    // apagar o arquivo, e a certidão que não se aplica
    g = await abrirCertidao(page, CIDADE_CENTRO);
    d = await janela(page, g, 'Apagar o arquivo', 'Apagar este arquivo?', alerta);
    await mostra(d, ['Não há outro guardado'], r('apagar diz o que fica'));
    await botao(d, 'Apagar').click();
    await avisa('Arquivo apagado.', 'apagar');
    await levou(S, `${NA_CERTIDAO}documentos/:id/apagar`, { versao: CIDADE_CENTRO.versao }, r('com a versão que estava na tela'));
    await mostra(g, ['Ninguém guardou esta certidão ainda'], r('sem outro, ela volta a faltar'));
    await esc(page, g, null, r('a gaveta da cidade'));
    d = await janela(page, main, 'O que a empresa precisa ter', 'O que a empresa precisa ter');
    await botao(d, `Não se aplica: ${nomeDe(CIDADE_CENTRO)}`).click();
    await avisa('Fora da lista: o Regem não avisa mais desta.', 'não se aplica');
    await levou(S, doEnvio('precisa'), { versao: 3, precisa: false }, r('com o não precisa'));
    ok(await ate(() => botao(d, `Preciso ter: ${nomeDe(CIDADE_CENTRO)}`).isVisible()), r('ela continua ali, para voltar'));
    await esc(page, d, null, r('o que a empresa precisa ter'));

    // quem depende: sai um, entra outro
    d = await janela(page, main, `Não depende mais: ${BANCO.nome}`, 'Não depende mais?');
    await botao(d, 'Não depende mais').click();
    await avisa('Anotado: ninguém mais depende.', 'o banco não depende mais');
    await levou(S, `${DEPENDENCIAS}/:id/encerrar`, { versao: BANCO.versao }, r('com a versão dela'));
    await mostra(main, ['Ninguém marcado. O banco ou um contrato pediu uma certidão'], r('o quadro fica sem ninguém'));
    d = await janela(page, main, 'Marcar quem depende', 'Quem depende das certidões');
    await d.getByLabel('Quem pediu', { exact: true }).fill('Contrato do ponto');
    await d.getByLabel('Precisam valer até', { exact: true }).fill('2027-03-31');
    ok(await botao(d, 'Marcar').isDisabled(), r('sem nenhuma certidão, não marca'));
    for (const c of [FEDERAL, TRABALHISTA]) await d.getByLabel(nomeDe(c), { exact: true }).check();
    await mostra(d, ['2 certidões marcadas.'], r('conta as marcadas'));
    await botao(d, 'Marcar').click();
    await avisa('Marcado. Elas ficam sempre em dia até a data, e o aviso sai mais cedo.', 'quem depende');
    await levou(S, DEPENDENCIAS, { nome: 'Contrato do ponto', ate: '2027-03-31', certidoes: [FEDERAL.id, TRABALHISTA.id] }, r('com o nome, a data e as certidões'));
    await mostra(main, ['Contrato do ponto', '2 certidões valendo em 31/03/2027.', R['quem depende'].dependencia.itens[1].frase], r('o quadro mostra quem pediu'));

    // as caixas: nada novo, abri com o prazo, o contador abre
    await caixasDoGoverno(page);
    g = await abrirCaixa(page, 'receita');
    d = await janela(page, g, 'Já olhei', 'Já olhei: caixa postal da Receita');
    await botao(d, 'Anotar').click();
    await avisa('Anotado: olhada hoje. O próximo lembrete foi refeito.', 'já olhei, nada novo');
    await levou(S, daOlhada('receita'), { resultado: 'nada' }, r('só com o que tinha'));
    await esc(page, g, null, r('a gaveta da Receita'));
    g = await abrirCaixa(page, 'trabalho');
    d = await janela(page, g, 'Já olhei', 'Já olhei: caixa do Ministério do Trabalho');
    await d.getByLabel('Tinha mensagem e eu abri', { exact: true }).check();
    await d.getByLabel('Até quando a mensagem dá de prazo (opcional)', { exact: true }).fill('2027-01-05');
    await botao(d, 'Anotar').click();
    await avisa('Anotado: olhada hoje. O próximo lembrete foi refeito.', 'abri, com o prazo');
    await levou(S, daOlhada('trabalho'), { resultado: 'abri', prazo: '2027-01-05' }, r('com o prazo da mensagem'));
    const tarefa = R['tarefa feita'].tarefa.titulo;
    await mostra(g, ['Para fazer', tarefa, 'até 05/01/2027'], r('o prazo virou tarefa'));
    await botao(g, `Marcar como feita: ${tarefa}`).click();
    await avisa('Anotado: feita.', 'a tarefa feita');
    await levou(S, 'POST /governo/tarefas/:id/feita', { versao: 0, feita: true }, r('com a versão da tarefa'));
    ok(await ate(() => botao(g, `Reabrir: ${tarefa}`).isVisible()), r('a feita dá para reabrir'));
    await botao(g, `Reabrir: ${tarefa}`).click();
    await avisa('Tarefa reaberta.', 'e reaberta');
    await levou(S, 'POST /governo/tarefas/:id/feita', { versao: 1, feita: false }, r('com a versão nova'));
    await esc(page, g, null, r('a gaveta do Trabalho'));
    g = await abrirCaixa(page, 'simples');
    d = await janela(page, g, 'Já olhei', 'Já olhei: caixa do Simples');
    await d.getByLabel('Tinha mensagem; Contabilidade Exemplo abre', { exact: true }).check();
    await botao(d, 'Anotar').click();
    await avisa('Anotado: há mensagem, e falta abrir.', 'o contador abre');
    await levou(S, daOlhada('simples'), { resultado: 'outro_abre' }, r('com o outro que abre'));
    await mostra(g, [R['olhei, o contador abre'].caixa.faixa.texto, 'Quando a mensagem for aberta'], r('a caixa espera a mensagem ser aberta'));
    d = await janela(page, g, 'Perguntar ao contador', 'Perguntar ao contador');
    await mostra(d, [R['perguntar ao contador'].mensagem], r('a pergunta da caixa sai pronta'));
    await levou(S, daPergunta('simples'), {}, r('sem nada no corpo'));
    await botao(d, 'Fechar').last().click();
    await esc(page, g, null, r('a gaveta do Simples'));
    await mostra(main, ['Chegou mensagem na caixa do Simples', 'Ver o que fazer', 'Para fazer', tarefa], r('a caixa com mensagem sobe para o alto, e a tarefa também'));

    // o relatório do Banco Central: só o banco, o tipo e desde quando
    g = await abrirCaixa(page, 'banco_central');
    d = await janela(page, g, 'Já li o relatório', 'Já li o relatório');
    // Só as linhas: o quadro em volta delas (`fieldset`) também é um grupo.
    const linha = (n) => d.locator('fieldset div[role="group"]').nth(n);
    await botao(d, 'Incluir uma conta ou dívida').click();
    ok(await botao(d, 'Anotar').isDisabled(), r('a linha sem o banco não anota'));
    await linha(0).getByLabel('Banco', { exact: true }).fill('Banco Exemplo');
    await linha(0).getByLabel('Tipo', { exact: true }).fill('Conta corrente');
    await linha(0).getByLabel('Desde (opcional)', { exact: true }).fill('2020-03-10');
    await botao(d, 'Incluir uma conta ou dívida').click();
    await linha(1).getByLabel('O que é', { exact: true }).selectOption('divida');
    await linha(1).getByLabel('Banco', { exact: true }).fill('Financeira Exemplo');
    await linha(1).getByLabel('Tipo', { exact: true }).fill('Capital de giro');
    await linha(1).getByLabel('Não conheço', { exact: true }).check();
    await mostra(d, ['Há uma marcada como "não conheço" na lista.'], r('a desconhecida muda o que tinha'));
    await botao(d, 'Anotar').click();
    await avisa('Anotado: olhada hoje. O próximo lembrete foi refeito.', 'o relatório lido');
    await levou(
      S, RELATORIO,
      {
        resultado: 'estranho',
        itens: [
          { especie: 'conta', banco: 'Banco Exemplo', tipo: 'Conta corrente', desde: '2020-03-10', conhecida: true },
          { especie: 'divida', banco: 'Financeira Exemplo', tipo: 'Capital de giro', desde: null, conhecida: false },
        ],
      },
      r('só com o banco, o tipo e desde quando'),
    );
    await mostra(g, ['Com a conta que você não conhece', 'Fale com o banco pelo telefone do site oficial dele', 'Não conheço', 'desde 10/03/2020'], r('a desconhecida traz o que fazer, sem alarme'));
    await conferir(page, r('a gaveta do relatório com a lista'), titulo(g, 'BC Protege+'));
    await esc(page, g, null, r('a gaveta do Banco Central'));

    // o Diário: mandar ao advogado, não é, desfazer, é da empresa
    await oDiario(page);
    g = await abrirPublicacao(page, DA_EMPRESA);
    d = await janela(page, g, 'Mandar ao advogado', 'Mandar ao advogado');
    ok((await d.locator('p.whitespace-pre-wrap').textContent()) === R['ao advogado'].mensagem, r('a mensagem ao advogado leva o processo e o trecho'));
    await levou(S, `${NA_PUBLICACAO}advogado`, {}, r('mandar ao advogado, sem nada no corpo'));
    await botao(d, 'Fechar').last().click();
    await mostra(g, [publicacao('já mandada').faixa.texto, 'Mandar de novo ao advogado'], r('a gaveta mostra que a mensagem foi aberta'));
    await esc(page, g, null, r('a da empresa'));
    g = await abrirPublicacao(page, NOVA);
    d = await janela(page, g, 'Não é', 'Não é a sua empresa?');
    ok(await botao(d, 'Anotar').isDisabled(), r('o motivo é obrigatório'));
    await d.getByLabel('Por quê?', { exact: true }).fill('É de outra cidade.');
    await botao(d, 'Anotar').click();
    await avisa('Anotado: não é. Vale também para 1 outra publicação deste processo.', 'não é');
    await levou(S, `${NA_PUBLICACAO}nao-e`, { versao: NOVA.versao, motivo: 'É de outra cidade.' }, r('com o motivo'));
    await mostra(g, ['O nome continua sendo procurado.', 'Paula disse: "É de outra cidade."'], r('a gaveta guarda o motivo'));
    await botao(g, 'Desfazer: perguntar de novo').click();
    await avisa('Desfeito: a publicação volta a perguntar "é a sua empresa?".', 'desfazer');
    await levou(S, `${NA_PUBLICACAO}perguntar-de-novo`, { versao: 1 }, r('com a versão nova'));
    d = await janela(page, g, 'É da empresa', 'É da empresa?');
    ok(await d.getByLabel('Preparar agora a mensagem para o advogado: Escritório Exemplo', { exact: true }).isChecked(), r('a mensagem ao advogado já vem marcada'));
    await botao(d, 'Confirmar').click();
    await avisa('Confirmado. A tarefa foi aberta, e a mensagem para o advogado está pronta.', 'é da empresa');
    await levou(S, `${NA_PUBLICACAO}da-empresa`, { versao: 2, mandarAoAdvogado: true }, r('com a mensagem junto'));
    d = painel(page, 'Mandar ao advogado');
    await mostra(d, ['Para: Escritório Exemplo', 'Processo: 0000001-11.2026.5.02.0000'], r('a mensagem abre em seguida'));
    await botao(d, 'Fechar').last().click();
    await mostra(g, ['Virou tarefa', 'Para fazer'], r('a publicação virou tarefa'));
    await esc(page, g, null, r('a publicação'));

    // os ajustes: cada recusa no lugar dela, e o contato do advogado só com o PIN
    await botao(main, 'Ajustes').click();
    await ajuste(page, 'outroNome').fill('Bar');
    d = await janela(page, main, 'Salvar alterações', 'Salvar 1 alteração?');
    S.recusas[AJUSTES] = [R['recusa · nome curto']];
    await botao(d, 'Salvar').click();
    await mostra(page.locator('#gov-ajustes-outroNome-erro'), [R['recusa · nome curto'].message], r('o nome curto é dito no campo'));
    ok(await botao(main, 'Salvar alterações').isDisabled(), r('e não salva com o campo errado'));
    await botao(main, 'Descartar').click();
    await ajuste(page, 'folgaLonga').selectOption('45');
    await ajuste(page, 'bcProtege').click();
    d = await janela(page, main, 'Salvar alterações', 'Salvar 2 alterações?');
    await botao(d, 'Salvar').click();
    await avisa('Salvo.', 'os ajustes sem PIN');
    await levou(S, AJUSTES, { versao: R.ajustes.versao, folgaLonga: 45, bcProtege: true }, r('só com o que mudou'));
    await ajuste(page, 'quemJustica').selectOption('advogado');
    d = await janela(page, main, 'Salvar alterações', 'Salvar 1 alteração?');
    S.recusas[AJUSTES] = [R['recusa · os ajustes mudaram']];
    await botao(d, 'Salvar').click();
    await mostra(main, ['os ajustes mudaram com esta tela aberta. As suas alterações continuam aqui', '1 alteração ainda não salva'], r('o que outra pessoa mudou entra, e o seu continua'));
    await botao(main, 'Descartar').click();
    await ajuste(page, 'whatsapp').fill('(11) 97777-0003');
    d = await janela(page, main, 'Salvar alterações', 'Salvar 1 alteração?');
    ok(await botao(d, 'Salvar com o PIN').isDisabled(), r('mudar o contato do advogado pede o PIN'));
    await d.locator('#gov-ajustes-pin').fill('111222');
    S.recusas[AJUSTES] = [R['recusa · PIN errado']];
    await botao(d, 'Salvar com o PIN').click();
    await mostra(d, [R['recusa · PIN errado'].message], r('o PIN errado aparece na janela'));
    ok(await ate(async () => (await d.locator('#gov-ajustes-pin').inputValue()) === ''), r('e o campo se apaga'));
    await d.locator('#gov-ajustes-pin').fill(PIN);
    await botao(d, 'Salvar com o PIN').click();
    await avisa('Salvo com o PIN.', 'o contato do advogado');
    await levou(S, AJUSTES, { versao: 2, whatsapp: '(11) 97777-0003', pin: PIN }, r('com o contato e o PIN'));
    await botao(main, 'Voltar ao Diário').click();
    ok(await focoEm(page, 'diario-titulo'), r('sem nada a salvar, volta direto'));
    await fim(t, r('o fim'));
  }

  // ── a chave desligada: Vencimentos é o de hoje ──
  for (const [caso, mudou] of [
    ['desligada', { disponivel: { disponivel: false } }],
    ['no servidor da loja, sem as rotas', { recusas: { [DISPONIVEL]: [{ status: 404, message: 'Cannot GET /api/v1/governo/disponivel' }].map((x) => ({ code: 'NAO_EXISTE', ...x })) } }],
  ]) {
    const t = await abrir(1280, { S: servidor(mudou), caminho: '/vencimentos?parte=caixas' });
    await mostra(t.main, ['10 papéis', 'O que esta loja precisa ter'], `${caso}: a lista é a dos papéis, como sempre`);
    ok((await botao(t.main, 'Enviar a certidão').count()) === 0 && (await t.page.getByRole('group', { name: 'Partes de Vencimentos' }).count()) === 0, `${caso}: sem as partes e sem enviar`);
    ok((await t.page.locator('#venc-tipo option[value="certidao"]').count()) === 0, `${caso}: sem o tipo Certidão`);
    ok(!t.S.pedidos.some((p) => p.includes('/governo/') && !p.includes('/governo/disponivel')), `${caso}: nenhum outro pedido do governo`);
    await fim(t, caso);
  }

  // ── o gerente: só a certidão liberada (CG-12) ──
  {
    let t = await abrir(1280, { S: servidor({ nivel: 'gerente' }) });
    await mostra(t.main, [CIDADE_CENTRO.nome, CIDADE_CENTRO.loja, 'As certidões desta lista foram liberadas para você.'], 'o gerente vê a certidão liberada');
    ok((await t.page.getByRole('group', { name: 'Partes de Vencimentos' }).count()) === 0 && (await botao(t.main, 'Enviar a certidão').count()) === 0, 'sem as caixas, o Diário nem o enviar');
    ok(!(await t.main.textContent()).includes('O que pede você'), 'e sem os quadros do presidente');
    const g = await abrirCertidao(t.page, CIDADE_CENTRO);
    ok((await botao(g, 'Abrir o PDF').count()) === 1 && (await botao(g, 'Apagar o arquivo').count()) === 0 && (await botao(g, 'Fechar').count()) > 0, 'na gaveta, ele abre o PDF e não muda nada');
    ok(!/CNPJ\d|12\.345\.678/.test((await g.textContent()) ?? ''), 'e não vê o CNPJ');
    await conferir(t.page, 'a gaveta do gerente', g);
    await fim(t, 'o gerente');

    t = await abrir(1280, { S: servidor({ nivel: 'gerente', certidoes: R['certidões · gerente sem nenhuma'], gavetas: new Map() }) });
    await ate(() => consultas(t.S, LISTA).length > 0);
    await mostra(t.main, ['Contrato, seguro, auto de infração e convenção ficam com o presidente e o C&O.'], 'sem nenhuma liberada, é a tela de sempre');
    ok((await t.page.locator('#venc-tipo option[value="certidao"]').count()) === 0 && !(await t.main.textContent()).includes('liberadas para você'), 'sem o tipo Certidão nem a frase das liberadas');
    await fim(t, 'o gerente sem nenhuma');

    for (const [qual, frase] of [['caixas', 'As caixas do governo ficam com o presidente'], ['diario', 'O Diário da Justiça fica com o presidente']]) {
      t = await abrir(375, { S: servidor({ nivel: 'gerente' }), caminho: `/vencimentos?parte=${qual}&abrir=receita`, espera: `text=${frase}` });
      await mostra(t.main, [frase, 'Mande a foto ao Mister: ele leva ao presidente.'], `o gerente em "${qual}" sabe com quem fica`);
      await conferir(t.page, `o gerente em "${qual}"`, t.main.getByText(frase, { exact: true }), 'main');
      await botao(t.main, 'Ver os papéis da loja').click();
      ok(await ate(() => t.page.locator('#venc-titulo').isVisible()), `e "${qual}" volta aos papéis`);
      ok(!t.S.pedidos.some((p) => /\/governo\/(caixas|diario|tarefas|ajustes)/.test(p)), `sem pedir nada de "${qual}"`);
      await fim(t, `o gerente em "${qual}"`);
    }
  }

  // ── o que falha nunca vira "vazio" (V37) ──
  {
    let S = servidor({ falhas: { [DISPONIVEL]: 1 } });
    let t = await abrir(1280, { S });
    await mostra(t.main, ['Não consegui ver agora as certidões, as caixas do governo e o Diário da Justiça. Os papéis abaixo não dependem disso.', '10 papéis'], 'a porta que falha é dita, com os papéis na tela');
    await botao(t.main, 'Tentar de novo').click();
    await mostra(t.main, ['O que pede você'], 'e volta no "Tentar de novo"');
    await fim(t, 'a porta que falha');

    S = servidor({ falhas: { [LISTA]: 1 } });
    t = await abrir(1280, { S });
    await mostra(t.main, ['Não consegui abrir as certidões agora. Os avisos do último dia seguro continuam saindo pelo Mister.', 'Auto de infração'], 'as certidões que falham não levam os papéis');
    ok(!(await t.main.textContent()).includes('Nenhuma certidão'), 'nem viram "nenhuma"');
    await botao(t.main, 'Tentar de novo').click();
    await mostra(t.main, ['O que pede você', nomeDe(CIDADE_NORTE)], 'e voltam no "Tentar de novo"');
    // a releitura que falha guarda o que está na tela e diz que é de antes
    const g = await abrirCertidao(t.page, TRABALHISTA);
    S.falhas[LISTA] = 1;
    await botao(await janela(t.page, g, 'Liberar ao gerente', 'Liberar ao gerente?'), 'Liberar').click();
    await mostra(t.main, ['Não consegui atualizar agora. O que está na tela é da leitura anterior.', nomeDe(CIDADE_NORTE)], 'a releitura que falha guarda a lista e avisa');
    await fim(t, 'as certidões que falham');

    S = servidor({ falhas: { [PAPEIS]: 1 } });
    t = await abrir(1280, { S });
    await mostra(t.main, ['Não consegui abrir os vencimentos agora.', nomeDe(FGTS), 'O que pede você'], 'os papéis que falham não levam as certidões');
    await fim(t, 'os papéis que falham');

    S = servidor({ falhas: { [CAIXAS_DA_TELA]: 1, 'GET /governo/tarefas': 1 } });
    t = await abrir(1280, { S, caminho: '/vencimentos?parte=caixas', espera: '#caixas-titulo' });
    await mostra(t.main, ['Não consegui abrir as caixas agora. Os lembretes de olhar continuam saindo pelo Mister.', 'Para fazer', ERRO_INTERNO], 'as caixas e as tarefas que falham são ditas');
    ok(!(await t.main.textContent()).includes('Nenhuma caixa'), 'e não viram "nenhuma"');
    S.falhas['GET /governo/caixas/receita'] = 1;
    await botao(t.main, 'Tentar de novo').last().click();
    await botao(t.main, `Abrir: ${R['caixa · receita'].nome}`).click();
    const caixa = painel(t.page, 'Caixa do governo');
    await mostra(caixa, [ERRO_INTERNO], 'a gaveta que falha também');
    await botao(caixa, 'Tentar de novo').click();
    await mostra(painel(t.page, R['caixa · receita'].nome), ['O que aconteceu'], 'e abre no "Tentar de novo"');
    await fim(t, 'as caixas que falham');

    S = servidor({ falhas: { [DIARIO]: 1 } });
    t = await abrir(1280, { S, caminho: '/vencimentos?parte=diario', espera: '#diario-titulo' });
    await mostra(t.main, ['Não consegui abrir as publicações agora. A leitura do Diário continua; nada achado aqui não quer dizer nada.'], 'o Diário que falha não é "nada achado"');
    await fim(t, 'o Diário que falha');
  }

  // ── o que o Diário diz quando não há o que mostrar ──
  for (const [nome, trechos, ajusta] of [
    ['sem os nomes', ['Falta dizer os nomes da empresa', 'Ainda não há o que mostrar'], true],
    ['nunca li', ['A primeira leitura está a caminho', 'Esta lista vazia não quer dizer que nada saiu'], false],
    ['nada achado', ['Nada achado nos últimos 30 dias', 'Isso não quer dizer que não há processo'], false],
    ['nome comum', ['Um nome aparece demais', 'Ainda não há o que mostrar'], true],
    ['desligado', ['A procura está desligada', 'Ainda não há o que mostrar'], true],
    ['não li', ['O Diário não foi lido', 'isso não quer dizer "nada novo"'], false],
  ]) {
    const lido = R[`diário · ${nome}`];
    const t = await abrir(375, { S: servidor({ diario: lido, tarefas: R['começo · tarefas'] }), caminho: '/vencimentos?parte=diario', espera: '#diario-titulo' });
    await mostra(t.main, [lido.leitura.frase, ...trechos], `o Diário "${nome}" diz o que sabe`);
    ok((await botao(t.main, 'Abrir os ajustes').count()) === (ajusta ? 1 : 0), `"${nome}": ${ajusta ? 'com' : 'sem'} o caminho dos ajustes`);
    if (nome !== 'nada achado') ok(!(await t.main.textContent()).includes('Nada achado nos últimos'), `"${nome}" nunca é "nada achado"`);
    await conferir(t.page, `o Diário "${nome}"`, t.page.locator('#diario-titulo'), 'main');
    if (nome === 'nada achado') {
      await botao(t.main, 'Ver a caixa da Justiça').click();
      await mostra(painel(t.page, 'Caixa da Justiça'), ['Por que o Regem não abre'], '"nada achado" leva à caixa da Justiça');
    }
    await fim(t, `o Diário "${nome}"`);
  }

  // ── a empresa que está começando ──
  {
    const S = servidorDoComeco();
    let t = await abrir(375, { S });
    await mostra(t.main, ['Nenhuma certidão guardada ainda', 'Comece pelas três que valem para a empresa toda', 'Ninguém marcado.'], 'quem começa vê por onde começar');
    await conferir(t.page, 'a primeira vez', botao(t.main, 'Enviar a primeira certidão'), 'main');
    await botao(t.main, 'Como tirar a federal').click();
    let d = painel(t.page, 'Como tirar a certidão federal');
    await mostra(d, [R['começo · certidão'].comoTirar.passos[0].texto], '"Como tirar a federal" abre o caminho dela');
    ok((await d.getByRole('link', { name: 'Abrir o site' }).getAttribute('href')) === R['começo · certidão'].comoTirar.endereco, 'com o site oficial');
    await fim(t, 'a primeira vez');

    // sem o contador e sem o advogado, a tela diz onde pôr
    const semOContador = { ...R['caixa · simples'], contador: R['começo · ajustes'].contador, outroAbre: { quem: 'contador', nome: null } };
    const semOAdvogado = { ...R['caixa · justica'], quem: 'advogado', advogado: null, outroAbre: { quem: 'advogado', nome: null } };
    t = await abrir(375, { S: servidor({ caixas: R.caixas, daCaixa: { simples: semOContador, justica: semOAdvogado }, pin: R['pin · criar'] }), caminho: '/vencimentos?parte=caixas', espera: '#caixas-titulo' });
    let g = await abrirCaixa(t.page, 'simples');
    d = await janela(t.page, g, 'Perguntar ao contador', 'Falta o contato do contador');
    ok((await d.getByRole('link', { name: 'Cadastrar o contador' }).getAttribute('href')) === '/pessoas', 'sem o contador, leva a onde ele se cadastra');
    await conferir(t.page, 'falta o contador', d);
    await esc(t.page, d, g, 'falta o contador');
    await esc(t.page, g, null, 'a gaveta sem o contador');
    g = await abrirCaixa(t.page, 'justica');
    d = await janela(t.page, g, 'Perguntar ao advogado', 'Falta o contato do advogado');
    await conferir(t.page, 'falta o advogado', d);
    await botao(d, 'Abrir os ajustes').click();
    await titulo(t.main, 'Ajustes das certidões e das caixas').waitFor({ state: 'visible', timeout: 8000 });
    ok(!envios(t.S, daPergunta('simples')).length && !envios(t.S, daPergunta('justica')).length, 'e nada é pedido ao servidor sem o contato');
    // quem ainda não criou o PIN de aprovação
    await ajuste(t.page, 'escritorio').fill('Escritório Novo');
    await ajuste(t.page, 'email').fill('novo@escritorio.example');
    d = await janela(t.page, t.main, 'Salvar alterações', 'Salvar 2 alterações?');
    await mostra(d, ['Mudar o contato do advogado pede o seu PIN de aprovação, e você ainda não criou.'], 'sem o PIN de aprovação, a janela diz');
    await conferir(t.page, 'criar o PIN', botao(d, 'Criar o PIN de aprovação'));
    await fim(t, 'sem o contador e sem o advogado');

    // a frase secreta que não abriu: o campo do PIN não aparece
    t = await abrir(1280, { S: servidor(), caminho: '/vencimentos' });
    await t.page.locator('#venc-tipo').selectOption('certidao');
    await botao(t.main, 'Ajustes').click();
    await ajuste(t.page, 'whatsapp').fill('(11) 97777-0003');
    d = await janela(t.page, t.main, 'Salvar alterações', 'Salvar 1 alteração?');
    await mostra(d, ['A sua frase secreta não apareceu. Não digite o PIN.'], 'sem a frase secreta, o campo do PIN não abre');
    ok((await d.locator('#gov-ajustes-pin').count()) === 0 && (await botao(d, 'Salvar com o PIN').isDisabled()), 'e não há como salvar');
    await fim(t, 'a frase que não abriu');
  }

  // ── o envio: a mão, o que recusa, o toque duplo e a resposta que se perde ──
  {
    const S = servidor();
    const t = await abrir(1280, { S });
    const { page, main } = t;
    // o arquivo de outra certidão, na gaveta: vai para o lugar certo
    let g = await abrirCertidao(page, FGTS);
    let d = await janela(page, g, 'Enviar a certidão', 'Enviar a certidão do FGTS');
    await escolher(d, 'na-gaveta-de-outra.pdf');
    await mostra(d, ['Este arquivo é de outra certidão', 'Ele parece ser a certidão da cidade, e aqui é a certidão do FGTS.'], 'o arquivo de outra certidão é dito');
    ok(await botao(d, 'Guardar').isDisabled(), 'e não guarda no lugar errado');
    await conferir(page, 'o arquivo de outra certidão', botao(d, 'Enviar no lugar da certidão da cidade'));
    await botao(d, 'Enviar no lugar da certidão da cidade').click();
    d = envio(page);
    await mostra(d, ['Você mudou o que foi lido: o Regem confere de novo ao guardar.'], 'no lugar certo, o servidor confere de novo');
    // o toque duplo guarda uma vez; a resposta que se perde repete com a mesma chave
    S.perdidas[doEnvio('enviar')] = 1;
    await botao(d, 'Guardar').dblclick();
    await mostra(d, ['Sem conexão com o servidor. Verifique a internet.'], 'sem resposta, a janela fica aberta');
    ok(envios(S, doEnvio('enviar')).length === 1, 'o toque duplo manda uma vez só');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardada. O Regem leu a validade'), 'e mandar de novo guarda');
    const [antes, depois] = envios(S, doEnvio('enviar'));
    foi(depois, antes, 'com a mesma chave e o mesmo corpo');
    g = painel(page, CIDADE_NORTE.nome);
    await mostra(g, [R.guardar.certidao.faixa.texto], 'a gaveta passa a ser a da certidão guardada');
    await semAvisos(page);
    await esc(page, g, null, 'a guardada');

    // o arquivo que já está guardado leva à certidão dele
    d = await janela(page, main, 'Enviar a certidão', 'Enviar a certidão');
    await escolher(d, 'federal.pdf');
    await mostra(d, [R['recusa · já guardada'].message], 'o arquivo já guardado é dito');
    ok((await botao(d, 'Preencher à mão').count()) === 0, 'sem oferecer preencher à mão');
    await botao(d, 'Abrir a certidão').click();
    g = painel(page, FEDERAL.nome);
    await mostra(g, [FEDERAL.faixa.texto], 'e abre a certidão onde ele está');
    await esc(page, g, null, 'a já guardada');

    // o papel de saúde para ali; o que não é certidão deixa preencher à mão
    d = await janela(page, main, 'Enviar a certidão', 'Enviar a certidão');
    await escolher(d, 'atestado.pdf');
    await mostra(d, [R['ler · papel de saúde'].motivo], 'o papel de saúde para na porta');
    ok((await botao(d, 'É a certidão: preencher à mão').count()) === 0, 'e não dá para seguir com ele');
    await botao(d, 'Escolher outro arquivo').click();
    await escolher(d, 'sem-ia.pdf');
    await mostra(d, [R['ler · sem leitura'].motivo, 'Falta o dia em que ela foi tirada.'], 'sem a leitura, preenche à mão');
    ok(await botao(d, 'Guardar').isDisabled(), 'e só guarda com a certidão e o dia');
    await d.getByLabel('Qual certidão', { exact: true }).selectOption(CIDADE_NORTE.id);
    d = envio(page);
    await d.getByLabel('Tirada em', { exact: true }).fill('2026-12-22');
    await d.getByLabel('O que ela diz', { exact: true }).selectOption('positiva');
    await mostra(d, ['A positiva aponta dívida e não vale como em dia: o Regem não a guarda. Anote que não saiu.'], 'a positiva não se guarda');
    ok((await botao(d, 'Guardar').count()) === 0, 'e o botão vira "Anotar que não saiu"');
    await d.getByLabel('O que ela diz', { exact: true }).selectOption('negativa');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardada. O último dia seguro foi refeito.'), 'à mão, guarda com o que foi escrito');
    await levou(S, doEnvio('enviar'), { arquivo: 'sem-ia.pdf', emitidaEm: '2026-12-22', resultado: 'negativa' }, 'sem inventar o que não foi escrito');
    await semAvisos(page);
    g = painel(page, CIDADE_NORTE.nome);
    if (await g.count()) await esc(page, g, null, 'a guardada à mão');

    // a tela do órgão sem o motivo: ninguém adivinha
    g = await abrirCertidao(page, FGTS);
    d = await janela(page, g, 'Enviar a certidão', 'Enviar a certidão do FGTS');
    await escolher(d, 'sem-o-motivo.pdf');
    await mostra(d, ['O arquivo não diz o motivo, e o Regem não adivinha.'], 'sem o motivo na tela, o Regem não adivinha');
    d = await janela(page, d, 'Anotar que não saiu', 'A certidão não saiu');
    ok((await d.getByLabel('O dia em que você tentou', { exact: true }).inputValue()) === '2026-12-22' && (await d.getByLabel('O que o órgão ou o contador disse', { exact: true }).inputValue()) === '', 'o dia vem da tela do órgão, e o motivo fica com a pessoa');
    await esc(page, d, g, 'anotar que não saiu');
    await esc(page, g, null, 'a do FGTS');

    // o que outra pessoa já mudou: a tela lê de novo, sem gravar por cima (V141)
    g = await abrirCertidao(page, ESTADO_NORTE);
    d = await janela(page, g, 'Mudar o modo', 'O modo desta certidão');
    await d.getByLabel('Sempre em dia: o Regem avisa antes do último dia seguro', { exact: true }).check();
    const lidas = S.pedidos.filter((p) => p === `GET /governo/certidoes/${ESTADO_NORTE.id}`).length;
    S.recusas[doEnvio('modo')] = [R['recusa · a certidão mudou']];
    await botao(d, 'Salvar').click();
    ok(await avisou(page, R['recusa · a certidão mudou'].message), 'mudou no meio: a tela diz');
    ok((await sumiu(d)) && (await ate(() => S.pedidos.filter((p) => p === `GET /governo/certidoes/${ESTADO_NORTE.id}`).length > lidas)), 'fecha a janela e lê de novo');
    await fim(t, 'o envio');
  }

  // ── as situações, a busca e os filtros ──
  {
    const S = servidor();
    const t = await abrir(1280, { S });
    const { page, main } = t;
    const situacao = (nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
    await mostra(main, ['O que pede você'], 'a lista chegou');
    await situacao(/^Quando pedirem/).click();
    ok(await ate(() => igual(consultas(S, PAPEIS).at(-1), { limite: '1' })), 'a situação que é só das certidões não pede os papéis, só a contagem deles');
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === 1), 'e fica só a "quando pedirem"');
    await page.locator('#venc-tipo').selectOption('certidao');
    await page.locator('#venc-loja').selectOption('empresa');
    await mostra(main, ['Nenhuma certidão nesta situação'], 'sem nenhuma na situação, a tela diz e oferece limpar');
    await botao(main, 'Limpar os filtros').click();
    ok(await ate(() => igual(consultas(S, LISTA).at(-1), {})), 'limpar tira todos os filtros');
    // só a resposta da última pergunta (V64)
    const soltar = segurar(S, LISTA);
    await page.locator('#venc-busca').fill('fgts');
    ok(await ate(() => consultas(S, LISTA).some((q) => q.busca === 'fgts')), 'a busca vai ao servidor');
    await page.locator('#venc-busca').fill('trabalhista');
    await page.locator('#venc-tipo').selectOption('certidao');
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === 1), 'a busca nova chega');
    soltar();
    await dormir(400);
    ok((await botao(main, `Abrir: ${nomeDe(TRABALHISTA)}`).count()) === 1 && (await botao(main, `Abrir: ${nomeDe(FGTS)}`).count()) === 0, 'e a resposta atrasada da busca de antes não toma o lugar dela');

    await caixasDoGoverno(page);
    await page.locator('#caixas-quem').selectOption('contador');
    ok(await ate(() => consultas(S, CAIXAS_DA_TELA).at(-1)?.quem === 'contador'), 'quem olha vai ao servidor');
    ok(await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === 1), 'e fica só a do contador');
    await situacao(/^Chegou mensagem/).click();
    await mostra(main, ['Nenhuma caixa nesta situação'], 'sem caixa na situação, a tela diz');
    await oDiario(page);
    ok(igual(consultas(S, DIARIO).at(-1), { dias: '30', pagina: '1' }), 'o Diário começa pelos últimos 30 dias');
    await page.locator('#diario-periodo').selectOption('7');
    await mostra(main, ['A que ainda espera a sua resposta aparece aqui mesmo fora do período.'], 'no período curto, a que espera a resposta continua');
    await situacao(/^Não é/).click();
    ok(await ate(() => igual(consultas(S, DIARIO).at(-1), { dias: '7', pagina: '1', situacao: 'nao_e' })), 'a situação do Diário vai ao servidor');
    await fim(t, 'os filtros');
  }

  // ── os endereços que o Mister manda, e o leitor de documentos desligado ──
  {
    let t = await abrir(1280, { caminho: `/vencimentos?certidao=${FEDERAL.id}` });
    await mostra(painel(t.page, FEDERAL.nome), [FEDERAL.faixa.texto], 'o endereço da certidão abre a gaveta dela');
    await fim(t, 'o endereço da certidão');
    t = await abrir(1280, { caminho: '/vencimentos?parte=caixas&abrir=receita', espera: '#caixas-titulo' });
    await mostra(painel(t.page, R['caixa · receita'].nome), ['A procuração', 'Ainda não dada'], 'o endereço da caixa abre a gaveta dela');
    await fim(t, 'o endereço da caixa');
    t = await abrir(1280, { caminho: `/vencimentos?parte=diario&abrir=${NAO_ERA.id}`, espera: '#diario-titulo' });
    await mostra(painel(t.page, NAO_ERA.tipo), [NAO_ERA.faixa.texto, 'Desfazer: perguntar de novo'], 'o endereço da publicação abre a gaveta dela');
    await fim(t, 'o endereço da publicação');

    t = await abrir(1280, { S: semOLeitor(servidor({ papeis: SEM_PAPEIS })) });
    await mostra(t.main, ['O que pede você', nomeDe(FGTS), 'Nenhum papel guardado ainda'], 'sem o leitor e sem papéis, as certidões aparecem do mesmo jeito');
    await botao(t.main, 'Ajustes').click();
    await titulo(t.main, 'Ajustes das certidões e das caixas').waitFor({ state: 'visible', timeout: 8000 });
    ok((await botao(t.main, 'Ajustes da leitura dos papéis').count()) === 0, 'e os ajustes são só os daqui');
    await fim(t, 'sem o leitor');
  }
}
