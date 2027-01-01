// As peças que os roteiros de Prazos e sindicato dividem (`prazos-pessoas.mjs` e `gorjeta.mjs`): achar cada coisa pelo nome que a pessoa lê, o que
// a tela mandou ao servidor, e abrir e fechar a página com o relógio parado e a API simulada.
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, umaLinha } from './comum.mjs';
import { ate } from './medidas.mjs';

// ── achar pelo nome ─────────────────────────────────────────────────────────────────
const escapado = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s');
/** O nome inteiro da peça: o espaço duro que vem depois do "R$" vale como espaço. */
export const inteiro = (t) => new RegExp(`^${escapado(t)}$`);
export const comeca = (t) => new RegExp(`^${escapado(t)}`);
export const painel = (page, nome) => page.getByRole('dialog', { name: inteiro(nome) });
export const quadro = (page, nome) => page.getByRole('region', { name: inteiro(nome) });
export const botao = (onde, nome) => onde.getByRole('button', { name: inteiro(nome) });
export const elo = (onde, nome) => onde.getByRole('link', { name: comeca(nome) });
export const marca = (onde, nome) => onde.getByRole('checkbox', { name: comeca(nome) });
export const campo = (onde, nome) => onde.getByLabel(nome, { exact: true });
export const grupo = (page, nome) => page.getByRole('group', { name: inteiro(nome) });
export const aparece = (loc, prazo = 8000) => loc.first().waitFor({ state: 'visible', timeout: prazo }).then(() => true, () => false);
/** O diálogo aberto por um botão; `espera`: o campo que chega depois de ler o servidor (o PIN). */
export async function dialogo(page, onde, toque, titulo, espera) {
  await botao(onde, toque).first().click();
  const d = painel(page, titulo);
  await aparece(d);
  if (espera) await aparece(d.locator(espera));
  return d;
}

// ── o que foi ao servidor ─────────────────────────────────────────────────────────────
export const texto = (x) => umaLinha(JSON.stringify(x), 300);
export const envios = (S, rota) => S.envios.filter((e) => e.rota === rota);
export const ultimo = (S, rota) => envios(S, rota).at(-1)?.corpo;
export const semPedido = (corpo) => {
  if (!corpo) return corpo;
  const { pedido, ...resto } = corpo;
  return resto;
};
/** O último envio da rota levou este corpo (sem a chave do toque). Espera por ele. */
export const levou = (S, rota, corpo) => ate(() => isDeepStrictEqual(semPedido(ultimo(S, rota)), corpo));
/** A chave do toque: um UUID novo por tentativa, e o mesmo quando a resposta se perde. */
export const CHAVE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ── a página ──────────────────────────────────────────────────────────────────────
/** `padrao`: o servidor, a pessoa, o caminho e o que se espera ver, quando o caso não diz. `ligar(page, S)`: a API simulada. */
export function paginas({ nav, base, ok, ligar, loja, agora, padrao }) {
  /** Abre a página com a API simulada e o relógio parado no dia do exemplo. `S` guarda o que a tela pediu. */
  async function abrir(w, { S = padrao.servidor(), token = padrao.token, caminho = padrao.caminho, espera = padrao.espera } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx, loja);
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), token);
    // O papel chama a impressão sozinho: aqui só se anota que chamou.
    await ctx.addInitScript(() => {
      window.print = () => {
        window.__imprimiu = true;
      };
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(15_000);
    await page.clock.setFixedTime(agora);
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await ligar(page, S);
    await page.goto(base + caminho);
    await page.waitForSelector(espera);
    return { ctx, page, S, erros };
  }
  /** Fecha a página: nenhum erro nela, e nenhuma chamada que o servidor de exemplo não tenha gravado. */
  async function fim(r, { ctx, S, erros }) {
    ok(!erros.length, `${r}: sem erro na página${erros.length ? ` — ${umaLinha(erros[0])}` : ''}`);
    ok(!S.desconhecidos.length, `${r}: nenhuma chamada sem resposta gravada${S.desconhecidos.length ? ` — ${S.desconhecidos.join(' | ')}` : ''}`);
    await ctx.close();
  }
  return { abrir, fim };
}

/** Roda os blocos do roteiro, ou só os de `ROTEIRO_SO`. O bloco que para vira falha dele e não esconde os outros. */
export async function osBlocos(blocos, pecas) {
  const so = (process.env.ROTEIRO_SO ?? '').split(',').filter(Boolean);
  for (const bloco of blocos) {
    if (so.length && !so.includes(bloco.name)) continue;
    await bloco(pecas).catch((e) => pecas.ok(false, `${bloco.name}: o bloco parou — ${umaLinha(e?.message ?? e, 420)}`));
  }
}

// ── a virada da tabela para os cartões ────────────────────────────────────────────────────
/** Dois quadros depois: a lista está em tabela? E que caixas rolam para o lado, nem que seja 1 px? A faixa das partes, no celular, não conta (`medir`). */
const formaDaLista = (page) =>
  page.evaluate(
    () =>
      new Promise((pronto) => {
        const ver = () =>
          pronto({
            tabela: !!document.querySelector('main table'),
            rolam: [...document.querySelectorAll('main *')]
              .filter((el) => el.scrollWidth > el.clientWidth && ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && !(el.classList.contains('faixa-abas') && window.innerWidth < 640))
              .map((el) => `${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}`),
          });
        requestAnimationFrame(() => requestAnimationFrame(ver));
      }),
  );
/** Estreita a janela aos poucos e, em volta de cada largura em que a tabela muda de forma, 1 px por vez: em nenhuma sobra uma barra (ERR-2031). */
export async function aViradaDaTabela(page, ok, nome) {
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
  ok(viradas.length > 0, `virada, ${nome}: a tabela vira cartões (em ${viradas.join(', ') || 'nenhuma largura'})`);
  ok(!rolaram.length, `virada, ${nome}: em volta da mudança, 1 px por vez, nenhuma barra ${rolaram.slice(0, 5).join(' | ')}`);
}
