// Roteiro de tela de três pedidos do dono de 29/12/2026, com a API simulada (o corpo do servidor):
//  • Relatórios › Turnos: o faturamento e as vendas de cada turno, só para o presidente — o gerente não vê coluna, bloco nem lê a rota;
//  • o mesmo fechamento com as sangrias e os suprimentos do turno, cada um com o motivo, quem fez e quem deu a permissão (pedido do
//    dono, 31/12/2026) — para o presidente e para o gerente;
//  • Retirada: a janela de receber com as opções do balcão — as formas, o dinheiro com as notas e o troco, e o "Dividir conta" por
//    pessoas, por valor e por item, fechando o total do pedido com desconto;
//  • Painel do Delivery: trocar o entregador do pedido que já saiu (também o pago), informar quem levou, e a troca que outra pessoa já fez;
//  • cada janela aberta nas larguras: nada rola para o lado, nenhum texto vaza nem fica esmagado (V45).
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, responder, tokenFalso } from './comum.mjs';
import { avisou, botao, conferencias, espacos, painel, sumiu, valoresPartidos } from './medidas.mjs';

const PERM = { delivery: { ver: true, editar: true }, pedidos: { ver: true }, pdv: true, financeiro: { ver: true, editar: true } };
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: PERM });
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: PERM });
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const texto = async (loc) => espacos(await loc.innerText().catch(() => ''));

// ── os turnos ──
const parte = (vendas, valor) => ({ vendas, valor });
const FECHADO = {
  id: 'cx-1', turnoNumero: 1, origem: 'delivery', operador: 'Bia de Teste', abertaEm: '2026-12-28T22:57:00.000Z', fechadaEm: '2026-12-29T04:54:00.000Z',
  valorAbertura: 100, valorEsperado: 600, valorInformado: 600, diferenca: 0, obs: null,
  esperadoPorForma: { dinheiro: 600 }, valoresInformados: { dinheiro: 600 }, diferencaPorForma: { dinheiro: 0 }, leitura: null, foraDoCaixa: [],
};
const RESUMO = { sessaoId: 'cx-1', total: parte(6, 11275.84), noCaixa: parte(1, 53.99), online: parte(2, 11120), onlineDasDoCaixa: 6.01, noTotem: parte(1, 28), pixTransferido: parte(0, 0), aReceber: parte(1, 33), semRegistro: parte(1, 40.85), gorjeta: 5 };
const venda = (numero, onde, plataforma, valor, formas, extra = {}) => ({ chave: numero, numero, onde, plataforma, quando: '2026-12-29T01:20:00.000Z', valor, formas, paga: 'online', online: valor, ...extra });
const VENDAS = [
  venda('#106', 'entrega', 'cardapio', 33, ['Dinheiro'], { paga: 'a_receber', online: 0 }),
  venda('#103', 'entrega', 'ifood', 11000, ['Pago online']),
  venda('#101', 'entrega', 'ifood', 60, ['Cartão', 'Dinheiro'], { paga: 'caixa', online: 6.01 }),
  venda('T-4', 'totem', null, 28, ['Cartão'], { paga: 'totem', online: 0 }),
  venda('#105', 'retirada', 'cardapio', 113.99, ['Pix']),
  // O aplicativo deu a entrega por terminada antes de a loja receber do entregador (ERR-2110).
  venda('#98', 'entrega', 'ifood', 40.85, ['Dinheiro'], { paga: 'sem_registro', online: 0 }),
];
// As sangrias e os suprimentos (`common/movimentos-do-turno.ts`), um de cada jeito de dar a permissão.
const movimento = (id, categoria, hora, valor, extra) => ({
  id, categoria, tipo: categoria === 'sangria' ? 'saida' : 'entrada', em: `2026-12-29T0${hora}:00.000Z`, valor, tipoDaSangria: null, descricao: null, quem: 'Bia de Teste', permissao: 'sem_senha', autorizadoPor: null, ...extra,
});
const MOVIMENTOS = [
  movimento('mv1', 'suprimento', '0:10', 100, { descricao: 'troco para a noite', permissao: 'senha', autorizadoPor: 'Ana Gerente de Teste' }),
  movimento('mv2', 'sangria', '1:30', 11250.5, {
    tipoDaSangria: 'Diária de entregador', descricao: 'Wellington Albuquerque Maranhão, com o combustível da segunda viagem', permissao: 'senha', autorizadoPor: 'Ana Gerente de Teste',
  }),
  movimento('mv3', 'sangria', '3:05', 40, { descricao: 'gelo' }),
  movimento('mv4', 'sangria', '4:20', 9.9, { permissao: 'sem_registro' }),
];

// ── a retirada: R$ 66,90 em itens, com R$ 6,69 de desconto ──
const FORMAS = [
  { id: 'f1', nome: 'Dinheiro', tipo: 'dinheiro', ativo: true },
  { id: 'f2', nome: 'Pix', tipo: 'pix', ativo: true },
  { id: 'f3', nome: 'Cartão de crédito', tipo: 'credito', ativo: true },
  { id: 'f4', nome: 'Cartão de débito', tipo: 'debito', ativo: true },
  { id: 'f5', nome: 'Voucher', tipo: 'vr', ativo: true },
];
const TURNO = {
  id: 'cx-9', status: 'aberta', origem: 'pdv', turnoNumero: 3, abertaEm: ha(200), operadorNome: 'Bia', horasAberto: 3, passouDoLimite: false, limiteHoras: 24,
  formasParaContar: [], recebidosOutroDia: { pedidos: 0, valor: 0 }, foraDoCaixa: [], temOQueContar: true, tiposDeSangria: [],
};
const DA_RETIRADA = {
  id: 'r1', numero: 501, displayId: '501', canal: 'cardapio', grupoCanal: 'regem', tipo: 'retirada', retiradaTipo: 'retirada', status: 'pronto', criadoEm: ha(30), clienteNome: 'Elisa Retira de Teste',
  clientePedidosCount: 2, endereco: null, observacao: null, comandaId: 'com-r1', pago: false, statusPagamento: 'na_entrega', formaPagamento: 'dinheiro', formaPagamentoLabel: 'Dinheiro', senha: 501, senhaPrefixo: 'D',
  chegada: null, avisoDoPronto: null, total: '60.21', taxaEntrega: '0.00', desconto: '6.69', descontos: [], descontoLinhas: [], pagamentos: [{ rotulo: 'Dinheiro', valor: 60.21, prepago: false }],
  naPorta: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 60.21, trocoPara: 150, bandeira: null }],
  itens: [
    { descricao: 'TRIO X-BURG (batata grande, refrigerante lata)', quantidade: 1, precoUnitario: '46.90', opcaoIds: ['o1', 'o2'] },
    { descricao: 'Milk shake', quantidade: 2, precoUnitario: '10.00' },
  ],
};

// ── as entregas que já saíram ──
const entrega = (id, numero, cliente, extra = {}) => ({
  id, numero, displayId: String(numero), canal: 'cardapio', grupoCanal: 'regem', tipo: 'delivery', status: 'despachado', criadoEm: ha(40), clienteNome: cliente, clientePedidosCount: 2,
  endereco: 'Rua das Flores, 12 — Centro', observacao: null, comandaId: `com-${id}`, pago: true, statusPagamento: 'pago', formaPagamento: 'pix', formaPagamentoLabel: 'Pix', total: '45.90', taxaEntrega: '5.00',
  desconto: '0.00', descontos: [], descontoLinhas: [], pagamentos: [], itens: [{ descricao: 'Lanche de teste', quantidade: 1, precoUnitario: 40.9 }], entregadorId: null, entregadorNome: null, ...extra,
});
const NA_RUA = () => [
  entrega('e1', 301, 'Ana em Rota de Teste', { entregadorId: 'm1', entregadorNome: 'Carlos de Teste' }),
  entrega('e2', 302, 'Bruno sem Ninguém de Teste'),
  entrega('e3', 303, 'Clara do iFood de Teste', { canal: 'ifood', logistica: { modo: 'logistica_canal', etapa: 'a_caminho' } }),
  entrega('e4', 304, 'Davi Pronto de Teste', { status: 'pronto' }),
];
const MOTOBOYS = [
  { id: 'm1', nome: 'Carlos de Teste', emRota: 1, saiuEm: ha(10) },
  { id: 'm2', nome: 'Jonas de Teste', emRota: 0, saiuEm: null },
  { id: 'm3', nome: 'Wellington Albuquerque Maranhão de Teste', emRota: 0, saiuEm: null },
];

export default async function roteiroTurnoRetiradaEntregador({ nav, base, ok, foto, larguras }) {
  const { conferir } = conferencias(ok);
  async function abrir(caminho, w, { token = GERENTE, rotas }) {
    const S = { envios: [], lidas: [] };
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript((jwt) => {
      localStorage.setItem('regen_token', jwt);
      localStorage.setItem('regem_terminal', JSON.stringify({ id: 'term-1', nome: 'Caixa 1' }));
    }, token);
    await comALojaEscolhida(ctx);
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const p = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
      const corpo = req.method() === 'GET' ? null : JSON.parse(req.postData() || '{}');
      if (corpo) S.envios.push([`${req.method()} ${p}`, corpo]);
      else S.lidas.push(p);
      const r = await rotas(`${req.method()} ${p}`, corpo);
      if (Array.isArray(r) && typeof r[1] === 'number') return responder(route, r[0], r[1]);
      if (r !== undefined) return responder(route, r);
      if (p === '/financeiro/caixa') return responder(route, TURNO);
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/financeiro/formas-pagamento') return responder(route, FORMAS);
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [] });
      if (p === '/delivery/totem/aguardando-pagamento') return responder(route, { ativo: false, pedidos: [] });
      if (p === '/tef/config') return responder(route, { ativo: false });
      if (['/unidades', '/produtos/categorias', '/delivery/entregadores', '/atendimento', '/delivery/integracoes', '/vendas/acertos', '/delivery/pedidos'].includes(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, S, erros };
  }
  const semErro = async ({ page, erros }, nome) => {
    const quebrou = (await page.getByRole('heading', { name: 'Algo deu errado' }).count()) > 0;
    ok(erros.length === 0 && !quebrou, `${nome}: sem erro (${quebrou ? 'a tela "Algo deu errado"; ' : ''}${erros.join(' | ')})`);
  };
  async function emCadaLargura(page, nome, peca, sel) {
    for (const w of larguras) {
      await page.setViewportSize({ width: w, height: w < 700 ? 820 : 900 });
      await conferir(page, `${nome} ${w}`, peca, sel);
      const partidos = await valoresPartidos(page, sel ?? '[role="dialog"]');
      ok(!partidos.length, `${nome} ${w}: nenhum valor em reais parte no meio (${partidos.join('; ')})`);
      if (w === 320 || w === 375 || w === 1280) await page.screenshot({ path: foto(`${nome}-${w}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }

  /** As sangrias e os suprimentos na gaveta do turno: o motivo, quem fez, quem deu a permissão e a soma de cada um. */
  async function sangriasDoTurno(page, gaveta, quem) {
    const parte = gaveta.getByRole('region', { name: 'Sangrias e suprimentos' });
    await parte.locator('li').first().waitFor({ timeout: 8000 });
    const linhas = (await parte.locator('li').allInnerTexts()).map(espacos);
    ok(
      linhas.length === 4 &&
        /^suprimento troco para a noite .* · feito por Bia de Teste · autorizado por Ana Gerente de Teste, com a senha R\$ 100,00$/i.test(linhas[0]) &&
        /^sangria Diária de entregador · Wellington Albuquerque Maranhão, com o combustível da segunda viagem .* · feita por Bia de Teste · autorizada por Ana Gerente de Teste, com a senha R\$ 11\.250,50$/i.test(linhas[1]) &&
        /^sangria gelo .* · feita por Bia de Teste · não pediu senha R\$ 40,00$/i.test(linhas[2]) &&
        /^sangria sem motivo escrito .* · sem registro de quem autorizou R\$ 9,90$/i.test(linhas[3]),
      `${quem}: cada sangria e suprimento com o motivo, quem fez e quem deu a permissão (${linhas.join(' | ')})`,
    );
    ok(/3 sangrias: R\$ 11\.300,40 · 1 suprimento: R\$ 100,00/.test(await texto(parte)), `${quem}: a soma das sangrias e a dos suprimentos (${await texto(parte)})`);
    return parte;
  }

  // ── TURNOS, com o presidente ────────────────────────────────────────────────────────────────────────────────────────────────
  {
    let falhas = 1;
    let semMovimentos = 1;
    const x = await abrir('/caixa/fechamentos', 1280, {
      token: PRESIDENTE,
      rotas: (r) => {
        if (r === 'GET /financeiro/caixa/fechamentos') return [{ ...FECHADO, vendasDoTurno: RESUMO }];
        if (r === 'GET /financeiro/caixa/cx-1/movimentos') return semMovimentos-- > 0 ? [{ message: 'O servidor não respondeu às sangrias.' }, 500] : { movimentos: MOVIMENTOS };
        if (r === 'GET /financeiro/caixa/cx-1/vendas') return falhas-- > 0 ? [{ message: 'O servidor não respondeu.' }, 500] : { vendas: VENDAS };
        return undefined;
      },
    });
    const { page, S } = x;
    await page.getByRole('button', { name: /Ver fechamento/ }).first().waitFor({ timeout: 20000 });
    const lista = await texto(page.locator('main'));
    ok(/ faturamento /i.test(lista) && /R\$ 11\.275,84 6 vendas/.test(lista) && /· faturamento R\$ 11\.275,84/.test(lista), `turnos: a lista do presidente traz o faturamento de cada turno e a soma (${lista.slice(0, 400)})`);
    await emCadaLargura(page, 'turnos-lista', page.locator('main'), 'main');
    ok(!S.lidas.includes('/financeiro/caixa/cx-1/vendas'), 'turnos: as vendas uma a uma só são lidas quando se pede');
    await page.getByRole('button', { name: /Ver fechamento/ }).first().click();
    const gaveta = painel(page, 'Fechamento do turno 01');
    await gaveta.waitFor({ timeout: 8000 });
    const bloco = gaveta.locator('[data-vendas-do-turno]');
    const t = await texto(bloco);
    ok(
      /Faturamento do turno R\$ 11\.275,84 6 vendas/.test(t) && /Recebido neste caixa R\$ 53,99 1 venda /.test(t) && /Pagamento online R\$ 11\.120,00 2 vendas/.test(t) && /Pago no totem R\$ 28,00 1 venda /.test(t) && !/Pix transferido/.test(t) && /Ainda a receber R\$ 33,00 1 venda /.test(t) && /Sem pagamento registrado R\$ 40,85 1 venda /.test(t),
      `turnos: o total e as partes (${t})`,
    );
    ok(/Dele, R\$ 6,01 são de vendas recebidas aqui/.test(t), `turnos: a parte online da venda recebida no caixa é dita (${t})`);
    ok(/foi concluído sem ninguém registrar como o cliente pagou/.test(t) && /O que o entregador trouxe desta venda aparece como sobra na contagem do caixa/.test(t), `turnos: a venda sem pagamento registrado explica a sobra (${t})`);
    ok(/sem os R\$ 5,00 de taxa de serviço/.test(t) && /não sai na impressão do fechamento/.test(t), 'turnos: a tela diz o que entra na conta e que não sai no papel');
    ok(/Esperado R\$ 600,00/.test(await texto(gaveta)) && /Contado R\$ 600,00/.test(await texto(gaveta)), 'turnos: o que o fechamento já mostrava continua');
    const dasSangrias = gaveta.getByRole('region', { name: 'Sangrias e suprimentos' });
    await dasSangrias.getByText('O servidor não respondeu às sangrias.').waitFor({ timeout: 8000 });
    ok(!/Nenhuma sangria/.test(await texto(dasSangrias)), 'turnos: a leitura que falhou não vira "nenhuma sangria"');
    await botao(dasSangrias, 'Tentar de novo').click();
    await emCadaLargura(page, 'turnos-sangrias', await sangriasDoTurno(page, gaveta, 'turnos'));
    await botao(bloco, 'Ver as 6 vendas').click();
    await bloco.getByText('O servidor não respondeu.').waitFor({ timeout: 8000 });
    ok(true, 'turnos: a lista que não veio diz que não veio');
    await botao(bloco, 'Tentar de novo').click();
    await bloco.getByText('#106').waitFor({ timeout: 8000 });
    const linhas = (await bloco.locator('li').allInnerTexts()).map(espacos);
    ok(linhas.length === 6 && /^Entrega #106 · Cardápio 28\/12.* · Dinheiro a receber R\$ 33,00$/.test(linhas[0]) && /^Entrega #103 · iFood .* pagamento online R\$ 11\.000,00$/.test(linhas[1]) && /^Entrega #101 · iFood .* · Cartão e Dinheiro R\$ 6,01 online R\$ 60,00$/.test(linhas[2]) && /^Totem T-4 .*Cartão pago no totem R\$ 28,00$/.test(linhas[3]) && /^Entrega #98 · iFood .* · Dinheiro sem pagamento registrado R\$ 40,85$/.test(linhas[5]), `turnos: cada venda com o número, por onde veio, a forma e o valor (${linhas.join(' | ')})`);
    await emCadaLargura(page, 'turnos-vendas', bloco);
    await bloco.getByRole('button', { name: /^Pagamento online/ }).click();
    ok((await bloco.locator('li').count()) === 3, 'turnos: a situação filtra a lista');
    await bloco.getByRole('button', { name: /^Sem pagamento registrado/ }).click();
    ok((await bloco.locator('li').count()) === 1, 'turnos: a que ficou sem pagamento registrado se acha com um toque');
    ok((await bloco.getByRole('button', { name: /^Mesa/ }).count()) === 0, 'turnos: só aparecem as situações que o turno tem');
    await semErro(x, 'turnos');
    await x.ctx.close();
  }
  {
    // O gerente: o servidor não manda o campo, e a tela não abre espaço para ele.
    const x = await abrir('/caixa/fechamentos', 1280, { rotas: (r) => (r === 'GET /financeiro/caixa/fechamentos' ? [FECHADO] : r === 'GET /financeiro/caixa/cx-1/movimentos' ? { movimentos: MOVIMENTOS } : undefined) });
    const { page, S } = x;
    await page.getByRole('button', { name: /Ver fechamento/ }).first().click({ timeout: 20000 });
    await painel(page, 'Fechamento do turno 01').waitFor({ timeout: 8000 });
    await sangriasDoTurno(page, painel(page, 'Fechamento do turno 01'), 'turnos, gerente');
    ok(!/faturamento/i.test(await texto(page.locator('body'))) && (await page.locator('[data-vendas-do-turno]').count()) === 0, 'turnos, gerente: nenhum faturamento na lista nem na gaveta');
    ok(!S.lidas.some((p) => p.endsWith('/vendas')), 'turnos, gerente: a tela não pede as vendas');
    await semErro(x, 'turnos do gerente');
    await x.ctx.close();
  }

  // ── RETIRADA: as opções do balcão ───────────────────────────────────────────────────────────────────────────────────────────
  const abrirRetirada = async () => {
    const x = await abrir('/pdv/retirada', 1280, {
      rotas: (r) => {
        if (r === 'GET /delivery/retirada') return { pedidos: [DA_RETIRADA], origensEmUso: { regem: true }, cheguei: { ativo: false, deNovoMin: 5 }, fusosDasLojas: { u1: 'America/Sao_Paulo' } };
        if (r === 'POST /delivery/pedidos/r1/entregar') return { ...DA_RETIRADA, status: 'concluido', pago: true };
        return undefined;
      },
    });
    await botao(x.page, 'Cobrar e entregar').first().click({ timeout: 20000 });
    x.titulo = x.page.getByText(/^Cobrar retirada #501/).first();
    await x.titulo.waitFor({ timeout: 8000 });
    x.janela = x.page.locator('.fixed.inset-0').filter({ has: x.titulo }).last();
    x.confirma = botao(x.janela, 'Receber e entregar');
    x.enviado = () => x.S.envios.filter(([r]) => r === 'POST /delivery/pedidos/r1/entregar').map(([, c]) => c);
    return x;
  };
  {
    const x = await abrirRetirada();
    const { page, janela, confirma } = x;
    const nomes = (await janela.getByRole('group', { name: 'Forma recebida' }).getByRole('button').allInnerTexts()).map(espacos);
    ok(isDeepStrictEqual(nomes, ['Dinheiro', 'Pix', 'Cartão de crédito', 'Cartão de débito', 'Voucher', 'Dividir conta']), `retirada: as formas do balcão e o "Dividir conta" (${nomes.join(', ')})`);
    ok(/No pedido: Dinheiro, troco para R\$ 150,00/.test(await texto(janela)) && /Total a receber R\$ 60,21/.test(await texto(janela)), 'retirada: o que o cliente disse no pedido e o total');
    const notas = (await janela.getByRole('group', { name: 'Dinheiro recebido' }).getByRole('button').allInnerTexts()).map(espacos);
    ok(isDeepStrictEqual(notas, ['R$ 65,00', 'R$ 70,00', 'R$ 80,00', 'R$ 100,00', 'R$ 150,00']), `retirada: as notas de sempre e a que o cliente disse no pedido (${notas.join(', ')})`);
    const recebido = janela.getByLabel('Valor recebido em dinheiro');
    ok((await recebido.inputValue()) === '' && (await confirma.isEnabled()), 'retirada: em branco é o valor certo, sem obrigar a digitar');
    await recebido.fill('5000');
    ok((await confirma.isDisabled()) && /Faltam R\$ 10,21\./.test(await texto(janela)), `retirada: dinheiro a menos segura o botão (${await texto(janela)})`);
    await botao(janela, 'R$ 100,00').click();
    ok((await recebido.inputValue()) === '100,00' && /Troco R\$ 39,79/.test(await texto(janela.locator('[data-total-a-receber]'))), 'retirada: a nota sugerida preenche o recebido e mostra o troco');
    await emCadaLargura(page, 'retirada-dinheiro', x.titulo, '.fixed.inset-0');
    await confirma.click();
    ok(await avisou(page, 'Cobrado e entregue. Valor no seu caixa. Troco: R$ 39,79.'), 'retirada: o aviso repete o troco');
    ok(isDeepStrictEqual(x.enviado(), [{ forma: 'dinheiro' }]), `retirada: vai a forma; o valor é o do pedido (${JSON.stringify(x.enviado())})`);
    await semErro(x, 'retirada em dinheiro');
    await x.ctx.close();
  }
  {
    const x = await abrirRetirada();
    const { page } = x;
    await botao(x.janela, 'Dividir conta').click();
    const divide = painel(page, 'Dividir conta');
    await divide.waitFor({ timeout: 8000 });
    await emCadaLargura(page, 'retirada-dividir-pessoas', divide);
    await botao(divide, 'Voltar ao pedido').click();
    ok((await sumiu(divide)) && (await x.titulo.isVisible()), 'dividir: "Voltar ao pedido" devolve a janela de receber');
    await botao(x.janela, 'Dividir conta').click();
    await botao(divide, 'Por item').click();
    const itens = await texto(divide);
    ok(/1× TRIO X-BURG R\$ 42,21/.test(itens) && /2× Milk shake R\$ 18,00/.test(itens), `dividir: cada item com o desconto do pedido já dentro (${itens})`);
    await divide.getByRole('group', { name: 'Quem paga 1× TRIO X-BURG' }).getByRole('button', { name: 'P1' }).click();
    await divide.getByRole('group', { name: 'Quem paga 2× Milk shake' }).getByRole('button', { name: 'P2' }).click();
    await divide.getByLabel('Forma de pagamento da pessoa 1').selectOption({ label: 'Cartão de crédito' });
    await divide.getByLabel('Forma de pagamento da pessoa 2').selectOption({ label: 'Dinheiro' });
    await divide.getByLabel('Valor recebido em dinheiro').fill('2000');
    ok(/troco R\$ 2,00/.test(await texto(divide)), 'dividir: o troco é da parte em dinheiro');
    await emCadaLargura(page, 'retirada-dividir-item', divide);
    await botao(divide, 'Receber R$ 60,21').click();
    ok(await avisou(page, 'Cobrado e entregue. Valor no seu caixa.'), 'dividir: recebido e entregue');
    ok(isDeepStrictEqual(x.enviado(), [{ pagamentos: [{ forma: 'Cartão de crédito', valor: 42.21 }, { forma: 'dinheiro', valor: 18 }] }]), `dividir: cada pessoa com a forma e o valor, fechando o total (${JSON.stringify(x.enviado())})`);
    await semErro(x, 'retirada dividida');
    await x.ctx.close();
  }

  // ── PAINEL: trocar o entregador do pedido que já saiu ───────────────────────────────────────────────────────────────────────
  {
    const pedidos = NA_RUA();
    let lerFalha = 0; // armada logo antes do clique: o Painel também lê esta lista ao abrir (as ofertas ao MEI)
    let recusar = false;
    const x = await abrir('/delivery', 1280, {
      rotas: (r, corpo) => {
        if (r === 'GET /delivery/pedidos') return pedidos;
        if (r === 'GET /delivery/entregadores-para-despacho') return lerFalha-- > 0 ? [{ message: 'Sem resposta do servidor.' }, 500] : MOTOBOYS;
        const troca = r.match(/^POST \/delivery\/pedidos\/(\w+)\/trocar-entregador$/);
        if (!troca) return undefined;
        if (recusar) return [{ message: 'O pedido já está com Jonas de Teste. Atualize a tela.' }, 409];
        const p = pedidos.find((y) => y.id === troca[1]);
        const m = MOTOBOYS.find((y) => y.id === corpo.entregadorId);
        Object.assign(p, { entregadorId: m.id, entregadorNome: m.nome });
        return { ok: true, entregadorNome: m.nome };
      },
    });
    const { page, S } = x;
    const escolher = async (cliente) => {
      const nome = page.getByText(cliente).locator('visible=true').first();
      await nome.waitFor({ timeout: 20000 });
      await nome.click();
    };
    const trocar = page.getByRole('button', { name: /^(Trocar entregador|Informar quem levou)$/ });
    await escolher('Davi Pronto de Teste');
    ok((await trocar.count()) === 0, 'painel: o pedido que não saiu escolhe quem leva no despacho, não aqui');
    await escolher('Clara do iFood de Teste');
    ok((await trocar.count()) === 0, 'painel: o pedido que o entregador da plataforma leva não troca');
    await escolher('Ana em Rota de Teste');
    lerFalha = 1;
    await botao(page, 'Trocar entregador').click();
    const janela = painel(page, 'Trocar o entregador do #301');
    await janela.getByText('Sem resposta do servidor.').waitFor({ timeout: 8000 });
    ok(!/Nenhum outro entregador/.test(await texto(janela)), 'painel: a lista que não veio não vira "nenhum entregador"');
    await botao(janela, 'Tentar de novo').click();
    await janela.getByLabel('Jonas de Teste').waitFor({ timeout: 8000 });
    const t = await texto(janela);
    ok(/O #301 saiu com Carlos de Teste\./.test(t) && (await janela.getByRole('radio').count()) === 2 && (await janela.getByRole('radio', { checked: true }).count()) === 0, `painel: diz com quem saiu, oferece os outros e nada vem marcado (${t})`);
    ok(await botao(janela, 'Escolha quem levou').isDisabled(), 'painel: sem escolher, o botão espera');
    await emCadaLargura(page, 'trocar-entregador', janela);
    recusar = true;
    await janela.getByLabel('Jonas de Teste').check();
    await botao(janela, 'Passar para Jonas de Teste').click();
    await janela.getByText('O pedido já está com Jonas de Teste. Atualize a tela.').waitFor({ timeout: 8000 });
    ok(true, 'painel: a troca que outra pessoa já fez aparece com o motivo');
    recusar = false;
    await botao(janela, 'Passar para Jonas de Teste').click();
    ok(await avisou(page, '#301 agora está com Jonas de Teste.'), 'painel: o aviso diz com quem ficou');
    ok(await sumiu(janela), 'painel: a janela fecha');
    await page.getByText('🛵 Jonas de Teste').first().waitFor({ timeout: 8000 });
    await escolher('Bruno sem Ninguém de Teste');
    await botao(page, 'Informar quem levou').click();
    const quem = painel(page, 'Quem levou o #302?');
    await quem.getByLabel('Carlos de Teste').check();
    await botao(quem, 'Passar para Carlos de Teste').click();
    ok(await avisou(page, '#302 agora está com Carlos de Teste.'), 'painel: o pedido que saiu sem ninguém ganha quem levou');
    const idos = S.envios.filter(([r]) => r.endsWith('/trocar-entregador')).map(([r, c]) => [r.split('/')[3], c]);
    ok(
      isDeepStrictEqual(idos, [['e1', { entregadorId: 'm2', de: 'm1' }], ['e1', { entregadorId: 'm2', de: 'm1' }], ['e2', { entregadorId: 'm1', de: null }]]),
      `painel: cada troca vai com quem a tela mostrava (${JSON.stringify(idos)})`,
    );
    await semErro(x, 'painel');
    await x.ctx.close();
  }
}
