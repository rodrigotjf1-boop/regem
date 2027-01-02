// Roteiro de tela de DELIVERY › CUPONS (pedido do dono, 02/01/2027: "no delivery podíamos adicionar uma opção de cupons somente com
// os cupons do delivery para consultas e cancelamentos quando necessário"; "cancelamentos pagos no Pix online, perguntar antes e com
// atenção, avisando que o valor estorna e volta ao cliente"). A API simulada; os nomes são de exemplo. Confere, em cada largura:
//  • abre no turno, com o nome da tela no menu; sem a soma por forma, o filtro de entregador e "Imprimir a lista";
//  • o pedido em andamento pago no Pix: a gaveta, "Cancelar", o aviso com o valor que volta, o botão preso até a confirmação, o que vai
//    ao servidor e a lista relida;
//  • o pedido finalizado: cancela pela venda dele; "Voltar sem cancelar" não muda nada;
//  • o já cancelado: o motivo, e nenhum "Cancelar".
// E uma vez só: o turno fechado há mais de 6 horas e a loja sem turno (abre em "Hoje"), quem não vê os valores em R$ e a venda que não
// carregou. Nada rola para o lado, nenhum texto vaza, nenhum erro de script.
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { relatorioPedidos } from './acerto-entregador.mjs';

const PERM = { delivery: { ver: true, editar: true }, pedidos: { ver: true } };
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: { ...PERM, ver_financeiro: true } });
const SEM_VALORES = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: PERM });
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
const MOTIVO = 'O cliente desistiu porque a entrega ia demorar mais do que o combinado';

/** O relatório do acerto com o que os Cupons leem a mais: a venda, o Pix que volta e quando e por que foi cancelado. */
function cupons(q, S) {
  const r = relatorioPedidos(q);
  const de = {
    p301: { pagoNoPix: true, voltaNoPix: 55, partes: [{ grupo: 'online', rotulo: 'Pago online', valor: 55, trocoPara: null, bandeira: null }], detalheOnline: 'Pix', pago: true },
    p306: { canceladoEm: ha(30), motivoCancelamento: 'Endereço fora da área que a loja atende' },
  };
  r.pedidos = r.pedidos.map((p) => ({ comandaId: `com-${p.pedidoId}`, pagoNoPix: false, voltaNoPix: null, canceladoEm: null, motivoCancelamento: null, ...p, ...(de[p.pedidoId] ?? {}) }));
  for (const [id, motivo] of Object.entries(S.cancelados)) {
    const p = r.pedidos.find((x) => x.pedidoId === id);
    if (p) Object.assign(p, { situacao: 'cancelado', status: 'cancelado', canceladoEm: ha(0), motivoCancelamento: motivo, voltaNoPix: null, pagoNoPix: false });
  }
  if (q.periodo === 'turno' && S.turnoFechadoHa) Object.assign(r.periodo.turno, { fechadaEm: ha(S.turnoFechadoHa) });
  if (S.semValores) {
    r.verFinanceiro = false;
    r.pedidos = r.pedidos.map((p) => ({ ...p, total: null, voltaNoPix: null, partes: p.partes.map((x) => ({ ...x, valor: null, trocoPara: null })) }));
  }
  return r;
}
const VENDA = {
  id: 'com-p304', senha: 304, senhaPrefixo: 'D', mesa: null, status: 'fechada', total: '74.00', forma: 'credito', fechadaEm: ha(20), canceladaEm: null, motivoCancelamento: null,
  origem: 'delivery', canal: 'Cardápio', pedidoNumero: '304', cancelamentoPedidoEm: null, pedidoDelivery: null, voltaNoPix: null,
  itens: [{ id: 'i1', descricao: 'TRIO X-Tudo de Teste', quantidade: '1', precoUnitario: '74.00', complementosTexto: null }],
};

const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1)
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      if (!el.closest('main, [role="dialog"], [role="alertdialog"]') || el.closest('.sr-only') || el.clientWidth <= 1) continue;
      if (cs.overflowX === 'visible' && cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 1)
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

export default async function roteiroCuponsDoDelivery({ nav, base, ok, foto: lugarDaFoto, larguras }) {
  const foto = (page, nome) => page.screenshot({ path: lugarDaFoto(`${nome}.png`) });
  async function abrir(w, S = {}) {
    Object.assign(S, { consultas: [], chamadas: [], cancelados: {} });
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => localStorage.setItem('regen_token', jwt), S.semValores ? SEM_VALORES : GERENTE);
    await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    page.on('dialog', (d) => void d.accept());
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const p = u.pathname.replace(/^.*\/api\/v1/, '');
      const corpo = () => JSON.parse(req.postData() || '{}');
      if (p === '/delivery/relatorio/pedidos') {
        const q = Object.fromEntries(u.searchParams);
        S.consultas.push(q);
        if (q.periodo === 'turno' && S.semTurno) return responder(route, { statusCode: 400, message: 'A loja ainda não abriu o caixa de entregas.' }, 400);
        return responder(route, cupons(q, S));
      }
      if (/^\/delivery\/pedidos\/[^/]+\/itens$/.test(p)) return responder(route, [{ id: 'i1', quantidade: 2, descricao: 'X-Salada (blend 150gr, Cebola)', nome: 'X-Salada', complementos: '+ blend 150gr · sem Cebola', precoUnitario: 27.5, observacao: null }]);
      const cancelar = p.match(/^\/delivery\/pedidos\/([^/]+)\/cancelar$/);
      if (cancelar && req.method() === 'POST') {
        S.chamadas.push(['pedido', cancelar[1], corpo()]);
        S.cancelados[cancelar[1]] = corpo().motivo;
        return responder(route, { ok: true });
      }
      if (p === '/vendas/config') return responder(route, { cancelamentoLivre: false });
      if (p === `/vendas/cupons/${VENDA.id}`) {
        if (S.vendaCai) return responder(route, { statusCode: 500, message: 'Erro interno' }, 500);
        return responder(route, VENDA);
      }
      if (p.endsWith('/perda/partes')) return responder(route, []);
      const venda = p.match(/^\/vendas\/(?:cupons|comandas)\/([^/]+)\/cancelar$/);
      if (venda && req.method() === 'POST') {
        S.chamadas.push(['venda', venda[1], corpo()]);
        S.cancelados.p304 = corpo().motivo;
        return responder(route, { ok: true, estoqueAviso: 'Caixa estornado.' });
      }
      return responder(route, {});
    });
    await page.goto(`${base}/delivery/cupons`);
    return { ctx, page, erros, S };
  }
  const aparece = (loc, prazo = 10_000) => loc.first().waitFor({ timeout: prazo }).then(() => true, () => false);
  const some = (loc) => loc.first().waitFor({ state: 'hidden', timeout: 10_000 }).then(() => true, () => false);
  const botao = (onde, nome) => onde.getByRole('button', { name: nome, exact: true });
  const periodo = (page, nome) => botao(page.getByRole('group', { name: 'Período' }), nome);
  const gaveta = (page) => page.getByRole('dialog', { name: /^Pedido #/ });
  /** "Abrir" na linha do pedido (a tabela no largo, o cartão no estreito: o nome do botão leva o do pedido). */
  const abrirPedido = async (page, numero) => {
    await page.getByRole('button', { name: new RegExp(`^Abrir.*#${numero}`) }).first().click();
    return aparece(gaveta(page));
  };
  const semSobra = async (page, onde) => {
    const achados = await medir(page);
    ok(!achados.length, `${onde}: nada rola nem vaza (${umaLinha(achados.slice(0, 4).join('; '))})`);
  };

  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w);
    ok(await aparece(page.getByRole('heading', { name: 'Cupons do delivery' })), `${w}: a tela abre`);
    ok(S.consultas[0]?.periodo === 'turno' && (await periodo(page, 'Turno').getAttribute('aria-pressed')) === 'true', `${w}: no turno do caixa de entregas`);
    const tela = limpo(await page.locator('main').innerText());
    ok(!/Soma por forma|Imprimir a lista|Entregador do iFood/.test(tela), `${w}: sem a soma, o entregador e a lista impressa`);
    ok(tela.includes('PDV · Balcão › Cupons'), `${w}: diz onde ficam o balcão e a retirada`);
    await semSobra(page, `${w}: a lista`);
    if (w === 375 || w === 1280) await foto(page, `lista-${w}`);

    // O pedido em andamento, pago no Pix: o aviso segura o botão.
    ok(await abrirPedido(page, 301), `${w}: "Abrir" mostra o pedido`);
    const g = gaveta(page);
    ok(await aparece(g.getByText('+ 2x blend 150gr (1 em cada)')), `${w}: dois lanches, o adicional diz quantos vão em cada um`);
    ok(!limpo(await g.innerText()).includes('X-Salada ('), `${w}: o nome do lanche sem repetir as escolhas`);
    await botao(g, 'Cancelar').click();
    const aviso = g.locator('[data-aviso-do-pix]');
    ok((await aparece(aviso)) && limpo(await aviso.innerText()).includes('Atenção: R$ 55,00 volta para o cliente'), `${w}: avisa quanto volta para o cliente`);
    await g.getByLabel('Motivo', { exact: true }).fill(MOTIVO);
    await g.getByLabel('Senha de quem libera (presidente, gerente ou supervisão)').fill('senha-de-teste');
    ok(await botao(g, 'Confirmar cancelamento').isDisabled(), `${w}: com motivo e senha, mas sem confirmar o Pix, não cancela`);
    await semSobra(page, `${w}: o cancelamento aberto`);
    if (w === 375 || w === 1280) await foto(page, `pix-${w}`);
    await g.getByLabel('Sim, devolver R$ 55,00 ao cliente').check();
    await botao(g, 'Confirmar cancelamento').click();
    ok(await some(g), `${w}: cancelado, a gaveta fecha`);
    const c = S.chamadas.at(-1);
    ok(S.chamadas.length === 1 && c?.[0] === 'pedido' && c[1] === 'p301' && c[2].motivo === MOTIVO && c[2].senha === 'senha-de-teste', `${w}: o cancelamento vai uma vez, com o motivo e a senha`);
    ok(await aparece(page.getByText(/^Cancelado · /).nth(1)), `${w}: a lista é relida, e o pedido aparece cancelado`);

    // O já cancelado: o motivo, e nada a cancelar.
    ok(await abrirPedido(page, 306), `${w}: o cancelado abre`);
    ok((await aparece(gaveta(page).getByText('Endereço fora da área que a loja atende'))) && (await botao(gaveta(page), 'Cancelar').count()) === 0, `${w}: mostra o motivo, sem o botão de cancelar`);
    await botao(gaveta(page), 'Fechar').last().click();
    await some(gaveta(page));

    // O finalizado: pela venda dele.
    ok(await abrirPedido(page, 304), `${w}: o finalizado abre`);
    await botao(gaveta(page), 'Cancelar').click();
    ok(await aparece(botao(gaveta(page), 'Cancelar venda (estornar)')), `${w}: o finalizado se cancela pela venda`);
    ok((await gaveta(page).locator('[data-aviso-do-pix]').count()) === 0, `${w}: pago no cartão, o aviso do Pix não aparece`);
    await semSobra(page, `${w}: a venda na gaveta`);
    await botao(gaveta(page), 'Voltar sem cancelar').click();
    ok((await aparece(botao(gaveta(page), 'Cancelar'))) && S.chamadas.length === 1, `${w}: "Voltar sem cancelar" não muda nada`);
    await botao(gaveta(page), 'Cancelar').click();
    await botao(gaveta(page), 'Cancelar venda (estornar)').click();
    ok(await some(gaveta(page)), `${w}: a venda cancelada fecha a gaveta`);
    ok(S.chamadas.at(-1)?.[0] === 'venda' && S.chamadas.at(-1)[1] === VENDA.id, `${w}: foi a venda do pedido`);
    ok(!erros.length, `${w}: sem erro de script (${umaLinha(erros.join('; '))})`);
    await ctx.close();
  }

  // ── uma vez só ──
  for (const [caso, S] of [['o turno fechado há 10 horas', { turnoFechadoHa: 600 }], ['a loja que nunca abriu o caixa de entregas', { semTurno: true }]]) {
    const { ctx, page } = await abrir(1280, S);
    ok(await aparece(page.getByRole('heading', { name: 'Cupons do delivery' })), `${caso}: a tela abre`);
    ok((await periodo(page, 'Hoje').getAttribute('aria-pressed')) === 'true' && S.consultas.at(-1)?.periodo === 'hoje', `${caso}: em "Hoje"`);
    if (S.turnoFechadoHa) {
      await periodo(page, 'Turno').click();
      await page.waitForTimeout(600);
      ok((await periodo(page, 'Turno').getAttribute('aria-pressed')) === 'true', 'e quem toca em "Turno" fica no turno');
    }
    await ctx.close();
  }
  {
    const S = { semValores: true };
    const { ctx, page } = await abrir(375, S);
    await aparece(page.getByRole('heading', { name: 'Cupons do delivery' }));
    ok(!/R\$/.test(await page.locator('main').innerText()), 'sem "Ver valores em R$": nenhum valor na lista');
    await abrirPedido(page, 301);
    await botao(gaveta(page), 'Cancelar').click();
    const t = limpo(await gaveta(page).locator('[data-aviso-do-pix]').innerText());
    ok(t.includes('Atenção: o valor pago volta para o cliente') && !/R\$/.test(t), `e o aviso do Pix aparece sem o valor (${umaLinha(t)})`);
    ok(await botao(gaveta(page), 'Confirmar cancelamento').isDisabled(), 'e segura o botão do mesmo jeito');
    await ctx.close();
  }
  {
    const S = { vendaCai: true };
    const { ctx, page } = await abrir(1280, S);
    await aparece(page.getByRole('heading', { name: 'Cupons do delivery' }));
    await abrirPedido(page, 304);
    await botao(gaveta(page), 'Cancelar').click();
    ok(await aparece(gaveta(page).getByText('Não deu para ler a venda agora.')), 'a venda que não carregou diz isso');
    S.vendaCai = false;
    await botao(gaveta(page), 'Tentar de novo').click();
    ok(await aparece(botao(gaveta(page), 'Cancelar venda (estornar)')), '"Tentar de novo" traz a venda');
    await ctx.close();
  }
}
