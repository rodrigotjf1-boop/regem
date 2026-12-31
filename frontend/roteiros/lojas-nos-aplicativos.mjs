// Roteiro de tela — ARRUMAR NOS APLICATIVOS (mig 646 — `mockups/regem-lojas-nos-aplicativos.html`, AP-1 a AP-6, AP-14 e AP-15): Delivery ›
// Gestão do catálogo › "Arrumar nos aplicativos", e os ajustes em Mister › Avisos e relatórios › Aplicativos. As respostas são as do servidor
// (`lojas-nos-aplicativos-simulada.mjs`), e as datas e as horas saem delas.
//
//  • Em cada largura, com CADA peça ABERTA: a aba do desenho, a gaveta de cada um dos nove assuntos, os seis diálogos, a loja pausada, as duas
//    lojas com nomes compridos e milhões, os estados (ainda não olhei, o iFood não respondeu, tudo certo, nenhum aplicativo, a leitura que
//    falhou), a do gerente e os ajustes com a barra — sem barra para o lado, nada fora da janela, nenhum texto vazando, esmagado nem valor partido.
//  • Numa largura: desligado, sem resposta ou para quem não vê, a Gestão do catálogo é a de sempre; "feito" só depois da resposta do aplicativo,
//    com a tela perguntando de novo e nunca pedindo de novo; o corpo de cada envio, campo a campo (V100, V158); o PIN errado, bloqueado e por
//    criar; o que mudou no meio; a resposta que se perdeu; a falha de dentro sem a frase dela (V37); as três respostas do "Hoje não abre"; "De
//    propósito" e a volta; o passo a passo copiado; a loja pausada e reaberta; o gerente sem nenhum valor, e o pedido dele ao presidente; e só o ajuste que mudou indo à porta (V16).
import { ate, avisou, botao, dormir, focoEm, painel, PAINEIS, semAvisos, sumiu } from './medidas.mjs';
import { umaLinha } from './comum.mjs';
import {
  A_FOTO, ACERTAR, ACOMPANHAR, AJUSTES, ARRUMAR, CRIAR_O_PIN, DE_PROPOSITO, envios, FOTO, FOTO_GUARDADA, HOJE_NAO_ABRE, JA_MUDEI, LIGADO, O_PIN, palco, PAUSAR_A_LOJA, PEDIR, QUADRO, R, REABRIR, RELER,
  SALVAR, segurar, servidor, tocar, vezes, VOLTAR_A_AVISAR, voltouAAba,
} from './lojas-nos-aplicativos-simulada.mjs';

const PIN = '730951';
const DESENHO = R['quadro · presidente'];
const GRANDE = R['quadro · milhões, todas as lojas'];
const daLinha = (assunto, q = DESENHO) => q.linhas.find((l) => l.assunto === assunto);
const [SALADA, FECHADA, PUDIM, SUCO, FILE, HORARIO, PERNIL, TORTA, FERIADO] = ['fora_de_venda', 'loja_fechada', 'sem_estoque', 'voltou', 'preco', 'horario', 'foto', 'tv', 'feriado'].map((a) => daLinha(a));
const FRASE_SECRETA = R['pin · com o PIN'].frase;
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const SEM_RESPOSTA = 'Não consegui falar com o Regem. Se o pedido chegou, a lista mostra.';
const SEM_RESPOSTA_COM_PIN = 'Não consegui falar com o Regem. Digite o PIN e toque de novo: o que já foi feito não se repete.';
const JA_SE_RESOLVEU = 'Isso já se resolveu, e saiu da lista.';
const DINHEIRO = /R\$|\d,\d\d/;

const reais = (c) => `R$ ${(c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const frase = (nome) => R[nome].resultado.frase;
const noAcompanhar = (nome) => ({ ids: R[nome].resultado.acompanhar });
const principal = (l) => l.gaveta.botoes.find((b) => b.principal)?.rotulo;
/** Tudo o que o servidor escreveu para a gaveta desta linha. */
const daGaveta = (l) => [
  `${l.loja} · ${l.ondeTexto}`, l.errado, l.gaveta.frase,
  ...l.gaveta.partes.flatMap((p) => [
    p.titulo, ...(p.pares ?? []).flat(), ...(p.pontos ?? []), ...(p.passos ?? []), ...(p.texto ? [p.texto] : []),
    ...[...(p.previa?.hoje ?? []), ...(p.previa?.depois ?? [])].flatMap((v) => [v.titulo, v.valor, ...(v.sub ? [v.sub] : [])]),
  ]),
  ...l.gaveta.botoes.map((b) => b.rotulo),
];

export default async function roteiroDosAplicativos({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const texto = async (loc) => ((await loc.textContent()) ?? '').replace(/\s+/g, ' ');
  const aba = (main) => main.locator('#painel-aplicativos');
  const lista = (main) => main.locator('section[aria-labelledby="aplicativos-lista"]');
  const linhas = (main) => lista(main).getByRole('button', { name: /^Abrir: / });
  const abrirLinha = (main, l) => botao(lista(main), `Abrir: ${l.nome}`);
  const quantas = (main, n) => ate(async () => (await linhas(main).count()) === n);
  const pede = (main, titulo) => {
    const p = DESENHO.pedem.find((x) => x.titulo.includes(titulo));
    return botao(main, `${p.botao.rotulo}: ${p.titulo}`);
  };
  const situacao = (main, nome) => lista(main).getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const escolher = (d, nome) => d.getByRole('radio', { name: nome }).click();
  const campoDoPin = (d) => d.locator('#aplicativos-pin');
  const desligado = (b) => ate(() => b.isDisabled());
  const vazio = (campo) => ate(async () => (await campo.inputValue()) === '');
  async function digitarOPin(d, pin = PIN) {
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    await campoDoPin(d).fill(pin);
  }
  /** Da lista até o diálogo da linha, pelo botão da gaveta. */
  async function ateODialogo({ page, main }, l, rotulo, nome) {
    await tocar(abrirLinha(main, l));
    await botao(painel(page, l.nome), rotulo).click();
    const d = painel(page, nome);
    await d.waitFor({ timeout: 8000 });
    return d;
  }
  const aoPreco = (t) => ateODialogo(t, FILE, 'Acertar na 99', 'Acertar o preço na 99');

  // ───────────────────────────────────────────── o servidor simulado é fiel ao gravado ─────────────
  ok(!/R\$/.test(JSON.stringify(R['quadro · gerente'])) && !Object.keys(daLinha('preco', R['quadro · gerente']).visto).length, 'o que o servidor manda ao gerente não tem nenhum valor em reais');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    await parte(async () => {
      // a loja do desenho
      const t = await abrir(w);
      const { page, main } = t;
      await mostra(
        main,
        [
          `Loja Norte · olhei ${DESENHO.olhei}`, DESENHO.faixa.titulo, DESENHO.faixa.texto, 'O que pede você', ...DESENHO.pedem.flatMap((p) => [p.titulo, p.texto]), 'Os aplicativos agora', ...DESENHO.agora.flatMap((a) => [a.texto, a.chip.texto]),
          DESENHO.dica, 'O que arrumar', '9 assuntos', ...DESENHO.linhas.flatMap((l) => [l.nome, l.ondeTexto, l.errado, l.peso.texto]), 'Um toque', 'Com o PIN', 'Só no Portal',
        ],
        `${w}: a aba com o que está errado, o que pede você e cada loja agora`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label="O que está errado em cada aplicativo e como se arruma"]').count();
        tabela = await main.locator('table caption', { hasText: 'O que está errado em cada aplicativo e como se arruma' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      await conferir(page, `${w}: a aba`, page.locator('#aplicativos-titulo'), 'main');
      await tirar(page, w, 'aba', w < 700 ? 4600 : 1900);

      // a gaveta de cada assunto, com tudo o que o servidor escreveu; e os diálogos por cima dela
      let g, d;
      const gaveta = async (l) => (g = await abrirPainel(page, abrirLinha(main, l), l.nome, `${w}: a gaveta de "${l.nome}"`, daGaveta(l)));
      const fecharAGaveta = (l) => esc(page, g, null, `${w}: a gaveta de "${l.nome}"`);
      const porCima = async (rotulo, nome, oQue, trechos) => (d = await abrirPainel(page, botao(g, rotulo), nome, `${w}: ${oQue}`, trechos));
      for (const l of [SALADA, PUDIM, SUCO, TORTA]) {
        await gaveta(l);
        await fecharAGaveta(l);
      }
      await gaveta(FECHADA);
      await tirar(page, w, 'loja-fechada', w < 700 ? 1300 : 1000);
      await porCima('Hoje não abre', 'Loja Norte não abre hoje?', 'o "Hoje não abre"', ['É só no iFood: os outros lugares seguem como estão.', ...FECHADA.escolhas.flatMap((e) => [e.titulo, e.texto])]);
      ok(!(await campoDoPin(d).count()), `${w}: só hoje não pede o PIN`);
      await escolher(d, /^Nunca/);
      await mostra(d, [FRASE_SECRETA, 'Digite o seu PIN de aprovação'], `${w}: o "nunca" muda o horário, e pede o PIN`);
      await conferir(page, `${w}: o "nunca" com o PIN`, campoDoPin(d));
      await tirar(page, w, 'hoje-nao-abre', w < 700 ? 1100 : 900);
      await esc(page, d, g, `${w}: o "Hoje não abre"`);
      await fecharAGaveta(FECHADA);

      await gaveta(FILE);
      await tirar(page, w, 'preco', w < 700 ? 1300 : 1000);
      await porCima('Acertar na 99', 'Acertar o preço na 99', 'o preço com a prévia', [
        'É assim que o cliente vai ver:', 'Hoje', reais(FILE.visto.noApp), 'Depois', reais(FILE.visto.noRegem), 'O preço de depois é o do cadastro. Quando a 99 responder, eu leio de novo para conferir.', FRASE_SECRETA,
      ]);
      await tirar(page, w, 'acertar', w < 700 ? 1100 : 900);
      await esc(page, d, g, `${w}: o preço com a prévia`);
      await porCima('É de propósito', 'É de propósito?', 'o "De propósito"', [`${FILE.nome}, só na 99.`, 'Sempre', 'Deixo de mostrar este produto neste lugar', 'Só por 30 dias', `Pergunto de novo em ${DESENHO.perguntoEm}`]);
      await esc(page, d, g, `${w}: o "De propósito"`);
      await fecharAGaveta(FILE);

      await gaveta(PERNIL);
      await porCima('Pôr a foto', `Pôr a foto: ${PERNIL.nome}`, 'a foto', ['A foto tem de ser do prato da loja, tirada de verdade.', 'Vai para o iFood e a 99. No iFood ela aparece quadrada, com o centro da foto.', FRASE_SECRETA]);
      await esc(page, d, g, `${w}: a foto`);
      await fecharAGaveta(PERNIL);

      await gaveta(HORARIO);
      await tirar(page, w, 'portal', w < 700 ? 1300 : 1000);
      await porCima('Já mudei', `Já mudei: ${HORARIO.nome}`, 'o "Já mudei"', ['Mudei em', HORARIO.comoConfiro]);
      await esc(page, d, g, `${w}: o "Já mudei"`);
      await fecharAGaveta(HORARIO);
      await gaveta(FERIADO);
      await fecharAGaveta(FERIADO);

      // a loja inteira
      d = await abrirPainel(page, botao(main, 'Pausar a loja'), 'Pausar Loja Norte', `${w}: pausar a loja`, [
        'A loja inteira para de receber pedido nos aplicativos que você marcar.', 'iFood', '99', '30 minutos', 'Até fechar', `Hoje a loja fecha às ${DESENHO.pausa.fecha}`, 'Reabrir antes é um toque, aqui mesmo.', FRASE_SECRETA,
      ]);
      await d.locator('#aplicativos-motivo').selectOption('outro');
      await d.locator('#aplicativos-motivo-texto').waitFor();
      await conferir(page, `${w}: pausar a loja com o motivo escrito`, d.locator('#aplicativos-motivo-texto'));
      await tirar(page, w, 'pausar', w < 700 ? 1300 : 1100);
      await esc(page, d, null, `${w}: pausar a loja`);
      await fim(t, `${w}: a loja do desenho`);
    });

    await parte(async () => {
      // nomes compridos, milhões e duas lojas
      const t = await abrir(w, { S: servidor({ quadro: GRANDE }) });
      const { page, main } = t;
      await mostra(main, ['Todas as lojas · olhei', GRANDE.faixa.texto, ...GRANDE.pedem.flatMap((p) => [p.titulo, p.texto]), ...GRANDE.agora.flatMap((a) => [a.nome, a.chip.texto]), `${GRANDE.linhas.length} assuntos`, ...new Set(GRANDE.linhas.flatMap((l) => [l.nome, l.loja, l.peso.texto]))], `${w}: as duas lojas, com o nome de cada uma na lista`);
      ok(!(await botao(main, 'Pausar a loja').count()), `${w}: com todas as lojas, nenhuma se pausa inteira por aqui`);
      await conferir(page, `${w}: as duas lojas`, page.locator('#aplicativos-titulo'), 'main');
      await tirar(page, w, 'grande', w < 700 ? 8600 : 2900);
      const cara = GRANDE.linhas.find((l) => l.assunto === 'preco' && l.peso.texto.includes('4.479.440'));
      const qual = GRANDE.linhas.filter((l) => l.nome === cara.nome).indexOf(cara);
      const g = await abrirPainel(page, abrirLinha(main, cara).nth(qual), cara.nome, `${w}: a gaveta de milhões`, daGaveta(cara));
      const d = await abrirPainel(page, botao(g, principal(cara)), 'Acertar o preço no iFood', `${w}: o preço de milhares`, [reais(cara.visto.noApp), reais(cara.visto.noRegem)]);
      await tirar(page, w, 'acertar-milhares', w < 700 ? 1200 : 900);
      await esc(page, d, g, `${w}: o preço de milhares`);
      await esc(page, g, null, `${w}: a gaveta de milhões`);
      await fim(t, `${w}: as duas lojas`);
    });

    await parte(async () => {
      // os estados
      for (const [rotulo, quadro, trechos, sem] of [
        ['ainda não olhei', 'quadro · ainda não olhei', ['Ainda não olhei os aplicativos', 'A primeira leitura acontece sozinha em alguns minutos.', 'Nada pede você agora.'], 'Tudo certo nos aplicativos'],
        ['o iFood não respondeu', 'quadro · o iFood não respondeu', [...R['quadro · o iFood não respondeu'].avisos, 'Tentar de novo', '9 assuntos'], 'Ainda não olhei os aplicativos'],
        ['tudo certo', 'quadro · tudo certo', ['Tudo certo nos aplicativos', `Preço, pausa e horário estão iguais ao cadastro. Olhei ${R['quadro · tudo certo'].olhei}.`, 'Tudo aberto', 'Nada pede você agora.'], 'O que arrumar'],
        ['nenhum aplicativo', 'quadro · nenhum aplicativo', ['Nenhum aplicativo ligado', 'Ligue o iFood ou a 99 em Delivery › Configurações › Integrações, e eu passo a conferir por aqui.'], 'Olhar agora'],
        ['a loja pausada', 'quadro · a loja pausada', ['iFood: pausa até 12:30', 'O aplicativo confirmou.', '99: pausa até 12:30', 'O aplicativo não aceitou a pausa. A 99 não respondeu.', 'Reabrir'], 'Pausar a loja'],
      ]) {
        const t = await abrir(w, { S: servidor({ quadro: R[quadro] }) });
        await mostra(aba(t.main), trechos, `${w}: ${rotulo}`);
        await semOTrecho(aba(t.main), sem, `${w}: ${rotulo}, sem "${sem}"`);
        await conferir(t.page, `${w}: ${rotulo}`, t.page.locator('#aplicativos-titulo'), 'main');
        await tirar(t.page, w, rotulo.replaceAll(' ', '-'));
        await fim(t, `${w}: ${rotulo}`);
      }
      const t = await abrir(w, { S: servidor({ proximas: { [QUADRO]: [FALHA] } }), espera: 'text="Não consegui abrir esta parte agora. Nada mudou nos aplicativos."' });
      await conferir(t.page, `${w}: a leitura que falhou`, botao(t.main, 'Tentar de novo'), 'main');
      await fim(t, `${w}: a leitura que falhou`);
    });

    await parte(async () => {
      // o gerente: a mesma lista, sem valor nenhum
      const doGerente = R['quadro · gerente'];
      const t = await abrir(w, { S: servidor({ quem: 'gerente', quadro: doGerente }) });
      const { page, main } = t;
      await mostra(main, [doGerente.dica, 'Tirar Torta de limão da TV', '9 assuntos', 'Com o presidente'], `${w}: a vista do gerente`);
      ok(!DINHEIRO.test(await texto(aba(main))), `${w}: nenhum valor em reais na tela do gerente`);
      await conferir(page, `${w}: a vista do gerente`, page.locator('#aplicativos-titulo'), 'main');
      await tirar(page, w, 'gerente', w < 700 ? 4400 : 1800);
      for (const l of doGerente.linhas.filter((x) => ['loja_fechada', 'voltou', 'preco', 'foto'].includes(x.assunto))) {
        const g = await abrirPainel(page, abrirLinha(main, l), l.nome, `${w}: a gaveta de "${l.nome}", do gerente`, daGaveta(l));
        ok(!DINHEIRO.test(await texto(g)), `${w}: "${l.nome}", sem valor em reais para o gerente`);
        await esc(page, g, null, `${w}: "${l.nome}", do gerente`);
      }
      await fim(t, `${w}: a vista do gerente`);
    });

    await parte(async () => {
      // os ajustes, em Mister › Avisos e relatórios
      const t = await abrir(w, { caminho: '/mister?parte=avisos', espera: '#aplicativos-ajustes-titulo' });
      const { page, main } = t;
      const ajustes = main.locator('section[aria-labelledby="aplicativos-ajustes-titulo"]');
      await mostra(ajustes, ['Aplicativos', 'O que conferir', 'Loja fechada na hora de abrir', 'Avisa 5 minutos depois do horário.', 'Quem confirma', 'Pausar ou religar um produto', 'Um toque', 'Preço, horário e foto', 'Pausar a loja inteira', 'Seu PIN'], `${w}: os ajustes dos aplicativos`);
      await ajustes.locator('#aplicativos-ajustes-limitePreco').selectOption('100');
      await mostra(ajustes, ['1 alteração ainda não salva', 'Salvar alterações'], `${w}: a barra dos ajustes`);
      await conferir(page, `${w}: os ajustes com a barra`, botao(ajustes, 'Salvar alterações'), 'section[aria-labelledby="aplicativos-ajustes-titulo"]');
      await botao(ajustes, 'Salvar alterações').scrollIntoViewIfNeeded();
      await tirar(page, w, 'ajustes', w < 700 ? 2600 : 1500);
      await fim(t, `${w}: os ajustes`);
    });
  }

  // ───────────────────────────────────────────── desligado, a tela é a de sempre ─────────────
  for (const [rotulo, mudou, pergunta] of [
    ['com o recurso desligado', { ligado: { ligado: false } }, true],
    ['com a resposta fora do formato', { ligado: [] }, true],
    ['sem resposta', { proximas: { [LIGADO]: [FALHA] } }, true],
    ['para a supervisão', { quem: 'supervisao' }, false],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), espera: `main >> text=${PUDIM.nome}` });
      await dormir(400);
      ok(!(await t.main.getByRole('tab').count()), `${rotulo}: a Gestão do catálogo não ganha abas`);
      ok(!vezes(t.S, QUADRO) && vezes(t.S, LIGADO) === (pergunta ? 1 : 0), `${rotulo}: nada dos aplicativos é pedido ao servidor`);
      await semOTrecho(t.page.locator('body'), DE_DENTRO, `${rotulo}: nenhuma falha aparece`);
      await fim(t, rotulo);
    });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ comAsOutras: true }), caminho: '/catalogo', espera: `main >> text=${PUDIM.nome}` });
    const abas = 'Produtos e preços|Conferir com os apps|Arrumar nos aplicativos|Lucro de cada prato';
    ok(await ate(async () => (await t.main.getByRole('tab').allTextContents()).join('|') === abas), 'ligado, a aba entra ao lado de "Conferir com os apps"');
    ok(!vezes(t.S, QUADRO), 'e só lê quando é aberta');
    await t.main.getByRole('tab', { name: 'Arrumar nos aplicativos', exact: true }).click();
    await mostra(t.main, [DESENHO.faixa.titulo], 'a aba aberta pelo toque');
    await fim(t, 'a aba ao lado das outras');
  });

  // ───────────────────────────────────────────── ler, reler e filtrar ─────────────
  await parte(async () => {
    const S = servidor({ proximas: { [QUADRO]: [FALHA] } });
    const soltarAPrimeira = segurar(S, QUADRO);
    const t = await abrir(1280, { S, espera: '#painel-aplicativos [aria-busy="true"]' });
    const { page, main } = t;
    await mostra(aba(main), ['Carregando o que está diferente nos aplicativos'], 'enquanto lê, a aba diz que está carregando');
    ok(!(await main.locator('#aplicativos-titulo').count()), 'e não mostra uma lista vazia');
    soltarAPrimeira();
    await mostra(aba(main), ['Não consegui abrir esta parte agora. Nada mudou nos aplicativos.'], 'a leitura que falhou é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(main, 'Tentar de novo').click();
    ok(await quantas(main, 9), 'tentar de novo traz a lista');

    // a releitura que falha guarda o que já estava na tela
    S.proximas[QUADRO] = [FALHA];
    await voltouAAba(page);
    await mostra(aba(main), ['A tela é a da leitura de antes.'], 'a releitura que falhou é dita');
    ok(await quantas(main, 9), 'e a lista de antes continua');
    await botao(main, 'Tentar de novo').click();
    ok(await sumiu(main.getByText('A tela é a da leitura de antes.')), 'a que deu certo tira o aviso');

    // "Olhar agora"
    S.proximas[RELER] = [FALHA, 'quadro · o iFood não respondeu'];
    await botao(main, 'Olhar agora').click();
    ok(await avisou(page, 'Não consegui olhar os aplicativos agora. O que está na tela é da última leitura.'), 'o "Olhar agora" que falhou é dito');
    ok(await quantas(main, 9), 'sem mexer na lista');
    const soltar = segurar(S, RELER);
    await botao(main, 'Olhar agora').click();
    ok(await desligado(botao(main, 'Olhando…')), 'enquanto olha, o botão espera');
    soltar();
    await mostra(aba(main), R['quadro · o iFood não respondeu'].avisos, 'o aplicativo que não respondeu é dito, com a hora do que está na tela');
    ok(await quantas(main, 9), 'e nada muda sozinho na lista');
    S.proximas[RELER] = ['quadro · tudo certo'];
    await botao(main, 'Tentar de novo').click();
    await mostra(aba(main), ['Tudo certo nos aplicativos'], 'e tentar de novo olha outra vez');
    await foi(() => envios(S, RELER), [{}, {}, {}], 'olhar não manda nada além do pedido');
    ok(await sumiu(lista(main)), 'sem nada para arrumar, a lista sai');
    await fim(t, 'ler e reler');
  });
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    const fichas = async () => (await lista(main).getByRole('group', { name: 'Situação', exact: true }).getByRole('button').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim()).join('|');
    ok(await ate(async () => (await fichas()) === 'Tudo 9|Um toque 5|Com o PIN 2|Só no Portal 2'), `as situações contadas, sem a que está vazia (${await fichas()})`);
    await situacao(main, /^Só no Portal/).click();
    ok(await quantas(main, 2), 'a situação filtra');
    await situacao(main, /^Tudo/).click();
    await lista(main).locator('#aplicativos-onde').selectOption('regemboard');
    ok((await quantas(main, 1)) && (await abrirLinha(main, TORTA).count()) === 1, 'o filtro do aplicativo deixa só o que é dele');
    ok(await ate(async () => (await fichas()) === 'Tudo 1|Um toque 1'), 'e as situações contam o que sobrou');
    await lista(main).locator('#aplicativos-onde').selectOption('');
    await lista(main).locator('#aplicativos-busca').fill('file a parm');
    ok((await quantas(main, 1)) && (await abrirLinha(main, FILE).count()) === 1, 'a busca acha sem o acento');
    await lista(main).locator('#aplicativos-busca').fill('nada disso');
    await mostra(lista(main), ['Nada com esse filtro'], 'a busca sem resultado diz');
    await botao(main, 'Limpar filtros').click();
    ok(await quantas(main, 9), 'e limpar traz tudo de volta');

    // o que o aplicativo resolveu sozinho com a gaveta aberta
    await tocar(abrirLinha(main, FECHADA));
    const g = painel(page, FECHADA.nome);
    await g.waitFor();
    S.quadro = R['abrir · feito'].quadro;
    await voltouAAba(page);
    ok((await avisou(page, JA_SE_RESOLVEU)) && (await sumiu(g)), 'o que se resolveu sozinho fecha a gaveta e diz por quê');
    await fim(t, 'os filtros');
  });

  // ───────────────────────────────────────────── a história inteira: "feito" só com a resposta do aplicativo ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    const nenhumPainel = () => sumiu(page.locator(PAINEIS));
    /** O pedido saiu uma vez, a tela perguntou de novo pelos mesmos, e a última frase é a do servidor. */
    async function andou(pedido, nomes, feito, rotulo) {
      ok(await avisou(page, frase(pedido)), `${rotulo}: "${umaLinha(frase(pedido), 60)}"`);
      ok(await avisou(page, frase(feito)), `${rotulo}: e só depois "${umaLinha(frase(feito), 60)}"`);
      await foi(() => envios(S, ACOMPANHAR).slice(-nomes), Array(nomes).fill(noAcompanhar(pedido)), `${rotulo}: a tela perguntou pelos mesmos`);
      await semAvisos(page);
    }

    // abrir a loja, com dois toques seguidos: um pedido só
    Object.assign(S.proximas, { [ARRUMAR]: ['abrir · indo'], [ACOMPANHAR]: ['abrir · ainda indo', 'abrir · feito'] });
    const soltar = segurar(S, ARRUMAR);
    const abrirALoja = pede(main, 'Abrir Loja Norte');
    await abrirALoja.click();
    ok(await desligado(abrirALoja), 'abrir: enquanto o Regem não responde, o botão espera');
    await abrirALoja.click({ force: true }).catch(() => {});
    soltar();
    await mostra(lista(main), [frase('abrir · indo')], 'abrir: a lista diz que está esperando o iFood');
    await andou('abrir · indo', 2, 'abrir · feito', 'abrir');
    await foi(() => envios(S, ARRUMAR), [{ ids: FECHADA.ids }], 'abrir: dois toques, um pedido só');
    ok((await sumiu(abrirALoja)) && (await quantas(main, 8)), 'abrir: a loja sai do que pede você e da lista');

    // a salada tirada de venda
    Object.assign(S.proximas, { [ARRUMAR]: ['pausar a salada · indo'], [ACOMPANHAR]: ['pausar a salada · feito'] });
    await pede(main, 'Salada de frango').click();
    await andou('pausar a salada · indo', 1, 'pausar a salada · feito', 'a salada');
    await foi(() => envios(S, ARRUMAR).at(-1), { ids: SALADA.ids }, 'a salada: o pedido leva o aplicativo em que ela está à venda');
    await semOTrecho(main, DESENHO.faixa.titulo, 'a salada: a faixa do alto sai');

    // o pudim, que a 99 não achou: a gaveta fica, com o que ela disse, e o botão passa a ser só da 99
    Object.assign(S.proximas, { [ARRUMAR]: ['pausar o pudim · indo', 'pausar o pudim na 99 · indo'], [ACOMPANHAR]: ['pausar o pudim · a 99 não achou'] });
    await tocar(abrirLinha(main, PUDIM));
    const doPudim = painel(page, PUDIM.nome);
    ok((await doPudim.getByRole('link', { name: 'Ainda tem', exact: true }).getAttribute('href')) === '/operacao?aba=produtos', 'o pudim: "Ainda tem" leva ao estoque');
    await botao(doPudim, principal(PUDIM)).click();
    await mostra(doPudim, ['Esperando o aplicativo', frase('pausar o pudim · indo')], 'o pudim: a gaveta espera os dois');
    const soNa99 = daLinha('sem_estoque', R['pausar o pudim · a 99 não achou'].quadro);
    await mostra(doPudim, ['Não deu certo', soNa99.andamento.frase, soNa99.errado, principal(soNa99)], 'o pudim: a recusa da 99 fica na gaveta, e o que falta é só ela');
    ok(await avisou(page, frase('pausar o pudim · a 99 não achou')), 'o pudim: e o aviso diz o que deu e o que não deu');
    await conferir(page, 'o pudim que a 99 não achou', doPudim);
    await semAvisos(page);
    S.proximas[ACOMPANHAR] = ['pausar o pudim · só na 99, feito'];
    await botao(doPudim, principal(soNa99)).click();
    await andou('pausar o pudim na 99 · indo', 1, 'pausar o pudim · só na 99, feito', 'o pudim na 99');
    await foi(() => envios(S, ARRUMAR).slice(-2), [{ ids: PUDIM.ids }, { ids: soNa99.ids }], 'o pudim: a segunda vez pede só na 99');
    ok(await nenhumPainel(), 'o pudim: resolvido, a gaveta fecha');
    ok(!(await page.getByText(JA_SE_RESOLVEU).count()), 'o pudim: sem um segundo aviso');

    // o suco que voltou
    Object.assign(S.proximas, { [ARRUMAR]: ['religar · indo'], [ACOMPANHAR]: ['religar · feito'] });
    await pede(main, 'Suco de laranja').click();
    await andou('religar · indo', 1, 'religar · feito', 'o suco');
    await foi(() => envios(S, ARRUMAR).at(-1), { ids: SUCO.ids }, 'o suco: um pedido para os três lugares');

    // o preço, com o PIN
    Object.assign(S.proximas, { [ACERTAR]: ['preço · indo'], [ACOMPANHAR]: ['preço · feito'] });
    await pede(main, 'Filé à parmegiana').click();
    const doPreco = painel(page, FILE.nome);
    await botao(doPreco, 'Acertar na 99').click();
    let d = painel(page, 'Acertar o preço na 99');
    ok(await desligado(botao(d, 'Acertar')), 'o preço: sem o PIN, nada vai');
    await digitarOPin(d);
    await campoDoPin(d).press('Enter');
    ok(await sumiu(d), 'o preço: o Enter do PIN confirma');
    await mostra(doPreco, ['Esperando o aplicativo', frase('preço · indo')], 'o preço: a gaveta espera a 99');
    await andou('preço · indo', 1, 'preço · feito', 'o preço');
    await foi(() => envios(S, ACERTAR), [{ id: FILE.id, de: FILE.visto.noApp, para: FILE.visto.noRegem, pin: PIN }], 'o preço: o envio leva o que a pessoa viu, em centavos, e o PIN');
    ok(await nenhumPainel(), 'o preço: lido de novo e certo, a gaveta fecha');

    // a foto: sobe, vai quadrada ao iFood, e a que ele recusou fica para tentar de novo
    S.proximas[FOTO] = ['foto · o iFood recusou'];
    d = await ateODialogo(t, PERNIL, 'Pôr a foto', `Pôr a foto: ${PERNIL.nome}`);
    await digitarOPin(d);
    ok(await desligado(botao(d, 'Pôr a foto')), 'a foto: sem ela, o PIN não basta');
    await d.locator('#aplicativos-foto').setInputFiles(A_FOTO);
    await d.getByRole('img', { name: `A foto nova de ${PERNIL.nome}`, exact: true }).waitFor({ timeout: 8000 });
    await mostra(d, ['Vai para o iFood, a 99 e o cardápio digital.'], 'a foto: diz a todos os lugares a que ela vai');
    await botao(d, 'Pôr a foto').click();
    ok(await avisou(page, frase('foto · o iFood recusou')), 'a foto: o que deu e o que não deu');
    const daFoto = envios(S, FOTO)[0] ?? {};
    ok(/^data:image\/jpeg;base64,/.test(daFoto.quadrada ?? ''), 'a foto: ao iFood vai uma cópia quadrada');
    await foi({ ...daFoto, quadrada: '' }, { ids: PERNIL.ids, temFoto: false, imagemRef: FOTO_GUARDADA, quadrada: '', pin: PIN }, 'a foto: e o resto é a foto que subiu e o PIN');
    ok(await sumiu(d), 'a foto: o diálogo fecha');
    await semAvisos(page);
    S.quadro = R['quadro · a foto só falta no iFood'];
    await voltouAAba(page);
    const soNoIfood = daLinha('foto', S.quadro);
    const doPernil = painel(page, PERNIL.nome);
    await mostra(doPernil, [`${soNoIfood.loja} · ${soNoIfood.ondeTexto}`, ...soNoIfood.gaveta.partes[0].pares.flat()], 'a foto: a gaveta passa a falar só do iFood');
    S.proximas[FOTO] = ['foto · feito'];
    await botao(doPernil, principal(soNoIfood)).click();
    await mostra(d, ['O Regem já tem a foto deste prato. Falta no iFood.', 'Trocar por outra'], 'a foto: a que o Regem já tem não sobe outra vez');
    await d.getByRole('img', { name: `A foto de ${PERNIL.nome} no Regem`, exact: true }).waitFor({ timeout: 8000 });
    await conferir(page, 'a foto que o Regem já tem', d);
    await digitarOPin(d);
    await botao(d, 'Pôr a foto').click();
    ok(await avisou(page, frase('foto · feito')), 'a foto: mandada ao iFood');
    const deNovo = envios(S, FOTO)[1] ?? {};
    ok(/^data:image\/jpeg;base64,/.test(deNovo.quadrada ?? ''), 'a foto: a cópia quadrada sai da foto nova do cadastro');
    await foi({ ...deNovo, quadrada: '' }, { ids: soNoIfood.ids, temFoto: true, quadrada: '', pin: PIN }, 'a foto: sem mandar outra para o cadastro');
    ok(await nenhumPainel(), 'a foto: e a gaveta fecha');
    await semAvisos(page);

    // a TV
    Object.assign(S.proximas, { [ARRUMAR]: ['TV · indo'], [ACOMPANHAR]: ['queda', 'TV · feito'] });
    await botao(main, 'Tirar: Tirar Torta de limão da TV').click();
    await andou('TV · indo', 2, 'TV · feito', 'a TV, com uma pergunta que se perdeu');
    await foi(() => envios(S, ARRUMAR).at(-1), { ids: TORTA.ids }, 'a TV: o pedido leva só ela');

    // o que só existe no Portal
    S.proximas[JA_MUDEI] = ['já mudei · ainda antigo', 'já mudei · o feriado'];
    await tocar(abrirLinha(main, HORARIO));
    const doHorario = painel(page, HORARIO.nome);
    await botao(doHorario, 'Copiar o passo a passo').click();
    ok(await avisou(page, 'Copiado.'), 'o Portal: o passo a passo se copia');
    const passos = HORARIO.gaveta.partes.find((p) => p.passos);
    await foi(await page.evaluate(() => window.copiado), [`${HORARIO.nome} · ${HORARIO.loja}`, '', `${passos.titulo}:`, ...passos.passos.map((x, i) => `${i + 1}. ${x}`)].join('\n'), 'o Portal: numerado, com a loja no alto');
    await botao(doHorario, 'Já mudei').click();
    d = painel(page, `Já mudei: ${HORARIO.nome}`);
    const mudeiEm = d.locator('#aplicativos-mudei-em');
    const hoje = await mudeiEm.inputValue();
    ok(/^\d{4}-\d{2}-\d{2}$/.test(hoje) && (await mudeiEm.getAttribute('max')) === hoje, 'o Portal: "mudei em" começa em hoje');
    const amanha = new Date(Date.parse(`${hoje}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    await mudeiEm.fill(amanha);
    ok(await desligado(botao(d, 'Guardar')), 'o Portal: um dia que ainda não chegou não vale');
    await mudeiEm.fill(hoje);
    await botao(d, 'Guardar').click();
    ok(await avisou(page, frase('já mudei · ainda antigo')), 'o Portal: o Regem olha na hora, e diz se ainda está antigo');
    await semAvisos(page);
    await tocar(abrirLinha(main, FERIADO));
    await botao(painel(page, FERIADO.nome), 'Já mudei').click();
    d = painel(page, `Já mudei: ${FERIADO.nome}`);
    await mostra(d, [FERIADO.comoConfiro], 'o feriado: o que o Regem não consegue ler, ele diz');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, frase('já mudei · o feriado')), 'o feriado: anotado');
    await foi(() => envios(S, JA_MUDEI), [{ id: HORARIO.id, em: hoje }, { id: FERIADO.id, em: hoje }], 'o Portal: os envios levam só o dia');
    await mostra(main, ['Nada pede você agora.'], 'e nada mais pede você');
    ok((await sumiu(lista(main))) && (await nenhumPainel()), 'com a lista vazia');
    await semAvisos(page);
    await fim(t, 'a história inteira');
  });

  // ───────────────────────────────────────────── a loja inteira ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ quadro: R['quadro · tudo certo'], proximas: { [PAUSAR_A_LOJA]: ['recusa · o PIN errado', 'pausar a loja · pedida'], [REABRIR]: ['reabrir · a 99', 'reabrir · o iFood'] } }) });
    const { page, main, S } = t;
    await botao(main, 'Pausar a loja').click();
    const d = painel(page, 'Pausar Loja Norte');
    const pausar = botao(d, 'Pausar a loja');
    await digitarOPin(d);
    ok(await desligado(pausar), 'pausar: sem o motivo, nada vai');
    const opcoes = (await d.locator('#aplicativos-motivo option').allTextContents()).slice(1);
    await foi(opcoes, S.quadro.pausa.motivos.map((m) => m.rotulo), 'pausar: os motivos são os do Painel do Delivery');
    await d.locator('#aplicativos-motivo').selectOption('outro');
    ok(await pausar.isDisabled(), 'pausar: "outro" pede o motivo escrito');
    await d.locator('#aplicativos-motivo-texto').fill('  Obra na rua  ');
    await escolher(d, /^Até fechar/);
    await d.locator('#aplicativos-pausar-ifood').click();
    await d.locator('#aplicativos-pausar-99food').click();
    ok(await desligado(pausar), 'pausar: sem nenhum aplicativo marcado, nada vai');
    await d.locator('#aplicativos-pausar-ifood').click();
    await pausar.click();
    await mostra(d, [R['recusa · o PIN errado'].corpo.message], 'pausar: o PIN errado é dito');
    ok(await vazio(campoDoPin(d)), 'pausar: e o campo se apaga');
    await d.locator('#aplicativos-pausar-99food').click();
    await d.locator('#aplicativos-motivo').selectOption('pedidos');
    await escolher(d, /^30 minutos/);
    await campoDoPin(d).fill(PIN);
    await pausar.click();
    ok(await avisou(page, frase('pausar a loja · pedida')), 'pausar: pedida nos dois');
    await foi(
      () => envios(S, PAUSAR_A_LOJA),
      [{ aplicativos: ['ifood'], motivo: 'outro', motivoTexto: 'Obra na rua', tempo: 'ate_fechar', pin: PIN }, { aplicativos: ['ifood', '99food'], motivo: 'pedidos', tempo: '30min', pin: PIN }],
      'pausar: cada envio leva os aplicativos marcados, o motivo, o tempo e o PIN',
    );
    ok((await sumiu(d)) && (await focoEm(page, 'aplicativos-titulo')), 'pausar: o botão que abriu saiu da tela, e o cursor vai ao título');
    const pausados = main.getByRole('list', { name: 'Pausados pelo Regem', exact: true });
    await mostra(pausados, ['iFood: pausa até 12:30', 'Pedi a pausa, e o aplicativo ainda não respondeu.'], 'pausar: sem dizer que está pausada antes de o aplicativo responder');
    S.quadro = R['quadro · a loja pausada'];
    await voltouAAba(page);
    await mostra(pausados, ['O aplicativo confirmou.', 'O aplicativo não aceitou a pausa. A 99 não respondeu.'], 'pausar: cada um diz o que respondeu');
    await semAvisos(page);
    await botao(main, 'Reabrir: 99').click();
    ok(await avisou(page, frase('reabrir · a 99')), 'reabrir: um toque, sem o PIN');
    S.quadro = R['quadro · a loja pausada'];
    await voltouAAba(page);
    await botao(main, 'Reabrir: iFood').click();
    ok(await avisou(page, frase('reabrir · o iFood')), 'reabrir: e o outro');
    await foi(() => envios(S, REABRIR), [{ aplicativo: '99food' }, { aplicativo: 'ifood' }], 'reabrir: o envio leva só o aplicativo');
    await fim(t, 'a loja inteira');
  });

  // ───────────────────────────────────────────── o que não muda nada ─────────────
  await parte(async () => {
    // de propósito, e a volta
    const t = await abrir(1280, { S: servidor({ proximas: { [DE_PROPOSITO]: ['de propósito · o preço por 30 dias', 'deixar pausado · o suco'], [VOLTAR_A_AVISAR]: ['voltar a avisar · o preço'] } }) });
    const { page, main, S } = t;
    const d = await ateODialogo(t, FILE, 'É de propósito', 'É de propósito?');
    ok(await d.getByRole('radio', { name: /^Sempre/ }).isChecked(), 'de propósito: começa em "Sempre"');
    await escolher(d, /^Só por 30 dias/);
    await botao(d, 'Guardar').click();
    ok(await avisou(page, frase('de propósito · o preço por 30 dias')), 'de propósito: guardado');
    ok(await sumiu(page.locator(PAINEIS)), 'de propósito: o diálogo e a gaveta fecham');
    await situacao(main, /^De propósito/).click();
    ok((await quantas(main, 1)) && (await abrirLinha(main, FILE).count()) === 1, 'de propósito: o preço passa para a situação dele');
    ok(!(await main.getByRole('button', { name: /Acertar o preço de/ }).count()), 'de propósito: e sai do que pede você');
    await semAvisos(page);
    await tocar(abrirLinha(main, FILE));
    await botao(painel(page, FILE.nome), 'Voltar a avisar').click();
    ok(await avisou(page, frase('voltar a avisar · o preço')), 'de propósito: a volta é um toque');
    await foi(() => envios(S, VOLTAR_A_AVISAR), [{ ids: FILE.ids }], 'de propósito: a volta leva só os ids');
    ok(await sumiu(page.locator(PAINEIS)), 'de propósito: e a gaveta fecha');
    await mostra(lista(main), ['Nada com esse filtro'], 'de propósito: a situação que esvaziou diz, e não some debaixo da pessoa');
    await botao(main, 'Limpar filtros').click();

    // "Deixar pausado" não pergunta nada
    await semAvisos(page);
    await tocar(abrirLinha(main, SUCO));
    await botao(painel(page, SUCO.nome), 'Deixar pausado').click();
    ok(await avisou(page, frase('deixar pausado · o suco')), 'deixar pausado: guardado por hoje');
    await foi(() => envios(S, DE_PROPOSITO), [{ ids: FILE.ids, prazo: '30dias' }, { ids: SUCO.ids, prazo: 'hoje' }], 'de propósito: cada envio leva os ids e o prazo');
    await fim(t, 'de propósito');
  });
  await parte(async () => {
    // "Hoje não abre": só hoje, até a pessoa dizer, e nunca neste dia
    let t = await abrir(1280, { S: servidor({ proximas: { [HOJE_NAO_ABRE]: ['hoje não abre · só hoje', 'hoje não abre · até eu dizer'], [VOLTAR_A_AVISAR]: ['voltar a avisar · a loja'] } }) });
    let { page, main, S } = t;
    let d = await ateODialogo(t, FECHADA, 'Hoje não abre', 'Loja Norte não abre hoje?');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, frase('hoje não abre · só hoje')), 'hoje não abre: só hoje');
    ok(await sumiu(page.locator(PAINEIS)), 'hoje não abre: a gaveta fecha');
    await semAvisos(page);
    await tocar(abrirLinha(main, FECHADA));
    await botao(painel(page, FECHADA.nome), 'Voltar a avisar').click();
    ok(await avisou(page, frase('voltar a avisar · a loja')), 'hoje não abre: dá para voltar atrás');
    await semAvisos(page);
    d = await ateODialogo(t, FECHADA, 'Hoje não abre', 'Loja Norte não abre hoje?');
    await escolher(d, /^Até eu dizer/);
    ok(!(await campoDoPin(d).count()), 'hoje não abre: "Até eu dizer" não pede o PIN');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, frase('hoje não abre · até eu dizer')), 'hoje não abre: até eu dizer');
    await foi(() => envios(S, HOJE_NAO_ABRE), [{ id: FECHADA.id, quando: 'hoje' }, { id: FECHADA.id, quando: 'ate_eu_dizer' }], 'hoje não abre: os envios vão sem o PIN');
    await fim(t, 'hoje não abre');

    const quadro = R['quadro · só a loja fechada'];
    const fechada = daLinha('loja_fechada', quadro);
    t = await abrir(1280, { S: servidor({ quadro, proximas: { [HOJE_NAO_ABRE]: ['recusa · o PIN errado', 'hoje não abre · nunca neste dia'] } }) });
    ({ page, main, S } = t);
    d = await ateODialogo(t, fechada, 'Hoje não abre', 'Loja Norte não abre hoje?');
    await escolher(d, /^Nunca/);
    ok(await desligado(botao(d, 'Guardar')), 'nunca neste dia: sem o PIN, nada vai');
    await digitarOPin(d);
    await botao(d, 'Guardar').click();
    await mostra(d, [R['recusa · o PIN errado'].corpo.message], 'nunca neste dia: o PIN errado é dito');
    await campoDoPin(d).fill(PIN);
    await botao(d, 'Guardar').click();
    ok(await avisou(page, frase('hoje não abre · nunca neste dia')), 'nunca neste dia: o horário da loja muda');
    await foi(() => envios(S, HOJE_NAO_ABRE), Array(2).fill({ id: fechada.id, quando: 'nunca', pin: PIN }), 'nunca neste dia: o envio leva o PIN');
    await mostra(main, [R['hoje não abre · nunca neste dia'].quadro.linhas[0].nome], 'nunca neste dia: o que falta mudar no iFood aparece na lista');
    await fim(t, 'nunca neste dia');
  });

  // ───────────────────────────────────────────── as recusas ─────────────
  await parte(async () => {
    // um toque: já arrumado, a falha de dentro e a resposta que se perdeu
    const t = await abrir(1280, { S: servidor({ proximas: { [ARRUMAR]: ['recusa · já arrumado', 'falha · de dentro', 'queda'] } }) });
    const { page, main, S } = t;
    for (const [recusa, rotulo] of [[R['recusa · já arrumado'].corpo.message, 'o que outra pessoa já arrumou'], [SEM_RESPOSTA, 'a falha de dentro'], [SEM_RESPOSTA, 'a resposta que se perdeu']]) {
      const leituras = vezes(S, QUADRO);
      await pede(main, 'Pudim de leite').click();
      ok(await avisou(page, recusa), `${rotulo}: a tela diz`);
      ok(await ate(() => vezes(S, QUADRO) > leituras), `${rotulo}: e lê de novo, em vez de repetir o pedido`);
      await semOTrecho(page.locator('body'), DE_DENTRO, `${rotulo}: sem a frase da falha de dentro`);
      await semAvisos(page);
    }
    ok(envios(S, ARRUMAR).length === 3 && !vezes(S, ACOMPANHAR), 'cada toque pediu uma vez só');
    await fim(t, 'as recusas de um toque');
  });
  await parte(async () => {
    // com o PIN: errado, a resposta que se perdeu, e o preço que mudou no meio
    const t = await abrir(1280, { S: servidor({ proximas: { [ACERTAR]: ['recusa · o PIN errado', 'queda', 'falha · de dentro', 'recusa · o preço mudou'] } }) });
    const { page, main, S } = t;
    const d = await aoPreco(t);
    const acertar = botao(d, 'Acertar');
    await digitarOPin(d, '111222');
    await acertar.click();
    await mostra(d, [R['recusa · o PIN errado'].corpo.message], 'o PIN errado é dito, com as tentativas que restam');
    ok((await vazio(campoDoPin(d))) && (await focoEm(page, 'aplicativos-pin')), 'o campo se apaga, e o cursor volta a ele');
    for (const rotulo of ['a resposta que se perdeu', 'a falha de dentro']) {
      const leituras = vezes(S, QUADRO);
      await campoDoPin(d).fill(PIN);
      await acertar.click();
      await mostra(d, [SEM_RESPOSTA_COM_PIN], `${rotulo}: o diálogo diz, e pede o PIN de novo`);
      ok((await vazio(campoDoPin(d))) && (await ate(() => vezes(S, QUADRO) > leituras)), `${rotulo}: sem guardar o PIN, e a lista relê`);
      await semOTrecho(page.locator('body'), DE_DENTRO, `${rotulo}: sem a frase de dentro`);
    }
    await campoDoPin(d).fill(PIN);
    await acertar.click();
    ok(await avisou(page, R['recusa · o preço mudou'].corpo.message), 'o preço que mudou no meio é dito');
    ok((await sumiu(d)) && (await painel(page, FILE.nome).isVisible()), 'e a pessoa volta à gaveta, para ver o de agora');
    const corpo = { id: FILE.id, de: FILE.visto.noApp, para: FILE.visto.noRegem };
    await foi(() => envios(S, ACERTAR), [{ ...corpo, pin: '111222' }, ...Array(3).fill({ ...corpo, pin: PIN })], 'as quatro vezes levam o mesmo preço visto');
    await fim(t, 'as recusas com o PIN');
  });
  await parte(async () => {
    let t = await abrir(1280, { S: servidor({ proximas: { [ACERTAR]: ['recusa · o PIN bloqueado'] } }) });
    let d = await aoPreco(t);
    await digitarOPin(d);
    await botao(d, 'Acertar').click();
    await mostra(d, [R['recusa · o PIN bloqueado'].corpo.message], 'o PIN bloqueado é dito');
    await campoDoPin(d).fill(PIN);
    ok(await desligado(botao(d, 'Acertar')), 'e o botão não volta');
    await fim(t, 'o PIN bloqueado');

    t = await abrir(1280, { S: servidor({ pin: R['pin · sem o PIN'] }) });
    d = await aoPreco(t);
    await mostra(d, ['Acertar o preço pede o seu PIN de aprovação, e você ainda não criou.'], 'quem não tem o PIN é avisado');
    ok(!(await botao(d, 'Acertar').count()), 'e não tem o botão de acertar');
    await botao(d, 'Criar o PIN de aprovação').click();
    const g = painel(t.page, 'Criar o PIN de aprovação');
    await g.locator('#pa-senha').fill('senha-de-exemplo');
    await g.locator('#pa-pin').fill(PIN);
    await g.locator('#pa-de-novo').fill(PIN);
    await g.locator('#pa-frase').fill(FRASE_SECRETA);
    t.S.pin = R['pin · com o PIN'];
    await botao(g, 'Salvar o PIN').click();
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    ok(vezes(t.S, O_PIN) === 2 && vezes(t.S, CRIAR_O_PIN) === 1, 'criado o PIN, a pessoa volta ao preço que estava acertando');
    await fim(t, 'criar o PIN no meio');
  });

  // ───────────────────────────────────────────── o gerente ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ quem: 'gerente', quadro: R['quadro · gerente'], proximas: { [ARRUMAR]: ['TV · indo'], [ACOMPANHAR]: ['TV · feito'], [REABRIR]: ['reabrir · o iFood'] } }) });
    const { page, main, S } = t;
    ok(!(await botao(main, 'Pausar a loja').count()), 'o gerente não pausa a loja inteira por aqui');
    for (const l of [FILE, PERNIL]) {
      await tocar(abrirLinha(main, l));
      const g = painel(page, l.nome);
      await mostra(g, ['Preço, horário e foto são com o presidente.'], `"${l.nome}" fica com o presidente`);
      const nomes = (await g.getByRole('button').allTextContents()).map((x) => x.trim()).filter(Boolean);
      ok(!nomes.length, `"${l.nome}": sem nenhum botão de mudar${nomes.length ? ` (${nomes.join(', ')})` : ''}`);
      await page.keyboard.press('Escape');
      await sumiu(g);
    }
    const d = await ateODialogo(t, FECHADA, 'Hoje não abre', 'Loja Norte não abre hoje?');
    ok((await d.getByRole('radio').count()) === 2 && !vezes(S, O_PIN), 'o gerente diz que hoje não abre, e não muda o horário da loja');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await botao(main, 'Tirar: Tirar Torta de limão da TV').click();
    ok(await avisou(page, frase('TV · feito')), 'e resolve o que é de um toque');
    S.quadro = R['quadro · gerente, com a loja pausada'];
    await voltouAAba(page);
    await botao(main, 'Reabrir: iFood').click();
    ok(await avisou(page, frase('reabrir · o iFood')), 'e reabre a loja com um toque');
    await fim(t, 'o gerente');
  });

  // ───────────────────────────────────────────── "Pedir ao presidente" ─────────────
  await parte(async () => {
    const [ANTES, DEPOIS, SEM_QUEM_RECEBA] = ['pedir · o quadro do gerente', 'pedir · feito', 'pedir · o quadro sem quem receba'].map((n) => R[n].quadro ?? R[n]);
    const [PRECO, HORA] = ['preco', 'horario'].map((a) => daLinha(a, ANTES));
    const NOME = 'Pedir ao presidente';
    const t = await abrir(1280, { S: servidor({ quem: 'gerente', quadro: ANTES, proximas: { [PEDIR]: [FALHA, 'pedir · feito', 'recusa · o presidente não recebe'] } }) });
    const { page, main, S } = t;
    await tocar(abrirLinha(main, PRECO));
    let g = painel(page, PRECO.nome);
    await botao(g, NOME).click();
    ok(await avisou(page, SEM_RESPOSTA), 'pedir: a falha de dentro não vira "pedido feito"');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'pedir: nem mostra a frase dela');
    await semAvisos(page);
    if (!(await g.count())) await tocar(abrirLinha(main, PRECO));
    g = painel(page, PRECO.nome);
    await botao(g, NOME).click();
    ok(await avisou(page, frase('pedir · feito')), 'pedir: feito, a tela diz que o presidente recebe pelo Mister');
    await foi(envios(S, PEDIR), Array(2).fill({ ids: PRECO.ids }), 'pedir: o pedido leva só de que linha é');
    ok(!DINHEIRO.test(JSON.stringify(R['pedir · feito'])), 'pedir: e o gerente segue sem nenhum valor em reais');
    await semAvisos(page);
    await page.keyboard.press('Escape');
    await tocar(abrirLinha(main, PRECO));
    g = painel(page, PRECO.nome);
    await mostra(g, daGaveta(daLinha('preco', DEPOIS)), 'pedir: a gaveta passa a dizer quem pediu');
    ok(!(await botao(g, NOME).count()), 'pedir: e o mesmo não se pede duas vezes');
    await page.keyboard.press('Escape');
    await sumiu(g);

    // o presidente parou de receber entre a leitura e o toque
    await tocar(abrirLinha(main, HORA));
    g = painel(page, HORA.nome);
    S.quadro = SEM_QUEM_RECEBA;
    await botao(g, NOME).click();
    ok(await avisou(page, R['recusa · o presidente não recebe'].corpo.message), 'pedir: sem ninguém para receber, a tela diz para falar com ele');
    await semAvisos(page);
    await page.keyboard.press('Escape');
    await voltouAAba(page);
    await tocar(abrirLinha(main, HORA));
    g = painel(page, HORA.nome);
    await mostra(g, ['Já mudei', 'Copiar o passo a passo'], 'pedir: o passo a passo do Portal continua ali');
    ok(await sumiu(botao(g, NOME)), 'pedir: e o botão some enquanto ninguém recebe');
    await fim(t, 'pedir ao presidente');

    // do outro lado, o presidente vê quem pediu, e resolve como sempre
    const DELE = R['pedir · o quadro do presidente'];
    const p = await abrir(1280, { S: servidor({ quadro: DELE }) });
    const linha = daLinha('preco', DELE);
    await tocar(abrirLinha(p.main, linha));
    const d = painel(p.page, linha.nome);
    await mostra(d, [...daGaveta(linha), 'Quem pediu', 'Marina, às 11:07'], 'pedir: o presidente vê quem pediu');
    ok(!(await botao(d, NOME).count()) && (await botao(d, principal(linha)).count()) === 1, 'pedir: e resolve com o botão de sempre');
    await fim(p, 'o pedido visto pelo presidente');
  });

  // ───────────────────────────────────────────── os ajustes, em Mister › Avisos e relatórios ─────────────
  await parte(async () => {
    const S = servidor({ proximas: { [AJUSTES]: [FALHA], [SALVAR]: [FALHA] } });
    const t = await abrir(1280, { S, caminho: '/mister?parte=avisos', espera: 'text="Não consegui ler os ajustes dos aplicativos agora."' });
    const { page, main } = t;
    await botao(main, 'Tentar de novo').click();
    const limite = main.locator('#aplicativos-ajustes-limitePreco');
    await limite.waitFor({ timeout: 8000 });
    await limite.selectOption('100');
    await main.locator('#aplicativos-ajustes-fotoVende').selectOption('0');
    await mostra(main, ['2 alterações ainda não salvas'], 'os ajustes: a barra conta as mudanças');
    await botao(main, 'Salvar alterações').click();
    await mostra(main, ['tente de novo.'], 'os ajustes: a falha ao salvar é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'os ajustes: sem a frase da falha de dentro');
    // o que muda enquanto salva fica por salvar
    const soltar = segurar(S, SALVAR);
    await botao(main, 'Salvar alterações').click();
    await ate(() => envios(S, SALVAR).length === 2);
    await main.locator('#aplicativos-ajustes-horario').click({ force: true });
    soltar();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes: salvos');
    await foi(() => envios(S, SALVAR), Array(2).fill({ limitePreco: 100, fotoVende: 0 }), 'os ajustes: só o que mudou vai, no formato da porta');
    await foi(S.ajustes, R['ajustes · salvos'], 'os ajustes: e o que ficou é o que o servidor gravou');
    ok((await limite.inputValue()) === '100', 'os ajustes: a tela fica com o que foi salvo');
    await mostra(main, ['1 alteração ainda não salva'], 'os ajustes: e o que mudou enquanto salvava continua por salvar');
    await fim(t, 'os ajustes');
  });
  for (const [rotulo, mudou] of [
    ['com o recurso desligado', { ligado: { ligado: false } }],
    ['para o gerente', { quem: 'gerente' }],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), caminho: '/mister?parte=avisos', espera: 'main h2' });
      await dormir(600);
      ok(!(await t.main.locator('#aplicativos-ajustes-titulo').count()) && !vezes(t.S, AJUSTES), `Mister, ${rotulo}: sem os ajustes dos aplicativos, que nem são pedidos`);
      await fim(t, `Mister, ${rotulo}`);
    });
}
