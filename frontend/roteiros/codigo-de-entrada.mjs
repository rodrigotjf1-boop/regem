// Roteiro de tela do CÓDIGO DE ENTRADA em "Minha conta" (ERR-2115). Um cardápio de EXEMPLO e a API simulada. Confere, em cada
// largura:
//  • a loja da API oficial sem conversa aberta com o cliente: a tela não diz que enviou, e o botão que abre o WhatsApp da loja com
//    o pedido escrito é o que se destaca — até o código ser digitado, quando o destaque passa para "Confirmar";
//  • a conversa aberta: "Enviamos um código", com o link para pedir de novo;
//  • a loja da conexão por QR Code: como sempre, sem link;
//  • o código que não saiu e não tem por onde ser pedido: o motivo, sem "Enviamos";
//  • nenhuma barra para o lado, nenhum texto saindo da caixa e nenhum erro de script.
import { responder, umaLinha } from './comum.mjs';
import { MENU, TOKEN } from './cardapio-para-voce.mjs';

const LINK = `https://wa.me/552155550100?text=${encodeURIComponent('Quero o código para entrar na minha conta do cardápio.')}`;
// O que `ClienteService.enviarOtp` devolve em cada caso.
const CASOS = {
  pedir: { ok: true, enviado: false, pelaConversa: { url: LINK } },
  enviado: { ok: true, enviado: true, expiraEm: '2026-12-30T12:05:00.000Z', pelaConversa: { url: LINK } },
  qr: { ok: true, enviado: true, expiraEm: '2026-12-30T12:05:00.000Z' },
  falhou: { ok: true, enviado: false, pelaConversa: null },
};

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('.c-sec, .c-sec *')) {
      if (el.tagName !== 'INPUT' && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
        achados.push(`sai da caixa ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

export default async function roteiroCodigoDeEntrada({ nav, base, ok, foto, larguras }) {
  for (const w of larguras) {
    for (const caso of Object.keys(CASOS)) {
      const rotulo = `${caso} ${w}px`;
      const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
      const page = await ctx.newPage();
      const erros = [];
      page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
      await page.route('**/socket.io/**', (r) => r.abort());
      await page.route('**/api/v1/**', async (route) => {
        const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
        if (p === `/publico/cardapio/${TOKEN}`) return responder(route, MENU);
        if (p === `/publico/cardapio/${TOKEN}/cliente/otp/enviar`) return responder(route, CASOS[caso]);
        return responder(route, route.request().method() === 'POST' ? { ok: true } : {});
      });
      try {
        await page.goto(`${base}/c/${TOKEN}?tema=fluxo`);
        await page.waitForSelector('text=Burgers', { timeout: 30000 });
        await page.getByRole('button', { name: 'Sua conta' }).first().click();
        await page.locator('#lp-otp-tel').fill('21900000000');
        await page.getByRole('button', { name: 'Enviar código' }).click();
        const codigo = page.locator('#lp-otp-cod');
        await codigo.waitFor({ timeout: 15000 });
        const texto = await page.locator('.c-sec').first().innerText();
        const confirmar = page.getByRole('button', { name: 'Confirmar', exact: true });
        const classe = async (alvo) => String(await alvo.getAttribute('class'));

        ok(texto.includes('Enviamos um código para') === (caso === 'enviado' || caso === 'qr'), `${rotulo} · "Enviamos" só quando o código foi`);
        const links = page.locator('.c-sec a[href^="https://wa.me/"]');
        ok((await links.count()) === (caso === 'pedir' || caso === 'enviado' ? 1 : 0), `${rotulo} · o link do WhatsApp da loja só quando há por onde pedir`);

        if (caso === 'pedir') {
          const botao = page.getByRole('link', { name: 'Pedir o código no WhatsApp' });
          ok(texto.includes('Falta um passo') && texto.includes('do número 21900000000'), `${rotulo} · a tela diz o que falta e de qual número`);
          ok((await botao.getAttribute('href')) === LINK && (await botao.getAttribute('target')) === '_blank', `${rotulo} · o botão abre a conversa com o pedido escrito, sem fechar o cardápio`);
          ok((await classe(botao)) === 'p-btn c' && (await classe(confirmar)) === 'p-btn2', `${rotulo} · o destaque é o pedido, não "Confirmar"`);
          const m = await page.evaluate(() => {
            const r = (s) => document.querySelector(s).getBoundingClientRect();
            const [a, campo, conf] = [r('.c-sec a.p-btn'), r('label[for="lp-otp-nome"]'), r('.c-sec button.p-btn2')];
            return { alto: Math.round(a.height), largo: Math.round(a.width - conf.width), folga: Math.round(campo.top - a.bottom) };
          });
          ok(m.alto >= 44 && m.largo === 0 && m.folga >= 8, `${rotulo} · o botão tem altura de toque e não encosta no campo (${JSON.stringify(m)})`);
          if (w === 390 || w === 320) await page.screenshot({ path: foto(`codigo-de-entrada-pedir-${w}.png`), fullPage: true });
          await codigo.pressSequentially('123');
          ok((await classe(confirmar)) === 'p-btn2', `${rotulo} · com 3 números, o destaque ainda é o pedido`);
          await codigo.pressSequentially('456');
          ok((await classe(confirmar)) === 'p-btn c', `${rotulo} · com o código digitado, o destaque é "Confirmar"`);
        } else {
          ok((await classe(confirmar)) === 'p-btn c', `${rotulo} · "Confirmar" em destaque`);
        }
        if (caso === 'enviado') {
          ok((await page.getByRole('link', { name: 'Não chegou? Peça pelo WhatsApp da loja' }).getAttribute('href')) === LINK, `${rotulo} · quem não recebeu pede pela conversa`);
          if (w === 390) await page.screenshot({ path: foto(`codigo-de-entrada-enviado-${w}.png`), fullPage: true });
        }
        if (caso === 'falhou') {
          const aviso = await page.locator('.c-sec [role="alert"]').innerText();
          ok(aviso === 'Não deu para mandar o código agora. Tente de novo em alguns minutos.', `${rotulo} · a tela diz que não foi (${umaLinha(aviso)})`);
        }
        const achados = await medir(page);
        ok(achados.length === 0, `${rotulo} · tudo cabe${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
        ok(erros.length === 0, `${rotulo} · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
      } catch (e) {
        ok(false, `${rotulo} · a tela abriu (${umaLinha(String(e?.message ?? e))})`);
        await page.screenshot({ path: foto(`codigo-de-entrada-${caso}-${w}-erro.png`) }).catch(() => {});
      } finally {
        await ctx.close();
      }
    }
  }
}
