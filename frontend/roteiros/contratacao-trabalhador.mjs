// Roteiro de tela da PÁGINA DO TRABALHADOR (`/t/<código>`; contratação, frente 3, fases 6 e 7; protótipo `mockups/regem-
// contratacao-intermitente.html`, aba "Convocação", seção 6). O intermitente abre o link do WhatsApp, sem login e sem o menu
// do Regem. A API simulada devolve os corpos no formato do servidor (`trabalhador-publico.service.ts`); os dados são de
// exemplo (a loja "Burger da Praça · Centro", a "Ana"), nenhum dado real.
//  • Em cada uma das 16 larguras: a convocação para responder (o turno, o intervalo e a hora, o prazo) e o turno oferecido;
//    o "Aceito" com o corpo EXATO e a frase que volta, o "Posso" com o corpo exato e a frase; cada estado medido (V45) — sem
//    barra para o lado, nada fora da janela, nenhum texto vazando ou esmagado (contado pelo TEXTO, o `Range` — ERR-1822).
//  • Nada guardado no aparelho, nenhum pedido com `Authorization` nem `Referer`, `noindex` e `no-referrer`.
//  • Os blocos: o link vencido (a mesma resposta para todo código que não abre); a leitura que falha com "Tentar de novo"; a
//    convocação já respondida e a que o prazo encerrou (sem botões); o turno que deixou de estar em aberto (409); a página
//    sem nada para responder; e a prova de que as medidas pegam o defeito (autoteste).
// Nenhuma resposta 401/429 (V47); nenhum erro de página.
import { umaLinha } from './comum.mjs';
import { chega, medir } from './contratacao-admissoes.mjs';

const CODIGO = 'CodigoDeExemploDoTrabalhador0001';
const FOTOS = [320, 375, 768, 1920];

/**
 * Texto esmagado: 3 linhas ou mais com até 2 palavras por linha. As linhas se contam pelo TEXTO — os retângulos de um
 * `Range` sobre o conteúdo do elemento, agrupados pelo topo —, nunca pela altura da caixa (a célula e a grade esticam; um
 * `span` com três nós de texto numa linha só devolve três retângulos no mesmo topo) (ERR-1822, LIC-958).
 */
export const esmagadosPeloTexto = (page, raiz) =>
  page.evaluate((sel) => {
    const achados = [];
    for (const r of document.querySelectorAll(sel)) {
      for (const el of r.querySelectorAll('span, dt, dd, p, button, a, label, li, b, h1, h2, h3')) {
        if (el.children.length) continue;
        const palavras = (el.textContent ?? '').trim().split(/\s+/).filter(Boolean);
        if (palavras.length < 3 || !el.getClientRects().length) continue;
        const rg = document.createRange();
        rg.selectNodeContents(el);
        const caixas = [...rg.getClientRects()].filter((c) => c.width > 0 && c.height > 0);
        if (!caixas.length) continue;
        const altura = parseFloat(getComputedStyle(el).lineHeight) || 18;
        const topos = caixas.map((c) => c.top).sort((a, b) => a - b);
        let linhas = 1;
        for (let i = 1; i < topos.length; i++) if (topos[i] - topos[i - 1] > altura / 2) linhas++;
        if (linhas >= 3 && palavras.length / linhas <= 2) achados.push(`"${palavras.join(' ').slice(0, 30)}" ${linhas} linhas em ${Math.round(el.getBoundingClientRect().width)} px`);
      }
    }
    return achados;
  }, raiz);

/** A convocação como o servidor devolve na página (`ConvocacaoNaPagina`). */
const convocacao = (situacao) => ({
  id: 'cv1',
  data: '2027-01-23',
  dia: 'sáb., 23/01',
  horario: '19h às 3h',
  funcao: 'atendente de salão',
  texto: 'sáb., 23/01, 19h às 3h · atendente de salão',
  detalhe: 'Intervalo das 21h às 22h · hora de R$ 50,00',
  situacao,
  situacaoTexto: {
    esperando: 'Responda até o fim de qui., 21/01. Sem resposta, vale como recusa.',
    aceita: 'Você aceitou em 20/01, 11h03',
    sem_resposta: 'O prazo terminou sem resposta: vale como recusa.',
  }[situacao],
  podeResponder: situacao === 'esperando',
});
const OFERTA = { id: 'av1', data: '2027-01-30', dia: 'sáb., 30/01', horario: '19h às 3h', funcao: 'atendente de salão', texto: 'sáb., 30/01, 19h às 3h · atendente de salão' };
const FRASE_ACEITO = 'Aceito registrado: sáb., 23/01, das 19h às 3h. O vale-transporte do dia cai no seu cartão de transporte antes do turno.';
const FRASE_POSSO = 'Anotado: você pode no sáb., 30/01, das 19h às 3h. Se a loja convocar, chega outra mensagem, com o "Aceito" e o "Não aceito".';

export default async function roteiroContratacaoTrabalhador({ nav, base, ok, foto, larguras }) {
  /** Abre a página com a API simulada; `S` guarda o que a página pediu e decide o que cada rota devolve agora. */
  async function abrir(w, { situacao = 'esperando', vencido = false, leituraFalha = false, ofertas = [OFERTA], ofertaEncerrada = false, vazia = false } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    const page = await ctx.newPage();
    const erros = [];
    const S = { situacao, vencido, leituraFalha, ofertas, ofertaEncerrada, vazia, corposConvocacao: [], corposOferta: [], comAutorizacao: [], comReferer: [], recusas: 0 };
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('response', (r) => {
      if ([401, 429].includes(r.status())) S.recusas++;
    });
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = req.method();
      const h = req.headers();
      if (h.authorization) S.comAutorizacao.push(p);
      if (h.referer) S.comReferer.push(p);
      const json = (corpo, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(corpo) });
      if (p === `/publico/trabalhador/${CODIGO}` && metodo === 'GET') {
        if (S.vencido) return json({ message: 'Este link venceu.', vencido: true }, 404);
        if (S.leituraFalha) return json({ message: 'Falha de exemplo' }, 500);
        if (S.vazia) return json({ loja: 'Burger da Praça · Centro', primeiroNome: 'Ana', convocacoes: [], ofertas: [] });
        return json({ loja: 'Burger da Praça · Centro', primeiroNome: 'Ana', convocacoes: [convocacao(S.situacao)], ofertas: S.ofertas });
      }
      if (p === `/publico/trabalhador/${CODIGO}/convocacoes/cv1` && metodo === 'POST') {
        S.corposConvocacao.push(req.postData() ?? '');
        S.situacao = 'aceita';
        return json({ estado: 'anotada', situacao: 'aceita', texto: FRASE_ACEITO });
      }
      if (p === `/publico/trabalhador/${CODIGO}/ofertas/av1` && metodo === 'POST') {
        S.corposOferta.push(req.postData() ?? '');
        if (S.ofertaEncerrada) return json({ message: 'Este turno não está mais em aberto.', code: 'OFERTA_ENCERRADA' }, 409);
        S.ofertas = [];
        return json({ estado: 'anotada', resposta: 'posso', texto: FRASE_POSSO });
      }
      return json({ message: 'Rota fora do roteiro' }, 404);
    });
    await page.goto(`${base}/t/${CODIGO}`);
    await page.waitForSelector('main[data-pagina-do-trabalhador]', { timeout: 20000 });
    return { ctx, page, erros, S };
  }

  const main = (page) => page.locator('main[data-pagina-do-trabalhador]');

  async function medirTudo(page, w, rotulo, nomeDaFoto) {
    const m = await medir(page);
    ok(m.length === 0, `${w}: ${rotulo} — nenhuma barra lateral, nada fora da janela, nenhum texto vazando ${m.slice(0, 3).join(' | ')}`);
    const e = await esmagadosPeloTexto(page, 'main');
    ok(e.length === 0, `${w}: ${rotulo} — nenhum texto esmagado ${e.slice(0, 3).join(' | ')}`);
    if (nomeDaFoto && FOTOS.includes(w)) await page.screenshot({ path: foto(`trabalhador-${nomeDaFoto}-${w}.png`), fullPage: true });
  }

  // ══ 1. A convocação e o turno oferecido, respondidos, nas 16 larguras ═══════════════════════════════════════════════
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w);
    let r = await chega(page.locator('body'), [
      'Burger da Praça · Centro', 'Seus turnos · link seguro', 'Olá, Ana', 'Seus turnos nesta loja. Só você vê esta página.',
      'Convocação para responder', 'sáb., 23/01, 19h às 3h', 'atendente de salão', 'Intervalo das 21h às 22h · hora de R$ 50,00',
      'Responda até o fim de qui., 21/01. Sem resposta, vale como recusa.', 'Aceito', 'Não aceito',
      'Turnos oferecidos', 'sáb., 30/01, 19h às 3h', 'Isso ainda não é a convocação.', 'Posso', 'Não posso',
      'Não repasse este link: ele abre só os seus turnos.',
    ], 8000);
    ok(r.ok, `${w}: a página abre com a convocação para responder e o turno oferecido (falta: ${r.faltam.join(' | ')})`);
    await medirTudo(page, w, 'a convocação e o turno oferecido', 'aberta');

    await page.getByRole('button', { name: 'Aceito', exact: true }).click();
    r = await chega(main(page), [FRASE_ACEITO], 6000);
    ok(r.ok, `${w}: o "Aceito" mostra a frase que o servidor devolve (${umaLinha(r.t)})`);
    ok(S.corposConvocacao.length === 1 && S.corposConvocacao[0] === JSON.stringify({ resposta: 'aceito' }), `${w}: o "Aceito" manda só {"resposta":"aceito"} (${S.corposConvocacao.join(' | ')})`);
    ok((await page.getByRole('button', { name: 'Não aceito', exact: true }).count()) === 0, `${w}: depois do "Aceito", os botões da convocação somem`);

    await page.getByRole('button', { name: 'Posso', exact: true }).click();
    r = await chega(main(page), [FRASE_POSSO], 6000);
    ok(r.ok, `${w}: o "Posso" mostra a frase e ela fica na tela (${umaLinha(r.t)})`);
    ok(S.corposOferta.length === 1 && S.corposOferta[0] === JSON.stringify({ resposta: 'posso' }), `${w}: o "Posso" manda só {"resposta":"posso"} (${S.corposOferta.join(' | ')})`);
    await medirTudo(page, w, 'respondida', 'respondida');

    const guardado = await page.evaluate(() => ({ local: localStorage.length, sessao: sessionStorage.length }));
    ok(guardado.local === 0 && guardado.sessao === 0, `${w}: nada guardado no aparelho (localStorage ${guardado.local}, sessionStorage ${guardado.sessao})`);
    ok(S.comAutorizacao.length === 0, `${w}: nenhum pedido com Authorization (${S.comAutorizacao.join(', ')})`);
    ok(S.comReferer.length === 0, `${w}: nenhum pedido com Referer (${S.comReferer.join(', ')})`);
    const metas = await page.evaluate(() => ({
      robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '',
      referrer: document.querySelector('meta[name="referrer"]')?.getAttribute('content') ?? '',
    }));
    ok(/noindex/.test(metas.robots) && /nofollow/.test(metas.robots) && metas.referrer === 'no-referrer', `${w}: a página pede noindex, nofollow e no-referrer (${metas.robots} · ${metas.referrer})`);

    // relida: a convocação aceita (sem botões) e o turno oferecido já respondido some
    await page.reload();
    r = await chega(main(page), ['Suas convocações', 'Você aceitou em 20/01, 11h03'], 8000);
    ok(r.ok && !r.t.includes('Turnos oferecidos'), `${w}: relida, a convocação aceita aparece sem botões e o turno respondido sai (${umaLinha(r.t)})`);
    ok((await page.getByRole('button', { name: 'Aceito', exact: true }).count()) === 0, `${w}: relida, sem o "Aceito"`);
    await medirTudo(page, w, 'relida depois do aceite', null);

    // vencido: a mesma resposta para todo código que não abre
    S.vencido = true;
    await page.reload();
    r = await chega(main(page), ['Este link venceu', 'Peça um novo à loja pelo WhatsApp.', 'Nenhum turno aparece sem o link certo.'], 8000);
    ok(r.ok && (await main(page).getAttribute('data-estado')) === 'vencido', `${w}: o link vencido não mostra turno nenhum (${umaLinha(r.t)})`);
    await medirTudo(page, w, 'vencido', 'vencido');
    ok(S.recusas === 0, `${w}: nenhuma resposta 401/429 (${S.recusas})`);
    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 2. A leitura que falha: "Não consegui abrir o link" e "Tentar de novo" (nunca "venceu") ═══════════════════════════
  for (const w of [320, 1280]) {
    const { ctx, page, erros, S } = await abrir(w, { leituraFalha: true });
    let r = await chega(main(page), ['Não consegui abrir o link', 'Falha de exemplo', 'Tentar de novo'], 8000);
    ok(r.ok && (await main(page).getAttribute('data-estado')) === 'erro', `leitura falha ${w}: a página diz que não abriu, nunca "venceu" (${umaLinha(r.t)})`);
    await medirTudo(page, w, 'leitura que falhou', 'erro');
    S.leituraFalha = false;
    await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    r = await chega(main(page), ['Convocação para responder'], 8000);
    ok(r.ok, `leitura falha ${w}: "Tentar de novo" abre a página`);
    ok(erros.length === 0, `leitura falha ${w}: sem erro de página (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 3. A convocação que o prazo encerrou, o turno que deixou de estar em aberto (409) e a página vazia ══════════════
  {
    const w = 375;
    const { ctx, page, erros, S } = await abrir(w, { situacao: 'sem_resposta', ofertaEncerrada: true });
    let r = await chega(main(page), ['Suas convocações', 'O prazo terminou sem resposta: vale como recusa.'], 8000);
    ok(r.ok && (await page.getByRole('button', { name: 'Aceito', exact: true }).count()) === 0, `prazo encerrado: a frase do prazo, sem os botões (${umaLinha(r.t)})`);
    await page.getByRole('button', { name: 'Posso', exact: true }).click();
    r = await chega(main(page), ['Este turno não está mais em aberto. Obrigado por responder.'], 6000);
    ok(r.ok, `turno encerrado: o 409 vira a frase, sem erro na tela (${umaLinha(r.t)})`);
    await medirTudo(page, w, 'prazo encerrado e turno encerrado', 'encerrados');
    S.vazia = true;
    await page.reload();
    r = await chega(main(page), ['Nada para responder agora', 'Quando a loja oferecer um turno ou convocar você, ele aparece aqui e chega no seu WhatsApp.'], 8000);
    ok(r.ok, `vazia: a página diz que não há nada para responder (${umaLinha(r.t)})`);
    await medirTudo(page, w, 'vazia', 'vazia');
    ok(erros.length === 0, `blocos: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 4. Autoteste: as medidas pegam o defeito que procuram (README, "Acrescentar um roteiro", passo 4) ═════════════
  {
    const { ctx, page } = await abrir(375);
    await chega(main(page), ['Convocação para responder']);
    await page.evaluate(() => {
      const m = document.querySelector('main');
      const largo = document.createElement('div');
      largo.style.width = '900px';
      largo.textContent = 'largo';
      const vaza = document.createElement('p');
      vaza.style.width = '60px';
      vaza.textContent = 'Inconstitucionalissimamente';
      const esmagado = document.createElement('p');
      esmagado.style.width = '40px';
      esmagado.textContent = 'um dois três quatro cinco seis';
      // Um texto curto numa caixa ALTA (uma célula esticada): pela altura contaria 5 linhas; pelo texto, é 1.
      const alto = document.createElement('p');
      alto.style.cssText = 'width:300px;height:120px;line-height:18px';
      alto.textContent = 'Sem resposta: vale como recusa';
      // Três nós de texto numa linha só (como "{a} · {b}" no JSX): uma linha.
      const tres = document.createElement('span');
      tres.style.display = 'block';
      tres.style.width = '300px';
      tres.append('R$ 12,50', ' · ', 'R$ 15,00 de hoje');
      m.append(largo, vaza, esmagado, alto, tres);
    });
    const m = await medir(page);
    const e = await esmagadosPeloTexto(page, 'main');
    ok(m.some((x) => /página|passa/.test(x)), `autoteste: a medida pega o que passa da janela (${m.slice(0, 2).join(' | ')})`);
    ok(m.some((x) => x.startsWith('vaza "Inconstitucional')), `autoteste: a medida pega o texto que vaza da caixa (${m.filter((x) => x.startsWith('vaza')).join(' | ')})`);
    ok(e.some((x) => x.includes('um dois')), `autoteste: o detector pega o texto esmagado (${e.join(' | ')})`);
    ok(!e.some((x) => x.includes('Sem resposta')), `autoteste: a caixa alta com o texto numa linha não conta como esmagado (${e.join(' | ')})`);
    ok(!e.some((x) => x.includes('R$ 12,50')), `autoteste: três nós numa linha só não contam como esmagado (${e.join(' | ')})`);
    await ctx.close();
  }
}
