// Roteiro de tela da ENTREGA PELO BAIRRO no checkout do cardápio online (C8, 22/12/2026 — a primeira noite de uma loja só
// com o Regem: a rua que o mapa do navegador não achava travava o pedido). Um cardápio de EXEMPLO (loja de demonstração),
// a API e o mapa simulados. Confere, em cada largura (modelo "fluxo") e no "balcao" em duas:
//  • a rua que o mapa não acha abre o campo "Bairro" com a saída "Usar minha localização";
//  • o bairro cortado pelas áreas: a frase do atendente ("só uma parte do bairro"), nunca "não entregamos", e o pedido
//    não avança;
//  • o bairro inteiro numa área: "Entregamos em …", a taxa dela, o rótulo "Ponto de referência" e o pedido só avança com
//    ele; a conferência vai ao servidor com a rua, o número e o bairro, e o ponto do mapa nunca vai no corpo;
//  • nenhuma barra para o lado, e nenhum erro de script.
import { responder, umaLinha } from './comum.mjs';
import { MENU as MENU_BASE } from './cardapio-para-voce.mjs';

const TOKEN = 'loja-demo-c8';
const L = [-22.8436, -43.2784];
const canto = (dLat, dLng) => [Math.round((L[0] + dLat) * 1e6) / 1e6, Math.round((L[1] + dLng) * 1e6) / 1e6];
const MENU = {
  ...MENU_BASE,
  loja: { ...MENU_BASE.loja, areaModo: 'mapa', lojaLat: L[0], lojaLng: L[1], endereco: { cidade: 'Cidade de Exemplo' } },
  tipos: { delivery: true, retirada: true, local: false },
  abertoPorTipo: { entrega: true, retirada: true, local: false },
  areas: [
    {
      poligono: [canto(0.006, -0.008), canto(0.007, 0.006), canto(-0.002, 0.009), canto(-0.007, 0.003), canto(-0.005, -0.008)],
      taxa: 7,
      tempoMin: 30,
      tempoMax: 45,
      pedidoMinimo: null,
      freteGratisAcima: null,
      ordem: 0,
    },
  ],
};
const CORTADO = {
  situacao: 'sem_localizacao',
  taxa: 0,
  nome: null,
  peloBairro: false,
  pedidoMinimo: null,
  freteGratisAcima: null,
  tempoMin: null,
  tempoMax: null,
  mensagem:
    'A nossa área de entrega pega só uma parte do bairro "Jardim Cinco": pelo bairro não dá para confirmar. Toque em "Usar minha localização" para conferir a sua casa.',
};
const INTEIRO = {
  situacao: 'ok',
  taxa: 7,
  nome: 'Jardim Um',
  peloBairro: true,
  pedidoMinimo: null,
  freteGratisAcima: null,
  tempoMin: 30,
  tempoMax: 45,
  mensagem: 'Entregamos em Jardim Um. A sua rua não aparece no mapa: informe um ponto de referência para o entregador achar a casa.',
};

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.hs')) continue; // as fileiras que deslizam de propósito
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      // O texto que vaza da própria caixa (V45, ERR-1748): só nos blocos novos.
      if (el.closest('[data-campo="bairroDito"], [data-campo="referencia"]') && el.scrollWidth > el.clientWidth + 1 && cs.overflowX === 'visible' && el.clientWidth > 0)
        achados.push(`vaza ${el.tagName.toLowerCase()}#${el.id || ''} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });
// O que o rodapé diz que falta (o botão "falta" do fluxo ou a dica dos outros modelos).
const falta = (page) =>
  page.evaluate(() => {
    const el = document.querySelector('button.p-btn.falta, p.p-hint');
    return el ? el.textContent.replace(/\s+/g, ' ').trim() : '';
  });

export default async function roteiroEntregaPeloBairro({ nav, base, ok, foto, larguras }) {
  async function abrir(w, tema) {
    const conferencias = [];
    const buscasDoMapa = [];
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    // O mapa do navegador (Nominatim ou Google): nenhuma rua deste roteiro existe nele.
    await page.route(
      (u) => u.hostname === 'nominatim.openstreetmap.org' || u.hostname === 'maps.googleapis.com',
      (route) => {
        const u = new URL(route.request().url());
        buscasDoMapa.push(u.searchParams.get('q') ?? u.searchParams.get('address') ?? '');
        return responder(route, u.hostname === 'maps.googleapis.com' ? { results: [] } : []);
      },
    );
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === `/publico/cardapio/${TOKEN}`) return responder(route, MENU);
      if (p === `/publico/cardapio/${TOKEN}/entrega`) {
        const corpo = route.request().postDataJSON() ?? {};
        conferencias.push(corpo);
        const bairro = String(corpo.bairro ?? '').toLowerCase();
        return responder(route, bairro === 'jardim um' ? INTEIRO : CORTADO);
      }
      if (route.request().method() === 'POST') return responder(route, { ok: true });
      return responder(route, {});
    });
    await page.goto(`${base}/c/${TOKEN}?tema=${tema}`);
    await page.waitForSelector('text=Burgers', { timeout: 30000 });
    return { ctx, page, erros, conferencias, buscasDoMapa };
  }

  async function irAteAEntrega(page) {
    await page.getByText('Costela BBQ', { exact: true }).first().click();
    await page.locator('button.p-btn', { hasText: 'Adicionar' }).first().click();
    await page.getByRole('button', { name: /Ver sacola/ }).first().click();
    await page.getByRole('button', { name: /^Continuar/ }).first().click();
    await page.locator('#lp-rua').waitFor({ timeout: 15000 });
  }

  const casos = [...larguras.map((w) => ['fluxo', w]), ['balcao', 375], ['balcao', 1280]];
  for (const [tema, w] of casos) {
    const { ctx, page, erros, conferencias, buscasDoMapa } = await abrir(w, tema);
    const onde = `${tema} ${w}px`;
    try {
      await irAteAEntrega(page);
      await page.locator('#lp-rua').fill('Rua Sem Mapa');
      await page.locator('#lp-num').fill('10');
      await page.locator('#lp-bairro-dito').waitFor({ timeout: 15000 });
      const bloco = umaLinha(await page.locator('[data-campo="bairroDito"]').innerText(), 300);
      ok(bloco.includes('Não achamos a sua rua no mapa') && bloco.includes('Usar minha localização'), `${onde} · a rua fora do mapa abre o bairro (${bloco})`);
      ok(buscasDoMapa.some((q) => q.startsWith('Rua Sem Mapa, 10')), `${onde} · o mapa foi procurado pela rua e o número (${umaLinha(buscasDoMapa.join(' | '), 160)})`);

      // O bairro cortado pelas áreas: a frase do atendente, e não avança.
      await page.locator('#lp-bairro-dito').fill('Jardim Cinco');
      await page.getByText('só uma parte do bairro', { exact: false }).waitFor({ timeout: 15000 });
      const cortado = umaLinha(await page.locator('[data-campo="bairroDito"]').innerText(), 400);
      ok(!/não entregamos/i.test(cortado), `${onde} · o bairro cortado nunca diz "não entregamos" (${cortado})`);
      const faltaCortado = await falta(page);
      ok(/localiza|bairro/i.test(faltaCortado), `${onde} · o bairro cortado não deixa avançar (${faltaCortado})`);
      let achados = await medir(page);
      ok(!achados.length, `${onde} · o bairro cortado sem barra para o lado (${achados.join(' | ')})`);

      // O bairro inteiro numa área: a taxa dela e a referência obrigatória.
      await page.locator('#lp-bairro-dito').fill('Jardim Um');
      await page.getByText('Entregamos em Jardim Um', { exact: false }).waitFor({ timeout: 15000 });
      const rotuloRef = umaLinha(await page.locator('label[for="lp-ref"]').innerText());
      ok(rotuloRef === 'Ponto de referência', `${onde} · o rótulo vira "Ponto de referência" (${rotuloRef})`);
      const faltaRef = await falta(page);
      ok(/ponto de referência/i.test(faltaRef), `${onde} · sem a referência não avança (${faltaRef})`);
      const ultima = conferencias.at(-1) ?? {};
      ok(
        ultima.rua === 'Rua Sem Mapa' && ultima.numero === '10' && ultima.bairro === 'Jardim Um' && !('lat' in ultima) && !('lng' in ultima),
        `${onde} · a conferência leva a rua, o número e o bairro, sem ponto (${JSON.stringify(ultima)})`,
      );
      await page.locator('#lp-ref').fill('portão azul');
      await page.waitForTimeout(200);
      const depois = await falta(page);
      ok(!/referência|bairro|localiza|fora da nossa área/i.test(depois), `${onde} · com a referência, o endereço está completo (falta agora: ${depois || 'nada'})`);
      const notas = (await page.locator('.c-sec', { has: page.locator('#lp-rua') }).locator('p.c-note').allInnerTexts()).map((t) => umaLinha(t, 200));
      ok(notas.some((t) => /Entrega em Jardim Um: R\$\s7,00/.test(t)), `${onde} · a nota do frete com o bairro e a taxa da área (${notas.join(' | ')})`);
      achados = await medir(page);
      ok(!achados.length, `${onde} · com a referência obrigatória, sem barra para o lado (${achados.join(' | ')})`);
      if (w === 375) await page.screenshot({ path: foto(`entrega-pelo-bairro-${tema}-${w}.png`), fullPage: false });
      ok(erros.length === 0, `${onde} · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    } catch (e) {
      ok(false, `${onde} · o passo da entrega abriu e respondeu (${umaLinha(String(e?.message ?? e))})`);
      await page.screenshot({ path: foto(`entrega-pelo-bairro-${tema}-${w}-erro.png`) }).catch(() => {});
    } finally {
      await ctx.close();
    }
  }
}
