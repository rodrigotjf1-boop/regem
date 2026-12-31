// Roteiro de tela dos RECOLHIDOS DA ANVISA, DO PRATO FORA DE VENDA E DO "PASSEI MAL" (fase S4 da "Segurança dos alimentos", mig 637;
// `mockups/regem-seguranca-dos-alimentos.html`, aba "Quando dá problema", SA-9 a SA-13), contra o app buildado, com o servidor simulado de
// `alimentos-simulados.mjs`: cada resposta é a que a porta devolveu num banco de teste (ERR-1919).
// - Estoque › Validades › Recolhidos: a faixa, a leitura da lista (sem leitura, lendo, não abriu hoje, tente depois), as situações contadas e
//   uma loja por vez. "Nada foi recolhido" só com a lista lida;
// - a gaveta de CADA produto; conferir o lote (a foto lida, a que não leu, a que não foi, a escolha sem o lote, o que mudou no meio, a
//   resposta que se perdeu); a etiqueta "NÃO USAR"; tirar o prato de venda, com o que cada canal respondeu;
// - Cadastros › Cardápio: a faixa dos fora de venda e o "Voltar a vender" com o PIN (errado, sem PIN criado, numa loja só, o que mudou), sem
//   perder o cursor quando o último volta; o balcão, a mesa e a Gestão do catálogo dizem "Fora de venda" e não vendem;
// - Atendimento: o painel do caso com os textos e os botões do servidor, cada passo com o corpo exato, o texto que vai ao campo da conversa e
//   nunca sai sozinho, surto, sem pedido, sem loja, fechado; desligada ou sem alcance, o caso é o de sempre;
// - o layout: nas 16 larguras, o que muda de arranjo; em quatro, CADA gaveta e CADA diálogo, com nomes compridos (V45); trocar de largura não
//   fecha o diálogo (ERR-347); em volta da largura em que a tabela vira cartões, 1 px por vez, nenhuma barra (ERR-2031).
// `ROTEIRO_SO=oLote,oCaso`: só esses blocos (para acertar uma tela).
import { isDeepStrictEqual } from 'node:util';
import { abrirCaso as abrirPelaFila, abrirDetalhes, historicoDoCaso, umaLinha } from './comum.mjs';
import { CONFIG_DO_ROBO } from './foto-na-conversa.mjs';
import { ate, avisou, chega, focoEm, semAvisos, sumiu } from './medidas.mjs';
import {
  AGORA, A_BATATA, CASO, CENTRO, CHAVE, DA_REDE, FOTO_GUARDADA, NORTE, O_XBACON, PIN, R, RECOLHIDO, UMA_FOTO, XBACON_DO_CASO, XBACON_DO_RECOLHIDO, aparece, botao,
  campo, desligado, dialogo, elo, envios, escolha, leituras, levou, limpo, osNomes, painel, palco, porOPin, servidor, texto, ultimo,
} from './alimentos-simulados.mjs';

const TELA = '/operacao?aba=validades&parte=recolhidos';
const TITULO = '#recolhidos-titulo';
const P = '/seguranca-alimentos';
const LISTA = `GET ${P}/recolhidos`;
const FORA = `${P}/fora-de-venda`;
const DO_CASO = `${P}/casos/${CASO}`;
const NOME = { pimenta: 'Pimenta-do-reino moída', oregano: 'Orégano', coco: 'Leite de coco' };
const XBACON = 'X-bacon especial';

const doRecolhido = (apelido, acao) => `POST ${P}/recolhidos/${RECOLHIDO[apelido]}/${acao}`;
const situacoes = async (page) => (await page.locator('main [role="group"][aria-label="Situação"] button').allTextContents()).map(limpo).join('|');
const linhaDo = (page, nome) => page.locator('main').locator('tr, li').filter({ has: botao(page, `Abrir: ${nome}`) }).last();
async function abrirProduto(page, apelido, nome = NOME[apelido]) {
  await botao(page.locator('main'), `Abrir: ${nome}`).first().click();
  const g = painel(page, nome);
  await g.locator('#recolhido-corpo').waitFor();
  return g;
}
const DAS_PARTES = '[role="group"][aria-label="Partes de Validades"]';

// ── a lista ──────────────────────────────────────────────────────────────────────────────
async function osRecolhidos({ abrir, fim, ok }) {
  for (const w of [1280, 375]) {
    const a = await abrir(w, { caminho: TELA, espera: TITULO });
    const { page, S, main } = a;
    const { centro, norte } = R.recolhidos;
    ok((await chega(main, ['Recolhidos que a loja comprou', centro.faixa.titulo, centro.faixa.texto, centro.leitura.titulo, centro.leitura.texto])).ok, `${w}px: a faixa e de quando é a lista`);
    ok((await situacoes(page)) === 'Todos 3|Confira o lote 2|Já tinha acabado 1', `${w}px: as situações contadas — ${await situacoes(page)}`);
    for (const i of centro.itens) {
      const t = await chega(linhaDo(page, i.nome), [i.nome, i.marca, i.disse, i.publicado, i.naLoja, i.comprado, i.situacaoNome]);
      ok(t.ok, `${w}px: ${i.nome}: o que a Anvisa disse e o que há na loja — faltou ${t.faltam.join(' | ')}`);
    }
    ok(!(await botao(main, 'Tentar de novo').count()), `${w}px: com a lista de hoje lida, não há o que tentar`);
    await main.getByRole('button', { name: /^Já tinha acabado/ }).click();
    ok((await ate(async () => (await main.getByRole('button', { name: /^Abrir: / }).count()) === 1)) && (await botao(main, `Abrir: ${NOME.coco}`).count()) === 1, `${w}px: a situação mostra só os dela`);
    await main.getByRole('combobox', { name: 'Loja' }).selectOption(NORTE.id);
    ok(
      (await chega(main, [norte.leitura.titulo, norte.leitura.texto])).ok && leituras(S, LISTA).at(-1) === `${LISTA}?lojaId=${NORTE.id}` && !(await main.getByRole('button', { name: /^Abrir: / }).count()),
      `${w}px Loja Norte: nada recolhido, com a hora da leitura`,
    );
    await main.locator(DAS_PARTES).getByRole('button', { name: 'Lotes' }).click();
    ok((await sumiu(page.locator(TITULO))) && page.url().endsWith('/operacao?aba=validades'), `${w}px: "Lotes" volta aos de sempre — ${page.url()}`);
    ok(!S.envios.length, `${w}px: ver não grava nada`);
    await fim(`${w}px lista`, a);
  }

  const g = await abrir(1280, { S: servidor({ quem: 'gerente' }), caminho: TELA, espera: TITULO });
  ok(!(await g.main.getByRole('combobox', { name: 'Loja' }).count()) && (await chega(g.main, [CENTRO.nome])).ok, 'gerente: só a loja dele');
  await fim('gerente', g);
  // o endereço de um aviso abre o produto, na loja dele: a tela do Estoque a põe em uso antes de ler
  const v = await abrir(1280, { caminho: `${TELA}&loja=${CENTRO.id}&produto=${RECOLHIDO.pimenta}`, espera: '#recolhido-corpo' });
  const emUso = await v.page.evaluate(() => localStorage.getItem('regen_unidade_atual'));
  ok(emUso === CENTRO.id && leituras(v.S, LISTA)[0] === LISTA, `aviso: a loja dele fica em uso, e só se lê nela — ${emUso} · ${leituras(v.S, LISTA).join(' | ')}`);
  ok(await aparece(painel(v.page, NOME.pimenta)), 'aviso: abre a gaveta do produto que ele trouxe');
  await fim('aviso', v);
  // desligada, a aba é a de antes: só os lotes
  const d = await abrir(1280, { S: servidor({ ligada: false }), caminho: TELA, espera: 'main' });
  await d.page.waitForTimeout(1200);
  ok(!(await d.main.locator(DAS_PARTES).count()) && !(await d.main.getByText('Recolhidos').count()) && !leituras(d.S, LISTA).length, 'desligada: sem a parte, e nenhuma leitura dela');
  await fim('desligada', d);
}

// ── a leitura da lista da Anvisa ─────────────────────────────────────────────────────────
async function aLeitura({ abrir, fim, ok }) {
  const ler = `POST ${P}/recolhidos/ler-agora`;
  const nadaFoi = (main) => main.getByText(/[Nn]ada (do que a loja comprou )?foi recolhido/).count();
  let a = await abrir(1280, { S: servidor({ recolhidos: 'recolhidos · sem leitura', lerAgora: 'feito · lendo', depoisDeLer: 'recolhidos' }), caminho: TELA, espera: TITULO });
  const sem = R['recolhidos · sem leitura'].leitura;
  ok((await chega(a.main, [sem.titulo, sem.texto])).ok && !(await nadaFoi(a.main)), 'sem leitura: a tela diz que ainda não leu, e não que está tudo certo');
  await botao(a.main, 'Tentar de novo').click();
  const lendo = R['feito · lendo'].lista.leitura;
  ok((await levou(a.S, ler, {})) && (await chega(a.main, [lendo.titulo, lendo.texto])).ok && (await sumiu(botao(a.main, 'Tentar de novo'))), 'lendo: a tela diz que está lendo');
  ok(!(await nadaFoi(a.main)), 'lendo: e ainda não diz o que achou');
  ok(await aparece(botao(a.main, `Abrir: ${NOME.pimenta}`), 16_000), 'lendo: a lista chega sozinha quando a leitura termina');
  await fim('sem leitura', a);

  a = await abrir(375, { S: servidor({ recolhidos: 'recolhidos · não abriu hoje' }), caminho: TELA, espera: TITULO });
  const nao = R['recolhidos · não abriu hoje'].leitura;
  ok((await chega(a.main, [nao.titulo, nao.texto])).ok && (await a.main.locator('[data-leitura="fora-do-dia"]').count()) === 1, 'não abriu hoje: diz de quando é a última leitura');
  ok(!(await nadaFoi(a.main)) && (await a.main.getByRole('button', { name: /^Abrir: / }).count()) === 3, 'não abriu hoje: e os da última leitura continuam na lista');
  await botao(a.main, 'Tentar de novo').click();
  ok(await avisou(a.page, R['feito · espere'].feito), 'não abriu hoje: a tentativa de há pouco diz quando tentar de novo');
  await fim('não abriu hoje', a);

  a = await abrir(1280, { S: servidor({ falhas: [{ rota: LISTA, status: 500 }] }), caminho: TELA, espera: 'text=Não consegui carregar os recolhidos agora.' });
  ok(!(await nadaFoi(a.main)), 'com erro: a tela diz que não leu');
  await botao(a.main, 'Tentar de novo').first().click();
  ok(await aparece(botao(a.main, `Abrir: ${NOME.pimenta}`)), 'com erro: e a nova tentativa traz a lista');
  await fim('com erro', a);
}

// ── cada gaveta ──────────────────────────────────────────────────────────────────────────
const textosDoProduto = (g) => [
  g.marca, g.loja.nome, g.topo.titulo, g.topo.texto, ...g.passos.flatMap((p) => [p.titulo, p.texto]), g.anvisa.quando, g.anvisa.medida, g.anvisa.empresa, ...g.anvisa.produtos,
  g.anvisa.processo, g.compra.de, g.compra.em, g.compra.sobra, g.compra.lotes, ...g.onde.pratos.map((p) => p.nome), ...g.conferencias.flatMap((c) => [c.respostaNome, c.quem, c.quando, c.lote && `Lote ${c.lote}`]),
].filter(Boolean);
const botoesDoProduto = (g) => {
  const tira = g.pode.conferir && ['confira', 'separado'].includes(g.situacao);
  return [
    'Fechar', ...(tira ? g.onde.pratos.map((p) => `${p.fora ? 'Ver onde saiu' : 'Tirar de venda'}: ${p.nome}`) : []), ...g.conferencias.filter((c) => c.foto).map((c) => `Ver a foto: ${c.quando}`), 'Fechar',
    g.pode.etiquetas && 'Imprimir "NÃO USAR"', g.pode.conferir && (g.conferencias.length ? 'Conferir de novo' : 'Conferir o lote'),
  ].filter(Boolean);
};
async function asGavetas({ abrir, fim, ok }) {
  const S = servidor();
  const a = await abrir(1280, { S, caminho: TELA, espera: TITULO });
  const { page } = a;
  const conferir = async (apelido, g, r) => {
    const p = await abrirProduto(page, apelido);
    const t = await chega(p, textosDoProduto(g), 4000);
    const tem = await osNomes(p.getByRole('button'));
    ok(t.ok && isDeepStrictEqual(tem, botoesDoProduto(g)), `${r}: os textos e os botões do servidor — faltou ${t.faltam.slice(0, 3).join(' | ')}; botões ${isDeepStrictEqual(tem, botoesDoProduto(g)) ? 'certos' : tem.join(' | ')}`);
    const link = elo(p, 'Procurar a resolução');
    ok((await link.getAttribute('href')) === g.anvisa.diario && (await link.getAttribute('target')) === '_blank', `${r}: a resolução se procura no Diário Oficial do dia`);
    ok((await chega(p, ['A lista não diz. Estão na resolução, no Diário Oficial.'])).ok, `${r}: diz que o lote não está na lista`);
    await page.keyboard.press('Escape');
    await sumiu(p);
  };
  for (const [apelido, g] of Object.entries(R['gavetas dos recolhidos'])) await conferir(apelido, g, `gaveta de ${g.nome}`);
  for (const [apelido, nome] of [['oregano', 'feito · outro lote'], ['pimenta', 'feito · é o recolhido'], ['pimenta', 'feito · não dá para ler']]) {
    S.recolhidos[RECOLHIDO[apelido]] = structuredClone(R[nome].gaveta);
    await conferir(apelido, R[nome].gaveta, `gaveta de ${NOME[apelido]}, ${nome.slice(8)}`);
  }
  S.recolhidos[RECOLHIDO.pimenta] = structuredClone(R['gaveta do recolhido · com o prato fora']);
  await conferir('pimenta', R['gaveta do recolhido · com o prato fora'], 'gaveta com um prato fora de venda');
  await fim('gavetas', a);

  const e = await abrir(1280, { S: servidor({ falhas: [{ rota: `GET ${P}/recolhidos/${RECOLHIDO.coco}`, status: 500 }] }), caminho: TELA, espera: TITULO });
  await botao(e.main, `Abrir: ${NOME.coco}`).first().click();
  const p = painel(e.page, NOME.coco);
  await botao(p, 'Tentar de novo').click();
  ok(await aparece(p.locator('#recolhido-corpo')), 'gaveta que não abriu: a nova tentativa abre');
  await fim('gaveta que não abriu', e);
}

// ── conferir o lote ──────────────────────────────────────────────────────────────────────
async function oLote({ abrir, fim, ok }) {
  const daFoto = doRecolhido('oregano', 'lote/ler');
  const S = servidor({ falhas: [{ rota: daFoto, status: 503 }] });
  const a = await abrir(1280, { S, caminho: TELA, espera: TITULO });
  const { page, main } = a;
  // o orégano, com a foto
  let g = await abrirProduto(page, 'oregano');
  let d = await dialogo(page, g, 'Conferir o lote');
  const foto = d.locator('input[type="file"]').first();
  ok(await desligado(botao(d, 'Guardar')), 'lote: sem a resposta, não há o que guardar');
  await foto.setInputFiles(UMA_FOTO);
  ok((await chega(d, ['Dá para conferir sem ela.'])).ok, 'lote: a foto que não foi diz que dá para seguir sem ela');
  S.lote = 'lote · não leu';
  await foto.setInputFiles(UMA_FOTO);
  ok((await chega(d, [R['lote · não leu'].texto])).ok && (await campo(d, 'O lote que está na embalagem').inputValue()) === '', 'lote: a foto que não deu para ler pede o código escrito');
  S.lote = 'lote · lido';
  await foto.setInputFiles(UMA_FOTO);
  ok((await chega(d, [R['lote · lido'].texto])).ok && (await campo(d, 'O lote que está na embalagem').inputValue()) === R['lote · lido'].lote, 'lote: o código lido vai para o campo, para a pessoa conferir');
  await escolha(d, 'Não está na resolução').check();
  ok((await chega(d, ['O produto volta para a cozinha'])).ok, 'lote: cada resposta diz o que acontece');
  await botao(d, 'Guardar').click();
  const doOregano = R['gavetas dos recolhidos'].oregano;
  ok(
    (await levou(S, doRecolhido('oregano', 'lote'), { resposta: 'outro', lote: 'CF-2211', fotoRef: R['lote · lido'].fotoRef, versao: doOregano.versao })) && CHAVE.test(ultimo(S, doRecolhido('oregano', 'lote')).pedido),
    `lote: vão a resposta, o código, a foto e a versão — ${texto(ultimo(S, doRecolhido('oregano', 'lote')))}`,
  );
  const outro = R['feito · outro lote'].gaveta;
  ok((await avisou(page, R['feito · outro lote'].feito)) && (await sumiu(d)) && (await chega(g, [outro.topo.titulo, outro.topo.texto])).ok, 'lote: e a gaveta diz que não é o da loja');
  await semAvisos(page);
  await botao(g, `Ver a foto: ${outro.conferencias[0].quando}`).click();
  d = painel(page, `A foto do lote, ${outro.conferencias[0].quando}`);
  ok((await d.locator('img').first().getAttribute('src')) === outro.conferencias[0].foto, 'lote: "Ver a foto" abre a foto de quem conferiu');
  await page.keyboard.press('Escape');
  await sumiu(d);
  await page.keyboard.press('Escape');
  await sumiu(g);

  // a pimenta, sem dar para ler; o que mudou no meio
  g = await abrirProduto(page, 'pimenta');
  const rota = doRecolhido('pimenta', 'lote');
  d = await dialogo(page, g, 'Conferir o lote');
  await escolha(d, 'Não dá para ler o lote').check();
  S.recolhidos[RECOLHIDO.pimenta].versao = 'f'.repeat(24);
  await botao(d, 'Guardar').click();
  ok((await avisou(page, R['recusa · lote mudou'].corpo.message)) || (await chega(page.locator('body'), [R['recusa · lote mudou'].corpo.message])).ok, 'lote que mudou no meio: não grava por cima');
  await semAvisos(page);
  if (await d.count()) await page.keyboard.press('Escape');
  d = await dialogo(page, g, 'Conferir o lote');
  await escolha(d, 'Não dá para ler o lote').check();
  S.falhas.push({ rota, semRede: true, aplica: true });
  await botao(d, 'Guardar').click();
  ok((await chega(d.getByRole('alert'), [DA_REDE])).ok, 'resposta que se perdeu: diz para tocar de novo');
  await botao(d, 'Guardar').click();
  ok((await sumiu(d)) && envios(S, rota).at(-1).corpo.pedido === envios(S, rota).at(-2).corpo.pedido, 'resposta que se perdeu: a nova tentativa é a mesma, e não conta duas vezes');
  ok(isDeepStrictEqual(Object.keys(ultimo(S, rota)).sort(), ['pedido', 'resposta', 'versao']), `lote que não dá para ler: vai sem o código — ${texto(ultimo(S, rota))}`);
  const separado = R['feito · não dá para ler'].gaveta;
  ok((await chega(g, [separado.topo.titulo, separado.topo.texto])).ok && (await aparece(botao(g, 'Conferir de novo'))), 'lote que não dá para ler: continua separado, e dá para conferir de novo');
  await semAvisos(page);
  d = await dialogo(page, g, 'Conferir de novo', 'Conferir o lote');
  await escolha(d, 'É um dos lotes recolhidos').check();
  ok((await chega(d, ['Escreva o lote que está na embalagem.'])).ok && (await desligado(botao(d, 'Guardar'))), 'lote recolhido: pede o código que está na embalagem');
  await campo(d, 'O lote que está na embalagem').fill('  SS-0457 ');
  await botao(d, 'Guardar').click();
  ok(await levou(S, rota, { resposta: 'recolhido', lote: 'SS-0457', versao: separado.versao }), `lote recolhido: vai o código — ${texto(ultimo(S, rota))}`);
  ok((await sumiu(d)) && (await chega(g, ['O destino quem diz é o fabricante.'])).ok, 'lote recolhido: fica separado, e o destino é do fabricante');
  await page.keyboard.press('Escape');
  await sumiu(g);
  ok((await ate(async () => (await situacoes(page)) === 'Todos 3|Separado 1|Não é o seu lote 1|Já tinha acabado 1')) && !(await main.getByText(R.recolhidos.centro.faixa.titulo).count()), `lista: as situações mudam, e a faixa some — ${await situacoes(page)}`);
  await fim('lote', a);
}

// ── a etiqueta "NÃO USAR" ────────────────────────────────────────────────────────────────
async function asEtiquetas({ abrir, fim, ok }) {
  const a = await abrir(1280, { S: servidor({ semImpressora: true }), caminho: TELA, espera: TITULO });
  const { page, S } = a;
  const g = await abrirProduto(page, 'pimenta');
  const d = await dialogo(page, g, 'Imprimir "NÃO USAR"');
  const quantas = campo(d, 'Quantas etiquetas');
  ok((await quantas.inputValue()) === '3' && (await chega(d, ['Uma em cada embalagem.', '3 potes'])).ok, 'etiqueta: uma por embalagem que sobra');
  await quantas.fill('31');
  ok(await desligado(botao(d, 'Imprimir')), 'etiqueta: mais de 30 não vai');
  await quantas.fill('3');
  await botao(d, 'Imprimir').click();
  ok(await avisou(page, R['recusa · sem impressora'].corpo.message), 'etiqueta: sem impressora, diz onde cadastrar');
  await semAvisos(page);
  S.semImpressora = false;
  await botao(d, 'Imprimir').click();
  ok((await levou(S, doRecolhido('pimenta', 'etiquetas'), { quantas: 3 })) && (await avisou(page, R['feito · etiquetas'].feito)) && (await sumiu(d)), 'etiqueta: manda quantas, e diz que foram');
  await fim('etiqueta', a);
}

// ── tirar um prato de venda ──────────────────────────────────────────────────────────────
const SELO = { sai: 'Fora de venda', caminho: 'A caminho', falta: 'Falta você' };
async function tirarDeVenda({ abrir, fim, ok }) {
  const rota = `POST ${FORA}`;
  const S = servidor({ falhas: [{ rota: `GET ${FORA}/${XBACON_DO_RECOLHIDO}`, status: 500 }] });
  const a = await abrir(1280, { S, caminho: TELA, espera: TITULO });
  const { page } = a;
  const g = await abrirProduto(page, 'pimenta');
  await botao(g, `Tirar de venda: ${XBACON}`).click();
  let d = painel(page, 'Tirar de venda?');
  ok((await chega(d, ['Não consegui ver onde este prato está à venda agora. Nada mudou.'])).ok && !(await botao(d, 'Tirar de venda').count()), 'tirar: sem saber de onde sai, não há o botão');
  await botao(d, 'Tentar de novo').click();
  const { canais, combos } = R.retrato;
  ok((await chega(d, [`${XBACON} sai agora de todos os canais que o Regem controla.`, ...canais.flatMap((c) => [c.nome, c.frase]), combos[0], 'Cadastros › Cardápio'])).ok, 'tirar: diz de onde sai, que combo vai junto e onde se volta a vender');
  ok((await d.getByText(SELO.falta, { exact: true }).count()) === 1 && !(await d.getByText(SELO.caminho, { exact: true }).count()), 'tirar: e o canal que o Regem não pausa, antes de confirmar');
  ok(!envios(S, rota).length, 'tirar: abrir não tira nada');
  await botao(d, 'Tirar de venda').click();
  ok(await levou(S, rota, { origem: 'recolhido', origemId: RECOLHIDO.pimenta, produtoId: XBACON_DO_RECOLHIDO }), `tirar: vai o prato, com o aviso de onde veio — ${texto(ultimo(S, rota))}`);
  d = painel(page, 'Fora de venda');
  const feito = R['feito · tirou de venda'];
  ok((await chega(d, [feito.frase, ...feito.canais.flatMap((c) => [c.nome, c.frase])])).ok, 'tirou: o que cada canal respondeu');
  for (const [situacao, selo] of Object.entries(SELO)) {
    const n = feito.canais.filter((c) => c.situacao === situacao).length;
    ok((await d.getByRole('listitem').getByText(selo, { exact: true }).count()) === n, `tirou: "${selo}" em ${n}`);
  }
  ok(!(await botao(d, 'Tirar de venda').count()), 'tirou: não há o que tirar de novo');
  const lidos = leituras(S, `GET ${FORA}/${XBACON_DO_RECOLHIDO}`).length;
  ok(await ate(() => leituras(S, `GET ${FORA}/${XBACON_DO_RECOLHIDO}`).length > lidos, 13_000), 'tirou: a tela pergunta de novo enquanto um aplicativo não respondeu');
  await botao(d, 'Fechar').last().click();
  ok((await sumiu(d)) && (await aparece(botao(g, `Ver onde saiu: ${XBACON}`))) && (await g.getByText('Fora de venda', { exact: true }).count()) === 1, 'tirou: a gaveta do produto mostra o prato fora de venda');
  await botao(g, `Ver onde saiu: ${XBACON}`).click();
  ok((await chega(d, [`${XBACON} está fora de venda`, 'tirado por Paula Presidente'])).ok, 'já fora: diz quem tirou');
  await fim('tirar de venda', a);
}

// ── Cadastros › Cardápio: voltar a vender ────────────────────────────────────────────────
const CARDAPIO = '/produtos';
const COM_AS_LINHAS = 'button[aria-label^="Ações de "]';
const aFaixa = (page) => page.locator('[data-faixa-fora-de-venda]');
async function oCardapio({ abrir, fim, ok }) {
  const voltar = (i) => `POST ${FORA}/${i.produto.id}/voltar`;
  const a = await abrir(1280, { S: servidor({ fora: 'fora de venda' }), caminho: CARDAPIO, espera: COM_AS_LINHAS });
  const { page, S, main } = a;
  ok((await chega(aFaixa(page), ['2 produtos fora de venda', A_BATATA.produto.nome, XBACON, 'Só volta a vender com o PIN.'])).ok, 'cardápio: a faixa diz quantos estão fora, e quais');
  ok((await chega(main, ['fora de venda em Loja Centro, Loja Norte'])).ok, 'cardápio: e a linha do produto diz em que lojas');
  await botao(aFaixa(page), 'Ver e voltar a vender').click();
  const g = painel(page, 'Fora de venda');
  const como = (i) => i.lojas.flatMap((l) => [l.nome, `desde ${l.desde}`, `tirado por ${l.quem}`, l.porQue]);
  ok((await chega(g, [...R['fora de venda'].itens.flatMap((i) => [i.produto.nome, ...como(i)]), 'Voltam junto: Trio X-bacon.'])).ok, 'fora de venda: cada um com a loja, a hora, quem tirou e por quê');

  // a batata, numa loja só: o PIN errado e o que mudou
  let d = await dialogo(page, g, `Voltar a vender: ${A_BATATA.produto.nome}`, 'Voltar a vender');
  ok((await chega(d, [A_BATATA.produto.nome])).ok, 'voltar: diz que prato é');
  ok(!(await d.locator('input[type="checkbox"]').count()) && (await desligado(botao(d, 'Voltar a vender'))), 'voltar: numa loja só, não há o que escolher, e falta o PIN');
  await porOPin(d, '111111');
  await botao(d, 'Voltar a vender').click();
  ok((await chega(d, [R['recusa · PIN errado ao voltar'].corpo.message])).ok, 'voltar: o PIN errado diz quantas tentativas restam');
  S.fora.itens[0].visto = 'a'.repeat(24);
  await porOPin(d);
  await botao(d, 'Voltar a vender').click();
  ok((await chega(page.locator('body'), [R['recusa · a lista mudou'].corpo.message])).ok, 'voltar: o que mudou no meio não volta sem conferir');
  if (await d.count()) await page.keyboard.press('Escape');
  await sumiu(d);
  await semAvisos(page);
  d = await dialogo(page, g, `Voltar a vender: ${A_BATATA.produto.nome}`, 'Voltar a vender');
  await porOPin(d);
  await botao(d, 'Voltar a vender').click();
  ok(await levou(S, voltar(A_BATATA), { lojaIds: [CENTRO.id], visto: 'a'.repeat(24), pin: PIN }), 'voltar: vão a loja, o que a pessoa viu e o PIN');
  ok((await sumiu(d)) && (await chega(g, [R['feito · voltou a vender'].frase])).ok && (await sumiu(botao(g, `Voltar a vender: ${A_BATATA.produto.nome}`))), 'voltar: a gaveta diz que voltou, e o prato sai da lista');

  // o X-bacon, em duas lojas: cada uma se marca
  d = await dialogo(page, g, `Voltar a vender: ${XBACON}`, 'Voltar a vender');
  await porOPin(d);
  ok((await d.locator('input[type="checkbox"]').count()) === 2 && !(await d.locator('input[type="checkbox"]:checked').count()) && (await desligado(botao(d, 'Voltar a vender'))), 'voltar em várias lojas: nenhuma vem marcada');
  await d.getByRole('checkbox', { name: CENTRO.nome }).check();
  await botao(d, 'Voltar a vender').click();
  ok((await levou(S, voltar(O_XBACON), { lojaIds: [CENTRO.id], visto: O_XBACON.visto, pin: PIN })) && (await chega(g, [R['feito · voltou numa loja'].frase])).ok, 'voltar em várias lojas: volta só a marcada');
  ok((await sumiu(d)) && (await chega(g, [NORTE.nome])).ok && !(await g.getByText(`${CENTRO.nome} ·`).count()), 'voltar em várias lojas: a outra continua fora');
  await page.keyboard.press('Escape');
  await sumiu(g);
  ok((await chega(aFaixa(page), ['1 produto fora de venda'])).ok, 'voltar em várias lojas: a faixa conta de novo');
  await fim('cardápio', a);

  // o gerente, com o PIN dele; e o último que volta: a faixa sai, e o cursor fica no lugar dela
  const S1 = servidor({ quem: 'gerente', fora: 'fora de venda · gerente' });
  S1.fora.itens = S1.fora.itens.slice(0, 1);
  const u = await abrir(1280, { S: S1, caminho: CARDAPIO, espera: COM_AS_LINHAS });
  await botao(aFaixa(u.page), 'Ver e voltar a vender').click();
  const gu = painel(u.page, 'Fora de venda');
  d = await dialogo(u.page, gu, `Voltar a vender: ${A_BATATA.produto.nome}`, 'Voltar a vender');
  await porOPin(d);
  await botao(d, 'Voltar a vender').click();
  ok((await sumiu(d)) && (await chega(gu, [R['feito · voltou a vender'].frase, 'Nenhum produto fora de venda agora.'])).ok, 'gerente: volta a vender com o PIN dele, e a gaveta diz que não há mais nenhum');
  ok(await sumiu(aFaixa(u.page).locator('button', { hasText: 'Ver e voltar a vender' })), 'o último que volta: a faixa sai');
  await u.page.keyboard.press('Escape');
  ok((await sumiu(gu)) && (await focoEm(u.page, 'fora-de-venda-faixa')), 'o último que volta: o cursor fica no lugar da faixa');
  await fim('gerente, cardápio', u);

  // sem PIN criado; sem nenhum fora; a chave desligada não prende ninguém
  const s = await abrir(375, { S: servidor({ fora: 'fora de venda', pin: 'pin · sem', ligada: false }), caminho: CARDAPIO, espera: COM_AS_LINHAS });
  await botao(aFaixa(s.page), 'Ver e voltar a vender').click();
  const gs = painel(s.page, 'Fora de venda');
  d = await dialogo(s.page, gs, `Voltar a vender: ${A_BATATA.produto.nome}`, 'Voltar a vender');
  ok(
    (await aparece(d.locator('[data-crie-o-pin]'))) && (await aparece(botao(d, 'Criar o PIN de aprovação'))) && !(await botao(d, 'Voltar a vender').count()),
    'sem PIN criado: diz como criar, e não volta sem ele; com a peça desligada, a volta continua ali',
  );
  await fim('sem PIN', s);
  const n = await abrir(1280, { caminho: CARDAPIO, espera: COM_AS_LINHAS });
  await n.page.waitForTimeout(400);
  ok(!(await aFaixa(n.page).count()) && !(await n.main.getByText(/fora de venda/i).count()), 'nenhum fora de venda: a tela é a de antes');
  await fim('nenhum fora', n);
}

// ── quem vende: o balcão e a Gestão do catálogo ──────────────────────────────────────────
const NO_CAIXA = { regem_terminal: JSON.stringify({ id: 'terminal-1', nome: 'Caixa 1' }) };
const DO_BALCAO = {
  'GET /financeiro/caixa': { id: 'caixa-1', status: 'aberta', origem: 'pdv', turnoNumero: 3, abertaEm: AGORA.toISOString(), operadorNome: 'Paula Presidente', horasAberto: 1 },
  'GET /financeiro/caixa/pendencias': { total: 0, pedidos: [] },
  'GET /financeiro/formas-pagamento': [{ id: 'f1', nome: 'Dinheiro', tipo: 'dinheiro', ativo: true }],
  'GET /tef/config': { ativo: false },
  'GET /delivery/totem/aguardando-pagamento': { ativo: false, pedidos: [] },
  'GET /colaborador/me/prefs': {},
};
const recadoDoPrato = (nome) => `${nome} está fora de venda agora. Só volta com o PIN, em Cadastros › Cardápio.`;
async function oBalcao({ abrir, fim, ok, larguras, conferir }) {
  const cartao = (page, nome) => page.locator('[data-produto]').filter({ hasText: nome }).first();
  const S = servidor({ fora: 'fora de venda', emVolta: { ...DO_BALCAO } });
  let a = await abrir(1280, { S, caminho: '/pdv', espera: '[data-produto]', guardado: NO_CAIXA });
  const { page } = a;
  const fora = cartao(page, A_BATATA.produto.nome);
  ok((await fora.getAttribute('aria-disabled')) === 'true' && (await fora.getAttribute('aria-label')).includes('fora de venda') && (await fora.getByText('Fora de venda', { exact: true }).isVisible()), 'balcão: o prato fica na grade, com a marca');
  // Para o Playwright, `aria-disabled` é um botão que não se clica; para a pessoa, ele responde com o porquê.
  await fora.click({ force: true });
  ok((await avisou(page, recadoDoPrato(A_BATATA.produto.nome))) && !(await page.locator('[data-linha]').count()), 'balcão: o toque diz como volta, e nada entra no pedido');
  await semAvisos(page);
  // a grade é de antes, e o prato acabou de sair de venda
  const outro = cartao(page, 'Salada Caesar');
  const id = await outro.getAttribute('data-produto');
  S.emVolta[`GET /produtos/${id}`] = { id, nome: 'Salada Caesar', precoVenda: '20', ativo: true, foraDeVenda: true, variacoes: [], complementos: [] };
  await outro.click();
  ok((await avisou(page, recadoDoPrato('Salada Caesar'))) && !(await page.locator('[data-linha]').count()), 'balcão: o que acabou de sair de venda é recusado na hora');
  await semAvisos(page);
  // saiu de venda enquanto o pagamento passava
  S.emVolta['POST /vendas/balcao'] = { comandaId: 'comanda-1', senha: 31, senhaPrefixo: 'B', total: 20, taxaServicoPct: 0, foraDeVenda: ['X-salada'] };
  await cartao(page, 'X-salada').click();
  await page.locator('[data-linha]').first().waitFor();
  await page.locator('[data-forma="f1"]').click();
  await page.locator('[data-teste="receber"]').click();
  ok(await avisou(page, 'X-salada saiu de venda enquanto o pagamento passava. A venda ficou registrada porque já estava paga.'), 'balcão: a venda paga vale, e o caixa fica sabendo');
  await fim('balcão', a);
  for (const w of larguras) {
    a = await abrir(w, { S: servidor({ fora: 'fora de venda', emVolta: { ...DO_BALCAO } }), caminho: '/pdv', espera: '[data-produto]', guardado: NO_CAIXA });
    await conferir(a.page, `${w}px balcão com pratos fora de venda`, cartao(a.page, XBACON), '[data-produto]');
    await fim(`${w}px balcão`, a);
  }
}
async function oCatalogo({ abrir, fim, ok, larguras, conferir }) {
  const S = () => servidor({ fora: 'fora de venda', emVolta: { 'GET /integracoes/publicar/canais': { totem: true, tv: true, semConexao: false, naoFecham: {} } } });
  const a = await abrir(1280, { S: S(), caminho: '/catalogo', espera: 'text=Produtos e preços' });
  const { page, main } = a;
  await aparece(main.getByText('Totem (GoGeM)', { exact: true }));
  const situacao = main.getByRole('button', { name: /^Fora de venda/ });
  ok((await aparece(situacao)) && /2$/.test(limpo(await situacao.textContent())), `catálogo: a situação conta os dois — ${limpo(await situacao.first().textContent().catch(() => ''))}`);
  await situacao.click();
  ok((await chega(main, [A_BATATA.produto.nome, XBACON, 'some da TV até voltar com o PIN'])).ok && !(await main.getByText('X-salada', { exact: true }).count()), 'catálogo: e mostra só eles, com o motivo em cada canal');
  await fim('catálogo', a);
  const n = await abrir(1280, { caminho: '/catalogo', espera: 'text=Produtos e preços' });
  await aparece(n.main.getByText('X-salada', { exact: true }));
  ok(!(await n.main.getByText(/fora de venda/i).count()), 'catálogo, nenhum fora de venda: a tela é a de antes');
  await fim('catálogo, nenhum fora', n);
  for (const w of larguras) {
    const l = await abrir(w, { S: S(), caminho: '/catalogo', espera: 'text=Produtos e preços' });
    await aparece(l.main.getByText('Fora de venda').first());
    await conferir(l.page, `${w}px catálogo com pratos fora de venda`, l.main.getByText('Fora de venda').first(), 'main');
    await fim(`${w}px catálogo`, l);
  }
}

// ── o caso "passei mal", no Atendimento ──────────────────────────────────────────────────
const CLIENTE = 'Cliente de teste';
const FONE = '5500900000000';
const DISSE = 'Comi o lanche de vocês ontem e passei mal a noite toda';
const TEXTO_DO_SINAL = 'Disse que passou mal depois de comer';
/** A fila, com um caso só, e o que a conversa dele pede. */
function noAtendimento(campos = {}) {
  const em = (min) => new Date(AGORA.getTime() + min * 60_000).toISOString();
  const id = (campos.caso && R[campos.caso]?.id) ?? CASO;
  const caso = {
    id, tipo: 'humano', canal: 'whatsapp', telefone: FONE, cliente: CLIENTE, mensagem: DISSE, prioridade: 'urgente', status: 'aberto', pedidoId: null, pedidoNumero: null,
    responsavelId: null, responsavelNome: null, pegoEm: null, aguardandoDesde: null, prazoEm: null, situacao: 'fila', detalhe: null, criadoEm: em(-28), posicao: 1,
    triagem: { nivel: 1, nome: 'Imediato', base: 1, ia: null, sinais: [{ codigo: 'passou_mal', nivel: 1, texto: TEXTO_DO_SINAL }], subiuPelaEspera: 0, alvoEm: em(-27), manual: null, porque: TEXTO_DO_SINAL, historico: [] },
  };
  const fila = { casos: [caso], contagens: { abertos: 1, comPrazo: 0, naFila: 1, comigo: 0, aguardando: 0, resolvidosHoje: 0 }, eu: 'u1', triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 }, equipe: null };
  const conversa = { jids: [`${FONE}@s.whatsapp.net`], telefone: FONE, nome: CLIENTE, ultimaMensagem: DISSE, naoLidas: 0, chamado: null };
  const premio = { mostrar: true, disponivel: true, motivo: null, cliente: CLIENTE, premios: [{ id: 'p1', nome: 'Batata', descricao: '' }], limite: '', recebidos: 0, dado: null, mensagemPadrao: '', mensagemMax: 300 };
  return servidor({
    caso: 'caso',
    ...campos,
    emVolta: {
      'GET /atendimento/fila': fila,
      'GET /atendimento/conversas-agora': { conversas: [], roboResponde: false },
      'GET /whatsapp/conversas': [conversa],
      'GET /whatsapp/mensagens': [{ id: 'm1', fromMe: false, texto: DISSE, midia: null, midiaKey: null, timestamp: Math.floor(AGORA.getTime() / 1000) - 28 * 60 }],
      'GET /whatsapp/robo-config': CONFIG_DO_ROBO,
      'GET /whatsapp/historico-config': { dias: 30 },
      [`GET /atendimento/${id}/premio-desculpas`]: premio,
      [`GET /atendimento/${id}/historico`]: historicoDoCaso(),
      ...campos.emVolta,
    },
  });
}
const oPainel = (page) => page.locator('[data-passou-mal]');
const oPremio = (page) => page.getByRole('button', { name: /prêmio de desculpas/i });
async function abrirCaso({ abrir }, w, S = noAtendimento(), semPainel = false) {
  const a = await abrir(w, { S, caminho: '/atendimento', espera: '[data-nivel="1"]' });
  await abrirPelaFila(a.page, S.emVolta['GET /atendimento/fila'].casos[0].id);
  if (!semPainel) await oPainel(a.page).waitFor();
  return { ...a, p: oPainel(a.page) };
}
const textosDoCaso = (c) => [
  c.faixa.titulo, c.faixa.texto, c.voltar, ...c.fazer.flatMap((p) => [p.titulo, p.texto, p.feito]), c.maisDeUma?.dito, ...c.juntei.flatMap((j) => [j.rotulo, ...j.linhas, j.nota]),
].filter(Boolean);
const FAZ = Object.fromEntries(R.caso.fazer.map((p) => [p.passo, p.titulo]));
const MAIS = 'Mais de uma pessoa: Mais alguém passou mal?';
async function oCaso(pecas) {
  const { fim, ok } = pecas;
  const passos = `POST ${DO_CASO}/passos`;
  const a = await abrirCaso(pecas, 1280);
  const { page, S, p } = a;
  const t = await chega(p, textosDoCaso(R.caso), 4000);
  ok(t.ok, `caso: o que fazer e o que o Regem juntou, com os textos do servidor — faltou ${t.faltam.slice(0, 3).join(' | ')}`);
  const tem = await osNomes(p.getByRole('button'));
  const daGestao = [
    `Ver o texto: ${FAZ.responder}`, `Já falei: ${FAZ.responder}`, `Tirar ${XBACON}: ${FAZ.tirar}`, `Tirar Batata com queijo: ${FAZ.tirar}`, `Outro prato: ${FAZ.tirar}`, `Etiquetas: ${FAZ.separar}`,
    `Já separei: ${FAZ.separar}`, `Já avisei: ${FAZ.vigilancia}`, MAIS, 'Baixar tudo',
  ];
  ok(isDeepStrictEqual(tem, daGestao), `caso: cada passo com os botões dele — ${tem.join(' | ')}`);
  // O prêmio mora na gaveta dos detalhes: com ela aberta, e o tempo de a leitura dele chegar.
  const detalhes = await abrirDetalhes(page);
  await page.waitForTimeout(400);
  ok(!(await oPremio(page).count()), 'caso: com o painel na tela, não oferece prêmio');
  await page.keyboard.press('Escape');
  ok((await sumiu(detalhes)) && (await p.isVisible()), 'caso: o Esc fecha os detalhes, e o painel continua');
  await p.locator('summary').click();
  ok((await chega(p, R.caso.naoEscreva)).ok, 'caso: o que ninguém deve escrever');

  // o texto: a pessoa muda, ele vai para o campo, e quem envia é ela
  let d = await dialogo(page, p, `Ver o texto: ${FAZ.responder}`, 'A resposta ao cliente');
  const oTexto = campo(d, 'O texto');
  ok((await oTexto.inputValue()) === R.caso.resposta && (await chega(d, ['Não diz que foi nem que não foi a nossa comida. Quem manda é você.'])).ok, 'texto: o pronto, para a pessoa conferir');
  await oTexto.fill(`${R.caso.resposta} Obrigado por avisar.`);
  await botao(d, 'Levar para a conversa').click();
  const daConversa = page.getByPlaceholder('Escreva uma mensagem');
  ok((await sumiu(d)) && (await ate(async () => (await daConversa.inputValue()) === `${R.caso.resposta} Obrigado por avisar.`)), 'texto: vai para o campo da conversa, como a pessoa deixou');
  ok(await ate(() => daConversa.evaluate((el) => el === document.activeElement)), 'texto: com o cursor nele');
  await page.waitForTimeout(400);
  ok((await daConversa.evaluate((el) => el === document.activeElement)) && !S.envios.length, 'texto: e nada foi enviado');
  await semAvisos(page);

  // cada passo, e o desfazer
  const marcar = async (botaoDele, passo, resposta) => {
    await botao(p, botaoDele).click();
    ok((await levou(S, passos, { passo })) && CHAVE.test(ultimo(S, passos).pedido), `caso, "${botaoDele}": vai o passo — ${texto(ultimo(S, passos))}`);
    const c = R[resposta].caso;
    ok((await avisou(page, R[resposta].feito)) && (await chega(p, textosDoCaso(c))).ok, `caso, "${botaoDele}": o painel mostra o de agora`);
    ok(await ate(() => page.evaluate(() => document.querySelector('[data-passou-mal]').contains(document.activeElement))), `caso, "${botaoDele}": o cursor continua no painel`);
    await semAvisos(page);
  };
  await marcar(`Já falei: ${FAZ.responder}`, 'responder', 'feito · já falei');
  ok(!(await botao(p, `Já falei: ${FAZ.responder}`).count()), 'caso: o que já foi feito não se marca de novo');
  const marca = R['feito · já falei'].caso.fazer.find((x) => x.passo === 'responder').marca;
  await botao(p, `Desfazer: ${FAZ.responder}`).click();
  ok((await ate(() => envios(S, `${passos}/${marca}/desfazer`).length === 1)) && (await aparece(botao(p, `Já falei: ${FAZ.responder}`))), 'caso: "Desfazer" tira a marca');
  await semAvisos(page);
  await marcar(`Já separei: ${FAZ.separar}`, 'separar', 'feito · já separei');
  await marcar(`Já avisei: ${FAZ.vigilancia}`, 'vigilancia', 'feito · já avisei');
  await marcar(MAIS, 'mais_de_uma', 'feito · mais de uma pessoa');
  ok(limpo(await p.getByRole('listitem').first().textContent()).startsWith(FAZ.vigilancia), 'caso com duas pessoas: avisar a Vigilância vai para o alto');
  await botao(p, `Desfazer: ${R['feito · mais de uma pessoa'].caso.maisDeUma.dito}`).click();
  ok(await aparece(botao(p, MAIS)), 'caso: e também se desfaz');
  await semAvisos(page);

  // o passo que não gravou, e o que se perdeu no caminho
  S.falhas.push({ rota: passos, semRede: true, aplica: true });
  await botao(p, `Já falei: ${FAZ.responder}`).click();
  ok((await chega(p.getByRole('alert'), [DA_REDE])).ok, 'caso, sem a resposta: diz para tocar de novo');
  await botao(p, `Já falei: ${FAZ.responder}`).click();
  ok((await aparece(botao(p, `Desfazer: ${FAZ.responder}`))) && envios(S, passos).at(-1).corpo.pedido === envios(S, passos).at(-2).corpo.pedido, 'caso, sem a resposta: a nova tentativa é a mesma');
  await semAvisos(page);

  // as etiquetas e o papel
  S.semImpressora = true;
  d = await dialogo(page, p, `Etiquetas: ${FAZ.separar}`, 'Imprimir "NÃO USAR"');
  await campo(d, 'Quantas de cada').fill('2');
  await botao(d, 'Imprimir').click();
  ok(await avisou(page, R['recusa · sem impressora, no caso'].corpo.message), 'caso, etiquetas: sem impressora, diz onde cadastrar');
  await semAvisos(page);
  S.semImpressora = false;
  await botao(d, 'Imprimir').click();
  ok((await levou(S, `POST ${DO_CASO}/etiquetas`, { copias: 2 })) && (await avisou(page, R['feito · etiquetas do caso'].feito)) && (await sumiu(d)), 'caso, etiquetas: vão para a impressora');
  await semAvisos(page);
  const [papel] = await Promise.all([page.waitForEvent('download', { timeout: 10_000 }).catch(() => null), botao(p, 'Baixar tudo').click()]);
  ok(papel?.suggestedFilename() === 'caso.pdf', 'caso: "Baixar tudo" desce o PDF');

  // tirar o prato
  await botao(p, `Tirar ${XBACON}: ${FAZ.tirar}`).click();
  d = painel(page, 'Tirar de venda?');
  await botao(d, 'Tirar de venda').click();
  ok(await levou(S, `POST ${FORA}`, { origem: 'caso', origemId: CASO, produtoId: XBACON_DO_CASO }), `caso, tirar: vai o prato com o caso — ${texto(ultimo(S, `POST ${FORA}`))}`);
  d = painel(page, 'Fora de venda');
  ok((await chega(d, [R['feito · tirou pelo caso'].frase])).ok, 'caso, tirar: o que cada canal respondeu');
  await botao(d, 'Fechar').last().click();
  ok((await sumiu(d)) && (await sumiu(botao(p, `Tirar ${XBACON}: ${FAZ.tirar}`))) && (await chega(p, [`${XBACON}: fora de venda. Voltar pede o PIN.`])).ok, 'caso, tirar: o passo fica feito, e o outro prato continua ali');
  await fim('caso', a);
}
async function osEstadosDoCaso(pecas) {
  const { fim, ok } = pecas;
  // com o telefone da cidade; o surto; fechado; sem pedido e sem loja
  let a = await abrirCaso(pecas, 1280, noAtendimento({ caso: 'caso · com o telefone' }));
  let d = await dialogo(a.page, a.p, `Ver o telefone: ${FAZ.vigilancia}`, 'Vigilância da sua cidade: Rio de Janeiro, RJ');
  const { telefone, fonte } = R['caso · com o telefone'].vigilancia;
  ok((await chega(d, [telefone, 'Eu não falo com a Vigilância por você.'])).ok && (await elo(d, 'Ligar').getAttribute('href')) === `tel:${telefone.replace(/\D/g, '')}` && (await d.innerHTML()).includes(fonte), 'telefone: o da cidade, com a fonte, e quem liga é a pessoa');
  await fim('telefone', a);
  a = await abrirCaso(pecas, 1280, noAtendimento({ caso: 'caso · surto' }));
  ok((await chega(a.p, textosDoCaso(R['caso · surto']))).ok && !(await botao(a.p, MAIS).count()), 'surto: o painel muda a ordem, e não pergunta de novo se há mais alguém');
  await fim('surto', a);

  a = await abrirCaso(pecas, 1280, noAtendimento({ caso: 'caso · fechado' }));
  await a.ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  d = await dialogo(a.page, a.p, `Ver o texto: ${FAZ.responder}`, 'A resposta ao cliente');
  await botao(d, 'Copiar o texto').click();
  ok((await avisou(a.page, 'Texto copiado.')) && (await a.page.evaluate(() => navigator.clipboard.readText())) === R['caso · fechado'].resposta, 'fechado: o texto se copia, em vez de ir para a conversa');
  await fim('fechado', a);

  a = await abrirCaso(pecas, 1280, noAtendimento({ caso: 'caso · sem o pedido' }));
  ok((await chega(a.p, textosDoCaso(R['caso · sem o pedido']))).ok && !(await botao(a.p, `Etiquetas: ${FAZ.separar}`).count()), 'sem o pedido: diz o que não sabe, e não oferece etiqueta');
  d = await dialogo(a.page, a.p, `Escolher o prato: ${FAZ.tirar}`, 'Que prato o cliente comeu?');
  await campo(d, 'Nome do prato').fill('nao existe');
  ok((await chega(d, ['Nenhum prato à venda com este nome.'])).ok, 'sem o pedido: a busca sem resultado diz isso');
  await campo(d, 'Nome do prato').fill('bacon');
  a.S.emVolta[`GET ${FORA}`] = undefined;
  await botao(d, `Escolher: ${XBACON}`).click();
  ok(await aparece(painel(a.page, 'Tirar de venda?')), 'sem o pedido: escolher leva à confirmação, e ainda não tira nada');
  ok(!a.S.envios.length, 'sem o pedido: nada foi gravado');
  a.S.desconhecidos.length = 0; // o retrato deste prato, por este caso, ninguém gravou: o que se mede aqui é o caminho até ele
  await fim('sem o pedido', a);
  a = await abrirCaso(pecas, 1280, noAtendimento({ caso: 'caso · sem a loja' }));
  ok(!(await a.p.getByRole('button', { name: /^(Tirar|Escolher|Etiquetas)/ }).count()), 'sem a loja: não há o que tirar nem o que imprimir por aqui');
  await fim('sem a loja', a);

  // a supervisão atende, e não decide o que é da gerência
  a = await abrirCaso(pecas, 1280, noAtendimento({ quem: 'supervisao', caso: 'caso · supervisão' }));
  const tem = await osNomes(a.p.getByRole('button'));
  ok(isDeepStrictEqual(tem, [`Ver o texto: ${FAZ.responder}`, `Já falei: ${FAZ.responder}`, `Etiquetas: ${FAZ.separar}`, `Já separei: ${FAZ.separar}`, MAIS, 'Baixar tudo']), `supervisão: só o que é dela — ${tem.join(' | ')}`);
  ok(!(await a.p.getByText('Quem estava na cozinha').count()), 'supervisão: e não vê quem estava na cozinha');
  await fim('supervisão', a);

  // o painel que não vale para este caso, ou com a peça desligada: o caso é o de sempre
  for (const [nome, campos] of [['desligada', { ligada: false }], ['fora do alcance', { caso: null }]]) {
    a = await abrirCaso(pecas, 1280, noAtendimento(campos), true);
    await abrirDetalhes(a.page);
    ok((await aparece(oPremio(a.page))) && !(await a.p.count()) && !(await a.page.getByText('Não consegui juntar').count()), `${nome}: o caso é o de sempre, sem o painel e sem falar em falha`);
    await fim(nome, a);
  }
  a = await abrirCaso(pecas, 1280, noAtendimento({ falhas: [{ rota: `GET ${DO_CASO}`, status: 500, sempre: true }] }), true);
  const falhou = a.page.getByText('Não consegui juntar o que a loja sabe deste caso agora.');
  const leu = await aparece(falhou);
  const osDetalhes = await abrirDetalhes(a.page);
  await a.page.waitForTimeout(400);
  ok(
    leu && !(await oPremio(a.page).count()),
    `leitura que falhou: diz isso, sem oferecer prêmio — ${a.S.pedidos.filter((p) => p.startsWith(`GET ${DO_CASO}`)).length} leitura(s)`,
  );
  await a.page.keyboard.press('Escape');
  await sumiu(osDetalhes);
  a.S.falhas.length = 0;
  await botao(a.page, 'Tentar de novo').first().click();
  ok(await aparece(a.p), 'leitura que falhou: e a nova tentativa traz o painel');
  await fim('leitura que falhou', a);
}

/** A virada da tabela para os cartões, 1 px por vez (ERR-2031). */
const aVirada = ({ virada }) => virada(TELA, TITULO);

// ── o layout ─────────────────────────────────────────────────────────────────────────────
const COMPRIDOS = {
  'Pimenta-do-reino moída': 'Pimenta-do-reino preta moída na hora, em pote com tampa dosadora', 'Sabor da Serra': 'Temperos e Condimentos Sabor da Serra do Espinhaço',
  'X-bacon especial': 'X-bacon especial da casa com cheddar cremoso e cebola caramelizada', 'Batata com queijo': 'Batata com queijo, bacon e molho da casa para dividir',
  'Loja Centro': 'Loja Centro, Rua Marechal Deodoro', 'Loja Norte': 'Loja Norte, Avenida Bernardino de Campos', 'Paula Presidente': 'Paula Albuquerque de Figueiredo Vasconcelos',
  'Ana Souza e Téo Lima': 'Wanderleia Albuquerque de Figueiredo, Maria Aparecida da Conceição e Téo Lima', 'Frigorífico Serra Azul': 'Frigorífico e Distribuidora de Carnes Serra Azul',
};
const longo = (t) => Object.entries(COMPRIDOS).reduce((x, [de, para]) => x.replaceAll(de, para), t);
async function oLayout(pecas) {
  const { abrir, fim, ok, aTela, aGaveta, medirDialogo, conferir, fechar, larguras } = pecas;
  /** O que muda de arranjo, em todas as larguras. */
  const emTodas = async (w) => {
    let a = await abrir(w, { caminho: TELA, espera: TITULO });
    await aTela(a.page, w, 'recolhidos', a.page.locator(TITULO), 'recolhidos-lista');
    const g = await abrirProduto(a.page, 'pimenta');
    await aGaveta(a.page, w, 'gaveta do recolhido', g, 'recolhidos-gaveta');
    await medirDialogo(a.page, w, g, g, 'Conferir o lote', undefined, { nome: 'recolhidos-lote' });
    await medirDialogo(a.page, w, g, g, `Tirar de venda: ${XBACON}`, 'Tirar de venda?', { espera: '[data-tirar-de-venda]', nome: 'recolhidos-tirar' });
    await fechar(a.page, g);
    ok(!a.S.envios.length, `${w}px: abrir e fechar as peças não grava nada — ${a.S.envios.map((e) => e.rota).join(' | ')}`);
    await fim(`${w}px recolhidos`, a);
    a = await abrir(w, { S: servidor({ fora: 'fora de venda' }), caminho: CARDAPIO, espera: COM_AS_LINHAS });
    await aTela(a.page, w, 'cardápio com a faixa', aFaixa(a.page), 'fora-de-venda-faixa');
    await fim(`${w}px cardápio`, a);
    a = await abrirCaso(pecas, w);
    await chega(a.p, [R.caso.faixa.titulo]);
    await conferir(a.page, `${w}px caso`, a.p, '[data-passou-mal]');
    await a.p.scrollIntoViewIfNeeded().catch(() => {});
    await pecas.guardar(a.page, w, 'passou-mal');
    await medirDialogo(a.page, w, a.p, a.p, `Ver o texto: ${FAZ.responder}`, 'A resposta ao cliente', { nome: 'passou-mal-texto' });
    await fim(`${w}px caso`, a);
  };

  /** Cada gaveta e cada diálogo aberto, com nomes compridos. */
  const cadaPeca = async (w) => {
    // os recolhidos, antes e depois de conferir
    const S = servidor({ trocas: COMPRIDOS });
    let a = await abrir(w, { S, caminho: TELA, espera: TITULO });
    await aTela(a.page, w, 'recolhidos, nomes compridos', a.page.locator(TITULO));
    for (const apelido of ['pimenta', 'oregano', 'coco']) {
      const g = await abrirProduto(a.page, apelido, longo(NOME[apelido]));
      await aGaveta(a.page, w, `gaveta de ${NOME[apelido]}, nomes compridos`, g);
      if (apelido === 'pimenta') {
        await medirDialogo(a.page, w, g, g, 'Conferir o lote', undefined, {
          arrumar: async (d) => {
            await d.locator('input[type="file"]').first().setInputFiles(UMA_FOTO);
            await chega(d, [R['lote · lido'].texto]);
            await escolha(d, 'É um dos lotes recolhidos').check();
          },
          nome: 'recolhidos-lote-com-foto',
        });
        await medirDialogo(a.page, w, g, g, 'Imprimir "NÃO USAR"', undefined, { nome: 'recolhidos-etiqueta' });
        await medirDialogo(a.page, w, g, g, `Tirar de venda: ${longo(XBACON)}`, 'Tirar de venda?', { espera: '[data-tirar-de-venda]' });
        S.tirouORecolhido = true;
        await medirDialogo(a.page, w, g, g, `Tirar de venda: ${longo(XBACON)}`, 'Fora de venda', { espera: '[data-tirar-de-venda]', nome: 'recolhidos-tirou' });
      }
      await fechar(a.page, g);
    }
    S.recolhidos[RECOLHIDO.oregano] = structuredClone(R['feito · outro lote'].gaveta);
    const g = await abrirProduto(a.page, 'oregano');
    await aGaveta(a.page, w, 'gaveta conferida', g, 'recolhidos-conferido');
    const { quando } = R['feito · outro lote'].gaveta.conferencias[0];
    await medirDialogo(a.page, w, g, g, `Ver a foto: ${quando}`, `A foto do lote, ${quando}`, { espera: 'img' });
    await fim(`${w}px recolhidos, nomes compridos`, a);
    for (const [nome, campos, espera] of [
      ['sem leitura', { recolhidos: 'recolhidos · sem leitura' }, TITULO],
      ['não abriu hoje', { recolhidos: 'recolhidos · não abriu hoje', trocas: COMPRIDOS }, TITULO],
      ['com erro', { falhas: [{ rota: LISTA, status: 500, sempre: true }] }, 'text=Não consegui carregar os recolhidos agora.'],
    ]) {
      a = await abrir(w, { S: servidor(campos), caminho: TELA, espera });
      await aTela(a.page, w, `recolhidos, ${nome}`, a.page.locator(espera).first());
      await fim(`${w}px recolhidos, ${nome}`, a);
    }

    // os fora de venda
    a = await abrir(w, { S: servidor({ fora: 'fora de venda', trocas: COMPRIDOS }), caminho: CARDAPIO, espera: COM_AS_LINHAS });
    await aTela(a.page, w, 'cardápio, nomes compridos', aFaixa(a.page));
    await botao(aFaixa(a.page), 'Ver e voltar a vender').click();
    const f = painel(a.page, 'Fora de venda');
    await aparece(botao(f, `Voltar a vender: ${longo(XBACON)}`));
    await aGaveta(a.page, w, 'fora de venda, nomes compridos', f, 'fora-de-venda-gaveta');
    for (const nome of [longo(XBACON), longo(A_BATATA.produto.nome)])
      await medirDialogo(a.page, w, f, f, `Voltar a vender: ${nome}`, 'Voltar a vender', { espera: 'input[inputmode="numeric"]', nome: nome === longo(XBACON) ? 'fora-de-venda-voltar' : undefined });
    await fim(`${w}px fora de venda, nomes compridos`, a);

    // o caso, em cada situação e com cada diálogo
    for (const nome of ['caso', 'caso · com o prato fora', 'caso · surto', 'caso · sem o pedido', 'caso · fechado', 'feito · mais de uma pessoa']) {
      const S1 = noAtendimento({ caso: R[nome].caso ? 'caso' : nome, trocas: COMPRIDOS });
      S1.caso = structuredClone(R[nome].caso ?? R[nome]);
      a = await abrirCaso(pecas, w, S1);
      await chega(a.p, [S1.caso.faixa.titulo]);
      await a.p.locator('summary').click();
      await conferir(a.page, `${w}px ${nome}, nomes compridos`, a.p, '[data-passou-mal]');
      if (nome === 'caso') {
        await medirDialogo(a.page, w, a.p, a.p, `Etiquetas: ${FAZ.separar}`, 'Imprimir "NÃO USAR"');
        await medirDialogo(a.page, w, a.p, a.p, `Tirar ${longo(XBACON)}: ${FAZ.tirar}`, 'Tirar de venda?', { espera: '[data-tirar-de-venda]' });
      }
      if (nome === 'caso · surto') await medirDialogo(a.page, w, a.p, a.p, `Ver o telefone: ${FAZ.vigilancia}`, 'Vigilância da sua cidade: Rio de Janeiro, RJ', { nome: 'passou-mal-telefone' });
      if (nome === 'caso · sem o pedido')
        await medirDialogo(a.page, w, a.p, a.p, `Escolher o prato: ${FAZ.tirar}`, 'Que prato o cliente comeu?', { arrumar: (d) => campo(d, 'Nome do prato').fill('a').then(() => aparece(d.getByRole('listitem'))), nome: 'passou-mal-escolher' });
      await fim(`${w}px ${nome}`, a);
    }
  };
  for (const w of larguras) {
    await emTodas(w).catch((e) => ok(false, `${w}px: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));
    if ([320, 375, 768, 1280].includes(w)) await cadaPeca(w).catch((e) => ok(false, `${w}px, cada peça: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));
  }

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const a = await abrir(1440, { caminho: TELA, espera: TITULO });
  const g = await abrirProduto(a.page, 'pimenta');
  const d = await dialogo(a.page, g, 'Conferir o lote');
  await campo(d, 'O lote que está na embalagem').fill('SS-0457');
  for (const w of [375, 1440, 320]) {
    await a.page.setViewportSize({ width: w, height: 900 });
    await ate(() => a.page.evaluate((x) => window.innerWidth === x, w));
    await a.page.waitForTimeout(400);
    ok((await d.isVisible()) && (await campo(d, 'O lote que está na embalagem').inputValue()) === 'SS-0457', `de 1440 para ${w}px: o diálogo continua aberto, com o que foi digitado`);
  }
  await conferir(a.page, 'de 1440 para 320px', d);
  await fim('trocar de largura', a);
}

export default async function roteiroDosRecolhidos({ nav, base, ok, foto, larguras }) {
  const pecas = { ...palco({ nav, base, ok, foto }), ok, larguras };
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  for (const bloco of [osRecolhidos, aLeitura, asGavetas, oLote, asEtiquetas, tirarDeVenda, oCardapio, oBalcao, oCatalogo, oCaso, osEstadosDoCaso, aVirada, oLayout]) {
    if (so.length && !so.includes(bloco.name)) continue;
    await bloco(pecas).catch((e) => ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}
