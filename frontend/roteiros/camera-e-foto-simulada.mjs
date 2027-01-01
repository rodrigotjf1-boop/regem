// O SERVIDOR SIMULADO e o palco dos três roteiros da conferência pela foto e pelo caixa (`padrao-por-foto.mjs`, as fotos, a tarefa e a tela da
// cozinha; `caixa-conferido.mjs`, os turnos que fugiram do comum; `recorte-do-balcao.mjs`, o recorte sem rosto e as câmeras; migs 654 e 667 —
// `mockups/regem-camera-e-foto.html`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `padrao-por-foto-respostas.json` e `caixa-conferido-respostas.json` guardam o que a API devolveu num banco de
// teste, gravado pelas `fotos-roteiro-pg.spec.ts` e `caixa-roteiro-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprovam se um campo mudar (V47,
// ERR-1919). A leitura tem a resposta de sempre; cada GRAVAÇÃO só responde o que a parte do roteiro preparou: uma que ninguém espera reprova.
// Nomes e números são inventados.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, fotoDoVisor, provas } from './cozinha.mjs';
import { tempoReal } from './kds-medidas.mjs';
import { ate, conferencias, dormir, painel, PAINEIS, relogioEm, sumiu, valoresPartidos } from './medidas.mjs';

const ler = (arquivo) => JSON.parse(readFileSync(new URL(`./${arquivo}`, import.meta.url), 'utf8'));
/** As respostas das fotos. */
export const F = ler('padrao-por-foto-respostas.json');
/** As respostas do caixa. */
export const C = ler('caixa-conferido-respostas.json');
/** O instante das duas specs: segunda, 12/07/2027, 10:00 em São Paulo. */
const AGORA = Date.parse('2027-07-12T13:00:00Z');

export const [CENTRO, NORTE] = F['aba · presidente'].lojas;

const FOTOS = '/camera-e-foto/fotos';
export const ABA_DAS_FOTOS = `GET ${FOTOS}`;
export const FOTO = `GET ${FOTOS}/:id`;
export const TAREFAS = `GET ${FOTOS}/tarefas`;
export const GUARDAR = `POST ${FOTOS}/certas`;
export const COPIAR = `POST ${FOTOS}/certas/:id/copiar`;
export const PARAR = `POST ${FOTOS}/certas/:id/tirar`;
export const MANDAR = `POST ${FOTOS}/certas/:id/mandar`;
export const PEDIR_OUTRA = `POST ${FOTOS}/:id/outra`;
export const ESTA_CERTO = `POST ${FOTOS}/:id/certo`;
export const AJUSTES_DAS_FOTOS = `GET ${FOTOS}/ajustes`;
export const SALVAR_AS_FOTOS = `POST ${FOTOS}/ajustes`;
const CAIXA = '/camera-e-foto/caixa';
export const ABA_DO_CAIXA = `GET ${CAIXA}`;
export const CASO = `GET ${CAIXA}/casos/:id`;
export const EXPLICAR = `POST ${CAIXA}/casos/:id/explicar`;
export const CONVERSAR = `POST ${CAIXA}/casos/:id/conversa`;
export const AJUSTES_DO_CAIXA = `GET ${CAIXA}/ajustes`;
export const SALVAR_O_CAIXA = `POST ${CAIXA}/ajustes`;
export const AVISAR_A_EQUIPE = `POST ${CAIXA}/ciencia`;
export const GUARDAR_O_IMPACTO = `POST ${CAIXA}/impacto`;
export const ENVIAR_ARQUIVO = 'POST /midia/upload';
// o recorte do balcão e as câmeras
export const PEDIR_O_RECORTE = `POST ${CAIXA}/casos/:id/recortes/:id`;
export const RECORTE = `GET ${CAIXA}/casos/:id/recortes/:id`;
export const IMAGEM_DO_RECORTE = `${RECORTE}/imagem`;
export const AS_CAMERAS = 'GET /camera-e-foto/cameras';
export const DA_LOJA = 'GET /dados-da-loja/cameras';
export const PEDIR_A_MANUTENCAO = 'POST /manutencao';
export const BAIXAR_A_PLACA = 'GET /dados-da-loja/placa';
// as telas de sempre em que a peça aparece
export const RETIRADAS = 'GET /vendas/remocoes';
export const TAREFAS_DO_DIA = 'GET /tarefas-instancias';
export const CONCLUIR = 'PATCH /tarefas-instancias/:id/estado';
export const AVISOS_DO_KDS = 'GET /kds/avisos/pendentes';
export const CIENTE = 'POST /kds/avisos/:id/ciente';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
export const FOTO_NOVA = 'https://midia.exemplo.com/regem/foto-nova.jpg';
/** O arquivo que a pessoa escolhe: uma imagem de verdade, que o navegador abre. */
export const UMA_FOTO = fotoDoVisor('prato.png');

/** O balcão de um recorte, desenhado: as duas pessoas já sem rosto, como ele sai da loja. */
export const UM_RECORTE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#5b6670"/><rect y="210" width="640" height="150" fill="#8a6f4e"/>' +
    '<rect x="270" y="150" width="110" height="70" fill="#22303a"/><g fill="#3c4a55"><rect x="120" y="120" width="110" height="120"/><rect x="430" y="110" width="120" height="130"/></g>' +
    '<g fill="#aab2b9"><rect x="140" y="50" width="70" height="80"/><rect x="455" y="38" width="74" height="84"/></g></svg>',
);
/** O que a loja contou das câmeras dela, como a tela Dados e câmeras o recebe. */
const DA_TELA = ler('cameras-e-vazamento-respostas.json');

// ── a tarefa do dia, como a rota de Tarefas a devolve ──
const DAS_TAREFAS = ler('tarefa-da-maquina-respostas.json');
/** Uma tarefa comum, com foto, ainda aberta. */
export const TAREFA = { ...DAS_TAREFAS.lista.find((t) => !t.treino), titulo: F['foto · repetida'].tarefa, estado: 'pendente', fotos: [], concluidoEm: null, data: '2027-07-12' };
// ── um item retirado, como a rota de Cancelamentos de itens o devolve ──
const UMA_RETIRADA = { id: 'c0000000-0000-4000-8000-000000000001', data: '2027-07-10T23:11:00.000Z', atorId: null, ator: 'Sem identificação', descricao: 'Batata média', justificativa: 'Trocou por salada' };
const AS_RETIRADAS = { itens: [UMA_RETIRADA], total: 1, filtrados: 1, contagens: { todas: 1, semJustificativa: 0, comJustificativa: 1 }, operadores: [], proxima: null };
// ── a tela da cozinha: um cartão e os avisos do rodapé ──
const CARTAO = { id: 'b12', status: 'preparo', criadoEm: new Date(AGORA - 240_000).toISOString(), senha: 12, senhaPrefixo: 'B', origem: 'balcao', itens: [{ id: 'i1', quantidade: 2, descricao: 'X-Burger' }] };
/** O aviso gravado, com a hora de agora desta tela. */
export const avisosDoKds = (nome) => F[nome].map((a) => ({ ...a, em: new Date(AGORA - 60_000).toISOString() }));

/** Os casos e as fotos que a aba do presidente abre, cada um com a gaveta gravada dele. */
const porId = (R, nomes) => Object.fromEntries(nomes.map((n) => [R[n].id, R[n]]));
const OS_CASOS = porId(C, ['caso · falta olhar', 'caso · acompanhando', 'caso · o caixa explica', 'caso · sangria explicada', 'caso · nomes compridos', 'caso · quatro para olhar', 'caso · aconteceu de novo']);
const AS_FOTOS = porId(F, ['foto · diferente', 'foto · repetida', 'foto · escura', 'foto · igual', 'foto · com gente', 'foto · diferente do gerente', 'foto · esperando', 'foto · nomes compridos']);

/** O que cada leitura responde quando a parte não pede outra coisa. As gravações não têm resposta de sempre. */
const DE_SEMPRE = {
  [ABA_DAS_FOTOS]: (S) => S.fotos,
  [FOTO]: (S, { id }) => S.umas[id] ?? AS_FOTOS[id],
  [TAREFAS]: (S, { consulta }) => S.tarefas[consulta.get('lojaId')],
  [AJUSTES_DAS_FOTOS]: (S) => S.ajustesDasFotos,
  [ABA_DO_CAIXA]: (S) => S.caixa,
  [CASO]: (S, { id }) => S.casos[id] ?? OS_CASOS[id],
  [AJUSTES_DO_CAIXA]: (S) => S.ajustesDoCaixa,
  [ENVIAR_ARQUIVO]: (S) => S.envio,
  [RECORTE]: (S) => S.recorte,
  [IMAGEM_DO_RECORTE]: () => UM_RECORTE,
  [AS_CAMERAS]: (S) => S.cameras,
  [DA_LOJA]: (S) => S.daLoja,
  [RETIRADAS]: () => AS_RETIRADAS,
  [TAREFAS_DO_DIA]: (S) => S.doDia,
  [AVISOS_DO_KDS]: (S) => S.avisos,
};
/** O resto do app, que tem os roteiros dele: só o que cada tela precisa para abrir. */
const DO_APP = {
  'GET /modulos/meus': (S) => S.modulos,
  'GET /checklists/sugestoes': () => ({ sugestoes: [] }),
  'GET /documentos/sugestoes': () => ({ sugestoes: [] }),
  'GET /tarefas-instancias/politica-foto': () => DAS_TAREFAS.foto,
  'GET /manutencao/agenda/turno': () => ({ itens: [] }),
  'GET /colaborador/me/prefs': () => ({}),
  // a tela da cozinha
  'GET /producao/fila': () => ({ cores: { verdeAteMin: 5, amareloAteMin: 10, usaPreparo: true, usaEntregue: true }, pedidos: [CARTAO], nuvemComServidor: false }),
  'GET /producao/kds/telas': () => [{ id: 'k1', nome: 'Cozinha', escopo: 'producao', proximoKdsId: null }],
  'GET /delivery/pausas/kds': () => ({ canais: [], avisoMinutos: 5 }),
  'GET /kds/avisos/historico': () => ({ avisos: [], total: 0 }),
  'GET /kds/medidas/lojas': () => [],
};

const VE_E_MUDA = { ver: true, criar: true, editar: true, excluir: true };
const PERM = Object.fromEntries(['checklist', 'meu_dia', 'cancelamentos', 'relatorios', 'dashboard', 'producao_kds', 'manutencao'].map((p) => [p, VE_E_MUDA]));
const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Helena Prado', perm: PERM },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: CENTRO.id, perm: PERM },
  gerenteSemManutencao: { cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: CENTRO.id, perm: { checklist: VE_E_MUDA } },
  equipe: { cat: 'execucao', perfil: 'execucao', nome: 'Téo Ramos', uni: CENTRO.id, perm: { meu_dia: VE_E_MUDA } },
};

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  /** O que a empresa tem ligado, como o servidor diz a quem pergunta. */
  modulos: { padrao_por_foto: true, caixa_conferido: true },
  fotos: F['aba · presidente'],
  /** As gavetas que não são as de sempre, pelo id. */
  umas: {},
  casos: {},
  tarefas: { [CENTRO.id]: F['tarefas · centro'], [NORTE.id]: F['tarefas · norte'] },
  ajustesDasFotos: F['ajustes · presidente'],
  caixa: C['aba · presidente'],
  ajustesDoCaixa: C['ajustes · ligado'],
  envio: { url: FOTO_NOVA, path: 'regem/foto-nova.jpg', mime: 'image/jpeg', tamanho: 1 },
  recorte: C['recorte · pronto'],
  cameras: C['cameras · o que pede você'],
  daLoja: DA_TELA['cameras · centro'],
  doDia: [TAREFA],
  avisos: [],
  /** O armazém das fotos responde? */
  semFotos: false,
  // o tempo real da tela da cozinha
  semRede: false,
  eventos: [],
  /** Cada chamada que chegou, com `:id` no lugar dele; a leitura, com a consulta. */
  pedidos: [],
  /** Cada envio que chegou: a rota, o id do caminho e o corpo campo a campo. */
  envios: [],
  /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
  desconhecidos: [],
  /** rota → as respostas das próximas chamadas: `{ status, corpo }` gravada, ou 'queda' (a resposta se perde). */
  proximas: {},
  /** rota → o que muda neste servidor a cada chamada que dá certo. */
  depois: {},
  /** rota → a promessa que a PRÓXIMA chamada espera (`segurar`). */
  portoes: {},
  ...mudou,
});
/** O gerente: só a loja dele, e nenhuma palavra do caixa. */
export const doGerente = (mudou = {}) =>
  servidor({
    quem: 'gerente', modulos: { padrao_por_foto: true }, fotos: F['aba · gerente'], ajustesDasFotos: F['ajustes · gerente'], cameras: C['cameras · do gerente'], daLoja: DA_TELA['cameras · gerente'], ...mudou,
  });

/** Uma resposta gravada, dada com sucesso. */
export const deu = (corpo) => ({ status: 200, corpo });
/** O que o servidor responde quando algo quebra dentro dele: a frase de dentro nunca chega à tela. */
export const DE_DENTRO = 'relation "caso_do_caixa" does not exist';
export const FALHA = { status: 500, corpo: { statusCode: 500, code: 'INTERNAL_ERROR', message: DE_DENTRO, requestId: 'pedido-do-teste' } };

/** A próxima chamada da rota fica sem resposta até o `soltar()`. */
export function segurar(S, rota) {
  let soltar;
  S.portoes[rota] = new Promise((r) => {
    soltar = r;
  });
  return soltar;
}
/** Os corpos mandados nesta rota, na ordem. */
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** De quem era o caminho do último envio desta rota. */
export const deQuem = (S, rota) => S.envios.findLast((e) => e.rota === rota)?.alvo;
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota || r.startsWith(`${rota}?`)).length;

async function atender(route, S) {
  if (S.semRede) return route.abort('internetdisconnected');
  const req = route.request();
  const metodo = req.method();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const [id = null, linha] = p.match(UUID) ?? [];
  const rota = `${metodo} ${p.replace(UUID, ':id')}`;
  const deSempre = DE_SEMPRE[rota] ?? DO_APP[rota];
  const preparada = (S.proximas[rota] ?? []).length > 0;
  if (!deSempre && !preparada) {
    // Uma gravação que a parte não espera também não pode passar calada.
    if (p.startsWith('/camera-e-foto') || metodo !== 'GET') S.desconhecidos.push(rota);
    return responder(route, metodo === 'GET' ? [] : {});
  }
  S.pedidos.push(`${rota}${metodo === 'GET' ? u.search : ''}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (corpo) S.envios.push({ rota, alvo: id, linha, loja: req.headers()['x-unidade-id'], corpo });
  // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
  const proxima = S.proximas[rota]?.shift();
  if (!proxima || proxima.status < 400) Object.assign(S, S.depois[rota]?.shift());
  const resposta = proxima ?? { status: 200, corpo: deSempre(S, { id, corpo, consulta: u.searchParams }) };
  if (S.portoes[rota]) {
    const portao = S.portoes[rota];
    delete S.portoes[rota];
    await portao;
  }
  if (resposta === 'queda') return route.abort('connectionreset');
  if (resposta.corpo === undefined || resposta.corpo === null) {
    S.desconhecidos.push(`${rota}: nada gravado para ${umaLinha(JSON.stringify(corpo ?? u.search), 200)}`);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  }
  if (resposta.corpo === UM_RECORTE) return route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'cache-control': 'no-store, private' }, body: UM_RECORTE });
  return responder(route, resposta.corpo, resposta.status);
}

/** Abrir a tela, os painéis, a foto e o fim de cada parte. `arquivo`: o roteiro que usa o palco, para dizer a linha em que ele parou. */
export function palco({ nav, base, ok, foto, arquivo, caminho: deSempre, espera: aEspera }) {
  const { conferir: medida, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  /** `aparelho`: o que já está guardado no navegador antes de abrir. `aoVivo`: com o tempo real (a tela da cozinha). */
  async function abrir(w, { S = servidor(), caminho = deSempre, espera = aEspera, aparelho = {}, aoVivo = false } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript(
      (guardados) => {
        for (const [chave, valor] of Object.entries(guardados)) if (!localStorage.getItem(chave)) localStorage.setItem(chave, valor);
      },
      { regen_token: tokenFalso(PESSOAS[S.quem]), ...aparelho },
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    // O que a tela diz no console só interessa quando ela não abre.
    const noConsole = [];
    page.on('console', (m) => m.type() === 'error' && noConsole.push(m.text()));
    if (aoVivo) await tempoReal(page, S);
    else await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('https://midia.exemplo.com/**', (r) => (S.semFotos ? r.abort() : r.fulfill({ status: 200, contentType: UMA_FOTO.mimeType, body: UMA_FOTO.buffer })));
    // Um erro aqui dentro deixaria a tela esperando para sempre: ele aparece no fim da parte.
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(base + caminho);
    await page
      .locator(espera)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(async (e) => {
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        const motivos = umaLinha([...erros, ...S.desconhecidos, ...noConsole].join(' | '), 600);
        throw new Error(`a tela não abriu (${caminho}, em ${w} px, esperando ${espera}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 400)})` : ''}`);
    S.semRede = true; // solta a espera do tempo real desta aba
    await page.close();
    await ctx.close();
  }
  /** Uma parte do roteiro: a que para é uma falha, e as outras seguem. */
  async function parte(fazer) {
    try {
      await fazer();
    } catch (e) {
      const linha = new RegExp(`${arquivo}\\.mjs:(\\d+)`).exec(String(e?.stack))?.[1];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) await ctx.close().catch(() => {});
    }
  }
  /** A peça aberta e inteira, e nenhum valor em reais partido em duas linhas. */
  async function conferir(page, rotulo, peca, sel = PAINEIS) {
    await medida(page, rotulo, peca, sel);
    let partidos = [];
    await ate(async () => !(partidos = await valoresPartidos(page, sel)).length, 2000);
    ok(!partidos.length, `${rotulo}: nenhum valor partido${partidos.length ? ` (${umaLinha(partidos.join('; '), 300)})` : ''}`);
  }
  /** Toca no botão, espera o painel com os trechos e mede com ele aberto. */
  async function abrirPainel(page, alvo, nome, rotulo, trechos = [], qual = painel) {
    await tocar(alvo);
    const g = qual(page, nome);
    await p.mostra(g, trechos, `${rotulo}: o que está escrito`);
    await conferir(page, rotulo, g);
    return g;
  }
  /** Fecha pelo botão do pé. */
  async function fechar(g, rotulo, nome = 'Fechar') {
    await g.getByRole('button', { name: nome, exact: true }).last().click();
    ok(await sumiu(g), `${rotulo}: "${nome}" fecha`);
  }
  /** A foto da tela, no estreito e no largo; `altura` para o que rola. */
  async function tirar(page, w, nome, altura) {
    if (![375, 1280].includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await dormir(350); // a peça termina de entrar
    await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  }
  return { abrir, fim, parte, abrirPainel, fechar, tirar, conferir, esc, ...p };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}
