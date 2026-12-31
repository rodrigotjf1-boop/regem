// Roteiro de tela — Vencimentos › CONTRATOS (fases CX3 e CX4, mig 660 — `mockups/regem-caixa-e-contratos.html`, "Contratos", CX-10 a CX-14): o aluguel, o seguro, os
// serviços, o que é emprestado, a marca e a proposta, com a data que ainda dá para decidir; os recados, a pasta do advogado e os ajustes. Do presidente e do gerente, e só com
// `CONTRATOS_DA_LOJA=1`: sem a chave, Vencimentos é o de sempre.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: o servidor simulado é o de `contratos-da-loja-simulada.mjs`, com `contratos-da-loja-respostas.json` gravado e conferido pela
// `contratos-da-loja-pg.spec.ts` (V47, ERR-1919). Cada gravação só é aceita com o corpo que a porta aceitou: o que a tela mandar diferente reprova no fim da parte.
//
//  • Em cada largura, com CADA peça ABERTA: a lista, a gaveta de cada contrato, cada janela, o guardar, os ajustes, a lista vazia, a do gerente, e tudo com valores de
//    milhões — sem barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado, nenhum valor partido; o Esc fecha só o de cima.
//  • Numa largura, o que cada botão faz: a data que só vale conferida; o que mudou enquanto a pessoa olhava (V141); a resposta que se perdeu, com o mesmo pedido (V149); o
//    boleto e o recado, com "enviar", o número e o PIN; o recado que não se sabe se foi; a pasta do advogado; o papel que não entrou; os filtros; as falhas, que nunca viram
//    "nenhum contrato" (V37); os ajustes que outra pessoa mudou; e o gerente, sem valor nenhum.
//  • Em toda parte, nenhum botão assina, renova, transfere ou paga.
import { comALojaEscolhida, tokenFalso, umaLinha } from './comum.mjs';
import { alerta, ate, avisou, botao, chega, conferencias, espacos, focoEm, igual, painel, relogioEm, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';
import { emMilhoes } from './caixa-dos-dias-simulada.mjs';
import {
  ABRIR, AJUSTES, atender, comEstes, ENCERRADOS, envios, G, GUARDAR, HOJE, ID, LISTA, MANDAR, MUDAR, NO, NORTE, OPCOES, PASTA, PIN, R, RECADO, SALVAR, segurar, servidor,
} from './contratos-da-loja-simulada.mjs';

const CAMINHO = '/vencimentos?parte=contratos';
/** O relógio do aparelho fica em outro dia de propósito: o "hoje" da tela é o da loja, que o servidor diz. */
const AGORA = Date.parse('2027-02-27T23:50:00-03:00');
const LARGURAS_DA_FOTO = [375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const W = 1280;
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Sérgio Lima' });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Paulo Reis', uni: NORTE.id });
const PDF = { name: 'contrato.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 exemplo') };

const DE_DENTRO_NA_TELA = /ocorreu um erro interno|internal_error/i;
const SEM_RESPOSTA = 'Não tive resposta do Regem. Confira a internet e toque de novo: o que já foi feito não se repete.';
/** O que nenhum botão daqui faz: a pessoa assina, renova e paga; o Regem escreve e lembra. */
const FAZ_POR_ELA = /^(assinar|renovar|contratar|transferir|pagar|aceitar|fechar o contrato|autorizar)\b/i;

// ── o que cada resposta põe na tela ──────────────────────────────────────────────────────────────
const naLista = (l) => [
  l.faixa.frase, l.faixa.detalhe, 'O que pede você', ...l.pede.flatMap((p) => [p.titulo, p.detalhe]), 'As próximas datas', ...l.proximas.flatMap((p) => [p.nome, `${p.quando}. ${p.falta}.`]),
  ...l.contratos.flatMap((c) => [c.nome, c.loja, c.comQuem ?? 'Falta dizer', c.quando, c.falta, c.porMes ?? 'Não tem', c.situacaoNome]),
].filter(Boolean);
/** Tudo o que o servidor mandou do contrato: a gaveta tem de mostrar cada pedaço. */
const naGaveta = (g) => [
  g.nome, g.loja, g.gaveta.topo.frase, g.gaveta.topo.detalhe,
  ...g.gaveta.partes.flatMap((p) => [
    p.titulo, p.texto, ...(p.linhas ?? []).flatMap((x) => [x.rotulo, x.valor, x.nota]), ...(p.itens ?? []), p.nota, ...(p.tabela?.linhas ?? []).flatMap(([dia, das, ate]) => [dia, `Das ${das} às ${ate}`]),
  ]),
  ...g.gaveta.acoes.map((a) => a.nome), ...g.historia.flatMap((h) => [h.frase, h.quando]),
  ...g.recados.flatMap((r) => [r.nome, r.envio.frase, r.envio.para, r.envio.onde, r.envio.texto, ...r.envio.respostas.map((x) => x.texto)]), ...g.pastas.flatMap((p) => [p.frase, p.para, p.quando]),
].filter(Boolean);

export default async function roteiroContratosDaLoja({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo) => {
    const r = await chega(loc, trechos);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)}; veio: ${umaLinha(r.t, 200)})`}`);
  };
  /** Uma condição, com o prazo dela: o que se vê chega um instante depois da ação. */
  const fica = async (cond, rotulo) => ok(await ate(cond), rotulo);
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  const semBotaoQueFaz = async (loc, onde) => {
    const nomes = await loc.getByRole('button').evaluateAll((L) => L.map((b) => (b.getAttribute('aria-label') || b.textContent || '').trim()));
    const demais = nomes.filter((n) => FAZ_POR_ELA.test(n));
    ok(nomes.length > 0 && !demais.length, `${onde}: nenhum botão assina, renova, transfere nem paga${demais.length ? ` (${demais.join(' | ')})` : ''}`);
  };
  const inteiros = async (page, sel, rotulo) => {
    let achados = [];
    await ate(async () => !(achados = await valoresPartidos(page, sel)).length, 3000);
    ok(!achados.length, `${rotulo}: nenhum valor partido${achados.length ? ` (${umaLinha(achados.join('; '), 300)})` : ''}`);
  };

  async function abrir(w, { S = servidor(), caminho = CAMINHO, espera = '#contratos-titulo' } = {}) {
    const gerente = S.nivel === 'gerente';
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, gerente ? NORTE.id : 'todas');
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
    }, gerente ? GERENTE : PRESIDENTE);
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
    await page.locator(espera).first().waitFor({ state: 'attached', timeout: 20000 });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: a tela não caiu, nada pedido com outro corpo, e a falha de dentro nunca com o texto dela. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas nem com outro corpo${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 500)})` : ''}`);
    ok(!DE_DENTRO_NA_TELA.test(await page.locator('body').innerText()), `${onde}: a falha de dentro não aparece com o texto dela`);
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

  // ── onde se toca ──
  /** Abre um painel pelo botão e devolve o painel já na tela. */
  async function pelo(onde, nome, titulo = nome) {
    await botao(onde, nome).click();
    const p = painel(onde.page(), titulo);
    await p.waitFor({ state: 'visible', timeout: 8000 });
    return p;
  }
  /** A gaveta de um contrato, pela linha dele na lista. */
  const gaveta = (main, nome) => pelo(main, `Abrir: ${G(nome).nome}, ${G(nome).loja}`, G(nome).nome);
  /** A peça aberta, medida, com os valores inteiros; e o Esc de volta ao que está embaixo. */
  async function medida(page, p, rotulo, deBaixo, sair = true) {
    await conferir(page, rotulo, p);
    await inteiros(page, '[role="dialog"], [role="alertdialog"]', rotulo);
    await semBotaoQueFaz(p, rotulo);
    if (sair) await esc(page, p, deBaixo, rotulo);
  }
  const campo = (d, rotulo) => d.getByLabel(rotulo, { exact: true });
  const preencher = async (d, campos) => {
    for (const [rotulo, v] of Object.entries(campos)) await campo(d, rotulo).fill(v);
  };
  const escolha = (d, rotulo) => d.getByRole('radio', { name: new RegExp(`^${rotulo.replaceAll('/', '\\/')}`) });
  const noPin = (d) => campo(d, 'Digite o seu PIN de aprovação');
  const aFrase = (d) => d.getByLabel(/^Para mandar, (digite|escreva)/);
  const linhasDe = (main) => main.getByRole('button', { name: /^Abrir: / });
  const DO_BOLETO = { 'Quanto veio no boleto': '1240000', 'Quanto ele deu em 12 meses': '6,26', 'Até que mês': '2026-12', 'De onde você tirou': 'Site da FGV' };
  const VENDAS = { mes: '2026-12-01', vendas: [{ nome: 'iFood', centavos: 6200000 }, { nome: '99', centavos: 1140000 }] };

  // ── em cada largura, cada peça aberta ────────────────────────────────────────────────────────────────────────
  /** Cada contrato, e o que se abre dele: o botão, o título da janela e o que se preenche antes de medir. */
  const DE_CADA = {
    aluguel: [
      ['Conferir o boleto', 'Conferir o boleto do aluguel', (d) => preencher(d, DO_BOLETO), ['daria R$ 11.688,60', 'Veio R$ 711,40 a mais.']],
      ['Corrigir uma data'], ['Mudar os dados'], ['Guardar o papel'], ['Montar a pasta', 'Mandar a pasta ao advogado', null, ['Para mandar, escreva: enviar 3', ...R.pasta.itens.map((i) => i.nome)]],
      ['Acabou para a loja', 'Este contrato acabou para a loja?'],
    ],
    internet: [
      ['Anotar uma queda', undefined, async (d) => {
        await preencher(d, { 'Caiu às': '23:30', 'Voltou às': '00:20' });
      }, ['Voltou no dia seguinte.']],
      ['Pedir o desconto', 'Pedir o desconto das quedas', null, [RECADO('quedas').previa.mensagens[0].onde, 'Para mandar, digite enviar 2']],
      ['Escrever a carta de saída', 'A carta de saída', null, ['Para mandar, digite enviar 3']],
      ['Tirar a queda: Terça, 12/01, das 19:10 às 20:05', 'Tirar esta queda?', null, ['12/01/2027, das 19:10 às 20:05.']],
    ],
    porta: [['Pedir o certificado', undefined, null, ['O Regem não manda este recado.', RECADO('certificado').naoManda]], ['O certificado chegou']],
    marca: [['Lembrar num dia']],
    proposta: [['Fazer a conta de um mês', 'A conta de um mês', async (d) => {
      await botao(d, 'iFood, R$ 62.000,00').first().click();
      await botao(d, '99, R$ 11.400,00').last().click();
      await preencher(d, { 'Quantos pontos a menos de comissão': '3', 'Quanto sobra de cada venda nele': '22' });
    }, ['Economiza na comissão', 'R$ 1.860,00', 'Deixa de ganhar', 'R$ 2.508,00', '-R$ 648,00']]],
    freezer: [['Devolver', `Devolver: ${G('freezer').nome}`, null, ['Peça a retirada por escrito', 'Tire foto antes de ele sair', 'Peça o papel da retirada']]],
    duvida: [['Conferir a data', undefined, (d) => escolha(d, 'É outra data').check(), ['as duas datas não bateram', 'Acaba em 30/06/2028', 'Acaba em 20/06/2028', 'A data que está no papel']]],
    seguro: [['Ver as perguntas ao corretor', 'As perguntas ao corretor', null, ['O Regem não manda este recado.', 'Pode mudar antes de copiar']]],
  };
  const MAIS_ADIANTE = ['aluguel com a pasta', 'internet com o recado em dúvida', 'marca com lembrete', 'proposta com a conta'];
  const DE_MAIS_ADIANTE = {
    'aluguel com a pasta': [['Montar a pasta', 'A pasta do advogado', null, [R['pasta · sem o envio'].naoManda.frase, 'Você pode baixar a pasta e mandar por fora.']], ['Tirar a conta de janeiro', 'Tirar a conta de janeiro?'], ['Escrever sobre o boleto', undefined, null, ['Para mandar, digite enviar 1']]],
    'internet com o recado em dúvida': [],
    'marca com lembrete': [['Mudar o lembrete']],
    'proposta com a conta': [['Responder', 'Responder à proposta', null, ['Não aceito', 'Aceito negociar', 'Preciso de mais prazo']]],
  };

  // 1024 também no modo rápido: é a primeira largura com o menu do lado, e a que deixa menos espaço para a lista.
  for (const w of new Set([...larguras, 1024])) {
    const tirar = async (page, nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      await page.setViewportSize({ width: w, height: alturaDe(w) });
    };
    const alta = (estreita, larga) => (w < 700 ? estreita : larga);
    /** Cada contrato aberto e medido, com cada janela dele. */
    const cadaUm = async (t, quais, foto1) => {
      for (const [nome, janelas] of Object.entries(quais)) {
        const g = await gaveta(t.main, nome);
        await mostra(g, naGaveta(G(nome)), `${w}: ${nome}: a gaveta inteira, com as frases do servidor`);
        await medida(t.page, g, `${w}: ${nome}`, null, false);
        if (foto1.includes(nome)) await tirar(t.page, nome.replaceAll(' ', '-'), alta(2600, 1700));
        for (const [abre, titulo = abre, prepara, trechos = []] of janelas) {
          const d = await pelo(g, abre, titulo);
          if (prepara) await prepara(d);
          await mostra(d, trechos, `${w}: ${nome}: ${titulo}`);
          await medida(t.page, d, `${w}: ${nome}: ${titulo}`, g);
        }
        await esc(t.page, g, null, `${w}: ${nome}`);
      }
    };

    await parte(`${w}: os contratos`, () => abrir(w, { S: servidor({ vendas: VENDAS }) }), async (t) => {
      const { page, main } = t;
      await mostra(main, naLista(R.lista), `${w}: a lista inteira, com as frases do servidor`);
      await conferir(page, `${w}: a lista`, main.locator('#contratos-pede'), 'main');
      await inteiros(page, 'main', `${w}: a lista`);
      await semBotaoQueFaz(main, `${w}: a lista`);
      await tirar(page, 'lista', alta(4200, 1900));
      await cadaUm(t, DE_CADA, ['aluguel', 'internet', 'seguro', 'duvida']);
      const e = await pelo(main, 'Ver os que acabaram (1)', 'Os que acabaram');
      await medida(page, e, `${w}: os que acabaram`, null, false);
      await botao(e, `Abrir: ${G('velho').nome}`).click();
      const v = painel(page, G('velho').nome);
      await mostra(v, naGaveta(G('velho')), `${w}: o que acabou, com a história`);
      await medida(page, v, `${w}: o que acabou`, null, false);
      await medida(page, await pelo(v, 'Voltou a valer', 'Este contrato voltou a valer?'), `${w}: voltou a valer`, v);
    });

    await parte(`${w}: mais adiante`, () => abrir(w, { S: comEstes(MAIS_ADIANTE, { pasta: 'pasta · sem o envio' }) }), async (t) => {
      const { page, main } = t;
      await cadaUm(t, DE_MAIS_ADIANTE, ['aluguel com a pasta', 'proposta com a conta']);
      const g = await gaveta(main, 'aluguel com a pasta');
      await botao(g, 'Parar o link').click();
      await medida(page, alerta(page, 'Parar o link desta pasta?'), `${w}: parar o link`, g);
    });

    await parte(`${w}: a queda vista`, () => abrir(w, { S: comEstes(['internet com queda vista']) }), (t) => cadaUm(t, { 'internet com queda vista': [['Anotar uma queda', undefined, null, ['É quando o servidor da loja ficou sem internet.']]] }, ['internet com queda vista']));

    await parte(`${w}: guardar e ajustar`, () => abrir(w), async ({ page, main }) => {
      let g = await pelo(main, 'Guardar um contrato');
      await escolha(g, 'Serviço').check();
      await medida(page, g, `${w}: que contrato é este`, null, false);
      await escolha(g, 'Aluguel').check();
      await botao(g, 'Continuar').click();
      g = painel(page, 'Guardar um contrato: aluguel');
      await campo(g, 'O papel (opcional)').setInputFiles(PDF);
      await botao(g, 'Guardar').click();
      await mostra(g, ['Diga de qual loja é.', 'Dê um nome, para você achar na lista.', 'contrato.pdf'], `${w}: guardar em branco diz o que falta`);
      await medida(page, g, `${w}: guardar o aluguel`);
      await botao(main, 'Ajustes').click();
      await main.getByLabel('Primeiro aviso', { exact: true }).selectOption('60');
      await mostra(main, ['1 alteração ainda não salva', 'Assinar pela internet', 'Ainda não', 'Com "enviar" e o número', 'Só o presidente'], `${w}: os ajustes, com a mudança por salvar`);
      await conferir(page, `${w}: os ajustes`, main.locator('#contratos-ajustes-titulo'), 'main');
      await tirar(page, 'ajustes', alta(1700, 1100));
      await botao(main, 'Voltar aos contratos').click();
      await medida(page, alerta(page, 'Sair sem salvar?'), `${w}: sair sem salvar`);
    });

    await parte(`${w}: o gerente`, () => abrir(w, { S: servidor({ nivel: 'gerente' }) }), async ({ page, main }) => {
      await mostra(main, naLista({ ...R['lista · gerente'], contratos: R['lista · gerente'].contratos.map((c) => ({ ...c, porMes: c.porMes ?? null })) }), `${w}: a lista do gerente`);
      await conferir(page, `${w}: a lista do gerente`, main.locator('#contratos-pede'), 'main');
      const g = await gaveta(main, 'internet, do gerente');
      await mostra(g, naGaveta(G('internet, do gerente')), `${w}: a internet, do gerente`);
      await medida(page, g, `${w}: a internet, do gerente`);
    });

    await parte(`${w}: nenhum contrato`, () => abrir(w, { S: servidor({ lista: 'lista · vazia', gavetas: {}, versoes: {} }) }), async ({ page, main }) => {
      await mostra(main, ['Nenhum contrato guardado', 'Comece pelo aluguel. É o que mais custa esquecer.'], `${w}: a lista vazia diz por onde começar`);
      await conferir(page, `${w}: a lista vazia`, botao(main, 'Guardar um contrato'), 'main');
    });

    // A empresa grande: os mesmos quadros com milhões.
    await parte(`${w}: com milhões`, () => abrir(w, { S: comEstes(['aluguel com o boleto', 'proposta com a conta'], { aoLer: emMilhoes }) }), async ({ page, main }) => {
      await mostra(main, ['R$ 11.234.567,89'], `${w}: a lista com milhões`);
      await conferir(page, `${w}: a lista com milhões`, main.locator('#contratos-pede'), 'main');
      await inteiros(page, 'main', `${w}: a lista com milhões`);
      let g = await gaveta(main, 'aluguel com o boleto');
      await medida(page, g, `${w}: o aluguel com milhões`, null, false);
      await medida(page, await pelo(g, 'Montar a pasta', 'Mandar a pasta ao advogado'), `${w}: a pasta com milhões`, g);
      await medida(page, await pelo(g, 'Escrever sobre o boleto'), `${w}: o recado com milhões`, g);
      await esc(page, g, null, `${w}: o aluguel com milhões`);
      g = await gaveta(main, 'proposta com a conta');
      await medida(page, g, `${w}: a proposta com milhões`, null, false);
      const d = await pelo(g, 'Refazer a conta', 'A conta de um mês');
      await campo(d, 'Quanto vende nele por mês').first().fill('1123456789');
      await campo(d, 'Quanto vende nele por mês').last().fill('1123456789');
      await medida(page, d, `${w}: a conta com milhões`, g);
      await esc(page, g, null, `${w}: a proposta com milhões`);
      g = await gaveta(main, 'seguro');
      await medida(page, g, `${w}: o seguro com milhões`);
    });
  }

  // ── o que cada botão faz, numa largura ───────────────────────────────────────────────────────────────────────

  // A data que a leitura trouxe só vale depois de a pessoa dizer que é ela; corrigir leva a do aditivo.
  await parte('a data conferida', () => abrir(W, { caminho: `${CAMINHO}&abrir=${ID.duvida}` }), async ({ S, page, main }) => {
    const g = painel(page, G('duvida').nome);
    await mostra(g, ['Falta conferir a data', '30/06/2028 (falta conferir)'], 'o endereço abre o contrato, com a data por conferir');
    await mostra(main, [`Conferir a data: ${G('duvida').nome}`, 'Falta um papel'], 'e a lista diz que falta, nunca "em dia"');
    const d = await pelo(g, 'Conferir a data');
    await fica(() => botao(d, 'É esta a data').isDisabled(), 'com duas leituras diferentes, nenhuma vem escolhida');
    await escolha(d, 'Acaba em 30/06/2028').check();
    await botao(d, 'É esta a data').click();
    ok(await avisou(page, 'Conferida. Os avisos contam a partir dela.'), 'conferir: o aviso');
    foi(envios(S, `${NO}conferir`), [{ versao: 0, dia: '2028-06-30' }], 'conferir: vai a data que a pessoa marcou, uma vez');
    await mostra(g, ['O prazo para garantir a renovação abre em 30/06/2027', 'Os meus avisos'], 'conferida, o contrato passa a avisar');
    ok(await focoEm(page, 'contrato-aberto'), 'o foco volta para o alto da gaveta');
    await fica(async () => !(await main.getByText(`Conferir a data: ${G('duvida').nome}`).count()), 'e sai do que pede você');

    let c = await pelo(g, 'Corrigir uma data');
    ok((await campo(c, 'A data que está no papel').inputValue()) === '2028-06-30', 'corrigir: começa pela data de agora');
    await mostra(c, ['Se um aditivo mudou o contrato, vale a data dele.'], 'corrigir: diz do aditivo');
    await campo(c, 'A data que está no papel').fill('2028-07-31');
    await botao(c, 'Corrigir').click();
    ok(await avisou(page, 'Corrigida. Os avisos foram refeitos.'), 'corrigir: o aviso');
    await sumiu(c);
    c = await pelo(g, 'Corrigir uma data');
    await campo(c, 'Qual data').selectOption('mes_reajuste');
    ok((await campo(c, 'O mês que está no papel').inputValue()) === '7', 'o mês do reajuste: começa pelo de agora');
    await campo(c, 'O mês que está no papel').selectOption('8');
    await botao(c, 'Corrigir').click();
    ok(await sumiu(c), 'o mês do reajuste: fecha');
    foi(envios(S, `${NO}data`), [{ qual: 'fim', dia: '2028-07-31', versao: 1 }, { qual: 'mes_reajuste', mes: 8, versao: 2 }], 'corrigir: cada envio com o que mudou e a versão vista');
  });

  // O contrato mudou enquanto a pessoa olhava: nada é gravado por cima, a tela lê de novo, e o toque seguinte vale.
  await parte('outra pessoa mudou', () => abrir(W), async ({ S, page, main }) => {
    const g = await gaveta(main, 'marca');
    let d = await pelo(g, 'Lembrar num dia');
    await fica(() => botao(d, 'Lembrar').isDisabled(), 'sem o dia, não há o que lembrar');
    await campo(d, 'Em que dia').fill(HOJE);
    await fica(() => botao(d, 'Lembrar').isDisabled(), 'lembrar hoje não serve: o dia é o da loja');
    await campo(d, 'Em que dia').fill('2027-03-01');
    S.versoes[ID.marca]++;
    await botao(d, 'Lembrar').click();
    ok(await avisou(page, R['recusa · o contrato mudou'].resposta.message), 'mudou no meio: a tela diz');
    ok((await sumiu(d)) && (await g.isVisible()), 'mudou no meio: a janela fecha, e a gaveta continua');
    await semAvisos(page);
    d = await pelo(g, 'Lembrar num dia');
    await campo(d, 'Em que dia').fill('2027-03-01');
    await botao(d, 'Lembrar').click();
    ok(await avisou(page, 'Combinado. Lembro em 01/03/2027.'), 'lembrar: o aviso');
    foi(envios(S, `${NO}lembrete`).map((e) => e.versao), [1, 2], 'o segundo toque leva a versão de agora');
    await mostra(g, ['Eu lembro você na segunda, 01/03.', 'Mudar o lembrete'], 'lembrar: a gaveta mostra o combinado');

    await botao(await pelo(g, 'Mudar o lembrete'), 'Voltar').click();
    d = await pelo(g, 'Mudar o lembrete');
    await campo(d, 'Em que dia').fill('');
    await botao(d, 'Tirar o lembrete').click();
    ok(await avisou(page, 'Tirado. Não lembro mais desse dia.'), 'tirar o lembrete: o aviso');
    foi(envios(S, `${NO}lembrete`).at(-1), { versao: 3, dia: null }, 'tirar o lembrete: sem o dia, e com a versão de agora');
    await mostra(g, ['Lembrar num dia'], 'tirar o lembrete: a gaveta volta a oferecer');

    // A releitura da lista que falha não tira a que está na tela.
    S.falhas[LISTA] = 1;
    S.versoes[ID.marca]++;
    d = await pelo(g, 'Lembrar num dia');
    await campo(d, 'Em que dia').fill('2027-03-01');
    await botao(d, 'Lembrar').click();
    ok(await sumiu(d), 'mudou no meio de novo: a janela fecha');
    await esc(page, g, null, 'a gaveta da marca');
    await mostra(main, ['O que está na tela é da leitura anterior.', G('aluguel').nome], 'a releitura que falhou: fica a lista de antes, e a tela diz');
    await botao(main, 'Tentar de novo').click();
    await fica(async () => !(await main.getByText('O que está na tela é da leitura anterior.').count()), 'tentar de novo: a lista de agora');
  });

  // As quedas da internet: a resposta que se perde não anota duas, e a que sai deixa o pedido.
  await parte('as quedas', () => abrir(W, { S: servidor({ perdidas: { [`${NO}quedas`]: 1 } }) }), async ({ S, page, main }) => {
    const g = await gaveta(main, 'internet');
    const d = await pelo(g, 'Anotar uma queda');
    ok((await campo(d, 'Em que dia caiu').inputValue()) === HOJE, 'a queda: começa no hoje da loja, não no do aparelho');
    await botao(d, 'Anotar').click();
    await fica(async () => (await d.locator('[aria-invalid="true"]').count()) >= 2 && !envios(S, `${NO}quedas`).length, 'a queda sem hora: diz o que falta e não manda');
    await preencher(d, { 'Em que dia caiu': '2027-01-25', 'Caiu às': '18:00', 'Voltou às': '18:40' });
    await botao(d, 'Anotar').click();
    await mostra(d, [SEM_RESPOSTA], 'a queda sem resposta: diz que dá para tocar de novo');
    await botao(d, 'Anotar').click();
    ok(await avisou(page, 'Anotada. Ela entra no pedido de desconto.'), 'a queda: o aviso');
    const [um, dois] = envios(S, `${NO}quedas`);
    ok(!!um && igual(um, dois), 'a queda: o segundo toque é o mesmo pedido, com o mesmo id');
    await mostra(g, ['Segunda, 25/01', '3 h 5 min sem internet.'], 'a queda: entra na conta do mês, uma vez');
    const s = await pelo(g, 'Tirar a queda: Segunda, 25/01, das 18:00 às 18:40', 'Tirar esta queda?');
    await botao(s, 'Tirar').click();
    ok(await avisou(page, 'Tirada. Ela não entra mais no pedido de desconto.'), 'tirar a queda: o aviso');
    await mostra(g, ['2 h 25 min sem internet.'], 'tirar a queda: a conta volta');
  });

  // A queda que o servidor da loja mediu: a janela já vem com ela, e anotar é um toque.
  await parte('a queda que o Regem viu', () => abrir(W, { S: comEstes(['internet com queda vista']) }), async ({ S, page, main }) => {
    const g = await gaveta(main, 'internet');
    await mostra(g, ['O Regem viu a loja sem internet mais 1 vez.'], 'a gaveta diz que o Regem viu mais uma');
    const d = await pelo(g, 'Anotar uma queda');
    const lista = campo(d, 'Quando a internet caiu');
    ok((await lista.locator('option').allInnerTexts()).join(' | ') === '18/01/2027, das 19:10 às 20:02 | Foi em outra hora', 'a janela traz a que ele viu, com a hora');
    await lista.selectOption({ label: 'Foi em outra hora' });
    await fica(async () => (await campo(d, 'Caiu às').count()) === 1, 'em outra hora: os campos aparecem');
    await lista.selectOption({ index: 0 });
    await fica(async () => !(await campo(d, 'Caiu às').count()), 'a que ele viu: não há o que digitar');
    await botao(d, 'Anotar').click();
    ok(await avisou(page, 'Anotada. Ela entra no pedido de desconto.'), 'a queda vista: o aviso');
    const [mandada] = envios(S, `${NO}quedas`);
    ok(mandada?.id === G('internet com queda vista').vistas[0].id, 'a queda vista vai com o id dela: anotada duas vezes, é uma');
    await mostra(g, ['Segunda, 18/01', '3 h 17 min sem internet.'], 'a queda vista entra na conta do mês');
    ok(await sumiu(g.getByText('O Regem viu a loja sem internet', { exact: false })), 'e a gaveta não a oferece mais');
  });

  // O boleto contra o índice do contrato, e o recado que se abre com a diferença: sai com "enviar 1" e o PIN, uma vez.
  await parte('o boleto e o recado', () => abrir(W), async ({ S, page, main }) => {
    const g = await gaveta(main, 'aluguel');
    const d = await pelo(g, 'Conferir o boleto', 'Conferir o boleto do aluguel');
    ok((await campo(d, 'De que mês é o boleto').inputValue()) === '2027-01' && (await campo(d, 'O índice que está no contrato').inputValue()) === 'IGP-M', 'o boleto: o mês e o índice do contrato já vêm');
    await botao(d, 'Guardar a conta').click();
    await mostra(d, ['Diga quanto veio no boleto.', 'Escreva a porcentagem de 12 meses, como 6,26.', 'Diga de onde você tirou a porcentagem.', 'O Regem não busca o índice'], 'o boleto sem o índice: diz que falta, e não usa outro');
    ok(!S.envios.length, 'o boleto sem o índice: nada é gravado');
    await preencher(d, DO_BOLETO);
    await mostra(d, ['Com IGP-M de 6,26% até dezembro de 2026, daria R$ 11.688,60', 'Veio R$ 711,40 a mais.', 'Guardar a conta não paga nem segura o boleto'], 'o boleto: a conta com o índice, o mês e o valor');
    await botao(d, 'Guardar a conta').click();
    ok(await avisou(page, 'Guardada. Veio R$ 711,40 a mais. Leia o recado e, se quiser, mande.'), 'o boleto: o aviso');
    const r = painel(page, 'Escrever sobre o boleto');
    await mostra(r, ['Imobiliária Vila Nova', RECADO('boleto').previa.mensagens[0].onde, 'Para mandar, digite enviar 1'], 'o recado se abre com a diferença, para o contato do cadastro');
    ok((await campo(r, 'Pode mudar antes de mandar').inputValue()) === RECADO('boleto').texto, 'o recado: o texto do servidor');
    ok(!envios(S, MANDAR).length, 'o recado: nada saiu ainda');

    await fica(() => botao(r, 'Mandar').isDisabled(), 'sem a frase e sem o PIN, não manda');
    await aFrase(r).fill('enviar 2');
    await noPin(r).fill('111222');
    await fica(() => botao(r, 'Mandar').isDisabled(), 'com outro número, não manda');
    await aFrase(r).fill('enviar 1');
    await botao(r, 'Mandar').click();
    await mostra(r, [R['recusa · PIN errado'].resposta.message], 'o PIN errado: diz, e nada sai');
    ok((await noPin(r).inputValue()) === '', 'o PIN errado: o campo se apaga');
    await noPin(r).fill(PIN);
    await botao(r, 'Mandar').click();
    ok(await avisou(page, `Mandado. ${R['recado · mandar'].resposta.depois}`), 'o recado: mandado, com o que acontece depois');
    ok(await sumiu(r), 'o recado: a janela fecha');
    await mostra(g, ['A pergunta sobre o boleto: esperando a resposta', 'Sem resposta, eu lembro em 03/02/2027.'], 'o recado: a gaveta mostra o que saiu');
    ok(envios(S, MANDAR).length === 2 && new Set(envios(S, MANDAR).map((e) => e.tentativa)).size === 2, 'o recado: um envio por toque');

    await botao(g, 'Responderam').click();
    await campo(g, 'O que responderam (opcional)').fill('Vamos corrigir.');
    await botao(g, 'Guardar a resposta').click();
    await mostra(g, ['A pergunta sobre o boleto: respondeu', 'Vamos corrigir.'], 'a resposta guardada, só para ler');
    await fica(async () => !(await botao(g, 'Responderam').count()), 'e o botão de marcar sai');
  });

  // A conta que mudou no meio; e a conta tirada.
  await parte('a conta que mudou', () => abrir(W, { S: comEstes(['aluguel com o boleto'], { recusas: { [`${NO}reajuste`]: ['a conta mudou'] } }) }), async ({ S, page, main }) => {
    const g = await gaveta(main, 'aluguel com o boleto');
    const d = await pelo(g, 'Conferir outro boleto', 'Conferir o boleto do aluguel');
    await preencher(d, { ...DO_BOLETO, 'De que mês é o boleto': '2027-01', 'Quanto era antes do reajuste': '1100000' });
    await botao(d, 'Guardar a conta').click();
    await mostra(d, [R['recusa · a conta mudou'].resposta.message], 'a conta mudou: a janela diz, e o que a pessoa escreveu continua nela');
    ok((await campo(d, 'De onde você tirou').inputValue()) === DO_BOLETO['De onde você tirou'], 'a conta mudou: nada se perde');
    await esc(page, d, g, 'a conta que mudou');
    const t = await pelo(g, 'Tirar a conta de janeiro', 'Tirar a conta de janeiro?');
    await botao(t, 'Tirar a conta').click();
    ok(await avisou(page, 'Tirada. Você pode conferir o boleto de novo.'), 'tirar a conta: o aviso');
    await mostra(g, ['Conferir o boleto'], 'tirar a conta: o boleto pode ser conferido de novo');
    await fica(async () => !(await g.getByText('O boleto de janeiro', { exact: true }).count()), 'tirar a conta: ela sai da gaveta');
    ok(envios(S, `${NO}reajuste/:id/desfazer`).length === 1, 'tirar a conta: uma vez');
  });

  // O recado que não se sabe se foi: o Regem pergunta de novo com o MESMO pedido, nunca manda outro; quem confere é a pessoa.
  await parte('não sei se foi', () => abrir(W, { S: servidor({ naoSeSabe: true, perdidas: { [MANDAR]: 1 } }) }), async ({ S, page, main }) => {
    const g = await gaveta(main, 'internet');
    const r = await pelo(g, 'Pedir o desconto', 'Pedir o desconto das quedas');
    await aFrase(r).fill('enviar 2');
    await noPin(r).fill(PIN);
    await botao(r, 'Mandar').click();
    await mostra(r, ['Provedor Exemplo, por e-mail: não sei se foi', 'Confira com o fornecedor antes de mandar de novo.'], 'sem saber se foi: a tela diz, e não chama de mandado');
    const mandados = envios(S, MANDAR);
    ok(mandados.length === 2 && igual(mandados[0], mandados[1]), 'a resposta que se perdeu: o Regem repete o mesmo pedido');
    // O de cima é o "×" da janela; o do pé é este.
    await botao(r, 'Fechar').last().click();
    await mostra(g, ['O pedido de desconto das quedas: não sei se foi'], 'a gaveta também diz que não sabe');
    await botao(g, 'Recebeu').click();
    await mostra(g, ['O pedido de desconto das quedas: esperando a resposta'], 'a pessoa confere, e o recado passa a esperar a resposta');
    ok(envios(S, MANDAR).length === 2, 'e nada saiu de novo');
  });

  // Sem contato no cadastro, o Regem não manda: o texto se copia, e a tela diz onde cadastrar.
  await parte('só copiar', () => abrir(W), async ({ S, page, main }) => {
    const g = await gaveta(main, 'freezer');
    const passos = await pelo(g, 'Devolver', `Devolver: ${G('freezer').nome}`);
    await botao(passos, 'Escrever o pedido').click();
    const r = painel(page, 'Pedir a retirada');
    await mostra(r, ['O Regem não manda este recado.', 'Cadastros › Fornecedores'], 'sem contato: diz que não manda e onde cadastrar');
    ok(!(await botao(r, 'Mandar').count()) && !(await noPin(r).count()), 'sem contato: nem "Mandar" nem PIN');
    const t = campo(r, 'Pode mudar antes de copiar');
    await t.fill(`${await t.inputValue()} Obrigado.`);
    await botao(r, 'Copiar o texto').click();
    ok((await avisou(page, 'Copiado. É só colar e mandar.')) && (await page.evaluate(() => window.copiado)) === `${RECADO('devolver').texto} Obrigado.`, 'copia o que a pessoa deixou escrito');
    await esc(page, r, g, 'o recado de copiar');

    // Mudar os dados leva só o que mudou.
    const d = await pelo(g, 'Mudar os dados');
    await fica(() => botao(d, 'Guardar').isDisabled(), 'sem mudar nada, não há o que guardar');
    await campo(d, 'Onde está na loja').fill('');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. Os avisos foram refeitos.'), 'mudar os dados: o aviso');
    foi(envios(S, MUDAR), [{ versao: 1, onde: null }], 'mudar os dados: vai só o que mudou, e o apagado vai vazio');
    await sumiu(d);

    // Acabou para a loja, e voltou a valer.
    await botao(await pelo(g, 'Acabou para a loja', 'Este contrato acabou para a loja?'), 'Acabou').click();
    ok(await avisou(page, 'Guardado. Ele não avisa mais, nem entra no caixa.'), 'acabou: o aviso');
    await mostra(g, ['Este contrato não avisa mais, nem entra no caixa.'], 'acabou: a gaveta diz');
    await esc(page, g, null, 'a gaveta do que acabou');
    await fica(async () => !(await botao(main, `Abrir: ${G('freezer').nome}, ${G('freezer').loja}`).count()), 'acabou: sai da lista');
    const e = await pelo(main, 'Ver os que acabaram (2)', 'Os que acabaram');
    await botao(e, `Abrir: ${G('freezer').nome}`).click();
    const v = painel(page, G('freezer').nome);
    await botao(await pelo(v, 'Voltou a valer', 'Este contrato voltou a valer?'), 'Voltou a valer').click();
    ok(await avisou(page, 'De volta. Os avisos dele contam de novo.'), 'voltou: o aviso');
    await fica(async () => (await botao(main, `Abrir: ${G('freezer').nome}, ${G('freezer').loja}`).count()) === 1, 'voltou: está na lista de novo');
  });

  // A pasta do advogado: o que falta não se marca, muda a quantidade com o que se desmarca, e só vai com "enviar", o número e o PIN.
  await parte('a pasta do advogado', () => abrir(W, { S: comEstes(['aluguel com o boleto']) }), async ({ S, page, main }) => {
    const g = await gaveta(main, 'aluguel com o boleto');
    const d = await pelo(g, 'Montar a pasta', 'Mandar a pasta ao advogado');
    await mostra(d, [R.pasta.para.nome, 'Não vai: nenhum pagamento deste contrato', 'O que vai escrito', 'Mandar a pasta não para prazo nenhum.'], 'a pasta: para quem vai, o que falta e o que vai escrito');
    ok((await d.getByRole('checkbox').count()) === R.pasta.itens.filter((i) => !i.porque).length, 'a pasta: o papel que falta não se marca');
    const doBoleto = d.getByRole('checkbox', { name: /^O boleto de janeiro/ });
    await doBoleto.uncheck();
    await mostra(d, ['Para mandar, escreva: enviar 2'], 'a pasta: a quantidade é a dos marcados');
    const [baixou] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), botao(d, 'Baixar a pasta').click()]);
    ok(baixou.suggestedFilename() === 'Pasta.zip', 'a pasta: baixa o arquivo do servidor');
    foi(envios(S, `${NO}pasta/arquivo`), [{ itens: ['papel', 'matricula'] }], 'a pasta: baixa só os marcados');
    await doBoleto.check();
    await aFrase(d).fill('enviar 2');
    await noPin(d).fill(PIN);
    await fica(() => botao(d, 'Mandar').isDisabled(), 'a pasta: com outro número, não manda');
    await aFrase(d).fill('enviar 3');
    await noPin(d).fill('111222');
    await botao(d, 'Mandar').click();
    await mostra(d, [R['recusa · PIN errado'].resposta.message], 'a pasta: o PIN errado, e nada vai');
    await noPin(d).fill(PIN);
    await botao(d, 'Mandar').click();
    ok(await avisou(page, R['pasta · mandar'].resposta.feito), 'a pasta: mandada, com o nome de quem recebe');
    await mostra(g, [G('aluguel com a pasta').pastas[0].frase], 'a pasta: a gaveta diz se ele abriu');
    await botao(g, 'Lembrar o advogado').click();
    ok(await avisou(page, R['pasta · lembrar'].feito), 'lembrar o advogado: o aviso');
    await semAvisos(page);
    await botao(g, 'Parar o link').click();
    await botao(alerta(page, 'Parar o link desta pasta?'), 'Parar o link').click();
    ok(await avisou(page, R['pasta · parar'].feito), 'parar o link: o aviso diz o que já foi baixado');
    await mostra(g, [G('aluguel com a pasta parada').pastas[0].frase], 'parar o link: a gaveta diz');
    await fica(async () => !(await botao(g, 'Lembrar o advogado').count()), 'parado o link, não há o que lembrar');
  });
  await parte('a pasta sem o envio', () => abrir(W, { S: servidor({ pasta: 'pasta · sem o envio', falhas: { [PASTA]: 1 } }) }), async ({ page, main }) => {
    const g = await gaveta(main, 'aluguel');
    const erro = await pelo(g, 'Montar a pasta', 'Mandar a pasta ao advogado');
    await mostra(erro, ['Nada foi mandado.'], 'a pasta que não montou: diz, com "Tentar de novo"');
    await botao(erro, 'Tentar de novo').click();
    const d = painel(page, 'A pasta do advogado');
    await mostra(d, [R['pasta · sem o envio'].naoManda.frase, 'Você pode baixar a pasta e mandar por fora.'], 'sem o envio: diz por quê, e deixa baixar');
    ok(!(await botao(d, 'Mandar').count()) && !(await noPin(d).count()) && (await botao(d, 'Baixar a pasta').isEnabled()), 'sem o envio: só baixar');
  });

  // A proposta: a conta com o que cada aplicativo vendeu, e a resposta que a pessoa copia.
  await parte('a proposta', () => abrir(W, { S: servidor({ vendas: VENDAS }) }), async ({ S, page, main }) => {
    const g = await gaveta(main, 'proposta');
    const d = await pelo(g, 'Fazer a conta de um mês', 'A conta de um mês');
    await DE_CADA.proposta[0][2](d);
    await mostra(d, ['Economiza na comissão', 'R$ 1.860,00', 'R$ 2.508,00', '-R$ 648,00', 'Quem decide é você.'], 'a conta: o que ganha contra o que perde');
    await botao(d, 'Guardar a conta').click();
    ok(await avisou(page, 'Conta guardada. Ela entra na pasta do advogado.'), 'a conta: o aviso');
    await mostra(g, ['Pela conta de hoje, você perde mais do que ganha.', 'Refazer a conta'], 'a conta: a gaveta diz o que ela mostra');
    const r = await pelo(g, 'Responder', 'Responder à proposta');
    await escolha(r, 'Não aceito').check();
    await botao(r, 'Escrever').click();
    await fica(async () => (await campo(r, 'Pode mudar antes de copiar').inputValue().catch(() => '')) === R['resposta · não aceito'].texto, 'a resposta: o texto do servidor, para mudar');
    await botao(r, 'Copiar o texto').click();
    ok((await avisou(page, 'Copiada. É só colar no portal.')) && (await page.evaluate(() => window.copiado)) === R['resposta · não aceito'].texto, 'a resposta: copiada');
    ok(S.envios.every((e) => e.rota === `${NO}exclusividade`), 'a resposta: o Regem não aceita nem recusa nada');
  });

  // O certificado da segurança que chegou.
  await parte('o certificado', () => abrir(W), async ({ S, page, main }) => {
    const d = await pelo(await gaveta(main, 'porta'), 'O certificado chegou');
    await campo(d, 'Vale até').fill('2027-01-28');
    await fica(() => botao(d, 'Guardar').isDisabled(), 'o certificado vencido não serve');
    await campo(d, 'Vale até').fill('2027-08-31');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. Peço o próximo antes de 31/08/2027.'), 'o certificado: o aviso');
    foi(envios(S, `${NO}certificado`), [{ versao: 1, ate: '2027-08-31' }], 'o certificado: vai a validade');
  });

  // Guardar o aluguel, com o papel que não entrou: o contrato fica, a tela diz, e o papel se junta depois.
  await parte('guardar um contrato', () => abrir(W, { S: servidor({ lista: 'lista · vazia', falhas: { [OPCOES]: 1, [`${NO}papel`]: 1 }, perdidas: { [GUARDAR]: 1 } }) }), async ({ S, page, main }) => {
    const antes = await pelo(main, 'Guardar um contrato');
    await fica(() => botao(antes, 'Continuar').isDisabled(), 'sem dizer que contrato é, não segue');
    await escolha(antes, 'Aluguel').check();
    await botao(antes, 'Continuar').click();
    const g = painel(page, 'Guardar um contrato: aluguel');
    await mostra(g, ['Não consegui ler as lojas e os fornecedores agora.'], 'as lojas não vieram: a tela diz');
    await botao(g, 'Tentar de novo').click();
    const c = R['guardar · o aluguel'].corpo;
    await campo(g, 'De qual loja').selectOption(c.lojaId);
    await preencher(g, { 'O nome na lista': c.nome, 'Com quem é': c.comQuem, 'Aluguel por mês': String(c.valorCentavos), 'Vence todo dia': String(c.diaDoMes), 'Começou em': c.comecaEm, 'Acaba em': c.acabaEm, 'O índice do reajuste': c.indice });
    await campo(g, 'A empresa em Cadastros › Fornecedores').selectOption(c.fornecedorId);
    await campo(g, 'O mês do reajuste').selectOption(String(c.mesDoReajuste));
    await g.getByRole('checkbox', { name: 'Fiador', exact: true }).check();
    await campo(g, 'O papel (opcional)').setInputFiles(PDF);
    await mostra(g, ['contrato.pdf'], 'o papel escolhido, pelo nome');
    await botao(g, 'Guardar').click();
    await mostra(g, [SEM_RESPOSTA], 'guardar sem resposta: diz que dá para tocar de novo');
    await botao(g, 'Guardar').click();
    ok(await avisou(page, 'O contrato está guardado, mas o papel não entrou:'), 'o papel que não entrou: a tela diz que o contrato ficou');
    const [um, dois] = envios(S, GUARDAR);
    ok(!!um && igual(um, dois), 'guardar: o segundo toque é o mesmo contrato, com o mesmo id');
    await semAvisos(page);
    const aberto = painel(page, c.nome);
    await mostra(aberto, ['Este contrato está sem o papel guardado.'], 'guardado, o contrato se abre, e diz que está sem o papel');
    await mostra(main, [R.lista.faixa.frase], 'e a lista é a de agora');
    const p = await pelo(aberto, 'Guardar o papel');
    await campo(p, 'O papel (opcional)').setInputFiles(PDF);
    await botao(p, 'Guardar').click();
    ok(await avisou(page, 'Papel guardado. Ele aparece também em Papéis e prazos.'), 'o papel: o aviso');
    await fica(async () => (await botao(aberto, 'Ver o papel').count()) === 1, 'o papel: dá para ver da gaveta');
  });

  // As situações, a busca e o tipo escolhem entre os contratos que já vieram.
  await parte('os filtros', () => abrir(W), async ({ S, page, main }) => {
    const total = R.lista.contratos.length;
    await fica(async () => (await linhasDe(main).count()) === total, `a lista: ${total} contratos`);
    const situacoes = main.locator('[role="group"][aria-label="Situação"]');
    for (const s of R.lista.situacoes.filter((x) => x.quantos)) {
      const b = situacoes.getByRole('button', { name: new RegExp(`^${s.nome} ${s.quantos}$`) });
      await b.click();
      await fica(async () => (await linhasDe(main).count()) === s.quantos, `a situação "${s.nome}" deixa ${s.quantos}`);
      await b.click();
    }
    await main.locator('#contratos-busca').fill('imobiliaria');
    await fica(async () => (await linhasDe(main).count()) === 1, 'a busca acha por quem é o contrato, sem acento');
    await main.locator('#contratos-busca').fill('');
    const seguros = R.lista.contratos.filter((c) => c.tipo === 'aluguel').length;
    await main.locator('#contratos-tipo').selectOption('aluguel');
    await fica(async () => (await linhasDe(main).count()) === seguros, `o tipo "Aluguel" deixa ${seguros}`);
    await main.locator('#contratos-busca').fill('nada com este nome');
    await mostra(main, ['Nenhum contrato com esse filtro', 'Limpar os filtros'], 'sem resultado, a tela diz');
    await botao(main, 'Limpar os filtros').click();
    await fica(async () => (await linhasDe(main).count()) === total, 'limpar os filtros: todos de volta');
    ok(!S.envios.length && page.url().includes('contratos'), 'os filtros: nada é gravado');
  });

  // As falhas: nunca viram "nenhum contrato", e os papéis não dependem delas.
  await parte('as falhas', () => abrir(W, { S: servidor({ falhas: { [LISTA]: 1 } }), espera: '#venc-titulo' }), async ({ S, page, main }) => {
    await mostra(main, ['Não consegui ver agora os contratos. As datas estão guardadas, e os papéis abaixo não dependem disso.'], 'a parte que não respondeu: a tela diz');
    await botao(main, 'Tentar de novo').first().click();
    await mostra(main, [R.lista.faixa.frase], 'tentar de novo: os contratos aparecem');
    const partes = main.locator('[aria-label="Partes de Vencimentos"]');
    await botao(partes, 'Papéis e prazos').click();
    S.falhas[LISTA] = 1;
    await botao(partes, 'Contratos').click();
    await mostra(main, ['Não consegui abrir os contratos agora. As datas estão guardadas, e os avisos continuam.'], 'a lista que falhou: a tela diz');
    ok(!(await main.getByText('Nenhum contrato guardado').count()), 'a lista que falhou não vira "nenhum contrato"');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, [R.lista.faixa.frase], 'tentar de novo: a lista');
    S.falhas[ABRIR] = 1;
    await botao(main, `Abrir: ${G('aluguel').nome}, ${G('aluguel').loja}`).click();
    const g = page.getByRole('dialog');
    await mostra(g, ['Tentar de novo'], 'o contrato que não abriu: diz, com "Tentar de novo"');
    await botao(g, 'Tentar de novo').click();
    await mostra(painel(page, G('aluguel').nome), [G('aluguel').gaveta.topo.frase], 'e abre depois');
    await page.keyboard.press('Escape');
    S.falhas[ENCERRADOS] = 1;
    const e = await pelo(main, 'Ver os que acabaram (1)', 'Os que acabaram');
    await mostra(e, ['Não consegui abrir os que acabaram agora.'], 'os que acabaram, sem resposta: a tela diz');
    await botao(e, 'Tentar de novo').click();
    await mostra(e, [G('velho').nome], 'e aparecem depois');
  });
  await parte('o contrato que não existe', () => abrir(W, { caminho: `${CAMINHO}&abrir=00000000-0000-4000-b000-00000000ffff` }), async ({ page }) => {
    await mostra(painel(page, 'O contrato'), [R['recusa · não encontrado'].message], 'o endereço de um contrato que saiu: diz, sem inventar outro');
  });

  // Desligada, ou para quem não vê: Vencimentos é o de sempre, e ninguém pede mais nada dos contratos.
  await parte('desligada', () => abrir(W, { S: servidor({ ligada: false }), espera: '#venc-titulo' }), async ({ S, main }) => {
    await main.locator('#venc-titulo').waitFor({ state: 'visible', timeout: 8000 });
    await fica(() => S.pedidos.some((p) => p === LISTA), 'desligada: a tela pergunta uma vez');
    await fica(async () => !(await main.getByRole('button', { name: 'Contratos', exact: true }).count()) && !(await main.locator('#contratos-titulo').count()), 'desligada: a parte nem aparece');
    ok(S.pedidos.filter((p) => p.includes('/contratos-da-loja')).length === 1, 'desligada: nada mais é pedido');
  });

  // Os ajustes: o que outra pessoa salvou no meio entra, e o que esta mexeu continua na tela.
  await parte('os ajustes', () => abrir(W, { S: servidor({ falhas: { [AJUSTES]: 1 } }) }), async ({ S, page, main }) => {
    await botao(main, 'Ajustes').click();
    await mostra(main, ['Tentar de novo'], 'os ajustes que não vieram: a tela diz');
    await botao(main, 'Tentar de novo').click();
    const [aviso, reajuste] = [main.getByLabel('Primeiro aviso', { exact: true }), main.locator('#contratos-ajustes-conferirReajuste')];
    await aviso.selectOption('60');
    S.ajustes = { ...R.ajustes, versao: 1, conferirReajuste: false };
    await botao(main, 'Salvar alterações').click();
    await mostra(main, [R['recusa · os ajustes mudaram'].resposta.message, '1 alteração ainda não salva'], 'outra pessoa salvou no meio: a tela diz');
    await fica(async () => (await reajuste.getAttribute('aria-checked')) === 'false' && (await aviso.inputValue()) === '60', 'o de agora entra, e o que esta pessoa mexeu continua');
    await botao(main, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes: o aviso');
    foi(envios(S, SALVAR), [{ versao: 0, primeiroAviso: 60 }, { versao: 1, primeiroAviso: 60 }], 'os ajustes: vai só o que mudou');
    await botao(main, 'Voltar aos contratos').click();
    await mostra(main, [R.lista.faixa.frase], 'voltar: a lista');
  });

  // O gerente: só a internet, os serviços e o que é emprestado da loja dele, sem valor nenhum.
  await parte('o gerente', () => abrir(W, { S: servidor({ nivel: 'gerente' }) }), async ({ S, page, main }) => {
    await mostra(main, [R['lista · gerente'].faixa.frase, G('internet').nome], 'o gerente: a lista dele');
    ok(!(await botao(main, 'Guardar um contrato').count()) && !(await botao(main, 'Ajustes').count()), 'o gerente: não guarda contrato nem ajusta');
    const g = await gaveta(main, 'internet, do gerente');
    await botao(g, 'Pedir o desconto').waitFor({ state: 'visible' });
    const tudo = espacos(await page.locator('body').innerText());
    const DO_PRESIDENTE = ['R$', 'Aluguel', 'Seguro', 'Exclusividade', 'Marca Burger', 'Loja Centro', 'fiador'];
    const achou = DO_PRESIDENTE.filter((x) => tudo.toLowerCase().includes(x.toLowerCase()));
    ok(!achou.length, `o gerente: nem valor, nem aluguel, seguro, marca ou proposta na tela${achou.length ? ` (${achou.join(', ')})` : ''}`);
    ok(!(await botao(g, 'Mudar os dados').count()) && !(await botao(g, 'Acabou para a loja').count()) && !(await botao(g, 'Escrever a carta de saída').count()), 'o gerente: não muda, não encerra nem cancela');
    const d = await pelo(g, 'Anotar uma queda');
    await preencher(d, { 'Em que dia caiu': '2027-01-25', 'Caiu às': '18:00', 'Voltou às': '18:40' });
    const soltar = segurar(S, `${NO}quedas`);
    await botao(d, 'Anotar').dblclick();
    await page.waitForTimeout(300);
    ok(envios(S, `${NO}quedas`).length === 1, 'o toque duplo anota uma queda só');
    soltar();
    ok(await avisou(page, 'Anotada. Ela entra no pedido de desconto.'), 'o gerente anota a queda da loja dele');
    ok(!S.pedidos.some((p) => /contratos-da-loja\/(opcoes|ajustes|encerrados)|\/pasta/.test(p)), 'o gerente: a tela nem pede o que é do presidente');
  });
}
