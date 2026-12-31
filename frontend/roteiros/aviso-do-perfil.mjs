// Roteiro de tela do AVISO DO PERFIL (ERR-562; regra `PERFIL_SO_COM_AVISO`). É ciência, não pergunta (decisão do dono de 31/12/2026).
// Um cardápio de EXEMPLO e a API simulada. Confere, em cada largura:
//  • o pedido: a frase no rodapé, à vista logo acima do botão que envia e só na última etapa, "Saiba mais" com o resto e a política, e
//    o pedido com a versão da frase que apareceu — pelas etapas e pelo pedido expresso, e nos 4 modelos;
//  • cliente novo: depois do código, o aviso no cartão, e continuar manda a ciência com as caixas como estão;
//  • quem já respondeu às caixas: só o aviso, sem caixa, e "Li e continuar" não reenvia nenhuma escolha (não desfaz um "sim" antigo);
//  • quem já estava com a conta aberta: o aviso em Sua conta › Privacidade;
//  • regra desligada: a entrada e o pedido continuam como eram;
//  • nenhuma barra para o lado, e nenhum erro de script.
import { responder, umaLinha } from './comum.mjs';
import { MENU, TOKEN } from './cardapio-para-voce.mjs';

const TEXTO = 'A loja guarda os pedidos que você faz e já fez direto com ela para atender você melhor e fazer ofertas do seu gosto. Para não participar, mande PRIVACIDADE.';
const AVISO = { versao: '2026-12-31', texto: TEXTO, visto: false };
const CT = 'ct-falso-do-roteiro';
// A frase do pedido, do tamanho da de verdade (`ciencia-no-pedido.ts`).
const CIENCIA = {
  versao: '2026-12-31-pedido',
  texto: 'Ao enviar, você fica ciente de que a loja guarda os seus pedidos para atender você melhor e fazer ofertas do seu gosto.',
  detalhe:
    'Ela guarda os pedidos que você faz e já fez direto com ela: itens, dias e horários, valores, pagamento, avaliações e reclamações. ' +
    'Não vendemos seus dados. Para não participar, use a Privacidade do seu Perfil ou mande PRIVACIDADE no WhatsApp.',
};
const BAIRRO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const menuDoPedido = (ciencia) => ({
  ...MENU,
  loja: { ...MENU.loja, ciencia },
  tipos: { delivery: true, retirada: true, local: false },
  abertoPorTipo: { entrega: true, retirada: true, local: false },
  bairros: [{ id: BAIRRO, nome: 'Jardim Um', taxa: 7 }],
});
const SALVO = { id: 'e1', apelido: 'Casa', logradouro: 'Rua das Palmeiras', numero: '8', bairro: 'Jardim Um', bairroId: BAIRRO, referencia: '', principal: true };
const ULTIMO = { id: 'p1', displayId: '7', status: 'concluido', tipo: 'entrega', formaPagamento: 'pix', total: 49.9, itens: [], criadoEm: '2026-12-20T22:00:00.000Z' };

const estadoBase = (o = {}) => ({
  ativo: true,
  jaRespondeu: false,
  escolhas: { recomendacoes: true },
  declarado: {},
  textos: { recomendacoes: 'Recomendações do meu jeito.', atendimento_personalizado: 'Lembrar como prefiro.', nao_analisar: 'Não quero ser analisado.' },
  avisoRecomendacoes: 'Recomendações do seu jeito: você desliga quando quiser.',
  versaoDosTextos: '2026-11-20',
  avisoPerfil: AVISO,
  ...o,
});

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (el.closest('.hs')) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

export default async function roteiroAvisoDoPerfil({ nav, base, ok, foto, larguras }) {
  async function abrir(w, estado, { identificado = false } = {}) {
    const posts = [];
    let atual = estado;
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    if (identificado) await ctx.addInitScript(([t, ct]) => localStorage.setItem(`regem_loja_clientetoken_${t}`, ct), [TOKEN, CT]);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = route.request().method();
      if (p === `/publico/cardapio/${TOKEN}`) return responder(route, MENU);
      if (p === `/publico/cardapio/${TOKEN}/cliente/otp/enviar`) return responder(route, { enviado: true });
      if (p === `/publico/cardapio/${TOKEN}/cliente/otp/confirmar`) return responder(route, { clienteToken: CT });
      if (p === `/publico/cardapio/${TOKEN}/cliente/privacidade`) {
        if (metodo === 'POST') {
          const corpo = route.request().postDataJSON();
          posts.push(corpo);
          atual = { ...atual, jaRespondeu: true, avisoPerfil: atual.avisoPerfil ? { ...atual.avisoPerfil, visto: true } : null };
        }
        return responder(route, atual);
      }
      if (p === `/publico/cardapio/${TOKEN}/cliente`) return responder(route, { cliente: { id: 'c1', nome: 'Ana Souza', telefone: '21900000000' }, enderecos: [], promocoes: null, historico: [] });
      if (metodo === 'POST') return responder(route, { ok: true });
      return responder(route, {});
    });
    await page.goto(`${base}/c/${TOKEN}?tema=fluxo`);
    await page.waitForSelector('text=Burgers', { timeout: 30000 });
    await page.getByRole('button', { name: 'Sua conta' }).first().click();
    return { ctx, page, erros, posts };
  }

  async function entrarComCodigo(page) {
    await page.locator('#lp-otp-tel').fill('21900000000');
    await page.getByRole('button', { name: 'Enviar código' }).click();
    await page.locator('#lp-otp-nome').fill('Ana Souza');
    await page.locator('#lp-otp-cod').fill('123456');
    await page.locator('.c-sec .p-btn.c').first().click();
  }

  const conferir = async (page, erros, rotulo) => {
    const achados = await medir(page);
    ok(achados.length === 0, `${rotulo} · sem barra para o lado${achados.length ? ` (${umaLinha(achados.join(' | '))})` : ''}`);
    ok(erros.length === 0, `${rotulo} · nenhum erro de script${erros.length ? ` (${umaLinha(erros.join(' | '))})` : ''}`);
  };

  /** Leva a sacola até a última etapa e envia; devolve os corpos que saíram. */
  async function pedir(w, { tema = 'fluxo', ciencia = CIENCIA, expresso = false }) {
    const onde = `pedido ${w}px · ${tema}${expresso ? ', expresso' : ''}${ciencia ? '' : ', regra desligada'}`;
    const pedidos = [];
    const ctx = await nav.newContext({ viewport: { width: w, height: 700 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript(([t, ct]) => localStorage.setItem(`regem_loja_clientetoken_${t}`, ct), [TOKEN, CT]);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname.replace(/^.*\/api\/v1/, '');
      if (p === `/publico/cardapio/${TOKEN}`) return responder(route, menuDoPedido(ciencia));
      if (p === `/publico/cardapio/${TOKEN}/cliente`)
        return responder(route, {
          cliente: { id: 'c1', nome: 'Ana Souza', telefone: '21900000000' }, enderecos: [SALVO], historico: expresso ? [ULTIMO] : [], promocoes: { respondeu: true },
        });
      if (p === `/publico/cardapio/${TOKEN}/pedido`) {
        pedidos.push(route.request().postDataJSON() ?? {});
        return responder(route, { statusCode: 400, message: 'Loja de demonstração: o pedido não é gravado.' }, 400);
      }
      if (route.request().method() === 'POST') return responder(route, { ok: true });
      return responder(route, {});
    });
    const frase = page.locator('[data-ciencia]');
    const rodape = page.locator('.p-foot button.p-btn').last();
    try {
      await page.goto(`${base}/c/${TOKEN}?tema=${tema}`);
      await page.waitForSelector('text=Burgers', { timeout: 30000 });
      await page.waitForTimeout(300);
      await page.getByText('Costela BBQ', { exact: true }).first().click();
      await page.locator('button.p-btn', { hasText: 'Adicionar' }).first().click();
      await page.getByRole('button', { name: /Ver sacola/ }).first().click();
      const passos = [];
      for (let i = 0; i < 6 && !pedidos.length; i++) {
        await rodape.waitFor({ timeout: 15000 });
        await page.waitForTimeout(150);
        // O que falta vem no próprio botão ou na dica acima dele, conforme o modelo.
        if (/como vai pagar|forma de pagamento/i.test(await page.locator('.p-foot').innerText())) {
          await page.locator('.p-pbody').getByText('Pix', { exact: true }).first().click();
          await page.waitForTimeout(100);
        }
        const naTela = await frase.count();
        passos.push(naTela);
        if (naTela) {
          const m = await frase.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const b = document.querySelector('.p-foot button.p-btn').getBoundingClientRect();
            const meio = document.elementFromPoint(r.left + 8, r.top + 6);
            return { alto: Math.round(r.height), ateOBotao: Math.round(b.top - r.bottom), aVista: r.top >= 0 && b.bottom <= innerHeight + 1 && !!meio && el.contains(meio) };
          });
          ok(m.aVista && m.ateOBotao >= 0 && m.ateOBotao <= 60, `${onde} · a frase está à vista, sem rolar, logo acima do botão (${JSON.stringify(m)})`);
          ok(umaLinha(await frase.innerText(), 400) === `${CIENCIA.texto} Saiba mais`, `${onde} · a frase curta e o "Saiba mais"`);
          await conferir(page, erros, onde);
          if (w === 390) await page.screenshot({ path: foto(`ciencia-${tema}${expresso ? '-expresso' : ''}-${w}.png`) });
          const mais = frase.getByRole('button', { name: 'Saiba mais' });
          await mais.click();
          const aberto = umaLinha(await frase.innerText(), 900);
          ok(aberto.includes(CIENCIA.detalhe) && aberto.includes('Ler a política completa'), `${onde} · "Saiba mais" abre o resto e a política`);
          await conferir(page, erros, `${onde}, aberto`);
          ok(await rodape.evaluate((b) => b.getBoundingClientRect().bottom <= innerHeight + 1), `${onde}, aberto · o botão de enviar continua na tela`);
          if (w === 320) await page.screenshot({ path: foto(`ciencia-${tema}${expresso ? '-expresso' : ''}-${w}-aberto.png`) });
          await frase.getByRole('button', { name: 'Fechar' }).click();
        }
        await rodape.click();
        for (let k = 0; k < 10 && !pedidos.length; k++) await page.waitForTimeout(60);
      }
      ok(pedidos.length >= 1, `${onde} · o pedido saiu (${passos.length} etapas)`);
      if (ciencia) {
        ok(passos.at(-1) === 1 && passos.slice(0, -1).every((x) => x === 0), `${onde} · só na última etapa (${passos.join(', ')})`);
        ok(pedidos[0]?.ciencia === CIENCIA.versao, `${onde} · o pedido leva a versão da frase (${pedidos[0]?.ciencia})`);
      } else {
        ok(passos.every((x) => x === 0) && !('ciencia' in (pedidos[0] ?? {})), `${onde} · nada aparece e nada vai no pedido`);
      }
    } catch (e) {
      ok(false, `${onde} · o pedido foi até o fim (${umaLinha(String(e?.message ?? e))})`);
      await page.screenshot({ path: foto(`ciencia-${tema}-${w}-erro.png`) }).catch(() => {});
    } finally {
      await ctx.close();
    }
  }

  for (const w of larguras) {
    await pedir(w, {});
    if (w === 320 || w === 390) {
      await pedir(w, { expresso: true });
      for (const tema of ['galeria', 'balcao', 'oferta']) await pedir(w, { tema });
    }
    if (w === 390) await pedir(w, { ciencia: null });
    // Cliente novo: o aviso e as caixas.
    {
      const { ctx, page, erros, posts } = await abrir(w, estadoBase());
      try {
        await entrarComCodigo(page);
        const seguir = page.getByRole('button', { name: 'Continuar sem marcar' });
        await seguir.waitFor({ timeout: 15000 });
        const t = await page.locator('.c-sec').first().innerText();
        ok(t.includes(TEXTO) && t.includes('Como a loja usa seus dados'), `novo ${w}px · o aviso aparece`);
        const botoes = page.getByRole('button', { name: /Continuar sem marcar|Aceitar e continuar/ });
        const caixas = await botoes.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
        ok(caixas.length === 2 && new Set(caixas).size === 1, `novo ${w}px · os dois botões com o mesmo destaque (${caixas.join(', ')})`);
        const desenhos = await botoes.evaluateAll((els) =>
          els.map((e) => { const s = getComputedStyle(e); return [s.backgroundColor, s.color, s.boxShadow, s.fontWeight].join('|'); }),
        );
        ok(desenhos.length === 2 && new Set(desenhos).size === 1, `novo ${w}px · os dois botões com o mesmo desenho`);
        ok((await page.locator('.ac-aviso').count()) === 1, `novo ${w}px · o aviso no cartão`);
        await conferir(page, erros, `novo ${w}px`);
        if (w === 390) await page.screenshot({ path: foto(`aviso-perfil-novo-${w}.png`), fullPage: true });
        await seguir.click();
        await page.waitForFunction(() => !document.body.innerText.includes('Continuar sem marcar'), null, { timeout: 15000 });
        ok(
          posts.length === 1 && posts[0].avisoPerfil === 'continuou' && posts[0].escolhas?.atendimento_personalizado === false,
          `novo ${w}px · continuar manda a ciência, e as caixas ficam como estavam`,
        );
      } catch (e) {
        ok(false, `novo ${w}px · a tela abriu (${umaLinha(String(e?.message ?? e))})`);
        await page.screenshot({ path: foto(`aviso-perfil-novo-${w}-erro.png`) }).catch(() => {});
      } finally {
        await ctx.close();
      }
    }
    // Quem já respondeu às caixas: só o aviso.
    {
      const { ctx, page, erros, posts } = await abrir(w, estadoBase({ jaRespondeu: true, escolhas: { recomendacoes: true, atendimento_personalizado: true } }));
      try {
        await entrarComCodigo(page);
        const continuar = page.getByRole('button', { name: 'Li e continuar', exact: true });
        await continuar.waitFor({ timeout: 15000 });
        ok((await page.getByRole('button', { name: /Aceitar|sem marcar/ }).count()) === 0, `já respondeu ${w}px · sem as caixas`);
        ok((await page.locator('.ac-aviso .ac-aviso-acoes button').count()) === 1, `já respondeu ${w}px · o aviso no cartão, com um botão só`);
        await conferir(page, erros, `já respondeu ${w}px`);
        await continuar.click();
        await page.waitForFunction(() => !document.body.innerText.includes('Li e continuar'), null, { timeout: 15000 });
        ok(posts.length === 1 && posts[0].avisoPerfil === 'continuou' && !posts[0].escolhas, `já respondeu ${w}px · "Li e continuar" não reenvia as escolhas`);
      } catch (e) {
        ok(false, `já respondeu ${w}px · a tela abriu (${umaLinha(String(e?.message ?? e))})`);
      } finally {
        await ctx.close();
      }
    }
    // Quem já estava com a conta aberta: o aviso em Privacidade.
    {
      const { ctx, page, erros, posts } = await abrir(w, estadoBase({ jaRespondeu: true }), { identificado: true });
      try {
        await page.getByRole('button', { name: 'Perfil', exact: true }).click();
        const continuar = page.getByRole('button', { name: 'Li e continuar', exact: true });
        await continuar.waitFor({ timeout: 15000 });
        await continuar.scrollIntoViewIfNeeded();
        await conferir(page, erros, `conta aberta ${w}px`);
        // O defeito visto no celular em 22/11: o botão colado no texto.
        const medida = await page.locator('.ac-aviso').evaluate((bloco) => {
          const botoes = [...bloco.querySelectorAll('button')];
          return { qtd: botoes.length, doTexto: Math.round(botoes[0].getBoundingClientRect().top - bloco.querySelector('.c-note').getBoundingClientRect().bottom) };
        });
        ok(medida.qtd === 1 && medida.doTexto >= 8, `conta aberta ${w}px · um botão só, separado do texto (${medida.doTexto}px)`);
        if (w === 390) await page.locator('.ac-aviso').screenshot({ path: foto(`aviso-perfil-conta-${w}.png`) });
        await continuar.click();
        await page.waitForFunction(() => !document.body.innerText.includes('Li e continuar'), null, { timeout: 15000 });
        ok(posts.length === 1 && posts[0].avisoPerfil === 'continuou' && posts[0].origem === 'cardapio_perfil', `conta aberta ${w}px · a resposta sai pelo Perfil`);
      } catch (e) {
        ok(false, `conta aberta ${w}px · a tela abriu (${umaLinha(String(e?.message ?? e))})`);
      } finally {
        await ctx.close();
      }
    }
  }

  // Regra desligada: a entrada continua como era.
  const { ctx, page, posts } = await abrir(390, estadoBase({ avisoPerfil: null }));
  try {
    await entrarComCodigo(page);
    const seguir = page.getByRole('button', { name: 'Continuar sem marcar' });
    await seguir.waitFor({ timeout: 15000 });
    ok((await page.locator('.ac-aviso').count()) === 0 && !(await page.locator('body').innerText()).includes('Como a loja usa seus dados'), 'regra desligada · sem o aviso novo');
    await seguir.click();
    await page.waitForFunction(() => !document.body.innerText.includes('Continuar sem marcar'), null, { timeout: 15000 });
    ok(posts.length === 1 && posts[0].avisoPerfil === undefined, 'regra desligada · nada de resposta ao aviso');
  } catch (e) {
    ok(false, `regra desligada · a tela abriu (${umaLinha(String(e?.message ?? e))})`);
  } finally {
    await ctx.close();
  }
}
