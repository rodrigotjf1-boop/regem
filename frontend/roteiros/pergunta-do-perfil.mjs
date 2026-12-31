// Roteiro de tela da PERGUNTA DO PERFIL PELO WHATSAPP (mig 665; pedido do dono de 30/12/2026). A API simulada. Confere, em cada largura:
//  • Delivery › Configurações › Robô de atendimento, o cartão "Perguntar se pode guardar o resumo dos pedidos": nasce desligado, liga
//    e desliga mandando SÓ `{ perguntaPerfil }`, a mensagem e os botões ABERTOS, os números só quando existem;
//  • o que impede de ligar, com o motivo escrito: a loja sem o WhatsApp oficial, o módulo desligado e a instalação sem a regra;
//    e a que já estava ligada continua podendo ser DESLIGADA; o servidor que recusa não muda a chave; o servidor antigo;
//  • a ficha do cliente que ainda não viu o aviso (Delivery › Clientes): perguntado e sem resposta, a pergunta que vai no próximo
//    pedido, a pergunta desligada (onde ligar) e a leitura que não veio;
//  • nenhuma barra para o lado, e nenhum erro de script.
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';

const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Ana' });
const NOME = 'Perguntar se pode guardar o resumo dos pedidos';
const TITULO = 'Posso guardar um resumo dos seus pedidos?';
// O corpo é o `return` de `roboConfig()` (whatsapp-provedor.service) com o cartão de `lerPerguntaDoPerfil`.
const PERGUNTA = {
  ligada: false,
  texto: `📋 *${TITULO}*\n\nÉ para atender você melhor e sugerir o que combina com o seu gosto.\n\nMude quando quiser: é só mandar PRIVACIDADE aqui. Saiba mais: https://app.exemplo.com/privacidade`,
  opcoes: ['Concordo', 'Não quero'],
  regra: true,
  modulo: true,
  perguntados: 0,
  concordaram: 0,
  naoQuiseram: 0,
};
const ROBO = {
  pausaMinutos: 30, opcoesPausa: [15, 30, 60, 0], avisoAtraso: false, avisoAtrasoToleranciaMin: 10, lembreteCarrinho: false,
  conferirEntrega: false, cliente99Whatsapp: false, opcoesToleranciaAtraso: [0, 10],
};
const CLIENTE = { id: 'c1', nome: 'Ana Souza', telefone: '21988880001', total_pedidos: 4, total_gasto: 212.5, ultimo_pedido_em: new Date(Date.now() - 3 * 86_400_000).toISOString(), canais: ['cardapio_web'] };
const FICHA = {
  cliente: { id: 'c1', nome: 'Ana Souza', telefone: '21988880001', desde: '2026-08-01T12:00:00.000Z' },
  situacao: 'aguardando_aviso', perfil: null, declarado: [], escolhas: [], olha: null, sensibilidade: [], pergunta: null,
};

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1 && !el.closest('table'))
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });
/** O texto que vaza da caixa, ou esmagado numa coluna estreita, dentro de uma peça. */
const medirPeca = (peca) =>
  peca.evaluate((raiz) => {
    const achados = [];
    for (const el of raiz.querySelectorAll('*')) {
      const r = el.getBoundingClientRect();
      if (!r.width) continue;
      if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 && !['INPUT', 'SVG'].includes(el.tagName.toUpperCase()) && getComputedStyle(el).display !== 'inline')
        achados.push(`vaza ${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}: ${(el.textContent || '').trim().slice(0, 24)}`);
      const lh = parseFloat(getComputedStyle(el).lineHeight) || 16;
      if (!el.children.length && r.width < 60 && r.height > lh * 3.2 && (el.textContent || '').trim().length > 12)
        achados.push(`esmagado ${Math.round(r.width)}px: ${(el.textContent || '').trim().slice(0, 24)}`);
    }
    return achados;
  });

export default async function roteiroPerguntaDoPerfil({ nav, base, ok, foto, larguras }) {
  async function contexto(w) {
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await comALojaEscolhida(ctx);
    await ctx.addInitScript((t) => localStorage.setItem('regen_token', t), PRESIDENTE);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    return { ctx, page, erros };
  }

  async function abrirAjuste(w, { pergunta = PERGUNTA, provedor = 'cloud', recusa = null } = {}) {
    const { ctx, page, erros } = await contexto(w);
    const posts = [];
    let atual = pergunta;
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === '/whatsapp/robo-config') {
        if (req.method() === 'POST') {
          const corpo = JSON.parse(req.postData() || '{}');
          posts.push(corpo);
          if (recusa) return responder(route, { statusCode: 400, message: recusa }, 400);
          atual = { ...atual, ligada: corpo.perguntaPerfil };
        }
        return responder(route, { ...ROBO, ...(atual ? { perguntaPerfil: atual } : {}) });
      }
      if (p === '/whatsapp/numeros') {
        const numero = (papel, n) => ({ papel, provedor, numero: n, instancia: null, phoneId: n ? 'pn-1' : null, wabaId: n ? 'waba-1' : null, status: n ? 'conectado' : 'desligado', verificado: !!n, vinculado: !!n });
        return responder(route, { principal: numero('principal', '5521999990771'), marketing: numero('marketing', null), termo: { versao: '1', evolution: '', cloud: '' } });
      }
      if (p === '/cardapio/config') return responder(route, { id: 'cfg', ativo: true, roboAtivo: true, provedor });
      if (/banners|cupons|regras-sinal|formas|impressoras|integrac|eventos|fidelidade|cashback|bairros|areas/.test(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + '/delivery/configuracoes?aba=robo');
    const chave = page.getByRole('switch', { name: NOME });
    const cartao = page.locator('[data-pergunta-do-perfil]');
    await cartao.waitFor({ timeout: 30000 });
    return { ctx, page, erros, posts, chave, cartao };
  }
  const texto = async (peca) => (await peca.innerText()).replace(/\s+/g, ' ');

  // ───────────── o ajuste ─────────────
  for (const w of larguras) {
    const { ctx, page, erros, posts, chave, cartao } = await abrirAjuste(w);
    await chave.waitFor({ timeout: 10000 });
    await cartao.scrollIntoViewIfNeeded();
    ok((await chave.getAttribute('aria-checked')) === 'false', `${w}px · ajuste: nasce desligado`);
    await cartao.getByText('Ver a mensagem que o cliente recebe').click();
    await cartao.getByText(TITULO).waitFor({ timeout: 5000 });
    let t = await texto(cartao);
    ok(t.includes('Concordo') && t.includes('Não quero') && !t.includes('*'), `${w}px · ajuste: a mensagem aberta com os dois botões, sem os asteriscos`);
    ok(t.includes('Concordar com o perfil não libera ofertas') && !t.includes('Perguntados'), `${w}px · ajuste: diz que não libera ofertas, e os números só aparecem depois de ligar`);
    const achados = [...(await medir(page)), ...(await medirPeca(cartao))];
    ok(achados.length === 0, `${w}px · ajuste com a mensagem aberta: nada para o lado nem esmagado${achados.length ? ` (${umaLinha(achados.join(' | '), 400)})` : ''}`);
    if (w === 390 || w === 1280) await cartao.screenshot({ path: foto(`pergunta-do-perfil-ajuste-${w}.png`) });
    await chave.click();
    await cartao.getByText('Perguntados nos últimos 90 dias').waitFor({ timeout: 5000 });
    ok(JSON.stringify(posts) === JSON.stringify([{ perguntaPerfil: true }]), `${w}px · ajuste: ligar manda só { perguntaPerfil: true } (${umaLinha(JSON.stringify(posts))})`);
    ok(erros.length === 0, `${w}px · ajuste: nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
    await ctx.close();
  }

  const w0 = 390;
  {
    const { ctx, posts, chave, cartao } = await abrirAjuste(w0, { pergunta: { ...PERGUNTA, ligada: true, perguntados: 120, concordaram: 81, naoQuiseram: 9 } });
    await chave.waitFor({ timeout: 10000 });
    const t = await texto(cartao);
    ok(t.includes('Perguntados nos últimos 90 dias: 120 · Concordaram: 81 · Não quiseram: 9'), `ligado: os números (${umaLinha(t.slice(-120))})`);
    await chave.click();
    await cartao.page().waitForTimeout(400);
    ok(JSON.stringify(posts) === JSON.stringify([{ perguntaPerfil: false }]), 'ligado: desligar manda só { perguntaPerfil: false }');
    await ctx.close();
  }
  for (const [caso, opcoes, frase, podeMexer] of [
    ['sem o WhatsApp oficial', { provedor: 'evolution' }, 'Disponível só com o WhatsApp oficial da loja.', false],
    ['o módulo desligado', { pergunta: { ...PERGUNTA, modulo: false } }, 'O módulo "Perfil do cliente" está desligado.', false],
    ['a instalação sem a regra', { pergunta: { ...PERGUNTA, regra: false } }, 'Nesta instalação o perfil já abre sem a pergunta', false],
    ['ligada com o módulo desligado', { pergunta: { ...PERGUNTA, ligada: true, modulo: false } }, 'O módulo "Perfil do cliente" está desligado.', true],
  ]) {
    const { ctx, chave, cartao } = await abrirAjuste(w0, opcoes);
    await chave.waitFor({ timeout: 10000 });
    ok((await texto(cartao)).includes(frase), `${caso}: o motivo escrito`);
    ok((await chave.isEnabled()) === podeMexer, `${caso}: a chave ${podeMexer ? 'ainda desliga' : 'não liga'}`);
    await ctx.close();
  }
  {
    const { ctx, page, chave } = await abrirAjuste(w0, { recusa: 'Só o presidente liga esta pergunta.' });
    await chave.waitFor({ timeout: 10000 });
    await chave.click();
    await page.getByText('Só o presidente liga esta pergunta.').first().waitFor({ timeout: 5000 });
    ok((await chave.getAttribute('aria-checked')) === 'false', 'o servidor recusou: a chave continua desligada, com o motivo');
    await ctx.close();
  }
  {
    const { ctx, cartao, chave } = await abrirAjuste(w0, { pergunta: null });
    await cartao.getByText('O servidor ainda não tem este ajuste.').waitFor({ timeout: 10000 });
    ok((await chave.count()) === 0, 'servidor sem o ajuste: diz isso e não mostra a chave');
    await ctx.close();
  }

  // ───────────── a ficha de quem ainda não viu o aviso ─────────────
  for (const w of larguras) {
    for (const [caso, pergunta, frase] of [
      ['perguntado', { ligada: true, perguntadoEm: '2026-12-28T23:10:00.000Z' }, 'Perguntado pelo WhatsApp em 28/12/2026, ainda sem resposta.'],
      ['vai perguntar', { ligada: true, perguntadoEm: null }, 'A pergunta vai pelo WhatsApp no próximo pedido dele pelo cardápio.'],
      ['desligada', { ligada: false, perguntadoEm: null }, 'Para perguntar também pelo WhatsApp, ligue em Delivery › Configurações › Robô de atendimento.'],
      ['não deu para ler', null, 'Hoje ele só é avisado quando entra em "Minha conta" do cardápio.'],
    ]) {
      if (caso !== 'perguntado' && caso !== 'desligada' && w !== larguras[0]) continue;
      const { ctx, page, erros } = await contexto(w);
      await page.route('**/api/v1/**', async (route) => {
        const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
        if (p === '/modulos/meus') return responder(route, { perfil_cliente: true });
        if (p === '/clientes/crm/resumo') return responder(route, { total: 1, mes: 1, d30: 1, sem30: 0, sem60: 0, campeoes: 0, importados: 0 });
        if (p === '/clientes/crm') return responder(route, [CLIENTE]);
        if (p === '/perfil-cliente/resumo') return responder(route, { segmentos: {}, etiquetas: {}, selos: {}, olharam: 0, total: 0 });
        if (p === '/perfil-cliente/c1') return responder(route, { ...FICHA, pergunta });
        if (p.startsWith('/clientes/crm/') || p.startsWith('/campanhas')) return responder(route, []);
        return responder(route, {});
      });
      await page.goto(base + '/clientes');
      await page.getByRole('button', { name: 'Ver perfil de Ana Souza' }).click({ timeout: 30000 });
      const gaveta = page.locator('[role="dialog"]').last();
      await gaveta.getByText('O perfil abre depois do aviso.').waitFor({ timeout: 10000 });
      const t = await texto(gaveta);
      ok(t.includes(frase) && t.includes('O perfil é feito pelos pedidos dele assim que ele concordar.'), `${w}px · ficha (${caso}): ${frase.slice(0, 60)}`);
      const achados = await medir(page);
      ok(achados.length === 0, `${w}px · ficha (${caso}): sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
      if (w === 390 && caso === 'desligada') await gaveta.screenshot({ path: foto('pergunta-do-perfil-ficha-390.png') });
      ok(erros.length === 0, `${w}px · ficha (${caso}): nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
      await ctx.close();
    }
  }
}
