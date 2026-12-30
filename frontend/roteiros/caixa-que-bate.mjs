// Roteiro de tela do CAIXA QUE BATE E DO PIX TRANSFERIDO (pedido do dono, 27/12/2026; protótipo `mockups/regem-caixa-que-bate.html`).
// A API simulada, com o corpo do servidor. Confere:
//  • Fechar turno: "Um total só" × cada forma separada, o computador lembra; o Cartão que já é o total da maquininha (a pergunta e as três
//    respostas); a venda registrada numa forma e paga na outra; o Pix transferido, que não se conta;
//  • "O caixa bateu" pela soma de tudo, a conta do turno e a pergunta do zero em tudo (FT-7 a FT-9);
//  • Relatórios › Turnos: a leitura do turno antigo e o que ficou fora do caixa;
//  • Painel do Delivery: "Finalizar e pagar" abre com a forma DO PEDIDO, e o próximo da fila abre com a dele (ERR-2061);
//  • Retirada, balcão (uma forma e a conta dividida), mesas e comandas: o Pix transferido só passa com a conferência;
//  • Formas de pagamento: a lista do dono, com cada resposta e a que mudou no meio; a forma nova;
//  • cada janela aberta nas larguras: nada rola para o lado, nenhum texto vaza nem fica esmagado (V45).
import { isDeepStrictEqual } from 'node:util';
import { comALojaEscolhida, responder, tokenFalso, umaLinha } from './comum.mjs';
import { ate, avisou, botao, conferencias, espacos, painel, semAvisos, sumiu, valoresPartidos } from './medidas.mjs';

const PERM = { delivery: { ver: true, editar: true }, pedidos: { ver: true }, pdv: true, mesas: { ver: true, editar: true }, financeiro: { ver: true, editar: true } };
const GERENTE = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: PERM });
const PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: PERM });
const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();

const CHAVE = '(21) 90000-0000';
const FORMAS = [
  { id: 'f1', nome: 'Dinheiro', tipo: 'dinheiro', ativo: true },
  { id: 'f2', nome: 'Pix', tipo: 'pix', ativo: true },
  { id: 'f3', nome: 'Cartão de crédito', tipo: 'credito', ativo: true },
  { id: 'f4', nome: 'Cartão de débito', tipo: 'debito', ativo: true },
  { id: 'f5', nome: 'Voucher', tipo: 'vr', ativo: true },
  { id: 'f6', nome: 'Pix transferido', tipo: 'pix_transferido', ativo: true, obs: CHAVE },
];

// ── o turno ──
const CONTAR = [
  { chave: 'dinheiro', rotulo: 'Dinheiro na gaveta', naMaquininha: false },
  { chave: 'cartao', rotulo: 'Cartão (terminal)', naMaquininha: true },
  { chave: 'pix', rotulo: 'Pix', naMaquininha: true },
  { chave: 'voucher', rotulo: 'Voucher', naMaquininha: true },
];
const TURNO = {
  id: 'cx-1', status: 'aberta', origem: 'pdv', turnoNumero: 7, abertaEm: ha(300), operadorNome: 'Bia', horasAberto: 5, passouDoLimite: false, limiteHoras: 24,
  formasParaContar: CONTAR, recebidosOutroDia: { pedidos: 0, valor: 0 }, foraDoCaixa: [{ chave: 'pix_transferido', rotulo: 'Pix transferido', vendas: 3, valor: null }],
  temOQueContar: true, tiposDeSangria: [],
};
const FORA = [{ chave: 'pix_transferido', rotulo: 'Pix transferido', vendas: 3, valor: 96.5 }];
/** O fechamento como o servidor o devolve: dinheiro esperado 550, maquininha 700 (cartão 200, Pix 450, voucher 50). */
function fechamento(corpo) {
  const esperado = corpo.maquininhaJunta ? { dinheiro: 550, maquininha: 700 } : { dinheiro: 550, cartao: 200, pix: 450, voucher: 50 };
  const contado = Object.fromEntries(Object.keys(esperado).map((k) => [k, corpo.valoresInformados[k] ?? null]));
  const dif = Object.fromEntries(Object.entries(contado).map(([k, v]) => [k, v === null ? null : v - esperado[k]]));
  const contadas = Object.keys(contado).filter((k) => contado[k] !== null);
  const soma = (o) => contadas.reduce((s, k) => s + o[k], 0);
  return {
    esperadoPorForma: esperado, informadoPorForma: contado, diferencaPorForma: dif, esperado: 1250, esperadoContado: soma(esperado), informado: soma(contado), diferenca: soma(dif),
    alertou: false, limite: 20, naoConferidas: Object.keys(contado).filter((k) => contado[k] === null).map((k) => ({ chave: k, rotulo: { dinheiro: 'Dinheiro', cartao: 'Cartão', pix: 'Pix', voucher: 'Voucher', maquininha: 'Maquininha' }[k], esperado: esperado[k] })),
    trocaEntreFormas: corpo.maquininhaJunta && dif.dinheiro < 0 && dif.maquininha > 0 ? { registradoEm: 'Dinheiro', pagoEm: 'Maquininha', valor: Math.min(-dif.dinheiro, dif.maquininha) } : null,
    conta: { abertura: 100, vendas: 1220, suprimentos: 50, sangrias: -120, outrasSaidas: 0 },
    foraDoCaixa: FORA, recebidosOutroDia: { pedidos: 0, valor: 0 }, comprovante: { enfileirados: 1, aviso: null },
  };
}
/** Um turno fechado antes desta frente: 750 no Cartão, com o Pix e o voucher em branco. */
const ANTIGO = {
  id: 'cx-antigo', turnoNumero: 4, origem: 'pdv', operador: 'Operador de teste', abertaEm: '2026-12-26T22:00:00.000Z', fechadaEm: '2026-12-27T08:50:00.000Z',
  valorAbertura: 100, valorEsperado: 550, valorInformado: 500, diferenca: 500, obs: null,
  esperadoPorForma: { dinheiro: 550, cartao: 200, pix: 450, voucher: 50 }, valoresInformados: { dinheiro: 500, cartao: 750, pix: null, voucher: null },
  diferencaPorForma: { dinheiro: -50, cartao: 550, pix: null, voucher: null },
  leitura: { juntas: ['Cartão', 'Pix', 'voucher'], contado: 750, esperadoSoCartao: 200, esperadoJunto: 700, diferenca: 0, diferencaDaMaquininha: 50, diferencaDasOutras: -50 },
  foraDoCaixa: FORA,
};

// ── os pedidos ──
const pedido = (id, numero, cliente, total, naPorta, extra = {}) => ({
  id, numero, displayId: String(numero), canal: 'cardapio', grupoCanal: 'regem', tipo: 'delivery', status: 'entregue', criadoEm: ha(50), clienteNome: cliente, clientePedidosCount: 2,
  endereco: 'Rua das Flores, 12 — Centro', observacao: null, comandaId: `com-${id}`, pago: false, statusPagamento: 'na_entrega', formaPagamento: naPorta?.[0]?.grupo ?? 'a_combinar',
  formaPagamentoLabel: naPorta?.[0]?.rotulo ?? 'A combinar', total: total.toFixed(2), taxaEntrega: '0.00', desconto: '0.00', descontos: [], descontoLinhas: [],
  pagamentos: (naPorta ?? []).map((p) => ({ rotulo: p.rotulo, valor: p.valor, prepago: false })), naPorta,
  itens: [{ descricao: 'Lanche de teste', quantidade: 1, precoUnitario: total, complementos: [] }], ...extra,
});
const parte = (grupo, rotulo, valor, extra = {}) => ({ grupo, rotulo, valor, trocoPara: null, bandeira: null, ...extra });
const DO_PAINEL = [
  pedido('d1', 401, 'Ana Débito de Teste', 45.9, [parte('debito', 'Cartão de débito', 45.9, { bandeira: 'Visa' })]),
  pedido('d2', 402, 'Bruno Pix de Teste', 30, [parte('pix', 'Pix', 30)]),
  pedido('d3', 403, 'Clara Cartão de Teste', 52, [parte('cartao', 'Cartão', 52)]),
  pedido('d4', 404, 'Davi Dinheiro de Teste', 38.5, [parte('dinheiro', 'Dinheiro', 38.5, { trocoPara: 50 })]),
];
const DA_RETIRADA = [
  pedido('r1', 501, 'Elisa Retira de Teste', 27, [parte('pix', 'Pix', 27)], { tipo: 'retirada', retiradaTipo: 'retirada', status: 'pronto', senha: 501, senhaPrefixo: 'D', chegada: null, endereco: null }),
];

// ── o balcão, as mesas e as comandas ──
const PRODUTOS = [{ id: 'p1', nome: 'Lanche de teste', precoVenda: '40.00', ativo: true, categoriaId: 'c1', codigoPdv: '1' }];
const COMANDA = { id: 'c-1', mesa: '12', cliente: null, total: '40.00', itens: [{ id: 'i1', descricao: 'Lanche de teste', quantidade: '1', precoUnitario: '40.00' }] };
const MESA = { id: 'm-1', numero: '12', modo: 'comandas', status: 'ocupada', total: '40.00', comandas: [{ ...COMANDA, identificador: 'Fábio de Teste' }] };

// ── a lista do dono ──
const pix = (id, valorCentavos, onde, situacao, extra = {}) => ({
  id, em: ha(200), valorCentavos, onde, loja: 'Loja de teste', cliente: 'Gina de Teste', recebidoPor: 'Bia', donoConfirmouNaHora: false, situacao,
  grupo: situacao === 'esperando' || situacao === 'devolver' ? 'esperando' : situacao === 'nao_caiu' ? 'nao_caiu' : 'confirmado', respondidoEm: null, versao: 1, ...extra,
});
const DO_DONO = () => [
  pix('x1', 4250, 'Balcão', 'esperando'),
  pix('x2', 1123456789, 'Delivery #401', 'esperando', { cliente: null }),
  pix('x3', 2700, 'Retirada #501', 'devolver'),
  pix('x4', 3890, 'Mesa 12', 'confirmado', { donoConfirmouNaHora: true }),
  pix('x5', 5100, 'Balcão', 'nao_caiu', { respondidoEm: ha(60) }),
];

const inteiro = (t) => new RegExp(`^${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s')}$`);
const texto = async (loc) => espacos(await loc.innerText().catch(() => ''));

export default async function roteiroCaixaQueBate({ nav, base, ok, foto, larguras }) {
  const { conferir } = conferencias(ok);

  /** `S.envios`: cada gravação, `[método e caminho, corpo]`. `rotas`: as respostas a mais (devolve o corpo, ou `[corpo, situação]`). */
  async function abrir(caminho, w, { token = GERENTE, rotas = () => undefined, guardado = {} } = {}) {
    const S = { envios: [] };
    const ctx = await nav.newContext({ viewport: { width: w, height: 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo' });
    await ctx.addInitScript(
      ([jwt, outros]) => {
        localStorage.setItem('regen_token', jwt);
        localStorage.setItem('regem_terminal', JSON.stringify({ id: 'term-1', nome: 'Caixa 1' }));
        for (const [k, v] of Object.entries(outros)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
      },
      [token, guardado],
    );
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
      const resposta = await rotas(`${req.method()} ${p}`, corpo);
      if (Array.isArray(resposta) && typeof resposta[1] === 'number') return responder(route, resposta[0], resposta[1]);
      if (resposta !== undefined) return responder(route, resposta);
      if (p === '/financeiro/caixa') return responder(route, TURNO);
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/financeiro/formas-pagamento') return responder(route, FORMAS);
      if (p === '/delivery/retirada') return responder(route, { pedidos: [], origensEmUso: { regem: true } });
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [] });
      if (p === '/delivery/totem/aguardando-pagamento') return responder(route, { ativo: false, pedidos: [] });
      if (p === '/tef/config') return responder(route, { ativo: false });
      if (['/produtos/categorias', '/delivery/entregadores', '/atendimento', '/delivery/integracoes', '/vendas/acertos', '/delivery/pedidos'].includes(p)) return responder(route, []);
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, S, erros };
  }
  const envios = (S, rota) => S.envios.filter(([r]) => r === rota).map(([, c]) => c);
  const semErro = async ({ page, erros }, nome) => {
    const quebrou = (await page.getByRole('heading', { name: 'Algo deu errado' }).count()) > 0;
    ok(erros.length === 0 && !quebrou, `${nome}: sem erro (${quebrou ? 'a tela "Algo deu errado"; ' : ''}${erros.join(' | ')})`);
  };
  /** A mesma peça aberta em cada largura: muda o tamanho da janela, sem reabrir. */
  async function emCadaLargura(page, nome, peca, sel) {
    for (const w of larguras) {
      await page.setViewportSize({ width: w, height: w < 700 ? 820 : 900 });
      await conferir(page, `${nome} ${w}`, peca, sel);
      const partidos = await valoresPartidos(page, sel ?? '[role="dialog"], .fixed.inset-0');
      ok(!partidos.length, `${nome} ${w}: nenhum valor em reais parte no meio (${partidos.join('; ')})`);
      if (w === 320 || w === 375 || w === 1280) await page.screenshot({ path: foto(`${nome.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-${w}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
  }
  const marcado = async (loc) => (await loc.getAttribute('aria-pressed')) === 'true';
  /** A conferência do Pix transferido: nada marcado segura o botão, com o que falta escrito. */
  async function conferirPix(janela, confirma, nome, dono = 'Ainda não respondeu') {
    ok(await janela.getByText(CHAVE).isVisible(), `${nome}: a chave do dono aparece para quem atende`);
    ok((await confirma.isDisabled()) && (await janela.getByText('Olhe o comprovante no celular do cliente para continuar.').isVisible()), `${nome}: sem olhar o comprovante, o botão espera e a tela diz por quê`);
    await janela.getByLabel('Vi o comprovante no celular do cliente').check();
    ok((await confirma.isDisabled()) && (await janela.getByText('Diga se o dono confirmou que caiu na conta.').isVisible()), `${nome}: falta dizer se o dono confirmou`);
    await janela.getByLabel(dono).check();
    ok(await confirma.isEnabled(), `${nome}: com a conferência inteira, o botão libera`);
  }

  // ── FECHAR O TURNO ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  const doTurno = (rota, corpo) => (rota === 'POST /financeiro/caixa/fechar' ? fechamento(corpo) : undefined);
  const contagem = '.fixed.inset-0';
  const encerrado = (page) => page.getByRole('heading', { name: 'Turno 07 encerrado' });
  async function abrirContagem(opcoes = {}) {
    const x = await abrir('/pdv/retirada', 1280, { rotas: doTurno, ...opcoes });
    await botao(x.page, 'Fechar turno').first().click({ timeout: 20000 });
    await x.page.getByRole('heading', { name: 'Fechar turno 07' }).waitFor({ timeout: 8000 });
    x.janela = x.page.locator(contagem).last();
    x.campo = (nome) => x.janela.getByLabel(nome, { exact: true });
    x.fechar = () => x.janela.getByRole('button', { name: 'Fechar turno', exact: true }).click();
    return x;
  }
  {
    const x = await abrirContagem();
    const { page, S, janela, campo } = x;
    ok(await marcado(botao(janela, 'Um total só')), 'contagem: começa em "Um total só", como a maquininha mostra');
    ok((await campo('Total da maquininha').count()) === 1 && (await campo('Cartão (terminal)').count()) === 0, 'contagem: um campo para a maquininha inteira');
    ok(await janela.getByText('Cartão, Pix e Voucher juntos.').isVisible(), 'contagem: o campo diz o que soma');
    const fora = await texto(janela.locator('[data-fora-do-caixa]'));
    ok(/^Pix transferido neste turno: 3 vendas\. Foi direto para a conta do dono e não entra na contagem\.$/.test(fora), `contagem: o Pix transferido não se conta, sem mostrar o valor (${fora})`);
    ok(!/R\$/.test(await texto(janela)), 'contagem: cega, nenhum valor em reais na tela');
    await emCadaLargura(page, 'contagem', page.getByRole('heading', { name: 'Fechar turno 07' }), contagem);
    await campo('Dinheiro na gaveta').fill('500');
    await campo('Total da maquininha').fill('750');
    await x.fechar();
    await encerrado(page).waitFor({ timeout: 8000 });
    const corpo = envios(S, 'POST /financeiro/caixa/fechar')[0];
    ok(corpo?.maquininhaJunta === true && isDeepStrictEqual(corpo.valoresInformados, { dinheiro: 500, maquininha: 750 }) && !('fecharSemContar' in corpo), `contagem: vai o total da maquininha, e nada fica sem contar (${JSON.stringify(corpo)})`);
    const linha = await texto(janela.locator('li[data-forma="maquininha"]'));
    ok(/^Maquininha \+R\$ 50,00 Cartão, Pix e Voucher contado R\$ 750,00 · esperado R\$ 700,00$/.test(linha), `resultado: a maquininha numa linha só (${linha})`);
    const troca = await texto(janela.locator('[data-troca-entre-formas]'));
    ok(troca === 'R$ 50,00 parecem ter sido registrados em Dinheiro e pagos na maquininha. Não muda o total.', `resultado: a venda registrada numa forma e paga na outra (${troca})`);
    const bateu = await texto(janela.locator('[data-resultado-do-turno]'));
    ok(bateu === 'O caixa bateu', `resultado: a soma decide, mesmo com o dinheiro em −50 e a maquininha em +50 (${bateu})`);
    const conta = await texto(janela.locator('[data-conta-do-turno]'));
    ok(
      conta === 'Troco da abertura R$ 100,00 Vendas do turno R$ 1.220,00 Suprimentos +R$ 50,00 Sangrias -R$ 120,00 Tinha de ter R$ 1.250,00 Foi contado R$ 1.250,00',
      `resultado: a abertura, as vendas, o suprimento e a sangria até o que foi contado (${conta})`,
    );
    const foraNoFim = await texto(janela.locator('[data-fora-do-caixa]'));
    ok(foraNoFim === 'Fora do caixa: Pix transferido, R$ 96,50 em 3 vendas.', `resultado: o que ficou fora do caixa (${foraNoFim})`);
    await emCadaLargura(page, 'resultado', encerrado(page), contagem);
    await semErro(x, 'contagem junta');
    await x.ctx.close();
  }
  {
    // Contando separado, só o Cartão preenchido: a pergunta, sem mostrar o esperado.
    const x = await abrirContagem();
    const { page, S, janela, campo } = x;
    await botao(janela, 'Cartão, Pix e Voucher separados').click();
    ok((await campo('Total da maquininha').count()) === 0 && (await campo('Pix').count()) === 1 && (await campo('Voucher').count()) === 1, 'separado: um campo para cada forma');
    await campo('Dinheiro na gaveta').fill('500');
    await campo('Cartão (terminal)').fill('750');
    await x.fechar();
    const pergunta = janela.getByRole('group', { name: 'O valor de Cartão já tem Pix e Voucher juntos?' });
    await pergunta.waitFor({ timeout: 6000 }).catch(() => {});
    ok((await pergunta.isVisible()) && envios(S, 'POST /financeiro/caixa/fechar').length === 0, 'separado: com só o Cartão preenchido, a tela pergunta antes de fechar');
    ok(!/R\$/.test(await texto(pergunta)), 'separado: a pergunta não mostra o esperado');
    await emCadaLargura(page, 'pergunta-do-cartao', pergunta, contagem);
    await botao(pergunta, 'Não, vou contar').click();
    ok((await sumiu(pergunta)) && envios(S, 'POST /financeiro/caixa/fechar').length === 0, 'separado: "Não, vou contar" volta para os campos');
    await x.fechar();
    await botao(pergunta, 'Sim, é o total da maquininha').click();
    await encerrado(page).waitFor({ timeout: 8000 });
    const corpo = envios(S, 'POST /financeiro/caixa/fechar')[0];
    ok(corpo?.maquininhaJunta === true && isDeepStrictEqual(corpo.valoresInformados, { dinheiro: 500, maquininha: 750 }), `separado: "Sim" fecha com o total da maquininha (${JSON.stringify(corpo?.valoresInformados)})`);
    ok((await page.evaluate(() => localStorage.getItem('regem_contagem_da_maquininha'))) === 'junto', 'separado: o computador passa a abrir no total só');
    await semErro(x, 'pergunta do Cartão');
    await x.ctx.close();
  }
  {
    // O computador que conta separado continua assim; fechar sem contar é escolha dita.
    const x = await abrirContagem({ guardado: { regem_contagem_da_maquininha: 'separado' } });
    const { page, S, janela, campo } = x;
    ok(await marcado(botao(janela, 'Cartão, Pix e Voucher separados')), 'lembrado: abre no jeito da última vez');
    await campo('Dinheiro na gaveta').fill('550');
    await campo('Cartão (terminal)').fill('200');
    await x.fechar();
    await botao(janela, 'Fechar sem contar Pix e Voucher').click();
    await encerrado(page).waitFor({ timeout: 8000 });
    const corpo = envios(S, 'POST /financeiro/caixa/fechar')[0];
    ok(
      !('maquininhaJunta' in corpo) && isDeepStrictEqual(corpo.valoresInformados, { dinheiro: 550, cartao: 200, pix: null, voucher: null }) && isDeepStrictEqual(corpo.fecharSemContar, ['pix', 'voucher']),
      `lembrado: o que não foi contado vai dito, nunca como zero (${JSON.stringify(corpo)})`,
    );
    ok(await janela.getByText('Ficou sem contar: Pix e Voucher').isVisible(), 'lembrado: o resultado diz o que ficou sem contar');
    ok((await texto(janela.locator('[data-resultado-do-turno]'))) === 'O que foi contado bateu', 'lembrado: com forma sem contar, a tela não diz que o caixa inteiro bateu');
    ok(/Sem contar: Pix e Voucher R\$ 500,00 Foi contado R\$ 750,00$/.test(await texto(janela.locator('[data-conta-do-turno]'))), 'lembrado: a conta mostra quanto falta contar');
    await semErro(x, 'fechar sem contar');
    await x.ctx.close();
  }

  {
    // Zero em tudo num turno que tem o que contar (FT-9): a pergunta antes de gravar a falta do turno inteiro.
    const x = await abrirContagem();
    const { page, S, janela, campo } = x;
    const zerar = async () => {
      await campo('Dinheiro na gaveta').fill('0');
      await campo('Total da maquininha').fill('0');
      await x.fechar();
    };
    await zerar();
    const pergunta = janela.getByRole('group', { name: 'Zero em tudo. O turno foi contado?' });
    ok((await ate(() => pergunta.isVisible())) && envios(S, 'POST /financeiro/caixa/fechar').length === 0, 'zero em tudo: a tela pergunta antes de fechar');
    ok(!/R\$/.test(await texto(pergunta)), 'zero em tudo: a pergunta não mostra o esperado');
    await emCadaLargura(page, 'zero-em-tudo', pergunta, contagem);
    await botao(pergunta, 'Voltar e contar').click();
    ok(await sumiu(pergunta), 'zero em tudo: "Voltar e contar" volta para os campos');
    await x.fechar();
    await botao(pergunta, 'Fechar sem contar').click();
    await encerrado(page).waitFor({ timeout: 8000 });
    const corpo = envios(S, 'POST /financeiro/caixa/fechar')[0];
    ok(isDeepStrictEqual(corpo?.valoresInformados, { dinheiro: null, maquininha: null }) && isDeepStrictEqual(corpo.fecharSemContar, ['dinheiro', 'maquininha']), `zero em tudo: "Fechar sem contar" vai como não contado, nunca como zero (${JSON.stringify(corpo)})`);
    ok((await texto(janela.locator('[data-resultado-do-turno]'))) === 'Nada foi contado', 'zero em tudo: o resultado não inventa uma falta');
    await semErro(x, 'zero em tudo');
    await x.ctx.close();
  }
  {
    const x = await abrirContagem();
    const { page, S, janela, campo } = x;
    await campo('Dinheiro na gaveta').fill('0');
    await campo('Total da maquininha').fill('0');
    await x.fechar();
    await botao(janela, 'É zero mesmo').click();
    await encerrado(page).waitFor({ timeout: 8000 });
    ok(isDeepStrictEqual(envios(S, 'POST /financeiro/caixa/fechar')[0]?.valoresInformados, { dinheiro: 0, maquininha: 0 }), 'zero mesmo: o zero contado vai como zero');
    ok((await texto(janela.locator('[data-resultado-do-turno]'))).startsWith('Faltaram R$ 1.250,00'), 'zero mesmo: aí sim é falta');
    await semErro(x, 'zero mesmo');
    await x.ctx.close();
  }

  // ── TURNOS: a leitura do que já foi fechado ─────────────────────────────────────────────────────────────────────────────────
  {
    const x = await abrir('/caixa/fechamentos', 1280, { rotas: (r) => (r === 'GET /financeiro/caixa/fechamentos' ? [ANTIGO] : undefined) });
    const { page } = x;
    await page.getByRole('button', { name: /Ver fechamento/ }).first().click({ timeout: 20000 });
    const gaveta = painel(page, 'Fechamento do turno 04');
    await gaveta.waitFor({ timeout: 8000 });
    const leitura = await texto(gaveta.locator('[data-leitura]'));
    ok(
      leitura.includes('O Cartão contado parece ser o total da maquininha') &&
        leitura.includes('R$ 750,00 está mais perto de Cartão, Pix e Voucher juntos (R$ 700,00) do que só do Cartão (R$ 200,00). Lendo assim, o turno bate: faltam R$ 50,00 no dinheiro e sobram R$ 50,00 na maquininha.') &&
        leitura.includes('O que ficou gravado no fechamento não muda.'),
      `turnos: a leitura do fechamento antigo (${leitura})`,
    );
    ok(/Pix transferido direto na conta do dono R\$ 96,50 em 3 vendas/.test(await texto(gaveta.locator('[data-fora-do-caixa]'))), 'turnos: o que ficou fora do caixa');
    await emCadaLargura(page, 'turnos-gaveta', gaveta);
    await semErro(x, 'turnos');
    await x.ctx.close();
  }

  // ── FINALIZAR E PAGAR: cada pedido com a forma dele ─────────────────────────────────────────────────────────────────────────
  {
    const saiu = new Set();
    const x = await abrir('/delivery', 1280, {
      rotas: (r, corpo) => {
        if (r === 'GET /delivery/pedidos') return DO_PAINEL.filter((p) => !saiu.has(p.id));
        const fim = r.match(/^POST \/delivery\/pedidos\/(\w+)\/finalizar$/);
        if (!fim) return undefined;
        const dele = DO_PAINEL.find((p) => p.id === fim[1]);
        if (!corpo.forma && !corpo.pagamentos) return { ...dele, precisaConferencia: true };
        saiu.add(fim[1]);
        return { ...dele, status: 'concluido', pago: true };
      },
    });
    const { page, S } = x;
    await page.getByText('Ana Débito de Teste').first().waitFor({ timeout: 20000 });
    for (const p of DO_PAINEL) await page.getByLabel(`Selecionar pedido ${p.numero}`).first().check();
    await page.locator('main button:has-text("FINALIZAR (4)")').first().click();
    const janela = painel(page, 'Conferência do recebimento');
    const noPedido = (n) => ate(async () => (await texto(janela)).includes(`Pedido #${n}`));
    const confirma = botao(janela, 'Confirmar recebimento');
    const formasMarcadas = () => janela.getByRole('group', { name: 'Forma recebida' }).locator('button[aria-pressed="true"]').allInnerTexts();
    ok(await noPedido(401), 'finalizar: a fila abre no primeiro pedido');
    ok(isDeepStrictEqual(await formasMarcadas(), ['Cartão de débito']), `finalizar: o pedido no débito abre no débito, não em Dinheiro (${await formasMarcadas()})`);
    ok(/No pedido: Cartão de débito · Visa/.test(await texto(janela)), 'finalizar: a janela mostra o que estava no pedido');
    await emCadaLargura(page, 'finalizar', janela);
    await botao(janela, 'Dinheiro').click();
    ok(/Diferente do pedido\. O caixa registra Dinheiro\./.test(await texto(janela)), 'finalizar: trocar a forma avisa');
    await janela.getByLabel('Valor recebido').fill('40');
    ok((await confirma.isDisabled()) && /Faltam R\$ 5,90\./.test(await texto(janela)), 'finalizar: dinheiro a menos segura o botão');
    await botao(janela, 'Cartão de débito').click();
    await confirma.click();
    ok(await noPedido(402), 'finalizar: confirmado, entra o próximo da fila');
    ok(isDeepStrictEqual(await formasMarcadas(), ['Pix']), `finalizar: o próximo abre com a forma DELE, não com a do anterior (${await formasMarcadas()})`);
    ok(!/Diferente do pedido/.test(await texto(janela)) && /a receber R\$ 30,00/.test(await texto(janela)), 'finalizar: e com o valor dele');
    await botao(janela, 'Pix transferido').click();
    await conferirPix(janela, confirma, 'finalizar', 'Sim, confirmou');
    ok((await janela.getByLabel('Nome de quem pagou (opcional)').count()) === 0, 'finalizar: o pedido já tem cliente, não pede o nome');
    await emCadaLargura(page, 'finalizar-pix-transferido', janela);
    await confirma.click();
    ok(await noPedido(403), 'finalizar: o terceiro da fila');
    ok((await formasMarcadas()).length === 0 && (await confirma.isDisabled()) && /Escolha com que forma o cliente pagou\./.test(await texto(janela)), 'finalizar: "cartão" sem dizer qual abre sem nada marcado, e o botão espera');
    // Dividido: 20 no crédito e o resto em Pix transferido.
    await botao(janela, 'Cartão de crédito').click();
    await janela.getByLabel('Dividir pagamento (mais de uma forma)').check();
    await janela.getByLabel('Valor da parte 1').fill('20');
    await botao(janela, '＋ adicionar forma').click();
    ok((await janela.getByLabel('Valor da parte 2').inputValue()) === '32,00', 'finalizar: a parte nova vem com o que falta');
    await janela.getByLabel('Forma da parte 2').selectOption('Pix transferido');
    await conferirPix(janela, confirma, 'finalizar dividido');
    await emCadaLargura(page, 'finalizar-dividido', janela);
    await confirma.click();
    ok(await noPedido(404), 'finalizar: o quarto da fila');
    ok(isDeepStrictEqual(await formasMarcadas(), ['Dinheiro']) && /Dinheiro, troco para R\$ 50,00/.test(await texto(janela)), 'finalizar: o pedido em dinheiro abre em dinheiro, com o troco pedido');
    await janela.getByLabel('Valor recebido').fill('50');
    ok(/Troco: R\$ 11,50/.test(await texto(janela)), 'finalizar: o troco');
    await confirma.click();
    ok(await sumiu(janela), 'finalizar: a fila acabou');
    const idos = S.envios.filter(([r]) => r.endsWith('/finalizar')).map(([r, c]) => [r.split('/')[3], c]);
    const quer = [
      ['d1', { forma: 'Cartão de débito' }],
      ['d2', { forma: 'Pix transferido', conferencia: { viuComprovante: true, donoConfirmou: true } }],
      ['d3', { pagamentos: [{ forma: 'Cartão de crédito', valor: 20 }, { forma: 'Pix transferido', valor: 32, conferencia: { viuComprovante: true, donoConfirmou: false } }] }],
      ['d4', { forma: 'dinheiro', valorRecebido: 50 }],
    ];
    ok(isDeepStrictEqual(idos, quer), `finalizar: cada um foi com a sua forma (${JSON.stringify(idos)})`);
    await semErro(x, 'finalizar');
    await x.ctx.close();
  }

  // ── RETIRADA ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    const x = await abrir('/pdv/retirada', 1280, {
      rotas: (r) => {
        if (r === 'GET /delivery/retirada') return { pedidos: DA_RETIRADA, origensEmUso: { regem: true }, cheguei: { ativo: false, deNovoMin: 5 }, fusosDasLojas: { u1: 'America/Sao_Paulo' } };
        if (r === 'POST /delivery/pedidos/r1/entregar') return { ...DA_RETIRADA[0], status: 'concluido', pago: true };
        return undefined;
      },
    });
    const { page, S } = x;
    await botao(page, 'Cobrar e entregar').first().click({ timeout: 20000 });
    const titulo = page.getByText(/^Cobrar retirada #501/).first();
    await titulo.waitFor({ timeout: 8000 });
    const janela = page.locator('.fixed.inset-0, [role="dialog"]').filter({ has: titulo }).last();
    const confirma = janela.getByRole('button', { name: /^(Confirmar|Receber|Cobrar)/ }).last();
    ok(await marcado(botao(janela, 'Pix')), 'retirada: a cobrança abre com a forma do pedido');
    await botao(janela, 'Pix transferido').click();
    await conferirPix(janela, confirma, 'retirada');
    await emCadaLargura(page, 'retirada', titulo, '.fixed.inset-0, [role="dialog"]');
    await confirma.click();
    ok(await avisou(page, 'Cobrado e entregue. O Pix transferido fica fora do caixa.'), 'retirada: o aviso diz que não entrou no caixa');
    ok(isDeepStrictEqual(envios(S, 'POST /delivery/pedidos/r1/entregar'), [{ forma: 'Pix transferido', conferencia: { viuComprovante: true, donoConfirmou: false } }]), `retirada: a conferência vai junto (${JSON.stringify(S.envios)})`);
    await semErro(x, 'retirada');
    await x.ctx.close();
  }

  // ── BALCÃO: uma forma e a conta dividida ────────────────────────────────────────────────────────────────────────────────────
  {
    const x = await abrir('/pdv', 1280, {
      rotas: (r) => {
        if (r === 'GET /produtos') return PRODUTOS;
        if (r === 'GET /produtos/categorias') return [{ id: 'c1', nome: 'Lanches', ordem: 1 }];
        if (r === 'GET /produtos/p1') return { ...PRODUTOS[0], variacoes: [], complementos: [] };
        if (r === 'POST /vendas/balcao') return { comandaId: 'cmd-1', senha: 31, senhaPrefixo: 'B', total: 40, taxaServicoPct: 0 };
        return undefined;
      },
    });
    const { page, S } = x;
    await page.locator('[data-produto="p1"]').click({ timeout: 30000 });
    await page.waitForSelector('[data-linha]');
    await page.locator('[data-forma="f6"]').click();
    await page.locator('[data-teste="receber"]').click();
    const janela = page.getByRole('dialog', { name: inteiro('Receber R$ 40,00 em Pix transferido') });
    await janela.waitFor({ timeout: 8000 });
    ok(envios(S, 'POST /vendas/balcao').length === 0, 'balcão: nada é vendido antes da conferência');
    const confirma = botao(janela, 'Confirmar e receber');
    await conferirPix(janela, confirma, 'balcão');
    await janela.getByLabel('Nome de quem pagou (opcional)').fill('  Hugo   de Teste ');
    await emCadaLargura(page, 'balcao', janela);
    await confirma.click();
    ok(await sumiu(janela), 'balcão: a venda fecha a janela');
    const venda = envios(S, 'POST /vendas/balcao')[0];
    ok(
      isDeepStrictEqual(venda?.pagamentos, [{ forma: 'Pix transferido', valor: 40, formaPagamentoId: 'f6', conferencia: { viuComprovante: true, donoConfirmou: false, pagador: 'Hugo de Teste' } }]),
      `balcão: a venda leva a conferência e o nome (${JSON.stringify(venda?.pagamentos)})`,
    );
    await semAvisos(page);
    await page.getByRole('button', { name: 'Nova venda' }).click();
    // A conta dividida: uma pessoa em dinheiro, a outra em Pix transferido.
    await ate(async () => (await page.locator('[data-linha]').count()) === 0);
    await page.locator('[data-produto="p1"]').click();
    await page.waitForSelector('[data-linha]');
    await page.locator('[data-forma="dividir"]').click();
    const dividir = painel(page, 'Dividir conta');
    await dividir.waitFor({ timeout: 8000 });
    await dividir.getByLabel('Forma de pagamento da pessoa 1').selectOption('f1');
    await dividir.getByLabel('Forma de pagamento da pessoa 2').selectOption('f6');
    const receber = dividir.getByRole('button', { name: /^Receber/ });
    ok((await receber.isDisabled()) && (await dividir.getByRole('region', { name: 'Pix transferido' }).isVisible()), 'conta dividida: a parte em Pix transferido pede a conferência');
    await dividir.getByLabel('Vi o comprovante no celular do cliente').check();
    await dividir.getByLabel('Sim, confirmou').check();
    await emCadaLargura(page, 'conta-dividida', dividir);
    await receber.click();
    ok(await sumiu(dividir), 'conta dividida: a venda fecha a janela');
    const partes = envios(S, 'POST /vendas/balcao')[1]?.pagamentos;
    ok(
      isDeepStrictEqual(partes, [{ forma: 'Dinheiro', valor: 20, formaPagamentoId: 'f1' }, { forma: 'Pix transferido', valor: 20, formaPagamentoId: 'f6', conferencia: { viuComprovante: true, donoConfirmou: true } }]),
      `conta dividida: a conferência só na parte dela (${JSON.stringify(partes)})`,
    );
    await semErro(x, 'balcão');
    await x.ctx.close();
  }

  // ── MESAS E COMANDAS ────────────────────────────────────────────────────────────────────────────────────────────────────────
  {
    const x = await abrir('/comandas', 1280, {
      rotas: (r) => {
        if (r === 'GET /vendas/comandas') return [{ ...COMANDA, itens: 1 }];
        if (r === 'GET /produtos') return PRODUTOS;
        if (r === 'GET /vendas/comandas/c-1') return COMANDA;
        if (r === 'POST /vendas/comandas/c-1/fechar') return { ok: true, total: 40 };
        return undefined;
      },
    });
    const { page, S } = x;
    await page.getByRole('button', { name: /Mesa 12/ }).first().click({ timeout: 20000 });
    const esperaForma = botao(page, 'Escolha a forma de pagamento');
    await esperaForma.waitFor({ timeout: 8000 }).catch(() => {});
    ok(await esperaForma.isDisabled(), 'comanda: abre sem forma marcada, e o botão espera');
    ok((await botao(page, 'Voucher').count()) === 1, 'comanda: as formas são as do cadastro');
    await botao(page, 'Pix transferido').click();
    await botao(page, 'Fechar e receber').click();
    const janela = page.getByRole('dialog', { name: inteiro('Receber R$ 40,00 em Pix transferido') });
    await janela.waitFor({ timeout: 8000 });
    await conferirPix(janela, botao(janela, 'Confirmar e receber'), 'comanda');
    await emCadaLargura(page, 'comanda', janela);
    await botao(janela, 'Confirmar e receber').click();
    ok(await sumiu(janela), 'comanda: recebida, a janela fecha');
    const corpo = envios(S, 'POST /vendas/comandas/c-1/fechar')[0];
    ok(corpo?.forma === 'Pix transferido' && isDeepStrictEqual(corpo.conferencia, { viuComprovante: true, donoConfirmou: false }), `comanda: a conferência vai junto (${JSON.stringify(corpo)})`);
    await semErro(x, 'comanda');
    await x.ctx.close();
  }
  {
    const x = await abrir('/mesas', 1280, {
      rotas: (r) => {
        if (r === 'GET /vendas/mesas') return [MESA];
        if (r === 'GET /vendas/mesas/m-1') return MESA;
        if (r === 'GET /produtos') return PRODUTOS;
        if (r === 'POST /vendas/mesas/m-1/fechar') return { fechadas: 1, total: 40 };
        return undefined;
      },
    });
    const { page, S } = x;
    await page.locator('main button', { hasText: '12' }).first().click({ timeout: 20000 });
    const esperaForma = botao(page, 'Escolha a forma de pagamento');
    await esperaForma.waitFor({ timeout: 8000 }).catch(() => {});
    ok(await esperaForma.isDisabled(), 'mesa: abre sem forma marcada, e o botão espera (ERR-2124)');
    await botao(page, 'Pix transferido').click({ timeout: 8000 });
    await botao(page, 'Fechar mesa').click();
    const janela = page.getByRole('dialog', { name: inteiro('Receber R$ 40,00 em Pix transferido') });
    await janela.waitFor({ timeout: 8000 });
    await conferirPix(janela, botao(janela, 'Confirmar e receber'), 'mesa', 'Sim, confirmou');
    await conferir(page, 'mesa 1280', janela);
    await botao(janela, 'Confirmar e receber').click();
    ok(await sumiu(janela), 'mesa: recebida, a janela fecha');
    ok(isDeepStrictEqual(envios(S, 'POST /vendas/mesas/m-1/fechar'), [{ forma: 'Pix transferido', conferencia: { viuComprovante: true, donoConfirmou: true } }]), `mesa: a conferência vai junto (${JSON.stringify(S.envios)})`);
    await semErro(x, 'mesa');
    await x.ctx.close();
  }

  // ── O DONO CONFERE (Formas de pagamento › Pix transferido) ──────────────────────────────────────────────────────────────────
  {
    let linhas = DO_DONO();
    const depois = { caiu: 'confirmado', nao_caiu: 'nao_caiu', devolvido: 'devolvido' };
    const x = await abrir('/formas-pagamento?aba=pix', 1280, {
      token: PRESIDENTE,
      rotas: (r, corpo) => {
        if (r === 'GET /financeiro/pix-transferido') return { dias: 30, totalCentavos: linhas.filter((l) => l.grupo !== 'nao_caiu').reduce((s, l) => s + l.valorCentavos, 0), linhas };
        const resp = r.match(/^POST \/financeiro\/pix-transferido\/(\w+)\/resposta$/);
        if (!resp) return undefined;
        const l = linhas.find((y) => y.id === resp[1]);
        // O x2 mudou no meio: outra pessoa respondeu "Não caiu" antes.
        const nova = resp[1] === 'x2' && l.versao === 1 ? { ...l, situacao: 'nao_caiu', grupo: 'nao_caiu', respondidoEm: ha(0), versao: 2 }
          : { ...l, situacao: depois[corpo.resposta], grupo: corpo.resposta === 'nao_caiu' ? 'nao_caiu' : 'confirmado', respondidoEm: ha(0), versao: l.versao + 1 };
        linhas = linhas.map((y) => (y.id === nova.id ? nova : y));
        return resp[1] === 'x2' && l.versao === 1 ? [{ statusCode: 409, code: 'PIX_TRANSFERIDO_MUDOU', message: 'Este pagamento já teve outra resposta. Confira como ele está agora.', details: { linha: nova } }, 409] : nova;
      },
    });
    const { page, S } = x;
    const linha = (id) => page.locator(`li[data-pix="${id}"]`);
    await linha('x1').waitFor({ timeout: 20000 });
    ok((await page.locator('li[data-pix]').count()) === 3 && !(await linha('x4').count()), 'dono: abre no que espera por ele (com o que falta devolver)');
    ok(/R\$ 42,50 .*Balcão Gina de Teste recebido por Bia · viu o comprovante Esperando você Caiu na conta Não caiu/.test(await texto(linha('x1'))), `dono: a linha inteira (${await texto(linha('x1'))})`);
    ok(/Sem nome/.test(await texto(linha('x2'))) && /Devolver ao cliente Já devolvi Não caiu/.test(await texto(linha('x3'))), 'dono: sem nome e a venda cancelada depois');
    await emCadaLargura(page, 'dono', linha('x2'), 'main');
    await botao(linha('x1'), 'Caiu na conta').click();
    ok((await avisou(page, 'Resposta guardada.')) && (await sumiu(linha('x1'))), 'dono: respondido, sai do que espera');
    ok(isDeepStrictEqual(envios(S, 'POST /financeiro/pix-transferido/x1/resposta'), [{ resposta: 'caiu', versao: 1 }]), 'dono: a resposta leva a versão que a tela mostrava');
    await botao(linha('x2'), 'Caiu na conta').click();
    ok(await avisou(page, 'Este pagamento já teve outra resposta. Confira como ele está agora.'), 'dono: o que mudou no meio avisa, sem gravar por cima');
    await botao(linha('x3'), 'Já devolvi').click();
    ok(await sumiu(linha('x3')), 'dono: devolvido');
    await semAvisos(page);
    await page.getByRole('button', { name: /^Todos/ }).click();
    ok(/Confirmado na hora Mudar/.test(await texto(linha('x4'))) && /Não caiu Mudar/.test(await texto(linha('x2'))) && /Devolvido ao cliente Mudar/.test(await texto(linha('x3'))), 'dono: em "Todos", cada um com a situação e o "Mudar"');
    await linha('x5').getByRole('button', { name: /^Mudar a resposta/ }).click();
    await botao(linha('x5'), 'Caiu na conta').click();
    ok(await ate(async () => /Caiu na conta Mudar/.test(await texto(linha('x5')))), 'dono: a resposta muda depois');
    await emCadaLargura(page, 'dono-todos', linha('x4'), 'main');
    await semErro(x, 'dono');
    await x.ctx.close();
  }
  {
    // O gerente não vê a lista do dono; a forma nasce só pela mão do presidente, e só uma vez.
    const semPix = FORMAS.filter((f) => f.id !== 'f6');
    const gerente = await abrir('/formas-pagamento?aba=pix', 1280);
    await gerente.page.getByText('Cartão de crédito').first().waitFor({ timeout: 20000 });
    ok((await gerente.page.getByRole('button', { name: 'Pix transferido', exact: true }).count()) + (await gerente.page.getByRole('tab', { name: 'Pix transferido', exact: true }).count()) === 0 && (await gerente.page.locator('#pix-transferido-titulo').count()) === 0, 'gerente: sem a lista do dono');
    await semErro(gerente, 'gerente nas formas');
    await gerente.ctx.close();

    const x = await abrir('/formas-pagamento', 1280, {
      token: PRESIDENTE,
      rotas: (r) => (r === 'GET /financeiro/formas-pagamento' ? semPix : r === 'POST /financeiro/formas-pagamento' ? { ...FORMAS[5] } : undefined),
    });
    const { page, S } = x;
    await page.getByText('Cartão de crédito').first().waitFor({ timeout: 20000 });
    await page.getByRole('button', { name: /nova forma|adicionar/i }).first().click();
    const janela = page.getByRole('dialog').last();
    await janela.waitFor({ timeout: 8000 });
    await janela.getByLabel('Tipo').selectOption('pix_transferido');
    ok((await janela.getByLabel('Nome', { exact: true }).inputValue()) === 'Pix transferido' && !(await janela.getByLabel('Nome', { exact: true }).isEditable()), 'forma nova: o nome é fixo');
    ok(/fica fora da contagem do caixa\. Não aparece no cardápio digital, no totem nem no atendente do WhatsApp\./.test(await texto(janela)) && (await janela.getByText('Mostrar no cardápio digital').count()) === 0, 'forma nova: diz onde ela não aparece, sem o ajuste do cardápio');
    await janela.getByPlaceholder('Ex.: (21) 90000-0000').fill(CHAVE);
    await emCadaLargura(page, 'forma-nova', janela);
    await botao(janela, 'Salvar').click();
    ok(await ate(() => envios(S, 'POST /financeiro/formas-pagamento').length === 1), 'forma nova: salva');
    const corpo = envios(S, 'POST /financeiro/formas-pagamento')[0];
    ok(corpo?.tipo === 'pix_transferido' && corpo.nome === 'Pix transferido' && corpo.obs === CHAVE && corpo.cardapio !== true, `forma nova: vai com o tipo e a chave (${umaLinha(JSON.stringify(corpo), 300)})`);
    await semErro(x, 'forma nova');
    await x.ctx.close();
  }
}
