// Roteiro de tela — QUEM TEVE PROBLEMA, O REGISTRO DO MÊS E OS AJUSTES (mig 662 — `mockups/regem-avaliacoes-e-clientes.html`, fases RC3 e RC4):
// Atendimento › "Quem teve problema", Delivery › Avaliações › "Registro do mês" e Mister › Avisos e relatórios › "Avaliações e clientes". As
// respostas são as do servidor (`quem-teve-problema-simulada.mjs`). O dia do desenho é 14/01/2027.
//
//  • Em cada largura, com CADA peça ABERTA: a lista do desenho, a gaveta de cada situação, mandar com o PIN, trocar o brinde, não mandar, o que a
//    cozinha disse, a mensagem paga, o limite, os casos à parte, a que não saiu e a que o WhatsApp não confirmou, sem WhatsApp, sem limite, só o
//    presidente manda, a lista comprida, o gerente, o registro de cada mês com a gaveta de cada linha e o formulário, os ajustes com a barra e o
//    item do "Mais" em Atendimento — sem barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado.
//  • Numa largura: desligada, sem resposta e fora do formato; só a última leitura vale (V64); o corpo de cada envio, campo a campo (V100, V158); o
//    PIN errado e o por criar; a resposta que se perdeu, repetida com a mesma chave (V149); "mandada" só com o WhatsApp confirmando; o que mudou no
//    meio; a falha de dentro sem a frase dela (V37); o gerente sem valor nenhum em reais; e o que o cliente escreve é sempre citação.
import { alerta, ate, avisou, botao, camposCortados, dormir, esmagados, espacos, focoEm, igual, medir, painel, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';
import { umaLinha } from './comum.mjs';
import {
  AJUSTES, ANOTADA, ANOTAR, A_PARTE, AVALIACAO, BRINDES, CAMILA, CHEGOU, comATela, CONFERIR, CRIAR_O_PIN, deQuais, DIEGO, envios, ESPERAR, FALHA, HELENA, LIMITE, LOJAS, MANDAR, MODELO, MUDAR, NAO_MANDAR, O_PIN, OTAVIO, palco, PDF,
  PEDIR, PEDIR_FOTO, porId, PRISCILA, R, RAFAEL, REGISTRO, SALVAR, segurar, servidor, TELA, TIRAR, TITULO, TITULO_DO_MES, tocar, UM, vezes, VOLTAR_ATRAS, voltouAAba,
} from './quem-teve-problema-simulada.mjs';

const PIN = '730951';
const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const EM_REAIS = /R\$/;
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';
const [CENTRO] = LOJAS;
const { certo: VERA, ninguem: CAIO, naoMandar: BIA, jaGanhou: DAVI, vencida: LIA, comprida: COMPRIDA, semModelo: NINA } = A_PARTE;
const [JOANA, HUGO, RAUL] = ['Joana', 'Hugo', 'Raul'].map((n) => R[`por mandar · ${n}`]);
const ALICE = R['não confirmou · Alice'];
const A_PAGA_DELE = R['fechada · a paga com o gerente'];
const [PUDIM, REFRIGERANTE] = R.brindes.itens;

/** O nome do botão conserva o espaço que não quebra. */
const reais = (v) => `R$\u00a0${v}`;
const linha = (p) => `${p.nome}, pedido ${p.pedido}`;
const diaCurto = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** A linha do registro para quem não a vê: "A batata chegou murcha, iFood, 12/01 às 21:10". */
const daReclamacao = (x) => `${x.assunto}, ${x.lugarNome}, ${diaCurto(x.dia)} às ${x.hora}`;
const fala = (texto) => `“${espacos(texto)}”`;
/** O que a gaveta desta pessoa tem de mostrar, seja qual for a situação. */
const daGaveta = (p) =>
  [
    `${p.loja} · pedido ${p.pedido}`, p.topo.titulo, p.topo.texto, `${p.oQue}.`, ...p.passos.map(([, frase]) => frase), p.comentario && fala(p.comentario), p.quemE ? p.quemE.costume : 'Esta pessoa pediu para não ser analisada.',
    p.junto?.porQue, p.desculpa?.texto, p.paga && 'Passaram 24 horas da última mensagem da pessoa.',
  ].filter(Boolean);
/** "2 de 9 pessoas · últimos 90 dias" */
const quantas = (mostrando, total, um, varios, extra) => `${mostrando === total ? '' : `${mostrando} de `}${total} ${total === 1 ? um : varios} · ${extra}`;
const pessoasDe = (t) => quantas(t.total, t.contagem.todos, 'pessoa', 'pessoas', 'últimos 90 dias');
const reclamacoesDe = (t) => quantas(t.total, t.numeros.total, 'reclamação', 'reclamações', t.mesDito);
/** O que cada leitura pediu, sem o limite de fábrica: "sit=mandar". */
const consultas = (S, rota) =>
  S.consultas
    .filter((c) => c.rota === rota)
    .map((c) => [...new URLSearchParams(c.busca)].filter((par) => par.join('=') !== 'limite=50').map((par) => par.join('=')).join('&'));
const comAListaDepois = (nome) => ({ telas: { ...R.telas, '': R[nome] } });

export default async function roteiroDeQuemTeveProblema({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const daLista = (main, p) => botao(main, `Abrir: ${linha(p)}`);
  const doRegistro = (main, x) => botao(main, `Abrir: ${daReclamacao(x)}`);
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const campoDoTexto = (g) => g.getByLabel('Pode mudar antes de mandar', { exact: true });
  const campoDoPin = (d) => d.getByLabel('Digite o seu PIN de aprovação', { exact: true });
  const vazio = (campo) => ate(async () => (await campo.inputValue()) === '');
  const tem = async (loc, nome) => (await botao(loc, nome).count()) > 0;
  const asLinhas = (main) => main.getByRole('button', { name: /^Abrir: / });
  /** A contagem do título inteira ("3 pessoas" também está dentro de "13 pessoas") e as linhas que a lista mostra. */
  async function contou(main, titulo, texto, linhas, rotulo) {
    const contagem = main.locator(`${titulo} + p`);
    const certo = await ate(async () => (await contagem.textContent()) === texto && (await asLinhas(main).count()) === linhas, 6000);
    ok(certo, `${rotulo}${certo ? '' : ` (foi: ${umaLinha(await contagem.textContent(), 60)}, com ${await asLinhas(main).count()} linhas; esperava: ${texto}, com ${linhas})`}`);
  }
  const pessoas = (main, t, rotulo) => contou(main, TITULO, pessoasDe(t), t.itens.length, rotulo);
  const reclamacoes = (main, t, rotulo, semAbrir = 0) => contou(main, TITULO_DO_MES, reclamacoesDe(t), t.itens.filter((x) => x.tipo !== 'guardada').length - semAbrir, rotulo);
  /** O aviso está no canto agora? Sem esperar: é para provar que NÃO apareceu. */
  const temAviso = async (page, texto) => (await page.locator('[aria-live="polite"][aria-atomic="false"]').filter({ hasText: texto }).count()) > 0;
  /** O envio de número `n` nesta rota: a chave do toque nasce na tela, e o resto do corpo é exatamente este. Devolve a chave. */
  async function mandou(S, rota, esperado, rotulo, n = 1, chave = 'pedido') {
    await ate(() => envios(S, rota).length >= n, 4000);
    const corpos = envios(S, rota);
    const { [chave]: qual, ...corpo } = corpos.at(-1) ?? {};
    const certo = corpos.length === n && EH_UUID.test(qual ?? '') && igual(corpo, esperado);
    ok(certo, `${rotulo}${certo ? '' : ` (${corpos.length} de ${n}; foi: ${umaLinha(JSON.stringify(corpos.at(-1)), 420)})`}`);
    return qual;
  }
  /** Da lista até a pessoa aberta, já lida. */
  async function abrirPessoa({ page, main }, p) {
    await tocar(daLista(main, p));
    const g = painel(page, p.nome);
    await g.locator('[data-problema]').waitFor({ timeout: 8000 });
    return g;
  }
  /** O nome sem fim, com uma palavra de 40 letras, se parte mesmo: ali a prova é a de sempre, menos a palavra partida DESSE nome. */
  async function conferirComprida(page, rotulo, peca, sel) {
    const aberta = await ate(() => peca.isVisible(), 12000);
    let achados = [];
    await ate(async () => {
      const partidos = (await esmagados(page, sel ?? '[role="dialog"]')).filter((x) => !/z{20}|Maximiliana/.test(x));
      achados = [...(await medir(page)), ...partidos, ...(await camposCortados(page, sel ?? '[role="dialog"]')), ...(await valoresPartidos(page, sel ?? '[role="dialog"]'))];
      return !achados.length;
    }, 3000);
    ok(aberta && !achados.length, `${rotulo}: aberta e inteira (${aberta ? '' : 'NÃO está aberta; '}${umaLinha(achados.join('; '), 420)})`);
  }
  async function digitarOPin(d) {
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    await campoDoPin(d).fill(PIN);
  }
  /** Da pessoa aberta até o diálogo de mandar com o brinde, com o PIN digitado. */
  async function ateMandar({ page }, g, p) {
    await botao(g, 'Mandar').click();
    const d = painel(page, `Mandar a desculpa para ${p.nome}`);
    await digitarOPin(d);
    return d;
  }
  const semReais = async (loc, rotulo) => {
    const texto = `${await loc.innerText()} ${(await loc.locator('[aria-label]').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).join(' ')}`;
    ok(!EM_REAIS.test(texto), `${rotulo}${EM_REAIS.test(texto) ? ` (tem: ${umaLinha(texto.slice(Math.max(0, texto.search(EM_REAIS) - 40)), 90)})` : ''}`);
  };
  const noRegistro = async (w, S, depois = TITULO_DO_MES) => {
    const t = await abrir(w, { S, caminho: '/delivery/avaliacoes', espera: '[role="group"][aria-label="Partes de Avaliações"]' });
    await botao(t.main, 'Registro do mês').click();
    await t.main.locator(depois).first().waitFor({ timeout: 8000 });
    return t;
  };
  const nosAjustes = (w, S) => abrir(w, { S, caminho: '/mister?parte=avisos', espera: '#avaliacoes-ajustes-titulo' });
  // Em Atendimento, a parte é um item do "⋮ Mais". O ponto do botão diz que algo ali dentro pede a pessoa, sem abrir o menu.
  const noAtendimento = (w, S) => abrir(w, { S, caminho: '/atendimento', espera: '#bt-mais-atendimento' });
  const oMais = (page) => page.locator('#bt-mais-atendimento');
  const oMenu = (page) => page.getByRole('menu', { name: 'Mais ações do atendimento', exact: true });
  const oItem = (page, situacao) => oMenu(page).getByRole('menuitem', situacao ? { name: `Quem teve problema: ${situacao}`, exact: true } : { name: /^Quem teve problema/ });
  const pedeAPessoa = (page) => oMais(page).locator('[data-pede-a-pessoa]');
  const abrirOMais = async (page) => {
    await oMais(page).click();
    await oMenu(page).waitFor({ timeout: 8000 });
  };
  const fecharOMais = async (page) => {
    await page.keyboard.press('Escape');
    await oMenu(page).waitFor({ state: 'detached', timeout: 8000 });
  };

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, S, g, d;
    const usar = (aberta) => {
      t = aberta;
      ({ page, main, S } = t);
    };
    const abrirEm = async (opcoes) => usar(await abrir(w, opcoes));
    /** Abre a pessoa, mede com ela aberta e fecha com o Esc. */
    const verPessoa = async (p, rotulo, trechos = [], nome) => {
      g = await abrirPainel(page, daLista(main, p), p.nome, `${w}: ${rotulo}`, [...daGaveta(p), ...trechos]);
      if (nome) await tirar(page, w, nome, w < 700 ? 1500 : 1100);
      await esc(page, g, null, `${w}: ${rotulo}`);
    };
    /** Um diálogo por cima da gaveta aberta: mede e fecha só ele. */
    const verDialogo = async (nomeDoBotao, titulo, rotulo, trechos, nome) => {
      d = await abrirPainel(page, botao(g, nomeDoBotao), titulo, `${w}: ${rotulo}`, trechos);
      if (nome) await tirar(page, w, nome);
      await esc(page, d, g, `${w}: ${rotulo}`);
    };

    await parte(async () => {
      // a loja do desenho
      await abrirEm();
      await mostra(
        main,
        [
          'Todas as lojas · 2 desculpas para mandar', 'Rafael espera uma resposta', 'A conversa está aberta até hoje, às 20:50. Até lá, a mensagem é de graça.', 'O que pede você', 'Conferir o pedido de Otávio', 'Mandar a desculpa para Rafael',
          'Mandar a desculpa para Helena', '1 a cada 30 dias', 'Até R$ 15,00', 'Até R$ 60,00', 'R$ 55,00 de R$ 400,00', 'Marina deu', 'R$ 33,50, em 3 brindes', 'Paulo deu', 'R$ 21,50, em 2 brindes', 'Com a desculpa', 'Sem a desculpa', 'Ninguém ainda',
          'É pouca gente, então serve de pista, não de prova.', '9 pessoas · últimos 90 dias',
        ],
        `${w}: a tela com quem espera, o que pede você, o limite, quem voltou e a lista`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label^="Os clientes que tiveram problema"]').count();
        tabela = await main.locator('table caption', { hasText: 'Os clientes que tiveram problema' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      ok((await asLinhas(main).count()) === 9 && new Set(await asLinhas(main).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).size === 9, `${w}: cada pessoa tem o seu botão, com um nome só dela`);
      await conferir(page, `${w}: a tela`, page.locator(TITULO), 'main');
      await tirar(page, w, 'tela', w < 700 ? 4600 : 1900);

      // a que espera a desculpa, com cada diálogo dela
      g = await abrirPainel(page, daLista(main, HELENA), 'Helena', `${w}: a que espera a desculpa`, [...daGaveta(HELENA), 'Quem confirmou foi o Regem, pela hora de cada passo.', 'Vai junto', 'Pudim da casa, R$ 14,00', 'Cabe', '30 dias', 'O prazo da lei']);
      ok((await campoDoTexto(g).inputValue()) === HELENA.mensagem.texto && (await focoEm(page, 'problema-aberto')), `${w}: o texto pronto já está no campo, e o cursor começa no alto`);
      await tirar(page, w, 'mandar', w < 700 ? 1700 : 1200);
      await verDialogo('Mandar', 'Mandar a desculpa para Helena', 'mandar com o brinde', [HELENA.mensagem.texto, 'Vai junto: Pudim da casa, R$ 14,00, por 30 dias.', 'só conta se a mensagem sair', R['pin · com o PIN'].frase], 'mandar-com-o-pin');
      await verDialogo('Trocar o brinde', 'Trocar o brinde', 'trocar o brinde', ['Pudim da casa, R$ 14,00', 'Refrigerante lata, R$ 7,50', 'Suco de laranja, R$ 12,00', 'Nada, só a desculpa', 'Batata frita grande passa do limite por problema.'], 'trocar-o-brinde');
      await verDialogo('Não mandar', 'Não mandar a desculpa?', 'não mandar', ['Já falei com a pessoa', 'Não foi erro da loja', 'Outro motivo', 'Dá para voltar atrás enquanto a resposta estiver no prazo.'], 'nao-mandar');
      await esc(page, g, null, `${w}: a que espera a desculpa`);

      // a que falta conferir, a conversa fechada, a mandada e a que voltou
      g = await abrirPainel(page, daLista(main, OTAVIO), 'Otávio', `${w}: a que falta conferir`, [...daGaveta(OTAVIO), 'Ninguém da loja confirmou ainda. Pergunte a quem montou antes de responder.', 'Abrir o caso em Atendimento', 'Pedir uma foto']);
      await tirar(page, w, 'conferir', w < 700 ? 1500 : 1100);
      await verDialogo('Já perguntei', 'O que a cozinha disse?', 'o que a cozinha disse', ['O pedido de Otávio', 'O erro foi nosso', 'O pedido saiu certo', 'Ninguém lembra', 'Na dúvida, fico com o cliente.'], 'cozinha');
      await esc(page, g, null, `${w}: a que falta conferir`);
      g = await abrirPainel(page, daLista(main, PRISCILA), 'Priscila', `${w}: a conversa fechada`, [...daGaveta(PRISCILA), 'Agora a mensagem é paga: R$ 0,04.', 'e sem brinde', '17/01', 'Esperar a pessoa chamar']);
      await tirar(page, w, 'fechada', w < 700 ? 1500 : 1100);
      await verDialogo(`Mandar por ${reais('0,04')}`, 'Mandar a desculpa para Priscila', 'a mensagem paga', ['A mensagem sai com o texto que a Meta liberou', PRISCILA.paga.frase, 'Vai só a desculpa, sem brinde.'], 'mensagem-paga');
      await esc(page, g, null, `${w}: a conversa fechada`);
      await verPessoa(CAMILA, 'a mandada', ['Mandada em', '12/01 às 23:00', 'Marina', 'Refrigerante lata, R$ 7,50', 'Vale até', '11/02'], 'mandada');
      await verPessoa(DIEGO, 'a que voltou', ['Voltou a pedir em', 'Pudim da casa, R$ 14,00'], 'voltou');

      // o limite
      d = await abrirPainel(page, botao(main, 'Mudar o limite'), 'Quanto a loja pode dar', `${w}: o limite`, ['Por problema', 'Por cliente', 'Por dia, em cada loja', 'Por mês, em todas as lojas', 'Conta o preço do cardápio. Passou do limite, sai só a desculpa.', R['pin · com o PIN'].frase]);
      await tirar(page, w, 'limite');
      await esc(page, d, null, `${w}: o limite`);
      await fim(t, `${w}: a loja do desenho`);
    });

    await parte(async () => {
      // os casos à parte: cada pessoa da lista
      await abrirEm({ S: comATela('tela · os casos à parte') });
      await mostra(main, ['1 pessoa disse que passou mal', 'Isso não se resolve com desculpa nem com brinde', 'Abrir o Atendimento', 'Mais 2 pessoas esperam. Elas estão na lista abaixo.', 'Não quer ser analisada'], `${w}: os casos à parte`);
      await conferirComprida(page, `${w}: os casos à parte`, page.locator(TITULO), 'main');
      await tirar(page, w, 'casos-a-parte', w < 700 ? 4600 : 1900);
      for (const [nome, p] of Object.entries(A_PARTE)) if (p !== COMPRIDA) await verPessoa(p, `à parte, ${nome}`, [], ['semAnalise', 'semModelo'].includes(nome) ? `a-parte-${nome}` : undefined);
      await tocar(daLista(main, COMPRIDA));
      g = painel(page, COMPRIDA.nome);
      await mostra(g, daGaveta(COMPRIDA), `${w}: à parte, comprida: o que está escrito`);
      await conferirComprida(page, `${w}: à parte, comprida`, g);
      await tirar(page, w, 'a-parte-comprida', w < 700 ? 1500 : 1100);
      await esc(page, g, null, `${w}: à parte, comprida`);
      await fim(t, `${w}: os casos à parte`);

      await abrirEm({ S: comATela('tela · depois do não mandar', { gavetas: porId([R['cozinha · o pedido saiu certo'], R['cozinha · ninguém lembra'], R['não mandar'], R['fechada · a Meta está lendo']]) }) });
      await verPessoa(R['cozinha · o pedido saiu certo'], 'o pedido que saiu certo', ['O pedido saiu certo. Paula Presidente conferiu em 14/01 às 10:00.']);
      await verPessoa(R['cozinha · ninguém lembra'], 'ninguém lembra', ['Ninguém lembra. Na dúvida, a loja ficou com o cliente.']);
      await verPessoa(R['não mandar'], 'a que não vai ter desculpa', ['Por que não foi', 'Não foi erro da loja', 'Paula Presidente', 'Voltar atrás'], 'nao-vai');
      await verPessoa(R['fechada · a Meta está lendo'], 'a Meta lendo o texto', ['A Meta ainda está lendo o texto', 'Enquanto isso, a mensagem paga não sai.'], 'a-meta-lendo');
      await fim(t, `${w}: depois de decidir`);
    });

    await parte(async () => {
      // a que não saiu e a que o WhatsApp não confirmou
      await abrirEm({ S: comATela('tela · não confirmou', { gavetas: porId([R['não saiu'], R['não confirmou'], ALICE, RAUL]) }) });
      await mostra(main, ['Sem limite, sai só a desculpa', 'A loja ainda não disse quanto pode dar.', 'Definir o limite', 'O WhatsApp não confirmou'], `${w}: por mandar`);
      await conferir(page, `${w}: por mandar`, page.locator(TITULO), 'main');
      await verPessoa(R['não saiu'], 'a que não saiu', ['A última mensagem não saiu', 'O WhatsApp não aceitou a mensagem.', 'Nada foi gasto.', 'Mandar só a desculpa'], 'nao-saiu');
      await verPessoa(R['não confirmou'], 'a que o WhatsApp não confirmou', ['Chegou', 'Não chegou'], 'nao-confirmou');
      await fim(t, `${w}: por mandar`);
    });

    await parte(async () => {
      // sem ninguém e sem WhatsApp, sem o limite, só o presidente manda e a lista comprida
      await abrirEm({ S: comATela('tela · vazia') });
      await mostra(main, ['O WhatsApp da loja não está ligado', 'Abrir o WhatsApp', 'Ninguém espera uma desculpa agora.', 'Ninguém teve problema nos últimos 90 dias', '0 pessoas'], `${w}: ninguém teve problema`);
      await conferir(page, `${w}: ninguém teve problema`, page.locator(TITULO), 'main');
      await tirar(page, w, 'vazia', w < 700 ? 1900 : 1000);
      await fim(t, `${w}: ninguém teve problema`);

      await abrirEm({ S: comATela('tela · sem o limite', { gavetas: porId([R['gaveta · sem o limite']]) }) });
      await verPessoa(R['gaveta · sem o limite'], 'a pessoa sem o limite');
      d = await abrirPainel(page, botao(main, 'Definir o limite'), 'Quanto a loja pode dar', `${w}: definir o limite`, ['Guardar o limite']);
      await esc(page, d, null, `${w}: definir o limite`);
      await fim(t, `${w}: sem o limite`);

      await abrirEm({ S: comATela('tela · só o presidente manda', { quem: 'gerente', gavetas: porId([R['gaveta · só o presidente manda']]) }) });
      await mostra(main, ['Nesta empresa, quem manda a desculpa é o presidente. Você pede a ele por aqui.'], `${w}: só o presidente manda`);
      await conferir(page, `${w}: só o presidente manda`, page.locator(TITULO), 'main');
      await verPessoa(R['gaveta · só o presidente manda'], 'a pessoa que só o presidente responde', [R['gaveta · só o presidente manda'].mensagem.texto, 'Nesta empresa, quem manda é o presidente.', 'Pedir ao presidente'], 'so-o-presidente');
      S.gavetas = porId([R['gaveta · o gerente pediu']]);
      await verPessoa(R['gaveta · o gerente pediu'], 'a que o gerente já pediu', ['O presidente já recebeu o pedido']);
      await fim(t, `${w}: só o presidente manda`);

      await abrirEm({ S: comATela('tela · comprida') });
      await mostra(main, ['53 pessoas · últimos 90 dias'], `${w}: a lista comprida`);
      await conferir(page, `${w}: a lista comprida`, botao(main, 'Mostrar mais'), 'main');
      await fim(t, `${w}: a lista comprida`);
    });

    await parte(async () => {
      // o gerente: a loja dele, e nenhum valor em reais
      const DELE = R['gavetas · gerente'];
      await abrirEm({ S: servidor({ quem: 'gerente', telas: { '': R['tela · gerente'] }, gavetas: porId(DELE), brindes: R['brindes · gerente'] }) });
      await mostra(main, ['Loja Norte · 2 desculpas para mandar', 'Hoje', 'Em janeiro', 'Tem espaço', 'Você mandou', '2 brindes', '5 pessoas'], `${w}: o gerente`);
      await conferir(page, `${w}: o gerente`, page.locator(TITULO), 'main');
      await tirar(page, w, 'gerente', w < 700 ? 3300 : 1500);
      await verPessoa(DELE[1], 'a pessoa que o gerente responde', ['Pudim da casa', 'Cabe']);
      await verPessoa(DELE[3], 'a conversa fechada do gerente', ['Pedir ao presidente'], 'fechada-do-gerente');
      await fim(t, `${w}: o gerente`);

      await abrirEm({ S: comATela('tela · a paga com o gerente', { quem: 'gerente', gavetas: porId([A_PAGA_DELE]) }) });
      g = await abrirPainel(page, daLista(main, A_PAGA_DELE), A_PAGA_DELE.nome, `${w}: a paga que o gerente manda`, daGaveta(A_PAGA_DELE));
      await verDialogo('Mandar a mensagem paga', `Mandar a desculpa para ${A_PAGA_DELE.nome}`, 'a mensagem paga do gerente', [A_PAGA_DELE.paga.frase], 'paga-do-gerente');
      await esc(page, g, null, `${w}: a paga que o gerente manda`);
      await fim(t, `${w}: a paga com o gerente`);
    });

    await parte(async () => {
      // o registro do mês: a tela, cada linha e o formulário
      const doMes = R.registro[''];
      usar(await noRegistro(w, servidor()));
      await mostra(
        main,
        [
          'Todas as lojas · janeiro de 2027, até hoje', '8 reclamações abertas', 'A mais antiga é de 09/01.', 'O mês em números', 'Em média, 0,6 dia', 'É o mês inteiro, sem os filtros.', 'Outros lugares', ...doMes.outros.map((o) => o.titulo), '15 reclamações · janeiro de 2027',
          'O cupom não funcionou no pedido', 'Reclame Aqui',
        ],
        `${w}: o registro do mês`,
      );
      const nomes = await asLinhas(main).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
      ok(nomes.length === 15 && new Set(nomes).size === 15, `${w}: cada reclamação tem o seu botão, com um nome só dela`);
      for (const p of [HELENA, RAFAEL, PRISCILA, CAMILA, DIEGO, OTAVIO]) await semOTrecho(main, p.nome, `${w}: o registro não diz o nome de ${p.nome}`);
      await conferir(page, `${w}: o registro do mês`, page.locator(TITULO_DO_MES), 'main');
      await tirar(page, w, 'registro', w < 700 ? 5200 : 2000);

      const [anotada, daNota, doProblema] = ['anotada', 'avaliacao', 'problema'].map((tipo) => doMes.itens.find((x) => x.tipo === tipo));
      g = await abrirPainel(page, doRegistro(main, anotada), anotada.assunto, `${w}: a anotada`, ['Resolvida', 'Em 06/01.', 'Reclame Aqui', '04/01 às 15:20', R['registro · a anotada'].feito, 'Paula Presidente, em 14/01']);
      await tirar(page, w, 'anotada');
      d = await abrirPainel(page, botao(g, 'Tirar da lista'), 'Tirar esta reclamação da lista?', `${w}: tirar da lista`, ['O cupom não funcionou no pedido, de 04/01.', 'fica guardado quem tirou']);
      await tirar(page, w, 'tirar');
      await esc(page, d, g, `${w}: tirar da lista`);
      await tocar(botao(g, 'Mudar'));
      d = painel(page, 'Mudar a reclamação');
      ok((await d.getByLabel('O que aconteceu', { exact: true }).inputValue()) === anotada.assunto && (await d.getByLabel('Em que dia', { exact: true }).inputValue()) === '2027-01-06', `${w}: mudar abre com o que está guardado`);
      await conferir(page, `${w}: mudar a reclamação`, botao(d, 'Salvar'));
      await esc(page, d, null, `${w}: mudar a reclamação`);
      await g.locator('#reclamacao-anotada').waitFor({ timeout: 8000 });
      await esc(page, g, null, `${w}: a anotada`);
      g = await abrirPainel(page, doRegistro(main, doProblema), 'Helena', `${w}: do registro à pessoa`, daGaveta(HELENA));
      await esc(page, g, null, `${w}: do registro à pessoa`);
      g = await abrirPainel(page, doRegistro(main, daNota), `Google, nota ${AVALIACAO.nota}`, `${w}: do registro à avaliação`, [fala(AVALIACAO.texto)]);
      await esc(page, g, null, `${w}: do registro à avaliação`);

      g = await abrirPainel(page, botao(main, 'Anotar uma reclamação'), 'Anotar uma reclamação', `${w}: anotar`, ['Onde ela chegou', 'consumidor.gov.br', 'Outro lugar', 'Quando ela chegou', 'Sem o nome, o telefone nem o pedido do cliente', 'O registro guarda quem anotou e quem mudou.']);
      await g.getByLabel('Já foi resolvida', { exact: true }).check();
      await botao(g, 'Salvar').click();
      await mostra(g, ['Escolha a loja.'], `${w}: o que falta é dito`);
      await conferir(page, `${w}: anotar, com o dia em que se resolveu e o que falta`, g.getByLabel('Em que dia', { exact: true }));
      await tirar(page, w, 'anotar', w < 700 ? 1600 : 1300);
      await page.keyboard.press('Escape');
      d = alerta(page, 'Sair sem salvar?');
      await mostra(d, ['Ainda não salvei: a reclamação que você escreveu.'], `${w}: sair com algo escrito pergunta`);
      await conferir(page, `${w}: sair sem salvar`, d);
      await botao(d, 'Sair sem salvar').click();
      ok(await sumiu(g), `${w}: e sai`);

      await main.getByLabel('Mês', { exact: true }).selectOption('anterior');
      await mostra(main, ['Todas as lojas · dezembro de 2026', 'Dezembro está fechado', 'Todas as reclamações do mês foram resolvidas.', 'Em média, 1,0 dia', '5 reclamações · dezembro de 2026', 'Reclamação do pedido'], `${w}: o mês passado`);
      await reclamacoes(main, R.registro['mes=anterior'], `${w}: a que só ficou guardada não tem o que abrir`);
      await conferir(page, `${w}: o mês passado`, page.locator(TITULO_DO_MES), 'main');
      await fim(t, `${w}: o registro do mês`);

      usar(await noRegistro(w, servidor({ registro: { '': R['registro · vazio'] } })));
      await mostra(main, ['Nenhuma reclamação', 'Em janeiro, até hoje, nada chegou.', 'Nenhuma reclamação em janeiro de 2027', 'Nenhuma resolvida ainda'], `${w}: o registro sem nenhuma`);
      await conferir(page, `${w}: o registro sem nenhuma`, page.locator(TITULO_DO_MES), 'main');
      await tirar(page, w, 'registro-vazio', w < 700 ? 1500 : 900);
      await fim(t, `${w}: o registro sem nenhuma`);
    });

    await parte(async () => {
      // os ajustes, com a barra e a janela do limite, e os de fábrica; e o botão do Atendimento
      usar(await nosAjustes(w, servidor()));
      await mostra(
        main,
        ['Avaliações e clientes', 'Ler as do iFood', 'Ler as do Google', 'Começa quando o Google liberar a leitura para o Regem', 'Avisar na hora', 'O tom da resposta', '🔒 Com o PIN', '🔒 Para quem deu nota 5', 'O limite da desculpa', 'Até R$ 15,00', 'Até R$ 400,00', 'Quem manda a desculpa', 'Mandar só com a conversa aberta', 'Resumo de quem deu cada desculpa'],
        `${w}: os ajustes`,
      );
      await main.locator('#avaliacoes-ajustes-tom').selectOption('formal');
      await mostra(main, ['1 alteração ainda não salva', 'Salvar alterações'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(main, 'Salvar alterações'), 'main');
      await tirar(page, w, 'ajustes', w < 700 ? 2900 : 1700);
      d = await abrirPainel(page, botao(main, 'Mudar o limite'), 'Quanto a loja pode dar', `${w}: o limite, nos ajustes`, ['Guardar o limite']);
      await esc(page, d, null, `${w}: o limite, nos ajustes`);
      await fim(t, `${w}: os ajustes`);

      usar(await nosAjustes(w, servidor({ ajustes: R['ajustes · de fábrica'] })));
      await mostra(main, ['O iFood não está ligado nesta empresa.', 'Ainda não definido', 'Definir o limite'], `${w}: os ajustes de fábrica`);
      await conferir(page, `${w}: os ajustes de fábrica`, page.locator('#avaliacoes-ajustes-titulo'), 'main');
      await fim(t, `${w}: os ajustes de fábrica`);

      usar(await noAtendimento(w, servidor()));
      ok(await ate(() => pedeAPessoa(page).isVisible()), `${w}: o "Mais" do Atendimento mostra que algo pede a pessoa`);
      await abrirOMais(page);
      ok(await ate(() => oItem(page, '3 pessoas esperam a loja').isVisible()), `${w}: e o item diz quantas pessoas esperam`);
      await conferir(page, `${w}: o "Mais" com quem teve problema`, oItem(page), '[role="menu"]');
      await tirar(page, w, 'atendimento');
      await fecharOMais(page);
      await fim(t, `${w}: o Atendimento`);
    });
  }

  // ───────────────────────────────────────────── numa largura: ler, reler e a parte que não existe ─────────────
  for (const [rotulo, modulos] of [['desligada', { avaliacoes_com_resposta: false }], ['fora do formato', []]])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor({ modulos }), espera: 'main >> text="Esta parte não está aberta aqui"' });
      await mostra(t.main, ['Ela é do presidente e do gerente, e ainda pode não estar ligada nesta empresa.'], `${rotulo}: a página diz que ela não está aberta`);
      ok(!vezes(t.S, TELA), `${rotulo}: e nada dela é pedido ao servidor`);
      await fim(t, rotulo);
    });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ modulos: FALHA }), espera: 'main [role="alert"]' });
    const { page, main, S } = t;
    await mostra(main, ['Não consegui abrir esta parte agora. Nada mudou.'], 'sem saber se a parte existe, a página diz que não conseguiu abrir');
    await semOTrecho(main, 'Esta parte não está aberta aqui', 'e não diz que ela não está ligada');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    S.modulos = servidor().modulos;
    S.proximas[TELA] = [FALHA];
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Não consegui ler quem teve problema agora.'], 'a lista que não veio é dita');
    await semOTrecho(main, '0 pessoas', 'e não vira zero');
    await botao(main, 'Tentar de novo').click();
    await pessoas(main, R.telas[''], 'tentar de novo traz a lista');

    // a releitura que falha não apaga o que está na tela
    S.proximas[TELA] = [FALHA];
    await voltouAAba(page);
    await mostra(main, ['Não consegui ler quem teve problema agora. O que está aqui é da leitura de antes.'], 'a releitura que falhou é dita');
    ok((await asLinhas(main).count()) === 9, 'e a lista de antes continua');
    await botao(main, 'Tentar de novo').click();
    ok(await sumiu(main.locator('[role="alert"]')), 'e o aviso sai quando a leitura volta');
    await fim(t, 'a leitura');
  });
  await parte(async () => {
    const t = await abrir(1280);
    const { main, S } = t;
    const buscar = main.getByLabel('Buscar', { exact: true });
    for (const [nome, sit] of [[/^Mandar a desculpa/, 'mandar'], [/^Falta conferir/, 'conferir'], [/^Conversa fechada/, 'fechada'], [/^Mandada/, 'mandada'], [/^Voltou a pedir/, 'voltou'], [/^Não mandada/, 'nao']]) {
      await situacao(main, nome).click();
      await pessoas(main, R.telas[`sit=${sit}`], `a situação "${sit}" filtra, e diz de quantas`);
      ok((await situacao(main, nome).getAttribute('aria-pressed')) === 'true', `com "${sit}" marcada`);
    }
    await mostra(main, ['Nada com esses filtros.'], 'a situação sem ninguém diz');
    await botao(main, 'Limpar filtros').click();
    await pessoas(main, R.telas[''], 'limpar os filtros traz todas');
    await main.getByLabel('Motivo', { exact: true }).selectOption('atraso');
    await pessoas(main, R.telas['motivo=atraso'], 'o motivo filtra');
    await main.getByLabel('Motivo', { exact: true }).selectOption('');
    await pessoas(main, R.telas[''], 'e volta a todos');
    const antes = consultas(S, TELA).length;
    await buscar.pressSequentially('helena', { delay: 40 });
    await pessoas(main, R.telas['busca=helena'], 'a busca acha pelo nome');
    await foi(() => consultas(S, TELA).slice(antes), ['busca=helena'], 'com um pedido só, no fim da digitação');
    await buscar.fill('nada disso');
    await mostra(main, ['Nada com esses filtros.'], 'a busca que não acha ninguém diz');
    await botao(main, 'Limpar filtros').click();
    ok(await vazio(buscar), 'e se limpa junto');
    await pessoas(main, R.telas[''], 'com a lista inteira de volta');

    // a resposta de um filtro antigo que chega depois não vale
    const soltar = segurar(S, TELA);
    await situacao(main, /^Mandada/).click();
    await ate(() => consultas(S, TELA).at(-1) === 'sit=mandada');
    await situacao(main, /^Voltou a pedir/).click();
    await pessoas(main, R.telas['sit=voltou'], 'a lista do último filtro');
    soltar();
    await dormir(400);
    await pessoas(main, R.telas['sit=voltou'], 'a do filtro de antes, que chegou depois, não vale');
    S.proximas[TELA] = [FALHA];
    await situacao(main, /^Mandar a desculpa/).click();
    await mostra(main, ['Não consegui ler quem teve problema agora.', 'O que pede você'], 'o filtro que falhou é dito, e o alto da tela continua');
    ok(!(await asLinhas(main).count()), 'sem mostrar a lista do outro filtro no lugar');
    await botao(main, 'Tentar de novo').click();
    await pessoas(main, R.telas['sit=mandar'], 'e tentar de novo traz a dele');
    await fim(t, 'os filtros');
  });
  await parte(async () => {
    // a lista comprida, em duas partes
    const t = await abrir(1280, { S: comATela('tela · comprida', { maisLinhas: { '': R['tela · comprida, até 100'] } }) });
    const { main, S } = t;
    ok(await ate(async () => (await asLinhas(main).count()) === 50), 'a primeira parte tem 50');
    S.proximas[TELA] = [FALHA];
    await tocar(botao(main, 'Mostrar mais'));
    await mostra(main, ['Não consegui ler quem teve problema agora. O que está aqui é da leitura de antes.'], 'a segunda parte que falhou é dita');
    ok((await asLinhas(main).count()) === 50, 'e a primeira continua na tela');
    await tocar(botao(main, 'Tentar de novo'));
    ok(await ate(async () => (await asLinhas(main).count()) === 53), 'tentar de novo traz as 53');
    ok(await sumiu(botao(main, 'Mostrar mais')), 'e não há mais o que mostrar');
    await foi(() => consultas(S, TELA), ['', 'limite=100', 'limite=100'], 'com o limite de cada vez');
    await fim(t, 'a lista comprida');
  });

  // ───────────────────────────────────────────── mandar com o brinde e o PIN ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [MANDAR]: [R['recusa · PIN errado'], 'queda', 'mandada · com o brinde'] }, depois: { [MANDAR]: [comAListaDepois('tela · depois da Helena')] } }) });
    const { page, main, S } = t;
    await tocar(botao(main, 'Ver: Mandar a desculpa para Helena'));
    const g = painel(page, 'Helena');
    await g.locator('[data-problema="mandar"]').waitFor({ timeout: 8000 });
    await botao(g, 'Mandar').click();
    const d = painel(page, 'Mandar a desculpa para Helena');
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    const mandar = botao(d, 'Mandar');
    ok(await mandar.isDisabled(), 'sem o PIN, o botão fica desligado');
    ok(await ate(() => d.evaluate((el) => el.contains(document.activeElement) && document.activeElement?.tagName !== 'INPUT')), 'o PIN que chega depois não puxa o cursor');
    ok(((await d.locator('[data-texto-que-vai]').textContent()) ?? '') === HELENA.mensagem.texto, 'o diálogo mostra a mensagem inteira que vai');

    await digitarOPin(d);
    await campoDoPin(d).press('Enter');
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito');
    ok(await vazio(campoDoPin(d)), 'e se apaga');
    const corpo = { versao: HELENA.versao, texto: HELENA.mensagem.texto, brinde: PUDIM.chave, marca: PUDIM.marca, paga: false, pin: PIN };
    const primeira = await mandou(S, MANDAR, corpo, 'o envio leva a versão que a pessoa viu, o texto, o brinde com a marca dele e o PIN');
    await campoDoPin(d).fill(PIN);
    await mandar.click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    const segunda = await mandou(S, MANDAR, corpo, 'a segunda tentativa', 2);
    ok((await vazio(campoDoPin(d))) && !(await temAviso(page, 'Mandada')), 'nada é dado como mandado, e o PIN se apaga');
    await campoDoPin(d).fill(PIN);
    await mandar.dblclick();
    ok(await avisou(page, 'Mandada. Eu conto quando a pessoa voltar.'), 'mandada, com o WhatsApp confirmando');
    const terceira = await mandou(S, MANDAR, corpo, 'dois toques seguidos mandam uma vez só', 3);
    ok(primeira !== segunda && segunda === terceira, 'a repetição leva a mesma chave; a que o servidor já tinha recusado, não');
    ok(await sumiu(d), 'o diálogo fecha');
    await mostra(g, [...daGaveta(R['mandada · com o brinde']), 'Pudim da casa, R$ 14,00', '13/02'], 'e a pessoa aberta já é a que recebeu a desculpa');
    ok(!(await tem(g, 'Mandar')) && !(await tem(g, 'Não mandar')) && !(await tem(g, 'Trocar o brinde')), 'sem botão de mandar de novo');
    await esc(page, g, null, 'a mandada');
    ok(await ate(async () => (await situacao(main, /^Mandada 3$/).count()) === 1), 'a lista de trás já é a de agora');
    ok(await focoEm(page, TITULO.slice(1)), 'e o cursor volta ao título, porque o botão que abriu sumiu');
    ok(igual([...new Set(deQuais(S, MANDAR))], [HELENA.id]), 'e só a pessoa aberta recebeu');
    await fim(t, 'mandar com o PIN');
  });
  await parte(async () => {
    // trocar o brinde, o que mudou no meio e nada junto: sem brinde, um toque e nenhum PIN
    const t = await abrir(1280, { S: servidor({ proximas: { [BRINDES]: [FALHA], [MANDAR]: [R['recusa · o brinde mudou'], 'mandada · só a desculpa'] } }) });
    const { page, S } = t;
    const g = await abrirPessoa(t, RAFAEL);
    const trocar = async (qual) => {
      await botao(g, 'Trocar o brinde').click();
      const d = painel(page, 'Trocar o brinde');
      await d.getByRole('radio', { name: qual }).check();
      await botao(d, 'Trocar').click();
      ok(await sumiu(d), 'trocar fecha o diálogo');
    };
    await botao(g, 'Trocar o brinde').click();
    const d = painel(page, 'Trocar o brinde');
    await mostra(d, ['Não consegui ler os brindes agora.'], 'os brindes que não vieram são ditos');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    ok(await botao(d, 'Trocar').isDisabled(), 'e não dá para trocar sem ver');
    await botao(d, 'Tentar de novo').click();
    await d.getByRole('radio', { name: /^Refrigerante lata/ }).check();
    await botao(d, 'Trocar').click();
    await mostra(g, ['Refrigerante lata, R$ 7,50'], 'o brinde trocado aparece no lugar do outro');
    ok(!envios(S, MANDAR).length, 'e nada foi mandado ainda');
    let m = await ateMandar(t, g, RAFAEL);
    await mostra(m, ['Vai junto: Refrigerante lata, R$ 7,50, por 30 dias.'], 'o diálogo diz o brinde trocado');
    await botao(m, 'Mandar').click();
    ok((await avisou(page, R['recusa · o brinde mudou'].corpo.message)) && (await sumiu(m)), 'o brinde que mudou no meio é dito, e o diálogo fecha');
    await mandou(S, MANDAR, { versao: RAFAEL.versao, texto: RAFAEL.mensagem.texto, brinde: REFRIGERANTE.chave, marca: REFRIGERANTE.marca, paga: false, pin: PIN }, 'o envio levou o brinde trocado');
    await mostra(g, ['Pudim da casa, R$ 14,00'], 'e volta o que o servidor propõe agora');
    await semAvisos(page);

    await trocar('Nada, só a desculpa');
    await mostra(g, ['Nada: vai só a desculpa.'], 'sem brinde, a gaveta diz');
    await botao(g, 'Mandar só a desculpa').dblclick();
    ok(await avisou(page, 'Mandada. Eu conto quando a pessoa voltar.'), 'sem brinde, um toque só');
    await mandou(S, MANDAR, { versao: RAFAEL.versao, texto: RAFAEL.mensagem.texto, brinde: '', marca: '', paga: false }, 'dois toques mandam uma vez, sem PIN e sem brinde', 2);
    await mostra(g, daGaveta(R['mandada · só a desculpa']), 'e a pessoa fica como mandada');
    await fim(t, 'trocar o brinde');
  });
  await parte(async () => {
    // o texto da mensagem
    const t = await abrir(1280, { S: servidor({ proximas: { [MANDAR]: [R['recusa · texto que promete']] } }) });
    const { page, S } = t;
    const g = await abrirPessoa(t, HELENA);
    const [campo, mandar] = [campoDoTexto(g), botao(g, 'Mandar')];
    await campo.fill('Oi.');
    await mostra(g, ['Escreva um pouco mais: a mensagem está curta.'], 'o texto curto é dito');
    ok((await mandar.isDisabled()) && (await campo.getAttribute('aria-invalid')) === 'true', 'e não vai');
    await campo.fill('a'.repeat(601));
    await mostra(g, ['A mensagem passou de 600 letras.'], 'o comprido também');
    ok(await mandar.isDisabled(), 'e também não vai');
    const MEU = 'Oi, Helena. Desculpe o atraso de ontem, e na próxima tem um pudim de R$ 14,00.';
    await campo.fill(MEU);
    await mostra(g, [`${MEU.length} de 600 letras.`], 'a conta das letras é a do texto de agora');
    const d = await ateMandar(t, g, HELENA);
    ok(((await d.locator('[data-texto-que-vai]').textContent()) ?? '') === MEU, 'o diálogo mostra o texto que a pessoa escreveu');
    await botao(d, 'Mandar').click();
    ok(await sumiu(d), 'o texto recusado volta para a pessoa');
    await mostra(g, [R['recusa · texto que promete'].corpo.message], 'com o motivo embaixo dele');
    ok((await campo.inputValue()) === MEU && envios(S, MANDAR)[0].texto === MEU, 'e o texto fica, para ela mudar');
    await campo.fill('Oi, Helena. Desculpe o atraso de ontem.');
    await semOTrecho(g, R['recusa · texto que promete'].corpo.message, 'mudou o texto, o motivo sai');

    // o que o cliente escreve é só citação
    await esc(page, g, null, 'o texto da mensagem');
    S.telas = { '': R['tela · os casos à parte'] };
    await voltouAAba(page);
    const c = await abrirPessoa(t, COMPRIDA);
    const citacao = c.locator('blockquote').first();
    ok(espacos(await citacao.textContent()) === fala(COMPRIDA.comentario) && !(await citacao.locator('*').count()), 'o que o cliente escreveu aparece como ele escreveu, sem virar nada');
    await fim(t, 'o texto da mensagem');
  });
  await parte(async () => {
    // quem ainda não criou o PIN
    const t = await abrir(1280, { S: servidor({ pin: R['pin · sem o PIN'], depois: { [CRIAR_O_PIN]: [{ pin: R['pin · com o PIN'] }] } }) });
    const g = await abrirPessoa(t, HELENA);
    await botao(g, 'Mandar').click();
    let d = painel(t.page, 'Mandar a desculpa para Helena');
    await mostra(d, ['Dar um brinde pede o seu PIN de aprovação, e você ainda não criou.'], 'quem não tem o PIN é avisado');
    ok(!(await tem(d, 'Mandar')), 'e não tem o botão de mandar');
    await botao(d, 'Criar o PIN de aprovação').click();
    const c = painel(t.page, 'Criar o PIN de aprovação');
    await c.locator('#pa-senha').fill('senha-de-exemplo');
    await c.locator('#pa-pin').fill(PIN);
    await c.locator('#pa-de-novo').fill(PIN);
    await c.locator('#pa-frase').fill('a frase do teste');
    await botao(c, 'Salvar o PIN').click();
    d = painel(t.page, 'Mandar a desculpa para Helena');
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    ok(((await d.locator('[data-texto-que-vai]').textContent()) ?? '') === HELENA.mensagem.texto && vezes(t.S, O_PIN) === 2, 'criado o PIN, a pessoa volta à mensagem que ia mandar');
    await fim(t, 'criar o PIN no meio');
  });
  await parte(async () => {
    // alguém mandou, ou mudou, enquanto a pessoa lia
    const t = await abrir(1280, { S: servidor({ proximas: { [MANDAR]: [R['recusa · mudou'], R['recusa · já mandada'], R['recusa · não existe mais']] } }) });
    const { page, main, S } = t;
    const g = await abrirPessoa(t, HELENA);
    const leituras = vezes(S, TELA);
    let d = await ateMandar(t, g, HELENA);
    await botao(d, 'Mandar').click();
    ok((await avisou(page, R['recusa · mudou'].corpo.message)) && (await sumiu(d)), 'a que mudou no meio é dita, e o diálogo fecha');
    ok(await ate(() => vezes(S, TELA) > leituras), 'e a lista relê');
    await semAvisos(page);
    d = await ateMandar(t, g, HELENA);
    await botao(d, 'Mandar').click();
    ok(await avisou(page, R['recusa · já mandada'].corpo.message), 'a que outra pessoa mandou é dita');
    await mostra(g, daGaveta(R['recusa · já mandada'].corpo.details.problema), 'com a desculpa que já foi');
    ok(!(await tem(g, 'Mandar')), 'sem como mandar outra');
    await semAvisos(page);
    await esc(page, g, null, 'a que outra pessoa mandou');

    const g2 = await abrirPessoa(t, RAFAEL);
    S.proximas[UM] = [R['recusa · não existe mais']];
    d = await ateMandar(t, g2, RAFAEL);
    await botao(d, 'Mandar').click();
    await mostra(g2, [R['recusa · não existe mais'].corpo.message], 'a que não é mais desta pessoa some, com o motivo');
    ok(!(await tem(g2, 'Mandar')) && !(await g2.locator('blockquote').count()), 'sem a mensagem nem os botões dela');
    await botao(g2, 'Fechar').last().click();
    ok((await sumiu(g2)) && (await main.locator(TITULO).count()) === 1, 'e fecha, com a lista no lugar');
    await fim(t, 'a que mudou no meio');
  });

  // ───────────────────────────────────────────── o que o WhatsApp respondeu ─────────────
  await parte(async () => {
    const t = await abrir(1280, {
      S: comATela('tela · por mandar', {
        gavetas: porId([JOANA, HUGO, ALICE, RAUL]),
        proximas: { [MANDAR]: ['não saiu', 'não confirmou', R['recusa · a conversa fechou']], [CHEGOU]: ['chegou', 'não chegou'] },
      }),
    });
    const { page, S } = t;
    let g = await abrirPessoa(t, JOANA);
    await botao(g, 'Mandar só a desculpa').click();
    ok(await avisou(page, 'A mensagem não saiu. Nada foi gasto.'), 'a que não saiu é dita');
    await mostra(g, ['A última mensagem não saiu', 'O WhatsApp não aceitou a mensagem.'], 'com o motivo');
    ok((await campoDoTexto(g).inputValue()) === JOANA.mensagem.texto && (await botao(g, 'Mandar só a desculpa').isEnabled()), 'e dá para mandar de novo');
    await semAvisos(page);
    await esc(page, g, null, 'a que não saiu');

    g = await abrirPessoa(t, HUGO);
    await botao(g, 'Mandar só a desculpa').click();
    ok(await avisou(page, 'O WhatsApp não confirmou. Olhe a conversa e diga aqui se ela chegou.'), 'a que ficou sem a confirmação é dita');
    ok(!(await tem(g, 'Mandar só a desculpa')), 'sem mandar outra por cima');
    ok(!(await temAviso(page, 'Mandada')), 'e nenhuma das duas foi dada como mandada');
    await semAvisos(page);
    await botao(g, 'Chegou').click();
    ok(await avisou(page, 'Anotado: ela chegou.'), 'a pessoa olhou a conversa, e ela chegou');
    await mostra(g, daGaveta(R.chegou), 'agora sim, mandada');
    await semAvisos(page);
    await esc(page, g, null, 'a que chegou');

    g = await abrirPessoa(t, ALICE);
    await botao(g, 'Não chegou').click();
    ok(await avisou(page, 'Anotado. Nada foi gasto, e dá para mandar de novo.'), 'a que não chegou volta');
    await mostra(g, ['A loja olhou a conversa: não chegou.'], 'dizendo por quê');
    ok(await botao(g, 'Mandar só a desculpa').isEnabled(), 'para mandar de novo');
    await foi(() => envios(S, CHEGOU), [{ versao: 2, chegou: true }, { versao: 2, chegou: false }], 'cada resposta leva a versão vista');
    await semAvisos(page);
    await esc(page, g, null, 'a que não chegou');

    g = await abrirPessoa(t, RAUL);
    await botao(g, 'Mandar só a desculpa').click();
    ok(await avisou(page, R['recusa · a conversa fechou'].corpo.message), 'a conversa que fechou no meio é dita');
    await mostra(g, ['A conversa fechou', 'Agora a mensagem é paga'], 'e a mensagem paga não sai sem perguntar');
    ok(envios(S, MANDAR).every((c) => !c.paga && !c.pin) && new Set(envios(S, MANDAR).map((c) => c.pedido)).size === 3, 'cada envio com a sua chave, e nenhum pago');
    await fim(t, 'o que o WhatsApp respondeu');
  });

  // ───────────────────────────────────────────── conferir com a cozinha ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [PEDIR_FOTO]: ['foto pedida'], [CONFERIR]: [FALHA, 'cozinha · o erro foi nosso'] } }) });
    const { page, S } = t;
    const g = await abrirPessoa(t, OTAVIO);
    ok(!(await g.locator('textarea').count()) && !(await tem(g, 'Mandar')) && !(await tem(g, 'Mandar só a desculpa')), 'sem a loja confirmar, não há desculpa para mandar');
    ok((await g.getByRole('link', { name: 'Abrir o caso em Atendimento', exact: true }).getAttribute('href')) === `/atendimento?caso=${OTAVIO.casoId}`, 'e a gaveta leva ao caso dela');
    await botao(g, 'Pedir uma foto').dblclick();
    ok(await avisou(page, 'Pedido mandado, com educação e sem duvidar.'), 'a foto foi pedida');
    await foi(() => envios(S, PEDIR_FOTO), [{ versao: OTAVIO.versao }], 'uma vez só, com a versão vista');
    await mostra(g, ['A foto foi pedida em 14/01 às 10:00. Se ela chegar, aparece na conversa.'], 'e a gaveta diz quando');
    ok(!(await tem(g, 'Pedir uma foto')), 'sem pedir outra');
    await semAvisos(page);
    await botao(g, 'Já perguntei').click();
    const d = painel(page, 'O que a cozinha disse?');
    ok(await botao(d, 'Continuar').isDisabled(), 'sem a resposta, não continua');
    await d.getByRole('radio', { name: /^O erro foi nosso/ }).check();
    await botao(d, 'Continuar').click();
    await mostra(d, [SEM_RESPOSTA], 'a falha é dita, e a resposta continua marcada');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(d, 'Continuar').click();
    ok(await avisou(page, 'A mensagem ficou pronta para você ler.'), 'a mensagem fica pronta');
    await foi(() => envios(S, CONFERIR), Array(2).fill({ versao: R['foto pedida'].versao, resposta: 'saiu_sem' }), 'o envio leva a versão de agora e a resposta');
    ok(await ate(async () => (await campoDoTexto(g).inputValue()) === R['cozinha · o erro foi nosso'].mensagem.texto), 'para a pessoa ler antes de mandar');
    await mostra(g, ['O erro foi da loja. Paula Presidente conferiu em', 'Pudim da casa, R$ 14,00'], 'com quem conferiu e o brinde');
    await fim(t, 'o erro foi nosso');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: comATela('tela · os casos à parte', { proximas: { [CONFERIR]: ['cozinha · o pedido saiu certo', 'cozinha · ninguém lembra'] } }) });
    const { page, S } = t;
    for (const [p, qual, resposta, gravada] of [[VERA, /^O pedido saiu certo/, 'saiu_certo', 'cozinha · o pedido saiu certo'], [CAIO, /^Ninguém lembra/, 'ninguem_lembra', 'cozinha · ninguém lembra']]) {
      const g = await abrirPessoa(t, p);
      await botao(g, 'Já perguntei').click();
      const d = painel(page, 'O que a cozinha disse?');
      await d.getByRole('radio', { name: qual }).check();
      await botao(d, 'Continuar').click();
      ok(await sumiu(d), `${p.nome}: a resposta da cozinha fecha o diálogo`);
      ok(await ate(async () => (await campoDoTexto(g).inputValue()) === R[gravada].mensagem.texto), `${p.nome}: a mensagem é a desta resposta`);
      await mostra(g, daGaveta(R[gravada]), `${p.nome}: e o que vai junto também`);
      ok((await tem(g, 'Trocar o brinde')) === (p === CAIO), `${p.nome}: ${p === CAIO ? 'com' : 'sem'} brinde para trocar`);
      ok(await botao(g, 'Mandar').isEnabled(), `${p.nome}: pronta para mandar`);
      await foi(() => envios(S, CONFERIR).at(-1), { versao: 0, resposta }, `${p.nome}: o que foi à porta`);
      await semAvisos(page);
      await esc(page, g, null, p.nome);
    }
    await fim(t, 'o pedido que saiu certo, e o que ninguém lembra');
  });

  // ───────────────────────────────────────────── a conversa que fechou ─────────────
  await parte(async () => {
    // o gerente pede, o presidente espera e depois paga
    let t = await abrir(1280, { S: servidor({ quem: 'gerente', telas: { '': R['tela · gerente'] }, gavetas: porId(R['gavetas · gerente']), proximas: { [PEDIR]: ['pedido ao presidente'] } }) });
    let g = await abrirPessoa(t, PRISCILA);
    await botao(g, 'Pedir ao presidente').dblclick();
    ok(await avisou(t.page, 'Pedido feito, com o prazo.'), 'o gerente pede ao presidente');
    await foi(() => envios(t.S, PEDIR), [{ versao: PRISCILA.versao }], 'uma vez só');
    await mostra(g, ['O presidente já recebeu o pedido', 'Em 14/01 às 10:00.'], 'e a gaveta diz que ele já recebeu');
    ok(!(await tem(g, 'Pedir ao presidente')), 'sem pedir outra vez');
    await fim(t, 'o gerente pede ao presidente');

    t = await abrir(1280, {
      S: servidor({
        telas: { '': R['tela · o gerente pediu'] }, gavetas: porId([R['fechada · o gerente pediu']]), proximas: { [ESPERAR]: ['esperando'], [MANDAR]: ['mandada · paga'] },
        depois: { [ESPERAR]: [{}], [MANDAR]: [{ telas: { '': R['tela · depois de todas'] } }] },
      }),
    });
    const { page, main, S } = t;
    await mostra(main, ['Nara Gerente pediu que você responda a Priscila', 'O gerente pediu a sua resposta'], 'o pedido do gerente vem no alto da lista do presidente');
    g = await abrirPessoa(t, PRISCILA);
    await mostra(g, ['Nara Gerente pediu que você responda'], 'e na gaveta');
    await botao(g, 'Esperar a pessoa chamar').click();
    ok(await avisou(page, 'Combinado. Pergunto de novo na véspera do prazo.'), 'esperar fica combinado');
    await foi(() => envios(S, ESPERAR), [{ versao: 1 }], 'com a versão vista');
    await mostra(g, ['Estou esperando a pessoa chamar.'], 'e a gaveta diz que está esperando');
    ok(!(await tem(g, 'Esperar a pessoa chamar')) && !envios(S, MANDAR).length, 'nada foi mandado nem cobrado');
    await semAvisos(page);
    await botao(g, `Mandar por ${reais('0,04')}`).click();
    const d = painel(page, 'Mandar a desculpa para Priscila');
    await botao(d, `Mandar por ${reais('0,04')}`).dblclick();
    ok(await avisou(page, 'Mandada. Só a desculpa, sem brinde.'), 'a mensagem paga só sai com o preço à vista e o segundo toque');
    await mandou(S, MANDAR, { versao: 2, texto: '', brinde: '', marca: '', paga: true }, 'e vai uma vez, sem brinde nem texto da pessoa');
    await mostra(g, ['Por onde', 'Pela mensagem paga', 'Foi junto', 'Nada'], 'a gaveta diz por onde foi');
    await fim(t, 'o presidente responde a conversa fechada');
  });
  await parte(async () => {
    // falta a Meta liberar o texto
    const lendo = R['fechada · a Meta está lendo'];
    const t = await abrir(1280, { S: comATela('tela · os casos à parte', { proximas: { [MODELO]: [FALHA, 'modelo · pedido'] }, depois: { [MODELO]: [{ gavetas: { ...porId(A_PARTE), [NINA.id]: lendo } }] } }) });
    const { page, S } = t;
    const g = await abrirPessoa(t, NINA);
    await mostra(g, ['Falta a Meta liberar o texto'], 'sem o texto liberado, a gaveta diz o que falta');
    const naoPaga = async () => !(await g.getByRole('button', { name: /^Mandar/ }).count());
    ok(await naoPaga(), 'e não oferece a mensagem paga');
    await botao(g, 'Pedir a liberação à Meta').dblclick();
    await mostra(g, [SEM_RESPOSTA], 'a falha é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    ok(envios(S, MODELO).length === 1, 'dois toques, um pedido só');
    await botao(g, 'Pedir a liberação à Meta').click();
    ok(await avisou(page, 'Pedido feito. A Meta costuma responder em minutos.'), 'o pedido foi feito');
    await mostra(g, ['A Meta ainda está lendo o texto'], 'e a gaveta relê');
    ok((await naoPaga()) && !(await tem(g, 'Pedir a liberação à Meta')), 'sem pedir de novo nem mandar antes dela');
    await fim(t, 'a liberação da Meta');
  });

  // ───────────────────────────────────────────── não mandar, voltar atrás e o endereço ─────────────
  await parte(async () => {
    const t = await abrir(1280, {
      S: comATela('tela · os casos à parte', {
        proximas: { [NAO_MANDAR]: ['não mandar', 'já falei'], [VOLTAR_ATRAS]: ['voltou atrás'] },
        depois: { [NAO_MANDAR]: [{ telas: { '': R['tela · depois do não mandar'] } }], [VOLTAR_ATRAS]: [{ telas: { '': R['tela · os casos à parte'] } }] },
      }),
    });
    const { page, main, S } = t;
    let g = await abrirPessoa(t, BIA);
    await botao(g, 'Não mandar').click();
    const d = painel(page, 'Não mandar a desculpa?');
    ok(await botao(d, 'Guardar').isDisabled(), 'sem o motivo, não guarda');
    await d.getByRole('radio', { name: /^Não foi erro da loja/ }).check();
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado.'), 'guardado');
    await mostra(g, [...daGaveta(R['não mandar']), 'Por que não foi', 'Não foi erro da loja'], 'a gaveta diz por que não vai, e quem decidiu');
    ok(await ate(async () => (await situacao(main, /^Não mandada 3$/).count()) === 1), 'e ela muda de situação na lista');
    await semAvisos(page);
    await botao(g, 'Voltar atrás').click();
    ok(await avisou(page, 'A pessoa voltou para a lista.'), 'dá para voltar atrás');
    await foi(() => envios(S, VOLTAR_ATRAS), [{ versao: 1 }], 'com a versão vista');
    ok(await ate(async () => (await campoDoTexto(g).inputValue()) === R['voltou atrás'].mensagem.texto), 'e a mensagem está lá de novo');
    await semAvisos(page);
    await esc(page, g, null, 'a que voltou para a lista');

    g = await abrirPessoa(t, LIA);
    ok(!(await tem(g, 'Voltar atrás')) && !(await tem(g, 'Não mandar')), 'fora do prazo, não há o que mandar nem desfazer');
    await botao(g, 'Já falei com a pessoa').click();
    ok(await avisou(page, 'Anotado: a loja falou com a pessoa.'), 'fora do prazo, dá para dizer que a loja falou');
    await foi(() => envios(S, NAO_MANDAR), [{ versao: 0, motivo: 'nao_foi_erro' }, { versao: 0, motivo: 'falei' }], 'cada envio com a versão e o motivo');
    await mostra(g, ['A loja já falou com a pessoa.'], 'e a gaveta diz');
    await semAvisos(page);
    await esc(page, g, null, 'a que a loja já falou');
    g = await abrirPessoa(t, DAVI);
    ok(!(await tem(g, 'Trocar o brinde')) && (await botao(g, 'Mandar só a desculpa').isEnabled()), 'quem já ganhou há pouco recebe só a desculpa');
    await fim(t, 'não mandar');
  });
  await parte(async () => {
    let t = await abrir(1280, { caminho: `/atendimento/problemas?pedido=${HELENA.id}` });
    await mostra(painel(t.page, 'Helena'), daGaveta(HELENA), 'o endereço com o pedido abre a pessoa');
    ok(new URL(t.page.url()).search === '', 'e ele sai do endereço');
    await fim(t, 'o endereço com o pedido');
    t = await abrir(1280, { S: servidor({ proximas: { [UM]: [R['recusa · não existe mais']] } }), caminho: `/atendimento/problemas?pedido=${HELENA.id}` });
    await mostra(painel(t.page, 'Quem teve problema'), [R['recusa · não existe mais'].corpo.message], 'a que não existe mais é dita');
    await fim(t, 'o endereço de uma que saiu');
    t = await abrir(1280, { S: servidor({ proximas: { [UM]: [FALHA] } }) });
    await tocar(daLista(t.main, HELENA));
    const g = painel(t.page, 'Helena');
    await mostra(g, ['Não consegui abrir esta pessoa agora.'], 'a pessoa que não abriu é dita');
    await semOTrecho(t.page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, daGaveta(HELENA), 'e tentar de novo a traz');
    await fim(t, 'a pessoa que não abriu');
  });

  // ───────────────────────────────────────────── o limite e o que o gerente vê ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [LIMITE]: [R['recusa · o limite mudou'], 'limite · guardado'] }, depois: { [LIMITE]: [comAListaDepois('tela · com o limite novo')] } }) });
    const { page, main, S } = t;
    const escolher = async () => {
      await botao(main, 'Mudar o limite').click();
      const d = painel(page, 'Quanto a loja pode dar');
      await d.getByLabel('Por problema', { exact: true }).selectOption('2500');
      await d.getByLabel('Por cliente', { exact: true }).selectOption('60');
      await d.getByLabel('Por dia, em cada loja', { exact: true }).selectOption('10000');
      await d.getByLabel('Por mês, em todas as lojas', { exact: true }).selectOption('80000');
      ok(await botao(d, 'Guardar o limite').isDisabled(), 'sem o PIN, o limite não se guarda');
      await digitarOPin(d);
      return d;
    };
    let d = await escolher();
    await botao(d, 'Guardar o limite').click();
    ok((await avisou(page, R['recusa · o limite mudou'].corpo.message)) && (await sumiu(d)), 'o limite que outra pessoa mudou é dito, e a janela fecha');
    await semAvisos(page);
    d = await escolher();
    await botao(d, 'Guardar o limite').dblclick();
    ok(await avisou(page, 'Guardado. O brinde já entra nas próximas desculpas.'), 'guardado');
    await foi(() => envios(S, LIMITE), Array(2).fill({ caso: 2500, diasPorCliente: 60, dia: 10000, mes: 80000, versao: R.telas[''].limite.versao, pin: PIN }), 'o envio leva os quatro valores, a versão vista e o PIN');
    await mostra(main, ['Até R$ 25,00', '1 a cada 60 dias', 'Até R$ 100,00', 'de R$ 800,00'], 'e a tela já mostra o de agora');
    await fim(t, 'o limite');
  });
  await parte(async () => {
    // o gerente manda com o PIN dele, e não vê valor nenhum
    const DELE = R['gavetas · gerente'];
    const t = await abrir(1280, { S: servidor({ quem: 'gerente', telas: { '': R['tela · gerente'] }, gavetas: porId(DELE), brindes: R['brindes · gerente'], proximas: { [MANDAR]: ['queda'] } }) });
    const { page, main, S } = t;
    await pessoas(main, R['tela · gerente'], 'o gerente vê só a loja dele');
    await semReais(page.locator('body'), 'nenhum valor em reais na tela dele');
    ok(!(await tem(main, 'Mudar o limite')) && !(await tem(main, 'Definir o limite')), 'nem o botão do limite');
    let g = await abrirPessoa(t, PRISCILA);
    await semReais(page.locator('body'), 'nem o preço da mensagem paga');
    ok(!(await tem(g, 'Mandar a mensagem paga')) && (await tem(g, 'Pedir ao presidente')), 'com a conversa fechada, ele pede ao presidente');
    await esc(page, g, null, 'a conversa fechada do gerente');
    g = await abrirPessoa(t, HELENA);
    await botao(g, 'Trocar o brinde').click();
    const d = painel(page, 'Trocar o brinde');
    await d.getByRole('radio', { name: /^Refrigerante lata/ }).check();
    await semReais(page.locator('body'), 'nem o preço dos brindes');
    await botao(d, 'Trocar').click();
    const m = await ateMandar(t, g, HELENA);
    await semReais(page.locator('body'), 'nem na hora de mandar');
    await botao(m, 'Mandar').click();
    await mostra(m, [SEM_RESPOSTA], 'a resposta que se perdeu é dita ao gerente');
    await mandou(S, MANDAR, { versao: 0, texto: HELENA.mensagem.texto, brinde: REFRIGERANTE.chave, marca: R['brindes · gerente'].itens[1].marca, paga: false, pin: PIN }, 'e o envio dele é o mesmo');
    await fim(t, 'o gerente');
  });
  await parte(async () => {
    // o presidente deixou: o gerente manda também com a conversa fechada, sem ver o preço
    const t = await abrir(1280, { S: comATela('tela · a paga com o gerente', { quem: 'gerente', gavetas: porId([A_PAGA_DELE]), proximas: { [MANDAR]: ['queda'] } }) });
    const { page, main, S } = t;
    const g = await abrirPessoa(t, A_PAGA_DELE);
    await botao(g, 'Mandar a mensagem paga').click();
    const d = painel(page, `Mandar a desculpa para ${A_PAGA_DELE.nome}`);
    await mostra(d, [A_PAGA_DELE.paga.frase], 'o gerente lê o que vai antes de mandar a paga');
    await semReais(page.locator('body'), 'e nenhum valor aparece nela');
    await botao(d, 'Mandar a mensagem paga').click();
    await mostra(d, [SEM_RESPOSTA], 'a paga sem resposta é dita');
    await mandou(S, MANDAR, { versao: 0, texto: '', brinde: '', marca: '', paga: true }, 'e o envio diz que é a paga');
    await fim(t, 'a paga com o gerente');
  });

  // ───────────────────────────────────────────── o registro do mês ─────────────
  await parte(async () => {
    const t = await noRegistro(1280, servidor({ proximas: { [REGISTRO]: [FALHA] } }));
    const { page, main, S } = t;
    await mostra(main, ['Não consegui ler o registro do mês agora.'], 'o registro que não veio é dito');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await semOTrecho(main, '0 reclamações', 'e não vira zero');
    await botao(main, 'Tentar de novo').click();
    await reclamacoes(main, R.registro[''], 'tentar de novo traz a lista');
    await situacao(main, /^Abertas/).click();
    await reclamacoes(main, R.registro['sit=aberta'], 'as abertas');
    await situacao(main, /^Resolvidas/).click();
    await reclamacoes(main, R.registro['sit=resolvida'], 'as resolvidas');
    await situacao(main, /^Todas/).click();
    await reclamacoes(main, R.registro[''], 'todas');
    await main.getByLabel('Lugar', { exact: true }).selectOption('ifood');
    await reclamacoes(main, R.registro['lugar=ifood'], 'as de um lugar');
    await main.getByLabel('Lugar', { exact: true }).selectOption('');
    await reclamacoes(main, R.registro[''], 'as de todos os lugares');
    const buscar = main.getByLabel('Buscar', { exact: true });
    await buscar.pressSequentially('cozinha', { delay: 40 });
    await reclamacoes(main, R.registro['busca=cozinha'], 'a busca acha no que foi feito');
    await buscar.fill('nada disso');
    await mostra(main, ['Nada com esses filtros.'], 'a busca que não acha nada diz');
    await botao(main, 'Limpar filtros').click();
    ok(await vazio(buscar), 'e se limpa junto');
    await reclamacoes(main, R.registro[''], 'com a lista inteira de volta');
    await foi(() => consultas(S, REGISTRO), ['', '', 'sit=aberta', 'sit=resolvida', '', 'lugar=ifood', '', 'busca=cozinha', 'busca=nada disso', ''], 'cada filtro pede só o que mudou');

    // o mês passado que demora não aparece com o nome deste
    const soltar = segurar(S, REGISTRO);
    await main.getByLabel('Mês', { exact: true }).selectOption('anterior');
    ok(await ate(async () => (await main.locator(`${TITULO_DO_MES} + p`).textContent()) === '—'), 'enquanto o outro mês não chega, nenhum número');
    await semOTrecho(main, '8 reclamações abertas', 'nem os do mês de antes');
    soltar();
    await reclamacoes(main, R.registro['mes=anterior'], 'e o mês passado chega');
    ok(!vezes(S, PDF), 'nenhuma lista baixada sem ninguém pedir');

    // a lista que se baixa é a do mês da tela
    S.proximas[PDF] = [FALHA];
    await botao(main, 'Baixar a lista').click();
    ok(await avisou(page, 'Não consegui montar a lista agora. Tente de novo.'), 'a lista que não veio é dita');
    ok(!(await temAviso(page, 'Baixou a lista do mês')), 'e não é dada como baixada');
    await semAvisos(page);
    const [baixou] = await Promise.all([page.waitForEvent('download'), botao(main, 'Baixar a lista').click()]);
    ok(/\.pdf$/.test(baixou.suggestedFilename()) && (await avisou(page, 'Baixou a lista do mês, sem o nome dos clientes.')), `a lista desce (${baixou.suggestedFilename()})`);
    await foi(() => consultas(S, PDF), ['mes=anterior', 'mes=anterior'], 'a do mês que está na tela');
    await fim(t, 'a leitura do registro');
  });
  await parte(async () => {
    // anotar: o que falta, a recusa, a resposta que se perdeu e a lista de agora
    const S = servidor({
      registro: { '': R.registro[''] },
      proximas: { [ANOTAR]: [R['recusa · o nome no texto'], 'queda', 'registro · anotada'], [MUDAR]: ['registro · mudada', R['recusa · a reclamação mudou']], [TIRAR]: ['registro · tirada'] },
      depois: { [ANOTAR]: [{ registro: { '': R['registro · depois de anotar'] } }], [MUDAR]: [{ registro: { '': R['registro · depois de mudar'] } }], [TIRAR]: [{ registro: { '': R.registro[''] } }] },
    });
    const t = await noRegistro(1280, S);
    const { page, main } = t;
    const nova = R['registro · anotada'];
    await botao(main, 'Anotar uma reclamação').click();
    let g = painel(page, 'Anotar uma reclamação');
    const [loja, dia, hora, oQue] = ['Loja', 'Dia', 'Hora', 'O que aconteceu'].map((n) => g.getByLabel(n, { exact: true }));
    const falta = async (diz, campo) => {
      await botao(g, 'Salvar').click();
      await mostra(g, [diz], `sem isso não salva: ${diz}`);
      ok(await ate(() => campo.evaluate((el) => el === document.activeElement)), 'e o cursor vai ao campo');
    };
    await g.getByRole('radio', { name: 'Balcão', exact: true }).check();
    await falta('Escolha a loja.', loja);
    await loja.selectOption(CENTRO.id);
    await falta('Escolha um dia de 01/12 a 14/01.', dia);
    await dia.fill('2027-01-12');
    await falta('Diga a hora em que ela chegou.', dia);
    await hora.fill('12:40');
    await falta('Conte o que aconteceu, em poucas palavras.', oQue);
    await oQue.pressSequentially('Esperou na fila sem ser atendido');
    await g.getByLabel('Já foi resolvida', { exact: true }).check();
    await falta('Para marcar como resolvida, conte o que foi feito.', g.getByLabel('O que foi feito', { exact: true }));
    ok((await g.getByLabel('Em que dia', { exact: true }).inputValue()) === '2027-01-14', 'o dia de resolver começa em hoje');
    await g.getByLabel('Já foi resolvida', { exact: true }).uncheck();
    ok(!envios(S, ANOTAR).length, 'e nada foi ao servidor até aqui');

    const corpo = { lojaId: CENTRO.id, lugar: 'balcao', dia: '2027-01-12', hora: '12:40', oQue: nova.oQue, feito: '', resolvida: '' };
    await botao(g, 'Salvar').click();
    await mostra(g, [R['recusa · o nome no texto'].corpo.message], 'o contato no texto é recusado pelo servidor');
    const primeira = await mandou(S, ANOTAR, corpo, 'o envio, campo a campo', 1, 'tentativa');
    await botao(g, 'Salvar').click();
    await mostra(g, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    const segunda = await mandou(S, ANOTAR, corpo, 'a segunda tentativa', 2, 'tentativa');
    await botao(g, 'Salvar').dblclick();
    ok(await avisou(page, 'Reclamação anotada. Ela já está na lista do mês.'), 'anotada');
    const terceira = await mandou(S, ANOTAR, corpo, 'dois toques anotam uma vez', 3, 'tentativa');
    ok(primeira !== segunda && segunda === terceira, 'com a mesma chave, para não anotar duas vezes');
    ok(await sumiu(g), 'o formulário fecha');
    await reclamacoes(main, R['registro · depois de anotar'], 'e ela já está na lista');
    await semAvisos(page);

    // mudar, mudar outra vez com a de agora diferente, e tirar
    const daLinha = R['registro · depois de anotar'].itens.find((x) => x.id === nova.id);
    await tocar(doRegistro(main, daLinha));
    g = painel(page, nova.oQue);
    await mostra(g, ['Aberta', 'A loja ainda não respondeu.', 'Ainda nada. Quando a loja responder, conte aqui.', '12/01 às 12:40'], 'a anotada, aberta');
    const mudar = async (feito) => {
      await botao(g, 'Mudar').click();
      const d = painel(page, 'Mudar a reclamação');
      ok(!(await d.getByLabel('Loja', { exact: true }).count()), 'a loja não muda depois de anotada');
      await d.getByLabel('O que foi feito', { exact: true }).fill(feito);
      return d;
    };
    let d = await mudar('O gerente pediu desculpa na hora');
    await d.getByLabel('Já foi resolvida', { exact: true }).check();
    await d.getByLabel('Em que dia', { exact: true }).fill('2027-01-12');
    await botao(d, 'Salvar').click();
    ok(await avisou(page, 'Reclamação mudada.'), 'mudada');
    await mostra(g, ['Resolvida', 'Em 12/01.', 'O gerente pediu desculpa na hora', 'Mudada', 'Paula Presidente, em 14/01'], 'a gaveta já é a de agora, com quem mudou');
    await reclamacoes(main, R['registro · depois de mudar'], 'e a lista também');
    await semAvisos(page);
    d = await mudar('A loja devolveu o valor');
    await botao(d, 'Salvar').click();
    ok((await avisou(page, R['recusa · a reclamação mudou'].corpo.message)) && (await sumiu(d)), 'a que mudou no meio é dita, e o formulário fecha');
    const { lojaId: _, ...mesma } = corpo;
    await foi(() => envios(S, MUDAR), ['O gerente pediu desculpa na hora', 'A loja devolveu o valor'].map((feito, i) => ({ ...mesma, feito, resolvida: '2027-01-12', versao: i + 1 })), 'cada mudança leva a versão vista, sem a loja');
    await semAvisos(page);
    await botao(g, 'Tirar da lista').click();
    d = painel(page, 'Tirar esta reclamação da lista?');
    await botao(d, 'Tirar da lista').dblclick();
    ok((await avisou(page, 'Ela saiu da lista do mês.')) && (await sumiu(g)), 'tirada, e a gaveta fecha');
    await foi(() => envios(S, TIRAR), [{ versao: 2 }], 'uma vez só, com a versão de agora');
    await reclamacoes(main, R.registro[''], 'e a lista sem ela');
    await fim(t, 'anotar, mudar e tirar');
  });
  await parte(async () => {
    // a do mês passado leva a lista ao mês dela; e sair com algo escrito pergunta
    const S = servidor({ proximas: { [ANOTAR]: ['registro · anotada no mês passado'] }, depois: { [ANOTAR]: [{ registro: { ...R.registro, 'mes=anterior': R['registro · o mês passado, com a nova'] } }] } });
    const t = await noRegistro(1280, S);
    const { page, main } = t;
    await botao(main, 'Anotar uma reclamação').click();
    const g = painel(page, 'Anotar uma reclamação');
    await g.getByRole('radio', { name: 'Telefone', exact: true }).check();
    await g.getByLabel('Loja', { exact: true }).selectOption(CENTRO.id);
    await g.getByLabel('Dia', { exact: true }).fill('2026-12-20');
    await g.getByLabel('Hora', { exact: true }).fill('12:40');
    await g.getByLabel('O que aconteceu', { exact: true }).fill('Esperou na fila sem ser atendido');
    await page.keyboard.press('Escape');
    let d = alerta(page, 'Sair sem salvar?');
    await botao(d, 'Continuar editando').click();
    ok((await sumiu(d)) && (await g.getByLabel('O que aconteceu', { exact: true }).inputValue()) === 'Esperou na fila sem ser atendido', '"Continuar editando" deixa tudo como estava');
    await botao(g, 'Salvar').click();
    ok(await sumiu(g), 'anotada no mês passado');
    await reclamacoes(main, R['registro · o mês passado, com a nova'], 'a lista vai para o mês dela');
    ok((await main.getByLabel('Mês', { exact: true }).inputValue()) === 'anterior', 'com o mês trocado no filtro');
    ok(!(await botao(main, /^Abrir: Reclamação do pedido/).count()), 'e a que só ficou guardada não abre');

    await botao(main, 'Anotar uma reclamação').click();
    await page.keyboard.press('Escape');
    ok(await sumiu(painel(page, 'Anotar uma reclamação')), 'sem nada escrito, sai sem perguntar');
    d = alerta(page, 'Sair sem salvar?');
    ok(!(await d.count()) && envios(S, ANOTAR).length === 1, 'e nada é mandado');
    await fim(t, 'a anotada no mês passado');
  });
  await parte(async () => {
    // cada linha abre a gaveta dela; quem não tem o Atendimento não abre a pessoa
    let t = await noRegistro(1280, servidor({ proximas: { [ANOTADA]: [FALHA] } }));
    const itens = R.registro[''].itens;
    const [anotada, doProblema] = ['anotada', 'problema'].map((tipo) => itens.find((x) => x.tipo === tipo));
    await tocar(doRegistro(t.main, anotada));
    let g = painel(t.page, anotada.assunto);
    await mostra(g, ['Não consegui abrir esta reclamação agora.'], 'a anotada que não abriu é dita');
    ok(!(await tem(g, 'Mudar')) && !(await tem(g, 'Tirar da lista')), 'e não se muda o que não se leu');
    await botao(g, 'Tentar de novo').click();
    await mostra(g, [R['registro · a anotada'].feito], 'tentar de novo a traz');
    await esc(t.page, g, null, 'a anotada');
    await tocar(doRegistro(t.main, doProblema));
    g = painel(t.page, 'Helena');
    await mostra(g, daGaveta(R['registro · o problema']), 'a que veio de quem teve problema abre a pessoa');
    await esc(t.page, g, null, 'a pessoa, do registro');
    await fim(t, 'as gavetas do registro');

    const dele = R['registro · gerente'];
    t = await noRegistro(1280, servidor({ quem: 'semAtendimento', registro: { '': dele } }));
    const problemas = dele.itens.filter((x) => x.tipo === 'problema').length;
    await reclamacoes(t.main, dele, `sem o Atendimento, as ${problemas} de quem teve problema ficam na lista sem o "Abrir"`, problemas);
    await mostra(t.main, ['Loja Norte · janeiro de 2027, até hoje', doProblema.assunto], 'com a loja dele e o assunto delas');
    await fim(t, 'o registro de quem não tem o Atendimento');
  });

  // ───────────────────────────────────────────── os ajustes ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [AJUSTES]: [FALHA], [SALVAR]: [FALHA, 'ajustes · salvos'] } }), caminho: '/mister?parte=avisos', espera: 'main >> text="Não consegui ler os ajustes das avaliações agora."' });
    const { page, main, S } = t;
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(main, 'Tentar de novo').click();
    const campo = (chave) => main.locator(`#avaliacoes-ajustes-${chave}`);
    await campo('tom').waitFor({ timeout: 8000 });
    await campo('tom').selectOption('formal');
    await campo('avisarAte').selectOption('3');
    await campo('resumoSemanal').click();
    await mostra(main, ['3 alterações ainda não salvas'], 'a barra conta as mudanças');
    await botao(main, 'Salvar alterações').click();
    await mostra(main, ['tente de novo.'], 'a falha ao salvar é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    const soltar = segurar(S, SALVAR);
    await botao(main, 'Salvar alterações').click();
    ok(await ate(() => envios(S, SALVAR).length === 2), 'salvar de novo manda de novo');
    await foi(() => envios(S, SALVAR), Array(2).fill({ avisarAte: 3, tom: 'formal', resumoSemanal: false }), 'e só o que mudou vai à porta, cada um com o valor exato');
    await campo('quemManda').selectOption('presidente');
    soltar();
    ok(await avisou(page, 'Ajustes salvos.'), 'salvos');
    await mostra(main, ['1 alteração ainda não salva'], 'o que mudou enquanto salvava continua por salvar');
    ok((await campo('quemManda').inputValue()) === 'presidente' && (await campo('tom').inputValue()) === 'formal', 'com cada campo no lugar');
    await botao(main, 'Descartar').click();
    ok((await campo('quemManda').inputValue()) === 'gerente' && (await focoEm(page, 'avaliacoes-ajustes-titulo')), 'descartar volta ao que está salvo, e o cursor vai ao título');

    // o limite, na mesma janela
    S.proximas[LIMITE] = ['limite · guardado'];
    S.depois[LIMITE] = [{ ajustes: { ...R['ajustes · salvos'], limite: R['tela · com o limite novo'].limite } }];
    await botao(main, 'Mudar o limite').click();
    const d = painel(page, 'Quanto a loja pode dar');
    await d.getByLabel('Por problema', { exact: true }).selectOption('2500');
    await digitarOPin(d);
    await botao(d, 'Guardar o limite').click();
    ok(await avisou(page, 'Guardado. O brinde já entra nas próximas desculpas.'), 'o limite guardado por ali');
    await mostra(main, ['Até R$ 25,00'], 'e os ajustes já mostram o de agora');
    await fim(t, 'os ajustes');
  });
  for (const [rotulo, mudou] of [['com a parte desligada', { modulos: { mister: true, avaliacoes_com_resposta: false } }], ['para o gerente', { quem: 'gerente' }]])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), caminho: '/mister?parte=avisos', espera: 'main h2' });
      await dormir(600);
      ok(!vezes(t.S, AJUSTES) && !(await t.main.locator('#avaliacoes-ajustes-titulo').count()), `Mister, ${rotulo}: a tela é a de sempre, e os ajustes nem são pedidos`);
      await fim(t, `Mister, ${rotulo}`);
    });

  // ───────────────────────────────────────────── em Atendimento ─────────────
  await parte(async () => {
    let t = await noAtendimento(1280, servidor({ proximas: { [TELA]: [FALHA] } }));
    ok(await ate(() => vezes(t.S, TELA) >= 1), 'a tela perguntou por quem teve problema');
    await abrirOMais(t.page);
    const semLer = oItem(t.page, 'não consegui ler agora');
    ok((await ate(() => semLer.isVisible())) && (await semLer.getAttribute('data-conta-problemas')) === '!', 'sem conseguir ler, o item diz, e não mostra zero');
    ok(!(await pedeAPessoa(t.page).count()), 'e o ponto do "Mais" não aparece por uma falha de leitura');
    await voltouAAba(t.page);
    const item = oItem(t.page, '3 pessoas esperam a loja');
    ok(await ate(() => item.isVisible()), 'e na volta à aba ele lê de novo');
    await item.click();
    ok(await ate(() => new URL(t.page.url()).pathname === '/atendimento/problemas'), 'o item leva à página');
    await pessoas(t.main, R.telas[''], 'com a lista');
    await t.page.getByRole('link', { name: 'Voltar ao Atendimento', exact: true }).click();
    ok(await ate(() => new URL(t.page.url()).pathname === '/atendimento'), 'e de lá se volta ao Atendimento');
    await fim(t, 'o item do Atendimento');

    t = await abrir(1280, { S: servidor({ modulos: { avaliacoes_com_resposta: false } }), caminho: '/atendimento', espera: '#bt-mais-atendimento' });
    await dormir(800);
    await abrirOMais(t.page);
    ok(!vezes(t.S, TELA) && !(await oItem(t.page).count()), 'desligada, o Atendimento é o de sempre');
    await fim(t, 'o Atendimento com a parte desligada');
  });
}
