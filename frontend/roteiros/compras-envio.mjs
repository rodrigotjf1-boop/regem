// Roteiro de tela — MANDAR O PEDIDO PELO REGEM (mig 623 — `mockups/regem-compras-e-fornecedores.html`, CF-7 a CF-9): o "Mandar" da gaveta
// do pedido pronto, com a frase "enviar 4", o teto do dia e o PIN de aprovação; a mensagem que não saiu, ou que não se sabe se foi; o
// caminho do pedido mandado, até ele chegar; o gerente, que acima do teto pede ao presidente; o teto e o modelo da Meta em Configurações ›
// Compras; e o sim do fornecedor ao WhatsApp da loja. O servidor simulado e os passos comuns estão em `compras-simuladas.mjs`.
//
//  • Em cada largura, com CADA peça ABERTA: conferir e mandar (pelo e-mail, com o PIN, pelo WhatsApp em PDF), cada recado e cada fim do
//    diálogo; a mensagem na gaveta do pedido e em "O caminho"; pedir ao presidente; o teto; o modelo da Meta; e o sim do fornecedor.
//  • Numa largura: o corpo de cada envio, campo a campo (V100, V158); a mesma mensagem nunca sai duas vezes (o toque duplo, a resposta que
//    se perdeu, o diálogo fechado no meio — V142, V149); o que a pessoa escreveu não se perde numa recusa (V141); o PIN que chega depois não
//    puxa o cursor (ERR-2028); e o que cada perfil pode.
import { ate, avisou, botao, focoEm, igual, painel, semAvisos, sumiu } from './medidas.mjs';
import {
  ACEITE, AJUSTES, E, ENVIAR, LER_PIN, LISTA, MODELO, P, PEDIDO, PEDIR_AO_PRESIDENTE, PIN, PREVIA, RESOLVER, RESPOSTA, SEM_VALORES,
  campo, daLoja, envios, focoNaFaixa, focoNo, fraseDe, noPasso, oMandar, oPin, passosDasCompras, quantos, segurar, servidor, situacao, vezes,
} from './compras-simuladas.mjs';

const NA_LISTA = E['lista · pediram ao presidente'];
const LOJA = NA_LISTA.pedidos[0].loja;
/** O número do pedido pronto → o id dele neste arquivo de respostas. */
const ID = Object.fromEntries(NA_LISTA.pedidos.map((p) => [p.numero, p.id]));
const MANDA = { acao: 'mandar', porque: null, pediu: null, ultimo: null };
const daqui = (p, numero, envio = MANDA) => ({ ...p, id: ID[numero], loja: LOJA, envio });
const DO_NUMERO_6 = NA_LISTA.pedidos.find((p) => p.numero === 6).envio;
/** A prévia do nº 5 com o e-mail no cadastro: a gravada é a de quem não tem por onde receber. */
const SEM_CANAL = E['previa · sem canal'];
const PREVIA_DO_5 = { ...SEM_CANAL, mensagens: SEM_CANAL.mensagens.map((m) => ({ ...m, canal: 'email', para: 'horti@exemplo.test', quem: 'Marcos, por e-mail', onde: 'horti@exemplo.test', impede: [] })) };
const NAO_SAIU = E['mandado · não saiu'].envios[0];
const NAO_SEI = E['mandado · não sei'].envios[0];
const MANDADO = E.mandado.envios[0];
const NOME_DO_PEDIDO = E['listas · depois de mandar'][0].nome;
const DA_COBRANCA = E['modelo da cobrança · falta'];
/** A lista do gerente com o teto do dia: os dois primeiros cabem nele, e o nº 6 passa. */
const DO_GERENTE = {
  ...P['lista · gerente'],
  pedidos: P['lista · gerente'].pedidos.map((p) => daqui(p, p.numero, p.numero === 6 ? E['pedido · mesa · gerente'].envio : MANDA)),
};

const doEnvio = (mudou = {}) =>
  servidor({
    loja: LOJA,
    prontos: NA_LISTA,
    // As gavetas do nº 4 e do nº 6 são as do arquivo do pedido pronto, com os ids deste.
    rascunhos: new Map([[ID[4], daqui(P['pedido · litoral'], 4)], [ID[5], daqui(E['pedido · não saiu'], 5)], [ID[6], daqui(P['pedido · mesa'], 6, DO_NUMERO_6)]]),
    pin: E.pin,
    previas: { [ID[4]]: E.previa, [ID[5]]: PREVIA_DO_5, [ID[6]]: E['previa · com o PIN'] },
    mandado: E.mandado,
    ajustes: E.ajustes,
    entrega: E['entrega · sem aceite'],
    modelo: E['modelo · aprovado'],
    respostas: {
      [LER_PIN]: ({ S }) => S.pin,
      [PREVIA]: ({ S, corpo }) => S.previas[corpo.itens[0].id],
      [ENVIAR]: ({ S }) => {
        if (S.mandado === E.mandado) Object.assign(S, { prontos: E['lista · depois de mandar'], listas: [...E['listas · depois de mandar'], ...P.listas] });
        return S.mandado;
      },
      [RESOLVER]: ({ corpo }) => (corpo.recebeu ? { repetido: false, envios: [{ ...MANDADO, id: NAO_SEI.id }], avisos: [] } : E['resolvido · não chegou']),
      [RESPOSTA]: E.respondeu,
      [PEDIR_AO_PRESIDENTE]: E['pediu ao presidente'],
      [MODELO]: ({ S, u }) => (u.searchParams.get('qual') === 'cobranca' ? (S.modeloDaCobranca = { ...DA_COBRANCA, situacao: 'em_analise', podeMandar: false }) : (S.modelo = E['modelo · em análise'])),
      [ACEITE]: ({ corpo }) => E[corpo.em === null ? 'entrega · sem aceite' : 'entrega · com aceite'],
    },
    ...mudou,
  });

const ajuste = (page, chave) => page.locator(`#compras-ajustes-${chave}`);

export default async function roteiroComprasEnvio({ nav, base, ok, foto, larguras }) {
  const { conferir, esc, mostra, foi, naoDiz, irA, abrir, fim, deNovo, abrirPedido, abrirEntrega, tocarEmMandar, fotosDe } = passosDasCompras({ nav, base, ok, foto });

  /** Abre o pedido e toca em "Mandar": a gaveta fica embaixo, e o diálogo em cima, já com a mensagem. */
  async function abrirMandar(page, nome, passo = 'conferir') {
    const g = await abrirPedido(page, nome);
    return { g, d: await tocarEmMandar(page, g, passo) };
  }
  async function abrirCaminho(page) {
    await botao(page.locator('main'), `Ver o caminho: ${NOME_DO_PEDIDO}`).click();
    const g = painel(page, NOME_DO_PEDIDO);
    await g.locator('[data-caminho]').waitFor({ state: 'visible', timeout: 8000 });
    return g;
  }

  // ── em cada largura, cada peça aberta ──
  for (const w of larguras) {
    const S = doEnvio();
    const t = await abrir(w, { S });
    const { page, main } = t;
    const tirar = fotosDe(w, page);
    /** A peça aberta, com o que ela diz e inteira na tela. */
    const peca = async (loc, trechos, rotulo) => {
      await mostra(loc, trechos, `${w}: ${rotulo}`);
      await conferir(page, `${w}: ${rotulo}`, loc);
    };
    /** O diálogo fecha, e depois a gaveta: a tela fica livre para a peça seguinte. */
    const fecharTudo = async (d, g, rotulo) => {
      await esc(page, d, g, `${w}: ${rotulo}`);
      await esc(page, g, null, `${w}: a gaveta depois de ${rotulo}`);
    };

    await mostra(main, ['Distribuidora Boa Mesa: mande até amanhã, 13/01, 12:00. Bruna pediu ao presidente hoje, às 07:01.', '3 pedidos prontos'], `${w}: a faixa diz quem pediu ao presidente, com o prazo`);
    await conferir(page, `${w}: a lista com quem pediu ao presidente`, main.getByText('Bruna pediu ao presidente hoje, às 07:01.', { exact: true }).first(), 'main');

    // mandar, dentro do teto; o que outra pessoa já mandou
    let { g, d } = await abrirMandar(page, 'Bebidas Litoral');
    await peca(
      d,
      ['Mandar o pedido para Bebidas Litoral?', 'Vai para', 'Caio, por e-mail', 'litoral@exemplo.test', 'R$ 1.835,40', 'Cabe', 'R$ 1.835,40 de R$ 2.500,00, com o que já saiu hoje.', 'Refrigerante em lata: 25 fardos de 12 latas', 'Para mandar, digite enviar 4'],
      'conferir antes de mandar',
    );
    ok(!(await botao(d, 'Mandar').isEnabled()), `${w}: sem a frase, não manda`);
    await tirar('mandar', w < 700 ? 1100 : undefined);
    let soltar = segurar(S, ENVIAR);
    S.recusas[ENVIAR] = [E['recusa · já mandado']];
    await fraseDe(d, 4).fill('enviar 4');
    await botao(d, 'Mandar').click();
    await peca(d, ['Mandando…', 'Se você fechar agora, a mensagem continua saindo, e a situação aparece em Estoque › Pedidos.'], 'mandando');
    soltar();
    await peca(d, ['Já tinha sido mandado. Nada saiu de novo.', 'Esperando a resposta', 'Se Caio não responder até hoje, às 12:00, aparece "Sem resposta".', 'Ver a mensagem'], 'o que outra pessoa já mandou');
    await fecharTudo(d, g, 'o que já foi mandado');

    // a resposta que se perdeu, e a mensagem que não saiu
    S.falhas[ENVIAR] = 6;
    ({ g, d } = await abrirMandar(page, 'Hortifrúti Vale Verde'));
    await fraseDe(d, 5).fill('enviar 5');
    await botao(d, 'Mandar').click();
    await peca(d, ['Ainda não sei se foi.', 'Nada sai de novo sozinho: confira de novo em instantes, ou fale com o fornecedor.', 'Conferir de novo'], 'não se sabe se foi');
    S.mandado = E['mandado · não saiu'];
    S.rascunhos.set(ID[5], E['pedido · não saiu']);
    await botao(d, 'Conferir de novo').click();
    await peca(d, ['Não saiu', 'O e-mail dele não foi aceito. Confira o endereço em Cadastros › Fornecedores.', 'Marcos, por e-mail'], 'a mensagem que não saiu');
    await esc(page, d, g, `${w}: a mensagem que não saiu`);
    await peca(g, ['A última mensagem', 'Não saiu', 'O e-mail dele não foi aceito.', 'Mudar as quantidades', 'Mandar'], 'a gaveta com a mensagem que não saiu');
    await esc(page, g, null, `${w}: a gaveta com a mensagem que não saiu`);
    S.rascunhos.set(ID[5], E['pedido · não sei']);
    g = await abrirPedido(page, 'Hortifrúti Vale Verde');
    await peca(g, ['Não sei se foi', 'Confira com o fornecedor antes de mandar de novo.', 'Ele recebeu', 'Não chegou'], 'a gaveta com a mensagem que não se sabe se foi');
    ok(!(await g.getByRole('button', { name: /Mandar|Mudar|Abrir no/ }).count()), `${w}: até saber, o pedido não muda e nada sai de novo`);
    await tirar('nao-sei', w < 700 ? 1500 : undefined);
    await esc(page, g, null, `${w}: a gaveta com a mensagem que não se sabe se foi`);

    // acima do teto, com o PIN; pelo WhatsApp, em PDF; e sem o PIN criado
    ({ g, d } = await abrirMandar(page, 'Distribuidora Boa Mesa'));
    await peca(d, ['Passa em R$ 425,50', 'Por isso peço o PIN também.', 'A sua frase secreta', E.pin.frase, 'Digite o seu PIN de aprovação'], 'acima do teto, com o PIN');
    await tirar('mandar-pin', w < 700 ? 1500 : 1000);
    S.recusas[ENVIAR] = [E['recusa · PIN errado']];
    await fraseDe(d, 6).fill('enviar 6');
    await oPin(d).fill(PIN);
    await botao(d, 'Mandar').click();
    await peca(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado');
    await esc(page, d, g, `${w}: o PIN errado`);
    await esc(page, g, null, `${w}: a gaveta depois do PIN errado`);
    S.previas[ID[6]] = E['previa · em PDF pelo WhatsApp'];
    S.pin = E['pin · ainda não criou'];
    ({ g, d } = await abrirMandar(page, 'Distribuidora Boa Mesa'));
    await peca(
      d,
      ['Sônia, por WhatsApp', 'Final 00. Aceitou receber em 05/10/2026', 'Pelo WhatsApp, este texto vai em um PDF, com um aviso curto antes.', 'Este envio pede o seu PIN de aprovação, e você ainda não criou.', 'Criar o PIN de aprovação'],
      'pelo WhatsApp, em PDF, e sem o PIN criado',
    );
    await fecharTudo(d, g, 'sem o PIN criado');
    S.pin = E.pin;

    // o que impede: sem por onde mandar, a marca que falta, e a prévia que não veio
    S.rascunhos.set(ID[5], daqui(E['pedido · não saiu'], 5));
    S.previas[ID[5]] = SEM_CANAL;
    ({ g, d } = await abrirMandar(page, 'Hortifrúti Vale Verde'));
    await peca(d, ['Não dá para mandar pelo Regem.', ...SEM_CANAL.mensagens[0].impede, 'Volte e abra a mensagem pronta no seu WhatsApp ou no seu e-mail.'], 'sem por onde mandar');
    ok(!(await fraseDe(d, 5).count()), `${w}: sem por onde mandar, não há o que digitar`);
    await fecharTudo(d, g, 'sem por onde mandar');
    S.previas[ID[4]] = E['previa · com marcas'];
    ({ g, d } = await abrirMandar(page, 'Bebidas Litoral'));
    await peca(d, ['Falta escolher a marca de Refrigerante em lata.', 'Volte ao pedido e escolha.'], 'a marca que falta');
    await fecharTudo(d, g, 'a marca que falta');
    S.previas[ID[4]] = E.previa;
    S.falhas[PREVIA] = 1;
    ({ g, d } = await abrirMandar(page, 'Bebidas Litoral', 'erro'));
    await peca(d, ['Não consegui preparar a mensagem agora.', 'Nada foi mandado.', 'Tentar de novo'], 'a mensagem que não veio');
    await fecharTudo(d, g, 'a mensagem que não veio');

    // o pedido mandado, até a resposta
    await deNovo(t, 'Pedidos', { prontos: E['lista · depois de mandar'], listas: [...E['listas · depois de mandar'], ...P.listas] });
    await mostra(main, [NOME_DO_PEDIDO, 'esperando a resposta', 'não saiu', '2 pedidos prontos'], `${w}: a lista depois de mandar, com a situação de cada mensagem`);
    await conferir(page, `${w}: a lista depois de mandar`, main.getByText('esperando a resposta', { exact: true }).first(), 'main');
    await tirar('mandado', w < 700 ? 2400 : 1200);
    g = await abrirCaminho(page);
    await peca(g, ['Esperando a resposta', 'A resposta vai para o e-mail de Renata: quando ela chegar, marque aqui.', 'hoje, às 07:05, por Renata', 'Caio, por e-mail', '(21) 90000-0000', 'Ele respondeu', 'Conferir e receber'], 'o caminho do pedido mandado');
    await botao(g, 'Ele respondeu').click();
    ok(await focoNo(page, 'O que ele respondeu (opcional)'), `${w}: o foco vai ao campo da resposta`);
    await g.getByText('Ver a mensagem', { exact: true }).click();
    await peca(g, ['Guardar a resposta', 'Pedido de compra nº 4: Burger da Praça, loja Centro'], 'marcar a resposta, com a mensagem aberta');
    await tirar('caminho', w < 700 ? 1200 : undefined);
    await esc(page, g, null, `${w}: o caminho do pedido mandado`);
    for (const [lista, trechos, rotulo] of [
      ['lista · sem resposta', ['Sem resposta', 'Era para responder até hoje, às 12:00, e não respondeu. Ligue para ele.', 'Enviar ao fornecedor'], 'quem não respondeu'],
      ['lista · respondida', ['Respondeu', '"Confirmado. Entrego quarta, às 9h."', 'marcado por Renata'], 'o que ele respondeu'],
    ]) {
      await deNovo(t, 'Pedidos', { prontos: E[lista] });
      g = await abrirCaminho(page);
      await peca(g, trechos, rotulo);
      await esc(page, g, null, `${w}: ${rotulo}`);
    }

    // o teto do dia e o modelo da Meta, nos ajustes
    for (const [qual, trechos] of [
      ['falta', ['Falta mandar para a Meta aprovar', 'Segue o pedido de compra nº 4, no documento acima.', 'Mandar para a Meta aprovar']],
      ['recusado', ['A Meta não aprovou', 'Fale com o suporte da DMS. Até lá, os pedidos vão por e-mail.', 'O que a Meta respondeu: INVALID_FORMAT']],
    ]) {
      S.modelo = E[`modelo · ${qual}`];
      await irA(t, '/compras-config', '#compras-ajustes-titulo');
      S.modeloDaCobranca = DA_COBRANCA;
      await mostra(main, ['Quem manda e quanto', 'As mensagens', 'Sempre com o PIN', 'Modelo do WhatsApp para a cobrança', ...trechos], `${w}: os ajustes, com o modelo da Meta (${qual})`);
      await conferir(page, `${w}: os ajustes, com o modelo da Meta (${qual})`, main.locator(`[data-qual="pedido"][data-modelo="${qual}"]`), 'main');
    }
    await tirar('ajustes', w < 700 ? 3000 : 1700);
    await ajuste(page, 'tetoDiaCentavos').selectOption('100000');
    await ajuste(page, 'responderEm').selectOption({ index: 0 });
    await botao(main, 'Salvar alterações').click();
    d = painel(page, 'Mudar o teto de pedidos?');
    await peca(d, ['Cada loja passa a mandar até R$ 1.000 por dia com "enviar" e o número. Acima disso, entra o PIN.', 'Hoje o teto é de R$ 2.500. A outra alteração vai junto.', E.pin.frase], 'mudar o teto do dia');
    await tirar('teto');
    S.recusas[AJUSTES] = [E['recusa · PIN errado']];
    await oPin(d).fill(PIN);
    await botao(d, 'Salvar com o PIN').click();
    await peca(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado ao mudar o teto');
    await esc(page, d, null, `${w}: mudar o teto do dia`);

    // o sim do fornecedor ao WhatsApp da loja
    await irA(t, '/cadastros?secao=fornecedor', 'main button[aria-label="Abrir: Bebidas Litoral"]');
    for (const [qual, entrega, trechos] of [
      ['falta', E['entrega · sem aceite'], ['O Regem só escreve a ele pelo WhatsApp da loja depois de ele dizer que aceita.', 'Telefone do cadastro: (21) 90000-0000', 'O dia em que ele aceitou']],
      ['vale', E['entrega · com aceite'], ['Aceitou receber no (21) 90000-0000 em 05/10/2026. Quem anotou foi Renata.', 'Ele não aceita mais']],
      ['de-outro-numero', { ...E['entrega · com aceite'], aceite: { ...E['entrega · com aceite'].aceite, vale: false } }, ['O telefone dele mudou depois que ele aceitou.', 'O sim de 05/10/2026 era de outro número. Confirme com ele no de agora e anote de novo.']],
      ['sem-telefone', { ...E['entrega · sem aceite'], telefone: null }, ['Falta o telefone dele no cadastro. Até lá, o pedido vai por e-mail.']],
    ]) {
      S.entrega = entrega;
      g = await abrirEntrega(page);
      await peca(g, ['Pelo WhatsApp da loja', ...trechos], `o sim do fornecedor (${qual})`);
      if (qual === 'falta') {
        await botao(g, 'Anotar que ele aceitou').click();
        await peca(g, ['Diga o dia em que ele aceitou: hoje ou antes.'], 'o sim sem o dia');
        await tirar('aceite', w < 700 ? 1200 : 1000);
      }
      await esc(page, g, painel(page, 'Bebidas Litoral'), `${w}: o sim do fornecedor (${qual})`);
    }
    await fim(t, `${w}`);

    // o gerente: dentro do teto ele manda, sem ver o valor; acima, pede ao presidente
    const Sg = doEnvio({ prontos: DO_GERENTE, listas: P['listas · gerente'] });
    Sg.rascunhos.set(ID[4], daqui(P['pedido · litoral · gerente'], 4));
    Sg.rascunhos.set(ID[6], E['pedido · mesa · gerente']);
    Sg.previas = { [ID[4]]: E['previa · gerente'], [ID[6]]: E['previa · gerente passa do teto'] };
    const tg = await abrir(w, { S: Sg, token: daLoja('gerente', SEM_VALORES, LOJA) });
    const daGerencia = async (loc, trechos, rotulo) => {
      await mostra(loc, trechos, `${w}: ${rotulo}`);
      await naoDiz(loc, ['R$', 'Valor'], `${w}: ${rotulo}, sem nenhum valor`);
      await conferir(tg.page, `${w}: ${rotulo}`, loc);
    };
    ({ g, d } = await abrirMandar(tg.page, 'Bebidas Litoral'));
    await daGerencia(d, ['Teto do dia', 'Cabe', 'Dentro do que a loja pode pedir por dia.', 'Para mandar, digite enviar 4'], 'o gerente manda o que cabe no teto');
    await esc(tg.page, d, g, `${w}: o gerente manda o que cabe`);
    await esc(tg.page, g, null, `${w}: a gaveta do gerente`);
    g = await abrirPedido(tg.page, 'Distribuidora Boa Mesa');
    ok(!(await g.getByRole('button', { name: /^Mandar$|Abrir no/ }).count()), `${w}: acima do teto, o gerente não manda nem abre a mensagem`);
    await botao(g, 'Pedir ao presidente').click();
    await noPasso(tg.page, 'conferir');
    d = oMandar(tg.page);
    await daGerencia(d, ['Pedir ao presidente?', 'Este pedido passa do teto do dia.', 'Nº 6, Distribuidora Boa Mesa', 'Mande até amanhã, 13/01, 12:00', 'O presidente vê em Estoque › Pedidos que você pediu, com o prazo.'], 'pedir ao presidente');
    await fotosDe(w, tg.page)('pedir');
    await botao(d, 'Pedir ao presidente').click();
    await daGerencia(g, ['Bruna pediu ao presidente hoje, às 07:01.', 'Quem manda é ele. Até lá, o pedido fica aqui.', 'Mudar as quantidades'], 'o pedido que espera o presidente');
    await fim(tg, `${w}, gerente`);
  }

  // ── numa largura, o que cada toque manda ──
  const W = 1280;
  const DA_PREVIA = E.previa.mensagens[0];
  const semTentativa = ({ tentativa, ...corpo }) => corpo;
  const DO_4 = { enviar: 'enviar 4', itens: [{ id: ID[4], versao: 1, canal: 'email', para: DA_PREVIA.para, texto: DA_PREVIA.texto }] };
  {
    // a frase certa, o que a pessoa escreveu, um toque só
    const S = doEnvio();
    const t = await abrir(W, { S });
    const { page, main } = t;
    const { d } = await abrirMandar(page, 'Bebidas Litoral');
    foi(envios(S, PREVIA), [{ itens: [{ id: ID[4] }] }], 'a prévia leva só o pedido');
    ok(await focoNaFaixa(page, 'Voltar'), 'o diálogo abre com o foco em "Voltar"');
    const mandar = botao(d, 'Mandar');
    for (const errada of ['enviar', 'enviar 5', 'enviar 4 5', '4', 'mandar 4']) {
      await fraseDe(d, 4).fill(errada);
      ok(!(await mandar.isEnabled()), `"${errada}" não manda`);
    }
    const comRecado = `${DA_PREVIA.texto}\n\nDeixar na porta dos fundos.`;
    await campo(d, 'A mensagem').fill(comRecado);
    await fraseDe(d, 4).fill('Enviar 4');
    ok(await ate(() => mandar.isEnabled()), 'a frase certa libera o botão, com ou sem maiúscula');
    const soltar = segurar(S, ENVIAR);
    await fraseDe(d, 4).press('Enter');
    await botao(d, 'Mandando…').click({ force: true });
    await page.keyboard.press('Enter');
    soltar();
    ok(await avisou(page, 'Mandado: Caio, por e-mail. Acompanhe a resposta em Estoque › Pedidos.'), 'o Enter manda, e o aviso diz para quem foi');
    foi(envios(S, ENVIAR).map(semTentativa), [{ ...DO_4, enviar: 'Enviar 4', itens: [{ ...DO_4.itens[0], texto: comRecado }] }], 'dois toques, uma mensagem só, com o contato que a pessoa viu e o texto que ela mudou');
    ok(/^[0-9a-f-]{36}$/.test(envios(S, ENVIAR)[0].tentativa), 'o toque leva a marca dele');
    await mostra(main, [NOME_DO_PEDIDO, 'esperando a resposta', '2 pedidos prontos'], 'o pronto vira pedido, com a mensagem dele');
    ok((await sumiu(page.getByRole('dialog'))) && (await focoEm(page, 'compras-titulo')), 'tudo fecha, e o foco vai ao título da lista');
    ok(await ate(async () => (await quantos(situacao(page, 'Prontos para mandar'))) === 2), 'a contagem dos prontos cai');
    await fim(t, 'mandar');
  }
  {
    // a resposta que se perde: o mesmo corpo, de novo, e nunca outra mensagem
    const S = doEnvio();
    const t = await abrir(W, { S });
    const { page } = t;
    let { g, d } = await abrirMandar(page, 'Bebidas Litoral');
    S.falhas[ENVIAR] = 6;
    await fraseDe(d, 4).fill('enviar 4');
    await botao(d, 'Mandar').click();
    ok(await noPasso(page, 'duvida'), 'sem resposta, a tela diz que ainda não sabe');
    let corpos = envios(S, ENVIAR);
    ok(corpos.length === 6 && corpos.every((c) => igual(c, corpos[0])), `enquanto não sabe, pergunta com o MESMO corpo (foram ${corpos.length})`);
    ok(await focoNaFaixa(page, 'Ainda não sei se foi.'), 'o foco vai ao recado');
    S.mandado = { ...E.mandado, repetido: true };
    await botao(d, 'Conferir de novo').click();
    ok(await avisou(page, 'Mandado: Caio, por e-mail.'), 'a resposta que chega depois diz que foi');
    corpos = envios(S, ENVIAR);
    ok(corpos.length === 7 && corpos.every((c) => igual(c, corpos[0])), 'e conferir de novo não é mandar de novo: o corpo é o mesmo');
    await semAvisos(page);

    // ainda saindo: pergunta até saber, e o 429 no meio não libera um toque novo
    let faltam = 2;
    S.respostas[ENVIAR] = () => (faltam-- > 0 ? E['mandado · ainda mandando'] : E['mandado · não saiu']);
    ({ g, d } = await abrirMandar(page, 'Hortifrúti Vale Verde'));
    S.envios.length = 0;
    S.recusas[ENVIAR] = [];
    await fraseDe(d, 5).fill('enviar 5');
    await botao(d, 'Mandar').click();
    ok(await noPasso(page, 'feito'), 'a tela espera a mensagem que ainda está saindo');
    corpos = envios(S, ENVIAR);
    ok(corpos.length === 3 && corpos.every((c) => igual(c, corpos[0])), `enquanto está saindo, só pergunta (foram ${corpos.length})`);
    S.rascunhos.set(ID[5], E['pedido · não saiu']);
    const leituras = vezes(S, PEDIDO);
    await botao(d, 'Fechar').last().click();
    await mostra(g, ['A última mensagem', 'Não saiu'], 'fechar relê o pedido, que diz que a mensagem não saiu');
    ok(vezes(S, PEDIDO) > leituras && (await focoNaFaixa(page, 'Mande até')), 'com o foco no alto da gaveta');

    // a mensagem que não saiu pode sair de novo, por um toque novo
    const antes = corpos[0].tentativa;
    S.respostas[ENVIAR] = () => E['mandado · não saiu'];
    await botao(g, 'Mandar').click();
    await noPasso(page, 'conferir');
    await fraseDe(d, 5).fill('enviar 5');
    await botao(d, 'Mandar').click();
    await noPasso(page, 'feito');
    ok(envios(S, ENVIAR).length === 4 && envios(S, ENVIAR)[3].tentativa !== antes, 'depois do "não saiu", o toque é outro');
    await fim(t, 'a resposta que se perde');
  }
  {
    // fechar no meio: a mensagem continua saindo, nada sai de novo, e a lista conta
    const S = doEnvio();
    const t = await abrir(W, { S });
    const { page, main } = t;
    const { g, d } = await abrirMandar(page, 'Bebidas Litoral');
    const soltar = segurar(S, ENVIAR);
    await fraseDe(d, 4).fill('enviar 4');
    await botao(d, 'Mandar').click();
    await noPasso(page, 'mandando');
    const leituras = vezes(S, LISTA);
    const saindo = { ...MANDA, ultimo: E['mandado · ainda mandando'].envios[0] };
    S.rascunhos.set(ID[4], daqui(P['pedido · litoral'], 4, saindo));
    S.prontos = { ...NA_LISTA, pedidos: NA_LISTA.pedidos.map((p) => (p.numero === 4 ? { ...p, envio: saindo } : p)) };
    await page.keyboard.press('Escape');
    await mostra(g, ['A última mensagem', 'Mandando'], 'fechado no meio, o pedido diz que a mensagem está saindo');
    ok(!(await g.getByRole('button', { name: /Mandar|Mudar|Abrir no/ }).count()), 'enquanto ela sai, nada mais se manda nem se muda');
    ok(vezes(S, LISTA) > leituras, 'e a lista relê');
    await mostra(main, ['mandando'], 'a lista também diz que ela está saindo');
    soltar();
    S.rascunhos.set(ID[4], daqui(P['pedido · virou pedido'], 4));
    await mostra(g, ['Este pedido pronto não está mais aberto.'], 'a gaveta acompanha sozinha, até saber', 12000);
    ok(envios(S, ENVIAR).length === 1, 'uma mensagem só');
    await page.keyboard.press('Escape');
    await mostra(main, [NOME_DO_PEDIDO, 'esperando a resposta'], 'e o pedido entra na lista sozinho, com o caminho dele', 12000);
    await fim(t, 'fechar no meio');
  }
  {
    // as recusas: nada do que a pessoa escreveu se perde, e o que mudou aparece antes de mandar
    const S = doEnvio();
    const t = await abrir(W, { S });
    const { page } = t;
    let { g, d } = await abrirMandar(page, 'Bebidas Litoral');
    const tocar = async (n) => {
      await fraseDe(d, n).fill(`enviar ${n}`);
      await botao(d, 'Mandar').click();
    };
    const outroTexto = DA_PREVIA.texto.replace('25 fardos', '30 fardos');
    S.recusas[ENVIAR] = [E['recusa · texto mudou']];
    await campo(d, 'A mensagem').fill(outroTexto);
    await tocar(4);
    await mostra(d, ['O produto e a quantidade mudam no pedido, não no texto.', 'Falta: Refrigerante em lata: 25 fardos de 12 latas.', 'Nada foi mandado.'], 'a quantidade não muda pelo texto');
    ok((await campo(d, 'A mensagem').inputValue()) === outroTexto && (await focoNaFaixa(page, 'O produto e a quantidade mudam no pedido')), 'o texto que a pessoa escreveu fica, e o foco vai ao recado');

    S.recusas[ENVIAR] = [E['recusa · contato mudou']];
    const comRecado = `${DA_PREVIA.texto}\n\nObrigada!`;
    await campo(d, 'A mensagem').fill(comRecado);
    const outroContato = { ...DA_PREVIA, para: 'vendas@exemplo.test', onde: 'vendas@exemplo.test' };
    S.previas[ID[4]] = { ...E.previa, mensagens: [outroContato] };
    await tocar(4);
    await mostra(d, ['O contato de Bebidas Litoral mudou enquanto você olhava. Confira para quem vai.', 'vendas@exemplo.test'], 'o contato que mudou aparece antes de mandar');
    ok((await fraseDe(d, 4).inputValue()) === '' && (await campo(d, 'A mensagem').inputValue()) === comRecado, 'a pessoa digita a frase de novo, e o texto dela continua');

    S.recusas[ENVIAR] = [E['recusa · falta o PIN'], E['recusa · PIN errado']];
    S.previas[ID[4]] = { ...S.previas[ID[4]], pin: true, teto: E['previa · com o PIN'].teto };
    await tocar(4);
    await mostra(d, ['Este envio pede o seu PIN de aprovação.', E.pin.frase], 'o teto que passou no meio pede o PIN');
    await fraseDe(d, 4).fill('enviar 4');
    ok(!(await botao(d, 'Mandar').isEnabled()), 'sem o PIN, não manda');
    await oPin(d).fill('123');
    ok(!(await botao(d, 'Mandar').isEnabled()), 'nem com o PIN pela metade');
    await oPin(d).fill(PIN);
    await botao(d, 'Mandar').click();
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito no campo dele');
    ok((await focoNo(page, 'Digite o seu PIN de aprovação')) && (await oPin(d).inputValue()) === '' && (await fraseDe(d, 4).inputValue()) === 'enviar 4', 'o foco vai ao PIN, vazio, e a frase continua');
    await oPin(d).fill(PIN);
    await oPin(d).press('Enter');
    ok(await avisou(page, 'Mandado: Caio, por e-mail.'), 'com o PIN certo, vai');
    const corpos = envios(S, ENVIAR);
    foi(corpos.map((c) => [c.itens[0].para, c.itens[0].texto === comRecado, c.pin ?? null]), [[DA_PREVIA.para, false, null], [DA_PREVIA.para, true, null], ['vendas@exemplo.test', true, null], ['vendas@exemplo.test', true, PIN], ['vendas@exemplo.test', true, PIN]], 'cada toque leva o contato e o texto que estavam na tela, e o PIN só quando ele é pedido');
    ok(new Set(corpos.map((c) => c.tentativa)).size === 5, 'cada toque depois de uma recusa é outro');
    await semAvisos(page);

    // sem por onde mandar, e a marca escolhida na gaveta
    S.previas[ID[5]] = SEM_CANAL;
    ({ g, d } = await abrirMandar(page, 'Hortifrúti Vale Verde'));
    ok(!(await botao(d, 'Mandar').count()) && (await campo(d, 'A mensagem').getAttribute('readonly')) !== null, 'sem por onde mandar, o texto é só para copiar');
    await page.keyboard.press('Escape');
    await sumiu(d);
    await page.keyboard.press('Escape');
    await sumiu(g);
    await fim(t, 'as recusas');
  }
  {
    // a marca vai com o pedido, na prévia e no envio
    const S = doEnvio();
    const comMarcas = daqui(P['pedido · com marcas'], 4);
    const refri = comMarcas.itens.find((i) => i.marcas.length).itemId;
    S.rascunhos.set(ID[4], comMarcas);
    const t = await abrir(W, { S });
    const { page } = t;
    const g = await abrirPedido(page, 'Bebidas Litoral');
    await botao(g, 'Mandar').click();
    ok((await focoNo(page, 'Marca de Refrigerante em lata')) && !envios(S, PREVIA).length, 'sem a marca, o foco vai a ela, e o diálogo não abre');
    await campo(g, 'Marca de Refrigerante em lata').selectOption('Azul');
    await botao(g, 'Mandar').click();
    await noPasso(page, 'conferir');
    const d = oMandar(page);
    await fraseDe(d, 4).fill('enviar 4');
    await botao(d, 'Mandar').click();
    ok(await avisou(page, 'Mandado: Caio, por e-mail.'), 'com a marca escolhida, vai');
    const marcas = [{ itemId: refri, marca: 'Azul' }];
    foi(envios(S, PREVIA), [{ itens: [{ id: ID[4], marcas }] }], 'a prévia já leva a marca');
    foi(envios(S, ENVIAR).map(semTentativa), [{ ...DO_4, itens: [{ ...DO_4.itens[0], marcas }] }], 'e o envio também');
    await fim(t, 'a marca');
  }
  {
    // o PIN que chega depois não puxa o cursor (ERR-2028)
    const S = doEnvio();
    const t = await abrir(W, { S });
    const { page } = t;
    const g = await abrirPedido(page, 'Distribuidora Boa Mesa');
    const soltar = segurar(S, LER_PIN);
    await botao(g, 'Mandar').click();
    await noPasso(page, 'conferir');
    const d = oMandar(page);
    await fraseDe(d, 6).click();
    await page.keyboard.type('enviar');
    soltar();
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    await page.keyboard.type(' 6');
    ok(await ate(async () => (await fraseDe(d, 6).inputValue()) === 'enviar 6' && (await oPin(d).inputValue()) === ''), 'o PIN que chega depois não leva o cursor embora da frase');
    ok(await focoNo(page, 'Para mandar, digite enviar 6'), 'e o foco continua nela');
    await fim(t, 'o PIN que chega depois');
  }
  {
    // no que deu: "recebeu", "não chegou" e "respondeu"
    const S = doEnvio({ prontos: E['lista · não sei'] });
    S.rascunhos.set(ID[5], E['pedido · não sei']);
    const t = await abrir(W, { S });
    const { page, main } = t;
    let g = await abrirPedido(page, 'Hortifrúti Vale Verde');
    S.falhas[RESOLVER] = 1;
    await botao(g, 'Não chegou').click();
    await mostra(g, ['Não consegui guardar agora. Tente de novo.', 'Não sei se foi'], 'a resposta que não foi guardada é dita, e nada muda');
    S.rascunhos.set(ID[5], E['pedido · não saiu']);
    await botao(g, 'Não chegou').click();
    await mostra(g, ['Não saiu', 'Mandar'], '"Não chegou" libera o pedido para sair de novo');
    foi(S.envios.filter((e) => e.rota === RESOLVER).map((e) => [e.id, e.corpo]), [[NAO_SEI.id, { recebeu: false }], [NAO_SEI.id, { recebeu: false }]], 'a resposta vai na mensagem certa');
    await page.keyboard.press('Escape');
    await sumiu(g);
    S.rascunhos.set(ID[5], E['pedido · não sei']);
    g = await abrirPedido(page, 'Hortifrúti Vale Verde');
    Object.assign(S, { prontos: E['lista · depois de mandar'], listas: [...E['listas · depois de mandar'], ...P.listas] });
    await botao(g, 'Ele recebeu').click();
    ok(await ate(() => envios(S, RESOLVER).length === 3), '"Ele recebeu" também se guarda');
    foi(envios(S, RESOLVER).at(-1), { recebeu: true }, '"Ele recebeu" vai como verdadeiro');
    await mostra(main, [NOME_DO_PEDIDO], 'o pedido que ele recebeu entra na lista sozinho');
    await page.keyboard.press('Escape');
    await sumiu(g);

    await deNovo(t, 'Pedidos', { prontos: E['lista · sem resposta'] });
    g = await abrirCaminho(page);
    await botao(g, 'Ele respondeu').click();
    await botao(g, 'Cancelar').click();
    ok((await sumiu(campo(g, 'O que ele respondeu (opcional)'))) && (await focoNaFaixa(page, 'Sem resposta')), 'cancelar fecha o campo, e o foco volta à situação');
    await botao(g, 'Ele respondeu').click();
    await campo(g, 'O que ele respondeu (opcional)').fill('  Confirmado. Entrego quarta, às 9h.  ');
    S.prontos = E['lista · respondida'];
    await botao(g, 'Guardar a resposta').click();
    await mostra(g, ['Respondeu', '"Confirmado. Entrego quarta, às 9h."'], 'a resposta marcada aparece, com quem marcou');
    foi(S.envios.filter((e) => e.rota === RESPOSTA).map((e) => [e.id, e.corpo]), [[MANDADO.id, { texto: 'Confirmado. Entrego quarta, às 9h.' }]], 'vai o texto, sem os espaços das pontas');
    await page.keyboard.press('Escape');
    await sumiu(g);
    await mostra(main, ['respondeu'], 'e a lista mostra que ele respondeu');
    await deNovo(t, 'Pedidos', { prontos: E['lista · sem resposta'] });
    g = await abrirCaminho(page);
    await botao(g, 'Ele respondeu').click();
    await botao(g, 'Guardar a resposta').click();
    ok(await ate(() => envios(S, RESPOSTA).length === 2), 'sem escrever nada, também se marca');
    foi(envios(S, RESPOSTA).at(-1), {}, 'e o corpo vai vazio');
    await page.keyboard.press('Escape');
    await sumiu(g);
    await deNovo(t, 'Pedidos', { prontos: E['lista · sem resposta'] });
    g = await abrirCaminho(page);
    await botao(g, 'Enviar ao fornecedor').click();
    ok(await ate(() => painel(page, 'Enviar ao fornecedor').isVisible()), 'quem não respondeu recebe de novo pela mão da pessoa');
    await fim(t, 'no que deu');
  }
  {
    // pedir ao presidente, e o que mudou no meio
    const S = doEnvio({ prontos: DO_GERENTE, listas: P['listas · gerente'] });
    S.rascunhos.set(ID[6], E['pedido · mesa · gerente']);
    S.previas[ID[6]] = E['previa · gerente passa do teto'];
    const t = await abrir(W, { S, token: daLoja('gerente', SEM_VALORES, LOJA) });
    const { page } = t;
    const g = await abrirPedido(page, 'Distribuidora Boa Mesa');
    await botao(g, 'Pedir ao presidente').click();
    await noPasso(page, 'conferir');
    const d = oMandar(page);
    S.falhas[PEDIR_AO_PRESIDENTE] = 1;
    await botao(d, 'Pedir ao presidente').click();
    await mostra(d, ['Não consegui pedir agora.', 'Nada foi mandado.'], 'o pedido ao presidente que não foi é dito');
    await botao(d, 'Pedir ao presidente').click();
    ok((await avisou(page, 'Pedido ao presidente.')) && (await sumiu(d)), 'pedir avisa e fecha');
    foi(S.envios.filter((e) => e.rota === PEDIR_AO_PRESIDENTE).map((e) => [e.id, e.corpo]), [[ID[6], { versao: 1 }], [ID[6], { versao: 1 }]], 'vai só a versão que a pessoa viu');
    ok((await focoNaFaixa(page, 'Mande até amanhã')) && (await sumiu(botao(g, 'Pedir ao presidente'))), 'pediu uma vez: o botão sai, e o foco vai ao alto do pedido');
    ok(!envios(S, ENVIAR).length, 'e nada foi mandado ao fornecedor');
    await fim(t, 'pedir ao presidente');
  }
  {
    // o teto do dia pede o PIN, e leva junto o que mais mudou
    const S = doEnvio();
    const t = await abrir(W, { S, caminho: '/compras-config', espera: '#compras-ajustes-titulo' });
    const { page, main } = t;
    await ajuste(page, 'tetoDiaCentavos').selectOption('100000');
    await ajuste(page, 'mandarPor').selectOption('email');
    await botao(main, 'Salvar alterações').click();
    const d = painel(page, 'Mudar o teto de pedidos?');
    await oPin(d).waitFor({ state: 'visible', timeout: 8000 });
    ok(!envios(S, AJUSTES).length && !(await botao(d, 'Salvar com o PIN').isEnabled()), 'o teto não se salva sem o PIN');
    S.recusas[AJUSTES] = [E['recusa · PIN errado']];
    await oPin(d).fill(PIN);
    await botao(d, 'Salvar com o PIN').click();
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito no campo');
    S.falhas[AJUSTES] = 1;
    await oPin(d).fill(PIN);
    await botao(d, 'Salvar com o PIN').click();
    await mostra(d, ['Não consegui salvar agora.', 'Nada mudou.'], 'a falha é dita, com o diálogo aberto');
    await oPin(d).fill(PIN);
    await oPin(d).press('Enter');
    ok((await avisou(page, 'Ajustes salvos.')) && (await sumiu(d)), 'com o PIN certo, salva e fecha');
    foi(envios(S, AJUSTES), Array(3).fill({ tetoDiaCentavos: 100000, mandarPor: 'email', pin: PIN }), 'o teto e a outra alteração vão juntos, com o PIN');
    ok((await ate(async () => (await ajuste(page, 'tetoDiaCentavos').inputValue()) === '100000')) && (await focoEm(page, 'compras-ajustes-titulo')), 'a tela fica com o teto novo, e o foco vai ao título');
    await semAvisos(page);
    await ajuste(page, 'gerenteManda').click();
    await botao(main, 'Salvar alterações').click();
    ok(await ate(() => envios(S, AJUSTES).length === 4), 'o que não é o teto se salva sem o PIN');
    foi(envios(S, AJUSTES).at(-1), { gerenteManda: false }, 'e vai sozinho');
    await ajuste(page, 'tetoDiaCentavos').selectOption('0');
    await botao(main, 'Salvar alterações').click();
    await mostra(d, ['Sem teto, todo pedido passa a pedir o seu PIN.', 'Hoje o teto é de R$ 1.000.'], 'tirar o teto diz o que muda');
    await botao(d, 'Voltar').click();
    ok((await sumiu(d)) && envios(S, AJUSTES).length === 4 && (await ate(() => botao(main, 'Salvar alterações').isVisible())), 'voltar não muda nada, e a alteração continua por salvar');
    await fim(t, 'o teto do dia');
  }
  {
    // o modelo da Meta: cada situação, e mandar para a análise
    const S = doEnvio({ modelo: E['modelo · sem WhatsApp'] });
    const t = await abrir(W, { S, caminho: '/compras-config', espera: '#compras-ajustes-titulo' });
    const { page, main } = t;
    const oModelo = (qual) => main.locator(`[data-qual="${qual}"]`);
    for (const [qual, trechos] of [
      ['sem WhatsApp', ['A loja não tem um WhatsApp ligado ao Regem', 'Até lá, os pedidos vão por e-mail.']],
      ['dispensa', ['Não precisa', 'O WhatsApp ligado pelo QR Code manda sem modelo.']],
      ['em análise', ['A Meta está analisando', 'A resposta dela aparece aqui.']],
      ['aprovado', ['Aprovado pela Meta', 'O pedido sai pelo WhatsApp a qualquer hora.']],
      ['falta', ['Falta mandar para a Meta aprovar']],
    ]) {
      S.modelo = E[`modelo · ${qual}`];
      await irA(t, '/compras-config', '#compras-ajustes-titulo');
      await mostra(oModelo('pedido'), trechos, `o modelo da Meta: ${qual}`);
      ok((await botao(oModelo('pedido'), 'Mandar para a Meta aprovar').count()) === (qual === 'falta' ? 1 : 0), `${qual}: o botão só aparece quando há o que mandar`);
    }
    S.recusas[MODELO] = [{ status: 409, code: 'MODELO_NAO_FOI', message: 'Não consegui mandar o modelo agora. Tente de novo daqui a pouco.' }];
    await botao(oModelo('pedido'), 'Mandar para a Meta aprovar').click();
    await mostra(main, ['Não consegui mandar o modelo agora. Tente de novo daqui a pouco.'], 'o modelo que não foi é dito');
    await botao(oModelo('pedido'), 'Mandar para a Meta aprovar').click();
    ok(await avisou(page, 'Modelo mandado para a Meta.'), 'mandar o modelo avisa');
    await mostra(oModelo('pedido'), ['A Meta está analisando'], 'e a situação muda');
    foi(envios(S, MODELO), [{}, {}], 'mandar o modelo não leva nada no corpo');

    // o da cobrança é outro texto, com o pedido de aprovação à parte
    await mostra(oModelo('cobranca'), ['Não precisa'], 'com o WhatsApp do QR Code, a cobrança também não precisa de modelo');
    S.modeloDaCobranca = DA_COBRANCA;
    await irA(t, '/compras-config', '#compras-ajustes-titulo');
    await mostra(oModelo('cobranca'), ['Falta mandar para a Meta aprovar', 'Sem isso, a cobrança só sai pelo WhatsApp para quem escreveu à loja nas últimas 24 horas.', DA_COBRANCA.texto], 'o modelo da cobrança que falta');
    await semAvisos(page);
    await botao(oModelo('cobranca'), 'Mandar para a Meta aprovar').click();
    ok(await avisou(page, 'Modelo mandado para a Meta.'), 'mandar o da cobrança avisa');
    await mostra(oModelo('cobranca'), ['A Meta está analisando'], 'e a situação dele muda');
    foi(S.pedidos.filter((x) => x.startsWith(MODELO)).map((x) => x.split('?')[1]), ['qual=pedido', 'qual=pedido', 'qual=cobranca'], 'cada um vai com o nome dele, e só o que a pessoa mandou');
    await fim(t, 'o modelo da Meta');
  }
  {
    // o sim do fornecedor: o dia, o telefone que a pessoa viu, e desfazer
    const S = doEnvio();
    const t = await abrir(W, { S, caminho: '/cadastros?secao=fornecedor', espera: 'main button[aria-label^="Abrir:"]' });
    const { page } = t;
    const g = await abrirEntrega(page);
    await campo(g, 'O dia em que ele aceitou').fill('2027-01-13');
    await botao(g, 'Anotar que ele aceitou').click();
    await mostra(g, ['Diga o dia em que ele aceitou: hoje ou antes.'], 'um dia que ainda não chegou não vale');
    ok((await focoNo(page, 'O dia em que ele aceitou')) && !envios(S, ACEITE).length, 'o foco volta ao dia, e nada foi mandado');
    await botao(g, 'sexta').click();
    await campo(g, 'O dia em que ele aceitou').fill('2026-10-05');
    ok(await sumiu(g.getByRole('alert')), 'trocado o dia, o aviso sai');
    await botao(g, 'Anotar que ele aceitou').click();
    ok(await avisou(page, 'Anotado: ele aceita receber pelo WhatsApp da loja.'), 'anotar avisa');
    await mostra(g, ['Aceitou receber no (21) 90000-0000 em 05/10/2026.'], 'e o sim aparece, com o dia');
    ok((await botao(g, 'sexta').getAttribute('aria-pressed')) === 'true' && (await botao(g, 'Guardar').isEnabled()), 'o dia de entrega que a pessoa ainda não guardou continua marcado');
    await semAvisos(page);
    const outroTelefone = { ...E['entrega · com aceite'], telefone: '(21) 90000-0001', aceite: { ...E['entrega · com aceite'].aceite, vale: false } };
    S.recusas[ACEITE] = [{ status: 409, code: 'TELEFONE_MUDOU', message: 'O telefone dele mudou enquanto você olhava. Confira o de agora.', details: { entrega: outroTelefone } }];
    await botao(g, 'Ele não aceita mais').click();
    await mostra(g, ['O telefone dele mudou enquanto você olhava. Confira o de agora.', 'Telefone do cadastro: (21) 90000-0001'], 'o telefone que mudou aparece antes de anotar');
    foi(S.envios.filter((e) => e.rota === ACEITE).map((e) => e.corpo), [{ em: '2026-10-05', telefone: '(21) 90000-0000' }, { em: null, telefone: '(21) 90000-0000' }], 'vai o dia e o telefone que a pessoa viu; desfazer leva o dia vazio');
    await fim(t, 'o sim do fornecedor');
  }
  {
    // a supervisão não manda, mas marca a resposta que chegou
    const naoManda = { acao: 'nao', porque: 'Quem manda é o presidente ou o gerente da loja.', pediu: null, ultimo: null };
    const S = doEnvio({
      prontos: { ...DO_GERENTE, pedidos: DO_GERENTE.pedidos.map((p) => ({ ...p, envio: naoManda })), enviados: E['lista · sem resposta'].enviados },
      listas: [...E['listas · depois de mandar'], ...P['listas · gerente']],
    });
    S.rascunhos.set(ID[4], daqui(P['pedido · litoral · gerente'], 4, naoManda));
    S.rascunhos.set(ID[5], { ...E['pedido · não sei'], envio: { ...naoManda, ultimo: NAO_SEI } });
    const t = await abrir(W, { S, token: daLoja('supervisao', SEM_VALORES, LOJA) });
    const { page } = t;
    let g = await abrirPedido(page, 'Bebidas Litoral');
    ok(!(await g.getByRole('button', { name: /^Mandar$|Pedir ao presidente/ }).count()) && (await botao(g, 'Abrir no meu WhatsApp').count()) === 1, 'a supervisão não manda pelo Regem, e abre a mensagem como sempre');
    await page.keyboard.press('Escape');
    await sumiu(g);
    g = await abrirPedido(page, 'Hortifrúti Vale Verde');
    await mostra(g, ['Não sei se foi'], 'ela vê que não se sabe se foi');
    ok(!(await g.getByRole('button', { name: /Ele recebeu|Não chegou/ }).count()), 'e quem diz é quem manda');
    await page.keyboard.press('Escape');
    await sumiu(g);
    g = await abrirCaminho(page);
    ok((await botao(g, 'Ele respondeu').count()) === 1, 'a resposta que chegou ela marca');
    await fim(t, 'a supervisão');
  }
}
