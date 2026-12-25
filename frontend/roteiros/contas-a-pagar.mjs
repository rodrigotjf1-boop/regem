// Roteiro das contas a pagar conferidas (mig 613; protótipo `mockups/regem-contas-a-pagar.html`, abas "Contas a pagar",
// "Fornecedor" e "Ajustes"), contra o app buildado, com o servidor simulado de `contas-simuladas.mjs`:
// - Financeiro › Contas a pagar: a 1ª leitura é uma só (a que diz se a conferência está ligada já traz a lista); as situações
//   contadas que filtram, a busca (uma leitura, não uma por letra), a categoria e a loja, tudo no servidor; "O que paga
//   primeiro"; as contas de todo mês que não chegaram; páginas; sem extrato; vazia; erro; releitura que falha;
// - a gaveta da conta: por que segurei, quem recebe lado a lado com o cadastro, o aviso de corte, o pagamento, a foto;
// - cada ação no seu diálogo, com o corpo exato que vai ao servidor: liberar, lançar, cadastrar e lançar, descartar como golpe,
//   "Já paguei", dar baixa pelo extrato e com o PIN, desfazer; o PIN errado, a conta que mudou no meio e a resposta que não
//   chegou; quem não criou o PIN de aprovação;
// - enviar boleto e lançar à mão: a que fica segurada, a que já tinha chegado e o reenvio com a mesma chave;
// - os ajustes; Cadastros › Fornecedores › "Como ele recebe"; o gerente, com e sem "Ver valores em R$", e "Avisar o presidente";
// - desligada (ou no servidor da loja): a tela de sempre, com o "Pagar" dela, sem pedir nada das contas conferidas;
// - o layout nas 16 larguras: nada rola para o lado, nenhum texto vaza nem fica esmagado, com CADA gaveta e CADA diálogo aberto
//   (V45), o campo de data cabe inteiro (ERR-227), Esc fecha só o de cima (ERR-275) e trocar de largura não fecha o diálogo
//   (ERR-347). Nenhum botão da área diz "Pagar".
import { umaLinha } from './comum.mjs';
import {
  AGORA, AVENIDA, CENTRO, CONTA, FORNECEDOR, FRASE, GERENTE, GERENTE_SEM_VALORES, HOJE, LINHA_BOA, LINHA_QUE_JA_CHEGOU, LINHA_SEGURADA, PIN, PRESIDENTE, contasDeExemplo, doGerente, ligarServidor, outraConta, servidor,
} from './contas-simuladas.mjs';
import { png } from './foto-na-conversa.mjs';
import { camposCortados, chega, chegaNoServidor, esmagados, medir } from './vencimentos.mjs';

const FOTOS = [375, 1280];
const PAINEIS = '[role="dialog"], [role="alertdialog"]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const painel = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
const quadro = (page, nome) => page.getByRole('region', { name: nome, exact: true });
const botao = (onde, nome) => onde.getByRole('button', { name: nome, exact: true });
const ficha = (page, nome) => page.locator('main [role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
const resumo = (page) => page.locator('#contas-titulo + p');
const aparece = (loc, prazo = 8000) => loc.first().waitFor({ state: 'visible', timeout: prazo }).then(() => true, () => false);
const some = (loc, prazo = 8000) => loc.first().waitFor({ state: 'detached', timeout: prazo }).then(() => true, () => false);
const aviso = (page, texto) => aparece(page.locator('[role="status"]:visible, [role="alert"]:visible').filter({ hasText: texto }));
/** O mesmo corpo, sem olhar a ordem dos campos. */
const iguais = (a, b) => JSON.stringify(Object.entries(a ?? {}).sort()) === JSON.stringify(Object.entries(b ?? {}).sort());
/** As leituras da LISTA (sem os quadros, a gaveta e os ajustes). */
const leituras = (S) => S.pedidos.filter((p) => /^GET \/contas-a-pagar(\?|$)/.test(p));
const doPost = (S, rota) => S.envios.filter((e) => e.rota === rota);
const ACAO = (n, acao) => `POST /contas-a-pagar/${CONTA(n)}/${acao}`;
const nomesDasLinhas = (page) => page.locator('main').getByRole('button', { name: /^Abrir: / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label').replace('Abrir: ', '').split(',')[0]));

async function abrirConta(page, quem) {
  await page.getByRole('button', { name: new RegExp(`^Abrir: ${quem},`) }).first().click();
  const g = painel(page, quem);
  await g.locator('[data-conta]').waitFor();
  return g;
}
/** Os botões e links que estão na tela agora, dentro de `sel`. */
const rotulos = (page, sel) =>
  page.locator(`:is(${sel}) :is(button, a)`).evaluateAll((els) => els.filter((e) => e.getClientRects().length).map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').replace(/\s+/g, ' ').trim()));

// ── a lista ──────────────────────────────────────────────────────────────────────────────────────────────────────────
async function aLista({ abrir, ok }) {
  for (const w of [1280, 375]) {
    const { ctx, page, S, erros } = await abrir(w);
    const r = `${w}px lista`;
    const main = page.locator('main');
    ok((await chega(resumo(page), ['10 contas'])).ok, `${r}: o título conta as 10 contas`);
    ok(leituras(S).join('|') === 'GET /contas-a-pagar', `${r}: a 1ª leitura é uma só, sem consulta — ${leituras(S).join(' | ')}`);
    const alto = await chega(main, ['As contas chegam pela foto, pelo recebimento e digitadas. O arquivo do banco não está em uso.', 'Extrato em Banco e repasses até 21/12.']);
    ok(alto.ok, `${r}: por onde chegam e até quando vai o extrato — faltou ${alto.faltam.join(' | ')}`);
    const fichas = (await main.locator('[role="group"][aria-label="Situação"] button').allTextContents()).map(limpo);
    ok(
      fichas.join('|') === 'Todas 10|Seguradas por suspeita 2|A conferir 2|Vencidas 1|Vencem logo 1|Lançadas 1|Esperando o comprovante 1|Pagas no mês 2',
      `${r}: as situações contadas, na ordem do protótipo — ${fichas.join('|')}`,
    );
    const ordem = (await nomesDasLinhas(page)).join('|');
    ok(
      ordem === 'Vigilância Sanitária|Distribuidora Exemplo|Ecad|Hortifruti Modelo|Energia Alfa|Internet Beta|Bebidas Modelo|Imobiliária Exemplo|Gráfica Exemplo|Gelo Exemplo',
      `${r}: a segurada primeiro, e a ordem é a do servidor — ${ordem}`,
    );
    const textos = await chega(main, ['Outro CNPJ recebe · Banco nunca usado', 'R$ 3.184,50', '28/12/2026', 'em 6 dias', 'Aviso de corte', 'há 15 dias', 'Corta a loja', 'Fornecedor novo', 'Achado no extrato', 'Sem o comprovante', 'paga em 14/12/2026', 'Mensagem encaminhada', 'Lançada à mão']);
    ok(textos.ok, `${r}: cada conta com a situação, as marcas, o valor, o vencimento e de onde veio — faltou ${textos.faltam.join(' | ')}`);
    ok((await botao(main, 'Ajustes').count()) === 1, `${r}: o presidente vê "Ajustes"`);

    // as situações filtram, no servidor
    await ficha(page, 'Seguradas por suspeita').click();
    ok(await chegaNoServidor(() => leituras(S).at(-1) === 'GET /contas-a-pagar?situacao=segurada'), `${r}: a situação vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), ['2 de 10 contas'])).ok, `${r}: "2 de 10 contas" — ${limpo(await resumo(page).textContent())}`);
    ok((await ficha(page, 'Seguradas por suspeita').getAttribute('aria-pressed')) === 'true', `${r}: a situação escolhida fica marcada`);

    // a busca espera a pessoa parar de digitar
    const antes = leituras(S).length;
    await page.locator('#contas-busca').pressSequentially('energia', { delay: 40 });
    ok(await chegaNoServidor(() => leituras(S).at(-1) === 'GET /contas-a-pagar?situacao=segurada&busca=energia'), `${r}: a busca vai ao servidor — ${leituras(S).at(-1)}`);
    ok(leituras(S).length === antes + 1, `${r}: uma leitura por busca, não uma por letra — ${leituras(S).length - antes}`);
    ok((await chega(main, ['Nenhuma conta nesta situação', 'Mude a situação, a busca ou a categoria.'])).ok, `${r}: sem resultado, diz o que mudar`);
    await botao(main, 'Limpar os filtros').click();
    ok(await chegaNoServidor(() => leituras(S).at(-1) === 'GET /contas-a-pagar'), `${r}: "Limpar os filtros" lê tudo de novo — ${leituras(S).at(-1)}`);
    ok((await page.locator('#contas-busca').inputValue()) === '', `${r}: e a busca fica vazia`);
    ok((await chega(resumo(page), ['10 contas'])).ok, `${r}: as 10 voltam`);

    await page.locator('#contas-categoria').selectOption('consumo');
    ok(await chegaNoServidor(() => leituras(S).at(-1) === 'GET /contas-a-pagar?categoria=consumo'), `${r}: a categoria vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), ['2 contas'])).ok, `${r}: luz e internet`);
    await page.locator('#contas-loja').selectOption(AVENIDA);
    ok(await chegaNoServidor(() => leituras(S).at(-1) === `GET /contas-a-pagar?categoria=consumo&unidadeId=${AVENIDA}`), `${r}: a loja vai ao servidor — ${leituras(S).at(-1)}`);
    ok((await chega(resumo(page), ['1 conta'])).ok, `${r}: só a luz da Avenida`);

    // o que paga primeiro
    const primeiro = quadro(page, 'O que paga primeiro');
    const p = await chega(primeiro, [
      'Até 29/12/2026, 3 contas somam R$ 1.635,38. Se não der para todas, primeiro o que corta a loja.', 'Luz · Energia Alfa · R$ 1.184,37', 'Aviso de corte: corte possível a partir de 04/01/2027', 'Internet · Internet Beta',
      'Corta a loja · vence em 2 dias', 'A conferir · vence em 6 dias',
    ]);
    ok(p.ok, `${r}: "O que paga primeiro" com a soma e o porquê de cada uma — faltou ${p.faltam.join(' | ')}`);
    const fila = (await primeiro.locator('ol > li').allTextContents()).map((t) => limpo(t).split(' · R$')[0]);
    ok(fila.join('|') === 'Luz · Energia Alfa|Internet · Internet Beta|Ecad', `${r}: o aviso de corte antes de tudo — ${fila.join('|')}`);
    ok((await primeiro.getByRole('button', { name: /^Mostrar/ }).count()) === 0, `${r}: com 3 contas não há "Mostrar"`);
    await primeiro.locator('ol > li button').first().click();
    ok(await aparece(painel(page, 'Energia Alfa').locator('[data-conta="vencida"]')), `${r}: tocar nela abre a gaveta da conta`);
    await page.keyboard.press('Escape');

    // as que não chegaram
    const faltam = quadro(page, 'Contas de todo mês que ainda não chegaram');
    const f = await chega(faltam, ['Nenhum caminho traz a conta que não veio.', 'Luz · Loja Centro', 'Energia Alfa · costuma chegar até o dia 12 · já são 10 dias', 'Água · Loja Avenida Principal']);
    ok(f.ok, `${r}: as contas de todo mês que faltam — faltou ${f.faltam.join(' | ')}`);
    await botao(faltam, 'Enviar a conta: Luz · Loja Centro').click();
    const enviar = painel(page, 'Enviar boleto');
    await aparece(enviar);
    const cheio = [await enviar.locator('#conta-descricao').inputValue(), await enviar.locator('#conta-categoria').inputValue(), await enviar.locator('#conta-loja').inputValue()];
    ok(cheio.join('|') === `Energia Alfa|luz|${CENTRO}`, `${r}: "Enviar a conta" já abre com o nome, a categoria e a loja — ${cheio.join('|')}`);
    await page.keyboard.press('Escape');
    await botao(faltam, 'Não vem mais: Água · Loja Avenida Principal').click();
    const tirar = painel(page, 'Tirar a água da Loja Avenida Principal das contas de todo mês?');
    ok(await aparece(tirar), `${r}: "Não vem mais" pergunta antes`);
    await botao(tirar, 'Tirar da lista').click();
    ok(await aviso(page, 'Tirada da lista: o Regem não pergunta mais por ela.'), `${r}: e avisa que tirou`);
    ok(await some(faltam.getByText('Água · Loja Avenida Principal')), `${r}: ela sai do quadro`);

    // a legenda
    await main.locator('summary', { hasText: 'O que cada situação quer dizer' }).click();
    ok(await aparece(main.locator('details[open] dl')), `${r}: a legenda das situações abre`);
    const pagar = (await rotulos(page, 'main')).filter((t) => /^pagar\b/i.test(t));
    ok(!pagar.length, `${r}: nenhum botão diz "Pagar" — ${pagar.join('|')}`);
    ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    await ctx.close();
  }

  // Mais de cinco: as primeiras cinco e "Mostrar as 7".
  const mais = [1, 2, 3, 4].map((n) => outraConta(20 + n, { base: 'aberta', quem: `Padaria ${n} Exemplo`, descricao: 'Pães', valorCentavos: 1000 * n, vencimento: '2026-12-26' }));
  const { ctx, page, erros } = await abrir(1280, { S: servidor({ contas: [...contasDeExemplo(), ...mais] }) });
  const primeiro = quadro(page, 'O que paga primeiro');
  await chega(primeiro, ['7 contas somam']);
  ok((await primeiro.locator('ol > li').count()) === 5, '1280px o que paga primeiro: com 7, mostra as 5 primeiras');
  await botao(primeiro, 'Mostrar as 7').click();
  ok((await primeiro.locator('ol > li').count()) === 7, '1280px o que paga primeiro: "Mostrar as 7" traz todas');
  await botao(primeiro, 'Mostrar menos').click();
  ok((await primeiro.locator('ol > li').count()) === 5, '1280px o que paga primeiro: "Mostrar menos" volta às 5');
  ok(!erros.length, '1280px o que paga primeiro: sem erro na página');
  await ctx.close();
}

// ── a segurada: a gaveta e liberar ───────────────────────────────────────────────────────────────────────────────────
async function aSegurada({ abrir, ok }) {
  for (const w of [1280, 375]) {
    const { ctx, page, S, erros } = await abrir(w);
    const r = `${w}px segurada`;
    let g = await abrirConta(page, 'Distribuidora Exemplo');
    const t = await chega(g, [
      'Segurada por suspeita: ainda não é conta', 'ligue para quem cobra no número que já está no cadastro', 'Por que segurei', 'Quem recebe é outro CNPJ: 98.765.432/0001-98', 'O banco 208 nunca apareceu nos 14 boletos pagos',
      'Quem recebe', 'Cadastro do fornecedor', '12.345.678/0001-95', 'Nunca usado', 'Código de barras certo não prova quem recebe', 'A conta', 'R$ 3.184,50', '28/12/2026, em 6 dias', 'Loja Centro', 'Linha digitável', 'De onde veio',
      'Foto na conversa, mandada por você hoje às 09:14.', 'O que aconteceu', 'Segurada pelo Regem na hora: 2 motivos.',
    ]);
    ok(t.ok, `${r}: por que segurei, quem recebe ao lado do cadastro, a conta, de onde veio e o que aconteceu — faltou ${t.faltam.join(' | ')}`);
    const ligar = g.getByRole('link', { name: 'Ligar: (11) 3333-0001', exact: true });
    ok((await ligar.getAttribute('href')) === 'tel:+551133330001', `${r}: "Ligar" disca o número do cadastro — ${await ligar.getAttribute('href')}`);
    const botoes = (await rotulos(page, PAINEIS)).filter((x) => /^(pagar|lançar)$/i.test(x));
    ok(!botoes.length, `${r}: a segurada nunca oferece "Lançar" nem "Pagar" — ${botoes.join('|')}`);

    // a foto
    await botao(g, 'Ver a foto').click();
    const papel = painel(page, 'A foto da conta');
    ok(await aparece(papel.locator('img')), `${r}: a foto abre dentro do Regem`);
    ok(iguais(doPost(S, ACAO(1, 'abrir-foto')).at(-1)?.corpo, { qual: 'conta' }), `${r}: e pede a foto da conta ao servidor`);
    ok((await papel.getByRole('link', { name: 'Abrir em outra aba' }).count()) === 1, `${r}: com "Abrir em outra aba"`);
    await page.keyboard.press('Escape');
    ok((await some(papel)) && (await g.isVisible()), `${r}: Esc fecha só a foto; a gaveta continua`);

    // liberar: motivo, "liguei" e o PIN
    await botao(g, 'Liberar e lançar').click();
    const d = painel(page, 'Liberar a conta segurada?');
    ok(await aparece(d), `${r}: "Liberar e lançar" pergunta antes`);
    const dt = await chega(d, ['Liguei para o fornecedor no (11) 3333-0001, o número do cadastro, e ele confirmou este boleto', FRASE]);
    ok(dt.ok, `${r}: a marca de que ligou no número do cadastro e a frase secreta — faltou ${dt.faltam.join(' | ')}`);
    const mandar = botao(d, 'Liberar e lançar');
    ok(await mandar.isDisabled(), `${r}: sem marcar, sem motivo e sem PIN, não manda`);
    await d.locator('#liberar-liguei').check();
    await d.locator('#liberar-motivo').fill('curto');
    await d.locator('#liberar-pin').fill(PIN);
    ok(await mandar.isDisabled(), `${r}: motivo com menos de 10 letras não manda`);
    await d.locator('#liberar-motivo').fill('Trocou de banco, confirmei com a Dona Lia');
    await d.locator('#liberar-pin').fill('111222');
    await mandar.click();
    ok(await aparece(d.getByText('PIN errado. Você ainda tem 4 tentativas.')), `${r}: o PIN errado aparece no campo, com o diálogo aberto`);
    ok((await d.locator('#liberar-pin').inputValue()) === '', `${r}: e o campo do PIN se apaga`);
    ok((await d.locator('#liberar-motivo').inputValue()) !== '', `${r}: o motivo continua`);
    await d.locator('#liberar-pin').fill(PIN);
    await mandar.click();
    ok(await aviso(page, 'Liberada e lançada. O cadastro não mudou.'), `${r}: avisa que liberou, e que o cadastro não mudou`);
    const corpo = doPost(S, ACAO(1, 'liberar')).at(-1)?.corpo;
    ok(iguais(corpo, { liguei: true, motivo: 'Trocou de banco, confirmei com a Dona Lia', versao: '1.1', pin: PIN }), `${r}: o corpo é só o que o servidor pede — ${JSON.stringify(corpo)}`);
    g = painel(page, 'Distribuidora Exemplo');
    ok(await aparece(g.locator('[data-conta="vencelogo"]')), `${r}: a gaveta mostra a conta lançada`);
    await page.keyboard.press('Escape');
    ok((await chega(page.locator('main'), ['Seguradas por suspeita 1', 'Vencem logo 2'])).ok, `${r}: a lista de baixo é lida de novo`);
    ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    await ctx.close();
  }
}

// ── lançar e descartar ───────────────────────────────────────────────────────────────────────────────────────────────
async function lancarEDescartar({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const r = '1280px lançar';
  let g = await abrirConta(page, 'Ecad');
  const e = await chega(g, ['Bate com o jeito certo de cobrar', 'Ecad não é fornecedor do cadastro, por isso o Regem pergunta antes de lançar.', 'Quem cobra de verdade']);
  ok(e.ok, `${r}: a do Ecad diz que bate e por que pergunta — faltou ${e.faltam.join(' | ')}`);
  await botao(g, 'Lançar').click();
  let d = painel(page, 'Lançar nas contas a pagar?');
  await aparece(d);
  ok((await d.locator('#lancar-categoria').inputValue()) === 'taxa', `${r}: a categoria já vem a da conta`);
  await d.locator('#lancar-pin').fill(PIN);
  await botao(d, 'Lançar').click();
  ok(await aviso(page, 'Lançada. O Mister avisa perto do vencimento.'), `${r}: avisa que lançou`);
  ok(iguais(doPost(S, ACAO(3, 'lancar')).at(-1)?.corpo, { categoria: 'taxa', versao: '1.3', pin: PIN }), `${r}: sem o fornecedor novo, não pede para cadastrar — ${JSON.stringify(doPost(S, ACAO(3, 'lancar')).at(-1)?.corpo)}`);
  await aparece(painel(page, 'Ecad').locator('[data-conta="vencelogo"]'));
  await page.keyboard.press('Escape');

  g = await abrirConta(page, 'Hortifruti Modelo');
  await botao(g, 'Cadastrar e lançar').click();
  d = painel(page, 'Cadastrar o fornecedor e lançar?');
  await aparece(d);
  await d.locator('#lancar-pin').fill(PIN);
  await botao(d, 'Cadastrar e lançar').click();
  ok(await chegaNoServidor(() => doPost(S, ACAO(4, 'lancar')).length === 1), `${r}: "Cadastrar e lançar" manda uma vez`);
  ok(iguais(doPost(S, ACAO(4, 'lancar')).at(-1)?.corpo, { categoria: 'fornecedor', cadastrarFornecedor: true, versao: '1.4', pin: PIN }), `${r}: e pede para cadastrar o fornecedor — ${JSON.stringify(doPost(S, ACAO(4, 'lancar')).at(-1)?.corpo)}`);
  await some(d);
  await page.keyboard.press('Escape');

  // a cobrança em nome de um órgão público
  g = await abrirConta(page, 'Vigilância Sanitária');
  const v = await chega(g, ['Não é boleto: é um pedido de Pix.', 'Nunca por mensagem, telefone nem e-mail', 'Mensagem encaminhada por Gil Exemplo, gerente, ontem às 16:40.']);
  ok(v.ok, `${r}: a falsa cobrança do órgão, com o jeito certo ao lado — faltou ${v.faltam.join(' | ')}`);
  ok((await g.getByRole('link', { name: /^Ligar:/ }).count()) === 0, `${r}: sem telefone no cadastro, não há "Ligar"`);
  await botao(g, 'Descartar: é golpe').click();
  d = painel(page, 'Descartar esta cobrança?');
  await aparece(d);
  ok((await d.locator('#descartar-motivo').inputValue()) === 'golpe', `${r}: o motivo já vem "É golpe"`);
  await botao(d, 'Descartar').click();
  ok(await aviso(page, 'Descartada: não virou conta.'), `${r}: avisa que não virou conta`);
  ok(iguais(doPost(S, ACAO(2, 'descartar')).at(-1)?.corpo, { motivo: 'golpe', versao: '1.2' }), `${r}: descartar não pede o PIN — ${JSON.stringify(doPost(S, ACAO(2, 'descartar')).at(-1)?.corpo)}`);
  ok(await some(page.locator(PAINEIS)), `${r}: a gaveta fecha, porque a conta saiu da lista`);
  ok((await chega(resumo(page), ['9 contas'])).ok, `${r}: e a lista fica com 9`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── o pagamento ──────────────────────────────────────────────────────────────────────────────────────────────────────
async function oPagamento({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const r = '1280px pagamento';
  // "Já paguei" e desfazer
  let g = await abrirConta(page, 'Internet Beta');
  await botao(g, 'Já paguei').click();
  let d = painel(page, 'Anotar que você já pagou?');
  await aparece(d);
  ok((await d.locator('input').count()) === 0, `${r}: "Já paguei" não pede o PIN: só anota`);
  await botao(d, 'Já paguei').click();
  ok(await aviso(page, 'Anotado: esperando o comprovante.'), `${r}: avisa que anotou`);
  ok(iguais(doPost(S, ACAO(6, 'ja-paguei')).at(-1)?.corpo, { versao: '1.6' }), `${r}: manda a versão que a pessoa viu`);
  g = painel(page, 'Internet Beta');
  const espera = await chega(g, ['Esperando o comprovante', 'Ainda não achei no extrato, que foi importado até 21/12.']);
  ok(espera.ok, `${r}: a gaveta diz o que falta para fechar — faltou ${espera.faltam.join(' | ')}`);
  await botao(g, 'Desfazer o "já paguei"').click();
  d = painel(page, 'Desfazer o "já paguei"?');
  await aparece(d);
  await botao(d, 'Desfazer').click();
  ok(await aviso(page, 'Desfeito: a conta voltou a avisar.'), `${r}: desfaz o "já paguei"`);
  await aparece(painel(page, 'Internet Beta').locator('[data-conta="vencelogo"]'));
  await page.keyboard.press('Escape');

  // pelo extrato, com um toque, e desfazer a baixa
  g = await abrirConta(page, 'Bebidas Modelo');
  const achei = await chega(g, ['Achei o pagamento no extrato', 'PAG BOLETO BEBIDAS MODELO', '21/12/2026']);
  ok(achei.ok, `${r}: o pagamento achado no extrato, com a linha do banco — faltou ${achei.faltam.join(' | ')}`);
  await botao(g, 'Dar baixa pelo extrato').click();
  d = painel(page, 'Dar baixa pelo extrato?');
  await aparece(d);
  ok((await d.locator('input').count()) === 0, `${r}: pelo extrato é um toque, sem PIN`);
  await botao(d, 'Dar a baixa').click();
  ok(await aviso(page, 'Baixa dada pelo extrato.'), `${r}: avisa que deu a baixa`);
  const baixa = doPost(S, ACAO(7, 'baixa-pelo-extrato')).at(-1)?.corpo;
  ok(baixa?.versao === '1.7' && UUID.test(baixa?.linhaId ?? '') && Object.keys(baixa).length === 2, `${r}: com a linha do banco e a versão — ${JSON.stringify(baixa)}`);
  g = painel(page, 'Bebidas Modelo');
  ok(await aparece(g.locator('[data-conta="paga"]')), `${r}: a conta fica paga`);
  await botao(g, 'Desfazer a baixa').click();
  d = painel(page, 'Desfazer a baixa?');
  await aparece(d);
  await botao(d, 'Desfazer a baixa').click();
  ok(await aviso(page, 'Baixa desfeita: a conta voltou para a lista.'), `${r}: desfaz a baixa`);
  await some(d);
  await page.keyboard.press('Escape');

  // com o PIN
  g = await abrirConta(page, 'Energia Alfa');
  const corte = await chega(g, ['Aviso de corte', 'Aviso de', '17/12/2026', 'Corte possível a partir de', '04/01/2027', 'Pelo menos 15 dias depois do aviso', 'Último dia seguro para pagar', '30/12/2026', 'Tem aviso de corte. Está no alto do "O que paga primeiro".']);
  ok(corte.ok, `${r}: o aviso de corte com a primeira data possível e o último dia seguro — faltou ${corte.faltam.join(' | ')}`);
  await botao(g, 'Dar baixa').click();
  d = painel(page, 'Dar baixa com o PIN');
  await aparece(d);
  ok((await d.locator('#baixa-dia').inputValue()) === HOJE, `${r}: o dia do pagamento já vem hoje — ${await d.locator('#baixa-dia').inputValue()}`);
  await d.locator('#baixa-pin').fill(PIN);
  await botao(d, 'Dar a baixa').click();
  ok(await aviso(page, 'Baixa dada, com o seu PIN.'), `${r}: dá a baixa com o PIN`);
  const comPin = doPost(S, ACAO(5, 'baixa-com-pin')).at(-1)?.corpo ?? {};
  ok(UUID.test(comPin.chave ?? '') && iguais({ ...comPin, chave: 'x' }, { chave: 'x', pagoEm: HOJE, versao: '1.5', pin: PIN }), `${r}: com a chave da tentativa, o dia e a versão — ${JSON.stringify(comPin)}`);
  await aparece(painel(page, 'Energia Alfa').locator('[data-conta="paga"]'));
  await page.keyboard.press('Escape');

  // desfazer o lançamento
  g = await abrirConta(page, 'Imobiliária Exemplo');
  ok((await chega(g, ['Repete', 'Todo mês'])).ok, `${r}: a conta que repete diz que repete`);
  await botao(g, 'Desfazer o lançamento').click();
  d = painel(page, 'Desfazer o lançamento?');
  await aparece(d);
  await botao(d, 'Desfazer').click();
  ok(await aviso(page, 'Lançamento desfeito: a conta saiu da lista.'), `${r}: desfaz o lançamento`);
  ok(await some(page.locator(PAINEIS)), `${r}: e a gaveta fecha`);

  // paga sem o comprovante, e a que tem a foto dele
  g = await abrirConta(page, 'Gráfica Exemplo');
  ok((await chega(g, ['Paga em 10/12/2026, sem o comprovante', 'Se a conta não foi paga, desfaça a baixa.'])).ok, `${r}: a paga sem prova diz isso`);
  await page.keyboard.press('Escape');
  g = await abrirConta(page, 'Gelo Exemplo');
  await botao(g, 'Ver o comprovante').click();
  ok(await aparece(painel(page, 'O comprovante').locator('img')), `${r}: o comprovante abre`);
  ok(iguais(doPost(S, ACAO(9, 'abrir-foto')).at(-1)?.corpo, { qual: 'comprovante' }), `${r}: e pede a foto do comprovante`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── o que dá errado no meio ──────────────────────────────────────────────────────────────────────────────────────────
async function noMeio({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const r = '1280px no meio';
  const beta = S.contas.find((c) => c.id === CONTA(6));
  // a conta mudou enquanto a pessoa olhava
  let g = await abrirConta(page, 'Internet Beta');
  beta.versao = '99.9';
  await botao(g, 'Já paguei').click();
  let d = painel(page, 'Anotar que você já pagou?');
  await botao(d, 'Já paguei').click();
  ok(await aviso(page, 'Esta conta mudou enquanto você olhava.'), `${r}: a conta que mudou no meio não é gravada, e diz por quê`);
  ok((await some(d)) && (await painel(page, 'Internet Beta').isVisible()), `${r}: o diálogo fecha e a gaveta lê de novo`);
  ok(beta.base === 'aberta', `${r}: nada foi anotado`);

  // a resposta se perdeu, e a mudança tinha entrado
  S.falhas.push({ rota: ACAO(6, 'ja-paguei'), status: 502, corpo: {}, aplica: true });
  g = painel(page, 'Internet Beta');
  await aparece(g.locator('[data-conta="vencelogo"]'));
  await botao(g, 'Já paguei').click();
  d = painel(page, 'Anotar que você já pagou?');
  await botao(d, 'Já paguei').click();
  ok(await aviso(page, 'A resposta não chegou, mas a conta mudou. Veja como ela ficou.'), `${r}: sem resposta, lê de novo antes de dizer que não deu (V142)`);
  ok(await aparece(painel(page, 'Internet Beta').locator('[data-conta="comprovante"]')), `${r}: e mostra como a conta ficou`);

  // a resposta se perdeu, e nada tinha entrado
  S.falhas.push({ rota: ACAO(6, 'desfazer-ja-paguei'), status: 502, corpo: {} });
  await botao(painel(page, 'Internet Beta'), 'Desfazer o "já paguei"').click();
  d = painel(page, 'Desfazer o "já paguei"?');
  await botao(d, 'Desfazer').click();
  ok(await aparece(d.getByRole('alert')), `${r}: quando não gravou, o erro fica no diálogo — ${umaLinha(await d.getByRole('alert').first().textContent().catch(() => ''))}`);
  ok(await d.isVisible(), `${r}: que continua aberto`);
  await botao(d, 'Desfazer').click();
  ok(await aviso(page, 'Desfeito: a conta voltou a avisar.'), `${r}: e tentar de novo funciona`);
  await some(d);

  // a releitura da lista falha: a de antes continua, com o aviso
  S.falhas.push({ rota: 'GET /contas-a-pagar', status: 500 });
  await botao(painel(page, 'Internet Beta'), 'Já paguei').click();
  d = painel(page, 'Anotar que você já pagou?');
  await botao(d, 'Já paguei').click();
  await some(d);
  await page.keyboard.press('Escape');
  const velha = await chega(page.locator('main'), ['A lista é a da leitura de antes.', 'Distribuidora Exemplo']);
  ok(velha.ok, `${r}: a releitura que falha guarda a última lista boa, com o aviso (V37)`);
  await page.locator('main [role="alert"]').filter({ hasText: 'A lista é a da leitura de antes.' }).getByRole('button', { name: 'Tentar de novo' }).click();
  ok(await some(page.getByText('A lista é a da leitura de antes.')), `${r}: "Tentar de novo" lê a de agora`);

  // um filtro que falha: os filtros continuam na tela, com o erro
  S.falhas.push({ rota: 'GET /contas-a-pagar', status: 500 });
  await page.locator('#contas-categoria').selectOption('taxa');
  ok((await chega(page.locator('main'), ['Não consegui abrir as contas agora. Os avisos de vencimento e o aviso de corte continuam saindo pelo Mister.'])).ok, `${r}: a troca de filtro que falha diz que não leu, em vez de mostrar a lista do filtro de antes`);
  ok(await page.locator('#contas-categoria').isVisible(), `${r}: com os filtros na tela`);
  await botao(page.locator('main'), 'Tentar de novo').first().click();
  ok((await chega(resumo(page), ['2 contas'])).ok, `${r}: e "Tentar de novo" traz as duas taxas`);

  // o quadro que falha não derruba a lista
  S.falhas.push({ rota: 'GET /contas-a-pagar/primeiro', status: 500 }, { rota: 'GET /contas-a-pagar/nao-chegaram', status: 500 });
  await page.reload();
  ok((await chega(quadro(page, 'O que paga primeiro'), ['Não consegui ver o que paga primeiro agora.'])).ok, `${r}: o quadro que falha diz que não leu`);
  ok((await chega(quadro(page, 'Contas de todo mês que ainda não chegaram'), ['Não consegui ver as contas que faltam agora.'])).ok, `${r}: o outro também, e nunca "todas chegaram"`);
  ok((await chega(resumo(page), ['10 contas'])).ok, `${r}: e a lista abre assim mesmo`);
  await botao(quadro(page, 'O que paga primeiro'), 'Tentar de novo').click();
  ok((await chega(quadro(page, 'O que paga primeiro'), ['Luz · Energia Alfa'])).ok, `${r}: cada quadro tenta de novo por si`);

  // a gaveta que não abre
  S.falhas.push({ rota: `GET /contas-a-pagar/${CONTA(1)}`, status: 500 });
  await page.getByRole('button', { name: /^Abrir: Distribuidora Exemplo,/ }).first().click();
  const semNome = painel(page, 'Conta a pagar');
  ok((await chega(semNome, ['Não consegui abrir esta conta agora.'])).ok, `${r}: a gaveta que não leu diz isso`);
  await botao(semNome, 'Tentar de novo').click();
  ok(await aparece(painel(page, 'Distribuidora Exemplo').locator('[data-conta="segurada"]')), `${r}: e "Tentar de novo" abre a conta`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── quem ainda não criou o PIN de aprovação ──────────────────────────────────────────────────────────────────────────
async function semPin({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280, { S: servidor({ pin: 'criar' }) });
  const r = '1280px sem PIN';
  const g = await abrirConta(page, 'Ecad');
  await botao(g, 'Lançar').click();
  const d = painel(page, 'Lançar nas contas a pagar?');
  ok((await chega(d.locator('[data-crie-o-pin]'), ['Lançar pede o seu PIN de aprovação, e você ainda não criou.'])).ok, `${r}: diz que falta criar`);
  ok((await botao(d, 'Lançar').count()) === 0, `${r}: e não oferece "Lançar"`);
  await botao(d, 'Criar o PIN de aprovação').click();
  const criar = painel(page, 'Criar o PIN de aprovação');
  await aparece(criar);
  await criar.locator('#pa-senha').fill('senha-de-exemplo');
  await criar.locator('#pa-pin').fill(PIN);
  await criar.locator('#pa-de-novo').fill(PIN);
  await criar.locator('#pa-frase').fill(FRASE);
  await botao(criar, 'Salvar o PIN').click();
  ok(await chegaNoServidor(() => doPost(S, 'PATCH /mister/pin-de-aprovacao').length === 1), `${r}: cria o PIN ali mesmo`);
  ok((await chega(d.locator('[data-frase-secreta]'), [FRASE])).ok, `${r}: e volta ao diálogo, com a frase secreta e o campo do PIN`);
  await d.locator('#lancar-pin').fill(PIN);
  await botao(d, 'Lançar').click();
  ok(await aviso(page, 'Lançada. O Mister avisa perto do vencimento.'), `${r}: e lança`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── enviar boleto e lançar à mão ─────────────────────────────────────────────────────────────────────────────────────
async function mandarContas({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const r = '1280px mandar';
  const ROTA = 'POST /contas-a-pagar/lancar-a-mao';
  const preencher = async (g, c) => {
    if (c.linha) await g.locator('#conta-linha').fill(c.linha);
    await g.locator('#conta-descricao').fill(c.descricao);
    await g.locator('#conta-categoria').selectOption(c.categoria);
    await g.locator('#conta-valor').fill(c.valor);
    if (c.vencimento) await g.locator('#conta-vencimento').fill(c.vencimento);
    await g.locator('#conta-loja').selectOption(c.loja ?? CENTRO);
    await g.locator('#conta-pin').fill(PIN);
  };
  // o boleto que não confere fica segurado, e a gaveta dele abre
  await botao(page.locator('main'), 'Enviar boleto').click();
  let g = painel(page, 'Enviar boleto');
  await aparece(g);
  await g.locator('#conta-linha').fill('2089000006');
  ok((await chega(g.locator('#conta-linha-dica'), ['São 47 números no boleto e 48 na conta de luz, água ou gás. Você digitou 10.'])).ok, `${r}: conta os números da linha`);
  await preencher(g, { linha: LINHA_SEGURADA.replace(/^(\d{5})(\d{5})/, '$1.$2 '), descricao: 'Distribuidora Exemplo, nota 4490', categoria: 'fornecedor', valor: '318450', vencimento: '2026-12-28' });
  await botao(g, 'Lançar com o PIN').click();
  ok(await aviso(page, 'Quem recebe não confere: a conta ficou segurada e ainda não entrou nas contas. Veja por quê.'), `${r}: a que não confere fica segurada`);
  let corpo = doPost(S, ROTA).at(-1)?.corpo ?? {};
  ok(
    UUID.test(corpo.chave ?? '') &&
      iguais({ ...corpo, chave: 'x' }, { chave: 'x', descricao: 'Distribuidora Exemplo, nota 4490', valor: 3184.5, categoria: 'fornecedor', pin: PIN, vencimento: '2026-12-28', lojaId: CENTRO, linhaDigitavel: LINHA_SEGURADA }),
    `${r}: a linha vai só com os números, e o valor em reais — ${JSON.stringify(corpo)}`,
  );
  ok(await aparece(page.locator(`${PAINEIS}`).locator('[data-conta="segurada"]')), `${r}: e a gaveta dela abre, com o porquê`);
  await page.keyboard.press('Escape');

  // a que já tinha chegado: abre a que existe, sem criar outra
  const antes = S.contas.length;
  await botao(page.locator('main'), 'Enviar boleto').click();
  g = painel(page, 'Enviar boleto');
  await preencher(g, { linha: LINHA_QUE_JA_CHEGOU, descricao: 'Hortifruti', categoria: 'fornecedor', valor: '48790', vencimento: '2026-12-30' });
  await botao(g, 'Lançar com o PIN').click();
  ok(await aviso(page, 'Esta cobrança já chegou'), `${r}: a cobrança que já chegou não entra de novo`);
  ok((await aparece(painel(page, 'Hortifruti Modelo').locator('[data-conta="conferir"]'))) && S.contas.length === antes, `${r}: e a gaveta da que existe abre`);
  await page.keyboard.press('Escape');

  // sem resposta: o reenvio leva a MESMA chave
  S.falhas.push({ rota: ROTA, status: 502, corpo: {}, aplica: true });
  await botao(page.locator('main'), 'Enviar boleto').click();
  g = painel(page, 'Enviar boleto');
  await preencher(g, { linha: LINHA_BOA, descricao: 'Bebidas Modelo, nota 900', categoria: 'fornecedor', valor: '15000', vencimento: '2027-01-06' });
  await botao(g, 'Lançar com o PIN').click();
  ok((await chega(g, ['Digite o PIN e toque de novo: se a conta já entrou, ela não entra duas vezes.'])).ok, `${r}: sem resposta, diz que pode tocar de novo`);
  ok((await g.locator('#conta-descricao').inputValue()) === 'Bebidas Modelo, nota 900', `${r}: o que foi digitado continua`);
  await g.locator('#conta-pin').fill(PIN);
  await botao(g, 'Lançar com o PIN').click();
  ok(await aviso(page, 'Lançada. O Mister avisa perto do vencimento.'), `${r}: a segunda vez dá certo`);
  const [a, b] = doPost(S, ROTA).slice(-2).map((x) => x.corpo.chave);
  ok(a === b && S.contas.filter((c) => c.quem === 'Bebidas Modelo, nota 900').length === 1, `${r}: com a mesma chave, e a conta entra uma vez só (V149)`);
  await some(g);

  // à mão: com a repetição e a foto
  await botao(page.locator('main'), 'Lançar à mão').click();
  g = painel(page, 'Lançar à mão');
  await aparece(g);
  await preencher(g, { descricao: 'Conserto da coifa', categoria: 'outra', valor: '35000', loja: AVENIDA });
  await g.locator('#conta-repete').selectOption('mensal');
  await g.locator('#conta-foto').setInputFiles({ name: 'papel.png', mimeType: 'image/png', buffer: png(640, 900) });
  ok(await chegaNoServidor(() => doPost(S, 'POST /midia/upload').length === 1), `${r}: a foto do papel sobe`);
  await aparece(g.locator('img[alt="A foto do papel"]'));
  await botao(g, 'Lançar com o PIN').click();
  await chegaNoServidor(() => doPost(S, ROTA).at(-1)?.corpo?.descricao === 'Conserto da coifa');
  corpo = doPost(S, ROTA).at(-1)?.corpo ?? {};
  ok(
    iguais({ ...corpo, chave: 'x' }, { chave: 'x', descricao: 'Conserto da coifa', valor: 350, categoria: 'outra', pin: PIN, recorrencia: 'mensal', lojaId: AVENIDA, fotoRef: 'https://papel.exemplo.test/enviada.png' }),
    `${r}: à mão, sem vencimento e sem linha, com a repetição, a loja e a foto — ${JSON.stringify(corpo)}`,
  );
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();
}

// ── os ajustes ───────────────────────────────────────────────────────────────────────────────────────────────────────
async function osAjustes({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280);
  const r = '1280px ajustes';
  const main = page.locator('main');
  await botao(main, 'Ajustes').click();
  ok(await aparece(page.locator('#contas-ajustes-titulo')), `${r}: os ajustes abrem no lugar da lista`);
  const t = await chega(main, [
    'O boleto que você manda por foto', 'Quem cobra de verdade', 'Contas de todo mês', 'O arquivo do banco (DDA)', 'Não está em uso', 'Buscar os boletos pelo CNPJ, sem depender do banco', 'Desligada', 'Avisos', 'Aviso obrigatório',
    'Da DMS, que mantém', 'Conferida em 14/12/2026', 'Fica segurada se vier por mensagem, telefone ou e-mail.', 'Dia 12', 'Ainda não sei: aprendo com as contas que chegarem',
  ]);
  ok(t.ok, `${r}: os seis grupos, com o que não está em uso escrito — faltou ${t.faltam.join(' | ')}`);
  ok((await main.getByRole('button', { name: /^Mudar: (Ecad|Vigilância)/ }).count()) === 0, `${r}: as linhas da DMS são só para ler`);
  ok((await main.getByRole('link', { name: 'Ecad, como pagar' }).getAttribute('href')) === 'https://papel.exemplo.test/ecad', `${r}: com a fonte de cada uma`);

  // o boleto por foto: a barra de alterações
  const chave = main.getByRole('switch', { name: 'Entra sozinho na lista, num caso só' });
  await aparece(chave);
  ok((await chave.getAttribute('aria-checked')) === 'true', `${r}: a chave mostra o que está gravado`);
  await chave.click();
  ok((await chega(main, ['1 alteração ainda não salva'])).ok, `${r}: a mudança espera o "Salvar alterações"`);
  await botao(main, 'Voltar às contas').click();
  const sair = page.getByRole('alertdialog', { name: 'Sair sem salvar?' });
  ok(await aparece(sair), `${r}: sair com a mudança pendente pergunta antes`);
  await botao(sair, 'Continuar editando').click();
  await some(sair);
  await botao(page, 'Salvar alterações').click();
  ok(await aviso(page, 'Ajuste salvo.'), `${r}: salva`);
  ok(iguais(doPost(S, 'PATCH /mister/conversa').at(-1)?.corpo, { documentosModo: 'perguntar' }), `${r}: e só o campo que mudou vai ao servidor (V16) — ${JSON.stringify(doPost(S, 'PATCH /mister/conversa').at(-1)?.corpo)}`);

  // quem cobra: incluir e mudar
  await botao(main, '＋ Incluir quem cobra').click();
  let d = painel(page, 'Incluir quem cobra');
  await aparece(d);
  await d.locator('#quem-nome').fill('Associação Exemplo');
  await d.locator('#quem-banco').fill('237');
  await d.locator('#quem-canal').selectOption('boleto_email');
  await d.locator('#quem-nunca').fill('Nunca por Pix');
  await d.locator('#quem-sabe').fill('Estatuto');
  await d.locator('#quem-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  ok(await aviso(page, 'Salvo. A partir de agora, a cobrança dele que chegar por outro caminho fica segurada.'), `${r}: inclui quem cobra`);
  ok(
    iguais(doPost(S, 'POST /contas-a-pagar/quem-cobra').at(-1)?.corpo, { nome: 'Associação Exemplo', canal: 'boleto_email', pin: PIN, banco: '237', nunca: 'Nunca por Pix', comoSabe: 'Estatuto' }),
    `${r}: com o PIN — ${JSON.stringify(doPost(S, 'POST /contas-a-pagar/quem-cobra').at(-1)?.corpo)}`,
  );
  ok(await aparece(main.getByText('Associação Exemplo')), `${r}: e ela aparece na lista`);
  await botao(main, 'Mudar: Condomínio Exemplo').click();
  d = painel(page, 'Mudar: Condomínio Exemplo');
  await aparece(d);
  ok((await d.locator('#quem-banco').inputValue()) === '341' && (await d.locator('#quem-sabe').inputValue()) === 'Contrato do aluguel', `${r}: mudar abre com o que está gravado`);
  await d.locator('#quem-banco').fill('');
  await d.locator('#quem-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  await some(d);
  const mudada = S.envios.filter((e) => /^PUT \/contas-a-pagar\/quem-cobra\//.test(e.rota)).at(-1)?.corpo;
  ok(iguais(mudada, { nome: 'Condomínio Exemplo', canal: 'boleto_papel', pin: PIN, nunca: 'Nunca por Pix', comoSabe: 'Contrato do aluguel', versao: '1.1' }), `${r}: o banco apagado sai do corpo, e a versão vai junto — ${JSON.stringify(mudada)}`);

  // as contas de todo mês
  await botao(main, '＋ Incluir conta de todo mês').click();
  d = painel(page, 'Incluir conta de todo mês');
  await aparece(d);
  await d.locator('#mes-nome').fill('Dedetização');
  await d.locator('#mes-loja').selectOption(AVENIDA);
  await d.locator('#mes-dia').selectOption('10');
  await botao(d, 'Incluir').click();
  ok(await aviso(page, 'Incluída. O Regem passa a esperar por ela todo mês.'), `${r}: inclui a conta de todo mês`);
  ok(iguais(doPost(S, 'POST /contas-a-pagar/de-todo-mes').at(-1)?.corpo, { nome: 'Dedetização', corta: false, lojaId: AVENIDA, dia: 10 }), `${r}: com a loja e o dia — ${JSON.stringify(doPost(S, 'POST /contas-a-pagar/de-todo-mes').at(-1)?.corpo)}`);
  await botao(main, 'Mudar: Luz, Loja Centro').click();
  d = painel(page, 'Mudar: Luz · Loja Centro');
  await aparece(d);
  ok((await d.locator('#mes-dia').inputValue()) === '12', `${r}: mudar abre com o dia gravado`);
  await d.locator('#mes-dia').selectOption('14');
  await botao(d, 'Salvar').click();
  ok(await aparece(main.getByText('Dia 14')), `${r}: e a lista mostra o dia novo`);
  await botao(main, 'Tirar: Gás, Loja Centro').click();
  d = painel(page, 'Tirar o gás da Loja Centro das contas de todo mês?');
  await aparece(d);
  await botao(d, 'Tirar da lista').click();
  ok(await some(main.getByRole('button', { name: 'Tirar: Gás, Loja Centro' })), `${r}: tirar a conta que a loja não tem`);

  await botao(main, 'Voltar às contas').click();
  ok((await aparece(page.locator('#contas-titulo'))) && (await chega(resumo(page), ['10 contas'])).ok, `${r}: "Voltar às contas" lê a lista de novo`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();

  // cada leitura dos ajustes falha por si, e o "não li" nunca vira "desligado"
  const F = servidor();
  F.falhas.push({ rota: 'GET /mister/conversa', status: 500 }, { rota: 'GET /contas-a-pagar/quem-cobra', status: 500 }, { rota: 'GET /contas-a-pagar/de-todo-mes', status: 500 });
  const f = await abrir(1280, { S: F });
  await botao(f.page.locator('main'), 'Ajustes').click();
  const erro = await chega(f.page.locator('main'), ['Não consegui ler este ajuste agora.', 'Não consegui ler quem cobra agora.', 'Não consegui ler as contas de todo mês agora.']);
  ok(erro.ok, `${r}: cada leitura que falha diz a sua — faltou ${erro.faltam.join(' | ')}`);
  ok((await f.page.locator('main').getByRole('switch', { name: 'Entra sozinho na lista, num caso só' }).count()) === 0, `${r}: sem ler, a chave não aparece como desligada (V37)`);
  await f.ctx.close();
}

// ── como o fornecedor recebe ─────────────────────────────────────────────────────────────────────────────────────────
async function abrirFornecedores(abrir, w, opcoes = {}) {
  const x = await abrir(w, { caminho: '/cadastros', espera: 'main', ...opcoes });
  await x.page.locator('main').getByText('Fornecedores', { exact: true }).first().click();
  await aparece(x.page.locator('main').getByText('Distribuidora Exemplo').first());
  return x;
}
/**
 * Os três campos que conferem uma cobrança, no "Editar" da lista (o formulário de incluir, no alto, tem sempre os dele). Pelo TEXTO do
 * rótulo: os dois formulários dão o mesmo `id` a cada campo, e o rótulo de baixo aponta para o campo de cima.
 */
const rotuloDoEditar = (main, nome) => main.locator('li label').filter({ hasText: nome });
const camposDoEditar = (main) => rotuloDoEditar(main, /^(CNPJ|Telefone|E-mail)$/).count();
async function oFornecedor({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrirFornecedores(abrir, 1280);
  const r = '1280px fornecedor';
  const main = page.locator('main');
  await botao(main, 'Como ele recebe: Distribuidora Exemplo').click();
  let g = painel(page, 'Distribuidora Exemplo');
  await aparece(g.locator('[data-como-recebe="presidente"]'));
  const t = await chega(g, ['Fornecedor desde 03/2025 · 14 boletos pagos', 'Mudança de conta por mensagem nunca vale', '(11) 3333-0001', '12.345.678/0001-95', 'conta •••21-0', 'Visto nos 14 boletos pagos desde 03/2025', 'O que mudou', 'nunca vão à conversa do WhatsApp']);
  ok(t.ok, `${r}: o contato, como ele recebe (com a conta mascarada) e o que mudou — faltou ${t.faltam.join(' | ')}`);
  ok((await g.getByRole('link', { name: 'Ver a cobrança segurada' }).getAttribute('href')) === `/financeiro?conta=${CONTA(1)}`, `${r}: aponta a cobrança segurada dele`);

  // mudar como ele recebe
  await botao(g, 'Mudar como ele recebe').click();
  let d = painel(page, 'Mudar como ele recebe');
  await aparece(d);
  const antes = await chega(d, ['Antes de mudar, ligue para ele no número que já está aqui', '(11) 3333-0001, de Dona Lia.', 'A de hoje é a •••21-0. Em branco, ela continua.', 'A chave é o próprio CNPJ dele.']);
  ok(antes.ok, `${r}: manda ligar no número que já está aqui — faltou ${antes.faltam.join(' | ')}`);
  ok((await d.locator('#recebe-conta').inputValue()) === '', `${r}: a conta de hoje não vem inteira: o campo abre em branco`);
  await d.locator('#recebe-banco').fill('237');
  ok((await chega(d, ['O banco ou a agência mudou: digite a conta nova.'])).ok, `${r}: trocou o banco, pede a conta nova`);
  await d.locator('#recebe-liguei').check();
  await d.locator('#recebe-falou').fill('Dona Lia');
  await d.locator('#recebe-pin').fill(PIN);
  ok(await botao(d, 'Salvar com o PIN').isDisabled(), `${r}: sem a conta nova, não salva`);
  await d.locator('#recebe-conta').fill('55555-5');
  await botao(d, 'Salvar com o PIN').click();
  ok(await aviso(page, 'Mudado. A partir de agora, cada cobrança dele é comparada com estes dados.'), `${r}: avisa que mudou`);
  const corpo = doPost(S, `PUT /fornecedores/${FORNECEDOR(1)}/recebe`).at(-1)?.corpo;
  ok(
    iguais(corpo, { cnpj: '12.345.678/0001-95', banco: '237', agencia: '0001', pixTipo: 'cnpj', liguei: true, falouCom: 'Dona Lia', versao: '5.1', pin: PIN, conta: '55555-5' }),
    `${r}: o corpo é só o que o servidor pede — ${JSON.stringify(corpo)}`,
  );
  g = painel(page, 'Distribuidora Exemplo');
  ok((await chega(g, ['Mudado agora, com o seu PIN de aprovação', '1 conta aberta usava os dados de antes e voltou para ser conferida'])).ok, `${r}: e diz quantas contas voltaram para conferir`);

  // o contato
  await botao(g, 'Mudar o telefone ou o e-mail').click();
  d = painel(page, 'Mudar o telefone ou o e-mail');
  await aparece(d);
  await d.locator('#contato-telefone').fill('(11) 3333-0002');
  await d.locator('#contato-email').fill('novo@exemplo.test');
  await d.locator('#contato-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  ok(await aviso(page, 'Salvo. É este o número que se usa para conferir uma cobrança dele.'), `${r}: o telefone e o e-mail também pedem o PIN`);
  const contato = doPost(S, `PUT /fornecedores/${FORNECEDOR(1)}/contato`).at(-1)?.corpo ?? {};
  ok(iguais({ ...contato, versao: 'x' }, { telefone: '(11) 3333-0002', email: 'novo@exemplo.test', versao: 'x', pin: PIN }) && contato.versao !== '5.1', `${r}: com a versão de depois da primeira mudança — ${JSON.stringify(contato)}`);
  await some(d);

  // o cadastro que mudou enquanto a pessoa olhava
  S.recebe[FORNECEDOR(1)].versao = '99.9';
  await botao(painel(page, 'Distribuidora Exemplo'), 'Mudar o telefone ou o e-mail').click();
  d = painel(page, 'Mudar o telefone ou o e-mail');
  await d.locator('#contato-pin').fill(PIN);
  await botao(d, 'Salvar com o PIN').click();
  ok(await aviso(page, 'O cadastro deste fornecedor mudou enquanto você olhava.'), `${r}: o cadastro que mudou no meio não é gravado por cima`);
  await some(d);
  await page.keyboard.press('Escape');

  // "Editar" fica sem os três campos que conferem uma cobrança
  await main.getByRole('button', { name: /^Editar/ }).first().click();
  ok(await aparece(main.getByText('mudam em "Como ele recebe", com o PIN de aprovação')), `${r}: "Editar" diz onde mudam o CNPJ, o telefone e o e-mail`);
  ok((await camposDoEditar(main)) === 0 && (await rotuloDoEditar(main, /^Nome$/).count()) === 1, `${r}: e fica sem os três campos, só com os outros`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();

  // o gerente
  const G = await abrirFornecedores(abrir, 1280, { S: doGerente(), token: GERENTE });
  await botao(G.page.locator('main'), 'Como ele recebe: Distribuidora Exemplo').click();
  g = painel(G.page, 'Distribuidora Exemplo');
  await aparece(g.locator('[data-como-recebe="gerente"]'));
  const gt = await chega(g, ['Só o presidente muda, na tela, com o PIN de aprovação.', 'Cadastrada', 'sem os números']);
  ok(gt.ok, `${r}: o gerente vê que está cadastrado, sem os números — faltou ${gt.faltam.join(' | ')}`);
  ok(!limpo(await g.textContent()).includes('•••'), `${r}: nem os últimos números da conta`);
  ok((await botao(g, 'Mudar como ele recebe').count()) === 0 && (await botao(g, 'Mudar o telefone ou o e-mail').count()) === 1, `${r}: ele muda o contato, e não como o fornecedor recebe`);
  await botao(g, 'Avisar o presidente').click();
  ok(await aviso(G.page, 'Combinado: aviso o presidente agora. Ele liga para Distribuidora Exemplo no número do cadastro antes de mudar qualquer coisa.'), `${r}: pediram para mudar a conta: ele avisa o presidente com um toque`);
  const pedidos = doPost(G.S, `POST /fornecedores/${FORNECEDOR(1)}/avisar-presidente`);
  ok(pedidos.length === 1 && iguais(pedidos[0].corpo, {}), `${r}: e o pedido vai sem corpo: o número que veio não se guarda — ${JSON.stringify(pedidos)}`);
  await G.ctx.close();

  // desligada: Cadastros é o de sempre
  const D = await abrirFornecedores(abrir, 1280, { S: servidor({ ligada: false }) });
  const doD = D.page.locator('main');
  await doD.getByRole('button', { name: /^Editar/ }).first().click();
  await aparece(rotuloDoEditar(doD, /^E-mail$/));
  ok((await camposDoEditar(doD)) === 3, `${r}: desligada, o "Editar" continua com o CNPJ, o telefone e o e-mail — ${await camposDoEditar(doD)}`);
  ok((await doD.getByRole('button', { name: /^Como ele recebe/ }).count()) === 0 && (await doD.getByText('Como ele recebe').count()) === 0, `${r}: e nada fala em "Como ele recebe"`);
  ok(!D.erros.length, `${r}: desligada, sem erro na página${D.erros.length ? ` — ${umaLinha(D.erros[0])}` : ''}`);
  await D.ctx.close();

  // a leitura da porta falhou: o cadastro continua, com o aviso e "Tentar de novo"
  const F = servidor();
  F.falhas.push({ rota: 'GET /fornecedores/recebe/pin', status: 500 });
  const f = await abrirFornecedores(abrir, 1280, { S: F });
  const daPorta = f.page.locator('main [role="alert"]').filter({ hasText: 'Não consegui ver como os fornecedores recebem.' });
  ok(await aparece(daPorta), `${r}: a porta que falha avisa, e o cadastro continua na tela`);
  await botao(daPorta, 'Tentar de novo').click();
  ok(await aparece(botao(f.page.locator('main'), 'Como ele recebe: Distribuidora Exemplo')), `${r}: "Tentar de novo" traz "Como ele recebe"`);
  await f.ctx.close();
}

// ── o gerente ────────────────────────────────────────────────────────────────────────────────────────────────────────
async function oGerente({ abrir, ok }) {
  const { ctx, page, S, erros } = await abrir(1280, { S: doGerente(), token: GERENTE });
  const r = '1280px gerente';
  const main = page.locator('main');
  ok((await chega(resumo(page), ['6 contas'])).ok, `${r}: só as da loja dele, sem o aluguel — ${limpo(await resumo(page).textContent())}`);
  ok((await botao(main, 'Ajustes').count()) === 0, `${r}: sem "Ajustes"`);
  const t = await chega(main, ['Você vê as contas da Loja Centro, manda a foto e lança com o seu PIN de aprovação. Liberar a conta segurada, dar baixa e desfazer são do presidente. Aluguel e seguro não aparecem.']);
  ok(t.ok, `${r}: a frase diz o que é dele e o que é do presidente`);
  ok(!limpo(await main.textContent()).includes('Extrato em Banco e repasses'), `${r}: o extrato do banco é do presidente`);
  const categorias = await page.locator('#contas-categoria option').allTextContents();
  ok(!categorias.includes('Aluguel e seguro') && (await page.locator('#contas-loja').count()) === 0, `${r}: sem o filtro de aluguel e seguro, e sem o de loja — ${categorias.join('|')}`);
  let g = await abrirConta(page, 'Distribuidora Exemplo');
  ok((await chega(g, ['Só o presidente libera, com o PIN e o motivo. Avise-o se você conhece esta cobrança.'])).ok, `${r}: a segurada diz quem libera`);
  const botoes = (await rotulos(page, PAINEIS)).filter((x) => /liberar|descartar|baixa|desfazer|paguei|ligar/i.test(x));
  ok(!botoes.length, `${r}: e não oferece nenhuma ação do presidente — ${botoes.join('|')}`);
  // ele pede que o presidente olhe: um toque, sem diálogo; o segundo não avisa de novo
  const versao = S.contas.find((c) => c.id === CONTA(1)).versao;
  await botao(g, 'Avisar o presidente').click();
  ok(await aviso(page, 'Combinado: aviso o presidente agora, com o motivo. Só ele libera.'), `${r}: "Avisar o presidente" diz o que vai acontecer`);
  ok((await chega(g, ['Pediu ao presidente que olhe esta conta.'])).ok, `${r}: e o pedido fica em "O que aconteceu"`);
  await botao(g, 'Avisar o presidente').click();
  ok(await aviso(page, 'O presidente já foi avisado.'), `${r}: o segundo toque diz que já avisou`);
  const pedidos = doPost(S, ACAO(1, 'avisar-presidente'));
  ok(pedidos.length === 2 && pedidos.every((p) => iguais(p.corpo, { versao })), `${r}: o corpo é só a versão que ele viu — ${JSON.stringify(pedidos)}`);
  await page.keyboard.press('Escape');
  g = await abrirConta(page, 'Ecad');
  await botao(g, 'Lançar com o PIN').click();
  const d = painel(page, 'Lançar nas contas a pagar?');
  await aparece(d);
  await d.locator('#lancar-pin').fill(PIN);
  await botao(d, 'Lançar').click();
  ok(await aviso(page, 'Lançada. O Mister avisa perto do vencimento.'), `${r}: ele lança com o PIN dele`);
  ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
  await ctx.close();

  // o presidente que não recebe os avisos do Mister: a tela não promete
  const n = await abrir(1280, { S: doGerente({ presidenteRecebe: false }), token: GERENTE });
  g = await abrirConta(n.page, 'Distribuidora Exemplo');
  await botao(g, 'Avisar o presidente').click();
  ok(await aviso(n.page, 'O presidente não recebe este aviso pelo Mister. Conte a ele você mesmo.'), `${r}: se o presidente não recebe o aviso, a tela diz`);
  ok(!limpo(await g.textContent()).includes('Pediu ao presidente'), `${r}: e nada fica anotado como pedido`);
  await n.ctx.close();

  // sem "Ver valores em R$": nenhum valor na página, nem dentro da linha digitável
  const s = await abrir(1280, { S: doGerente({ veValores: false }), token: GERENTE_SEM_VALORES });
  await chega(resumo(s.page), ['6 contas']);
  g = await abrirConta(s.page, 'Distribuidora Exemplo');
  const tudo = limpo(await s.page.locator('body').innerText());
  ok(!/R\$\s?\d/.test(tudo) && !tudo.includes('318450') && !tudo.includes('3.184,50'), `${r}: sem "Ver valores", nenhum valor aparece — ${(tudo.match(/.{20}R\$\s?\d.{10}/) ?? [''])[0]}`);
  ok((await chega(g, ['Conferido', 'O número mostra o valor, e o seu perfil não vê valores.'])).ok, `${r}: e a linha digitável diz por que não aparece`);
  ok((await s.page.getByRole('group', { name: 'Partes do Financeiro' }).count()) === 0, `${r}: nem as partes "A receber" e "Recebidos"`);
  await s.ctx.close();
}

// ── a porta: ligada, desligada, com erro, pelo link ──────────────────────────────────────────────────────────────────
async function aPorta({ abrir, ok }) {
  const r = '1280px porta';
  // desligada, e no servidor da loja (a rota nem existe): a tela de sempre
  for (const [caso, S] of [
    ['desligada', servidor({ ligada: false })],
    ['rota que não existe', Object.assign(servidor(), { falhas: [{ rota: 'GET /contas-a-pagar', status: 404, corpo: { statusCode: 404, message: 'Cannot GET /api/v1/contas-a-pagar' } }] })],
  ]) {
    const { ctx, page, erros } = await abrir(1280, { S, espera: 'main' });
    const main = page.locator('main');
    const t = await chega(main, ['Conta de luz', 'Nova conta']);
    ok(t.ok, `${r}, ${caso}: a tela de sempre — faltou ${t.faltam.join(' | ')}`);
    ok((await page.locator('#contas-titulo').count()) === 0 && (await main.getByRole('button', { name: 'Pagar', exact: true }).count()) >= 1, `${r}, ${caso}: com a lista e o "Pagar" dela`);
    const pedidos = S.pedidos.filter((p) => /contas-a-pagar\/|fornecedores\/recebe/.test(p));
    ok(!pedidos.length, `${r}, ${caso}: sem pedir nada das contas conferidas — ${pedidos.join(' | ')}`);
    ok(!erros.length, `${r}, ${caso}: sem erro na página`);
    await ctx.close();
  }
  // com erro: não diz "desligada"; os totais continuam
  const E = servidor();
  E.falhas.push({ rota: 'GET /contas-a-pagar', status: 500 });
  const e = await abrir(1280, { S: E, espera: 'main' });
  const alerta = e.page.locator('main [role="alert"]').filter({ hasText: 'Não consegui abrir as contas agora.' });
  ok(await aparece(alerta), `${r}: a leitura que falha diz que não abriu`);
  ok((await e.page.locator('main').getByRole('button', { name: 'Pagar', exact: true }).count()) === 0, `${r}: e nunca cai na tela de sempre, com o "Pagar"`);
  await botao(alerta, 'Tentar de novo').click();
  ok(await aparece(e.page.locator('#contas-titulo')), `${r}: "Tentar de novo" abre as contas`);
  await e.ctx.close();

  // o link de um aviso abre a conta; fechar tira o endereço
  const l = await abrir(1280, { caminho: `/financeiro?conta=${CONTA(5)}` });
  ok(await aparece(painel(l.page, 'Energia Alfa').locator('[data-conta="vencida"]')), `${r}: o link do aviso abre a gaveta da conta`);
  await l.page.keyboard.press('Escape');
  await some(l.page.locator(PAINEIS));
  ok(!l.page.url().includes('conta='), `${r}: fechar tira a conta do endereço — ${l.page.url()}`);
  await l.ctx.close();
  // o link de uma conta que a pessoa não vê
  const x = await abrir(1280, { S: doGerente(), token: GERENTE, caminho: `/financeiro?conta=${CONTA(8)}` });
  const fora = painel(x.page, 'Conta a pagar');
  ok((await chega(fora, ['Esta conta não está na sua lista.'])).ok && (await botao(fora, 'Tentar de novo').count()) === 0, `${r}: a conta que a pessoa não vê diz isso, sem "Tentar de novo"`);
  await x.ctx.close();

  // as outras partes: "A receber" sem as contas a pagar, e a paga aberta na gaveta conferida
  const p = await abrir(1280);
  const partes = p.page.getByRole('group', { name: 'Partes do Financeiro' });
  await botao(partes, 'A receber').click();
  ok((await chega(p.page.locator('main'), ['Evento de janeiro', 'Nova conta a receber'])).ok, `${r}: "A receber" continua, com "Nova conta a receber"`);
  await botao(partes, 'Pagos').click();
  await botao(p.page.locator('main'), 'Abrir: Gelo da semana').click();
  ok(await aparece(painel(p.page, 'Gelo Exemplo').locator('[data-conta="paga"]')), `${r}: em "Pagos", a conta a pagar abre na gaveta conferida`);
  await p.ctx.close();

  // vazia, sem extrato, páginas e carregando
  const v = await abrir(1280, { S: servidor({ vazia: true }) });
  const vazio = await chega(v.page.locator('main'), ['Nenhuma conta a pagar', 'Mande a foto do boleto na conversa com o Mister, ou digite os números aqui.', 'Nada vence nos próximos 7 dias.', 'Todas as contas de todo mês chegaram.']);
  ok(vazio.ok, `${r}: sem nenhuma conta, diz por onde elas chegam — faltou ${vazio.faltam.join(' | ')}`);
  await v.ctx.close();
  const s = await abrir(1280, { S: servidor({ extrato: { ate: null, semExtrato: ['Loja Centro', 'Loja Avenida Principal'] } }) });
  ok((await chega(s.page.locator('main'), ['Não há extrato importado em Banco e repasses: a baixa fica com o PIN.'])).ok, `${r}: sem extrato, a baixa fica com o PIN`);
  await s.ctx.close();
  const n = await abrir(1280, { S: servidor({ porPagina: 4 }) });
  const paginas = n.page.locator('nav[aria-label="Páginas das contas"]');
  ok((await chega(paginas, ['Página 1 de 3'])).ok, `${r}: com mais de uma página, diz qual é`);
  ok(await botao(paginas, 'Anterior').isDisabled(), `${r}: na primeira não há "Anterior"`);
  await botao(paginas, 'Próxima').click();
  ok(await chegaNoServidor(() => leituras(n.S).at(-1) === 'GET /contas-a-pagar?pagina=2'), `${r}: "Próxima" pede a página 2 — ${leituras(n.S).at(-1)}`);
  ok((await chega(paginas, ['Página 2 de 3'])).ok, `${r}: e mostra`);
  await n.ctx.close();
  const C = servidor();
  C.atrasos[`GET /contas-a-pagar/${CONTA(1)}`] = 1200;
  const c = await abrir(1280, { S: C });
  await c.page.getByRole('button', { name: /^Abrir: Distribuidora Exemplo,/ }).first().click();
  ok((await chega(painel(c.page, 'Conta a pagar'), ['Carregando a conta…'], 1000)).ok, `${r}: a gaveta diz que está carregando`);
  ok(await aparece(painel(c.page, 'Distribuidora Exemplo').locator('[data-conta="segurada"]')), `${r}: e depois mostra a conta`);
  await c.ctx.close();
}

// ── o layout nas 16 larguras ─────────────────────────────────────────────────────────────────────────────────────────
const PECAS = [
  { conta: 'Distribuidora Exemplo', foto: 'segurada', dialogos: [['Liberar e lançar', 'Liberar a conta segurada?', 'liberar'], ['Descartar', 'Descartar esta cobrança?'], ['Ver a foto', 'A foto da conta']] },
  { conta: 'Vigilância Sanitária', foto: 'orgao', dialogos: [['Descartar: é golpe', 'Descartar esta cobrança?', 'golpe'], ['Liberar e lançar', 'Liberar a conta segurada?'], ['Ver a mensagem', 'A mensagem']] },
  { conta: 'Ecad', foto: 'a-conferir', dialogos: [['Lançar', 'Lançar nas contas a pagar?', 'lancar']] },
  { conta: 'Hortifruti Modelo', dialogos: [['Cadastrar e lançar', 'Cadastrar o fornecedor e lançar?']] },
  { conta: 'Energia Alfa', foto: 'corte', dialogos: [['Dar baixa', 'Dar baixa com o PIN', 'baixa-pin'], ['Desfazer o lançamento', 'Desfazer o lançamento?'], ['Já paguei', 'Anotar que você já pagou?']] },
  { conta: 'Bebidas Modelo', foto: 'esperando', dialogos: [['Dar baixa pelo extrato', 'Dar baixa pelo extrato?'], ['Desfazer o "já paguei"', 'Desfazer o "já paguei"?'], ['Dar baixa com o PIN', 'Dar baixa com o PIN']] },
  { conta: 'Gráfica Exemplo', dialogos: [['Desfazer a baixa', 'Desfazer a baixa?']] },
  { conta: 'Gelo Exemplo', dialogos: [['Ver o comprovante', 'O comprovante']] },
];

/** O telefone para o qual a pessoa vai ligar fica numa linha só: partido no hífen, ele se lê errado. */
const telefonesPartidos = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    for (const raiz of document.querySelectorAll(s)) {
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        if (!t.parentElement?.getClientRects().length || t.parentElement.closest('.sr-only')) continue;
        for (const m of t.textContent.matchAll(/\(\d{2}\) \d{4,5}-\d{4}/g)) {
          const r = document.createRange();
          r.setStart(t, m.index);
          r.setEnd(t, m.index + m[0].length);
          const tops = [...r.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top));
          if (new Set(tops).size > 1) achados.push(`telefone partido em "${t.textContent.trim().slice(0, 60)}"`);
        }
      }
    }
    return [...new Set(achados)];
  }, sel);

async function oLayout({ abrir, ok, foto, larguras }) {
  /** Nada rola para o lado, nada vaza, nada esmagado e a data cabe — com a peça de verdade na tela (ERR-347). */
  const conferir = async (page, rotulo, sel, peca) => {
    if (peca) ok(await peca.isVisible(), `${rotulo}: aberta`);
    const largo = await medir(page);
    const curto = await esmagados(page, sel);
    const data = await camposCortados(page, `:is(${sel})`);
    const achados = [...largo, ...curto, ...data, ...(await telefonesPartidos(page, sel))];
    ok(!achados.length, `${rotulo}: nada rola para o lado, vaza, esmaga ou corta${achados.length ? ` — ${achados.slice(0, 5).join('; ')}` : ''}`);
  };
  const guardar = async (page, w, nome) => FOTOS.includes(w) && page.screenshot({ path: foto(`${nome}-${w}.png`) }).catch(() => {});

  const naLargura = async (w) => {
    const { ctx, page, S, erros } = await abrir(w);
    await chega(resumo(page), ['10 contas']);
    await chega(quadro(page, 'O que paga primeiro'), ['Luz · Energia Alfa']);
    await chega(quadro(page, 'Contas de todo mês que ainda não chegaram'), ['Água · Loja Avenida Principal']);
    await page.locator('main summary', { hasText: 'O que cada situação quer dizer' }).click();
    await conferir(page, `${w}px a lista`, 'main');
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`lista-${w}.png`), fullPage: true }).catch(() => {});

    for (const x of PECAS) {
      const g = await abrirConta(page, x.conta);
      await conferir(page, `${w}px gaveta de ${x.conta}`, PAINEIS, g);
      if (x.foto) await guardar(page, w, `gaveta-${x.foto}`);
      const pagar = (await rotulos(page, PAINEIS)).filter((t) => /^pagar\b/i.test(t));
      ok(!pagar.length, `${w}px gaveta de ${x.conta}: nenhum botão diz "Pagar"`);
      for (const [toque, titulo, nome] of x.dialogos) {
        await botao(g, toque).click();
        const d = painel(page, titulo);
        await aparece(d);
        // o bloco do PIN chega depois da leitura dele
        if (await d.locator('input[id$="-pin"], [role="status"]').count()) await d.locator('[data-frase-secreta]').waitFor({ timeout: 3000 }).catch(() => {});
        await conferir(page, `${w}px ${titulo}`, PAINEIS, d);
        if (nome) await guardar(page, w, `dialogo-${nome}`);
        await page.keyboard.press('Escape');
        ok((await some(d)) && (await g.isVisible()), `${w}px ${titulo}: Esc fecha só o diálogo`);
      }
      await page.keyboard.press('Escape');
      await some(g);
    }

    // enviar boleto e lançar à mão
    for (const [toque, nome] of [['Enviar boleto', 'enviar-boleto'], ['Lançar à mão', 'lancar-a-mao']]) {
      await botao(page.locator('main'), toque).first().click();
      const g = painel(page, toque);
      await aparece(g.locator('[data-frase-secreta]'));
      await g.locator('#conta-linha').fill(LINHA_BOA.replace(/(\d{5})(?=\d)/g, '$1 '));
      await g.locator('#conta-valor').fill('123456789');
      await g.locator('#conta-vencimento').fill('2026-12-28');
      await conferir(page, `${w}px ${toque}`, PAINEIS, g);
      await guardar(page, w, nome);
      await page.keyboard.press('Escape');
      await some(g);
    }
    const tirar = quadro(page, 'Contas de todo mês que ainda não chegaram');
    await botao(tirar, 'Não vem mais: Luz · Loja Centro').click();
    await conferir(page, `${w}px "Não vem mais"`, PAINEIS, painel(page, 'Tirar a luz da Loja Centro das contas de todo mês?'));
    await page.keyboard.press('Escape');

    // os ajustes
    await botao(page.locator('main'), 'Ajustes').click();
    await aparece(page.locator('main').getByRole('switch', { name: 'Entra sozinho na lista, num caso só' }));
    await chega(page.locator('main'), ['Condomínio Exemplo', 'Ainda não sei: aprendo com as contas que chegarem']);
    await conferir(page, `${w}px ajustes`, 'main');
    if (FOTOS.includes(w)) await page.screenshot({ path: foto(`ajustes-${w}.png`), fullPage: true }).catch(() => {});
    for (const [toque, titulo] of [
      ['＋ Incluir quem cobra', 'Incluir quem cobra'], ['Mudar: Condomínio Exemplo', 'Mudar: Condomínio Exemplo'], ['＋ Incluir conta de todo mês', 'Incluir conta de todo mês'], ['Mudar: Luz, Loja Centro', 'Mudar: Luz · Loja Centro'],
      ['Tirar: Contador, Loja Centro', 'Tirar "Contador" da Loja Centro das contas de todo mês?'],
    ]) {
      await botao(page.locator('main'), toque).click();
      const d = painel(page, titulo);
      await aparece(d);
      await conferir(page, `${w}px ${titulo}`, PAINEIS, d);
      await page.keyboard.press('Escape');
      await some(d);
    }
    ok(!S.envios.filter((e) => !e.rota.endsWith('/abrir-foto')).length, `${w}px: abrir e fechar não grava nada — ${S.envios.map((e) => e.rota).filter((x) => !x.endsWith('/abrir-foto')).join(' | ')}`);
    ok(!erros.length, `${w}px: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    await ctx.close();

    // o gerente sem valores e quem não criou o PIN
    const G = await abrir(w, { S: doGerente({ veValores: false, pin: 'criar' }), token: GERENTE_SEM_VALORES });
    await chega(resumo(G.page), ['6 contas']);
    await conferir(G.page, `${w}px gerente`, 'main');
    let g = await abrirConta(G.page, 'Distribuidora Exemplo');
    await conferir(G.page, `${w}px gerente, a segurada`, PAINEIS, g);
    await guardar(G.page, w, 'gerente-segurada');
    await G.page.keyboard.press('Escape');
    await some(g);
    g = await abrirConta(G.page, 'Ecad');
    await botao(g, 'Lançar com o PIN').click();
    const d = painel(G.page, 'Lançar nas contas a pagar?');
    await aparece(d.locator('[data-crie-o-pin]'));
    await conferir(G.page, `${w}px sem PIN`, PAINEIS, d);
    await botao(d, 'Criar o PIN de aprovação').click();
    await conferir(G.page, `${w}px criar o PIN`, PAINEIS, painel(G.page, 'Criar o PIN de aprovação'));
    ok(!G.erros.length, `${w}px gerente: sem erro na página${G.erros.length ? ` — ${umaLinha(G.erros[0])}` : ''}`);
    await G.ctx.close();

    // o fornecedor
    const F = await abrirFornecedores(abrir, w);
    await aparece(botao(F.page.locator('main'), 'Como ele recebe: Distribuidora Exemplo'));
    await conferir(F.page, `${w}px fornecedores`, 'main');
    await botao(F.page.locator('main'), 'Como ele recebe: Distribuidora Exemplo').click();
    const f = painel(F.page, 'Distribuidora Exemplo');
    await aparece(f.locator('[data-como-recebe]'));
    await conferir(F.page, `${w}px como ele recebe`, PAINEIS, f);
    await guardar(F.page, w, 'como-ele-recebe');
    for (const [titulo, nome] of [['Mudar como ele recebe', 'mudar-como-recebe'], ['Mudar o telefone ou o e-mail', 'mudar-contato']]) {
      await botao(f, titulo).click();
      const m = painel(F.page, titulo);
      await aparece(m.locator('[data-frase-secreta]'));
      await conferir(F.page, `${w}px ${titulo}`, PAINEIS, m);
      await guardar(F.page, w, nome);
      await F.page.keyboard.press('Escape');
      ok((await some(m)) && (await f.isVisible()), `${w}px ${titulo}: Esc fecha só o diálogo`);
    }
    ok(!F.erros.length, `${w}px fornecedor: sem erro na página${F.erros.length ? ` — ${umaLinha(F.erros[0])}` : ''}`);
    await F.ctx.close();

    // vazia, sem extrato e com erro
    const V = servidor({ vazia: true, extrato: { ate: null, semExtrato: ['Loja Centro', 'Loja Avenida Principal'] } });
    const v = await abrir(w, { S: V });
    await chega(v.page.locator('main'), ['Nenhuma conta a pagar']);
    await conferir(v.page, `${w}px vazia`, 'main');
    V.falhas.push({ rota: 'GET /contas-a-pagar', status: 500 });
    await v.page.goto(v.page.url());
    await aparece(v.page.getByText('Não consegui abrir as contas agora.').first());
    await conferir(v.page, `${w}px com erro`, 'main');
    await v.ctx.close();
  };
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}px: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));

  // trocar de largura com o diálogo aberto não o fecha (ERR-347)
  const { ctx, page, erros } = await abrir(1440);
  const g = await abrirConta(page, 'Distribuidora Exemplo');
  await botao(g, 'Liberar e lançar').click();
  const d = painel(page, 'Liberar a conta segurada?');
  await aparece(d);
  await d.locator('#liberar-motivo').fill('Confirmei com a Dona Lia por telefone');
  for (const w of [375, 1440, 320]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(250);
    ok((await d.isVisible()) && (await d.locator('#liberar-motivo').inputValue()).startsWith('Confirmei'), `de 1440 para ${w}px: o diálogo continua aberto, com o que foi digitado`);
  }
  ok(!erros.length, 'trocar de largura: sem erro na página');
  await ctx.close();
}

export default async function roteiroContasAPagar({ nav, base, ok, foto, larguras }) {
  /** Abre a página com a API simulada e o relógio parado no dia do exemplo. `S` guarda o que a tela pediu. */
  async function abrir(w, { S = servidor(), token = PRESIDENTE, caminho = '/financeiro', espera = '#contas-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    // Com a loja já escolhida, como o aparelho depois do primeiro acesso: sem ela, o seletor grava a matriz e RECARREGA a página,
    // e o primeiro toque do roteiro se perde (ERR-1934).
    await ctx.addInitScript(
      ([jwt, loja]) => {
        localStorage.setItem('regen_token', jwt);
        localStorage.setItem('regen_unidade_atual', loja);
      },
      [token, CENTRO],
    );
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
  const pecas = { abrir, ok, foto, larguras };
  // O bloco que para vira falha dele e não esconde os outros.
  for (const bloco of [aLista, aSegurada, lancarEDescartar, oPagamento, noMeio, semPin, mandarContas, osAjustes, oFornecedor, oGerente, aPorta, oLayout]) {
    await bloco(pecas).catch((e) => ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}
