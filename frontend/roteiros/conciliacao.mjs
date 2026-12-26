// Roteiro da conciliação de vendas, taxas e banco (mig 619; protótipo `mockups/regem-conciliacao.html`, abas "Conciliação", "Taxas" e
// "Ajustes"), contra o app buildado, com o servidor simulado de `conciliacao-simulada.mjs`: cada resposta é a que o serviço devolveu
// num banco de teste (ERR-1919), e o filtro que a simulação refaz é conferido contra o que o serviço gravou.
// - Financeiro › Banco e repasses › Conciliação: os quadros do mês, o que pede a pessoa, os meses e o gráfico; as situações contadas, a
//   busca (uma leitura, não uma por letra), o canal, o mês, a loja e as páginas, tudo no servidor; o endereço que abre um recebível;
// - a gaveta de CADA recebível de dezembro, com os botões que o servidor deixa; e a do mês fechado, que só se lê;
// - cada decisão no seu diálogo, com o corpo exato: aceitar, reconhecer, "não reconheço", perguntar, contestar, casar, desfazer,
//   desmarcar, "Isso é o quê?", ciente do prazo, tirar a anotação, marcar um Pix devolvido, fechar e reabrir o mês;
// - o PIN errado, o bloqueado e quem ainda não criou o dele; o que mudou no meio; a resposta que se perdeu, com e sem a gravação;
// - os ajustes, só com o que mudou, e o endereço do resumo à contabilidade, que só vale confirmado com o PIN;
// - Formas de pagamento › Taxas do mês: a gaveta, "Mudar o combinado" (o formulário campo a campo), o contrato, o gerente com e sem
//   "Ver valores em R$"; "O combinado" na janela da forma; o e-mail no cadastro da contabilidade;
// - desligada (ou sem a rota, ou com ela fora do ar): as duas telas de sempre, sem pedir mais nada da conciliação;
// - o layout nas 16 larguras: nada rola para o lado, nenhum texto vaza nem fica esmagado, com CADA gaveta e CADA diálogo aberto (V45), e
//   trocar de largura não fecha o diálogo (ERR-347). Nenhum botão diz "Pagar", "Transferir" ou "Antecipar".
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import {
  AGORA, CENTRO, CHAVE, CONTRATO, DEZEMBRO, FRASE, GERENTE, GERENTE_SEM_FORMAS, GERENTE_SEM_VALORES, NORTE, NOVEMBRO, OS_DE_DEZEMBRO, PIN, PIN_BLOQUEADO, PRESIDENTE, R, SUPERVISAO, doGerente, filtrar, ligarServidor,
  servidor,
} from './conciliacao-simulada.mjs';
import { ate, camposCortados, chega, esmagados, medir, PAINEIS } from './medidas.mjs';

const FOTOS = [375, 1280];
const BANCO = '/financeiro/banco';
const FORMAS = '/formas-pagamento';
const TAXAS = `${FORMAS}?aba=taxas`;

const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
/** O nome inteiro da peça: o espaço duro que vem depois do "R$" vale como espaço. */
const inteiro = (t) => new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s')}$`);
const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
const quadro = (page, nome) => page.getByRole('region', { name: inteiro(nome) });
const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
const elo = (onde, nome) => onde.getByRole('link', { name: inteiro(nome) });
const grupo = (page, nome) => page.getByRole('group', { name: inteiro(nome) });
const ficha = (page, nome) => page.locator('main [role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
const aparece = (loc, prazo = 8000) => loc.first().waitFor({ state: 'visible', timeout: prazo }).then(() => true, () => false);
const some = (loc, prazo = 8000) => loc.first().waitFor({ state: 'detached', timeout: prazo }).then(() => true, () => false);
const aviso = (page, texto) => aparece(page.locator('[role="status"]:visible, [role="alert"]:visible').filter({ hasText: texto }));
/** Os botões e os links que estão na tela agora, dentro de `sel`, pelo nome que o leitor de tela diz. */
const rotulos = (page, sel) =>
  page.locator(`:is(${sel}) :is(button, a)`).evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()));
/** O dinheiro nunca se move daqui. */
const QUE_MOVEM = /\b(pagar|pague|transferir|transfira|antecipar|antecipe)\b/i;

/** As leituras do mês (sem a gaveta, os meses e o PIN). */
const leituras = (S) => S.pedidos.filter((p) => /^GET \/conciliacao\/(\?|$)/.test(p));
const dasTaxas = (S) => S.pedidos.filter((p) => /^GET \/conciliacao\/taxas(\?|$)/.test(p));
const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);
const ultimo = (S, rota) => envios(S, rota).at(-1)?.corpo;
/** O último pedido da rota levou este corpo. Espera por ele: o aviso que está na tela pode ser ainda o da decisão anterior. */
const levou = (S, rota, corpo) => ate(() => isDeepStrictEqual(ultimo(S, rota), corpo));
const texto = (x) => JSON.stringify(x);

const LISTA = '#conciliacao-lista';
const resumo = (page, titulo = LISTA) => page.locator(`${titulo} + p`);
const oDe = (qual) => OS_DE_DEZEMBRO.find((x) => x.nome === qual).linha;
const tituloDe = (l) => `${l.nome} · ${l.loja}`;

/** Abre a gaveta de um recebível de dezembro pela lista. */
async function abrirRecebivel(page, qual) {
  const l = oDe(qual);
  await botao(page.locator('main'), `Abrir: ${[l.nome, l.loja, l.detalhe].join(', ')}`).first().click();
  const g = painel(page, tituloDe(l));
  await g.locator('[data-recebivel]').waitFor();
  return g;
}
/** O diálogo aberto por um botão, já com a frase secreta quando ele pede o PIN. */
async function dialogo(page, onde, toque, titulo, { pin = false } = {}) {
  await botao(onde, toque).first().click();
  const d = painel(page, titulo);
  await aparece(d);
  if (pin) await aparece(d.locator('[data-frase-secreta]'));
  return d;
}

// ── a simulação filtra como o serviço ────────────────────────────────────────────────────────────────────────────────
async function aSimulacao({ ok }) {
  const { itens } = R['mês'].lista;
  ok(isDeepStrictEqual(filtrar(itens, {}), R['mês'].lista), 'simulação: sem filtro, a lista é a gravada');
  ok(isDeepStrictEqual(filtrar(itens, { busca: 'norte' }), R['mês · busca'].lista), 'simulação: a busca filtra e conta como o serviço');
  ok(isDeepStrictEqual(filtrar(itens, { situacao: 'faltadado', canal: 'maq' }), R['mês · situação e canal'].lista), 'simulação: a situação e o canal, também');
  ok(OS_DE_DEZEMBRO.length === 17 && OS_DE_DEZEMBRO.every((x) => x.nome), `simulação: cada recebível de dezembro tem a resposta gravada da gaveta dele — ${OS_DE_DEZEMBRO.filter((x) => !x.nome).map((x) => x.chave).join(' | ')}`);
}

// ── o mês e a lista ──────────────────────────────────────────────────────────────────────────────────────────────────
async function oMes({ abrir, ok }) {
  for (const w of [1280, 375]) {
    const { ctx, page, S, erros } = await abrir(w);
    const r = `${w}px mês`;
    const main = page.locator('main');
    ok((await chega(resumo(page), ['17 recebíveis'])).ok, `${r}: o título conta os 17 recebíveis`);
    ok(leituras(S).join('|') === 'GET /conciliacao/', `${r}: a 1ª leitura é uma só, sem consulta — ${leituras(S).join(' | ')}`);
    ok(S.pedidos.filter((p) => p === 'GET /conciliacao/disponivel').length === 1, `${r}: pergunta uma vez só se a conciliação existe aqui`);
    const alto = await chega(main, ['Extrato até terça, 22/12, nas contas 4821 e 7730, importado hoje, 08:15', '99 lida hoje, 06:00', 'iFood: Loja Norte até 06/12', 'relatório da maquininha: Loja Centro até 01/12, Loja Norte nunca']);
    ok(alto.ok, `${r}: até onde vai cada leitura — faltou ${alto.faltam.join(' | ')}`);

    const conta = await chega(quadro(page, 'Dezembro, até o extrato de 22/12'), [
      '10 recebíveis com o prazo dentro do extrato, nas duas lojas.', 'Ficam fora da conta: 1 a caminho, 1 sem venda (R$ 250,00 no extrato) e 5 sem o dado (R$ 775,00 no extrato).',
      'R$ 14.693,21', 'R$ 10.914,98', '−R$ 3.778,23', 'Retido pelo iFood', '−R$ 2.356,96', 'Não caiu', '−R$ 1.206,89', 'Devolvido por golpe', '−R$ 86,50', 'Taxa acima do combinado', '−R$ 9,00', 'Explicado ou aceito', '−R$ 103,88', 'A explicar', '−R$ 15,00',
    ]);
    ok(conta.ok, `${r}: a conta do mês com as partes da diferença — faltou ${conta.faltam.join(' | ')}`);
    const canais = await chega(quadro(page, 'Devia cair × caiu, por canal'), [
      'devia R$ 2.356,96', 'caiu R$ 0,00', 'devia R$ 3.724,35', 'caiu R$ 2.460,58', 'devia R$ 3.419,30', 'caiu R$ 3.410,30', 'Pix do cardápio', '−R$ 148,50', 'Dinheiro depositado', 'igual', 'As vendas de dezembro por forma de pagamento: R$ 2.092,34',
    ]);
    ok(canais.ok, `${r}: o gráfico com os números escritos — faltou ${canais.faltam.join(' | ')}`);

    const pede = quadro(page, 'O que pede você');
    const fila = (await pede.locator('ol > li b').allTextContents()).map(limpo);
    ok(
      fila.join('|') === 'Repasse do iFood · Loja Norte|Pix do pedido 1187 · Loja Centro|Repasse da 99 · Loja Norte|Repasse da 99 · Loja Centro|Vale refeição · Operadora de vale A · Loja Centro|Maquininha · crédito à vista · Loja Centro|Pix recebido · Loja Centro',
      `${r}: "O que pede você", na ordem do servidor — ${fila.join('|')}`,
    );
    const meses = await chega(quadro(page, 'Os meses'), ['Dezembro', 'Em aberto', 'Ainda não dá para fechar:', '7 recebíveis pedem você antes.', 'Novembro', 'O extrato cobre o mês inteiro.', 'Outubro', 'Falta o extrato de 01 a 25/10: Loja Centro.']);
    ok(meses.ok, `${r}: os meses, com o que falta para fechar — faltou ${meses.faltam.join(' | ')}`);
    ok(await botao(quadro(page, 'Os meses'), 'Fechar dezembro').isDisabled(), `${r}: dezembro ainda não fecha`);

    const fichas = (await main.locator('[role="group"][aria-label="Situação"] button').allTextContents()).map(limpo);
    ok(
      fichas.join('|') === 'Todas 17|Retido 1|Devolvido por golpe 1|Não caiu 1|Diferença a explicar 1|Acima do combinado 2|Sem venda 1|Falta o dado 5|A caminho 1|Ajuste aceito 1|Bateu 3',
      `${r}: as situações contadas, na ordem do protótipo — ${fichas.join('|')}`,
    );
    const linhas = await chega(main, ['previsto quarta, 09/12', 'nada até 22/12', 'R$ 15,00 a explicar', 'aceita com o PIN', 'ainda não caiu', 'o iFood não informa ainda', 'sem venda', 'conta 7730']);
    ok(linhas.ok, `${r}: cada linha com o previsto, o que caiu e a diferença — faltou ${linhas.faltam.join(' | ')}`);

    // a situação, o canal e a busca vão ao servidor
    await ficha(page, 'Falta o dado').click();
    ok(await ate(() => leituras(S).at(-1) === 'GET /conciliacao/?situacao=faltadado'), `${r}: a situação vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), ['5 de 17 recebíveis'])).ok, `${r}: "5 de 17 recebíveis" — ${limpo(await resumo(page).textContent())}`);
    ok((await ficha(page, 'Falta o dado').getAttribute('aria-pressed')) === 'true', `${r}: a situação escolhida fica marcada`);
    await page.locator('#conciliacao-canal').selectOption('maq');
    ok(await ate(() => leituras(S).at(-1) === 'GET /conciliacao/?situacao=faltadado&canal=maq'), `${r}: o canal, também — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), ['1 de 3 recebíveis'])).ok, `${r}: e a contagem acompanha o canal — ${limpo(await resumo(page).textContent())}`);
    ok((await chega(quadro(page, 'Dezembro, até o extrato de 22/12'), ['R$ 14.693,21'])).ok, `${r}: o canal só filtra a lista: a conta do mês fica`);
    const antes = leituras(S).length;
    await page.locator('#conciliacao-busca').pressSequentially('centro', { delay: 40 });
    ok(await ate(() => leituras(S).at(-1) === 'GET /conciliacao/?situacao=faltadado&canal=maq&busca=centro'), `${r}: a busca vai ao servidor — ${leituras(S).at(-1)}`);
    ok(leituras(S).length - antes < 'centro'.length, `${r}: não lê uma vez por letra — ${leituras(S).length - antes}`);
    ok((await chega(main, ['Nenhum recebível nesta situação', 'Mude a situação, a busca, o canal ou a loja.'])).ok, `${r}: sem resultado, diz o que mudar`);
    await botao(main, 'Limpar os filtros').click();
    ok(await ate(() => leituras(S).at(-1) === 'GET /conciliacao/'), `${r}: "Limpar os filtros" lê tudo de novo — ${leituras(S).at(-1)}`);
    ok(await ate(async () => (await page.locator('#conciliacao-busca').inputValue()) === '' && (await page.locator('#conciliacao-canal').inputValue()) === ''), `${r}: e os campos ficam vazios`);

    // a loja e o mês valem para os quadros também
    await page.locator('#conciliacao-loja').selectOption(NORTE);
    ok(await ate(() => leituras(S).at(-1) === `GET /conciliacao/?loja=${NORTE}`), `${r}: a loja vai ao servidor — ${leituras(S).at(-1)}`);
    const norte = await chega(quadro(page, 'Dezembro, até o extrato de 22/12'), ['3 recebíveis com o prazo dentro do extrato, na Loja Norte.', 'R$ 3.563,85', '−R$ 62,00', '−R$ 3.625,85']);
    ok(norte.ok, `${r}: e a conta passa a ser a da loja — faltou ${norte.faltam.join(' | ')}`);
    ok((await chega(resumo(page), ['6 recebíveis'])).ok, `${r}: com os 6 recebíveis dela`);
    ok((await chega(main, ['O extrato importado entra na Loja Centro, a loja escolhida no alto do Regem. Para o da Loja Norte, escolha a Loja Norte lá antes.'])).ok, `${r}: e a tela diz em que loja o extrato entra`);
    await page.locator('#conciliacao-loja').selectOption('');
    await page.locator('#conciliacao-mes').selectOption(NOVEMBRO);
    ok(await ate(() => leituras(S).at(-1) === `GET /conciliacao/?mes=${NOVEMBRO}`), `${r}: o mês vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(page.locator(LISTA), ['Recebíveis de novembro'])).ok && (await chega(resumo(page), ['4 recebíveis'])).ok, `${r}: e a lista passa a ser a de novembro`);

    await main.locator('summary', { hasText: 'O que cada situação quer dizer' }).click();
    ok(await aparece(main.locator('details[open] dl').last()), `${r}: a legenda das situações abre`);
    const movem = (await rotulos(page, 'main')).filter((t) => QUE_MOVEM.test(t));
    ok(!movem.length, `${r}: nenhum botão paga, transfere ou antecipa — ${movem.join('|')}`);
    ok(!S.comLoja.some((p) => /conciliacao/.test(p)), `${r}: o presidente vê todas as lojas: nenhum pedido leva a loja do alto — ${S.comLoja.filter((p) => /conciliacao/.test(p)).join(' | ')}`);
    ok(!S.desconhecidos.length, `${r}: nada pedido fora do que o servidor tem — ${S.desconhecidos.join(' | ')}`);
    ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    await ctx.close();
  }

  // em páginas, e trocar o filtro volta para a primeira
  const { ctx, page, S } = await abrir(1280, { S: servidor({ porPagina: 6 }) });
  const r = '1280px páginas';
  const paginas = page.locator('nav[aria-label="Páginas dos recebíveis"]');
  ok((await chega(paginas, ['Página 1 de 3'])).ok, `${r}: com mais de uma página, diz qual é`);
  ok(await botao(paginas, 'Anterior').isDisabled(), `${r}: na primeira não há "Anterior"`);
  await botao(paginas, 'Próxima').click();
  ok(await ate(() => leituras(S).at(-1) === 'GET /conciliacao/?pagina=2'), `${r}: "Próxima" pede a página 2 — ${leituras(S).at(-1)}`);
  ok((await chega(paginas, ['Página 2 de 3'])).ok, `${r}: e mostra`);
  await page.locator('#conciliacao-canal').selectOption('99');
  ok(await ate(() => leituras(S).at(-1) === 'GET /conciliacao/?canal=99'), `${r}: trocar o canal volta para a primeira página — ${leituras(S).at(-1)}`);
  await ctx.close();
}

// ── cada recebível, com os botões que o servidor deixa ───────────────────────────────────────────────────────────────
const GAVETAS = {
  retido: { situacao: 'retido', botoes: ['Reconheço', 'Não reconheço'], textos: ['O iFood reteve este repasse', 'com o motivo: cessão de recebíveis', 'De onde vem cada número', 'Nada no extrato', 'A prova pronta'] },
  golpe: { situacao: 'golpe', botoes: ['Aceitar a perda', 'Contestar a devolução'], textos: ['09/03', 'a venda continua na conta do Pix do cardápio', '−R$ 86,50', 'A marca de Pix devolvido por golpe'] },
  'não caiu': { situacao: 'naocaiu', botoes: ['Aceitar que não vem', 'Perguntar à 99'], textos: ['Procurei no extrato até 22/12: nenhum crédito deste valor.', 'Comissão da 99', '−R$ 156,96', 'Devia cair', 'R$ 1.206,89', 'Créditos parecidos no extrato', 'CRED MAQUININHA'] },
  diferença: { situacao: 'diferenca', botoes: ['Aceitar R$ 15,00', 'Perguntar à 99'], textos: ['O que explica a diferença', 'Falta entender', '−R$ 15,00'] },
  prazo: { situacao: 'acima', botoes: ['Ver a taxa', 'Ciente do prazo', 'Perguntar à operadora'], textos: ['A taxa: combinada × cobrada', 'O combinado é 15 dias; caiu em 19.'] },
  acima: { situacao: 'acima', botoes: ['Ver a taxa', 'Aceitar R$ 9,00', 'Texto para a maquininha'], textos: ['2,49%', '2,79%', 'R$ 9,00 em R$ 3.000,00 de vendas'] },
  'sem venda': { situacao: 'semvenda', botoes: ['Isso é o quê?'], textos: ['Venda desse valor', 'nenhuma', 'R$ 250,00'] },
  'Falta o dado Anota AI · iFood Pago Loja Centro': { situacao: 'faltadado', botoes: ['Fechar'], textos: ['As taxas e o prazo', 'falta o dado'] },
  'Falta o dado Pix do cardápio Loja Centro': { situacao: 'faltadado', botoes: ['Fechar'], textos: ['falta o relatório do provedor'] },
  'Falta o dado Pix do cardápio Loja Norte': { situacao: 'faltadado', botoes: ['Fechar'], textos: ['falta o relatório do provedor'] },
  'falta o relatório': { situacao: 'faltadado', botoes: ['Fechar'], textos: ['R$ 775,00', 'conta 7730'] },
  'falta o dado': { situacao: 'faltadado', botoes: ['Fechar'], textos: ['As taxas e o prazo'] },
  'a caminho': { situacao: 'caminho', botoes: ['Fechar'], textos: ['Devia cair', 'Nenhum crédito sem dono que sirva no extrato desta loja.'] },
  aceito: { situacao: 'aceito', botoes: ['Contestar a devolução'], textos: ['O que dá para desfazer', 'O ajuste de R$ 62,00, de 23/12', 'Aceito com o PIN'] },
  'Bateu Maquininha · débito Loja Centro': { situacao: 'bateu', botoes: ['Fechar'], textos: ['1,2%', 'Diferença', 'R$ 0,00'] },
  bateu: { situacao: 'bateu', botoes: ['Fechar'], textos: ['Devia cair', 'Caiu', 'R$ 0,00'] },
  dinheiro: { situacao: 'bateu', botoes: ['Fechar'], textos: ['Sangrias do caixa', 'a soma das sangrias', 'R$ 3.120,00'] },
};
/** Os botões do pé da gaveta (os do corpo têm o seu lugar: casar, desfazer, ver a prova; o X do alto não conta). */
const doPe = (g) =>
  g.evaluate((el) => {
    const corpo = el.querySelector('[data-recebivel], [data-taxa]');
    return [...el.querySelectorAll('button, a')].filter((b) => !corpo.contains(b) && b.getClientRects().length && !/^Fechar$/.test(b.getAttribute('aria-label') ?? '')).map((b) => b.textContent.replace(/\s+/g, ' ').trim());
  });

async function osRecebiveis({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const main = page.locator('main');
  for (const { nome, linha } of OS_DE_DEZEMBRO) {
    const r = `1280px gaveta "${nome}"`;
    const esperado = GAVETAS[nome];
    const g = await abrirRecebivel(page, nome);
    ok((await g.locator('[data-recebivel]').getAttribute('data-recebivel')) === esperado.situacao, `${r}: a situação é a do servidor`);
    const t = await chega(g, [...esperado.textos, 'A conta', 'O que aconteceu']);
    ok(t.ok, `${r}: a conta, a prova e o que aconteceu — faltou ${t.faltam.join(' | ')}`);
    const pe = await doPe(g);
    ok(pe.map(limpo).join('|') === esperado.botoes.join('|'), `${r}: só os botões que o servidor deixa — ${pe.join('|')}`);
    // o que é comprido abre a pedido
    for (const ver of await g.getByRole('button', { name: /^Ver (o pedido|os \d+ pedidos|dia por dia)$/ }).all()) await ver.click();
    const daProva = [R[`recebível · ${nome}`].prova.pedidos, R[`recebível · ${nome}`].prova.porDia].filter((x) => x.length).length;
    ok(await ate(async () => (await g.getByRole('button', { name: 'Esconder', exact: true }).count()) === daProva), `${r}: os pedidos e os dias da prova abrem`);
    const movem = (await rotulos(page, PAINEIS)).filter((x) => QUE_MOVEM.test(x));
    ok(!movem.length, `${r}: nenhum botão paga, transfere ou antecipa — ${movem.join('|')}`);
    await page.keyboard.press('Escape');
    ok(await some(painel(page, tituloDe(linha))), `${r}: Esc fecha`);
  }
  ok(!S.envios.length, `1280px gavetas: abrir não grava nada — ${S.envios.map((e) => e.rota).join(' | ')}`);

  // o mesmo recebível pelo quadro "O que pede você"
  await botao(quadro(page, 'O que pede você'), 'Abrir: Repasse do iFood, Loja Norte').click();
  ok(await aparece(painel(page, 'Repasse do iFood · Loja Norte').locator('[data-recebivel="retido"]')), '1280px "O que pede você": o botão abre a gaveta');
  await page.keyboard.press('Escape');
  ok(!erros.length, `1280px gavetas: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();

  // pelo endereço, como o Mister e a tela das taxas mandam; fechar limpa o endereço
  const l = await abrir(1280, { caminho: `${BANCO}?aba=conciliacao&mes=${DEZEMBRO}&recebivel=${encodeURIComponent(CHAVE('golpe'))}` });
  ok(await aparece(painel(l.page, 'Pix do pedido 1187 · Loja Centro').locator('[data-recebivel="golpe"]')), '1280px endereço: abre a gaveta do recebível');
  await l.page.keyboard.press('Escape');
  await some(l.page.locator(PAINEIS));
  ok(await ate(() => l.page.url().endsWith(BANCO)), `1280px endereço: fechar tira o recebível dele — ${l.page.url()}`);
  await l.ctx.close();
  // de outro mês: a gaveta diz de qual é
  const de = await abrir(1280, { S: servidor({ meses: { [DEZEMBRO]: 'mês', [NOVEMBRO]: 'mês · fechado' }, osMeses: 'meses · fechado' }), caminho: `${BANCO}?mes=${NOVEMBRO}&recebivel=${encodeURIComponent(CHAVE('fechado · acima vale'))}` });
  const guardado = painel(de.page, tituloDe(R['recebível · fechado · acima vale'].linha));
  const f = await chega(guardado, ['O mês de novembro está fechado: este recebível é o que foi guardado. Para mudar, reabra o mês.']);
  ok(f.ok, `1280px mês fechado: a gaveta é a cópia guardada — faltou ${f.faltam.join(' | ')}`);
  const pe = await doPe(guardado);
  ok(pe.join('|') === 'Ver a taxa|Perguntar à operadora', `1280px mês fechado: só o que ainda cabe, sem aceitar nem casar — ${pe.join('|')}`);
  await de.ctx.close();
  // o que já não está mais no mês
  const x = await abrir(1280, { caminho: `${BANCO}?mes=${DEZEMBRO}&recebivel=99:00000000-0000-4000-8000-0000000000ff` });
  const fora = painel(x.page, 'Recebível');
  ok((await chega(fora, ['Este recebível não está mais neste mês. Atualize a lista.'])).ok && (await botao(fora, 'Tentar de novo').count()) === 0, '1280px endereço velho: diz que não está mais lá, sem "Tentar de novo"');
  await x.ctx.close();
}

// ── as decisões, com o corpo exato ───────────────────────────────────────────────────────────────────────────────────
async function asDecisoes({ abrir, ok, base }) {
  const { ctx, page, S, erros } = await abrir(1280);
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
  const main = page.locator('main');
  const visto = (qual) => ({ mes: DEZEMBRO, chave: CHAVE(qual), versao: R[`recebível · ${qual}`].linha.versao });

  // aceitar a diferença: o motivo e o PIN
  let r = '1280px aceitar';
  let g = await abrirRecebivel(page, 'diferença');
  let d = await dialogo(page, g, 'Aceitar R$ 15,00', 'Aceitar R$ 15,00?', { pin: true });
  const oQueE = await chega(d, ['Repasse da 99 · Loja Centro · semana de 23 a 29/11 · 1 pedido', 'Um "Ajuste de conciliação" de R$ 15,00, com a data de hoje e o seu motivo. Não entra no DRE até a contabilidade dizer a conta.', FRASE, 'Nenhum dinheiro se move']);
  ok(oQueE.ok, `${r}: diz o que fica registrado, com a frase secreta — faltou ${oQueE.faltam.join(' | ')}`);
  await d.locator('#aceitar-pin').fill(PIN);
  await d.locator('#aceitar-motivo').fill(' a ');
  ok(await botao(d, 'Aceitar com o PIN').isDisabled(), `${r}: sem o motivo, não vai`);
  await d.locator('#aceitar-motivo').fill('  Conferi no portal da 99  ');
  const lidas = leituras(S).length;
  await botao(d, 'Aceitar com o PIN').click();
  ok(await aviso(page, 'Aceito com o PIN. O ajuste foi lançado e fica no histórico.'), `${r}: a frase do servidor`);
  ok(await levou(S, 'POST /conciliacao/aceitar', { ...visto('diferença'), motivo: 'Conferi no portal da 99', pin: PIN }), `${r}: o corpo leva a versão vista — ${texto(ultimo(S, 'POST /conciliacao/aceitar'))}`);
  ok(await aparece(painel(page, 'Repasse da 99 · Loja Centro').locator('[data-recebivel="aceito"]')), `${r}: a gaveta continua, agora "Ajuste aceito"`);
  ok(await ate(() => leituras(S).length > lidas), `${r}: e a lista é lida de novo`);
  await page.keyboard.press('Escape');
  ok(await ate(async () => (await quadro(page, 'O que pede você').locator('ol > li').count()) === 6), `${r}: sai do que pede a pessoa`);

  // aceitar a perda do golpe não tira o direito de contestar
  r = '1280px golpe';
  g = await abrirRecebivel(page, 'golpe');
  d = await dialogo(page, g, 'Aceitar a perda', 'Aceitar a perda de R$ 86,50?', { pin: true });
  ok((await chega(d, ['Aceitar não tira o direito de contestar', 'O prazo continua até 09/03/2027.'])).ok, `${r}: o diálogo diz até quando dá para contestar`);
  await page.keyboard.press('Escape');
  d = await dialogo(page, g, 'Contestar a devolução', 'Contestar a devolução');
  const cont = await chega(d, ['É pelo provedor do Pix.', 'o Regem não contesta sozinho', 'Contestar até', '09/03/2027', 'No suporte do provedor do Pix do cardápio.']);
  ok(cont.ok, `${r}: o texto da contestação, com o prazo e onde mandar — faltou ${cont.faltam.join(' | ')}`);
  ok((await d.locator('#texto-pronto').inputValue()) === R['recebível · golpe'].pergunta.texto, `${r}: o texto é o do servidor`);
  await botao(d, 'Anotar que contestei').click();
  ok(await aviso(page, 'Anotado.'), `${r}: anota que contestou`);
  ok(await levou(S, 'POST /conciliacao/anotar', { mes: DEZEMBRO, chave: CHAVE('golpe'), tipo: 'contestei' }), `${r}: sem PIN e sem versão — ${texto(ultimo(S, 'POST /conciliacao/anotar'))}`);
  g = painel(page, 'Pix do pedido 1187 · Loja Centro');
  d = await dialogo(page, g, 'O texto da contestação', 'Contestar a devolução');
  ok((await botao(d, 'Anotar que contestei').count()) === 0 && (await botao(d, 'Copiar o texto').count()) === 1, `${r}: depois de anotado, fica só o texto para copiar de novo`);
  await page.keyboard.press('Escape');
  // tirar a anotação, e a marca do Pix devolvido
  await botao(g, 'Tirar: A anotação "já contestei a devolução"').click();
  ok(await aviso(page, 'Anotação tirada.'), `${r}: a anotação se tira com um toque`);
  ok(await levou(S, 'POST /conciliacao/anotar', { mes: DEZEMBRO, chave: CHAVE('golpe'), tipo: 'contestei', tirar: true }), `${r}: com "tirar" — ${texto(ultimo(S, 'POST /conciliacao/anotar'))}`);
  ok(await aparece(botao(g, 'Contestar a devolução')), `${r}: e o botão volta a ser o de contestar`);
  d = await dialogo(page, g, 'Desmarcar: A marca de Pix devolvido por golpe', 'Desmarcar o Pix devolvido?');
  await botao(d, 'Desmarcar').click();
  ok(await aviso(page, 'Desmarcado.'), `${r}: desmarca`);
  ok(await levou(S, 'POST /conciliacao/golpe/desfazer', { mes: DEZEMBRO, chave: CHAVE('golpe') }), `${r}: só com o mês e a chave — ${texto(ultimo(S, 'POST /conciliacao/golpe/desfazer'))}`);
  ok((await some(page.locator(PAINEIS))) && (await chega(resumo(page), ['16 recebíveis'])).ok, `${r}: a gaveta fecha e a linha sai do mês`);

  // o repasse retido: reconhecer ou não
  r = '1280px retido';
  g = await abrirRecebivel(page, 'retido');
  d = await dialogo(page, g, 'Não reconheço', 'Não reconheço o contrato');
  const passos = await chega(d, ['Ligue para o iFood pelo telefone do Portal do Parceiro', 'Ligue para o seu banco pelo número do site oficial ou do cartão', 'Nunca use um telefone que chegou por mensagem']);
  ok(passos.ok, `${r}: o que fazer quando não reconhece — faltou ${passos.faltam.join(' | ')}`);
  await botao(d, 'Copiar o texto').click();
  ok(await aviso(page, 'Texto copiado.'), `${r}: copia o texto`);
  const copiado = (await page.evaluate(() => navigator.clipboard.readText()).catch((e) => String(e))).replace(/\r/g, '');
  ok(copiado === R['recebível · retido'].pergunta.texto, `${r}: e o que foi copiado é o texto do servidor — ${umaLinha(copiado)}`);
  await botao(d, 'Anotar "não reconheço"').click();
  ok(await aviso(page, 'Anotado.'), `${r}: anota sem pedir o PIN`);
  ok(await levou(S, 'POST /conciliacao/anotar', { mes: DEZEMBRO, chave: CHAVE('retido'), tipo: 'nao_reconheco' }), `${r}: o corpo da anotação — ${texto(ultimo(S, 'POST /conciliacao/anotar'))}`);
  g = painel(page, 'Repasse do iFood · Loja Norte');
  ok((await aparece(botao(g, 'O texto para o iFood'))) && (await botao(g, 'Não reconheço').count()) === 0, `${r}: e o texto continua à mão`);
  d = await dialogo(page, g, 'Reconheço', 'Reconhecer o contrato?', { pin: true });
  await d.locator('#reconhecer-pin').fill(PIN);
  await d.locator('#reconhecer-pin').press('Enter');
  ok(await aviso(page, 'Reconhecido com o PIN.'), `${r}: reconhece com o PIN (o Enter também manda)`);
  ok(await levou(S, 'POST /conciliacao/reconhecer', { ...visto('retido'), pin: PIN }), `${r}: o corpo — ${texto(ultimo(S, 'POST /conciliacao/reconhecer'))}`);
  ok(await aparece(g.locator('[data-recebivel="aceito"]')), `${r}: e deixa de pedir a pessoa`);
  await page.keyboard.press('Escape');

  // perguntar a quem paga: o Regem só monta o texto
  r = '1280px perguntar';
  g = await abrirRecebivel(page, 'não caiu');
  d = await dialogo(page, g, 'Perguntar à 99', 'Perguntar à 99');
  ok((await d.locator('#texto-pronto').inputValue()) === R['recebível · não caiu'].pergunta.texto, `${r}: o texto é o do servidor`);
  ok((await chega(d, ['Quem manda é você, pelo canal oficial; o Regem não abre contestação.', 'No suporte da 99 para lojas.'])).ok, `${r}: e diz quem manda, e onde`);
  await botao(d, 'Anotar que perguntei').click();
  await aviso(page, 'Anotado.');
  ok(await levou(S, 'POST /conciliacao/anotar', { mes: DEZEMBRO, chave: CHAVE('não caiu'), tipo: 'perguntei' }), `${r}: anota que perguntou — ${texto(ultimo(S, 'POST /conciliacao/anotar'))}`);
  // casar à mão com um crédito de outro valor: o motivo é obrigatório
  r = '1280px casar';
  g = painel(page, 'Repasse da 99 · Loja Norte');
  d = await dialogo(page, g, 'Casar com este: R$ 775,00 de 10/12', 'Casar com este crédito?', { pin: true });
  ok((await chega(d, ['R$ 775,00 · quinta, 10/12 · conta 7730 · CRED MAQUININHA', 'R$ 431,89 a menos que o esperado: vira um ajuste, com o seu motivo.'])).ok, `${r}: o crédito e a diferença`);
  await d.locator('#casar-pin').fill(PIN);
  ok(await botao(d, 'Casar com o PIN').isDisabled(), `${r}: com diferença, pede o motivo`);
  await d.locator('#casar-motivo').fill('Vieram dois repasses juntos');
  await botao(d, 'Casar com o PIN').click();
  ok(await aviso(page, 'Casado com o PIN. A diferença virou um ajuste, com o seu motivo.'), `${r}: a frase do servidor`);
  const credito = R['recebível · não caiu'].creditos[0].id;
  ok(await levou(S, 'POST /conciliacao/casar', { ...visto('não caiu'), lancamentoId: credito, motivo: 'Vieram dois repasses juntos', pin: PIN }), `${r}: o corpo — ${texto(ultimo(S, 'POST /conciliacao/casar'))}`);
  const desfaz = await chega(painel(page, 'Repasse da 99 · Loja Norte'), ['O que dá para desfazer', 'R$ 431,89', 'R$ 775,00']);
  ok(desfaz.ok, `${r}: e dá para desfazer o ajuste e o casamento, cada um — faltou ${desfaz.faltam.join(' | ')}`);
  d = await dialogo(page, painel(page, 'Repasse da 99 · Loja Norte'), `Desfazer: ${limpo(R['recebível · casado à mão'].desfazer.find((x) => x.tipo === 'casamento').texto)}`, 'Desfazer o casamento de R$ 775,00?', { pin: true });
  ok((await chega(d, ['O crédito volta para o extrato, sem dono, e o recebível volta ao que era.'])).ok, `${r}: desfazer o casamento diz para onde o crédito vai`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // desfazer um ajuste
  r = '1280px desfazer';
  g = await abrirRecebivel(page, 'aceito');
  const doAjuste = R['recebível · aceito'].desfazer[0];
  d = await dialogo(page, g, `Desfazer: ${limpo(doAjuste.texto)}`, 'Desfazer o ajuste de R$ 62,00?', { pin: true });
  await d.locator('#desfazer-motivo').fill('O provedor devolveu o valor');
  await d.locator('#desfazer-pin').fill(PIN);
  await botao(d, 'Desfazer com o PIN').click();
  ok(await aviso(page, 'Desfeito com o PIN. O estorno foi lançado.'), `${r}: a frase do servidor`);
  ok(
    await levou(S, 'POST /conciliacao/desfazer', { mes: DEZEMBRO, chave: CHAVE('aceito'), tipo: 'ajuste', id: doAjuste.id, motivo: 'O provedor devolveu o valor', pin: PIN }),
    `${r}: o corpo — ${texto(ultimo(S, 'POST /conciliacao/desfazer'))}`,
  );
  ok(await aparece(painel(page, 'Pix do pedido 1204 · Loja Norte').locator('[data-recebivel="golpe"]')), `${r}: e o recebível volta a pedir a pessoa`);
  await page.keyboard.press('Escape');

  // o prazo: ciente num toque
  r = '1280px prazo';
  g = await abrirRecebivel(page, 'prazo');
  ok((await elo(g, 'Ver a taxa').getAttribute('href')) === `${FORMAS}?${new URLSearchParams({ aba: 'taxas', mes: DEZEMBRO, recebivel: CHAVE('prazo') })}`, `${r}: "Ver a taxa" leva à forma dele — ${await elo(g, 'Ver a taxa').getAttribute('href')}`);
  await botao(g, 'Ciente do prazo').click();
  ok(await aviso(page, 'Anotado.'), `${r}: anota na hora`);
  ok(await levou(S, 'POST /conciliacao/anotar', { mes: DEZEMBRO, chave: CHAVE('prazo'), tipo: 'ciente_prazo' }), `${r}: o corpo — ${texto(ultimo(S, 'POST /conciliacao/anotar'))}`);
  ok((await aparece(botao(g, 'Tirar: A anotação "ciente do prazo"'))) && (await botao(g, 'Ciente do prazo').count()) === 0, `${r}: o botão sai, e a anotação se tira`);
  await page.keyboard.press('Escape');

  // "Isso é o quê?"
  r = '1280px isso é o quê';
  g = await abrirRecebivel(page, 'sem venda');
  d = await dialogo(page, g, 'Isso é o quê?', 'Isso é o quê?');
  const opcoes = (await d.locator('fieldset label').allTextContents()).map(limpo);
  ok(opcoes.join('|') === 'Pix de cliente (venda paga por fora)|Transferência entre contas|Outra entrada|Não é da loja', `${r}: as marcas de Banco e repasses que cabem num crédito — ${opcoes.join('|')}`);
  await d.locator('#o-que-e-transferencia_contas').check();
  await d.locator('#o-que-e-lembrar').check();
  await botao(d, 'Salvar').click();
  ok(await aviso(page, 'Anotado. A linha sai de "Sem venda".'), `${r}: diz o que acontece com a linha`);
  const daMarca = S.envios.find((e) => e.rota.startsWith('PATCH /banco-repasses/lancamentos/'));
  ok(daMarca?.rota.endsWith(R['recebível · sem venda'].acoes.issoEOQue) && isDeepStrictEqual(daMarca.corpo, { tipo: 'transferencia_contas', lembrar: true }), `${r}: pela mesma marca de Banco e repasses — ${texto(daMarca)}`);
  ok((await some(page.locator(PAINEIS))) && (await chega(main, ['15 recebíveis'])).ok, `${r}: e a linha sai do mês`);
  ok(!S.comLoja.some((p) => /conciliacao|banco-repasses/.test(p)), `${r}: nem a marca leva a loja do alto`);
  ok(!S.desconhecidos.length, `1280px decisões: nada pedido fora do que o servidor tem — ${S.desconhecidos.join(' | ')}`);
  ok(!erros.length, `1280px decisões: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── o PIN, e o que muda no meio ──────────────────────────────────────────────────────────────────────────────────────
async function oPin({ abrir, ok }) {
  const r = '1280px PIN';
  const { ctx, page, S, erros } = await abrir(1280);
  const g = await abrirRecebivel(page, 'diferença');
  const d = await dialogo(page, g, 'Aceitar R$ 15,00', 'Aceitar R$ 15,00?', { pin: true });
  await d.locator('#aceitar-motivo').fill('Conferi no portal da 99');
  await d.locator('#aceitar-pin').fill('111111');
  await botao(d, 'Aceitar com o PIN').click();
  ok((await chega(d, ['PIN incorreto. Restam 4 tentativas.'])).ok, `${r}: o errado diz quantas tentativas restam`);
  ok((await ate(async () => (await d.locator('#aceitar-pin').inputValue()) === '')) && (await d.locator('#aceitar-motivo').inputValue()) === 'Conferi no portal da 99', `${r}: o PIN se apaga e o motivo fica`);
  ok((await d.locator('#aceitar-pin').getAttribute('type')) !== 'password', `${r}: o campo não oferece salvar a senha`);
  S.falhas.push({ rota: 'POST /conciliacao/aceitar', status: 403, corpo: PIN_BLOQUEADO });
  await d.locator('#aceitar-pin').fill(PIN);
  await botao(d, 'Aceitar com o PIN').click();
  ok((await chega(d, ['O PIN foi errado 5 vezes na conciliação. Tente de novo amanhã.'])).ok, `${r}: o bloqueado diz quando volta`);
  await d.locator('#aceitar-pin').fill(PIN);
  ok(await botao(d, 'Aceitar com o PIN').isDisabled(), `${r}: e não manda mais`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();

  // quem ainda não criou cria daqui, e volta com o que já tinha escrito
  const n = await abrir(1280, { S: servidor({ pin: 'criar' }) });
  const gn = await abrirRecebivel(n.page, 'diferença');
  let dn = await dialogo(n.page, gn, 'Aceitar R$ 15,00', 'Aceitar R$ 15,00?');
  ok((await chega(dn.locator('[data-crie-o-pin]'), ['Aceitar pede o seu PIN de aprovação, e você ainda não criou.'])).ok, `${r}: sem o PIN, o diálogo explica`);
  await dn.locator('#aceitar-motivo').fill('Conferi no portal da 99');
  await botao(dn, 'Criar o PIN de aprovação').click();
  const criar = painel(n.page, 'Criar o PIN de aprovação');
  await aparece(criar);
  await criar.locator('#pa-senha').fill('senha de exemplo');
  const digitar = criar.locator('input[inputmode="numeric"]');
  await digitar.nth(0).fill(PIN);
  await digitar.nth(1).fill(PIN);
  await criar.locator('#pa-frase').fill(FRASE);
  await criar.getByRole('button', { name: /^(Criar|Salvar)/ }).last().click();
  dn = painel(n.page, 'Aceitar R$ 15,00?');
  ok(await aparece(dn.locator('[data-frase-secreta]')), `${r}: criado, o diálogo volta com a frase secreta`);
  ok((await dn.locator('#aceitar-motivo').inputValue()) === 'Conferi no portal da 99', `${r}: e com o motivo já escrito`);
  await n.ctx.close();
}

async function noMeio({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const preparar = async (qual, toque, titulo, id, motivo) => {
    const g = await abrirRecebivel(page, qual);
    const d = await dialogo(page, g, toque, titulo, { pin: true });
    if (motivo) await d.locator(`#${id}-motivo`).fill('Conferi com quem paga');
    await d.locator(`#${id}-pin`).fill(PIN);
    return { g, d };
  };
  // mudou enquanto a pessoa olhava: fecha, relê e mostra o de agora
  let r = '1280px mudou no meio';
  const mudou = R['recusa · mudou'];
  S.falhas.push({ rota: 'POST /conciliacao/aceitar', status: mudou.status, corpo: { statusCode: mudou.status, code: mudou.code, message: mudou.message } });
  let { g, d } = await preparar('diferença', 'Aceitar R$ 15,00', 'Aceitar R$ 15,00?', 'aceitar', true);
  let lidas = S.pedidos.filter((p) => p.startsWith('GET /conciliacao/recebivel')).length;
  await botao(d, 'Aceitar com o PIN').click();
  ok(await aviso(page, mudou.message), `${r}: a frase do servidor`);
  ok((await some(d)) && (await g.isVisible()), `${r}: o diálogo fecha, a gaveta fica`);
  ok(await ate(() => S.pedidos.filter((p) => p.startsWith('GET /conciliacao/recebivel')).length > lidas), `${r}: e ela lê de novo`);
  await page.keyboard.press('Escape');

  // a resposta se perdeu, e tinha gravado
  r = '1280px sem resposta, gravado';
  S.falhas.push({ rota: 'POST /conciliacao/aceitar', aplica: true, semRede: true });
  ({ g, d } = await preparar('diferença', 'Aceitar R$ 15,00', 'Aceitar R$ 15,00?', 'aceitar', true));
  await botao(d, 'Aceitar com o PIN').click();
  ok(await aviso(page, 'A resposta não chegou, mas a decisão foi gravada. Veja como ficou.'), `${r}: a tela confere e diz que gravou`);
  ok(await aparece(painel(page, 'Repasse da 99 · Loja Centro').locator('[data-recebivel="aceito"]')), `${r}: e mostra como ficou`);
  ok(envios(S, 'POST /conciliacao/aceitar').length === 2, `${r}: sem mandar de novo`);
  await page.keyboard.press('Escape');

  // a resposta se perdeu, e não tinha gravado
  r = '1280px sem resposta, não gravado';
  for (const [caso, falha, frase] of [
    ['sem rede', { semRede: true }, 'Sem conexão com o servidor. Verifique a internet.'],
    ['erro do servidor', { status: 500 }, 'Não consegui falar com o Regem. Confira a internet e tente de novo.'],
  ]) {
    S.falhas.push({ rota: 'POST /conciliacao/reconhecer', ...falha });
    ({ g, d } = await preparar('retido', 'Reconheço', 'Reconhecer o contrato?', 'reconhecer', false));
    await botao(d, 'Reconhecer com o PIN').click();
    ok((await chega(d.locator('[role="alert"]'), [frase])).ok, `${r}, ${caso}: o diálogo fica, com o motivo`);
    ok(await ate(async () => (await d.locator('#reconhecer-pin').inputValue()) === ''), `${r}, ${caso}: e o PIN se apaga`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await some(page.locator(PAINEIS));
  }
  ok(!erros.length, `1280px no meio: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── marcar um Pix devolvido ──────────────────────────────────────────────────────────────────────────────────────────
async function oPixDevolvido({ abrir, ok }) {
  const r = '1280px Pix devolvido';
  const { ctx, page, S, erros } = await abrir(1280);
  const main = page.locator('main');
  const procurar = async (d, busca) => {
    await d.locator('#pix-busca').fill(busca);
    await botao(d, 'Procurar').click();
  };
  let d = await dialogo(page, main, 'Marcar um Pix devolvido', 'Marcar um Pix devolvido');
  ok(await botao(d, 'Marcar como devolvido').isDisabled(), `${r}: sem escolher, não marca`);
  await procurar(d, '999');
  ok((await chega(d, ['Nenhum pedido pago no Pix do cardápio com este número ou este valor.'])).ok, `${r}: o que não achou diz`);
  await procurar(d, '1187');
  ok((await chega(d, ['Pedido 1187 · R$ 86,50', 'pago em 02/12 · entregue em 02/12 · Loja Centro · já marcado'])).ok && (await d.locator('input[name="pix-pedido"]').isDisabled()), `${r}: o já marcado aparece, sem dar para marcar de novo`);
  await procurar(d, '1190');
  ok((await chega(d, ['Pedido 1190 · R$ 40,00', 'pago em 03/12 · sem o registro da entrega · Loja Centro'])).ok, `${r}: acha pelo número`);
  const { id: pedidoId, saidas } = R.pix.pedidos[0];
  await d.locator(`#pix-${pedidoId}`).check();
  ok((await chega(d, ['Quando o dinheiro saiu?', 'R$ 40,00 · sexta, 18/12', 'conta 4821 · PIX DEVOLVIDO', 'Nenhuma dessas'])).ok, `${r}: e oferece a saída do extrato`);
  ok(await botao(d, 'Marcar como devolvido').isDisabled(), `${r}: falta dizer quando saiu`);
  await d.locator(`#saida-${saidas[0].id}`).check();
  await botao(d, 'Marcar como devolvido').click();
  ok(await aviso(page, 'Marcado. Dá para contestar até 08/03.'), `${r}: diz até quando dá para contestar`);
  ok(await levou(S, 'POST /conciliacao/golpe', { pedidoId, lancamentoId: saidas[0].id }), `${r}: com a saída do extrato — ${texto(ultimo(S, 'POST /conciliacao/golpe'))}`);
  ok(await aparece(painel(page, 'Pix do pedido 1190 · Loja Centro').locator('[data-recebivel="golpe"]')), `${r}: e abre o recebível novo`);
  await page.keyboard.press('Escape');

  // sem a saída no extrato: o dia que o provedor informou, entre o pagamento e hoje
  d = await dialogo(page, main, 'Marcar um Pix devolvido', 'Marcar um Pix devolvido');
  await d.locator('#pix-busca').fill('40,00');
  await d.locator('#pix-busca').press('Enter');
  await d.locator(`#pix-${pedidoId}`).check();
  ok((await chega(d, ['O extrato não mostra uma saída de R$ 40,00 depois do pagamento.'])).ok, `${r}: sem a saída, pede o dia`);
  await d.locator('#pix-dia').fill('2026-12-01');
  ok((await chega(d, ['Escolha um dia entre 03/12, quando o pedido foi pago, e hoje.'])).ok && (await botao(d, 'Marcar como devolvido').isDisabled()), `${r}: antes do pagamento, não`);
  await d.locator('#pix-dia').fill('2026-12-18');
  await botao(d, 'Marcar como devolvido').click();
  ok(await levou(S, 'POST /conciliacao/golpe', { pedidoId, devolvidoEm: '2026-12-18' }), `${r}: com o dia — ${texto(ultimo(S, 'POST /conciliacao/golpe'))}`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── fechar e reabrir o mês ───────────────────────────────────────────────────────────────────────────────────────────
/** Novembro pronto para fechar na empresa que manda o resumo à contabilidade. */
const COM_RESUMO = 'mês · dá para fechar com o resumo';
async function osMeses({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const main = page.locator('main');
  let r = '1280px fechar';
  const meses = quadro(page, 'Os meses');
  await botao(meses, 'Ver novembro').click();
  ok((await chega(meses, ['O extrato cobre o mês inteiro, e nada pede você.'])).ok && (await ate(() => botao(meses, 'Fechar novembro').isEnabled())), `${r}: novembro já fecha`);
  ok((await chega(quadro(page, 'O que pede você'), ['Nada pede você agora.'])).ok, `${r}: e nada pede a pessoa`);
  let d = await dialogo(page, meses, 'Fechar novembro', 'Fechar novembro?', { pin: true });
  const conta = await chega(d, ['Novembro, nas duas lojas', '2 recebíveis na conta', 'R$ 1.937,00', 'Nenhuma', 'Fechado, nada dele muda sem você reabrir']);
  ok(conta.ok, `${r}: a conta do mês inteiro antes do PIN — faltou ${conta.faltam.join(' | ')}`);
  ok(leituras(S).at(-1) === `GET /conciliacao/?mes=${NOVEMBRO}`, `${r}: lida na hora, sem filtro nenhum — ${leituras(S).at(-1)}`);
  await d.locator('#fechar-pin').fill(PIN);
  await botao(d, 'Fechar com o PIN').click();
  ok(await aviso(page, 'Novembro de 2026 fechado com o PIN. 2 recebíveis guardados.'), `${r}: a frase do servidor`);
  ok(await levou(S, `POST /conciliacao/meses/${NOVEMBRO}/fechar`, { versao: R['mês · dá para fechar'].versao, pin: PIN }), `${r}: com a versão do mês que a pessoa viu — ${texto(ultimo(S, `POST /conciliacao/meses/${NOVEMBRO}/fechar`))}`);
  const fechado = await chega(main, [
    'Novembro está fechado', 'Fechado por você, quarta, 23/12, com o PIN: 2 recebíveis, R$ 1.937,00 deviam cair e R$ 1.937,00 caíram. Bateu.', 'Nada de novembro muda sem reabrir; reabrir pede o motivo e o PIN.',
    'O que apareceu depois, e mudaria se você reabrisse:', 'Fechou como "Bateu", com R$ 973,00 na conta: hoje ficaria "Não caiu".', 'Não estava no fechamento: hoje entraria como "Sem venda", com R$ 480,00 na conta.',
  ]);
  ok(fechado.ok, `${r}: o mês fechado e o que mudaria — faltou ${fechado.faltam.join(' | ')}`);
  ok(await ate(async () => (await page.locator('#conciliacao-mes option:checked').textContent()) === 'Novembro (fechado)'), `${r}: e o seletor diz que ele está fechado`);

  r = '1280px reabrir';
  d = await dialogo(page, main.locator('div').filter({ hasText: 'Novembro está fechado' }).last(), 'Reabrir novembro', 'Reabrir novembro?', { pin: true });
  await d.locator('#reabrir-pin').fill(PIN);
  ok(await botao(d, 'Reabrir com o PIN').isDisabled(), `${r}: sem o motivo, não reabre`);
  await d.locator('#reabrir-motivo').fill('O banco corrigiu o extrato');
  await botao(d, 'Reabrir com o PIN').click();
  ok(await aviso(page, 'Novembro de 2026 reaberto com o PIN.'), `${r}: a frase do servidor`);
  ok(await levou(S, `POST /conciliacao/meses/${NOVEMBRO}/reabrir`, { motivo: 'O banco corrigiu o extrato', pin: PIN }), `${r}: com o motivo — ${texto(ultimo(S, `POST /conciliacao/meses/${NOVEMBRO}/reabrir`))}`);
  ok((await chega(resumo(page), ['7 recebíveis'])).ok && (await chega(meses, ['3 recebíveis pedem você antes.'])).ok, `${r}: e o mês volta a pedir a pessoa`);

  // o mês mudou entre a tela e o diálogo
  r = '1280px ainda não fecha';
  Object.assign(S, { meses: { ...S.meses, [NOVEMBRO]: 'mês · dá para fechar' }, osMeses: 'meses · dá para fechar' });
  await botao(meses, 'Ver dezembro').click();
  await chega(page.locator(LISTA), ['Recebíveis de dezembro']);
  await botao(meses, 'Ver novembro').click();
  await aparece(botao(meses, 'Fechar novembro'));
  S.meses[NOVEMBRO] = 'mês · reaberto';
  d = await dialogo(page, meses, 'Fechar novembro', 'Fechar novembro?');
  ok((await chega(d, ['Ainda não dá para fechar:', '3 recebíveis pedem você antes.'])).ok && (await botao(d, 'Fechar com o PIN').count()) === 0, `${r}: o diálogo confere de novo e diz o que falta`);
  await page.keyboard.press('Escape');
  S.meses[NOVEMBRO] = 'mês · dá para fechar';
  S.naoFecha = true;
  d = await dialogo(page, meses, 'Fechar novembro', 'Fechar novembro?', { pin: true });
  await d.locator('#fechar-pin').fill(PIN);
  await botao(d, 'Fechar com o PIN').click();
  ok((await aviso(page, R['recusa · ainda não fecha'].message)) && (await some(d)), `${r}: mudou na hora de gravar: a frase do servidor, e a tela lê de novo`);
  ok(!S.desconhecidos.length && !erros.length, `1280px meses: sem erro na página nem pedido fora do servidor — ${[...S.desconhecidos, ...erros].map((x) => umaLinha(x)).join(' | ')}`);
  await ctx.close();

  // com o resumo à contabilidade ligado: para quem ele vai antes do PIN, e que ele foi
  r = '1280px resumo do mês';
  const x = await abrir(1280, { S: servidor({ meses: { [DEZEMBRO]: 'mês', [NOVEMBRO]: COM_RESUMO }, aoFechar: 'mês · fechado com o resumo' }), caminho: `${BANCO}?mes=${NOVEMBRO}` });
  const tela = x.page.locator('main');
  d = await dialogo(x.page, tela, 'Fechar novembro', 'Fechar novembro?', { pin: true });
  const para = await chega(d, ['−R$ 20,00 · Explicado ou aceito: −R$ 20,00', 'Resumo à contabilidade', `Só os totais por canal e as diferenças, por e-mail, para ${R[COM_RESUMO].fechar.resumoPara}.`]);
  ok(para.ok, `${r}: o diálogo diz a quem ele vai — faltou ${para.faltam.join(' | ')}`);
  await d.locator('#fechar-pin').fill(PIN);
  await botao(d, 'Fechar com o PIN').click();
  const foi = await chega(tela, ['Novembro está fechado', 'com o PIN: 2 recebíveis, R$ 1.493,00 deviam cair e R$ 1.473,00 caíram. A diferença de −R$ 20,00 tem 1 ajuste aceito.', 'O resumo foi para contato@escritorio.example em 23/12, às ']);
  ok(foi.ok, `${r}: e o mês fechado diz que ele foi — faltou ${foi.faltam.join(' | ')}`);
  ok(!x.S.desconhecidos.length && !x.erros.length, `${r}: sem erro na página — ${[...x.S.desconhecidos, ...x.erros].map((e) => umaLinha(e)).join(' | ')}`);
  await x.ctx.close();
}

// ── os ajustes ───────────────────────────────────────────────────────────────────────────────────────────────────────
const AJUSTE = (id) => `#conciliacao-ajustes-${id}`;
const doResumo = (main) => main.getByRole('switch', { name: 'Mandar o resumo do mês fechado à contabilidade' });
async function osAjustes({ abrir, ok }) {
  const r = '1280px ajustes';
  const { ctx, page, S, erros } = await abrir(1280, { S: servidor({ pin: 'aprovacao' }) });
  const main = page.locator('main');
  const PUT = 'PUT /conciliacao/ajustes';
  await botao(main, 'Ajustes').last().click();
  const t = await chega(main, [
    'O que conta como bateu', 'Só valor exato', 'Com você e o PIN', 'De onde vem cada lado', 'Lendo · hoje, 06:00', 'Loja Norte: até 06/12', 'Relatório da maquininha · Loja Centro', 'Último: 01/12', 'Nunca importado', 'Avisos pelo Mister', 'Sempre avisa', 'Fechar o mês',
    'O presidente, com o PIN', 'Open Finance', 'Desligado', 'Desde R$ 2.500 por mês por um agregador',
  ]);
  ok(t.ok, `${r}: os cinco grupos, com o que protege o dinheiro só para ler — faltou ${t.faltam.join(' | ')}`);
  ok(await ate(() => page.url().endsWith(`${BANCO}?aba=ajustes`)), `${r}: a parte tem endereço — ${page.url()}`);

  // só o que mudou vai ao servidor
  await page.locator(AJUSTE('diasDeEspera')).selectOption('7');
  await main.getByRole('switch', { name: 'Taxa acima do combinado' }).click();
  await page.locator(AJUSTE('lembrarFecharDia')).selectOption('nao');
  ok((await chega(main, ['3 alterações ainda não salvas'])).ok, `${r}: a barra conta o que mudou`);
  await botao(grupo(page, 'Partes de Banco e repasses'), 'Extrato').click();
  ok((await aviso(page, 'Salve ou descarte as alterações antes de trocar de parte.')) && (await aparece(page.locator(AJUSTE('diasDeEspera')))), `${r}: com alteração por salvar, a parte não troca`);
  let d = await dialogo(page, main, 'Salvar alterações', 'Salvar 3 alterações?');
  const trocas = await chega(d, ['Dias de espera depois do previsto: 5 dias → 7 dias', 'Taxa acima do combinado: ligado → desligado', 'Lembrar de fechar o mês: No dia 5 → Não lembrar']);
  ok(trocas.ok && (await d.locator('[data-frase-secreta]').count()) === 0, `${r}: o diálogo mostra de quanto para quanto, sem PIN — faltou ${trocas.faltam.join(' | ')}`);
  await botao(d, 'Salvar').click();
  ok(await aviso(page, 'Salvo.'), `${r}: salva`);
  ok(await levou(S, PUT, { diasDeEspera: 7, avisarTaxa: false, lembrarFecharDia: null }), `${r}: só com o que mudou — ${texto(ultimo(S, PUT))}`);
  ok(await some(main.getByText('alterações ainda não salvas')), `${r}: e a barra sai`);
  await main.getByRole('switch', { name: 'Repasse que não caiu' }).click();
  await botao(main, 'Descartar').click();
  ok((await ate(async () => (await main.getByRole('switch', { name: 'Repasse que não caiu' }).getAttribute('aria-checked')) === 'true')) && envios(S, PUT).length === 1, `${r}: "Descartar" volta ao que está gravado, sem mandar nada`);

  // o resumo à contabilidade: ligar confirma o endereço, com o PIN
  await doResumo(main).click();
  d = await dialogo(page, main, 'Salvar alterações', 'Salvar 1 alteração?', { pin: true });
  ok((await chega(d, ['A contabilidade passa a receber o resumo de cada mês fechado', 'Por e-mail, em contato@escritorio-modelo.example: os totais por canal e as diferenças. O extrato não sai do Regem.'])).ok, `${r}: diz para onde o resumo vai, e o que vai nele`);
  await d.locator('#ajustes-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  ok(await aviso(page, 'Salvo com o PIN.'), `${r}: liga com o PIN`);
  ok(await levou(S, PUT, { resumoContadora: true, resumoPara: 'contato@escritorio-modelo.example', pin: PIN }), `${r}: com o endereço que a pessoa viu — ${texto(ultimo(S, PUT))}`);
  ok((await chega(main, ['Vai para contato@escritorio-modelo.example.'])).ok, `${r}: e a tela diz para onde vai`);
  await doResumo(main).click();
  d = await dialogo(page, main, 'Salvar alterações', 'Salvar 1 alteração?');
  await botao(d, 'Salvar').click();
  ok(await levou(S, PUT, { resumoContadora: false }), `${r}: desligar não pede o PIN — ${texto(ultimo(S, PUT))}`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();

  // o e-mail do cadastro mudou com o resumo já ligado: continua no de antes até a pessoa confirmar
  const m = await abrir(1280, { S: servidor({ ajustes: structuredClone(R['ajustes · o endereço mudou']) }), caminho: `${BANCO}?aba=ajustes`, espera: '#conciliacao-ajustes-titulo' });
  const doM = m.page.locator('main');
  const faixa = await chega(doM, ['O e-mail da contabilidade mudou no cadastro', 'O resumo continua indo para contato@escritorio-modelo.example, o endereço que você confirmou. No cadastro agora está novo@escritorio-modelo.example. Para mandar ao novo, confirme com o seu PIN.']);
  ok(faixa.ok, `${r}, endereço novo: diz para onde vai hoje e o que está no cadastro — faltou ${faixa.faltam.join(' | ')}`);
  d = await dialogo(m.page, doM, 'Confirmar o endereço novo', 'Mandar o resumo para o endereço novo?', { pin: true });
  ok((await chega(d, ['Hoje vai para: contato@escritorio-modelo.example', 'Passa a ir para: novo@escritorio-modelo.example', 'O endereço de antes deixa de receber'])).ok, `${r}, endereço novo: de onde para onde`);
  await d.locator('#ajustes-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  ok(await aviso(m.page, 'Salvo com o PIN.'), `${r}, endereço novo: confirma com o PIN`);
  ok(await levou(m.S, PUT, { resumoContadora: true, resumoPara: 'novo@escritorio-modelo.example', pin: PIN }), `${r}, endereço novo: o corpo — ${texto(ultimo(m.S, PUT))}`);
  ok((await some(doM.getByText('O e-mail da contabilidade mudou no cadastro'))) && (await chega(doM, ['Vai para novo@escritorio-modelo.example.'])).ok, `${r}, endereço novo: a faixa sai, e o resumo passa a ir ao novo`);
  await m.ctx.close();

  // sem o e-mail no cadastro: a chave fica travada, com o caminho
  const s = await abrir(1280, { S: servidor({ ajustes: structuredClone(R['ajustes · sem contador']) }), caminho: `${BANCO}?aba=ajustes`, espera: '#conciliacao-ajustes-titulo' });
  const doS = s.page.locator('main');
  const sem = await chega(doS, ['O cadastro da contabilidade ainda não tem e-mail.', 'Falta o e-mail da contabilidade', 'O cadastro fica em Pessoas › Gerenciamento de ponto › Desligamento de colaborador.']);
  ok(sem.ok && (await doResumo(doS).isDisabled()), `${r}, sem e-mail: a chave fica travada, e a tela diz onde pôr — faltou ${sem.faltam.join(' | ')}`);
  ok((await elo(doS, 'Abrir o cadastro').getAttribute('href')) === '/pessoas', `${r}, sem e-mail: com o caminho`);
  await s.ctx.close();
}

// ── as taxas do mês ──────────────────────────────────────────────────────────────────────────────────────────────────
const RESUMO_DAS_TAXAS = '#taxas-lista + p';
async function abrirTaxa(page, nome, loja) {
  await botao(page.locator('main'), `Abrir: ${nome}, ${loja}`).click();
  const g = painel(page, `${nome} · ${loja}`);
  await g.locator('[data-taxa]').waitFor();
  return g;
}
async function asTaxas({ abrir, ok }) {
  const COM_CONTRATO = (t) => {
    const x = t.itens.find((i) => i.forma === 'debito' && i.combinado);
    if (x) Object.assign(x.combinado, { contratoId: CONTRATO.id });
    const proximo = { taxa: '1,1%', prazo: 'em 1 dia', desde: '2027-01-10' };
    if (x) x.proximo = proximo;
    const daLoja = t.formas.find((f) => f.forma === 'debito')?.porLoja.find((l) => l.unidadeId === CENTRO);
    if (daLoja) daLoja.proximo = proximo;
  };
  const { ctx, page, S, erros } = await abrir(1280, { S: servidor({ naTaxa: COM_CONTRATO }), caminho: TAXAS, espera: '#taxas-lista' });
  let r = '1280px taxas';
  const main = page.locator('main');
  ok(dasTaxas(S).join('|') === 'GET /conciliacao/taxas', `${r}: uma leitura só, sem consulta — ${dasTaxas(S).join(' | ')}`);
  const t = await chega(main, ['Dezembro, até 22/12: R$ 9,00 a mais', '1 forma acima do combinado, 1 com o prazo acima, 1 sem o dado e 7 sem o combinado.', 'Extrato até terça, 22/12']);
  ok(t.ok, `${r}: quanto a mais, e quantas em cada situação — faltou ${t.faltam.join(' | ')}`);
  ok(!limpo(await main.locator('p[role="status"]').first().textContent()).includes('4821'), `${r}: sem o número da conta: o gerente vê a mesma frase`);
  const fichas = (await main.locator('[role="group"][aria-label="Situação"] button:visible').allTextContents()).map(limpo);
  ok(fichas.join('|') === 'Todas 11|Acima do combinado 1|Prazo acima 1|Sem o combinado 7|Falta o dado 1|Igual ao combinado 1', `${r}: as situações contadas — ${fichas.join('|')}`);
  await page.locator('#taxas-busca').fill('vale');
  ok((await chega(page.locator(RESUMO_DAS_TAXAS), ['1 de 11 formas'])).ok && dasTaxas(S).length === 1, `${r}: a busca filtra o que já veio, sem outra leitura — ${limpo(await page.locator(RESUMO_DAS_TAXAS).textContent())}`);
  await ficha(page, 'Prazo acima').click();
  await page.locator('#taxas-busca').fill('ifood');
  ok((await chega(main, ['Nenhuma forma nesta situação'])).ok, `${r}: sem resultado, diz`);
  await botao(main, 'Limpar os filtros').click();
  ok((await chega(page.locator(RESUMO_DAS_TAXAS), ['11 formas'])).ok, `${r}: "Limpar os filtros" traz todas`);
  await page.locator('#taxas-loja').selectOption(NORTE);
  ok(await ate(() => dasTaxas(S).at(-1) === `GET /conciliacao/taxas?loja=${NORTE}`), `${r}: a loja vai ao servidor — ${dasTaxas(S).at(-1)}`);
  ok((await chega(page.locator(RESUMO_DAS_TAXAS), ['4 formas'])).ok, `${r}: com as da loja`);

  // com a lista numa loja, só se informa o combinado dela
  ok((await chega(main, ['Nenhuma taxa combinada ainda na Loja Norte'])).ok, `${r}: a loja sem nenhum combinado diz que é ela`);
  let d = await dialogo(page, main, 'Informar o primeiro combinado', 'Informar o combinado', { pin: true });
  const lojas = (await d.locator('#combinado-loja option').allTextContents()).map(limpo);
  ok(lojas.join('|') === 'Loja Norte', `${r}: com a lista numa loja, só ela aparece — ${lojas.join('|')}`);
  await page.keyboard.press('Escape');
  await page.locator('#taxas-loja').selectOption('');
  await chega(page.locator(RESUMO_DAS_TAXAS), ['11 formas']);

  // a gaveta: o combinado × o cobrado, e o texto do recebível
  r = '1280px gaveta da taxa';
  let g = await abrirTaxa(page, 'Cartão de crédito', 'Loja Centro');
  const gt = await chega(g, ['2,79% no lugar de 2,49%: R$ 9,00 a mais em R$ 3.000,00.', 'Maquininha A', 'em 30 dias', '01/08/2026', 'Nenhum guardado (é opcional)', 'O relatório da maquininha', 'R$ 3.000,00', 'Os meses', 'Novembro', 'Dezembro, até 22/12']);
  ok(gt.ok, `${r}: o combinado, o cobrado e o mês de antes — faltou ${gt.faltam.join(' | ')}`);
  ok(await ate(() => dasTaxas(S).at(-1) === `GET /conciliacao/taxas?mes=${NOVEMBRO}&loja=${CENTRO}`), `${r}: o mês de antes é o da loja dela — ${dasTaxas(S).at(-1)}`);
  ok((await doPe(g)).join('|') === 'Fechar|Mudar o combinado|Texto para a maquininha', `${r}: os botões — ${(await doPe(g)).join('|')}`);
  ok((await elo(g, 'Ver o recebível').getAttribute('href')) === `${BANCO}?${new URLSearchParams({ aba: 'conciliacao', mes: DEZEMBRO, recebivel: CHAVE('acima') })}`, `${r}: com o caminho para o recebível — ${await elo(g, 'Ver o recebível').getAttribute('href')}`);
  d = await dialogo(page, g, 'Texto para a maquininha', 'Texto para a maquininha');
  ok((await d.locator('#texto-pronto').inputValue()) === R['recebível · acima'].pergunta.texto, `${r}: o texto é o do recebível que explica a diferença`);
  await page.keyboard.press('Escape');

  // mudar o combinado: o formulário campo a campo, com o contrato
  r = '1280px mudar o combinado';
  const POST = 'POST /conciliacao/taxas';
  d = await dialogo(page, g, 'Mudar o combinado', 'Mudar o combinado · Cartão de crédito', { pin: true });
  const veio = await Promise.all(['quem', 'taxa', 'dias', 'desde'].map((c) => d.locator(`#combinado-${c}`).inputValue()));
  ok(veio.join('|') === 'Maquininha A|2,49|30|2026-12-01', `${r}: abre com o de agora, valendo desde o começo do mês — ${veio.join('|')}`);
  await d.locator('#combinado-pin').fill(PIN);
  await d.locator('#combinado-taxa').fill('101');
  ok((await chega(d, ['Digite a taxa de 0 a 100, como 2,49.'])).ok && (await botao(d, 'Salvar com o PIN').isDisabled()), `${r}: a taxa que não existe não vai`);
  await d.locator('#combinado-taxa').fill('2,79');
  await d.locator('#combinado-contrato').setInputFiles({ name: 'grande.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 0x20) });
  ok((await chega(d, ['O contrato passa de 5 MB. Mande o PDF com até 5 MB.'])).ok && (await botao(d, 'Salvar com o PIN').isDisabled()), `${r}: o contrato grande demais para na tela`);
  await d.locator('#combinado-contrato').setInputFiles({ name: 'contrato da operação.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n') });
  await d.locator('#combinado-desde').fill('2027-01-10');
  ok((await chega(d, ['Começa em 10/01'])).ok, `${r}: a data de depois diz quando começa`);
  await d.locator('#combinado-desde').fill('2026-12-01');
  await botao(d, 'Salvar com o PIN').click();
  ok(await aviso(page, 'Combinado salvo com o PIN.'), `${r}: a frase do servidor`);
  const doCredito = R.taxas.formas.find((f) => f.forma === 'credito').porLoja.find((l) => l.unidadeId === CENTRO);
  ok(
    await levou(S, POST, { unidadeId: CENTRO, forma: 'credito', quemCobra: 'Maquininha A', taxaCentesimos: '279', prazoDias: '30', valeDesde: '2026-12-01', versao: doCredito.versao, pin: PIN }),
    `${r}: cada campo do formulário, com a versão desta loja — ${texto(ultimo(S, POST))}`,
  );
  ok(isDeepStrictEqual(S.arquivo, { campo: 'file', nome: 'contrato da operação.pdf', tipo: 'application/pdf', comeca: '%PDF-' }), `${r}: e o contrato, com o nome inteiro — ${texto(S.arquivo)}`);
  await page.keyboard.press('Escape');

  // o combinado mudou por outra tela
  g = await abrirTaxa(page, 'Vale refeição', 'Loja Centro');
  d = await dialogo(page, g, 'Mudar o combinado', 'Mudar o combinado · Vale refeição', { pin: true });
  S.versoes[`vr:${CENTRO}`] = '9999999999999999';
  await d.locator('#combinado-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  ok((await aviso(page, 'O combinado desta forma mudou desde que você abriu. Confira de novo.')) && (await some(d)), `${r}: o que mudou no meio não é gravado por cima`);
  // sem resposta, e tinha gravado
  g = painel(page, 'Vale refeição · Loja Centro');
  if (!(await g.isVisible())) g = await abrirTaxa(page, 'Vale refeição', 'Loja Centro');
  S.falhas.push({ rota: POST, aplica: true, semRede: true });
  d = await dialogo(page, g, 'Mudar o combinado', 'Mudar o combinado · Vale refeição', { pin: true });
  await d.locator('#combinado-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  ok((await aviso(page, 'A resposta não chegou, mas a decisão foi gravada. Veja como ficou.')) && (await some(d)), `${r}: sem resposta, a tela confere e diz que gravou`);
  await page.keyboard.press('Escape');

  // o contrato guardado, e o combinado já salvo para depois
  r = '1280px contrato';
  g = await abrirTaxa(page, 'Cartão de débito', 'Loja Centro');
  ok((await chega(g, ['Já salvo para depois', '1,1%, em 1 dia, a partir de 10/01'])).ok, `${r}: a gaveta mostra o que já está salvo para depois`);
  const [baixado] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), botao(g, 'Baixar o PDF guardado').click()]);
  ok(baixado?.suggestedFilename() === CONTRATO.baixado, `${r}: baixa com o nome que o servidor deu — ${baixado?.suggestedFilename()}`);
  d = await dialogo(page, g, 'Mudar o combinado', 'Mudar o combinado · Cartão de débito', { pin: true });
  ok((await chega(d, ['Já há um contrato guardado.', 'Já há um combinado salvo para depois', 'Ele continua valendo desse dia em diante.'])).ok, `${r}: e o diálogo avisa dos dois`);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  // iFood e 99 mudam em Taxas e margem
  g = await abrirTaxa(page, 'iFood', 'Loja Centro');
  ok((await elo(g, 'Abrir a Gestão do catálogo').getAttribute('href')) === '/catalogo' && (await botao(g, 'Informar o combinado').count()) === 0, `${r}: o do iFood muda em Taxas e margem`);
  await page.keyboard.press('Escape');

  // a forma que ainda não vendeu
  r = '1280px informar o combinado';
  d = await dialogo(page, main, 'Informar um combinado', 'Informar o combinado', { pin: true });
  await d.locator('#combinado-forma').selectOption('va');
  await d.locator('#combinado-loja').selectOption(NORTE);
  ok(await ate(async () => (await d.locator('#combinado-quem').inputValue()) === ''), `${r}: "Quem cobra" começa vazio`);
  await d.locator('#combinado-quem').fill('Operadora de vale B');
  await d.locator('#combinado-taxa').fill('3.6%');
  await d.locator('#combinado-dias').fill('15');
  await d.locator('#combinado-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  const doVa = R.taxas.formas.find((f) => f.forma === 'va').porLoja.find((l) => l.unidadeId === NORTE);
  ok(
    await levou(S, POST, { unidadeId: NORTE, forma: 'va', quemCobra: 'Operadora de vale B', taxaCentesimos: '360', prazoDias: '15', valeDesde: '2026-12-01', versao: doVa.versao, pin: PIN }),
    `${r}: a forma e a loja escolhidas, e a taxa com ponto — ${texto(ultimo(S, POST))}`,
  );
  await some(d);

  await page.locator('#taxas-mes').selectOption(NOVEMBRO);
  ok(await ate(() => dasTaxas(S).at(-1) === `GET /conciliacao/taxas?mes=${NOVEMBRO}`), `${r}: o mês vai ao servidor — ${dasTaxas(S).at(-1)}`);
  ok((await chega(page.locator('#taxas-lista'), ['Taxas de novembro'])).ok, `${r}: e a lista passa a ser a dele`);
  const movem = (await rotulos(page, 'main')).filter((x) => QUE_MOVEM.test(x));
  ok(!movem.length, `${r}: nenhum botão paga, transfere ou antecipa — ${movem.join('|')}`);
  ok(!S.desconhecidos.length && !erros.length, `1280px taxas: sem erro na página nem pedido fora do servidor — ${[...S.desconhecidos, ...erros].map((x) => umaLinha(x)).join(' | ')}`);
  await ctx.close();

  // "Ver a taxa", na conciliação, abre a forma do recebível; fechar limpa o endereço
  const e = await abrir(1280, { caminho: `${FORMAS}?${new URLSearchParams({ aba: 'taxas', mes: DEZEMBRO, recebivel: CHAVE('prazo') })}`, espera: '#taxas-lista' });
  ok(await aparece(painel(e.page, 'Vale refeição · Loja Centro').locator('[data-taxa="prazo"]')), '1280px endereço da taxa: abre a forma do recebível');
  await e.page.keyboard.press('Escape');
  await some(e.page.locator(PAINEIS));
  ok(await ate(() => e.page.url().endsWith(TAXAS)), `1280px endereço da taxa: fechar tira o recebível — ${e.page.url()}`);
  await e.ctx.close();

  // nenhuma combinada, e o mês fechado
  const n = await abrir(1280, { S: servidor({ taxas: { [DEZEMBRO]: 'taxas · nenhuma' } }), caminho: TAXAS, espera: 'main' });
  ok((await chega(n.page.locator('main'), ['Nenhuma taxa combinada ainda', 'Informe a taxa e o prazo que o contrato de cada forma diz.', 'Extrato: nenhum importado'])).ok, '1280px sem combinado: por onde começar');
  await dialogo(n.page, n.page.locator('main'), 'Informar o primeiro combinado', 'Informar o combinado', { pin: true });
  await n.ctx.close();
  const f = await abrir(1280, { S: servidor({ naTaxa: (x) => (x.situacao = 'fechado') }), caminho: TAXAS, espera: '#taxas-lista' });
  g = await abrirTaxa(f.page, 'Cartão de crédito', 'Loja Centro');
  ok((await chega(g, ['O mês de dezembro está fechado: esta taxa é a que foi guardada. Para mudar o combinado, abra um mês em aberto.'])).ok && (await botao(g, 'Mudar o combinado').count()) === 0, '1280px taxas do mês fechado: só se lê');
  await f.ctx.close();
}

// ── o combinado na janela da forma, e o e-mail da contabilidade ──────────────────────────────────────────────────────
const daForma = (page, nome) => page.locator('main :is(tr, li)').filter({ hasText: nome }).getByRole('button', { name: /editar/i }).first();
async function asOutrasTelas({ abrir, ok }) {
  let r = '1280px janela da forma';
  const { ctx, page, S, erros } = await abrir(1280, { caminho: FORMAS, espera: 'main table' });
  const partes = grupo(page, 'Partes de Formas de pagamento');
  ok((await aparece(partes)) && (await botao(partes, 'Formas').getAttribute('aria-pressed')) === 'true', `${r}: a tela de sempre é a primeira parte`);
  ok(!dasTaxas(S).length, `${r}: sem ler as taxas antes de a pessoa pedir`);
  await daForma(page, 'Cartão de crédito').click();
  let d = painel(page, 'Editar forma');
  ok((await chega(d.getByRole('group', { name: 'O combinado' }), ['Loja Centro', '2,49%, em 30 dias, com Maquininha A', 'Para ver o cobrado ou mudar, abra a aba "Taxas do mês".'])).ok, `${r}: o combinado do contrato, só para ler`);
  await page.keyboard.press('Escape');
  await some(d);
  await daForma(page, 'Dinheiro').click();
  d = painel(page, 'Editar forma');
  await aparece(d);
  ok((await d.getByRole('group', { name: 'O combinado' }).count()) === 0, `${r}: o dinheiro não tem contrato`);
  await page.keyboard.press('Escape');
  await botao(partes, 'Taxas do mês').click();
  ok((await aparece(page.locator('#taxas-lista'))) && (await ate(() => page.url().endsWith(TAXAS))), `${r}: a outra parte tem endereço — ${page.url()}`);
  await botao(partes, 'Formas').click();
  ok((await aparece(page.locator('main table').first())) && (await ate(() => page.url().endsWith(FORMAS))), `${r}: e a volta é a tela de sempre — ${page.url()}`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();

  r = '1280px e-mail da contabilidade';
  const c = await abrir(1280, { caminho: '/pessoas', espera: 'main' });
  const main = c.page.locator('main');
  await main.getByRole('button', { name: /Desligamento de colaborador/ }).click();
  await botao(main, 'Pôr o e-mail de Escritório Modelo').click();
  const campo = main.getByRole('textbox', { name: 'E-mail de Escritório Modelo' });
  await campo.fill('sem arroba');
  await campo.press('Enter');
  ok((await aviso(c.page, 'Confira o e-mail: ele é como nome@escritorio.com.br.')) && !envios(c.S, 'PUT /contadores').length, `${r}: o que não é e-mail não vai`);
  await campo.fill('contato@escritorio-modelo.example');
  await campo.press('Enter');
  ok(await aviso(c.page, 'E-mail salvo.'), `${r}: salva`);
  const { id, nome, whatsapp } = c.S.contadores[0];
  ok(await levou(c.S, 'PUT /contadores', { id, nome, whatsapp, email: 'contato@escritorio-modelo.example' }), `${r}: sem mexer no nome nem no WhatsApp — ${texto(ultimo(c.S, 'PUT /contadores'))}`);
  ok((await chega(main, ['contato@escritorio-modelo.example', 'O e-mail recebe o resumo do mês fechado da conciliação'])).ok && (await botao(main, 'Mudar o e-mail de Escritório Modelo').count()) === 1, `${r}: e diz para que serve`);
  ok(!c.erros.length, `${r}: sem erro na página${c.erros.length ? ` — ${umaLinha(c.erros[0])}` : ''}`);
  await c.ctx.close();
}

// ── a porta: quem vê, desligada, e o que falha ───────────────────────────────────────────────────────────────────────
async function aPorta({ abrir, ok }) {
  // a tela de sempre, para comparar com a parte "Extrato"
  const daTela = async (page) => limpo(await page.locator('main').innerText());
  /** O texto da tela quando ela para de mudar: cada quadro chega numa resposta. */
  const daTelaParada = async (page) => {
    let agora = await daTela(page);
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(400);
      const antes = agora;
      agora = await daTela(page);
      if (agora === antes) break;
    }
    return agora;
  };
  const nadaMais = (S) => S.pedidos.filter((p) => /conciliacao/.test(p) && p !== 'GET /conciliacao/disponivel');
  const doExtrato = ['Entrou no banco', 'Saiu do banco', 'TED RECEBIDA 99 TECNOLOGIA', 'Importar extrato'];
  let deSempre = '';
  for (const [caso, novo] of [
    ['desligada', () => servidor({ ligada: false })],
    ['rota que não existe', () => servidor({ falhas: [{ rota: 'GET /conciliacao/disponivel', status: 404, sempre: true, corpo: { statusCode: 404, message: 'Cannot GET /api/v1/conciliacao/disponivel' } }] })],
    ['rota fora do ar', () => servidor({ falhas: [{ rota: 'GET /conciliacao/disponivel', status: 500, sempre: true }] })],
  ]) {
    const r = `1280px ${caso}`;
    const b = await abrir(1280, { S: novo(), espera: 'main' });
    const t = await chega(b.page.locator('main'), doExtrato);
    ok(t.ok, `${r}: Banco e repasses é a tela de sempre — faltou ${t.faltam.join(' | ')}`);
    ok((await grupo(b.page, 'Partes de Banco e repasses').count()) === 0 && !nadaMais(b.S).length, `${r}: sem as partes, e sem pedir mais nada — ${nadaMais(b.S).join(' | ')}`);
    if (!deSempre) deSempre = await daTelaParada(b.page);
    ok(!b.erros.length, `${r}: sem erro na página`);
    await b.ctx.close();
    const f = await abrir(1280, { S: novo(), caminho: TAXAS, espera: 'main table' });
    ok((await aparece(f.page.locator('main table').first())) && (await grupo(f.page, 'Partes de Formas de pagamento').count()) === 0, `${r}: Formas de pagamento, também, mesmo pelo endereço das taxas`);
    await daForma(f.page, 'Cartão de crédito').click();
    await aparece(painel(f.page, 'Editar forma'));
    ok((await painel(f.page, 'Editar forma').getByRole('group', { name: 'O combinado' }).count()) === 0 && !nadaMais(f.S).length, `${r}: e a janela da forma é a de antes — ${nadaMais(f.S).join(' | ')}`);
    await f.ctx.close();
  }
  const c = await abrir(1280, { S: servidor({ ligada: false }), caminho: '/pessoas', espera: 'main' });
  await c.page.locator('main').getByRole('button', { name: /Desligamento de colaborador/ }).click();
  await chega(c.page.locator('main'), ['Escritório Modelo']);
  ok(
    (await c.page.locator('main').getByRole('button', { name: /o e-mail de/ }).count()) === 0 && (await c.page.getByPlaceholder('E-mail (opcional)').count()) === 0 && !nadaMais(c.S).length,
    `1280px desligada: o cadastro da contabilidade continua sem o e-mail — ${nadaMais(c.S).join(' | ')}`,
  );
  await c.ctx.close();

  // ligada: a parte "Extrato" é a mesma tela, letra por letra
  const x = await abrir(1280, { caminho: `${BANCO}?aba=extrato`, espera: 'main' });
  await chega(x.page.locator('main'), doExtrato);
  let partes = '';
  let agora = '';
  const igual = await ate(async () => {
    partes = limpo(await grupo(x.page, 'Partes de Banco e repasses').innerText());
    agora = limpo((await daTela(x.page)).replace(partes, ''));
    return partes === 'Conciliação Extrato Ajustes' && agora === deSempre;
  });
  ok(igual, `1280px extrato: é a tela de sempre, sem mudar nada — ${partes} · ${umaLinha(agora, 120)} × ${umaLinha(deSempre, 120)}`);
  ok(!nadaMais(x.S).length, `1280px extrato: sem ler a conciliação por trás — ${nadaMais(x.S).join(' | ')}`);
  await botao(grupo(x.page, 'Partes de Banco e repasses'), 'Conciliação').click();
  ok((await aparece(x.page.locator(LISTA))) && (await ate(() => x.page.url().endsWith(BANCO))), `1280px extrato: a volta à conciliação — ${x.page.url()}`);
  await x.ctx.close();

  // o gerente: o banco é do presidente, e as taxas da loja dele estão em Formas de pagamento
  const r = '1280px gerente';
  const g = await abrir(1280, { S: doGerente(), token: GERENTE, espera: 'main' });
  ok((await chega(g.page.locator('main'), ['Banco e repasses fica com o presidente', 'As taxas do mês da sua loja ficam em Financeiro › Formas de pagamento › Taxas do mês.'])).ok, `${r}: o banco fica com o presidente, e ele sabe onde estão as taxas`);
  await elo(g.page.locator('main'), 'Ver as taxas do mês').click();
  await g.page.waitForSelector('#taxas-lista');
  ok((await chega(g.page.locator('main'), ['7 formas', 'Loja Centro', 'R$ 9,00 a mais', 'Você vê a Loja Centro. Mudar o combinado é do presidente.'])).ok, `${r}: vê as taxas da loja dele, com os valores`);
  ok((await g.page.locator('#taxas-loja').count()) === 0 && (await botao(g.page.locator('main'), 'Informar um combinado').count()) === 0, `${r}: sem escolher a loja nem mudar o combinado`);
  ok(g.S.comLoja.includes('GET /conciliacao/taxas'), `${r}: o pedido leva a loja dele`);
  let gaveta = await abrirTaxa(g.page, 'Cartão de crédito', 'Loja Centro');
  ok((await doPe(gaveta)).join('|') === 'Fechar' && (await elo(gaveta, 'Ver o recebível').count()) === 0, `${r}: na gaveta, só lê — ${(await doPe(gaveta)).join('|')}`);
  ok(!nadaMais(g.S).some((p) => !p.startsWith('GET /conciliacao/taxas')), `${r}: nada da conciliação além das taxas — ${nadaMais(g.S).join(' | ')}`);
  await g.ctx.close();
  // sem "Ver valores em R$": nenhuma taxa e nenhum real
  const s = await abrir(1280, { S: doGerente({ veValores: false }), token: GERENTE_SEM_VALORES, caminho: TAXAS, espera: '#taxas-lista' });
  gaveta = await abrirTaxa(s.page, 'Cartão de crédito', 'Loja Centro');
  ok((await chega(gaveta, ['Quem cuida', 'O presidente cuida do combinado.'])).ok, `${r} sem valores: a gaveta diz quem cuida`);
  await s.page.keyboard.press('Escape');
  const tudo = limpo(await s.page.locator('body').innerText());
  ok(!/R\$\s?\d|\d%/.test(tudo) && tudo.includes('só a forma, quem cobra e a situação'), `${r} sem valores: nenhum real e nenhuma taxa — ${(tudo.match(/.{20}(R\$\s?\d|\d%).{10}/) ?? [''])[0]}`);
  await s.ctx.close();
  for (const [quem, token, S] of [['gerente sem Formas de pagamento', GERENTE_SEM_FORMAS, doGerente()], ['supervisão', SUPERVISAO, doGerente({ nivel: 'supervisao' })]]) {
    const y = await abrir(1280, { S, token, espera: 'main' });
    ok((await chega(y.page.locator('main'), ['Só o presidente vê o banco e os repasses.'])).ok && !S.pedidos.some((p) => /conciliacao/.test(p)), `1280px ${quem}: a frase de sempre, sem perguntar da conciliação`);
    await y.ctx.close();
  }
}

async function osErros({ abrir, ok }) {
  const r = '1280px erro';
  const e500 = (rota, mais = {}) => ({ rota, status: 500, ...mais });
  // a primeira leitura que falha, e a que falha depois
  const a = await abrir(1280, { S: servidor({ falhas: [e500('GET /conciliacao/')] }), espera: 'main' });
  const main = a.page.locator('main');
  const alerta = main.locator('[role="alert"]').filter({ hasText: 'Não consegui abrir a conciliação agora. O extrato importado continua guardado, e os avisos do Mister continuam saindo.' });
  ok(await aparece(alerta), `${r}: a leitura que falha diz que não abriu`);
  await botao(alerta, 'Tentar de novo').click();
  ok(await aparece(a.page.locator(LISTA)), `${r}: "Tentar de novo" abre`);
  a.S.falhas.push(e500('GET /conciliacao/'), e500('GET /conciliacao/meses'));
  const g = await abrirRecebivel(a.page, 'prazo');
  await botao(g, 'Ciente do prazo').click();
  await aviso(a.page, 'Anotado.');
  await a.page.keyboard.press('Escape');
  ok((await chega(main, ['A tela é a da leitura de antes.', 'O quadro é o da leitura de antes.'])).ok && (await a.page.locator(LISTA).isVisible()), `${r}: a releitura que falha avisa e deixa a tela de antes`);
  // com outro filtro, a de antes não é mais a resposta
  a.S.falhas.push(e500('GET /conciliacao/'));
  await a.page.locator('#conciliacao-loja').selectOption(NORTE);
  ok((await aparece(alerta)) && (await some(a.page.locator(LISTA))) && (await a.page.locator('#conciliacao-loja').inputValue()) === NORTE, `${r}: com outro filtro, o erro fica no lugar da lista, e os seletores continuam`);
  await a.ctx.close();

  // cada quadro falha por si
  const m = await abrir(1280, { S: servidor({ falhas: [e500('GET /conciliacao/meses'), e500('GET /conciliacao/recebivel')] }) });
  const meses = quadro(m.page, 'Os meses');
  ok((await chega(meses, ['Não consegui ler os meses agora.'])).ok && (await m.page.locator(LISTA).isVisible()), `${r}: os meses falham, e o resto da tela continua`);
  await botao(meses, 'Tentar de novo').click();
  ok((await chega(meses, ['Outubro'])).ok, `${r}: e voltam`);
  const l = oDe('golpe');
  await botao(m.page.locator('main'), `Abrir: ${[l.nome, l.loja, l.detalhe].join(', ')}`).click();
  const vazia = painel(m.page, 'Recebível');
  ok((await chega(vazia, ['Não consegui abrir este recebível agora.'])).ok, `${r}: a gaveta que não abriu diz`);
  await botao(vazia, 'Tentar de novo').click();
  ok(await aparece(painel(m.page, tituloDe(l)).locator('[data-recebivel]')), `${r}: e abre na segunda`);
  await m.ctx.close();

  // os ajustes, e de onde vem cada lado
  const j = await abrir(1280, { S: servidor({ falhas: [e500('GET /conciliacao/ajustes'), e500('GET /conciliacao/')] }), caminho: `${BANCO}?aba=ajustes`, espera: 'main' });
  const doJ = j.page.locator('main');
  await aparece(doJ.locator('[role="alert"]').filter({ hasText: 'ajustes da conciliação' }));
  await botao(doJ, 'Tentar de novo').first().click();
  ok((await chega(doJ, ['Não consegui ler de onde veio cada lado agora.', 'O que conta como bateu'])).ok, `${r}: os ajustes voltam, e a parte que não leu diz`);
  await botao(doJ, 'Tentar de novo').click();
  ok((await chega(doJ, ['Lendo · hoje, 06:00'])).ok, `${r}: e também volta`);
  await j.ctx.close();

  // as taxas, e o mês de antes na gaveta
  const t = await abrir(1280, { S: servidor({ falhas: [e500('GET /conciliacao/taxas')] }), caminho: TAXAS, espera: 'main' });
  const doT = t.page.locator('main');
  const semTaxas = doT.locator('[role="alert"]').filter({ hasText: 'Não consegui abrir as taxas do mês agora. O combinado de cada forma continua guardado.' });
  ok(await aparece(semTaxas), `${r}: as taxas que não abriram dizem`);
  await botao(semTaxas, 'Tentar de novo').click();
  await aparece(t.page.locator('#taxas-lista'));
  t.S.falhas.push(e500('GET /conciliacao/taxas'));
  const gt = await abrirTaxa(t.page, 'Cartão de crédito', 'Loja Centro');
  ok((await chega(gt, ['Não consegui ler o mês de antes agora.', '2,79%'])).ok, `${r}: o mês de antes falha sem derrubar a gaveta`);
  await botao(gt, 'Tentar de novo').click();
  ok((await chega(gt, ['Nenhuma venda nesta forma'])).ok || (await chega(gt, ['Novembro'])).ok, `${r}: e volta`);
  await t.ctx.close();

  // carregando, a primeira vez e sem o extrato do mês
  const c = await abrir(1280, { S: servidor({ atrasos: { 'GET /conciliacao/': 4000 } }), espera: 'main' });
  ok((await chega(c.page.locator('main'), ['Carregando a conciliação…'], 3500)).ok, `${r}: enquanto lê, diz que está carregando`);
  ok(await aparece(c.page.locator(LISTA)), `${r}: e depois mostra`);
  await c.ctx.close();
  const p = await abrir(1280, { S: servidor({ meses: { [DEZEMBRO]: 'mês · primeira vez' }, osMeses: 'meses · primeira vez' }), espera: 'main' });
  const passos = await chega(p.page.locator('main'), ['Comece pelos três lados', 'A venda o Regem já tem. Faltam o banco e o combinado.', 'Importe o extrato em OFX', 'O Regem ainda não lê o arquivo dela.']);
  ok(passos.ok && (await elo(p.page.locator('main'), 'Informar as taxas').getAttribute('href')) === TAXAS, `1280px primeira vez: por onde começar — faltou ${passos.faltam.join(' | ')}`);
  await botao(p.page.locator('main'), 'Importar o extrato').click();
  ok(await aparece(p.page.locator(PAINEIS)), '1280px primeira vez: importar abre a mesma gaveta de Banco e repasses');
  await p.ctx.close();
  const s = await abrir(1280, { S: servidor({ meses: { [DEZEMBRO]: 'mês · sem extrato' }, osMeses: 'meses · sem extrato' }), espera: 'main' });
  const sem = await chega(s.page.locator('main'), ['Sem o extrato, falta um dos três lados', 'Nada vira "Não caiu" sem o extrato.', 'Importe o extrato de dezembro', 'O Regem não entra no banco com a sua senha.', 'Como baixar o OFX']);
  ok(sem.ok, `1280px sem o extrato do mês: diz o que falta e como baixar — faltou ${sem.faltam.join(' | ')}`);
  await s.ctx.close();
}

// ── o layout nas 16 larguras ─────────────────────────────────────────────────────────────────────────────────────────
const NAS_QUATRO = [320, 375, 768, 1280];
/** As gavetas mais cheias, em toda largura, com cada diálogo delas: o botão, o título, se pede o PIN e o nome da foto. */
const PECAS = [
  { de: 'golpe', foto: 'golpe', dialogos: [['Aceitar a perda', 'Aceitar a perda de R$ 86,50?', true, 'aceitar-golpe'], ['Contestar a devolução', 'Contestar a devolução', false, 'contestar'], ['Desmarcar: A marca de Pix devolvido por golpe', 'Desmarcar o Pix devolvido?', false]] },
  { de: 'diferença', foto: 'diferenca', dialogos: [['Aceitar R$ 15,00', 'Aceitar R$ 15,00?', true, 'aceitar'], ['Perguntar à 99', 'Perguntar à 99', false]] },
  { de: 'não caiu', foto: 'nao-caiu', dialogos: [['Aceitar que não vem', 'Aceitar que R$ 1.206,89 não vem?', true], ['Casar com este: R$ 775,00 de 10/12', 'Casar com este crédito?', true, 'casar']] },
  { de: 'acima', foto: 'acima', dialogos: [['Texto para a maquininha', 'Texto para a maquininha', false]] },
  { de: 'retido', foto: 'retido', dialogos: [['Reconheço', 'Reconhecer o contrato?', true], ['Não reconheço', 'Não reconheço o contrato', false, 'nao-reconheco']] },
  { de: 'sem venda', dialogos: [['Isso é o quê?', 'Isso é o quê?', false, 'isso-e-o-que']] },
  { de: 'aceito', dialogos: [[`Desfazer: ${limpo(R['recebível · aceito'].desfazer[0].texto)}`, 'Desfazer o ajuste de R$ 62,00?', true, 'desfazer']] },
];

async function oLayout({ abrir, ok, foto, larguras }) {
  /**
   * Nada rola para o lado, nada vaza, nada esmagado e a data cabe, com a peça de verdade na tela (ERR-347). A tela se arruma um instante
   * depois de abrir ou de mudar de tamanho: reprova o que CONTINUA errado, não o que estava a caminho.
   */
  const conferir = async (page, rotulo, sel, peca, campos = sel) => {
    if (peca) ok(await ate(() => peca.isVisible(), 3000), `${rotulo}: aberta`);
    let achados = [];
    await ate(async () => {
      achados = [...(await medir(page)), ...(await esmagados(page, sel)), ...(await camposCortados(page, campos))];
      return !achados.length;
    }, 3000);
    ok(!achados.length, `${rotulo}: nada rola para o lado, vaza, esmaga ou corta${achados.length ? ` — ${achados.slice(0, 5).join('; ')}` : ''}`);
  };
  const inteira = async (page, w, nome) => FOTOS.includes(w) && page.screenshot({ path: foto(`${nome}-${w}.png`), fullPage: true }).catch(() => {});
  const guardar = async (page, w, nome) => nome && FOTOS.includes(w) && page.screenshot({ path: foto(`${nome}-${w}.png`) }).catch(() => {});
  /** Abre o diálogo, mede e fecha com Esc: a gaveta de baixo continua. */
  const medirDialogo = async (page, w, g, [toque, titulo, pin, nome]) => {
    const d = await dialogo(page, g, toque, titulo, { pin });
    await conferir(page, `${w}px ${titulo}`, PAINEIS, d);
    await guardar(page, w, nome && `dialogo-${nome}`);
    await page.keyboard.press('Escape');
    ok((await some(d)) && (await g.isVisible()), `${w}px ${titulo}: Esc fecha só o diálogo`);
  };

  const naLargura = async (w) => {
    // a conciliação de dezembro, com cada gaveta e cada diálogo
    const { ctx, page, S, erros } = await abrir(w);
    const main = page.locator('main');
    await chega(resumo(page), ['17 recebíveis']);
    await chega(quadro(page, 'Os meses'), ['Outubro']);
    await inteira(page, w, 'conciliacao');
    for (const s of await main.locator('details > summary').all()) await s.click();
    await conferir(page, `${w}px a conciliação`, 'main');
    // o mês de uma loja grande: os três números do quadro continuam dentro das caixas (os do exemplo passam por pouco)
    const numeros = main.locator('dl dd.font-bold');
    const deAntes = await numeros.evaluateAll((l) => l.map((dd) => dd.textContent));
    ok(deAntes.length === 3, `${w}px o quadro do mês tem os três números — ${texto(deAntes)}`);
    const escrever = (valores) => numeros.evaluateAll((l, v) => l.forEach((dd, i) => (dd.firstChild.nodeValue = v[i])), valores);
    await escrever(['R$ 11.234.567,89', 'R$ 11.234.567,89', '−R$ 1.234.567,89']);
    await conferir(page, `${w}px o mês de uma loja grande`, 'main');
    await escrever(deAntes);
    for (const x of PECAS) {
      const g = await abrirRecebivel(page, x.de);
      for (const ver of await g.getByRole('button', { name: /^Ver (o pedido|os \d+ pedidos|dia por dia)$/ }).all()) await ver.click();
      await conferir(page, `${w}px gaveta "${x.de}"`, PAINEIS, g);
      await guardar(page, w, x.foto && `gaveta-${x.foto}`);
      for (const d of x.dialogos) await medirDialogo(page, w, g, d);
      await page.keyboard.press('Escape');
      await some(g);
    }
    if (NAS_QUATRO.includes(w))
      for (const { nome } of OS_DE_DEZEMBRO.filter((o) => !PECAS.some((x) => x.de === o.nome))) {
        const g = await abrirRecebivel(page, nome);
        for (const ver of await g.getByRole('button', { name: /^Ver (o pedido|os \d+ pedidos|dia por dia)$/ }).all()) await ver.click();
        await conferir(page, `${w}px gaveta "${nome}"`, PAINEIS, g);
        await page.keyboard.press('Escape');
        await some(g);
      }
    // marcar um Pix devolvido, com a saída do extrato e com o dia
    const pix = await dialogo(page, main, 'Marcar um Pix devolvido', 'Marcar um Pix devolvido');
    for (const [busca, caso] of [['1187', 'já marcado'], ['1190', 'com a saída'], ['40,00', 'com o dia']]) {
      await pix.locator('#pix-busca').fill(busca);
      await botao(pix, 'Procurar').click();
      const opcao = pix.locator('input[name="pix-pedido"]');
      await opcao.waitFor();
      if (await opcao.isEnabled()) await opcao.check();
      if (busca === '40,00') await pix.locator('#pix-dia').fill('2026-12-18');
      await conferir(page, `${w}px Pix devolvido, ${caso}`, PAINEIS, pix);
    }
    await guardar(page, w, 'dialogo-pix-devolvido');
    await page.keyboard.press('Escape');
    await some(pix);

    // o mês que fecha, fechado e aberto de novo
    const meses = quadro(page, 'Os meses');
    await botao(meses, 'Ver novembro').click();
    await aparece(botao(meses, 'Fechar novembro'));
    S.meses[NOVEMBRO] = COM_RESUMO;
    let d = await dialogo(page, meses, 'Fechar novembro', 'Fechar novembro?', { pin: true });
    await conferir(page, `${w}px Fechar novembro?`, PAINEIS, d);
    await guardar(page, w, 'dialogo-fechar');
    await d.locator('#fechar-pin').fill(PIN);
    await botao(d, 'Fechar com o PIN').click();
    await chega(main, ['Novembro está fechado']);
    await some(d);
    await conferir(page, `${w}px o mês fechado`, 'main');
    await inteira(page, w, 'mes-fechado');
    d = await dialogo(page, meses, 'Reabrir novembro', 'Reabrir novembro?', { pin: true });
    await conferir(page, `${w}px Reabrir novembro?`, PAINEIS, d);
    await page.keyboard.press('Escape');
    await some(d);
    ok(S.envios.length === 1, `${w}px: abrir e fechar as peças não grava nada — ${S.envios.map((e) => e.rota).join(' | ')}`);

    // os ajustes, com a barra e os diálogos
    await botao(grupo(page, 'Partes de Banco e repasses'), 'Ajustes').click();
    await chega(main, ['Lendo · hoje, 06:00']);
    await page.locator(AJUSTE('diasDeEspera')).selectOption('7');
    await doResumo(main).click();
    await chega(main, ['2 alterações ainda não salvas']);
    await conferir(page, `${w}px ajustes`, 'main');
    await inteira(page, w, 'ajustes');
    d = await dialogo(page, main, 'Salvar alterações', 'Salvar 2 alterações?', { pin: true });
    await conferir(page, `${w}px Salvar 2 alterações?`, PAINEIS, d);
    await guardar(page, w, 'dialogo-ajustes');
    ok(!erros.length, `${w}px: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    await ctx.close();

    // o endereço da contabilidade que mudou, e quem ainda não criou o PIN
    const m = await abrir(w, { S: servidor({ pin: 'criar', ajustes: structuredClone(R['ajustes · o endereço mudou']) }), caminho: `${BANCO}?aba=ajustes`, espera: '#conciliacao-ajustes-titulo' });
    await chega(m.page.locator('main'), ['O e-mail da contabilidade mudou no cadastro', 'Lendo · hoje, 06:00']);
    await conferir(m.page, `${w}px ajustes, o endereço mudou`, 'main');
    d = await dialogo(m.page, m.page.locator('main'), 'Confirmar o endereço novo', 'Mandar o resumo para o endereço novo?');
    await aparece(d.locator('[data-crie-o-pin]'));
    await conferir(m.page, `${w}px o endereço novo, sem PIN`, PAINEIS, d);
    await botao(d, 'Criar o PIN de aprovação').click();
    await aparece(painel(m.page, 'Criar o PIN de aprovação'));
    await conferir(m.page, `${w}px criar o PIN`, PAINEIS, painel(m.page, 'Criar o PIN de aprovação'));
    await m.ctx.close();

    // as taxas, a gaveta e o combinado
    const t = await abrir(w, { caminho: TAXAS, espera: '#taxas-lista' });
    const doT = t.page.locator('main');
    await inteira(t.page, w, 'taxas');
    await doT.locator('details > summary').last().click();
    await conferir(t.page, `${w}px taxas`, 'main');
    const gt = await abrirTaxa(t.page, 'Cartão de crédito', 'Loja Centro');
    await chega(gt, ['Novembro']);
    await conferir(t.page, `${w}px gaveta da taxa`, PAINEIS, gt);
    await guardar(t.page, w, 'gaveta-taxa');
    await medirDialogo(t.page, w, gt, ['Mudar o combinado', 'Mudar o combinado · Cartão de crédito', true, 'combinado']);
    await t.page.keyboard.press('Escape');
    await some(gt);
    d = await dialogo(t.page, doT, 'Informar um combinado', 'Informar o combinado', { pin: true });
    await conferir(t.page, `${w}px Informar o combinado`, PAINEIS, d);
    await t.page.keyboard.press('Escape');
    await some(d);
    // "O combinado" na janela da forma
    await botao(grupo(t.page, 'Partes de Formas de pagamento'), 'Formas').click();
    await daForma(t.page, 'Vale refeição').click();
    d = painel(t.page, 'Editar forma');
    await chega(d.getByRole('group', { name: 'O combinado' }), ['3,6%, em 15 dias, com Operadora de vale A']);
    await conferir(t.page, `${w}px a janela da forma`, PAINEIS, d);
    ok(!t.erros.length, `${w}px taxas: sem erro na página${t.erros.length ? ` — ${umaLinha(t.erros[0])}` : ''}`);
    await t.ctx.close();

    // o gerente sem valores, e onde o banco manda ele
    const g = await abrir(w, { S: doGerente({ veValores: false }), token: GERENTE_SEM_VALORES, espera: 'main' });
    await chega(g.page.locator('main'), ['Banco e repasses fica com o presidente']);
    await conferir(g.page, `${w}px gerente no banco`, 'main');
    await elo(g.page.locator('main'), 'Ver as taxas do mês').click();
    await g.page.waitForSelector('#taxas-lista');
    await conferir(g.page, `${w}px taxas do gerente sem valores`, 'main');
    await inteira(g.page, w, 'taxas-gerente');
    await g.ctx.close();

    // nenhuma taxa, a primeira vez, sem o extrato, com erro, e o e-mail da contabilidade
    for (const [caso, campos, caminho, trecho] of [
      ['nenhuma taxa', { taxas: { [DEZEMBRO]: 'taxas · nenhuma' } }, TAXAS, 'Nenhuma taxa combinada ainda'],
      ['primeira vez', { meses: { [DEZEMBRO]: 'mês · primeira vez' }, osMeses: 'meses · primeira vez' }, BANCO, 'Comece pelos três lados'],
      ['sem o extrato', { meses: { [DEZEMBRO]: 'mês · sem extrato' }, osMeses: 'meses · sem extrato' }, BANCO, 'Importe o extrato de dezembro'],
      ['com erro', { falhas: [{ rota: 'GET /conciliacao/', status: 500, sempre: true }] }, BANCO, 'Não consegui abrir a conciliação agora.'],
      ['resumo do mês fechado', { meses: { [DEZEMBRO]: 'mês', [NOVEMBRO]: 'mês · fechado com o resumo' }, osMeses: 'meses · fechado' }, `${BANCO}?mes=${NOVEMBRO}`, 'O resumo foi para contato@escritorio.example'],
    ]) {
      const v = await abrir(w, { S: servidor(campos), caminho, espera: 'main' });
      ok((await chega(v.page.locator('main'), [trecho])).ok, `${w}px ${caso}: aberta`);
      await conferir(v.page, `${w}px ${caso}`, 'main');
      await inteira(v.page, w, caso.replace(/ /g, '-'));
      await v.ctx.close();
    }
    const c = await abrir(w, { caminho: '/pessoas', espera: 'main' });
    await c.page.locator('main').getByRole('button', { name: /Desligamento de colaborador/ }).click();
    const por = botao(c.page.locator('main'), 'Pôr o e-mail de Escritório Modelo');
    await por.click();
    const cartao = c.page.locator('main form').filter({ has: c.page.getByRole('textbox', { name: 'E-mail de Escritório Modelo' }) });
    ok(await aparece(cartao), `${w}px e-mail da contabilidade: aberto`);
    // as datas do Espelho de ponto são de outro cartão: aqui, só os campos do cartão do desligamento
    await conferir(c.page, `${w}px e-mail da contabilidade`, 'main', null, 'main form');
    await c.ctx.close();
  };
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}px: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const { ctx, page, erros } = await abrir(1440);
  const g = await abrirRecebivel(page, 'diferença');
  const d = await dialogo(page, g, 'Aceitar R$ 15,00', 'Aceitar R$ 15,00?', { pin: true });
  await d.locator('#aceitar-motivo').fill('Conferi no portal da 99');
  for (const w of [375, 1440, 320]) {
    await page.setViewportSize({ width: w, height: 900 });
    await ate(() => page.evaluate((x) => window.innerWidth === x, w));
    await page.waitForTimeout(500);
    ok((await d.isVisible()) && (await d.locator('#aceitar-motivo').inputValue()) === 'Conferi no portal da 99', `de 1440 para ${w}px: o diálogo continua aberto, com o que foi digitado`);
  }
  ok(!erros.length, 'trocar de largura: sem erro na página');
  await ctx.close();
}

export default async function roteiroConciliacao({ nav, base, ok, foto, larguras }) {
  /** Abre a página com a API simulada e o relógio parado no dia do exemplo. `S` guarda o que a tela pediu. */
  async function abrir(w, { S = servidor(), token = PRESIDENTE, caminho = BANCO, espera = LISTA } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, CENTRO);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    await page.clock.setFixedTime(AGORA);
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligarServidor(page, S);
    await page.goto(base + caminho);
    await page.waitForSelector(espera);
    return { ctx, page, S, erros };
  }
  const pecas = { abrir, ok, foto, larguras, base };
  // O bloco que para vira falha dele e não esconde os outros.
  for (const bloco of [aSimulacao, oMes, osRecebiveis, asDecisoes, oPin, noMeio, oPixDevolvido, osMeses, osAjustes, asTaxas, asOutrasTelas, aPorta, osErros, oLayout]) {
    await bloco(pecas).catch((e) => ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}
