// Roteiro de tela de MANDAR FOTO AO CLIENTE (Fase 2 do protótipo `mockups/regem-foto-na-conversa.html`, aprovado pelo dono em
// 11/12/2026 com as recomendadas, FC-1 a FC-7). A API simulada confere o que a tela manda e responde como o servidor. Em cada
// largura, nas DUAS telas que mostram a conversa (Delivery › WhatsApp e o caso da Central):
//  • o 📎 abre o menu ("Escolher foto no computador" e a dica de colar e arrastar), dentro da janela; Esc fecha SÓ o menu (no
//    caso, a folha do caso continua) e o foco volta ao 📎;
//  • escolher a foto do computador (PNG 3000 × 1200) abre "Mandar foto para Carla Menezes" com a prévia, a legenda e "Vai como
//    JPG de 1600 px"; medida ABERTA (V45: sem barra para o lado, nada fora da janela, texto sem vazar) e NA FRENTE;
//  • "Mandar foto" manda a foto REDUZIDA (JPG de verdade, 1600 × 640, nunca a original) com o número e a legenda; a Meta
//    recusa → o motivo e "Tentar de novo"; a resposta não vem (503) → "não deu para confirmar" e "Mandar de novo" (V142); a
//    terceira vai → o diálogo fecha, "Foto mandada." e o foco no 📎; as três levam a MESMA foto;
//  • colar um PDF no campo → "Este arquivo não é uma foto (cardapio.pdf)" e "Mandar foto" desligado; colar um print de
//    800 px → a prévia sem aumentar e Esc fecha SÓ a prévia (o foco volta ao campo); arrastar a foto para a conversa → a prévia;
//  • fora da janela de 24 h: a prévia avisa (⏱) e "Mandar foto" fica desligado — nada é pedido ao servidor (FC-3).
import { png, CASO, FILA, CONFIG_DO_ROBO } from './foto-na-conversa.mjs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana' });
const agoraS = Math.floor(Date.now() / 1000);

const CLIENTE = '5521999990000';
const NOME = 'Carla Menezes';
const MENSAGENS = [
  { id: 'wamid.TEXTO1', fromMe: false, texto: 'Boa noite, meu pedido veio errado', midia: null, midiaKey: null, timestamp: agoraS - 300 },
  { id: 'wamid.TEXTO2', fromMe: true, texto: 'Sentimos muito! Já vamos resolver.', midia: null, midiaKey: null, timestamp: agoraS - 100 },
];
const CONVERSA = { jids: [`${CLIENTE}@s.whatsapp.net`], telefone: CLIENTE, nome: NOME, ultimaMensagem: 'Sentimos muito!', naoLidas: 0, chamado: null };

// As frases do servidor (`backend/src/modules/whatsapp/foto-para-mandar.ts`).
const META_NAO_ACEITOU = 'A Meta não aceitou a foto agora. Nada foi mandado. Tente de novo em instantes.';
const SEM_CONFIRMACAO = 'Não deu para confirmar se a foto saiu. Veja na conversa: se ela não aparecer em instantes, mande de novo.';

const GRANDE = png(3000, 1200); // a foto do computador: vai a 1600 × 640
const PRINT = png(800, 600).toString('base64'); // o print colado: fica com 800 px
const ARRASTADA = png(2000, 1000).toString('base64'); // a arrastada: vai a 1600 × 800
const PDF = Buffer.from('%PDF-1.4\n% cardapio\n').toString('base64');
const LEGENDA = 'Assim é o lanche certo, sem cebola';

/** A medida de um JPG pelos bytes (o marcador SOF): a prova de que foi a foto REDUZIDA, e não a original. */
function medidaDoJpeg(buf) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) return null;
    const marca = buf[i + 1];
    const tam = buf.readUInt16BE(i + 2);
    if (marca >= 0xc0 && marca <= 0xc3) return { largura: buf.readUInt16BE(i + 7), altura: buf.readUInt16BE(i + 5) };
    i += 2 + tam;
  }
  return null;
}

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    // O menu do 📎 e a prévia: nada passa da janela para o lado; o texto não vaza da caixa (ERR-1748).
    const pecas = document.querySelectorAll(
      '[role="menu"], [role="menu"] *, [role="dialog"] img, [role="dialog"] button, [role="dialog"] textarea, [role="dialog"] p, [role="dialog"] label, [role="dialog"] h2',
    );
    for (const el of pecas) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      const nome = (el.getAttribute('aria-label') || el.getAttribute('alt') || el.textContent || '').trim().slice(0, 24);
      if (r.right > window.innerWidth + 1 || r.left < -1) achados.push(`fora da janela ${el.tagName.toLowerCase()}: ${nome}`);
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible' && el.tagName !== 'TEXTAREA')
        achados.push(`o texto vaza ${el.tagName.toLowerCase()}: ${nome}`);
    }
    // A prévia (o diálogo com a foto que vai): os botões do rodapé ficam à vista, sem rolar a página.
    const previa = [...document.querySelectorAll('[role="dialog"]')].find((d) => /^Mandar foto para /.test(d.getAttribute('aria-label') || d.querySelector('h2')?.textContent || ''));
    if (previa)
      for (const b of previa.querySelectorAll('footer button')) {
        const r = b.getBoundingClientRect();
        if (r.bottom > window.innerHeight + 1 || r.top < -1) achados.push(`o botão "${b.textContent?.trim()}" fica fora da tela`);
      }
    return achados;
  });
const limpo = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const dialogos = (page) => page.locator('[role="dialog"], [role="alertdialog"]').count();
const foco = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');

/** Colar um arquivo no campo (Ctrl+V com um arquivo na área de transferência). */
const colar = (campo, arq) =>
  campo.evaluate((el, a) => {
    const bytes = Uint8Array.from(atob(a.b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], a.nome, { type: a.tipo }));
    const ev = new Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: dt });
    el.dispatchEvent(ev);
  }, arq);

export default async function roteiroMandarFoto({ nav, base, ok, foto: arquivoFoto, larguras }) {
  async function entrar(page, tela) {
    if (tela === 'whatsapp') {
      await page.goto(base + '/whatsapp');
      await page.getByRole('button', { name: /Carla Menezes/ }).first().click();
    } else {
      await page.goto(base + '/atendimento');
      await page.waitForSelector('[data-nivel="2"]', { timeout: 30000 });
      await page.getByRole('button', { name: /Carla Menezes/ }).first().click();
    }
    await page.getByText('Boa noite, meu pedido veio errado', { exact: true }).first().waitFor({ timeout: 15000 });
  }

  async function abrir(w, h, tela, estado) {
    const ctx = await nav.newContext({ viewport: { width: w, height: h }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), GERENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/whatsapp/enviar-foto') {
        let corpo = null;
        try {
          corpo = JSON.parse(req.postData() ?? 'null');
        } catch {
          corpo = null;
        }
        estado.enviadas.push({ metodo: req.method(), corpo });
        const r = estado.respostas.shift() ?? { status: 201, corpo: { ok: true, id: 'wamid.FOTODALOJA' } };
        return responder(route, r.corpo, r.status);
      }
      if (p === '/whatsapp/status') return responder(route, { conectado: true });
      if (p === '/whatsapp/conversas')
        return responder(route, [{ ...CONVERSA, janela: estado.fechada ? 'fechada' : 'aberta', ultimaEntrada: agoraS - 300 }]);
      if (p === '/whatsapp/mensagens') return responder(route, MENSAGENS);
      if (p === '/whatsapp/robo-config') return responder(route, CONFIG_DO_ROBO);
      if (p === '/whatsapp/historico-config') return responder(route, { dias: 30 });
      if (p === '/atendimento/fila') return responder(route, FILA);
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: false });
      return responder(route, {});
    });
    await entrar(page, tela);
    return { ctx, page, erros };
  }

  for (const tela of ['whatsapp', 'caso']) {
    const nome = tela === 'whatsapp' ? 'Delivery › WhatsApp' : 'caso da Central';
    for (const w of larguras) {
      const estado = {
        fechada: false,
        enviadas: [],
        respostas: [
          { status: 400, corpo: { statusCode: 400, message: META_NAO_ACEITOU } },
          { status: 503, corpo: { statusCode: 503, message: SEM_CONFIRMACAO } },
        ],
      };
      const { ctx, page, erros } = await abrir(w, 900, tela, estado);
      const conversa =
        tela === 'whatsapp' ? page.locator('main') : page.locator('section', { has: page.locator('h4', { hasText: /^Conversa no WhatsApp/ }) }).first();
      const clipe = conversa.locator('button[aria-haspopup="menu"][aria-label="Mandar foto"]');
      const campo = tela === 'whatsapp' ? conversa.getByRole('textbox', { name: 'Mensagem' }) : conversa.getByRole('textbox', { name: `Escrever para ${NOME}` });
      const antes = await dialogos(page);

      // 1) O menu do 📎: as duas formas, dentro da janela; Esc fecha só ele e o foco volta ao 📎.
      await clipe.click();
      const menu = conversa.getByRole('menu');
      await menu.waitFor({ timeout: 10000 });
      const textoDoMenu = limpo(await menu.innerText());
      ok(
        (await clipe.getAttribute('aria-expanded')) === 'true' &&
          textoDoMenu.includes('Escolher foto no computador') &&
          textoDoMenu.includes('Ou cole (Ctrl+V) ou arraste a foto para a conversa. JPG, PNG, WebP ou a foto do celular.'),
        `${w}px · ${nome}: o 📎 abre o menu com "Escolher foto no computador" e a dica de colar e arrastar (${umaLinha(textoDoMenu, 90)})`,
      );
      let achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${nome}: o menu aberto, sem barra para o lado nem nada fora${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
      ok(
        (await menu.count()) === 0 && (await dialogos(page)) === antes && (await foco(page)) === 'Mandar foto' && (await clipe.getAttribute('aria-expanded')) === 'false',
        `${w}px · ${nome}: Esc fecha só o menu (a conversa continua) e o foco volta ao 📎`,
      );

      // 2) A foto do computador: a prévia reduzida, medida aberta e na frente.
      await conversa.locator('input[type="file"]').setInputFiles({ name: 'lanche-certo.png', mimeType: 'image/png', buffer: GRANDE });
      const dlg = page.getByRole('dialog', { name: `Mandar foto para ${NOME}` });
      await dlg.waitFor({ timeout: 10000 });
      await dlg.getByText(/^Vai como JPG de 1600 px \(\d+ KB\)\. A foto original fica só no computador\.$/).waitFor({ timeout: 15000 });
      await page.waitForFunction(() => {
        const i = [...document.querySelectorAll('[role="dialog"] img')].pop();
        return !!i && i.complete && i.naturalWidth > 0;
      }, null, { timeout: 10000 });
      const naFrente = await page.evaluate(() => {
        const d = [...document.querySelectorAll('[role="dialog"]')].pop();
        const i = d?.querySelector('img');
        if (!i) return false;
        const r = i.getBoundingClientRect();
        const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!el && d.contains(el);
      });
      const mandar = dlg.getByRole('button', { name: 'Mandar foto', exact: true });
      ok(naFrente && (await mandar.isEnabled()) && (await dlg.getByLabel('Legenda (opcional)').count()) === 1, `${w}px · ${nome}: a prévia NA FRENTE, com a legenda e "Mandar foto" ligado`);
      achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${nome}: a prévia aberta, sem barra para o lado, nada fora e o texto sem vazar${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      if (w === 390 || w === 1440) await dlg.screenshot({ path: arquivoFoto(`mandar-foto-${tela}-${w}.png`) });

      // 3) Mandar: a Meta recusa, depois a resposta não vem, depois vai.
      await dlg.getByLabel('Legenda (opcional)').fill(LEGENDA);
      await mandar.click();
      await dlg.getByText(META_NAO_ACEITOU, { exact: true }).waitFor({ timeout: 10000 });
      const corpo = estado.enviadas[0]?.corpo ?? {};
      const base64 = String(corpo.foto ?? '');
      const jpg = base64.startsWith('data:image/jpeg;base64,') ? Buffer.from(base64.slice('data:image/jpeg;base64,'.length), 'base64') : null;
      const medida = jpg ? medidaDoJpeg(jpg) : null;
      ok(
        estado.enviadas[0]?.metodo === 'POST' &&
          JSON.stringify(Object.keys(corpo).sort()) === JSON.stringify(['foto', 'legenda', 'numero']) &&
          corpo.numero === CLIENTE &&
          corpo.legenda === LEGENDA &&
          medida?.largura === 1600 &&
          medida?.altura === 640,
        `${w}px · ${nome}: vai o número, a legenda e a foto REDUZIDA, um JPG de verdade (${umaLinha(JSON.stringify({ chaves: Object.keys(corpo), numero: corpo.numero, medida }))})`,
      );
      const deNovo = dlg.getByRole('button', { name: 'Tentar de novo', exact: true });
      ok((await deNovo.isEnabled()) && (await dialogos(page)) === antes + 1, `${w}px · ${nome}: a recusa diz o motivo ("nada foi mandado") e oferece "Tentar de novo"`);
      await deNovo.click();
      await dlg.getByText(SEM_CONFIRMACAO, { exact: true }).waitFor({ timeout: 10000 });
      const outraVez = dlg.getByRole('button', { name: 'Mandar de novo', exact: true });
      ok(
        (await outraVez.isEnabled()) && !limpo(await dlg.innerText()).toLowerCase().includes('nada foi mandado'),
        `${w}px · ${nome}: sem resposta, "não deu para confirmar" — nunca "nada foi mandado" — e "Mandar de novo"`,
      );
      achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${nome}: a prévia com o aviso, sem barra para o lado nem nada fora${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      await outraVez.click();
      await dlg.waitFor({ state: 'detached', timeout: 10000 });
      await page.getByText('Foto mandada.', { exact: true }).first().waitFor({ timeout: 5000 });
      await page.waitForTimeout(150);
      const mesmas = estado.enviadas.length === 3 && estado.enviadas.every((e) => e.corpo?.foto === base64 && e.corpo?.legenda === LEGENDA);
      ok(
        mesmas && (await dialogos(page)) === antes && (await foco(page)) === 'Mandar foto',
        `${w}px · ${nome}: na terceira vai — "Foto mandada.", a prévia fecha (a conversa continua), o foco no 📎 e as três levaram a MESMA foto (${estado.enviadas.length} envio(s))`,
      );

      // 4) Colar um PDF: não é foto, "Mandar foto" desligado e nada vai ao servidor.
      await colar(campo, { nome: 'cardapio.pdf', tipo: 'application/pdf', b64: PDF });
      await dlg.waitFor({ timeout: 10000 });
      await dlg.getByText(/^Este arquivo não é uma foto \(cardapio\.pdf\)\./).waitFor({ timeout: 5000 });
      ok(
        (await mandar.isDisabled()) && estado.enviadas.length === 3 && limpo(await dlg.innerText()).includes('"Enviar cardápio" em Delivery › WhatsApp'),
        `${w}px · ${nome}: colar um PDF avisa "não é uma foto" com o nome, aponta "Enviar cardápio" e não deixa mandar`,
      );
      achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${nome}: o aviso do PDF, sem barra para o lado nem nada fora${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      await dlg.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await dlg.waitFor({ state: 'detached', timeout: 5000 });

      // 5) Colar um print de 800 px: a prévia sem aumentar; Esc fecha SÓ a prévia e o foco volta ao campo.
      await campo.focus();
      await colar(campo, { nome: 'print.png', tipo: 'image/png', b64: PRINT });
      await dlg.waitFor({ timeout: 10000 });
      await dlg.getByText(/^Vai como JPG de 800 px \(\d+ KB\)\./).waitFor({ timeout: 15000 });
      await page.keyboard.press('Escape');
      await dlg.waitFor({ state: 'detached', timeout: 5000 });
      const focoDepois = await foco(page);
      ok(
        (await dialogos(page)) === antes && focoDepois === ((await campo.getAttribute('aria-label')) ?? '') && (await campo.inputValue()) === '',
        `${w}px · ${nome}: o print colado vai com 800 px (não aumenta); Esc fecha só a prévia e o foco volta ao campo (foco: "${focoDepois}")`,
      );

      // 6) Arrastar a foto para a conversa: a prévia.
      const dt = await page.evaluateHandle((b64) => {
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        const t = new DataTransfer();
        t.items.add(new File([bytes], 'arrastada.png', { type: 'image/png' }));
        return t;
      }, ARRASTADA);
      const bolha = conversa.getByText('Boa noite, meu pedido veio errado', { exact: true }).first();
      await bolha.dispatchEvent('dragover', { dataTransfer: dt });
      await bolha.dispatchEvent('drop', { dataTransfer: dt });
      await dlg.waitFor({ timeout: 10000 });
      await dlg.getByText(/^Vai como JPG de 1600 px \(\d+ KB\)\./).waitFor({ timeout: 15000 });
      ok(estado.enviadas.length === 3, `${w}px · ${nome}: arrastar a foto para a conversa abre a prévia (nada vai sozinho)`);
      await dlg.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await dlg.waitFor({ state: 'detached', timeout: 5000 });

      // 7) Fora da janela de 24 h: a prévia avisa e não deixa mandar; nada é pedido ao servidor.
      estado.fechada = true;
      await entrar(page, tela);
      await conversa.getByText('O cliente não escreve há mais de 24 h.', { exact: false }).first().waitFor({ timeout: 15000 });
      await conversa.locator('input[type="file"]').setInputFiles({ name: 'lanche-certo.png', mimeType: 'image/png', buffer: GRANDE });
      await dlg.waitFor({ timeout: 10000 });
      await dlg.getByText(`${NOME} não escreve há mais de 24 horas.`, { exact: false }).waitFor({ timeout: 15000 });
      await dlg.getByText(/^Vai como JPG de 1600 px/).waitFor({ timeout: 15000 });
      ok((await mandar.isDisabled()) && estado.enviadas.length === 3, `${w}px · ${nome}: fora da janela de 24 h, a prévia avisa (⏱) e "Mandar foto" fica desligado — nada foi pedido`);
      achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${nome}: a prévia fora da janela, sem barra para o lado nem nada fora${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      if (w === 390) await dlg.screenshot({ path: arquivoFoto(`mandar-foto-${tela}-fora-da-janela-${w}.png`) });
      await dlg.getByRole('button', { name: 'Cancelar', exact: true }).click();
      await dlg.waitFor({ state: 'detached', timeout: 5000 });

      ok(erros.length === 0, `${w}px · ${nome}: nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
      await ctx.close();
    }
  }
}
