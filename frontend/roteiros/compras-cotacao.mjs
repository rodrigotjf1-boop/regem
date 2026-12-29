// Roteiro de tela — A COTAÇÃO (mig 623 — `mockups/regem-compras-e-fornecedores.html`, "Preços e cotação"; CF-9 e CF-10): em Estoque ›
// Preços, perguntar o preço de um insumo a até três fornecedores com o mesmo texto, anotar o que cada um respondeu, comparar pelo total
// com o frete e deixar o pedido pronto com quem a pessoa escolher. O servidor simulado e os passos comuns estão em `compras-simuladas.mjs`.
//
//  • Em cada largura, com CADA peça ABERTA: pedir a cotação (o que falta, o fornecedor novo, os três escolhidos), conferir e mandar, a
//    cotação em cada situação, anotar o preço, fazer o pedido, encerrar, as cotações abertas em cima da lista e o pedido que veio dela.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); uma cotação só por toque, mesmo com a rede que cai (V149); o que o
//    fornecedor escreveu só entra nos campos, e nada se guarda sem a pessoa; o que mudou no meio aparece antes de gravar (V141); e o que
//    cada perfil vê e pode.
import { umaLinha } from './comum.mjs';
import { alerta, ate, avisou, botao, painel, semAvisos, sumiu } from './medidas.mjs';
import {
  ANOTAR, C, COTACAO, COTACOES, COTAR, E, ENCERRAR, ENVIAR, FORNECEDOR, LER_PIN, LER_RESPOSTA, NORTE, P, PEDIR_COM, PERM, PIN, PREPARAR, PREVIA,
  RESOLVER, RESPOSTA, SEM_VALORES, aba, campo, daLoja, envios, focoNaFaixa, focoNo, fraseDe, oPin, passosDasCompras, segurar, servidor, vezes,
} from './compras-simuladas.mjs';

const LOJA = C.criada.loja;
const PRODUTO = C.criada.produto;
const TITULO = C.criada.titulo;
const [MESA, IRMAOS, QUEIJOS] = C.criada.fornecedores;
const OS_TRES = [MESA, IRMAOS, QUEIJOS];
const nomeDe = (f) => f.fornecedor.nome;
const ABA = { caminho: '/operacao?aba=precos', espera: '#precos-titulo' };
/** As opções das listas que não são um nome do cadastro. */
const CADASTRAR = '*novo';
const OUTRA_EMBALAGEM = '*outra';
const NOVO = '00000000-0000-4000-8000-0000000000f1';
const MARCA_DO_TOQUE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const OS_CAMPOS = ['Preço', 'Preço por', 'Frete', 'Chega em', 'Prazo para pagar, em dias'];

/** A lista das abertas, com o andamento de agora. */
const naLista = (andamento) => ({ cotacoes: C.lista.cotacoes.map((c) => ({ ...c, andamento })) });
const ABERTA = naLista('0 de 3 com preço');
/** A mesma cotação, com um dos fornecedores de outro jeito. */
const comOutro = (c, { numero }, mudou) => ({ ...c, fornecedores: c.fornecedores.map((f) => (f.numero === numero ? { ...f, ...mudou(f) } : f)) });
const comEnvio = ({ envio }, { situacao, selo, frase, podeResolver, podeMarcar }) => ({ situacao: 'por_mandar', envio: { ...envio, situacao, selo, frase, podeResolver, podeMarcar } });
const NAO_SE_SABE = comOutro(C.esperando, MESA, (f) => comEnvio(f, E['mandado · não sei'].envios[0]));
const SAINDO = { ...C.esperando, faixa: null, fornecedores: C.esperando.fornecedores.map((f) => ({ ...f, ...comEnvio(f, E['mandado · ainda mandando'].envios[0]) })) };
const SEM_O_DIA = comOutro(C['comparação'], IRMAOS, ({ preco }) => ({ preco: { ...preco, chegaEm: null, chega: null, atraso: null, aTempo: null } }));
const ENCERRADA = { ...C.encerrada, id: C.criada.id, titulo: TITULO, produto: PRODUTO, fornecedores: C.criada.fornecedores };
/** Nenhum dos três tem por onde receber: o que a gravação diz de um vale para todos. */
const { canal, para, quem, onde, impede } = C['previa · um sem canal'].mensagens.find((m) => !m.canal);
const NINGUEM_RECEBE = { ...C.previa, mensagens: C.previa.mensagens.map((m) => ({ ...m, canal, para, quem, onde, impede })) };

const daCotacao = (mudou = {}) =>
  servidor({
    loja: LOJA,
    preparar: C.preparar,
    previa: C.previa,
    cotacao: C.criada,
    lida: C.lida,
    respostas: {
      [LER_PIN]: E.pin,
      [PREPARAR]: ({ S }) => S.preparar,
      [COTAR]: ({ S }) => {
        S.cotacoes = ABERTA;
        return (S.cotacao = C.criada);
      },
      [COTACAO]: ({ S }) => S.cotacao,
      [PREVIA]: ({ S, corpo }) => (corpo.itens.length === 3 ? S.previa : C['previa · os outros dois']),
      [ENVIAR]: ({ S, corpo }) => {
        S.cotacao = C.esperando;
        return { ...C.mandadas, envios: C.mandadas.envios.filter((e) => corpo.itens.some((i) => i.id === e.rascunhoId)) };
      },
      [LER_RESPOSTA]: ({ S }) => S.lida,
      [ANOTAR]: ({ S }) => {
        S.cotacoes = naLista('1 de 3 com preço');
        return (S.cotacao = C.anotada);
      },
      [PEDIR_COM]: ({ S }) => {
        Object.assign(S, { cotacao: C['virou pedido'], cotacoes: C['lista · vazia'] });
        return C.pediu;
      },
      [ENCERRAR]: ({ S }) => {
        S.cotacoes = C['lista · vazia'];
        return (S.cotacao = ENCERRADA);
      },
      [FORNECEDOR]: ({ corpo: { chave: _, ...ficha } }) => ({ ...P.fornecedores[0], ...ficha, id: NOVO }),
    },
    ...mudou,
  });

const aGaveta = (page) => painel(page, `Cotação: ${TITULO}`);
const oCotar = (page) => page.getByRole('dialog').filter({ has: page.locator('[data-cotar]') });
const aFicha = (d) => d.getByRole('group', { name: 'Fornecedor novo', exact: true });
const caixa = (d, f) => d.getByRole('checkbox', { name: new RegExp(`^${nomeDe(f)}`) });
const marcados = (d) => d.getByRole('checkbox', { checked: true }).evaluateAll((l) => l.map((x) => x.labels[0].querySelector('span')?.firstChild?.textContent ?? ''));
const outroFornecedor = (d) => campo(d, 'Outro fornecedor');
const osValores = (d) => Promise.all(OS_CAMPOS.map((x) => campo(d, x).inputValue()));
const semChave = ({ chave, ...corpo }) => corpo;

export default async function roteiroComprasCotacao({ nav, base, ok, foto, larguras }) {
  const { conferir, esc, mostra, foi, abrir, fim, deNovo, abrirPedido, abrirPreco, tocarEmMandar, fotosDe } = passosDasCompras({ nav, base, ok, foto });

  /** Da gaveta do insumo ao diálogo, já no passo dele. */
  async function pedirCotacao(page, passo = 'nova', gaveta = null) {
    const g = gaveta ?? (await abrirPreco(page, 'Muçarela'));
    await botao(g, 'Pedir cotação').click();
    if (!(await ate(() => page.locator(`[data-cotar="${passo}"]`).isVisible(), 8000)))
      throw new Error(`"Pedir cotação" não chegou em "${passo}": ${umaLinha(await oCotar(page).innerText().catch(() => 'sem o diálogo'), 300)}`);
    return { g, d: oCotar(page) };
  }
  async function naGaveta(page) {
    const g = aGaveta(page);
    await g.locator('[data-cotacao]').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }
  async function abrirDaLista(page) {
    await page.getByRole('group', { name: 'Uma cotação aberta', exact: true }).getByRole('button').click();
    return naGaveta(page);
  }
  /** A mesma cotação, aberta de novo como ela está agora. */
  async function reabrir({ page, S }, c) {
    Object.assign(S, { cotacao: c, cotacoes: ABERTA });
    if (await aGaveta(page).count()) {
      await page.keyboard.press('Escape');
      await sumiu(aGaveta(page));
    }
    // A lista pode estar sem ela, se a última que se viu já tinha fechado.
    if (!(await page.getByRole('group', { name: 'Uma cotação aberta', exact: true }).count())) await deNovo({ page, S }, 'Preços', {});
    return abrirDaLista(page);
  }
  async function anotar(page, g, f, rotulo = 'Anotar o preço') {
    await botao(g, `${rotulo}: ${nomeDe(f)}`).click();
    const d = painel(page, `O preço de ${nomeDe(f)}`);
    await d.locator('[data-anotar]').waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }
  async function pedirCom(page, g, f) {
    await botao(g, `Pedir com ${nomeDe(f)}`).click();
    const d = painel(page, `Fazer o pedido com ${nomeDe(f)}?`);
    await d.locator('[data-pedir-com]').waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const S = daCotacao();
    const t = await abrir(w, { S, ...ABA });
    const { page, main } = t;
    const tirar = fotosDe(w, page);
    /** A peça aberta, com o que ela diz e inteira na tela. */
    const peca = async (loc, trechos, rotulo) => {
      await mostra(loc, trechos, `${w}: ${rotulo}`);
      await conferir(page, `${w}: ${rotulo}`, loc);
    };

    // perguntar o preço: quanto, a quem, e o que falta
    await mostra(main, ['Nenhuma cotação aberta. Para pedir uma, abra um insumo na lista.'], `${w}: sem cotação, a aba diz por onde começar`);
    let { g, d } = await pedirCotacao(page);
    await peca(
      d,
      ['Pedir cotação de Muçarela?', 'Vai um texto igual para cada um. Nada sai agora: você confere antes de mandar.', 'É o que está no pedido pronto nº 6. Acaba em quinta, 14/01.', 'A quem perguntar, até 3', 'Nenhum outro fornecedor de Muçarela no cadastro. Indique um, e o texto sai pronto.', 'O de sempre', 'Outro fornecedor'],
      'pedir cotação',
    );
    await campo(d, 'Quanto você precisa').fill('');
    await caixa(d, MESA).uncheck();
    await botao(d, 'Escrever o texto').click();
    await peca(d, ['Escreva quanto você precisa.', 'Escolha ao menos um fornecedor.'], 'o que falta para escrever o texto');
    await campo(d, 'Quanto você precisa').fill('40');
    await caixa(d, MESA).check();
    await outroFornecedor(d).selectOption(CADASTRAR);
    await botao(aFicha(d), 'Cadastrar').click();
    await peca(d, ['Fornecedor novo', 'Sem o e-mail nem o WhatsApp, a mensagem não tem para onde ir.', 'Escreva o nome do fornecedor.'], 'o fornecedor novo cadastrado ali');
    await botao(aFicha(d), 'Cancelar').click();
    for (const f of [IRMAOS, QUEIJOS]) await outroFornecedor(d).selectOption({ label: nomeDe(f) });
    await peca(d, [nomeDe(MESA), nomeDe(IRMAOS), nomeDe(QUEIJOS), 'Você escolheu agora', 'Já são 3. Para trocar, desmarque um.'], 'os três escolhidos');
    await tirar('cotar', w < 700 ? 1100 : undefined);

    // o texto pronto, conferir e mandar
    await botao(d, 'Escrever o texto').click();
    g = await naGaveta(page);
    await peca(g, ['Centro · Aberta', 'Vale até 27/01', 'O texto está pronto. Para mandar, digite "enviar 7, 8 e 9".', 'O de sempre', 'Nunca vendeu para você', 'Falta mandar'], 'o texto pronto, e nada mandado');
    d = await tocarEmMandar(page, g);
    await peca(
      d,
      ['Mandar a cotação para 3 fornecedores?', 'Sônia, por e-mail', 'mesa@exemplo.test', 'Rute, por e-mail', 'Élcio, por e-mail', 'A mensagem, igual para os 3', 'Preciso de 40 kg de Muçarela.', 'Para mandar, digite enviar 7, 8 e 9', 'Laticínios Dois Irmãos e Queijos da Serra ainda não entregaram nada a você. Confira o contato antes de mandar.'],
      'conferir a cotação antes de mandar',
    );
    await tirar('mandar-a-cotacao', w < 700 ? 1500 : 1200);
    await fraseDe(d, '7, 8 e 9').fill('enviar 7, 8 e 9');
    await oPin(d).fill(PIN);
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandadas 3 mensagens. Acompanhe as respostas na cotação.'), `${w}: mandar avisa`);
    await semAvisos(page);
    await peca(g, ['Faltam 3 respostas', 'Ainda não respondeu', 'As mensagens', 'Esperando a resposta'], 'mandada, à espera das respostas');
    await g.locator('details > summary').first().click();
    await peca(g, ['Sônia, por e-mail', 'Ver a mensagem', 'Ele respondeu'], 'a mensagem de um deles aberta');

    // a mensagem que não se sabe se foi, e quem não tem por onde receber
    g = await reabrir(t, NAO_SE_SABE);
    await peca(g, ['Não sei se foi', 'a resposta do envio se perdeu no caminho', 'Ele recebeu', 'Não chegou'], 'a mensagem que não se sabe se foi já vem aberta');
    S.previa = C['previa · um sem canal'];
    g = await reabrir(t, C.criada);
    d = await tocarEmMandar(page, g);
    await peca(d, ['Mandar a cotação para 2 fornecedores?', 'Não vai para Laticínios Dois Irmãos.', 'Falta o e-mail dele em Cadastros › Fornecedores.', 'A loja não tem um WhatsApp ligado ao Regem.', 'Para mandar, digite enviar 7 e 9'], 'um deles sem por onde receber');
    await esc(page, d, g, `${w}: um deles sem por onde receber`);
    S.previa = NINGUEM_RECEBE;
    d = await tocarEmMandar(page, g);
    await peca(d, ['Não dá para mandar pelo Regem.', 'Laticínios Dois Irmãos: Falta o e-mail dele em Cadastros › Fornecedores.', 'Copie o texto abaixo e mande por fora. Depois, anote o preço que ele responder.'], 'nenhum com por onde receber');
    await esc(page, d, g, `${w}: nenhum com por onde receber`);

    // a resposta que chegou vira preço
    g = await reabrir(t, C['respondeu, sem o preço']);
    await peca(g, ['Faltam 2 respostas', 'Respondeu. Falta anotar o preço.', 'O que eles escreveram', 'R$ 39,90 o quilo, sem frete. Entrego quinta, 28 dias.', 'O Regem só guarda. Não responde, não fecha e não muda cadastro.'], 'a resposta que chegou, sem o preço');
    d = await anotar(page, g, MESA);
    await peca(d, ['O preço de Distribuidora Boa Mesa', TITULO, 'Ele disse mais alguma coisa? (opcional)', 'O Regem separa a resposta nos campos com a IA da empresa. Você confere e guarda.', 'Em branco, ele não disse. Sem frete, 0,00.', 'À vista, 0.'], 'anotar o preço');
    await botao(d, 'Ler a resposta').click();
    await peca(d, ['Li a resposta. Confira cada campo antes de guardar.', 'Ele disse: "R$ 39,90 o quilo"', 'Ele disse: "sem frete"', 'Ele disse: "Entrego quinta"', 'Ele disse: "28 dias"'], 'a resposta separada nos campos');
    await tirar('anotar-o-preco', w < 700 ? 1500 : 1100);
    await campo(d, 'Preço por').selectOption(OUTRA_EMBALAGEM);
    await campo(d, 'Preço').fill('');
    await campo(d, 'Chega em').fill('2027-01-11');
    await campo(d, 'Prazo para pagar, em dias').fill('200');
    await botao(d, 'Guardar o preço').click();
    await peca(d, ['Escreva o preço que ele disse.', 'Escreva o nome da embalagem.', 'Quanto vem dentro (kg)', 'Escreva quanto vem dentro dela.', 'Este dia já passou.', 'Escreva os dias, de 0 a 180.'], 'o que falta para guardar o preço');
    await esc(page, d, g, `${w}: o que falta para guardar o preço`);

    // a comparação, até o pedido
    g = await reabrir(t, C['falta uma']);
    await peca(g, ['Falta 1 resposta', 'Queijos da Serra ainda não respondeu à mensagem de terça, 12/01.', 'Fechando hoje no Pix desta chave nova, tiro 5%.', 'Ele fala de como pagar. Não vale por mensagem: o pagamento segue o cadastro do fornecedor.'], 'falta uma resposta');
    g = await reabrir(t, C['comparação']);
    await peca(
      g,
      ['Para chegar a tempo, o de sempre', 'R$ 39,90', 'R$ 1.596,00', 'No dia em que acaba', 'R$ 1.507,00', 'Frete de R$ 35,00', '1 dia depois de acabar', 'R$ 1.500,00', '6 dias depois de acabar', 'O que olhar antes', 'Com quem você pede?', 'Quem escolhe é você. O pedido fica pronto em Estoque › Pedidos, e nada sai agora.'],
      'a comparação pelo total com o frete',
    );
    await tirar('cotacao', w < 700 ? 3000 : 1700);
    d = await pedirCom(page, g, IRMAOS);
    await peca(d, ['Fazer o pedido com Laticínios Dois Irmãos?', TITULO, 'R$ 36,80', 'R$ 1.507,00', 'Frete de R$ 35,00', 'sexta, 15/01', '1 dia depois de acabar', 'Em 14 dias', 'Fornecedor novo', 'Fica pronto em Estoque › Pedidos. Nada sai agora.'], 'fazer o pedido com um deles');
    await tirar('fazer-o-pedido');
    await botao(d, 'Deixar pronto').click();
    await peca(g, ['Pedido nº 10 pronto em Estoque › Pedidos.', 'Para mandar, abra o pedido e digite "enviar 10".', 'Muçarela saiu do pedido nº 6.'], 'o pedido ficou pronto');
    g = await reabrir(t, C['virou pedido']);
    await peca(g, ['Já virou pedido: quem escolheu foi Renata. Ele está em Estoque › Pedidos.'], 'a cotação que já virou pedido');
    g = await reabrir(t, SEM_O_DIA);
    d = await pedirCom(page, g, IRMAOS);
    await peca(d, ['Falta o dia em que ele entrega.', 'O pedido é para um dia. Pergunte a ele e anote.', 'Anotar o dia'], 'falta o dia em que ele entrega');
    await esc(page, d, g, `${w}: falta o dia em que ele entrega`);

    // encerrar
    g = await reabrir(t, C.criada);
    await botao(g, 'Encerrar a cotação').click();
    const encerrar = alerta(page, 'Encerrar a cotação?');
    await peca(encerrar, [`${TITULO}. O texto não é mandado, e nenhum pedido é feito.`], 'encerrar a cotação');
    await botao(encerrar, 'Encerrar').click();
    await peca(g, ['Renata encerrou esta cotação.'], 'a cotação encerrada');
    await esc(page, g, null, `${w}: a cotação encerrada`);

    // já há uma aberta, a embalagem inteira, e o que não se preparou
    S.preparar = C['preparar · já há uma aberta'];
    ({ g, d } = await pedirCotacao(page, 'aberta'));
    await peca(d, ['Já há uma cotação aberta de Muçarela.', 'Cada produto tem uma cotação de cada vez. Abra a que já existe para mandar, anotar os preços ou encerrar.', 'Abrir a cotação'], 'já há uma aberta');
    await esc(page, d, g, `${w}: já há uma aberta`);
    S.preparar = C['preparar · em caixa'];
    ({ d } = await pedirCotacao(page, 'nova', g));
    await peca(d, ['Pedir cotação de Cerveja long neck?', 'caixa de 24 garrafas', 'É o que está no pedido pronto nº 4. Acaba em domingo, 17/01.'], 'a cotação em embalagem inteira');
    await esc(page, d, g, `${w}: a cotação em embalagem inteira`);
    S.falhas[PREPARAR] = 1;
    ({ d } = await pedirCotacao(page, 'erro', g));
    await peca(d, ['Não consegui preparar a cotação agora.', 'Tentar de novo'], 'a cotação que não se preparou');
    await esc(page, d, g, `${w}: a cotação que não se preparou`);
    await esc(page, g, null, `${w}: a gaveta do insumo`);

    // as abertas em cima da lista, a leitura delas que falhou, e o pedido que veio da cotação
    const outraLoja = { ...C.lista.cotacoes[0], id: NOVO, titulo: 'Pão de hambúrguer com gergelim, 1.200 unidades', loja: NORTE, andamento: '0 de 2 com preço' };
    await deNovo(t, 'Preços', { cotacoes: { cotacoes: [...C.lista.cotacoes, outraLoja, { ...outraLoja, id: LOJA.id, loja: LOJA }] } });
    const abertas = page.getByRole('group', { name: '3 cotações abertas', exact: true });
    await mostra(main, ['3 cotações abertas', TITULO, '3 de 3 com preço', 'Norte · Aberta hoje, às 07:00'], `${w}: as cotações abertas, com a loja de cada uma`);
    await conferir(page, `${w}: as cotações abertas`, abertas, 'main');
    await tirar('abertas');
    await deNovo(t, 'Preços', { falhas: { [COTACOES]: 1 } });
    await mostra(main, ['Não consegui carregar as cotações agora.', 'Tentar de novo'], `${w}: a leitura das cotações que falhou`);
    await conferir(page, `${w}: a leitura das cotações que falhou`, main.getByText('Não consegui carregar as cotações agora.', { exact: true }).first(), 'main');
    await deNovo(t, 'Pedidos', { prontos: C['pedidos · depois de pedir'], rascunhos: new Map([[C['pedido · da cotação'].id, C['pedido · da cotação']]]) });
    g = await abrirPedido(page, nomeDe(IRMAOS));
    await peca(g, ['O preço é o da cotação de 12/01, e o frete de R$ 35,00 entra no total.', 'R$ 1.507,00', 'Mudar as quantidades'], 'o pedido pronto que veio da cotação');
    ok(!(await botao(g, 'Voltar à conta').count()), `${w}: a quantidade veio da cotação, e não volta à conta`);
    await tirar('pedido-da-cotacao', w < 700 ? 1200 : undefined);
    await fim(t, `${w}`);
  }

  // ── numa largura, o que cada toque manda ──
  const W = 1280;
  {
    // quanto e a quem: o que a pessoa escolheu vai inteiro, e um toque é uma cotação só
    const S = daCotacao();
    const t = await abrir(W, { S, ...ABA });
    const { page, main } = t;
    const { d } = await pedirCotacao(page);
    ok(await focoNaFaixa(page, 'Voltar'), 'o diálogo abre com o foco em "Voltar"');
    foi([await campo(d, 'Quanto você precisa').inputValue(), await marcados(d)], ['40', [nomeDe(MESA)]], 'a quantidade do pedido pronto e o fornecedor de sempre já vêm');
    for (const [quanto, frase] of [['', 'Escreva quanto você precisa.'], ['0', 'Escreva quanto você precisa.'], ['uns 40', 'Escreva só o número.'], ['40,1234', 'Até três casas depois da vírgula.']]) {
      await campo(d, 'Quanto você precisa').fill(quanto);
      await botao(d, 'Escrever o texto').click();
      await mostra(d, [frase], `"${quanto}" não é quantidade`);
      ok(await focoNo(page, 'Quanto você precisa'), `"${quanto}": o foco volta ao campo`);
    }
    await campo(d, 'Quanto você precisa').fill('42,5');
    ok(await sumiu(d.getByRole('alert')), 'consertada a quantidade, o aviso sai');
    await outroFornecedor(d).selectOption({ label: nomeDe(IRMAOS) });
    ok(await focoNo(page, `${nomeDe(IRMAOS)}Você escolheu agora`), 'quem a pessoa acrescenta entra marcado, com o foco nele');
    ok(await sumiu(d.getByText('Indique um, e o texto sai pronto.')), 'indicado um, a tela não pede mais para indicar');
    ok(!(await outroFornecedor(d).getByRole('option', { name: nomeDe(IRMAOS) }).count()), 'e sai da lista dos outros');
    await outroFornecedor(d).selectOption({ label: nomeDe(QUEIJOS) });
    await mostra(d, ['Já são 3. Para trocar, desmarque um.'], 'o limite é dito');
    ok(!(await outroFornecedor(d).count()), 'e não há mais quem acrescentar');
    await caixa(d, MESA).uncheck();
    await outroFornecedor(d).selectOption({ label: 'Adega Porto Novo' });
    await caixa(d, MESA).click();
    await mostra(d, ['Já são 3. Para trocar, desmarque um.'], 'marcar o quarto não vale');
    foi(await marcados(d), [nomeDe(IRMAOS), nomeDe(QUEIJOS), 'Adega Porto Novo'], 'e os três continuam os que eram');
    await d.getByRole('checkbox', { name: /^Adega Porto Novo/ }).uncheck();
    await caixa(d, MESA).check();
    const soltar = segurar(S, COTAR);
    await botao(d, 'Escrever o texto').click();
    await botao(d, 'Escrevendo…').click({ force: true });
    soltar();
    const g = await naGaveta(page);
    foi(envios(S, COTAR).map(semChave), [{ itemId: PRODUTO.id, quantidade: 42.5, unidade: 'kg', fornecedores: [IRMAOS, QUEIJOS, MESA].map((f) => f.fornecedor.id) }], 'dois toques, uma cotação só, com o que a pessoa escolheu');
    ok(MARCA_DO_TOQUE.test(envios(S, COTAR)[0].chave), 'o toque leva a marca dele');
    ok(vezes(S, COTACAO) === 0, 'a cotação que nasceu abre inteira, sem ler de novo');
    await mostra(main, ['Uma cotação aberta', '0 de 3 com preço'], 'e a lista já a mostra');
    ok(!envios(S, ENVIAR).length, 'e nada foi mandado');
    await esc(page, g, null, 'a cotação que nasceu');
    await fim(t, 'pedir cotação');
  }
  {
    // a rede que caiu, as recusas e o diálogo fechado no meio: nenhuma cotação nasce em dobro
    const S = daCotacao();
    const t = await abrir(W, { S, ...ABA });
    const { page, main } = t;
    let { d } = await pedirCotacao(page);
    S.falhas[COTAR] = 1;
    await botao(d, 'Escrever o texto').click();
    await mostra(d, ['Não consegui escrever o texto agora.', 'Nada foi mandado.'], 'a falha é dita, com o diálogo aberto');
    ok(await focoNaFaixa(page, 'Não consegui escrever o texto agora.'), 'com o foco no recado');
    S.recusas[COTAR] = [C['recusa · já há uma aberta']];
    await botao(d, 'Escrever o texto').click();
    await mostra(d, ['Já há uma cotação aberta de Muçarela.'], 'a que outra pessoa abriu no meio é dita');
    const [a, b] = envios(S, COTAR);
    ok(a.chave === b.chave && MARCA_DO_TOQUE.test(a.chave), 'o mesmo toque, repetido, leva a mesma marca');
    Object.assign(S, { cotacao: C.esperando, cotacoes: ABERTA });
    await botao(d, 'Abrir a cotação').click();
    let g = await naGaveta(page);
    await mostra(g, ['Faltam 3 respostas'], 'e se abre a que já existia, como ela está agora');
    ok(vezes(S, COTACAO) === 1, 'lida uma vez');
    await esc(page, g, null, 'a cotação que já existia');

    S.recusas[COTAR] = [{ status: 409, code: 'MEDIDA_MUDOU', message: 'Muçarela passou a ser comprado em caixa. Abra de novo e confira a quantidade.' }];
    ({ d } = await pedirCotacao(page));
    S.preparar = { ...C.preparar, quantidade: 10, unidade: 'caixa', embalagem: 'caixa de 4 kg', inteira: true };
    await botao(d, 'Escrever o texto').click();
    await mostra(d, ['Muçarela passou a ser comprado em caixa.', 'Nada foi mandado.', 'caixa de 4 kg'], 'a medida que mudou no cadastro é dita');
    ok(await ate(async () => (await campo(d, 'Quanto você precisa').inputValue()) === '10'), 'e a quantidade vem na medida de agora, não na de antes');
    const soltar = segurar(S, COTAR);
    S.cotacoes = C['lista · vazia'];
    await botao(d, 'Escrever o texto').click();
    await page.keyboard.press('Escape');
    ok(await sumiu(d), 'o diálogo fecha com o texto ainda sendo escrito');
    soltar();
    ok(await ate(() => vezes(S, COTACOES) >= 3), 'a lista relê quando ele fica pronto');
    await mostra(main, ['Uma cotação aberta'], 'a cotação que nasceu aparece na lista');
    ok(!(await aGaveta(page).count()), 'e nada se abre sozinho');
    const corpos = envios(S, COTAR);
    ok(new Set(corpos.map((c) => c.chave)).size === 3 && corpos.at(-1).unidade === 'caixa', 'cada leitura nova é outro toque, com a medida de agora');
    await fim(t, 'nenhuma cotação em dobro');
  }
  {
    // o fornecedor novo: o mínimo para a mensagem chegar, uma ficha só
    const S = daCotacao();
    const t = await abrir(W, { S, ...ABA });
    const { page } = t;
    const { d } = await pedirCotacao(page);
    await outroFornecedor(d).selectOption(CADASTRAR);
    const ficha = aFicha(d);
    ok(await focoNo(page, 'Nome'), 'o foco vai ao nome');
    await botao(d, 'Escrever o texto').click();
    await mostra(d, ['Termine de cadastrar o fornecedor novo, ou toque em "Cancelar" nele.'], 'o texto espera o cadastro');
    for (const [nome, email, telefone, frase] of [
      ['L', '', '', 'Escreva o nome do fornecedor.'],
      ['Laticínios do Vale', 'vale@exemplo', '', 'Confira o e-mail.'],
      ['Laticínios do Vale', 'vale@exemplo.test', '219000', 'Confira o telefone: o DDD e o número.'],
    ]) {
      for (const [rotulo, valor] of [['Nome', nome], ['E-mail', email], ['WhatsApp', telefone]]) await campo(ficha, rotulo).fill(valor);
      await botao(ficha, 'Cadastrar').click();
      await mostra(ficha, [frase], frase);
    }
    ok(!envios(S, COTAR).length && !envios(S, FORNECEDOR).length, 'até aí, nada foi mandado');
    await campo(ficha, 'WhatsApp').fill('21900000001');
    ok(await sumiu(ficha.getByRole('alert')), 'mexer na ficha tira o aviso');
    S.falhas[FORNECEDOR] = 1;
    await botao(ficha, 'Cadastrar').click();
    await mostra(ficha, ['Não consegui cadastrar o fornecedor agora.'], 'a falha é dita na ficha');
    const soltar = segurar(S, FORNECEDOR);
    await botao(ficha, 'Cadastrar').click();
    await botao(ficha, 'Cadastrando…').click({ force: true });
    soltar();
    ok(await avisou(page, 'Laticínios do Vale entrou em Cadastros › Fornecedores.'), 'cadastrar avisa onde ele ficou');
    const fichas = envios(S, FORNECEDOR);
    foi(semChave(fichas[0]), { nome: 'Laticínios do Vale', email: 'vale@exemplo.test', telefone: '(21) 90000-0001' }, 'vai só o que a pessoa escreveu');
    ok(fichas.length === 2 && fichas[0].chave === fichas[1].chave && MARCA_DO_TOQUE.test(fichas[0].chave), 'e a mesma ficha, repetida, leva a mesma marca');
    ok(await focoNo(page, 'Laticínios do ValeAcabou de entrar no cadastro'), 'ele entra marcado, com o foco nele');
    await botao(d, 'Escrever o texto').click();
    await naGaveta(page);
    foi(envios(S, COTAR)[0].fornecedores, [MESA.fornecedor.id, NOVO], 'e a pergunta vai também para ele');
    await fim(t, 'o fornecedor novo');
  }
  {
    // mandar: o mesmo texto para os três, com o que a pessoa mudou; quem não tem por onde receber fica de fora
    const S = daCotacao({ cotacoes: ABERTA });
    const t = await abrir(W, { S, ...ABA });
    const { page } = t;
    let g = await abrirDaLista(page);
    let d = await tocarEmMandar(page, g);
    foi(envios(S, PREVIA), [{ itens: OS_TRES.map((f) => ({ id: f.rascunhoId })) }], 'a prévia leva os três');
    const meu = `${C.previa.mensagens[0].texto}\n\nPode responder por aqui.`;
    await campo(d, 'A mensagem, igual para os 3').fill(meu);
    await oPin(d).fill(PIN);
    for (const errada of ['enviar', 'enviar 7', 'enviar 7 e 8', 'enviar 7, 8, 9 e 10']) {
      await fraseDe(d, '7, 8 e 9').fill(errada);
      ok(!(await botao(d, 'Mandar').isEnabled()), `"${errada}" não manda`);
    }
    await fraseDe(d, '7, 8 e 9').fill('Enviar 9, 8 e 7');
    await oPin(d).press('Enter');
    ok(await avisou(page, 'Mandadas 3 mensagens. Acompanhe as respostas na cotação.'), 'a frase com os três números manda, em qualquer ordem');
    const [{ tentativa, ...corpo }, ...mais] = envios(S, ENVIAR);
    foi(corpo, { enviar: 'Enviar 9, 8 e 7', itens: C.previa.mensagens.map((m) => ({ id: m.rascunhoId, versao: 1, canal: 'email', para: m.para, texto: meu })), pin: PIN }, 'o texto que a pessoa mudou vai igual para os três, a cada contato que ela viu');
    ok(!mais.length && MARCA_DO_TOQUE.test(tentativa), 'uma vez só');
    await mostra(g, ['Faltam 3 respostas'], 'a cotação relê');
    ok((await sumiu(botao(g, 'Mandar'))) && (await focoNaFaixa(page, 'Centro · Aberta')), 'não há mais o que mandar, e o foco vai ao alto da gaveta');
    await semAvisos(page);

    S.previa = C['previa · um sem canal'];
    S.envios.length = 0;
    g = await reabrir(t, C.criada);
    d = await tocarEmMandar(page, g);
    foi(envios(S, PREVIA).map((c) => c.itens.map((i) => i.id)), [OS_TRES, [MESA, QUEIJOS]].map((l) => l.map((f) => f.rascunhoId)), 'sem por onde receber, a prévia é refeita só com os outros dois');
    await fraseDe(d, '7 e 9').fill('enviar 7 e 9');
    await oPin(d).fill(PIN);
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandadas 2 mensagens.'), 'e os outros dois recebem');
    foi(envios(S, ENVIAR)[0].itens.map((i) => i.id), [MESA, QUEIJOS].map((f) => f.rascunhoId), 'só eles');
    await semAvisos(page);

    S.previa = NINGUEM_RECEBE;
    g = await reabrir(t, C.criada);
    d = await tocarEmMandar(page, g);
    ok((await campo(d, 'A mensagem, igual para os 3').getAttribute('readonly')) !== null && !(await botao(d, 'Mandar').count()) && !(await oPin(d).count()), 'sem por onde mandar, o texto é só para copiar');
    await fim(t, 'mandar a cotação');
  }
  {
    // enquanto as mensagens saem, a cotação acompanha sozinha; o que deu em cada uma se diz ali
    const S = daCotacao({ cotacao: SAINDO, cotacoes: ABERTA });
    const t = await abrir(W, { S, ...ABA });
    const { page } = t;
    let g = await abrirDaLista(page);
    await mostra(g, ['Mandando'], 'a mensagem que ainda está saindo');
    S.cotacao = NAO_SE_SABE;
    await mostra(g, ['Não sei se foi', 'Ainda não respondeu'], 'a cotação relê sozinha até saber no que deu', 12000);
    const daMesa = g.locator('li').filter({ has: page.locator('[data-envio="nao_sei"]') }).last();
    S.respostas[RESOLVER] = () => {
      S.cotacao = C.esperando;
      return { repetido: false, envios: [C.mandadas.envios[0]], avisos: [] };
    };
    await botao(daMesa, 'Ele recebeu').click();
    await mostra(g, ['Faltam 3 respostas'], 'dito que ele recebeu, a cotação espera a resposta');
    foi(S.envios.filter((e) => e.rota === RESOLVER).map((e) => [e.id, e.corpo]), [[C.mandadas.envios[0].id, { recebeu: true }]], 'vai só o que a pessoa disse');
    const daPrimeira = g.locator('details').first();
    await daPrimeira.locator('summary').first().click();
    S.respostas[RESPOSTA] = () => {
      S.cotacao = C['respondeu, sem o preço'];
      return C['respondeu, sem o preço'].fornecedores[0].envio;
    };
    await botao(daPrimeira, 'Ele respondeu').click();
    ok(await focoNo(page, 'O que ele respondeu (opcional)'), 'o foco vai ao campo da resposta');
    await campo(daPrimeira, 'O que ele respondeu (opcional)').fill('R$ 39,90 o quilo, sem frete. Entrego quinta, 28 dias.');
    await botao(daPrimeira, 'Guardar a resposta').click();
    await mostra(g, ['Respondeu. Falta anotar o preço.', 'O que eles escreveram'], 'a resposta que veio por fora entra na cotação');
    foi(envios(S, RESPOSTA), [{ texto: 'R$ 39,90 o quilo, sem frete. Entrego quinta, 28 dias.' }], 'com o que ele disse');
    ok(!envios(S, ENVIAR).length && !envios(S, ANOTAR).length, 'nada mais foi mandado, e nenhum preço se anotou sozinho');
    g = await reabrir(t, C.esperando);
    await fim(t, 'as mensagens da cotação');
  }
  {
    // a resposta só entra nos campos; quem guarda é a pessoa
    const S = daCotacao({ cotacao: C['respondeu, sem o preço'], cotacoes: ABERTA });
    const t = await abrir(W, { S, ...ABA });
    const { page, main } = t;
    let g = await abrirDaLista(page);
    let d = await anotar(page, g, IRMAOS);
    ok(!(await botao(d, 'Ler a resposta').isEnabled()), 'sem nada escrito, não há o que ler');
    await esc(page, d, g, 'anotar o preço de quem não respondeu');
    d = await anotar(page, g, MESA);
    S.falhas[LER_RESPOSTA] = 1;
    await botao(d, 'Ler a resposta').click();
    await mostra(d, ['Não consegui ler a resposta agora.', 'Preencha os campos com o que ele escreveu.'], 'a leitura que falhou é dita');
    S.lida = C['lida · sem IA'];
    await botao(d, 'Ler a resposta').click();
    await mostra(d, ['A empresa está sem a IA ligada. Preencha os campos com o que ele escreveu.'], 'sem a IA, a pessoa preenche');
    foi(await osValores(d), ['', 'kg', '', '', ''], 'e nada entra nos campos');
    S.lida = C.lida;
    await campo(d, 'Ele disse mais alguma coisa? (opcional)').fill('Posso entregar cedo.');
    await botao(d, 'Ler a resposta').click();
    await mostra(d, ['Li a resposta. Confira cada campo antes de guardar.'], 'com a IA, a resposta vai aos campos');
    foi(await osValores(d), ['39,90', 'kg', '0,00', '2027-01-14', '28'], 'cada um com o que ele disse');
    foi(envios(S, LER_RESPOSTA), [{}, {}, { texto: 'Posso entregar cedo.' }], 'a leitura leva só o que a pessoa escreveu: o resto o servidor tem');
    ok(!envios(S, ANOTAR).length, 'e ler não guarda nada');
    const listas = vezes(S, COTACOES);
    await botao(d, 'Guardar o preço').click();
    ok((await avisou(page, 'Preço de Distribuidora Boa Mesa anotado.')) && (await sumiu(d)), 'guardar avisa e fecha');
    foi(S.envios.filter((e) => e.rota === ANOTAR).map((e) => [e.ids, e.corpo]), [[[C.criada.id, MESA.rascunhoId], { versao: 1, precoCentavos: 3990, unidade: 'kg', traz: null, freteCentavos: 0, chegaEm: '2027-01-14', pagaDias: 28, texto: 'Posso entregar cedo.' }]], 'o preço que a pessoa conferiu, campo a campo');
    await mostra(g, ['R$ 1.596,00', 'Sem frete', 'No dia em que acaba', 'Em 28 dias'], 'e ele entra na comparação');
    ok(await ate(() => vezes(S, COTACOES) > listas), 'a lista relê');
    await mostra(main, ['1 de 3 com preço'], 'com o andamento de agora');
    await semAvisos(page);

    // corrigir em outra embalagem, com o preço que mudou no meio
    g = await reabrir(t, C['comparação']);
    d = await anotar(page, g, IRMAOS, 'Corrigir o preço');
    foi(await osValores(d), ['36,80', 'kg', '35,00', '2027-01-15', '14'], 'o que foi anotado volta aos campos');
    await campo(d, 'Preço por').selectOption(OUTRA_EMBALAGEM);
    for (const [rotulo, valor] of [['Preço', '12880'], ['Nome da embalagem', 'peça'], ['Quanto vem dentro (kg)', '3,5'], ['Frete', ''], ['Chega em', ''], ['Prazo para pagar, em dias', '0']]) await campo(d, rotulo).fill(valor);
    const deAgora = comOutro(C['comparação'], IRMAOS, () => ({ versao: 3 }));
    S.recusas[ANOTAR] = [{ ...C['recusa · mudou'], details: { cotacao: deAgora } }];
    await botao(d, 'Guardar o preço').click();
    await mostra(d, ['A cotação mudou enquanto você olhava. Confira os preços de agora.', 'Agora vale R$ 36,80 o kg, R$ 1.507,00 com o frete. Para trocar pelo seu, guarde de novo.'], 'o preço que outra pessoa anotou aparece antes de trocar');
    foi(await osValores(d), ['128,80', OUTRA_EMBALAGEM, '', '', '0'], 'e o que a pessoa escreveu continua');
    await botao(d, 'Guardar o preço').click();
    ok(await sumiu(d), 'guardar de novo troca');
    const daPeca = { precoCentavos: 12880, unidade: 'peça', traz: 3.5, freteCentavos: null, chegaEm: null, pagaDias: 0 };
    foi(envios(S, ANOTAR).slice(-2), [{ versao: 2, ...daPeca }, { versao: 3, ...daPeca }], 'a embalagem dele, quanto traz, o que ele não disse em branco, e a versão que a pessoa viu');
    await semAvisos(page);

    // a cotação que se fechou enquanto a pessoa escrevia
    g = await reabrir(t, C['comparação']);
    d = await anotar(page, g, QUEIJOS, 'Corrigir o preço');
    S.recusas[ANOTAR] = [{ status: 409, code: 'COTACAO_FECHADA', message: ENCERRADA.fechada, details: { cotacao: ENCERRADA } }];
    await botao(d, 'Guardar o preço').click();
    ok(await sumiu(d), 'encerrada no meio, o diálogo fecha');
    await mostra(g, ['Renata encerrou esta cotação.'], 'e a cotação diz por quê');
    ok((await sumiu(g.getByRole('button', { name: /o preço:|Pedir com|Encerrar/ }))) && (await focoNaFaixa(page, 'Centro · Aberta')), 'sem nada mais a fazer nela, com o foco no alto');
    await fim(t, 'anotar o preço');
  }
  {
    // com quem se pede: nada sai, e o que a pessoa viu é o que vale
    const S = daCotacao({ cotacao: C['comparação'], cotacoes: naLista('3 de 3 com preço') });
    const t = await abrir(W, { S, ...ABA });
    const { page, main } = t;
    let g = await abrirDaLista(page);
    let d = await pedirCom(page, g, IRMAOS);
    ok(await focoNaFaixa(page, 'Voltar'), 'o diálogo abre com o foco em "Voltar"');
    S.falhas[PEDIR_COM] = 1;
    await botao(d, 'Deixar pronto').click();
    await mostra(d, ['Não consegui deixar o pedido pronto agora.', 'Nada foi pedido.'], 'a falha é dita, com o diálogo aberto');
    S.recusas[PEDIR_COM] = [C['recusa · mudou']];
    await botao(d, 'Deixar pronto').click();
    ok(await sumiu(d), 'o preço que mudou no meio fecha o diálogo');
    await mostra(g, ['A cotação mudou enquanto você olhava. Confira os preços de agora.'], 'e a cotação aparece como ela está');
    d = await pedirCom(page, g, IRMAOS);
    const soltar = segurar(S, PEDIR_COM);
    await botao(d, 'Deixar pronto').click();
    await botao(d, 'Deixando pronto…').click({ force: true });
    soltar();
    await mostra(g, ['Pedido nº 10 pronto em Estoque › Pedidos.', 'Para mandar, abra o pedido e digite "enviar 10".', 'Muçarela saiu do pedido nº 6.'], 'o pedido fica pronto, com o que ele mudou nos outros');
    foi(envios(S, PEDIR_COM), Array(3).fill({ versao: 4, rascunhoId: IRMAOS.rascunhoId }), 'vai quem a pessoa escolheu e a versão que ela viu, uma vez por toque');
    ok(!(await g.getByRole('button', { name: /o preço:|Pedir com|Encerrar|^Mandar$/ }).count()), 'a cotação que virou pedido não muda mais');
    ok(!envios(S, ENVIAR).length && (await focoNaFaixa(page, 'Centro · Aberta')), 'nada foi mandado ao fornecedor, e o foco vai ao alto');
    await esc(page, g, null, 'a cotação que virou pedido');
    await mostra(main, ['Nenhuma cotação aberta.'], 'e ela sai da lista');

    g = await reabrir(t, SEM_O_DIA);
    d = await pedirCom(page, g, IRMAOS);
    ok(!(await botao(d, 'Deixar pronto').count()), 'sem o dia da entrega, não há pedido');
    await botao(d, 'Anotar o dia').click();
    d = painel(page, `O preço de ${nomeDe(IRMAOS)}`);
    await d.locator('[data-anotar]').waitFor({ state: 'visible', timeout: 8000 });
    foi(await osValores(d), ['36,80', 'kg', '35,00', '', '14'], '"Anotar o dia" abre o preço dele, com o dia em branco');
    await esc(page, d, g, 'anotar o dia');
    ok(envios(S, PEDIR_COM).length === 3, 'e nenhum outro pedido foi feito');
    await fim(t, 'fazer o pedido');
  }
  {
    // encerrar, e a cotação que não se abre
    const S = daCotacao({ cotacao: C.esperando, cotacoes: ABERTA });
    S.falhas[COTACAO] = 1;
    const t = await abrir(W, { S, ...ABA });
    const { page, main } = t;
    await page.getByRole('group', { name: 'Uma cotação aberta', exact: true }).getByRole('button').click();
    const g = aGaveta(page);
    await mostra(g, ['Não consegui abrir esta cotação agora.'], 'a leitura que falhou é dita na gaveta');
    await botao(g, 'Tentar de novo').click();
    await naGaveta(page);
    await botao(g, 'Encerrar a cotação').click();
    const d = alerta(page, 'Encerrar a cotação?');
    await mostra(d, ['Nada mais se anota nela, e nenhum pedido é feito. Quem recebeu a mensagem não é avisado.'], 'com mensagem mandada, encerrar diz o que acontece com quem recebeu');
    S.falhas[ENCERRAR] = 1;
    await botao(d, 'Encerrar').click();
    await mostra(d, ['Não consegui encerrar agora.', 'A cotação continua aberta.'], 'a falha é dita');
    await botao(d, 'Encerrar').click();
    await mostra(g, ['Renata encerrou esta cotação.'], 'encerrada, a cotação diz quem encerrou');
    foi(envios(S, ENCERRAR), [{ versao: 1 }, { versao: 1 }], 'vai a versão que a pessoa viu');
    ok(await focoNaFaixa(page, 'Centro · Aberta'), 'com o foco no alto');
    await esc(page, g, null, 'a cotação encerrada');
    await mostra(main, ['Nenhuma cotação aberta.'], 'e ela sai da lista');
    await fim(t, 'encerrar');
  }
  {
    // a leitura das abertas falha sozinha
    const S = daCotacao();
    S.falhas[COTACOES] = 1;
    const t = await abrir(W, { S, ...ABA });
    const { page, main } = t;
    await mostra(main, ['Não consegui carregar as cotações agora.', 'Muçarela'], 'sem as cotações, os preços continuam na tela');
    S.cotacoes = ABERTA;
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Uma cotação aberta', TITULO], 'tentar de novo traz as abertas');
    ok(await sumiu(main.getByText('Não consegui carregar as cotações agora.', { exact: true })), 'e o aviso sai');
    ok(!(await main.getByText(/Centro · Aberta/).count()), 'com uma loja só, o nome dela não se repete');
    await fim(t, 'a leitura das cotações');
  }
  {
    // o endereço de um aviso do Mister abre a cotação, e sai da barra
    const daMensagem = (S, espera) => abrir(W, { S, caminho: `${ABA.caminho}&cotacao=${C.criada.id}`, espera });
    const t = await daMensagem(daCotacao({ cotacao: C['comparação'], cotacoes: ABERTA }), '[role="dialog"] [data-cotacao]');
    ok(await painel(t.page, `Cotação: ${TITULO}`).isVisible(), 'o endereço de um aviso abre a cotação dele, com o título');
    ok(await ate(() => t.page.url().endsWith(ABA.caminho)), `e sai da barra (${t.page.url()})`);
    await fim(t, 'o endereço da cotação');

    const tn = await daMensagem(daCotacao({ cotacao: { status: 404, code: 'COTACAO_NAO_ENCONTRADA', message: 'Cotação não encontrada.' } }), '[role="dialog"] [role="alert"]');
    await mostra(painel(tn.page, 'Cotação'), ['Cotação não encontrada.'], 'a cotação que não existe mais é dita');
    ok(!(await botao(painel(tn.page, 'Cotação'), 'Tentar de novo').count()), 'e não há o que tentar de novo');
    await fim(tn, 'o endereço da cotação que não existe');
  }
  {
    // cada perfil: a supervisão cota e não manda; quem só vê não muda nada; sem "Ver valores em R$", a cotação não existe
    const S = daCotacao({ cotacoes: ABERTA });
    const t = await abrir(W, { S, ...ABA, token: daLoja('supervisao', PERM, LOJA) });
    const { page } = t;
    let g = await abrirDaLista(page);
    await mostra(g, ['Quem manda é o presidente ou o gerente da loja.', 'Se você já falou com o fornecedor, anote o preço que ele disse.'], 'a supervisão vê quem manda');
    ok(!(await botao(g, 'Mandar').count()) && (await botao(g, `Anotar o preço: ${nomeDe(MESA)}`).count()) === 1 && (await botao(g, 'Encerrar a cotação').count()) === 1, 'ela anota e encerra, e não manda');
    await esc(page, g, null, 'a cotação da supervisão');
    const { d } = await pedirCotacao(page);
    ok(!(await outroFornecedor(d).locator(`option[value="${CADASTRAR}"]`).count()), 'e quem cadastra fornecedor é o presidente ou o gerente');
    await fim(t, 'a supervisão');

    const soVe = await abrir(W, { S: daCotacao({ cotacao: C['comparação'], cotacoes: ABERTA }), ...ABA, token: daLoja('gerente', { ...PERM, estoque: { ver: true } }, LOJA) });
    g = await abrirDaLista(soVe.page);
    ok(!(await g.getByRole('button', { name: /o preço:|Pedir com|Encerrar/ }).count()), 'quem só vê o estoque lê a comparação, e não muda nada');
    await esc(soVe.page, g, null, 'a cotação de quem só vê');
    g = await abrirPreco(soVe.page, 'Muçarela');
    ok(!(await botao(g, 'Pedir cotação').count()), 'nem pede outra');
    await fim(soVe, 'quem só vê');

    const semValores = await abrir(W, { S: daCotacao({ prontos: P['lista · gerente'], listas: P['listas · gerente'], cotacoes: ABERTA }), token: daLoja('gerente', SEM_VALORES, LOJA) });
    ok(!(await aba(semValores.page, 'Preços').count()) && !vezes(semValores.S, COTACOES), 'sem "Ver valores em R$", não há a aba, e nada da cotação é pedido');
    await fim(semValores, 'sem ver valores');
  }
}
