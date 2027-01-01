// Roteiro de tela — A LALAMOVE COMO SEGUNDO SERVIÇO DE ENTREGADOR DE FORA (EF3, mig 669 — `mockups/regem-entregador-de-fora.html`): as mesmas telas do
// roteiro `entregador-de-fora`, agora com dois serviços, e o console da DMS › "Entregador de fora", onde a chave de cada loja é guardada. As respostas
// são as do servidor (`entregador-de-fora-simulada.mjs`), e nenhum serviço de entrega é chamado.
//
//  • Em cada largura, com CADA peça ABERTA: os dois preços do pedido, com a hora que é conta do Regem e quem não leva dizendo por quê; chamar; a resposta
//    que se perdeu; os dois pedidos na mesma corrida, da proposta à entrega; as corridas dela, com cancelar sem o motivo do iFood e conferir no painel dela;
//    qual serviço, ligar e desligar; nenhum serviço ligado; a página do cliente; o console, com guardar e tirar a chave; e tudo com nomes compridos — sem
//    barra para o lado, nada vazando nem esmagado.
//  • Numa largura: o corpo de cada envio, campo a campo; a resposta perdida, que não oferece outro chamado; os dois com o preço que mudou, só um dos dois e
//    o pedido do gerente; o cancelamento que a Lalamove não aceita mais; a chave que não serve, a loja que mudou no meio e a falha de dentro sem a frase
//    dela; e, sem a chave guardada, nenhuma tela fala dela.
import { umaLinha } from './comum.mjs';
import { alerta, ate, avisou, botao, dormir, painel, PAINEIS, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';
import {
  CANCELAR, CHAMAR, comMilhares, comNomesCompridos, CONFERIR, CORRIDAS, DE_FORA, DESLIGAR_LALAMOVE, doGerente, envios, enviosDe, FECHAR, gravada, GUARDAR, LIGAR_LALAMOVE, LISTA, MOTIVOS, NO_CONSOLE,
  NOS_AJUSTES, oPedido, palco, PEDIR, PRECOS, QUANTO, R, SALVAR, segurar, servidor, TIRAR, tocar, vezes,
} from './entregador-de-fora-simulada.mjs';

const DOIS = R['lista · com os dois serviços'];
const VINDO = R['lista · a Lalamove vem vindo'];
const DELA = R['corridas · da Lalamove'];
const JUNTOS = R['lista · os dois juntos'];
const FALHA = R['falha · de dentro'];
const DE_DENTRO = FALHA.corpo.message;
const PIN = '482913';
const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONSOLE = { caminho: '/distribuicao', espera: 'nav button:has-text("Frota")' };
/** Inventadas: nem o começo parece com uma chave de verdade. */
const CHAVE = 'chave-inventada-do-teste';
const SEGREDO = 'segredo-inventado-do-teste';

export default async function roteiroDaLalamove({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const abre = (main, nome) => main.getByRole('button', { name: new RegExp(`^Abrir: ${nome}(?:,|$)`) }).first();
  const noPin = (d) => d.getByLabel('Digite o seu PIN de aprovação', { exact: true });
  const inteira = async (page, rotulo, peca, sel = 'main') => {
    await conferir(page, rotulo, peca, sel);
    const partidos = await valoresPartidos(page, sel);
    ok(!partidos.length, `${rotulo}: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 200)})` : ''}`);
  };
  const noConsole = async (page) => {
    await page.click('nav button:has-text("Entregador de fora")');
    await page.waitForSelector('#console-lalamove-titulo', { timeout: 20000 });
  };
  const daLoja = (main, nome) => main.locator(`[data-loja="${nome}"]`);

  ok(!/"chave"|"segredo"|"credencial"/.test(JSON.stringify(R)), 'nenhuma resposta leva a chave de um serviço');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main } = t);
    };

    await parte(async () => {
      // os dois preços do mesmo pedido, e quem não leva
      await abrirEm({ S: servidor({ lista: DOIS }) });
      await mostra(main, ['Pronto há 7 minutos. Lalamove leva por R$ 9,80 e chega em 15 minutos.', 'Pronto há 4 minutos. iFood leva por R$ 11,50 e entrega às 20:31.', 'Lalamove, em 15 minutos'], `${w}: com os dois serviços`);
      await inteira(page, `${w}: com os dois serviços`, page.locator('#defora-pedidos'));
      await tirar(page, w, 'dois-servicos', w < 700 ? 1900 : 1200);
      g = await abrirPainel(page, abre(main, 'Pedido 801'), 'Pedido 801', `${w}: os dois preços`, ['Na loja às 20:29. Chega às 20:38, a tempo. A hora é conta do Regem.', 'R$ 9,80', 'Melhor', 'Chega às 20:29, a tempo.', 'R$ 11,00']);
      await tirar(page, w, 'dois-precos', w < 700 ? 1300 : undefined);
      d = await abrirPainel(page, botao(g, 'Chamar por R$\u00a09,80'), 'Chamar de fora', `${w}: chamar a Lalamove`, ['Lalamove', 'Chega às 20:38, a tempo', 'A hora é conta do Regem: a Lalamove não diz quando chega.']);
      await tirar(page, w, 'chamar-lalamove');
      await esc(page, d, g, `${w}: chamar a Lalamove`);
      await esc(page, g, null, `${w}: os dois preços`);
      g = await abrirPainel(page, abre(main, 'Pedido 802'), 'Pedido 802', `${w}: quem não leva`, ['A Lalamove não entrega neste endereço.', 'Sem preço', 'R$ 11,50']);
      await esc(page, g, null, `${w}: quem não leva`);
      await fim(t, `${w}: com os dois serviços`);

      await abrirEm({ S: servidor({ lista: R['lista · a Lalamove sem resposta'] }) });
      await mostra(main, ['Não sei se a Lalamove recebeu a corrida: a resposta se perdeu. Não chamo outra sozinho.', 'Wagner, da Lalamove'], `${w}: a Lalamove sem resposta`);
      await inteira(page, `${w}: a Lalamove sem resposta`, page.locator('#defora-pedidos'));
      g = await abrirPainel(page, abre(main, 'Pedido 804'), 'Pedido 804', `${w}: o pedido sem resposta`, ['Não sei se foi', 'A resposta da Lalamove se perdeu. Não chamo outra sozinho.']);
      ok(!(await g.getByRole('button', { name: /^Chamar/ }).count()), `${w}: com a resposta perdida, não se chama outra`);
      await esc(page, g, null, `${w}: o pedido sem resposta`);
      await fim(t, `${w}: a Lalamove sem resposta`);
    });

    await parte(async () => {
      // dois pedidos na mesma corrida: uma linha só, o preço dos dois contra o de cada um
      await abrirEm({ S: servidor({ lista: JUNTOS }) });
      await mostra(main, ['Os pedidos 901 e 902, Loja Norte', 'Mesmo bairro, prontos há 7 e 3 minutos. Lalamove leva os dois por R$ 12,90 e chega em 15 minutos.', 'Lalamove, junto com o 902'], `${w}: os dois juntos`);
      await inteira(page, `${w}: os dois juntos`, page.locator('#defora-pedidos'));
      await tirar(page, w, 'os-dois', w < 700 ? 1900 : 1200);
      g = await abrirPainel(page, abre(main, 'Pedido 901'), 'Pedido 901', `${w}: o pedido com par`, [
        'Lalamove, com o 902', 'Chega às 20:38, a tempo. A hora é conta do Regem.', 'R$ 12,90 pelos dois', 'Melhor', 'R$ 9,80', 'Os dois clientes já pagaram de taxa', 'R$ 16,00', 'Sobra', 'R$ 3,10',
      ]);
      await tirar(page, w, 'o-pedido-com-par', w < 700 ? 1300 : undefined);
      d = await abrirPainel(page, botao(g, 'Chamar os dois por R$\u00a012,90'), 'Chamar de fora', `${w}: chamar os dois`, [
        '901 e 902, Centro, Loja Norte', 'Às 20:38 e às 20:42, a tempo', 'R$ 12,90, contra R$ 19,90 em duas corridas', 'Chamar por R$ 12,90',
      ]);
      await tirar(page, w, 'chamar-os-dois');
      await esc(page, d, g, `${w}: chamar os dois`);
      d = await abrirPainel(page, botao(g, 'Só este por R$\u00a09,80'), 'Chamar de fora', `${w}: só um dos dois`, ['Pedido 901, Centro', 'Chega às 20:38, a tempo', 'Chamar por R$ 9,80']);
      await semOTrecho(d, 'em duas corridas', `${w}: só um não fala dos dois`);
      await esc(page, d, g, `${w}: só um dos dois`);
      await esc(page, g, null, `${w}: o pedido com par`);
      await fim(t, `${w}: os dois juntos`);

      // com os nomes e os valores de uma rede de verdade
      await abrirEm({ S: servidor({ lista: comMilhares(comNomesCompridos(JUNTOS)) }) });
      await inteira(page, `${w}: os dois, com nomes compridos`, page.locator('#defora-pedidos'));
      g = await abrirPainel(page, abre(main, 'Pedido 901'), 'Pedido 901', `${w}: o par, com nomes compridos`, ['R$ 12.900,00 pelos dois']);
      let partidos = await valoresPartidos(page, PAINEIS);
      ok(!partidos.length, `${w}: o par: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 200)})` : ''}`);
      d = await abrirPainel(page, botao(g, 'Chamar os dois por R$\u00a012.900,00'), 'Chamar de fora', `${w}: chamar os dois, com nomes compridos`, ['contra R$ 19.900,00 em duas corridas']);
      partidos = await valoresPartidos(page, PAINEIS);
      ok(!partidos.length, `${w}: chamar os dois: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 200)})` : ''}`);
      await esc(page, d, g, `${w}: chamar os dois, com nomes compridos`);
      await esc(page, g, null, `${w}: o par, com nomes compridos`);
      await fim(t, `${w}: os dois, com nomes compridos`);

      // na rua, com um cancelado no meio, e a conta por entrega
      await abrirEm({ ...DE_FORA, S: servidor({ corridas: R['corridas · os dois na rua'] }) });
      await mostra(main, ['Pedidos 901 e 902', 'Wagner, da Lalamove. Com os dois pedidos desde 20:34.'], `${w}: os dois na rua`);
      await inteira(page, `${w}: os dois na rua`, page.locator('#defora-corridas'));
      g = await abrirPainel(page, abre(main, 'Pedidos 901 e 902'), 'Pedidos 901 e 902', `${w}: a corrida dos dois`, ['Pegou os dois pedidos na loja', 'Cada cliente acompanha pela página do pedido dele.', 'Os dois clientes pagaram de taxa']);
      ok((await g.getByRole('link', { name: /mapa do serviço/ }).count()) === 1, `${w}: um mapa só para os dois`);
      await tirar(page, w, 'a-corrida-dos-dois', w < 700 ? 1300 : undefined);
      await esc(page, g, null, `${w}: a corrida dos dois`);
      await fim(t, `${w}: os dois na rua`);
      await abrirEm({ ...DE_FORA, S: servidor({ corridas: R['corridas · um dos dois cancelado'] }) });
      g = await abrirPainel(page, abre(main, 'Pedidos 901 e 902'), 'Pedidos 901 e 902', `${w}: um dos dois cancelado`, ['Um dos dois pedidos foi cancelado: o 902. Confira. Cancelar a corrida deixa o outro sem entregador.']);
      await esc(page, g, null, `${w}: um dos dois cancelado`);
      await fim(t, `${w}: um dos dois cancelado`);
      await abrirEm({ ...QUANTO, S: servidor({ custo: R['quanto · com os dois na mesma corrida'] }) });
      await mostra(main, ['2 entregas em 1 corrida', 'R$ 6,75'], `${w}: a conta por entrega`);
      await inteira(page, `${w}: a conta por entrega`, main.getByText('2 entregas em 1 corrida').first());
      await fim(t, `${w}: a conta por entrega`);
    });

    await parte(async () => {
      // as corridas dela
      await abrirEm({ ...DE_FORA, S: servidor({ corridas: DELA }) });
      await mostra(main, ['A resposta se perdeu. Confira no painel da Lalamove se a corrida está lá.', 'Wagner, da Lalamove. Vindo buscar. Deixe o pedido no balcão.', 'Cancelada às 20:17'], `${w}: as corridas da Lalamove`);
      await semOTrecho(main, 'Portal do Parceiro', `${w}: as corridas da Lalamove não mandam ao Portal do iFood`);
      await inteira(page, `${w}: as corridas da Lalamove`, page.locator('#defora-corridas'));
      await tirar(page, w, 'corridas-dela', w < 700 ? 1900 : 1200);
      g = await abrirPainel(page, abre(main, 'Pedido 804'), 'Pedido 804', `${w}: a corrida sem resposta`, ['A resposta da Lalamove se perdeu. Não chamo outra sozinho.']);
      d = await abrirPainel(page, botao(g, 'Conferi no painel'), 'O que está no painel da Lalamove?', `${w}: conferir no painel`, ['Procure a corrida no painel da Lalamove.', 'Fica valendo. Diga aqui quando ela acabar.', 'Não está']);
      await tirar(page, w, 'conferir-no-painel');
      await esc(page, d, g, `${w}: conferir no painel`);
      await esc(page, g, null, `${w}: a corrida sem resposta`);
      g = await abrirPainel(page, abre(main, 'Pedido 801'), 'Pedido 801', `${w}: a corrida dela`, ['Pela conta do Regem, a entrega é às 20:38.', 'Wagner, moto', 'Ver no mapa do serviço']);
      await tirar(page, w, 'corrida-dela', w < 700 ? 1300 : undefined);
      t.S.proximas[MOTIVOS] = [gravada(R['motivos · a Lalamove não pede'])];
      d = await abrirPainel(page, botao(g, 'Cancelar a corrida'), 'Cancelar a corrida', `${w}: cancelar a dela`, ['O entregador já aceitou. O serviço pode cobrar uma taxa.', 'Por quê']);
      ok(!(await d.locator('select').count()), `${w}: a Lalamove não pede o motivo dela`);
      await esc(page, d, g, `${w}: cancelar a dela`);
      await esc(page, g, null, `${w}: a corrida dela`);
      await fim(t, `${w}: as corridas da Lalamove`);
    });

    await parte(async () => {
      // qual serviço, ligar e desligar
      await abrirEm({ ...NOS_AJUSTES, S: servidor({ ajustes: R['ajustes · com a Lalamove'] }) });
      await mostra(main, ['Qual serviço', 'Entre os que têm preço', 'O mais barato que chega a tempo', 'Só nas 9 capitais onde ela atende. Cada corrida sai do saldo da loja na Lalamove.'], `${w}: os ajustes com a Lalamove`);
      await inteira(page, `${w}: os ajustes com a Lalamove`, main.locator('[data-servicos="lalamove"]'));
      await tirar(page, w, 'ajustes-com-ela', w < 700 ? 2700 : 1500);
      d = await abrirPainel(page, botao(main, 'Ligar a Lalamove: Loja Centro'), 'Ligar a Lalamove', `${w}: ligar a Lalamove`, ['Pergunto a ela o preço de uma entrega perto da loja', 'Não chama ninguém.', 'vale para os dois serviços juntos.']);
      await tirar(page, w, 'ligar-lalamove');
      await esc(page, d, null, `${w}: ligar a Lalamove`);
      await fim(t, `${w}: os ajustes com a Lalamove`);
      await abrirEm({ ...NOS_AJUSTES, S: servidor({ ajustes: R['ajustes · a Lalamove ligada'] }) });
      d = await abrirPainel(page, botao(main, 'Desligar a Lalamove: Loja Centro'), 'Desligar a Lalamove', `${w}: desligar a Lalamove`, ['o Regem deixa de pedir o preço e de propor um de fora nesta loja.', 'A conta da loja na Lalamove não muda.']);
      await esc(page, d, null, `${w}: desligar a Lalamove`);
      await fim(t, `${w}: a Lalamove ligada`);
      // nenhum serviço ligado, e a Lalamove pronta para ligar
      await abrirEm({ S: servidor({ lista: R['lista · falta ligar a Lalamove'] }), espera: 'text=A Lalamove já está pronta para ligar.' });
      await mostra(main, ['Nenhum serviço ligado', 'Como contratar'], `${w}: falta ligar a Lalamove`);
      ok((await main.getByRole('button', { name: /^Ligar a Lalamove:/ }).count()) === 1, `${w}: só a loja com a chave oferece a Lalamove`);
      await inteira(page, `${w}: falta ligar a Lalamove`, main.getByText('Nenhum serviço ligado').first());
      await fim(t, `${w}: falta ligar a Lalamove`);
    });

    await parte(async () => {
      // a página do cliente
      await abrirEm({ S: servidor({ pagina: R['pagina · com a Lalamove'] }), caminho: '/r/tk310', espera: 'text=Quem traz é Wagner' });
      await mostra(page.locator('body'), ['Quem traz é Wagner, entregador parceiro da Lalamove. Deve chegar por volta das 20:38.', 'Ver onde ele está'], `${w}: a página do cliente`);
      await semOTrecho(page.locator('body'), '4 últimos números', `${w}: a Lalamove não pede os 4 números na porta`);
      await page.addStyleTag({ content: '.leaflet-pane { display: none }' });
      await conferir(page, `${w}: a página do cliente`, page.getByRole('link', { name: 'Ver onde ele está' }), '[role="note"]');
      await fim(t, `${w}: a página do cliente`);
    });

    await parte(async () => {
      // o console da DMS
      await abrirEm({ ...CONSOLE, S: servidor({ console: comNomesCompridos({ ...R['console · a busca'], lojas: [R['console · com uma loja'].lojas[0], R['console · a busca'].lojas[1]] }) }) });
      await noConsole(page);
      const COMPRIDA = 'Loja da Avenida das Palmeiras, esquina com a praça da estação';
      await mostra(main, [COMPRIDA, 'Com chave, falta a loja ligar', 'Chave de teste, final 0000. Guardada por Suporte do Teste', 'Sem chave', 'Falta no cadastro da loja: o telefone.'], `${w}: o console`);
      await inteira(page, `${w}: o console`, daLoja(main, COMPRIDA));
      await tirar(page, w, 'console', w < 700 ? 1400 : undefined);
      d = await abrirPainel(page, botao(main, `Trocar a chave de ${COMPRIDA}`), `Chave da Lalamove, ${COMPRIDA}`, `${w}: guardar a chave`, ['API Key', 'API Secret', 'De onde é esta chave?', 'Produção, com corridas de verdade']);
      ok((await d.getByLabel('API Secret').getAttribute('type')) === 'password', `${w}: o segredo não aparece enquanto se digita`);
      ok(await botao(d, 'Conferir e guardar').isDisabled(), `${w}: sem as três partes, não guarda`);
      await tirar(page, w, 'guardar-chave');
      await esc(page, d, null, `${w}: guardar a chave`);
      await tocar(botao(main, `Tirar a chave de ${COMPRIDA}`));
      d = alerta(page, `Tirar a chave de ${COMPRIDA}?`);
      await mostra(d, ['A Lalamove some desta loja na hora', 'A conta da loja na Lalamove não muda.'], `${w}: tirar a chave`);
      await conferir(page, `${w}: tirar a chave`, d, PAINEIS);
      await esc(page, d, null, `${w}: tirar a chave`);
      await fim(t, `${w}: o console`);
    });
  }

  // ───────────────────────────────────────────── sem a chave guardada, nenhuma tela fala dela ─────────────
  for (const [rotulo, opcoes] of [
    ['a lista', {}],
    ['os ajustes', NOS_AJUSTES],
    ['nenhum serviço', { S: servidor({ lista: R['lista · nenhum serviço'] }) }],
  ])
    await parte(async () => {
      const t = await abrir(1280, opcoes);
      await dormir(300);
      await semOTrecho(t.page.locator('body'), 'Lalamove', `sem a chave, ${rotulo}: nem o nome da Lalamove`);
      await semOTrecho(t.page.locator('body'), 'Qual serviço', `sem a chave, ${rotulo}: nada a escolher entre serviços`);
      await semOTrecho(t.page.locator('body'), 'Juntar pedidos', `sem a chave, ${rotulo}: nem dois na mesma corrida`);
      await fim(t, `sem a chave, ${rotulo}`);
    });

  // ───────────────────────────────────────────── chamar, e a resposta que se perdeu ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: DOIS, proximas: { [CHAMAR]: [gravada(R['chamar · pela Lalamove'])] } }) });
    const { page, main, S } = t;
    await botao(main, 'Chamar: pedido 801, Loja Centro').click();
    const d = painel(page, 'Chamar de fora');
    await noPin(d).fill(PIN);
    S.lista = VINDO;
    await botao(d, 'Chamar por R$\u00a09,80').click();
    ok(await avisou(page, 'Chamado. O cliente é avisado quando o pedido sair.'), 'a Lalamove foi chamada');
    await mostra(main, ['Wagner, da Lalamove'], 'e a lista relê');
    const [dela] = oPedido('801', DOIS).ofertas;
    const [corpo, ...mais] = envios(S, CHAMAR);
    await foi({ ...corpo, chave: EH_UUID.test(corpo?.chave ?? '') }, { chave: true, pedidoId: oPedido('801', DOIS).id, precoId: dela.precoId, centavos: 980, pin: PIN }, 'o corpo do chamado é o de sempre: quem diz o serviço é o preço');
    ok(!mais.length, 'um toque, um chamado');
    await fim(t, 'chamar a Lalamove');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: DOIS, proximas: { [CHAMAR]: [gravada(R['chamar · a Lalamove sem resposta'])] } }) });
    const { page, main, S } = t;
    await botao(main, 'Chamar: pedido 801, Loja Centro').click();
    const d = painel(page, 'Chamar de fora');
    await noPin(d).fill(PIN);
    S.lista = R['lista · a Lalamove sem resposta'];
    await botao(d, 'Chamar por R$\u00a09,80').click();
    ok(await avisou(page, 'A resposta da Lalamove se perdeu. Não chamo outra sozinho: acompanhe em Delivery › Entregadores.'), 'a resposta que se perdeu é dita com o nome dela');
    await mostra(main, ['Não sei se a Lalamove recebeu a corrida'], 'e fica no que pede você');
    ok(envios(S, CHAMAR).length === 1 && !envios(S, PEDIR).length, 'sem outro chamado');
    await fim(t, 'a resposta perdida da Lalamove');
  });
  await parte(async () => {
    // a pergunta do preço é uma só para os dois serviços
    const t = await abrir(1280, { S: servidor({ lista: { ...DOIS, pedidos: DOIS.pedidos.map((p) => ({ ...p, situacao: 'sem_preco', ofertas: [], recusas: [] })) }, proximas: { [PRECOS]: [gravada({ perguntou: 3, lista: DOIS })] } }) });
    await mostra(t.main, ['Lalamove leva por R$ 9,80'], 'os dois preços chegam juntos');
    await foi(() => envios(t.S, PRECOS), [{}], 'numa pergunta só');
    await fim(t, 'os dois preços');
  });

  // ───────────────────────────────────────────── os dois na mesma corrida ─────────────
  const [PAR] = JUNTOS.juntos;
  const [P901, P902] = PAR.pedidos;
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: JUNTOS, proximas: { [CHAMAR]: [R['recusa · o preço dos dois mudou'], gravada(R['chamar · os dois'])] } }) });
    const { page, main, S } = t;
    await botao(main, 'Chamar: pedidos 901 e 902, Loja Norte').click();
    const d = painel(page, 'Chamar de fora');
    await noPin(d).fill(PIN);
    await botao(d, 'Chamar por R$\u00a012,90').click();
    await mostra(d, ['Era R$ 12,90, e agora é R$ 13,50.', 'Às 20:44 e às 20:48, a tempo', 'R$ 13,50, contra R$ 19,90 em duas corridas'], 'o preço dos dois mudou: pede outra aprovação, com as duas horas');
    await noPin(d).fill(PIN);
    S.lista = R['lista · os dois chamados'];
    await botao(d, 'Chamar por R$\u00a013,50').click();
    ok(await avisou(page, 'Chamado. Os dois clientes são avisados quando os pedidos saírem.'), 'os dois foram chamados');
    ok((await sumiu(d)) && (await ate(async () => (await main.getByText('Wagner, da Lalamove').count()) > 1)), 'e os dois passam a ter quem leve');
    const novo = R['recusa · o preço dos dois mudou'].corpo.details;
    const corpos = envios(S, CHAMAR);
    await foi(
      corpos.map((c) => ({ ...c, chave: EH_UUID.test(c.chave) })),
      [{ chave: true, pedidoId: P901, junto: P902, precoId: PAR.precoId, centavos: 1290, pin: PIN }, { chave: true, pedidoId: P901, junto: P902, precoId: novo.precoId, centavos: 1350, pin: PIN }],
      'o corpo leva os dois pedidos e o valor que o PIN aprovou',
    );
    ok(corpos[0]?.chave !== corpos[1]?.chave, 'outra aprovação, outra chave');
    await fim(t, 'chamar os dois');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: JUNTOS, proximas: { [CHAMAR]: [gravada(R['chamar · pela Lalamove'])] } }) });
    const { page, main, S } = t;
    await abre(main, 'Pedido 902').click();
    await botao(painel(page, 'Pedido 902'), 'Só este por R$\u00a010,10').click();
    const d = painel(page, 'Chamar de fora');
    await noPin(d).fill(PIN);
    await botao(d, 'Chamar por R$\u00a010,10').click();
    ok(await avisou(page, 'Chamado. O cliente é avisado quando o pedido sair.'), 'só um dos dois também se chama');
    const [corpo] = envios(S, CHAMAR);
    await foi({ ...corpo, chave: true }, { chave: true, pedidoId: P902, precoId: oPedido('902', JUNTOS).ofertas[0].precoId, centavos: 1010, pin: PIN }, 'sem o outro no corpo');
    await fim(t, 'só um dos dois');
  });
  await parte(async () => {
    const DELE = R['lista · os dois juntos, para o gerente'];
    const t = await abrir(1280, { S: doGerente({ lista: DELE, proximas: { [PEDIR]: [gravada(R['pedir · os dois'])] } }) });
    const { page, main, S } = t;
    await botao(main, 'Pedir: pedidos 901 e 902').click();
    const d = painel(page, 'Pedir ao presidente');
    await mostra(d, ['901 e 902, Centro', 'Às 20:38 e às 20:42, a tempo', 'em duas corridas'], 'o gerente vê o que pede');
    await botao(d, 'Pedir').click();
    ok(await avisou(page, 'Pedido mandado ao presidente.'), 'o gerente pede os dois');
    await foi(() => envios(S, PEDIR), [{ pedidoId: P901, precoId: PAR.precoId, junto: P902 }], 'num pedido só');
    ok(!envios(S, CHAMAR).length, 'e nada é chamado');
    await fim(t, 'o gerente pede os dois');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: R['lista · o gerente pediu os dois'] }) });
    const { page, main, S } = t;
    await mostra(main, ['Marcos pediu às 20:14. Lalamove leva os dois por R$ 12,90'], 'o presidente vê o pedido dos dois');
    S.lista = JUNTOS;
    await botao(main, 'Agora não: pedidos 901 e 902, Loja Norte').click();
    ok(await avisou(page, 'Certo. Os dois pedidos seguem com os da casa.'), 'e diz que agora não');
    await foi(() => envios(S, FECHAR), [{ pedidoId: P901 }], 'uma vez só: o servidor fecha nos dois');
    await fim(t, 'agora não, nos dois');
  });

  // ───────────────────────────────────────────── cancelar e conferir ─────────────
  await parte(async () => {
    const C801 = DELA.corridas.find((c) => c.pedidos[0].numero === '801');
    const t = await abrir(1280, {
      ...DE_FORA,
      S: servidor({ corridas: DELA, proximas: { [MOTIVOS]: [1, 2].map(() => gravada(R['motivos · a Lalamove não pede'])), [CANCELAR]: [R['recusa · a Lalamove não cancela mais'], gravada(R['cancelar · pela Lalamove'])] } }),
    });
    const { page, main, S } = t;
    const pedir = async () => {
      if (!(await painel(page, 'Pedido 801').count())) await abre(main, 'Pedido 801').click();
      await botao(painel(page, 'Pedido 801'), 'Cancelar a corrida').click();
      const d = painel(page, 'Cancelar a corrida');
      await mostra(d, ['O entregador já aceitou.'], 'o aviso da taxa');
      ok(await botao(d, 'Cancelar a corrida').isDisabled(), 'sem dizer por quê, não cancela');
      await d.getByRole('radio', { name: 'Um da casa voltou' }).check();
      await botao(d, 'Cancelar a corrida').click();
      return d;
    };
    const leituras = vezes(S, CORRIDAS);
    let d = await pedir();
    ok(await avisou(page, 'A Lalamove só deixa cancelar até 5 minutos depois de um entregador aceitar. Fale com ela pelo painel da Lalamove.'), 'passado o prazo dela, a tela diz');
    ok((await sumiu(d)) && (await ate(() => vezes(S, CORRIDAS) > leituras)), 'fecha e relê');
    await semAvisos(page);
    d = await pedir();
    ok(await avisou(page, 'Corrida cancelada.'), 'a Lalamove cancela na hora: não fica "pedido"');
    await foi(() => enviosDe(S, CANCELAR), [1, 2].map(() => ({ id: C801.id, porque: 'Um da casa voltou' })), 'sem o motivo do iFood no corpo');
    await fim(t, 'cancelar a Lalamove');
  });
  await parte(async () => {
    const C804 = DELA.corridas.find((c) => c.pedidos[0].numero === '804');
    const t = await abrir(1280, { ...DE_FORA, S: servidor({ corridas: DELA, proximas: { [CONFERIR]: [gravada(R['conferir · a Lalamove recebeu'])] } }) });
    const { page, main, S } = t;
    await abre(main, 'Pedido 804').click();
    await botao(painel(page, 'Pedido 804'), 'Conferi no painel').click();
    const d = painel(page, 'O que está no painel da Lalamove?');
    await d.getByRole('radio', { name: /^A corrida está lá/ }).check();
    S.corridas = { ...DELA, corridas: DELA.corridas.map((c) => (c.id === C804.id ? R['conferir · a Lalamove recebeu'].corrida : c)) };
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Anotado.'), 'o que a pessoa viu no painel');
    await foi(() => enviosDe(S, CONFERIR), [{ id: C804.id, foi: 'sim' }], 'o corpo da conferência');
    await mostra(main, ['Não sei mais dela. Veja no painel da Lalamove e diga aqui o que houve.'], 'sem o número dela, o fim quem diz é a pessoa');
    await fim(t, 'conferir no painel da Lalamove');
  });

  // ───────────────────────────────────────────── qual serviço, ligar e desligar ─────────────
  await parte(async () => {
    const t = await abrir(1280, { ...NOS_AJUSTES, S: servidor({ ajustes: R['ajustes · com a Lalamove'] }) });
    const { page, main, S } = t;
    const LOJA = R['ajustes · com a Lalamove'].lojas[0];
    await main.locator('#defora-ajustes-escolha').selectOption('primeiro');
    await botao(main, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'qual serviço se salva');
    await foi(() => envios(S, SALVAR), [{ escolha: 'primeiro' }], 'só a escolha vai à porta');
    await semAvisos(page);
    await main.getByRole('switch', { name: 'Juntar pedidos do mesmo bairro' }).click();
    await botao(main, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'juntar dois pedidos se desliga');
    await foi(() => envios(S, SALVAR).slice(1), [{ juntar: false }], 'só ele vai à porta');
    await semAvisos(page);
    S.proximas[LIGAR_LALAMOVE] = [gravada(R['servico · a Lalamove não atende']), gravada(R['servico · a Lalamove sem resposta'])];
    await botao(main, 'Ligar a Lalamove: Loja Centro').click();
    const d = painel(page, 'Ligar a Lalamove');
    const ligar = botao(d, 'Ligar');
    await ligar.click();
    await mostra(d, ['A Lalamove não atende o endereço desta loja.'], 'se ela não atende, diz');
    await ligar.click();
    await mostra(d, ['A Lalamove não respondeu. Tente de novo daqui a pouco.'], 'e sem resposta, também');
    const soltar = segurar(S, LIGAR_LALAMOVE);
    await ligar.click();
    await page.keyboard.press('Escape');
    ok(await d.isVisible(), 'enquanto pergunta, o diálogo não fecha');
    soltar();
    ok(await avisou(page, 'A Lalamove está ligada: Loja Centro.'), 'atendendo, liga');
    await foi(() => envios(S, LIGAR_LALAMOVE), [1, 2, 3].map(() => ({ unidadeId: LOJA.id })), 'só a loja vai');
    ok(await ate(async () => (await botao(main, 'Desligar a Lalamove: Loja Centro').count()) === 1), 'e a loja passa a ter o "Desligar"');
    await semAvisos(page);
    await botao(main, 'Desligar a Lalamove: Loja Centro').click();
    await botao(painel(page, 'Desligar a Lalamove'), 'Desligar').click();
    ok(await avisou(page, 'A Lalamove foi desligada: Loja Centro.'), 'desligar');
    await foi(() => envios(S, DESLIGAR_LALAMOVE), [{ unidadeId: LOJA.id }], 'só a loja vai');
    await fim(t, 'os ajustes da Lalamove');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: R['lista · falta ligar a Lalamove'] }), espera: 'text=A Lalamove já está pronta para ligar.' });
    const leituras = vezes(t.S, LISTA);
    await botao(t.main, 'Ligar a Lalamove: Loja Centro').click();
    await botao(painel(t.page, 'Ligar a Lalamove'), 'Ligar').click();
    ok(await avisou(t.page, 'A Lalamove está ligada: Loja Centro.'), 'dá para ligar pelo "Quem leva?"');
    ok(await ate(() => vezes(t.S, LISTA) > leituras), 'e a lista relê');
    await fim(t, 'ligar pelo "Quem leva?"');
  });

  // ───────────────────────────────────────────── o console da DMS ─────────────
  await parte(async () => {
    for (const [perfil, ve] of [['diretoria', true], ['tecnico', true], ['financeiro', false]]) {
      const t = await abrir(1280, { ...CONSOLE, S: servidor({ doConsole: perfil }) });
      ok(((await t.page.locator('nav button:has-text("Entregador de fora")').count()) > 0) === ve, `${perfil}: ${ve ? 'vê' : 'não vê'} a aba`);
      ok(!vezes(t.S, NO_CONSOLE), `${perfil}: antes de abrir a aba, nada se pede`);
      await fim(t, `o console, ${perfil}`);
    }
  });
  await parte(async () => {
    const t = await abrir(1280, { ...CONSOLE, S: servidor({ proximas: { [NO_CONSOLE]: [FALHA, gravada({ ...R['console · com uma loja'], lojas: [] })] } }) });
    const { page, main, S } = t;
    await noConsole(page);
    await mostra(main, ['Não consegui ler as lojas. Tente de novo.'], 'a falha da lista é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase de dentro');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Nenhuma loja tem a chave da Lalamove. Busque a loja pelo nome para guardar a dela.'], 'sem nenhuma, diz por onde começar');
    S.console = R['console · a busca'];
    await main.getByLabel('Buscar loja ou empresa').fill('  Loja ');
    await botao(main, 'Buscar').click();
    await mostra(daLoja(main, 'Loja Centro'), ['Rede de Teste · Cidade do Teste', 'Sem chave'], 'a busca acha a loja sem chave');
    ok(S.pedidos.at(-1) === `${NO_CONSOLE}?busca=Loja`, `a busca vai ao servidor sem o espaço (${S.pedidos.at(-1)})`);

    // guardar: a que não serve, e a que serve
    S.proximas[GUARDAR] = [R['recusa · a chave não serve']];
    await botao(main, 'Guardar a chave de Loja Centro').click();
    const d = painel(page, 'Chave da Lalamove, Loja Centro');
    const guardar = botao(d, 'Conferir e guardar');
    await d.getByLabel('API Key').fill(` ${CHAVE} `);
    await d.getByLabel('API Secret').fill(SEGREDO);
    ok(await guardar.isDisabled(), 'sem dizer se é de teste ou de produção, não guarda');
    await d.getByRole('radio', { name: /^Teste/ }).check();
    await guardar.click();
    await mostra(d, ['A Lalamove não aceitou esta chave.'], 'a chave que não serve não é guardada');
    await guardar.click();
    await mostra(main, ['Chave de Loja Centro guardada. Falta o presidente ligar a Lalamove nos ajustes da loja.', 'Com chave, falta a loja ligar'], 'guardada');
    ok(await sumiu(d), 'o diálogo fecha');
    const esperado = { id: R['console · a busca'].lojas[0].id, chave: CHAVE, segredo: SEGREDO, ambiente: 'teste', situacaoVista: 'sem_chave' };
    await foi(() => enviosDe(S, GUARDAR), [esperado, esperado], 'o corpo de guardar, com o que a tela mostrou');
    await semOTrecho(page.locator('body'), CHAVE, 'a chave não fica na tela');

    // tirar
    await botao(main, 'Tirar a chave de Loja Centro').click();
    await botao(alerta(page, 'Tirar a chave de Loja Centro?'), 'Tirar a chave').click();
    await mostra(main, ['A chave saiu de Loja Centro. A Lalamove não aparece mais nesta loja.'], 'tirada');
    await foi(() => enviosDe(S, TIRAR), [{ id: esperado.id, situacaoVista: 'com_chave' }], 'o corpo de tirar');

    // outra pessoa mexeu no meio
    const leituras = vezes(S, NO_CONSOLE);
    S.proximas[GUARDAR] = [R['recusa · a loja mudou no console']];
    await botao(main, 'Guardar a chave de Loja Centro').click();
    const e = painel(page, 'Chave da Lalamove, Loja Centro');
    ok((await e.getByLabel('API Key').inputValue()) === '' && (await e.getByLabel('API Secret').inputValue()) === '', 'o diálogo abre vazio: nada do que se digitou antes');
    await e.getByLabel('API Key').fill(CHAVE);
    await e.getByLabel('API Secret').fill(SEGREDO);
    await e.getByRole('radio', { name: /^Produção/ }).check();
    await botao(e, 'Conferir e guardar').click();
    await mostra(main, ['Esta loja mudou desde que você abriu a tela. Confira de novo.'], 'se a loja mudou, a tela diz');
    ok((await sumiu(e)) && (await ate(() => vezes(S, NO_CONSOLE) > leituras)), 'fecha e relê');
    await fim(t, 'o console');
  });
  await parte(async () => {
    const t = await abrir(1280, { ...CONSOLE, S: servidor({ console: { ...R['console · a busca'], ligado: false, lojas: [] } }) });
    await noConsole(t.page);
    await mostra(t.main, ['O entregador de fora está desligado no servidor (ENTREGADOR_DE_FORA).'], 'com a peça desligada, o console diz');
    await t.main.getByLabel('Buscar loja ou empresa').fill('zzz');
    await botao(t.main, 'Buscar').click();
    await mostra(t.main, ['Nenhuma loja com esse nome. Confira como ela está escrita.'], 'a busca que não acha nada');
    await fim(t, 'o console desligado');
  });

  // A frase de dentro de uma falha nunca chega à tela, também nas partes novas.
  await parte(async () => {
    const t = await abrir(1280, { ...NOS_AJUSTES, S: servidor({ ajustes: R['ajustes · com a Lalamove'], proximas: { [LIGAR_LALAMOVE]: [FALHA] } }) });
    await botao(t.main, 'Ligar a Lalamove: Loja Centro').click();
    const d = painel(t.page, 'Ligar a Lalamove');
    await botao(d, 'Ligar').click();
    await ate(async () => (await d.getByRole('alert').count()) > 0);
    await semOTrecho(t.page.locator('body'), DE_DENTRO, 'a falha ao ligar não mostra a frase de dentro');
    ok(await d.isVisible(), 'e o diálogo fica, para tentar de novo');
    await fim(t, 'a falha ao ligar');
  });
}
