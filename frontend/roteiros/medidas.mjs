// Medidas e esperas dos roteiros de tela (V45), num lugar só: nenhuma barra para o lado, nada fora da janela, nenhum texto vazando ou
// esmagado, os campos de data e número inteiros, e a peça ABERTA na hora da medida. Nada de `waitForFunction`: ele usa `eval`, que a
// política de origens da tela recusa.
import { umaLinha } from './comum.mjs';

export const PAINEIS = '[role="dialog"], [role="alertdialog"]';

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
export const espacos = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
export const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** O mesmo conteúdo, seja qual for a ordem dos campos. */
const emOrdem = (v) => (Array.isArray(v) ? v.map(emOrdem) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, emOrdem(v[k])])) : v);
export const igual = (a, b) => JSON.stringify(emOrdem(a)) === JSON.stringify(emOrdem(b));
export const chaves = (o) => Object.keys(o ?? {}).sort().join(',');

// ── as medidas ───────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Nenhuma barra lateral, nada fora da janela, nenhum texto vazando da própria caixa (ERR-1748), na `main` e nos painéis. A caixa é a do
 * parágrafo: o valor na fonte de código, dentro dela, também conta. O botão conta sempre, também o que tem ícone (ERR-1986).
 */
export const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const soTexto = (el) => [...el.children].every((f) => f.classList.contains('sr-only') || getComputedStyle(f).display === 'inline');
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('main *, [role="dialog"] *, [role="alertdialog"] *')) {
      if (!el.getClientRects().length || el.closest('.faixa-abas')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.right > window.innerWidth + 1) achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.right)}>${window.innerWidth}`);
      const cs = getComputedStyle(el);
      if (
        /^(SPAN|P|B|STRONG|DD|DT|TD|TH|LABEL|H1|H2|H3|H4|A|LI|LEGEND|BUTTON|SUMMARY)$/.test(el.tagName) &&
        el.scrollWidth > el.clientWidth + 1 &&
        (el.tagName === 'BUTTON' || soTexto(el)) &&
        cs.overflowX === 'visible' &&
        cs.display !== 'inline' &&
        el.clientWidth > 0 &&
        (el.textContent ?? '').trim()
      )
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 24)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    for (const d of document.querySelectorAll('[role="dialog"], [role="alertdialog"]')) {
      const r = d.getBoundingClientRect();
      if (r.left < -1 || r.right > window.innerWidth + 1) achados.push(`painel fora da tela ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return [...new Set(achados)];
  });

/**
 * Texto esmagado (ERR-1822, LIC-958): (a) a palavra de letras partida em duas linhas (depois do hífen a quebra é a comum); (b) 3 linhas
 * ou mais com até 2 palavras por linha. As linhas saem dos topos dos retângulos de um `Range` sobre o TEXTO, nunca da altura da caixa, e
 * do PARÁGRAFO inteiro: o código na fonte dele, o negrito e o link contam junto com o texto em volta.
 */
export const esmagados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    const paragrafo = (el) => {
      let p = el;
      while (p.parentElement && getComputedStyle(p).display === 'inline') p = p.parentElement;
      return p;
    };
    for (const raiz of document.querySelectorAll(s)) {
      const porParagrafo = new Map();
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        const el = t.parentElement;
        if (!el || !t.textContent.trim() || !el.getClientRects().length || el.closest('.sr-only') || el.closest('option, select')) continue;
        const p = paragrafo(el);
        if (!porParagrafo.has(p)) porParagrafo.set(p, []);
        porParagrafo.get(p).push(t);
      }
      for (const [el, nos] of porParagrafo) {
        const topos = [];
        let palavras = 0;
        for (const t of nos) {
          const r = document.createRange();
          r.selectNodeContents(t);
          for (const c of r.getClientRects()) if (c.width > 0 && c.height > 0) topos.push(c.top);
          for (const m of t.textContent.matchAll(/\S+/g)) {
            palavras++;
            const limpo = m[0].replace(/^[("“'«]+|[)"”'».,;:!?]+$/g, '');
            if (!/^[A-Za-zÀ-ÿ-]{4,}$/.test(limpo)) continue;
            const ini = m.index + m[0].indexOf(limpo);
            for (const pedaco of limpo.matchAll(/[^-]{2,}/g)) {
              const rr = document.createRange();
              rr.setStart(t, ini + pedaco.index);
              rr.setEnd(t, ini + pedaco.index + pedaco[0].length);
              const tops = [...rr.getClientRects()].filter((c) => c.width > 0).map((c) => Math.round(c.top));
              if (new Set(tops).size > 1) achados.push(`palavra partida "${limpo}"`);
            }
          }
        }
        const altura = parseFloat(getComputedStyle(el).lineHeight) || 18;
        topos.sort((a, b) => a - b);
        let linhas = topos.length ? 1 : 0;
        for (let i = 1; i < topos.length; i++) if (topos[i] - topos[i - 1] > altura / 2) linhas++;
        if (linhas >= 3 && palavras / linhas <= 2) achados.push(`esmagado "${(el.textContent ?? '').trim().slice(0, 30)}" ${linhas} linhas em ${Math.round(el.getBoundingClientRect().width)} px`);
      }
    }
    return [...new Set(achados)];
  }, sel);

/** O valor em reais partido no meio ("R$ 16.000,0" numa linha e "0" na outra, ERR-2065): cabe na caixa e não rola, e só a linha conta. */
export const valoresPartidos = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    for (const raiz of document.querySelectorAll(s)) {
      const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode;
        if (!t.parentElement?.getClientRects().length || t.parentElement.closest('.sr-only, option, select')) continue;
        // O espaço de antes só conta com o sinal: no `pre-wrap`, o do fim da linha tem largura, e o valor inteiro na linha de baixo parecia partido.
        for (const m of t.textContent.matchAll(/(?:[-−+]\s?)?R\$\s*[\d.]+,\d\d/g)) {
          const r = document.createRange();
          // O espaço da frente não é do valor: no texto que guarda os espaços (`pre-wrap`), ele fica desenhado no fim da linha de cima.
          r.setStart(t, m.index + m[0].length - m[0].trimStart().length);
          r.setEnd(t, m.index + m[0].length);
          const tops = [...r.getClientRects()].filter((c) => c.width > 1).map((c) => Math.round(c.top));
          if (new Set(tops).size > 1) achados.push(`valor partido "${m[0].trim()}"`);
        }
      }
    }
    return [...new Set(achados)];
  }, sel);

/** ERR-227: a data e o número carregados cabem inteiros no campo, com o ícone do calendário ou as setas do número. */
export const camposCortados = (page, sel) =>
  page.evaluate((s) => {
    const achados = [];
    const c = document.createElement('canvas').getContext('2d');
    for (const raiz of document.querySelectorAll(s))
      for (const el of raiz.querySelectorAll('input[type="date"], input[type="number"]')) {
        if (!el.getClientRects().length || !el.value) continue;
        const cs = getComputedStyle(el);
        c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        const [a, m, d] = el.value.split('-');
        const mostrado = el.type === 'date' ? `${d}/${m}/${a}` : el.value;
        const precisa = c.measureText(mostrado).width + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + parseFloat(cs.borderLeftWidth) + parseFloat(cs.borderRightWidth) + (el.type === 'date' ? 28 : 18);
        if (el.offsetWidth + 0.5 < precisa) achados.push(`campo cortado "${mostrado}" ${el.offsetWidth}<${Math.ceil(precisa)}`);
      }
    return achados;
  }, sel);

// ── as esperas ───────────────────────────────────────────────────────────────────────────────────────────────────────
export async function ate(cond, prazo = 6000) {
  const fim = Date.now() + prazo;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fim) return false;
    await dormir(60);
  }
}
/** O texto (uma linha) até ter todos os trechos, ou o prazo. */
export async function chega(loc, trechos, prazo = 8000) {
  let t = '';
  let faltam = trechos;
  await ate(async () => {
    t = espacos(await loc.textContent({ timeout: 1000 }).catch(() => ''));
    faltam = trechos.filter((x) => !t.includes(espacos(x)));
    return !faltam.length;
  }, prazo);
  return { ok: !faltam.length, t, faltam };
}
export const sumiu = (loc, prazo = 5000) => ate(async () => (await loc.count()) === 0, prazo);
export const focoEm = (page, id) => ate(async () => (await page.evaluate(() => document.activeElement?.id ?? '')) === id, 3000);
/** O aviso no canto da tela, com o texto. */
export const avisou = (page, texto) => {
  const aviso = page.locator('[aria-live="polite"][aria-atomic="false"] [role="status"], [aria-live="polite"][aria-atomic="false"] [role="alert"]').filter({ hasText: texto });
  return ate(async () => (await aviso.count()) > 0, 6000);
};
/** Fecha os avisos do canto: eles ficam por cima do rodapé dos painéis. */
export async function semAvisos(page) {
  const fechar = page.getByRole('button', { name: 'Fechar aviso', exact: true });
  for (let i = 0; i < 6 && (await fechar.count()); i++) await fechar.first().click({ timeout: 1500 }).catch(() => {});
}

export const botao = (loc, nome) => loc.getByRole('button', { name: nome, exact: true });
export const painel = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
export const alerta = (page, nome) => page.getByRole('alertdialog', { name: nome, exact: true });

/** O relógio do navegador num instante escolhido: o "hoje" da tela sai dele, e o tempo continua andando. */
export const relogioEm = (ctx, instante) =>
  ctx.addInitScript((desvio) => {
    const Relogio = window.Date;
    const agora = () => Relogio.now() + desvio;
    window.Date = new Proxy(Relogio, {
      construct: (alvo, args, novo) => Reflect.construct(alvo, args.length ? args : [agora()], novo),
      get: (alvo, nome) => (nome === 'now' ? agora : Reflect.get(alvo, nome)),
    });
  }, instante - Date.now());

/** As duas conferências que se repetem em cada largura. */
export function conferencias(ok) {
  return {
    /**
     * A peça ABERTA na hora da medida (ERR-347), sem barra para o lado, sem vazar e sem esmagar. A tela se arruma um instante depois de abrir
     * ou de mudar de tamanho (a lista vira cartões quando mede o espaço novo): reprova o que CONTINUA errado, não o que estava a caminho.
     */
    async conferir(page, rotulo, peca, sel = PAINEIS) {
      // A foto do papel se prepara numa tarefa de fundo do navegador, que numa máquina ocupada passa de 3 s (30/12).
      const aberta = await ate(() => peca.isVisible(), 12000);
      let achados = [];
      await ate(async () => {
        achados = [...(await medir(page)), ...(await esmagados(page, sel)), ...(await camposCortados(page, sel))];
        return !achados.length;
      }, 3000);
      ok(aberta && !achados.length, `${rotulo}: aberta e inteira (${aberta ? '' : 'NÃO está aberta; '}${umaLinha(achados.join('; '), 420)})`);
    },
    /** O Esc fecha o painel de cima, e o de baixo continua (ERR-275). */
    async esc(page, deCima, deBaixo, rotulo) {
      await page.keyboard.press('Escape');
      const fechou = await sumiu(deCima);
      ok(fechou && (!deBaixo || (await deBaixo.isVisible())), `${rotulo}: o Esc fecha só o de cima`);
    },
  };
}
