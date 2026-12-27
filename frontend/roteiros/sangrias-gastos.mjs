// Roteiro de tela das SANGRIAS E DOS GASTOS (pedido do dono, 27/12/2026; protótipo `mockups/regem-sangrias-e-gastos.html`, SG-1 a SG-10;
// mig 640). A API simulada, com o corpo do servidor. Confere:
//  • no caixa: a sangria pergunta "Para quê?" com os tipos da empresa, um deles pede o texto, a lista que mudou no meio e a loja sem tipos;
//  • Financeiro › Sangrias e gastos: os totais, os grupos, o tipo tocado que filtra, a busca, as situações, dizer e mudar o tipo;
//  • o perfil sem valores em reais, o período vazio e a leitura que falhou;
//  • Tipos de sangria: começar com os sugeridos, criar com um grupo novo, mudar, parar e voltar a usar;
//  • cada janela aberta nas larguras: nada rola para o lado, nenhum texto vaza nem fica esmagado (V45).
import { comALojaEscolhida, responder, tokenFalso } from './comum.mjs';
import { ate, avisou, botao, conferencias, espacos, igual, painel, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';

const PERM = { delivery: { ver: true, editar: true }, pedidos: { ver: true }, pdv: true, financeiro: { ver: true, editar: true } };
const token = (cat) => tokenFalso({ cat, perfil: cat, perm: PERM });
const texto = async (loc) => espacos(await loc.innerText().catch(() => ''));

// ── os tipos da empresa ──
const tipo = (id, nome, grupo, extra = {}) => ({ id, nome, contaComoGasto: !!grupo, grupo: grupo ?? '', pedeDescricao: false, ativo: true, versao: 1, usos: 0, ...extra });
const TIPOS = () => [
  tipo('t1', 'Feira', 'Feira e insumos', { usos: 2 }),
  tipo('t2', 'Utensílio ou item da loja', 'Compras da loja', { pedeDescricao: true, usos: 1 }),
  tipo('t3', 'Diária de entregador', 'Entregadores', { usos: 12 }),
  tipo('t4', 'Guardado no cofre', null, { usos: 1 }),
  tipo('t5', 'Passagem', 'Equipe', { ativo: false, usos: 1 }),
];
const GRUPOS = ['Compras da loja', 'Entregadores', 'Equipe', 'Feira e insumos'];
const comoLista = (tipos) => ({ tipos, grupos: [...new Set([...GRUPOS, ...tipos.filter((t) => t.contaComoGasto).map((t) => t.grupo)])].sort(), sugeridos: 9, maximo: 20 });
const noCaixa = (tipos) => tipos.filter((t) => t.ativo).map(({ id, nome, pedeDescricao }) => ({ id, nome, pedeDescricao }));

// ── o que saiu do caixa ──
const saida = (id, centavos, t, extra = {}) => ({
  id, em: `2026-12-2${id.slice(1)}T23:15:00.000Z`, centavos, situacao: !t ? 'sem_tipo' : t.contaComoGasto ? 'gasto' : 'guardado', tipoId: t?.id ?? null, tipo: t?.nome ?? null,
  grupo: t?.contaComoGasto ? t.grupo : null, texto: null, caixa: 'Balcão', loja: 'Loja de teste', quem: 'Bia', corrigivel: true, versao: 0, ...extra,
});
const SAIDAS = () => {
  const [feira, item, diaria, cofre] = TIPOS();
  return [
    saida('s7', 12000, diaria, { caixa: 'Delivery', texto: 'diária de sábado' }),
    saida('s6', 1123456789, diaria, { caixa: 'Delivery' }),
    saida('s5', 8450, feira, { texto: 'tomate e alface' }),
    saida('s4', 3990, item, { texto: '2 potes e 1 espátula' }),
    saida('s3', 50000, cofre),
    saida('s2', 7000, null, { texto: 'pagar o gás' }),
    saida('s1', 4500, { id: null, nome: 'Pagar entregador', contaComoGasto: true, grupo: 'Entregadores' }, { caixa: 'Delivery', corrigivel: false }),
  ];
};
/** A soma do servidor (`resumirRetiradas`): por grupo e por tipo, do maior para o menor; sem ver valores, só as quantidades. */
function periodo(linhas, verValores = true) {
  const soma = (l) => ({ centavos: verValores ? l.reduce((s, x) => s + x.centavos, 0) : null, n: l.length });
  const de = (s) => linhas.filter((x) => x.situacao === s);
  const partes = (l, chave) => [...new Set(l.map(chave))].map((k) => l.filter((x) => chave(x) === k)).sort((a, b) => b.reduce((s, x) => s + x.centavos, 0) - a.reduce((s, x) => s + x.centavos, 0));
  return {
    periodo: { inicio: '2026-12-01', fim: '2026-12-27' }, verValores, gastos: soma(de('gasto')), guardado: soma(de('guardado')), semTipo: soma(de('sem_tipo')),
    grupos: partes(de('gasto'), (x) => x.grupo).map((g) => ({ grupo: g[0].grupo, ...soma(g), tipos: partes(g, (x) => x.tipoId).map((t) => ({ tipoId: t[0].tipoId, nome: t[0].tipo, ...soma(t) })) })),
    linhas: linhas.map((l) => (verValores ? l : { ...l, centavos: null })),
  };
}
const recusa = (statusCode, code, message, details) => [{ statusCode, code, message, details }, statusCode];

export default async function roteiroSangriasEGastos({ nav, base, ok, foto, larguras }) {
  const { conferir } = conferencias(ok);

  /** `rotas`: as respostas de cada caso (o corpo, ou `[corpo, situação]`). `S.envios`: cada gravação; `S.leituras`: cada leitura do período. */
  async function abrir(caminho, { cat = 'presidente', rotas = () => undefined } = {}) {
    const S = { envios: [], leituras: [] };
    const ctx = await nav.newContext({ viewport: { width: 1280, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      localStorage.setItem('regem_terminal', JSON.stringify({ id: 'term-1', nome: 'Caixa 1' }));
    }, token(cat));
    await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const corpo = req.method() === 'GET' ? null : JSON.parse(req.postData() || '{}');
      if (corpo) S.envios.push([`${req.method()} ${p}`, corpo]);
      if (p === '/financeiro/sangrias') S.leituras.push(Object.fromEntries(u.searchParams));
      const resposta = await rotas(`${req.method()} ${p}`, corpo, S);
      if (Array.isArray(resposta) && typeof resposta[1] === 'number') return responder(route, resposta[0], resposta[1]);
      if (resposta !== undefined) return responder(route, resposta);
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/delivery/retirada') return responder(route, { pedidos: [], origensEmUso: { regem: true } });
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [] });
      if (p === '/tef/config') return responder(route, { ativo: false });
      if (['/financeiro/formas-pagamento', '/produtos/categorias', '/delivery/entregadores', '/atendimento', '/delivery/integracoes', '/vendas/acertos', '/delivery/pedidos'].includes(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, S, erros };
  }
  const envios = (S, rota) => S.envios.filter(([r]) => r === rota).map(([, c]) => c);
  async function fim({ ctx, page, erros }, nome) {
    const quebrou = (await page.getByRole('heading', { name: 'Algo deu errado' }).count()) > 0;
    ok(erros.length === 0 && !quebrou, `${nome}: sem erro (${quebrou ? 'a tela "Algo deu errado"; ' : ''}${erros.join(' | ')})`);
    await ctx.close();
  }
  async function emCadaLargura(page, nome, peca, sel) {
    for (const w of larguras) {
      await page.setViewportSize({ width: w, height: w < 700 ? 820 : 900 });
      await conferir(page, `${nome} ${w}`, peca, sel);
      const partidos = await valoresPartidos(page, sel ?? '[role="dialog"]');
      ok(!partidos.length, `${nome} ${w}: nenhum valor em reais parte no meio (${partidos.join('; ')})`);
      if (w === 320 || w === 375 || w === 1280) await page.screenshot({ path: foto(`${nome}-${w}.png`), fullPage: sel === 'main' });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }

  // ── NO CAIXA: a sangria diz para que é o dinheiro ───────────────────────────────────────────────────────────────────────────
  const turno = (tipos) => ({
    id: 'cx-1', status: 'aberta', origem: 'pdv', turnoNumero: 7, abertaEm: new Date(Date.now() - 3 * 3_600_000).toISOString(), operadorNome: 'Bia', horasAberto: 3, passouDoLimite: false,
    limiteHoras: 24, pedeSenha: { sangria: false, suprimento: false }, formasParaContar: [], recebidosOutroDia: { pedidos: 0, valor: 0 }, foraDoCaixa: [], temOQueContar: true, tiposDeSangria: noCaixa(tipos),
  });
  async function abrirSangria(rotas) {
    const x = await abrir('/pdv/retirada', { cat: 'execucao', rotas });
    await botao(x.page, 'Sangria').first().click({ timeout: 20000 });
    x.janela = x.page.locator('.fixed.inset-0').filter({ hasText: 'sangria (dinheiro)' });
    await x.janela.waitFor({ timeout: 8000 });
    return x;
  }
  {
    let tipos = TIPOS();
    const x = await abrirSangria((r, corpo, S) => {
      if (r === 'GET /financeiro/caixa') return turno(tipos);
      if (r !== 'POST /financeiro/caixa/movimentar') return undefined;
      // Na 1ª vez, a Feira saiu da lista com a janela aberta: o servidor recusa, e o turno relido traz a lista de agora.
      if (corpo.tipoSangriaId === 't1' && envios(S, r).length === 1) {
        tipos = tipos.map((t) => (t.id === 't1' ? { ...t, id: 't9', nome: 'Feira e hortifruti' } : t));
        return recusa(400, 'TIPO_DE_SANGRIA_MUDOU', 'Este tipo saiu da lista. Escolha outro.');
      }
      return { ok: true, comprovante: { enfileirados: 1, aviso: null } };
    });
    const { page, S, janela } = x;
    const paraQue = janela.getByRole('group', { name: 'Para quê?' });
    ok((await texto(paraQue)) === 'Para quê? Feira Utensílio ou item da loja Diária de entregador Guardado no cofre', `caixa: os tipos em uso, na ordem da lista (${await texto(paraQue)})`);
    ok((await janela.getByLabel('Detalhe (opcional)').count()) === 1, 'caixa: sem tipo marcado, o texto é só um detalhe');
    await janela.getByLabel('Valor').fill('84.50');
    await botao(janela, 'Confirmar').click();
    ok((await ate(() => janela.getByText('Escolha para que é o dinheiro.').isVisible())) && S.envios.length === 0, 'caixa: sem escolher, a sangria espera e a tela diz por quê');
    await emCadaLargura(page, 'caixa-sangria', janela, '.fixed.inset-0');
    await botao(janela, 'Utensílio ou item da loja').click();
    ok((await janela.getByText('Escolha para que é o dinheiro.').count()) === 0 && (await janela.getByLabel('O que foi? (obrigatório neste tipo)').count()) === 1, 'caixa: o tipo que pede o texto muda o campo');
    await botao(janela, 'Confirmar').click();
    ok((await avisou(page, 'Escreva o que foi: "Utensílio ou item da loja" pede o detalhe.')) && S.envios.length === 0, 'caixa: sem o texto, nada vai ao servidor');
    await semAvisos(page);
    await botao(janela, 'Feira').click();
    await janela.getByLabel('Detalhe (opcional)').fill('tomate e alface');
    await botao(janela, 'Confirmar').click();
    ok(await avisou(page, 'Este tipo saiu da lista. Escolha outro.'), 'caixa: o tipo que saiu da lista com a janela aberta é recusado');
    ok(
      (await ate(async () => (await botao(janela, 'Feira e hortifruti').count()) === 1)) && (await janela.getByLabel('Valor').inputValue()) === '84.50' && (await janela.getByLabel('Detalhe (opcional)').inputValue()) === 'tomate e alface',
      'caixa: a lista de agora aparece, e o que foi digitado fica',
    );
    await semAvisos(page);
    await botao(janela, 'Feira e hortifruti').click();
    await botao(janela, 'Confirmar').click();
    ok(await sumiu(janela), 'caixa: registrada, a janela fecha');
    const [, corpo] = envios(S, 'POST /financeiro/caixa/movimentar');
    ok(corpo?.tipoSangriaId === 't9' && corpo.valor === 84.5 && corpo.descricao === 'tomate e alface' && corpo.tipo === 'sangria', `caixa: vai o tipo, o valor e o texto (${JSON.stringify(corpo)})`);
    await fim(x, 'sangria com tipo');
  }
  {
    const x = await abrirSangria((r) => (r === 'GET /financeiro/caixa' ? turno([]) : r === 'POST /financeiro/caixa/movimentar' ? { ok: true, comprovante: { enfileirados: 1, aviso: null } } : undefined));
    const { S, janela } = x;
    ok((await janela.getByRole('group', { name: 'Para quê?' }).count()) === 0 && (await janela.getByLabel('Motivo (opcional)').count()) === 1, 'sem tipos: só o motivo, como sempre foi');
    await janela.getByLabel('Valor').fill('50');
    await botao(janela, 'Confirmar').click();
    ok(await sumiu(janela), 'sem tipos: a sangria sai como antes');
    ok(!('tipoSangriaId' in (envios(S, 'POST /financeiro/caixa/movimentar')[0] ?? { tipoSangriaId: 0 })), 'sem tipos: nada de tipo vai ao servidor');
    await fim(x, 'sangria sem tipos');
  }

  // ── GASTOS ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    let linhas = SAIDAS();
    const x = await abrir('/financeiro/sangrias', {
      rotas: (r, corpo) => {
        if (r === 'GET /financeiro/sangrias') return periodo(linhas);
        if (r === 'GET /financeiro/sangrias/tipos') return comoLista(TIPOS());
        const m = r.match(/^POST \/financeiro\/sangrias\/(\w+)\/tipo$/);
        if (!m) return undefined;
        const l = linhas.find((y) => y.id === m[1]);
        const t = TIPOS().find((y) => y.id === corpo.tipoId);
        // A s5 já tinha sido mudada noutra tela: a primeira tentativa volta com a linha de agora.
        const outra = m[1] === 's5' && corpo.versao === 0;
        const novo = outra ? TIPOS()[1] : t;
        const nova = saida(l.id, l.centavos, novo, { texto: l.texto, caixa: l.caixa, versao: l.versao + 1 });
        linhas = linhas.map((y) => (y.id === nova.id ? nova : y));
        return outra ? recusa(409, 'SANGRIA_MUDOU', 'O tipo desta sangria mudou em outra tela. Confira como ele está agora.', { linha: nova }) : nova;
      },
    });
    const { page, S } = x;
    const main = page.locator('main');
    const lista = page.getByRole('table', { name: 'Retiradas do caixa no período' });
    const linhasNaTela = () => lista.locator('tbody tr').count();
    await page.locator('[data-grupo="Entregadores"]').waitFor({ timeout: 20000 });
    ok(S.leituras.length > 0 && /^\d{4}-\d\d-01$/.test(S.leituras[0].inicio), `gastos: abre no mês (${JSON.stringify(S.leituras[0])})`);
    const tela = await texto(main);
    ok(/Gastos pelo caixa R\$ 11\.234\.857,29 5 retiradas/i.test(tela) && /Guardado R\$ 500,00 1 retirada/i.test(tela), `gastos: o que é gasto e o que foi só guardado (${tela.slice(0, 420)})`);
    ok(/Sem tipo R\$ 70,00 1 retirada\. Fora do resultado do mês até você dizer o tipo/i.test(tela), 'gastos: o que ficou sem tipo, e que não conta no resultado');
    const grupos = await page.locator('[data-grupo]').evaluateAll((els) => els.map((e) => e.getAttribute('data-grupo')));
    ok(igual(grupos, ['Entregadores', 'Feira e insumos', 'Compras da loja']), `gastos: os grupos do maior para o menor (${grupos})`);
    const entregadores = await texto(page.locator('[data-grupo="Entregadores"]'));
    ok(entregadores === 'Entregadores R$ 11.234.732,89 Diária de entregador R$ 11.234.687,89 · 2 Pagar entregador R$ 45,00 · 1', `gastos: a diária tirada no caixa e o "Pagar entregador" no mesmo grupo (${entregadores})`);
    ok((await linhasNaTela()) === 7 && (await page.getByRole('button', { name: /^(Dizer|Mudar) o tipo: / }).count()) === 6, 'gastos: cada retirada, com o tipo que dá para mudar (menos a do "Pagar entregador")');
    await emCadaLargura(page, 'gastos', page.locator('[data-grupo="Entregadores"]'), 'main');

    await page.locator('[data-grupo="Entregadores"]').getByRole('button', { name: /^Diária de entregador/ }).click();
    ok((await ate(async () => (await linhasNaTela()) === 2)) && /só Diária de entregador/.test(await texto(main)), 'gastos: o tipo tocado deixa só as retiradas dele');
    await botao(page, 'Ver todos os tipos').click();
    ok(await ate(async () => (await linhasNaTela()) === 7), 'gastos: e volta para todas');
    await page.locator('#sangrias-busca').fill('espatula');
    ok((await ate(async () => (await linhasNaTela()) === 1)) && /2 potes e 1 espátula/.test(await texto(lista)), 'gastos: a busca acha pelo que a pessoa escreveu, sem acento');
    await page.locator('#sangrias-busca').fill('');
    await page.getByRole('group', { name: 'Situação' }).getByRole('button', { name: /^Sem tipo/ }).click();
    ok((await ate(async () => (await linhasNaTela()) === 1)) && /Sem tipo pagar o gás/.test(await texto(lista)), `gastos: a situação "Sem tipo" (${await texto(lista)})`);

    // Dizer o tipo: o valor e o texto de quem retirou à vista; o tipo fora de uso não aparece.
    await page.getByRole('button', { name: /^Dizer o tipo: / }).click();
    const dizer = painel(page, 'Dizer o tipo');
    await dizer.waitFor({ timeout: 8000 });
    const corpoDoDialogo = await texto(dizer);
    ok(/R\$ 70,00 22\/12/.test(corpoDoDialogo) && /Balcão · Bia/.test(corpoDoDialogo) && /Quem retirou escreveu: pagar o gás/.test(corpoDoDialogo), `dizer: de qual sangria é (${corpoDoDialogo})`);
    ok(!/Passagem/.test(corpoDoDialogo) && /Guardado no cofre Não é gasto/.test(corpoDoDialogo) && (await botao(dizer, 'Guardar o tipo').isDisabled()), 'dizer: só os tipos em uso, e o botão espera a escolha');
    await emCadaLargura(page, 'dizer-o-tipo', dizer);
    await dizer.getByRole('button', { name: /^Feira/ }).click();
    await botao(dizer, 'Guardar o tipo').click();
    ok((await avisou(page, 'Tipo guardado.')) && (await sumiu(dizer)), 'dizer: guardado, o diálogo fecha');
    ok(igual(envios(S, 'POST /financeiro/sangrias/s2/tipo'), [{ tipoId: 't1', versao: 0 }]), 'dizer: vai o tipo e a versão que a tela mostrava');
    ok(await ate(async () => /Gastos pelo caixa R\$ 11\.234\.927,29 6 retiradas/i.test(await texto(main))), 'dizer: os totais são relidos do servidor');
    await semAvisos(page);

    // Mudar o tipo de uma que outra tela já mudou: o diálogo mostra como ficou, e a segunda vai com a versão nova.
    await page.getByRole('group', { name: 'Situação' }).getByRole('button', { name: /^Tod/ }).click();
    await page.locator('#sangrias-busca').fill('tomate');
    await ate(async () => (await linhasNaTela()) === 1);
    await page.getByRole('button', { name: /^Mudar o tipo: / }).click();
    const mudar = painel(page, 'Mudar o tipo');
    await mudar.waitFor({ timeout: 8000 });
    ok((await mudar.getByRole('button', { name: /^Feira/ }).getAttribute('aria-pressed')) === 'true' && (await botao(mudar, 'Guardar o tipo').isDisabled()), 'mudar: abre no tipo de agora, e sem mudança não há o que guardar');
    await mudar.getByRole('button', { name: /^Diária de entregador/ }).click();
    await botao(mudar, 'Guardar o tipo').click();
    ok(await ate(() => mudar.getByText('O tipo desta sangria mudou em outra tela. Confira como ele está agora.').isVisible()), 'mudar: outra tela mudou antes, e nada é gravado por cima');
    ok((await mudar.getByRole('button', { name: /^Utensílio ou item da loja/ }).getAttribute('aria-pressed')) === 'true', 'mudar: o diálogo mostra o tipo que está valendo');
    await mudar.getByRole('button', { name: /^Diária de entregador/ }).click();
    await botao(mudar, 'Guardar o tipo').click();
    ok((await sumiu(mudar)) && igual(envios(S, 'POST /financeiro/sangrias/s5/tipo'), [{ tipoId: 't3', versao: 0 }, { tipoId: 't3', versao: 1 }]), 'mudar: a segunda vez grava, com a versão de agora');
    await fim(x, 'gastos');
  }
  {
    // O perfil sem "Ver valores em R$": as quantidades no lugar do dinheiro, em toda parte.
    const x = await abrir('/financeiro/sangrias', { cat: 'gerente', rotas: (r) => (r === 'GET /financeiro/sangrias' ? periodo(SAIDAS(), false) : r === 'GET /financeiro/sangrias/tipos' ? comoLista(TIPOS()) : undefined) });
    await x.page.locator('[data-grupo="Entregadores"]').waitFor({ timeout: 20000 });
    const tela = await texto(x.page.locator('main'));
    ok(!/R\$/.test(tela) && /Gastos pelo caixa 5 retiradas/i.test(tela) && /Diária de entregador 2/.test(tela), `sem valores: só quantas retiradas (${tela.slice(0, 260)})`);
    await emCadaLargura(x.page, 'gastos-sem-valores', x.page.locator('[data-grupo="Entregadores"]'), 'main');
    await fim(x, 'sem valores');
  }
  {
    // A leitura que falhou, e depois um período sem nenhuma sangria.
    let falha = true;
    const x = await abrir('/financeiro/sangrias', {
      rotas: (r) => (r === 'GET /financeiro/sangrias' ? (falha ? recusa(503, 'FORA', 'Serviço em manutenção.') : periodo([])) : r === 'GET /financeiro/sangrias/tipos' ? comoLista([]) : undefined),
    });
    const { page } = x;
    const deNovo = page.getByRole('button', { name: 'Tentar de novo' }).first();
    await deNovo.waitFor({ timeout: 20000 });
    ok(!/Nenhuma sangria/.test(await texto(page.locator('main'))), 'falhou: a tela diz que não leu, nunca que não houve');
    await conferir(page, 'falhou 1280', deNovo, 'main');
    falha = false;
    await deNovo.click();
    ok(await ate(() => page.getByText('Nenhuma sangria neste período').isVisible()), 'vazio: nenhuma sangria no período');
    await emCadaLargura(page, 'gastos-vazio', page.getByText('Nenhuma sangria neste período'), 'main');
    await botao(page, 'Ver os tipos de sangria').click();
    ok(await ate(() => page.getByText('Nenhum tipo cadastrado').isVisible()), 'vazio: leva aos tipos');
    await fim(x, 'falha e vazio');
  }

  // ── TIPOS DE SANGRIA ────────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    let tipos = [];
    const x = await abrir('/financeiro/sangrias', {
      rotas: (r, corpo) => {
        if (r === 'GET /financeiro/sangrias') return periodo([]);
        if (r === 'GET /financeiro/sangrias/tipos') return comoLista(tipos);
        if (r === 'POST /financeiro/sangrias/tipos/sugeridos') return comoLista((tipos = TIPOS()));
        if (r === 'POST /financeiro/sangrias/tipos') {
          if (tipos.some((t) => t.nome.toLowerCase() === corpo.nome.toLowerCase())) return recusa(409, 'TIPO_DE_SANGRIA_REPETIDO', `Já existe o tipo "${corpo.nome}".`);
          return comoLista((tipos = [...tipos, { ...tipo('t8', corpo.nome, corpo.contaComoGasto ? corpo.grupo : null), pedeDescricao: corpo.pedeDescricao }]));
        }
        const m = r.match(/^PATCH \/financeiro\/sangrias\/tipos\/(\w+)$/);
        if (!m) return undefined;
        const { versao, ...campos } = corpo;
        if (tipos.find((t) => t.id === m[1]).versao !== versao) return recusa(409, 'TIPO_DE_SANGRIA_MUDOU', 'Este tipo mudou em outra tela.');
        return comoLista((tipos = tipos.map((t) => (t.id === m[1] ? { ...t, ...campos, versao: versao + 1 } : t))));
      },
    });
    const { page, S } = x;
    const main = page.locator('main');
    await page.getByRole('group', { name: 'Partes de Sangrias e gastos' }).getByRole('button', { name: /^Tipos de sangria/ }).click({ timeout: 20000 });
    await page.getByText('Nenhum tipo cadastrado').waitFor({ timeout: 8000 });
    await emCadaLargura(page, 'tipos-vazio', page.getByText('Nenhum tipo cadastrado'), 'main');
    await botao(page, 'Começar com os 9 sugeridos').click();
    const lista = page.getByRole('table', { name: 'Tipos de sangria' });
    await lista.waitFor({ timeout: 8000 });
    ok((await avisou(page, 'Tipos criados. Já valem no caixa.')) && (await lista.locator('tbody tr').count()) === 4, 'tipos: os sugeridos entram, e a lista mostra os que estão em uso');
    ok(
      /Feira 2 sangrias Gasto: Feira e insumos Opcional/.test(await texto(lista)) && /Utensílio ou item da loja 1 sangria Gasto: Compras da loja Pede o texto/.test(await texto(lista)) && /Guardado no cofre 1 sangria Não é gasto Opcional/.test(await texto(lista)),
      `tipos: como cada um conta, e se pede o texto (${await texto(lista)})`,
    );
    await semAvisos(page);
    await emCadaLargura(page, 'tipos', botao(page, '＋ Novo tipo'), 'main');

    // Criar, com um grupo que ainda não existe.
    await botao(page, '＋ Novo tipo').click();
    const novo = painel(page, 'Novo tipo de sangria');
    await novo.waitFor({ timeout: 8000 });
    await botao(novo, 'Criar tipo').click();
    ok((await ate(() => novo.getByText('Escreva o nome do tipo.').isVisible())) && S.envios.length === 1, 'criar: sem o nome, a gaveta diz o que falta');
    await novo.getByLabel('Nome', { exact: true }).fill('Conserto');
    await botao(novo, 'Criar tipo').click();
    ok((await ate(() => novo.getByText('Escolha o grupo do gasto.').isVisible())) && S.envios.length === 1, 'criar: o gasto pede o grupo');
    await novo.getByLabel('Grupo', { exact: true }).selectOption({ label: '＋ novo grupo' });
    await novo.getByLabel('Nome do grupo novo').fill('Manutenção');
    await novo.getByRole('switch', { name: 'Pedir o texto' }).click();
    await emCadaLargura(page, 'novo-tipo', novo);
    await botao(novo, 'Criar tipo').click();
    ok((await avisou(page, 'Tipo criado. Já vale no caixa.')) && (await sumiu(novo)), 'criar: criado, a gaveta fecha');
    ok(igual(envios(S, 'POST /financeiro/sangrias/tipos'), [{ nome: 'Conserto', contaComoGasto: true, grupo: 'Manutenção', pedeDescricao: true }]), `criar: o que vai ao servidor (${JSON.stringify(envios(S, 'POST /financeiro/sangrias/tipos'))})`);
    await semAvisos(page);
    // O nome repetido: a recusa fica na gaveta, com o que foi digitado.
    await botao(page, '＋ Novo tipo').click();
    await novo.getByLabel('Nome', { exact: true }).fill('feira');
    await novo.getByText('Não, foi guardado').click();
    ok((await novo.getByLabel('Grupo', { exact: true }).count()) === 0, 'criar: o que foi só guardado não tem grupo');
    await botao(novo, 'Criar tipo').click();
    ok((await ate(() => novo.getByText('Já existe o tipo "feira".').isVisible())) && (await novo.getByLabel('Nome', { exact: true }).inputValue()) === 'feira', 'criar: o nome repetido é recusado, sem perder o que foi digitado');
    await botao(novo, 'Cancelar').click();
    await sumiu(novo);

    // Mudar: avisa que vale para as sangrias já feitas; a que mudou noutra tela não grava por cima.
    await botao(page, 'Editar: Diária de entregador').click();
    const diaria = painel(page, 'Diária de entregador');
    await diaria.waitFor({ timeout: 8000 });
    ok(/Vale também para as 12 sangrias já feitas com este tipo\./.test(await texto(diaria)) && (await diaria.getByLabel('Grupo', { exact: true }).inputValue()) === 'Entregadores', 'mudar: abre com o que está valendo e diz o alcance');
    await emCadaLargura(page, 'mudar-tipo', diaria);
    tipos = tipos.map((t) => (t.id === 't3' ? { ...t, versao: 2 } : t));
    await diaria.getByLabel('Nome', { exact: true }).fill('Diária do entregador');
    await botao(diaria, 'Salvar tipo').click();
    ok(await ate(() => diaria.getByText('Este tipo mudou em outra tela. Feche e abra de novo para ver como ele ficou.').isVisible()), 'mudar: o tipo mudado noutra tela não é gravado por cima');
    await botao(diaria, 'Cancelar').click();
    await sumiu(diaria);

    // Parar de usar e voltar.
    await botao(page, 'Parar de usar: Guardado no cofre').click();
    ok(await avisou(page, '"Guardado no cofre" saiu do caixa. As sangrias já feitas continuam com ele.'), 'parar: o tipo sai do caixa, e o histórico fica');
    ok(await ate(async () => !/Guardado no cofre/.test(await texto(lista))), 'parar: sai da lista em uso');
    await semAvisos(page);
    await page.getByRole('group', { name: 'Situação' }).getByRole('button', { name: /^Fora de uso/ }).click();
    ok(await ate(async () => /Passagem fora de uso/i.test(await texto(lista)) && /Guardado no cofre fora de uso/i.test(await texto(lista))), `parar: aparece em "Fora de uso" (${await texto(lista)})`);
    await emCadaLargura(page, 'tipos-fora-de-uso', page.getByRole('group', { name: 'Situação' }), 'main');
    await botao(page, 'Voltar a usar: Passagem').click();
    ok(await avisou(page, '"Passagem" voltou para o caixa.'), 'voltar: o tipo volta para o caixa');
    ok(igual(envios(S, 'PATCH /financeiro/sangrias/tipos/t5'), [{ ativo: true, versao: 1 }]) && igual(envios(S, 'PATCH /financeiro/sangrias/tipos/t4'), [{ ativo: false, versao: 1 }]), 'parar e voltar: vai só a situação, com a versão da tela');
    ok(!/Algo deu errado/.test(await texto(main)), 'tipos: a tela segue inteira');
    await fim(x, 'tipos');
  }
  {
    // Quem não é gestor não abre a tela nem chama as rotas dela.
    const x = await abrir('/financeiro/sangrias', { cat: 'execucao' });
    ok(await ate(() => x.page.getByText('Só o presidente e o gerente veem as sangrias.').isVisible(), 20000), 'execução: a tela diz de quem ela é');
    ok(x.S.leituras.length === 0, 'execução: nada é pedido ao servidor');
    await fim(x, 'execução');
  }
}
