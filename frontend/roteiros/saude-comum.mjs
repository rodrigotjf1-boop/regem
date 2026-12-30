// O que os roteiros da saúde e segurança do trabalho têm em comum: a equipe (`saude-trabalho.mjs`), a loja (`saude-loja.mjs`) e os acidentes
// (`saude-acidentes.mjs`). Achar cada peça pelo que o leitor de tela diz dela, conferir o corpo de cada envio, abrir e fechar uma tela com o
// servidor simulado, e medir a peça aberta em cada largura.
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { ate, conferencias } from './medidas.mjs';
import { AGORA, CENTRO, PRESIDENTE, ligarServidor } from './saude-trabalho-simulada.mjs';

export const TELA = '/saude-trabalho';
export const AJUSTES = '/config/saude';
const FOTOS = [375, 1280];

// ── achar e ler ──────────────────────────────────────────────────────────────────────────
export const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
export const escapado = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s');
export const inteiro = (t) => new RegExp(`^${escapado(t)}$`);
const comeca = (t) => new RegExp(`^${escapado(t)}`);
export const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
export const quadro = (page, nome) => page.getByRole('region', { name: inteiro(nome) });
export const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
export const elo = (onde, nome) => onde.getByRole('link', { name: comeca(nome) });
export const campo = (onde, nome) => onde.getByLabel(nome, { exact: true });
export const escolha = (onde, nome) => onde.getByRole('radio', { name: inteiro(nome) });
export const ficha = (page, nome) => page.locator('main [role="group"][aria-label="Situação"]').getByRole('button', { name: new RegExp(`^${nome} \\d+$`) });
export const aparece = (loc, prazo = 8000) => loc.first().waitFor({ state: 'visible', timeout: prazo }).then(() => true, () => false);
export const texto = (x) => umaLinha(JSON.stringify(x), 300);
export const semEspera = (loc) => loc.isDisabled({ timeout: 2000 }).catch(() => false);
/** "2027-02-23" escrito como a tela escreve. */
export const dia = (iso) => iso.split('-').reverse().join('/');
export const osNomes = (loc) => loc.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') ?? e.textContent.trim()));
/** Os botões de uma linha na ordem da tela: o que ela pede vem antes dos outros. */
export const botoesDaLinha = (l) => [...l.botoes.filter((b) => b.destaque), ...l.botoes.filter((b) => !b.destaque)].map((b) => `${b.rotulo}: ${l.titulo}`);
/** As situações na tela, com a contagem. */
/** Só as que se veem: a Equipe, uma vez aberta, espera escondida enquanto a pessoa olha outra parte. */
export const situacoesNaTela = async (page) => (await page.locator('main [role="group"][aria-label="Situação"]:visible button').allTextContents()).map(limpo).join('|');
/** O diálogo aberto por um botão. O título é o do botão, quando não se diz outro. */
export async function dialogo(page, onde, toque, titulo = toque) {
  await botao(onde, toque).first().click();
  const d = painel(page, titulo);
  await aparece(d);
  return d;
}

// ── o que foi ao servidor ────────────────────────────────────────────────────────────────
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);
export const ultimo = (S, rota) => envios(S, rota).at(-1)?.corpo;
const semPedido = (corpo) => {
  if (!corpo) return corpo;
  const { pedido, ...resto } = corpo;
  return resto;
};
/** O último envio da rota levou este corpo (sem a chave do toque). Espera por ele. */
export const levou = (S, rota, corpo) => ate(() => isDeepStrictEqual(semPedido(ultimo(S, rota)), corpo));
/** Espera a rota receber o envio de número `n`: o de antes pode ter levado o mesmo corpo. */
export const chegaram = (S, rota, n) => ate(() => envios(S, rota).length === n);
export const CHAVE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DA_REDE = 'A resposta não chegou. Toque de novo: se já tinha gravado, não grava duas vezes.';
export const FOTO = { name: 'lista-assinada.jpg', mimeType: 'image/jpeg', buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]) };

/** O que a tela copia fica na página: a área de transferência de verdade é a do PC de quem roda o roteiro. */
export const guardarOCopiado = (page) =>
  page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => void (window.copiado = t) } });
  });
export const oCopiado = (page) => page.evaluate(() => window.copiado ?? null);
/** Toca e devolve o endereço da aba que abriu (a foto abre em outra). */
export async function emOutraAba(page, tocar) {
  const abre = page.waitForEvent('popup', { timeout: 8000 }).catch(() => null);
  await tocar();
  const aba = await abre;
  const url = aba && (await ate(() => aba.url().startsWith('blob:'), 5000)) ? aba.url() : '';
  await aba?.close();
  return url;
}

// ── abrir e fechar uma tela ──────────────────────────────────────────────────────────────
/** `servidor`, `caminho` e `espera`: os de sempre deste roteiro. */
export function abertura({ nav, base, ok }, { servidor, caminho: deSempre, espera: aEspera }) {
  return {
    /** Abre a página com a API simulada e o relógio parado no dia do exemplo. `S` guarda o que a tela pediu. `token` nulo: sem entrar. */
    async abrir(w, { S = servidor(), token = PRESIDENTE, caminho = deSempre, espera = aEspera } = {}) {
      const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
      await comALojaEscolhida(ctx, CENTRO);
      if (token) await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
      const page = await ctx.newPage();
      page.setDefaultTimeout(15_000);
      await page.clock.setFixedTime(AGORA);
      const erros = [];
      page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
      await ligarServidor(page, S);
      await page.goto(base + caminho);
      await page.waitForSelector(espera);
      return { ctx, page, S, erros };
    },
    /** Fecha a página: nenhum erro nela, e nenhuma chamada que o servidor de exemplo não tenha gravado. */
    async fim(r, { ctx, S, erros }) {
      ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
      ok(!S.desconhecidos.length, `${r}: nenhuma chamada sem resposta gravada${S.desconhecidos.length ? ` — ${umaLinha(S.desconhecidos.join(' | '), 400)}` : ''}`);
      await ctx.close();
    },
  };
}
/** Cada bloco por si: o que para vira falha dele e não esconde os outros. `ROTEIRO_SO=aLoja,asAcoes`: só esses (para acertar uma tela). */
export async function rodarBlocos(blocos, pecas) {
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  for (const bloco of blocos) {
    if (so.length && !so.includes(bloco.name)) continue;
    await bloco(pecas).catch((e) => pecas.ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}

// ── medir ────────────────────────────────────────────────────────────────────────────────
export function medidor({ ok, foto }) {
  const { conferir, esc } = conferencias(ok);
  const guardar = async (page, w, nome) => nome && FOTOS.includes(w) && page.screenshot({ path: foto(`${nome}-${w}.png`) }).catch(() => {});
  return {
    conferir,
    esc,
    guardar,
    /** Mede a tela, com a peça que prova que ela é a que se quer. */
    async aTela(page, w, nome, peca, daFoto) {
      await conferir(page, `${w}px ${nome}`, peca, 'main');
      await guardar(page, w, daFoto);
    },
    /** Abre o diálogo por um botão, mede e fecha com Esc: a peça de baixo continua. */
    async medirDialogo(page, w, onde, deBaixo, toque, titulo, { arrumar, nome, espera } = {}) {
      const d = await dialogo(page, onde, toque, titulo);
      if (espera) await aparece(d.locator(espera));
      await arrumar?.(d);
      await conferir(page, `${w}px "${titulo ?? toque}"`, d);
      await guardar(page, w, nome);
      await esc(page, d, deBaixo, `${w}px "${titulo ?? toque}"`);
    },
  };
}
/** Uma largura de cada vez: a que parar no meio não esconde as outras. */
export async function emCadaLargura(ok, larguras, naLargura, rotulo = '') {
  for (const w of larguras) await naLargura(w).catch((e) => ok(false, `${w}px${rotulo}: a largura parou — ${umaLinha(e?.message ?? e, 420)}`));
}
/** Trocar de largura com o diálogo aberto não o fecha nem apaga o que a pessoa digitou (ERR-347). */
export async function trocarDeLargura(ok, page, d, doCampo, valor) {
  for (const w of [375, 1440, 320]) {
    await page.setViewportSize({ width: w, height: 900 });
    await ate(() => page.evaluate((x) => window.innerWidth === x, w));
    await page.waitForTimeout(400);
    ok((await d.isVisible()) && (await doCampo.inputValue()) === valor, `de 1440 para ${w}px: o diálogo continua aberto, com o que foi digitado`);
  }
}

/** Dois quadros depois: a lista está em tabela? E que caixas rolam para o lado, nem que seja 1 px? */
const formaDaLista = (page) =>
  page.evaluate(
    () =>
      new Promise((pronto) => {
        const ver = () =>
          pronto({
            tabela: !!document.querySelector('main table'),
            rolam: [...document.querySelectorAll('main *')]
              .filter((el) => el.scrollWidth > el.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
              .map((el) => `${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}`),
          });
        requestAnimationFrame(() => requestAnimationFrame(ver));
      }),
  );
/** A virada da tabela para os cartões, 1 px por vez: em volta dela, nenhuma barra (ERR-2031). */
export async function aViradaDaLista({ abrir, fim, ok }, opcoes) {
  const a = await abrir(1720, opcoes);
  const { page } = a;
  await aparece(page.locator('main table'));
  const rolaram = [];
  const em = async (w) => {
    await page.setViewportSize({ width: w, height: 900 });
    let f = await formaDaLista(page);
    // A barra do instante antes da medida não conta: ela tem de sumir.
    for (let i = 0; i < 20 && f.rolam.length; i++) {
      await page.waitForTimeout(25);
      f = await formaDaLista(page);
    }
    if (f.rolam.length) rolaram.push(`${w}: ${f.rolam[0]}`);
    return f.tabela;
  };
  const viradas = [];
  let antes = await em(1720);
  for (let w = 1712; w >= 320; w -= 8) {
    const agora = await em(w);
    if (agora !== antes) viradas.push(w);
    antes = agora;
  }
  for (const v of viradas) for (let w = v + 10; w >= v - 2; w--) await em(w);
  ok(viradas.length > 0, `virada: a tabela vira cartões (em ${viradas.join(', ') || 'nenhuma largura'})`);
  ok(!rolaram.length, `virada: em volta da mudança, 1 px por vez, nenhuma barra ${rolaram.slice(0, 5).join(' | ')}`);
  await fim('virada', a);
}
