// Roteiro de tela — CANCELAMENTOS PARA CONTESTAR (mig 661 — `mockups/regem-lojas-nos-aplicativos.html`, AP-8 a AP-11 e AP-15): Atendimento ›
// "Cancelamentos para contestar", o item dele no "Mais" do Atendimento e o aviso antes de aceitar um acordo do iFood. As respostas são as do
// servidor (`cancelamentos-para-contestar-simulada.mjs`), e as datas saem delas.
//
//  • Em cada largura, com CADA peça ABERTA: a página do desenho, a gaveta dos onze pedidos, os cinco diálogos, a do gerente, os nomes compridos
//    com milhões, nenhum cancelamento, a leitura que falhou, a parte que não está aberta e a disputa em Atendimento — sem barra para o lado, nada
//    fora da janela, nenhum texto vazando, esmagado nem valor partido; o Esc fecha só o de cima.
//  • Numa largura: a história de um pedido do texto copiado até o dinheiro de volta; o corpo de cada envio, campo a campo (V100, V158), no pedido
//    certo e com a versão que a pessoa viu (V141); o que mudou no meio, o prazo que venceu, a falha de dentro sem a frase dela e a resposta que se
//    perdeu (V37, V142); o pedido que vem do aviso do Mister; os filtros; e o gerente sem nenhum valor.
//  • Nada daqui fala com o iFood nem com a 99: qualquer envio fora das rotas da parte reprova.
import { umaLinha } from './comum.mjs';
import { ate, avisou, botao, focoEm, painel, PAINEIS, semAvisos, sumiu } from './medidas.mjs';
import { ABRIR, CONTESTEI, daLinha, deQuais, DESFAZER, envios, LARGAR, LIGADO, MOTIVO, palco, QUADRO, R, RESPONDEU, segurar, servidor, tocar, vezes, VOLTOU, voltouAAba } from './cancelamentos-para-contestar-simulada.mjs';

const DESENHO = R['quadro · presidente'];
const DO_GERENTE = R['quadro · gerente'];
const GRANDE = R['compridos · quadro'];
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const SEM_RESPOSTA = 'Não consegui falar com o Regem. Toque de novo: o que já foi guardado não se repete.';
const NAO_ABRIU = 'Não consegui abrir os cancelamentos agora. Nada mudou.';
const DINHEIRO = /R\$|\d,\d\d/;

const daGavetaDe = (n) => R[`gaveta · ${n}`];
const passo = (nome) => R[nome].resposta;
/** Tudo o que o servidor escreveu para a gaveta, menos o texto, que está num campo. */
const escritoNa = (g) => [
  g.sub, g.topo.titulo, g.topo.texto, g.porque.titulo, g.porque.texto, ...g.andamento.flat(), ...(g.prova.length ? ['A prova, pelo que o Regem gravou'] : []), ...g.prova.flat(),
  ...(g.passos ? [g.passos.titulo, ...g.passos.itens, ...(g.passos.dica ? [g.passos.dica] : [])] : []), ...g.botoes.map((b) => b.rotulo),
];
const escritoNoQuadro = (q) => [
  q.titulo, ...(q.faixa ? [q.faixa.titulo, q.faixa.texto] : []), 'O que pede você', ...q.pedem.flatMap((p) => [p.titulo, p.texto, ...(p.valor ? [p.valor] : [])]), ...(q.aoTodo ? [q.aoTodo] : []), 'Em 90 dias', ...q.soma.flatMap((s) => [s.rotulo, s.valor]),
  'Os cancelamentos', ...q.linhas.flatMap((l) => [l.numero, l.cancelado, l.motivo, l.prazo.texto, ...(l.prazo.nota ? [l.prazo.nota] : []), l.chip.texto, ...(l.valor ? [l.valor] : [])]),
];

export default async function roteiroDosCancelamentos({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const lista = (main) => main.locator('section[aria-labelledby="cancelamentos-lista"]');
  // Em Atendimento, a parte é um item do "⋮ Mais". O ponto do botão diz que algo ali dentro pede a pessoa, sem abrir o menu.
  const oMais = (page) => page.locator('#bt-mais-atendimento');
  const oMenu = (page) => page.getByRole('menu', { name: 'Mais ações do atendimento', exact: true });
  const oItem = (page) => oMenu(page).getByRole('menuitem', { name: /^Cancelamentos para contestar/ });
  const pedeAPessoa = (page) => oMais(page).locator('[data-pede-a-pessoa]');
  const abrirOMais = async (page) => {
    await oMais(page).click();
    await oMenu(page).waitFor({ timeout: 8000 });
  };
  const fecharOMais = async (page) => {
    await page.keyboard.press('Escape');
    await oMenu(page).waitFor({ state: 'detached', timeout: 8000 });
  };
  const linhas = (main) => lista(main).getByRole('button', { name: /^Abrir: pedido / });
  const abrirLinha = (main, numero) => botao(lista(main), `Abrir: pedido ${numero}`);
  const quantas = (main, n) => ate(async () => (await linhas(main).count()) === n);
  const oTexto = (g) => g.locator('#cancelamento-texto');
  const valorDe = (campo, v) => ate(async () => (await campo.inputValue()) === v);
  const desligado = (b) => ate(() => b.isDisabled());
  const nenhumPainel = (page) => sumiu(page.locator(PAINEIS));
  /** Da lista até a gaveta do pedido, com ela carregada. */
  async function abrirGaveta({ page, main }, numero) {
    await tocar(abrirLinha(main, numero));
    const g = painel(page, `Pedido ${numero}`);
    await g.waitFor({ timeout: 8000 });
    return g;
  }
  /** Da gaveta até o diálogo, pelo botão dela. */
  async function ateODialogo(t, numero, rotulo, nome) {
    const g = await abrirGaveta(t, numero);
    await botao(g, rotulo).click();
    const d = painel(t.page, nome);
    await d.waitFor({ timeout: 8000 });
    return { g, d };
  }

  // ───────────────────────────────────────────── o que o servidor manda ao gerente ─────────────
  ok(!/R\$/.test(JSON.stringify([DO_GERENTE, ...['2207', '4801', '4840'].map((n) => R[`gaveta · do gerente · ${n}`])])), 'o que o servidor manda ao gerente não tem nenhum valor em reais, nem no texto para copiar');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    await parte(async () => {
      const t = await abrir(w);
      const { page, main } = t;
      await mostra(main, [...escritoNoQuadro(DESENHO), 'Na hora da disputa', 'Aceitar o acordo', 'Recusar', 'Este aviso aparece em Atendimento, antes do botão de aceitar.'], `${w}: a página com o que pede você, a conta dos 90 dias e a lista`);
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label="Os cancelamentos, com o motivo e o prazo para contestar"]').count();
        tabela = await main.locator('table caption', { hasText: 'Os cancelamentos, com o motivo e o prazo para contestar' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      await conferir(page, `${w}: a página`, page.locator('#cancelamentos-titulo'), 'main');
      await tirar(page, w, 'pagina', w < 700 ? 4600 : 1700);

      // a gaveta de cada pedido, com tudo o que o servidor escreveu; e os diálogos por cima dela
      let g, d;
      const gaveta = async (n) => {
        g = await abrirPainel(page, abrirLinha(main, n), `Pedido ${n}`, `${w}: a gaveta do ${n}`, escritoNa(daGavetaDe(n)));
        const texto = daGavetaDe(n).texto;
        if (texto === null) ok(!(await oTexto(g).count()), `${w}: o ${n} não tem texto para copiar`);
        else ok(await valorDe(oTexto(g), texto), `${w}: o texto do ${n} é o do servidor`);
      };
      const fecharAGaveta = (n) => esc(page, g, null, `${w}: a gaveta do ${n}`);
      const porCima = async (rotulo, nome, trechos) => (d = await abrirPainel(page, botao(g, rotulo), nome, `${w}: "${nome}"`, trechos));
      for (const n of ['2207', '4821', '4833', '4790', '4702', '4840', '4812', '4770']) {
        await gaveta(n);
        await fecharAGaveta(n);
      }
      await gaveta('4755');
      await tirar(page, w, 'gaveta', w < 700 ? 1900 : 1300);
      await porCima('Já contestei', 'Contestei o 4755', ['Contestei em', 'Número do protocolo, se tiver', daGavetaDe('4755').aoContestar]);
      await tirar(page, w, 'contestei');
      await esc(page, d, g, `${w}: o "Já contestei"`);
      await porCima('Deixar para lá', 'Deixar o 4755 para lá?', [daGavetaDe('4755').aoLargar]);
      await esc(page, d, g, `${w}: o "Deixar para lá"`);
      await fecharAGaveta('4755');

      await gaveta('4861');
      await tirar(page, w, 'sem-motivo', w < 700 ? 1300 : 1000);
      await porCima('Já olhei o motivo', 'O motivo do 4861', ['O que o iFood diz?', ...daGavetaDe('4861').motivos.map((m) => m.nome)]);
      await esc(page, d, g, `${w}: o motivo`);
      await fecharAGaveta('4861');

      await gaveta('4801');
      await porCima('O iFood respondeu', 'O que o iFood respondeu?', ['A resposta', 'Aceitou', daGavetaDe('4801').aoAceitar, 'Não aceitou', 'Guardo o motivo, para as próximas.']);
      await d.getByRole('radio', { name: /^Não aceitou/ }).click();
      await mostra(d, ['O motivo, se o iFood disse'], `${w}: o "Não aceitou" pede o motivo`);
      await conferir(page, `${w}: a resposta com o motivo`, d.locator('#cancelamento-resposta-motivo'));
      await tirar(page, w, 'respondeu');
      await esc(page, d, g, `${w}: a resposta`);
      await fecharAGaveta('4801');
      await fim(t, `${w}: a página do presidente`);
    });

    await parte(async () => {
      // o iFood aceitou, e falta o dinheiro
      const aceito = R['respondeu · o 4833, aceitou'];
      const S = servidor({ quadro: aceito.quadro });
      S.gavetas[aceito.resposta.gaveta.id] = aceito.resposta.gaveta;
      const t = await abrir(w, { S });
      const g = await abrirPainel(t.page, abrirLinha(t.main, '4833'), 'Pedido 4833', `${w}: a gaveta do que o iFood aceitou`, escritoNa(aceito.resposta.gaveta));
      const d = await abrirPainel(t.page, botao(g, 'O dinheiro voltou'), 'O dinheiro do 4833 voltou', `${w}: "O dinheiro voltou"`, ['Voltou em', 'Entra na conta dos 90 dias.']);
      await esc(t.page, d, g, `${w}: o "O dinheiro voltou"`);
      await fim(t, `${w}: o que o iFood aceitou`);
    });

    await parte(async () => {
      // nomes compridos, números do iFood e da 99 inteiros e milhões
      const S = servidor({ quadro: GRANDE });
      for (const nome of ['compridos · gaveta', 'compridos · gaveta que não aceitou']) S.gavetas[R[nome].id] = R[nome];
      const t = await abrir(w, { S });
      await mostra(t.main, escritoNoQuadro(GRANDE), `${w}: a página com nomes compridos e milhões`);
      await conferir(t.page, `${w}: nomes compridos e milhões`, t.page.locator('#cancelamentos-titulo'), 'main');
      await tirar(t.page, w, 'compridos', w < 700 ? 5200 : 1900);
      for (const nome of ['compridos · gaveta', 'compridos · gaveta que não aceitou']) {
        const { numero } = R[nome];
        const g = await abrirPainel(t.page, abrirLinha(t.main, numero), `Pedido ${numero}`, `${w}: a gaveta do ${numero}`, escritoNa(R[nome]));
        if (nome === 'compridos · gaveta') {
          const d = await abrirPainel(t.page, botao(g, 'Já contestei'), `Contestei o ${numero}`, `${w}: "Contestei o ${numero}"`, ['Contestei em']);
          await esc(t.page, d, g, `${w}: o diálogo do número comprido`);
        }
        await esc(t.page, g, null, `${w}: a gaveta do ${numero}`);
      }
      await fim(t, `${w}: nomes compridos`);
    });

    await parte(async () => {
      // o gerente: só a loja dele, e nenhum valor
      const S = servidor({ quem: 'gerente', ligado: R['disponível · gerente'], quadro: DO_GERENTE });
      for (const n of ['2207', '4801', '4840']) S.gavetas[daLinha(n).id] = R[`gaveta · do gerente · ${n}`];
      const t = await abrir(w, { S });
      await mostra(t.main, [...escritoNoQuadro(DO_GERENTE), 'Com o presidente'], `${w}: a página do gerente`);
      await semOTrecho(t.main, 'Loja Norte', `${w}: a outra loja não aparece para o gerente`);
      ok(!DINHEIRO.test((await t.main.textContent()) ?? ''), `${w}: nenhum valor na página do gerente`);
      await conferir(t.page, `${w}: a página do gerente`, t.page.locator('#cancelamentos-titulo'), 'main');
      const g = await abrirPainel(t.page, abrirLinha(t.main, '2207'), 'Pedido 2207', `${w}: a gaveta do gerente`, escritoNa(R['gaveta · do gerente · 2207']));
      ok(!DINHEIRO.test(`${await g.textContent()} ${await oTexto(g).inputValue()}`), `${w}: nem na gaveta, nem no texto para copiar`);
      await tirar(t.page, w, 'gerente', w < 700 ? 1900 : 1200);
      await esc(t.page, g, null, `${w}: a gaveta do gerente`);
      await fim(t, `${w}: o gerente`);
    });

    await parte(async () => {
      const vazia = await abrir(w, { S: servidor({ quadro: R['quadro · nenhum'] }) });
      await mostra(vazia.main, ['Nenhum cancelamento para contestar', 'Quando o iFood ou a 99 cancelar um pedido sem pagar a loja, ele aparece aqui com o prazo.'], `${w}: nenhum cancelamento`);
      ok(!(await lista(vazia.main).count()), `${w}: e nenhuma lista vazia`);
      await conferir(vazia.page, `${w}: nenhum cancelamento`, vazia.page.locator('#cancelamentos-titulo'), 'main');
      await fim(vazia, `${w}: nenhum cancelamento`);

      const falhou = await abrir(w, { S: servidor({ proximas: { [QUADRO]: [FALHA] } }), espera: 'main [role="alert"]' });
      await mostra(falhou.main, [NAO_ABRIU, 'Tentar de novo'], `${w}: a leitura que falhou`);
      await conferir(falhou.page, `${w}: a leitura que falhou`, falhou.main.locator('[role="alert"]'), 'main');
      await fim(falhou, `${w}: a leitura que falhou`);

      const fechada = await abrir(w, { S: servidor({ ligado: R['disponível · desligada'] }), espera: 'main h2' });
      await mostra(fechada.main, ['Esta parte não está aberta aqui', 'Ela é do presidente e do gerente, e ainda pode não estar ligada nesta empresa.'], `${w}: a parte que não está aberta`);
      ok(await fechada.page.getByRole('link', { name: 'Voltar ao Atendimento', exact: true }).isVisible(), `${w}: com o caminho de volta`);
      ok(!vezes(fechada.S, QUADRO), `${w}: e a lista nem é pedida`);
      await conferir(fechada.page, `${w}: a parte que não está aberta`, fechada.main.locator('h2').first(), 'main');
      await fim(fechada, `${w}: a parte que não está aberta`);
    });

    await parte(async () => {
      // Atendimento: o item do "Mais" com a conta e, na disputa, o aviso antes de aceitar
      const t = await abrir(w, { S: servidor({ disputa: 'PROPOSED_AMOUNT_REFUND' }), caminho: '/atendimento', espera: '[data-nivel="1"]' });
      const { page } = t;
      ok(await ate(() => pedeAPessoa(page).isVisible()), `${w}: o "Mais" do Atendimento mostra que algo pede a pessoa`);
      await abrirOMais(page);
      ok(await oMenu(page).getByRole('menuitem', { name: 'Cancelamentos para contestar: 5 pedem você', exact: true }).isVisible(), `${w}: e o item diz quantos pedem alguém`);
      await conferir(page, `${w}: o "Mais" com os cancelamentos`, oItem(page), '[role="menu"]');
      await fecharOMais(page);
      await page.getByRole('button', { name: /Joana R\./ }).first().click();
      const aviso = page.getByRole('note', { name: 'Antes de aceitar um acordo', exact: true });
      await mostra(aviso, ['Aceitar o acordo', 'Você paga a parte combinada, e acabou. Não dá para contestar depois.', 'Recusar', 'Se ele cancelar sem pagar, você tem 7 dias para contestar.'], `${w}: o aviso antes de aceitar`);
      const [doAviso, doBotao] = [await aviso.boundingBox(), await botao(page, 'Aceitar o pedido do cliente').boundingBox()];
      ok(doAviso && doBotao && doAviso.y + doAviso.height <= doBotao.y + 1, `${w}: ele vem antes do botão de aceitar`);
      await aviso.scrollIntoViewIfNeeded();
      await conferir(page, `${w}: a disputa com o aviso`, aviso, 'main, [role="dialog"]');
      await tirar(page, w, 'disputa');
      await fim(t, `${w}: o Atendimento`);
    });
  }

  // ───────────────────────────────────────────── numa largura: ler, reler e a parte que não existe ─────────────
  await parte(async () => {
    const S = servidor({ proximas: { [LIGADO]: [FALHA], [QUADRO]: [FALHA] } });
    const t = await abrir(1280, { S, espera: 'main [role="alert"]' });
    const { page, main } = t;
    await mostra(main, [NAO_ABRIU], 'sem saber se a parte existe, a página diz que não conseguiu abrir');
    await semOTrecho(main, 'Esta parte não está aberta aqui', 'e não diz que ela não está ligada');
    await botao(main, 'Tentar de novo').click();
    ok(await ate(() => vezes(S, QUADRO) === 1), 'tentar de novo pergunta outra vez e lê a lista');
    await mostra(main, [NAO_ABRIU], 'a lista que falhou também é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    const soltar = segurar(S, QUADRO);
    await botao(main, 'Tentar de novo').click();
    soltar();
    ok(await quantas(main, 11), 'e tentar de novo traz a lista');

    // a releitura que falha guarda o que já estava na tela
    S.proximas[QUADRO] = [FALHA];
    await voltouAAba(page);
    await mostra(main, ['A tela é a da leitura de antes.'], 'a releitura que falhou é dita');
    ok(await quantas(main, 11), 'e a lista de antes continua');
    S.quadro = R['quadro · amanhã'];
    await voltouAAba(page);
    await mostra(main, ['O pedido 4755 vence hoje', 'O iFood respondeu o 4801?', 'Você contestou em 09/01'], 'na volta à aba, a leitura nova: o dia virou, e ele pergunta do que já devia ter resposta');
    ok(await sumiu(main.getByText('A tela é a da leitura de antes.')), 'e o aviso sai');
    await botao(main, 'Ver: O iFood respondeu o 4801?').click();
    ok(await ate(() => painel(page, 'Pedido 4801').isVisible()), 'a pergunta abre o pedido dela');
    await fim(t, 'ler e reler');

    const lendo = servidor();
    const solta = segurar(lendo, QUADRO);
    const u = await abrir(1280, { S: lendo, espera: 'main [aria-busy="true"]' });
    await mostra(u.main, ['Carregando os cancelamentos'], 'enquanto lê, a página diz que está carregando');
    await semOTrecho(u.main, 'Nenhum cancelamento', 'e não diz que não há nenhum');
    solta();
    ok(await quantas(u.main, 11), 'e a lista vem');
    await fim(u, 'carregando');

    const atende = await abrir(1280, { S: servidor({ quem: 'equipe', ligado: R['disponível · quem atende'] }), espera: 'main h2' });
    await mostra(atende.main, ['Esta parte não está aberta aqui'], 'quem só atende não tem a parte');
    ok(!vezes(atende.S, QUADRO), 'e a tela nem pede a lista');
    await fim(atende, 'quem só atende');
  });

  // ───────────────────────────────────────────── a história de um pedido, do texto ao dinheiro de volta ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    const [ID, ANTES] = [daLinha('4833').id, daGavetaDe('4833')];
    const g = await abrirGaveta(t, '4833');
    const mudado = `${ANTES.texto}\n\nSegue a foto da comanda.`;
    await oTexto(g).fill(mudado);
    await botao(g, 'Copiar o texto').click();
    ok(await avisou(page, 'Texto copiado.'), 'copiar diz que copiou');
    await foi(await page.evaluate(() => window.copiado), mudado, 'e o que foi copiado é o texto que a pessoa mudou');
    ok(!S.envios.length, 'mudar e copiar o texto não manda nada a lugar nenhum');
    await semAvisos(page);

    S.proximas[CONTESTEI] = ['contestei · o 4833'];
    await botao(g, 'Já contestei').click();
    let d = painel(page, 'Contestei o 4833');
    ok(await valorDe(d.locator('#cancelamento-contestei-em'), ANTES.contestarAte), 'o dia vem com hoje');
    await d.locator('#cancelamento-contestei-em').fill('2027-01-12');
    ok(await desligado(botao(d, 'Guardar')), 'o dia que ainda não chegou não se guarda');
    await d.locator('#cancelamento-contestei-em').fill(ANTES.contestarAte);
    const soltar = segurar(S, CONTESTEI);
    await botao(d, 'Guardar').click();
    ok(await desligado(botao(d, 'Um instante…')), 'enquanto guarda, o botão espera');
    soltar();
    ok(await sumiu(d), 'guardado, o diálogo fecha');
    ok(await avisou(page, passo('contestei · o 4833').frase), 'com a frase do servidor');
    await foi(() => envios(S, CONTESTEI), [{ dia: ANTES.contestarAte, versao: ANTES.versao }], 'sem protocolo, ele não vai no pedido');
    await mostra(g, escritoNa(passo('contestei · o 4833').gaveta), 'a gaveta passa para "Em análise"');
    ok(!(await oTexto(g).count()), 'e o texto sai: já foi mandado');
    ok(await ate(() => vezes(S, QUADRO) === 2), 'a lista é lida de novo');
    await semAvisos(page);

    S.proximas[RESPONDEU] = ['respondeu · o 4833, aceitou'];
    await botao(g, 'O iFood respondeu').click();
    d = painel(page, 'O que o iFood respondeu?');
    ok(await desligado(botao(d, 'Guardar')), 'sem dizer a resposta, nada se guarda');
    await d.getByRole('radio', { name: /^Não aceitou/ }).click();
    await d.locator('#cancelamento-resposta-motivo').fill('Faltou a foto');
    await d.getByRole('radio', { name: /^Aceitou/ }).click();
    ok(await sumiu(d.locator('#cancelamento-resposta-motivo')), 'quem muda para "Aceitou" não vê mais o motivo');
    await botao(d, 'Guardar').click();
    ok(await sumiu(d), 'a resposta foi guardada');
    await foi(() => envios(S, RESPONDEU), [{ resposta: 'aceitou', versao: 1 }], 'e o motivo que ficou para trás não vai junto');
    await mostra(g, ['Volta em até 48 horas depois do aceite'], 'a gaveta espera o dinheiro');
    await semAvisos(page);

    S.proximas[VOLTOU] = ['voltou · o 4833'];
    await botao(g, 'O dinheiro voltou').click();
    d = painel(page, 'O dinheiro do 4833 voltou');
    await botao(d, 'Guardar').click();
    ok(await sumiu(d), 'o dinheiro foi anotado');
    await foi(() => envios(S, VOLTOU), [{ dia: ANTES.hoje, versao: 2 }], 'com o dia de hoje');
    await mostra(g, escritoNa(passo('voltou · o 4833').gaveta), 'a gaveta diz que o dinheiro voltou');
    await foi([...new Set([CONTESTEI, RESPONDEU, VOLTOU].flatMap((r) => deQuais(S, r)))], [ID], 'os três passos foram do mesmo pedido');
    await page.keyboard.press('Escape');
    await mostra(main, escritoNoQuadro(R['voltou · o 4833'].quadro), 'e a conta dos 90 dias já conta com ele');
    await fim(t, 'a história do 4833');
  });

  // ───────────────────────────────────────────── cada resposta que a pessoa dá, no corpo certo ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, S } = t;
    const fecha = async (g) => {
      await page.keyboard.press('Escape');
      await sumiu(g);
      await semAvisos(page);
    };
    // com o dia de ontem e o protocolo, e desfazer
    let { g, d } = await ateODialogo(t, '4755', 'Já contestei', 'Contestei o 4755');
    await d.locator('#cancelamento-contestei-em').fill('2027-01-10');
    await d.locator('#cancelamento-protocolo').fill('  778899 ');
    S.proximas[CONTESTEI] = ['contestei · o 4755'];
    await botao(d, 'Guardar').click();
    await foi(() => envios(S, CONTESTEI), [{ dia: '2027-01-10', protocolo: '778899', versao: 0 }], 'o dia e o protocolo vão como foram escritos, sem os espaços das pontas');
    await mostra(g, ['Protocolo', '778899'], 'e o protocolo aparece no andamento');
    S.proximas[DESFAZER] = ['desfazer · o 4755'];
    await botao(g, 'Não contestei').click();
    ok(await avisou(page, passo('desfazer · o 4755').frase), 'desfazer volta um passo');
    ok(await valorDe(oTexto(g), daGavetaDe('4755').texto), 'e o texto volta a estar lá');
    await fecha(g);

    // o iFood não aceitou, com o motivo
    ({ g, d } = await ateODialogo(t, '4801', 'O iFood respondeu', 'O que o iFood respondeu?'));
    await d.getByRole('radio', { name: /^Não aceitou/ }).click();
    await d.locator('#cancelamento-resposta-motivo').fill('Faltou a foto da entrega');
    S.proximas[RESPONDEU] = ['respondeu · o 4801, não aceitou'];
    await botao(d, 'Guardar').click();
    await foi(() => envios(S, RESPONDEU), [{ resposta: 'nao_aceitou', motivo: 'Faltou a foto da entrega', versao: daGavetaDe('4801').versao }], 'o "não aceitou" leva o motivo');
    await mostra(g, ['O iFood não aceitou', 'Faltou a foto da entrega'], 'que fica guardado na gaveta');
    await fecha(g);

    // deixar para lá, e voltar a pedir
    ({ g, d } = await ateODialogo(t, '4790', 'Deixar para lá', 'Deixar o 4790 para lá?'));
    S.proximas[LARGAR] = ['largar · o 4790'];
    await botao(d, 'Deixar para lá').click();
    await foi(() => envios(S, LARGAR), [{ versao: daGavetaDe('4790').versao }], 'deixar para lá leva só a versão');
    await mostra(lista(t.main), ['Deixado para lá'], 'ele continua na lista, com a marca');
    S.proximas[DESFAZER] = ['voltar a pedir · o 4790'];
    await botao(g, 'Voltar a pedir').click();
    ok(await sumiu(lista(t.main).getByText('Deixado para lá', { exact: true })), 'e volta a pedir quando a pessoa quer');
    await foi(() => envios(S, DESFAZER), [{ versao: 1 }, { versao: 1 }], 'desfazer também leva só a versão que estava na tela');
    await foi(deQuais(S, DESFAZER), [daLinha('4755').id, daLinha('4790').id], 'cada um no pedido dele');
    await fecha(g);

    // o botão cinza sai num toque; o motivo que o aviso não trouxe se diz
    g = await abrirGaveta(t, '4821');
    S.proximas[MOTIVO] = ['cinza · o 4821'];
    await botao(g, 'O botão está cinza').click();
    await mostra(g, ['O iFood não deixa contestar.'], 'o botão cinza tira o pedido do que pede alguém');
    await fecha(g);
    ({ g, d } = await ateODialogo(t, '4861', 'Já olhei o motivo', 'O motivo do 4861'));
    ok(await desligado(botao(d, 'Guardar')), 'sem escolher o motivo, nada se guarda');
    await d.getByRole('radio', { name: 'O entregador do iFood disse que a loja estava fechada', exact: true }).click();
    S.proximas[MOTIVO] = ['motivo · o 4861'];
    await botao(d, 'Guardar').click();
    await foi(() => envios(S, MOTIVO), [{ motivo: 'cinza', versao: daGavetaDe('4821').versao }, { motivo: 'logistica', versao: daGavetaDe('4861').versao }], 'o motivo vai pelo nome dele, com a versão');
    ok(await valorDe(oTexto(g), passo('motivo · o 4861').gaveta.texto), 'e o texto daquele motivo aparece pronto');
    await fim(t, 'cada resposta');
  });

  // ───────────────────────────────────────────── o que mudou no meio, o prazo que venceu, a falha e a resposta perdida ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, S } = t;
    const { g, d } = await ateODialogo(t, '4755', 'Já contestei', 'Contestei o 4755');
    const guardar = () => botao(d, 'Guardar').click();
    const doErro = d.getByRole('alert');

    S.proximas[CONTESTEI] = ['recusa · o prazo venceu', FALHA, 'queda', 'contestei · o 4755'];
    await guardar();
    await mostra(doErro, [R['recusa · o prazo venceu'].corpo.message], 'o prazo que venceu é dito no diálogo');
    await guardar();
    await mostra(doErro, [SEM_RESPOSTA], 'a falha de dentro diz que não se sabe');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase dela');
    await guardar();
    ok(await ate(() => vezes(S, CONTESTEI) === 3), 'a resposta que se perde no caminho');
    await mostra(doErro, [SEM_RESPOSTA], 'também não vira "guardado"');
    await guardar();
    ok(await sumiu(d), 'e tocar de novo guarda');
    await foi(envios(S, CONTESTEI), Array(4).fill({ dia: '2027-01-11', versao: 0 }), 'os quatro pedidos são o mesmo: a versão impede de guardar duas vezes');
    await semAvisos(page);

    // alguém mexeu enquanto a pessoa olhava
    const [lidas, gavetas] = [vezes(S, QUADRO), vezes(S, ABRIR)];
    S.proximas[DESFAZER] = ['recusa · mudou no meio'];
    S.gavetas = { ...S.gavetas, [daLinha('4755').id]: passo('desfazer · o 4755').gaveta };
    await botao(g, 'Não contestei').click();
    ok(await avisou(page, R['recusa · mudou no meio'].corpo.message), 'o que mudou no meio é dito');
    ok(await ate(() => vezes(S, QUADRO) === lidas + 1 && vezes(S, ABRIR) === gavetas + 1), 'e a gaveta e a lista são lidas de novo');
    await mostra(g, ['Dá para contestar até 12/01'], 'com o que está gravado agora');
    await semAvisos(page);

    // no diálogo, o que mudou no meio o fecha
    S.proximas[LARGAR] = ['recusa · mudou no meio'];
    await botao(g, 'Deixar para lá').click();
    const largar = painel(page, 'Deixar o 4755 para lá?');
    await botao(largar, 'Deixar para lá').click();
    ok((await sumiu(largar)) && (await g.isVisible()), 'no diálogo, ele fecha e a gaveta fica, para a pessoa conferir');
    // o erro de um passo sem diálogo aparece na gaveta, e não passa para o diálogo seguinte
    S.proximas[MOTIVO] = [FALHA];
    await botao(g, 'O botão está cinza').click();
    await mostra(g.getByRole('alert'), [SEM_RESPOSTA], 'a falha de um toque aparece na gaveta');
    await botao(g, 'Já contestei').click();
    ok(!(await painel(page, 'Contestei o 4755').getByRole('alert').count()), 'e não passa para o diálogo seguinte');
    await fim(t, 'o que não deu certo');
  });

  // ───────────────────────────────────────────── o aviso do Mister abre o pedido; os filtros ─────────────
  await parte(async () => {
    const [id, deOutro] = [daLinha('2207').id, '99999999-9999-4999-8999-999999999999'];
    const t = await abrir(1280, { caminho: `/atendimento/cancelamentos?pedido=${id}` });
    ok(await ate(() => painel(t.page, 'Pedido 2207').isVisible()), 'o endereço do aviso abre o pedido dele');
    ok(await ate(() => !new URL(t.page.url()).search), 'e sai do endereço, para o recarregar não abrir de novo');
    await t.page.keyboard.press('Escape');
    ok((await nenhumPainel(t.page)) && (await focoEm(t.page, 'cancelamentos-lista')), 'fechada a gaveta, o foco vai para a lista');
    await fim(t, 'o endereço do aviso');

    const u = await abrir(1280, { caminho: `/atendimento/cancelamentos?pedido=${deOutro}` });
    const g = painel(u.page, 'Cancelamento');
    await mostra(g, [R['recusa · não existe'].corpo.message, 'Tentar de novo'], 'o pedido que não é desta pessoa diz que não achou');
    await conferir(u.page, 'o pedido que não existe', g);
    await fim(u, 'o pedido de outra loja');
  });
  await parte(async () => {
    const t = await abrir(1280);
    const { main } = t;
    const fichas = async () => (await lista(main).getByRole('group', { name: 'Situação', exact: true }).getByRole('button').allTextContents()).map((x) => umaLinha(x)).join('|');
    const situacao = (nome) => lista(main).getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
    ok(await ate(async () => (await fichas()) === 'Todos 11|Dá para contestar 5|Olhe no aplicativo 1|Em análise 1|O dinheiro voltou 1|Não dá 3'), `as situações contadas (${await fichas()})`);
    await situacao(/^Não dá/).click();
    ok(await quantas(main, 3), 'a situação filtra');
    await situacao(/^Todos/).click();
    await lista(main).locator('#cancelamentos-canal').selectOption('99food');
    ok((await quantas(main, 1)) && (await abrirLinha(main, '2207').count()) === 1, 'o filtro do aplicativo deixa só o que é dele');
    await lista(main).locator('#cancelamentos-canal').selectOption('');
    await lista(main).locator('#cancelamentos-busca').fill('nao recebeu');
    ok((await quantas(main, 1)) && (await abrirLinha(main, '2207').count()) === 1, 'a busca acha pelo motivo, sem o acento');
    await lista(main).locator('#cancelamentos-busca').fill('47');
    ok(await quantas(main, 4), 'e pelo pedaço do número');
    await lista(main).locator('#cancelamentos-busca').fill('nada disso');
    await mostra(lista(main), ['Nenhum cancelamento com esse filtro'], 'a busca sem resultado diz');
    await botao(main, 'Limpar filtros').click();
    ok(await quantas(main, 11), 'e limpar traz tudo de volta');
    await fim(t, 'os filtros');
  });

  // ───────────────────────────────────────────── em Atendimento ─────────────
  await parte(async () => {
    const noAtendimento = (S) => abrir(1280, { S, caminho: '/atendimento', espera: '[data-nivel="1"]' });
    const oAviso = (page) => page.getByRole('note', { name: 'Antes de aceitar um acordo', exact: true });
    const abrirADisputa = async (page) => {
      await page.getByRole('button', { name: /Joana R\./ }).first().click();
      await botao(page, 'Aceitar o pedido do cliente').waitFor({ timeout: 8000 });
    };

    // o cancelamento do pedido inteiro
    const inteiro = await noAtendimento(servidor({ disputa: 'CANCELLATION' }));
    await abrirADisputa(inteiro.page);
    await mostra(oAviso(inteiro.page), ['O cliente recebe o valor de volta, e acabou. Não dá para contestar depois.'], 'no cancelamento do pedido inteiro, o aviso fala do valor todo');
    await abrirOMais(inteiro.page);
    await oItem(inteiro.page).click();
    ok(await ate(() => new URL(inteiro.page.url()).pathname === '/atendimento/cancelamentos'), 'o item leva à página');
    ok(await quantas(inteiro.main, 11), 'com a lista');
    await inteiro.page.getByRole('link', { name: 'Voltar ao Atendimento', exact: true }).click();
    ok(await ate(() => new URL(inteiro.page.url()).pathname === '/atendimento'), 'e de lá se volta ao Atendimento');
    await fim(inteiro, 'a disputa do pedido inteiro');

    // não conseguiu ler: diz, e nunca mostra zero
    const S = servidor({ disputa: 'CANCELLATION', proximas: { [LIGADO]: [FALHA] } });
    const semLer = await noAtendimento(S);
    const item = (nome) => oMenu(semLer.page).getByRole('menuitem', { name: `Cancelamentos para contestar: ${nome}`, exact: true });
    ok(await ate(() => vezes(S, LIGADO) >= 1), 'a tela perguntou pelos cancelamentos');
    await abrirOMais(semLer.page);
    ok(await ate(() => item('não consegui ler agora').isVisible()), 'sem conseguir ler, o item diz que não conseguiu');
    ok(!(await pedeAPessoa(semLer.page).count()), 'e o ponto do "Mais" não aparece por uma falha de leitura');
    await voltouAAba(semLer.page);
    ok(await ate(() => item('5 pedem você').isVisible()), 'e na volta à aba ele lê de novo');
    await fecharOMais(semLer.page);
    await fim(semLer, 'o item que não conseguiu ler');

    // quem só atende vê o aviso, e não tem o item
    const atende = await noAtendimento(servidor({ quem: 'equipe', ligado: R['disponível · quem atende'], disputa: 'CANCELLATION' }));
    await abrirADisputa(atende.page);
    ok(await ate(() => oAviso(atende.page).isVisible()), 'quem só atende vê o aviso antes de aceitar');
    await abrirOMais(atende.page);
    ok(!(await oItem(atende.page).count()), 'e não tem o item dos cancelamentos');
    await fecharOMais(atende.page);
    await fim(atende, 'quem só atende, na disputa');

    // desligada, o Atendimento é o de sempre
    const desligada = await noAtendimento(servidor({ ligado: R['disponível · desligada'], disputa: 'CANCELLATION' }));
    await abrirADisputa(desligada.page);
    ok(await ate(() => vezes(desligada.S, LIGADO) >= 1), 'a tela perguntou se a parte existe');
    await abrirOMais(desligada.page);
    ok(!(await oItem(desligada.page).count()) && !(await oAviso(desligada.page).count()), 'desligada, não aparecem o item nem o aviso');
    await fecharOMais(desligada.page);
    await fim(desligada, 'desligada, no Atendimento');
  });
}
