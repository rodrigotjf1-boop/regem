// Roteiro de tela das MOVIMENTAÇÕES DO ESTOQUE (frente "Movimentações do estoque", M2 e M3; protótipo
// `mockups/regem-estoque-movimentacoes.html`). A API simulada.
// Em cada largura, com cada peça ABERTA (V45 — a gaveta e cada diálogo por cima dela): nenhuma barra de rolagem lateral e nada
// fora da janela.
//  1. Estoque › Produtos › "Movimentações": a gaveta do produto e o diálogo "Corrigir" com a prévia.
//  2. Estoque › Recebimento › "Corrigir" na nota conferida: a gaveta do documento, "Desfazer o recebimento inteiro" com a prévia
//     inteira ("ver todos") e o "Corrigir" de um item.
//  3. Estoque › Contagem › "Histórico" › "Abrir": a gaveta da contagem por cima do histórico e o lápis (corrigir o contado);
//     o Esc fecha só a peça de cima (ERR-275).
import { responder, tokenFalso } from './comum.mjs';

const TOKEN = tokenFalso({
  cat: 'presidente',
  perfil: 'presidente',
  perm: { estoque: { ver: true, criar: true, editar: true, excluir: true }, ver_financeiro: true },
});

const ITENS = [{ id: 'i1', nome: 'Farinha de trigo', unidade: 'kg', saldo: 12, estoqueMinimo: 5, categoria: 'Secos', ativo: true }];
const FORNECEDOR = 'Atacado Central de Alimentos e Bebidas do Sul de Minas Ltda';
const LIVRE = { corrigir: true, desfazer: true, soCusto: false };
const BLOQUEIO_LONGO =
  'Houve contagem deste produto depois deste lançamento (05/12/2026 18:40): a quantidade não se corrige mais, porque a contagem já acertou o saldo. O custo ainda pode ser corrigido.';

const MOVIMENTACOES = {
  item: { id: 'i1', nome: 'Farinha de trigo', unidade: 'kg' },
  loja: null,
  saldoAtual: 12,
  custoMedioAtual: 5.4,
  dias: 30,
  tipo: 'todas',
  contagens: { todas: 3, entradas: 1, saidas: 1, ajustes: 1, corrigidas: 1 },
  linhas: [
    {
      id: 'm3',
      tipo: 'ajuste',
      origem: 'contagem_item',
      data: '2026-12-05',
      criadoEm: '2026-12-05T21:40:00Z',
      quantidade: -10,
      contado: 12,
      documento: 'Contagem "Contagem semanal de insumos"',
      linhaViva: 'm3',
      saldoDepois: 12,
      custoMedioDepois: 5.4,
      correcao: null,
      acoes: LIVRE,
    },
    { id: 'v-2026-12-04', tipo: 'vendas', origem: 'venda', data: '2026-12-04', criadoEm: '2026-12-04T23:59:00Z', quantidade: 8, saldoDepois: 22, custoMedioDepois: 5.3, vendas: 31, estornos: 1, acoes: { corrigir: false, desfazer: false, soCusto: false } },
    {
      id: 'm1',
      tipo: 'entrada',
      origem: 'recebimento_item',
      data: '2026-12-03',
      criadoEm: '2026-12-03T21:05:00Z',
      quantidade: 24,
      documento: `Nota NF 001.234 · ${FORNECEDOR}`,
      motivo: 'recebimento',
      linhaViva: 'm1n',
      saldoDepois: 30,
      custoUnitario: 5.2,
      custoMedioDepois: 5.3,
      custoForaDaFaixa: true,
      correcao: { estado: 'corrigida', vezes: 1, antes: { quantidade: 4, custoUnitario: 31.2 }, motivo: 'A nota veio em outra embalagem', liberadoPor: 'Carla Souza (gerente)', em: '2026-12-04T10:00:00Z' },
      acoes: LIVRE,
    },
  ],
  proximo: null,
};

const PREVIA_CORRIGIR = {
  ok: true,
  previa: true,
  antes: { quantidade: 24, custoUnitario: 5.2, contado: 12 },
  agora: { quantidade: 4, custoUnitario: 31.2, contado: 15 },
  saldo: { antes: 12, depois: -8 },
  custoMedio: { antes: 5.3, depois: 6.1 },
  lote: { id: 'l1', validade: '2026-12-20', diferenca: -20 },
  avisos: [
    'A conta a pagar desta nota não muda. Se o total do item mudou, confira em Financeiro › Contas a pagar.',
    'O saldo de "Farinha de trigo" fica negativo (−8): a mercadoria já saiu nas vendas. A próxima contagem acerta o saldo.',
  ],
};

const produto = (id, nome, unidade = 'unidade') => ({ id, nome, unidade, conversoes: [{ unidadeDe: 'caixa', unidadePara: unidade, fator: 6 }] });
const linhaDaNota = (id, extra = {}) => ({
  id,
  tipo: 'entrada',
  origem: 'recebimento_item',
  data: '2026-12-03',
  criadoEm: '2026-12-03T21:05:00Z',
  quantidade: 24,
  documento: `Nota NF 001.234 · ${FORNECEDOR}`,
  motivo: 'recebimento',
  linhaViva: id,
  correcao: null,
  acoes: LIVRE,
  custoUnitario: 5.2,
  custoForaDaFaixa: false,
  ...extra,
});
const documentoDaNota = (desfazerTudo) => ({
  documento: { tipo: 'nota', id: 'n1', nome: 'NF 001.234', texto: `Nota NF 001.234 · ${FORNECEDOR}`, situacao: 'recebido', data: '2026-12-03', fornecedor: FORNECEDOR },
  loja: null,
  itens: [
    {
      id: 'ri1',
      produto: produto('i1', 'Maionese tradicional balde 3 kg para lanchonete'),
      esperado: 24,
      recebido: 24,
      divergencia: 'ok',
      linha: linhaDaNota('mn1', {
        linhaViva: 'mn1c',
        custoForaDaFaixa: true,
        correcao: { estado: 'corrigida', vezes: 1, antes: { quantidade: 4, custoUnitario: 31.2 }, motivo: 'A nota veio em outra embalagem', liberadoPor: 'Carla Souza (gerente)', em: '2026-12-04T10:00:00Z' },
      }),
    },
    { id: 'ri2', produto: produto('i2', 'Fanta Uva lata 350 ml'), esperado: 12, recebido: 0, divergencia: 'nao_veio', linha: null },
    {
      id: 'ri3',
      produto: produto('i3', 'Bacon em cubos 1 kg'),
      esperado: 3,
      recebido: 3,
      divergencia: 'ok',
      linha: linhaDaNota('mn3', { quantidade: 3, custoUnitario: 42.9, acoes: { corrigir: true, desfazer: false, soCusto: true, bloqueio: BLOQUEIO_LONGO } }),
    },
  ],
  desfazerTudo,
});
const PREVIA_DESFAZER_TUDO = {
  ok: true,
  previa: true,
  documento: { tipo: 'nota', id: 'n1', nome: 'NF 001.234' },
  itens: [
    { id: 'i1', nome: 'Maionese tradicional balde 3 kg para lanchonete', unidade: 'unidade', quantidade: 24, saldo: { antes: 38.3, depois: 14.3 }, custoMedio: { antes: 5.3, depois: 5.1 } },
    { id: 'i3', nome: 'Bacon em cubos 1 kg', unidade: 'caixa', quantidade: 3, saldo: { antes: 2, depois: -1 }, custoMedio: { antes: 42.9, depois: null } },
    { id: 'i4', nome: 'Queijo muçarela fatiado 1 kg', unidade: 'kg', quantidade: 6, saldo: { antes: 9, depois: 3 }, custoMedio: { antes: 38.5, depois: 37.9 } },
    { id: 'i5', nome: 'Pão de hambúrguer brioche com gergelim pacote com 12', unidade: 'pacote', quantidade: 10, saldo: { antes: 14, depois: 4 }, custoMedio: { antes: 9.8, depois: 9.8 } },
    { id: 'i6', nome: 'Batata palito congelada 2,5 kg', unidade: 'pacote', quantidade: 8, saldo: { antes: 11, depois: 3 }, custoMedio: { antes: 21.4, depois: 21 } },
  ],
  avisos: [
    'A conta a pagar desta nota não muda. Se a nota não vale, cancele a conta em Financeiro › Contas a pagar; ao receber de novo, nenhuma conta nova é criada.',
    'O saldo de "Bacon em cubos 1 kg" fica negativo (−1): a mercadoria já saiu nas vendas. A próxima contagem acerta o saldo.',
  ],
};

const linhaDaContagem = (id, extra) => ({
  id,
  tipo: 'ajuste',
  origem: 'contagem_item',
  data: '2026-12-01',
  criadoEm: '2026-12-01T21:10:00Z',
  quantidade: 0,
  documento: 'Contagem "Contagem semanal de insumos"',
  motivo: null,
  linhaViva: id,
  correcao: null,
  acoes: LIVRE,
  ...extra,
});
const DOCUMENTO_DA_CONTAGEM = {
  documento: { tipo: 'contagem', id: 'ce1', nome: 'Contagem semanal de insumos', texto: 'Contagem "Contagem semanal de insumos"', situacao: 'concluida', data: '2026-12-01', fornecedor: null },
  loja: null,
  itens: [
    { id: 'ci1', produto: produto('i7', 'Cebola roxa', 'kg'), esperado: 5, contado: 5, linha: linhaDaContagem('ci1', { contado: 5, semLancamento: true }) },
    { id: 'ci2', produto: produto('i8', 'Tomate italiano', 'kg'), esperado: 8, contado: 7, linha: linhaDaContagem('mc2', { quantidade: -1, contado: 7 }) },
    { id: 'ci3', produto: produto('i9', 'Alface americana', 'unidade'), esperado: 10, contado: null, linha: null },
    {
      id: 'ci4',
      produto: produto('i10', 'Batata inglesa lavada saco de 25 kg para fritura', 'kg'),
      esperado: 20,
      contado: 18,
      linha: linhaDaContagem('ci4', { contado: 18, semLancamento: true, acoes: { corrigir: false, desfazer: false, soCusto: false, bloqueio: BLOQUEIO_LONGO } }),
    },
  ],
};
const PREVIA_CONTADO = {
  ok: true,
  previa: true,
  antes: { quantidade: -1, contado: 7 },
  agora: { quantidade: 2, contado: 10 },
  saldo: { antes: 7, depois: 10 },
  avisos: [],
};

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        // A faixa de abas do Estoque desliza sem barra à mostra abaixo de 640 px (como nos roteiros das listas e do importar).
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640 && el.offsetHeight === el.clientHeight + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    for (const el of document.querySelectorAll('[role="dialog"] button, [role="dialog"] input, [role="dialog"] select, [role="dialog"] h2, [role="dialog"] h3, [role="dialog"] li, [role="dialog"] p')) {
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && (r.right > window.innerWidth + 1 || r.left < -1))
        achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? el.getAttribute('aria-label') ?? '').trim().slice(0, 24)}" ${Math.round(r.left)}..${Math.round(r.right)} de ${window.innerWidth}`);
    }
    return achados;
  });

/** O título da peça de cima (o último diálogo aberto), visível — a peça está ABERTA de verdade (V45). */
const tituloDeCima = (page) =>
  page.evaluate(() => {
    const ds = [...document.querySelectorAll('[role="dialog"]')].filter((d) => d.getClientRects().length);
    const d = ds[ds.length - 1];
    const id = d?.getAttribute('aria-labelledby');
    return (id ? document.getElementById(id)?.textContent : d?.querySelector('h2,h3')?.textContent)?.trim() ?? '';
  });

export default async function roteiroMovimentacoes({ nav, base, ok, foto, larguras }) {
  async function abrir(w) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), TOKEN);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const u = new URL(route.request().url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const metodo = route.request().method();
      if (p === '/estoque/itens') return responder(route, ITENS);
      if (p === '/estoque/movimentacoes') return responder(route, MOVIMENTACOES);
      if (p === '/estoque/movimentacoes/documento') {
        const tipo = u.searchParams.get('tipo');
        if (tipo === 'contagem') return responder(route, DOCUMENTO_DA_CONTAGEM);
        return responder(route, documentoDaNota({ corrigir: false, desfazer: true, soCusto: false }));
      }
      if (metodo === 'POST' && /^\/estoque\/movimentos\/[^/]+\/corrigir$/.test(p)) return responder(route, PREVIA_CORRIGIR);
      if (metodo === 'POST' && /^\/estoque\/recebimento\/notas\/[^/]+\/desfazer$/.test(p)) return responder(route, PREVIA_DESFAZER_TUDO);
      if (metodo === 'POST' && /^\/estoque\/contagens\/itens\/[^/]+\/corrigir$/.test(p)) return responder(route, PREVIA_CONTADO);
      if (p === '/recebimentos') return responder(route, [{ id: 'n1', notaRef: '001.234', fornecedorNome: FORNECEDOR, data: '2026-12-03', itens: 3, divergencias: 1, status: 'conferido' }]);
      if (p === '/compras/listas') return responder(route, []);
      if (p === '/contagem/listas') return responder(route, [{ id: 'cl1', nome: 'Contagem semanal de insumos', itens: 24, delegadoNome: 'Carla Souza', recorrencia: 'semanal', diaSemana: 1, hora: '18:00', ultimaContagem: '2026-12-01' }]);
      if (p === '/contagem/listas/cl1/execucoes') return responder(route, [{ id: 'ce1', data: '2026-12-01', status: 'concluida', concluidaEm: '2026-12-01T21:40:00Z', quemNome: 'Carla Souza', itens: 24, contados: 22, comDiferenca: 3, porMarca: [] }]);
      if (p === '/estoque/unidades-medida') return responder(route, { unidades: ['unidade', 'kg', 'g', 'litro', 'caixa', 'pacote'] });
      if (p === '/estoque/categorias-item' || p === '/fornecedores' || p === '/setores' || p === '/colaboradores') return responder(route, []);
      return responder(route, {});
    });
    return { ctx, page, erros };
  }

  const visivel = (page, sel) => page.locator(`${sel} >> visible=true`).first();

  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w);
    const fotografar = [375, 1280].includes(w);

    // ── 1. Produtos › Movimentações ──
    await page.goto(base + '/operacao?aba=produtos');
    await page.waitForSelector('text=Farinha de trigo', { timeout: 20000 });
    await visivel(page, 'button[aria-label="Movimentações de Farinha de trigo"]').click();
    await page.waitForSelector('[role="dialog"] >> text=Nota NF 001.234', { timeout: 10000 });
    await page.waitForTimeout(150);
    let m = await medir(page);
    ok(m.length === 0 && (await tituloDeCima(page)).startsWith('Movimentações'), `${w}: gaveta Movimentações aberta, sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    if (fotografar) await page.screenshot({ path: foto(`movimentacoes-gaveta-${w}.png`) });

    await page.locator('[role="dialog"] button:has-text("Corrigir de novo") >> visible=true').first().click();
    await page.waitForSelector('#corrigir-m1-q', { timeout: 10000 });
    await page.fill('#corrigir-m1-q', '4');
    await page.waitForSelector('[role="dialog"] section[aria-label="O que muda"] >> text=fica negativo', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(150);
    m = await medir(page);
    ok(m.length === 0 && (await tituloDeCima(page)).startsWith('Corrigir a entrada'), `${w}: "Corrigir a entrada" com a prévia, sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    if (fotografar) await page.screenshot({ path: foto(`movimentacoes-corrigir-${w}.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    ok((await tituloDeCima(page)).startsWith('Movimentações'), `${w}: o Esc fecha só o diálogo; a gaveta continua`);

    // ── 2. Recebimento › Corrigir (a nota conferida) ──
    await page.goto(base + '/operacao?aba=recebimento');
    await page.waitForSelector('text=Nota 001.234', { timeout: 20000 });
    await visivel(page, 'button[aria-label^="Corrigir: Nota 001.234"]').click();
    await page.waitForSelector('[role="dialog"] >> text=Maionese tradicional balde', { timeout: 10000 });
    await page.waitForTimeout(150);
    m = await medir(page);
    ok(m.length === 0 && (await tituloDeCima(page)) === 'Recebimento · NF 001.234', `${w}: gaveta do documento (nota) aberta, sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    ok(await page.locator('[role="dialog"] >> text=Não entrou no estoque (não veio)').first().isVisible(), `${w}: o item que não veio aparece sem lançamento`);
    ok(await page.locator('[role="dialog"] button:has-text("Corrigir o custo") >> visible=true').count() === 1, `${w}: o item com contagem depois só corrige o custo`);
    if (fotografar) await page.screenshot({ path: foto(`movimentacoes-nota-${w}.png`) });

    await page.locator('[role="dialog"] button:has-text("Desfazer o recebimento inteiro") >> visible=true').first().click();
    await page.waitForSelector('[role="dialog"] >> text=O que muda no saldo', { timeout: 10000 });
    await page.waitForSelector('[role="dialog"] >> text=Bacon em cubos 1 kg', { timeout: 10000 });
    await page.locator('[role="dialog"] button:has-text("ver todos") >> visible=true').first().click();
    await page.waitForSelector('[role="dialog"] >> text=Batata palito congelada', { timeout: 10000 });
    await page.waitForTimeout(150);
    m = await medir(page);
    ok(m.length === 0 && (await tituloDeCima(page)) === 'Desfazer o recebimento · NF 001.234', `${w}: "Desfazer o recebimento" com a prévia inteira, sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    if (fotografar) await page.screenshot({ path: foto(`movimentacoes-desfazer-nota-${w}.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    ok((await tituloDeCima(page)) === 'Recebimento · NF 001.234', `${w}: o Esc fecha o "Desfazer"; a gaveta da nota continua`);

    await page.locator('[role="dialog"] li button:text-is("Corrigir de novo") >> visible=true').first().click();
    await page.waitForSelector('#corrigir-mn1-q', { timeout: 10000 });
    await page.waitForTimeout(150);
    m = await medir(page);
    ok(m.length === 0 && (await tituloDeCima(page)).startsWith('Corrigir a entrada · Maionese'), `${w}: "Corrigir" de um item da nota, sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);

    // ── 3. Contagem › Histórico › Abrir ──
    await page.goto(base + '/operacao?aba=contagem');
    await page.waitForSelector('text=Contagem semanal de insumos', { timeout: 20000 });
    await visivel(page, 'button[aria-label="Histórico: Contagem semanal de insumos"]').click();
    // O rótulo leva a data como a coluna mostra (`dataBr`: dia/mês; o ano só quando não é o de agora — ERR-2070).
    await visivel(page, 'button[aria-label^="Abrir a contagem de 01/12"]').waitFor({ timeout: 10000 });
    m = await medir(page);
    ok(m.length === 0, `${w}: histórico da contagem com "Abrir", sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    await visivel(page, 'button[aria-label^="Abrir a contagem de 01/12"]').click();
    await page.waitForSelector('[role="dialog"] >> text=Saldo da contagem', { timeout: 10000 });
    await page.waitForTimeout(150);
    m = await medir(page);
    ok(m.length === 0 && (await tituloDeCima(page)) === 'Contagem semanal de insumos', `${w}: gaveta da contagem por cima do histórico, sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    ok(await page.locator('[role="dialog"] button[aria-label="Corrigir o contado de Batata inglesa lavada saco de 25 kg para fritura"]').first().isDisabled(), `${w}: o item travado tem o lápis desabilitado`);
    if (fotografar) await page.screenshot({ path: foto(`movimentacoes-contagem-${w}.png`) });

    await visivel(page, 'button[aria-label="Corrigir o contado de Tomate italiano"]').click();
    await page.waitForSelector('#contado-mc2-k', { timeout: 10000 });
    await page.fill('#contado-mc2-k', '10');
    await page.waitForSelector('[role="dialog"] section[aria-label="O que muda"]', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(150);
    m = await medir(page);
    ok(m.length === 0 && (await tituloDeCima(page)) === 'Corrigir o contado · Tomate italiano', `${w}: "Corrigir o contado" por cima da gaveta, sem barra lateral ${m.slice(0, 3).join(' | ')}`);
    if (fotografar) await page.screenshot({ path: foto(`movimentacoes-contado-${w}.png`) });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    ok((await tituloDeCima(page)) === 'Contagem semanal de insumos', `${w}: o Esc fecha o lápis; a gaveta continua`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    ok((await tituloDeCima(page)).startsWith('Histórico'), `${w}: o Esc seguinte fecha a gaveta; o histórico continua`);

    ok(erros.length === 0, `${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }
}
