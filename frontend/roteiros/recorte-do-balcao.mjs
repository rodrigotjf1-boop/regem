// Roteiro de tela — O RECORTE DO BALCÃO E AS CÂMERAS (fase OL3, mig 667 — `mockups/regem-camera-e-foto.html`, OL-1, OL-5, OL-7 e OL-8): no caso do
// caixa, a imagem do balcão naquela hora, com os rostos apagados; e, em Configurações › Dados e câmeras › Câmeras, como cada uma está. As respostas
// são as do servidor (`camera-e-foto-simulada.mjs`), gravadas em 12/07/2027. O resto da parte do caixa é do `caixa-conferido.mjs`, e o que a loja
// contou das câmeras, do `cameras-e-vazamento.mjs`.
//
//  • Em cada largura, com CADA peça ABERTA: o caso com o recorte e sem ele, o quadro da imagem nas quatro situações, o que falta para ter imagem, os
//    ajustes, as câmeras com o que pedem, a lista, a gaveta de cada uma, a manutenção, como acertar o relógio e os nomes compridos.
//  • Numa largura: um pedido por abertura, e a pergunta repetida até chegar (V102); a resposta que se perdeu, pedida de novo na mesma linha (V149);
//    a imagem que morre com o quadro; o que mudou no meio (V141); a falha de dentro sem a frase dela (V37); sem o recurso, a tela de sempre; o
//    gerente sem nenhuma palavra do caixa (OL-1); e o corpo de cada envio, campo a campo (V100, V158).
import {
  ABA_DO_CAIXA, AJUSTES_DO_CAIXA, AS_CAMERAS, BAIXAR_A_PLACA, C, CASO, DE_DENTRO, deu, doGerente, envios, FALHA, IMAGEM_DO_RECORTE, palco, PEDIR_A_MANUTENCAO, PEDIR_O_RECORTE, RECORTE, SALVAR_O_CAIXA,
  servidor, tocar, vezes,
} from './camera-e-foto-simulada.mjs';
import { comOFoco } from './cozinha.mjs';
import { ate, avisou, botao, dormir, focoEm, painel, semAvisos, sumiu } from './medidas.mjs';
import { aViradaDaTabela } from './pecas-da-tela.mjs';

const ABA = C['recorte · aba'];
const [O_CASO] = ABA.casos;
const [PRIMEIRA, SEGUNDA] = C['recorte · caso'].faltam;
const AS_SEIS = C['cameras · o que pede você'];
const [ESTOQUE] = AS_SEIS.cameras;
const [COMPRIDA, OUTRA_COMPRIDA] = C['cameras · nomes compridos'].cameras;

const NO_CASO = { caminho: '/vendas/remocoes?parte=caixa', espera: '#caixa-alto' };
const NAS_CAMERAS = { caminho: '/dados-da-loja?parte=cameras', espera: '#cameras-agora' };
const SEM_O_BLOCO = { ...NAS_CAMERAS, espera: '[aria-label="Partes de Dados e câmeras"]' };
const ABRIR_O_CASO = 'Abrir: 6 cancelamentos, Loja Centro, caixa 2, Sábado, 10/07';
const VER = (l) => `Ver o recorte: às ${l.hora}`;
const ESPERANDO = 'Pedi o recorte à loja. Pode levar alguns minutos. Se fechar, ele continua vindo.';
const NO_GRAVADOR = 'O trecho inteiro está no gravador: câmera 2 (Balcão), sábado, 10/07, das 23:52 às 23:54.';
const O_ROSTO = 'O rosto de todos é apagado dentro da loja. O vídeo não sai de lá.';
const ATE_LA = 'Até lá, o caso continua só com a hora.';
const NAO_VI = 'Não consegui ver como as câmeras estão agora.';
const SEM_RESPOSTA = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';

const O_TETO = 'Até 3 por turno, os de maior valor, e 10 por dia em cada loja. Os outros, você pede.';
const SO_PEDIR = 'A equipe sabe que a imagem pode ser pedida, mas não que ela pode ser guardada sozinha.';
const PARA_NASCER = 'Para pedir o recorte quando o caso nasce, publique o aviso novo. Todos leem de novo e, até lá, o recorte não sai.';

/** A equipe já leu o aviso que diz que a imagem pode ser guardada sozinha: não falta nada para o recorte. */
const COM_O_AVISO_NOVO = { ...ABA, ligar: { ...ABA.ligar, recorte: { ...ABA.ligar.recorte, avisoDizSozinha: true } } };
/** Os ajustes e a parte na mesma hora. */
const nosAjustes = (nome) => servidor({ caixa: C[`aba · ${nome}`], ajustesDoCaixa: C[`ajustes · ${nome}`] });
/** O caso aberto com o recorte nesta situação. */
const comORecorte = (caso, recorte = 'pronto', mudou = {}) => servidor({ caixa: ABA, casos: { [O_CASO.id]: C[`recorte · ${caso}`] }, recorte: C[`recorte · ${recorte}`], ...mudou });
/** A pessoa foi a outra aba e voltou: a tela lê de novo na hora. */
const sairEVoltar = (page) =>
  page.evaluate(() => {
    for (const como of ['hidden', 'visible']) {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => como });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  });
const comAsCameras = (nome, mudou = {}) => servidor({ cameras: C[`cameras · ${nome}`], ...mudou });

export default async function roteiroDoRecorte({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, fechar, tirar, conferir, esc, mostra, semOTrecho, foi, mandou } = palco({ nav, base, ok, foto, arquivo: 'recorte-do-balcao', ...NO_CASO });
  const imagem = (d) => d.getByRole('img', { name: 'O balcão às 23:46, com os rostos apagados', exact: true });
  /** A imagem na tela, lida de verdade: um endereço só deste aparelho. */
  const veioAImagem = (d) => ate(() => imagem(d).evaluate((el) => el.src.startsWith('blob:') && el.complete && el.naturalWidth === 640).catch(() => false), 8000);
  const asCameras = (main) => main.locator('[data-cameras-agora]');
  const situacao = (main, nome) => asCameras(main).getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: nome });
  const naLista = (main) => asCameras(main).getByRole('button', { name: /^Ver: / });
  const abrirOCaso = async ({ page, main }) => {
    await tocar(botao(main, ABRIR_O_CASO));
    const g = painel(page, '6 cancelamentos');
    await g.locator('#caixa-um').waitFor({ timeout: 8000 });
    return g;
  };

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    let t, page, main, g, d;
    const abrirEm = async (S, opcoes) => {
      t = await abrir(w, { S, ...opcoes });
      ({ page, main } = t);
    };
    /** O quadro de um recorte, aberto pela linha das 23:46. */
    const quadro = (rotulo, trechos) => abrirPainel(page, botao(g, VER(SEGUNDA)), 'Às 23:46', `${w}: ${rotulo}`, ['Pedido 231, R$ 83,40', ...trechos]);

    await parte(async () => {
      await abrirEm(comORecorte('caso com ele'));
      g = await abrirPainel(page, botao(main, ABRIR_O_CASO), '6 cancelamentos', `${w}: o caso com um recorte`, [
        '2 para olhar', 'Às 23:27', 'Às 23:46', 'As imagens', 'Fica até o caso fechar, no máximo até 08/10', 'No gravador da loja', 'Até 09/08', 'Quem abriu', 'Você, em 12/07, às 10:00', 'O caixa explica',
      ]);
      ok((await g.getByRole('button', { name: /^Ver o recorte: / }).count()) === 2, `${w}: o recorte é das duas linhas que o caixa não explica, e só delas`);
      await tirar(page, w, 'caso', w < 700 ? 1900 : 1500);
      d = await quadro('o recorte', [
        'O trecho inteiro está no gravador: câmera 2 (Balcão), sábado, 10/07, das 23:52 às 23:54. Fica lá até 09/08.', 'O relógio do gravador está 7 minutos adiantado. Já descontei.', O_ROSTO,
        'Aqui, o recorte fica no máximo até 08/10.',
      ]);
      ok(await veioAImagem(d), `${w}: a imagem do balcão abre`);
      await conferir(page, `${w}: o recorte com a imagem`, imagem(d));
      await tirar(page, w, 'recorte');
      await esc(page, d, g, `${w}: o recorte`);

      t.S.recorte = C['recorte · nome comprido'];
      d = await quadro('o recorte de nome comprido', ['câmera 104 (Balcão da entrada principal, do lado da vitrine de doces e da estufa), sábado, 10/07, das 11:11 às 11:13.', 'está 12 horas e 34 minutos atrasado. Já descontei.']);
      ok(await veioAImagem(d), `${w}: a imagem abre também com o nome comprido`);
      await esc(page, d, g, `${w}: o recorte de nome comprido`);
      t.S.recorte = C['recorte · esperando'];
      d = await quadro('esperando o recorte', [ESPERANDO, 'Não sei se o relógio do gravador está certo: ninguém mediu ainda. Procure também um pouco antes e um pouco depois.']);
      ok(!(await imagem(d).count()), `${w}: enquanto espera, sem imagem`);
      await tirar(page, w, 'esperando');
      await esc(page, d, g, `${w}: esperando o recorte`);
      t.S.recorte = C['recorte · programa desligado'];
      d = await quadro('o programa desligado', ['Não veio o recorte', 'O programa do Farol na loja está desligado.', 'O trecho inteiro pode estar no gravador da loja: sábado, 10/07, das 23:45 às 23:47. Fica lá até 09/08.']);
      ok((await botao(d, 'Pedir de novo').count()) === 1, `${w}: e dá para pedir de novo`);
      await tirar(page, w, 'nao-veio');
      await esc(page, d, g, `${w}: o programa desligado`);
      t.S.recorte = C['recorte · poucas horas no gravador'];
      d = await quadro('o gravador que guarda poucas horas', [`${NO_GRAVADOR} Fica lá até 12/07, às 15:46: o gravador guarda perto de 40 horas.`]);
      await esc(page, d, g, `${w}: o gravador que guarda poucas horas`);
      await fim(t, `${w}: o recorte`);

      // o que falta para ter imagem, com a conferência ligada
      await abrirEm(comORecorte('caso sem a placa', 'pronto', { caixa: C['recorte · aba sem a placa'] }));
      const falta = main.locator('section, div').filter({ has: page.getByRole('heading', { name: 'Para ver o recorte do balcão', exact: true }) }).last();
      await mostra(main, [
        'Para ver o recorte do balcão', 'O aviso à equipe fala da câmera', 'O aviso de agora não fala da câmera. Publique o texto novo, que fala.', 'A placa na área do caixa', 'Falta em Loja Centro e Loja Norte.',
        'Marque em Configurações › Dados e câmeras, na parte Câmeras.', 'O Farol na loja', 'No console do Farol, abra Conexões e toque em "Conectar ao Regem". Depois, marque lá a área de cada caixa, com o nome que ele tem aqui.',
        'Sem isso, a conferência funciona igual e mostra só a hora.',
      ], `${w}: o que falta para ter imagem`);
      ok((await main.getByRole('link', { name: 'Abrir as câmeras', exact: true }).getAttribute('href')) === '/dados-da-loja?parte=cameras', `${w}: a placa se marca em Dados e câmeras`);
      await conferir(page, `${w}: o que falta para ter imagem`, falta, 'main');
      await tirar(page, w, 'o-que-falta', w < 700 ? 2400 : 1300);
      g = await abrirPainel(page, botao(main, ABRIR_O_CASO), '6 cancelamentos', `${w}: o caso sem imagem`, [
        'As imagens', 'O aviso que a equipe confirmou não fala da câmera. Publique o aviso novo.', 'Falta a placa de aviso na área do caixa.', ATE_LA,
      ]);
      ok(!(await g.getByRole('button', { name: /^Ver o recorte/ }).count()), `${w}: sem tudo pronto, ninguém pede`);
      await tirar(page, w, 'caso-sem-imagem', w < 700 ? 1900 : 1500);
      await esc(page, g, null, `${w}: o caso sem imagem`);
      await fim(t, `${w}: o que falta`);

      // o caso que já nasceu com o recorte pedido, e o aviso que ainda não conta disso
      await abrirEm(comORecorte('caso que nasceu com ele'));
      g = await abrirPainel(page, botao(main, ABRIR_O_CASO), '6 cancelamentos', `${w}: o caso que nasceu com o recorte`, ['Pedido sozinho', '2 recortes, quando o caso nasceu', 'Ninguém ainda']);
      await tirar(page, w, 'caso-que-nasceu-com-ele', w < 700 ? 1900 : 1500);
      await esc(page, g, null, `${w}: o caso que nasceu com o recorte`);
      const doAviso = main.locator('section, div').filter({ has: page.getByRole('heading', { name: 'Para ver o recorte do balcão', exact: true }) }).last();
      await mostra(main, [SO_PEDIR, PARA_NASCER], `${w}: o aviso que só fala em pedir`);
      await conferir(page, `${w}: o aviso que só fala em pedir`, doAviso, 'main');
      await fim(t, `${w}: o caso que nasceu com o recorte`);

      // os ajustes, com o prazo do recorte
      await abrirEm(nosAjustes('pronto para nascer'));
      g = await abrirPainel(page, botao(main, 'Ajustes'), 'Ajustes', `${w}: os ajustes`, [
        'Pedir o recorte quando o caso nasce', O_TETO, 'O relatório de impacto da empresa precisa contar disto.', 'Ainda não vale em Loja Norte.', 'Guardar o recorte por', 'O caso aberto fica até fechar, no máximo 90 dias.', 'A IA olha o recorte', 'Ainda não', 'Mil recortes custam perto de R$ 2,58.', 'Nunca reconhece', 'Não saem da loja',
      ]);
      await tirar(page, w, 'ajustes', w < 700 ? 1500 : 1100);
      await esc(page, g, null, `${w}: os ajustes`);
      await fim(t, `${w}: os ajustes`);
    });

    await parte(async () => {
      await abrirEm(comAsCameras('o que pede você'), NAS_CAMERAS);
      await mostra(
        main,
        [
          'O vídeo fica na loja.', 'Como elas estão agora', 'pelo Farol, hoje, às 10:02', 'O que as câmeras pedem', 'Sem imagem desde segunda, 12/07, por volta das 01:00. É a 3ª vez em 7 dias.',
          'O relógio está 4 minutos adiantado. Desconto na conta até alguém acertar.', 'Balcão e Caixa do delivery', 'Falta a placa de aviso nestas áreas.', 'Depois de pôr a placa, toque em "Já pus", em "Para acertar".',
          'Nada. Só grava', 'Caixa sem ninguém, Caixa 2', 'Touca e avental, Chão molhado', 'Ninguém mediu ainda', 'Sem informação', 'Funcionando',
        ],
        `${w}: as câmeras`,
      );
      ok((await naLista(main).count()) === 6, `${w}: as seis câmeras, cada uma com o seu "Ver"`);
      await conferir(page, `${w}: as câmeras`, asCameras(main), 'main');
      await asCameras(main).evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await tirar(page, w, 'cameras', w < 700 ? 2600 : 1500);

      g = await abrirPainel(page, botao(main, 'Ver: Estoque, Câmera 6'), 'Estoque', `${w}: a câmera parada`, [
        'Câmera 6', 'Sem imagem', 'Desde segunda, 12/07, por volta das 01:00.', 'O que ela confere', 'Nada. Só grava.', 'As vezes em que parou', 'Sábado, 10/07, por volta das 01:00',
        'Sempre perto da mesma hora. Vale ver o que liga nessa hora na mesma tomada.', 'Ninguém mediu ainda.', '30 dias, na loja', 'Para o Regem',
      ]);
      await tirar(page, w, 'camera-parada', w < 700 ? 1100 : undefined);
      await tocar(botao(g, 'Pedir a manutenção'));
      d = painel(page, 'Pedir a manutenção');
      await mostra(d, ['Estoque, Loja Centro', 'Câmera sem imagem: Estoque', 'Parou 3 vezes em 7 dias.', 'Alta', 'Peça para conferir primeiro a tomada, a fonte e o cabo dela.'], `${w}: pedir a manutenção`);
      await conferir(page, `${w}: pedir a manutenção`, d);
      await tirar(page, w, 'manutencao');
      await esc(page, d, null, `${w}: pedir a manutenção`);

      g = await abrirPainel(page, botao(main, 'Ver: Balcão, Câmera 2'), 'Balcão', `${w}: a câmera de relógio errado`, [
        'Relógio errado', 'Está 4 minutos adiantado, pela hora do computador da loja.', 'Caixa sem ninguém, Caixa 2.', '4 minutos adiantado. Medido hoje, às 09:40.', 'Só o recorte da área do caixa, quando você pede', 'A placa', 'Falta pôr',
      ]);
      await esc(page, g, null, `${w}: a câmera de relógio errado`);
      d = await abrirPainel(page, botao(main, 'Como acertar: Balcão'), 'Como acertar o relógio', `${w}: como acertar o relógio`, [
        'O relógio do gravador está 4 minutos adiantado.', 'No menu do gravador, procure "Data e hora".', 'Ligue o acerto pela internet.', 'Se não tiver, tire 4 minutos à mão.', 'O Farol mede o relógio de novo a cada 6 horas.',
      ]);
      await tirar(page, w, 'como-acertar');
      await esc(page, d, null, `${w}: como acertar o relógio`);
      await fim(t, `${w}: as câmeras`);

      await abrirEm(comAsCameras('nomes compridos'), NAS_CAMERAS);
      await mostra(main, [COMPRIDA.nome, 'A manutenção já foi pedida.', 'O relógio está 12 horas e 34 minutos atrasado.', 'O programa do Farol está desligado na loja', 'O último sinal foi hoje, às 08:10.'], `${w}: as câmeras de nome comprido`);
      await conferir(page, `${w}: as câmeras de nome comprido`, asCameras(main), 'main');
      await asCameras(main).evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await tirar(page, w, 'nomes-compridos', w < 700 ? 2200 : 1300);
      g = await abrirPainel(page, botao(main, `Ver: ${COMPRIDA.nome}, Câmera 104`), COMPRIDA.nome, `${w}: a câmera de nome comprido`, ['Uma regra de nome bem comprido', 'A manutenção já foi pedida. Acompanhe em Tarefas › Manutenção, em Pedidos.']);
      await esc(page, g, null, `${w}: a câmera de nome comprido`);
      g = await abrirPainel(page, botao(main, `Ver: ${OUTRA_COMPRIDA.nome}, Câmera 105`), OUTRA_COMPRIDA.nome, `${w}: a outra câmera de nome comprido`, ['Está 12 horas e 34 minutos atrasado']);
      await tocar(botao(g, 'Como acertar o relógio'));
      d = painel(page, 'Como acertar o relógio');
      await mostra(d, ['ponha 12 horas e 34 minutos à mão.'], `${w}: o relógio atrasado se adianta`);
      await conferir(page, `${w}: como acertar, de nome comprido`, d);
      await esc(page, d, null, `${w}: como acertar, de nome comprido`);
      await fim(t, `${w}: os nomes compridos`);

      // sem o Farol na loja: o recado, e o resto da tela igual
      await abrirEm(comAsCameras('sem ligação'), NAS_CAMERAS);
      await mostra(main, ['O Farol não está ligado nesta loja', 'Com ele, cada câmera diz aqui se está com imagem. No console do Farol, abra Conexões e toque em "Conectar ao Regem".', 'O combinado'], `${w}: sem o Farol`);
      await conferir(page, `${w}: sem o Farol`, asCameras(main), 'main');
      await asCameras(main).evaluate((el) => el.scrollIntoView({ block: 'end' }));
      await tirar(page, w, 'sem-o-farol');
      await fim(t, `${w}: sem o Farol`);
    });
  }

  // ───────────────────────────────────────────── numa largura, o que cada peça faz ─────────────
  const W = 1280;
  let t, page, main, S, g, d;
  const abrirEm = async (servico, opcoes) => {
    t = await abrir(W, { S: servico, ...opcoes });
    ({ page, main, S } = t);
  };
  const abrirOQuadro = async (l = SEGUNDA) => {
    await tocar(botao(g, VER(l)));
    d = painel(page, `Às ${l.hora}`);
    await d.locator('[data-recorte]').waitFor({ timeout: 8000 });
  };
  /** Os pedidos que saíram, cada um com o caso e a linha do endereço. */
  const pedidos = () => S.envios.filter((e) => e.rota === PEDIR_O_RECORTE).map(({ alvo, linha, corpo }) => ({ alvo, linha, corpo }));

  await parte(async () => {
    // abrir é pedir: um pedido, a pergunta repetida, a falha de passagem no meio, e a imagem quando ela chega
    await abrirEm(comORecorte('caso', 'esperando'));
    g = await abrirOCaso(t);
    await mostra(g, ['As imagens', 'Nenhum guardado', 'Até 09/08'], 'antes de pedir, nenhum recorte guardado');
    ok(!(await g.getByText('Quem abriu', { exact: true }).count()), 'e ninguém abriu');
    ok(vezes(S, PEDIR_O_RECORTE) + vezes(S, RECORTE) === 0, 'abrir o caso não pede nada à loja');
    S.proximas[PEDIR_O_RECORTE] = [deu(C['recorte · esperando'])];
    S.proximas[RECORTE] = [FALHA];
    await abrirOQuadro();
    await mostra(d, [ESPERANDO], 'o pedido saiu, e a tela diz que espera');
    ok(await comOFoco(botao(d, 'Fechar').last()), 'o foco começa em "Fechar"');
    await foi(pedidos, [{ alvo: O_CASO.id, linha: SEGUNDA.id, corpo: {} }], 'um pedido só, do caso e da linha certos, sem nada no corpo');
    ok(await ate(() => vezes(S, RECORTE) >= 2, 12000), 'e pergunta de novo sozinha');
    await mostra(d, [ESPERANDO], 'a pergunta que falhou de passagem não apaga a espera');
    await semOTrecho(d, DE_DENTRO, 'nem mostra a frase de dentro do servidor');
    S.recorte = C['recorte · pronto'];
    ok((await veioAImagem(d)) && vezes(S, IMAGEM_DO_RECORTE) === 1, 'quando chega, a imagem abre sem tocar em nada');
    const perguntas = vezes(S, RECORTE);
    await dormir(3600);
    ok(vezes(S, RECORTE) === perguntas && pedidos().length === 1, 'pronto, a tela para de perguntar, e nada foi pedido de novo');
    const endereco = await imagem(d).getAttribute('src');
    const aindaAbre = () => page.evaluate((u) => new Promise((r) => Object.assign(new Image(), { onload: () => r(true), onerror: () => r(false), src: u })), endereco);
    ok(await aindaAbre(), 'com o quadro aberto, o endereço da imagem vale');
    S.casos = { [O_CASO.id]: C['recorte · caso com ele'] };
    const [lidos, listas] = [vezes(S, CASO), vezes(S, ABA_DO_CAIXA)];
    await fechar(d, 'o recorte');
    ok(!(await aindaAbre()), 'fechado, a imagem não fica no aparelho');
    await mostra(g, ['Fica até o caso fechar, no máximo até 08/10', 'Você, em 12/07, às 10:00'], 'o caso lido de novo diz até quando fica e quem abriu');
    ok(vezes(S, CASO) === lidos + 1 && vezes(S, ABA_DO_CAIXA) === listas, 'relê o caso, e a lista de trás não muda');
    ok(await comOFoco(botao(g, VER(SEGUNDA))), 'o foco volta ao botão da linha');
    await abrirOQuadro();
    ok((await veioAImagem(d)) && pedidos().length === 1, 'abrir de novo mostra o que já está guardado, sem pedir outra vez à loja');
    await fim(t, 'pedir o recorte');

    // fechar enquanto espera: a tela para de perguntar
    await abrirEm(comORecorte('caso', 'esperando', { proximas: { [PEDIR_O_RECORTE]: [deu(C['recorte · esperando'])] } }));
    g = await abrirOCaso(t);
    await abrirOQuadro(PRIMEIRA);
    await mostra(d, [ESPERANDO], 'a outra linha também espera');
    await foi(pedidos, [{ alvo: O_CASO.id, linha: PRIMEIRA.id, corpo: {} }], 'com o endereço dela');
    await fechar(d, 'a espera');
    const depois = vezes(S, RECORTE);
    await dormir(3600);
    ok(vezes(S, RECORTE) === depois, 'com o quadro fechado, ninguém pergunta');
    await fim(t, 'fechar enquanto espera');
  });

  await parte(async () => {
    // o que não deu: a resposta que se perdeu, a que não veio da loja, e a hora sem gravação
    await abrirEm(comORecorte('caso', 'programa desligado', { proximas: { [PEDIR_O_RECORTE]: ['queda', FALHA, deu(C['recorte · programa desligado']), deu(C['recorte · farol de antes'])] } }));
    g = await abrirOCaso(t);
    await abrirOQuadro();
    await mostra(d, ['Não deu para confirmar: tente de novo'], 'a resposta que se perdeu é dita');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['Não consegui abrir o recorte agora.'], 'a falha de dentro também');
    await semOTrecho(d, DE_DENTRO, 'sem a frase de dentro do servidor');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['Não veio o recorte', 'O programa do Farol na loja está desligado.'], 'e a loja que não respondeu é dita com o motivo');
    await botao(d, 'Pedir de novo').click();
    await mostra(d, ['O Farol desta loja ainda não manda o recorte.'], '"Pedir de novo" pede outra vez');
    const umPedido = { alvo: O_CASO.id, linha: SEGUNDA.id, corpo: {} };
    await foi(pedidos, [umPedido, umPedido, umPedido, umPedido], 'os quatro pedidos são da mesma linha');
    S.casos = { [O_CASO.id]: C['recorte · caso que não gravou'] };
    await fechar(d, 'o que não veio');
    await mostra(g, ['Nenhum guardado'], 'o caso lido de novo não diz que há imagem');
    S.recorte = C['recorte · não gravou nessa hora'];
    await abrirOQuadro();
    await mostra(d, ['A câmera não gravou nessa hora.', O_ROSTO], 'a hora sem gravação é dita');
    await semOTrecho(d, 'O trecho inteiro', 'e ninguém é mandado procurar no gravador o que não existe');
    ok(!(await botao(d, 'Pedir de novo').count()), 'nem pedir de novo o que não há');
    await fim(t, 'o que não veio');

    // a imagem que não abriu
    await abrirEm(comORecorte('caso com ele', 'relógio certo', { proximas: { [IMAGEM_DO_RECORTE]: [FALHA] } }));
    g = await abrirOCaso(t);
    await abrirOQuadro();
    await mostra(d, ['Não consegui abrir a imagem agora.', 'O relógio do gravador está certo.'], 'a imagem que não abriu é dita, e o resto continua');
    await botao(d, 'Tentar de novo').click();
    ok((await veioAImagem(d)) && !pedidos().length, '"Tentar de novo" traz a imagem, sem pedir à loja');
    await fechar(d, 'a imagem que não abriu');
    S.recorte = C['recorte · relógio que ninguém mediu'];
    await abrirOQuadro();
    await mostra(d, ['das 23:45 às 23:47', 'ninguém mediu ainda'], 'sem medida do relógio, a tela diz que não sabe, e não inventa um desconto');
    await semOTrecho(d, 'Já descontei', 'nem diz que descontou');
    await fim(t, 'a imagem que não abriu');

    // o que o gravador ainda guarda, medido nele: a hora em que some, o que já saiu e a câmera que não grava
    for (const [caso, recorte, noCaso, noQuadro] of [
      ['caso com poucas horas no gravador', 'poucas horas no gravador', 'Até 12/07, às 15:27', `${NO_GRAVADOR} Fica lá até 12/07, às 15:46: o gravador guarda perto de 40 horas.`],
      ['caso com poucas horas no gravador', 'já saiu do gravador', 'Até 12/07, às 15:27', 'O gravador da loja guarda perto de 15 horas. O trecho inteiro não deve estar mais lá.'],
      ['caso sem gravação nenhuma', 'nenhuma gravação', 'Nenhuma gravação desta câmera', 'O gravador da loja respondeu que não tem gravação nenhuma desta câmera. Confira nele se ela está gravando.'],
    ]) {
      const comEle = C['recorte · caso com ele'];
      const { noGravador } = C[`recorte · ${caso}`].imagens;
      await abrirEm(comORecorte('caso com ele', recorte, { casos: { [O_CASO.id]: { ...comEle, imagens: { ...comEle.imagens, noGravador } } } }));
      g = await abrirOCaso(t);
      await mostra(g, ['No gravador da loja', noCaso], `${recorte}: o caso diz o que o gravador ainda tem`);
      await abrirOQuadro();
      await mostra(d, [noQuadro], `${recorte}: e o recorte também`);
      if (recorte === 'nenhuma gravação') await semOTrecho(d, 'Fica lá até', 'sem gravação, nenhuma data');
      await fim(t, `o gravador: ${recorte}`);
    }
  });

  await parte(async () => {
    // o recorte que nasce com o caso: o aviso de antes não serve, e a tela leva ao aviso novo
    const aChave = () => g.locator('#caixa-ajustes-pedeSozinho');
    const salvos = () => envios(S, SALVAR_O_CAIXA);
    const abrirOsAjustes = async () => {
      await botao(main, 'Ajustes').click();
      g = painel(page, 'Ajustes');
      await aChave().waitFor({ timeout: 8000 });
    };
    await abrirEm(servidor({ caixa: ABA, ajustesDoCaixa: C['ajustes · o aviso de antes'] }));
    await abrirOsAjustes();
    await mostra(g, [`Ainda não dá para ligar. ${C['ajustes · o aviso de antes'].sozinho.falta[0].diz}`], 'com o aviso de antes, o ajuste diz por que não liga');
    ok((await aChave().isDisabled()) && (await aChave().getAttribute('aria-checked')) === 'false', 'vem desligado, e não liga');
    await fechar(g, 'os ajustes');
    await tocar(botao(main, 'Trocar o aviso: O aviso à equipe fala da câmera'));
    d = painel(page, 'O aviso à equipe');
    await mostra(d, ['Vale para todas as lojas. Todos leem de novo e, até lá, o recorte do balcão não sai.'], 'antes de publicar, a tela diz o que para');
    ok(/guardada sozinha quando o caso aparece/.test(await d.locator('#caixa-aviso').inputValue()), 'e o texto novo conta que a imagem pode ser guardada sozinha');
    ok(!salvos().length, 'nada saiu da tela');
    await fim(t, 'o aviso de antes');

    // pronto: o servidor confere de novo, liga, e desliga sem pedir nada
    await abrirEm(nosAjustes('pronto para nascer'));
    ok(!(await main.getByText(SO_PEDIR, { exact: false }).count()), 'com o aviso novo, a parte não pede outro');
    await abrirOsAjustes();
    S.proximas[SALVAR_O_CAIXA] = [C['recusa · falta para o que nasce sozinho'], FALHA, deu(C['ajustes · nasce com o caso']), deu(C['ajustes · pronto para nascer'])];
    await aChave().click();
    await botao(g, 'Salvar alterações').click();
    await mostra(g, [C['recusa · falta para o que nasce sozinho'].corpo.message, '1 alteração ainda não salva'], 'o que deixou de estar pronto é dito');
    await botao(g, 'Salvar alterações').click();
    await mostra(g, ['Não consegui salvar agora. Tente de novo.'], 'a falha de dentro também');
    await semOTrecho(g, DE_DENTRO, 'sem a frase de dentro do servidor');
    await botao(g, 'Salvar alterações').click();
    ok((await avisou(page, 'Ajustes salvos.')) && (await aChave().getAttribute('aria-checked')) === 'true', 'e ele liga');
    await semAvisos(page);
    const vista = C['ajustes · pronto para nascer'].versao;
    await foi(salvos, Array(3).fill({ versao: vista, pedeSozinho: true }), 'só este ajuste vai, com a versão vista');
    await aChave().click();
    await botao(g, 'Salvar alterações').click();
    await foi(() => salvos().at(-1), { versao: C['ajustes · nasce com o caso'].versao, pedeSozinho: false }, 'e desliga, com a versão nova');
    await fim(t, 'ligar e desligar o que nasce com o caso');

    // ligado e parado: a tela diz o motivo, e ele ainda desliga
    await abrirEm(nosAjustes('nasce com o caso, parado'));
    await abrirOsAjustes();
    await mostra(g, ['Parado agora. Falta a placa de aviso na área do caixa.'], 'ligado, e sem a placa: está parado, com o motivo');
    ok(!(await aChave().isDisabled()) && (await aChave().getAttribute('aria-checked')) === 'true', 'e dá para desligar');
    await fim(t, 'o que nasce com o caso, parado');
  });

  await parte(async () => {
    // o que mudou no meio: a placa que a loja tirou, e o recorte que passou do prazo
    await abrirEm(comORecorte('caso', 'pronto', { proximas: { [PEDIR_O_RECORTE]: [C['recusa · falta para o recorte']] } }));
    g = await abrirOCaso(t);
    S.depois[CASO] = [{ casos: { [O_CASO.id]: C['recorte · caso sem a placa'] }, caixa: C['recorte · aba sem a placa'] }];
    await tocar(botao(g, VER(SEGUNDA)));
    ok(await avisou(page, C['recusa · falta para o recorte'].corpo.message), 'o que deixou de estar pronto é dito');
    ok(await sumiu(painel(page, 'Às 23:46')), 'o quadro fecha');
    await mostra(g, ['Falta a placa de aviso na área do caixa.', ATE_LA], 'o caso lido de novo mostra o que falta');
    ok(!(await g.getByRole('button', { name: /^Ver o recorte/ }).count()), 'e não oferece mais o recorte');
    await semAvisos(page);
    await fim(t, 'o que deixou de estar pronto');

    const SAIU = 'Este recorte não está mais aqui.';
    await abrirEm(comORecorte('caso com ele', 'pronto', { proximas: { [RECORTE]: [{ status: 404, corpo: { statusCode: 404, code: 'RECORTE_NAO_ENCONTRADO', message: SAIU } }] } }));
    g = await abrirOCaso(t);
    S.casos = { [O_CASO.id]: C['recorte · caso'] };
    await tocar(botao(g, VER(SEGUNDA)));
    ok((await avisou(page, SAIU)) && (await sumiu(painel(page, 'Às 23:46'))), 'o recorte que saiu no prazo é dito, e o quadro fecha');
    await mostra(g, ['Nenhum guardado'], 'e o caso diz que não há nenhum');
    await fim(t, 'o recorte que saiu');

    // o caso fechado: só abre o que já está guardado, e com o prazo de agora
    await abrirEm(comORecorte('caso explicado'));
    g = await abrirOCaso(t);
    await mostra(g, ['Explicado', 'Você explicou', 'Apaga em 09/08'], 'fechado, o recorte tem dia para sair');
    ok((await botao(g, VER(SEGUNDA)).count()) === 1 && !(await botao(g, VER(PRIMEIRA)).count()), 'só a linha que tem recorte o abre: no caso fechado, ninguém pede outro');
    await abrirOQuadro();
    ok(await veioAImagem(d), 'e ele ainda abre');
    await fim(t, 'o caso explicado');

    // a câmera parada naquela hora, e a loja sem o Farol
    await abrirEm(comORecorte('caso com a câmera parada'));
    g = await abrirOCaso(t);
    await mostra(g, ['Pedido 231, R$ 83,40', 'A câmera estava sem imagem'], 'a câmera que já estava parada é dita na linha');
    ok(!(await g.getByRole('button', { name: /^Ver o recorte/ }).count()), 'sem botão que não traria nada');
    await fim(t, 'a câmera parada');
    await abrirEm(comORecorte('caso sem o Farol', 'pronto', { caixa: C['recorte · aba sem o Farol'] }));
    await mostra(main, ['Para ver o recorte do balcão', SO_PEDIR, 'A loja marcou que ela está lá.', 'O Farol na loja'], 'sem o Farol, a parte diz como ligar');
    g = await abrirOCaso(t);
    await mostra(g, ['2 para olhar', 'Falta ligar esta loja no Farol.', ATE_LA], 'o caso abre igual, só com a hora');
    ok((await botao(g, 'Tem explicação').count()) === 1 && (await botao(g, 'Falei com a equipe').count()) === 1, 'e tudo o que ele fazia continua');
    await fim(t, 'sem o Farol');

    // com tudo pronto, nada sobra na tela; antes de ligar, o recorte não conta para o botão
    await abrirEm(servidor({ caixa: COM_O_AVISO_NOVO }));
    await mostra(main, ['Os turnos que fugiram do comum'], 'com tudo pronto, a parte de sempre');
    await semOTrecho(main, 'Para ver o recorte do balcão', 'sem o quadro do que falta');
    await fim(t, 'com tudo pronto');
    await abrirEm(servidor({ caixa: C['aba · tudo pronto'], ajustesDoCaixa: C['ajustes · tudo pronto'] }));
    await mostra(main, ['Antes de ligar', 'As 2 partes estão prontas.', 'Para ver o recorte do balcão'], 'antes de ligar, as duas coisas lado a lado');
    ok(await botao(main, 'Ligar').isEnabled(), 'a conferência liga sem a placa e sem o Farol');
    await fim(t, 'antes de ligar');
  });

  await parte(async () => {
    // trocar o aviso pelo que fala da câmera, e guardar por 60 dias
    await abrirEm(servidor({ caixa: C['recorte · aba sem a placa'], ajustesDoCaixa: C['ajustes · o recorte por 60 dias'] }));
    await tocar(botao(main, 'Trocar o aviso: O aviso à equipe fala da câmera'));
    d = painel(page, 'O aviso à equipe');
    await d.locator('#caixa-aviso').waitFor();
    ok((await d.locator('#caixa-aviso').inputValue()).includes('A câmera do caixa'), 'o texto novo já vem com a parte da câmera');
    await fim(t, 'trocar o aviso');

    await abrirEm(servidor({ caixa: ABA }));
    await botao(main, 'Ajustes').click();
    g = painel(page, 'Ajustes');
    const guarda = g.locator('#caixa-ajustes-guardaRecorteDias');
    await guarda.waitFor();
    ok((await guarda.inputValue()) === '30' && (await guarda.locator('option').allTextContents()).join('|') === '15 dias|30 dias|60 dias', 'o recorte começa em 30 dias, com 15 e 60 ao lado');
    await guarda.selectOption('60');
    S.proximas[SALVAR_O_CAIXA] = [deu(C['ajustes · o recorte por 60 dias'])];
    await botao(g, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'o prazo novo é salvo');
    await foi(() => envios(S, SALVAR_O_CAIXA), [{ versao: 1, guardaRecorteDias: 60 }], 'só o que mudou, com a versão vista');
    ok((await guarda.inputValue()) === '60' && vezes(S, AJUSTES_DO_CAIXA) === 1, 'e a gaveta fica com o que foi salvo');
    await fim(t, 'guardar por 60 dias');
  });

  await parte(async () => {
    // sem o recurso, com a porta fechada e com a leitura que falha: a tela de sempre não cai
    for (const [quem, S1] of [
      ['sem o recurso', servidor({ proximas: { [AS_CAMERAS]: [{ status: 404, corpo: { statusCode: 404, code: 'NAO_ENCONTRADO', message: 'Não encontrado.' } }] } })],
      ['o gerente sem as câmeras', doGerente({ proximas: { [AS_CAMERAS]: [{ status: 403, corpo: { statusCode: 403, code: 'CAMERAS_DO_PRESIDENTE', message: 'Quem vê as câmeras é o presidente.' } }] } })],
    ]) {
      await abrirEm(S1, SEM_O_BLOCO);
      await mostra(main, ['O vídeo fica na loja.', 'O combinado'], `${quem}: o que a loja contou continua`);
      ok(await ate(() => vezes(S, AS_CAMERAS) > 0), `${quem}: a porta foi perguntada`);
      await dormir(400);
      ok(!(await asCameras(main).count()), `${quem}: nenhum bloco a mais`);
      await semOTrecho(main, 'Não consegui', `${quem}: e nenhum erro`);
      await fim(t, quem);
    }
    await abrirEm(servidor({ proximas: { [AS_CAMERAS]: [FALHA] } }), SEM_O_BLOCO);
    await mostra(main, [NAO_VI, 'O combinado'], 'a leitura que falhou é dita, e o resto da tela continua');
    await semOTrecho(main, DE_DENTRO, 'sem a frase de dentro do servidor');
    await botao(main, 'Tentar de novo').click();
    ok(await ate(async () => (await naLista(main).count()) === 6), '"Tentar de novo" traz as câmeras');
    ok(S.pedidos.includes(`${AS_CAMERAS}?lojaId=${S.daLoja.loja.id}`), 'a leitura é da loja que está na tela');

    // a busca e as situações
    await main.locator('#cameras-busca').fill('chao');
    ok(await ate(async () => (await naLista(main).count()) === 1), 'a busca acha pelo que a câmera confere, sem o acento');
    await situacao(main, /^Sem imagem/).click();
    await mostra(main, ['Nenhuma câmera com esse filtro'], 'o filtro sem nada é dito');
    await botao(main, 'Limpar filtros').click();
    ok(await ate(async () => (await naLista(main).count()) === 6), '"Limpar filtros" traz todas de volta');
    for (const [nome, n] of [[/^Sem imagem/, 1], [/^Relógio errado/, 1], [/^Falta a placa/, 1], [/^Sem informação/, 1], [/^Funcionando/, 2], [/^Todas/, 6]]) {
      await situacao(main, nome).click();
      ok(await ate(async () => (await naLista(main).count()) === n), `a situação ${nome} mostra ${n}`);
    }

    // o que o gravador guarda: sem medida, o que a loja respondeu; medido, o que ele guarda de verdade
    for (const [nome, frase] of [
      ['o que pede você', '30 dias, na loja'],
      ['poucas horas no gravador', 'Perto de 40 horas. Medido hoje, às 06:12. Aqui a loja marcou 30 dias: acerte em "Mudar".'],
      ['nenhuma gravação', 'Nenhuma gravação desta câmera. Medido hoje, às 06:12. Confira no gravador se ela está gravando.'],
    ]) {
      S.cameras = C[`cameras · ${nome}`];
      await sairEVoltar(page);
      const [{ nome: comoChama, canal }] = S.cameras.cameras;
      await tocar(botao(main, `Ver: ${comoChama}, Câmera ${canal}`));
      g = painel(page, comoChama);
      await mostra(g, ['No gravador', frase], `${nome}: a gaveta da câmera diz o que o gravador guarda`);
      await fechar(g, `${nome}: a câmera`);
    }
    S.cameras = AS_SEIS;
    await sairEVoltar(page);
    ok(await ate(async () => (await naLista(main).count()) === 6), 'e as seis voltam');

    // a câmera que saiu do Farol com a gaveta aberta: a tela relê quando a aba volta
    await tocar(botao(main, 'Ver: Estoque, Câmera 6'));
    g = painel(page, 'Estoque');
    await mostra(g, ['Sem imagem'], 'a gaveta da câmera parada');
    S.cameras = C['cameras · tudo certo'];
    await sairEVoltar(page);
    ok(await sumiu(g), 'a câmera que não está mais lá fecha a gaveta dela');
    await mostra(main, ['O que as câmeras pedem', 'Nada agora.'], 'e, com tudo em dia, nada é pedido');
    ok((await naLista(main).count()) === 4, 'com as quatro câmeras de agora');
    S.cameras = AS_SEIS;
    await sairEVoltar(page);
    ok(await ate(async () => (await naLista(main).count()) === 6), 'e a leitura seguinte as traz de volta');
    await aViradaDaTabela(page, ok, 'as câmeras');
    await fim(t, 'a leitura, a busca e as situações');
  });

  await parte(async () => {
    // pedir a manutenção: a resposta que se perde, o pedido igual, e a tela relida
    const { pedida: _, id, ...pedido } = ESTOQUE.manutencao;
    await abrirEm(comAsCameras('o que pede você'), NAS_CAMERAS);
    await tocar(botao(main, 'Pedir a manutenção: Estoque'));
    d = painel(page, 'Pedir a manutenção');
    S.proximas[PEDIR_A_MANUTENCAO] = ['queda', deu({ id })];
    await botao(d, 'Pedir').click();
    await mostra(d, [SEM_RESPOSTA], 'a resposta que se perdeu é dita');
    S.cameras = C['cameras · conserto pedido'];
    S.proximas[AS_CAMERAS] = [FALHA];
    await botao(d, 'Pedir').click();
    ok((await sumiu(d)) && (await avisou(page, 'Pedido aberto. Acompanhe em Tarefas › Manutenção, em Pedidos.')), 'o pedido é aberto, e o aviso diz onde acompanhar');
    ok((await mandou(() => envios(S, PEDIR_A_MANUTENCAO), pedido, 'o pedido leva o que se sabe da parada', 2)) === id, 'com o código da parada: o segundo toque não abre outro');
    ok(S.envios.filter((e) => e.rota === PEDIR_A_MANUTENCAO).every((e) => e.loja === AS_SEIS.loja.id), 'e vai na loja da câmera');
    await mostra(main, [`${NAO_VI} O que está aqui é da leitura de antes.`, 'Estoque'], 'a releitura que falhou é dita, com a lista de antes');
    await botao(asCameras(main), 'Tentar de novo').click();
    await mostra(main, ['É a 3ª vez em 7 dias. A manutenção já foi pedida.'], 'relida, a câmera diz que já foi pedida');
    ok(!(await botao(main, 'Pedir a manutenção: Estoque').count()), 'e não oferece outro pedido');
    await semAvisos(page);

    // a placa: o mesmo PDF da tela, com a falha dita
    S.proximas[BAIXAR_A_PLACA] = [FALHA, deu({})];
    await tocar(botao(main, 'Baixar a placa: Balcão e Caixa do delivery'));
    ok(await avisou(page, 'Não consegui baixar a placa agora. Tente de novo.'), 'a placa que não desceu é dita');
    await tocar(botao(main, 'Baixar a placa: Balcão e Caixa do delivery'));
    ok(await avisou(page, 'Baixando a placa em PDF, de 30 por 30 centímetros.'), 'e o segundo toque a baixa');
    await fim(t, 'pedir a manutenção e a placa');

    // com a releitura certa, o foco vai ao título da parte
    await abrirEm(comAsCameras('o que pede você', { proximas: { [PEDIR_A_MANUTENCAO]: [deu({ id })] }, depois: { [PEDIR_A_MANUTENCAO]: [{ cameras: C['cameras · conserto pedido'] }] } }), NAS_CAMERAS);
    await tocar(botao(main, 'Pedir a manutenção: Estoque'));
    await botao(painel(page, 'Pedir a manutenção'), 'Pedir').click();
    await mostra(main, ['A manutenção já foi pedida.'], 'o pedido aparece na linha');
    ok(await focoEm(page, 'cameras-agora'), 'o botão tocado saiu, e o foco vai ao título');
    await fim(t, 'o foco depois do pedido');
  });

  await parte(async () => {
    // o gerente: as câmeras da loja dele, e nenhuma palavra do que é do caixa
    await abrirEm(doGerente(), NAS_CAMERAS);
    await mostra(main, ['Como elas estão agora', 'O relógio está 4 minutos adiantado. A hora da gravação sai trocada até alguém acertar.', 'Grava'], 'o gerente vê como elas estão');
    ok((await botao(main, 'Pedir a manutenção: Estoque').count()) === 1, 'e pede a manutenção');
    await tocar(botao(main, 'Ver: Balcão, Câmera 2'));
    g = painel(page, 'Balcão');
    await mostra(g, ['Relógio errado', '30 dias, na loja', 'Falta pôr'], 'e abre a câmera');
    for (const palavra of ['recorte', 'Caixa 2', 'Para o Regem', 'Desconto na conta']) {
      await semOTrecho(g, palavra, `a gaveta do gerente não diz "${palavra}"`);
      await semOTrecho(asCameras(main), palavra, `nem a lista diz "${palavra}"`);
    }
    ok(!JSON.stringify(C['cameras · do gerente']).includes('caixas'), 'nem a resposta do servidor traz os caixas');
    await esc(page, g, null, 'a câmera do gerente');
    await fim(t, 'o gerente');
    await abrirEm(doGerente({ quem: 'gerenteSemManutencao' }), NAS_CAMERAS);
    await mostra(main, ['Sem imagem desde segunda'], 'sem a permissão da manutenção, a câmera parada aparece');
    ok(!(await main.getByRole('button', { name: /^Pedir a manutenção/ }).count()), 'e sem o botão que não funcionaria');
    await fim(t, 'o gerente sem a manutenção');

    // cada recado do Farol
    for (const [nome, S1, trechos, quantas] of [
      ['programa desligado', comAsCameras('programa desligado'), ['O programa do Farol está desligado na loja', 'O último sinal foi hoje, às 08:10. Ligue o computador dele para eu ver as câmeras de novo.'], 4],
      ['a leitura de antes', comAsCameras('a leitura de antes'), ['O Farol não respondeu agora', 'O que está aqui é de hoje, às 10:10.'], 4],
      ['o Farol não respondeu', comAsCameras('o Farol não respondeu'), ['O Farol não respondeu agora', 'Ainda não sei como as câmeras estão.'], 0],
      ['o Farol de antes', comAsCameras('o Farol de antes'), ['O Farol desta loja ainda não conta como estão as câmeras', 'Quem atualiza é a DMS.'], 0],
      ['nenhuma câmera', comAsCameras('nenhuma'), ['O programa do Farol está desligado na loja'], 0],
      ['sem ligação, do gerente', doGerente({ cameras: C['cameras · sem ligação, do gerente'] }), ['O Farol não está ligado nesta loja', 'Quem liga é o presidente.'], 0],
    ]) {
      await abrirEm(S1, NAS_CAMERAS);
      await mostra(asCameras(main), trechos, `${nome}: o recado`);
      ok((await naLista(main).count()) === quantas, `${nome}: ${quantas} câmeras na lista`);
      if (nome === 'o Farol não respondeu') {
        S.cameras = C['cameras · tudo certo'];
        await botao(asCameras(main), 'Tentar de novo').click();
        ok(await ate(async () => (await naLista(main).count()) === 4), 'o Farol que voltou mostra as câmeras');
        await semOTrecho(main, 'O Farol não respondeu agora', 'e o recado sai');
      }
      await fim(t, nome);
    }
    // a loja que disse não ter câmera, e o Farol também sem nenhuma: nada a mostrar
    const semCamera = structuredClone(servidor().daLoja);
    semCamera.loja.tem = false;
    await abrirEm(comAsCameras('sem ligação', { daLoja: semCamera }), SEM_O_BLOCO);
    ok(await ate(() => vezes(S, AS_CAMERAS) > 0), 'a loja sem câmera: a porta foi perguntada');
    await dormir(400);
    ok(!(await asCameras(main).count()), 'a loja sem câmera: nenhum bloco');
    await fim(t, 'a loja sem câmera');
  });
}
