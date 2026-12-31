// Roteiro de tela — AS AVALIAÇÕES COM RESPOSTA (mig 647 — `mockups/regem-avaliacoes-e-clientes.html`, fases RC1 e RC2): Delivery › Avaliações ›
// "Todos os lugares". As respostas são as do servidor (`avaliacoes-resposta-simulada.mjs`). O dia do desenho é 14/01/2027.
//
//  • Em cada largura, com CADA peça ABERTA: a lista do desenho, a gaveta de cada situação, publicar com o PIN, não responder, pedir para tirar, o
//    motivo que se repete, a resposta que não saiu e a que espera o iFood, os assuntos delicados, o texto comprido, o Google de cada loja em cada
//    situação, o iFood sem resposta, a loja sem nota, a lista comprida, a gerente, quem só lê e a volta do Google — sem barra para o lado, nada fora
//    da janela, nenhum texto vazando nem esmagado.
//  • Numa largura: com o recurso desligado, a tela é a de sempre; o corpo de cada envio, campo a campo (V100, V158); só a última leitura e só a última
//    conferência valem (V64); o PIN errado e o por criar; a resposta que se perdeu, repetida com a mesma chave (V149); "publicada" só com o lugar
//    confirmando; a que não saiu guarda o texto e diz por quê; a que outra pessoa respondeu no meio; a falha de dentro sem a frase dela (V37); o que o
//    cliente escreve é sempre citação; o código do Google fora do endereço; e só o presidente liga, troca e desliga.
import { ate, avisou, botao, dormir, focoEm, igual, painel, semAvisos, sumiu } from './medidas.mjs';
import { umaLinha } from './comum.mjs';
import {
  AO_PUBLICAR, A_PARTE, comATela, CONCLUIR, CONFERIR, consultas, CRIAR_O_PIN, DECIDIR, DEIXAR, DESLIGAR, DO_CARDAPIO, DO_DESENHO, envios, ESCOLHER, ESCREVER, FALHA, LER, LIGAR, LOJAS, MODULOS, NO_GOOGLE, O_PIN, palco, PERFIS,
  PUBLICAR, R, segurar, servidor, TELA, TITULO, tocar, UMA, vezes,
} from './avaliacoes-resposta-simulada.mjs';

const PIN = '730951';
const EH_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const { i1, i2, i3, i5, i6, g1, r3, r4 } = DO_DESENHO;
const { saude, menor, dados, paraEscrever, naoDeu, comprido, deixada } = A_PARTE;
const [CENTRO, NORTE] = LOJAS;
const MOTIVO = R.telas[''].motivos[0];
/** Os textos que a spec conferiu e gravou: um que pode, e os que não podem. */
const TEXTOS = Object.keys(R['conferido · iFood']);
const [BOM, COM_TELEFONE, COM_OFERTA] = [/^Sentimos muito pela demora\. Esperamos/, /99999/, /desconto/].map((x) => TEXTOS.find((t) => x.test(t)));
const diz = (texto, lugar = 'iFood') => R[`conferido · ${lugar}`][texto].diz;
/** O que a falha de dentro diz no corpo, e nunca pode chegar à tela. */
const DE_DENTRO = FALHA.corpo.message;

const LUGAR = { regem: 'Regem', ifood: 'iFood', google: 'Google' };
const dia = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
/** O nome da gaveta: "iFood, nota 3". */
const titulo = (a) => `${LUGAR[a.lugar]}, nota ${String(a.nota).replace('.', ',')}`;
/** A linha para quem não a vê: "iFood, nota 3, 12/01 às 21:10". */
const linha = (a) => `${titulo(a)}, ${dia(a.dia)} às ${a.hora}`;
const fala = (texto) => `“${texto.replace(/\s+/g, ' ')}”`;
const AS_PUBLICADAS = { telas: { '': R['tela · depois de todas'] }, gavetas: Object.fromEntries([...Object.values(DO_DESENHO).map((a) => [a.id, a]), ...Object.entries(AO_PUBLICAR)]) };

export default async function roteiroDasAvaliacoes({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, semPainel, mostra, semOTrecho, foi } = palco({ nav, base, ok, foto });
  const daLista = (main, a) => botao(main, `Abrir: ${linha(a)}`);
  const situacao = (main, nome) => main.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const campoDoTexto = (g) => g.locator('textarea');
  const campoDoPin = (d) => d.getByLabel('Digite o seu PIN de aprovação', { exact: true });
  const conferido = (g) => g.locator('[data-parecer="pronto"]').waitFor({ timeout: 8000 });
  const desligado = (b) => ate(() => b.isDisabled());
  const vazio = (campo) => ate(async () => (await campo.inputValue()) === '');
  const quantas = (main) => main.getByRole('button', { name: /^Abrir: / }).count();
  /** A contagem do título inteira ("3 avaliações" também está dentro de "13 avaliações") e as linhas que a lista mostra. */
  async function contou(main, texto, linhas, rotulo) {
    const contagem = main.locator(`${TITULO} + p`);
    const certo = await ate(async () => (await contagem.textContent()) === texto && (await quantas(main)) === linhas, 6000);
    ok(certo, `${rotulo}${certo ? '' : ` (foi: ${umaLinha(await contagem.textContent(), 60)}, com ${await quantas(main)} linhas)`}`);
  }
  const osEnvios = (S, rota) => () => envios(S, rota);
  /** O aviso está no canto agora? Sem esperar: é para provar que NÃO apareceu. */
  const temAviso = async (page, texto) => (await page.locator('[aria-live="polite"][aria-atomic="false"]').filter({ hasText: texto }).count()) > 0;
  /** O envio de número `n` nesta rota: a chave do toque nasce na tela, e o resto do corpo é exatamente este. Devolve a chave. */
  async function mandou(S, rota, esperado, rotulo, n = 1) {
    await ate(() => envios(S, rota).length >= n, 4000);
    const corpos = envios(S, rota);
    const { pedido, ...corpo } = corpos.at(-1) ?? {};
    const certo = corpos.length === n && EH_UUID.test(pedido ?? '') && igual(corpo, esperado);
    ok(certo, `${rotulo}${certo ? '' : ` (${corpos.length} de ${n}; foi: ${umaLinha(JSON.stringify(corpos.at(-1)), 420)})`}`);
    return pedido;
  }
  /** Da lista até a avaliação aberta, já lida. */
  async function abrirAvaliacao({ page, main }, a) {
    await tocar(daLista(main, a));
    const g = painel(page, titulo(a));
    await g.locator('[data-avaliacao]').waitFor({ timeout: 8000 });
    return g;
  }
  async function digitarOPin(d) {
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    await campoDoPin(d).fill(PIN);
  }
  /** Da avaliação aberta até o diálogo de publicar, com o PIN digitado. */
  async function atePublicar({ page }, g, lugar = 'iFood') {
    await conferido(g);
    await botao(g, 'Publicar').click();
    const d = painel(page, `Publicar no ${lugar}`);
    await digitarOPin(d);
    return d;
  }

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, S, g, d;
    const abrirEm = async (opcoes) => {
      t = await abrir(w, opcoes);
      ({ page, main, S } = t);
    };
    /** Abre a avaliação, mede com ela aberta e fecha com o Esc. */
    const verAvaliacao = async (a, rotulo, trechos, nome) => {
      g = await abrirPainel(page, daLista(main, a), titulo(a), `${w}: ${rotulo}`, trechos);
      if (nome) await tirar(page, w, nome, w < 700 ? 1500 : 1100);
      await esc(page, g, null, `${w}: ${rotulo}`);
    };

    await parte(async () => {
      // a loja do desenho
      await abrirEm();
      await mostra(
        main,
        [
          'Todas as lojas · li o iFood às 09:45', 'A nota 1 do iFood vence hoje', 'A resposta já está escrita. Depois disso, o iFood não aceita mais.', 'O que pede você', 'Responder à nota 1 do iFood', 'Chegou tudo frio. Vence hoje.',
          'Responder à nota 1 do Google', 'Três clientes reclamaram da batata', 'Os pedidos esperaram 22 minutos ou mais.', 'A nota de cada lugar', '5 avaliações em 90 dias', '3,4', '6 avaliações em 90 dias', '3,0', '2 de 2 lojas ligadas.',
          'O convite para avaliar no Google vai só para quem deu nota 5 ao pedido.', '13 avaliações', 'Só a nota', 'Pedido 4858', 'Sem prazo', 'Em particular', 'Respondida em 12/01', 'Não aceita resposta', 'Resposta pronta',
        ],
        `${w}: a tela com o que vence, o que pede você, a nota de cada lugar e a lista`,
      );
      let [cartoes, tabela] = [0, 0];
      const umaForma = await ate(async () => {
        cartoes = await main.locator('ul[aria-label^="Avaliações, com o prazo"]').count();
        tabela = await main.locator('table caption', { hasText: 'Avaliações, com o prazo' }).count();
        return cartoes + tabela === 1;
      }, 3000);
      ok(umaForma && (w >= 640 || cartoes === 1), `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
      ok((await quantas(main)) === 13 && new Set(await main.getByRole('button', { name: /^Abrir: / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).size === 13, `${w}: cada linha tem o seu botão, com um nome só dela`);
      await conferir(page, `${w}: a tela`, page.locator(TITULO), 'main');
      await tirar(page, w, 'tela', w < 700 ? 5600 : 2200);

      // a que espera resposta, publicar e não responder
      g = await abrirPainel(page, daLista(main, i2), titulo(i2), `${w}: a que espera resposta`, [
        'Loja Norte · Batata murcha', 'Responda até 17/01', 'Vence em 3 dias. No iFood é uma resposta só.', fala(i2.texto), '12/01 às 21:10', '4858', 'O que eu conferi', 'Saiu, 22 minutos depois', 'Ficou 22 minutos pronto, esperando.',
        'Pode mudar antes de publicar', diz(i2.proposta.texto), 'É pública: todo mundo que abre a loja no iFood lê.',
      ]);
      ok((await campoDoTexto(g).inputValue()) === i2.proposta.texto && (await focoEm(page, 'avaliacao-aberta')), `${w}: o texto pronto já está no campo, e o cursor começa no alto`);
      await tirar(page, w, 'espera-resposta', w < 700 ? 1500 : 1100);
      d = await abrirPainel(page, botao(g, 'Publicar'), 'Publicar no iFood', `${w}: publicar`, ['É isto que todos vão ler:', i2.proposta.texto, 'O iFood aceita uma resposta só, e ela não muda depois.', R['pin · com o PIN'].frase]);
      await tirar(page, w, 'publicar');
      await esc(page, d, g, `${w}: publicar`);
      d = await abrirPainel(page, botao(g, 'Não responder'), 'Não responder?', `${w}: não responder`, ['Já falei com a pessoa', 'É só xingamento', 'Prefiro deixar', 'O caso dela em Atendimento se fecha junto. Não dá para voltar atrás por aqui.']);
      await tirar(page, w, 'nao-responder');
      await esc(page, d, g, `${w}: não responder`);
      await esc(page, g, null, `${w}: a que espera resposta`);

      // a do Google
      g = await abrirPainel(page, daLista(main, g1), titulo(g1), `${w}: a do Google`, ['O Google não tem prazo', 'O Google não diz qual foi', 'Das 19:05 às 23:05', 'Nenhum dos 2 pedidos levou 40 minutos para sair', diz(g1.proposta.texto, 'Google')]);
      await tirar(page, w, 'do-google', w < 700 ? 1500 : 1100);
      d = await abrirPainel(page, botao(g, 'Pedir para tirar'), 'Pedir ao Google para tirar', `${w}: pedir para tirar`, ['O Google só tira o que quebra a regra dele.', 'Tem ofensa ou ameaça', 'Nada disso. Só discordo']);
      ok(!(await d.getByRole('link').count()), `${w}: sem dizer o que ela tem, sem caminho para o Google`);
      await d.getByRole('radio', { name: /^Tem ofensa/ }).check();
      await mostra(d, ['Lá, ache a avaliação e use a opção de denunciar. Quem decide é o Google.'], `${w}: o que fazer lá`);
      await conferir(page, `${w}: pedir para tirar, com o caminho`, d.getByRole('link', { name: /^Abrir no Google/ }));
      await tirar(page, w, 'pedir-para-tirar');
      await esc(page, d, g, `${w}: pedir para tirar`);
      await esc(page, g, null, `${w}: a do Google`);

      // as que não esperam resposta
      await verAvaliacao(r3, 'a que está com a equipe', ['A equipe cuida', 'Ninguém mais vê esta nota.', fala(r3.texto), 'Quem cuida dela é a equipe, em Atendimento.', 'Abrir em Atendimento'], 'com-a-equipe');
      await verAvaliacao(r4, 'a respondida sozinha', ['O obrigado saiu na hora.', 'Só a nota, sem texto.', 'O obrigado de sempre, na hora.', 'O Regem, sozinho']);
      await verAvaliacao(i3, 'a respondida', ['Já aparece para quem procura a loja.', fala(i3.resposta.texto), 'Mandada em', '12/01', i3.resposta.por], 'respondida');
      await verAvaliacao(i5, 'a que não aceita resposta', ['A nota conta na média e no motivo que se repete.', 'Por que não dá', 'Para a nota 5, o iFood não abre a resposta.']);

      // o motivo que se repete
      g = await abrirPainel(page, botao(main, `Ver a ideia: ${MOTIVO.titulo}`), MOTIVO.nome, `${w}: o motivo que se repete`, [
        'Loja Norte, nos últimos 7 dias.', 'Regem, pedido 1201', '13/01 às 20:50 · esperou 27 minutos para sair', 'iFood, pedido 4858', '12/01 às 21:10 · esperou 22 minutos para sair', 'O que pode ser', MOTIVO.podeSer, 'A ideia', MOTIVO.ideia,
        'Como vamos saber', 'Olho as notas da Loja Norte até 21/01 e conto se a reclamação parou.',
      ]);
      ok((await botao(g, 'Já falei com a cozinha').count()) === 1 && (await botao(g, 'Agora não').count()) === 1, `${w}: sem ninguém para receber o recado, é a própria pessoa que fala com a cozinha`);
      await tirar(page, w, 'motivo', w < 700 ? 1100 : 900);
      await esc(page, g, null, `${w}: o motivo que se repete`);
      await fim(t, `${w}: a loja do desenho`);
    });

    await parte(async () => {
      // depois de publicar: a que não saiu e a que espera o iFood confirmar
      await abrirEm({ S: servidor(AS_PUBLICADAS) });
      await mostra(main, ['A nota 3 do iFood vence em 3 dias', 'A resposta não saiu', 'Esperando o iFood', 'Respondida em 14/01'], `${w}: a lista depois de publicar`);
      ok(await situacao(main, /^Conferindo 1$/).isVisible(), `${w}: "Conferindo" aparece quando tem alguma`);
      await conferir(page, `${w}: a lista depois de publicar`, page.locator(TITULO), 'main');
      await verAvaliacao(i2, 'a que não saiu', ['A resposta não saiu', 'O iFood não respondeu na hora. O texto está guardado: publique de novo daqui a pouco.', 'Pode mudar antes de publicar'], 'nao-saiu');
      await verAvaliacao(i6, 'a que espera o iFood', ['Esperando o iFood confirmar', 'Só conto como respondida depois que ele confirma.', 'Mandei ao iFood às 10:00 e espero a confirmação dele.', 'O que foi mandado', fala(i6.proposta.texto)], 'conferindo');
      await fim(t, `${w}: depois de publicar`);
    });

    await parte(async () => {
      // os assuntos delicados, a que ainda não tem texto e o texto comprido
      await abrirEm({ S: comATela('tela · os casos à parte') });
      await mostra(main, ['São 7 esperando resposta. As outras estão na lista abaixo.', 'Nota 4,5', 'Passei mal a noite toda depois de comer o lanche.', '<b>Péssimo</b>'], `${w}: os casos à parte`);
      await conferir(page, `${w}: os casos à parte`, page.locator(TITULO), 'main');
      await tirar(page, w, 'casos-a-parte', w < 700 ? 4200 : 1900);
      await verAvaliacao(saude, 'a de quem passou mal', ['Fala de alguém que passou mal', 'Em público, não diga que foi nem que não foi a comida.', 'Abrir em Atendimento', 'O que a loja responde'], 'saude');
      await verAvaliacao(dados, 'a que pede os dados', ['Pede os próprios dados', 'tem prazo', 'Abrir Dados e câmeras']);
      await verAvaliacao(paraEscrever, 'a que ainda não tem texto', ['Ainda não escrevi esta. Peça agora, ou escreva aqui mesmo.', 'Escrever para mim', 'Até 300 letras. Sem nome, telefone, link, valor nem oferta.'], 'para-escrever');
      await verAvaliacao(comprido, 'a de texto comprido', ['<b>Péssimo</b>'], 'comprida');
      await fim(t, `${w}: os casos à parte`);
    });

    await parte(async () => {
      // o Google de cada loja, em cada situação
      const verOGoogle = async (tela, deQue, trechos, nome) => {
        await abrirEm({ S: comATela(tela) });
        g = await abrirPainel(page, main.getByRole('button', { name: deQue, exact: true }), 'As avaliações do Google', `${w}: ${tela}`, trechos);
        if (nome) await tirar(page, w, nome, w < 700 ? 1300 : 1000);
      };
      await verOGoogle('google · nenhuma ligada', 'Ligar o Google', ['Cada loja tem o perfil dela no Google.', 'Loja Centro', 'Loja Norte', 'Ainda não está ligada.', 'Ligar ao Google', 'A nota do Google fica no Google']);
      await fim(t, `${w}: nenhuma loja no Google`);

      await verOGoogle('google · falta escolher', 'Resolver', ['Qual é o perfil desta loja', 'Bar do Teste, Centro', 'Rua do Teste, 10, Rio de Janeiro', 'Já é de outra loja da empresa.', 'É este', 'Entrar com outra conta', 'Lido às 09:40'], 'google-escolher');
      await fim(t, `${w}: falta o perfil`);

      await verOGoogle('google · caiu', 'Resolver', ['O Google não aceita mais o acesso desta loja', 'Ligar de novo', 'O Google não respondeu na última leitura', 'O que está na lista é da leitura de antes.'], 'google-caiu');
      d = await abrirPainel(page, botao(g, 'Desligar: Loja Norte'), 'Desligar o Google da Loja Norte?', `${w}: desligar o Google`, ['As avaliações do Google desta loja saem do Regem.', 'elas e as respostas continuam lá.']);
      await esc(page, d, g, `${w}: desligar o Google`);
      await fim(t, `${w}: o Google que caiu`);

      await verOGoogle('google · em espera, já ligadas', 'Ver o Google', ['Esperando o Google liberar', 'Bar do Teste, Norte', 'Desligar']);
      ok(!(await g.getByRole('button', { name: /^(Ligar|Trocar|Tentar)/ }).count()), `${w}: em espera, só dá para desligar`);
      await fim(t, `${w}: o Google em espera`);
    });

    await parte(async () => {
      // o iFood sem resposta e desligado, a loja sem nota, a lista comprida, quem só lê e a volta do Google
      await abrirEm({ S: comATela('ifood · fora') });
      await mostra(main, ['O iFood não respondeu na última leitura', 'As avaliações dele aqui são de hoje, às 08:10. As do Regem estão em dia.', 'Tentar de novo', 'Esperando o Google liberar a leitura para o Regem.'], `${w}: o iFood sem resposta`);
      await conferir(page, `${w}: o iFood sem resposta`, page.locator(TITULO), 'main');
      await tirar(page, w, 'ifood-fora', w < 700 ? 1900 : 1100);
      await fim(t, `${w}: o iFood sem resposta`);

      await abrirEm({ S: comATela('ifood · desligado') });
      const ajuste = main.getByRole('link', { name: 'Ligar em Delivery › Configurações › Atendimento', exact: true });
      ok((await ajuste.getAttribute('href')) === '/delivery/configuracoes?aba=atendimento', `${w}: a leitura desligada leva ao ajuste dela`);
      await conferir(page, `${w}: a leitura do iFood desligada`, ajuste, 'main');
      await fim(t, `${w}: a leitura do iFood desligada`);

      await abrirEm({ S: comATela('tela · vazia') });
      await mostra(main, ['Nada agora. Quando uma nota pedir resposta, ela aparece aqui.', 'Nenhuma avaliação em 90 dias', 'O iFood não está ligado ao Regem.', 'Nenhuma avaliação ainda', 'As notas chegam depois da entrega'], `${w}: a loja sem nota nenhuma`);
      await conferir(page, `${w}: a loja sem nota nenhuma`, page.locator(TITULO), 'main');
      await tirar(page, w, 'vazia', w < 700 ? 1500 : 900);
      await fim(t, `${w}: a loja sem nota nenhuma`);

      await abrirEm({ S: comATela('tela · comprida') });
      await mostra(main, ['62 avaliações'], `${w}: a lista comprida`);
      await conferir(page, `${w}: a lista comprida`, botao(main, 'Mostrar mais'), 'main');
      await fim(t, `${w}: a lista comprida`);

      await abrirEm({ S: comATela('tela · supervisão', { quem: 'supervisao', gavetas: { [i1.id]: R['gaveta · supervisão'] } }) });
      await mostra(main, ['Loja Centro · li o iFood às 09:45', '7 avaliações'], `${w}: quem só lê`);
      await verAvaliacao(i1, 'a avaliação de quem só lê', [fala(i1.proposta.texto), 'O seu perfil só lê. Quem publica é o gerente da loja ou o presidente.']);
      await fim(t, `${w}: quem só lê`);

      await abrirEm({ S: servidor({ volta: R['google · não autorizou'] }), caminho: '/integracoes/google/volta?error=access_denied&state=xyz', espera: 'text="O Google não foi ligado"' });
      await mostra(main, [R['google · não autorizou'].mensagem], `${w}: a volta sem a autorização`);
      await conferir(page, `${w}: a volta sem a autorização`, botao(main, 'Voltar às avaliações'), 'main');
      await fim(t, `${w}: a volta sem a autorização`);
    });
  }

  // ───────────────────────────────────────────── desligada, a tela é a de sempre ─────────────
  for (const [rotulo, mudou] of [
    ['com o recurso desligado', { modulos: { avaliacoes_com_resposta: false } }],
    ['com a resposta fora do formato', { modulos: [] }],
    ['sem resposta', { proximas: { [MODULOS]: Array(8).fill(FALHA) } }],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: servidor(mudou), espera: 'main >> text="Nota média"' });
      await dormir(400);
      ok(!(await t.main.getByRole('group', { name: 'Partes de Avaliações', exact: true }).count()) && !(await t.page.locator(TITULO).count()), `${rotulo}: a tela é a de sempre`);
      ok(!vezes(t.S, TELA) && vezes(t.S, DO_CARDAPIO) > 0, `${rotulo}: nada da lista nova é pedido ao servidor`);
      await semOTrecho(t.page.locator('body'), DE_DENTRO, `${rotulo}: nenhuma falha aparece`);
      await fim(t, rotulo);
    });
  await parte(async () => {
    const t = await abrir(1280);
    const partes = t.main.getByRole('group', { name: 'Partes de Avaliações', exact: true });
    ok(igual((await partes.getByRole('button').allTextContents()).map((x) => x.trim()), ['Todos os lugares', 'Só do cardápio', 'Registro do mês']) && !vezes(t.S, DO_CARDAPIO), 'ligada, a tela de sempre e o registro do mês ficam ao lado, e a de sempre só é lida quando é aberta');
    await botao(partes, 'Só do cardápio').click();
    await mostra(t.main, ['Nota média'], 'a tela de sempre, no lugar dela');
    ok(!(await t.page.locator(TITULO).count()), 'sem a outra lista junto');
    await botao(partes, 'Todos os lugares').click();
    await contou(t.main, '13 avaliações', 13, 'e a volta à lista de todos');
    await fim(t, 'as duas partes');
  });

  // ───────────────────────────────────────────── a leitura e os filtros ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [TELA]: [FALHA] } }), espera: 'text="Não consegui ler as avaliações agora."' });
    const { page, main, S } = t;
    await semOTrecho(page.locator('body'), DE_DENTRO, 'a falha de dentro não mostra a frase dela');
    await semOTrecho(main, '0 avaliações', 'e a lista que não veio não vira zero');
    await botao(main, 'Tentar de novo').click();
    await contou(main, '13 avaliações', 13, 'tentar de novo traz a lista');

    await situacao(main, /^Responder/).click();
    await contou(main, '4 de 13 avaliações', 4, 'a situação filtra, e diz de quantas');
    ok((await situacao(main, /^Responder/).getAttribute('aria-pressed')) === 'true', 'com a situação marcada');
    await situacao(main, /^Com a equipe/).click();
    await contou(main, '3 de 13 avaliações', 3, 'outra situação');
    await main.getByLabel('Lugar', { exact: true }).selectOption('google');
    await contou(main, '0 de 2 avaliações', 0, 'a combinação que não tem nenhuma');
    await mostra(main, ['Nada com esses filtros.'], 'diz que não tem');
    await botao(main, 'Limpar filtros').click();
    await contou(main, '13 avaliações', 13, 'limpar os filtros traz todas');
    ok((await main.getByLabel('Lugar', { exact: true }).inputValue()) === '', 'e o lugar volta a todos');
    await foi(() => consultas(S), ['', '', 'sit=responder', 'sit=equipe', 'sit=equipe&lugar=google', ''], 'cada filtro pede só o que mudou');

    const antes = consultas(S).length;
    await main.getByLabel('Buscar', { exact: true }).pressSequentially('batata', { delay: 40 });
    await contou(main, '3 avaliações', 3, 'a busca acha pelo texto');
    await foi(() => consultas(S).slice(antes), ['busca=batata'], 'com um pedido só, no fim da digitação');
    await main.getByLabel('Buscar', { exact: true }).fill('nada disso');
    await mostra(main, ['Nada com esses filtros.'], 'a busca que não acha nada diz');
    await botao(main, 'Limpar filtros').click();
    ok(await vazio(main.getByLabel('Buscar', { exact: true })), 'e se limpa junto');
    await contou(main, '13 avaliações', 13, 'com a lista inteira de volta');

    // a resposta de um filtro antigo que chega depois
    const soltar = segurar(S, TELA);
    await main.getByLabel('Nota', { exact: true }).selectOption('baixa');
    await ate(() => consultas(S).at(-1) === 'nota=baixa');
    await main.getByLabel('Nota', { exact: true }).selectOption('');
    await main.getByLabel('Lugar', { exact: true }).selectOption('regem');
    await contou(main, '5 avaliações', 5, 'a lista do último filtro');
    soltar();
    await dormir(400);
    await contou(main, '5 avaliações', 5, 'a do filtro de antes, que chegou depois, não vale');
    S.proximas[TELA] = [FALHA];
    await main.getByLabel('Lugar', { exact: true }).selectOption('google');
    await mostra(main, ['Não consegui ler as avaliações agora.', 'O que pede você'], 'o filtro que falhou é dito, e o alto da tela continua');
    ok(!(await quantas(main)), 'sem mostrar a lista do outro filtro no lugar');
    await botao(main, 'Tentar de novo').click();
    await contou(main, '2 avaliações', 2, 'e tentar de novo traz a dele');
    await fim(t, 'a leitura e os filtros');
  });
  await parte(async () => {
    // a lista comprida, em duas partes
    const t = await abrir(1280, { S: comATela('tela · comprida', { maisLinhas: { '|100': R['tela · comprida, até 100'] } }) });
    const { main, S } = t;
    ok(await ate(async () => (await quantas(main)) === 50), 'a primeira parte tem 50');
    S.proximas[TELA] = [FALHA];
    await tocar(botao(main, 'Mostrar mais'));
    await mostra(main, ['Não consegui ler as avaliações agora. O que está aqui é da leitura de antes.'], 'a segunda parte que falhou é dita');
    ok((await quantas(main)) === 50, 'e a primeira continua na tela');
    await tocar(botao(main, 'Tentar de novo'));
    ok(await ate(async () => (await quantas(main)) === 62), 'tentar de novo traz as 62');
    ok(await sumiu(botao(main, 'Mostrar mais')), 'e não há mais o que mostrar');
    await foi(() => consultas(S), ['', 'limite=100', 'limite=100'], 'com o limite de cada vez');
    await fim(t, 'a lista comprida');
  });

  // ───────────────────────────────────────────── publicar com o PIN ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: servidor({ proximas: { [PUBLICAR]: [R['recusa · PIN errado'], 'queda'] }, depois: { [PUBLICAR]: [{ telas: { ...R.telas, '': R['tela · depois da i1'] } }] } }) });
    const { page, main, S } = t;
    const g = painel(page, titulo(i1));
    await tocar(botao(main, `Ver: ${linha(i1)}`));
    await g.locator('[data-avaliacao="responder"]').waitFor({ timeout: 8000 });
    ok(await botao(g, 'Publicar').isDisabled(), 'antes da conferência do texto, não dá para publicar');
    await conferido(g);
    await foi(osEnvios(S, CONFERIR), [{ texto: i1.proposta.texto }], 'a conferência leva só o texto');
    await botao(g, 'Publicar').click();
    const d = painel(page, 'Publicar no iFood');
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    const publicar = botao(d, 'Publicar');
    ok(await publicar.isDisabled(), 'sem o PIN, o botão fica desligado');
    ok(await ate(() => d.evaluate((el) => el.contains(document.activeElement) && document.activeElement?.tagName !== 'INPUT')), 'o PIN que chega depois não puxa o cursor');
    ok(((await d.locator('[data-texto-que-vai]').textContent()) ?? '') === i1.proposta.texto, 'o diálogo mostra o texto inteiro que vai ao ar');

    await digitarOPin(d);
    await campoDoPin(d).press('Enter');
    await mostra(d, ['PIN incorreto. Restam 4 tentativas.'], 'o PIN errado é dito');
    ok(await vazio(campoDoPin(d)), 'e se apaga');
    const corpo = { versao: i1.versao, texto: i1.proposta.texto, pin: PIN };
    const primeira = await mandou(S, PUBLICAR, corpo, 'o envio leva a versão que a pessoa viu, o texto e o PIN');

    await campoDoPin(d).fill(PIN);
    await publicar.click();
    await mostra(d, ['A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.'], 'a resposta que se perdeu é dita');
    const segunda = await mandou(S, PUBLICAR, corpo, 'a segunda tentativa', 2);
    ok((await vazio(campoDoPin(d))) && !(await temAviso(page, 'Publicada')), 'nada é dado como publicado, e o PIN se apaga');
    await campoDoPin(d).fill(PIN);
    await publicar.dblclick();
    ok(await avisou(page, 'Publicada no iFood.'), 'publicada, com o iFood confirmando');
    const terceira = await mandou(S, PUBLICAR, corpo, 'dois toques seguidos mandam uma vez só', 3);
    ok(primeira !== segunda && segunda === terceira, 'a repetição leva a mesma chave; a que o servidor já tinha recusado, não');

    ok(await sumiu(d), 'o diálogo fecha');
    await mostra(g, ['Já aparece para quem procura a loja.', fala(AO_PUBLICAR[i1.id].resposta.texto), 'Mandada em', '14/01', AO_PUBLICAR[i1.id].resposta.por], 'e a avaliação aberta já é a respondida');
    ok(!(await botao(g, 'Publicar').count()) && !(await botao(g, 'Não responder').count()), 'sem botão de responder de novo');
    await esc(page, g, null, 'a publicada');
    ok(await ate(async () => (await situacao(main, /^Respondidas 5$/).count()) === 1), 'a lista de trás já é a de agora');
    ok(await focoEm(page, TITULO.slice(1)), 'e o cursor volta ao título, porque o botão que abriu sumiu');
    await fim(t, 'publicar com o PIN');
  });
  await parte(async () => {
    // cada lugar tem o seu desfecho: só é "publicada" com ele confirmando
    const t = await abrir(1280, { S: servidor({ depois: { [PUBLICAR]: [{}, {}, AS_PUBLICADAS] } }) });
    const { page, S } = t;
    let g = await abrirAvaliacao(t, i2);
    await atePublicar(t, g).then((d) => botao(d, 'Publicar').click());
    await mostra(g, ['A resposta não saiu', AO_PUBLICAR[i2.id].envio.diz], 'a que não saiu diz por quê');
    ok((await campoDoTexto(g).inputValue()) === i2.proposta.texto, 'e o texto continua no campo');
    await conferido(g);
    ok(await botao(g, 'Publicar').isEnabled(), 'para publicar de novo');
    await esc(page, g, null, 'a que não saiu');

    g = await abrirAvaliacao(t, i6);
    await atePublicar(t, g).then((d) => botao(d, 'Publicar').click());
    await mostra(g, ['Esperando o iFood confirmar', 'O que foi mandado', fala(i6.proposta.texto)], 'a que ficou sem a confirmação espera');
    ok(!(await botao(g, 'Publicar').count()), 'sem mandar outra por cima');
    ok(!(await temAviso(page, 'Publicada')), 'e nenhuma das duas foi dada como publicada');
    await esc(page, g, null, 'a que espera');

    g = await abrirAvaliacao(t, g1);
    const d = await atePublicar(t, g, 'Google');
    await mostra(d, ['O cliente recebe um aviso do Google, e pode mudar a nota depois de ler.'], 'publicar no Google diz o que acontece lá');
    await botao(d, 'Publicar').click();
    ok(await avisou(page, 'Publicada no Google.'), 'a do Google, confirmada na hora');
    ok(envios(S, PUBLICAR).length === 3 && new Set(envios(S, PUBLICAR).map((c) => c.pedido)).size === 3, 'cada publicação com a sua chave');
    await fim(t, 'o desfecho de cada lugar');
  });
  await parte(async () => {
    // alguém respondeu, ou mudou, enquanto a pessoa lia
    const t = await abrir(1280, { S: servidor({ proximas: { [PUBLICAR]: [R['recusa · mudou'], R['recusa · já respondida'], R['recusa · não existe mais']] } }) });
    const { page, main, S } = t;
    const g = await abrirAvaliacao(t, i1);
    const leituras = vezes(S, TELA);
    let d = await atePublicar(t, g);
    await botao(d, 'Publicar').click();
    ok((await avisou(page, R['recusa · mudou'].corpo.message)) && (await sumiu(d)), 'a que mudou no meio é dita, e o diálogo fecha');
    ok(await ate(() => vezes(S, TELA) > leituras), 'e a lista relê');
    await semAvisos(page);
    d = await atePublicar(t, g);
    await botao(d, 'Publicar').click();
    ok(await avisou(page, R['recusa · já respondida'].corpo.message), 'a que outra pessoa respondeu é dita');
    await mostra(g, [fala(AO_PUBLICAR[i1.id].resposta.texto), AO_PUBLICAR[i1.id].resposta.por], 'com a resposta que está no ar');
    await semAvisos(page);
    await esc(page, g, null, 'a que outra pessoa respondeu');

    const g2 = await abrirAvaliacao(t, i6);
    S.proximas[UMA] = [R['recusa · não existe mais']];
    d = await atePublicar(t, g2);
    await botao(d, 'Publicar').click();
    const saiu = painel(page, titulo(i6));
    await mostra(saiu, [R['recusa · não existe mais'].corpo.message], 'a que não é mais desta pessoa some, com o motivo');
    ok(!(await botao(saiu, 'Publicar').count()) && !(await saiu.locator('blockquote').count()), 'sem o texto nem os botões dela');
    await botao(saiu, 'Fechar').last().click();
    ok(await semPainel(page), 'e fecha');
    ok(!!(await main.locator(TITULO).count()), 'com a lista no lugar');
    await fim(t, 'a que mudou no meio');
  });
  await parte(async () => {
    // quem ainda não criou o PIN
    const t = await abrir(1280, { S: servidor({ pin: R['pin · sem o PIN'], depois: { [CRIAR_O_PIN]: [{ pin: R['pin · com o PIN'] }] } }) });
    const g = await abrirAvaliacao(t, i1);
    await campoDoTexto(g).fill(BOM);
    await mostra(g, [diz(BOM)], 'o texto que a pessoa escreveu');
    await conferido(g);
    await botao(g, 'Publicar').click();
    let d = painel(t.page, 'Publicar no iFood');
    await mostra(d, ['Publicar pede o seu PIN de aprovação, e você ainda não criou.'], 'quem não tem o PIN é avisado');
    ok(!(await botao(d, 'Publicar').count()), 'e não tem o botão de publicar');
    await botao(d, 'Criar o PIN de aprovação').click();
    const c = painel(t.page, 'Criar o PIN de aprovação');
    await c.locator('#pa-senha').fill('senha-de-exemplo');
    await c.locator('#pa-pin').fill(PIN);
    await c.locator('#pa-de-novo').fill(PIN);
    await c.locator('#pa-frase').fill('a frase do teste');
    await botao(c, 'Salvar o PIN').click();
    d = painel(t.page, 'Publicar no iFood');
    await d.locator('[data-frase-secreta]').waitFor({ timeout: 8000 });
    ok(((await d.locator('[data-texto-que-vai]').textContent()) ?? '') === BOM && vezes(t.S, O_PIN) === 2, 'criado o PIN, a pessoa volta ao texto que ia publicar');
    await fim(t, 'criar o PIN no meio');
  });

  // ───────────────────────────────────────────── o texto da resposta ─────────────
  await parte(async () => {
    const t = await abrir(1280);
    const { page, S } = t;
    const g = await abrirAvaliacao(t, i1);
    await conferido(g);
    const publicar = botao(g, 'Publicar');
    const soltar = segurar(S, CONFERIR);
    await campoDoTexto(g).fill(COM_TELEFONE);
    ok(await desligado(publicar), 'mudou o texto, o botão espera a conferência');
    await mostra(g, ['Conferindo…'], 'e a tela diz que está conferindo');
    await ate(() => envios(S, CONFERIR).length === 2);
    await campoDoTexto(g).fill(BOM);
    await conferido(g);
    await mostra(g, [diz(BOM)], 'a conferência do último texto');
    soltar();
    await dormir(400);
    await mostra(g, [diz(BOM)], 'a do texto de antes, que chegou depois, não vale');
    ok(await publicar.isEnabled(), 'e o texto que pode ir ao ar pode');

    for (const [texto, oque] of [[COM_TELEFONE, 'o telefone'], [COM_OFERTA, 'a oferta']]) {
      await campoDoTexto(g).fill(texto);
      await conferido(g);
      await mostra(g, [diz(texto)], `${oque} é recusado, com o motivo`);
      ok((await publicar.isDisabled()) && (await campoDoTexto(g).getAttribute('aria-invalid')) === 'true', `com ${oque}, não publica`);
    }
    await tirar(page, 1280, 'texto-recusado');
    const conferidas = envios(S, CONFERIR).length;
    await campoDoTexto(g).fill('');
    await mostra(g, ['Até 300 letras. Sem nome, telefone, link, valor nem oferta.'], 'sem texto, a tela diz o que cabe');
    await dormir(900);
    ok((await publicar.isDisabled()) && envios(S, CONFERIR).length === conferidas, 'e nada é pedido ao servidor');
    S.proximas[CONFERIR] = [FALHA];
    await campoDoTexto(g).pressSequentially(BOM, { delay: 5 });
    await mostra(g, ['Não consegui conferir o texto agora.'], 'a conferência que falhou é dita');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    ok(await publicar.isDisabled(), 'e, sem ela, não publica');
    await botao(g, 'Conferir de novo').click();
    await conferido(g);
    await mostra(g, [diz(BOM)], 'conferir de novo traz a resposta');
    ok(envios(S, CONFERIR).length === conferidas + 2, 'digitando devagar, uma conferência só no fim');

    // o servidor recusa na hora de publicar
    S.proximas[PUBLICAR] = [R['recusa · texto com telefone']];
    const d = await atePublicar(t, g);
    await botao(d, 'Publicar').click();
    ok(await sumiu(d), 'o texto recusado na hora de publicar volta para a pessoa');
    await mostra(g, [R['recusa · texto com telefone'].corpo.message], 'com o motivo embaixo dele');
    ok((await publicar.isDisabled()) && (await campoDoTexto(g).inputValue()) === BOM, 'e o texto fica, para ela mudar');
    ok(envios(S, PUBLICAR).at(-1).texto === BOM, 'o que foi mandado é o texto que ela escreveu');
    await fim(t, 'o texto da resposta');
  });
  await parte(async () => {
    // o texto que se pede na hora
    const t = await abrir(1280, { S: comATela('tela · os casos à parte', { proximas: { [ESCREVER]: [FALHA] } }) });
    const { page, main, S } = t;
    let g = await abrirAvaliacao(t, paraEscrever);
    const pedir = botao(g, 'Escrever para mim');
    await pedir.click();
    await mostra(g, ['Não consegui escrever agora. Escreva a resposta aqui mesmo.'], 'o texto que não veio é dito');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await campoDoTexto(g).fill('Oi.');
    ok(await pedir.isDisabled(), 'com um texto da pessoa no campo, não se pede outro por cima');
    await mostra(g, [diz('Oi.')], 'e o texto curto é recusado');
    await campoDoTexto(g).fill('');
    await pedir.click();
    ok(await ate(async () => (await campoDoTexto(g).inputValue()) === R.escrita.proposta.texto), 'o texto pedido chega ao campo');
    await mostra(g, ['Pode mudar antes de publicar', diz(R.escrita.proposta.texto)], 'já conferido');
    await foi(osEnvios(S, ESCREVER), [{}, {}], 'o pedido não leva nada além da avaliação');
    await esc(page, g, null, 'a que ganhou texto');

    g = await abrirAvaliacao(t, naoDeu);
    await mostra(g, ['Não consegui escrever esta. Peça de novo, ou escreva aqui mesmo.'], 'a que a IA não conseguiu escrever');
    await esc(page, g, null, 'a que a IA não escreveu');
    S.gavetas[paraEscrever.id] = R['à parte · sem a IA'];
    g = await abrirAvaliacao(t, paraEscrever);
    await mostra(g, ['A empresa ainda não tem IA ligada. Escreva a resposta aqui mesmo.'], 'a empresa sem IA');
    ok(!(await botao(g, 'Escrever para mim').count()), 'não tem o que pedir');
    await esc(page, g, null, 'a empresa sem IA');

    // os assuntos delicados levam a quem cuida, e o que o cliente escreve é só citação
    for (const [a, rotulo, nome, href] of [
      [saude, 'quem passou mal', 'Abrir em Atendimento', `/atendimento?caso=${saude.casoId}`],
      [menor, 'menor com bebida', 'Abrir em Atendimento', '/atendimento'],
      [dados, 'quem pede os dados', 'Abrir Dados e câmeras', '/dados-da-loja'],
    ]) {
      g = await abrirAvaliacao(t, a);
      ok((await g.getByRole('link', { name: nome, exact: true }).getAttribute('href')) === href, `${rotulo}: a avaliação leva a quem cuida`);
      ok((await vazio(campoDoTexto(g))) && !(await botao(g, 'Escrever para mim').count()), `${rotulo}: nenhuma resposta pronta`);
      await esc(page, g, null, rotulo);
    }
    g = await abrirAvaliacao(t, comprido);
    const citacao = g.locator('blockquote').first();
    ok((((await citacao.textContent()) ?? '').replace(/\s+/g, ' ')) === fala(comprido.texto) && !(await citacao.locator('*').count()), 'o que o cliente escreveu aparece como ele escreveu, sem virar nada');
    ok(!(await main.locator('b', { hasText: /^Péssimo$/ }).count()), 'nem na lista');
    await fim(t, 'o texto pedido e os assuntos delicados');
  });
  await parte(async () => {
    // não responder
    const t = await abrir(1280, { S: comATela('tela · os casos à parte', { proximas: { [DEIXAR]: [FALHA] }, depois: { [DEIXAR]: [{ telas: { '': R['tela · depois do não responder'] } }] } }) });
    const { page, main, S } = t;
    const g = await abrirAvaliacao(t, deixada);
    await botao(g, 'Não responder').click();
    const d = painel(page, 'Não responder?');
    ok(await botao(d, 'Guardar').isDisabled(), 'sem o motivo, não guarda');
    await d.getByRole('radio', { name: /^É só xingamento/ }).check();
    await botao(d, 'Guardar').click();
    await mostra(d, ['A resposta não chegou. Toque de novo'], 'a falha é dita, e o motivo continua marcado');
    await semOTrecho(page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Guardado. A nota continua na lista.'), 'guardado');
    await foi(osEnvios(S, DEIXAR), Array(2).fill({ versao: deixada.versao, motivo: 'xingamento' }), 'o envio leva a versão vista e o motivo');
    await mostra(g, ['Por que não dá', R['não responder'].por], 'a avaliação diz o que a loja escolheu');
    await esc(page, g, null, 'a que não vai ter resposta');
    ok(await ate(async () => (await situacao(main, /^Responder 6$/).count()) === 1), 'e ela sai das que esperam');
    await fim(t, 'não responder');
  });

  // ───────────────────────────────────────────── os endereços e o motivo ─────────────
  await parte(async () => {
    let t = await abrir(1280, { caminho: `/delivery/avaliacoes?avaliacao=${i1.id}` });
    await mostra(painel(t.page, titulo(i1)), [fala(i1.texto)], 'o endereço com a avaliação abre a gaveta dela');
    ok(new URL(t.page.url()).search === '', 'e ela sai do endereço');
    await fim(t, 'o endereço com a avaliação');
    t = await abrir(1280, { S: servidor({ proximas: { [UMA]: [R['recusa · não existe mais']] } }), caminho: `/delivery/avaliacoes?avaliacao=${i1.id}` });
    await mostra(painel(t.page, 'Avaliação'), [R['recusa · não existe mais'].corpo.message], 'a que não existe mais é dita');
    await fim(t, 'o endereço de uma que saiu');

    t = await abrir(1280);
    await tocar(botao(t.main, `Ver a ideia: ${MOTIVO.titulo}`));
    await botao(painel(t.page, MOTIVO.nome), 'Abrir a avaliação: pedido 4858').click();
    await mostra(painel(t.page, titulo(i2)), [fala(i2.texto)], 'o pedido do motivo abre a avaliação dele');
    ok(!(await painel(t.page, MOTIVO.nome).count()), 'no lugar da gaveta do motivo');
    await fim(t, 'do motivo à avaliação');
  });
  await parte(async () => {
    // o recado a quem cuida da loja, com a resposta que se perdeu no caminho
    const comQuemRecebe = (depois, proximas = {}) => comATela('tela · com quem recebe o recado', { proximas, depois: { [DECIDIR]: [{ telas: { '': R[depois] } }] } });
    const corpo = { lojaId: NORTE.id, motivo: 'murcha' };
    const [doMotivo, aIdeia] = [(t) => painel(t.page, MOTIVO.nome), `Ver a ideia: ${MOTIVO.titulo}`];
    let t = await abrir(1280, { S: comQuemRecebe('tela · depois do recado', { [DECIDIR]: [FALHA] }) });
    await tocar(botao(t.main, aIdeia));
    ok(!(await botao(doMotivo(t), 'Já falei com a cozinha').count()), 'com a gerente ligada ao Mister, o recado é para ela');
    await botao(doMotivo(t), 'Avisar Nara').click();
    await mostra(doMotivo(t), ['A resposta não chegou. Toque de novo'], 'a falha é dita, e nada some');
    await semOTrecho(t.page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(doMotivo(t), 'Avisar Nara').click();
    ok(await avisou(t.page, R['motivo · o recado vai'].diz), 'o recado vai, e a tela não diz que alguém já foi avisado');
    ok(await sumiu(doMotivo(t)), 'a gaveta se fecha');
    await foi(osEnvios(t.S, DECIDIR), Array(2).fill({ ...corpo, decisao: 'avisada' }), 'o envio leva a loja, o motivo e a decisão');
    await mostra(t.main, ['Paula Presidente mandou o recado a quem cuida da loja em 14/01. Em 21/01 eu conto como ficou.'], 'o quadro passa a contar o que se fez');
    await tocar(botao(t.main, aIdeia));
    await mostra(doMotivo(t), ['Como vamos saber', 'Em 21/01 eu conto como ficou.'], 'a gaveta também');
    ok(!(await botao(doMotivo(t), /^(Avisar|Já falei|Agora não)/).count()), 'e não pede a decisão de novo');
    await fim(t, 'o recado do motivo');

    // "Agora não" some com ele
    t = await abrir(1280, { S: comQuemRecebe('tela · depois do agora não') });
    await tocar(botao(t.main, aIdeia));
    await botao(doMotivo(t), 'Agora não').click();
    ok(await avisou(t.page, R['motivo · agora não'].diz), '"Agora não" diz quando ele volta');
    ok(await sumiu(botao(t.main, aIdeia)), 'e o motivo sai do quadro');
    await foi(osEnvios(t.S, DECIDIR), [{ ...corpo, decisao: 'agora_nao' }], 'o envio leva a decisão');
    await fim(t, 'o motivo deixado para depois');

    // outra pessoa decidiu enquanto esta lia
    t = await abrir(1280, { S: comATela('tela · com quem recebe o recado', { proximas: { [DECIDIR]: [R['recusa · o motivo mudou']] } }) });
    await tocar(botao(t.main, aIdeia));
    t.S.telas = { '': R['tela · depois do recado'] };
    await botao(doMotivo(t), 'Agora não').click();
    ok(await avisou(t.page, R['recusa · o motivo mudou'].corpo.message), 'o motivo que outra pessoa já decidiu é dito');
    await mostra(doMotivo(t), ['Paula Presidente mandou o recado a quem cuida da loja em 14/01.'], 'e a gaveta mostra o que foi decidido');
    await fim(t, 'o motivo que mudou no meio');
  });

  // ───────────────────────────────────────────── o Google de cada loja ─────────────
  await parte(async () => {
    const t = await abrir(1280, { S: comATela('google · nenhuma ligada', { proximas: { [LIGAR]: [R['recusa · o Google fora']] } }) });
    const { page, main, S } = t;
    await botao(main, 'Ligar o Google').click();
    const g = painel(page, 'As avaliações do Google');
    await botao(g, `Ligar ao Google: ${CENTRO.nome}`).click();
    await mostra(g, [R['recusa · o Google fora'].corpo.message], 'a ligação que não começou é dita');
    await botao(g, `Ligar ao Google: ${CENTRO.nome}`).click();
    await page.waitForURL(/^https:\/\/accounts\.google\.com\//, { timeout: 10000 });
    ok((await page.title()) === NO_GOOGLE, 'a pessoa vai à página do próprio Google');
    await foi(osEnvios(S, LIGAR), Array(2).fill({ lojaId: CENTRO.id }), 'o pedido leva só a loja');
    await page.goto(base + '/delivery/avaliacoes');
    await page.locator(TITULO).waitFor({ timeout: 20000 });
    await fim(t, 'ligar o Google');
  });
  await parte(async () => {
    // a volta: ligada, falta escolher, sem resposta
    let t = await abrir(1280, { S: comATela('google · as duas ligadas'), caminho: '/integracoes/google/volta?code=abc&state=xyz&iss=https%3A%2F%2Faccounts.google.com&scope=outro' });
    ok(await avisou(t.page, R['google · voltou ligada'].mensagem), 'a volta ligada é dita');
    ok(new URL(t.page.url()).pathname === '/delivery/avaliacoes' && !new URL(t.page.url()).search, 'e a pessoa cai nas avaliações, com o endereço limpo');
    await foi(osEnvios(t.S, CONCLUIR), [{ code: 'abc', state: 'xyz', iss: 'https://accounts.google.com' }], 'a volta leva só o que o Google devolveu, uma vez');
    await fim(t, 'a volta ligada');

    const soltarDepois = comATela('google · as duas ligadas');
    const soltar = segurar(soltarDepois, CONCLUIR);
    t = await abrir(1280, { S: soltarDepois, caminho: '/integracoes/google/volta?code=abc&state=xyz', espera: 'text="Ligando ao Google…"' });
    // "Ligando ao Google…" já vem pronto na página, antes de ela começar a trabalhar: o que se espera é o pedido chegar ao servidor.
    ok((await ate(() => envios(soltarDepois, CONCLUIR).length === 1)) && !new URL(t.page.url()).search, 'o código do Google sai do endereço antes mesmo da resposta');
    soltar();
    await t.page.locator(TITULO).waitFor({ timeout: 20000 });
    await fim(t, 'o código fora do endereço');

    t = await abrir(1280, { S: servidor({ proximas: { [CONCLUIR]: [FALHA] } }), caminho: '/integracoes/google/volta?code=abc&state=xyz', espera: 'text="O Google não foi ligado"' });
    await mostra(t.main, ['Não consegui terminar a ligação com o Google agora.'], 'a volta que falhou é dita');
    await semOTrecho(t.page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await botao(t.main, 'Voltar às avaliações').click();
    await t.page.locator(TITULO).waitFor({ timeout: 20000 });
    await fim(t, 'a volta que falhou');
  });
  await parte(async () => {
    // escolher o perfil, com o Google sem responder e o perfil que é de outra loja
    const S = comATela('google · falta escolher', {
      volta: R['google · voltou para escolher'],
      proximas: { [PERFIS]: [R['recusa · o Google fora']], [ESCOLHER]: [R['recusa · perfil de outra loja']] },
      depois: { [ESCOLHER]: [{ telas: { '': R['google · as duas ligadas'] } }], [DESLIGAR]: [{ telas: { '': R['google · caiu'] } }] },
    });
    const t = await abrir(1280, { S, caminho: '/integracoes/google/volta?code=abc&state=xyz' });
    const { page } = t;
    const g = painel(page, 'As avaliações do Google');
    await mostra(g, [R['recusa · o Google fora'].corpo.message], 'a volta que ainda falta escolher abre a gaveta, e a lista que não veio é dita');
    ok(await avisou(page, R['google · voltou para escolher'].mensagem), 'com o que falta');
    await semAvisos(page);
    ok(((await g.locator('[data-google]').first().getAttribute('data-google')) === 'escolher') && !new URL(page.url()).search, 'a loja que voltou vem primeiro, e o endereço fica limpo');
    await botao(g, 'Tentar de novo').click();
    const perfil = (nome) => g.getByRole('radio', { name: nome });
    await perfil(/^Bar do Teste, Centro/).waitFor({ timeout: 8000 });
    ok((await perfil(/^Bar do Teste, Norte/).isDisabled()) && (await botao(g, 'É este').isDisabled()), 'o perfil de outra loja não se escolhe, e nada vem marcado');
    const lidos = vezes(S, PERFIS);
    await perfil(/^Bar do Teste, Eventos/).check();
    await botao(g, 'É este').click();
    await mostra(g, [R['recusa · perfil de outra loja'].corpo.message], 'o que outra loja pegou no meio é dito');
    ok(await ate(() => vezes(S, PERFIS) > lidos), 'e a lista é lida de novo');
    await perfil(/^Bar do Teste, Centro/).check();
    await botao(g, 'É este').click();
    ok(await avisou(page, `A ${CENTRO.nome} ficou com o perfil "Bar do Teste, Centro".`), 'o perfil escolhido é dito');
    await foi(osEnvios(S, ESCOLHER), [23, 21].map((n) => ({ lojaId: CENTRO.id, perfil: `accounts/11/locations/${n}` })), 'o envio leva a loja e o perfil');
    await semAvisos(page);
    await mostra(g, ['A primeira leitura chega em alguns minutos.'], 'a loja aparece ligada');

    // trocar e desligar
    await botao(g, `Trocar de perfil: ${CENTRO.nome}`).click();
    await perfil(/^Bar do Teste, Eventos/).waitFor({ timeout: 8000 });
    await botao(g, `Deixar como está: ${CENTRO.nome}`).click();
    ok((await sumiu(g.getByRole('radio'))) && envios(S, ESCOLHER).length === 2, 'desistir da troca não grava nada');
    await botao(g, `Desligar: ${NORTE.nome}`).click();
    const d = painel(page, `Desligar o Google da ${NORTE.nome}?`);
    await botao(d, 'Voltar').click();
    ok((await sumiu(d)) && !envios(S, DESLIGAR).length, 'desistir de desligar não desliga');
    await botao(g, `Desligar: ${NORTE.nome}`).click();
    await botao(d, 'Desligar').click();
    ok(await avisou(page, `O Google da ${NORTE.nome} foi desligado.`), 'desligado');
    await foi(osEnvios(S, DESLIGAR), [{ lojaId: NORTE.id }], 'o envio leva só a loja');
    await fim(t, 'o perfil de cada loja');
  });
  await parte(async () => {
    // pedir a leitura de novo
    let t = await abrir(1280, { S: comATela('google · não respondeu') });
    await botao(t.main, 'Resolver').click();
    await botao(painel(t.page, 'As avaliações do Google'), `Tentar de novo: ${NORTE.nome}`).click();
    ok(await avisou(t.page, 'Vou ler o Google de novo. Leva alguns minutos.'), 'a leitura do Google é pedida de novo');
    await foi(osEnvios(t.S, LER), [{ lugar: 'google' }], 'dizendo o lugar');
    await fim(t, 'ler o Google de novo');

    t = await abrir(1280, { S: comATela('ifood · fora', { proximas: { [LER]: [FALHA, { status: 200, corpo: R['ler · o iFood'] }, { status: 200, corpo: R['ler · já voltou'] }] } }) });
    const tentar = botao(t.main, 'Tentar de novo');
    for (const aviso of ['Não consegui pedir a leitura agora. Tente de novo.', 'Vou ler o iFood de novo. Leva alguns minutos.', 'O iFood já voltou a responder.']) {
      await ate(() => tentar.isEnabled());
      await tentar.click();
      ok(await avisou(t.page, aviso), `a leitura do iFood: "${aviso}"`);
      await semAvisos(t.page);
    }
    await semOTrecho(t.page.locator('body'), DE_DENTRO, 'sem a frase da falha de dentro');
    await foi(osEnvios(t.S, LER), Array(3).fill({ lugar: 'ifood' }), 'cada toque pede uma vez');
    await fim(t, 'ler o iFood de novo');

    t = await abrir(1280, { S: comATela('ifood · acesso') });
    await mostra(t.main, ['O iFood ainda não deixa o Regem ler as avaliações', 'A permissão de avaliações desta loja não está liberada no iFood.'], 'a loja sem a permissão do iFood é avisada');
    await fim(t, 'sem a permissão do iFood');
    t = await abrir(1280, { S: comATela('ifood · esperando') });
    await mostra(t.main, ['1 avaliação em 90 dias', '2,0'], 'antes da primeira leitura, a nota que já chegou pela Central conta');
    await fim(t, 'a primeira leitura');
  });

  // ───────────────────────────────────────────── a gerente e quem só lê ─────────────
  await parte(async () => {
    let t = await abrir(1280, { S: comATela('tela · gerente', { quem: 'gerente', gavetas: { [i1.id]: R['gaveta · gerente'] } }) });
    await mostra(t.main, ['Loja Centro · li o iFood às 09:45', '7 avaliações'], 'a gerente vê a loja dela');
    await semOTrecho(t.main, NORTE.nome, 'e nada da outra');
    await botao(t.main, 'Ver o Google').click();
    let g = painel(t.page, 'As avaliações do Google');
    await mostra(g, ['Quem liga, troca e desliga é o presidente.', 'Bar do Teste, Centro'], 'o Google da loja, só para ver');
    ok(!(await g.getByRole('button', { name: /^(Ligar|Trocar|Desligar|Entrar|Tentar)/ }).count()), 'sem nenhum botão de mexer');
    await esc(t.page, g, null, 'o Google da gerente');
    g = await abrirAvaliacao(t, i1);
    const d = await atePublicar(t, g);
    await botao(d, 'Publicar').click();
    ok(await avisou(t.page, 'Publicada no iFood.'), 'a gerente publica a resposta da loja dela');
    await fim(t, 'a gerente');

    t = await abrir(1280, { S: comATela('tela · supervisão', { quem: 'supervisao', gavetas: { [i1.id]: R['gaveta · supervisão'] } }) });
    g = await abrirAvaliacao(t, i1);
    await dormir(900);
    ok(!(await botao(g, 'Publicar').count()) && !(await botao(g, 'Não responder').count()) && !(await g.locator('textarea').count()), 'quem só lê não publica nem deixa de responder');
    ok(!t.S.envios.length, 'e nada é mandado');
    await fim(t, 'quem só lê');
  });
}
