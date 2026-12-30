// Roteiro de tela — Financeiro › Notas fiscais: a CONFERÊNCIA dos códigos fiscais, a nota de teste, a conta "por dentro × por fora" e os
// ajustes (fases FR2 e FR3 do fiscal do restaurante, mig 614 — `mockups/regem-fiscal-do-restaurante.html`, FR-1 a FR-14), com o "Pedir ao
// presidente" do gerente (FR-12) e a frase no cadastro do produto.
//
// AS RESPOSTAS SÃO AS DO SERVIDOR: `conferencia-fiscal-respostas.json` guarda o que os serviços devolveram num banco de teste, gravado pela
// `fiscal-conferencia-pg.spec.ts` (GRAVAR_RESPOSTAS=1), que também reprova se um campo mudar (V47, ERR-1919). Nomes e números são inventados.
// Só o filtro da lista é refeito aqui, com a conta do `filtrarLista` do servidor, e a primeira parte prova que ele bate com o gravado.
//
//  • Em cada largura, com CADA painel ABERTO: a lista (tabela no largo, cartões no estreito), a gaveta do produto, corrigir com o PIN (um,
//    com a escolha do NCM, e vários), criar o PIN, mandar ao contador, a resposta dele, deixar como está, voltar, a bebida, a nota de
//    teste, a conta, os ajustes com a barra e o "Sair sem salvar?", a tela do gerente e a frase no cadastro — sem barra para o lado, nada
//    fora da janela, nenhum texto vazando nem esmagado; o Esc fecha só o painel de cima.
//  • Os filtros e a busca indo ao servidor; o corpo de cada envio, campo a campo (V100, V158); a mesma chave na repetição (V149); o que
//    mudou por baixo (V141); a falha que não vira "vazio" (V37); a conferência desligada, no servidor da loja e para os outros perfis.
import { readFileSync } from 'node:fs';
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const R = JSON.parse(readFileSync(new URL('./conferencia-fiscal-respostas.json', import.meta.url), 'utf8'));
const BASE = '/fiscal/conferencia';
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', nome: 'Marcos Exemplo' });
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Elaine Exemplo', perm: { fiscal: true } });
/** O gerente sem a permissão Fiscal: a tela de Notas é a de sempre, e o cadastro não fala da conferência. */
const GERENTE_SEM_FISCAL = tokenFalso({ cat: 'gerente', perfil: 'gerente', nome: 'Paula Exemplo', perm: {} });
const SUPERVISAO = tokenFalso({ cat: 'supervisao', perfil: 'supervisao', nome: 'Rui Exemplo', perm: { fiscal: true } });
/** O relógio do navegador fica no dia das respostas: o "hoje" da tela sai dele. */
const AGORA = Date.parse(`${R.hoje}T14:30:00-03:00`);
const LARGURAS_DA_FOTO = [320, 375, 1440];
const PAINEIS = '[role="dialog"], [role="alertdialog"]';

const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const semAcento = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const espacos = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const brl = (centavos) => espacos((centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const br = (iso) => iso.split('-').reverse().join('/');
/** O mesmo conteúdo, seja qual for a ordem dos campos. */
const emOrdem = (v) => (Array.isArray(v) ? v.map(emOrdem) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, emOrdem(v[k])])) : v);
const igual = (a, b) => JSON.stringify(emOrdem(a)) === JSON.stringify(emOrdem(b));
const chaves = (o) => Object.keys(o ?? {}).sort().join(',');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// ── as respostas gravadas ────────────────────────────────────────────────────────────────────────────────────────────
const PRODUTOS = new Map(['puro', 'smash', 'caipi', 'long', 'xburger', 'combo', 'chope'].map((x) => [R[`produto · ${x}`].id, R[`produto · ${x}`]]));
const P = (x) => R[`produto · ${x}`];
const vistos = (itens) => itens.map((i) => ({ id: i.id, versao: i.versao }));
const COM_O_CONTADOR = R.lista.itens.filter((i) => i.situacao === 'contador');
/** O gerente recebe os mesmos produtos sem a venda; a resposta dele foi gravada com a busca "cerveja". */
const LISTA_DO_GERENTE = { ...R['lista · gerente'], itens: R.lista.itens.map(({ vendeuNoMes, ...i }) => i) };
const PIN = { tipo: 'aprovacao', frase: 'pamonha azul com coco' };
const SEM_PIN = { tipo: 'criar', frase: null };
const PIN_BLOQUEADO = { status: 409, message: 'O PIN foi errado 5 vezes aqui. Tente de novo amanhã.', code: 'PIN_BLOQUEADO' };

/** A conta do `filtrarLista` do servidor: a busca vale para tudo; a contagem de um filtro ignora só o próprio. */
function filtrar(lista, q, porPagina = lista.porPagina) {
  const situacao = q.get('situacao') ?? 'todos';
  const campo = q.get('campo') ?? '';
  const busca = semAcento(q.get('busca'));
  const naBusca = lista.itens.filter((i) => !busca || semAcento(`${i.nome} ${i.codigo ?? ''}`).includes(busca));
  const doCampo = (i, c) => !c || i.mudancas.some((m) => m.campo === c);
  const daSituacao = (i, s) => s === 'todos' || i.situacao === s;
  const itens = naBusca.filter((i) => daSituacao(i, situacao) && doCampo(i, campo));
  const paginas = Math.max(1, Math.ceil(itens.length / porPagina));
  const pagina = Math.min(Number(q.get('pagina') ?? 1), paginas);
  return {
    ...lista,
    situacoes: lista.situacoes.map((s) => ({ ...s, total: naBusca.filter((i) => daSituacao(i, s.chave) && doCampo(i, campo)).length })),
    campos: lista.campos.map((c) => ({ ...c, total: naBusca.filter((i) => daSituacao(i, situacao) && doCampo(i, c.chave)).length })),
    total: itens.length,
    pagina,
    porPagina,
    paginas,
    itens: itens.slice((pagina - 1) * porPagina, pagina * porPagina),
  };
}

// ── o servidor simulado ──────────────────────────────────────────────────────────────────────────────────────────────
const servidor = (mudou = {}) => {
  const gerente = mudou.nivel === 'gerente';
  return {
    nivel: 'presidente',
    /** Cada chamada: "GET /fiscal/conferencia?situacao=trava". */
    pedidos: [],
    /** Cada envio: o caminho dentro da conferência e o corpo. */
    envios: [],
    /** O que a tela pediu e este servidor não conhece: nunca pode ter nada. */
    desconhecidos: [],
    disponivel: true,
    /** O servidor da loja: a rota nem existe. */
    semRota: false,
    lista: gerente ? LISTA_DO_GERENTE : R.lista,
    porPagina: R.lista.porPagina,
    lojas: gerente ? R['lojas · gerente'] : R.lojas,
    bebidas: R.bebidas,
    pin: PIN,
    ajustes: structuredClone(R.ajustes),
    teste: R['teste · nunca'],
    testeDepois: R['teste · passou'],
    conta: R.conta,
    pedir: { ok: true, avisado: true, mensagem: 'Pedido feito.' },
    /** "GET /bebidas" → quantas vezes responde 500. */
    falhas: {},
    /** "GET /lojas" → a recusa 403 com o código. */
    proibidos: {},
    /** "GET " → quantos milissegundos a resposta demora. */
    demora: {},
    /** As recusas gravadas que os próximos envios devolvem, em ordem. */
    recusas: [],
    /** Quantos envios ficam sem resposta. */
    quedas: 0,
    ...mudou,
  };
};

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const planilha = (route, arquivo) =>
  route.fulfill({ status: 200, contentType: XLSX, headers: { 'Content-Disposition': `attachment; filename="${arquivo}"` }, body: Buffer.from('PK planilha de exemplo') });

async function atender(route, S) {
  const req = route.request();
  const u = new URL(req.url());
  const p = u.pathname.replace(/^.*\/api\/v1/, '');
  const metodo = req.method();
  S.pedidos.push(`${metodo} ${p}${u.search}`);
  if (!p.startsWith(BASE)) return foraDaConferencia(route, S, metodo, p);

  const c = p.slice(BASE.length);
  const nome = `${metodo} ${c}`;
  const nada = () => {
    S.desconhecidos.push(nome);
    return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}` }, 404);
  };
  if (S.semRota) return responder(route, { statusCode: 404, message: `Cannot ${metodo} /api/v1${p}`, error: 'Not Found' }, 404);
  if (S.demora[nome]) await dormir(S.demora[nome]);
  if (S.falhas[nome] > 0) {
    S.falhas[nome]--;
    return responder(route, { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Ocorreu um erro interno.' }, 500);
  }
  if (S.proibidos[nome]) return responder(route, { statusCode: 403, ...S.proibidos[nome] }, 403);

  if (metodo === 'GET') {
    if (c === '') return responder(route, filtrar(S.lista, u.searchParams, S.porPagina));
    if (c === '/disponivel') return responder(route, { disponivel: S.disponivel });
    if (c === '/lojas') return responder(route, S.lojas);
    if (c === '/bebidas') return responder(route, S.bebidas);
    if (c === '/regras') return responder(route, R.regras);
    if (c === '/pin') return responder(route, S.pin);
    if (c === '/ajustes') return responder(route, S.ajustes);
    if (c === '/dentro-ou-fora') return responder(route, S.conta);
    if (c === '/ncm') {
      const busca = u.searchParams.get('busca') ?? '';
      return responder(route, !busca ? R.ncm : semAcento(busca) === 'zenite' ? R['ncm · busca'] : { ...R['ncm · busca'], itens: [] });
    }
    if (/^\/lojas\/[^/]+\/nota-de-teste$/.test(c)) return responder(route, S.teste);
    if (c === '/bebidas/planilha') return planilha(route, `bebidas-${R.hoje}.xlsx`);
    if (c === '/dentro-ou-fora/planilha') return planilha(route, `por-dentro-ou-por-fora-${R.hoje}.xlsx`);
    if (/^\/contador\/listas\/[^/]+\/planilha$/.test(c)) return planilha(route, `conferencia-fiscal-${R.hoje}.xlsx`);
    const id = /^\/produtos\/([^/]+)$/.exec(c)?.[1];
    if (id && S.nivel === 'gerente' && id === R['produto · gerente'].id) return responder(route, R['produto · gerente']);
    if (id && PRODUTOS.has(id)) return responder(route, PRODUTOS.get(id));
    return nada();
  }

  if (metodo !== 'POST') return nada();
  const corpo = JSON.parse(req.postData() || '{}');
  S.envios.push({ c, corpo });
  if (c === '/contador/planilha') return planilha(route, `conferencia-fiscal-${R.hoje}.xlsx`);
  if (S.quedas > 0) {
    S.quedas--;
    return route.abort();
  }
  const recusa = S.recusas.shift();
  if (recusa) {
    const { status, ...resto } = recusa;
    return responder(route, { statusCode: status, ...resto }, status);
  }
  if (c === '/contador/mandar') return responder(route, R['mandar ao contador']);
  if (c === '/contador/resposta') return responder(route, R['a resposta do contador']);
  if (c === '/corrigir-varios') return responder(route, R['corrigir vários']);
  if (c === '/ajustes') {
    S.ajustes = { ...S.ajustes, valores: { ...S.ajustes.valores, ...corpo } };
    return responder(route, S.ajustes);
  }
  if (/^\/lojas\/[^/]+\/nota-de-teste$/.test(c)) {
    S.teste = S.testeDepois;
    return responder(route, S.teste);
  }
  const acao = /^\/produtos\/[^/]+\/([a-z-]+)$/.exec(c)?.[1];
  if (acao === 'corrigir') return responder(route, R.corrigir);
  if (acao === 'nao-se-aplica') return responder(route, R['não se aplica']);
  if (acao === 'voltar') return responder(route, R['voltar a conferir']);
  if (acao === 'pedir') return responder(route, S.pedir);
  return nada();
}

/** O produto como o cadastro o lê: o bastante para abrir o editar. */
const noCadastro = (p) => ({
  id: p.id, nome: p.nome, codigo: p.codigo, categoriaId: 'c1', tipo: 'simples', precoVenda: '14.00', ativo: true,
  disponivelBalcao: true, disponivelCardapio: true, controlaEstoque: false, ncm: p.codigos[0].antes, cfop: p.codigos[1].antes, csosn: p.codigos[2].antes,
});

function foraDaConferencia(route, S, metodo, p) {
  if (p === '/mister/pin-de-aprovacao' && metodo === 'PATCH') {
    S.pinCriado = JSON.parse(route.request().postData() || '{}');
    S.pin = PIN;
    return responder(route, { disponivel: true, criadoEm: new Date(AGORA).toISOString(), trocadoEm: null });
  }
  if (p === '/modulos/meus') return responder(route, {});
  if (p === '/produtos') return responder(route, [...PRODUTOS.values()].map(noCadastro));
  if (p === '/produtos/categorias') return responder(route, [{ id: 'c1', nome: 'Bebidas', ordem: 0 }]);
  if (p === '/produtos/ifood-pelo-orzuni' || p === '/produtos/precos-na-99') return responder(route, { ligado: false });
  const id = /^\/produtos\/([0-9a-f-]{36})$/.exec(p)?.[1];
  if (id && PRODUTOS.has(id)) return responder(route, noCadastro(PRODUTOS.get(id)));
  return responder(route, metodo === 'GET' ? [] : {});
}

/** As consultas que a lista fez, em ordem: "" (sem filtro), "?situacao=trava"… */
const consultas = (S) => S.pedidos.filter((x) => x === `GET ${BASE}` || x.startsWith(`GET ${BASE}?`)).map((x) => x.slice(`GET ${BASE}`.length));
const leituras = (S, caminho) => S.pedidos.filter((x) => x === `GET ${BASE}${caminho}`).length;
const envios = (S, caminho) => S.envios.filter((e) => e.c === caminho).map((e) => e.corpo);

// ── as medidas (V45) — as mesmas do `vencimentos.mjs` ────────────────────────────────────────────────────────────────
/**
 * Nenhuma barra lateral, nada fora da janela, nenhum texto vazando da própria caixa (ERR-1748), na `main` e nos painéis. A caixa é a do
 * parágrafo: o valor na fonte de código, dentro dela, também conta.
 */
const medir = (page) =>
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
        /^(SPAN|P|B|STRONG|DD|DT|TD|TH|LABEL|H1|H2|H3|A|LI|LEGEND|BUTTON)$/.test(el.tagName) &&
        el.scrollWidth > el.clientWidth + 1 &&
        soTexto(el) &&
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
 * Texto esmagado (ERR-1822, LIC-958): (a) a palavra de letras partida em duas linhas (depois do hífen de "NF-e" a quebra é a comum);
 * (b) 3 linhas ou mais com até 2 palavras por linha. As linhas saem dos topos dos retângulos de um `Range` sobre o TEXTO, nunca da altura
 * da caixa, e do PARÁGRAFO inteiro: o código na fonte dele, o negrito e o link contam junto com o texto em volta.
 */
const esmagados = (page, sel) =>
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

/** ERR-227: a data e o número carregados cabem inteiros no campo, com o ícone do calendário ou as setas do número. */
const camposCortados = (page, sel) =>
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

// ── as esperas — nada de `waitForFunction`: ele usa `eval`, que a política de origens da tela recusa ──────────────────
async function ate(cond, prazo = 6000) {
  const fim = Date.now() + prazo;
  for (;;) {
    if (await cond()) return true;
    if (Date.now() > fim) return false;
    await dormir(80);
  }
}
/** O texto (uma linha) até ter todos os trechos, ou o prazo. */
async function chega(loc, trechos, prazo = 8000) {
  let t = '';
  let faltam = trechos;
  await ate(async () => {
    t = espacos(await loc.textContent({ timeout: 1000 }).catch(() => ''));
    faltam = trechos.filter((x) => !t.includes(espacos(x)));
    return !faltam.length;
  }, prazo);
  return { ok: !faltam.length, t, faltam };
}
const sumiu = (loc, prazo = 5000) => ate(async () => (await loc.count()) === 0, prazo);

const botao = (loc, nome) => loc.getByRole('button', { name: nome, exact: true });
const painel = (page, nome) => page.getByRole('dialog', { name: nome, exact: true });
const partes = (page) => page.getByRole('group', { name: 'Partes de Notas fiscais', exact: true });
const situacao = (page, rotulo) => page.getByRole('group', { name: 'Situação', exact: true }).getByRole('button', { name: rotulo });
const linhaDaLista = (page, nome) => page.getByRole('button', { name: `Abrir: ${nome}`, exact: true });
const itemDaLoja = (page, chave) => page.locator(`[data-item-da-loja="${chave}"]`);
const focoEm = (page, id) => ate(async () => (await page.evaluate(() => document.activeElement?.id ?? '')) === id, 3000);
/** O aviso no canto da tela, com o texto exato. */
const avisou = async (page, texto) => {
  const aviso = page.locator('[aria-live="polite"][aria-atomic="false"] [role="status"]').filter({ hasText: texto });
  return ate(async () => (await aviso.count()) > 0, 6000);
};
/** Fecha os avisos do canto: eles ficam por cima do rodapé dos painéis. */
async function semAvisos(page) {
  const fechar = page.getByRole('button', { name: 'Fechar aviso', exact: true });
  for (let i = 0; i < 6 && (await fechar.count()); i++) await fechar.first().click({ timeout: 1500 }).catch(() => {});
}
/** Abre um produto da lista e espera os códigos dele. */
async function abrirProduto(page, p) {
  await linhaDaLista(page, p.nome).click();
  const g = painel(page, p.nome);
  await g.locator('[data-codigos]').waitFor({ state: 'visible', timeout: 8000 });
  return g;
}
/** Clica em algo que baixa um arquivo e devolve o nome dele. */
async function baixado(page, clicar) {
  const desce = page.waitForEvent('download', { timeout: 8000 }).catch(() => null);
  await clicar();
  return (await desce)?.suggestedFilename() ?? null;
}

export default async function roteiroConferenciaFiscal({ nav, base, ok, foto, larguras }) {
  // ── o servidor simulado é fiel ao gravado ──
  {
    const contas = (l) => ({ situacoes: l.situacoes.map((s) => [s.chave, s.total]), campos: l.campos.map((c) => [c.chave, c.total]), total: l.total, pagina: l.pagina, paginas: l.paginas });
    ok(igual(contas(filtrar(R.lista, new URLSearchParams())), contas(R.lista)), 'a lista simulada, sem filtro, conta como a gravada');
    const cerveja = filtrar(LISTA_DO_GERENTE, new URLSearchParams('busca=cerveja'));
    ok(igual(contas(cerveja), contas(R['lista · gerente'])), 'a busca simulada conta como a gravada para o gerente');
    ok(igual(vistos(cerveja.itens).map((i) => i.id).sort(), R['lista · gerente'].itens.map((i) => i.id).sort()), 'a busca simulada acha os mesmos produtos');
  }

  async function abrir(w, { S = servidor(), token = S.nivel === 'gerente' ? GERENTE : PRESIDENTE, caminho = '/notas?aba=conferencia', espera = '#conferencia-titulo' } = {}) {
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript(
      ({ jwt, desvio }) => {
        localStorage.setItem('regen_token', jwt);
        const Relogio = window.Date;
        const agora = () => Relogio.now() + desvio;
        window.Date = new Proxy(Relogio, {
          construct: (alvo, args, novo) => Reflect.construct(alvo, args.length ? args : [agora()], novo),
          get: (alvo, nome) => (nome === 'now' ? agora : Reflect.get(alvo, nome)),
        });
      },
      { jwt: token, desvio: AGORA - Date.now() },
    );
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', (route) => atender(route, S).catch(() => {}));
    await page.goto(base + caminho);
    if (espera) await page.locator(espera).first().waitFor({ state: 'visible', timeout: 20000 });
    return { ctx, page, erros, S };
  }
  /** O fim de cada parte: nenhum erro na página e nada pedido fora do que o servidor tem. */
  async function fim({ ctx, page, erros, S }, onde) {
    ok(!erros.length, `${onde}: sem erro na página (${umaLinha(erros.join(' | '), 300)})`);
    ok(!S.desconhecidos.length, `${onde}: nada pedido fora das rotas da conferência (${S.desconhecidos.join(', ')})`);
    await page.close();
    await ctx.close();
  }
  /** A peça ABERTA na hora da medida, sem barra para o lado, sem vazar e sem esmagar. */
  async function conferir(page, rotulo, peca, sel = PAINEIS) {
    const aberta = await ate(() => peca.isVisible(), 3000);
    const achados = [...(await medir(page)), ...(await esmagados(page, sel)), ...(await camposCortados(page, sel))];
    ok(aberta && !achados.length, `${rotulo}: aberta e inteira (${aberta ? '' : 'NÃO está aberta; '}${umaLinha(achados.join('; '), 420)})`);
  }
  /** Esc fecha o painel de cima, e o de baixo continua. */
  async function esc(page, deCima, deBaixo, rotulo) {
    await page.keyboard.press('Escape');
    const fechou = await sumiu(deCima);
    ok(fechou && (!deBaixo || (await deBaixo.isVisible())), `${rotulo}: o Esc fecha só o de cima`);
  }

  // ── em cada largura, cada painel aberto ──
  for (const w of larguras) {
    const t = await abrir(w);
    const { page, S } = t;
    const main = page.locator('main');
    const tirar = async (nome, altura) => {
      if (!LARGURAS_DA_FOTO.includes(w)) return;
      if (altura) await page.setViewportSize({ width: w, height: altura });
      await page.screenshot({ path: foto(`${nome}-${w}.png`) });
      if (altura) await page.setViewportSize({ width: w, height: w < 700 ? 820 : 900 });
    };

    // a lista e os três blocos do alto
    let r = await chega(main, [
      `${R.lista.produtosAVenda} produtos à venda · regras lidas em ${br(R.lista.regrasLidasEm)}`, 'A nota de 01/03/2027', R.lojas.marco.texto,
      R.lista.resumo.titulo, ...R.lista.resumo.itens.map((i) => i.titulo), R.bebidas.titulo, brl(R.bebidas.perdem.vendaCentavos), brl(R.bebidas.perdem.impostoCentavos),
      'Produtos a conferir', `${R.lista.total} produtos`, '1 produto ativo não está à venda em canal nenhum e fica fora da lista. Se ele voltar, a nota com ele é recusada.',
    ]);
    ok(r.ok, `${w}: a conferência com os três blocos e a lista (falta: ${r.faltam.join(' | ')})`);
    ok(await linhaDaLista(page, P('puro').nome).isVisible(), `${w}: cada produto tem o "Abrir"`);
    let [cartoes, tabela] = [0, 0];
    const umaForma = await ate(async () => {
      cartoes = await page.locator('main ul[aria-label="Produtos a conferir"]').count();
      tabela = await page.locator('main table caption', { hasText: 'Produtos a conferir' }).count();
      return w < 1280 ? cartoes === 1 && !tabela : cartoes + tabela === 1;
    }, 3000);
    ok(umaForma, `${w}: a lista numa forma só, em ${tabela ? 'tabela' : 'cartões'} (${cartoes} e ${tabela})`);
    await conferir(page, `${w}: a conferência`, page.locator('#conferencia-titulo'), 'main');
    await tirar('conferencia', w < 700 ? 3400 : 2300);
    await situacao(page, /^Não combina/).click();
    ok(await ate(() => consultas(S).at(-1) === '?situacao=combina'), `${w}: a situação vai ao servidor`);
    r = await chega(main, ['4 de 20 produtos', P('caipi').nome]);
    ok(r.ok, `${w}: a lista da situação (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: a situação escolhida`, situacao(page, /^Não combina/), 'main');
    await situacao(page, /^Todos/).click();
    await linhaDaLista(page, P('puro').nome).waitFor({ state: 'visible' });
    for (const s of ['O que cada situação quer dizer', 'O que é cada código']) await page.locator('summary', { hasText: s }).click();
    await conferir(page, `${w}: as explicações abertas`, page.getByText(R.lista.situacoes[1].dica), 'main');

    // a gaveta do produto que trava, corrigir com o PIN e mandar só ele
    let g = await abrirProduto(page, P('puro'));
    r = await chega(g, ['código PURO', P('puro').venda.frase, P('puro').topo.titulo, 'Hoje e proposto', 'Por quê', P('puro').porque[0].titulo, P('puro').normasLidasTexto, 'O que muda', P('puro').valePara, 'O que aconteceu']);
    ok(r.ok, `${w}: a gaveta do produto (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: a gaveta do produto`, g);
    await tirar('produto');
    await botao(g, 'Corrigir com o PIN').click();
    let d = painel(page, `Corrigir ${P('puro').nome}?`);
    await d.locator('#corrigir-um-pin').waitFor({ state: 'visible' });
    r = await chega(d, ['CFOP', '5102', '5405', PIN.frase, 'Digite o seu PIN de aprovação', P('puro').valePara]);
    ok(r.ok, `${w}: corrigir um, com a frase secreta (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: corrigir um`, d);
    await tirar('corrigir-um');
    await esc(page, d, g, `${w}: corrigir um`);
    await botao(g, 'Mandar ao contador').click();
    d = painel(page, 'Mandar 1 produto ao contador?');
    await d.waitFor({ state: 'visible' });
    await conferir(page, `${w}: mandar um`, d);
    await esc(page, d, g, `${w}: mandar um`);
    await esc(page, g, null, `${w}: a gaveta do produto`);

    // o NCM a escolher
    g = await abrirProduto(page, P('smash'));
    await botao(g, 'Corrigir com o PIN').click();
    d = painel(page, `Corrigir ${P('smash').nome}?`);
    r = await chega(d, ['Qual é o NCM?', 'Os que a casa já usa:', 'Já usado em', 'Tabela oficial']);
    ok(r.ok, `${w}: os códigos que a casa já usa (falta: ${r.faltam.join(' | ')})`);
    await d.locator('#corrigir-um-busca').fill('zenite');
    r = await chega(d, ['Achados com "zenite":', R['ncm · busca'].itens[0].escrito, R['ncm · busca'].itens[1].descricao]);
    ok(r.ok, `${w}: a busca do NCM (falta: ${r.faltam.join(' | ')})`);
    await d.getByRole('radio').first().check();
    await conferir(page, `${w}: a escolha do NCM`, d.locator('[data-escolher-ncm]'));
    await tirar('escolher-ncm');
    await esc(page, d, g, `${w}: a escolha do NCM`);
    await esc(page, g, null, `${w}: a gaveta do NCM`);

    // deixar como está, voltar a conferir, a resposta do contador e o produto corrigido
    g = await abrirProduto(page, P('caipi'));
    await botao(g, 'Não se aplica').click();
    d = painel(page, 'Deixar como está?');
    await d.locator('#deixar-motivo').waitFor({ state: 'visible' });
    await conferir(page, `${w}: deixar como está`, d);
    await esc(page, d, g, `${w}: deixar como está`);
    await esc(page, g, null, `${w}: a gaveta do que não combina`);
    g = await abrirProduto(page, P('combo'));
    await botao(g, 'Voltar a conferir').click();
    d = painel(page, `Voltar a conferir ${P('combo').nome}?`);
    await d.waitFor({ state: 'visible' });
    await conferir(page, `${w}: voltar a conferir`, d);
    await esc(page, d, g, `${w}: voltar a conferir`);
    await esc(page, g, null, `${w}: a gaveta do "não se aplica"`);
    g = await abrirProduto(page, P('long'));
    await conferir(page, `${w}: a gaveta do que o contador confirmou`, g);
    await botao(g, 'Mudar a resposta dele').click();
    d = painel(page, 'O que o contador respondeu?');
    await d.getByText('O código é outro', { exact: true }).click();
    await d.locator(`#resposta-${P('long').id}-ncm`).waitFor({ state: 'visible' });
    await conferir(page, `${w}: mudar a resposta dele`, d);
    await esc(page, d, g, `${w}: mudar a resposta dele`);
    await esc(page, g, null, `${w}: a gaveta do confirmado`);
    g = await abrirProduto(page, P('chope'));
    r = await chega(g, ['Antes e depois', P('chope').topo.titulo, 'O que aconteceu']);
    ok(r.ok, `${w}: o corrigido mostra o antes e o depois (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: a gaveta do corrigido`, g);
    await esc(page, g, null, `${w}: a gaveta do corrigido`);

    // vários de uma vez, para quem ainda não criou o PIN
    S.pin = SEM_PIN;
    const n = R.lista.corrigirJunto.total;
    await botao(page, 'Corrigir os que ele confirmou').click();
    d = painel(page, `Corrigir os ${n} que o contador confirmou?`);
    await d.locator('[data-crie-o-pin]').waitFor({ state: 'visible' });
    await d.locator('#corrigir-varios-n').fill(`enviar ${n - 1}`);
    await page.keyboard.press('Tab');
    r = await chega(d, [`Escreva a palavra e o número: enviar ${n}.`]);
    ok(r.ok, `${w}: o número errado é dito`);
    await conferir(page, `${w}: corrigir vários, sem o PIN criado`, d);
    await tirar('corrigir-varios');
    await botao(d, 'Criar o PIN de aprovação').click();
    g = painel(page, 'Criar o PIN de aprovação');
    await g.locator('#pa-senha').waitFor({ state: 'visible' });
    await conferir(page, `${w}: criar o PIN de aprovação`, g);
    await botao(g, 'Cancelar').click();
    ok((await d.locator('#corrigir-varios-n').inputValue()) === `enviar ${n - 1}`, `${w}: voltar da criação do PIN mantém o que foi escrito`);
    await esc(page, d, null, `${w}: corrigir vários`);
    S.pin = PIN;

    // mandar a lista e o que aparece depois
    const quantos = R.lista.mandarAgora.total;
    await botao(page, 'Mandar ao contador').click();
    d = painel(page, `Mandar ${quantos} produtos ao contador?`);
    r = await chega(d, ['Para: Rita Contadora', R.lista.contador.vaiJunto]);
    ok(r.ok, `${w}: para quem e o que vai junto (falta: ${r.faltam.join(' | ')})`);
    await baixado(page, () => botao(d, 'Baixar a planilha').click());
    await botao(d, 'Já mandei a planilha').waitFor({ state: 'visible' });
    await conferir(page, `${w}: mandar a lista`, d);
    await tirar('mandar');
    await botao(d, 'Mandar pelo WhatsApp').click();
    d = painel(page, 'Mandar ao contador');
    r = await chega(d, ['Mandado ao contador', 'Quando ele responder, marque aqui.', 'Abrir a conversa no WhatsApp']);
    ok(r.ok, `${w}: mandado (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: mandado ao contador`, d);
    await esc(page, d, null, `${w}: mandado ao contador`);

    // o que o contador respondeu, dos três
    await botao(page, 'Marcar o que ele respondeu').click();
    d = painel(page, 'O que o contador respondeu?');
    await d.locator(`[data-resposta-de="${COM_O_CONTADOR[0].id}"]`).getByText('O código é outro', { exact: true }).click();
    await d.locator(`[data-resposta-de="${COM_O_CONTADOR[1].id}"]`).getByText('Fica como está', { exact: true }).click();
    ok((await d.locator('[data-resposta-de]').count()) === COM_O_CONTADOR.length, `${w}: um bloco por produto que está com o contador`);
    await conferir(page, `${w}: o que o contador respondeu`, d);
    await tirar('resposta');
    await esc(page, d, null, `${w}: o que o contador respondeu`);

    // a bebida e a nota de teste
    await botao(page, 'Ver a lista').click();
    d = painel(page, `A bebida vendida ${R.bebidas.periodo.texto}`);
    r = await chega(d, [...R.bebidas.itens.map((b) => b.nome), R.bebidas.nota.texto, 'A pergunta para Rita Contadora']);
    ok(r.ok, `${w}: cada bebida vendida e a pergunta (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: a bebida vendida`, d);
    await tirar('bebida');
    await esc(page, d, null, `${w}: a bebida vendida`);
    S.teste = R['teste · recusada'];
    await itemDaLoja(page, 'nota_teste').getByRole('button', { name: 'Abrir a nota de teste', exact: true }).click();
    g = painel(page, `Nota de teste · ${R.lojas.lojas[0].nome}`);
    r = await chega(g, [S.teste.ultima.titulo, S.teste.ultima.texto, 'O que vai na nota', 'De onde sai a alíquota', 'Duas perguntas, e as duas precisam de sim']);
    ok(r.ok, `${w}: a nota de teste recusada (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: a nota de teste`, g);
    await tirar('nota-de-teste');
    await botao(g, 'Fazer de novo').click();
    d = painel(page, 'Fazer a nota de teste?');
    r = await chega(d, S.teste.antes);
    ok(r.ok, `${w}: o que é a nota de teste, antes de fazer (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: fazer a nota de teste`, d);
    await esc(page, d, g, `${w}: fazer a nota de teste`);
    await esc(page, g, null, `${w}: a nota de teste`);

    // a conta por dentro × por fora
    await botao(partes(page), 'Por dentro × por fora').click();
    r = await chega(main, ['Por dentro, como hoje', brl(R.conta.dentro.totalCentavos), 'Por fora, no regime regular', brl(R.conta.fora.todas.totalCentavos), R.conta.fora.todas.titulo, R.conta.janela.titulo, 'O que a conta não sabe', ...R.conta.naoSabe]);
    ok(r.ok, `${w}: a conta dos dois lados (falta: ${r.faltam.join(' | ')})`);
    await conferir(page, `${w}: a conta por dentro e por fora`, page.locator('[data-resultado-da-conta]'), 'main');
    await tirar('conta', w < 700 ? 3000 : 1900);
    await botao(page, 'Mandar a conta ao contador').click();
    d = painel(page, 'Mandar a conta ao contador?');
    await d.locator('#conta-mensagem').waitFor({ state: 'visible' });
    await conferir(page, `${w}: mandar a conta`, d);
    await esc(page, d, null, `${w}: mandar a conta`);

    // os ajustes, com a barra e a saída com pendência
    await botao(partes(page), 'Ajustes').click();
    r = await chega(main, ['O que conferir', 'Todo dia, 06:10', 'As datas', 'Quem corrige', 'As regras que ele usa', `Lida em ${br(R.regras.lidasEm)}`]);
    ok(r.ok, `${w}: os ajustes (falta: ${r.faltam.join(' | ')})`);
    await page.getByRole('switch', { name: 'Avisar o que não combina', exact: true }).click();
    await botao(page, 'Salvar alterações').waitFor({ state: 'visible' });
    await conferir(page, `${w}: os ajustes com a barra`, botao(page, 'Salvar alterações'), 'main');
    await tirar('ajustes', w < 700 ? 3000 : 1900);
    await page.getByRole('link', { name: 'Ver o contato', exact: true }).click();
    const alerta = page.getByRole('alertdialog', { name: 'Sair sem salvar?', exact: true });
    await alerta.waitFor({ state: 'visible' });
    await conferir(page, `${w}: sair sem salvar`, alerta);
    await botao(alerta, 'Continuar editando').click();
    ok((await sumiu(alerta)) && page.url().includes('/notas'), `${w}: "Continuar editando" fica na tela`);
    await fim(t, `${w}: presidente`);

    // o gerente
    const tg = await abrir(w, { S: servidor({ nivel: 'gerente' }) });
    g = await abrirProduto(tg.page, P('puro'));
    r = await chega(g, ['Quem corrige é o presidente.']);
    ok(r.ok, `${w}: gerente, a gaveta diz quem corrige`);
    await conferir(tg.page, `${w}: gerente, a gaveta do produto`, g);
    await botao(g, 'Pedir ao presidente').click();
    d = painel(tg.page, 'Pedir ao presidente?');
    await d.waitFor({ state: 'visible' });
    await conferir(tg.page, `${w}: gerente, pedir ao presidente`, d);
    if (LARGURAS_DA_FOTO.includes(w)) await tg.page.screenshot({ path: foto(`pedir-${w}.png`) });
    await esc(tg.page, d, g, `${w}: gerente, pedir ao presidente`);
    await esc(tg.page, g, null, `${w}: gerente, a gaveta do produto`);
    await conferir(tg.page, `${w}: gerente, a conferência`, tg.page.locator('#conferencia-titulo'), 'main');
    await fim(tg, `${w}: gerente`);

    // a frase no cadastro do produto
    const tc = await abrir(w, { caminho: '/produtos', espera: `button[aria-label="Ações de ${P('puro').nome}"]` });
    await tc.page.getByRole('button', { name: `Ações de ${P('puro').nome}`, exact: true }).first().click();
    await tc.page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
    const frase = tc.page.locator('[data-aviso-fiscal]');
    await frase.waitFor({ state: 'visible', timeout: 10000 });
    r = await chega(frase, [P('puro').topo.titulo, P('puro').porque[0].titulo, 'Ver na Conferência fiscal']);
    ok(r.ok, `${w}: a frase no cadastro (falta: ${r.faltam.join(' | ')})`);
    const caixa = await frase.boundingBox();
    const apertado = await esmagados(tc.page, '[data-aviso-fiscal]');
    ok(caixa && caixa.x >= 0 && caixa.x + caixa.width <= w + 1 && !apertado.length, `${w}: a frase cabe no cadastro (${apertado.join('; ')})`);
    if (LARGURAS_DA_FOTO.includes(w)) {
      await frase.scrollIntoViewIfNeeded();
      await tc.page.screenshot({ path: foto(`cadastro-${w}.png`) });
    }
    await fim(tc, `${w}: cadastro`);
  }

  // ── os filtros, a busca e as páginas ──
  {
    const t = await abrir(1280);
    const { page, S } = t;
    const main = page.locator('main');
    const daTela = (x) => chega(main, x);
    await daTela([`${R.lista.total} produtos`]);
    ok(igual(consultas(S), ['']), `a tela lê a lista uma vez ao abrir (${consultas(S).length})`);
    await situacao(page, /^Não combina/).click();
    await page.locator('#conferencia-campo').selectOption('cfop');
    ok(await ate(() => consultas(S).at(-1) === '?situacao=combina&campo=cfop'), `a situação e o código vão juntos (${consultas(S).at(-1)})`);
    let r = await daTela(['Nenhum produto nesta situação', 'Mude a situação, a busca ou o filtro.', '0 de']);
    ok(r.ok, `sem nenhum produto, a lista diz o que fazer (falta: ${r.faltam.join(' | ')})`);
    ok(await situacao(page, /^Não combina 0$/).isVisible(), 'a situação escolhida continua à vista, mesmo vazia');
    await botao(page, 'Limpar os filtros').click();
    ok(await ate(() => consultas(S).at(-1) === ''), '"Limpar os filtros" volta à lista inteira');
    ok((await page.locator('#conferencia-campo').inputValue()) === '', 'e o filtro do código fica vazio');

    let antes = consultas(S).length;
    await page.locator('#conferencia-busca').pressSequentially('cerveja');
    ok(await ate(() => consultas(S).at(-1) === '?busca=cerveja'), `a busca vai ao servidor (${consultas(S).at(-1)})`);
    ok(consultas(S).length === antes + 1, `uma leitura por busca, não uma por letra (${consultas(S).length - antes})`);
    r = await daTela(['2 produtos', P('puro').nome, P('long').nome]);
    ok(r.ok && (await page.getByRole('button', { name: /^Abrir: / }).count()) === 2, `a busca mostra as duas cervejas (falta: ${r.faltam.join(' | ')})`);
    await page.locator('#conferencia-busca').fill('');
    await ate(() => consultas(S).at(-1) === '');

    // os atalhos do alto levam à lista já filtrada
    await page.locator('li', { hasText: R.lista.resumo.itens[0].titulo }).getByRole('button', { name: R.lista.resumo.itens[0].botao, exact: true }).click();
    ok(await ate(() => consultas(S).at(-1) === '?situacao=trava'), '"Ver os 4" do que trava filtra a lista');
    ok(await focoEm(page, 'conferencia-titulo'), 'e leva o foco ao título da lista');
    ok((await situacao(page, /^A nota não sai/).getAttribute('aria-pressed')) === 'true', 'com a situação marcada');
    await botao(itemDaLoja(page, 'classificacao'), 'Ver os produtos').click();
    ok(await ate(() => consultas(S).at(-1) === '?campo=cClassTrib'), `"Ver os produtos" da classificação troca o filtro inteiro (${consultas(S).at(-1)})`);
    const classificacao = R.lista.campos.find((c) => c.chave === 'cClassTrib').total;
    r = await daTela([`${classificacao} produtos`]);
    ok(r.ok && (await page.getByRole('button', { name: /^Abrir: / }).count()) === classificacao, `os ${classificacao} com a classificação a conferir`);
    await fim(t, 'filtros');
  }
  {
    const t = await abrir(1024, { S: servidor({ porPagina: 8 }) });
    const { page, S } = t;
    const paginas = page.getByRole('navigation', { name: 'Páginas dos produtos', exact: true });
    let r = await chega(paginas, ['Página 1 de 3']);
    ok(r.ok && (await botao(paginas, 'Anterior').isDisabled()), 'a lista vem por páginas, e a primeira não tem anterior');
    await botao(paginas, 'Próxima').click();
    ok(await ate(() => consultas(S).at(-1) === '?pagina=2'), 'a página seguinte vai ao servidor');
    r = await chega(paginas, ['Página 2 de 3']);
    ok(r.ok, 'e a tela diz em qual página está');
    await situacao(page, /^O contador confirmou/).click();
    ok(await ate(() => consultas(S).at(-1) === '?situacao=confirmou'), `trocar a situação volta à primeira página (${consultas(S).at(-1)})`);
    ok(await sumiu(paginas), 'com uma página só, os botões somem');
    await fim(t, 'páginas');
  }

  // ── corrigir um produto com o PIN ──
  {
    const t = await abrir(1280);
    const { page, S } = t;
    const g = await abrirProduto(page, P('puro'));
    ok(page.url().endsWith(`/notas?aba=conferencia&produto=${P('puro').id}`), 'o endereço guarda o produto aberto');
    await botao(g, 'Corrigir com o PIN').click();
    const d = painel(page, `Corrigir ${P('puro').nome}?`);
    const pin = d.locator('#corrigir-um-pin');
    await pin.waitFor({ state: 'visible' });
    ok(await focoEm(page, 'corrigir-um-pin'), 'o foco vai ao PIN');
    ok((await botao(d, 'Corrigir').isDisabled()) && (await pin.getAttribute('type')) !== 'password', 'sem o PIN não corrige, e o campo não é de senha (o navegador não guarda)');
    S.recusas.push(R['recusa · PIN errado']);
    await pin.fill('123456');
    const [listasAntes, produtoAntes] = [consultas(S).length, leituras(S, `/produtos/${P('puro').id}`)];
    await botao(d, 'Corrigir').click();
    let r = await chega(d, [R['recusa · PIN errado'].message]);
    ok(r.ok && (await pin.inputValue()) === '' && (await d.isVisible()), 'o PIN errado diz quantas tentativas restam, apaga o campo e fica no diálogo');
    ok(consultas(S).length === listasAntes, 'a recusa do PIN não relê a lista');
    await pin.fill('654321');
    await page.keyboard.press('Enter');
    ok(await sumiu(d), 'o PIN certo fecha o diálogo (também com o Enter)');
    ok(await avisou(page, R.corrigir.mensagem), 'e a tela avisa');
    const corpos = envios(S, `/produtos/${P('puro').id}/corrigir`);
    ok(corpos.length === 2 && corpos.every((c) => chaves(c) === 'chave,de,para,pin'), `o corpo leva só o que a porta lê (${corpos.map(chaves).join(' | ')})`);
    ok(UUID.test(corpos[0].chave) && corpos[0].chave === corpos[1].chave, 'a segunda tentativa leva a mesma chave');
    ok(igual(corpos[1].de, P('puro').correcao.de) && igual(corpos[1].para, P('puro').correcao.para) && corpos[1].pin === '654321', 'vão os códigos que a pessoa viu, os novos e o PIN');
    ok(await ate(() => consultas(S).length > listasAntes && leituras(S, `/produtos/${P('puro').id}`) > produtoAntes), 'depois de corrigir, a lista e o produto são lidos de novo');
    await semAvisos(page);
    await botao(g, 'Fechar').first().click();
    ok((await sumiu(g)) && page.url().endsWith('/notas?aba=conferencia'), 'fechar a gaveta tira o produto do endereço');

    // o NCM escolhido na tabela oficial
    const gs = await abrirProduto(page, P('smash'));
    await botao(gs, 'Corrigir com o PIN').click();
    const ds = painel(page, `Corrigir ${P('smash').nome}?`);
    ok(await focoEm(page, 'corrigir-um-busca'), 'com o NCM a escolher, o foco vai à busca');
    ok(await ate(() => S.pedidos.includes(`GET ${BASE}/ncm?produtoId=${P('smash').id}`)), 'os códigos da casa vêm pelo produto');
    await ds.locator('#corrigir-um-busca').fill('nada disso');
    r = await chega(ds, ['Nada achado com "nada disso".']);
    ok(r.ok, 'a busca sem resultado é dita');
    await ds.locator('#corrigir-um-busca').fill('Zênite');
    await chega(ds, ['Achados com "Zênite":']);
    await ds.locator('#corrigir-um-pin').fill('654321');
    ok(await botao(ds, 'Corrigir').isDisabled(), 'só o PIN não basta: falta escolher o NCM');
    const escolhido = R['ncm · busca'].itens[0];
    await ds.locator('label', { hasText: escolhido.escrito }).getByRole('radio').check();
    await botao(ds, 'Corrigir').click();
    await sumiu(ds);
    const doNcm = envios(S, `/produtos/${P('smash').id}/corrigir`);
    ok(doNcm.length === 1 && igual(doNcm[0].para, { ncm: escolhido.ncm }) && igual(doNcm[0].de, P('smash').correcao.de), `vai só o NCM escolhido, sem os pontos (${JSON.stringify(doNcm[0]?.para)})`);
    ok(doNcm[0]?.chave !== corpos[0].chave, 'cada correção tem a sua chave');
    await fim(t, 'corrigir um');
  }
  {
    // sem resposta, a mesma chave; o PIN travado; e o que mudou por baixo
    const t = await abrir(1280);
    const { page, S } = t;
    const g = await abrirProduto(page, P('puro'));
    await botao(g, 'Corrigir com o PIN').click();
    const d = painel(page, `Corrigir ${P('puro').nome}?`);
    const pin = d.locator('#corrigir-um-pin');
    S.quedas = 1;
    await pin.fill('654321');
    await botao(d, 'Corrigir').click();
    let r = await chega(d, ['Não consegui confirmar se deu certo. Tente de novo: o que já foi feito não se repete.']);
    ok(r.ok && (await pin.inputValue()) === '', 'sem resposta, o diálogo diz e continua aberto, sem o PIN');
    S.recusas.push(PIN_BLOQUEADO);
    await pin.fill('654321');
    await botao(d, 'Corrigir').click();
    r = await chega(d, [PIN_BLOQUEADO.message]);
    await pin.fill('654321');
    ok(r.ok && (await botao(d, 'Corrigir').isDisabled()), 'o PIN bloqueado é dito, e o botão não volta');
    const corpos = envios(S, `/produtos/${P('puro').id}/corrigir`);
    ok(corpos.length === 2 && corpos[0].chave === corpos[1].chave, 'a repetição leva a mesma chave');
    await botao(d, 'Voltar').click();
    await sumiu(d);
    S.recusas.push(R['recusa · o produto mudou']);
    await botao(g, 'Corrigir com o PIN').click();
    await d.locator('#corrigir-um-pin').fill('654321');
    const lidas = consultas(S).length;
    await botao(d, 'Corrigir').click();
    ok((await sumiu(d)) && (await g.isVisible()), 'o produto que mudou por baixo fecha só o diálogo');
    ok(await avisou(page, R['recusa · o produto mudou'].message), 'com a frase do servidor');
    ok(await ate(() => consultas(S).length > lidas), 'e a tela lê tudo de novo');
    await fim(t, 'corrigir: as recusas');
  }

  // ── vários de uma vez: "enviar N", o PIN criado no caminho e o número que mudou ──
  {
    const S = servidor({ pin: SEM_PIN });
    const t = await abrir(1280, { S });
    const { page } = t;
    const n = R.lista.corrigirJunto.total;
    await botao(page, 'Corrigir os que ele confirmou').click();
    const d = painel(page, `Corrigir os ${n} que o contador confirmou?`);
    let r = await chega(d, [...R.lista.corrigirJunto.itens.map((i) => i.nome), `Para continuar, digite enviar ${n}`, 'Corrigir pede o seu PIN de aprovação, e você ainda não criou.']);
    ok(r.ok, `os produtos, a palavra a digitar e o aviso de criar o PIN (falta: ${r.faltam.join(' | ')})`);
    ok(await focoEm(page, 'corrigir-varios-n'), 'o foco vai ao "enviar N"');
    await d.locator('#corrigir-varios-n').fill(`enviar ${n}`);
    await botao(d, 'Criar o PIN de aprovação').click();
    const cria = painel(page, 'Criar o PIN de aprovação');
    await cria.locator('#pa-senha').fill('senha-de-exemplo');
    await cria.locator('#pa-pin').fill('654321');
    await cria.locator('#pa-de-novo').fill('654321');
    await cria.locator('#pa-frase').fill(PIN.frase);
    await botao(cria, 'Salvar o PIN').click();
    r = await chega(d, [PIN.frase, 'Digite o seu PIN de aprovação']);
    ok(r.ok && igual(S.pinCriado, { senha: 'senha-de-exemplo', pin: '654321', frase: PIN.frase }), 'criado o PIN, o diálogo volta com a frase secreta');
    ok((await d.locator('#corrigir-varios-n').inputValue()) === `enviar ${n}`, 'e com o que já estava escrito');
    await semAvisos(page);
    S.recusas.push(R['recusa · o número mudou']);
    await d.locator('#corrigir-varios-pin').fill('654321');
    let lidas = consultas(S).length;
    await botao(d, `Corrigir os ${n}`).click();
    ok((await sumiu(d)) && (await avisou(page, R['recusa · o número mudou'].message)), 'a lista que mudou fecha o diálogo com o número de agora');
    ok(await ate(() => consultas(S).length > lidas), 'e a tela lê de novo');
    await semAvisos(page);
    await botao(page, 'Corrigir os que ele confirmou').click();
    await d.locator('#corrigir-varios-n').fill(`Enviar  ${n} `);
    await d.locator('#corrigir-varios-pin').fill('654321');
    lidas = consultas(S).length;
    await botao(d, `Corrigir os ${n}`).click();
    ok((await sumiu(d)) && (await avisou(page, R['corrigir vários'].mensagem)), 'com o número certo e o PIN, corrige e avisa');
    const [primeiro, segundo] = envios(S, '/corrigir-varios');
    ok(chaves(primeiro) === 'chave,confirmacao,itens,pin' && igual(primeiro.itens, vistos(R.lista.corrigirJunto.itens)) && primeiro.confirmacao === `enviar ${n}`, 'vão a frase digitada e cada produto com a versão vista');
    ok(segundo && segundo.chave !== primeiro.chave, 'o diálogo aberto de novo é outra tentativa');
    ok(await ate(() => consultas(S).length > lidas), 'depois de corrigir, a lista é lida de novo');
    await fim(t, 'corrigir vários');
  }

  // ── mandar ao contador e marcar o que ele respondeu ──
  {
    const t = await abrir(1280);
    const { page, S } = t;
    const lote = R.lista.mandarAgora;
    await botao(page, 'Mandar ao contador').click();
    let d = painel(page, `Mandar ${lote.total} produtos ao contador?`);
    ok(espacos(await d.locator('#mandar-mensagem').inputValue()) === espacos(lote.mensagem), 'a mensagem é a do servidor');
    ok((await botao(d, 'Já mandei a planilha').count()) === 0, 'antes de baixar, não há o que marcar');
    const nome = await baixado(page, () => botao(d, 'Baixar a planilha').click());
    ok(/^conferencia-fiscal.*\.xlsx$/.test(nome ?? ''), `a planilha desce (${nome})`);
    ok(igual(envios(S, '/contador/planilha'), [{ itens: vistos(lote.itens) }]), 'com os produtos do diálogo');
    ok(!envios(S, '/contador/mandar').length, 'baixar a planilha não marca nada');
    const lidas = consultas(S).length;
    await botao(d, 'Já mandei a planilha').click();
    d = painel(page, 'Mandar ao contador');
    const r = await chega(d, ['Mandado ao contador']);
    ok(r.ok && (await d.getByRole('link').count()) === 0, 'mandada a planilha, não há conversa a abrir');
    ok(await ate(() => consultas(S).length > lidas), 'e a lista é lida de novo');
    await botao(d, 'Fechar').last().click();
    await sumiu(d);
    await botao(page, 'Mandar ao contador').click();
    d = painel(page, `Mandar ${lote.total} produtos ao contador?`);
    await botao(d, 'Mandar pelo WhatsApp').click();
    d = painel(page, 'Mandar ao contador');
    const conversa = d.getByRole('link', { name: /^Abrir a conversa no WhatsApp/ });
    await conversa.waitFor({ state: 'visible' });
    ok((await conversa.getAttribute('href')) === R['mandar ao contador'].whatsapp && (await conversa.getAttribute('target')) === '_blank', 'o link abre a conversa com a mensagem escrita');
    const doArquivo = await baixado(page, () => botao(d, 'Baixar a planilha').click());
    ok(/\.xlsx$/.test(doArquivo ?? '') && leituras(S, `/contador/listas/${R['mandar ao contador'].lista.id}/planilha`) === 1, 'a planilha de depois é a da lista mandada');
    const [porPlanilha, porWhatsapp] = envios(S, '/contador/mandar');
    ok(porPlanilha?.por === 'planilha' && porWhatsapp?.por === 'whatsapp' && chaves(porWhatsapp) === 'chave,itens,por', 'cada forma de mandar vai marcada');
    ok(UUID.test(porPlanilha?.chave) && porPlanilha.chave !== porWhatsapp.chave && igual(porWhatsapp.itens, vistos(lote.itens)), 'com a chave própria e os produtos vistos');
    await fim(t, 'mandar ao contador');
  }
  {
    const t = await abrir(1280);
    const { page, S } = t;
    await botao(page, 'Marcar o que ele respondeu').click();
    const d = painel(page, 'O que o contador respondeu?');
    await d.waitFor({ state: 'visible' });
    ok(consultas(S).includes('?situacao=contador'), 'os que estão com o contador vêm de uma leitura própria');
    ok(await botao(d, 'Guardar as respostas').isDisabled(), 'sem nenhuma resposta marcada, não há o que guardar');
    const de = (i) => d.locator(`[data-resposta-de="${COM_O_CONTADOR[i].id}"]`);
    await de(0).getByText('Está certo corrigir', { exact: true }).click();
    ok(await botao(d, 'Guardar a resposta').isEnabled(), 'um marcado já pode ser guardado');
    await de(1).getByText('O código é outro', { exact: true }).click();
    let r = await chega(de(1), ['O código que ficar em branco continua como está no cadastro.', 'Escreva o código que ele deu.']);
    ok(r.ok && (await botao(d, 'Guardar as respostas').isDisabled()), 'falta o código que ele deu, e não dá para guardar');
    const outro = COM_O_CONTADOR[1].id;
    await d.locator(`#resposta-${outro}-cfop`).fill('51');
    await d.locator(`#resposta-${outro}-obs`).fill('Ele vai conferir de novo em janeiro.');
    r = await chega(de(1), ['Um dos códigos não está inteiro.', 'O código tem 4 números, começando com 5.']);
    ok(r.ok, `o código pela metade é dito (falta: ${r.faltam.join(' | ')})`);
    await d.locator(`#resposta-${outro}-cfop`).fill('5405');
    const dia = d.locator('#resposta-dia');
    ok((await dia.inputValue()) === R.hoje && (await dia.getAttribute('max')) === R.hoje, 'o dia da resposta começa em hoje, e não passa dele');
    await botao(d, 'Guardar 2 respostas').click();
    ok((await sumiu(d)) && (await avisou(page, R['a resposta do contador'].mensagem)), 'guardou e avisou');
    const [corpo] = envios(S, '/contador/resposta');
    ok(
      igual(corpo, {
        respondidoEm: R.hoje,
        respostas: [
          { id: COM_O_CONTADOR[0].id, versao: COM_O_CONTADOR[0].versao, resposta: 'certo' },
          { id: outro, versao: COM_O_CONTADOR[1].versao, resposta: 'outro', codigos: { cfop: '5405' }, observacao: 'Ele vai conferir de novo em janeiro.' },
        ],
      }),
      `só os dois respondidos, com o código e a observação (${umaLinha(JSON.stringify(corpo), 300)})`,
    );
    await fim(t, 'a resposta do contador');
  }

  // ── "não se aplica" e voltar ──
  {
    const t = await abrir(1280);
    const { page, S } = t;
    let g = await abrirProduto(page, P('caipi'));
    await botao(g, 'Não se aplica').click();
    let d = painel(page, 'Deixar como está?');
    ok(await focoEm(page, 'deixar-motivo'), 'o foco vai ao motivo');
    await d.locator('#deixar-motivo').fill('ab');
    ok(await botao(d, 'Deixar como está').isDisabled(), 'sem o motivo, não guarda');
    await d.locator('#deixar-motivo').fill('  A contadora pediu para manter  ');
    await botao(d, 'Deixar como está').click();
    ok((await sumiu(d)) && (await avisou(page, R['não se aplica'].mensagem)), 'guardado com o motivo');
    ok(igual(envios(S, `/produtos/${P('caipi').id}/nao-se-aplica`), [{ versao: P('caipi').versao, motivo: 'A contadora pediu para manter' }]), 'vão a versão vista e o motivo');
    await semAvisos(page);
    await page.keyboard.press('Escape');
    await sumiu(g);
    g = await abrirProduto(page, P('combo'));
    await botao(g, 'Voltar a conferir').click();
    d = painel(page, `Voltar a conferir ${P('combo').nome}?`);
    await botao(d, 'Voltar a conferir').click();
    ok((await sumiu(d)) && (await avisou(page, R['voltar a conferir'].mensagem)), 'voltou à lista');
    ok(igual(envios(S, `/produtos/${P('combo').id}/voltar`), [{ versao: P('combo').versao }]), 'com a versão vista');
    await fim(t, 'não se aplica');
  }

  // ── a nota de teste, em cada estado ──
  {
    const S = servidor();
    const t = await abrir(1280, { S });
    const { page } = t;
    const [, centro] = R.lojas.lojas;
    await page.getByRole('group', { name: 'Loja', exact: true }).getByRole('button', { name: centro.nome, exact: true }).click();
    const abrirTeste = async () => {
      await botao(itemDaLoja(page, 'nota_teste'), 'Abrir a nota de teste').click();
      const g = painel(page, `Nota de teste · ${centro.nome}`);
      await g.locator('#nota-de-teste-topo').waitFor({ state: 'visible', timeout: 8000 });
      return g;
    };
    // A regra de cada linha é a alíquota; a do total, a soma das linhas.
    const selosDaConta = (g, teste) =>
      ate(async () => {
        const contas = [...teste.linhas, teste.total];
        const [iguais, diferentes] = [await g.getByText('Igual', { exact: true }).count(), await g.getByText('Diferente', { exact: true }).count()];
        return iguais === contas.filter((l) => l.igual === true).length && diferentes === contas.filter((l) => l.igual === false).length;
      });
    for (const estado of ['a conta não bate', 'sem resposta', 'vencida', 'impedida']) {
      S.teste = R[`teste · ${estado}`];
      const g = await abrirTeste();
      const esperado = [S.teste.ultima.titulo, S.teste.ultima.texto, ...(S.teste.impede ? ['Ainda não dá para fazer a nota de teste', S.teste.impede.texto] : [])];
      const r = await chega(g, esperado);
      ok(r.ok, `nota de teste, "${estado}": o que aconteceu (falta: ${r.faltam.join(' | ')})`);
      const fazer = botao(g, S.teste.ultima.estado === 'nunca' ? 'Fazer a nota de teste' : 'Fazer de novo');
      ok((await fazer.isDisabled()) === !!S.teste.impede, `nota de teste, "${estado}": ${S.teste.impede ? 'não dá para fazer' : 'dá para fazer'}`);
      if (estado === 'a conta não bate') ok(await selosDaConta(g, S.teste), 'cada linha que não bate diz "Diferente"');
      if (S.teste.impede) ok((await g.getByRole('link', { name: S.teste.impede.onde.texto, exact: true }).getAttribute('href')) === S.teste.impede.onde.rota, 'com o caminho para informar o que falta');
      await page.keyboard.press('Escape');
      await sumiu(g);
    }
    ok(leituras(S, `/lojas/${centro.id}/nota-de-teste`) === 4, 'cada abertura lê a loja escolhida');

    S.teste = R['teste · nunca'];
    let g = await abrirTeste();
    await botao(g, 'Fazer a nota de teste').click();
    const d = painel(page, 'Fazer a nota de teste?');
    S.demora[`POST /lojas/${centro.id}/nota-de-teste`] = 1200;
    await botao(d, 'Fazer a nota de teste').click();
    let r = await chega(d, ['Esperando a SEFAZ. Pode levar até um minuto.', 'Fazendo…'], 1100);
    ok(r.ok && (await botao(d, 'Voltar').isDisabled()), 'enquanto a SEFAZ não responde, a tela diz que está esperando');
    ok((await sumiu(d)) && (await avisou(page, R['teste · passou'].ultima.titulo)), 'a resposta fecha o diálogo e avisa');
    r = await chega(g, [R['teste · passou'].ultima.titulo, R['teste · passou'].ultima.texto, 'Fazer de novo']);
    ok(r.ok && (await selosDaConta(g, S.teste)), `a gaveta mostra o resultado, linha por linha (falta: ${r.faltam.join(' | ')})`);
    const feitas = envios(S, `/lojas/${centro.id}/nota-de-teste`);
    ok(feitas.length === 1 && chaves(feitas[0]) === 'chave' && UUID.test(feitas[0].chave), 'o pedido leva só a chave da tentativa');
    ok(await ate(() => leituras(S, '/lojas') >= 2), 'e o que falta em cada loja é lido de novo');
    await semAvisos(page);
    await page.keyboard.press('Escape');
    await sumiu(g);

    // parou antes de mandar: o atalho leva ao produto
    S.teste = R['teste · parou'];
    g = await abrirTeste();
    await botao(g, 'Abrir o produto').click();
    const doTeste = painel(page, P('xburger').nome);
    await doTeste.locator('[data-codigos]').waitFor({ state: 'visible', timeout: 8000 });
    ok((await g.count()) === 0 && page.url().endsWith(`produto=${P('xburger').id}`), '"Abrir o produto" troca a nota de teste pelo produto que parou');
    r = await chega(doTeste, [P('xburger').topo.titulo]);
    ok(r.ok, 'com os códigos dele');
    await fim(t, 'nota de teste');
  }

  // ── a conta por dentro × por fora ──
  {
    const t = await abrir(1280, { caminho: '/notas?aba=conta', espera: '[data-resultado-da-conta]' });
    const { page, S } = t;
    const main = page.locator('main');
    ok(consultas(S).length === 0, 'a conta não lê a lista dos produtos');
    const credito = page.getByRole('group', { name: 'Compras que dão crédito', exact: true });
    ok((await botao(credito, 'Todas (o máximo)').getAttribute('aria-pressed')) === 'true', 'a conta abre no melhor caso, com todas as compras');
    for (const [chave, rotulo] of [['nenhuma', 'Nenhuma'], ['metade', 'Metade'], ['todas', 'Todas (o máximo)']]) {
      await botao(credito, rotulo).click();
      const r = await chega(main, [R.conta.fora[chave].titulo, R.conta.fora[chave].texto, brl(R.conta.fora[chave].totalCentavos)]);
      ok(r.ok, `crédito "${rotulo}": o total e a frase (falta: ${r.faltam.join(' | ')})`);
    }
    ok(leituras(S, '/dentro-ou-fora') === 1, 'trocar o crédito não relê nada');
    const doTexto = espacos(await main.textContent());
    ok(!/compensa|recomend|melhor escolha|vale a pena/i.test(doTexto), 'a tela não diz qual lado escolher');
    await botao(page, 'Mandar a conta ao contador').click();
    const d = painel(page, 'Mandar a conta ao contador?');
    const link = d.getByRole('link', { name: /^Abrir o WhatsApp/ });
    ok((await d.locator('#conta-mensagem').inputValue()) === R.conta.mensagem && (await link.getAttribute('href')) === R.conta.whatsapp, 'a pergunta pronta e o link da conversa');
    const nome = await baixado(page, () => botao(d, 'Baixar a planilha').click());
    ok(/^por-dentro-ou-por-fora.*\.xlsx$/.test(nome ?? ''), `a planilha da conta desce (${nome})`);
    ok(!S.envios.length, 'mandar a conta não grava nada');
    await fim(t, 'a conta');
  }
  {
    const falta = R['conta · falta a receita'];
    const t = await abrir(1280, { S: servidor({ conta: falta }), caminho: '/notas?aba=conta', espera: `text=${falta.titulo}` });
    const { page } = t;
    const r = await chega(page.locator('main'), [falta.texto, falta.janela.titulo]);
    ok(r.ok && (await page.getByRole('link', { name: falta.onde.texto, exact: true }).last().getAttribute('href')) === falta.onde.rota, `sem a receita, a tela diz o que falta e onde (falta: ${r.faltam.join(' | ')})`);
    ok((await botao(page, 'Mandar a conta ao contador').count()) === 0, 'e não há conta a mandar');
    await fim(t, 'a conta sem a receita');
  }

  // ── os ajustes ──
  {
    const t = await abrir(1280, { caminho: '/notas?aba=ajustes', espera: '#fiscal-ajustes-titulo' });
    const { page, S } = t;
    const main = page.locator('main');
    let r = await chega(main, ['Rita Contadora. O mesmo contato do fechamento do ponto.', 'Lembrar do que falta para 01/03/2027', ...R.regras.regras.map((x) => x.titulo)]);
    ok(r.ok, `o contador, as datas e cada regra (falta: ${r.faltam.join(' | ')})`);
    const dias = page.locator('#fiscal-ajustes-lembrarContadorDias');
    ok((await dias.inputValue()) === String(R.ajustes.valores.lembrarContadorDias), 'o prazo gravado aparece escolhido');
    await dias.selectOption('nao');
    await page.getByRole('switch', { name: 'Avisar o que não combina', exact: true }).click();
    r = await chega(main, ['2 alterações ainda não salvas']);
    ok(r.ok, 'a barra conta o que mudou');
    await botao(partes(page), 'Conferência').click();
    ok(await avisou(page, 'Salve ou descarte as alterações antes de trocar de parte.'), 'trocar de parte com pendência avisa');
    ok(await page.locator('#fiscal-ajustes-titulo').isVisible(), 'e fica nos ajustes');
    await semAvisos(page);
    S.falhas['POST /ajustes'] = 1;
    await botao(page, 'Salvar alterações').click();
    r = await chega(main, ['Não foi possível salvar:', '2 alterações ainda não salvas']);
    ok(r.ok, `a falha ao salvar é dita, e nada se perde (falta: ${r.faltam.join(' | ')})`);
    await botao(page, 'Salvar alterações').click();
    ok(await avisou(page, 'Ajustes salvos.'), 'na segunda, salva');
    ok(igual(envios(S, '/ajustes'), [{ avisarNaoCombina: false, lembrarContadorDias: null }]), `vai só o que mudou (${JSON.stringify(envios(S, '/ajustes'))})`);
    ok((await sumiu(botao(page, 'Salvar alterações'))) && (await focoEm(page, 'fiscal-ajustes-titulo')), 'a barra some, e o foco volta ao título');
    await semAvisos(page);
    await page.getByRole('switch', { name: 'Avisar o produto novo que trava a nota', exact: true }).click();
    await page.getByRole('link', { name: 'Ver o contato', exact: true }).click();
    const alerta = page.getByRole('alertdialog', { name: 'Sair sem salvar?', exact: true });
    await alerta.waitFor({ state: 'visible' });
    await botao(alerta, 'Continuar editando').click();
    await sumiu(alerta);
    await botao(page, 'Descartar').click();
    ok((await page.getByRole('switch', { name: 'Avisar o produto novo que trava a nota', exact: true }).getAttribute('aria-checked')) === 'true', '"Descartar" volta ao gravado');
    await botao(partes(page), 'Conferência').click();
    await page.locator('#conferencia-titulo').waitFor({ state: 'visible' });
    ok(page.url().endsWith('/notas?aba=conferencia'), 'sem pendência, troca de parte');
    await fim(t, 'os ajustes');
  }

  // ── carregando, falha, falha ao atualizar, tudo certo e sem acesso ──
  {
    const t = await abrir(1280, { S: servidor({ demora: { 'GET ': 1500 } }), espera: '[aria-busy="true"]' });
    const { page } = t;
    ok((await page.getByText('Conferindo os produtos…').count()) === 1, 'carregando: a tela diz que está conferindo');
    await page.locator('#conferencia-titulo').waitFor({ state: 'visible' });
    await fim(t, 'carregando');
  }
  {
    const t = await abrir(1280, { S: servidor({ falhas: { 'GET ': 1, 'GET /bebidas': 1 } }), espera: 'main [role="alert"]' });
    const { page, S } = t;
    const main = page.locator('main');
    let r = await chega(main, ['Não consegui abrir a conferência agora. A emissão das notas não depende dela e continua funcionando.']);
    ok(r.ok && !espacos(await main.textContent()).includes('Ocorreu um erro interno.'), `a falha é dita, sem a frase do servidor (falta: ${r.faltam.join(' | ')})`);
    ok((await page.locator('#conferencia-titulo').count()) === 0, 'e não vira lista vazia');
    await botao(page, 'Tentar de novo').click();
    r = await chega(main, ['Produtos a conferir', 'Não foi possível carregar a bebida em janeiro.', 'O resto da tela não depende disto.']);
    ok(r.ok, `"Tentar de novo" abre a lista, e um bloco que falhou não derruba os outros (falta: ${r.faltam.join(' | ')})`);
    await botao(main.getByText('Não foi possível carregar a bebida em janeiro.').locator('xpath=ancestor::*[.//button][1]'), 'Tentar de novo').click();
    r = await chega(main, [brl(R.bebidas.perdem.vendaCentavos)]);
    ok(r.ok, 'e o bloco lê de novo sozinho');

    // a atualização que falha mantém a última lista, com o aviso
    const g = await abrirProduto(page, P('caipi'));
    await botao(g, 'Não se aplica').click();
    const d = painel(page, 'Deixar como está?');
    await d.locator('#deixar-motivo').fill('A contadora pediu para manter');
    S.falhas['GET '] = 1;
    S.falhas[`GET /produtos/${P('caipi').id}`] = 1;
    await botao(d, 'Deixar como está').click();
    await sumiu(d);
    r = await chega(g, ['Não foi possível atualizar este produto.', 'Aparecem os números da última leitura.', P('caipi').topo.titulo]);
    ok(r.ok, `a gaveta fica com a última leitura e avisa (falta: ${r.faltam.join(' | ')})`);
    r = await chega(main, ['Não foi possível atualizar a conferência.', P('caipi').nome]);
    ok(r.ok, `a lista também (falta: ${r.faltam.join(' | ')})`);
    await fim(t, 'as falhas');
  }
  {
    const certa = R['lista · tudo certo'];
    const t = await abrir(1280, { S: servidor({ lista: certa, bebidas: R['bebidas · fora do Simples'] }) });
    const { page } = t;
    const r = await chega(page.locator('main'), [
      'O produto à venda está certo', 'O Regem confere de novo cada vez que esta tela abre.', certa.resumo.texto, R['bebidas · fora do Simples'].motivo,
      `${certa.foraDeVenda.total} produtos ativos não estão à venda em canal nenhum e ficam fora da lista. ${certa.foraDeVenda.travam} deles fariam a nota ser recusada, se voltassem.`,
    ]);
    ok(r.ok, `tudo certo, e a bebida fora do Simples (falta: ${r.faltam.join(' | ')})`);
    ok((await page.locator('#conferencia-busca').count()) === 0, 'sem nada a conferir, não há filtro');
    await fim(t, 'tudo certo');
  }
  {
    const semLoja = { message: 'O seu acesso não está ligado a uma loja.', code: 'SEM_LOJA' };
    const t = await abrir(1280, { S: servidor({ nivel: 'gerente', proibidos: { 'GET ': semLoja, 'GET /lojas': semLoja } }), espera: 'main [role="alert"]' });
    const r = await chega(t.page.locator('main'), ['O seu perfil não abre a conferência fiscal.']);
    ok(r.ok, 'sem acesso: a tela diz, e não fica tentando');
    await fim(t, 'sem acesso');
  }

  // ── o gerente ──
  {
    const S = servidor({ nivel: 'gerente' });
    const t = await abrir(1440, { S });
    const { page } = t;
    const main = page.locator('main');
    let r = await chega(main, [R['lista · gerente'].resumo.titulo, 'Quem corrige é o presidente.', 'Produtos a conferir', R['lojas · gerente'].lojas[0].nome]);
    ok(r.ok, `o gerente vê a lista e a loja dele (falta: ${r.faltam.join(' | ')})`);
    const doTexto = espacos(await main.textContent());
    ok(!doTexto.includes('R$') && !doTexto.includes('Vendeu') && !doTexto.includes('A bebida em janeiro'), 'sem valores e sem a bebida');
    ok(!S.pedidos.some((x) => /\/(bebidas|pin|ajustes|dentro-ou-fora|regras)/.test(x)), 'e nem pede o que é do presidente');
    ok((await partes(page).getByRole('button').count()) === 2, 'duas partes: Notas e Conferência');
    for (const nome of ['Mandar ao contador', 'Corrigir os que ele confirmou', 'Marcar o que ele respondeu', 'Ajustes', 'Abrir a nota de teste'])
      ok((await botao(page, nome).count()) === 0, `o gerente não tem "${nome}"`);
    const g = await abrirProduto(page, P('puro'));
    ok((await botao(g, 'Corrigir com o PIN').count()) === 0 && !espacos(await g.textContent()).includes('R$'), 'na gaveta, nem correção nem valor');
    await botao(g, 'Pedir ao presidente').click();
    const d = painel(page, 'Pedir ao presidente?');
    r = await chega(d, [P('puro').nome, 'O pedido vai pela caixa "Para você" do Mister, com o produto e o que falta.']);
    ok(r.ok, `o pedido diz por onde vai (falta: ${r.faltam.join(' | ')})`);
    await botao(d, 'Pedir').click();
    ok((await sumiu(d)) && (await avisou(page, 'Pedido feito.')), 'pedido feito');
    ok(igual(envios(S, `/produtos/${P('puro').id}/pedir`), [{ versao: R['produto · gerente'].versao }]), 'com a versão vista');
    await semAvisos(page);
    S.pedir = { ok: true, avisado: false, mensagem: 'O presidente não recebe este aviso pelo Mister agora. Fale com ele: o produto está em Financeiro › Notas fiscais › Conferência.' };
    await botao(g, 'Pedir ao presidente').click();
    await botao(d, 'Pedir').click();
    ok((await sumiu(d)) && (await avisou(page, S.pedir.mensagem)), 'quando ninguém recebe, a tela diz o que fazer');
    await fim(t, 'gerente');
  }
  {
    const t = await abrir(1280, { S: servidor({ nivel: 'gerente' }), caminho: '/notas?aba=conta', espera: 'text=A conta por dentro e por fora é do presidente' });
    const r = await chega(t.page.locator('main'), ['Você vê a lista dos produtos a conferir na aba "Conferência".']);
    ok(r.ok && !t.S.pedidos.some((x) => x.includes('/dentro-ou-fora')), 'o endereço da conta, para o gerente, diz de quem ela é e não a pede');
    await fim(t, 'gerente na conta');
  }

  // ── a conferência desligada, o servidor da loja e os outros perfis: a tela de sempre ──
  for (const [nome, S, token] of [
    ['desligada', servidor({ disponivel: false }), PRESIDENTE],
    ['no servidor da loja', servidor({ semRota: true }), PRESIDENTE],
    ['para a supervisão', servidor(), SUPERVISAO],
  ])
    for (const caminho of ['/notas', '/notas?aba=conferencia']) {
      const t = await abrir(1280, { S: { ...S, pedidos: [], envios: [], desconhecidos: [] }, token, caminho, espera: 'main' });
      const { page } = t;
      const r = await chega(page.locator('main'), ['Últimas notas']);
      ok(r.ok, `${nome}, ${caminho}: a tela de sempre (falta: ${r.faltam.join(' | ')})`);
      await dormir(400);
      ok((await partes(page).count()) === 0 && (await page.locator('#conferencia-titulo').count()) === 0, `${nome}, ${caminho}: nenhuma aba nova`);
      const daConferencia = t.S.pedidos.filter((x) => x.includes(BASE));
      ok(token === SUPERVISAO ? !daConferencia.length : igual(daConferencia, [`GET ${BASE}/disponivel`]), `${nome}, ${caminho}: só pergunta se existe (${daConferencia.join(', ')})`);
      await fim(t, `${nome}, ${caminho}`);
    }
  {
    const t = await abrir(1280, { caminho: '/notas', espera: '[aria-label="Partes de Notas fiscais"]' });
    const r = await chega(t.page.locator('main'), ['Últimas notas']);
    ok(r.ok && (await botao(partes(t.page), 'Notas').getAttribute('aria-pressed')) === 'true' && consultas(t.S).length === 0, 'ligada, a tela abre nas notas, e a conferência só é lida quando alguém abre');
    await fim(t, 'ligada, nas notas');
  }

  // ── a frase no cadastro do produto ──
  {
    const abrirEditar = async (t, x) => {
      await t.page.getByRole('button', { name: `Ações de ${P(x).nome}`, exact: true }).first().click();
      await t.page.getByRole('menuitem', { name: 'Editar', exact: true }).click();
      await t.page.locator('summary, button', { hasText: 'Fiscal (NCM, CFOP' }).first().waitFor({ state: 'visible', timeout: 10000 });
    };
    const espera = `button[aria-label="Ações de ${P('puro').nome}"]`;
    let t = await abrir(1280, { caminho: '/produtos', espera });
    await abrirEditar(t, 'caipi');
    let frase = t.page.locator('[data-aviso-fiscal]');
    let r = await chega(frase, ['Um código fiscal não combina com este produto', P('caipi').porque[0].titulo]);
    ok(r.ok, `o que não combina é dito no cadastro (falta: ${r.faltam.join(' | ')})`);
    const link = frase.getByRole('link', { name: 'Ver na Conferência fiscal', exact: true });
    ok((await link.getAttribute('href')) === `/notas?aba=conferencia&produto=${P('caipi').id}`, 'com o atalho para o produto na conferência');
    await link.click();
    const g = painel(t.page, P('caipi').nome);
    await g.locator('[data-codigos]').waitFor({ state: 'visible', timeout: 15000 });
    ok(t.page.url().includes('/notas?aba=conferencia'), 'o atalho abre a conferência com o produto');
    await fim(t, 'cadastro, com o que conferir');

    for (const [nome, S, token, x] of [
      ['o corrigido', servidor(), PRESIDENTE, 'chope'],
      ['o "não se aplica"', servidor(), PRESIDENTE, 'combo'],
      ['a conferência desligada', servidor({ disponivel: false }), PRESIDENTE, 'puro'],
      ['o gerente sem a permissão Fiscal', servidor({ nivel: 'gerente' }), GERENTE_SEM_FISCAL, 'puro'],
    ]) {
      t = await abrir(1280, { S, token, caminho: '/produtos', espera });
      await abrirEditar(t, x);
      const leu = x === 'puro' || (await ate(() => leituras(S, `/produtos/${P(x).id}`) === 1));
      await dormir(500);
      frase = t.page.locator('[data-aviso-fiscal]');
      ok(leu && (await frase.count()) === 0, `cadastro: nada aparece com ${nome}`);
      if (x === 'puro') ok(!S.pedidos.some((q) => q.includes(`${BASE}/produtos/`)), `cadastro: com ${nome}, o produto nem é lido na conferência`);
      await fim(t, `cadastro com ${nome}`);
    }
  }
}
