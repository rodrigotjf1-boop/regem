// Roteiro de tela da FOTO NA CONVERSA do WhatsApp (09/12/2026; pedido do dono: "tem casos que o cliente envia foto do erro no
// pedido e não conseguimos visualizar"). A API simulada — a foto volta como o servidor devolve (`{ dataUrl }`), a recusa com o
// motivo dele. Confere, em cada largura, nas DUAS telas que mostram a conversa (Delivery › WhatsApp e o caso da Central):
//  • nada baixa sozinho; "Toque para ver a foto" pede a foto da MENSAGEM (id, jid, fromMe) e ela aparece com a legenda embaixo;
//  • a Meta que falha de passagem: o motivo e "Toque para tentar de novo", que pede outra vez; a foto fora do prazo (404): o
//    motivo, sem botão;
//  • o áudio, o documento e a mensagem que a Meta não repassou (22/12/2026 — o dono: "mídias não estão aparecendo na
//    conversa"; antes, só o rótulo "🎤 Áudio"): "Ouvir o áudio" abre o tocador, "Baixar o documento" baixa com o nome do
//    arquivo, a não repassada diz o que fazer — medido com o tocador aberto;
//  • a busca de Delivery › WhatsApp (22/12/2026 — "o filtro não pega a pesquisa de um contato por número ou nome"): o nome que
//    não é o da conversa não casa (antes, todo nome casava todas), vai ao servidor e a tela diz "Nenhuma conversa com …";
//  • tocar na foto AMPLIA: o diálogo "Foto enviada pelo cliente" na frente, a foto inteira dentro da janela (a foto larga
//    não passa para o lado), a legenda e "Baixar a foto" com o nome do arquivo; medido ABERTO (V45: sem barra para o lado,
//    nada fora da janela); Esc fecha SÓ o diálogo — no caso, a folha do caso continua (ERR-275) — e o foco volta à foto.
import { deflateSync, crc32 } from 'node:zlib';
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Ana' });
const agoraS = Math.floor(Date.now() / 1000);
const em = (min) => new Date(Date.now() + min * 60_000).toISOString();

// Uma foto de verdade (PNG 1600 × 500, larga de propósito): a tela tem de caber com ela, na miniatura e ampliada.
export function png(largura, altura) {
  const pedaco = (tipo, dados) => {
    const t = Buffer.from(tipo, 'ascii');
    const tam = Buffer.alloc(4);
    tam.writeUInt32BE(dados.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, dados])) >>> 0);
    return Buffer.concat([tam, t, dados, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largura, 0);
  ihdr.writeUInt32BE(altura, 4);
  ihdr[8] = 8; // 8 bits
  ihdr[9] = 2; // RGB
  const linhas = Buffer.alloc((largura * 3 + 1) * altura);
  for (let y = 0; y < altura; y++) {
    const i0 = y * (largura * 3 + 1);
    for (let x = 0; x < largura; x++) {
      const i = i0 + 1 + x * 3;
      linhas[i] = 200;
      linhas[i + 1] = Math.round((x / largura) * 200);
      linhas[i + 2] = Math.round((y / altura) * 200);
    }
  }
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pedaco('IHDR', ihdr), pedaco('IDAT', deflateSync(linhas)), pedaco('IEND', Buffer.alloc(0))]);
}
const FOTO = `data:image/png;base64,${png(1600, 500).toString('base64')}`;

const CLIENTE = '5521999990000';
const MENSAGENS = [
  { id: 'wamid.TEXTO1', fromMe: false, texto: 'Boa noite, meu pedido veio errado', midia: null, midiaKey: null, timestamp: agoraS - 300 },
  { id: 'wamid.FOTO1', fromMe: false, texto: 'veio sem o bacon e com cebola, eu pedi sem cebola', midia: 'imagem', midiaKey: null, timestamp: agoraS - 240 },
  { id: 'wamid.FOTO2', fromMe: false, texto: '', midia: 'imagem', midiaKey: null, timestamp: agoraS - 200 },
  { id: 'wamid.AUDIO1', fromMe: false, texto: '', midia: 'audio', midiaKey: null, timestamp: agoraS - 150 },
  { id: 'wamid.DOC1', fromMe: false, texto: 'Nota do pedido', midia: 'documento', midiaKey: null, timestamp: agoraS - 140 },
  { id: 'wamid.NAO1', fromMe: false, texto: '', midia: 'nao_suportada', midiaKey: null, timestamp: agoraS - 130 },
  { id: 'wamid.TEXTO2', fromMe: true, texto: 'Sentimos muito! Já vamos resolver.', midia: null, midiaKey: null, timestamp: agoraS - 100 },
];
// O áudio e o documento como o servidor devolve (22/12/2026): o arquivo, o tipo conferido pelos bytes e o tamanho.
const OGG = Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(28)]);
const PDF = Buffer.from('%PDF-1.4\n%nota do pedido\n', 'latin1');
const AUDIO = { dataUrl: `data:audio/ogg;base64,${OGG.toString('base64')}`, mime: 'audio/ogg', bytes: OGG.length };
const DOCUMENTO = { dataUrl: `data:application/pdf;base64,${PDF.toString('base64')}`, mime: 'application/pdf', bytes: PDF.length };
const PRAZO = 'A Meta guarda a foto que o cliente manda por 7 dias, e esta já passou do prazo.';
const CONVERSA = { jids: [`${CLIENTE}@s.whatsapp.net`], telefone: CLIENTE, nome: 'Carla Menezes', ultimaMensagem: 'Sentimos muito!', naoLidas: 0, chamado: null };
export const CONFIG_DO_ROBO = { pausaMinutos: 30, opcoesPausa: [15, 30, 60, 0], avisoAtraso: false, avisoAtrasoToleranciaMin: 10, lembreteCarrinho: false, conferirEntrega: false, cliente99Whatsapp: false, opcoesToleranciaAtraso: [0, 10] };

export const CASO = {
  id: 'c-foto',
  tipo: 'erro',
  canal: 'whatsapp',
  cliente: 'Carla Menezes',
  telefone: CLIENTE,
  mensagem: 'O cliente mandou a foto: o lanche veio sem o bacon e com cebola.',
  prioridade: 'urgente',
  status: 'aberto',
  pedidoId: null,
  pedidoNumero: null,
  responsavelId: 'u1',
  responsavelNome: 'Ana',
  pegoEm: em(-2),
  aguardandoDesde: null,
  prazoEm: null,
  situacao: 'com_alguem',
  detalhe: null,
  criadoEm: em(-5),
  posicao: 1,
  triagem: { nivel: 2, nome: 'Muito urgente', base: 2, ia: null, sinais: [], subiuPelaEspera: 0, alvoEm: em(4), manual: null, porque: '', historico: [] },
};
export const FILA = {
  casos: [CASO],
  contagens: { abertos: 1, comPrazo: 0, naFila: 0, comigo: 1, aguardando: 0, resolvidosHoje: 0 },
  eu: 'u1',
  triagem: { alvos: { 2: 5, 3: 15, 4: 30, 5: 'dia' }, subir: true, teto: 2 },
  equipe: null,
};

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
    // A foto (miniatura e ampliada), os botões e a legenda: nada passa da janela nem do balão.
    for (const el of document.querySelectorAll('main img, [role="dialog"] img, [role="dialog"] figcaption, [role="dialog"] a, [role="dialog"] button, main button')) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > window.innerWidth + 1 || r.left < -1)) achados.push(`fora da janela ${el.tagName.toLowerCase()}: ${(el.getAttribute('alt') || el.textContent || '').trim().slice(0, 24)}`);
      // "Abaixo da janela" só no diálogo da FOTO (tem a <figure>): a gaveta do caso, no estreito, rola de pé — é dela.
      // O diálogo não sai por portal: o da foto fica DENTRO da gaveta do caso — o da foto é o que tem a figura e nenhum outro dentro.
      const dlg = el.closest('[role="dialog"]');
      const daFoto = !!dlg && !!dlg.querySelector('figure') && !dlg.querySelector('[role="dialog"]');
      if (r.width > 0 && r.bottom > window.innerHeight + 1 && daFoto) achados.push(`abaixo da janela ${el.tagName.toLowerCase()}`);
    }
    for (const el of document.querySelectorAll('main img')) {
      if (el.closest('figure')) continue; // a foto ampliada não está num balão
      const balao = el.closest('div.rounded-lg');
      if (!balao) continue;
      const r = el.getBoundingClientRect();
      const b = balao.getBoundingClientRect();
      if (r.right > b.right + 1) achados.push(`a miniatura passa do balão ${Math.round(r.right - b.right)}px`);
    }
    return achados;
  });
const limpo = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const dialogos = (page) => page.locator('[role="dialog"], [role="alertdialog"]').count();

export default async function roteiroFotoNaConversa({ nav, base, ok, foto: arquivoFoto, larguras }) {
  async function abrir(w, h, tela) {
    const pedidos = [];
    const buscas = []; // o que a busca de Delivery › WhatsApp perguntou ao servidor
    let falhasDaFoto1 = 1; // a Meta falha uma vez com a FOTO1 (de passagem)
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
      if (p === '/whatsapp/midia') {
        const q = Object.fromEntries(u.searchParams);
        pedidos.push(q);
        if (q.id === 'wamid.FOTO1') {
          if (falhasDaFoto1-- > 0) return responder(route, { statusCode: 400, message: 'A Meta não entregou a foto agora.' }, 400);
          return responder(route, { dataUrl: FOTO, mime: 'image/png', bytes: 1 });
        }
        if (q.id === 'wamid.AUDIO1') return responder(route, AUDIO);
        if (q.id === 'wamid.DOC1') return responder(route, DOCUMENTO);
        return responder(route, { statusCode: 404, message: PRAZO }, 404);
      }
      if (p === '/whatsapp/status') return responder(route, { conectado: true });
      if (p === '/whatsapp/conversas') {
        const busca = u.searchParams.get('busca');
        if (busca === null) return responder(route, [CONVERSA]);
        buscas.push(busca);
        // Pelo nome, ou pelo número (o caso da Central procura a conversa pelo número do cliente em todo o histórico).
        const digitos = busca.replace(/\D/g, '');
        return responder(route, /carla/i.test(busca) || (digitos.length >= 3 && CLIENTE.includes(digitos)) ? [CONVERSA] : []);
      }
      if (p === '/whatsapp/mensagens') return responder(route, MENSAGENS);
      if (p === '/whatsapp/robo-config') return responder(route, CONFIG_DO_ROBO);
      if (p === '/whatsapp/historico-config') return responder(route, { dias: 30 });
      if (p === '/atendimento/fila') return responder(route, FILA);
      if (p === '/atendimento/conversas-agora') return responder(route, { conversas: [], roboResponde: false });
      return responder(route, {});
    });
    if (tela === 'whatsapp') {
      await page.goto(base + '/whatsapp');
      // A busca: um nome que não é o da conversa não casa (antes, todo nome casava todas) e vai ao servidor (o histórico todo).
      const campo = page.getByRole('searchbox', { name: 'Buscar conversa pelo nome ou pelo número' });
      await page.getByRole('button', { name: /Carla Menezes/ }).first().waitFor({ timeout: 15000 });
      await campo.fill('Zé');
      await page.getByText('Nenhuma conversa com “Zé”.', { exact: true }).waitFor({ timeout: 10000 });
      ok(
        (await page.getByRole('button', { name: /Carla Menezes/ }).count()) === 0 && JSON.stringify(buscas) === JSON.stringify(['Zé']),
        `${w}px · Delivery › WhatsApp: a busca "Zé" não mostra a Carla e pergunta ao servidor (${umaLinha(JSON.stringify(buscas))})`,
      );
      await campo.fill('');
      await page.getByRole('button', { name: /Carla Menezes/ }).first().click();
    } else {
      await page.goto(base + '/atendimento');
      await page.waitForSelector('[data-nivel="2"]', { timeout: 30000 });
      await page.getByRole('button', { name: /Carla Menezes/ }).first().click();
    }
    // A legenda INTEIRA (o resumo do caso diz "veio sem o bacon e com cebola" e aparece antes da conversa carregar).
    await page.getByText('veio sem o bacon e com cebola, eu pedi sem cebola', { exact: true }).first().waitFor({ timeout: 15000 });
    return { ctx, page, erros, pedidos };
  }

  for (const tela of ['whatsapp', 'caso']) {
    const nome = tela === 'whatsapp' ? 'Delivery › WhatsApp' : 'caso da Central';
    for (const w of larguras) {
      const { ctx, page, erros, pedidos } = await abrir(w, 900, tela);
      const conversa = tela === 'whatsapp' ? page.locator('main') : page.locator('section', { has: page.locator('h4', { hasText: /^Conversa no WhatsApp/ }) }).first();
      const botoes = conversa.getByRole('button', { name: 'Toque para ver a foto' });
      ok((await botoes.count()) === 2 && pedidos.length === 0, `${w}px · ${nome}: as duas fotos esperam o toque (nada baixou sozinho; ${pedidos.length} pedido(s))`);
      const textoDaConversa = limpo(await conversa.innerText());
      ok(
        (await conversa.getByRole('button', { name: 'Ouvir o áudio' }).count()) === 1 &&
          (await conversa.getByRole('button', { name: 'Baixar o documento' }).count()) === 1 &&
          textoDaConversa.includes('O WhatsApp não repassou esta mensagem ao Regem') &&
          !textoDaConversa.includes('[mídia]') &&
          !textoDaConversa.includes('Não consegui carregar'),
        `${w}px · ${nome}: o áudio e o documento esperam o toque e a mensagem não repassada diz o que fazer`,
      );

      // A Meta falha de passagem: o motivo e "tentar de novo"; o pedido leva a mensagem (id, jid, fromMe).
      await botoes.first().click();
      const deNovo = conversa.getByRole('button', { name: 'A Meta não entregou a foto agora. Toque para tentar de novo.' });
      await deNovo.waitFor({ timeout: 10000 });
      ok(
        JSON.stringify(pedidos[0] ?? {}) === JSON.stringify({ id: 'wamid.FOTO1', jid: `${CLIENTE}@s.whatsapp.net`, fromMe: 'false' }),
        `${w}px · ${nome}: o pedido da foto é o da mensagem (${umaLinha(JSON.stringify(pedidos[0] ?? {}))})`,
      );
      await deNovo.click();
      const miniatura = conversa.getByRole('button', { name: 'Foto enviada pelo cliente — ampliar' });
      await miniatura.waitFor({ timeout: 10000 });
      await page.waitForFunction(() => [...document.querySelectorAll('main img')].some((i) => i.complete && i.naturalWidth > 0), null, { timeout: 10000 });
      ok(pedidos.length === 2 && (await conversa.getByText('veio sem o bacon e com cebola, eu pedi sem cebola').count()) === 1, `${w}px · ${nome}: de novo, a foto aparece com a legenda embaixo`);

      // A segunda passou do prazo: o motivo, sem botão.
      await conversa.getByRole('button', { name: 'Toque para ver a foto' }).click();
      await conversa.getByText(`📷 ${PRAZO}`).waitFor({ timeout: 10000 });
      ok((await conversa.getByRole('button', { name: /tentar de novo/ }).count()) === 0, `${w}px · ${nome}: fora do prazo, o motivo e nenhum "tentar de novo"`);

      // O áudio: "Ouvir o áudio" pede o arquivo da mensagem e abre o tocador. O documento baixa com o nome do arquivo.
      await conversa.getByRole('button', { name: 'Ouvir o áudio' }).click();
      await conversa.locator('audio').first().waitFor({ state: 'attached', timeout: 10000 });
      const src = await conversa.locator('audio').first().getAttribute('src');
      ok(String(src ?? '').startsWith('blob:') && pedidos.some((q) => q.id === 'wamid.AUDIO1'), `${w}px · ${nome}: "Ouvir o áudio" abre o tocador com o arquivo da mensagem`);
      const [baixado] = await Promise.all([page.waitForEvent('download', { timeout: 10000 }), conversa.getByRole('button', { name: 'Baixar o documento' }).click()]);
      ok(baixado.suggestedFilename() === 'documento-whatsapp-wamidDOC1.pdf', `${w}px · ${nome}: o documento baixa como "${baixado.suggestedFilename()}"`);
      await conversa.getByRole('button', { name: 'Documento baixado — toque para baixar de novo' }).waitFor({ timeout: 10000 });
      let achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${nome}: a conversa com a foto aberta, sem barra para o lado nem nada fora${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);

      // Ampliar: o diálogo na frente, medido aberto; Esc fecha só ele e o foco volta à foto.
      const antes = await dialogos(page);
      await miniatura.click();
      const dlg = page.getByRole('dialog', { name: 'Foto enviada pelo cliente' });
      await dlg.waitFor({ timeout: 10000 });
      await page.waitForFunction(() => {
        const i = document.querySelector('[role="dialog"] img');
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
      ok(naFrente, `${w}px · ${nome}: a foto ampliada está NA FRENTE (o que se vê no meio dela é o diálogo)`);
      const baixar = dlg.getByRole('link', { name: 'Baixar a foto' });
      // O nome leva os 12 últimos letras/números do id da mensagem ("wamid.FOTO1" → "wamidFOTO1").
      ok((await baixar.getAttribute('download')) === 'foto-whatsapp-wamidFOTO1.png' &&limpo(await dlg.innerText()).includes('eu pedi sem cebola'), `${w}px · ${nome}: a legenda e "Baixar a foto" com o nome do arquivo`);
      achados = await medir(page);
      ok(achados.length === 0, `${w}px · ${nome}: ampliada, sem barra para o lado e nada fora da janela${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      if (w === 390 || w === 1440) await dlg.screenshot({ path: arquivoFoto(`foto-na-conversa-${tela}-${w}.png`) });
      await page.keyboard.press('Escape');
      await page.waitForTimeout(250);
      const foco = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
      ok(
        (await dialogos(page)) === antes && (await conversa.getByText('veio sem o bacon e com cebola, eu pedi sem cebola').count()) === 1 && foco === 'Foto enviada pelo cliente — ampliar',
        `${w}px · ${nome}: Esc fecha só a foto (a conversa continua) e o foco volta a ela (foco: "${foco}")`,
      );
      ok(erros.length === 0, `${w}px · ${nome}: nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
      await ctx.close();
    }
  }
}
