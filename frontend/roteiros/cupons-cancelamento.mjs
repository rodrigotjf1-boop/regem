// Roteiro de tela do PEDIDO DE CANCELAMENTO DA VENDA (pedido do dono, 26/12/2026: "a tela de cupons tem que ficar disponível para
// execução, se não ela não consegue pedir um cancelamento para alguém depois autorizar"). A API simulada guarda o pedido, como o
// servidor (`vendas/pedido-de-cancelamento.ts`). Confere:
//  • a Execução, em cada largura: abre a venda, vê quem cancela, pede com o motivo (sem motivo não sai nada) e passa a ver "Você
//    pediu…"; a venda NÃO é cancelada; o selo "cancelamento pedido" na lista; "Desistir do pedido";
//  • com quem libera ao lado: a senha dele vai na chamada de cancelar; a senha errada mostra o motivo e o diálogo continua aberto; o
//    campo não é `type="password"` (o PC da loja é compartilhado, V54);
//  • o gerente: o aviso no topo do app em outra tela, a lista no alto de Cupons com quem pediu e o motivo, "Autorizar e cancelar a
//    venda" e "Recusar o pedido"; a lista que não carregou diz isso, com "Tentar de novo";
//  • o presidente e o "Buscar / cancelar cupom" do Balcão com o mesmo bloco;
//  • a senha que se repete (pedido do dono, 02/01/2027): a busca mostra todas as vendas com ela, a pessoa escolhe, e volta à lista;
//    a que é só uma abre direto; e a retirada paga no Pix online só cancela depois da confirmação de que o valor volta ao cliente;
//  • nada rola para o lado, nenhum texto vaza, nenhum erro de script.
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';

const ANA = { sub: 'ana', cat: 'execucao', perfil: 'execucao', perm: { cupons: true, pdv: true, delivery: false, pedidos: false } };
const GIL = { sub: 'gil', cat: 'gerente', perfil: 'gerente', perm: { cupons: true, pdv: true, dashboard: true } };
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const MOTIVO = 'O cliente desistiu depois de pagar e pediu o dinheiro de volta';

const venda = (id, senha, extra = {}) => ({
  id, senha, senhaPrefixo: null, mesa: null, status: 'fechada', total: '38.90', forma: 'dinheiro', fechadaEm: ha(12), abertaEm: ha(20), canceladaEm: null,
  motivoCancelamento: null, equipamentoNome: 'PDV ATENDIMENTO 2', cancelamentoPedidoEm: null, cancelamentoPedidoPorId: null, cancelamentoPedidoMotivo: null,
  cancelamentoPedidoPorNome: null, pedidoDelivery: null, taxaNaVia: null, origem: 'balcao', canal: null, pedidoNumero: null, recente: true, voltaNoPix: null,
  itens: [{ id: `i-${id}`, descricao: 'TRIO X-Tudo de Teste', quantidade: '1', precoUnitario: '38.90', complementosTexto: '+ Bacon' }], ...extra,
});
const PEDIDA = { cancelamentoPedidoEm: ha(4), cancelamentoPedidoPorId: 'ana', cancelamentoPedidoMotivo: MOTIVO, cancelamentoPedidoPorNome: 'Ana de Teste' };

const limpo = (t) => String(t ?? '').replace(/\s+/g, ' ').trim();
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
      if (!el.closest('main, [role="alertdialog"]') || el.closest('.sr-only') || el.clientWidth <= 1) continue;
      if (cs.overflowX === 'visible' && cs.display !== 'inline' && el.scrollWidth > el.clientWidth + 1)
        achados.push(`vaza "${(el.textContent ?? '').trim().slice(0, 40)}" ${el.scrollWidth}>${el.clientWidth}`);
    }
    return achados;
  });

export default async function roteiroCuponsCancelamento({ nav, base, ok, foto: lugarDaFoto, larguras }) {
  const foto = (page, nome) => page.screenshot({ path: lugarDaFoto(`${nome}.png`) });
  /** `S`: o estado do servidor de mentira — as vendas, as chamadas de escrita e o que ele deve recusar. */
  async function abrir(caminho, w, quem, S) {
    S.chamadas = [];
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      localStorage.setItem('regem_terminal', JSON.stringify({ id: 'term-1', nome: 'PDV ATENDIMENTO 2' }));
    }, tokenFalso(quem));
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
      if (p === '/vendas/cupons') return responder(route, S.vendas);
      if (p === '/vendas/config') return responder(route, { cancelamentoLivre: !!S.livre });
      if (p === '/vendas/cupons/pedidos-de-cancelamento') {
        if (S.listaCai) return responder(route, { statusCode: 500, message: 'Erro interno' }, 500);
        return responder(route, S.vendas.filter((v) => v.status === 'fechada' && v.cancelamentoPedidoEm).map((v) => ({
          id: v.id, senha: v.senha, senhaPrefixo: null, mesa: v.mesa, total: v.total, forma: v.forma, fechadaEm: v.fechadaEm, pedidoEm: v.cancelamentoPedidoEm,
          motivo: v.cancelamentoPedidoMotivo, porId: v.cancelamentoPedidoPorId, porNome: v.cancelamentoPedidoPorNome,
        })));
      }
      if (p === '/vendas/cupons/busca') {
        // A tela nova pede a lista (`lista=1`), com todas as vendas daquela senha.
        const achadas = u.searchParams.get('lista') === '1' ? S.vendas.filter((x) => String(x.senha) === u.searchParams.get('senha')) : [];
        return achadas.length ? responder(route, achadas) : responder(route, { statusCode: 404, message: 'Nenhum cupom com essa senha.' }, 404);
      }
      const acao = p.match(/^\/vendas\/(?:cupons|comandas)\/([^/]+)(?:\/(.+))?$/);
      const v = acao && S.vendas.find((x) => x.id === acao[1]);
      if (v && !acao[2]) return responder(route, v);
      if (v && acao[2] === 'perda/partes') return responder(route, []);
      if (v && req.method() === 'POST') {
        S.chamadas.push([acao[2], v.id, corpo()]);
        if (acao[2] === 'pedir-cancelamento') {
          Object.assign(v, PEDIDA, { cancelamentoPedidoEm: ha(0), cancelamentoPedidoPorId: quem.sub, cancelamentoPedidoMotivo: corpo().motivo });
          return responder(route, { ok: true, jaPedido: false, pedidoEm: v.cancelamentoPedidoEm, motivo: v.cancelamentoPedidoMotivo });
        }
        if (acao[2] === 'tirar-pedido-de-cancelamento') {
          Object.assign(v, { cancelamentoPedidoEm: null, cancelamentoPedidoPorId: null, cancelamentoPedidoMotivo: null, cancelamentoPedidoPorNome: null });
          return responder(route, { ok: true, desistiu: quem.sub === 'ana' });
        }
        if (acao[2] === 'cancelar') {
          if (corpo().senhaAutorizacao === 'errada')
            return responder(route, { statusCode: 403, message: 'Senha de gestor inválida.' }, 403);
          Object.assign(v, { status: 'cancelada', canceladaEm: ha(0), motivoCancelamento: corpo().motivo ?? v.cancelamentoPedidoMotivo });
          return responder(route, { ok: true, estoqueAviso: 'Caixa estornado.' });
        }
      }
      // O que o Balcão lê ao abrir (o mesmo formato do roteiro `pdv-balcao`).
      if (p === '/financeiro/caixa')
        return responder(route, { id: 'cx-1', status: 'aberta', origem: 'pdv', turnoNumero: 3, abertaEm: ha(60), operadorNome: 'Ana de Teste', horasAberto: 1 });
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/tef/config') return responder(route, { ativo: false });
      if (p === '/delivery/totem/aguardando-pagamento') return responder(route, { ativo: false, aposPagamento: true, minutos: 8, pedidos: [] });
      if (p === '/vendas/acertos') return responder(route, []);
      if (/^\/(produtos|financeiro\/formas-pagamento|atendimento|delivery\/integracoes|categorias)/.test(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, erros };
  }
  const aparece = (loc, prazo = 8000) => loc.first().waitFor({ timeout: prazo }).then(() => true, () => false);
  const some = (loc) => loc.first().waitFor({ state: 'hidden', timeout: 8000 }).then(() => true, () => false);
  const botao = (page, nome) => page.getByRole('button', { name: nome, exact: true });

  for (const w of larguras) {
    // ── A Execução pede ──
    {
      const S = { vendas: [venda('v1', 42), venda('v2', 43, { mesa: '7', status: 'cancelada', canceladaEm: ha(2) })] };
      const { ctx, page, erros } = await abrir('/cupons', w, ANA, S);
      ok(await aparece(page.getByText('Últimas vendas (2)')), `${w}: a Execução abre Cupons`);
      await page.locator('main button', { hasText: 'PDV ATENDIMENTO 2' }).first().click();
      ok(await aparece(page.getByText('Quem cancela é o gerente ou o presidente.')), `${w}: a tela diz quem cancela`);
      ok((await botao(page, 'Cancelar venda (estornar)').count()) === 0, `${w}: quem não cancela sozinho não vê o "Cancelar venda"`);
      await botao(page, 'Pedir o cancelamento').click();
      ok(await aparece(page.getByText('Escreva o motivo: quem autoriza precisa dele.')), `${w}: sem o motivo, a tela pede`);
      ok(S.chamadas.length === 0, `${w}: sem o motivo, nada é enviado`);
      await page.getByLabel('Motivo do cancelamento').fill(MOTIVO);
      const aberta = await medir(page);
      ok(!aberta.length, `${w}: o detalhe não rola nem vaza (${umaLinha(aberta.join('; '))})`);
      if (w === 375) await foto(page, 'pedir-375');
      await botao(page, 'Pedir o cancelamento').click();
      ok(await aparece(page.getByText('Você pediu o cancelamento desta venda')), `${w}: depois de pedir, a venda mostra o pedido`);
      ok(await aparece(page.getByText('esperando autorização; a venda continua valendo')), `${w}: diz que a venda continua valendo`);
      ok(JSON.stringify(S.chamadas) === JSON.stringify([['pedir-cancelamento', 'v1', { motivo: MOTIVO }]]), `${w}: só o pedido foi enviado (${umaLinha(JSON.stringify(S.chamadas))})`);
      ok((await botao(page, 'Pedir o cancelamento').count()) === 0, `${w}: já pedido, não pede de novo`);
      ok(await aparece(page.getByText('cancelamento pedido', { exact: true })), `${w}: a lista marca a venda`);
      ok(await aparece(page.getByRole('heading', { name: 'Pedidos de cancelamento (1)' })), `${w}: o pedido entra no alto da tela`);
      const pedida = await medir(page);
      ok(!pedida.length, `${w}: com o pedido em aberto, nada rola nem vaza (${umaLinha(pedida.join('; '))})`);
      await botao(page, 'Desistir do pedido').click();
      ok(await aparece(botao(page, 'Pedir o cancelamento')), `${w}: desistiu, e a venda volta a poder ser pedida`);
      ok(S.chamadas.at(-1)?.[0] === 'tirar-pedido-de-cancelamento', `${w}: a desistência foi enviada`);
      ok(await some(page.getByRole('heading', { name: /^Pedidos de cancelamento/ })), `${w}: o pedido sai do alto da tela`);
      ok(!erros.length, `${w}: Execução sem erro de script (${umaLinha(erros.join('; '))})`);
      await ctx.close();
    }
    // ── Com quem libera ao lado ──
    {
      const S = { vendas: [venda('v1', 42)] };
      const { ctx, page, erros } = await abrir('/cupons', w, ANA, S);
      await page.locator('main button', { hasText: 'PDV ATENDIMENTO 2' }).first().click();
      await botao(page, 'Cancelar agora com a senha de quem libera').click();
      const dialogo = page.getByRole('alertdialog', { name: 'Cancelar a venda agora' });
      ok(await aparece(dialogo), `${w}: o diálogo da senha abre`);
      const campo = dialogo.getByLabel('Senha de quem libera (presidente, gerente ou supervisão)');
      ok((await campo.getAttribute('type')) !== 'password', `${w}: o navegador não oferece guardar a senha do gestor`);
      ok(await botao(dialogo, 'Cancelar a venda').isDisabled(), `${w}: sem a senha, não cancela`);
      await campo.fill('errada');
      await botao(dialogo, 'Cancelar a venda').click();
      ok(await aparece(dialogo.getByText('Senha de gestor inválida.')), `${w}: a senha errada mostra o motivo, no diálogo`);
      const medida = await medir(page);
      ok(!medida.length, `${w}: o diálogo não rola nem vaza (${umaLinha(medida.join('; '))})`);
      if (w === 375) await foto(page, 'senha-375');
      await campo.fill('certa-123');
      await botao(dialogo, 'Cancelar a venda').click();
      ok(await some(dialogo), `${w}: a senha certa cancela e fecha`);
      const c = S.chamadas.at(-1);
      ok(c?.[0] === 'cancelar' && c[2].senhaAutorizacao === 'certa-123' && c[2].reaproveitado === true, `${w}: a senha vai na chamada de cancelar`);
      ok(!erros.length, `${w}: senha sem erro de script (${umaLinha(erros.join('; '))})`);
      await ctx.close();
    }
    // ── O gerente responde ──
    {
      const S = { vendas: [venda('v1', 42, PEDIDA), venda('v2', 43, { ...PEDIDA, mesa: '7' })] };
      const { ctx, page, erros } = await abrir('/cupons', w, GIL, S);
      ok(await aparece(page.getByRole('heading', { name: 'Pedidos de cancelamento (2)' })), `${w}: o gerente vê os pedidos no alto de Cupons`);
      const lista = limpo(await page.locator('section[aria-labelledby="pedidos-de-cancelamento"]').innerText());
      ok(lista.includes('Ana de Teste pediu') && lista.includes(MOTIVO) && lista.includes('Senha 42 · Balcão') && lista.includes('Senha 43 · Mesa 7'), `${w}: com a venda, quem pediu e o motivo (${umaLinha(lista)})`);
      ok(await aparece(page.getByRole('link', { name: '2 cancelamentos de venda pedidos: abrir Cupons' })), `${w}: o topo do app conta os pedidos`);
      if (w === 375 || w === 1280) await foto(page, `gerente-${w}`);
      await botao(page, 'Ver e responder').first().click();
      ok(await aparece(page.getByText('Ana de Teste pediu o cancelamento desta venda')), `${w}: a venda diz quem pediu`);
      const medida = await medir(page);
      ok(!medida.length, `${w}: a venda pedida não rola nem vaza (${umaLinha(medida.join('; '))})`);
      await botao(page, 'Autorizar e cancelar a venda').click();
      ok(await aparece(page.getByRole('heading', { name: 'Pedidos de cancelamento (1)' })), `${w}: autorizado, sobra um pedido`);
      const c = S.chamadas.at(-1);
      ok(c?.[0] === 'cancelar' && c[1] === 'v1' && !('senhaAutorizacao' in c[2]) && !('motivo' in c[2]), `${w}: o gerente cancela sem senha; o motivo é o de quem pediu`);
      await botao(page, 'Ver e responder').first().click();
      await botao(page, 'Recusar o pedido').click();
      ok(await some(page.getByRole('heading', { name: /^Pedidos de cancelamento/ })), `${w}: recusado, a lista fica vazia e sai da tela`);
      ok(S.vendas[1].status === 'fechada' && S.chamadas.at(-1)?.[0] === 'tirar-pedido-de-cancelamento', `${w}: recusar não cancela a venda`);
      ok(!erros.length, `${w}: gerente sem erro de script (${umaLinha(erros.join('; '))})`);
      await ctx.close();
    }
    // ── Duas vendas com a mesma senha, e a retirada paga no Pix online ──
    {
      const S = { vendas: [venda('v1', 42), venda('v2', 42, { origem: 'retirada', canal: 'Cardápio', pedidoNumero: '318', equipamentoNome: null, total: '54.90', voltaNoPix: 54.9 }), venda('v3', 43)] };
      const { ctx, page, erros } = await abrir('/cupons', w, GIL, S);
      ok(await aparece(page.getByText('Balcão, mesa, totem e retirada. As entregas ficam em Delivery › Cupons.')), `${w}: a tela diz onde estão as entregas`);
      await page.getByLabel('Buscar por senha/nº').fill('42');
      await botao(page, 'Buscar').click();
      ok(await aparece(page.getByText('2 vendas com a senha 42')), `${w}: a senha repetida mostra as duas vendas`);
      ok((await botao(page, 'fechar').count()) === 0, `${w}: e nenhuma abre sozinha`);
      const busca = await medir(page);
      ok(!busca.length, `${w}: a lista da busca não rola nem vaza (${umaLinha(busca.join('; '))})`);
      if (w === 375) await foto(page, 'mesma-senha-375');
      await page.locator('main button', { hasText: 'Retirada · Cardápio 318' }).first().click();
      const aviso = page.locator('[data-aviso-do-pix]');
      ok(await aparece(aviso.getByText('volta para o cliente')), `${w}: paga no Pix online, a venda avisa que o valor volta`);
      ok(limpo(await aviso.innerText()).includes('Atenção: R$ 54,90 volta para o cliente'), `${w}: com o valor (${umaLinha(await aviso.innerText())})`);
      ok(await botao(page, 'Cancelar venda (estornar)').isDisabled(), `${w}: sem a confirmação, o botão não cancela`);
      const pago = await medir(page);
      ok(!pago.length, `${w}: o aviso do Pix não rola nem vaza (${umaLinha(pago.join('; '))})`);
      if (w === 375 || w === 1280) await foto(page, `pix-${w}`);
      await page.getByLabel('Sim, devolver R$ 54,90 ao cliente').check();
      await botao(page, 'Cancelar venda (estornar)').click();
      ok(await aparece(page.getByText('Últimas vendas (3)')), `${w}: cancelada, volta à lista das últimas vendas`);
      ok(S.chamadas.length === 1 && S.chamadas[0][0] === 'cancelar' && S.chamadas[0][1] === 'v2', `${w}: só a venda escolhida foi cancelada`);
      await page.getByLabel('Buscar por senha/nº').fill('43');
      await botao(page, 'Buscar').click();
      ok(await aparece(botao(page, 'fechar')), `${w}: a senha de uma venda só abre direto`);
      ok((await aviso.count()) === 0, `${w}: sem Pix online, o aviso não aparece`);
      await botao(page, 'fechar').click();
      ok(await aparece(page.getByText('1 venda com a senha 43')), `${w}: e a lista diz que é uma só`);
      await botao(page, 'Voltar às últimas vendas').click();
      ok(await aparece(page.getByText('Últimas vendas (3)')), `${w}: volta às últimas vendas`);
      ok(!erros.length, `${w}: a busca sem erro de script (${umaLinha(erros.join('; '))})`);
      await ctx.close();
    }
  }

  // ── A lista que não carregou, o cancelamento liberado e o "Buscar / cancelar cupom" do Balcão ──
  {
    const S = { vendas: [venda('v1', 42, PEDIDA)], listaCai: true };
    const { ctx, page } = await abrir('/cupons', 1280, GIL, S);
    ok(await aparece(page.getByText('Não consegui ler os pedidos de cancelamento agora.')), 'a lista que não carregou diz isso');
    S.listaCai = false;
    await botao(page, 'Tentar de novo').click();
    ok(await aparece(page.getByRole('heading', { name: 'Pedidos de cancelamento (1)' })), '"Tentar de novo" traz os pedidos');
    await ctx.close();
  }
  {
    const S = { vendas: [venda('v1', 42)], livre: true };
    const { ctx, page } = await abrir('/cupons', 1280, ANA, S);
    await page.locator('main button', { hasText: 'PDV ATENDIMENTO 2' }).first().click();
    ok(await aparece(botao(page, 'Cancelar venda (estornar)')), 'com o cancelamento liberado, a Execução cancela sozinha, como antes');
    ok((await botao(page, 'Pedir o cancelamento').count()) === 0, 'e não precisa pedir');
    await ctx.close();
  }
  {
    const S = { vendas: [venda('v1', 42)] };
    const { ctx, page, erros } = await abrir('/pdv', 1280, ANA, S);
    const abrirBusca = page.getByRole('button', { name: /Buscar \/ cancelar cupom/ });
    ok(await aparece(abrirBusca, 15_000), `o Balcão tem o "Buscar / cancelar cupom" (${umaLinha(erros.join('; '))})`);
    await abrirBusca.first().click();
    await page.getByPlaceholder('Senha do cupom').fill('42');
    await botao(page, 'Buscar').click();
    await page.getByLabel('Motivo do cancelamento').fill('errou o lanche');
    await botao(page, 'Pedir o cancelamento').click();
    ok(await aparece(page.getByText('Você pediu o cancelamento desta venda')), 'a Execução pede o cancelamento também pelo Balcão');
    ok(S.chamadas.at(-1)?.[0] === 'pedir-cancelamento', 'o pedido do Balcão foi enviado');
    ok(!erros.length, `Balcão sem erro de script (${umaLinha(erros.join('; '))})`);
    await ctx.close();
  }
  for (const w of [320, 1280]) {
    const S = { vendas: [venda('v1', 42), venda('v2', 42, { mesa: '7', origem: 'mesa' })] };
    const { ctx, page } = await abrir('/pdv', w, GIL, S);
    const abrirBusca = page.getByRole('button', { name: /Buscar \/ cancelar cupom/ });
    await aparece(abrirBusca, 15_000);
    await abrirBusca.first().click();
    await page.getByPlaceholder('Senha do cupom').fill('42');
    await botao(page, 'Buscar').click();
    ok(await aparece(page.getByText('2 vendas com essa senha. Qual é?')), `${w}: no Balcão, a senha repetida também pergunta qual é`);
    await page.getByRole('button', { name: /Mesa 7/ }).first().click();
    ok(await aparece(page.getByText('Senha 42 · Mesa 7')), `${w}: abre a que a pessoa escolheu`);
    const medida = await medir(page);
    ok(!medida.length, `${w}: a busca do Balcão não rola nem vaza (${umaLinha(medida.join('; '))})`);
    await page.getByRole('button', { name: /Ver as 2 vendas com essa senha/ }).click();
    ok(await aparece(page.getByText('2 vendas com essa senha. Qual é?')), `${w}: e volta à lista`);
    await ctx.close();
  }
}
