// O SERVIDOR SIMULADO e o palco do roteiro `mister-quadro-e-perfil.mjs`: o quadro das áreas, "O que ele aprendeu de mim" e os dois avisos da
// Central (PV2a a PV2c, mig 657 — `mockups/regem-mister-para-voce.html`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `mister-quadro-e-perfil-respostas.json` guarda o que a API devolveu num banco de teste, gravado pela
// `quadro-e-perfil-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). A leitura tem a resposta de sempre; cada
// GRAVAÇÃO só responde o que a parte do roteiro preparou: uma que ninguém espera reprova. Nomes, telefones e números são inventados.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { corpoDo, provas } from './cozinha.mjs';
import { ate, conferencias, dormir, painel, PAINEIS, relogioEm, valoresPartidos } from './medidas.mjs';

export const R = JSON.parse(readFileSync(new URL('./mister-quadro-e-perfil-respostas.json', import.meta.url), 'utf8'));
/** Meio minuto depois da última leitura gravada: o relógio do navegador é o de quem gravou, em qualquer dia que o roteiro rode. */
export const AGORA = Math.max(...Object.values(R).map((r) => Date.parse(r?.lidoEm ?? 0) || 0)) + 30_000;

export const LISTA = 'GET /mister/para-voce';
export const AREAS = 'GET /mister/para-voce/areas';
export const TOCAR = 'POST /mister/para-voce/itens/:id/tocar';
export const VER_COM_PIN = 'GET /mister/para-voce/itens/:id/pin';
export const COM_PIN = 'POST /mister/para-voce/itens/:id/pin';
export const QUANDO = 'GET /mister/para-voce/quando';
export const QUIETO = 'PATCH /mister/para-voce/quieto';
export const PERFIL = 'GET /mister/perfil';
export const COMECO = 'POST /mister/perfil/comeco';
export const DIZER = 'POST /mister/perfil/linhas';
export const MUDAR = 'POST /mister/perfil/linhas/:id/mudar';
export const APAGAR = 'DELETE /mister/perfil/linhas/:id';
export const RESPONDER = 'POST /mister/perfil/linhas/:id/responder';
export const CONTINUA = 'POST /mister/perfil/linhas/:id/continua';
export const DESFAZER = 'POST /mister/perfil/mudancas/:id/desfazer';
export const APAGAR_TUDO = 'DELETE /mister/perfil';
export const CONVERSA = 'GET /mister/conversa';
export const SALVAR_CONVERSA = 'PATCH /mister/conversa';
export const MEMORIA = 'GET /mister/memoria';
export const AVISOS = 'GET /mister/avisos';
export const SALVAR_AVISOS = 'PATCH /mister/avisos';

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;

/** O que cada leitura responde quando a parte não pede outra coisa. As gravações não têm resposta de sempre. */
const DE_SEMPRE = {
  [LISTA]: (S, { consulta }) => (consulta.get('situacao') === 'feita' ? S.feitas : consulta.get('loja') ? S.listaDaLoja : S.lista),
  [AREAS]: (S, { consulta }) => (consulta.get('area') ? S.area : consulta.get('loja') ? S.quadroDaLoja : S.quadro),
  'GET /mister/para-voce/contagem': (S) => ({ espera: S.lista.contagens.espera }),
  'GET /mister/para-voce/faz': () => R.faz,
  'GET /mister/whatsapp': () => R['whatsapp · ligado'],
  [VER_COM_PIN]: (S) => S.pin,
  [QUANDO]: (S) => S.quando,
  [PERFIL]: (S) => S.perfil,
  [CONVERSA]: (S) => S.conversa,
  [MEMORIA]: () => R['memória'],
  [AVISOS]: () => R['avisos · de fábrica'],
  'GET /mister/relatorios': () => R['relatórios'],
};
/** O resto do app, que tem os roteiros dele: só o que cada tela precisa para abrir. */
const DO_APP = {
  'GET /modulos/meus': () => ({ mister: true }),
  'GET /mister/avisos/abertos': () => ({ avisos: [] }),
};
/** O que é só do presidente: a tela do gerente nem pede. */
const DO_PRESIDENTE = ['GET /mister/para-voce/faz', CONVERSA, MEMORIA, AVISOS, 'GET /mister/relatorios'];

const PESSOAS = {
  presidente: { cat: 'presidente', perfil: 'presidente', nome: 'Ana Souza', sub: 'c1', colaboradorId: 'c1' },
  gerente: { cat: 'gerente', perfil: 'gerente', nome: 'Carlos Lima', sub: 'c2', colaboradorId: 'c2' },
};

/** Uma resposta gravada, dada com sucesso. */
export const deu = (nome) => ({ status: 200, corpo: R[nome] });

export const servidor = (mudou = {}) => ({
  quem: 'presidente',
  lista: R['para você · presidente'],
  listaDaLoja: R['para você · uma loja'],
  feitas: R['casos · feitas'],
  quadro: R['quadro · todas'],
  quadroDaLoja: R['quadro · uma loja'],
  area: R['área · Estoque, de volta'],
  perfil: R['perfil · cheio'],
  quando: R['quando · ficou quieto'],
  conversa: R['conversa · perceber ligado'],
  pin: R['pin · a conferência'],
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
/** De quem era o caminho do último envio desta rota: a linha, a mudança ou o cartão. */
export const deQuem = (S, rota) => S.envios.findLast((e) => e.rota === rota)?.alvo;
export const vezes = (S, rota) => S.pedidos.filter((r) => r === rota || r.startsWith(`${rota}?`)).length;

async function atender(route, S) {
  const req = route.request();
  const metodo = req.method();
  const u = new URL(req.url());
  const p = decodeURIComponent(u.pathname.replace(/^.*\/api\/v1/, ''));
  // O id de um cartão leva a fonte na frente ("aviso:…", "proposta:…").
  const id = /\/([a-z]+:)?([0-9a-f]{8}-[0-9a-f-]{27})/.exec(p)?.[0].slice(1) ?? null;
  const rota = `${metodo} ${id && UUID.test(id) ? p.replace(id, ':id') : p}`;
  const deSempre = DE_SEMPRE[rota] ?? DO_APP[rota];
  const preparada = (S.proximas[rota] ?? []).length > 0;
  if (S.quem === 'gerente' && DO_PRESIDENTE.includes(rota)) S.desconhecidos.push(`${rota}, que é só do presidente`);
  if (!deSempre && !preparada) {
    // Uma gravação que a parte não espera também não pode passar calada.
    if (p.startsWith('/mister') || metodo !== 'GET') S.desconhecidos.push(rota);
    return responder(route, metodo === 'GET' ? [] : {});
  }

  S.pedidos.push(`${rota}${metodo === 'GET' ? decodeURIComponent(u.search) : ''}`);
  const corpo = metodo === 'GET' ? null : corpoDo(req);
  if (metodo !== 'GET') S.envios.push({ rota, alvo: id, corpo });
  // A resposta é decidida na chegada: a que ficou presa volta como era, também depois de uma leitura mais nova.
  const proxima = S.proximas[rota]?.shift();
  if (!proxima || proxima.status < 400) Object.assign(S, S.depois[rota]?.shift());
  const resposta = proxima ?? { status: 200, corpo: deSempre(S, { corpo, consulta: u.searchParams }) };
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
  return responder(route, resposta.corpo, resposta.status);
}

/** Abrir a tela, os painéis, a foto e o fim de cada parte. */
export function palco({ nav, base, ok, foto }) {
  const { conferir: medida, esc } = conferencias(ok);
  const p = provas(ok);
  const alturaDe = (w) => (w < 700 ? 820 : 900);

  async function abrir(w, { S = servidor(), parte = 'para-voce', espera = '#t-areas' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: alturaDe(w) }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await relogioEm(ctx, AGORA);
    await ctx.addInitScript((token) => {
      if (!localStorage.getItem('regen_token')) localStorage.setItem('regen_token', token);
    }, tokenFalso(PESSOAS[S.quem]));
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
    await page.goto(`${base}/mister?parte=${parte}`);
    await page
      .locator(espera)
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(async (e) => {
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        const motivos = umaLinha([...erros, ...S.desconhecidos].join(' | '), 600);
        throw new Error(`a tela não abriu (${parte}, em ${w} px, esperando ${espera}). Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, main: page.locator('main') };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!(await page.getByText('Algo deu errado', { exact: true }).count()), `${onde}: a tela não caiu`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 400)})` : ''}`);
    await page.close();
    await ctx.close();
  }
  /** Uma parte do roteiro: a que para é uma falha, e as outras seguem. */
  async function parte(fazer) {
    try {
      await fazer();
    } catch (e) {
      const linha = /mister-quadro-e-perfil\.mjs:(\d+)/.exec(String(e?.stack))?.[1];
      ok(false, `a parte parou${linha ? ` na linha ${linha}` : ''}: ${umaLinha(e?.message, 900)}`);
      for (const ctx of nav.contexts()) {
        await ctx.pages().at(-1)?.screenshot({ path: foto(`parou-${linha ?? 0}.png`) }).catch(() => {});
        await ctx.close().catch(() => {});
      }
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
  /** A foto da tela, no estreito e no largo; `altura` para o que rola, e `trecho` (da primeira peça à última) para o que mora no meio da página. */
  async function tirar(page, w, nome, altura, trecho) {
    if (![375, 1280].includes(w)) return;
    if (altura) await page.setViewportSize({ width: w, height: altura });
    await dormir(350); // a peça termina de entrar
    const [de, ate] = trecho ? await Promise.all(trecho.map((loc) => loc.boundingBox())) : [];
    await page.screenshot({ path: foto(`${nome}-${w}.png`), ...(de && ate ? { clip: { x: 0, y: de.y, width: w, height: ate.y + ate.height - de.y } } : {}) });
    if (altura) await page.setViewportSize({ width: w, height: alturaDe(w) });
  }
  return { abrir, fim, parte, abrirPainel, tirar, conferir, esc, ...p };
}

/** No celular, a barra de baixo fica por cima do fim da página: a peça vem para o meio, como a pessoa faz, e só então o toque. */
export async function tocar(loc) {
  await loc.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await loc.click();
}
