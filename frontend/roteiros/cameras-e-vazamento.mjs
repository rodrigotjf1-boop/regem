// Roteiro de tela: Configurações › DADOS E CÂMERAS, as partes "Câmeras", "Vazou" e "O que a loja guarda", com o que elas põem em Pedidos, na parte da
// gerência e nos Ajustes (fases CD2 e CD3, mig 634 — `mockups/regem-dados-da-loja.html`, CD-8 a CD-13). A lista dos pedidos é do `dados-da-loja`.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR (`cameras-e-vazamento-simulada.mjs`): gravadas pela `dados-da-loja-pg.spec.ts`, que também reprova se um campo mudar.
//
//  • Em cada largura, com CADA gaveta e CADA diálogo aberto: sem barra para o lado, nada fora da janela, nenhum texto vazando nem esmagado; o Esc fecha.
//  • Numa largura: o corpo de cada envio, campo a campo; o toque repetido leva o mesmo; o que não saiu diz que não saiu; o que outra pessoa mudou; a
//    falha que não vira "vazio"; e o gerente nunca recebe a lista dos dados, a decisão nem os rascunhos.
import { comALojaEscolhida, tokenFalso, umaLinha } from './comum.mjs';
import { ate, avisou, botao, chega, conferencias, dormir, focoEm, igual, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';
import { imagem, segurar, UUID } from './dados-da-loja.mjs';
import {
  ABRIR, ACERTO, AJUSTES, asCameras, atender, C, CAMERAS, CASO, CASOS, CENTRO, CONFERI, CONFERI_FOLHA, CONTATO, doCaso, envios, F, FOLHA, FOTO, ID, L, lidas, MUDAR, MUDAR_CONTATO, NORTE,
  OPCOES, PDF_DA_FOLHA, PLACA, R, REGISTRO, SALVAR, servidor, textosDaFolha, textosDasCameras, textosDoCaso, textosDosPedidos,
} from './cameras-e-vazamento-simulada.mjs';

/** O relógio do navegador fica no dia das respostas: o "hoje" da tela sai dele. */
const AGORA = Date.parse(`${R.hoje}T09:20:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const alturaDe = (w) => (w < 700 ? 820 : 900);
const PIN = '482913';
const SEM_RESPOSTA = 'Não tive resposta do Regem. Confira a internet e toque de novo: o que já foi feito não se repete.';
const GUARDADO = 'Guardado. Pergunto de novo em 6 meses.';
const [ONTEM, AMANHA, ANTES_DE_SABER] = ['2027-05-18', '2027-05-20', '2027-05-17'];
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Paulo Reis' });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Marina Alves', uni: CENTRO.id });

const TELA = '/dados-da-loja';
const NAS_CAMERAS = `${TELA}?parte=cameras`;
const EM_VAZOU = `${TELA}?parte=vazou`;
const NA_FOLHA = `${TELA}?parte=guarda`;
const NOS_AJUSTES = `${TELA}?parte=ajustes`;
const noCaso = (id) => `${TELA}?caso=${id}`;
const PARTES = '[aria-label="Partes de Dados e câmeras"]';
const PLANILHA = { name: 'planilha.csv', mimeType: 'text/csv', buffer: Buffer.from('a;b') };
/** "Já virei: Virar a câmera do corredor". */
const doAcerto = (a) => `${a.botao}: ${a.titulo}`;
const semChave = ({ chave, ...resto }) => resto;

export default async function roteiroCamerasEVazamento({ nav, base, ok, foto, larguras }) {
  const { conferir, esc } = conferencias(ok);
  /** Os trechos na tela, até o prazo. */
  const mostra = async (loc, trechos, rotulo, prazo) => {
    const r = await chega(loc, trechos, prazo);
    ok(r.ok, `${rotulo}${r.ok ? '' : ` (falta: ${umaLinha(r.faltam.join(' | '), 300)})`}`);
  };
  /** O corpo de um envio, campo a campo. */
  const foi = (veio, esperado, rotulo) => ok(igual(veio, esperado), `${rotulo}${igual(veio, esperado) ? '' : ` (foi: ${umaLinha(JSON.stringify(veio), 420)})`}`);
  /** Nenhum destes textos na tela, até o prazo: o que estava lá pode levar um instante para sair. */
  const semNada = async (loc, textos, rotulo) => {
    let achou = textos;
    await ate(async () => {
      const t = (await loc.textContent().catch(() => null)) ?? '';
      achou = textos.filter((x) => t.includes(x));
      return !achou.length;
    }, 4000);
    ok(!achou.length, `${rotulo}${achou.length ? ` (apareceu: ${umaLinha(achou.join(' | '))})` : ''}`);
  };

  // ── o servidor simulado é fiel ao gravado ──
  foi(asCameras(servidor(), null), R['cameras · norte'], 'sem escolha, abre a loja que mais precisa, como o servidor gravou');
  foi(asCameras(servidor(), CENTRO.id), R['cameras · centro'], 'e a escolhida, com as mesmas lojas ao lado');
  foi(asCameras(servidor({ nivel: 'gerente' }), null), R['cameras · gerente'], 'a gerência recebe só a loja dela');
  foi(asCameras(servidor({ nivel: 'gerente', cameras: {} }), null), R['cameras · gerente, sem loja'], 'e, sem loja escolhida, nenhuma');

  /** Uma página com o servidor simulado; `ir` leva a outra parte da tela no mesmo navegador, com o servidor no estado pedido. */
  async function abrir(w, { S = servidor(), loja, caminho = TELA } = {}) {
    const gerente = S.nivel === 'gerente';
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, loja ?? (gerente ? CENTRO.id : 'todas'));
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), gerente ? GERENTE : PRESIDENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    const t = { ctx, page, erros, S, main: page.locator('main') };
    await chegar(t, caminho);
    return t;
  }
  async function chegar({ page }, caminho) {
    await page.goto(base + caminho);
    await page.locator(PARTES).waitFor({ state: 'visible', timeout: 20000 });
  }
  async function ir(t, caminho, mudou = {}) {
    const { desconhecidos: _, ...novo } = servidor({ nivel: t.S.nivel, ...mudou });
    Object.assign(t.S, novo);
    await chegar(t, caminho);
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte: o erro nela aparece como falha, e as outras seguem. */
  async function parte(nome, abre, passos) {
    let t;
    try {
      t = await abre();
      await passos(t);
      await fim(t, nome);
    } catch (e) {
      ok(false, `${nome}: parou no meio (${umaLinha(e?.message, 300)})`);
      await t?.ctx.close().catch(() => {});
    }
  }

  /** Abre um diálogo, ou uma gaveta, pelo botão. */
  async function dialogo(page, onde, acao, titulo) {
    await botao(onde, acao).first().click();
    const d = painel(page, titulo);
    await d.waitFor({ state: 'visible', timeout: 8000 });
    return d;
  }
  const escrever = async (d, id, texto) => {
    await d.locator(`#${id}`).fill('');
    await d.locator(`#${id}`).pressSequentially(texto);
  };
  /** Marca uma das escolhas pela caixa dela: embaixo do rótulo pode haver uma dica. */
  const escolher = (peca, rotulo) => peca.getByRole('radio', { name: new RegExp(`^${rotulo}`) }).check();
  const naParte = (page, nome) => botao(page.getByRole('group', { name: 'Partes de Dados e câmeras' }), nome);
  const daLoja = (main, nome) => main.getByRole('group', { name: 'Loja', exact: true }).getByRole('button', { name: new RegExp(`^${nome}`) });
  const nosCasos = (main, nome) => main.getByRole('group', { name: 'Casos', exact: true }).getByRole('button', { name: new RegExp(`^${nome}`) });

  // ── em cada largura, cada peça aberta ──
  async function naLargura(w) {
    const t = await abrir(w, { caminho: NAS_CAMERAS });
    const { page, S, main } = t;
    const tirar = async (nome, altura, naPag = page) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await naPag.setViewportSize({ width: w, height: altura });
      await naPag.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await naPag.setViewportSize({ width: w, height: alturaDe(w) });
    };
    const alto = (estreito, largo) => (w < 1024 ? estreito : largo);
    /** Abre pelo botão, mexe no que for preciso, mede e fecha com o Esc. */
    const medido = async (acao, titulo, mexe, { onde = main, naPag = page, altura } = {}) => {
      const d = await dialogo(naPag, onde, acao, titulo);
      await mexe?.(d);
      await conferir(naPag, `${w}: "${titulo}"`, d);
      if (altura) await tirar(titulo.toLowerCase().normalize('NFD').replace(/[^a-z]+/g, '-'), altura, naPag);
      await esc(naPag, d, null, `${w}: "${titulo}"`);
    };
    /** O PIN chega depois do diálogo: medir antes dele seria medir outra peça. */
    const comOPin = (d) => mostra(d, [R.pin.frase], `${w}: o campo do PIN, com a frase de quem vê`);

    // as câmeras de uma loja, um acerto com foto e a gaveta de mudar
    await mostra(main, [...textosDasCameras(L('norte')), '· 1 para acertar', '· 4 para acertar', 'Baixar a placa'], `${w}: as câmeras da Loja Norte, inteiras`);
    await conferir(page, `${w}: as câmeras`, page.locator('#cameras-loja'), 'main');
    await tirar('cameras', alto(2200, 1500));
    await medido('Já mudei: Guardar 30 dias, e não 90', 'Guardar 30 dias, e não 90');
    const [virar] = L('norte').acertar;
    let d = await dialogo(page, main, doAcerto(virar), virar.titulo);
    await conferir(page, `${w}: um acerto com foto`, d);
    await tirar('acerto');
    await d.locator('#dados-acerto-foto').setInputFiles(imagem());
    await botao(d, 'Guardar').click();
    ok(await avisou(page, GUARDADO), `${w}: o acerto guardado`);
    await semAvisos(page);
    await mostra(main, textosDasCameras(L('norte, virada')), `${w}: a câmera virada sai de "Para acertar"`);
    await medido('Ver a foto: a câmera, Corredor', 'A câmera, Corredor', (x) => x.locator('img').waitFor({ state: 'visible', timeout: 8000 }));
    let g = await dialogo(page, main, 'Mudar', 'As câmeras da Loja Norte');
    await conferir(page, `${w}: mudar as câmeras`, g);
    await tirar('mudar-cameras', alto(3400, 2600));
    await botao(g, 'Outra câmera').click();
    await escrever(g, 'cameras-guarda', '366');
    await g.locator('#cameras-quem-ve').selectOption('empresa');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Escolha o lugar.', 'De 1 a 365 dias.', 'Toque em "Acrescentar" para pôr na lista.', 'Confira os campos marcados.'], `${w}: o que falta fica marcado no campo`);
    await conferir(page, `${w}: mudar as câmeras, com o que falta`, g);
    await esc(page, g, null, `${w}: mudar as câmeras`);
    await daLoja(main, 'Loja Centro').click();
    await mostra(main, textosDasCameras(L('centro')), `${w}: a outra loja`);
    await conferir(page, `${w}: a outra loja`, page.locator('#cameras-loja'), 'main');
    await ir(t, NAS_CAMERAS, { cameras: { [CENTRO.id]: 'ninguém respondeu' }, abre: CENTRO.id });
    await mostra(main, textosDasCameras(L('ninguém respondeu')), `${w}: a loja que ninguém respondeu`);
    await conferir(page, `${w}: a loja que ninguém respondeu`, page.locator('#cameras-loja'), 'main');
    await medido('Tem câmera', 'As câmeras da Loja Centro');

    // o celular furtado, com cada diálogo aberto
    await ir(t, noCaso(ID.aparelho));
    await mostra(main, textosDoCaso(C('aberto, com quem ajuda')), `${w}: o celular furtado, inteiro`);
    await conferir(page, `${w}: o caso`, page.locator('#caso-titulo'), 'main');
    await tirar('caso', alto(3300, 2100));
    await medido('Perdi o celular: Tirar o Regem do aparelho', 'Perdi o celular');
    await medido('Desligar: Desligar o aparelho da loja', 'Desligar o aparelho da loja');
    await medido('Já fiz: Pôr o WhatsApp da loja em outro aparelho', 'Pôr o WhatsApp da loja em outro aparelho');
    await medido('Já fiz: Fazer o boletim de ocorrência', 'Fazer o boletim de ocorrência', (x) => escrever(x, 'caso-passo-numero', '12'));
    await medido('Já troquei: Trocar o PIN de quem usava', 'Trocar o PIN de quem usava');
    await medido('Dizer: Fotos do aparelho', 'As fotos do aparelho');
    await medido('Avisar a DMS', 'Avisar a DMS');
    d = await dialogo(page, main, 'Mandar ao advogado', 'Mandar ao advogado');
    await comOPin(d);
    await conferir(page, `${w}: "Mandar ao advogado", por e-mail`, d);
    await tirar('ao-advogado', alto(1300, 1000));
    await escolher(d, 'Pelo seu WhatsApp');
    await conferir(page, `${w}: "Mandar ao advogado", pelo WhatsApp`, d);
    await esc(page, d, null, `${w}: "Mandar ao advogado"`);
    await medido('Ver os rascunhos', 'Os rascunhos', undefined, { altura: alto(2600, 2000) });
    await medido(
      'Já avisei',
      'Já avisei',
      async (x) => {
        await x.locator('#caso-avisei-pessoas').check();
        await x.locator('#caso-avisei-anpd').check();
      },
      { altura: alto(1200, 900) },
    );
    await medido('Não vou avisar', 'Não vou avisar', comOPin);
    await medido('Responder as perguntas', 'Responder as perguntas', undefined, { altura: alto(1700, 1300) });
    await medido('Corrigir o caso', 'Corrigir o caso', (x) => mostra(x, ['Nilo Ramos', 'Celular do salão'], `${w}: corrigir traz quem usava e o aparelho`), { altura: 1200 });

    // os outros casos, e o mesmo mais adiante: o que se desmarca, o que falta dizer à ANPD, o que falta completar
    const mostrar = async (nome, gravado) => {
      await nosCasos(main, nome).click();
      await mostra(main, textosDoCaso(C(gravado)), `${w}: ${gravado}`);
      await conferir(page, `${w}: ${gravado}`, page.locator('#caso-titulo'), 'main');
    };
    Object.assign(S.visao, { [ID.aparelho]: 'chip bloqueado', [ID.outro]: 'outro, não avisar' });
    await mostrar('WhatsApp clonado', 'whatsapp, com os envios');
    await nosCasos(main, 'Celular furtado, Loja Norte').click();
    await medido('Desmarcar: Bloquear o chip na operadora', 'Desmarcar o passo');
    S.visao[ID.aparelho] = 'ANPD avisada';
    await mostrar('Dado exposto', 'outro, não avisar');
    await mostrar('Celular furtado, Loja Norte', 'ANPD avisada');
    await medido('Já disse à ANPD', 'Já disse à ANPD');
    S.visao[ID.aparelho] = 'declarado';
    await mostrar('Dado com a pessoa errada', 'errada');
    await nosCasos(main, 'Celular furtado, Loja Norte').click();
    await medido('Já completei', 'Já completei');

    // alguém sumiu ou vazou: o formulário, com o que falta marcado
    g = await dialogo(page, main, 'Sumiu ou vazou alguma coisa', 'Sumiu ou vazou');
    await g.locator('#caso-loja').selectOption(NORTE.id);
    await escolher(g, 'Celular, tablet ou computador da loja');
    await botao(g, 'Ver os passos').click();
    await mostra(g, ['Diga qual é o aparelho.', 'Diga se foi furtado ou perdido.', 'Escolha quem usava, ou a última opção da lista.', 'É um destes aparelhos da loja?', 'Confira os campos marcados.'], `${w}: o que falta para abrir o caso`);
    await conferir(page, `${w}: "Sumiu ou vazou", um aparelho`, g);
    await tirar('sumiu-ou-vazou', alto(1500, 1300));
    await escolher(g, 'Outra coisa');
    await mostra(g, ['Conte o que houve.', 'Que dado dava para ver', 'De quantas pessoas, se souber'], `${w}: o que só a loja sabe`);
    await conferir(page, `${w}: "Sumiu ou vazou", outra coisa`, g);
    await esc(page, g, null, `${w}: "Sumiu ou vazou"`);

    // o computador do servidor, que se desliga pelo nome; e quem ainda não tem o contato do advogado
    await ir(t, noCaso(ID.servidor));
    await mostra(main, textosDoCaso(C('servidor')), `${w}: o computador furtado, sem o passo do chip`);
    await medido('Desligar: Desligar o aparelho da loja', 'Desligar o aparelho da loja', (x) => mostra(x, ['Servidor Norte', 'Para desligar, escreva o nome dele'], `${w}: o servidor só se desliga pelo nome`));
    await ir(t, noCaso(ID.aparelho), { visao: { [ID.aparelho]: 'aberto' }, advogado: 'advogado · vazio' });
    await medido('Mandar ao advogado', 'Quem ajuda a decidir', async (x) => {
      await comOPin(x);
      await escrever(x, 'dados-advogado-whatsapp', '1190');
      await escrever(x, 'dados-advogado-email', 'sem-arroba');
      await x.locator('#dados-advogado-pin').fill(PIN);
      await botao(x, 'Guardar').click();
      await mostra(x, ['Escreva com o DDD.', 'Confira o e-mail.', 'Confira os campos marcados.'], `${w}: o contato com o que falta marcado`);
    });

    // o que a loja guarda, inteira e com uma parte que não deu para ler
    await ir(t, NA_FOLHA);
    await mostra(main, textosDaFolha(F('nunca')), `${w}: a folha do que a loja guarda, inteira`);
    await conferir(page, `${w}: a folha`, page.locator('#folha-dados'), 'main');
    await tirar('folha', alto(3800, 2300));
    await medido('Conferi, está certo', 'A folha está certa?');
    await ir(t, NA_FOLHA, { folha: 'sem a cópia e as notas' });
    await mostra(main, ['Não consegui ler a cópia de segurança agora.', 'Não consegui ler as notas fiscais agora.'], `${w}: a parte que não deu para ler diz que não deu`);
    await conferir(page, `${w}: a folha sem a cópia e as notas`, page.locator('#folha-copia'), 'main');

    // os ajustes, e o que estas partes põem em Pedidos
    await ir(t, NOS_AJUSTES);
    await mostra(main, ['Guardar as imagens por', 'Perguntar de novo a cada', 'Avisar você na hora', 'Quem ajuda a decidir', R.advogado.escritorio, 'Avisar se a cópia parar', 'Cuida das câmeras da loja dele'], `${w}: os ajustes das câmeras e do vazamento`);
    await conferir(page, `${w}: os ajustes`, page.locator('#dados-ajustes-titulo'), 'main');
    await medido('Ver o contato', 'Quem ajuda a decidir', comOPin);
    await ir(t, TELA);
    await mostra(main, textosDosPedidos(R.lista), `${w}: os casos em Pedidos, na frente dos pedidos`);
    await conferir(page, `${w}: os casos em Pedidos`, page.locator('#dados-pede'), 'main');
    await tirar('pedidos', alto(3600, 1700));
    await fim(t, `${w}, o presidente`);

    // a gerência: a parte dela, o caso, as câmeras da loja dela e o que é do presidente
    const m = await abrir(w, { S: servidor({ nivel: 'gerente' }) });
    const daGerencia = { onde: m.main, naPag: m.page };
    await mostra(m.main, textosDosPedidos(R['lista · gerente']), `${w}: a parte da gerência`);
    await conferir(m.page, `${w}: a parte da gerência`, m.page.locator('#dados-sua-parte'), 'main');
    await tirar('gerencia', alto(1900, 1200), m.page);
    await ir(m, noCaso(ID.gerente));
    await mostra(m.main, textosDoCaso(C('gerente')), `${w}: o caso, para a gerência`);
    await conferir(m.page, `${w}: o caso, para a gerência`, m.page.locator('#caso-titulo'), 'main');
    await tirar('gerencia-caso', alto(1700, 1200), m.page);
    await medido('Dizer: Tinha foto de cliente nele?', 'As fotos do aparelho', undefined, daGerencia);
    await medido('Sumiu ou vazou alguma coisa', 'Sumiu ou vazou', (x) => mostra(x, ['O presidente não recebe este aviso pelo Mister. Fale com ele agora.'], `${w}: a gerência sabe que o presidente não recebe o aviso`), daGerencia);
    await naParte(m.page, 'Câmeras').click();
    await mostra(m.main, textosDasCameras(L('gerente')), `${w}: as câmeras, para a gerência`);
    await conferir(m.page, `${w}: as câmeras, para a gerência`, m.page.locator('#cameras-loja'), 'main');
    await naParte(m.page, 'O que a loja guarda').click();
    await mostra(m.main, ['Esta folha é do presidente'], `${w}: a folha não é da gerência`);
    await conferir(m.page, `${w}: a folha, para a gerência`, m.main, 'main');
    await naParte(m.page, 'Ajustes').click();
    await mostra(m.main, ['Estes ajustes são do presidente'], `${w}: os ajustes não são da gerência`);
    await conferir(m.page, `${w}: os ajustes, para a gerência`, m.main, 'main');
    await ir(m, TELA, { lista: R['lista · gerente, câmeras para acertar'] });
    await medido('Já pus: Pôr a placa na porta dos fundos', 'Pôr a placa na porta dos fundos', undefined, daGerencia);
    await fim(m, `${w}, a gerência`);
  }
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}: parou no meio (${umaLinha(e?.message, 300)})`));

  // ── daqui em diante, numa largura: o que vai em cada envio e o que a tela faz com cada resposta ──
  const W = 1280;
  const desligado = async (b, rotulo) => ok(await ate(() => b.isDisabled(), 3000), rotulo);
  const naoTem = async (loc, rotulo) => ok(await ate(async () => (await loc.count()) === 0, 3000), rotulo);
  /** O toque que baixa um arquivo, e o nome com que ele chega ao aparelho. */
  async function baixa(page, tocar, nome, rotulo) {
    const desce = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
    await tocar();
    foi((await desce)?.suggestedFilename() ?? null, nome, rotulo);
  }
  /** O que a tela copia fica na página: a área de transferência de verdade é a do PC de quem roda o roteiro. */
  const guardarOCopiado = (page) =>
    page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
    });
  /** O diálogo que deu certo: o aviso no canto, e ele fecha. */
  async function feito(page, d, aviso) {
    ok(await avisou(page, aviso), `"${aviso}"`);
    ok(await sumiu(d), 'e o diálogo fecha');
    await semAvisos(page);
  }

  // ── as câmeras ──
  await parte('as câmeras que não carregaram', () => abrir(W, { S: servidor({ falhas: { [CAMERAS]: 1 } }), caminho: NAS_CAMERAS }), async ({ S, main }) => {
    await mostra(main, ['Não foi possível carregar as câmeras.', 'Tentar de novo'], 'as câmeras que não carregaram dizem que não carregaram');
    await semNada(main, ['Nada para acertar agora.', 'Não tem câmera', L('norte').onde], 'a falha não vira loja sem câmera');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, textosDasCameras(L('norte')), 'tentar de novo lê as câmeras');
    foi(lidas(S, CAMERAS), 2, 'uma leitura por toque');
  });
  await parte('os acertos das câmeras', () => abrir(W, { S: servidor({ falhas: { [ACERTO]: 1 } }), caminho: NAS_CAMERAS }), async ({ S, page, main }) => {
    const [virar] = L('norte').acertar;
    let d = await dialogo(page, main, doAcerto(virar), virar.titulo);
    const guardar = botao(d, 'Guardar');
    await mostra(d, [virar.ajuda, virar.foto], 'o acerto diz o que a foto mostra, e o que não mostra');
    await d.locator('#dados-acerto-dia').fill(AMANHA);
    await mostra(d, ['O dia vai até hoje.'], 'um acerto de amanhã não vale');
    await desligado(guardar, 'e não guarda');
    await d.locator('#dados-acerto-dia').fill(ONTEM);
    await d.locator('#dados-acerto-foto').setInputFiles(PLANILHA);
    await mostra(d, ['Mande uma foto.'], 'só foto serve');
    await desligado(guardar, 'e o arquivo errado não guarda');
    await d.locator('#dados-acerto-foto').setInputFiles(imagem());
    await guardar.click();
    await mostra(d, [SEM_RESPOSTA], 'sem resposta, a tela diz para tocar de novo');
    await guardar.click();
    await feito(page, d, GUARDADO);
    const [um, dois] = envios(S, ACERTO);
    const { arquivo, ...campos } = um;
    foi(campos, { lojaId: NORTE.id, tipo: virar.tipo, alvo: virar.alvo, feitoEm: ONTEM }, 'o acerto vai com a loja, a câmera e o dia');
    ok(/\.jpg$/.test(arquivo ?? ''), `a foto vira um JPG menor (${arquivo})`);
    foi(dois, um, 'o toque repetido leva o mesmo');
    await mostra(main, textosDasCameras(L('norte, virada')), 'a câmera virada, com a foto');

    S.falhas[FOTO] = 1;
    d = await dialogo(page, main, 'Ver a foto: a câmera, Corredor', 'A câmera, Corredor');
    await mostra(d, ['Não consegui abrir a foto agora.'], 'a foto que não abriu diz que não abriu');
    await botao(d, 'Tentar de novo').click();
    ok(await ate(() => d.locator('img').isVisible(), 5000), 'a foto que não abriu abre no toque seguinte');
    await botao(d, 'Fechar').last().click();
    await sumiu(d);

    for (const [antes, depois] of [['norte, virada', 'norte, sem o técnico'], ['norte, sem o técnico', 'norte, 30 dias'], ['norte, 30 dias', 'norte, certa']]) {
      const [a] = L(antes).acertar;
      d = await dialogo(page, main, doAcerto(a), a.titulo);
      await naoTem(d.locator('input[type="file"]'), `${a.titulo}: sem foto para mandar`);
      await botao(d, 'Guardar').click();
      await feito(page, d, GUARDADO);
      foi(envios(S, ACERTO).at(-1), { lojaId: NORTE.id, tipo: a.tipo, ...(a.alvo ? { alvo: a.alvo } : {}), feitoEm: R.hoje, ...(a.dias ? { dias: String(a.dias) } : {}) }, `${a.titulo}: o que vai`);
      await mostra(main, textosDasCameras(L(depois)), `${a.titulo}: feito`);
    }
    await mostra(main, ['Nada para acertar agora.'], 'tudo acertado');
    ok(S.pedidos.filter((x) => x.startsWith(CAMERAS)).at(-1) === `${CAMERAS}?lojaId=${NORTE.id}`, 'depois de cada acerto, a tela continua na mesma loja');
  });
  await parte('a loja trocada no meio', () => abrir(W, { caminho: NAS_CAMERAS }), async ({ S, main }) => {
    await mostra(main, [L('norte').onde], 'a Loja Norte');
    const soltar = segurar(S, CAMERAS);
    await daLoja(main, 'Loja Centro').click();
    await ate(() => lidas(S, CAMERAS) === 2);
    await daLoja(main, 'Loja Norte').click();
    await mostra(main, [L('norte').onde], 'a última loja escolhida vale');
    soltar();
    await dormir(400);
    await semNada(main, [L('centro').onde], 'a resposta atrasada não troca a loja');
  });
  await parte('tem câmera, ou não tem', () => abrir(W, { S: servidor({ cameras: { [CENTRO.id]: 'ninguém respondeu' }, abre: CENTRO.id }), caminho: NAS_CAMERAS }), async (t) => {
    const { S, page, main } = t;
    await mostra(main, textosDasCameras(L('ninguém respondeu')), 'a loja que ninguém respondeu');
    await naoTem(main.getByRole('group', { name: 'Loja', exact: true }), 'com uma loja só, não há o que escolher');
    const g = await dialogo(page, main, 'Tem câmera', 'As câmeras da Loja Centro');
    const focado = () => page.evaluate(() => document.activeElement?.id ?? '');
    ok(await ate(async () => /^camera-.+-lugar$/.test(await focado())), 'a gaveta abre no lugar da primeira câmera');
    const camera = (await focado()).replace(/-lugar$/, '');
    await g.locator(`#${camera}-lugar`).selectOption('outro');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Escreva como a loja chama esse lugar.'], 'outro lugar pede o nome dele');
    await escrever(g, `${camera}-nome`, 'Depósito');
    await escrever(g, `${camera}-mostra`, 'Prateleiras');
    await g.locator(`#${camera}-porta`).check();
    await g.locator('#cameras-quem-ve').selectOption('instalou');
    await botao(g, 'Acrescentar').first().click();
    ok(await ate(async () => /^quem-.+-nome$/.test(await focado())), 'quem é de fora entra na lista, e o nome é o campo seguinte');
    await g.locator(`#${await focado()}`).fill('Técnico do alarme');
    await g.locator('#placa-entrada').fill('2026-11-10');
    await escolher(g, 'Não grava');
    await botao(g, 'Guardar').click();
    await feito(page, g, GUARDADO);
    foi(
      envios(S, MUDAR),
      [{
        lojaId: CENTRO.id, versao: 0, tem: true, cameras: [{ lugar: 'outro', nome: 'Depósito', mostra: 'Prateleiras', pegaPorta: true }], quem: [{ papel: 'instalou', nome: 'Técnico do alarme' }],
        placas: [{ lugar: 'entrada', postaEm: '2026-11-10' }], guardaDias: null, som: false, avisoDocumentoId: null,
      }],
      'o que a pessoa não sabe vai em branco, nunca com um valor inventado',
    );
    await mostra(main, textosDasCameras(L('centro, mudada')), 'a loja, como ficou');

    await ir(t, NAS_CAMERAS, { cameras: { [CENTRO.id]: 'ninguém respondeu' }, abre: CENTRO.id, falhas: { [MUDAR]: 1 } });
    await botao(main, 'Não tem câmera').click();
    await mostra(main, [SEM_RESPOSTA], '"Não tem câmera" sem resposta');
    await botao(main, 'Não tem câmera').click();
    ok(await avisou(page, GUARDADO), 'e guardada no toque seguinte');
    const semCamera = { lojaId: CENTRO.id, versao: 0, tem: false, cameras: [], quem: [], placas: [], guardaDias: null, som: null, avisoDocumentoId: null };
    foi(envios(S, MUDAR), [semCamera, semCamera], 'sem câmera, não vai mais nada');
    await mostra(main, textosDasCameras(L('centro, sem câmera')), 'a loja sem câmera');
  });
  await parte('mudar as câmeras', () => abrir(W, { S: servidor({ abre: CENTRO.id }), caminho: NAS_CAMERAS }), async ({ S, page, main }) => {
    const { estado } = L('centro');
    let g = await dialogo(page, main, 'Mudar', 'As câmeras da Loja Centro');
    await g.locator('#cameras-placa-em').selectOption('caixa');
    await escrever(g, 'cameras-guarda', '366');
    await botao(g, 'Guardar').click();
    await mostra(g, ['Toque em "Acrescentar" para pôr na lista.', 'De 1 a 365 dias.', 'Confira os campos marcados.'], 'a escolha que não entrou na lista não se perde calada');
    foi(envios(S, MUDAR), [], 'com um campo marcado, nada vai ao servidor');
    await botao(g, 'Acrescentar').last().click();
    ok(await focoEm(page, 'placa-caixa'), 'a placa nova pede o dia dela');
    await g.locator('#placa-caixa').fill('2027-05-10');
    await escrever(g, 'cameras-guarda', '15');
    await semNada(g, ['Confira os campos marcados.'], 'o recado do pé sai com o último campo acertado');
    const recusas = [R['recusa · lugar íntimo'], R['recusa · endereço de câmera'], R['recusa · câmeras mudaram']];
    S.recusas[MUDAR] = [...recusas];
    for (const r of recusas) {
      await botao(g, 'Guardar').click();
      await mostra(g, [r.message], `a recusa fica na gaveta (${r.code})`);
    }
    await mostra(g, ['O que você escreveu continua aqui.', 'Ver como está agora'], 'outra pessoa mudou a loja: a tela não apaga o que foi escrito');
    ok((await g.locator('#cameras-guarda').inputValue()) === '15', 'e ele continua no campo');
    await botao(g, 'Guardar').click();
    await feito(page, g, GUARDADO);
    const inteira = {
      lojaId: CENTRO.id, versao: 1, tem: true, cameras: estado.cameras, quem: estado.quem.map(({ id, papel, colaboradorId }) => ({ id, papel, colaboradorId })),
      placas: [...estado.placas, { lugar: 'caixa', postaEm: '2027-05-10' }], guardaDias: 15, som: false, avisoDocumentoId: estado.avisoDocumentoId,
    };
    foi(envios(S, MUDAR), Array(4).fill(inteira), 'a loja inteira vai de uma vez, com a versão que a pessoa viu');

    const nova = L('centro, mudada');
    await mostra(main, textosDasCameras(nova), 'a loja, como ficou');
    g = await dialogo(page, main, 'Mudar', 'As câmeras da Loja Centro');
    await botao(g, 'Tirar a câmera 1').click();
    ok(await focoEm(page, 'cameras-outra'), 'tirada a câmera, o foco não se perde');
    S.recusas[MUDAR] = [R['recusa · câmeras mudaram']];
    await botao(g, 'Guardar').click();
    await mostra(g, ['Ver como está agora'], 'mudou de novo');
    foi(envios(S, MUDAR).at(-1).cameras, nova.estado.cameras.slice(1), 'a câmera tirada não vai');
    const antes = lidas(S, CAMERAS);
    await botao(g, 'Ver como está agora').click();
    ok(await sumiu(g), 'ver como está fecha a gaveta');
    ok(await ate(() => lidas(S, CAMERAS) === antes + 1), 'e lê a loja de novo');
  });
  await parte('o que falta dizer das câmeras', () => abrir(W, { S: servidor({ cameras: { [NORTE.id]: 'norte, falta dizer' } }), caminho: NAS_CAMERAS }), async ({ page, main }) => {
    for (const [tipo, campo] of [['dizer_quem', '#cameras-quem-ve'], ['dizer_guarda', '#cameras-guarda'], ['dizer_som', 'input[type="radio"]']]) {
      const a = L('norte, falta dizer').acertar.find((x) => x.tipo === tipo);
      const g = await dialogo(page, main, doAcerto(a), 'As câmeras da Loja Norte');
      ok(await ate(() => g.locator(`${campo}:focus`).count(), 3000), `${a.titulo}: a gaveta abre no campo que falta`);
      await esc(page, g, null, a.titulo);
    }
  });
  await parte('ainda é assim?', () => abrir(W, { S: servidor({ cameras: { [CENTRO.id]: 'centro, perguntar' }, abre: CENTRO.id, recusas: { [CONFERI]: [R['recusa · câmeras mudaram']] } }), caminho: NAS_CAMERAS }), async ({ S, page, main }) => {
    await mostra(main, textosDasCameras(L('centro, perguntar')), 'seis meses depois, a tela pergunta de novo');
    await botao(main, 'Está tudo certo').click();
    ok(await avisou(page, R['recusa · câmeras mudaram'].message), 'se alguém mudou no meio, a tela diz');
    ok(await ate(() => lidas(S, CAMERAS) === 2), 'e lê de novo');
    await semAvisos(page);
    await botao(main, 'Está tudo certo').click();
    ok(await avisou(page, GUARDADO), 'está tudo certo');
    foi(envios(S, CONFERI), Array(2).fill({ lojaId: CENTRO.id, versao: 2 }), 'conferir leva a loja e a versão');
    await mostra(main, textosDasCameras(L('centro, conferida')), 'e a pergunta sai');
  });
  await parte('a placa em PDF', () => abrir(W, { S: servidor({ falhas: { [PLACA]: 1 } }), caminho: NAS_CAMERAS }), async ({ page, main }) => {
    await botao(main, 'Baixar a placa').click();
    ok(await avisou(page, 'Não consegui baixar a placa agora. Tente de novo.'), 'a placa que não baixou diz que não baixou');
    await semAvisos(page);
    await baixa(page, () => botao(main, 'Baixar a placa').click(), 'placa-das-cameras-30x30cm.pdf', 'a placa baixa com o nome certo');
    ok(await avisou(page, 'Baixando a placa em PDF, de 30 por 30 centímetros.'), 'e a tela diz o tamanho');
  });
  await parte('as câmeras, para a gerência', () => abrir(W, { S: servidor({ nivel: 'gerente', cameras: {} }), caminho: NAS_CAMERAS }), async (t) => {
    await mostra(t.main, ['Escolha a sua loja no alto da tela para ver as câmeras dela.'], 'sem loja escolhida, a tela pede a loja');
    await ir(t, NAS_CAMERAS, { recusas: { [CAMERAS]: [R['recusa · câmeras do presidente']] } });
    await mostra(t.main, ['Nesta empresa, quem cuida das câmeras é o presidente'], 'com o ajuste desligado, as câmeras são do presidente');
    await naoTem(botao(t.main, 'Tentar de novo'), 'e não adianta tentar de novo');
  });

  // ── o que a loja guarda ──
  await parte('a folha', () => abrir(W, { S: servidor({ falhas: { [FOLHA]: 1 } }), caminho: NA_FOLHA }), async (t) => {
    const { S, page, main } = t;
    await mostra(main, ['Não foi possível carregar a folha do que a loja guarda.'], 'a folha que não carregou diz que não carregou');
    await botao(main, 'Tentar de novo').click();
    await mostra(main, textosDaFolha(F('nunca')), 'a folha, inteira');
    let d = await dialogo(page, main, 'Conferi, está certo', 'A folha está certa?');
    await mostra(d, [F('nunca').aviso, F('nunca').deNovo], 'conferir diz o que ainda está fora do combinado, e quando pergunta de novo');
    S.recusas[CONFERI_FOLHA] = [R['recusa · folha mudou']];
    await botao(d, 'Está certa').click();
    ok(await avisou(page, R['recusa · folha mudou'].message), 'a folha mudou enquanto a pessoa lia');
    ok(await sumiu(d), 'e ela lê a de agora antes de conferir');
    await semAvisos(page);
    d = await dialogo(page, main, 'Conferi, está certo', 'A folha está certa?');
    await botao(d, 'Está certa').click();
    await feito(page, d, `Conferida em ${R['conferi da folha'].dia}.`);
    foi(envios(S, CONFERI_FOLHA), Array(2).fill({ visto: F('nunca').visto }), 'conferir leva a folha que a pessoa viu');
    await mostra(main, textosDaFolha(F('conferida')), 'conferida, com o dia e por quem');
    S.falhas[PDF_DA_FOLHA] = 1;
    await botao(main, 'Baixar a folha').click();
    ok(await avisou(page, 'Não consegui baixar a folha agora. Tente de novo.'), 'a folha que não baixou diz que não baixou');
    await semAvisos(page);
    await baixa(page, () => botao(main, 'Baixar a folha').click(), 'o-que-a-loja-guarda.pdf', 'a folha baixa com o nome certo');
    await ir(t, NA_FOLHA, { folha: 'sem a cópia e as notas' });
    await mostra(main, ['Não consegui ler a cópia de segurança agora.', 'Não consegui ler as notas fiscais agora.'], 'o que não deu para ler não vira "nenhuma cópia"');
    S.folha = 'nunca';
    await botao(main, 'Tentar de novo: Cópia de segurança').click();
    await mostra(main, textosDaFolha(F('nunca')), 'tentar de novo traz as duas');
  });

  // ── um caso, do começo ao fim ──
  await parte('o caso, do começo ao fim', () => abrir(W, { caminho: noCaso(ID.aparelho) }), async ({ S, page, main }) => {
    const como = (nome) => mostra(main, textosDoCaso(C(nome)), `o caso: ${nome}`);
    const foiUm = (acao, corpo, rotulo) => foi(envios(S, doCaso(acao)).at(-1), corpo, rotulo);
    await como('aberto, com quem ajuda');

    let d = await dialogo(page, main, 'Perdi o celular: Tirar o Regem do aparelho', 'Perdi o celular');
    await mostra(d, ['Nilo', 'O WhatsApp dessa pessoa também sai do Mister.'], 'de quem são os aparelhos, e o que mais sai');
    S.falhas[doCaso('sessoes')] = 1;
    await botao(d, 'Encerrar agora').click();
    await mostra(d, [SEM_RESPOSTA], 'sem resposta, nada aparece como feito');
    await botao(d, 'Encerrar agora').click();
    ok(await focoEm(page, 'caso-titulo'), 'o botão tocado sai da lista, e o foco vai para o nome do caso');
    await feito(page, d, 'Pronto. O Regem saiu do aparelho.');
    foi(envios(S, doCaso('sessoes')), [{ versao: 1 }, { versao: 1 }], 'tirar o Regem leva a versão, e o toque repetido leva a mesma');
    await como('sem o Regem');

    d = await dialogo(page, main, 'Desligar: Desligar o aparelho da loja', 'Desligar o aparelho da loja');
    await mostra(d, [C('aberto').aparelho.nome, 'Só volta com um código novo.'], 'qual aparelho, e o que acontece com ele');
    await botao(d, 'Desligar').click();
    await feito(page, d, 'Pronto. O aparelho está desligado do Regem.');
    foiUm('aparelho', { versao: 2 }, 'desligar leva só a versão');
    await como('aparelho desligado');

    d = await dialogo(page, main, 'Já troquei: Trocar o PIN de quem usava', 'Trocar o PIN de quem usava');
    S.recusas[doCaso('pins')] = [R['recusa · PIN igual']];
    await botao(d, 'Já troquei').click();
    await mostra(d, [R['recusa · PIN igual'].message], 'o PIN que ainda é o mesmo não vale como trocado');
    await botao(d, 'Já troquei').click();
    await feito(page, d, 'Conferido. O PIN mudou.');
    foiUm('pins', { versao: 3 }, 'conferir o PIN não leva número nenhum');
    await como('PIN trocado');

    d = await dialogo(page, main, 'Já fiz: Pôr o WhatsApp da loja em outro aparelho', 'Pôr o WhatsApp da loja em outro aparelho');
    await d.locator('#caso-passo-dia').fill(ANTES_DE_SABER);
    await mostra(d, ['Do dia em que aconteceu até hoje.'], 'antes do dia do furto não vale');
    await desligado(botao(d, 'Guardar'), 'e não guarda');
    await d.locator('#caso-passo-dia').fill(ONTEM);
    await d.locator('#caso-passo-hora').fill('22:20');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com a hora.');
    foiUm('passo', { versao: '4', passo: 'whatsapp', dia: ONTEM, hora: '22:20' }, 'o passo vai com o dia e a hora');
    await como('WhatsApp tirado');

    d = await dialogo(page, main, 'Já fiz: Bloquear o chip na operadora', 'Bloquear o chip na operadora');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com a hora.');
    foiUm('passo', { versao: '5', passo: 'chip', dia: R.hoje, hora: '09:20' }, 'sem mexer, vale a hora de agora da loja');
    await como('chip bloqueado');
    d = await dialogo(page, main, 'Desmarcar: Bloquear o chip na operadora', 'Desmarcar o passo');
    await botao(d, 'Desmarcar').click();
    await feito(page, d, 'Voltou para a lista do que falta.');
    foiUm('desmarcar', { versao: 6, passo: 'chip' }, 'desmarcar diz qual passo');
    await como('chip desmarcado');

    d = await dialogo(page, main, 'Já fiz: Fazer o boletim de ocorrência', 'Fazer o boletim de ocorrência');
    await escrever(d, 'caso-passo-numero', '12');
    await mostra(d, ['O número tem 3 letras ou mais. Se não tem em mãos, deixe em branco.'], 'o número curto demais');
    await desligado(botao(d, 'Guardar'), 'e não guarda');
    await escrever(d, 'caso-passo-numero', '1234/2027');
    await d.locator('#caso-passo-foto').setInputFiles(imagem());
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com a hora.');
    const { arquivo, ...boletim } = envios(S, doCaso('passo')).at(-1);
    foi(boletim, { versao: '7', passo: 'boletim', dia: R.hoje, hora: '09:20', numero: '1234/2027' }, 'o boletim leva o número');
    ok(/\.jpg$/.test(arquivo ?? ''), `e a foto (${arquivo})`);
    await como('boletim feito');
    d = await dialogo(page, main, 'Já fiz: Trocar as senhas salvas nele', 'Trocar as senhas salvas nele');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com a hora.');
    await como('passos feitos');

    d = await dialogo(page, main, 'Dizer: Fotos do aparelho', 'As fotos do aparelho');
    await desligado(botao(d, 'Guardar'), 'sem resposta, não há o que guardar');
    await escolher(d, 'Tinha');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado.');
    foiUm('fotos', { versao: 10, tem: true }, 'as fotos vão com o que a pessoa disse');
    await como('com foto de cliente');

    d = await dialogo(page, main, 'Responder as perguntas', 'Responder as perguntas');
    await desligado(botao(d, 'Guardar'), 'sem responder nada, não há o que guardar');
    for (const id of ['prejudicar-sim', 'saude-sim', 'senha-nao', 'cartao-sim', 'cartao-falta']) await d.locator(`#caso-pergunta-${id}`).check();
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com quem respondeu e quando.');
    foiUm('respostas', { versao: 11, respostas: { prejudicar: 'sim', saude: 'sim', senha: 'nao' } }, 'só vai a resposta que mudou');
    await como('respondido');
    await mostra(main, ['A sua resposta: sim', 'A sua resposta: não'], 'a resposta aparece ao lado do que o Regem sabe');
    await semNada(main, ['Precisa avisar as pessoas', 'Não precisa avisar'], 'e o Regem não diz se precisa avisar');

    d = await dialogo(page, main, 'Avisar a DMS', 'Avisar a DMS');
    await mostra(d, [...C('respondido').aDms.flatMap((x) => [x.rotulo, x.valor]), 'Nenhum nome de cliente vai.'], 'o que vai à DMS aparece antes');
    await botao(d, 'Avisar').click();
    await feito(page, d, 'Avisado. Se a DMS precisar de mais, fala com você.');
    foiUm('dms', { versao: 12 }, 'avisar a DMS leva só a versão');
    await como('DMS avisada');
    await naoTem(botao(main, 'Avisar a DMS'), 'e o botão sai');

    d = await dialogo(page, main, 'Mandar ao advogado', 'Mandar ao advogado');
    ok((await d.locator('#caso-advogado').inputValue()) === C('DMS avisada').aoAdvogado, 'o texto ao advogado vem escrito');
    await d.locator('#caso-advogado').fill('Doutor, preciso decidir até amanhã.');
    await d.locator('#caso-advogado-pin').fill(PIN);
    for (const errado of ['enviar', 'enviar 2', 'apagar 1']) {
      await escrever(d, 'caso-advogado-enviar', errado);
      await desligado(botao(d, 'Mandar'), `"${errado}" não manda o caso nº 1`);
    }
    await escrever(d, 'caso-advogado-enviar', 'enviar 1');
    await botao(d, 'Mandar').click();
    await feito(page, d, 'Mandado. O prazo continua contando.');
    foiUm('advogado', { versao: 12, porOnde: 'email', texto: 'Doutor, preciso decidir até amanhã.', escrito: 'enviar 1', pin: PIN }, 'o e-mail leva o texto, a frase e o PIN');
    await como('com o advogado');

    d = await dialogo(page, main, 'Corrigir o caso', 'Corrigir o caso');
    await desligado(botao(d, 'Guardar'), 'sem mudar nada, não há o que corrigir');
    await d.locator('#caso-soube-hora').fill('21:55');
    await mostra(d, ['O prazo passa a contar dessa hora.'], 'mudar a hora em que soube avisa que o prazo muda');
    await d.locator('#caso-foi-hora').fill('22:10');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Foi antes de a loja saber.', 'Confira os campos marcados.'], 'o que houve não vem depois de a loja saber');
    await d.locator('#caso-foi-hora').fill('21:40');
    await d.locator('#caso-usava').selectOption('ninguem');
    await mostra(d, ['Sem essa pessoa, os passos dela saem da lista.'], 'tirar quem usava avisa o que muda');
    await d.locator('#caso-whatsapp').selectOption('nao_sei');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado. O que estava antes continua no registro.');
    const { fatos } = C('com o advogado');
    foiUm(
      'corrigir',
      { versao: 12, foiDia: ONTEM, foiHora: '21:40', soubeDia: ONTEM, soubeHora: '21:55', descricao: fatos.descricao, usavaId: null, equipamentoId: fatos.equipamentoId, whatsappNele: null, dados: [], quantas: null },
      'corrigir leva os fatos inteiros, e o que ninguém sabe vai em branco',
    );
    await como('corrigido');

    d = await dialogo(page, main, 'Já avisei', 'Já avisei');
    await desligado(botao(d, 'Guardar'), 'sem marcar quem, não guarda: o registro não se apaga');
    await d.locator('#caso-avisei-pessoas').check();
    await d.locator('#caso-avisei-dia').fill(ANTES_DE_SABER);
    await mostra(d, ['De quando a loja soube até hoje.'], 'antes de saber não vale');
    await d.locator('#caso-avisei-dia').fill(R.hoje);
    await escrever(d, 'caso-avisei-receberam', '1.167');
    await d.locator('#caso-avisei-por-onde').selectOption('whatsapp');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado. Falta marcar a ANPD.');
    foiUm('avisei', { versao: '13', pessoas: 'true', anpd: 'false', dia: R.hoje, receberam: '1167', porOnde: 'whatsapp' }, 'as pessoas, com quantas receberam');
    await como('pessoas avisadas');
    d = await dialogo(page, main, 'Já avisei', 'Já avisei');
    await naoTem(d.locator('#caso-avisei-pessoas'), 'quem já foi avisado não aparece de novo');
    ok(await d.locator('#caso-avisei-anpd').isChecked(), 'e a ANPD, a única que falta, já vem marcada');
    await escrever(d, 'caso-avisei-numero', '2027.000123');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado. Agora conto o prazo para completar.');
    foiUm('avisei', { versao: '14', pessoas: 'false', anpd: 'true', dia: R.hoje, numero: '2027.000123' }, 'a ANPD, com o número que ela deu');
    await como('ANPD avisada');

    d = await dialogo(page, main, 'Já disse à ANPD', 'Já disse à ANPD');
    await d.locator('#caso-declarei-dia').fill(ONTEM);
    await mostra(d, ['Do dia do aviso às pessoas até hoje.'], 'a declaração vem depois do aviso');
    await d.locator('#caso-declarei-dia').fill(R.hoje);
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com o dia.');
    foiUm('declarei', { versao: '15', dia: R.hoje }, 'a declaração vai com o dia');
    await como('declarado');
    d = await dialogo(page, main, 'Já completei', 'Já completei');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com o dia.');
    foiUm('completei', { versao: 16, dia: R.hoje }, 'completar, também');
    await como('guardado');
    for (const sai of ['Já avisei', 'Não vou avisar', 'Já disse à ANPD', 'Já completei']) await naoTem(botao(main, sai), `guardado, "${sai}" sai`);

    await baixa(page, () => botao(main, 'Baixar o registro').click(), 'registro-caso-1.pdf', 'o registro baixa com o número do caso');
    for (const [rotulo, nome] of [['O boletim', 'boletim-caso-1.pdf'], ['A prova do aviso', 'prova-do-aviso-caso-1.pdf'], ['O comprovante da ANPD', 'comprovante-anpd-caso-1.pdf']])
      await baixa(page, () => main.getByRole('button', { name: new RegExp(`^Baixar: ${rotulo}`) }).click(), nome, `${rotulo.toLowerCase()} baixa com o número do caso`);
    S.falhas[REGISTRO] = 1;
    await botao(main, 'Baixar o registro').click();
    ok(await avisou(page, 'Não consegui baixar o registro agora. Tente de novo.'), 'o registro que não baixou diz que não baixou');
  });

  // ── o que não saiu, o que outra pessoa já fez ──
  await parte('o aviso à DMS que não saiu', () => abrir(W, { S: servidor({ visao: { [ID.aparelho]: 'respondido' }, passos: { dms: ['dms · não saiu', 'respondido'] } }), caminho: noCaso(ID.aparelho) }), async ({ S, page, main }) => {
    let d = await dialogo(page, main, 'Avisar a DMS', 'Avisar a DMS');
    await botao(d, 'Avisar').click();
    await mostra(d, ['O aviso não saiu. Tente de novo daqui a pouco.'], 'o aviso que não saiu diz que não saiu');
    S.passos.dms = ['dms · não sei', 'respondido'];
    await botao(d, 'Avisar').click();
    await feito(page, d, 'Não sei se o aviso saiu. Pode avisar de novo: a DMS junta pelo número do caso.');
    S.recusas[doCaso('dms')] = [R['recusa · mudou']];
    d = await dialogo(page, main, 'Avisar a DMS', 'Avisar a DMS');
    const antes = S.pedidos.length;
    await botao(d, 'Avisar').click();
    await feito(page, d, R['recusa · mudou'].message);
    ok(await ate(() => S.pedidos.slice(antes).some((x) => x === `GET /dados-da-loja/casos/${ID.aparelho}`)), 'outra pessoa mudou o caso: a tela lê de novo');
  });
  await parte('o e-mail ao advogado que não saiu', () => abrir(W, { caminho: noCaso(ID.aparelho) }), async ({ S, page, main }) => {
    const rota = doCaso('advogado');
    S.recusas[rota] = [R['recusa · PIN errado'], R['recusa · e-mail desligado'], R['recusa · envio em curso']];
    S.passos.advogado = ['advogado · não saiu', 'aberto, com quem ajuda'];
    let d = await dialogo(page, main, 'Mandar ao advogado', 'Mandar ao advogado');
    await escrever(d, 'caso-advogado-enviar', 'enviar 1');
    const mandar = async () => {
      await d.locator('#caso-advogado-pin').fill(PIN);
      await botao(d, 'Mandar').click();
    };
    for (const nome of ['PIN errado', 'e-mail desligado', 'envio em curso']) {
      await mandar();
      await mostra(d, [R[`recusa · ${nome}`].message], `a recusa fica no diálogo: ${nome}`);
      ok(await ate(async () => (await d.locator('#caso-advogado-pin').inputValue()) === '', 3000), 'e o PIN sai do campo');
    }
    await mandar();
    await mostra(d, ['O e-mail não saiu, e nada chegou ao advogado. Tente de novo, ou ligue para ele.'], 'o e-mail que não saiu diz que não saiu');
    S.passos.advogado = ['advogado · não sei', 'aberto, com quem ajuda'];
    await mandar();
    await feito(page, d, 'Não sei se o e-mail saiu. Confira com ele antes de mandar de novo.');

    // pelo WhatsApp de quem está na tela: sem PIN, porque quem manda é a pessoa
    await page.evaluate(() => {
      window.open = () => (window.aberta = { location: {}, close: () => void (window.fechou = true) });
    });
    const link = () => page.evaluate(() => window.aberta?.location.href ?? null);
    S.passos.advogado = ['advogado · aberto', 'aberto, com quem ajuda'];
    d = await dialogo(page, main, 'Mandar ao advogado', 'Mandar ao advogado');
    await escolher(d, 'Pelo seu WhatsApp');
    await naoTem(d.locator('#caso-advogado-pin'), 'pelo WhatsApp, o Regem não manda nada: não pede o PIN');
    await botao(d, 'Abrir o WhatsApp').click();
    await feito(page, d, 'A conversa abriu com o texto escrito. Falta você mandar.');
    foi(envios(S, rota).at(-1), { versao: 1, porOnde: 'whatsapp', texto: C('aberto, com quem ajuda').aoAdvogado }, 'vai o texto, sem PIN nem frase');
    foi(await link(), R['advogado · aberto'].link, 'a conversa abre com o texto');
    S.passos.advogado = ['advogado · aberto, sem os rascunhos', 'aberto, com quem ajuda'];
    d = await dialogo(page, main, 'Mandar ao advogado', 'Mandar ao advogado');
    await escolher(d, 'Pelo seu WhatsApp');
    await botao(d, 'Abrir o WhatsApp').click();
    await feito(page, d, 'A conversa abriu com o texto. Os rascunhos não couberam: copie em "Ver os rascunhos" e cole lá.');
    S.falhas[rota] = 1;
    d = await dialogo(page, main, 'Mandar ao advogado', 'Mandar ao advogado');
    await escolher(d, 'Pelo seu WhatsApp');
    await botao(d, 'Abrir o WhatsApp').click();
    await mostra(d, [SEM_RESPOSTA], 'sem resposta, a conversa não abre');
    ok(await ate(() => page.evaluate(() => !!window.fechou), 3000), 'e a janela em branco fecha');
  });
  await parte('sem o contato do advogado', () => abrir(W, { S: servidor({ visao: { [ID.aparelho]: 'aberto' }, advogado: 'advogado · vazio', falhas: { [CONTATO]: 1 } }), caminho: noCaso(ID.aparelho) }), async ({ S, page, main }) => {
    let d = await dialogo(page, main, 'Mandar ao advogado', 'Quem ajuda a decidir');
    await mostra(d, ['Não foi possível carregar o contato.'], 'o contato que não carregou não vira contato em branco');
    await botao(d, 'Tentar de novo').click();
    await mostra(d, ['Escreva antes para quem o caso vai.', 'É o mesmo contato usado em Vencimentos.'], 'sem o contato, a tela pede ele antes');
    await d.locator('#dados-advogado-pin').fill(PIN);
    await desligado(botao(d, 'Guardar'), 'sem escrever nada, não guarda');
    await escrever(d, 'dados-advogado-nome', 'Dr. Reis');
    await botao(d, 'Guardar').click();
    await mostra(d, ['Escreva o WhatsApp ou o e-mail.'], 'o nome sozinho não basta');
    await escrever(d, 'dados-advogado-whatsapp', '(11) 90000-0021');
    await escrever(d, 'dados-advogado-email', 'reis@exemplo.test');
    await botao(d, 'Guardar').click();
    ok(await avisou(page, 'Contato guardado.'), 'o contato guardado');
    foi(envios(S, MUDAR_CONTATO), [{ escritorio: 'Dr. Reis', whatsapp: '(11) 90000-0021', email: 'reis@exemplo.test', visto: R['advogado · vazio'].visto, pin: PIN }], 'o contato vai com o que a pessoa viu antes e o PIN');
    d = painel(page, 'Mandar ao advogado');
    await mostra(d, ['Vai para Dr. Reis, com os rascunhos embaixo.'], 'e o texto ao advogado abre em seguida');
  });
  await parte('não avisar, e avisar depois', () => abrir(W, { caminho: noCaso(ID.outro) }), async ({ S, page, main }) => {
    await mostra(main, textosDoCaso(C('outro')), 'o dado exposto');
    let d = await dialogo(page, main, 'Não vou avisar', 'Não vou avisar');
    await d.locator('#caso-nao-avisar-pin').fill(PIN);
    await desligado(botao(d, 'Guardar'), 'não avisar pede o motivo');
    await escrever(d, 'caso-nao-avisar', 'Curto');
    await mostra(d, ['Escreva um pouco mais.'], 'e um motivo de verdade');
    await escrever(d, 'caso-nao-avisar', 'Só tinha nomes de produtos.');
    await escrever(d, 'caso-nao-avisar-quem', 'Dr. Reis');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado por 5 anos.');
    foi(envios(S, doCaso('nao-avisar')), [{ versao: 1, motivo: 'Só tinha nomes de produtos.', quemAjudou: 'Dr. Reis', pin: PIN }], 'a decisão vai com o motivo, quem ajudou e o PIN');
    await mostra(main, textosDoCaso(C('outro, não avisar')), 'a decisão fica no caso');
    d = await dialogo(page, main, 'Já avisei', 'Já avisei');
    await d.locator('#caso-avisei-pessoas').check();
    await d.locator('#caso-avisei-anpd').check();
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado. Agora conto o prazo para completar.');
    foi(envios(S, doCaso('avisei')), [{ versao: '2', pessoas: 'true', anpd: 'true', dia: R.hoje }], 'quem mudou de ideia avisa depois');
    await mostra(main, textosDoCaso(C('outro, avisou depois')), 'e o caso volta a contar o prazo');
  });
  await parte('os rascunhos', () => abrir(W, { caminho: noCaso(ID.aparelho) }), async ({ page, main }) => {
    const { rascunhos } = C('aberto, com quem ajuda');
    await guardarOCopiado(page);
    const d = await dialogo(page, main, 'Ver os rascunhos', 'Os rascunhos');
    await mostra(d, ['O Regem não manda a ninguém: quem manda é você, depois de ler com o advogado.', 'Este se preenche no site da ANPD'], 'o Regem não manda a ninguém');
    for (const r of rascunhos) ok((await d.locator(`#caso-rascunho-${r.id}`).inputValue()) === r.texto, `o rascunho ${r.para.toLowerCase()}, como o servidor escreveu`);
    await botao(d, `Copiar este: ${rascunhos[0].para}`).click();
    ok(await avisou(page, 'Texto copiado.'), 'um deles copiado');
    ok((await page.evaluate(() => window.copiado)) === rascunhos[0].texto, 'com o texto inteiro');
    await botao(d, 'Copiar todos').click();
    ok(await avisou(page, 'Textos copiados.'), 'todos copiados');
    ok((await page.evaluate(() => window.copiado)) === rascunhos.map((r) => `${r.para}\n\n${r.texto}`).join('\n\n\n'), 'um embaixo do outro, cada um com o nome');
    await baixa(page, () => botao(d, 'Baixar').click(), 'rascunhos-caso-1.txt', 'e baixados num arquivo');
  });
  await parte('o computador do servidor', () => abrir(W, { S: servidor({ recusas: { [doCaso('aparelho')]: [R['recusa · escreva o nome']] } }), caminho: noCaso(ID.servidor) }), async ({ S, page, main }) => {
    await semNada(main, ['Bloquear o chip'], 'computador não tem chip para bloquear');
    const d = await dialogo(page, main, 'Desligar: Desligar o aparelho da loja', 'Desligar o aparelho da loja');
    await desligado(botao(d, 'Desligar'), 'o servidor não se desliga com um toque só');
    await escrever(d, 'caso-desligar-nome', 'Servidor');
    await desligado(botao(d, 'Desligar'), 'nem com o nome pela metade');
    await escrever(d, 'caso-desligar-nome', 'servidor  norte');
    await botao(d, 'Desligar').click();
    await mostra(d, [R['recusa · escreva o nome'].message], 'se o servidor recusa o nome, a frase fica no diálogo');
    await botao(d, 'Desligar').click();
    await feito(page, d, 'Pronto. O aparelho está desligado do Regem.');
    foi(envios(S, doCaso('aparelho')), Array(2).fill({ versao: 1, nome: 'servidor  norte' }), 'desligar o servidor leva o nome escrito');
    ok((await botao(main, 'Dizer: Conversas do WhatsApp').count()) === 1, 'o que falta dizer do WhatsApp');
    await dialogo(page, main, 'Dizer: Conversas do WhatsApp', 'Corrigir o caso');
  });

  // ── abrir um caso ──
  await parte('sumiu um celular', () => abrir(W, { S: servidor({ casos: R['casos · nenhum'], visao: {}, advogado: 'advogado · vazio', falhas: { [ABRIR]: 1 } }), caminho: EM_VAZOU }), async ({ S, page, main }) => {
    await mostra(main, ['Nenhum caso até agora', 'Os passos aparecem na hora.'], 'nenhum caso ainda');
    const g = await dialogo(page, main, 'Sumiu ou vazou alguma coisa', 'Sumiu ou vazou');
    await botao(g, 'Ver os passos').click();
    await mostra(g, ['Escolha a loja.', 'Diga o que houve.', 'Confira os campos marcados.'], 'a loja e o que houve são da pessoa');
    foi(envios(S, ABRIR), [], 'com um campo marcado, nada vai ao servidor');
    await g.locator('#caso-loja').selectOption(NORTE.id);
    await escolher(g, 'Celular, tablet ou computador da loja');
    await semNada(g, ['Escolha a loja.', 'Diga o que houve.'], 'o que foi respondido sai do recado');
    const { equipe, aparelhos } = R['opcoes · norte'];
    const [nilo, celular] = [equipe.find((p) => p.nome === 'Nilo Ramos'), aparelhos.find((a) => a.tipo === 'salao')];
    await g.locator('#caso-aparelho').selectOption('celular');
    await g.locator('#caso-como').selectOption('furtado');
    await g.locator('#caso-usava').selectOption(nilo.id);
    await g.locator('#caso-equipamento').selectOption(celular.id);
    await g.locator('#caso-whatsapp').selectOption('sim');
    ok((await g.locator('#caso-soube-dia').inputValue()) === R.hoje && (await g.locator('#caso-soube-hora').inputValue()) === R['opcoes · norte'].hora, 'a hora em que soube já vem com a de agora da loja');
    await g.locator('#caso-soube-dia').fill(ONTEM);
    await g.locator('#caso-soube-hora').fill('22:05');
    await g.locator('#caso-foi-dia').fill(ONTEM);
    await botao(g, 'Ver os passos').click();
    await mostra(g, ['Diga o dia e a hora, ou deixe os dois em branco.'], 'o dia sem a hora');
    await g.locator('#caso-foi-hora').fill('21:50');
    await botao(g, 'Ver os passos').click();
    await mostra(g, [SEM_RESPOSTA], 'sem resposta, a tela diz para tocar de novo');
    S.casos = R.casos;
    await botao(g, 'Ver os passos').click();
    await feito(page, g, 'Os passos estão abertos.');
    const [um, dois] = envios(S, ABRIR);
    foi(
      semChave(um),
      { lojaId: NORTE.id, oQue: 'aparelho', soubeDia: ONTEM, soubeHora: '22:05', foiDia: ONTEM, foiHora: '21:50', aparelho: 'celular', como: 'furtado', usavaId: nilo.id, equipamentoId: celular.id, whatsappNele: true },
      'o caso vai campo a campo',
    );
    ok(new RegExp(`^${UUID.source}$`).test(um.chave), 'com a chave do formulário');
    foi(dois, um, 'e o toque repetido leva a mesma chave: não abre outro caso');
    await mostra(main, textosDoCaso(C('aberto')), 'os passos aparecem na hora');
  });
  for (const [oQue, rotulo, mexe, vai, nasce] of [
    ['whatsapp', 'WhatsApp da loja clonado', async () => {}, {}, 'whatsapp'],
    [
      'pessoa_errada',
      'Dado mandado à pessoa errada',
      async (g) => {
        await g.locator('#caso-dado-clientes').check();
        await g.locator('#caso-dado-equipe').check();
        await g.locator('#caso-dado-equipe').uncheck();
        await g.locator('#caso-dado-notas').check();
        await escrever(g, 'caso-quantas', '40');
      },
      { dados: ['clientes', 'notas'], quantas: 40 },
      'errada',
    ],
    ['outro', 'Outra coisa', (g) => escrever(g, 'caso-descricao', ' A planilha ficou aberta na internet. '), { descricao: 'A planilha ficou aberta na internet.' }, 'outro'],
  ])
    await parte(`abrir: ${rotulo.toLowerCase()}`, () => abrir(W, { caminho: EM_VAZOU }), async ({ S, page, main }) => {
      const g = await dialogo(page, main, 'Sumiu ou vazou alguma coisa', 'Sumiu ou vazou');
      await g.locator('#caso-loja').selectOption(CENTRO.id);
      await escolher(g, rotulo);
      await naoTem(g.locator('#caso-usava'), 'sem aparelho, ninguém pergunta quem usava');
      await mexe(g);
      await botao(g, 'Ver os passos').click();
      await feito(page, g, 'Os passos estão abertos.');
      const { hoje, hora } = R['opcoes · centro'];
      foi(envios(S, ABRIR).map(semChave), [{ lojaId: CENTRO.id, oQue, soubeDia: hoje, soubeHora: hora, ...vai }], 'vai só o que cabe no que houve');
      await mostra(main, textosDoCaso(C(nasce)), 'e os passos são os dele');
    });
  await parte('abrir um caso que já existe, e quem saiu da loja', () => abrir(W, { S: servidor({ recusas: { [ABRIR]: [R['recusa · quem usava saiu'], R['recusa · chave usada']] } }), caminho: EM_VAZOU }), async ({ S, page, main }) => {
    const g = await dialogo(page, main, 'Sumiu ou vazou alguma coisa', 'Sumiu ou vazou');
    await g.locator('#caso-loja').selectOption(NORTE.id);
    await escolher(g, 'Celular, tablet ou computador da loja');
    await g.locator('#caso-aparelho').selectOption('celular');
    await g.locator('#caso-como').selectOption('perdido');
    await g.locator('#caso-usava').selectOption(R['opcoes · norte'].equipe[0].id);
    const antes = lidas(S, OPCOES);
    await botao(g, 'Ver os passos').click();
    await mostra(g, [R['recusa · quem usava saiu'].message], 'quem usava saiu da loja no meio: a frase fica na gaveta');
    ok(await ate(() => lidas(S, OPCOES) === antes + 1), 'e a lista da equipe é lida de novo');
    ok((await g.locator('#caso-como').inputValue()) === 'perdido', 'com o resto do que foi escrito no lugar');
    await g.locator('#caso-usava').selectOption('ninguem');
    await botao(g, 'Ver os passos').click();
    await feito(page, g, R['recusa · chave usada'].message);
    ok(!('usavaId' in envios(S, ABRIR).at(-1)), 'ninguém, ou não sei: o campo não vai');
  });

  // ── a lista dos casos ──
  await parte('os casos que não carregaram', () => abrir(W, { S: servidor({ falhas: { [CASOS]: 1, [CASO]: 1 } }), caminho: noCaso(ID.aparelho) }), async ({ main }) => {
    await mostra(main, ['Não foi possível carregar os casos.'], 'a lista que não carregou diz que não carregou');
    await semNada(main, ['Nenhum caso até agora'], 'e não vira "nenhum caso"');
    ok(await ate(async () => (await botao(main, 'Tentar de novo').count()) === 2), 'a lista e o caso se tentam de novo, cada um por si');
    await botao(main, 'Tentar de novo').last().click();
    await mostra(main, textosDoCaso(C('aberto, com quem ajuda')), 'o caso abre mesmo sem a lista');
    await botao(main, 'Tentar de novo').first().click();
    ok(await ate(() => nosCasos(main, 'WhatsApp clonado').isVisible()), 'e a lista, depois');
  });
  const muitos = { ...R.casos, casos: [...R.casos.casos, ...R.casos.casos.slice(0, 2).map((c, i) => ({ ...c, id: `00000000-0000-4000-9000-00000000000${i}`, titulo: `Outro caso ${i + 1}` }))] };
  await parte('muitos casos, e o trocado no meio', () => abrir(W, { S: servidor({ casos: muitos }), caminho: noCaso(ID.aparelho) }), async ({ S, main }) => {
    await mostra(main, [C('aberto').cabeca], 'o caso do endereço');
    const lista = main.getByRole('group', { name: 'Casos', exact: true });
    // O caso e a lista se leem cada um por si: a contagem espera a lista chegar.
    ok(await ate(async () => (await lista.getByRole('button').count()) === 7), 'seis casos, e "Ver todos"');
    await botao(lista, 'Ver todos (8)').click();
    await mostra(lista, ['Outro caso 1', 'Outro caso 2'], 'ver todos traz os outros');
    const soltar = segurar(S, CASO);
    await nosCasos(main, 'WhatsApp clonado').click();
    await ate(() => S.pedidos.includes(`GET /dados-da-loja/casos/${ID.whatsapp}`));
    await nosCasos(main, 'Dado com a pessoa errada').click();
    await mostra(main, textosDoCaso(C('errada')), 'o último caso escolhido vale');
    soltar();
    await dormir(400);
    ok((await main.locator('#caso-titulo').textContent()) === C('errada').titulo, 'a resposta atrasada não troca o caso');
  });
  await parte('o caso que não é daqui', () => abrir(W, { S: servidor({ visao: {} }), caminho: noCaso(ID.aparelho) }), async (t) => {
    await mostra(t.main, [R['recusa · caso não encontrado'].message], 'o caso que não existe diz que não existe');
    await naoTem(botao(t.main, 'Tentar de novo'), 'e não adianta tentar de novo');
    await ir(t, EM_VAZOU, { recusas: { [CASOS]: [R['recusa · só da loja']] } });
    await mostra(t.main, ['Os casos são da loja', 'O suporte da DMS não vê nem mexe.'], 'quem é de fora da loja não vê');
  });

  // ── a gerência ──
  await parte('o caso, para a gerência', () => abrir(W, { S: servidor({ nivel: 'gerente' }), caminho: noCaso(ID.gerente) }), async (t) => {
    const { S, page, main } = t;
    const como = (nome) => mostra(main, textosDoCaso(C(nome)), `a gerência, ${nome}`);
    await como('gerente');
    ok(!/rascunho|1\.204|ANPD|advogado|Precisa avisar/i.test(JSON.stringify(C('gerente'))), 'o servidor não manda à gerência a lista dos dados, os prazos, a decisão nem os rascunhos');
    await semNada(main, ['Os prazos', 'Precisa avisar?', 'Mandar ao advogado', 'Ver os rascunhos', 'Baixar o registro'], 'e a tela não tem nenhum deles');
    await naoTem(botao(main, 'Perdi o celular: Tirar o Regem do aparelho'), 'tirar o Regem do aparelho de outra pessoa fica com o presidente');
    let d = await dialogo(page, main, 'Desligar: Desligar o aparelho da loja', 'Desligar o aparelho da loja');
    await botao(d, 'Desligar').click();
    await feito(page, d, 'Pronto. O aparelho está desligado do Regem.');
    await como('gerente, aparelho desligado');
    d = await dialogo(page, main, 'Já fiz: Fazer o boletim de ocorrência', 'Fazer o boletim de ocorrência');
    await botao(d, 'Guardar').click();
    await feito(page, d, 'Guardado, com a hora.');
    foi(envios(S, doCaso('passo')).at(-1), { versao: '2', passo: 'boletim', dia: R.hoje, hora: '09:20' }, 'o boletim sem número também vale');
    await como('gerente, boletim feito');

    await ir(t, EM_VAZOU, { opcoes: { [CENTRO.id]: 'gerente, o presidente recebe' } });
    d = await dialogo(page, main, 'Sumiu ou vazou alguma coisa', 'Sumiu ou vazou');
    await naoTem(d.locator('#caso-loja'), 'com uma loja só, ninguém pergunta qual');
    await mostra(d, ['O Mister avisa o presidente. Se ele estiver no horário de ficar quieto, só depois dele: ligue para ele também.'], 'quando o presidente recebe, a tela diz até onde vai');
    await escolher(d, 'Celular, tablet ou computador da loja');
    ok(/\(você\)/.test((await d.locator('#caso-usava option').nth(1).textContent()) ?? ''), 'quem está na tela vem na frente: é quem mais perde o próprio celular');
    await ir(t, EM_VAZOU, { casos: R['casos · gerente, sem loja'], visao: {} });
    await mostra(main, ['Escolha a sua loja no alto da tela para abrir ou ver os casos dela.'], 'sem loja escolhida, a tela pede a loja');
    await naoTem(botao(main, 'Sumiu ou vazou alguma coisa'), 'e não há caso para abrir');
  });
  await parte('quem perdeu o próprio celular', () => abrir(W, { S: servidor({ nivel: 'gerente' }), caminho: noCaso(ID.dela) }), async ({ S, page, main }) => {
    const d = await dialogo(page, main, 'Perdi o celular: Tirar o Regem do aparelho', 'Perdi o celular');
    await mostra(d, ['Você também sai daqui e entra de novo com a sua senha.'], 'encerrar o próprio aparelho avisa que sai daqui também');
    await botao(d, 'Encerrar agora').click();
    ok(await ate(() => new URL(page.url()).pathname === '/entrar', 15000), 'depois de encerrar, a tela vai para a entrada');
    ok(await ate(() => S.pedidos.some((x) => x.startsWith('POST /auth/logout'))), 'e a sessão daqui se encerra no servidor');
  });

  // ── os ajustes e Pedidos ──
  await parte('os ajustes das câmeras e do vazamento', () => abrir(W, { S: servidor({ ajustes: R['ajustes · sem advogado'], advogado: 'advogado · vazio', recusas: { [MUDAR_CONTATO]: [R['recusa · advogado mudou']] } }), caminho: NOS_AJUSTES }), async ({ S, page, main }) => {
    await mostra(main, ['Ninguém ainda', 'Desligado', 'Muda em Mister › Avisos e relatórios.'], 'sem advogado, e com o aviso desligado');
    const doContato = async (acao) => {
      const d = await dialogo(page, main, acao, 'Quem ajuda a decidir');
      await escrever(d, 'dados-advogado-nome', 'Dr. Reis');
      await escrever(d, 'dados-advogado-email', 'reis@exemplo.test');
      await d.locator('#dados-advogado-pin').fill(PIN);
      await botao(d, 'Guardar').click();
      return d;
    };
    await feito(page, await doContato('Cadastrar'), R['recusa · advogado mudou'].message);
    await feito(page, await doContato('Cadastrar'), 'Contato guardado.');
    await mostra(main, ['Dr. Reis', 'Ver o contato'], 'o contato aparece nos ajustes');
    foi(envios(S, SALVAR), [], 'e não conta como alteração a salvar');

    await page.locator('#dados-ajustes-guardaImagemDias').selectOption('15');
    await page.locator('#dados-ajustes-perguntarMeses').selectOption('12');
    await main.getByRole('switch', { name: /Cuida das câmeras da loja dele/ }).click();
    await page.getByRole('button', { name: /^Salvar altera/ }).click();
    const d = painel(page, 'Salvar as alterações?');
    await mostra(d, ['Guardar as imagens por: 15 dias', 'Perguntar de novo a cada: 12 meses', 'O Regem não mexe no gravador.'], 'salvar mostra o que muda');
    await botao(d, 'Salvar').click();
    await feito(page, d, 'Ajustes salvos.');
    const { versao, gerenteCameras } = R['ajustes · sem advogado'];
    foi(envios(S, SALVAR), [{ versao, guardaImagemDias: 15, perguntarMeses: 12, gerenteCameras: !gerenteCameras }], 'vai só o que mudou');
    foi(lidas(S, AJUSTES), 1, 'e a tela não precisa ler tudo de novo');
  });
  await parte('dos pedidos ao caso', () => abrir(W), async (t) => {
    const { S, page, main } = t;
    const doCelular = R.lista.casos.pede.find((c) => c.id === ID.aparelho);
    await botao(main, `Ver o caso: ${doCelular.nome}`).first().click();
    await mostra(main, textosDoCaso(C('aberto, com quem ajuda')), 'ver o caso abre o caso');
    await naParte(page, 'Pedidos').click();
    await botao(main, 'Vazou alguma coisa').first().click();
    await painel(page, 'Sumiu ou vazou').waitFor({ state: 'visible', timeout: 8000 });
    ok(true, '"Vazou alguma coisa" já abre a gaveta');
    await ir(t, TELA, { lista: { ...R.lista, contagem: Object.fromEntries(Object.keys(R.lista.contagem).map((k) => [k, 0])), itens: [], pede: [], total: 0 } });
    await mostra(main, [R.lista.casos.faixa.titulo, 'Ninguém pediu nada até agora.'], 'sem nenhum pedido, o caso continua à vista');
    ok(!S.desconhecidos.length, 'nada fora das rotas');
  });
  await parte('da parte da gerência ao caso e às câmeras', () => abrir(W, { S: servidor({ nivel: 'gerente', lista: R['lista · gerente, câmeras para acertar'] }) }), async (t) => {
    const { S, page, main } = t;
    const [acerto] = R['lista · gerente, câmeras para acertar'].cameras;
    const d = await dialogo(page, main, doAcerto(acerto), acerto.titulo);
    const antes = lidas(S, 'GET /dados-da-loja/pedidos');
    await botao(d, 'Guardar').click();
    await feito(page, d, GUARDADO);
    const { tipo, alvo } = acerto.acerto;
    foi(envios(S, ACERTO), [{ lojaId: CENTRO.id, tipo, ...(alvo ? { alvo } : {}), feitoEm: R.hoje }], 'o acerto se faz dali mesmo');
    ok(await ate(() => lidas(S, 'GET /dados-da-loja/pedidos') === antes + 1), 'e a parte dela é lida de novo');
    await ir(t, TELA, { lista: R['lista · gerente, câmeras sem resposta'], cameras: { [CENTRO.id]: 'gerente, ninguém respondeu' } });
    const [semResposta] = R['lista · gerente, câmeras sem resposta'].cameras;
    await botao(main, doAcerto(semResposta)).click();
    await mostra(main, textosDasCameras(L('gerente, ninguém respondeu')), 'sem resposta sobre as câmeras, o botão leva a Câmeras');
    await ir(t, TELA);
    const [caso] = R['lista · gerente'].casos;
    await botao(main, `Ver os passos: ${caso.nome}`).first().click();
    ok(await ate(() => S.pedidos.includes(`GET /dados-da-loja/casos/${caso.id}`)), '"Ver os passos" abre o caso dela');
  });
}
