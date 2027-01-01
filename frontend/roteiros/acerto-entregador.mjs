// Roteiro de tela do ACERTO DO ENTREGADOR COM A LOJA (frente 2, protótipo `mockups/regem-acerto-entregador.html`, AE-1 a
// AE-15). A API simulada; os nomes são de exemplo. Confere, em cada largura (V45): nenhuma barra lateral, nada fora da janela
// e cada peça ABERTA e NA FRENTE (o que está pintado no meio do título é dela):
//  1. Delivery › Relatórios de entrega › Pedidos (AE-15): as situações com a contagem, a soma por forma, a lista (cartões no
//     celular, tabela na tela larga), a gaveta "Ver" com os itens, o "Turno" com o seletor, o filtro de entregador com o "Em
//     aberto com a loja" e o acerto aberto dali, e o que cada filtro manda ao servidor; sem "Ver valores em R$" (V48 c), a
//     contagem no lugar da soma e nenhum R$ (nem na gaveta, nem no "Em aberto"); e o presidente com duas lojas, o "Somar
//     todas as lojas" com o cabeçalho que vai ao servidor (V48);
//  2. Delivery › Entregadores (AE-1 a AE-10): o fechamento com "Em aberto com a loja", o aviso do "Finalizar e pagar", a
//     gaveta do acerto ("Receber"), a conferência "Receber 2 comandas" com a senha do gerente, o resultado e o "Não está com";
//  3. Delivery › Painel (AE-8 e AE-1): o "Quem leva?" do AVANÇAR (nada marcado; o "Sem entregador" só no pago) e o
//     "🧾 RECEBER DO ENTREGADOR" com o seletor;
//  4. O "Fechar turno" do caixa de entregas (AE-11): o aviso do que está com os entregadores (a contagem continua cega), o
//     "Fechar turno" ligado e a gaveta do acerto por cima do fechamento;
//  5. O KDS de despacho (AE-8), nos dois temas: o cartão com o que há a receber e o "Entregue ao entregador" que pergunta
//     quem leva, com os botões de toque (≥ 48 px).
import { responder, tokenFalso, umaLinha } from './comum.mjs';

const ha = (min) => new Date(Date.now() - min * 60_000).toISOString();
const daqui = (min) => new Date(Date.now() + min * 60_000).toISOString();
/** O dia da loja (America/Sao_Paulo), como o servidor diria. */
const diaNaLoja = (ms = Date.now()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

const PERM_SEM_VALORES = { delivery: { ver: true, editar: true }, pedidos: { ver: true } };
const PERM = { ...PERM_SEM_VALORES, ver_financeiro: true };
const TOKEN = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: PERM });
/** O gerente sem "Ver valores em R$": o relatório chega com nulo no lugar de cada valor (V48 c). */
const TOKEN_SEM_VALORES = tokenFalso({ cat: 'gerente', perfil: 'gerente', perm: PERM_SEM_VALORES });
/** O presidente com duas lojas: o "Somar todas as lojas" (V48). */
const TOKEN_PRESIDENTE = tokenFalso({ cat: 'presidente', perfil: 'presidente', perm: PERM });
const DUAS_LOJAS = [
  { id: 'u1', nome: 'Centro' },
  { id: 'u2', nome: 'Penha' },
];
const TOKEN_KDS = tokenFalso({ perfil: 'gerente', perm: { producao_kds: { ver: true, editar: true } } });

// ── Relatórios de entrega › Pedidos (AE-15) ──
const TURNOS = () => [
  { id: 't4', numero: 4, abertaEm: ha(200), fechadaEm: null, abertaPor: 'Ana' },
  { id: 't3', numero: 3, abertaEm: ha(26 * 60), fechadaEm: ha(19 * 60), abertaPor: 'Ana' },
];
const parte = (grupo, rotulo, valor, o = {}) => ({ grupo, rotulo, valor, trocoPara: null, bandeira: null, ...o });
const pedidoDoRelatorio = (o) => ({
  displayId: null,
  canal: 'cardapio',
  bairro: null,
  criadoEm: ha(40),
  pago: false,
  entregadorId: null,
  entregadorNome: null,
  entregaDoCanal: null,
  semEntregador: false,
  detalheOnline: null,
  recebidoEm: null,
  finalizaSozinhoEm: null,
  finalizouSozinho: false,
  ...o,
});
const PEDIDOS_DO_RELATORIO = () => [
  pedidoDoRelatorio({
    pedidoId: 'p301', numero: 301, cliente: 'Bianca Rocha de Vasconcelos Albuquerque', bairro: 'Jardim Botânico', criadoEm: ha(35),
    status: 'despachado', situacao: 'em_rota', entregadorId: 'e1', entregadorNome: 'Carlos Henrique de Albuquerque Neto',
    partes: [parte('dinheiro', 'Dinheiro', 55, { trocoPara: 100 })], total: 55,
  }),
  // O dividido em quatro formas: a linha mais comprida do pagamento.
  pedidoDoRelatorio({
    pedidoId: 'p302', numero: 302, cliente: 'Igor Lima', bairro: 'Penha', criadoEm: ha(32), status: 'despachado', situacao: 'em_rota',
    entregadorId: 'e1', entregadorNome: 'Carlos Henrique de Albuquerque Neto',
    partes: [parte('online', 'Pago online', 20), parte('pix', 'Pix na maquininha', 15), parte('vale', 'Vale', 10, { bandeira: 'Alelo' }), parte('outro', 'Outro', 5)],
    total: 50,
  }),
  // O entregador do iFood: pago online, sem acerto.
  pedidoDoRelatorio({
    pedidoId: 'p303', numero: 303, displayId: '4821', canal: 'ifood', cliente: 'Marta Dias', bairro: 'Olaria', criadoEm: ha(50),
    status: 'entregue', situacao: 'entregue', pago: true, entregaDoCanal: 'iFood', partes: [parte('online', 'Pago online', 74.9)], total: 74.9,
    detalheOnline: 'iFood', finalizaSozinhoEm: daqui(12),
  }),
  pedidoDoRelatorio({
    pedidoId: 'p304', numero: 304, cliente: 'Ana Paula', bairro: 'Vila da Penha', criadoEm: ha(80), status: 'concluido', situacao: 'finalizado',
    entregadorId: 'e2', entregadorNome: 'Jonas', partes: [parte('credito', 'Crédito', 74, { bandeira: 'Visa' })], total: 74, recebidoEm: ha(20),
  }),
  // Saiu sem ninguém marcado (AE-9).
  pedidoDoRelatorio({
    pedidoId: 'p305', numero: 305, cliente: 'Rui', bairro: 'Centro', criadoEm: ha(28), status: 'despachado', situacao: 'em_rota', semEntregador: true,
    partes: [parte('dinheiro', 'Dinheiro', 40, { trocoPara: 50 })], total: 40,
  }),
  pedidoDoRelatorio({
    pedidoId: 'p306', numero: 306, cliente: 'Lia', bairro: 'Penha', criadoEm: ha(60), status: 'cancelado', situacao: 'cancelado',
    partes: [parte('debito', 'Débito', 32.5)], total: 32.5,
  }),
];
export function relatorioPedidos(q) {
  const hoje = diaNaLoja();
  const periodo =
    q.periodo === 'turno'
      ? { tipo: 'turno', dia: hoje, inicio: TURNOS()[0].abertaEm, fim: null, turno: TURNOS().find((t) => t.id === (q.turnoId || 't4')) }
      : q.periodo === 'dia'
        ? { tipo: 'dia', dia: q.dia || diaNaLoja(Date.now() - 86_400_000), inicio: null, fim: null, turno: null }
        : { tipo: 'hoje', dia: hoje, inicio: null, fim: null, turno: null };
  const pedidos = PEDIDOS_DO_RELATORIO();
  return {
    periodo,
    turnos: TURNOS(),
    entregadores: [
      { id: 'e1', nome: 'Carlos Henrique de Albuquerque Neto' },
      { id: 'e2', nome: 'Jonas' },
    ],
    contagem: { todos: 6, na_loja: 0, em_rota: 3, entregue: 1, finalizado: 1, cancelado: 1 },
    soma: {
      formas: [
        { grupo: 'dinheiro', rotulo: 'Dinheiro', pedidos: 2, valor: 95 },
        { grupo: 'credito', rotulo: 'Crédito', pedidos: 1, valor: 74 },
        { grupo: 'pix', rotulo: 'Pix na maquininha', pedidos: 1, valor: 15 },
        { grupo: 'vale', rotulo: 'Vale', pedidos: 1, valor: 10 },
        { grupo: 'online', rotulo: 'Pago online', pedidos: 2, valor: 94.9 },
        { grupo: 'outro', rotulo: 'Outro', pedidos: 1, valor: 5 },
      ],
      total: { pedidos: 5, valor: 293.9 },
    },
    total: pedidos.length,
    pedidos,
    emAberto: q.entregador === 'e1' ? { comandas: 2, apresentar: 174 } : q.entregador === 'e2' ? { comandas: 0, apresentar: 0 } : null,
    verFinanceiro: true,
  };
}
/** A mesma resposta para quem não tem "Ver valores em R$" (V48 c): o servidor manda nulo no lugar de cada valor. */
const semValores = (r) => ({
  ...r,
  soma: { formas: r.soma.formas.map((f) => ({ ...f, valor: null })), total: { pedidos: r.soma.total.pedidos, valor: null } },
  pedidos: r.pedidos.map((p) => ({ ...p, total: null, partes: p.partes.map((x) => ({ ...x, valor: null, trocoPara: null })) })),
  emAberto: r.emAberto && { comandas: r.emAberto.comandas, apresentar: null },
  verFinanceiro: false,
});
const ITENS = [
  { quantidade: 2, descricao: 'X-Burger artesanal com cheddar cremoso e cebola caramelizada', precoUnitario: 22.5, observacao: 'sem cebola, por favor' },
  { quantidade: 1, descricao: 'Coca-Cola 2 L', precoUnitario: 10 },
];

// ── O acerto de um entregador (AE-1 a AE-9) ──
const comanda = (o) => ({
  displayId: null,
  bairro: null,
  canal: 'cardapio',
  despachadoEm: ha(25),
  entregueEm: null,
  entregadorId: 'e1',
  entregadorNome: 'Carlos',
  pedeCodigo: false,
  codigoDoCanal: null,
  aConferir: null,
  ...o,
});
const acertoDe = (id) => {
  const nome = id === 'e2' ? 'Jonas' : 'Carlos';
  if (id === 'e2')
    return {
      entregador: { id, nome },
      comandas: [],
      soma: { formas: [], total: { comandas: 0, vendas: 0, troco: 0, apresentar: 0 } },
      semEntregador: [],
      pagosComEle: [],
      entregadores: ENTREGADORES_DO_ACERTO,
      caixaAberto: true,
      incompleto: false,
    };
  return {
    entregador: { id, nome },
    comandas: [
      comanda({
        pedidoId: 'p301', numero: 301, cliente: 'Bianca Rocha de Vasconcelos Albuquerque', bairro: 'Jardim Botânico', status: 'despachado',
        partes: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, troco: 45, trocoPara: 100, apresentar: 100, bandeira: null }],
        aReceber: 55, troco: 45, apresentar: 100, pedeCodigo: true, versao: 'v301',
      }),
      comanda({
        pedidoId: 'p302', numero: 302, cliente: 'Igor Lima', bairro: 'Penha', status: 'entregue', entregueEm: ha(10),
        partes: [{ grupo: 'credito', rotulo: 'Crédito', valor: 74, troco: 0, trocoPara: null, apresentar: 74, bandeira: 'Visa' }],
        aReceber: 74, troco: 0, apresentar: 74, versao: 'v302',
      }),
      // "A combinar": vai pelo Finalizar, uma a uma.
      comanda({
        pedidoId: 'p307', numero: 307, cliente: 'Marta Dias', status: 'despachado',
        partes: [{ grupo: 'outro', rotulo: 'A combinar', valor: 30, troco: 0, trocoPara: null, apresentar: 30, bandeira: null }],
        aReceber: 30, troco: 0, apresentar: 30, aConferir: 'a_combinar', versao: 'v307',
      }),
    ],
    soma: {
      formas: [
        { grupo: 'dinheiro', rotulo: 'Dinheiro', comandas: 1, vendas: 55, troco: 45, apresentar: 100, bandeiras: [] },
        { grupo: 'credito', rotulo: 'Crédito', comandas: 1, vendas: 74, troco: 0, apresentar: 74, bandeiras: [{ bandeira: 'Visa', apresentar: 74 }] },
      ],
      total: { comandas: 2, vendas: 129, troco: 45, apresentar: 174 },
    },
    semEntregador: [
      comanda({
        pedidoId: 'p305', numero: 305, cliente: 'Rui', bairro: 'Centro', status: 'despachado', despachadoEm: ha(28), entregadorId: null, entregadorNome: null,
        partes: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 40, troco: 10, trocoPara: 50, apresentar: 50, bandeira: null }],
        aReceber: 40, troco: 10, apresentar: 50, versao: 'v305',
      }),
    ],
    pagosComEle: [{ pedidoId: 'p309', numero: 309, status: 'entregue', entregueEm: ha(12), finalizaSozinhoEm: daqui(18) }],
    entregadores: ENTREGADORES_DO_ACERTO,
    caixaAberto: true,
    incompleto: false,
  };
};
const ENTREGADORES_DO_ACERTO = [
  { id: 'e1', nome: 'Carlos', comandas: 2, apresentar: 174 },
  { id: 'e2', nome: 'Jonas', comandas: 0, apresentar: 0 },
];
export const RESUMO = {
  entregadores: [
    { id: 'e1', nome: 'Carlos', comandas: 2, apresentar: 174, vendas: 129, troco: 45, aConferir: 1 },
    { id: 'e2', nome: 'Jonas', comandas: 1, apresentar: 32.5, vendas: 32.5, troco: 0, aConferir: 0 },
  ],
  semEntregador: { comandas: 1, apresentar: 50 },
  total: { comandas: 4, apresentar: 256.5, vendas: 201.5, troco: 55 },
  incompleto: false,
};
const RECEBIMENTO = () => ({
  lote: 'lote-1',
  recebidoEm: new Date().toISOString(),
  recebidoPor: 'Ana',
  entregador: { id: 'e1', nome: 'Carlos' },
  recebidas: 1,
  resultados: [
    { pedidoId: 'p301', numero: 301, situacao: 'recebida', motivo: null, quando: null },
    { pedidoId: 'p302', numero: 302, situacao: 'mudou', motivo: 'O pedido mudou depois que a tela leu: confira de novo.', quando: null },
  ],
  soma: {
    formas: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', comandas: 1, vendas: 55, troco: 45, apresentar: 100, bandeiras: [] }],
    total: { comandas: 1, vendas: 55, troco: 45, apresentar: 100 },
  },
  emAberto: { comandas: 1, apresentar: 74 },
});

// ── Delivery › Entregadores: o fechamento com o "Em aberto com a loja" (AE-10) ──
export const FECHAMENTO = [
  {
    colaboradorId: 'e1', nome: 'Carlos Henrique de Albuquerque Neto', entregas: 9, diariaCentavos: 5000, taxasCentavos: 4500, totalCentavos: 9500,
    pagoNoTurno: false,
    emAberto: { comandas: 2, apresentar: 174, incompleto: false, formas: [{ grupo: 'dinheiro', apresentar: 100 }, { grupo: 'credito', apresentar: 74 }] },
    depoisDeReceber: { total: 10500, entregas: 11 },
  },
  { colaboradorId: 'e2', nome: 'Jonas', entregas: 4, diariaCentavos: 5000, taxasCentavos: 2000, totalCentavos: 7000, pagoNoTurno: false, emAberto: { comandas: 0, apresentar: 0 } },
];
export const CONFIG_PAGAMENTO = { modelo: 'diaria_taxas', diariaCentavos: 5000, taxaEntregaCentavos: 500, taxaFixaCentavos: 0, raioChegadaM: 70, baseTaxa: 'real', periodicidade: 'dia', maxPedidosEntregador: 1 };

// ── Delivery › Painel (AE-8) ──
export const PEDIDOS_DO_PAINEL = () => [
  { id: 'p310', numero: 310, displayId: null, canal: 'cardapio', tipo: 'delivery', status: 'confirmado', criadoEm: ha(16), clienteNome: 'Marta Dias', clientePedidosCount: 3, endereco: 'Rua das Laranjeiras, 77 — Laranjeiras', enderecoBairro: 'Laranjeiras', pago: false },
  { id: 'p311', numero: 311, displayId: '4830', canal: 'ifood', tipo: 'delivery', status: 'novo', criadoEm: ha(2), clienteNome: 'Lia', clientePedidosCount: 1, endereco: 'Travessa Um, 2 — Centro' },
];
export const PARA_DESPACHO = () => [
  { id: 'e1', nome: 'Carlos', emRota: 2, saiuEm: ha(20) },
  { id: 'e2', nome: 'Jonas', emRota: 0, saiuEm: null },
];
export const A_RECEBER = {
  pedidos: [
    {
      pedidoId: 'p310', numero: 310, displayId: null, status: 'confirmado', pago: false, pedeQuemLeva: true, aReceber: 55, troco: 45,
      partes: [{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, troco: 45, trocoPara: 100 }],
    },
  ],
};
const CAIXA_DE_ENTREGAS = () => ({
  id: 'cx-d', status: 'aberta', origem: 'delivery', turnoNumero: 4, abertaEm: ha(200), operadorNome: 'Ana', horasAberto: 3, passouDoLimite: false, limiteHoras: 24,
});

// ── O KDS de despacho (AE-8) ──
const PEDIDO_DO_DESPACHO = () => ({
  comandaId: 'c310', numero: 310, origem: 'delivery', plataforma: 'Cardápio Regem', criadoEm: ha(14), situacao: 'pronto', revisao: 'r1',
  estacoes: [
    { kds: 'k1', nome: 'Chapa', estado: 'feito' },
    { kds: 'k2', nome: 'Montagem', estado: 'feito' },
  ],
  itens: [
    { quantidade: 2, descricao: 'X-Burger' },
    { quantidade: 1, descricao: 'Coca-Cola 2 L' },
  ],
  entrega: { status: 'pronto', pedeQuemLeva: true, aReceber: 55, troco: 45, formas: ['Dinheiro'] },
});

// ── as medidas ──
const medir = (page) =>
  page.evaluate(() => {
    const achados = [];
    const doc = document.documentElement;
    if (doc.scrollWidth > doc.clientWidth + 1) achados.push(`página ${doc.scrollWidth}>${doc.clientWidth}`);
    for (const el of document.querySelectorAll('body *')) {
      if (!el.getClientRects().length) continue;
      const cs = getComputedStyle(el);
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 1) {
        // A faixa de partes desliza sem barra à mostra abaixo de 640 px (o desenho do `Partes`, como no roteiro das listas
        // largas): vale, desde que a barra dela fique escondida de verdade.
        if (el.classList.contains('faixa-abas') && window.innerWidth < 640 && el.offsetHeight === el.clientHeight + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0)) continue;
        achados.push(`rola ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    const alvos = 'main button, main a, main input, main select, main h1, main h2, main h3, [role="dialog"] *, [role="alertdialog"] *';
    for (const el of document.querySelectorAll(alvos)) {
      // Os botões da faixa de partes que deslizou para o lado ficam fora da janela de propósito (a faixa os rola).
      if (el.closest('.faixa-abas') && window.innerWidth < 640) continue;
      if (!el.getClientRects().length) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && (r.right > window.innerWidth + 1 || r.left < -1))
        achados.push(`passa ${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.left)}..${Math.round(r.right)}>${window.innerWidth}`);
    }
    return [...new Set(achados)];
  });

// A peça aberta está NA FRENTE: o que está pintado no meio do título dela é dela (V45 — o clique passa, o que importa é o
// que a pessoa vê).
const naFrente = (page, pedaco) =>
  page.evaluate((pedaco) => {
    const caixas = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')];
    const d = caixas.find((x) => {
      const id = x.getAttribute('aria-labelledby');
      const t = (id ? document.getElementById(id)?.textContent : x.textContent) ?? '';
      return t.includes(pedaco);
    });
    if (!d) return `não achei a peça "${pedaco}"`;
    const id = d.getAttribute('aria-labelledby');
    const alvo = (id ? document.getElementById(id) : null) ?? d;
    const r = alvo.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return 'o título está fora da janela';
    const x = Math.min(Math.max(r.left + Math.min(r.width / 2, 40), 1), window.innerWidth - 2);
    const y = Math.min(Math.max(r.top + r.height / 2, 1), window.innerHeight - 2);
    const el = document.elementFromPoint(x, y);
    return el && d.contains(el) ? '' : `na frente está ${el?.tagName?.toLowerCase()}.${String(el?.className ?? '').slice(0, 40)}`;
  }, pedaco);

// Os botões de toque do KDS: ≥ 48 px de altura (a regra das telas do KDS).
const botoesBaixos = (page, sel) =>
  page.evaluate((sel) => {
    const d = document.querySelector(sel);
    if (!d) return ['sem a caixa'];
    return [...d.querySelectorAll('button')]
      .filter((b) => b.getClientRects().length && b.getBoundingClientRect().height < 47.5)
      .map((b) => `${(b.textContent ?? '').trim().slice(0, 24)} ${Math.round(b.getBoundingClientRect().height)}px`);
  }, sel);

export default async function roteiroAcertoEntregador({ nav, base, ok, foto, larguras }) {
  /**
   * Abre uma tela do app com a API simulada. `S` anota o que a tela pediu (consultas e corpos); `caixa` = o caixa de entregas
   * aberto (o "Fechar turno" do AE-11); `kds` = a tela do KDS de despacho, no tema pedido; `token` = quem entra (o gerente
   * com "Ver valores em R$", sem ela, ou o presidente); `valores` = false responde o relatório como o servidor responde a
   * quem não tem a permissão; `lojas` = as lojas da empresa (a primeira em uso). `S.lojas` anota o cabeçalho de loja de cada
   * leitura do relatório e `S.impressoes`, o de cada "Imprimir a lista".
   */
  async function abrir(w, caminho, { caixa = false, kds = null, token = TOKEN, valores = true, lojas = null } = {}) {
    const S = { consultas: [], recebimentos: [], despachos: [], despachosKds: [], trocas: [], lojas: [], impressoes: [] };
    const ctx = await nav.newContext({ viewport: { width: w, height: w < 700 ? 820 : 900 }, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', hasTouch: w < 900 });
    if (kds) {
      await ctx.addInitScript(
        ([jwt, tema]) => {
          localStorage.setItem('regen_token', jwt);
          localStorage.setItem('kds-equip', 'kd');
          localStorage.setItem('kds-canal', 'todos');
          localStorage.setItem('kds-tema', tema);
          localStorage.setItem('kds-ver', 'pedido');
          localStorage.setItem('kds-view', JSON.stringify({ escala: 1, agregar: false, uso: 'toque' }));
        },
        [TOKEN_KDS, kds],
      );
    } else {
      await ctx.addInitScript(
        ([jwt, loja]) => {
          localStorage.setItem('regen_token', jwt);
          if (loja) localStorage.setItem('regen_unidade_atual', loja);
        },
        [token, lojas?.[0]?.id ?? null],
      );
    }
    const page = await ctx.newPage();
    const erros = [];
    page.on('pageerror', (e) => erros.push(String(e?.message ?? e)));
    await page.route('**/socket.io/**', (r) => r.abort());
    await page.route('**/api/v1/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const p = url.pathname.replace(/^.*\/api\/v1/, '');
      const corpo = () => JSON.parse(req.postData() || '{}');
      // Relatórios de entrega
      if (p === '/delivery/relatorio/pedidos') {
        const q = Object.fromEntries(url.searchParams);
        S.consultas.push(q);
        S.lojas.push(req.headers()['x-unidade-id'] ?? null);
        return responder(route, valores ? relatorioPedidos(q) : semValores(relatorioPedidos(q)));
      }
      if (p === '/delivery/relatorio/pedidos/imprimir' && req.method() === 'POST') {
        S.impressoes.push({ ...corpo(), loja: req.headers()['x-unidade-id'] ?? null });
        return responder(route, { enfileirados: 1 });
      }
      if (lojas && p === '/unidades') return responder(route, lojas);
      if (/^\/delivery\/pedidos\/[^/]+\/itens$/.test(p)) return responder(route, ITENS);
      if (/^\/delivery\/pedidos\/[^/]+\/reimprimir$/.test(p)) return responder(route, { enfileirados: 1 });
      if (p === '/entregador/relatorio')
        return responder(route, { periodo: { inicio: diaNaLoja(), fim: diaNaLoja() }, totais: { entregas: 0, tempoMedioSeg: 0, ganhosCentavos: 0 }, entregadores: [], verFinanceiro: valores });
      // O acerto
      if (p === '/delivery/acerto/resumo') return responder(route, RESUMO);
      const acerto = p.match(/^\/delivery\/acerto\/entregador\/([^/]+)$/);
      if (acerto) return responder(route, acertoDe(acerto[1]));
      if (p === '/delivery/acerto/receber' && req.method() === 'POST') {
        S.recebimentos.push(corpo());
        return responder(route, RECEBIMENTO());
      }
      if (p === '/delivery/acerto/imprimir' && req.method() === 'POST') return responder(route, { enfileirados: 1 });
      const troca = p.match(/^\/delivery\/pedidos\/([^/]+)\/trocar-entregador$/);
      if (troca && req.method() === 'POST') {
        S.trocas.push({ id: troca[1], ...corpo() });
        return responder(route, { ok: true, entregadorNome: 'Jonas' });
      }
      // Entregadores
      if (p === '/entregador/pagamento/fechamento') return responder(route, FECHAMENTO);
      if (p === '/entregador/pagamento/config') return responder(route, CONFIG_PAGAMENTO);
      if (p === '/entregador/pagamento/perfis') return responder(route, { entregadores: [] });
      // Painel
      if (p === '/delivery/pedidos') return responder(route, PEDIDOS_DO_PAINEL());
      if (p === '/delivery/config') return responder(route, { prepBalcaoMax: 25, prepDeliveryMax: 55 });
      if (p === '/financeiro/caixa') return responder(route, caixa ? CAIXA_DE_ENTREGAS() : null);
      if (p === '/financeiro/caixa/pendencias') return responder(route, { total: 0, pedidos: [] });
      if (p === '/delivery/entregadores') return responder(route, [{ id: 'e1', nome: 'Carlos' }, { id: 'e2', nome: 'Jonas' }]);
      if (p === '/atendimento' || p === '/delivery/integracoes') return responder(route, []);
      // O recado do cliente à entrega (F2b da Q9) no #310: o "Quem leva?" mostra, sem o "Visto". A tela não olha o canal — o
      // servidor só grava recado de pedido do iFood e da 99 (o #310 é do cardápio só para a conferência da tela).
      if (p === '/delivery/recados-da-entrega') return responder(route, { lido: true, recados: [{ id: 'rq', pedidoId: 'p310', numero: null, canal: 'ifood', texto: 'Moro nos fundos, portão azul do lado da padaria.', querFalar: false, criadoEm: ha(5) }] });
      if (p === '/delivery/entregadores-ao-vivo/fila') return responder(route, { entregadores: [] });
      if (p.startsWith('/delivery/entregadores-ao-vivo')) return responder(route, { habilitado: false });
      if (p === '/delivery/pausas') return responder(route, { canais: [] });
      if (p === '/cardapio/config') return responder(route, { ativo: true, roboAtivo: false });
      if (p === '/delivery/entregadores-para-despacho') return responder(route, PARA_DESPACHO());
      if (p === '/delivery/despacho/a-receber') {
        S.consultas.push({ aReceber: url.searchParams.get('pedidos') });
        return responder(route, A_RECEBER);
      }
      if (p === '/delivery/despachar-varios' && req.method() === 'POST') {
        const b = corpo();
        S.despachos.push(b);
        return responder(route, { despachados: b.pedidos.length, resultados: b.pedidos.map((x) => ({ id: x.id, ok: true })) });
      }
      // KDS de despacho
      if (p === '/producao/kds/telas') return responder(route, [{ id: 'kd', nome: 'Despacho', escopo: 'despacho', proximoKdsId: null }]);
      if (p === '/producao/kds/kd/despacho' && req.method() === 'POST') {
        S.despachosKds.push(corpo());
        return responder(route, { ok: true, situacao: 'entregue', cartoes: 2, despacho: { ok: true, entregadorNome: 'Carlos' } });
      }
      if (p === '/producao/kds/kd/despacho') return responder(route, { cores: { verdeAteMin: 5, amareloAteMin: 10, usaPreparo: true, usaEntregue: true }, pedidos: [PEDIDO_DO_DESPACHO()] });
      if (p === '/producao/kds/kd/despacho/entregadores') return responder(route, { entregadores: PARA_DESPACHO() });
      if (p === '/delivery/pausas/kds') return responder(route, { canais: [], avisoMinutos: 5 });
      if (p === '/kds/avisos/pendentes' || p === '/setores') return responder(route, []);
      if (p === '/kds/avisos/historico') return responder(route, { horas: 24, avisos: [] });
      return responder(route, {});
    });
    await page.goto(base + caminho);
    return { ctx, page, erros, S };
  }

  // ── 1. Relatórios de entrega › Pedidos (AE-15) ──
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/delivery/relatorios');
    await page.waitForSelector('text=Soma por forma', { timeout: 20000 });
    await page.waitForTimeout(250);
    const consulta = S.consultas.find((q) => q.periodo);
    ok(!!consulta && consulta.periodo === 'hoje' && consulta.limite === '50' && Object.keys(consulta).length === 2, `pedidos ${w}: abre em "Hoje", de 50 em 50 (${JSON.stringify(consulta)})`);
    const m = await medir(page);
    ok(m.length === 0, `pedidos ${w}: nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    const legenda = 'Pedidos de entrega do período, com o entregador, o pagamento, o total, a situação e as ações';
    const emCartoes = (await page.locator(`ul[aria-label="${legenda}"]`).count()) > 0;
    if (w <= 414) ok(emCartoes, `pedidos ${w}: no celular a lista vira cartões`);
    if (w >= 1920) ok(!emCartoes && (await page.locator('main table').count()) > 0, `pedidos ${w}: na tela larga a lista é tabela`);
    // A contagem é um elemento à parte na ficha (o `innerText` põe quebra entre o nome e o número; o `umaLinha` a troca por " / ").
    const situacoes = umaLinha(await page.getByRole('group', { name: 'Situação' }).innerText(), 200);
    const ficha = (nome, n) => new RegExp(`${nome}[\\s/]*${n}(?!\\d)`).test(situacoes);
    ok(ficha('Todos', 6) && ficha('Em rota', 3) && ficha('Cancelados', 1), `pedidos ${w}: as situações com a contagem do servidor (${situacoes})`);
    ok(
      (await page.locator('#rel-pedidos-total').count()) === 0 && (await page.getByText('loja em uso').count()) > 0 && S.lojas.every((l) => l !== 'todas'),
      `pedidos ${w}: o gerente lê a loja em uso, sem "Somar todas as lojas" (${JSON.stringify(S.lojas)})`,
    );
    if (w === 375 || w === 1920) await page.screenshot({ path: foto(`pedidos-${w}.png`), fullPage: true });

    // "Ver": a gaveta do pedido, com os itens — aberta, na frente e inteira na janela.
    const linha = emCartoes ? page.locator(`ul[aria-label="${legenda}"] > li`).first() : page.locator('main table tbody tr').first();
    await linha.getByRole('button', { name: /^Ver/ }).first().click();
    const gaveta = page.getByRole('dialog', { name: /^Pedido #301/ });
    await gaveta.waitFor({ timeout: 8000 });
    await gaveta.locator('text=X-Burger artesanal').first().waitFor({ timeout: 8000 });
    const mg = await medir(page);
    ok(mg.length === 0, `pedidos ${w}: com a gaveta "Ver" aberta, nada fora da janela ${mg.slice(0, 3).join(' | ')}`);
    const frente = await naFrente(page, 'Pedido #301');
    ok(frente === '', `pedidos ${w}: a gaveta "Ver" fica na frente ${frente}`);
    const tg = umaLinha(await gaveta.innerText(), 10000);
    ok(/Carlos Henrique de Albuquerque Neto/.test(tg) && /Dinheiro/.test(tg) && /🖨 Reimprimir/.test(tg), `pedidos ${w}: a gaveta mostra o entregador, o pagamento e o "🖨 Reimprimir" (${tg.slice(0, 160)})`);
    if (w === 375) await page.screenshot({ path: foto(`pedidos-ver-${w}.png`) });
    await gaveta.getByRole('button', { name: 'Fechar' }).last().click();
    await gaveta.waitFor({ state: 'detached', timeout: 5000 });

    // "Turno": o seletor dos turnos do caixa de entregas (o texto mais comprido da tela) e a consulta só com o turno.
    await page.getByRole('group', { name: 'Período' }).getByRole('button', { name: 'Turno' }).click();
    await page.waitForSelector('#rel-pedidos-turno', { timeout: 8000 });
    await page.waitForTimeout(200);
    const mt = await medir(page);
    ok(mt.length === 0, `pedidos ${w}: com o "Turno" e o seletor, nada fora da janela ${mt.slice(0, 3).join(' | ')}`);
    const ultima = S.consultas.filter((q) => q.periodo).at(-1);
    ok(ultima?.periodo === 'turno' && !('dia' in ultima), `pedidos ${w}: o "Turno" não manda o dia (${JSON.stringify(ultima)})`);
    ok(erros.length === 0, `pedidos ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 1b. o filtro de entregador: o "Em aberto com a loja" e o acerto aberto dali; "Imprimir a lista" ──
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/delivery/relatorios');
    await page.waitForSelector('text=Soma por forma', { timeout: 20000 });
    await page.selectOption('#rel-pedidos-entregador', 'e1');
    const abrirAcerto = page.getByRole('button', { name: 'Abrir o acerto de Carlos Henrique de Albuquerque Neto' });
    await abrirAcerto.waitFor({ timeout: 8000 });
    const ultima = S.consultas.filter((q) => q.periodo).at(-1);
    ok(ultima?.entregador === 'e1' && ultima?.periodo === 'hoje', `filtro ${w}: o entregador vai na consulta (${JSON.stringify(ultima)})`);
    ok(await page.locator('text=Em aberto com a loja').first().isVisible(), `filtro ${w}: o "Em aberto com a loja" do entregador`);
    const m = await medir(page);
    ok(m.length === 0, `filtro ${w}: com o filtro e o "Em aberto", nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    await abrirAcerto.click();
    const gaveta = page.getByRole('dialog', { name: /^Acerto do entregador · .*Carlos/ });
    await gaveta.waitFor({ timeout: 8000 });
    await gaveta.locator('text=O que Carlos tem a apresentar').waitFor({ timeout: 8000 });
    const mg = await medir(page);
    ok(mg.length === 0, `filtro ${w}: com o acerto aberto, nada fora da janela ${mg.slice(0, 3).join(' | ')}`);
    const frente = await naFrente(page, 'Acerto do entregador');
    ok(frente === '', `filtro ${w}: o acerto fica na frente ${frente}`);
    if (w === 1280) {
      await gaveta.getByRole('button', { name: 'Fechar' }).last().click().catch(() => {});
      await page.keyboard.press('Escape');
      await gaveta.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
      await page.getByRole('button', { name: '🖨 Imprimir a lista' }).click();
      await page.waitForSelector('text=A lista foi para a impressora do caixa.', { timeout: 8000 });
      ok(true, 'filtro 1280: "🖨 Imprimir a lista" diz onde a lista saiu');
    }
    ok(erros.length === 0, `filtro ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 1c. a parte "Por entregador" continua a de antes ──
  {
    const { ctx, page, erros } = await abrir(375, '/delivery/relatorios');
    await page.waitForSelector('text=Soma por forma', { timeout: 20000 });
    await page.click('[aria-label="Partes do relatório"] button:has-text("Por entregador")');
    await page.waitForSelector('text=Nenhuma entrega', { timeout: 8000 }).catch(() => {});
    ok((await page.locator('text=Soma por forma').count()) === 0, 'por entregador 375: a parte "Pedidos" sai da tela');
    ok(erros.length === 0, `por entregador 375: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 1d. sem "Ver valores em R$" (V48 c): a contagem por forma e nenhum R$ — na lista, na gaveta "Ver" e no "Em aberto" ──
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/delivery/relatorios', { token: TOKEN_SEM_VALORES, valores: false });
    await page.waitForSelector('text=Pedidos por forma', { timeout: 20000 });
    await page.waitForTimeout(250);
    const m = await medir(page);
    ok(m.length === 0, `sem valores ${w}: nenhuma barra lateral e nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    const tela = umaLinha(await page.locator('main').innerText(), 50000);
    ok(!/R\$/.test(tela), `sem valores ${w}: nenhum R$ na tela (${(tela.match(/.{0,40}R\$.{0,20}/) ?? [''])[0]})`);
    ok((await page.locator('text=Soma por forma').count()) === 0, `sem valores ${w}: o título é "Pedidos por forma", não "Soma por forma"`);
    const soma = umaLinha(await page.locator('h3:has-text("Pedidos por forma")').locator('xpath=..').innerText(), 10000);
    ok(/Dinheiro[\s/]*2 pedidos/.test(soma) && /Total[\s/]*5 pedidos/.test(soma), `sem valores ${w}: a contagem por forma e o total de pedidos (${soma})`);
    const legenda = 'Pedidos de entrega do período, com o entregador, o pagamento, a situação e as ações';
    const emCartoes = (await page.locator(`ul[aria-label="${legenda}"]`).count()) > 0;
    if (w <= 414) ok(emCartoes, `sem valores ${w}: no celular a lista vira cartões (a legenda sem "o total")`);
    if (w >= 1920) {
      ok(!emCartoes && (await page.locator('main table').count()) > 0, `sem valores ${w}: na tela larga a lista é tabela`);
      const cab = umaLinha(await page.locator('main table thead').innerText(), 10000);
      ok(!/Total/.test(cab), `sem valores ${w}: a tabela sem a coluna "Total" (${cab})`);
    }
    if (w === 375 || w === 1920) await page.screenshot({ path: foto(`pedidos-sem-valores-${w}.png`), fullPage: true });

    // "Ver": a gaveta com a forma, sem o total e sem o valor dos itens.
    const linha = emCartoes ? page.locator(`ul[aria-label="${legenda}"] > li`).first() : page.locator('main table tbody tr').first();
    await linha.getByRole('button', { name: /^Ver/ }).first().click();
    const gaveta = page.getByRole('dialog', { name: /^Pedido #301/ });
    await gaveta.waitFor({ timeout: 8000 });
    await gaveta.locator('text=X-Burger artesanal').first().waitFor({ timeout: 8000 });
    const tg = umaLinha(await gaveta.innerText(), 10000);
    ok(!/R\$/.test(tg) && !/Total/.test(tg) && /Dinheiro/.test(tg), `sem valores ${w}: a gaveta "Ver" com a forma, sem R$ nem total (${tg.slice(0, 160)})`);
    const mg = await medir(page);
    ok(mg.length === 0, `sem valores ${w}: com a gaveta "Ver" aberta, nada fora da janela ${mg.slice(0, 3).join(' | ')}`);
    const frente = await naFrente(page, 'Pedido #301');
    ok(frente === '', `sem valores ${w}: a gaveta "Ver" fica na frente ${frente}`);
    await gaveta.getByRole('button', { name: 'Fechar' }).last().click();
    await gaveta.waitFor({ state: 'detached', timeout: 5000 });

    // O filtro de entregador: o "Em aberto com a loja" só com as comandas (o acerto, que é a operação, segue com os valores).
    await page.selectOption('#rel-pedidos-entregador', 'e1');
    const abrirAcerto = page.getByRole('button', { name: 'Abrir o acerto de Carlos Henrique de Albuquerque Neto' });
    await abrirAcerto.waitFor({ timeout: 8000 });
    const aberto = umaLinha(await abrirAcerto.locator('xpath=..').innerText(), 10000);
    ok(/Em aberto com a loja/.test(aberto) && /2 comandas/.test(aberto) && !/R\$|troco/.test(aberto), `sem valores ${w}: o "Em aberto" só com as comandas (${aberto})`);
    const mf = await medir(page);
    ok(mf.length === 0, `sem valores ${w}: com o filtro e o "Em aberto", nada fora da janela ${mf.slice(0, 3).join(' | ')}`);
    if (w === 1280) {
      await page.getByRole('button', { name: '🖨 Imprimir a lista' }).click();
      await page.getByText('com a contagem por forma, sem os valores').waitFor({ timeout: 8000 });
      ok(S.impressoes.length === 1 && S.impressoes[0].entregador === 'e1', `sem valores 1280: "🖨 Imprimir a lista" avisa que sai sem os valores (${JSON.stringify(S.impressoes)})`);
    }
    ok(erros.length === 0, `sem valores ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 1e. o presidente com duas lojas: o "Somar todas as lojas" e a loja de cada leitura e da lista impressa (V48) ──
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/delivery/relatorios', { token: TOKEN_PRESIDENTE, lojas: DUAS_LOJAS });
    await page.waitForSelector('text=Soma por forma', { timeout: 20000 });
    const somar = page.locator('#rel-pedidos-total');
    await somar.waitFor({ timeout: 8000 });
    await page.getByText('loja Centro').first().waitFor({ timeout: 8000 });
    ok(S.lojas.length > 0 && S.lojas.every((l) => l === 'u1'), `lojas ${w}: a leitura vai só com a loja em uso (${JSON.stringify(S.lojas)})`);
    const m = await medir(page);
    ok(m.length === 0, `lojas ${w}: com o "Somar todas as lojas", nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    const lerTodas = page.waitForRequest(
      (r) => new URL(r.url()).pathname.endsWith('/delivery/relatorio/pedidos') && r.headers()['x-unidade-id'] === 'todas',
      { timeout: 8000 },
    );
    await somar.check();
    await lerTodas;
    await page.getByText('todas as lojas somadas').first().waitFor({ timeout: 8000 });
    ok(S.lojas.at(-1) === 'todas', `lojas ${w}: com a caixa marcada, a leitura vai com "todas" (${JSON.stringify(S.lojas)})`);
    const mt = await medir(page);
    ok(mt.length === 0, `lojas ${w}: somando as lojas, nada fora da janela ${mt.slice(0, 3).join(' | ')}`);
    if (w === 375 || w === 1920) await page.screenshot({ path: foto(`pedidos-lojas-${w}.png`), fullPage: true });
    if (w === 1280) {
      await page.getByRole('button', { name: '🖨 Imprimir a lista' }).click();
      await page.waitForSelector('text=A lista foi para a impressora do caixa.', { timeout: 8000 });
      ok(S.impressoes.at(-1)?.loja === 'todas', `lojas 1280: a lista impressa soma as lojas também (${JSON.stringify(S.impressoes)})`);
    }
    ok(erros.length === 0, `lojas ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 2. Delivery › Entregadores: o fechamento, o aviso do "Finalizar e pagar", o acerto e os diálogos ──
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/delivery/entregadores');
    await page.waitForSelector('text=Fechamento e pagamento', { timeout: 20000 });
    await page.waitForSelector('main >> text=Carlos Henrique de Albuquerque Neto', { timeout: 8000 });
    await page.waitForTimeout(250);
    const m = await medir(page);
    ok(m.length === 0, `entregadores ${w}: o fechamento com o "Em aberto com a loja", nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    ok(await page.locator('main >> text=nada em aberto ✓').first().isVisible(), `entregadores ${w}: quem não tem comanda: "nada em aberto ✓"`);

    // AE-10: "Finalizar e pagar" de quem tem comandas em aberto avisa antes.
    await page.locator('main button:has-text("Finalizar e pagar")').first().click();
    const aviso = page.getByRole('alertdialog', { name: /ainda tem 2 comandas em aberto/ });
    await aviso.waitFor({ timeout: 8000 });
    const ta = umaLinha(await aviso.innerText(), 10000);
    ok(/R\$\s*174,00/.test(ta) && /Pagar só as recebidas/.test(ta) && /Receber as comandas/.test(ta), `entregadores ${w}: o aviso do pagamento com as duas saídas (${ta.slice(0, 140)})`);
    const ma = await medir(page);
    ok(ma.length === 0, `entregadores ${w}: com o aviso do pagamento aberto, nada fora da janela ${ma.slice(0, 3).join(' | ')}`);

    // "Receber as comandas" abre o acerto de quem era.
    await aviso.getByRole('button', { name: 'Receber as comandas' }).click();
    const gaveta = page.getByRole('dialog', { name: /^Acerto do entregador · .*Carlos/ });
    await gaveta.waitFor({ timeout: 8000 });
    await gaveta.locator('text=O que Carlos tem a apresentar').waitFor({ timeout: 8000 });
    const mg = await medir(page);
    ok(mg.length === 0, `entregadores ${w}: com o acerto aberto, nada fora da janela ${mg.slice(0, 3).join(' | ')}`);
    const tg = umaLinha(await gaveta.innerText(), 10000);
    // A contagem do topo conta as três comandas com ele — a "a combinar" também (ela vai pelo Finalizar, mas está com ele).
    ok(/3 comandas em aberto/.test(tg) && /Vai pelo Finalizar/.test(tg) && /Saíram sem entregador · 1/.test(tg) && /É de Carlos/.test(tg), `entregadores ${w}: o acerto com as comandas, a "a combinar" e a que saiu sem ninguém`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`acerto-${w}.png`) });

    // "Marcar todas" → "Receber 2 comandas · R$ 174,00" → a conferência, com a senha do gerente (a #301 pede o código).
    await gaveta.getByRole('button', { name: 'Marcar todas', exact: true }).click();
    await gaveta.getByRole('button', { name: /^Receber 2 comandas · R\$\s*174,00$/ }).click();
    const conf = page.getByRole('dialog', { name: 'Receber 2 comandas de Carlos' });
    await conf.waitFor({ timeout: 8000 });
    const tc = umaLinha(await conf.innerText(), 10000);
    ok(/Senha de um gerente/.test(tc) && /A senha da supervisão não libera/.test(tc), `entregadores ${w}: a conferência pede a senha de um gerente (${tc.slice(0, 120)})`);
    const mc = await medir(page);
    ok(mc.length === 0, `entregadores ${w}: com a conferência aberta, nada fora da janela ${mc.slice(0, 3).join(' | ')}`);
    const fc = await naFrente(page, 'Receber 2 comandas de Carlos');
    ok(fc === '', `entregadores ${w}: a conferência fica na frente do acerto ${fc}`);
    if (w === 375) await page.screenshot({ path: foto(`acerto-conferir-${w}.png`) });
    const botaoReceber = conf.getByRole('button', { name: /^Receber 2 comandas · R\$/ });
    ok(await botaoReceber.isDisabled(), `entregadores ${w}: "Receber" desligado até conferir cada forma e pôr a senha`);
    for (const caixa of await conf.locator('input[type="checkbox"]').all()) await caixa.check();
    await conf.getByLabel('Senha de um gerente').fill('senha-de-teste');
    await botaoReceber.click();
    // O resultado: "Acerto de Carlos · HH:MM" (a gaveta é "Acerto do entregador · …" — o "de" separa as duas).
    const res = page.getByRole('dialog', { name: /^Acerto de Carlos/ });
    await res.waitFor({ timeout: 8000 });
    const corpo = S.recebimentos.at(-1);
    ok(
      corpo?.entregadorId === 'e1' && corpo?.senha === 'senha-de-teste' && corpo?.comandas?.length === 2 && corpo.comandas.every((c) => c.versao && 'codigo' in c),
      `entregadores ${w}: o recebimento manda o entregador, as comandas com a versão e a senha (${JSON.stringify(corpo).slice(0, 160)})`,
    );
    const tr = umaLinha(await res.innerText(), 10000);
    // As frases do protótipo ("✓ 6 comandas recebidas agora." · "#305 não foi recebida: … Ela continua no débito do Carlos.");
    // o motivo simulado termina em ponto, como o do código do cliente e o de uma exceção — a frase não pode sair com "..".
    ok(
      /✓ 1 comanda recebida agora\./.test(tr) && /#302 não foi recebida: O pedido mudou depois que a tela leu: confira de novo\. Ela continua no débito de Carlos/.test(tr) && !/\.\./.test(tr),
      `entregadores ${w}: o resultado diz o que foi feito com cada comanda (${tr.slice(0, 160)})`,
    );
    // O "Agora:" (o protótipo, "recebido"): o que ficou em aberto, o que o pagamento passa a contar e o pago online que fecha sozinho.
    const agora = /Agora: ainda 1 comanda em aberto com Carlos \(R\$\s*74,00\)\. A entrega recebida agora entra no pagamento, e o #309 \(pago online\) entra quando finalizar sozinho, às \d{2}:\d{2}\./;
    ok(agora.test(tr), `entregadores ${w}: o "Agora:" conta a recebida no pagamento e o pago que fecha sozinho (${(tr.match(/Agora:.{0,200}/) ?? [tr.slice(0, 160)])[0]})`);
    const mr = await medir(page);
    ok(mr.length === 0, `entregadores ${w}: com o resultado aberto, nada fora da janela ${mr.slice(0, 3).join(' | ')}`);
    await page.keyboard.press('Escape');
    await res.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});

    // "Não está com Carlos" → "Passar #301 para quem?"
    await gaveta.getByRole('button', { name: 'Não está com Carlos' }).first().click();
    const passar = page.getByRole('dialog', { name: 'Passar #301 para quem?' });
    await passar.waitFor({ timeout: 8000 });
    const mp = await medir(page);
    ok(mp.length === 0, `entregadores ${w}: com o "Passar" aberto, nada fora da janela ${mp.slice(0, 3).join(' | ')}`);
    ok((await passar.locator('input[type="radio"]:checked').count()) === 0, `entregadores ${w}: no "Passar", ninguém vem marcado`);
    if (w === 768) {
      await passar.getByLabel(/Jonas/).check();
      await passar.getByRole('button', { name: 'Passar para Jonas' }).click();
      await passar.waitFor({ state: 'detached', timeout: 8000 });
      const t = S.trocas.at(-1);
      ok(t?.id === 'p301' && t?.entregadorId === 'e2' && t?.de === 'e1', `entregadores 768: "Passar para Jonas" manda quem era (${JSON.stringify(t)})`);
    }
    ok(erros.length === 0, `entregadores ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 3. Delivery › Painel: o "Quem leva?" do AVANÇAR e o "🧾 RECEBER DO ENTREGADOR" ──
  for (const w of larguras) {
    const { ctx, page, erros, S } = await abrir(w, '/delivery');
    await page.waitForSelector('h2:has-text("Pedidos pendentes")', { timeout: 20000 });
    await page.waitForTimeout(300);
    const cartao = page.locator('[data-pedido-cartao]', { hasText: 'Marta Dias' }).first();
    if (await cartao.count()) {
      const caixa = await cartao.boundingBox();
      await cartao.click({ position: { x: Math.min(200, Math.max(40, (caixa?.width ?? 240) - 30)), y: 12 } });
    } else {
      await page.locator('main table tbody tr', { hasText: 'Marta Dias' }).first().click();
    }
    await page.locator('main button:has-text("AVANÇAR") >> visible=true').first().click();
    const dlg = page.getByRole('dialog', { name: 'Despachar #310 · quem leva?' });
    await dlg.waitFor({ timeout: 8000 });
    await dlg.locator('text=A receber na porta').waitFor({ timeout: 8000 });
    await dlg.locator('text=Jonas').first().waitFor({ timeout: 8000 });
    ok((await dlg.locator('input[type="radio"]:checked').count()) === 0, `painel ${w}: no "Quem leva?" ninguém vem marcado (AE-8)`);
    ok(await dlg.getByRole('button', { name: 'Escolha quem leva' }).isDisabled(), `painel ${w}: o botão espera a escolha`);
    ok((await dlg.locator('text=Sem entregador (de fora)').count()) === 0, `painel ${w}: o pedido a receber não oferece "Sem entregador"`);
    const td = umaLinha(await dlg.innerText(), 10000);
    ok(/R\$\s*55,00 em dinheiro/.test(td) && /levar troco: R\$\s*45,00/.test(td) && /em rota com 2 pedidos/.test(td) && /na loja/.test(td), `painel ${w}: o que receber, o troco e onde cada um está (${td.slice(0, 160)})`);
    const recado = dlg.locator('[data-recados-no-quem-leva]');
    const tr = umaLinha(await recado.innerText().catch(() => ''), 300);
    ok(/Recado do cliente \(\d\d:\d\d\): Moro nos fundos, portão azul/.test(tr) && /Passe o recado a quem for levar/.test(tr), `painel ${w}: o "Quem leva?" mostra o recado do cliente (${tr.slice(0, 120)})`);
    ok((await recado.locator('button').count()) === 0, `painel ${w}: no "Quem leva?" o recado não tem "Visto" (fica no Painel)`);
    const m = await medir(page);
    ok(m.length === 0, `painel ${w}: com o "Quem leva?" aberto, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    const f = await naFrente(page, 'quem leva?');
    ok(f === '', `painel ${w}: o "Quem leva?" fica na frente ${f}`);
    if (w === 375 || w === 1280) await page.screenshot({ path: foto(`quem-leva-${w}.png`) });
    if (w === 1280) {
      await dlg.getByLabel(/Carlos/).check();
      await dlg.getByRole('button', { name: 'Despachar com Carlos' }).click();
      await dlg.waitFor({ state: 'detached', timeout: 8000 });
      const d = S.despachos.at(-1);
      ok(d?.entregadorId === 'e1' && d?.pedidos?.length === 1 && d.pedidos[0].id === 'p310' && d.pedidos[0].de === 'confirmado', `painel 1280: despacha com quem leva e a etapa vista (${JSON.stringify(d)})`);
      await page.waitForSelector('text=Pedido despachado com Carlos — em rota.', { timeout: 8000 });
      ok(true, 'painel 1280: o aviso diz com quem saiu');
    } else {
      await dlg.getByRole('button', { name: 'Cancelar' }).click();
      await dlg.waitFor({ state: 'detached', timeout: 5000 });
    }

    // "🧾 RECEBER DO ENTREGADOR": o acerto com o seletor, no primeiro com comandas.
    await page.locator('button:has-text("RECEBER DO ENTREGADOR") >> visible=true').first().click();
    const gaveta = page.getByRole('dialog', { name: /^Acerto do entregador · .*Carlos/ });
    await gaveta.waitFor({ timeout: 8000 });
    await gaveta.locator('text=O que Carlos tem a apresentar').waitFor({ timeout: 8000 });
    const seletor = gaveta.getByRole('group', { name: 'Entregador' });
    ok((await seletor.getByRole('button', { name: /^Carlos/ }).getAttribute('aria-pressed')) === 'true', `painel ${w}: o seletor abre em quem tem comandas`);
    const mg = await medir(page);
    ok(mg.length === 0, `painel ${w}: com o acerto e o seletor abertos, nada fora da janela ${mg.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `painel ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 4. o "Fechar turno" do caixa de entregas (AE-11) ──
  for (const w of larguras) {
    const { ctx, page, erros } = await abrir(w, '/delivery', { caixa: true });
    await page.waitForSelector('h2:has-text("Pedidos pendentes")', { timeout: 20000 });
    await page.locator('main button:has-text("Fechar turno") >> visible=true').first().click();
    const nota = page.locator('[role="note"]', { hasText: 'Ainda estão com os entregadores 4 comandas.' });
    await nota.waitFor({ timeout: 8000 });
    const tn = umaLinha(await nota.innerText(), 10000);
    ok(
      /Carlos: 2 · R\$\s*174,00\./.test(tn) && /Sem entregador marcado: 1 · R\$\s*50,00\./.test(tn) && /R\$\s*55,00 de troco/.test(tn) && /Receba antes de fechar/.test(tn),
      `fechar turno ${w}: o aviso diz quem está com quanto (${tn.slice(0, 200)})`,
    );
    ok(!/gaveta|esperad|deve haver/i.test(tn), `fechar turno ${w}: a contagem continua cega (o aviso não diz quanto deve haver)`);
    const confirmar = page.locator('button:has-text("Fechar turno") >> visible=true').last();
    ok(await confirmar.isEnabled(), `fechar turno ${w}: fechar assim mesmo continua possível`);
    const m = await medir(page);
    ok(m.length === 0, `fechar turno ${w}: com o aviso, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
    if (w === 375) await page.screenshot({ path: foto(`fechar-turno-${w}.png`) });
    await nota.getByRole('button', { name: 'Receber do entregador' }).click();
    const gaveta = page.getByRole('dialog', { name: /^Acerto do entregador · .*Carlos/ });
    await gaveta.waitFor({ timeout: 8000 });
    await gaveta.locator('text=O que Carlos tem a apresentar').waitFor({ timeout: 8000 });
    const f = await naFrente(page, 'Acerto do entregador');
    ok(f === '', `fechar turno ${w}: o acerto abre por cima do fechamento ${f}`);
    const mg = await medir(page);
    ok(mg.length === 0, `fechar turno ${w}: com o acerto por cima, nada fora da janela ${mg.slice(0, 3).join(' | ')}`);
    ok(erros.length === 0, `fechar turno ${w}: sem erro (${erros.join(' | ')})`);
    await ctx.close();
  }

  // ── 5. o KDS de despacho: o "A receber" no cartão e o "Quem leva?" nos dois temas ──
  for (const w of larguras) {
    for (const tema of ['claro', 'escuro']) {
      const { ctx, page, erros, S } = await abrir(w, '/kds', { kds: tema });
      await page.waitForSelector('.k-card', { timeout: 20000 });
      const receber = umaLinha(await page.locator('[data-kds-a-receber]').first().innerText());
      ok(/A receber: R\$\s*55,00 · dinheiro · levar troco R\$\s*45,00/.test(receber), `kds ${tema} ${w}: o cartão diz o que receber e o troco (${receber})`);
      await page.locator('.k-card button:has-text("Entregue ao entregador")').first().click();
      const dlg = page.locator('[data-kds-quem-leva]');
      await dlg.waitFor({ timeout: 8000 });
      const td = umaLinha(await dlg.innerText(), 10000);
      ok(/Quem leva o #310\?/.test(td) && /Carlos/.test(td) && /em rota com 2/.test(td) && /Jonas/.test(td) && /na loja/.test(td), `kds ${tema} ${w}: "Quem leva o #310?" com os entregadores (${td.slice(0, 120)})`);
      ok((await dlg.locator('[data-kds-sem-entregador]').count()) === 0, `kds ${tema} ${w}: o pedido a receber não oferece "Sem entregador"`);
      const baixos = await botoesBaixos(page, '[data-kds-quem-leva]');
      ok(baixos.length === 0, `kds ${tema} ${w}: os botões do "Quem leva?" com ≥ 48 px ${baixos.join(', ')}`);
      const m = await medir(page);
      ok(m.length === 0, `kds ${tema} ${w}: com o "Quem leva?" aberto, nada fora da janela ${m.slice(0, 3).join(' | ')}`);
      if (w === 375 || w === 1280) await page.screenshot({ path: foto(`kds-quem-leva-${tema}-${w}.png`) });
      if (w === 1280 && tema === 'claro') {
        await dlg.getByRole('button', { name: /^Carlos/ }).click();
        await dlg.waitFor({ state: 'detached', timeout: 8000 });
        const d = S.despachosKds.at(-1);
        ok(d?.comandaId === 'c310' && d?.acao === 'entregue' && d?.entregadorId === 'e1' && d?.revisao === 'r1' && !('semEntregador' in d), `kds 1280: o toque no nome despacha com ele (${JSON.stringify(d)})`);
        await page.waitForSelector('text=#310: saiu com Carlos.', { timeout: 8000 });
        ok(true, 'kds 1280: o aviso diz com quem saiu');
      }
      ok(erros.length === 0, `kds ${tema} ${w}: sem erro (${erros.join(' | ')})`);
      await ctx.close();
    }
  }
}
