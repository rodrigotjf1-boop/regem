// Roteiro de tela: A PASTA de um papel do fiscal (fase QF3, mig 644 — `mockups/regem-quando-o-fiscal-chega.html`, "A pasta", QF-7 a QF-11 e QF-14), em Vencimentos ›
// Fiscalização. O servidor é o de `fiscalizacao-pasta-simulada.mjs`, com as respostas gravadas da API.
//
//  • Em cada largura, com CADA gaveta e CADA janela ABERTA: a pasta da Vigilância e a do Procon, a do trabalho (que vai à contabilidade), a resposta que a loja assina, a que
//    já saiu, a que mudou depois e a encerrada. Tudo medido como nos outros roteiros.
//  • Numa largura: o que falta está sempre à vista, fora do quadro "O que vai"; tirar um papel o põe em "Você tirou"; pedir para tirar uma compra da conta não a tira; o
//    corpo de cada envio, campo a campo; mandar só com "enviar", o número e o PIN, e o toque repetido leva a MESMA chave (V149); o que mudou no meio (V141); o dado de cliente
//    só com o motivo e o PIN; o que é novo depois do envio; por que não dá para mandar; e a gerência, que não pede nem vê nada da pasta (QF-11).
import { ate, avisou, botao, espacos, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import { ajudantes, CAMINHO, daGerencia, FALTA, naLista, W } from './fiscalizacao-comum.mjs';
import { envios, G, ID, R, semChave, UUID } from './fiscalizacao-simulada.mjs';
import { BAIXAR, CLIENTE, COMPRA, daGaveta, daPasta, LIBEROU, MUDAR, NO_ENVIO, NO_PAPEL, P, pasta, PIN, PREPARO, SAIDA, servidorDaPasta, TEXTO, VER } from './fiscalizacao-pasta-simulada.mjs';

const TITULO = 'fiscal-pasta-titulo';
const SEM_RESPOSTA_DO_PIN = 'Não tive resposta do Regem. Confira a internet e digite o PIN de novo: o que já foi feito não se repete.';
const SO_O_PROTOCOLO = 'Mandar a pasta não para o prazo. Só o número do protocolo para a conta.';
const DE_CLIENTE = 'O papel pede dado de cliente';
const nomeDe = (passo, chave) => pasta(passo).vai.find((x) => x.chave === chave).nome;

export default async function roteiroDaPasta({ nav, base, ok, foto, larguras }) {
  const { conferir, esc, mostra, foi, semNada, abrir, fim, parte, emCadaLargura, janela, escrever, abreAba, nadaDoPapel, tirarFotos } = ajudantes({ nav, base, ok, foto });

  const quadro = (main, qual) => main.locator(`section[aria-labelledby="pasta-${qual}"]`);
  /** A pasta que o endereço abre: o aviso do Mister chega assim. */
  const naPasta = (w, papel, S = servidorDaPasta()) => abrir(w, { S, caminho: `${CAMINHO}&pasta=${ID[papel]}`, espera: `#${TITULO}` });
  const ligado = async (b, rotulo) => ok(await ate(() => b.isEnabled()), rotulo);
  const desligado = async (b, rotulo) => ok(await b.isDisabled(), rotulo);
  const leituras = (S) => S.pedidos.filter((x) => x === `GET /fiscalizacao/casos/${ID.procon}/pasta`).length;
  async function gaveta(page, onde, papel) {
    await botao(onde, papel).first().click();
    const g = page.getByRole('dialog').last();
    await g.waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** Escreve "enviar" e o número, e o PIN: é o que libera o botão. */
  async function confirmar(d, papel, pin = PIN) {
    await d.locator('#pasta-enviar').waitFor({ state: 'visible', timeout: 8000 });
    await escrever(d, 'pasta-enviar', P[`preparo · ${papel}`].frase);
    await escrever(d, 'pasta-pin', pin);
  }
  /** O arquivo que o toque baixa, pelo nome que o servidor deu. */
  async function baixa(page, tocar, nome, rotulo) {
    const [veio] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), tocar()]);
    ok(veio.suggestedFilename() === nome, `${rotulo} — ${veio.suggestedFilename()}`);
  }

  // ── em cada largura, cada peça aberta ──
  await emCadaLargura(larguras, async (w) => {
    const tirar = tirarFotos(w);
    const alta = (noCelular, noPc) => (w < 700 ? noCelular : noPc);

    // a da Vigilância, pelo endereço: o que vai, o que falta e as temperaturas com os espaços em branco
    let t = await naPasta(w, 'vigi');
    let { page, main } = t;
    await mostra(main, daPasta(pasta('vigi')), `${w}: a pasta da Vigilância, inteira`);
    await conferir(page, `${w}: a pasta da Vigilância`, quadro(main, 'vai'), 'main');
    await tirar(page, 'pasta-vigilancia', alta(3300, 1700));
    let g = await gaveta(page, main, `Ver: ${nomeDe('vigi', 'temperaturas')}`);
    await mostra(g, daGaveta(P['gaveta · vigi, temperaturas']), `${w}: as temperaturas, com os espaços em branco`);
    await conferir(page, `${w}: as temperaturas`, g);
    await tirar(page, 'pasta-temperaturas', alta(1500, 1100));
    await esc(page, g, null, `${w}: as temperaturas`);
    await fim(t, `${w}, a pasta da Vigilância`);

    // a do Procon: as vendas, a conta das garrafas e cada janela
    t = await naPasta(w, 'procon');
    ({ page, main } = t);
    await mostra(main, daPasta(pasta('procon')), `${w}: a pasta do Procon, inteira`);
    await conferir(page, `${w}: a pasta do Procon`, quadro(main, 'vai'), 'main');
    await tirar(page, 'pasta-procon', alta(2700, 1500));
    g = await gaveta(page, main, `Ver: ${nomeDe('procon', 'vendas')}`);
    await mostra(g, daGaveta(P['gaveta · procon, vendas']), `${w}: os destilados vendidos`);
    await conferir(page, `${w}: os destilados vendidos`, g);
    await tirar(page, 'pasta-vendas', alta(1500, 1000));
    await esc(page, g, null, `${w}: os destilados vendidos`);
    g = await gaveta(page, main, 'Ver a conta');
    await mostra(g, daGaveta(P['gaveta · procon, notas']), `${w}: as notas e a conta do estoque`);
    await conferir(page, `${w}: as notas e a conta`, g);
    await tirar(page, 'pasta-notas', alta(2600, 1700));
    await esc(page, g, null, `${w}: as notas e a conta`);
    let d = await janela(page, main, 'Mudar os dias');
    await d.locator('#pasta-dias-de').fill('');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Diga o primeiro dia.'], `${w}: os dias, com o que falta`);
    await conferir(page, `${w}: mudar os dias`, d);
    await tirar(page, 'pasta-dias');
    await esc(page, d, null, `${w}: mudar os dias`);
    d = await janela(page, main, 'Pôr outro papel');
    await conferir(page, `${w}: pôr outro papel`, d);
    await esc(page, d, null, `${w}: pôr outro papel`);
    d = await janela(page, main, DE_CLIENTE, 'Liberar dado de cliente');
    await escrever(d, 'pasta-cliente-pin', PIN);
    await botao(d, 'Liberar').click();
    await mostra(d, ['Escreva o que o papel pede, com as palavras dele.', 'Marque pelo menos um dado.', 'Diga o primeiro dia.', FALTA], `${w}: o dado de cliente, com o que falta`);
    await conferir(page, `${w}: liberar dado de cliente`, d);
    await tirar(page, 'pasta-cliente', alta(1700, 1300));
    await esc(page, d, null, `${w}: liberar dado de cliente`);
    d = await janela(page, main, 'Ver o texto', 'O texto que vai junto');
    await conferir(page, `${w}: o texto`, d);
    await tirar(page, 'pasta-texto', alta(900, 1000));
    await esc(page, d, null, `${w}: o texto`);
    d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await d.locator('#pasta-pin').waitFor({ state: 'visible', timeout: 8000 });
    await conferir(page, `${w}: mandar a pasta`, d);
    await tirar(page, 'pasta-mandar', alta(1100, 1000));
    await esc(page, d, null, `${w}: mandar a pasta`);
    await fim(t, `${w}, a pasta do Procon`);

    // a que já saiu, com o dado de cliente liberado depois: o que é novo, e a cópia
    t = await naPasta(w, 'procon', servidorDaPasta({ pastas: { procon: 'procon, com dado de cliente' } }));
    ({ page, main } = t);
    await mostra(main, [...daPasta(pasta('procon, com dado de cliente')), 'Mudou depois que você mandou', LIBEROU.motivo], `${w}: a pasta que mudou depois`);
    await conferir(page, `${w}: a pasta que mudou depois`, quadro(main, 'envios'), 'main');
    await tirar(page, 'pasta-mudou', alta(3600, 1900));
    d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await d.locator('#pasta-pin').waitFor({ state: 'visible', timeout: 8000 });
    await conferir(page, `${w}: mandar o que é novo`, d);
    await esc(page, d, null, `${w}: mandar o que é novo`);
    g = await gaveta(page, quadro(main, 'envios'), `Ver a cópia do que foi em ${pasta('procon, mandada').envios[0].quando}`);
    await mostra(g, P['envio · procon, mandada'].arquivo.pecas.flatMap((x) => [x.nome, x.sha256]), `${w}: a cópia, com o resumo de cada arquivo`);
    await conferir(page, `${w}: a cópia do que foi`, g);
    await tirar(page, 'pasta-copia', alta(2600, 1800));
    await esc(page, g, null, `${w}: a cópia do que foi`);
    await fim(t, `${w}, a pasta que mudou depois`);

    // a do trabalho vai à contabilidade; a dos bombeiros é a loja que assina; e a encerrada só se lê
    for (const [papel, passo, nome] of [['trab', 'trab, não saiu', 'do trabalho'], ['vigi', 'vigi, sem o e-mail do advogado', 'sem o e-mail do advogado'], ['dez', 'dez, encerrado', 'encerrada']]) {
      t = await naPasta(w, papel, servidorDaPasta({ pastas: { [papel]: passo } }));
      await mostra(t.main, daPasta(pasta(passo)), `${w}: a pasta ${nome}, inteira`);
      await conferir(t.page, `${w}: a pasta ${nome}`, quadro(t.main, 'vai'), 'main');
      await tirar(t.page, `pasta-${papel}`, alta(3000, 1600));
      await fim(t, `${w}, a pasta ${nome}`);
    }
    t = await naPasta(w, 'bomb');
    ({ page, main } = t);
    await mostra(main, ['A resposta da loja', ...daPasta(pasta('bomb')), 'Você confere, assina e entrega. Só o número do protocolo para a conta.'], `${w}: a resposta que a loja assina`);
    await conferir(page, `${w}: a resposta da loja`, quadro(main, 'vai'), 'main');
    d = await janela(page, main, 'Ver o texto', 'A resposta da loja');
    await conferir(page, `${w}: o texto da resposta`, d);
    await tirar(page, 'pasta-bombeiros', alta(1100, 1100));
    await esc(page, d, null, `${w}: o texto da resposta`);
    await fim(t, `${w}, a resposta da loja`);
  });

  // ── o que falta nunca some, e nunca entra no que vai ao fiscal ──
  for (const papel of ['procon', 'vigi', 'trab', 'bomb', 'dez'])
    await parte(`o que falta, ${papel}`, () => naPasta(W, papel), async ({ main }) => {
      const p = pasta(papel);
      await mostra(quadro(main, 'so'), p.so.flatMap((x) => [x.nome, x.sub]), `${papel}: o que falta e o que pesa, só para quem responde`);
      await mostra(quadro(main, 'so'), [p.recebe ? 'Sai numa página separada. Não vai na parte do fiscal.' : 'Não entra na resposta. É só para a loja.'], `${papel}: e a tela diz para onde isso vai`);
      await semNada(quadro(main, 'vai'), p.so.map((x) => x.sub), `${papel}: nada disso no que vai`);
      foi(await quadro(main, 'vai').locator('ul[aria-label="O que vai"] > li').count(), p.vai.length, `${papel}: uma linha para cada papel que vai`);
      // o que a contabilidade tem não se abre daqui
      foi(await quadro(main, 'vai').getByRole('button', { name: /^Ver:/ }).count(), p.vai.filter((x) => x.estado === 'vai').length, `${papel}: "Ver" só no que está no Regem`);
    });

  // ── entrar e sair ──
  await parte('da lista à pasta', () => abrir(W, { S: servidorDaPasta() }), async ({ S, page, main }) => {
    const daVez = R.lista.pede.find((x) => x.id === ID.vigi);
    foi(R.lista.pede.map((x) => x.pasta), R.lista.pede.map((x) => (x.id === ID.bomb ? 'texto' : x.pasta === null ? null : 'mandar')), 'o servidor diz quando há o que mandar');
    await botao(main, `Ver a pasta: ${daVez.titulo}`).click();
    await mostra(main, daPasta(pasta('vigi')), 'o botão da lista abre a pasta no lugar dela');
    ok(await focoEm(page, TITULO), 'o foco vai para o título da pasta');
    await semNada(main, ['Os próximos dias', 'Papéis do fiscal'], 'e a lista sai');
    await botao(main, 'Voltar à Fiscalização').click();
    await mostra(main, naLista(R.lista), 'voltar traz a lista');
    ok(await ate(async () => (await page.evaluate(() => document.activeElement?.tagName)) !== 'BODY'), 'e o foco não se perde');

    // pelo papel: a pasta em destaque, e o protocolo ao lado
    await botao(main, `Abrir: ${G('vigi').titulo}, ${G('vigi').loja}`).first().click();
    const g = painel(page, G('vigi').titulo);
    await botao(g, 'Ver a pasta').click();
    ok(await sumiu(g), 'o papel fecha');
    await mostra(main, [pasta('vigi').titulo, 'Mandar para Dr. Reis', SO_O_PROTOCOLO], 'e a pasta abre');
    // só o protocolo para a conta: o botão volta ao papel, com a janela dele aberta
    await botao(main, 'Anotar o protocolo').click();
    const d = painel(page, 'Anotar o protocolo');
    await d.waitFor({ state: 'visible', timeout: 8000 });
    ok(await painel(page, G('vigi').titulo).isVisible(), 'o protocolo abre sobre o papel');
    foi(S.envios, [], 'e olhar a pasta não manda nada');
  });
  await parte('a loja responde', () => abrir(W, { S: servidorDaPasta() }), async ({ S, page, main }) => {
    await botao(main, `Abrir: ${G('bomb').titulo}, ${G('bomb').loja}`).first().click();
    await botao(painel(page, G('bomb').titulo), 'Ver o texto').click();
    const d = painel(page, 'A resposta da loja');
    await d.waitFor({ state: 'visible', timeout: 8000 });
    ok((await d.locator('#pasta-texto').inputValue()) === pasta('bomb').texto.texto, 'a resposta já abre pronta para ler');
    await botao(d, 'Voltar').click();
    await mostra(main, ['A resposta da loja', pasta('bomb').titulo], 'e a pasta dela fica embaixo');
    ok((await main.getByRole('button', { name: /^Mandar/ }).count()) === 0, 'a resposta ao órgão não sai pelo Regem: quem entrega é uma pessoa');
    await baixa(page, () => botao(main, 'Baixar a resposta e os papéis').click(), 'Pasta, Bombeiros, Loja Norte.zip', 'a loja baixa a resposta e os papéis');
    foi(S.envios, [], 'e nada foi mandado');
  });
  await parte('o endereço torto', () => abrir(W, { S: servidorDaPasta(), caminho: `${CAMINHO}&pasta=qualquer` }), async ({ S, main }) => {
    await mostra(main, naLista(R.lista), 'o endereço torto mostra a lista');
    ok(!S.pedidos.some((x) => x.includes('/pasta')), 'e não pede pasta nenhuma');
  });
  await parte('a visita sem papel', () => naPasta(W, 'bal'), async ({ main }) => {
    await mostra(main, [P['recusa · sem papel'].message], 'sem papel, a tela diz que não há o que entregar');
    ok((await botao(main, 'Tentar de novo').count()) === 0, 'e não manda tentar de novo');
    await botao(main, 'Voltar à Fiscalização').click();
    await mostra(main, naLista(R.lista), 'a volta continua ali');
  });

  // ── cada mudança, com a versão que a pessoa viu ──
  await parte('mexer na pasta', () => naPasta(W, 'procon'), async ({ S, page, main }) => {
    const passo = async (nome, corpo, rotulo) => {
      await mostra(main, daPasta(pasta(nome)), rotulo);
      foi(envios(S, MUDAR).at(-1), corpo, `${rotulo}: vai só isto, com a versão que a pessoa viu`);
    };
    const so = quadro(main, 'so');
    await botao(main, 'Tirar da pasta: Fornecedores').click();
    await passo('procon, sem os fornecedores', { versao: 0, tirar: 'fornecedores' }, 'tirar um papel');
    await mostra(so, ['Fornecedores', 'Você tirou'], 'o que a pessoa tirou não some: aparece como tirado');
    ok(await ate(async () => (await page.evaluate(() => document.activeElement?.tagName)) !== 'BODY'), 'o botão saiu da tela, e o foco não se perde');
    await botao(so, 'Pôr de volta: Fornecedores').click();
    await passo('procon, de volta', { versao: 1, por: 'fornecedores' }, 'pôr de volta');
    await semNada(so, ['Você tirou'], 'e a linha de tirado sai');

    let d = await janela(page, main, 'Pôr outro papel');
    await desligado(botao(d, 'Pôr na pasta'), 'sem escolher, não há o que pôr');
    foi((await d.locator('#pasta-outro option').allTextContents()).slice(1), pasta('procon').outros.map((x) => x.nome), 'os papéis que o Regem guarda');
    await d.locator('#pasta-outro').selectOption('curso');
    await botao(d, 'Pôr na pasta').click();
    ok(await sumiu(d), 'a janela fecha');
    await passo('procon, com o que não tem registro', { versao: 2, por: 'curso' }, 'o papel sem registro');
    await mostra(quadro(main, 'vai'), ['Você pôs, e não achei registro nestes dias'], 'a tela diz que não achou');
    await mostra(so, ['Curso de quem mexe com comida', 'Falta'], 'e ele entra no que falta');
    await botao(main, 'Tirar da pasta: Curso de quem mexe com comida').click();
    await passo('procon, sem ele', { versao: 3, tirar: 'curso' }, 'tirar o que não tem registro');

    d = await janela(page, main, 'Mudar os dias');
    ok((await d.locator('#pasta-dias-de').inputValue()) === '2027-01-01' && (await d.locator('#pasta-dias-ate').inputValue()) === '2027-03-31', 'os dias começam pelos do papel');
    await d.locator('#pasta-dias-de').fill('2027-04-02');
    await botao(d, 'Guardar').click();
    await mostra(d, ['O primeiro dia vem antes do último.'], 'os dias trocados');
    foi(envios(S, MUDAR).length, 4, 'e nada vai ao servidor');
    await d.locator('#pasta-dias-de').fill('2027-03-01');
    await botao(d, 'Guardar').click();
    await passo('procon, só março', { versao: 4, de: '2027-03-01', ate: '2027-03-31' }, 'os dias que a pessoa pôs');
    await botao(main, 'Voltar aos dias do papel').click();
    await passo('procon, os dias do papel', { versao: 5, de: null, ate: null }, 'os dias do papel de volta');
    ok(await sumiu(botao(main, 'Voltar aos dias do papel')), 'e o botão sai');

    // pedir para tirar a compra da conta não a tira: vira pergunta
    const g = await gaveta(page, main, 'Ver a conta');
    await mostra(g, daGaveta(P['gaveta · procon, notas']), 'a conta do estoque, com a garrafa sem nota');
    await botao(g, `Perguntar se dá para tirar: ${COMPRA.nome}`).click();
    await mostra(g, [...daGaveta(P['gaveta · procon, notas']).filter((x) => !P['gaveta · procon, notas'].partes[0].linhas.some((l) => l.chip?.texto === x)), ...daGaveta(P['gaveta · procon, notas com a pergunta'])], 'a compra continua na conta, e a tela diz que você perguntou');
    foi(envios(S, MUDAR).at(-1), { versao: 6, perguntar: COMPRA.id }, 'e o que vai é a pergunta');
    await botao(g, `Desistir da pergunta: ${COMPRA.nome}`).click();
    ok(await ate(() => botao(g, `Perguntar se dá para tirar: ${COMPRA.nome}`).isVisible().catch(() => false)), 'desistir desfaz a pergunta');
    foi(envios(S, MUDAR).at(-1), { versao: 7, naoPerguntar: COMPRA.id }, 'e vai só isto');
    await page.keyboard.press('Escape');
    await sumiu(g);
    foi(envios(S, MUDAR).length, 8, 'um envio para cada toque');
  });
  await parte('a pergunta vai no texto', () => naPasta(W, 'procon', servidorDaPasta({ pastas: { procon: 'procon, com a pergunta' } })), async ({ page, main }) => {
    const { texto } = pasta('procon, com a pergunta').texto;
    ok(texto !== TEXTO.doRegem.texto && texto.includes('gin'), 'a pergunta da compra entra no texto que o Regem escreve');
    const d = await janela(page, main, 'Ver o texto', 'O texto que vai junto');
    ok((await d.locator('#pasta-texto').inputValue()) === texto, 'e a tela mostra ele inteiro');
  });
  await parte('o texto', () => naPasta(W, 'procon', servidorDaPasta({ pastas: { procon: 'procon, sem a pergunta' } })), async ({ S, page, main }) => {
    let d = await janela(page, main, 'Ver o texto', 'O texto que vai junto');
    const campo = d.locator('#pasta-texto');
    ok((await campo.inputValue()) === TEXTO.doRegem.texto, 'o texto do Regem');
    await desligado(botao(d, 'Guardar'), 'sem mudar nada, não há o que guardar');
    await campo.press('Control+End');
    await campo.pressSequentially(TEXTO.daPessoa.texto.slice(TEXTO.doRegem.texto.length).trimStart().replace(/^/, ' '));
    await botao(d, 'Voltar').click();
    await mostra(d, ['Você mexeu no texto e não guardou. Toque em Voltar de novo para sair sem guardar.'], 'sair sem guardar pede outro toque');
    await campo.fill(TEXTO.daPessoa.texto);
    await botao(d, 'Guardar').click();
    ok((await avisou(page, 'Texto guardado.')) && (await sumiu(d)), 'o texto guardado');
    foi(envios(S, MUDAR), [{ versao: 8, texto: TEXTO.daPessoa.texto, textoDe: TEXTO.doRegem.marca }], 'vai o texto da pessoa e sobre qual ela escreveu');
    await semAvisos(page);
    d = await janela(page, main, 'Ver o texto', 'O texto que vai junto');
    ok((await d.locator('#pasta-texto').inputValue()) === TEXTO.daPessoa.texto, 'a pergunta que ela pôs continua lá');
    await botao(d, 'Voltar ao texto do Regem').click();
    ok(await sumiu(d), 'voltar ao do Regem');
    foi(envios(S, MUDAR).at(-1), { versao: pasta('procon, com o texto da pessoa').versao, texto: null }, 'apaga o da pessoa');
  });
  await parte('o texto que ficou para trás', () => naPasta(W, 'vigi', servidorDaPasta({ pastas: { vigi: 'vigi, o texto ficou para trás' } })), async ({ page, main }) => {
    const d = await janela(page, main, 'Ver o texto', 'O texto que vai junto');
    await mostra(d, ['Os registros mudaram depois que você escreveu', 'Confira o texto e toque em Guardar, ou volte ao do Regem.'], 'o texto escrito antes de a pasta mudar');
    await ligado(botao(d, 'Guardar'), 'conferido, ele se guarda como está');
    ok(await botao(d, 'Voltar ao texto do Regem').isVisible(), 'ou volta ao do Regem');
  });
  await parte('outra pessoa mudou a pasta', () => naPasta(W, 'procon', servidorDaPasta({ recusas: { [MUDAR]: [P['recusa · mudou']] } })), async ({ S, page, main }) => {
    const antes = leituras(S);
    await botao(main, 'Tirar da pasta: Fornecedores').click();
    ok(await avisou(page, P['recusa · mudou'].message), 'a recusa diz que a pasta mudou');
    ok(await ate(() => leituras(S) > antes), 'e a tela lê de novo');
    await semNada(quadro(main, 'so'), ['Você tirou'], 'nada foi tirado');
  });

  // ── mandar: "enviar", o número e o PIN, e só para o contato cadastrado ──
  const PRONTA = 'procon, com o texto da pessoa';
  await parte('mandar a pasta', () => naPasta(W, 'procon', servidorDaPasta({ pastas: { procon: PRONTA }, perdidas: { [SAIDA]: 1 } })), async ({ S, page, main }) => {
    const p = pasta(PRONTA);
    const d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await mostra(d, ['Vai para Dr. Reis, no contato cadastrado.', '4 papéis, num arquivo só', 'O que falta e os cuidados', '5 tipos de dado', 'Para mandar, escreva: enviar 1', P['preparo · procon'].pin.frase, 'Mandar não para o prazo: só o número do protocolo.'], 'a janela diz para quem, o que vai e o que fica');
    foi(envios(S, PREPARO), [{ para: 'pasta' }], 'o número vem do servidor');
    const mandar = botao(d, 'Mandar');
    await desligado(mandar, 'sem a frase e sem o PIN, não sai');
    await escrever(d, 'pasta-pin', PIN);
    await desligado(mandar, 'só com o PIN, não sai');
    await escrever(d, 'pasta-enviar', 'enviar 2');
    await desligado(mandar, 'com outro número, não sai');
    await escrever(d, 'pasta-enviar', 'enviar 1');
    await escrever(d, 'pasta-pin', '112358');
    await mandar.click();
    await mostra(d, [P['recusa · PIN errado'].message], 'o PIN errado diz quantas tentativas restam');
    ok((await d.locator('#pasta-pin').inputValue()) === '' && (await focoEm(page, 'pasta-pin')), 'o PIN se apaga, e o foco volta a ele');
    foi(Object.keys(S.pastas).filter((x) => S.pastas[x] === 'procon, mandada'), [], 'e nada saiu');
    await escrever(d, 'pasta-pin', PIN);
    await mandar.click();
    await mostra(d, [SEM_RESPOSTA_DO_PIN], 'sem resposta, a janela pede o PIN de novo');
    await escrever(d, 'pasta-pin', PIN);
    await mandar.dblclick();
    ok((await avisou(page, P.saida.feito)) && (await sumiu(d)), 'mandado');
    const corpo = { versao: p.versao, visto: p.visto, pessoas: p.envio.pessoas.map((x) => x.id), escrito: 'enviar 1', pin: PIN };
    const foram = envios(S, SAIDA);
    foi(foram.map(semChave), [{ ...corpo, pin: '112358' }, corpo, corpo], 'vai a pasta que a pessoa viu, para quem ela viu');
    ok(new Set(foram.map((x) => x.chave)).size === 1 && new RegExp(`^${UUID.source}$`).test(foram[0].chave), 'o toque repetido leva a mesma chave: não manda duas vezes');
    await mostra(main, daPasta(pasta('procon, mandada')), 'a pasta mostra para quem foi, quando e se abriram');
    ok(await botao(main, 'Anotar o protocolo').isVisible(), 'mandar não para a conta: o protocolo continua pedido');
    await mostra(main, [SO_O_PROTOCOLO], 'e a tela diz isso');
    await semAvisos(page);

    const copia = P['envio · procon, mandada'];
    const g = await gaveta(page, quadro(main, 'envios'), `Ver a cópia do que foi em ${pasta('procon, mandada').envios[0].quando}`);
    await mostra(g, [`Para ${copia.nomes}. 4 papéis.`, ...copia.arquivo.pecas.flatMap((x) => [x.nome, x.sha256]), ...copia.texto.split('\n').filter(Boolean)], 'a cópia do que saiu: cada arquivo, com o resumo dele, e o texto');
    ok(copia.arquivo.pecas.some((x) => x.nome.startsWith('Só para quem responde/')) && copia.arquivo.pecas.some((x) => x.nome.startsWith('Para o fiscal/')), 'o que falta vai na outra pasta do arquivo, e não na do fiscal');
    await baixa(page, () => botao(g, 'Baixar a cópia').click(), copia.arquivo.nome, 'a cópia baixa com o nome que saiu');
    await page.keyboard.press('Escape');
    await sumiu(g);

    // de novo, sem nada novo: a pasta inteira, dito com todas as letras
    const outra = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await mostra(outra, ['Quem recebe já tem tudo o que está aqui. Vai a pasta inteira de novo.'], 'sem nada novo, a janela diz');
    S.recusas[SAIDA] = [P['recusa · quem recebe mudou']];
    await confirmar(outra, 'procon');
    await botao(outra, 'Mandar').click();
    ok((await avisou(page, P['recusa · quem recebe mudou'].message)) && (await sumiu(outra)), 'o contato que mudou no meio: a janela fecha, e nada sai');
    foi(semChave(envios(S, SAIDA).at(-1)), { ...corpo, visto: pasta('procon, mandada').visto, tudo: true }, 'mandar de novo é a pasta inteira');
  });
  await parte('a pasta mudou no meio', () => naPasta(W, 'procon', servidorDaPasta({ pastas: { procon: PRONTA }, recusas: { [SAIDA]: [P['recusa · a pasta mudou']] } })), async ({ S, page, main }) => {
    const d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await confirmar(d, 'procon');
    const antes = leituras(S);
    await d.locator('#pasta-pin').press('Enter');
    ok((await avisou(page, P['recusa · a pasta mudou'].message)) && (await sumiu(d)), 'entrou coisa nova: a pessoa vê antes de mandar');
    ok(await ate(() => leituras(S) > antes), 'e a tela lê de novo');
  });
  await parte('o PIN que travou', () => naPasta(W, 'procon', servidorDaPasta({ pastas: { procon: PRONTA }, recusas: { [SAIDA]: [P['recusa · PIN bloqueado']] } })), async ({ page, main }) => {
    const d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await confirmar(d, 'procon');
    await botao(d, 'Mandar').click();
    await mostra(d, [P['recusa · PIN bloqueado'].message], 'cinco erros travam até amanhã');
    await escrever(d, 'pasta-pin', PIN);
    await desligado(botao(d, 'Mandar'), 'e o botão não volta');
  });
  await parte('quem não criou o PIN', () => naPasta(W, 'procon', servidorDaPasta({ semPin: true })), async ({ page, main }) => {
    const d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await mostra(d, ['Mandar a pasta pede o seu PIN de aprovação, e você ainda não criou.', 'Criar o PIN de aprovação'], 'sem PIN, a janela leva a criar');
    ok((await botao(d, 'Mandar').count()) === 0, 'e não há como mandar');
  });
  await parte('o e-mail que não saiu', () => naPasta(W, 'trab'), async ({ S, page, main }) => {
    const d = await janela(page, main, 'Mandar para Rita', 'Mandar a pasta');
    await confirmar(d, 'trab');
    await botao(d, 'Mandar').click();
    ok(await avisou(page, P['saida · não saiu'].feito), 'o que não saiu é dito assim, e não como mandado');
    await mostra(main, daPasta(pasta('trab, não saiu')), 'e a pasta mostra que ainda está saindo');
    foi(envios(S, SAIDA).map((x) => x.escrito), ['enviar 2'], 'cada pasta tem o número dela');
    await semNada(main, ['Mandado para'], 'sem dizer que foi');
  });
  await parte('o preparo que não veio', () => naPasta(W, 'procon', servidorDaPasta({ falhas: { [PREPARO]: 1 } })), async ({ page, main }) => {
    const d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    await mostra(d, ['Não consegui abrir a autorização agora.'], 'sem o número, a janela diz que não abriu');
    await desligado(botao(d, 'Mandar'), 'e não manda');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['Para mandar, escreva: enviar 1'], 'tentar de novo traz o número');
  });

  // ── o dado de cliente: só com o motivo e o PIN, só para este papel ──
  await parte('o dado de cliente', () => naPasta(W, 'procon', servidorDaPasta({ pastas: { procon: 'procon, mandada' } })), async ({ S, page, main }) => {
    await semNada(main, ['Dados de cliente', 'Você liberou dado de cliente'], 'sem liberar, nada de cliente na pasta');
    let d = await janela(page, main, DE_CLIENTE, 'Liberar dado de cliente');
    await mostra(d, [`Vale só para este papel: ${pasta('procon').titulo}.`, 'Pergunte antes a quem vai responder.'], 'a janela diz para que papel vale');
    foi(envios(S, PREPARO), [{ para: 'cliente' }], 'a frase do PIN vem do servidor');
    await escrever(d, 'pasta-cliente-pin', PIN);
    await botao(d, 'Liberar').click();
    await mostra(d, [FALTA, 'Marque pelo menos um dado.'], 'sem o que o papel pede, não libera');
    ok(await focoEm(page, 'pasta-motivo'), 'e o foco vai ao primeiro que falta');
    foi(envios(S, CLIENTE), [], 'nada foi ao servidor');
    await escrever(d, 'pasta-motivo', ` ${LIBEROU.motivo} `);
    for (const c of LIBEROU.campos) await d.locator(`#pasta-campo-${c}`).check();
    await d.locator('#pasta-cliente-de').fill('2027-01-13');
    await d.locator('#pasta-cliente-ate').fill('2027-03-31');
    await botao(d, 'Liberar').click();
    await mostra(d, ['Até 32 dias. Escolha só os que o papel pede.'], 'não se libera o trimestre inteiro');
    await d.locator('#pasta-cliente-ate').fill('2027-01-13');
    await escrever(d, 'pasta-cliente-pin', PIN);
    await botao(d, 'Liberar').click();
    ok((await avisou(page, P.cliente.feito)) && (await sumiu(d)), 'liberado');
    foi(envios(S, CLIENTE).map(semChave), [{ versao: pasta('procon, mandada').versao, campos: LIBEROU.campos, de: LIBEROU.de, ate: LIBEROU.ate, motivo: LIBEROU.motivo, pin: PIN }], 'vão os dados, os dias e as palavras do papel');
    await mostra(main, [...daPasta(pasta('procon, com dado de cliente')), 'Você liberou dado de cliente', 'nome e telefone, de 13/01/2027 a 13/01/2027. Vale só para este papel.', `O que o papel pede: “${LIBEROU.motivo}”`], 'a pasta mostra o que foi liberado, e por quê');
    await mostra(main, ['Mudou depois que você mandou', 'Quem recebe ainda não tem: dados de cliente.'], 'e que quem recebe ainda não tem');
    await semAvisos(page);

    // só o que é novo, a não ser que a pessoa peça tudo
    d = await janela(page, main, 'Mandar para Dr. Reis', 'Mandar a pasta');
    ok(await d.getByRole('radio', { name: /^Só o que é novo/ }).isChecked(), 'o novo já vem marcado');
    await mostra(d, ['Só o que é novo: 1 papel, num arquivo só'], 'e a janela diz quanto é');
    await d.getByRole('radio', { name: 'A pasta inteira de novo', exact: true }).check();
    await mostra(d, ['5 papéis, num arquivo só'], 'a pessoa pode mandar tudo');
    await d.getByRole('radio', { name: /^Só o que é novo/ }).check();
    await confirmar(d, 'procon');
    await botao(d, 'Mandar').click();
    ok((await avisou(page, P['saida · só o novo'].feito)) && (await sumiu(d)), 'mandado só o que é novo');
    ok(!('tudo' in envios(S, SAIDA).at(-1)), 'sem pedir a pasta inteira');
    await mostra(main, [...daPasta(pasta('procon, tudo mandado')), 'Só o que era novo, 1 papel'], 'os dois envios ficam na tela');
    await semNada(main, ['Mudou depois que você mandou'], 'e não falta mais nada a quem recebe');

    // tirar o dado de cliente encerra a liberação: para voltar, só outra
    await botao(main, 'Tirar da pasta: Dados de cliente').click();
    await mostra(main, daPasta(pasta('procon, sem o dado de cliente')), 'tirado');
    // "O que aconteceu" continua contando que ela foi dada.
    await semNada(main, ['Vale só para este papel.', 'O que o papel pede:', 'Pôr de volta'], 'a liberação acaba, e não volta com um toque');
  });

  // ── por que não dá para mandar, e onde se acerta ──
  const impede = (passo) => pasta(passo).envio.impede;
  await parte('sem o e-mail do advogado', () => naPasta(W, 'vigi', servidorDaPasta({ pastas: { vigi: 'vigi, sem o e-mail do advogado' } })), async ({ page, main }) => {
    await mostra(main, ['Ainda não dá para mandar pelo Regem', impede('vigi, sem o e-mail do advogado').frase], 'a tela diz o que falta');
    ok((await main.getByRole('button', { name: /^Mandar/ }).count()) === 0, 'e não oferece mandar');
    ok((await botao(main, impede('vigi, sem o e-mail do advogado').onde.texto).count()) === 0, 'sem as caixas do governo ligadas, ela só diz o lugar');
    await baixa(page, () => botao(main, 'Baixar a pasta').click(), 'Pasta, Vigilância Sanitária, Loja Norte.zip', 'a pasta sempre pode ser baixada');
  });
  await parte('o advogado, com as caixas do governo', () => naPasta(W, 'vigi', servidorDaPasta({ governo: true, pastas: { vigi: 'vigi, sem o e-mail do advogado' } })), async ({ main }) => {
    await botao(main, impede('vigi, sem o e-mail do advogado').onde.texto).click();
    await mostra(main, ['Ajustes'], 'o botão leva aos ajustes das caixas do governo');
    ok(await sumiu(main.locator(`#${TITULO}`)), 'e a pasta sai');
  });
  await parte('a contabilidade sem confirmar', () => naPasta(W, 'trab', servidorDaPasta({ pastas: { trab: 'trab, sem quem receba' } })), async ({ main }) => {
    const { frase, onde } = impede('trab, sem quem receba');
    await mostra(main, [frase], 'a tela diz que o contato ainda não foi confirmado');
    ok((await main.getByRole('link', { name: onde.texto, exact: true }).getAttribute('href')) === onde.rota, 'e leva a quem recebe');
  });
  await parte('sem o envio ligado', () => naPasta(W, 'vigi', servidorDaPasta({ pastas: { vigi: 'vigi, sem o envio ligado' } })), async ({ main }) => {
    await mostra(main, ['O envio pelo Regem ainda não está ligado nesta conta. Você pode baixar a pasta.'], 'sem o caminho do envio, a pasta se baixa');
    ok(await botao(main, 'Baixar a pasta').isVisible(), 'e o botão está ali');
  });
  await parte('o papel encerrado', () => naPasta(W, 'dez', servidorDaPasta({ pastas: { dez: 'dez, encerrado' } })), async ({ page, main }) => {
    await mostra(main, daPasta(pasta('dez, encerrado')), 'a pasta do papel encerrado continua para ler');
    ok((await main.getByRole('button', { name: /^(Tirar|Pôr|Mudar|Mandar|O papel pede|Anotar)/ }).count()) === 0, 'sem nada para mudar');
    const d = await janela(page, main, 'Ver o texto', 'O texto que vai junto');
    ok((await d.locator('#pasta-texto').getAttribute('readonly')) !== null && (await botao(d, 'Guardar').count()) === 0, 'e o texto só se lê e se copia');
  });

  // ── os arquivos ──
  await parte('os arquivos', () => naPasta(W, 'procon'), async ({ S, page, main }) => {
    await abreAba(page, () => botao(main, `Ver: ${nomeDe('procon', 'papel')}`).click(), 'o papel do fiscal abre em outra aba');
    const g = await gaveta(page, main, `Ver: ${nomeDe('procon', 'vendas')}`);
    await mostra(g, [P['gaveta · procon, vendas'].baixar], 'a gaveta das vendas');
    await baixa(page, () => botao(g, P['gaveta · procon, vendas'].baixar).click(), 'vendas.xlsx', 'a planilha baixa como está');
    await page.keyboard.press('Escape');
    await sumiu(g);
    const antes = leituras(S);
    await baixa(page, () => botao(main, 'Baixar a pasta').click(), 'Pasta, Procon, Loja Centro.zip', 'a pasta inteira baixa');
    ok(await ate(() => leituras(S) > antes), 'e a tela lê de novo: a baixa fica na história');
    S.falhas[BAIXAR] = 1;
    await botao(main, 'Baixar a pasta').click();
    ok(await avisou(page, 'Não consegui baixar a pasta agora. Tente de novo.'), 'a falha de baixar é dita');
    await semAvisos(page);
    S.falhas[`${NO_PAPEL}papel/arquivo`] = 1;
    await botao(main, `Ver: ${nomeDe('procon', 'papel')}`).click();
    ok(await avisou(page, 'Não consegui abrir o arquivo agora. Tente de novo.'), 'a de abrir também');
  });

  // ── as leituras que falham ──
  await parte('a pasta que não carregou', () => naPasta(W, 'procon', servidorDaPasta({ falhas: { [VER]: 1 } })), async ({ main }) => {
    await mostra(main, ['Não consegui montar a pasta agora.'], 'a falha é dita');
    await semNada(main, ['Nada falta', 'O que vai'], 'e não vira pasta sem nada faltando');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, daPasta(pasta('procon')), 'tentar de novo traz a pasta');
  });
  await parte('a releitura que falhou', () => naPasta(W, 'procon'), async ({ S, main }) => {
    await mostra(main, daPasta(pasta('procon')), 'a pasta aberta');
    S.falhas[VER] = 1;
    await botao(main, 'Tirar da pasta: Fornecedores').click();
    await mostra(main, ['Não consegui montar a pasta agora. O que você vê é da leitura de antes.', 'O que vai'], 'a tela não apaga o que a pessoa está usando');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, daPasta(pasta('procon, sem os fornecedores')), 'e tentar de novo traz como ficou');
    await semNada(main, ['da leitura de antes'], 'sem o aviso');
  });
  await parte('a gaveta que não abriu', () => naPasta(W, 'procon', servidorDaPasta({ falhas: { [`${NO_PAPEL}vendas`]: 1 } })), async ({ page, main }) => {
    const g = await gaveta(page, main, `Ver: ${nomeDe('procon', 'vendas')}`);
    await mostra(g, ['Não consegui abrir este papel agora.'], 'a gaveta diz que não abriu');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, daGaveta(P['gaveta · procon, vendas']), 'tentar de novo abre');
  });
  await parte('a cópia que não abriu', () => naPasta(W, 'procon', servidorDaPasta({ pastas: { procon: 'procon, mandada' }, falhas: { [NO_ENVIO]: 1 } })), async ({ page, main }) => {
    const g = await gaveta(page, quadro(main, 'envios'), `Ver a cópia do que foi em ${pasta('procon, mandada').envios[0].quando}`);
    await mostra(g, ['Não consegui abrir esta cópia agora.'], 'a cópia diz que não abriu');
    ok((await botao(g, 'Baixar a cópia').count()) === 0, 'e não oferece baixar o que não leu');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, ['Os arquivos que foram'], 'tentar de novo abre');
  });

  // ── a gerência não recebe nada da pasta, nem pelo endereço ──
  await parte('a gerência', () => abrir(W, { S: servidorDaPasta({ nivel: 'gerente' }), caminho: `${CAMINHO}&pasta=${ID.vigi}` }), async ({ S, page, main }) => {
    await mostra(main, daGerencia(R['lista · gerente']), 'com o endereço da pasta, a gerência vê a parte dela');
    ok((await main.locator(`#${TITULO}`).count()) === 0 && !espacos(await main.textContent()).toLowerCase().includes('pasta'), 'sem a pasta, e sem a palavra');
    await nadaDoPapel(page, 'a gerência');
    ok(!S.pedidos.some((x) => x.includes('/casos/')), 'e a tela dela nem pede');
  });
}
