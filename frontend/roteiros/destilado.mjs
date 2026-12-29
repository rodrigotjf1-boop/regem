// Roteiro de tela — A BEBIDA DESTILADA (mig 635 — `mockups/regem-compras-e-fornecedores.html`, "A bebida destilada"; CF-12): a entrada pelo pedido e
// pela nota avulsa, que só anda com a chave da nota, as duas fotos, o lote e as duas pessoas; "Desconfiei desta bebida" em Estoque › Produtos, com a
// pausa e a pasta em PDF; e a pergunta no cadastro. As respostas são as gravadas pela `destilados-telas-pg.spec.ts`; o servidor simulado e os passos
// comuns estão em `compras-simuladas.mjs`.
//
//  • Em cada largura, com CADA peça ABERTA: a bebida sem a nota, com a chave errada, com a nota conferida e com tudo mostrado; pedir a nota ao
//    vendedor; a nota avulsa com a bebida que volta; a lista de produtos com a marca; a gaveta da suspeita, a pausa e a que não tem nota guardada; e
//    a pergunta no cadastro.
//  • Numa largura: o corpo de cada recebimento (V100, V158); a bebida que alguém marcou com a tela aberta; de quem é a nota, também a de CNPJ com
//    letras; a câmera; a leitura que falhou e o servidor de versão antiga; o que volta ao vendedor; a pausa, com o canal que não se leu e a resposta
//    que se perdeu; a pasta; e quem vê o quê. Sem bebida marcada, tudo é como sempre foi.
import { fotoDoVisor } from './cozinha.mjs';
import { alerta, ate, avisou, botao, dormir, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import { ARMAZEM, PERM, PRESIDENTE, SUBIR_FOTO, campo, daLoja, envios, passosDasCompras, quantos, respostas, segurar, servidor, vezes } from './compras-simuladas.mjs';

const T = respostas('destilado');
const PEDIDO = T['pedido · aberto'];
const ENTRADA_DO_PEDIDO = T['pedido · entrada'];
const ENTRADA_DA_NOTA = T['nota · entrada'];
const [GIN, VODCA, LIMAO] = PEDIDO.itens;
const [NOTA] = T['notas · lista'];
const [GIN_DA_NOTA, VODCA_DA_NOTA] = ENTRADA_DA_NOTA.linhas;
const [ANA, BETO] = ENTRADA_DO_PEDIDO.pessoas;
const SUSPEITO = T.suspeita.produto;
const FECHADO = T['suspeita sem entrada'].produto;
const [ULTIMA, DE_ANTES] = T.suspeita.entradas;

/** Uma chave que confere, a mesma com o último número trocado, e a do exemplo oficial do CNPJ com letras (NT Conjunta 2025.001). */
const CHAVE = ULTIMA.chave;
const ERRADA = `${CHAVE.slice(0, 43)}${(Number(CHAVE[43]) + 1) % 10}`;
const COM_LETRAS = '35261212ABC34501DE35550010000003111000000038';
const emGrupos = (c) => c.match(/.{1,4}/g).join(' ');
const diaBr = (dia) => dia.split('-').reverse().join('/');
const RECUSA = (nome) => ({ ...T[nome], status: T[nome].statusCode });

const ADEGA = { id: PEDIDO.fornecedorId, nome: 'Adega Exemplo', cnpj: '11.222.333/0001-81' };
const EMPORIO = { id: '00000000-0000-4000-8000-0000000000e1', nome: 'Empório Exemplo', cnpj: '12.ABC.345/01DE-35' };
const SEM_CNPJ = { id: '00000000-0000-4000-8000-0000000000e2', nome: 'Depósito Exemplo', cnpj: null };

// O cadastro do estoque: a linha é a que o servidor manda, com o que cada produto tem de seu.
const [molde] = respostas('avisos')['estoque · itens'];
const produto = (id, nome, mudou = {}) => ({ ...molde, id, nome, unidadeMedida: 'garrafa', unidadeLista: 'garrafa', alcool: null, pareceAlcool: false, destilado: null, pareceDestilado: false, ...mudou });
const CACHACA = produto('00000000-0000-4000-8000-0000000000c1', 'Cachaça da casa', { alcool: 'sim', pareceDestilado: true });
const PRODUTOS = [
  produto(SUSPEITO.id, SUSPEITO.nome, { alcool: 'sim', destilado: 'sim', saldo: String(T.suspeita.saldo) }),
  produto(FECHADO.id, FECHADO.nome, { alcool: 'sim', destilado: 'sim' }),
  CACHACA,
  produto('00000000-0000-4000-8000-0000000000c2', 'Limão'),
];

/** Quatro produtos em quatro situações: só no Regem, com código para o totem, nos dois aplicativos, e um que já está pausado. */
const EM_CADA_CANAL = [{}, { codigo: '310' }, { noIfood: true, na99: true }, { disponivelBalcao: false, disponivelCardapio: false }];
const SUSPEITA = { ...T.suspeita, drinques: T.suspeita.drinques.map((d, n) => ({ ...d, ...EM_CADA_CANAL[n] })) };
const [COMBO, DOSE, TONICA] = SUSPEITA.drinques;

const ENTRADA = 'GET /estoque/destilados/entrada';
const UM_PEDIDO = 'GET /compras/listas/:id';
const RECEBER = 'POST /compras/listas/:id/receber';
const NOTAS = 'GET /recebimentos';
const UMA_NOTA = 'GET /recebimentos/:id';
const CONFIRMAR = 'POST /recebimentos/:id/confirmar';
const DESCONFIAR = 'GET /estoque/destilados/:id';
const PAUSAR = 'POST /produtos/pausar-varios';
const MUDAR_PRODUTO = 'PATCH /estoque/itens/:id';
const NO_IFOOD = 'GET /produtos/ifood-pelo-orzuni';

const doEstoque = ({ respostas: porCima = {}, ...mudou } = {}) =>
  servidor({
    ligado: false,
    cadastro: [ADEGA, EMPORIO, SEM_CNPJ],
    listas: T['pedidos · lista'],
    pedido: PEDIDO,
    /** As bebidas de cada documento, pelo tipo dele. */
    entradas: { compra: ENTRADA_DO_PEDIDO, recebimento: ENTRADA_DA_NOTA },
    notas: T['notas · lista'],
    itens: PRODUTOS,
    suspeita: SUSPEITA,
    ifood: true,
    fotos: 0,
    respostas: {
      [UM_PEDIDO]: ({ S }) => S.pedido,
      [ENTRADA]: ({ S, u }) => S.entradas[u.searchParams.get('tipo')],
      [RECEBER]: T['pedido · recebido'],
      [NOTAS]: ({ S }) => S.notas,
      [UMA_NOTA]: T['nota · depois'],
      [CONFIRMAR]: ({ S }) => {
        S.notas = S.notas.map((n) => ({ ...n, status: 'conferido' }));
        return T['nota · com a que volta'];
      },
      'GET /estoque/itens': ({ S }) => S.itens,
      'GET /estoque/unidades-medida': { unidades: ['unidade', 'kg', 'litro', 'garrafa'], apelidos: {} },
      [MUDAR_PRODUTO]: ({ S, id, corpo }) => (S.itens = S.itens.map((i) => (i.id === id ? { ...i, destilado: corpo.destilado, pareceDestilado: false } : i))).find((i) => i.id === id),
      [DESCONFIAR]: ({ S, id, u }) => (id === FECHADO.id ? T['suspeita sem entrada'] : { ...S.suspeita, escolhida: u.searchParams.get('entrada') ?? S.suspeita.escolhida }),
      [PAUSAR]: ({ S, corpo }) => {
        S.suspeita = { ...S.suspeita, drinques: S.suspeita.drinques.map((d) => ({ ...d, disponivelBalcao: false, disponivelCardapio: false, canaisPausados: corpo.produtos.find((p) => p.id === d.id)?.canais.filter((c) => c !== 'regem') ?? d.canaisPausados })) };
        return { mudaram: corpo.produtos, jaPausados: 0 };
      },
      [NO_IFOOD]: ({ S }) => ({ ligado: S.ifood }),
      'GET /produtos/precos-na-99': { ligado: true },
      'GET /integracoes/publicar/canais': { totem: true, tv: false, semConexao: [] },
      // Cada foto que sobe tem o endereço dela.
      [SUBIR_FOTO]: ({ S }) => ({ url: guardada(++S.fotos), path: 'midia', mime: 'image/png', tamanho: 1 }),
      ...porCima,
    },
    ...mudou,
  });
const guardada = (n) => `${ARMAZEM}/midia/foto-${n}.png`;

const recebido = (d, it) => d.getByRole('checkbox', { name: `Recebido: ${it.nome}`, exact: true });
/** O bloco de uma bebida: `it` é a linha do pedido ou a da nota. */
const daBebida = (d, it) => d.getByRole('region', { name: `A nota de ${it.nome}`, exact: true });
const chave = (b) => campo(b, '44 números, embaixo do código de barras da nota');
const conferida = (b) => ate(async () => (await b.getAttribute('data-destilado')) === 'comnota');
async function porFoto(b, nome) {
  await b.getByLabel(new RegExp(`^(Pôr|Trocar) a ${nome}$`)).setInputFiles(fotoDoVisor('garrafa.png'));
  await botao(b, `Ver a ${nome}`).waitFor({ state: 'visible', timeout: 8000 });
}
/** O que se mostra depois da chave: as duas fotos, o lote e a segunda pessoa. */
async function mostrarAGarrafa(b, lote) {
  await porFoto(b, 'foto do lacre');
  await porFoto(b, 'foto do rótulo com o lote');
  await campo(b, 'Lote').fill(lote);
  await campo(b, 'Segunda pessoa').selectOption(BETO.id);
}
const provaCom = (n, lote) => ({ chave: CHAVE, fotoLacre: guardada(n), fotoRotulo: guardada(n + 1), lote, pessoas: [ANA.id, BETO.id] });

/** O navegador deste PC não lê código de barras: a câmera e o leitor são de mentira, e o que passa na frente dela é o que o roteiro disser. */
const comCamera = (page) =>
  page.evaluate(() => {
    const tela = document.createElement('canvas');
    // Uma câmera manda um quadro atrás do outro: com o desenho parado, o vídeo nunca começava.
    setInterval(() => tela.getContext('2d').fillRect(0, 0, 300, 150), 100);
    const c = (window.aCamera = { ve: [], nega: false, stream: null });
    window.BarcodeDetector = class {
      detect = async () => c.ve.map((rawValue) => ({ rawValue }));
    };
    navigator.mediaDevices.getUserMedia = async () => {
      if (c.nega) throw new DOMException('Permission denied', 'NotAllowedError');
      return (c.stream = tela.captureStream(5));
    };
  });
const cameraApagada = (page) => page.evaluate(() => window.aCamera.stream.getTracks().every((t) => t.readyState === 'ended'));

export default async function roteiroDestilado({ nav, base, ok, foto, larguras }) {
  const { conferir, esc, mostra, foi, naoDiz, irA, abrir, fim, fotosDe } = passosDasCompras({ nav, base, ok, foto });
  const NO_RECEBIMENTO = ['/operacao?aba=recebimento', '#recebimento-titulo'];
  const NOS_PRODUTOS = ['/operacao?aba=produtos', `button[aria-label="Movimentações de ${SUSPEITO.nome}"]`];
  const abrirEm = (w, S, [caminho, espera], token = PRESIDENTE) => abrir(w, { S, token, caminho, espera });

  async function conferirOPedido(page, ...itens) {
    await botao(page.locator('main'), `Conferir: o pedido ${PEDIDO.nome}`).click();
    const d = painel(page, `Conferir e receber: ${PEDIDO.nome}`);
    await d.waitFor({ state: 'visible', timeout: 8000 });
    for (const it of itens) await recebido(d, it).check();
    return d;
  }
  /** O diálogo da nota avulsa: com a bebida ele tem campos, e deixa de ser um aviso. */
  async function confirmarANota(page) {
    await botao(page.locator('main'), `Confirmar: Nota ${NOTA.notaRef} de ${NOTA.fornecedorNome}`).click();
    const d = painel(page, 'Confirmar o recebimento');
    await daBebida(d, GIN_DA_NOTA).waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }
  async function desconfiar(page, qual = SUSPEITO) {
    await botao(page.locator('main'), `Desconfiei desta bebida: ${qual.nome}`).click();
    const g = painel(page, `Desconfiei desta bebida: ${qual.nome}`);
    await g.getByRole('heading', { name: 'O que já está junto', exact: true }).waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  /** A nota mostra de onde a bebida veio, e a tela nunca passa disso. */
  const semVeredito = (loc, rotulo) => naoDiz(loc, ['adulterad', 'falsificad', 'é segura para', 'pode vender', 'pode servir'], rotulo);

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const S = doEstoque({ ligado: true });
    const t = await abrirEm(w, S, NO_RECEBIMENTO);
    const { page, main } = t;
    const tirar = fotosDe(w, page);
    const peca = async (loc, trechos, rotulo) => {
      await mostra(loc, trechos, `${w}: ${rotulo}`);
      await conferir(page, `${w}: ${rotulo}`, loc);
    };

    // o pedido: sem a nota, com a chave errada, com a nota conferida e com tudo mostrado
    let d = await conferirOPedido(page, GIN);
    const gin = daBebida(d, GIN);
    await peca(
      gin,
      [
        'Falta a nota. Esta entrada não anda', 'Destilado sem a chave de 44 números não entra no estoque.', '0 de 44', 'A chave tem letras', 'Por que desconfiar', 'Preço por garrafa', 'R$ 40,00',
        `50% a menos que na nota de ${diaBr(ENTRADA_DO_PEDIDO.linhas[0].anterior.dia)}: lá foram R$ 80,00`, 'Já vendeu para você', ADEGA.cnpj, 'O item fica como não veio neste pedido',
      ],
      'a bebida sem a nota',
    );
    await tirar('sem-a-nota', w < 700 ? 1900 : 1200);
    await botao(gin, 'Pedir a nota ao vendedor').click();
    const pedir = painel(page, 'Pedir a nota ao vendedor?');
    await peca(pedir, ['A mensagem', 'O texto é só copiado. Quem manda é você, pelo contato que já conhece.', 'Copiar o texto'], 'pedir a nota');
    await esc(page, pedir, d, `${w}: pedir a nota`);
    await chave(gin).fill(ERRADA);
    await peca(gin, ['A chave não confere. Leia de novo os 44 números embaixo do código de barras.', '44 de 44'], 'a chave que não confere');
    await chave(gin).fill(CHAVE);
    await peca(
      gin,
      [
        'Nota conferida', `Quem emitiu tem o CNPJ ${ADEGA.cnpj}, o mesmo de Adega Exemplo no cadastro.`, 'As fotos', 'Quem abriu a caixa', 'A orientação é abrir com duas pessoas.',
        'Isto prova de onde a bebida veio. Não diz que ela é segura.', 'Ainda falta a foto do lacre, a foto do rótulo com o lote, o número do lote e as duas pessoas que abriram a caixa.',
      ],
      'a nota conferida',
    );
    ok(await chave(gin).evaluate((el) => el.scrollHeight <= el.clientHeight + 1), `${w}: os 44 números aparecem inteiros, sem rolar o campo`);
    await semVeredito(gin, `${w}: a tela só diz de onde a bebida veio`);
    await botao(d, 'Confirmar recebimento').click();
    await peca(d, ['"Gin da casa": falta a foto do lacre, a foto do rótulo com o lote, o número do lote e as duas pessoas que abriram a caixa.'], 'confirmar com o que falta');
    await mostrarAGarrafa(gin, 'L 0412');
    await d.locator(`#problema-${GIN.id}`).selectOption('danificado');
    await peca(d, ['Está tudo aqui. Confirme o recebimento para dar entrada.', 'Veio com problema?', 'Com a foto, a conversa com o fornecedor fica mais curta.', 'Remover a foto do lacre'], 'tudo mostrado');
    await tirar('com-a-nota', w < 700 ? 3000 : 1700);
    await esc(page, d, null, `${w}: conferir e receber`);

    // a nota avulsa: uma bebida volta, a outra espera a chave
    d = await confirmarANota(page);
    await peca(d, ['3 itens', 'A quantidade recebida entra no estoque', '6 garrafas de Gin da casa', '3 garrafas de Vodca da casa', 'Falta a nota. Esta entrada não anda', 'Não entra no estoque nem na conta. Separe até a coleta. O resto da nota entra.'], 'a nota avulsa');
    await botao(daBebida(d, GIN_DA_NOTA), 'Devolver').click();
    await botao(d, 'Confirmar recebimento').click();
    await peca(d, ['Volta ao vendedor: 6 garrafas de Gin da casa', 'Vou dar entrada com a nota', '"Vodca da casa" é destilado e só entra no estoque com a chave de 44 números da nota.'], 'a bebida que volta');
    await tirar('nota-avulsa', w < 700 ? 1700 : 1100);
    await esc(page, d, null, `${w}: a nota avulsa`);

    // Estoque › Produtos: a marca, a suspeita e a pausa
    await irA(t, ...NOS_PRODUTOS);
    await mostra(main, ['Destilado: só entra com a nota', 'Desconfiei desta bebida', 'Parece destilado: responda no cadastro', 'Parece destilado 1'], `${w}: a lista de produtos`);
    await conferir(page, `${w}: a lista de produtos`, main.locator(`#suspeita-${SUSPEITO.id}`), 'main');
    let g = await desconfiar(page);
    await peca(
      g,
      [
        'Pare de vender esta bebida agora', 'Se alguém bebeu e passou mal, o pronto-socorro vem antes de tudo.', 'Está em 4 produtos do cardápio: Combo da noite, Dose de gin, Gin tônica e Negroni.', 'Já fora do ar: Negroni.',
        'Também sai como complemento: Dose extra de gin.', `É o lote ${ULTIMA.lote}.`, 'Quem liga é você. Os papéis já estão juntos.', 'De qual entrada você desconfia', `Nº ${ULTIMA.nota}`, 'Ana Exemplo e Beto Exemplo',
        `Ana Exemplo, ${diaBr(ULTIMA.dia)} às ${ULTIMA.hora}`, '0,75 garrafa', '9,25 garrafas', 'Isto mostra de onde a bebida veio. Não diz se ela é segura: só uma análise responde isso.', 'Baixar a pasta', 'Pausar os 3 produtos',
      ],
      'a suspeita',
    );
    await semVeredito(g, `${w}: a suspeita não diz o que há na garrafa`);
    await tirar('suspeita', w < 700 ? 2700 : 1700);
    await botao(g, 'Pausar os 3 produtos').click();
    d = painel(page, 'Pausar os 3 produtos?');
    await peca(d, ['Combo da noite: no Regem', 'Dose de gin: no Regem e no totem', 'Gin tônica: no Regem, no iFood e na 99', 'Dose extra de gin é complemento e fica de fora', 'Para voltar a vender, é um por um, em Delivery › Gestão do catálogo.'], 'a pausa');
    await tirar('pausar', w < 700 ? 900 : 800);
    await esc(page, d, g, `${w}: a pausa`);
    await esc(page, g, null, `${w}: a suspeita`);
    g = await desconfiar(page, FECHADO);
    await peca(
      g,
      ['Nenhum produto do cardápio leva esta bebida pela ficha técnica.', 'Nenhuma entrada com a nota guardada', 'Junte você a nota, as fotos da garrafa e a conversa com quem vendeu.', 'No estoque agora: 0 garrafas.'],
      'a suspeita sem nota guardada',
    );
    await esc(page, g, null, `${w}: a suspeita sem nota guardada`);

    // o cadastro: a pergunta, na bebida que contém álcool
    await botao(main, `Editar ${CACHACA.nome}`).click();
    g = painel(page, 'Editar produto');
    await peca(g, ['O nome lembra bebida destilada, e ninguém respondeu. Responda abaixo.', 'É bebida destilada?', 'Sim, é destilada', 'Com o "sim", ela só entra no estoque com a chave da nota'], 'a pergunta no cadastro');
    await tirar('cadastro', w < 700 ? 3700 : 2500);
    await fim(t, `${w}`);
  }

  // ── numa largura, o que cada toque manda ──
  const W = 1280;
  {
    // o pedido inteiro: a chave e as pessoas passam à outra bebida, e a que falta é dita pelo nome
    const S = doEstoque({ ligado: true });
    const t = await abrirEm(W, S, NO_RECEBIMENTO);
    const { page } = t;
    const d = await conferirOPedido(page);
    ok(!(await d.locator('[data-destilado]').count()), 'sem marcar o que chegou, nada se pede');
    await botao(d, 'Marcar todos').click();
    const gin = daBebida(d, GIN);
    const vodca = daBebida(d, VODCA);
    await gin.waitFor({ state: 'visible', timeout: 8000 });
    ok((await d.locator('[data-destilado]').count()) === 2 && vezes(S, ENTRADA) === 1, 'só as duas bebidas pedem a nota, com uma leitura só');
    ok(!(await d.getByLabel('Código do lote de Gin da casa').count()) && (await d.getByLabel('Código do lote de Limão').count()) === 1, 'o lote da bebida é o do rótulo; o do limão segue como sempre');
    await chave(gin).pressSequentially(CHAVE.slice(0, 22));
    ok((await chave(gin).inputValue()) === emGrupos(CHAVE.slice(0, 22)) && (await gin.getAttribute('data-destilado')) === 'semnota', 'a chave se separa de quatro em quatro enquanto a pessoa digita');
    await chave(gin).press('Enter');
    await chave(gin).pressSequentially(CHAVE.slice(22));
    ok(await conferida(gin), 'com os 44 números, a nota confere');
    ok((await chave(vodca).inputValue()) === emGrupos(CHAVE), 'a chave passa à outra bebida do mesmo vendedor');
    ok((await campo(gin, 'Primeira pessoa').inputValue()) === ANA.id, 'a primeira pessoa já é quem está recebendo');
    ok(!(await campo(gin, 'Segunda pessoa').locator('option', { hasText: ANA.nome }).count()), 'e não se escolhe a mesma duas vezes');

    S.perdidas[SUBIR_FOTO] = 1;
    await gin.getByLabel('Pôr a foto do lacre', { exact: true }).setInputFiles(fotoDoVisor('lacre.png'));
    await mostra(gin, ['Sem conexão: a foto não foi enviada. Sem ela, a bebida não entra.'], 'a foto que não subiu é dita, com a consequência');
    await mostrarAGarrafa(gin, '  L 0412  ');
    await mostra(gin, ['Está tudo aqui. Confirme o recebimento para dar entrada.'], 'com tudo mostrado, a bebida está pronta');
    ok((await campo(vodca, 'Segunda pessoa').inputValue()) === BETO.id, 'as duas pessoas passam à outra bebida');
    await botao(d, 'Confirmar recebimento').click();
    await mostra(d, ['"Vodca da casa": falta a foto do lacre, a foto do rótulo com o lote e o número do lote.'], 'a que falta é dita pelo nome');
    ok(!envios(S, RECEBER).length, 'e nada vai à porta');
    await mostrarAGarrafa(vodca, 'V-7');
    await d.locator(`#problema-${LIMAO.id}`).selectOption('danificado');
    await porFoto(d, 'foto de Limão');
    const soltar = segurar(S, RECEBER);
    await botao(d, 'Confirmar recebimento').click();
    ok((await botao(d, 'Recebendo…').isDisabled()) && (await chave(gin).isDisabled()) && !(await botao(gin, 'Devolver').isEnabled()), 'enquanto recebe, nada muda por baixo');
    soltar();
    ok((await avisou(page, 'Compra conferida e recebida — estoque atualizado.')) && (await sumiu(d)), 'recebido, avisa e fecha');
    foi(
      envios(S, RECEBER),
      [
        {
          itens: [
            { compraItemId: GIN.id, qtdRecebida: 6, custoUnitario: 40, destilado: provaCom(1, 'L 0412') },
            { compraItemId: VODCA.id, qtdRecebida: 3, custoUnitario: 60, destilado: provaCom(3, 'V-7') },
            { compraItemId: LIMAO.id, qtdRecebida: 10, custoUnitario: 2, divergencia: 'danificado', fotoRef: guardada(5) },
          ],
        },
      ],
      'cada bebida vai com a prova dela, e o limão com o que veio errado',
    );
    await fim(t, 'o pedido inteiro');
  }
  {
    // alguém marcou a bebida com o recebimento aberto, com as compras desligadas
    const S = doEstoque({ pedido: { ...PEDIDO, itens: PEDIDO.itens.map((i) => ({ ...i, destilado: false })) } });
    const t = await abrirEm(W, S, NO_RECEBIMENTO);
    const { page } = t;
    const d = await conferirOPedido(page);
    await botao(d, 'Marcar todos').click();
    ok(!(await d.locator('[data-destilado]').count()) && !vezes(S, ENTRADA) && !(await d.getByText('Veio com problema?').count()), 'sem bebida marcada e sem as compras, a tela é a de sempre');
    S.recusas[RECEBER] = [RECUSA('recusa · sem a nota')];
    await botao(d, 'Confirmar recebimento').click();
    await mostra(d, [T['recusa · sem a nota'].message], 'a recusa do servidor é dita');
    ok(await ate(async () => (await d.locator('[data-destilado="semnota"]').count()) === 2), 'e a tela lê de novo e mostra o que falta em cada uma');
    await botao(daBebida(d, GIN), 'Devolver').click();
    ok(await avisou(page, '6 garrafas de Gin da casa fora deste recebimento. Separe até a coleta.'), 'devolver tira a bebida do recebimento');
    ok((await focoEm(page, `recebido-${GIN.id}`)) && !(await recebido(d, GIN).isChecked()), 'o item fica sem marcar, com o foco nele');
    await botao(daBebida(d, VODCA), 'Devolver').click();
    await botao(d, 'Confirmar recebimento').click();
    ok((await avisou(page, 'Compra conferida e recebida — estoque atualizado.')) && (await sumiu(d)), 'o resto do pedido entra');
    foi(
      envios(S, RECEBER).at(-1),
      { itens: [{ compraItemId: GIN.id, qtdRecebida: 0 }, { compraItemId: VODCA.id, qtdRecebida: 0 }, { compraItemId: LIMAO.id, qtdRecebida: 10, custoUnitario: 2 }] },
      'as que voltam vão como não vieram, e o limão entra',
    );
    await fim(t, 'a bebida marcada com a tela aberta');
  }
  {
    // de quem é a nota: o cadastro de quem vendeu, o CNPJ com letras e o que está em branco
    const S = doEstoque({ ligado: true });
    const t = await abrirEm(W, S, NO_RECEBIMENTO);
    const { page } = t;
    const d = await conferirOPedido(page, GIN);
    const gin = daBebida(d, GIN);
    const deOnde = (f) => d.locator(`#de-onde-${GIN.id}`).selectOption(f.id);
    await chave(gin).fill(CHAVE);
    await mostra(gin, [`Quem emitiu tem o CNPJ ${ADEGA.cnpj}, o mesmo de Adega Exemplo no cadastro.`], 'a nota do fornecedor do pedido');
    await deOnde(EMPORIO);
    await mostra(
      gin,
      ['A chave confere, mas olhe quem emitiu', `Quem emitiu tem o CNPJ ${ADEGA.cnpj}, e o de Empório Exemplo no cadastro é ${EMPORIO.cnpj}. Confirme com o vendedor antes de dar entrada.`],
      'a nota de outro CNPJ é dita, com os dois números',
    );
    const letras = botao(gin, 'A chave tem letras');
    await letras.click();
    ok((await letras.getAttribute('aria-pressed')) === 'true' && (await chave(gin).getAttribute('inputmode')) === 'text' && (await focoEm(page, `bebida-${GIN.id}-chave`)), 'o teclado passa a ter letras, com o foco no campo');
    await chave(gin).fill(`NFe${COM_LETRAS.toLowerCase()}`);
    ok((await chave(gin).inputValue()) === emGrupos(COM_LETRAS), 'a chave colada perde o que não é dela, e as letras de dentro ficam');
    await mostra(gin, ['Nota conferida', `Quem emitiu tem o CNPJ ${EMPORIO.cnpj}, o mesmo de Empório Exemplo no cadastro.`], 'a de quem tem o CNPJ com letras confere');
    await deOnde(SEM_CNPJ);
    await mostra(gin, [`Quem emitiu tem o CNPJ ${EMPORIO.cnpj}. O cadastro de Depósito Exemplo não tem CNPJ para comparar.`, 'Não informou'], 'o cadastro sem o CNPJ é dito');
    await chave(gin).fill(CHAVE.slice(0, 40));
    ok((await gin.getAttribute('data-destilado')) === 'semnota' && !(await gin.getByRole('alert').count()), 'a chave pela metade ainda não é erro');
    await fim(t, 'de quem é a nota');
  }
  {
    // a câmera: o QR Code, o que não é chave, a que não abre, e apagada sempre que não se usa
    const S = doEstoque();
    const t = await abrirEm(W, S, NO_RECEBIMENTO);
    const { page } = t;
    let d = await conferirOPedido(page, GIN);
    let gin = daBebida(d, GIN);
    await chave(gin).waitFor({ state: 'visible', timeout: 8000 });
    ok(!(await botao(gin, 'Ler com a câmera').count()), 'sem leitor no navegador, não se oferece a câmera');
    await esc(page, d, null, 'o pedido sem a câmera');
    await comCamera(page);
    d = await conferirOPedido(page, GIN);
    gin = daBebida(d, GIN);
    await botao(gin, 'Ler com a câmera').click();
    await mostra(gin, ['Aponte para o código de barras da nota, ou para o QR Code do cupom.', 'Fechar a câmera'], 'a câmera aberta diz para onde apontar');
    ok(await gin.locator('video').isVisible(), 'e a imagem dela aparece');
    await page.evaluate(() => (window.aCamera.ve = ['7891234567895']));
    await dormir(900);
    ok((await chave(gin).inputValue()) === '' && !(await cameraApagada(page)), 'o código de barras da garrafa não é a chave');
    await page.evaluate((c) => (window.aCamera.ve = ['7891234567895', `https://nota.exemplo.test/qrcode?p=${c}|2|1|1|AB12`]), CHAVE);
    ok((await conferida(gin)) && (await chave(gin).inputValue()) === emGrupos(CHAVE), 'o QR Code do cupom traz a chave');
    ok((await focoEm(page, `bebida-${GIN.id}-faixa`)) && (await cameraApagada(page)), 'o foco vai ao resultado, e a câmera se apaga');
    await page.evaluate(() => (window.aCamera.ve = []));
    await botao(gin, 'Ler com a câmera').click();
    await botao(gin, 'Fechar a câmera').click();
    ok((await cameraApagada(page)) && !(await gin.locator('video').isVisible()), 'fechar apaga a câmera');
    await botao(gin, 'Ler com a câmera').click();
    await botao(gin, 'Fechar a câmera').waitFor({ state: 'visible', timeout: 8000 });
    await esc(page, d, null, 'o pedido com a câmera aberta');
    ok(await cameraApagada(page), 'sair da tela também');
    d = await conferirOPedido(page, GIN);
    gin = daBebida(d, GIN);
    await page.evaluate(() => (window.aCamera.nega = true));
    await botao(gin, 'Ler com a câmera').click();
    await mostra(gin, ['Não consegui abrir a câmera. Libere a câmera para o Regem no navegador, ou digite a chave.'], 'a câmera que não abre é dita, com a saída');
    await fim(t, 'a câmera');
  }
  {
    // a leitura que falhou, e o servidor da loja de uma versão antiga
    const S = doEstoque({ falhas: { [ENTRADA]: 1 } });
    const t = await abrirEm(W, S, NO_RECEBIMENTO);
    const { page } = t;
    let d = await conferirOPedido(page, GIN, LIMAO);
    await mostra(d, ['Não consegui abrir a conferência da bebida.', 'Tentar de novo'], 'a leitura que falhou é dita, no lugar da bebida');
    await botao(d, 'Tentar de novo').click();
    await mostra(daBebida(d, GIN), ['Falta a nota. Esta entrada não anda'], 'tentar de novo traz a conferência');
    await esc(page, d, null, 'a leitura que falhou');

    S.recusas[ENTRADA] = [{ status: 404, code: 'NOT_FOUND', message: 'Cannot GET /api/v1/estoque/destilados/entrada' }];
    await botao(page.locator('main'), `Confirmar: Nota ${NOTA.notaRef} de ${NOTA.fornecedorNome}`).click();
    d = alerta(page, 'Confirmar o recebimento');
    await d.waitFor({ state: 'visible', timeout: 8000 });
    ok(await ate(() => vezes(S, ENTRADA) === 3), 'a nota avulsa pergunta se há bebida');
    await botao(d, 'Confirmar recebimento').click();
    ok((await avisou(page, 'Recebimento confirmado')) && (await sumiu(d)), 'o servidor de versão antiga confirma como sempre');
    foi(envios(S, CONFIRMAR), [{}], 'sem nada a mais no corpo');
    await fim(t, 'a leitura que falhou');
  }
  {
    // a nota avulsa: uma volta, a outra entra
    const S = doEstoque();
    const t = await abrirEm(W, S, NO_RECEBIMENTO);
    const { page, main } = t;
    let d = await confirmarANota(page);
    const gin = daBebida(d, GIN_DA_NOTA);
    const vodca = daBebida(d, VODCA_DA_NOTA);
    await botao(gin, 'Devolver').click();
    ok(await focoEm(page, `bebida-${GIN_DA_NOTA.linhaId}-volta`), 'devolver leva o foco ao que ficou no lugar');
    await botao(d, 'Vou dar entrada com a nota').click();
    ok((await focoEm(page, `bebida-${GIN_DA_NOTA.linhaId}-faixa`)) && (await gin.count()) === 1, 'dá para desistir de devolver');
    await botao(gin, 'Devolver').click();
    await chave(vodca).fill(CHAVE);
    await mostrarAGarrafa(vodca, 'V-7');
    S.recusas[CONFIRMAR] = [RECUSA('recusa · a nota já entrou')];
    await botao(d, 'Confirmar recebimento').click();
    await mostra(d, [T['recusa · a nota já entrou'].message], 'a nota que já entrou é recusada no próprio diálogo');
    await campo(vodca, 'Lote').fill('V-8');
    ok(await ate(async () => !(await d.textContent()).includes('Esta nota já deu entrada')), 'mexer na bebida tira a recusa de antes');
    await botao(d, 'Confirmar recebimento').click();
    ok((await avisou(page, 'Recebimento confirmado: 2 entradas no estoque. Deixe separado o que volta ao vendedor.')) && (await sumiu(d)), 'confirmada, diz o que entrou e o que volta');
    foi(
      envios(S, CONFIRMAR).at(-1),
      { destilados: [{ linhaId: GIN_DA_NOTA.linhaId, devolver: true, chave: CHAVE }, { linhaId: VODCA_DA_NOTA.linhaId, ...provaCom(1, 'V-8') }] },
      'a que volta leva a chave da nota que a cobrou, e a outra a prova dela',
    );
    await semAvisos(page);
    await botao(main, `Ver: Nota ${NOTA.notaRef} de ${NOTA.fornecedorNome}`).click();
    d = page.getByRole('dialog');
    await mostra(d, ['Voltou ao vendedor, sem entrar no estoque: 6 garrafas.', 'não veio'], 'o que voltou fica escrito na nota');
    await conferir(page, 'a nota com a bebida que voltou', d);
    await fim(t, 'a nota avulsa');

    // sem bebida na nota, é a pergunta de sempre
    const Ss = doEstoque({ entradas: { recebimento: { ...ENTRADA_DA_NOTA, linhas: [] } } });
    const ts = await abrirEm(W, Ss, NO_RECEBIMENTO);
    await botao(ts.main, `Confirmar: Nota ${NOTA.notaRef} de ${NOTA.fornecedorNome}`).click();
    const ds = alerta(ts.page, 'Confirmar o recebimento');
    await botao(ds, 'Confirmar recebimento').click();
    ok(await sumiu(ds), 'a nota sem bebida confirma num toque');
    foi(envios(Ss, CONFIRMAR), [{}], 'e não manda nada a mais');
    await fim(ts, 'a nota sem bebida');
  }
  {
    // a suspeita: a entrada escolhida, a pausa, o canal que não se leu e a resposta que se perdeu
    const S = doEstoque({ falhas: { [NO_IFOOD]: 1 } });
    const t = await abrirEm(W, S, NOS_PRODUTOS);
    const { page } = t;
    const g = await desconfiar(page);
    await mostra(g, ['Não deu para ler agora se o iFood está ligado.'], 'o canal que não se leu é dito');
    await botao(g, 'Pausar os 3 produtos').click();
    let d = painel(page, 'Pausar os 3 produtos?');
    await mostra(d, ['Gin tônica: no Regem e na 99', 'Esta pausa não chega lá. Confira também no aplicativo.'], 'e a pausa diz que não chega lá');
    await botao(d, 'Voltar').click();
    ok((await sumiu(d)) && !envios(S, PAUSAR).length, 'voltar não pausa nada');
    await botao(g, 'Ler de novo').click();
    ok(await ate(async () => !(await g.textContent()).includes('Não deu para ler agora')), 'ler de novo resolve');

    await campo(g, 'De qual entrada você desconfia').selectOption(DE_ANTES.id);
    await mostra(g, [`Nº ${DE_ANTES.nota}`, `É o lote ${DE_ANTES.lote}.`, emGrupos(DE_ANTES.chave)], 'trocar a entrada troca a nota, o lote e as fotos');
    ok(S.pedidos.at(-1) === `GET /estoque/destilados/${SUSPEITO.id}?entrada=${DE_ANTES.id}`, 'com a leitura daquela entrada');
    await botao(g, 'Ver a foto do lacre').click();
    await esc(page, painel(page, 'Foto do lacre'), g, 'a foto do lacre');

    await botao(g, 'Pausar os 3 produtos').click();
    d = painel(page, 'Pausar os 3 produtos?');
    S.recusas[PAUSAR] = [{ status: 404, code: 'PRODUTO_NAO_ENCONTRADO', message: 'Um dos produtos saiu do cardápio. Nada foi pausado.' }];
    await botao(d, 'Pausar').click();
    await mostra(d, ['Um dos produtos saiu do cardápio. Nada foi pausado.'], 'a recusa fica no diálogo');
    S.perdidas[PAUSAR] = 1;
    await botao(d, 'Pausar').click();
    ok(await sumiu(d), 'sem a resposta, o diálogo fecha');
    await mostra(g, ['A resposta não chegou. Confira em "Tirar do bar e do cardápio" como ficou, antes de tentar de novo.'], 'e a gaveta diz o que conferir');
    await botao(g, 'Pausar os 3 produtos').click();
    await botao(d, 'Pausar').click();
    ok(await avisou(page, '3 produtos saíram do ar.'), 'a pausa diz quantos saíram');
    foi(
      envios(S, PAUSAR),
      Array(3).fill({ produtos: [{ id: COMBO.id, canais: ['regem'] }, { id: DOSE.id, canais: ['regem', 'gogem'] }, { id: TONICA.id, canais: ['regem', 'ifood', '99food'] }] }),
      'cada produto vai com os canais dele, e o que já estava pausado fica de fora',
    );
    await mostra(g, ['Tudo já está fora do ar.'], 'e a gaveta mostra como ficou');
    ok(!(await g.getByRole('button', { name: /^Pausar/ }).count()), 'sem nada a pausar, sem o botão');
    await semAvisos(page);

    // a pasta em PDF, com a sessão, da entrada escolhida
    const pastas = [];
    let daPasta = (route) => route.abort('connectionreset');
    await page.route('**/estoque/destilados/*/pasta**', (route) => {
      pastas.push([new URL(route.request().url()).search, !!route.request().headers().authorization]);
      return daPasta(route);
    });
    await botao(g, 'Baixar a pasta').click();
    await mostra(g, ['Sem conexão com o servidor. Verifique a internet.'], 'a pasta que não desceu é dita');
    daPasta = (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'content-disposition': 'attachment; filename="bebida-separada-2027-01-12.pdf"', 'access-control-expose-headers': 'Content-Disposition' },
        body: '%PDF-1.4',
      });
    const [desceu] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), botao(g, 'Baixar a pasta').click()]);
    ok(desceu.suggestedFilename() === 'bebida-separada-2027-01-12.pdf' && (await avisou(page, 'Baixando a pasta com a nota, as fotos e as vendas.')), 'a pasta desce com o nome que o servidor deu');
    foi(pastas, Array(2).fill([`?entrada=${DE_ANTES.id}`, true]), 'é a da entrada escolhida, com a sessão');
    await fim(t, 'a suspeita');

    // a gaveta que não abriu mostra os passos assim mesmo
    const tf = await abrirEm(W, doEstoque({ falhas: { [DESCONFIAR]: 1 } }), NOS_PRODUTOS);
    await botao(tf.main, `Desconfiei desta bebida: ${SUSPEITO.nome}`).click();
    const gf = painel(tf.page, `Desconfiei desta bebida: ${SUSPEITO.nome}`);
    await mostra(gf, ['Não consegui abrir agora o que está guardado desta bebida.', 'Pare de vender esta bebida agora', 'Separar o lote com a etiqueta "não usar"', 'Tentar de novo'], 'sem a leitura, o que fazer agora continua na tela');
    await botao(gf, 'Tentar de novo').click();
    await mostra(gf, ['O que já está junto', `Nº ${ULTIMA.nota}`], 'e tentar de novo traz o resto');
    await fim(tf, 'a suspeita que não abriu');
  }
  {
    // a marca no cadastro: só a resposta vai, e só na bebida que contém álcool
    const S = doEstoque();
    const t = await abrirEm(W, S, NOS_PRODUTOS);
    const { page, main } = t;
    const parecem = main.getByRole('button', { name: /^Parece destilado/ });
    ok((await quantos(parecem)) === 1, 'o filtro conta quem ficou sem resposta');
    await parecem.click();
    ok(await ate(async () => (await main.getByRole('button', { name: /^Editar / }).count()) === 1), 'e mostra só esses');
    await botao(main, `Editar ${CACHACA.nome}`).click();
    const g = painel(page, 'Editar produto');
    const pergunta = g.getByRole('radiogroup', { name: 'É bebida destilada?', exact: true });
    const alcool = g.getByRole('radiogroup', { name: 'Contém álcool?', exact: true });
    await alcool.getByLabel('Não contém').check();
    ok(!(await pergunta.count()), 'sem álcool, não há o que perguntar');
    await alcool.getByLabel('Sim, contém').check();
    await pergunta.getByLabel('Sim, é destilada').check();
    ok(!(await g.getByText('O nome lembra bebida destilada').count()), 'respondida, a dica sai');
    await g.getByRole('button', { name: /^Salvar/ }).click();
    ok((await ate(() => envios(S, MUDAR_PRODUTO).length === 1)) && (await sumiu(g)), 'salvar guarda a resposta');
    const [{ destilado, alcool: mandou, alergenos }] = envios(S, MUDAR_PRODUTO);
    foi({ destilado, mandou, alergenos }, { destilado: 'sim' }, 'do rótulo, vai só o que mudou');
    await mostra(main, ['Nenhum produto com esses filtros.', 'Parece destilado 0'], 'respondida a última, ninguém mais espera resposta');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await main.getByText('Destilado: só entra com a nota', { exact: true }).count()) === 3), 'e a lista já mostra a marca também nela');
    ok(!(await parecem.count()), 'sem ninguém para responder, o filtro sai da tela');
    await fim(t, 'a marca no cadastro');
  }

  // ── quem vê o quê ──
  {
    // quem confere sem ver valores não recebe nenhum: nem o de hoje, nem o da última nota
    const semCusto = (l) => ({ ...l, custo: null, anterior: null });
    const S = doEstoque({
      pedido: { ...PEDIDO, itens: PEDIDO.itens.map((i) => ({ ...i, custoUnitario: null })) },
      entradas: { compra: { ...ENTRADA_DO_PEDIDO, linhas: ENTRADA_DO_PEDIDO.linhas.map(semCusto) } },
    });
    const t = await abrirEm(W, S, NO_RECEBIMENTO, daLoja('supervisao'));
    const d = await conferirOPedido(t.page, GIN);
    await mostra(daBebida(d, GIN), ['De onde ela veio', 'Já vendeu para você'], 'sem os valores, sobra de onde ela veio');
    await naoDiz(daBebida(d, GIN), ['R$', 'Preço por'], 'e nenhum número em reais');
    await fim(t, 'quem confere sem ver valores');
  }
  {
    // quem não cuida do cardápio vê a suspeita e não pausa; quem é da equipe não abre a suspeita
    const S = doEstoque();
    const t = await abrirEm(W, S, NOS_PRODUTOS, daLoja('supervisao', { ...PERM, ver_financeiro: false }));
    const g = await desconfiar(t.page);
    await mostra(g, ['Quem pausa é quem cuida do cardápio, em Delivery › Gestão do catálogo.', 'Baixar a pasta'], 'quem não mexe no cardápio lê quem pausa');
    ok(!(await g.getByRole('button', { name: /^Pausar/ }).count()) && !vezes(S, NO_IFOOD), 'sem o botão, e sem perguntar dos canais');
    await fim(t, 'a suspeita de quem não cuida do cardápio');

    const te = await abrirEm(W, doEstoque(), NOS_PRODUTOS, daLoja('execucao', { estoque: { ver: true } }));
    await mostra(te.main, ['Destilado: só entra com a nota'], 'a equipe vê a marca');
    ok(!(await te.main.getByRole('button', { name: /^Desconfiei/ }).count()) && !(await te.main.getByRole('button', { name: /^Parece destilado/ }).count()), 'e não abre a suspeita nem responde o cadastro');
    await fim(te, 'a lista de quem é da equipe');
  }
}
