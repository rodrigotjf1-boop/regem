// Roteiro de tela — O QUE OS OUTROS SISTEMAS VIRAM CHEGA AO MISTER (AG5, mig 671 — `mockups/regem-mister-para-voce.html`): o Orzuni, o GoGeM, o
// RegeMBoard e o RegemCast mandam o fato, e o Mister conta à pessoa. Não há tela nova: o aviso é um cartão de "Para você", e a permissão é de Aplicativos
// conectados. O console da DMS ganha as recusas, só contadas.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR (V47, ERR-1919), gravadas pelas specs com Postgres e GRAVAR_RESPOSTAS=1: os cartões pela `mister-pecas-pg.spec.ts`
// (`sugestoes-de-fora-para-voce-respostas.json`) e o resto pela `sugestoes-de-fora-pg.spec.ts` (`sugestoes-de-fora-respostas.json`).
//
//  • Em cada largura, com CADA peça ABERTA: os quatro cartões, "De onde veio", "Quando eu volto a falar disto?", a resposta com o link do RegemCast, os
//    nomes mais compridos, a lista e a gaveta de Aplicativos conectados com "Envia ao Regem", o diálogo de parar, e o console com recusas — sem barra
//    para o lado, nada vazando nem esmagado.
//  • Numa largura: o corpo de cada toque; o que foi feito aparece em "Feitas"; "Agora não"; parar de receber manda SÓ esta permissão, e o aplicativo segue
//    ligado; a recusa do servidor deixa o diálogo aberto; o console sem nenhuma recusa, com a chave desligada e com a falha, que se tenta de novo.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso } from './comum.mjs';
import { doServidor, envios, palco, quemAtende } from './aplicativos-palco.mjs';
import { alerta, avisou, botao, painel, relogioEm, semAvisos, sumiu } from './medidas.mjs';
import { R as DO_QUADRO } from './mister-quadro-e-perfil-simulado.mjs';

const ler = (arquivo) => JSON.parse(readFileSync(new URL(`./${arquivo}`, import.meta.url), 'utf8'));
const P = ler('sugestoes-de-fora-para-voce-respostas.json');
const R = ler('sugestoes-de-fora-respostas.json');

const LISTA = 'GET /mister/para-voce';
const TOCAR = 'POST /mister/para-voce/itens/aviso%3A:id/tocar';
const AGORA_NAO = 'POST /mister/para-voce/itens/aviso%3A:id/agora-nao';
const DETALHE = 'GET /mister/para-voce/itens/aviso%3A:id';
const CONECTADOS = 'GET /aplicativos-conectados';
const PARAR = 'POST /aplicativos-conectados/:id/parar-de-receber';
const RECUSADAS = 'GET /distribuicao/integracoes/sugestoes-recusadas';
const DE_DENTRO = { status: 500, corpo: { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' } };

const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Paula Presidente', sub: 'c1', colaboradorId: 'c1', perm: { loja: { ver: true, editar: true } } },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Gerente', sub: 'c2', colaboradorId: 'c2', perm: {} },
};
const servidor = (campos = {}) => ({ ...doServidor(), quem: 'presidente', hora: P['lista · presidente'].lidoEm, lista: P['lista · presidente'], aplicativos: R['aplicativos · ligados'], recusadas: R['console · as que houve'], ...campos });

const atender = quemAtende({
  respostas: { ...P, ...R },
  raiz: ['/mister/para-voce', '/aplicativos-conectados', '/distribuicao/integracoes/sugestoes-recusadas'],
  deSempre: {
    [LISTA]: (S, { consulta }) => (consulta.get('situacao') === 'feita' ? P['lista · gerente, o que foi feito'] : S.lista),
    'GET /mister/para-voce/contagem': (S) => ({ espera: S.lista.contagens.espera }),
    'GET /mister/para-voce/areas': () => DO_QUADRO['quadro · todas'],
    'GET /mister/para-voce/faz': () => DO_QUADRO.faz,
    [DETALHE]: () => P['de onde veio · item'],
    [CONECTADOS]: (S) => S.aplicativos,
    [RECUSADAS]: (S) => S.recusadas,
  },
  daParte: [TOCAR, AGORA_NAO, PARAR],
  doApp: {
    'GET /modulos/meus': () => ({ mister: true }),
    'GET /unidades': (S) => S.lista.lojas.map((l, i) => ({ ...l, tipo: i ? 'filial' : 'matriz' })),
    'GET /mister/whatsapp': () => DO_QUADRO['whatsapp · ligado'],
    'GET /mister/avisos/abertos': () => ({ avisos: [] }),
    'GET /distribuicao/me': () => ({ sub: 'u1', nome: 'Diretoria do Teste', perfil: 'diretoria' }),
  },
  // As outras peças do Mister e do app têm os roteiros delas; a porta da IA do dono nasce fechada.
  semRota: (rota) => (rota === 'GET /ia-do-dono' ? { status: 404, corpo: { statusCode: 404, code: 'NAO_EXISTE', message: 'Não encontrado.' } } : rota.startsWith('GET /mister') ? DE_DENTRO : undefined),
});

const DE = Object.fromEntries(P['lista · presidente'].itens.map((c) => [c.tipo, c]));
const ids = (c) => c.id.split(':')[1];
/** Os mesmos cartões, com os nomes mais compridos que cabem num fato de fora (40 letras no aparelho, 60 no item e na campanha) e uma loja de nome grande. */
const compridos = (v) =>
  JSON.parse(
    JSON.stringify(v)
      .replaceAll('Totem 3', 'Totem de autoatendimento da entrada nova')
      .replaceAll('TV do balcão', 'TV do cardápio do balcão de atendimento')
      .replaceAll('Batata grande', 'Hambúrguer artesanal duplo com queijo, bacon e molho da casa')
      .replaceAll('Saudade do seu lanche', 'Saudade do seu lanche preferido na Praça de Alimentação Nova')
      .replaceAll('Loja Centro', 'Restaurante e Lanchonete Demonstração do Aeroporto Internacional'),
  );

export default async function roteiroDasSugestoesDeFora({ nav, base, ok, foto, larguras }) {
  const { abrir, fim, parte, abrirPainel, tirar, conferir, esc, mostra, semOTrecho, foi } = palco(
    { nav, base, ok, foto },
    {
      arquivo: 'sugestoes-de-fora.mjs', atender, pessoas: PESSOAS, servidor, caminho: '/mister', espera: '[data-cartao]',
      naPagina: async (page, S) => {
        await relogioEm(page.context(), Date.parse(S.hora) + 30_000);
        await page.context().addInitScript((jwt) => localStorage.setItem('regem_dist_token', jwt), tokenFalso({ escopo: 'distribuicao', perfil: 'diretoria', nome: 'Diretoria do Teste' }));
        // O desenho de fora do app não é desta prova.
        await page.route('https://cast.dmsregem.com/**', (r) => responder(r, {}));
      },
    },
  );
  const cartao = (main, c) => main.locator(`[data-cartao="${c.id}"]`);
  const CONEXOES = { caminho: '/integracoes', espera: 'button[aria-label^="Detalhes: Orzuni"]' };
  const comAsConexoes = (campos) => servidor({ hora: new Date(Date.parse(R['aplicativos · ligados'].aplicativos[0].acessos[0].criadoEm) + 60_000).toISOString(), ...campos });
  const detalhesDe = (page, qual) => page.locator(`button[aria-label^="Detalhes: ${qual}"]:visible`).first();
  const noConsole = async (page) => {
    await page.click('nav button:has-text("Integrações")');
    await page.waitForSelector('[data-sugestoes-recusadas]', { timeout: 20000 });
    await page.locator('[data-sugestoes-recusadas]').scrollIntoViewIfNeeded();
  };
  const CONSOLE = { caminho: '/distribuicao', espera: 'nav button:has-text("Integrações")' };

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const w of larguras) {
    await parte(async () => {
      const t = await abrir(w);
      const { page, main } = t;
      for (const [tipo, sistema] of [['campanha_espera', 'RegemCast'], ['item_fora_do_ar', 'Orzuni'], ['totem_parado', 'GoGeM'], ['tv_parada', 'RegeMBoard']]) {
        const c = DE[tipo];
        await mostra(cartao(main, c), [c.titulo, `Veio do ${sistema}, às 09h50.`, 'Se ninguém responder:', c.semResposta, ...c.botoes.map((b) => b.titulo), 'Agora não', 'Não me mande isso'], `${w}: o cartão do ${sistema}`);
      }
      await conferir(page, `${w}: os quatro cartões`, main, 'main');
      await tirar(page, w, 'para-voce', w < 700 ? 2300 : 1500);

      const veio = await abrirPainel(page, botao(cartao(main, DE.item_fora_do_ar), 'Ver de onde veio'), 'De onde veio', `${w}: de onde veio`, ['O Regem percebeu']);
      await esc(page, veio, null, `${w}: de onde veio`);
      const adiar = await abrirPainel(page, botao(cartao(main, DE.tv_parada), 'Agora não'), 'Quando eu volto a falar disto?', `${w}: agora não`, ['Amanhã de manhã', 'Não falar mais deste caso']);
      await esc(page, adiar, null, `${w}: agora não`);
      t.S.proximas[TOCAR] = ['tocou · campanha'];
      const la = await abrirPainel(page, cartao(main, DE.campanha_espera).getByRole('button', { name: /^Abrir o RegemCast/ }), 'O Mister respondeu', `${w}: a campanha`, ['A aprovação é lá, com o seu acesso do RegemCast.', 'Abrir o RegemCast']);
      await tirar(page, w, 'campanha');
      await esc(page, la, null, `${w}: a campanha`);
      await fim(t, `${w}: Para você`);
    });
    await parte(async () => {
      const t = await abrir(w, { S: servidor({ lista: compridos(P['lista · presidente']) }) });
      await mostra(t.main, ['Totem de autoatendimento da entrada nova'], `${w}: os nomes compridos`);
      await conferir(t.page, `${w}: os nomes compridos`, t.main, 'main');
      await fim(t, `${w}: os nomes compridos`);
    });
    await parte(async () => {
      const t = await abrir(w, { S: comAsConexoes(), ...CONEXOES });
      const { page, main } = t;
      await mostra(main, ['Envia avisos ao Mister'], `${w}: a lista diz quem envia avisos`);
      await conferir(page, `${w}: Aplicativos conectados`, main, 'main');
      const g = await abrirGaveta(page, 'Orzuni', w);
      await tirar(page, w, 'conectado', w < 700 ? 1100 : 900);
      await botao(g, 'Parar de receber os avisos').click();
      const d = alerta(page, 'Parar de receber os avisos');
      await mostra(d, ['O aplicativo continua ligado e recebendo o que já recebe.', 'Para voltar, o aplicativo pede de novo e você confirma com a senha.'], `${w}: o diálogo de parar`);
      await conferir(page, `${w}: o diálogo de parar`, d);
      await tirar(page, w, 'parar');
      await esc(page, d, g, `${w}: o diálogo de parar`);
      await esc(page, g, null, `${w}: a gaveta`);
      await fim(t, `${w}: Aplicativos conectados`);
    });
    await parte(async () => {
      const t = await abrir(w, { S: comAsConexoes(), ...CONSOLE });
      await noConsole(t.page);
      const secao = t.page.locator('[data-sugestoes-recusadas]');
      await mostra(secao, ['19 vezes', 'GoGeM', 'Totem parado', 'Falou de uma empresa ou de uma loja que não é a da ligação', '12 vezes', 'Assunto que o Regem não conhece'], `${w}: o console conta as recusas`);
      await naSecao(t.page, secao, `${w}: o console`);
      if ([375, 1280].includes(w)) await secao.screenshot({ path: foto(`console-${w}.png`) });
      await fim(t, `${w}: o console`);
    });
  }
  /** A gaveta de um aplicativo, com o bloco "Envia ao Regem" medido. */
  async function abrirGaveta(page, qual, w) {
    await detalhesDe(page, qual).click();
    const g = page.getByRole('dialog').first();
    await mostra(g, ['Envia ao Regem', 'Avisos para o Mister', 'Mandar ao Mister o que o aplicativo viu na loja e pede a sua decisão.', 'Parar de receber os avisos'], `${w}: a gaveta do ${qual}`);
    await g.locator('[data-avisos-ao-mister]').scrollIntoViewIfNeeded();
    await conferir(page, `${w}: a gaveta do ${qual}`, g);
    return g;
  }
  /** A aba Integrações do console tem tabelas de antes que rolam de propósito: aqui se mede só este bloco. */
  async function naSecao(page, secao, rotulo) {
    const fora = await secao.evaluate((s) => [s, ...s.querySelectorAll('*')].filter((e) => e.getClientRects().length && (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || e.getBoundingClientRect().right > window.innerWidth + 1)).map((e) => (e.textContent ?? '').trim().slice(0, 40)));
    ok(!fora.length, `${rotulo}: nada vaza nem sai da janela${fora.length ? ` (${fora.slice(0, 4).join(' | ')})` : ''}`);
  }

  // ─────────────────────────────────────────────── numa largura, o que cada coisa faz ─────────────
  const doGerente = (campos = {}) => servidor({ quem: 'gerente', lista: P['lista · gerente'], ...campos });
  await parte(async () => {
    const t = await abrir(1280, { S: doGerente() });
    const { page, main, S } = t;
    await semOTrecho(main, 'RegemCast', 'o gerente não vê a campanha');
    const [item, totem] = ['item_fora_do_ar', 'totem_parado'].map((tipo) => P['lista · gerente'].itens.find((c) => c.tipo === tipo));
    S.proximas[TOCAR] = ['tocou · religar', 'tocou · manutenção'];
    await cartao(main, item).getByRole('button', { name: /^Religar os 2/ }).click();
    ok(await avisou(page, 'Pedindo ao iFood agora…'), 'religar: a tela diz que o pedido saiu, e não que voltou');
    await foi(() => envios(S, TOCAR), [{ botao: item.botoes[0].id }], 'religar: vai só o botão');
    await semAvisos(page);
    S.lista = P['lista · gerente, depois'];
    await cartao(main, totem).getByRole('button', { name: /^Pedir a manutenção/ }).click();
    ok(await avisou(page, 'Pedindo agora…'), 'manutenção: a tela diz que o pedido saiu');
    await foi(() => envios(S, TOCAR).length, 2, 'cada toque é um pedido');
    ok(await sumiu(cartao(main, totem)), 'o que já se cuida sai da espera');
    await main.getByRole('button', { name: /^Feitas/ }).click();
    await mostra(main, ['Religar no iFood?', 'O iFood confirmou: Batata grande de volta no ar.'], 'o que foi feito, com a resposta do iFood');
    await conferir(page, 'o que foi feito', main, 'main');
    await fim(t, 'o toque do gerente');
  });
  await parte(async () => {
    const t = await abrir(1280);
    const { page, main, S } = t;
    S.proximas[AGORA_NAO] = ['agora não'];
    await botao(cartao(main, DE.tv_parada), 'Agora não').click();
    await botao(painel(page, 'Quando eu volto a falar disto?'), 'Amanhã de manhã').click();
    ok(await avisou(page, 'Volto a falar disto'), 'agora não: a tela diz quando volta');
    await foi(() => [envios(S, AGORA_NAO), S.envios.find((e) => e.rota === AGORA_NAO)?.id], [[{ quando: 'amanha' }], ids(DE.tv_parada)], 'agora não: vai o quando, deste aviso');
    S.proximas[TOCAR] = ['tocou · campanha'];
    await cartao(main, DE.campanha_espera).getByRole('button', { name: /^Abrir o RegemCast/ }).click();
    const link = painel(page, 'O Mister respondeu').getByRole('link', { name: 'Abrir o RegemCast', exact: true });
    await foi(await link.evaluate((a) => [a.href, a.target, a.rel]), ['https://cast.dmsregem.com/campanhas/para-aprovar', '_blank', 'noopener noreferrer'], 'a campanha abre o RegemCast, noutra aba');
    await fim(t, 'o presidente');
  });
  await parte(async () => {
    const t = await abrir(1280, { S: comAsConexoes(), ...CONEXOES });
    const { page, main, S } = t;
    await mostra(main, ['Lojas e permissões', 'GoGeM', 'RegemCast'].slice(1), 'os aplicativos ligados');
    const g = await abrirGaveta(page, 'Orzuni', 'parar');
    await botao(g, 'Parar de receber os avisos').click();
    const d = alerta(page, 'Parar de receber os avisos');
    await botao(d, 'Cancelar').click();
    ok((await sumiu(d)) && !envios(S, PARAR).length, 'Cancelar não manda nada');
    S.proximas[PARAR] = [{ status: 409, corpo: { statusCode: 409, message: 'Este acesso já não envia avisos ao Mister.' } }, 'aplicativos · parou de receber'];
    await botao(g, 'Parar de receber os avisos').click();
    await botao(d, 'Parar de receber').click();
    ok((await avisou(page, 'Este acesso já não envia avisos ao Mister.')) && (await d.isVisible()), 'a recusa diz o motivo, e o diálogo fica');
    await semAvisos(page);
    S.aplicativos = R['aplicativos · depois de parar'];
    await botao(d, 'Parar de receber').click();
    ok(await avisou(page, 'O Mister parou de receber os avisos deste aplicativo.'), 'parou: a tela diz o que parou');
    await foi(() => envios(S, PARAR).at(-1), { permissao: 'mister.propostas.enviar' }, 'vai só esta permissão');
    ok(await sumiu(page.locator('[data-avisos-ao-mister]')), 'o bloco sai da gaveta');
    ok(await botao(g, 'Revogar').isVisible(), 'o aplicativo segue ligado');
    await fim(t, 'parar de receber');
  });
  for (const [nome, recusadas, trechos] of [
    ['nenhuma recusa', R['console · nenhuma'], ['Nenhuma recusa nos últimos 30 dias.']],
    ['a chave desligada', R['console · desligada'], ['estão desligadas nesta instalação', 'Nenhuma recusa nos últimos 30 dias.']],
  ])
    await parte(async () => {
      const t = await abrir(1280, { S: comAsConexoes({ recusadas }), ...CONSOLE });
      await noConsole(t.page);
      await mostra(t.page.locator('[data-sugestoes-recusadas]'), trechos, `o console: ${nome}`);
      await fim(t, `o console: ${nome}`);
    });
  await parte(async () => {
    const S = comAsConexoes();
    S.proximas[RECUSADAS] = [DE_DENTRO];
    const t = await abrir(1280, { S, ...CONSOLE });
    await noConsole(t.page);
    const secao = t.page.locator('[data-sugestoes-recusadas]');
    await secao.getByRole('alert').waitFor({ timeout: 6000 });
    await semOTrecho(secao, 'Nenhuma recusa', 'o que não se leu não é "nenhuma"');
    await botao(secao, 'Tentar de novo').click();
    await mostra(secao, ['19 vezes'], 'tentar de novo lê');
    ok(await sumiu(secao.getByRole('alert')), 'o erro sai');
    await fim(t, 'o console: a falha');
  });
}
