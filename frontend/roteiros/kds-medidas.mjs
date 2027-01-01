// Roteiro de tela — as MEDIDAS DA COZINHA no KDS (/kds; fase S1 da "Segurança dos alimentos", mig 622): o pedido de medida no rodapé, o quadro
// com o teclado de números da tela e as medidas que ficam neste aparelho enquanto a conexão não volta. A aba, os ajustes e Tarefas têm o roteiro
// deles (`cozinha.mjs`); o KDS dos pedidos, o dele (`kds.mjs`).
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `cozinha-respostas.json`, gravado pela `cozinha-roteiro-pg.spec.ts` (V47, ERR-1919). O tempo real é
// simulado por polling, como no `kds.mjs`.
//
//  • Em cada largura e no tablet baixo, no claro e no escuro com a letra em 150%, com cada peça ABERTA: a lista dos avisos, o teclado com a
//    pergunta do sinal, o que saiu da faixa com a comida, a comida que passou do tempo, e as medidas guardadas e recusadas — nada cortado,
//    toque de 48 px e o texto com contraste de 4,5:1 no tema da vez (V62).
//  • Numa largura: o corpo de cada envio, campo a campo; quem mediu, que a pessoa diz; o próximo equipamento; o que outra tela já respondeu; a
//    conexão que cai (a medida sobe uma vez só, com a hora dela); o KDS só com o código do aparelho; e o teclado de verdade.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';
import { comOFoco, provas } from './cozinha.mjs';
import { medir as medirOKds } from './kds.mjs';
import { ate, botao, conferencias, dormir, igual, painel, relogioEm, sumiu } from './medidas.mjs';

const R = JSON.parse(readFileSync(new URL('./cozinha-respostas.json', import.meta.url), 'utf8'));
/** O relógio da tela fica na hora das respostas: 11:06 de terça, 19/01. */
const AGORA = R['painel · molhos'].agora;
const { loja: LOJA, equipe: EQUIPE, eu: EU } = R['painel · molhos'];
const [RAFAEL, TEO] = EQUIPE;
const COM_LOGIN = tokenFalso({ sub: EU, cat: 'gerente', perfil: 'gerente', nome: 'Marina Lopes', uni: LOJA.id, perm: { producao_kds: { ver: true, editar: true } } });
const CODIGO = 'tk-kds-da-cozinha';

/** O equipamento, ou a comida, de cada quadro gravado. */
const doQuadro = (q) => q.equipamento ?? q.esfriamento;
const QUADROS = ['molhos', 'batata', 'estufa', 'molho da casa', 'caldo de feijão'];
const [MOLHOS, BATATA, ESTUFA, MOLHO, CALDO] = QUADROS.map((q) => doQuadro(R[`painel · ${q}`]).id);
const MEDIDO_DE_NOVO = R['painel do aparelho · molhos, medida de novo'];
/** Os seis avisos, na hora em que o KDS abre: o último é o mais novo. */
const avisosDoRodape = () => R['avisos · do rodapé'].map((a, i) => ({ ...a, em: new Date(AGORA - 300_000 + i * 1000).toISOString() }));
const avisoDe = (titulo) => avisosDoRodape().find((a) => a.titulo === titulo);
const CARTAO = { id: 'b12', status: 'preparo', criadoEm: new Date(AGORA - 240_000).toISOString(), senha: 12, senhaPrefixo: 'B', origem: 'balcao', itens: [{ id: 'i1', quantidade: 2, descricao: 'X-Burger' }] };

// ───────────────────────────────────────────── o servidor simulado ─────────────────
const servidor = (mudou = {}) => ({
  /** Os avisos que esperam resposta. */
  avisos: avisosDoRodape(),
  /** id → o quadro que mudou depois de uma medida ou de uma decisão. */
  quadros: new Map(),
  /** Cada chamada que chegou: o método, o caminho e o código do aparelho. */
  pedidos: [],
  /** Cada envio: 'medida', 'decisao' ou 'ciente', com o corpo e a loja do cabeçalho. */
  envios: [],
  /** As respostas (ou recusas) gravadas que as próximas medidas levam. */
  proximas: [],
  /** Quantas decisões ainda chegam sem que a resposta volte. */
  cortes: 0,
  /** A promessa que a próxima medida espera. */
  portao: null,
  /** O que o servidor avisa a esta tela pelo tempo real. */
  eventos: [],
  desconhecidos: [],
  semRede: false,
  inicio: Date.now(),
  ...mudou,
});
const relogioDoServidor = (S) => AGORA + (Date.now() - S.inicio);

async function atender(route, S) {
  if (S.semRede) return route.abort('internetdisconnected');
  const req = route.request();
  const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  const corpo = req.postData() ? JSON.parse(req.postData()) : null;
  const codigo = req.headers()['x-device-token'] ?? null;
  S.pedidos.push({ metodo, p, codigo });
  const doAparelho = p.startsWith('/producao/aparelho/');
  if (doAparelho && codigo !== CODIGO) return responder(route, { code: 'KDS_TOKEN_INVALIDO', message: 'KDS não reconhecido ou revogado.' }, 401);
  const c = p.replace(/^\/(producao\/aparelho|kds)(?=\/)/, '');
  const [, area, id] = c.split('/');

  if (area === 'avisos') {
    if (c === '/avisos/pendentes') return responder(route, S.avisos);
    if (c === '/avisos/historico') {
      const h = R['historico · do KDS'];
      return responder(route, { ...h, avisos: h.avisos.map((a) => ({ ...a, em: new Date(AGORA).toISOString() })) });
    }
    S.envios.push({ rota: 'ciente', id });
    const aviso = S.avisos.find((a) => a.id === id);
    if (aviso?.ref.startsWith('medir:')) return devolver(route, S, R['recusa · anote a medida']);
    S.avisos = S.avisos.filter((a) => a.id !== id);
    return responder(route, { ok: true, id, por: 'Marina Lopes', jaEstava: false });
  }
  if (area === 'medidas') return daMedida(route, S, { c, metodo, corpo, doAparelho, loja: req.headers()['x-unidade-id'] ?? null });
  if (c === '/producao/fila' || c === '/fila')
    return responder(route, { cores: { verdeAteMin: 5, amareloAteMin: 10, usaPreparo: true, usaEntregue: true }, pedidos: [CARTAO], nuvemComServidor: false, ...(doAparelho ? { aparelho: { nome: 'KDS da cozinha', ip: '192.168.1.24' } } : {}) });
  if (c === '/producao/kds/telas') return responder(route, [{ id: 'k1', nome: 'Cozinha', escopo: 'producao', proximoKdsId: null }]);
  if (c === '/delivery/pausas/kds') return responder(route, { canais: [], avisoMinutos: 5 });
  return responder(route, c === '/setores' || c === '/producao/historico' ? [] : {});
}
/** Cada leitura leva a hora de agora do servidor; a recusa leva a situação dela. */
function devolver(route, S, r) {
  if (r.code) {
    const { status, ...recusa } = r;
    return responder(route, { statusCode: status, ...recusa }, status);
  }
  return responder(route, typeof r.agora === 'number' ? { ...r, agora: relogioDoServidor(S) } : r, 200);
}

async function daMedida(route, S, { c, metodo, corpo, doAparelho, loja }) {
  if (c === '/medidas/lojas') return devolver(route, S, R['lojas · do KDS']);
  const [, , alvo, id] = c.split('/');
  if (metodo === 'GET') {
    const nome = QUADROS.find((q) => R[`painel · ${q}`].alvo === alvo && doQuadro(R[`painel · ${q}`]).id === id);
    if (nome) return devolver(route, S, S.quadros.get(id) ?? R[`${doAparelho ? 'painel do aparelho' : 'painel'} · ${nome}`]);
  }
  if (c === '/medidas') {
    S.envios.push({ rota: 'medida', corpo, loja, doAparelho });
    if (S.portao) await S.portao;
    if (S.proximas.length) return devolver(route, S, S.proximas.shift());
    const de = corpo.equipamentoId ?? corpo.esfriamentoId;
    // Quem mede responde a todos os pedidos daquele equipamento, ou daquela comida.
    S.avisos = S.avisos.filter((a) => !a.ref.startsWith('medir:') || !a.ref.includes(de));
    if (de === MOLHOS) S.quadros.set(MOLHOS, { ...MEDIDO_DE_NOVO, eu: doAparelho ? null : EU });
    return devolver(route, S, { ...R[de === MOLHOS ? 'anotada · no KDS, fora da faixa' : corpo.esfriamentoId ? 'anotada · o que esfria' : 'anotada · no KDS, na faixa'], id: corpo.id });
  }
  if (c === '/medidas/decisao') {
    S.envios.push({ rota: 'decisao', corpo, loja, doAparelho });
    if (S.cortes > 0) {
      S.cortes--;
      return route.abort('connectionreset');
    }
    if (corpo.medidaId) {
      const q = S.quadros.get(MOLHOS) ?? R['painel · molhos'];
      S.quadros.set(MOLHOS, { ...q, comida: { ...q.comida, feito: R['equipamento · molhos, com a comida separada'].comida.feito } });
    }
    return devolver(route, S, { ...R[corpo.esfriamentoId ? 'decidida · no KDS, a que passou do tempo' : 'decidida · no KDS'], id: corpo.id });
  }
  S.desconhecidos.push(`${metodo} ${c}`);
  return responder(route, { statusCode: 404, message: 'Not Found' }, 404);
}

/** O tempo real por polling (Engine.IO): o aperto de mão, a conexão e, depois, o que houver para esta tela. */
export async function tempoReal(page, S) {
  let conectou = false;
  await page.route('**/socket.io/**', async (route) => {
    const cair = () => route.abort().catch(() => {});
    const texto = (body) => route.fulfill({ status: 200, contentType: 'text/plain', body }).catch(() => {});
    const q = new URL(route.request().url()).searchParams;
    if (S.semRede || q.get('transport') === 'websocket') return cair();
    if (route.request().method() === 'POST') return texto('ok');
    if (!q.get('sid')) {
      conectou = false;
      return texto('0{"sid":"s1","upgrades":[],"pingInterval":25000,"pingTimeout":60000,"maxPayload":1000000}');
    }
    if (!conectou) {
      conectou = true;
      return texto('40{"sid":"c1"}');
    }
    for (let i = 0; i < 40 && !S.eventos.length && !S.semRede; i++) await dormir(250);
    if (S.semRede) return cair();
    return texto(S.eventos.splice(0).map((e) => `42${JSON.stringify(e)}`).join('\x1e') || '6');
  });
}

const envios = (S, rota) => S.envios.filter((e) => e.rota === rota).map((e) => e.corpo);
/** Os quadros lidos, em ordem. */
const lidos = (S) => S.pedidos.filter((x) => x.metodo === 'GET' && /\/medidas\/(aparelho|esfriamento)\//.test(x.p)).map((x) => x.p.split('/').at(-1));

/** O texto do quadro e das faixas com menos de 4,5:1 sobre o fundo que se vê atrás dele. O botão desligado fica de fora. */
export const semContraste = (page) =>
  page.evaluate(() => {
    const cor = (s) => (s.match(/[\d.]+/g) ?? [0, 0, 0, 0]).map(Number);
    const canal = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    const brilho = ([r, g, b]) => 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
    const fundo = (el) => {
      const camadas = [];
      for (let e = el; e; e = e.parentElement) {
        const [r, g, b, a = 1] = cor(getComputedStyle(e).backgroundColor);
        if (a > 0) camadas.push([r, g, b, a]);
        if (a === 1) break;
      }
      return camadas.reverse().reduce((base, [r, g, b, a]) => [r, g, b].map((v, i) => v * a + base[i] * (1 - a)), [255, 255, 255]);
    };
    const achados = [];
    for (const el of document.querySelectorAll('.k-medida, .k-medida *, .k-faixa, .k-faixa *')) {
      const texto = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent.trim()).join('');
      if (!texto || !el.getClientRects().length || el.matches(':disabled, option')) continue;
      const [x, y] = [brilho(cor(getComputedStyle(el).color)), brilho(fundo(el))];
      const razao = (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      if (razao < 4.5) achados.push(`contraste ${razao.toFixed(1)}:1 em "${texto.slice(0, 30)}"`);
    }
    return [...new Set(achados)];
  });

export default async function roteiroMedidasNoKds({ nav, base, ok, foto, larguras }) {
  const { conferir } = conferencias(ok);
  const { mostra, semOTrecho, foi, mandou } = provas(ok);

  async function abrir({ w = 1280, h = 800, tema = 'claro', escala = 1, uso = 'toque', soOCodigo = false, S = servidor() } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await relogioEm(ctx, AGORA);
    S.inicio = Date.now();
    await ctx.addInitScript(
      ([jwt, cor, vista]) => {
        if (jwt) localStorage.setItem('regen_token', jwt);
        if (jwt) localStorage.setItem('kds-equip', 'k1');
        localStorage.setItem('kds-canal', 'todos');
        localStorage.setItem('kds-tema', cor);
        localStorage.setItem('kds-ver', 'pedido');
        localStorage.setItem('kds-view', JSON.stringify(vista));
      },
      [soOCodigo ? null : COM_LOGIN, tema, { escala, agregar: false, uso }],
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await tempoReal(page, S);
    await page.route('**/api/v1/**', (route) =>
      atender(route, S).catch((e) => {
        if (!/closed|handled/i.test(String(e?.message))) S.desconhecidos.push(umaLinha(e?.message, 120));
      }),
    );
    await page.goto(`${base}/kds${soOCodigo ? `?token=${CODIGO}` : ''}`);
    await page
      .locator('.k-card')
      .first()
      .waitFor({ state: 'visible', timeout: 20000 })
      .catch(async (e) => {
        // A tela que não abriu diz o que mostrava: só "passou o tempo" não conta o motivo.
        const naTela = umaLinha(await page.locator('body').innerText().catch(() => ''), 300);
        const motivos = umaLinha([...erros, ...S.desconhecidos].join(' | '), 300);
        throw new Error(`o KDS não abriu. Na tela: ${naTela || 'nada'}. Erros: ${motivos || 'nenhum'}.`, { cause: e });
      });
    return { ctx, page, erros, S, rodape: page.locator('.k-pe'), faixas: page.locator('.k-faixas') };
  }
  async function fim({ ctx, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página${erros.length ? ` (${umaLinha(erros.join(' | '), 300)})` : ''}`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas${S.desconhecidos.length ? ` (${umaLinha(S.desconhecidos.join(', '), 300)})` : ''}`);
    S.semRede = true; // solta a espera do tempo real desta aba
    await ctx.close();
  }

  const maisAvisos = (page) => page.locator('.k-mais');
  const lista = (page) => painel(page, 'Avisos na tela');
  /** Toca no botão do aviso: no rodapé, se ele está lá; senão, pela lista. */
  async function tocar(page, nome) {
    const direto = botao(page.locator('.k-rodape'), nome);
    if (await direto.count()) return direto.click();
    await maisAvisos(page).click();
    return botao(lista(page), nome).click();
  }
  /** Os avisos que esta tela mostra, na ordem dela. */
  async function naTela(page) {
    if (!(await maisAvisos(page).count())) return page.locator('.k-rodape .k-letreiro').evaluateAll((els) => els.map((e) => e.firstChild.textContent));
    await maisAvisos(page).click();
    const titulos = await lista(page).locator('li > b').allTextContents();
    await maisAvisos(page).click();
    return titulos;
  }
  const mostraOsAvisos = async (page, titulos, rotulo) => {
    let veio = [];
    ok(await ate(async () => igual((veio = await naTela(page)), titulos), 8000), `${rotulo}${igual(veio, titulos) ? '' : ` (foi: ${veio.join(' | ')})`}`);
  };
  const NOME_DA_TECLA = { ',': 'Vírgula', '-': 'Trocar o sinal: menos ou mais' };
  /** Aperta as teclas da tela. */
  async function teclar(q, texto) {
    const teclado = q.getByRole('group', { name: 'Teclado de números', exact: true });
    for (const t of texto) await botao(teclado, NOME_DA_TECLA[t] ?? t).click();
  }
  const visor = (q) => q.getByLabel(/^Quanto marca (o visor|agora)\?$/);
  const pessoa = (q, nome, rotulo = 'Quem mediu') => botao(q.getByRole('group', { name: rotulo, exact: true }), nome);
  const escolhida = async (q, nome, rotulo) => (await pessoa(q, nome, rotulo).getAttribute('aria-pressed')) === 'true';
  const voltouARede = (page, S) => {
    S.semRede = false;
    return page.evaluate(() => window.dispatchEvent(new Event('online')));
  };
  const recadoCurto = (page, trechos, rotulo) => mostra(page.locator('.k-toast.on'), trechos, rotulo);

  // ───────────────────────────────────────────── em cada largura, cada peça aberta ─────────────
  for (const [w, h] of [...larguras.map((x) => [x, x < 700 ? 820 : 900]), [1024, 600]]) {
    for (const [tema, escala] of [['claro', 1], ['escuro', 1.5]]) {
      const onde = `${w}×${h} ${tema} ${escala * 100}%`;
      const t = await abrir({ w, h, tema, escala });
      const { page, S, faixas } = t;
      const inteiro = async (oQue, peca, sel = '.k-medida') => {
        await conferir(page, `${onde}, ${oQue}`, peca, sel);
        const { achados, pequenos } = await medirOKds(page);
        const juntos = [...achados, ...pequenos.map((x) => `toque ${x}`), ...(await semContraste(page))];
        ok(!juntos.length, `${onde}, ${oQue}: nada cortado, toque de 48 px e texto que se lê${juntos.length ? ` (${umaLinha(juntos.join('; '), 420)})` : ''}`);
        if ([375, 1024, 1280].includes(w)) await page.screenshot({ path: foto(`${w}x${h}-${tema}-${umaLinha(oQue, 40).replace(/[^\wÀ-ÿ]+/g, '-')}.png`) });
      };
      ok(await ate(() => lidos(S).length === 5, 8000), `${onde}: os quadros são lidos antes do toque`);

      await maisAvisos(page).click();
      await mostra(lista(page), ['Avisos na tela (6)', 'Medir: Freezer da batata', 'Medida das 10:00. Tem de ficar: −18 °C ou menos.', 'Fora da faixa: Geladeira dos molhos'], `${onde}: a lista dos avisos`);
      await inteiro('a lista', lista(page), '.k-lista');
      await botao(lista(page), 'Anotar: Freezer da batata').click();
      let q = painel(page, 'Anotar: freezer da batata');
      if (escala === 1 && w >= 760) ok(await q.evaluate((el) => el.scrollHeight <= el.clientHeight + 1), `${onde}: o teclado inteiro à vista, sem rolar`);
      await teclar(q, '18,4');
      await mostra(q, ['−18 °C ou menos', 'Ninguém mediu ainda', '11:0', 'Faltou o sinal de menos?', 'É −18,4 °C', 'É 18,4 °C mesmo', 'Rafael S.', 'Outra pessoa'], `${onde}: o teclado, com a pergunta do sinal`);
      await inteiro('o teclado', q);
      await page.keyboard.press('Escape');
      ok(await sumiu(q), `${onde}: o Esc fecha o quadro`);

      await tocar(page, 'Abrir: Geladeira dos molhos');
      q = painel(page, 'Fora da faixa: Geladeira dos molhos');
      await mostra(q, ['8,4 °C. Tem de ficar: abaixo de 5 °C', 'O que conferir', 'A borracha está inteira?', 'E a comida que estava dentro?', 'A regra nacional não diz o que fazer.', 'Segue em uso', 'Ciente', 'Medir agora'], `${onde}: o que saiu da faixa`);
      await inteiro('fora da faixa', q);
      await page.keyboard.press('Escape');
      await tocar(page, 'Abrir: Caldo de feijão');
      q = painel(page, 'Passou do tempo de esfriar: Caldo de feijão');
      await mostra(q, ['Passou do tempo', 'Tinha de chegar a 10 °C até as 10:30. Saiu do fogo às 08:30.', 'O que foi feito com a comida?', 'Quem está respondendo'], `${onde}: a comida que passou do tempo`);
      await inteiro('passou do tempo', q);
      await page.keyboard.press('Escape');

      // a conexão cai: a medida fica nesta tela
      S.semRede = true;
      await tocar(page, 'Anotar: Molho da casa');
      q = painel(page, 'Anotar: molho da casa');
      await mostra(q, ['Tem de chegar', 'A 10 °C até as 11:20', 'Quanto marca agora?'], `${onde}: a comida que esfria`);
      await teclar(q, '14');
      await pessoa(q, 'Rafael S.').click();
      await botao(q, 'Anotar').click();
      await mostra(painel(page, 'Guardado: molho da casa'), ['Guardado neste aparelho, com a hora de agora. Sobe sozinho quando a conexão voltar.', 'Medir o próximo: geladeira dos molhos'], `${onde}: sem conexão, a medida fica guardada`);
      await inteiro('guardado', painel(page, 'Guardado: molho da casa'));
      await page.keyboard.press('Escape');
      await mostra(faixas, ['Sem conexão', '1 medida guardada neste aparelho.', 'Molho da casa: 14 °C, às 11:0', 'Sobe sozinha quando a conexão voltar.'], `${onde}: a faixa das guardadas`);
      await inteiro('a faixa das guardadas', botao(faixas, 'Tentar agora'), '.k-faixas');
      S.proximas = [R['recusa · desligada']];
      await voltouARede(page, S);
      await mostra(faixas, ['Esta medida não entrou. Molho da casa: 14 °C, às 11:0', 'A rotina das medidas está desligada nesta loja.'], `${onde}: a medida que o servidor recusou`);
      await inteiro('a recusada', botao(faixas, 'Tirar daqui: Molho da casa'), '.k-faixas');
      await fim(t, onde);
    }
  }

  // ───────────────────────────────────────────── a volta inteira pelos equipamentos ─────────────
  {
    const t = await abrir();
    const { page, S, rodape } = t;
    await mostra(rodape, ['▲ Atenção', 'Medir: Molho da casa', 'Tem de chegar a 10 °C até as 11:20.', '6 avisos'], 'a comida que esfria vem na frente');
    await mostraOsAvisos(
      page,
      ['Medir: Molho da casa', 'Passou do tempo de esfriar: Caldo de feijão', 'Fora da faixa: Geladeira dos molhos', 'Medir de novo: Geladeira dos molhos', 'Medir: Freezer da batata', 'Medir: Estufa do balcão'],
      'e o pedido de medir equipamento espera atrás de todos',
    );
    ok(await ate(() => lidos(S).length === 5), 'cada quadro é lido antes do toque');
    await foi(() => [...lidos(S)].sort(), [MOLHOS, BATATA, ESTUFA, MOLHO, CALDO].sort(), 'um de cada: a geladeira que tem dois avisos também');

    // o teclado da tela
    await tocar(page, 'Anotar: Freezer da batata');
    let q = painel(page, 'Anotar: freezer da batata');
    ok(await comOFoco(visor(q)), 'o quadro abre com o foco no número');
    ok((await visor(q).getAttribute('inputmode')) === 'none', 'e o teclado do aparelho não sobe por cima do da tela');
    await mostra(q, ['Exemplo: -18,5.'], 'o exemplo é o do tipo do equipamento, como se digita');
    ok(await botao(q, 'Anotar').isDisabled(), 'sem o número, não há o que anotar');
    await teclar(q, ',5');
    ok((await visor(q).inputValue()) === '0,5', 'a vírgula antes do número vale "0,"');
    for (let i = 0; i < 3; i++) await botao(q, 'Apagar o último número').click();
    await teclar(q, '18');
    ok(await botao(q, 'Anotar').isDisabled(), 'sem o sinal de menos, a medida espera a resposta');
    await botao(q, 'É −18 °C').click();
    ok((await visor(q).inputValue()) === '-18', 'a resposta põe o sinal');
    await teclar(q, ',4');
    await mostra(q, ['Na faixa'], 'e a tela diz como ficou');
    ok(await comOFoco(visor(q)), 'as teclas da tela não tiram o foco do número');
    await page.mouse.click(4, 4);
    ok((await q.isVisible()) && (await visor(q).inputValue()) === '-18,4', 'tocar fora não fecha: o número não se perde');
    // quem mediu
    ok(!(await q.locator('[aria-pressed="true"]').count()), 'ninguém vem escolhido, nem quem abriu a tela');
    await visor(q).press('Enter');
    await mostra(q, ['Falta dizer quem mediu.'], 'sem dizer quem mediu, nada vai');
    ok(!S.envios.length, 'nada chegou ao servidor');
    await pessoa(q, 'Rafael S.').click();
    let soltar;
    S.portao = new Promise((r) => (soltar = r));
    await visor(q).press('Enter');
    await mostra(q, ['Anotando…'], 'enquanto manda, o botão diz');
    await visor(q).press('Enter');
    soltar();
    S.portao = null;
    q = painel(page, 'Anotado: freezer da batata');
    await mostra(q, ['Anotado, com a hora de agora.', 'Medir o próximo: molho da casa'], 'anotado, o quadro oferece o próximo');
    await mandou(() => envios(S, 'medida'), { equipamentoId: BATATA, valor: '-18,4', quemId: RAFAEL.id }, 'a medida vai uma vez só, com quem mediu e sem hora (é a do servidor)');
    ok(S.envios[0].loja === LOJA.id, 'na loja do equipamento');

    // o próximo: a comida que esfria, com a mesma pessoa e o teclado de verdade
    await botao(q, 'Medir o próximo: molho da casa').click();
    q = painel(page, 'Anotar: molho da casa');
    ok(await comOFoco(visor(q)), 'o próximo abre com o foco no número');
    ok(await escolhida(q, 'Rafael S.'), 'e com quem mediu o de antes');
    await page.keyboard.type('14');
    await page.keyboard.press('Enter');
    q = painel(page, 'Anotado: molho da casa');
    await mostra(q, ['Medir o próximo: geladeira dos molhos'], 'do que esfria para a geladeira');
    await mandou(() => envios(S, 'medida'), { esfriamentoId: MOLHO, valor: '14', quemId: RAFAEL.id }, 'a medida do que esfria', 2);
    await botao(q, 'Medir o próximo: geladeira dos molhos').click();
    q = painel(page, 'Anotar: geladeira dos molhos');
    await visor(q).fill('89');
    await mostra(q, ['mesmo'], 'o número que parece engano vira pergunta também');
    await visor(q).fill('8,9');
    await mostra(q, ['Fora da faixa', 'Anoto assim mesmo e peço outra medida às 11:3'], 'fora da faixa, a tela diz que pede outra');
    await pessoa(q, 'Téo').click();
    ok(await comOFoco(visor(q)), 'escolher a pessoa devolve o foco ao número');
    await page.keyboard.press('Enter');

    // fora da faixa: o que conferir e a comida
    q = painel(page, 'Anotado: geladeira dos molhos');
    await mostra(q, ['8,9 °C. Tem de ficar: abaixo de 5 °C', 'Às 10:04, estava em 8,4 °C. Medir de novo às 11:37.', 'O que conferir', 'E a comida que estava dentro?', 'Quem decide é quem responde pela cozinha. Eu anoto.'], 'fora da faixa, o quadro mostra o que conferir, já com a medida nova');
    await mandou(() => envios(S, 'medida'), { equipamentoId: MOLHOS, valor: '8,9', quemId: TEO.id }, 'com a outra pessoa', 3);
    ok(await escolhida(q, 'Téo', 'Quem está respondendo'), 'quem mediu é quem está respondendo');
    S.cortes = 1;
    await botao(q, 'Separei').click();
    await mostra(q, ['Sem conexão com o servidor. Não deu para confirmar: tente de novo, e nada entra duas vezes.'], 'sem resposta, a tela não diz que anotou');
    const primeira = envios(S, 'decisao')[0]?.id;
    await botao(q, 'Separei').click();
    await mostra(q, ['Já anotado', 'Separei. Rafael S., às 10:41.'], 'a decisão aparece no quadro');
    ok((await mandou(() => envios(S, 'decisao'), { medidaId: MEDIDO_DE_NOVO.comida.medidaId, destino: 'separei', quemId: TEO.id }, 'a decisão leva a medida nova, o destino e quem respondeu', 2)) === primeira, 'com o mesmo id da primeira tentativa');
    await botao(q, 'Fechar').click();
    ok((await sumiu(q)) && (await comOFoco(maisAvisos(page))), 'fechado, o foco volta ao rodapé');
    await mostraOsAvisos(page, ['Passou do tempo de esfriar: Caldo de feijão', 'Fora da faixa: Geladeira dos molhos', 'Medir: Estufa do balcão'], 'o que foi medido saiu do rodapé; o que espera uma resposta continua');

    // o "Ciente" e o que outra tela responde
    const [FORA, PASSOU, PEDE_ESTUFA] = ['Fora da faixa: Geladeira dos molhos', 'Passou do tempo de esfriar: Caldo de feijão', 'Medir: Estufa do balcão'].map(avisoDe);
    await tocar(page, 'Abrir: Geladeira dos molhos');
    await botao(painel(page, FORA.titulo), 'Ciente').click();
    ok(await ate(() => S.envios.some((e) => e.rota === 'ciente' && e.id === FORA.id)), 'o "Ciente" vai ao servidor');
    await mostraOsAvisos(page, [PASSOU.titulo, PEDE_ESTUFA.titulo], 'e o aviso sai');
    await tocar(page, 'Abrir: Caldo de feijão');
    q = painel(page, PASSOU.titulo);
    await pessoa(q, 'Rafael S.', 'Quem está respondendo').click();
    await botao(q, 'Descartei').click();
    await mostra(painel(page, 'Anotado: caldo de feijão'), ['Anotado.', 'Medir o próximo: estufa do balcão'], 'a decisão da comida que passou do tempo');
    await mandou(() => envios(S, 'decisao'), { esfriamentoId: CALDO, destino: 'descartei', quemId: RAFAEL.id }, 'com quem respondeu', 3);
    S.avisos = S.avisos.filter((a) => a.id !== PASSOU.id);
    S.eventos.push(['kds:aviso-ciente', { id: PASSOU.id, por: 'Rafael Souza' }]);
    await botao(painel(page, 'Anotado: caldo de feijão'), 'Medir o próximo: estufa do balcão').click();
    q = painel(page, 'Anotar: estufa do balcão');
    ok(!(await botao(q, 'Ciente').count()), 'o pedido de medir não tem "Ciente": ele sai com a medida');
    const leituras = lidos(S).length;
    S.avisos = [];
    S.eventos.push(['kds:aviso-ciente', { id: PEDE_ESTUFA.id, por: 'Téo Ramos' }]);
    await mostra(q, ['Este pedido já saiu da tela. Veja a última medida antes de anotar outra.'], 'outra tela respondeu enquanto o quadro estava aberto: ele diz');
    ok(await ate(() => lidos(S).length > leituras), 'e lê a última medida de novo');
    await page.keyboard.press('Escape');
    ok(!(await page.locator('.k-rodape').count()), 'com tudo respondido, o rodapé fica vazio');

    // o aviso ao vivo, e o que volta a valer com o mesmo id
    S.avisos = [{ ...PEDE_ESTUFA, em: new Date(AGORA).toISOString() }];
    S.eventos.push(['kds:alerta', { ...S.avisos[0], som: false }]);
    await mostra(rodape, ['Medir: Estufa do balcão', 'Medida das 11:00. Tem de ficar: acima de 60 °C.'], 'o pedido que volta a valer, com o mesmo id, reaparece');
    await tocar(page, 'Anotar: Estufa do balcão');
    q = painel(page, 'Anotar: estufa do balcão');
    await teclar(q, '65');
    ok(await escolhida(q, 'Rafael S.'), 'a tela ainda lembra quem respondeu por último');
    await botao(q, 'Anotar').click();
    await recadoCurto(page, ['Anotado, com a hora de agora.'], 'sem outro esperando, o quadro fecha com o recado curto');
    ok((await sumiu(q)) && !(await page.locator('.k-rodape').count()), 'e o rodapé fica vazio');
    await fim(t, 'a volta pelos equipamentos');
  }

  // ───────────────────────────────────────────── o que mudou enquanto a pessoa media ─────────────
  {
    const t = await abrir();
    const { page, S } = t;
    await tocar(page, 'Anotar: Freezer da batata');
    let q = painel(page, 'Anotar: freezer da batata');
    // o teclado de verdade, com o quadro já aberto: o sinal pode vir depois do número
    const marca = (v) => ate(async () => (await visor(q).inputValue()) === v, 3000);
    ok(await comOFoco(visor(q)), 'o quadro que se abre pelo rodapé também põe o foco no número');
    await page.keyboard.type('18-');
    ok(await marca('-18'), 'no teclado de verdade, o menos depois do número também vale');
    await page.keyboard.press('+');
    ok(await marca('18'), 'e o mais tira');
    await botao(q, 'É 18 °C mesmo').click();
    await mostra(q, ['Fora da faixa'], 'o freezer que parou: a pessoa confirma');
    await page.keyboard.press('Escape');
    await sumiu(q);

    // a geladeira virou freezer no cadastro depois que o quadro abriu: quem pergunta do sinal é o servidor
    await tocar(page, 'Anotar: Geladeira dos molhos');
    q = painel(page, 'Anotar: geladeira dos molhos');
    await teclar(q, '18,4');
    await q.getByLabel('Quem mediu: outra pessoa', { exact: true }).selectOption({ label: 'Ana' });
    S.proximas = [R['recusa · faltou o sinal']];
    await botao(q, 'Anotar').click();
    await mostra(q, [R['recusa · faltou o sinal'].message], 'a pergunta que o servidor faz aparece no quadro');
    ok(await botao(q, 'É −18,4 °C').isVisible(), 'com as duas respostas');
    S.proximas = [R['recusa · desligada']];
    await botao(q, 'É 18,4 °C mesmo').click();
    const pendentes = () => S.pedidos.filter((x) => x.p === '/kds/avisos/pendentes').length;
    const antes = pendentes();
    S.avisos = [];
    await botao(q, 'Anotar').click();
    await recadoCurto(page, [R['recusa · desligada'].message], 'a rotina foi desligada no meio: a tela diz');
    ok((await sumiu(q)) && (await ate(() => pendentes() > antes)), 'fecha o quadro e lê os avisos de novo');
    ok(await sumiu(page.locator('.k-rodape')), 'os pedidos que não valem mais saem');
    const [primeira, segunda] = envios(S, 'medida');
    await foi({ ...segunda, id: '' }, { id: '', equipamentoId: MOLHOS, valor: '18,4', confirmado: true, quemId: EQUIPE.find((p) => p.nome === 'Ana').id }, 'quem não está no turno sai da lista, e o "é isso mesmo" vai junto');
    ok(primeira.id === segunda.id, 'as duas tentativas são a mesma medida');
    await fim(t, 'o que mudou no meio');
  }
  {
    // o equipamento que saiu de uso, e o quadro que não abriu
    const S = servidor({ quadros: new Map([[BATATA, { ...R['painel · batata'], emUso: false }]]) });
    const t = await abrir({ S });
    await tocar(t.page, 'Anotar: Freezer da batata');
    const q = painel(t.page, 'Anotar: freezer da batata');
    await mostra(q, ['Este equipamento saiu de uso.'], 'o equipamento que saiu de uso não se mede');
    ok(!(await visor(q).count()), 'e o teclado nem aparece');
    await fim(t, 'fora de uso');
  }

  // ───────────────────────────────────────────── sem conexão ─────────────
  {
    const t = await abrir();
    const { page, S, faixas } = t;
    ok(await ate(() => lidos(S).length === 5), 'com a conexão, os quadros são lidos');
    S.semRede = true;
    const quando = relogioDoServidor(S);
    await tocar(page, 'Anotar: Freezer da batata');
    let q = painel(page, 'Anotar: freezer da batata');
    await mostra(q, ['−18 °C ou menos'], 'sem conexão, o quadro abre com o que já foi lido');
    await teclar(q, '18,4-');
    await pessoa(q, 'Téo').click();
    await botao(q, 'Anotar').click();
    await mostra(painel(page, 'Guardado: freezer da batata'), ['Guardado neste aparelho, com a hora de agora.'], 'a medida fica guardada');
    await botao(painel(page, 'Guardado: freezer da batata'), 'Fechar').click();
    const SEM_A_BATATA = ['Medir: Molho da casa', 'Passou do tempo de esfriar: Caldo de feijão', 'Fora da faixa: Geladeira dos molhos', 'Medir de novo: Geladeira dos molhos', 'Medir: Estufa do balcão'];
    await mostraOsAvisos(page, SEM_A_BATATA, 'e o pedido respondido sai desta tela enquanto ela espera');
    await tocar(page, 'Abrir: Geladeira dos molhos');
    q = painel(page, 'Fora da faixa: Geladeira dos molhos');
    await pessoa(q, 'Téo', 'Quem está respondendo').click();
    await botao(q, 'Separei').click();
    await mostra(q, ['Sem conexão com o servidor. Não deu para confirmar'], 'a decisão não fica guardada, e a tela diz');
    await page.keyboard.press('Escape');
    ok(!S.envios.length, 'nada chegou ao servidor');

    // a tela recarrega, ainda sem conexão
    await page.reload();
    await mostra(faixas, ['1 medida guardada neste aparelho.', 'Freezer da batata: −18,4 °C, às 11:0'], 'recarregada sem conexão, a tela continua com a medida');
    await voltouARede(page, S);
    ok(await ate(() => envios(S, 'medida').length === 1, 10_000), 'a conexão volta, e a medida sobe sozinha');
    await ate(async () => !(await faixas.textContent()).includes('guardada neste aparelho'));
    await semOTrecho(faixas, 'guardada neste aparelho', 'a faixa some');
    const { id: _, medidoEm, margemMs, ...resto } = envios(S, 'medida')[0] ?? {};
    await foi(resto, { equipamentoId: BATATA, valor: '-18,4', quemId: TEO.id }, 'com quem mediu');
    const desvio = Date.parse(medidoEm) - quando;
    ok(desvio >= -3000 && desvio < 20_000 && Number.isInteger(margemMs), `e com a hora em que foi feita (${desvio} ms depois de cair a conexão, margem de ${margemMs} ms)`);
    await mostraOsAvisos(page, SEM_A_BATATA, 'o pedido que ela respondeu não volta');
    ok(envios(S, 'medida').length === 1, 'e ela subiu uma vez só');
    await fim(t, 'sem conexão');
  }

  // ───────────────────────────────────────────── o KDS só com o código do aparelho ─────────────
  {
    const t = await abrir({ soOCodigo: true });
    const { page, S, faixas } = t;
    await tocar(page, 'Anotar: Molho da casa');
    let q = painel(page, 'Anotar: molho da casa');
    ok(!(await q.locator('[aria-pressed="true"]').count()), 'só com o código, a tela não sabe quem está nela: a pessoa diz');
    await teclar(q, '12,5');
    await pessoa(q, 'Téo').click();
    await botao(q, 'Anotar').click();
    await mostra(painel(page, 'Anotado: molho da casa'), ['Medir o próximo: geladeira dos molhos'], 'a medida entra');
    await mandou(() => envios(S, 'medida'), { esfriamentoId: MOLHO, valor: '12,5', quemId: TEO.id }, 'com quem mediu');
    await page.keyboard.press('Escape');
    await tocar(page, 'Abrir: Geladeira dos molhos');
    await botao(painel(page, 'Fora da faixa: Geladeira dos molhos'), 'Ciente').click();
    ok(await ate(() => S.envios.some((e) => e.rota === 'ciente')), 'o "Ciente" também');
    // sem conexão: guardada, e sobe pela mesma porta depois de recarregar
    S.semRede = true;
    await tocar(page, 'Anotar: Estufa do balcão');
    q = painel(page, 'Anotar: estufa do balcão');
    await teclar(q, '64');
    await pessoa(q, 'Rafael S.').click();
    await botao(q, 'Anotar').click();
    await mostra(faixas, ['1 medida guardada neste aparelho.', 'Estufa do balcão: 64 °C'], 'sem conexão, ela fica nesta tela');
    await page.reload();
    await dormir(600);
    await voltouARede(page, S);
    ok(await ate(() => envios(S, 'medida').length === 2, 40_000), 'recarregada e com a conexão de volta, a medida sobe');
    ok(S.envios.filter((e) => e.rota !== 'ciente').every((e) => e.doAparelho), 'pela porta do aparelho');
    const medidas = S.pedidos.filter((x) => /medidas|avisos|fila/.test(x.p));
    ok(medidas.length > 8 && medidas.every((x) => x.p.startsWith('/producao/aparelho/') && x.codigo === CODIGO), 'todas as chamadas levam o código, e nenhuma pede pessoa logada');
    await fim(t, 'só com o código');
  }

  // ───────────────────────────────────────────── o KDS no uso "teclado", o histórico e os tipos de aviso ─────────
  {
    const t = await abrir({ uso: 'teclado' });
    const { page, S } = t;
    await tocar(page, 'Anotar: Molho da casa');
    const q = painel(page, 'Anotar: molho da casa');
    ok(await comOFoco(visor(q)), 'no uso "teclado", o quadro toma o foco do campo da senha');
    await page.keyboard.type('14');
    ok(await ate(async () => (await visor(q).inputValue()) === '14', 3000), 'e os números vão para a medida');
    await page.keyboard.press('Escape');
    ok((await sumiu(q)) && !S.envios.length, 'o Esc fecha sem mandar');
    await page.keyboard.type('12');
    ok(await sumiu(q), 'e os números voltam a ser da senha');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.locator('[aria-label="Configurar este KDS"]').click();
    await page.locator('.k-gtab', { hasText: 'Avisos' }).click();
    await mostra(page.locator('.k-tipos'), ['Medidas da cozinha'], 'o tipo de aviso aparece em "Avisos", para ligar e desligar em cada tela');
    await page.locator('.k-gtab', { hasText: 'Histórico' }).click();
    await mostra(page.locator('.k-hist'), ['Medir de novo: Geladeira dos molhos', 'Anotado: Rafael Souza às 11:07', 'Respondido: Rafael Souza às 11:07', 'Saiu sem resposta'], 'o histórico diz quem anotou, quem respondeu e o que saiu sem resposta');
    await fim(t, 'o teclado e o histórico');
  }
}
