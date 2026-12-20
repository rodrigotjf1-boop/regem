// Roteiro de tela da PÁGINA DO TRABALHADOR (`/t/<código>`; contratação, frente 3, fases 6 a 8; protótipo `mockups/regem-
// contratacao-intermitente.html`, aba "Convocação", seção 6). O intermitente abre o link do WhatsApp, sem login e sem o menu
// do Regem. A API simulada devolve os corpos no formato do servidor (`trabalhador-publico.service.ts`); os dados são de
// exemplo (a loja "Burger da Praça · Centro", a "Ana"), nenhum dado real.
//  • Em cada uma das 16 larguras: a convocação para responder (o turno, o intervalo e a hora, o prazo) e o turno oferecido;
//    o "Aceito" com o corpo EXATO e a frase que volta, o "Posso" com o corpo exato e a frase; cada estado medido (V45) — sem
//    barra para o lado, nada fora da janela, nenhum texto vazando ou esmagado (contado pelo TEXTO, o `Range` — ERR-1822).
//  • "Suas contas" (fase 8), em cada largura: a que a loja confere (sem valor), a paga (as parcelas, o PDF, a dúvida com o
//    corpo `{ texto }` e o "Confirmo que recebi" com o corpo `{}`) e a confirmada, com a resposta da loja.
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

/** As linhas do recibo, as mesmas do PDF (`linhasDoRecibo` do servidor). */
const LINHAS_DO_RECIBO = {
  titulo: 'Recibo da conta do dia',
  previa: null,
  campos: [
    { rotulo: 'Empregador', valor: 'Burger da Praça · Centro' }, { rotulo: 'Empregada', valor: 'Ana Lima · CPF ***.527.093-**' },
    { rotulo: 'Função', valor: 'Atendente de salão · contrato intermitente' }, { rotulo: 'Turno', valor: 'ter., 19/01/2027, 10h às 19h, intervalo das 14h às 15h' },
  ],
  parcelas: [['Horas (8 h × R$ 50,00)', '400,00'], ['Adicional noturno', '—'], ['DSR', '66,67'], ['Férias', '38,89'], ['1/3 de férias', '12,96'], ['13º', '38,89'], ['Bruto', '557,41'], ['INSS', '−41,81'], ['Vale-transporte (até 6%)', 'a confirmar'], ['Líquido, no Pix', '515,60']],
  fgts: 'FGTS de R$ 44,59 (8% do bruto), pago pela loja na guia do mês: só informação.',
  pago: 'Pago por Pix em qua., 20/01/2027, às 10h30, à chave ana***@***.com.',
  confirmado: null,
  rodape: 'O recibo discrimina cada parcela (CLT, art. 452-A §7º). No mês, a Ana recebe o comprovante do INSS e do FGTS recolhidos (§8º).',
};
const DUVIDA = 'Por que o INSS de hoje é diferente do de sábado?';
/** As contas como a página as lista agora (o `S` diz o que a pessoa já respondeu). */
const contas = (S) => [
  { id: 'ct9', data: '2027-01-20', texto: 'qua., 20/01 · a loja está conferindo' },
  { id: 'ct1', data: '2027-01-19', texto: S.confirmada ? 'ter., 19/01 · R$ 515,60 · recibo confirmado' : 'ter., 19/01 · R$ 515,60 · pago em 20/01' },
  { id: 'ct2', data: '2027-01-16', texto: 'sáb., 16/01 · R$ 570,85 · recibo confirmado' },
];
/** A conta aberta (`ContaDoTrabalhador`). */
function contaAberta(id, S) {
  if (id === 'ct9')
    return { dia: 'qua., 20/01', situacao: 'conferindo', titulo: 'Conta de qua., 20/01', detalhe: 'O recibo aparece aqui quando a loja pagar.', bruto: null, inss: null, liquido: null, pagoTexto: null, parcelas: null, confirmadaEm: null, duvidas: [], podeConfirmar: false, podeDuvidar: false };
  if (id === 'ct2')
    return { dia: 'sáb., 16/01', situacao: 'confirmada', titulo: 'Recibo de sáb., 16/01', detalhe: null, bruto: 61713, inss: 4628, liquido: 57085, pagoTexto: 'pago no Pix às 10h05', parcelas: LINHAS_DO_RECIBO, confirmadaEm: '17/01, 11h20', duvidas: [{ texto: 'O vale entra aqui?', em: '17/01, 11h25', resposta: 'Não: ele cai no cartão de transporte.' }], podeConfirmar: false, podeDuvidar: true };
  return {
    dia: 'ter., 19/01', situacao: S.confirmada ? 'confirmada' : 'paga', titulo: 'Recibo de ter., 19/01', detalhe: null, bruto: 55741, inss: 4181, liquido: 51560, pagoTexto: 'pago no Pix às 10h30', parcelas: LINHAS_DO_RECIBO,
    confirmadaEm: S.confirmada ? '20/01, 10h52' : null, duvidas: S.duvidas.map((texto) => ({ texto, em: '20/01, 10h55', resposta: null })), podeConfirmar: !S.confirmada, podeDuvidar: S.duvidas.length < 3,
  };
}

export default async function roteiroContratacaoTrabalhador({ nav, base, ok, foto, larguras }) {
  /** Abre a página com a API simulada; `S` guarda o que a página pediu e decide o que cada rota devolve agora. */
  async function abrir(w, { situacao = 'esperando', vencido = false, leituraFalha = false, ofertas = [OFERTA], ofertaEncerrada = false, vazia = false, contaFalha = false } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900, acceptDownloads: true });
    const page = await ctx.newPage();
    const erros = [];
    const S = { situacao, vencido, leituraFalha, ofertas, ofertaEncerrada, vazia, contaFalha, contaVenceu: false, duvidaRecusa: false, semContas: false, confirmada: false, duvidas: [], corposConfirmar: [], corposDuvida: [], corposConvocacao: [], corposOferta: [], comAutorizacao: [], comReferer: [], recusas: 0 };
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
        if (S.vazia) return json({ loja: 'Burger da Praça · Centro', primeiroNome: 'Ana', convocacoes: [], ofertas: [], contas: [] });
        return json({ loja: 'Burger da Praça · Centro', primeiroNome: 'Ana', convocacoes: [convocacao(S.situacao)], ofertas: S.ofertas, ...(S.semContas ? {} : { contas: contas(S) }) });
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
      const daConta = p.match(new RegExp(`^/publico/trabalhador/${CODIGO}/contas/(\\w+)(/\\w+)?$`));
      if (daConta) {
        const [, id, acao] = daConta;
        if (S.contaVenceu) return json({ message: 'Este link venceu.', vencido: true }, 404);
        if (!acao) return S.contaFalha ? json({ message: 'Falha de exemplo' }, 500) : json(contaAberta(id, S));
        if (acao === '/recibo') return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 recibo' });
        if (acao === '/confirmar') {
          S.corposConfirmar.push(req.postData() ?? '');
          S.confirmada = true;
          return json({ situacao: 'confirmada', confirmadaEm: '20/01, 10h52' });
        }
        S.corposDuvida.push(req.postData() ?? '');
        if (S.duvidaRecusa) return json({ message: 'Você já mandou 3 dúvidas sobre esta conta. A loja responde pelo WhatsApp.' }, 409);
        S.duvidas.push(JSON.parse(req.postData() ?? '{}').texto);
        return json({ ok: true });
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
      'Burger da Praça · Centro', 'Seus turnos e suas contas · link seguro', 'Olá, Ana', 'Seus turnos e suas contas nesta loja. Só você vê esta página.',
      'Convocação para responder', 'sáb., 23/01, 19h às 3h', 'atendente de salão', 'Intervalo das 21h às 22h · hora de R$ 50,00',
      'Responda até o fim de qui., 21/01. Sem resposta, vale como recusa.', 'Aceito', 'Não aceito',
      'Turnos oferecidos', 'sáb., 30/01, 19h às 3h', 'Isso ainda não é a convocação.', 'Posso', 'Não posso',
      'Suas contas', 'qua., 20/01 · a loja está conferindo', 'ter., 19/01 · R$ 515,60 · pago em 20/01', 'sáb., 16/01 · R$ 570,85 · recibo confirmado', 'Ver a conta do dia',
      'Não repasse este link: ele abre só os seus turnos e as suas contas.',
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

    // "Suas contas" (fase 8): a que a loja confere, a paga (as parcelas, o PDF, a confirmação e a dúvida) e a confirmada
    const item = (texto) => page.getByRole('listitem').filter({ hasText: texto });
    const abrirConta = (texto) => page.getByRole('button', { name: `Ver a conta do dia: ${texto}`, exact: true }).click();
    const doDia20 = 'qua., 20/01 · a loja está conferindo';
    await abrirConta(doDia20);
    r = await chega(item(doDia20), ['Conta de qua., 20/01', 'A loja está conferindo', 'O recibo aparece aqui quando a loja pagar.', 'Fechar a conta'], 6000);
    ok(r.ok && !/R\$/.test(r.t), `${w}: enquanto a loja confere, a conta não mostra valor (${umaLinha(r.t)})`);
    ok((await page.getByRole('button', { name: `Fechar a conta do dia: ${doDia20}`, exact: true }).getAttribute('aria-expanded')) === 'true', `${w}: a conta aberta diz aria-expanded`);
    await abrirConta('ter., 19/01 · R$ 515,60 · pago em 20/01');
    const paga = page.locator('main li').filter({ hasText: 'ter., 19/01 · R$ 515,60' });
    r = await chega(paga, ['Recibo de ter., 19/01', 'Bruto', 'R$ 557,41', '−R$ 41,81', 'Líquido, pago no Pix às 10h30', 'R$ 515,60', 'Ver as parcelas e o PDF', 'Você recebeu os R$ 515,60?', 'Confirmo que recebi', 'Tenho uma dúvida', 'Só você vê esta página. O "Confirmo que recebi" fica gravado com a hora.'], 6000);
    ok(r.ok, `${w}: o recibo com o bruto, o INSS, o líquido e a pergunta (falta: ${r.faltam.join(' | ')})`);
    await medirTudo(page, w, 'as contas abertas', 'contas');
    const parcelas = paga.getByRole('button', { name: 'Ver as parcelas e o PDF', exact: true });
    ok((await parcelas.getAttribute('aria-expanded')) === 'false', `${w}: as parcelas nascem fechadas (aria-expanded)`);
    await parcelas.click();
    r = await chega(paga, ['Horas (8 h × R$ 50,00)', 'Ana Lima · CPF ***.527.093-**', 'Vale-transporte (até 6%)', 'a confirmar', 'Pago por Pix em qua., 20/01/2027', 'Baixar o recibo (PDF)'], 4000);
    ok(r.ok, `${w}: as parcelas são as linhas do recibo (falta: ${r.faltam.join(' | ')})`);
    await medirTudo(page, w, 'as parcelas do recibo', 'parcelas');
    const desce = page.waitForEvent('download', { timeout: 6000 });
    await paga.getByRole('button', { name: 'Baixar o recibo (PDF)', exact: true }).click();
    const nome = (await desce.catch(() => null))?.suggestedFilename();
    ok(nome === 'recibo-19-01-2027.pdf', `${w}: o PDF desce com o nome do dia do turno (${nome})`);

    await paga.getByRole('button', { name: 'Tenho uma dúvida', exact: true }).click();
    await page.getByLabel('Sua dúvida').fill('oi');
    ok(await page.getByRole('button', { name: 'Mandar à loja', exact: true }).isDisabled(), `${w}: com menos de 3 letras, "Mandar à loja" fica desligado`);
    await page.getByLabel('Sua dúvida').fill(DUVIDA);
    await medirTudo(page, w, 'o campo da dúvida', 'duvida');
    await page.getByRole('button', { name: 'Mandar à loja', exact: true }).click();
    r = await chega(paga, ['Sua dúvida', DUVIDA, 'Mandada à loja em 20/01, 10h55'], 6000);
    ok(r.ok && S.corposDuvida.length === 1 && S.corposDuvida[0] === JSON.stringify({ texto: DUVIDA }), `${w}: a dúvida vai com {"texto"} e fica na página (${S.corposDuvida.join(' | ')})`);
    await paga.getByRole('button', { name: 'Confirmo que recebi', exact: true }).click();
    r = await chega(paga, ['Você confirmou em 20/01, 10h52', 'ter., 19/01 · R$ 515,60 · recibo confirmado'], 6000);
    ok(r.ok && S.corposConfirmar.length === 1 && S.corposConfirmar[0] === '{}', `${w}: "Confirmo que recebi" manda {} e a página relida diz a hora (${S.corposConfirmar.join(' | ')})`);
    ok((await paga.getByRole('button', { name: 'Confirmo que recebi', exact: true }).count()) === 0, `${w}: confirmado, o botão sai`);
    await abrirConta('sáb., 16/01 · R$ 570,85 · recibo confirmado');
    r = await chega(item('sáb., 16/01'), ['Você confirmou em 17/01, 11h20', 'A loja respondeu: Não: ele cai no cartão de transporte.'], 6000);
    ok(r.ok, `${w}: a conta confirmada com a resposta da loja (falta: ${r.faltam.join(' | ')})`);
    await medirTudo(page, w, 'as contas respondidas', 'contas-respondidas');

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
    r = await chega(main(page), ['Este link venceu', 'Peça um novo à loja pelo WhatsApp.', 'Nenhum turno nem conta aparece sem o link certo.'], 8000);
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

  // ══ 4. A conta que não se lê, o teto de dúvidas, o link que vence com a conta aberta e a API de antes da fase 8 ═══════
  {
    const w = 375;
    const { ctx, page, erros, S } = await abrir(w, { contaFalha: true });
    await chega(main(page), ['Suas contas']);
    await page.getByRole('button', { name: /^Ver a conta do dia: ter., 19\/01/ }).click();
    let r = await chega(main(page), ['Falha de exemplo', 'Tentar de novo'], 6000);
    ok(r.ok && !r.t.includes('A loja está conferindo'), `conta falha: a página diz que não abriu, nunca "conferindo" (${umaLinha(r.t)})`);
    S.contaFalha = false;
    await page.getByRole('button', { name: 'Tentar de novo', exact: true }).click();
    ok((await chega(main(page), ['Recibo de ter., 19/01'], 6000)).ok, 'conta falha: "Tentar de novo" abre a conta');
    S.duvidaRecusa = true;
    await page.getByRole('button', { name: 'Tenho uma dúvida', exact: true }).click();
    await page.getByLabel('Sua dúvida').fill(DUVIDA);
    await page.getByRole('button', { name: 'Mandar à loja', exact: true }).click();
    r = await chega(main(page), ['Você já mandou 3 dúvidas sobre esta conta. A loja responde pelo WhatsApp.'], 6000);
    ok(r.ok && (await page.getByLabel('Sua dúvida').inputValue()) === DUVIDA, 'dúvida recusada: a frase do servidor, e o texto escrito continua no campo');
    await medirTudo(page, w, 'a dúvida recusada', 'duvida-recusada');
    S.contaVenceu = true;
    await page.getByRole('button', { name: 'Mandar à loja', exact: true }).click();
    ok((await chega(main(page), ['Este link venceu. Peça um novo à loja pelo WhatsApp.'], 6000)).ok, 'link vencido com a conta aberta: a página pede um link novo');
    S.semContas = true;
    await page.reload();
    r = await chega(main(page), ['Convocação para responder'], 8000);
    ok(r.ok && !r.t.includes('Suas contas') && erros.length === 0, `API de antes da fase 8 (sem "contas"): a página abre sem a parte, e sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ══ 5. Autoteste: as medidas pegam o defeito que procuram (README, "Acrescentar um roteiro", passo 4) ═════════════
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
