// Roteiro de tela — ENTREGADOR DE FORA, QUANDO FALTA O DA CASA (mig 656 — `mockups/regem-entregador-de-fora.html`, EF-1 a EF-13): Delivery ›
// Painel › "Quem leva?", Entregadores › "De fora", Relatórios de entrega › "De fora", Configurações › "Entregador de fora" e a página do
// cliente. As respostas são as do servidor (`entregador-de-fora-simulada.mjs`), e nenhum serviço de entrega é chamado.
//
//  • Em cada largura, com CADA peça ABERTA: a lista da noite do desenho, a gaveta de cada situação, chamar com o PIN, pedir, esperar,
//    contratar; as corridas com a gaveta de cada uma, cancelar, conferir, mandar de novo e reclamar; quanto custa; os ajustes com a barra; a
//    faixa do Painel; a página do cliente; e tudo de novo com nomes compridos e milhares — sem barra para o lado, nada fora da janela, nenhum
//    texto vazando nem esmagado, nenhum valor partido.
//  • Numa largura: desligado, sem resposta ou para quem só despacha, as quatro telas são as de sempre, e nada se pede; o corpo de cada envio,
//    campo a campo (V100, V158); dois toques, um chamado, e a resposta que se perdeu repetida com a MESMA chave (V149); o preço que mudou pede
//    outro PIN, com outra chave; o teto do dia e o PIN errado ficam no diálogo; quem viu a tela velha relê; a falha de dentro sem a frase dela
//    (V37); e só o ajuste que mudou indo à porta (V16).
import { umaLinha } from './comum.mjs';
import { comOFoco } from './cozinha.mjs';
import { ate, avisou, botao, dormir, focoEm, painel, PAINEIS, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';
import {
  aCorrida, AJUSTES, CANCELAR, CEP, CHAMAR, comMilhares, comNomesCompridos, CONFERIR, CORRIDAS, CUSTO, daPeca, DE_FORA, DESLIGAR, doGerente, envios, enviosDe, ESPERAR, FECHAR, FRASE, gravada, LIGADO, LIGAR,
  LISTA, MOTIVOS, NOS_AJUSTES, oPedido, PAGINA, palco, PEDIR, PIX, PRECOS, QUANTO, QUEM_LEVA, R, SALVAR, segurar, semValores, servidor, tocar, vezes,
} from './entregador-de-fora-simulada.mjs';

const NOITE = R['lista · presidente'];
const UM_SO = R['lista · um só'];
const FALTA = R['lista · o que falta'];
const FALHA = R['falha · de dentro'];
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;
const PIN = '482913';
const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const daOferta = (p) => ({ pedidoId: p.id, precoId: p.ofertas[0].precoId, centavos: p.ofertas[0].centavos });
const PAINEL = { caminho: '/delivery', espera: 'main button:has-text("AVANÇAR")' };

export default async function roteiroDoDeFora({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const partes = async (main, rotulo) => (await main.locator(`[aria-label="${rotulo}"] button`).allTextContents()).map((x) => x.replace(/[\d\s]+$/, '').trim()).join('|');
  /** O "Abrir" da linha: nas corridas, o nome leva também o dia. */
  const abre = (main, nome) => main.getByRole('button', { name: new RegExp(`^Abrir: ${nome}(?:,|$)`) }).first();
  /** O "Quem leva?" de sempre, do pedido 310, pelo AVANÇAR do Painel. */
  const despachar = async (page, main) => {
    const cartao = main.locator('[data-pedido-cartao]', { hasText: 'Marta Dias' }).first();
    if (await cartao.count()) await cartao.click({ position: { x: 60, y: 12 } });
    else await main.locator('table tbody tr', { hasText: 'Marta Dias' }).first().click();
    await tocar(main.locator('button:has-text("AVANÇAR") >> visible=true').first());
    return page.getByRole('dialog').last();
  };
  const noPin = (d) => d.getByLabel('Digite o seu PIN de aprovação', { exact: true });
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const linhas = (main) => main.getByRole('button', { name: /^Abrir: Pedido/ });
  const numaFormaSo = async (main, legenda, rotulo, w) => {
    let [cartoes, tabela] = [0, 0];
    const uma = await ate(async () => {
      cartoes = await main.locator(`ul[aria-label^="${legenda}"]`).count();
      tabela = await main.locator('table caption', { hasText: legenda }).count();
      return cartoes + tabela === 1;
    }, 3000);
    ok(uma && (w >= 640 || cartoes === 1), `${rotulo}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
  };
  /** Aberta e inteira, e nenhum valor em reais partido em duas linhas (ERR-2065). */
  const inteira = async (page, rotulo, peca, sel = 'main') => {
    await conferir(page, rotulo, peca, sel);
    const partidos = await valoresPartidos(page, sel);
    ok(!partidos.length, `${rotulo}: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 200)})` : ''}`);
  };

  // ───────────────────────────────────────────── as respostas gravadas ─────────────
  ok(!/"telefone"|"endereco"|"cliente"|"documento"|"cpf"/i.test(JSON.stringify(R)), 'nenhuma resposta leva dado do cliente');
  ok(R['lista · gerente'].lojas.length === 1 && !R['lista · gerente'].podeChamar, 'o gerente só recebe a loja dele, e não chama');

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main } = t);
    };

    await parte(async () => {
      // a noite do desenho, para o presidente
      await abrirEm();
      await mostra(
        main,
        [
          'O que pede você', 'O pedido 318, Loja Centro', 'Pronto há 7 minutos. iFood leva por R$ 11,00 e entrega às 20:29.', 'Vai a 8,4 km. O mais barato sai por R$ 18,90, acima do teto. Rita entrega 2 minutos depois do prometido.', 'Os da casa', 'Volta às 20:28', 'Faltou',
          'O gasto de hoje', 'de R$ 60,00', 'O que passa do limite do dia não sai.', 'Os pedidos prontos', 'Chamar de fora', 'Passa do teto', 'Jardim Velho, 2,1 km, Loja Centro', 'Léo, às 20:19', 'iFood, entrega às 20:29',
        ],
        `${w}: quem leva`,
      );
      await numaFormaSo(main, 'Os pedidos prontos', `${w}: os pedidos prontos`, w);
      await inteira(page, `${w}: quem leva`, page.locator('#defora-pedidos'));
      await tirar(page, w, 'quem-leva', w < 700 ? 3300 : 1500);

      // o pedido que ninguém da casa leva a tempo, com o chamado e a espera por cima
      g = await abrirPainel(page, abre(main, 'Pedido 318'), 'Pedido 318', `${w}: o pedido`, [
        'Ninguém da casa chega a tempo', 'Pronto há 7 minutos, prometido às 20:45.', 'Quem pode levar', 'Rita, da casa', 'Sai às 20:41. Chega às 20:50, 5 minutos depois do prometido.', 'Chega às 20:29, a tempo.', 'Melhor', 'Quem paga', 'O cliente já pagou de taxa', 'A loja põe',
        'O que o serviço recebe', 'O endereço da entrega.', 'O primeiro nome e o telefone do cliente.', 'Os itens e o valor do pedido não vão.',
      ]);
      await tirar(page, w, 'pedido', w < 700 ? 1300 : undefined);
      d = await abrirPainel(page, botao(g, 'Chamar por R$\u00a011,00'), 'Chamar de fora', `${w}: chamar`, ['iFood', 'Pedido 318, Jardim Velho, 2,1 km, Loja Centro', 'Chega às 20:29, a tempo', 'Hoje na loja', 'A sua frase secreta', 'Digite o seu PIN de aprovação']);
      ok(await botao(d, 'Chamar por R$\u00a011,00').isDisabled(), `${w}: sem o PIN, não chama`);
      await tirar(page, w, 'chamar');
      await esc(page, d, g, `${w}: chamar`);
      d = await abrirPainel(page, botao(g, 'Esperar Rita'), 'Esperar Rita', `${w}: esperar`, ['Chega às 20:50, 5 minutos depois do prometido.', 'Avisar o cliente da hora nova', 'Enquanto esperar, não proponho um de fora neste pedido.']);
      await esc(page, d, g, `${w}: esperar`);
      await esc(page, g, null, `${w}: o pedido`);

      // o que passa do teto e o que os da casa levam
      g = await abrirPainel(page, abre(main, 'Pedido 322'), 'Pedido 322', `${w}: o que passa do teto`, ['O mais barato é R$ 18,90, e o teto é R$ 15,00.', 'Acima do teto', 'Mudar o teto', 'Esperar Rita']);
      ok(!(await g.getByRole('button', { name: /^Chamar/ }).count()), `${w}: acima do teto, não há como chamar`);
      await esc(page, g, null, `${w}: o que passa do teto`);
      g = await abrirPainel(page, abre(main, 'Pedido 316'), 'Pedido 316', `${w}: o da casa`, ['Os da casa dão conta', 'Carlos entrega às 20:37, e o prometido é 20:40.']);
      ok(!(await g.getByRole('button', { name: /^(Chamar|Esperar|Pedir)/ }).count()), `${w}: com alguém da casa a tempo, nada se propõe`);
      await esc(page, g, null, `${w}: o da casa`);
      await fim(t, `${w}: a noite do desenho`);
    });

    await parte(async () => {
      // o que falta saber em cada pedido
      await abrirEm({ S: servidor({ lista: FALTA }) });
      await mostra(main, ['Pronto há 7 minutos. Para um de fora levar, falta o CEP.', 'É longe demais para o iFood: ele leva até 10 km.', 'Não sei se alguém da casa leva os pedidos 601 e 602 a tempo.', 'Não sei a hora de volta', 'sem o lugar no mapa'], `${w}: o que falta`);
      await inteira(page, `${w}: o que falta`, page.locator('#defora-pedidos'));
      await tirar(page, w, 'o-que-falta', w < 700 ? 3600 : 1600);
      for (const [n, trechos] of [
        ['612', ['Falta o CEP', 'CEP da entrega', 'O serviço de entrega não aceita o pedido sem ele.']],
        ['615', ['É longe demais para o iFood: ele leva até 10 km.', 'Pedir o preço de novo']],
        ['614', ['O mais barato é R$ 19,90, e o teto é R$ 15,00.']],
        ['613', ['Ninguém chega a tempo', 'O de fora entrega às 20:30, 5 minutos depois do prometido.']],
        ['601', ['Não sei a que horas Ana volta.', 'Pedir o preço']],
        ['602', ['Não achei o endereço no mapa', 'Sem ele, não sei quem chega a tempo.']],
        ['611', ['Só vai com os da casa', 'Falta receber', 'O cliente paga R$ 62,40 em dinheiro na porta.', 'Oferecer o Pix']],
      ]) {
        g = await abrirPainel(page, abre(main, `Pedido ${n}`), `Pedido ${n}`, `${w}: o ${n}`, trechos);
        ok(!(await g.getByRole('button', { name: /^Chamar/ }).count()), `${w}: o ${n} não se chama`);
        if (n === '612' || n === '611') await tirar(page, w, `pedido-${n}`);
        await esc(page, g, null, `${w}: o ${n}`);
      }
      await fim(t, `${w}: o que falta`);

      // as outras noites: cada uma com o que ela diz, e sem o que não cabe nela
      for (const [nome, lista, espera, trechos, nada] of [
        ['o pedido do gerente', 'lista · com o pedido do gerente', QUEM_LEVA.espera, ['Marcos pediu às 20:14. iFood leva por R$ 8,90 e entrega às 20:28.', 'Agora não'], 'Sem preço ainda'],
        ['esperando alguém', 'lista · esperando a Rita', QUEM_LEVA.espera, ['Esperar Rita'], 'acima do teto'],
        ['já chamado', 'lista · chamado', QUEM_LEVA.espera, ['De fora a caminho'], 'O pedido 318, Loja Centro'],
        ['o iFood não aceitou', 'lista · o iFood não aceitou', QUEM_LEVA.espera, ['O iFood não aceitou a última corrida. Pronto há 23 minutos.'], 'Ninguém aceitou'],
        ['sem resposta', 'lista · sem resposta', QUEM_LEVA.espera, ['Não sei se o iFood recebeu a corrida: a resposta se perdeu. Não chamo outra sozinho.'], 'Nada pede você agora'],
        ['ainda espera', 'lista · ainda espera', QUEM_LEVA.espera, ['Nada pede você agora', 'Esperando'], 'O que pede você'],
        ['com o que voltou', 'lista · com o que voltou', QUEM_LEVA.espera, ['Voltou para a loja', 'Paulo, do iFood'], 'Nada pede você agora'],
        ['vazia', 'lista · vazia', 'text="Nenhum pedido pronto esperando"', ['Nenhum entregador da casa hoje.', 'Ir para o Painel'], 'Os pedidos prontos'],
        ['nenhum serviço', 'lista · nenhum serviço', QUEM_LEVA.espera, ['Nenhum serviço ligado', 'O iFood Sob Demanda se contrata no Portal do Parceiro, sem mensalidade.', 'Como contratar'], 'O gasto de hoje'],
      ]) {
        await abrirEm({ S: servidor({ lista: R[lista] }), espera });
        await mostra(main, trechos, `${w}: ${nome}`);
        await semOTrecho(main, nada, `${w}: ${nome}, sem "${nada}"`);
        await inteira(page, `${w}: ${nome}`, page.locator(espera).first());
        await tirar(page, w, nome.replace(/ /g, '-'));
        if (nome === 'já chamado') {
          g = await abrirPainel(page, abre(main, 'Pedido 318'), 'Pedido 318', `${w}: o chamado`, ['Procurando entregador', 'O iFood prevê a entrega às 20:29.', 'Ver a corrida']);
          await esc(page, g, null, `${w}: o chamado`);
        }
        if (nome === 'esperando alguém') {
          g = await abrirPainel(page, abre(main, 'Pedido 322'), 'Pedido 322', `${w}: a espera`, ['Esperando Rita', 'A entrega é às 21:07.', 'Voltar a propor']);
          await esc(page, g, null, `${w}: a espera`);
        }
        if (nome === 'nenhum serviço') {
          d = await abrirPainel(page, botao(main, 'Como contratar: Loja Centro'), 'Contratar o iFood Sob Demanda', `${w}: contratar`, ['Entre no Portal do Parceiro, com a conta da loja.', 'Procure "Sob Demanda" e aceite o contrato.', 'Não tem mensalidade. Só paga por corrida.']);
          await tirar(page, w, 'contratar');
          await esc(page, d, null, `${w}: contratar`);
        }
        await fim(t, `${w}: ${nome}`);
      }
    });

    await parte(async () => {
      // o gerente pede, e quem não vê valores não recebe nenhum
      await abrirEm({ S: doGerente() });
      await mostra(main, ['O pedido 209', 'Pedir'], `${w}: para o gerente`);
      await inteira(page, `${w}: para o gerente`, page.locator('#defora-pedidos'));
      d = await abrirPainel(page, botao(main, 'Pedir: pedido 209'), 'Pedir ao presidente', `${w}: pedir`, ['Pedido 209, Vila Nova, 1,2 km', 'R$ 8,90', 'Se o Mister estiver ligado no celular dele, o aviso chega lá também.']);
      await tirar(page, w, 'pedir');
      await esc(page, d, null, `${w}: pedir`);
      await fim(t, `${w}: para o gerente`);
      await abrirEm({ S: semValores() });
      await mostra(main, ['O mais barato passa do teto.', 'iFood leva e entrega às 20:29.'], `${w}: sem os valores`);
      g = await abrirPainel(page, abre(main, 'Pedido 318'), 'Pedido 318', `${w}: o pedido, sem os valores`, ['Quem pode levar', 'Pedir ao presidente']);
      await semOTrecho(page.locator('body'), 'R$', `${w}: quem não vê valores não lê nenhum R$`);
      await esc(page, g, null, `${w}: o pedido, sem os valores`);
      await fim(t, `${w}: sem os valores`);
    });

    await parte(async () => {
      // as corridas, do chamado até a porta
      await abrirEm(DE_FORA);
      await mostra(
        main,
        [
          'Agora', 'iFood. Procurando um entregador. Prometido às 20:50.', 'A resposta se perdeu. Confira no Portal do Parceiro se a corrida está lá.', 'Paulo, do iFood. Vindo buscar. Deixe o pedido no balcão.', 'O pedido voltou às 19:50.', 'As corridas', 'últimos 30 dias',
          'Às 20:56, 11 minutos depois', 'A conferir no Portal', 'Ninguém aceitou', 'O iFood não aceitou',
        ],
        `${w}: as corridas`,
      );
      await numaFormaSo(main, 'As corridas de entregadores de fora', `${w}: as corridas`, w);
      await inteira(page, `${w}: as corridas`, page.locator('#defora-corridas'));
      await tirar(page, w, 'corridas', w < 700 ? 3000 : 1600);
      for (const [n, trechos, acao, titulo, dentro] of [
        ['314', ['Procurando entregador', '20:12', 'Helena aprovou com o PIN, e o Regem chamou', 'A hora prometida ao cliente', 'Quanto custou'], 'Cancelar a corrida', 'Cancelar a corrida', ['Nenhum entregador aceitou ainda.', 'Por quê', 'Um da casa voltou', 'O motivo que vai ao iFood', 'A lista é dele.']],
        ['315', ['Não sei se foi', 'Não chamo outra sozinho.'], 'Conferi no Portal', 'O que está no Portal do Parceiro?', ['A corrida está lá', 'Não está', 'Nada foi cobrado, e o pedido volta a esperar quem leve.']],
        ['310', ['Com o pedido', 'Ver no mapa do serviço', 'Quem é', 'peça o código 4812'], null],
        ['301', ['O pedido voltou', 'E agora', 'Denis, moto', 'Fale com o cliente antes de mandar de novo. A corrida que voltou conta no gasto do dia. O valor final está no Portal do Parceiro.'], 'Mandar de novo', 'Mandar de novo', ['Um da casa', 'No Painel, abra o pedido e toque em "Informar quem levou".', 'É outra corrida, com outro preço e outra aprovação.']],
        ['281', ['O cliente cancelou.', 'Até R$ 11,00. A taxa do cancelamento se confere no Portal do Parceiro.'], null],
        ['283', ['Entregue com atraso', '11 minutos depois do prometido.', 'Marcos tinha pedido', 'A loja pôs'], 'Reclamar com o serviço', 'Reclamar com o serviço', ['A mensagem', 'Copie e mande pelo atendimento do serviço, no Portal do Parceiro.']],
      ]) {
        g = await abrirPainel(page, abre(main, `Pedido ${n}`), `Pedido ${n}`, `${w}: a corrida do ${n}`, [...trechos, 'O endereço, o primeiro nome e o telefone do cliente.']);
        if (n === '283' || n === '301') await tirar(page, w, `corrida-${n}`, w < 700 ? 1500 : 1200);
        if (acao) {
          d = await abrirPainel(page, botao(g, acao), titulo, `${w}: ${titulo}`, dentro);
          await tirar(page, w, `dialogo-${n}`);
          await esc(page, d, g, `${w}: ${titulo}`);
        }
        await esc(page, g, null, `${w}: a corrida do ${n}`);
      }
      await fim(t, `${w}: as corridas`);

      for (const [nome, S, trechos] of [
        ['as corridas sem fim', servidor({ corridas: R['corridas · sem fim'] }), ['Cancelando', 'O cancelamento foi pedido. Espere a resposta do iFood.']],
        ['nenhuma corrida', servidor({ corridas: R['corridas · nenhuma'] }), ['Nenhuma corrida nos últimos 30 dias', 'Quem leva?']],
        ['as corridas, sem os valores', semValores(), ['Com o pedido desde 20:01']],
      ]) {
        await abrirEm({ ...DE_FORA, S });
        await mostra(main, trechos, `${w}: ${nome}`);
        // `innerText`: a parte "Entregadores", escondida ao lado, não conta.
        if (nome.includes('sem os valores')) ok(!(await main.innerText()).includes('R$'), `${w}: ${nome}, sem o preço`);
        await inteira(page, `${w}: ${nome}`, page.locator('#defora-corridas'));
        await fim(t, `${w}: ${nome}`);
      }
    });

    await parte(async () => {
      // quanto custa
      await abrirEm(QUANTO);
      await mostra(
        main,
        [
          'As duas lojas, desde 20/08, até ontem', 'Por entrega', 'De fora', '36 corridas', 'R$ 10,84', 'Da casa', '1.190 entregas', 'R$ 8,92', 'O da casa sai da regra de pagamento: ainda não há acerto fechado.', 'Em que dia', 'Sexta', '25 corridas', 'Vale ter mais um da casa?',
          'Loja Centro: ainda não. Na sexta, o dia de mais corridas, são 5,5 por noite. Um a mais da casa só sai mais barato a partir de 13.', 'Eu não mexo na escala.', 'O que a loja pôs', 'R$ 102,40', '1 corrida cancelada depois do aceite fica fora desta conta',
        ],
        `${w}: quanto custa`,
      );
      await inteira(page, `${w}: quanto custa`, page.locator('[data-topo]'));
      await tirar(page, w, 'quanto-custa', w < 700 ? 2300 : 1300);
      await fim(t, `${w}: quanto custa`);
      for (const [nome, S, espera, trechos] of [
        ['quanto custa, sem corrida', servidor({ custo: R['quanto · nenhuma'] }), QUANTO.espera, ['Nenhuma corrida de fora neste período', 'Nenhuma entrega da casa no período.', 'ainda é pouco para comparar.']],
        ['quanto custa, para o gerente', doGerente(), QUANTO.espera, ['Loja Norte, desde 20/08, até ontem', 'R$ 9,20']],
        ['quanto custa, sem os valores', semValores(), 'text="Você não vê os valores desta loja"', ['Ver as corridas']],
      ]) {
        await abrirEm({ ...QUANTO, S, espera });
        await mostra(main, trechos, `${w}: ${nome}`);
        await inteira(page, `${w}: ${nome}`, page.locator(espera).first());
        await fim(t, `${w}: ${nome}`);
      }
    });

    await parte(async () => {
      // os ajustes, com a barra, os serviços e a pergunta antes de desligar
      await abrirEm(NOS_AJUSTES);
      await mostra(main, ['Pedido pronto há', 'Oferecer o Pix ao cliente', 'O que passa disso não sai, nem com o PIN.', 'O dia vira às 6h da manhã.', 'iFood Sob Demanda', 'Ligado', 'O que não muda', 'Chamar sem aprovação', 'Nunca', 'Só com os da casa'], `${w}: os ajustes`);
      await main.locator('#defora-ajustes-tetoPedido').selectOption('2000');
      await mostra(main, ['1 alteração ainda não salva'], `${w}: a barra dos ajustes`);
      await inteira(page, `${w}: os ajustes com a barra`, botao(main, 'Salvar alterações'));
      await tirar(page, w, 'ajustes', w < 700 ? 2400 : 1400);
      d = await abrirPainel(page, botao(main, 'Desligar: Loja Centro'), 'Desligar o iFood Sob Demanda', `${w}: desligar`, ['Loja Centro: o Regem deixa de pedir o preço e de propor um de fora nesta loja.', 'O contrato com o iFood não muda.']);
      await esc(page, d, null, `${w}: desligar`);
      await fim(t, `${w}: os ajustes`);
      await abrirEm({ ...NOS_AJUSTES, S: doGerente(), espera: 'text="Estes ajustes são do presidente"' });
      await inteira(page, `${w}: os ajustes, para o gerente`, main.getByText('Estes ajustes são do presidente'));
      await fim(t, `${w}: os ajustes, para o gerente`);
    });

    await parte(async () => {
      // o Painel, com a faixa e o "Quem leva?" de sempre, e a página do cliente
      await abrirEm(PAINEL);
      const faixa = main.locator('[data-defora-faixa]');
      await mostra(faixa, ['Ninguém da casa chega a tempo em 4 pedidos prontos.', 'Quem leva?'], `${w}: a faixa do Painel`);
      await conferir(page, `${w}: a faixa do Painel`, faixa, '[data-defora-faixa]');
      await tirar(page, w, 'painel');
      d = await despachar(page, main);
      await mostra(d, ['Ninguém da casa chega a tempo?', 'Veja um de fora'], `${w}: o despacho de sempre, com o caminho para o de fora`);
      await conferir(page, `${w}: o despacho de sempre`, d.getByRole('link', { name: 'Veja um de fora' }));
      await fim(t, `${w}: o Painel`);
      await abrirEm({ caminho: '/r/tk310', espera: 'text=Quem traz é Jorge' });
      await mostra(page.locator('body'), ['Quem traz é Jorge, entregador parceiro do iFood. Deve chegar por volta das 20:05. Na porta, ele pede os 4 últimos números do seu telefone.', 'Ver onde ele está'], `${w}: a página do cliente`);
      await tirar(page, w, 'cliente');
      // Os quadros do mapa passam da borda dele, que os corta: fora da medida, com o mapa inteiro dentro dela.
      await page.addStyleTag({ content: '.leaflet-pane { display: none }' });
      await conferir(page, `${w}: a página do cliente`, page.getByRole('link', { name: 'Ver onde ele está' }), '[role="note"]');
      await fim(t, `${w}: a página do cliente`);
    });

    await parte(async () => {
      // nomes compridos e milhares
      const grande = (r) => comMilhares(comNomesCompridos(r));
      await abrirEm({ S: servidor({ lista: grande(NOITE) }) });
      await mostra(main, ['O pedido 118318, Loja da Avenida das Palmeiras, esquina com a praça da estação', 'R$ 11.000,00', 'Maria'], `${w}: com nomes compridos`);
      await inteira(page, `${w}: com nomes compridos`, page.locator('#defora-pedidos'));
      await tirar(page, w, 'comprido', w < 700 ? 3900 : 1700);
      g = await abrirPainel(page, abre(main, 'Pedido 118318'), 'Pedido 118318', `${w}: o pedido comprido`, ['Maria, da casa', 'Conjunto Residencial Nossa Senhora da Conceição Aparecida']);
      d = await abrirPainel(page, botao(g, 'Chamar por R$\u00a011.000,00'), 'Chamar de fora', `${w}: chamar, comprido`, ['R$ 11.000,00']);
      ok(!(await valoresPartidos(page, PAINEIS)).length, `${w}: chamar, comprido: nenhum valor partido`);
      await esc(page, d, g, `${w}: chamar, comprido`);
      await fim(t, `${w}: com nomes compridos`);
      await abrirEm({ ...DE_FORA, S: servidor({ corridas: grande(R['corridas · presidente']) }) });
      await inteira(page, `${w}: as corridas compridas`, page.locator('#defora-corridas'));
      g = await abrirPainel(page, abre(main, 'Pedido 118283'), 'Pedido 118283', `${w}: a corrida comprida`, ['Jorge Washington Nascimento de Vasconcelos', 'R$ 12.400,00']);
      await fim(t, `${w}: as corridas compridas`);
      await abrirEm({ ...QUANTO, S: servidor({ custo: grande(R['quanto · 4 semanas']) }) });
      await mostra(main, ['R$ 390.400,00', 'R$ 10.840,00'], `${w}: quanto custa, com milhares`);
      await inteira(page, `${w}: quanto custa, com milhares`, page.locator('[data-topo]'));
      await tirar(page, w, 'quanto-comprido', w < 700 ? 2600 : 1400);
      await fim(t, `${w}: quanto custa, com milhares`);
    });
  }

  // ───────────────────────────────────────────── desligado, as telas são as de sempre ─────────────
  for (const [rotulo, mudou, pergunta] of [
    ['com o recurso desligado', { ligado: R.desligado }, true],
    ['com a resposta fora do formato', { ligado: [] }, true],
    ['sem resposta', { proximas: { [LIGADO]: [FALHA, FALHA] } }, true],
    ['para quem só despacha', { quem: 'supervisao' }, false],
  ])
    await parte(async () => {
      for (const [tela, caminho, espera, prova] of [
        ['o Painel', PAINEL.caminho, PAINEL.espera, async (t) => {
          ok(!(await t.main.locator('[data-defora-faixa]').count()), `${rotulo}: o Painel sem a faixa`);
          const d = await despachar(t.page, t.main);
          await mostra(d, ['Jonas'], `${rotulo}: o "Quem leva?" de sempre`);
          ok(!(await d.getByText('Veja um de fora').count()), `${rotulo}: sem o caminho para o de fora`);
        }],
        ['Entregadores', DE_FORA.caminho, 'text=Carlos Henrique de Albuquerque Neto', async (t) => ok(!(await t.main.locator('[aria-label="Partes de Entregadores"]').count()), `${rotulo}: Entregadores sem as partes`)],
        ['os Relatórios de entrega', QUANTO.caminho, 'text=Soma por forma', async (t) => ok((await partes(t.main, 'Partes do relatório')) === 'Pedidos|Por entregador', `${rotulo}: as duas partes de sempre`)],
        ['as Configurações', '/delivery/configuracoes?aba=defora', 'main button:has-text("Horários")', async (t) => ok(!(await t.main.getByRole('button', { name: 'Entregador de fora', exact: true }).count()), `${rotulo}: as Configurações sem a aba`)],
      ]) {
        const t = await abrir(1280, { S: servidor(structuredClone(mudou)), caminho, espera });
        await dormir(300);
        await prova(t);
        // A falha não fica guardada: o "Quem leva?", aberto depois, pergunta de novo se está ligado.
        const perguntas = !pergunta ? 0 : rotulo === 'sem resposta' && tela === 'o Painel' ? 2 : 1;
        ok(!daPeca(t.S).length && vezes(t.S, LIGADO) === perguntas, `${rotulo}, ${tela}: nada da peça é pedido (${umaLinha(t.S.pedidos.filter((x) => x.includes('entregador-de-fora')).join(', '), 200)})`);
        await semOTrecho(t.page.locator('body'), DE_DENTRO, `${rotulo}, ${tela}: nenhuma falha aparece`);
        await fim(t, `${rotulo}, ${tela}`);
      }
      const t = await abrir(1280, { S: servidor(structuredClone(mudou)), caminho: QUEM_LEVA.caminho, espera: PAINEL.espera });
      ok(new URL(t.page.url()).pathname === '/delivery' && !daPeca(t.S).length, `${rotulo}: o endereço do "Quem leva?" volta ao Painel`);
      await fim(t, `${rotulo}, o endereço`);
    });
  await parte(async () => {
    // ligado, as partes novas entram no fim, e o que a pessoa fazia em Entregadores não se perde
    const t = await abrir(1280, { caminho: '/delivery/entregadores', espera: '[aria-label="Partes de Entregadores"]' });
    ok((await partes(t.main, 'Partes de Entregadores')) === 'Entregadores|De fora' && !vezes(t.S, CORRIDAS), 'Entregadores abre na parte de sempre, e as corridas só se leem na delas');
    await mostra(t.main, ['Carlos Henrique de Albuquerque Neto'], 'com o fechamento de sempre');
    await t.main.locator('[aria-label="Partes de Entregadores"] button', { hasText: 'De fora' }).click();
    await mostra(t.main, ['As corridas'], 'o toque abre as corridas');
    ok(!(await t.main.getByText('Carlos Henrique de Albuquerque Neto').first().isVisible()), 'e a parte de sempre sai da vista');
    await fim(t, 'as partes de Entregadores');
  });

  // ───────────────────────────────────────────── a faixa do Painel ─────────────
  for (const [rotulo, mudou] of [
    ['sem nada para dizer', { lista: R['lista · vazia'] }],
    ['sem serviço ligado', { lista: R['lista · nenhum serviço'] }],
    ['sem conseguir ler', { proximas: { [LISTA]: [FALHA, FALHA, FALHA] } }],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), ...PAINEL });
      await ate(() => vezes(t.S, LISTA) > 0);
      await dormir(300);
      ok(!(await t.main.locator('[data-defora-faixa]').count()), `a faixa do Painel some ${rotulo}`);
      await semOTrecho(t.page.locator('body'), DE_DENTRO, `${rotulo}: nenhuma falha aparece no Painel`);
      ok(!vezes(t.S, PRECOS), `${rotulo}: o Painel nunca pede preço`);
      await fim(t, `o Painel ${rotulo}`);
    });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: R['lista · com o pedido do gerente'] }), ...PAINEL });
    await mostra(t.main.locator('[data-defora-faixa]'), ['Pediram um de fora para o pedido 209. Ninguém da casa chega a tempo em 3 pedidos prontos.'], 'o que o gerente pediu aparece no Painel');
    await t.main.locator('[data-defora-faixa] a').click();
    await mostra(t.main, ['O que pede você'], 'e o toque leva ao "Quem leva?"');
    await fim(t, 'da faixa ao "Quem leva?"');
  });

  // ───────────────────────────────────────────── a lista, os preços, a falha e os filtros ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: R['lista · sem os preços'], proximas: { [PRECOS]: [gravada(R['precos · todos'])] } }) });
    await mostra(t.main, ['iFood leva por R$ 11,00 e entrega às 20:29.'], 'os preços chegam logo depois da lista');
    await foi(() => envios(t.S, PRECOS), [{}], 'num pedido só, de todos os que precisam');
    await fim(t, 'os preços');
  });
  await parte(async () => {
    // a resposta velha do preço não traz de volta a lista de antes
    const S = servidor({ lista: UM_SO });
    const soltar = segurar(S, PRECOS);
    const t = await abrir(1280, { S });
    const nova = R['lista · o iFood não aceitou'];
    S.lista = nova;
    await botao(t.main, 'Chamar: pedido 501, Loja Centro').click();
    const d = painel(t.page, 'Chamar de fora');
    await noPin(d).fill(PIN);
    await botao(d, 'Chamar por R$\u00a011,00').click();
    await mostra(t.main, ['O iFood não aceitou a última corrida.'], 'a lista relê depois do chamado');
    soltar();
    await dormir(400);
    await mostra(t.main, ['O iFood não aceitou a última corrida.'], 'e o preço que demorou não a desfaz');
    await fim(t, 'a resposta velha');
  });
  await parte(async () => {
    const NAO_DEU = 'Não consegui ler os pedidos prontos agora. O despacho no Painel continua normal.';
    const t = await abrir(1280, { S: servidor({ proximas: { [LISTA]: [FALHA] } }), espera: `text="${NAO_DEU}"` });
    const { page, main, S } = t;
    await semOTrecho(page.locator('body'), DE_DENTRO, 'a falha de dentro não mostra a frase dela');
    S.proximas[PRECOS] = [FALHA];
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['Os pedidos prontos', 'Não consegui pedir os preços agora. O despacho com os da casa continua normal.'], 'tentar de novo traz a lista, e os preços que falharam são ditos');
    await botao(main, 'Tentar de novo').click();
    ok(await sumiu(main.getByText('Não consegui pedir os preços agora.')), 'e o recado some quando eles chegam');

    await situacao(main, /^Passa do teto/).click();
    ok(await ate(async () => (await linhas(main).count()) === 1), 'a situação filtra');
    await main.locator('#defora-pedidos-busca').fill('jardim');
    await mostra(main, ['Nada com esses filtros.'], 'a busca que não acha nada diz');
    await botao(main, 'Limpar filtros').click();
    await main.locator('#defora-pedidos-busca').fill('jardim velho');
    ok(await ate(async () => (await linhas(main).count()) === 2), 'a busca acha pelo bairro');
    await fim(t, 'a falha e os filtros');
  });
  await parte(async () => {
    // o endereço que já abre o pedido, e o que não espera mais
    const t = await abrir(1280, { caminho: `/delivery/quem-leva?pedido=${oPedido('318').id}`, espera: '[role="dialog"]' });
    await mostra(painel(t.page, 'Pedido 318'), ['Ninguém da casa chega a tempo'], 'o endereço abre a gaveta do pedido');
    ok(!new URL(t.page.url()).search, 'e sai do endereço: recarregar não a abre de novo');
    await fim(t, 'o endereço do pedido');
    const s = await abrir(1280, { S: servidor({ lista: UM_SO }), caminho: `/delivery/quem-leva?pedido=${oPedido('318').id}`, espera: '[role="dialog"]' });
    await mostra(painel(s.page, 'Pedido'), ['Este pedido não espera mais entregador'], 'o que já saiu da lista diz que saiu');
    await fim(s, 'o pedido que não espera mais');
  });

  // ───────────────────────────────────────────── chamar, com o PIN ─────────────
  await parte(async () => {
    const P318 = oPedido('318');
    const t = await abrir(1280, { S: servidor({ proximas: { [CHAMAR]: [R['recusa · PIN errado']] } }) });
    const { page, main, S } = t;
    await botao(main, 'Chamar: pedido 318, Loja Centro').click();
    const d = painel(page, 'Chamar de fora');
    const chamar = botao(d, 'Chamar por R$\u00a011,00');
    ok(!(await comOFoco(noPin(d)).catch(() => false)) || (await d.getByText('a frase do teste').isVisible()), 'o PIN só se digita com a frase secreta à vista');
    await noPin(d).fill('12345');
    ok(await chamar.isDisabled(), 'com menos de 6 números, não vai');
    await noPin(d).fill(PIN);
    await chamar.click();
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito no campo');
    ok((await noPin(d).inputValue()) === '' && (await comOFoco(noPin(d))), 'que se apaga e fica pronto para digitar');
    await noPin(d).fill(PIN);
    const soltar = segurar(S, CHAMAR);
    await chamar.click();
    ok(await ate(() => botao(d, 'Um instante…').isDisabled()), 'enquanto chama, o botão espera');
    await noPin(d).press('Enter').catch(() => {});
    await page.keyboard.press('Escape');
    ok(await d.isVisible(), 'e o diálogo não fecha no meio');
    S.lista = R['lista · chamado'];
    soltar();
    ok(await avisou(page, 'Chamado. O cliente é avisado quando o pedido sair.'), 'chamado');
    ok(await sumiu(d), 'o diálogo fecha');
    await mostra(main, ['De fora a caminho'], 'e a lista relê');
    ok(await focoEm(page, 'defora-pedidos'), 'o botão tocado saiu da tela, e o cursor vai para a lista');
    const [um, dois, ...mais] = envios(S, CHAMAR);
    await foi({ ...dois, chave: EH_UUID.test(dois?.chave ?? '') }, { chave: true, ...daOferta(P318), pin: PIN }, 'o corpo do chamado, campo a campo');
    ok(!mais.length && um.chave === dois.chave, 'dois toques, um chamado; e o PIN errado não gasta a chave');
    await fim(t, 'chamar');
  });
  await parte(async () => {
    // a resposta que se perdeu entre o Regem e a tela: de novo, com a MESMA chave, e a corrida é a que já existe
    const t = await abrir(1280, { S: servidor({ proximas: { [CHAMAR]: ['queda', FALHA, gravada({ ...R['chamar · feito'], jaFoi: true })] } }) });
    const { page, main, S } = t;
    await botao(main, 'Chamar: pedido 318, Loja Centro').click();
    const d = painel(page, 'Chamar de fora');
    for (const [vez, diz] of [['a queda', true], ['a falha de dentro', true], ['a que deu certo', false]]) {
      await noPin(d).fill(PIN);
      await botao(d, 'Chamar por R$\u00a011,00').click();
      if (diz) await mostra(d, ['Não tive resposta do Regem. Confira a internet e digite o PIN de novo: o que já foi feito não se repete.'], `${vez}, dita na tela`);
      if (diz) ok(await ate(async () => (await noPin(d).inputValue()) === ''), `${vez}: o PIN não fica na tela`);
      await semOTrecho(page.locator('body'), DE_DENTRO, `${vez}: sem a frase de dentro`);
    }
    ok(await avisou(page, 'Chamado.'), 'na terceira, a corrida que já existia');
    const mandados = envios(S, CHAMAR);
    ok(mandados.length === 3 && new Set(mandados.map((c) => JSON.stringify(c))).size === 1, 'as três vezes, o mesmo pedido com a mesma chave');
    await fim(t, 'a resposta que se perdeu');
  });
  await parte(async () => {
    // o preço mudou: outro valor, outra aprovação, outra chave; e depois o iFood não aceita
    const mudou = R['recusa · o preço mudou'];
    const t = await abrir(1280, { S: servidor({ lista: UM_SO, proximas: { [CHAMAR]: [mudou, gravada(R['chamar · o iFood não aceitou'])] } }) });
    const { page, main, S } = t;
    await botao(main, 'Chamar: pedido 501, Loja Centro').click();
    const d = painel(page, 'Chamar de fora');
    await noPin(d).fill(PIN);
    await botao(d, 'Chamar por R$\u00a011,00').click();
    await mostra(d, ['O preço mudou', 'Era R$ 11,00, e agora é R$ 11,80. Se servir, digite o PIN de novo.', 'Chega às 20:45, a tempo'], 'o preço novo fica à vista, ao lado do que foi aprovado');
    ok((await noPin(d).inputValue()) === '' && (await botao(d, 'Chamar por R$\u00a011,80').isDisabled()), 'e não vai sem outro PIN');
    await conferir(page, 'o preço que mudou', d);
    S.lista = R['lista · o iFood não aceitou'];
    await noPin(d).fill(PIN);
    await botao(d, 'Chamar por R$\u00a011,80').click();
    ok(await avisou(page, 'O iFood está com muitos pedidos agora. Tente daqui a pouco. Nada foi cobrado.'), 'o iFood não aceitou, com o motivo dele');
    await mostra(main, ['O iFood não aceitou a última corrida.'], 'e o pedido continua esperando');
    const [antes, depois] = envios(S, CHAMAR);
    await foi({ precoId: depois.precoId, centavos: depois.centavos }, { precoId: mudou.corpo.details.precoId, centavos: 1180 }, 'o segundo chamado é pelo preço novo');
    ok(antes.chave !== depois.chave, 'com outra chave: é outra aprovação');
    await fim(t, 'o preço que mudou');
  });
  for (const [rotulo, resposta, aviso, lista] of [
    ['a resposta do iFood se perdeu', gravada(R['chamar · sem resposta']), 'A resposta do iFood se perdeu. Não chamo outra sozinho: acompanhe em Delivery › Entregadores.', 'lista · sem resposta'],
    ['alguém já chamou', R['recusa · já chamaram'], 'Já tem um entregador de fora com este pedido.', 'lista · sem resposta'],
    ['o pedido já saiu', R['recusa · já saiu'], 'Este pedido não está mais esperando entregador.', 'lista · vazia'],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor({ lista: UM_SO, proximas: { [CHAMAR]: [resposta] } }) });
      const { page, main, S } = t;
      await botao(main, 'Chamar: pedido 501, Loja Centro').click();
      const d = painel(page, 'Chamar de fora');
      await noPin(d).fill(PIN);
      S.lista = R[lista];
      const leituras = vezes(S, LISTA);
      await botao(d, 'Chamar por R$\u00a011,00').click();
      ok(await avisou(page, aviso), `${rotulo}: a tela diz`);
      ok((await sumiu(d)) && (await ate(() => vezes(S, LISTA) > leituras)), `${rotulo}: fecha e relê`);
      ok(await sumiu(botao(main, 'Chamar: pedido 501, Loja Centro')), `${rotulo}: e não oferece chamar outro`);
      await fim(t, rotulo);
    });
  await parte(async () => {
    // o limite do dia fica no diálogo; quem ainda não tem o PIN é levado a criar
    const t = await abrir(1280, { S: servidor({ proximas: { [CHAMAR]: [R['recusa · o teto do dia']] } }) });
    await botao(t.main, 'Chamar: pedido 318, Loja Centro').click();
    const d = painel(t.page, 'Chamar de fora');
    await noPin(d).fill(PIN);
    await botao(d, 'Chamar por R$\u00a011,00').click();
    await mostra(d, ['Passa do limite de R$ 40,00 por dia desta loja.'], 'o limite do dia é dito, e o diálogo fica');
    await fim(t, 'o limite do dia');
    const s = await abrir(1280, { S: servidor({ frase: { tipo: 'criar', frase: null } }) });
    await botao(s.main, 'Chamar: pedido 318, Loja Centro').click();
    const c = painel(s.page, 'Chamar de fora');
    await mostra(c, ['Chamar um entregador de fora pede o seu PIN de aprovação, e você ainda não criou.', 'Criar o PIN de aprovação'], 'sem o PIN de aprovação, o caminho é criar');
    ok(!(await c.getByRole('button', { name: /^Chamar por/ }).count()) && !envios(s.S, CHAMAR).length, 'e não há como chamar');
    await fim(s, 'sem o PIN de aprovação');
  });

  // ───────────────────────────────────────────── pedir, esperar e o recado ─────────────
  await parte(async () => {
    const P209 = oPedido('209', R['lista · gerente']);
    const t = await abrir(1280, { S: doGerente({ depois: { [PEDIR]: [{ lista: R['lista · o gerente já pediu'] }] } }) });
    const { page, main, S } = t;
    await botao(main, 'Pedir: pedido 209').click();
    await botao(painel(page, 'Pedir ao presidente'), 'Pedir').click();
    ok(await avisou(page, 'Pedido mandado ao presidente.'), 'o gerente pede');
    await foi(() => envios(S, PEDIR), [{ pedidoId: P209.id, precoId: P209.ofertas[0].precoId }], 'com o pedido e o preço que ele viu');
    ok((await sumiu(botao(main, 'Pedir: pedido 209'))) && !vezes(S, FRASE), 'já pedido, não pede de novo; e o PIN nem é perguntado');
    await abre(main, 'Pedido 209').click();
    const g = painel(page, 'Pedido 209');
    await mostra(g, ['pediu um de fora ao presidente às 20:14.'], 'a gaveta diz quem pediu e quando');
    ok(!(await g.getByRole('button', { name: /^(Pedir|Chamar|Agora)/ }).count()), 'e a decisão é do presidente');
    await fim(t, 'pedir');
  });
  await parte(async () => {
    const LISTA_PEDIDA = R['lista · com o pedido do gerente'];
    const t = await abrir(1280, { S: servidor({ lista: LISTA_PEDIDA, depois: { [FECHAR]: [{ lista: NOITE }] } }) });
    const { page, main, S } = t;
    await botao(main, 'Agora não: pedido 209, Loja Norte').click();
    ok(await avisou(page, 'Certo. O pedido segue com os da casa.'), '"Agora não" fecha o pedido do gerente');
    await foi(() => envios(S, FECHAR), [{ pedidoId: oPedido('209', LISTA_PEDIDA).id }], 'só o dele');
    ok(await sumiu(botao(main, 'Agora não: pedido 209, Loja Norte')), 'e ele sai da lista do que pede você');
    await fim(t, 'agora não');
  });
  await parte(async () => {
    const P322 = oPedido('322');
    const t = await abrir(1280, { S: servidor({ depois: { [ESPERAR]: [{ lista: R['lista · esperando a Rita'] }], [FECHAR]: [{ lista: NOITE }] } }) });
    const { page, main, S } = t;
    await botao(main, 'Esperar: pedido 322, Loja Centro').click();
    let d = painel(page, 'Esperar Rita');
    ok(await d.getByRole('checkbox', { name: 'Avisar o cliente da hora nova' }).isChecked(), 'atrasando, o aviso ao cliente vem marcado');
    await botao(d, 'Esperar Rita').click();
    ok(await avisou(page, 'Fica com Rita. O cliente foi avisado.'), 'esperar alguém da casa');
    await mostra(main, ['Esperar Rita'], 'a lista diz quem se espera');
    await semAvisos(page);
    await abre(main, 'Pedido 322').click();
    const g = painel(page, 'Pedido 322');
    await botao(g, 'Voltar a propor').click();
    ok(await avisou(page, 'Volto a propor um de fora neste pedido.'), 'e dá para voltar atrás');
    await foi(() => envios(S, FECHAR), [{ pedidoId: P322.id }], 'com o pedido dela');
    await mostra(g, ['Passa do teto'], 'a gaveta relê');
    await semAvisos(page);
    await botao(g, 'Esperar Rita').click();
    d = painel(page, 'Esperar Rita');
    await d.getByRole('checkbox', { name: 'Avisar o cliente da hora nova' }).uncheck();
    await botao(d, 'Esperar Rita').click();
    ok(await avisou(page, 'Fica com Rita.'), 'sem avisar o cliente');
    await foi(() => envios(S, ESPERAR), [true, false].map((avisarCliente) => ({ pedidoId: P322.id, colaboradorId: P322.daCasa.id, avisarCliente })), 'os dois envios, com quem se espera e a escolha do aviso');
    await fim(t, 'esperar');
  });

  // ───────────────────────────────────────────── o CEP, o Pix e o preço que a pessoa pede ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: FALTA, depois: { [CEP]: [{ lista: R['lista · com o CEP'] }] } }) });
    const { page, main, S } = t;
    await abre(main, 'Pedido 612').click();
    let g = painel(page, 'Pedido 612');
    const cep = g.getByLabel('CEP da entrega', { exact: true });
    await cep.pressSequentially('0100');
    await botao(g, 'Guardar o CEP').click();
    await mostra(g, ['São 8 números.'], 'o CEP curto não vai');
    ok((await cep.getAttribute('aria-invalid')) === 'true', 'e o campo fica marcado');
    await cep.press('End');
    await cep.pressSequentially('0000');
    ok((await cep.inputValue()) === '01000-000', 'o traço entra sozinho');
    await botao(g, 'Guardar o CEP').click();
    ok(await avisou(page, 'CEP guardado.'), 'guardado');
    await foi(() => envios(S, CEP), [{ pedidoId: oPedido('612', FALTA).id, cep: '01000000' }], 'só os números vão');
    ok(await sumiu(cep), 'e o campo sai da gaveta');
    await page.keyboard.press('Escape');
    await semAvisos(page);

    // o Pix: saiu, e a falha dita no lugar
    await abre(main, 'Pedido 611').click();
    g = painel(page, 'Pedido 611');
    S.proximas[PIX] = [FALHA];
    await botao(g, 'Oferecer o Pix').click();
    await mostra(g, ['Não consegui oferecer o Pix agora. Tente de novo.'], 'a falha ao oferecer o Pix é dita na gaveta');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase de dentro');
    await botao(g, 'Oferecer o Pix').click();
    await mostra(g, ['O cliente recebeu a oferta. Quando o Pix entrar, o pedido pode ir com o de fora.'], 'de novo, sai');
    await foi(() => envios(S, PIX), [1, 2].map(() => ({ pedidoId: oPedido('611', FALTA).id })), 'só o pedido vai');
    ok(!(await botao(g, 'Oferecer o Pix').count()), 'e não se oferece duas vezes');
    await page.keyboard.press('Escape');

    // o Regem não sabe quem chega: a pessoa pede o preço de um só
    await semAvisos(page);
    await abre(main, 'Pedido 601').click();
    g = painel(page, 'Pedido 601');
    S.proximas[PRECOS] = [gravada(R['precos · de um só'])];
    await botao(g, 'Pedir o preço').click();
    await mostra(g, ['Chamar por'], 'com o preço, dá para chamar');
    await foi(() => envios(S, PRECOS).at(-1), { pedidoId: oPedido('601', FALTA).id }, 'só o preço dele é pedido');
    await fim(t, 'o CEP, o Pix e o preço');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ lista: FALTA, proximas: { [PIX]: [gravada(R['pix · já foi'])] } }) });
    await abre(t.main, 'Pedido 611').click();
    const g = painel(t.page, 'Pedido 611');
    await botao(g, 'Oferecer o Pix').click();
    await mostra(g, ['A oferta já foi mandada.'], 'a oferta que já foi não se repete');
    await fim(t, 'o Pix já oferecido');
  });

  // ───────────────────────────────────────────── as corridas ─────────────
  await parte(async () => {
    const C312 = aCorrida('312');
    const depoisDoCancelar = { ...R['corridas · presidente'], corridas: R['corridas · presidente'].corridas.map((c) => (c.id === C312.id ? { ...c, cancelando: true } : c)) };
    const t = await abrir(1280, { S: servidor({ proximas: { [MOTIVOS]: [FALHA] }, depois: { [CANCELAR]: [{ corridas: depoisDoCancelar }] } }), ...DE_FORA });
    const { page, main, S } = t;
    await abre(main, 'Pedido 312').click();
    const g = painel(page, 'Pedido 312');
    await botao(g, 'Cancelar a corrida').click();
    const d = painel(page, 'Cancelar a corrida');
    await mostra(d, ['Não consegui ler os motivos agora.'], 'sem os motivos do serviço, a tela diz');
    ok(await botao(d, 'Cancelar a corrida').isDisabled(), 'e não cancela');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['O entregador já aceitou. O serviço pode cobrar uma taxa.'], 'com eles, o aviso da taxa');
    await d.getByRole('radio', { name: 'Um da casa voltou' }).check();
    ok(await botao(d, 'Cancelar a corrida').isDisabled(), 'falta o motivo que vai ao serviço');
    await d.getByLabel('O motivo que vai ao iFood', { exact: true }).selectOption('504');
    await botao(d, 'Cancelar a corrida').click();
    ok(await avisou(page, 'Cancelamento pedido. Quem confirma é o iFood.'), 'quem diz se cancelou é o serviço');
    await foi(() => enviosDe(S, CANCELAR), [{ id: C312.id, motivoId: 504, porque: 'Um da casa voltou' }], 'o corpo do cancelamento');
    await mostra(g, ['Quem confirma é o iFood. Espere a resposta dele.'], 'a gaveta relê');
    ok(!(await botao(g, 'Cancelar a corrida').count()), 'e não cancela duas vezes');
    await fim(t, 'cancelar');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [CANCELAR]: [R['recusa · já está com o pedido']] } }), ...DE_FORA });
    const { page, main, S } = t;
    await abre(main, 'Pedido 314').click();
    await botao(painel(page, 'Pedido 314'), 'Cancelar a corrida').click();
    const d = painel(page, 'Cancelar a corrida');
    await mostra(d, ['Nenhum entregador aceitou ainda.'], 'antes do aceite, sem falar em taxa');
    await d.getByRole('radio', { name: 'Outro motivo' }).check();
    await d.getByLabel('O motivo que vai ao iFood', { exact: true }).selectOption('501');
    const leituras = vezes(S, CORRIDAS);
    await botao(d, 'Cancelar a corrida').click();
    ok(await avisou(page, 'O entregador já está com o pedido. Fale com o iFood pelo Portal do Parceiro.'), 'quem já pegou o pedido não se cancela');
    ok((await sumiu(d)) && (await ate(() => vezes(S, CORRIDAS) > leituras)), 'fecha e relê');
    await fim(t, 'cancelar tarde');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [CONFERIR]: [R['recusa · nada a conferir']] } }), ...DE_FORA });
    const { page, main, S } = t;
    const conferirA = async (n, escolha) => {
      if (!(await painel(page, `Pedido ${n}`).count())) await abre(main, `Pedido ${n}`).click();
      await botao(painel(page, `Pedido ${n}`), 'Conferi no Portal').click();
      const d = painel(page, 'O que está no Portal do Parceiro?');
      ok(await botao(d, 'Guardar').isDisabled(), `o ${n}: sem dizer o que viu, não guarda`);
      await d.getByRole('radio', { name: escolha }).check();
      await botao(d, 'Guardar').click();
      return d;
    };
    await conferirA('315', /^Não está/);
    ok(await avisou(page, 'Esta corrida já foi resolvida. Atualize a tela.'), 'se outra pessoa já respondeu, a tela diz');
    await semAvisos(page);
    await conferirA('315', /^A corrida está lá/);
    ok(await avisou(page, 'Anotado.'), 'o que a pessoa viu no Portal');
    await foi(() => enviosDe(S, CONFERIR), ['nao', 'sim'].map((foiLa) => ({ id: aCorrida('315').id, foi: foiLa })), 'o corpo da conferência');
    await fim(t, 'conferir no Portal');
    const s = await abrir(1280, { S: servidor({ corridas: R['corridas · sem fim'] }), ...DE_FORA });
    await abre(s.main, 'Pedido 310').click();
    await mostra(painel(s.page, 'Pedido 310'), ['Esta corrida não teve fim. Confira no Portal do Parceiro e diga aqui o que houve.'], 'a corrida sem fim pede uma pessoa');
    await botao(painel(s.page, 'Pedido 310'), 'Conferi no Portal').click();
    const d = painel(s.page, 'O que está no Portal do Parceiro?');
    await d.getByRole('radio', { name: 'Foi entregue' }).check();
    await botao(d, 'Guardar').click();
    await foi(() => enviosDe(s.S, CONFERIR), [{ id: aCorrida('310', R['corridas · sem fim']).id, foi: 'entregue' }], 'e a resposta dela encerra');
    await fim(s, 'a corrida sem fim');
  });
  for (const [escolha, destino] of [[/^Um de fora/, '/delivery/quem-leva'], [/^Um da casa/, '/delivery']])
    await parte(async () => {
      const S = servidor({ lista: R['lista · com o que voltou'] });
      const t = await abrir(1280, { S, ...DE_FORA });
      await abre(t.main, 'Pedido 301').click();
      await botao(painel(t.page, 'Pedido 301'), 'Mandar de novo').click();
      const d = painel(t.page, 'Mandar de novo');
      await d.getByRole('radio', { name: escolha }).check();
      await botao(d, 'Continuar').click();
      ok(await ate(() => new URL(t.page.url()).pathname === destino), `mandar de novo leva a ${destino}`);
      ok(!S.envios.some((e) => e.rota !== PRECOS), 'sem chamar ninguém');
      if (destino.endsWith('quem-leva')) await mostra(painel(t.page, 'Pedido 301'), ['Voltou para a loja'], 'já no pedido que voltou');
      await fim(t, `mandar de novo, ${destino}`);
    });
  await parte(async () => {
    const t = await abrir(1280, DE_FORA);
    const { page, main, S } = t;
    await abre(main, 'Pedido 283').click();
    await botao(painel(page, 'Pedido 283'), 'Reclamar com o serviço').click();
    const d = painel(page, 'Reclamar com o serviço');
    const texto = await d.getByLabel('A mensagem', { exact: true }).inputValue();
    ok(texto === 'Pedido 283, em 16/09/2027. O entregador chegou à loja às 20:25, saiu às 20:30 e entregou às 20:56. O prometido era 20:45.', `a reclamação só diz as horas (${umaLinha(texto, 200)})`);
    await botao(d, 'Copiar').click();
    ok(await avisou(page, 'Mensagem copiada.'), 'copiada');
    ok((await page.evaluate(() => navigator.clipboard.readText())) === texto, 'com o texto inteiro');
    await page.keyboard.press('Escape');
    await main.locator('#defora-corridas-dias').selectOption('7');
    ok(await ate(() => S.pedidos.at(-1) === `${CORRIDAS}?dias=7`), 'o período vai ao servidor');
    await mostra(main, ['últimos 7 dias'], 'e a lista diz qual é');
    S.proximas[CORRIDAS] = [FALHA];
    await main.locator('#defora-corridas-dias').selectOption('90');
    await mostra(main, ['Não consegui ler as corridas agora. As que estão na rua continuam.'], 'a leitura que falha é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase de dentro');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, ['últimos 90 dias'], 'e tentar de novo traz o período pedido');
    await situacao(main, /^Voltaram/).click();
    ok(await ate(async () => (await main.locator('table, ul[aria-label^="As corridas"]').getByRole('button', { name: /^Abrir: / }).count()) === 1), 'a situação filtra');
    await fim(t, 'reclamar, o período e os filtros');
  });

  // ───────────────────────────────────────────── quanto custa e os ajustes ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [CUSTO]: [FALHA] } }), ...QUANTO, espera: 'text="Não consegui somar agora. Tente de novo."' });
    await semOTrecho(t.page.locator('body'), DE_DENTRO, 'a falha da soma não mostra a frase de dentro');
    await botao(t.main, 'Tentar de novo').click();
    await mostra(t.main, ['desde 20/08'], 'tentar de novo traz a conta');
    await t.main.locator('#defora-semanas').selectOption('8');
    await mostra(t.main, ['desde 23/07'], 'o período muda a conta');
    await foi(() => t.S.pedidos.filter((x) => x.startsWith(CUSTO)), [`${CUSTO}?semanas=4`, `${CUSTO}?semanas=4`, `${CUSTO}?semanas=8`], 'e vai ao servidor');
    ok((await partes(t.main, 'Partes do relatório')) === 'Pedidos|Por entregador|De fora', 'a parte nova entra depois das de sempre');
    await fim(t, 'quanto custa');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ ajustes: R['ajustes · presidente'] }), ...NOS_AJUSTES });
    const { page, main, S } = t;
    await main.locator('#defora-ajustes-esperaMin').selectOption('5');
    await main.locator('#defora-ajustes-tetoDia').selectOption('10000');
    const soltar = segurar(S, SALVAR);
    await botao(main, 'Salvar alterações').click();
    await main.getByRole('switch', { name: 'Oferecer o Pix ao cliente', exact: true }).click();
    soltar();
    ok(await avisou(page, 'Ajustes salvos.'), 'os ajustes se salvam');
    await foi(() => envios(S, SALVAR), [{ esperaMin: 5, tetoDia: 10000 }], 'só o que mudou vai à porta, em número');
    await mostra(main, ['1 alteração ainda não salva'], 'o que mudou enquanto salvava continua por salvar');
    S.proximas[SALVAR] = [FALHA];
    await botao(main, 'Salvar alterações').click();
    await mostra(main, ['Não foi possível salvar: tente de novo.'], 'a falha ao salvar é dita na barra');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase de dentro');
    await foi(() => envios(S, SALVAR).at(-1), { oferecerPix: false }, 'e o Pix vai em sim ou não');
    await semAvisos(page);

    // contratar: o serviço ainda não aparece, não respondeu, e enfim está lá
    const LOJA = R['ajustes · presidente'].lojas[0];
    S.proximas[LIGAR] = [gravada(R['servico · sem contrato']), gravada(R['servico · sem resposta'])];
    await botao(main, 'Como contratar: Loja Centro').click();
    const d = painel(page, 'Contratar o iFood Sob Demanda');
    await botao(d, 'Já contratei').click();
    await mostra(d, ['O Sob Demanda não está ligado para esta loja no Portal do Parceiro.'], 'sem o contrato, diz o que falta');
    await botao(d, 'Já contratei').click();
    await mostra(d, ['O iFood não respondeu. Tente de novo daqui a pouco.'], 'sem resposta, também');
    await botao(d, 'Já contratei').click();
    ok(await avisou(page, 'O iFood Sob Demanda está ligado: Loja Centro.'), 'com o contrato, liga');
    await foi(() => envios(S, LIGAR), [1, 2, 3].map(() => ({ unidadeId: LOJA.id })), 'só a loja vai');
    await mostra(main, ['ainda não salva'], 'o que estava por salvar continua');
    ok(await ate(async () => (await botao(main, 'Desligar: Loja Centro').count()) === 1), 'e a loja passa a ter o "Desligar"');
    await semAvisos(page);
    await botao(main, 'Desligar: Loja Centro').click();
    await botao(painel(page, 'Desligar o iFood Sob Demanda'), 'Desligar').click();
    ok(await avisou(page, 'O iFood Sob Demanda foi desligado: Loja Centro.'), 'desligar');
    await foi(() => envios(S, DESLIGAR), [{ unidadeId: LOJA.id }], 'só a loja vai');
    await fim(t, 'os ajustes');
  });
  await parte(async () => {
    // o gerente não muda os ajustes, nem pelo endereço, e não liga o serviço
    const t = await abrir(1280, { S: doGerente({ lista: { ...R['lista · gerente'], lojas: R['lista · gerente'].lojas.map((l) => ({ ...l, servico: { ...l.servico, ligado: false } })) } }) });
    await mostra(t.main, ['Nenhum serviço ligado', 'Quem liga é o presidente.'], 'para o gerente, ligar é com o presidente');
    ok(!(await t.main.getByRole('button', { name: /^Como contratar/ }).count()), 'sem o botão');
    await fim(t, 'o serviço, para o gerente');
    const s = await abrir(1280, { S: doGerente(), ...NOS_AJUSTES, espera: 'text="Estes ajustes são do presidente"' });
    ok(!(await s.main.locator('#defora-ajustes-tetoPedido').count()) && vezes(s.S, AJUSTES) === 1, 'e os ajustes são só dele');
    await fim(s, 'os ajustes, para o gerente');
  });

  // ───────────────────────────────────────────── a página do cliente ─────────────
  for (const [rotulo, pagina, tem, link] of [
    ['com o da casa', undefined, false, false],
    ['com o de fora sem nome nem mapa', { servico: 'iFood', nome: null, chegaEm: null, url: null }, true, false],
    ['com um endereço que não é seguro', { ...R['pagina · com o de fora'], url: 'javascript:alert(1)' }, true, false],
  ])
    await parte(async () => {
      const t = await abrir(390, { S: servidor({ pagina }), caminho: '/r/tk310', espera: 'text=310' });
      await ate(() => vezes(t.S, PAGINA) > 0);
      await dormir(300);
      ok(((await t.page.getByText(/^🛵 Quem traz é/).count()) > 0) === tem, `a página do cliente ${rotulo}: ${tem ? 'diz' : 'não fala'} quem traz`);
      ok(((await t.page.getByRole('link', { name: 'Ver onde ele está' }).count()) > 0) === link, `a página do cliente ${rotulo}: sem o mapa do serviço`);
      await fim(t, `a página do cliente ${rotulo}`);
    });
  await parte(async () => {
    // o que o de fora não conseguiu entregar: nem "a caminho" nem hora, e com quem falar
    const t = await abrir(390, { S: servidor({ pagina: undefined, volta: { naLoja: true } }), caminho: '/r/tk310', espera: 'text=voltou para a loja' });
    await mostra(t.page.locator('body'), ['O entregador não conseguiu entregar e o seu pedido voltou para a loja. Fale com a loja para combinar a nova entrega.', 'Quando o pedido sair de novo, você acompanha por aqui.'], 'a página do pedido que voltou');
    ok(!(await t.page.getByText(/a caminho|Quem traz|Ver onde ele está/).count()), 'sem dizer que está a caminho');
    await tirar(t.page, 390, 'cliente-volta');
    await fim(t, 'a página do pedido que voltou');
  });
}
