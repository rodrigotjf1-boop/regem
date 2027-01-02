import { BadRequestException } from '@nestjs/common';
import { FORMA_DO_RECEBIMENTO, grupoDaForma, type GrupoDaForma } from './acerto-entregador';
import {
  casaABusca,
  linhaComValor,
  linhaDoPeriodo,
  linhaDoRelatorio,
  linhasDaLista,
  linhasDoAcerto,
  montarRelatorio,
  partesDoPedido,
  pedidoSemValores,
  somaSemValores,
  type PedidoDoRelatorio,
  type PeriodoDoRelatorio,
} from './relatorio-pedidos';
import {
  LIMITE_MAXIMO_DA_LISTA,
  LIMITE_PADRAO_DA_LISTA,
  consultaDoAReceber,
  consultaDoRelatorio,
  corpoDaImpressaoDaLista,
  corpoDaImpressaoDoAcerto,
  corpoDaTrocaDeEntregador,
  corpoDoDespachoDeVarios,
  corpoDoRecebimento,
} from './acerto-entregador.porta';

// OS PEDIDOS DO DIA E DO TURNO (AE-15) e a PORTA das rotas da frente 2 (`mockups/regem-acerto-entregador.html`).

const E1 = '11111111-1111-4111-8111-111111111111';
const E2 = '22222222-2222-4222-8222-222222222222';
const CAIXA = '33333333-3333-4333-8333-333333333333';

const pedido = (x: Record<string, unknown>) => ({
  id: String(x.id ?? 'p'),
  numero: 1,
  displayId: null,
  canal: 'cardapio',
  tipo: 'entrega',
  clienteNome: 'Cliente',
  enderecoBairro: 'Centro',
  criadoEm: new Date('2026-12-07T21:05:00Z'),
  status: 'concluido',
  pago: false,
  entregadorId: E1,
  entregadorNome: 'Carlos',
  caixaSessaoId: null,
  total: '0',
  formaPagamento: null,
  trocoPara: null,
  pagamentos: null,
  raw: null,
  ...x,
});

describe('pedidos do dia — a forma gravada no recebimento volta ao mesmo grupo', () => {
  // O "Finalizar" grava a forma do recebimento (`FORMA_DO_RECEBIMENTO`); o relatório a lê de volta por `grupoDaForma`.
  it.each(Object.entries(FORMA_DO_RECEBIMENTO))('%s → "%s" → %s', (grupo, forma) => {
    expect(grupoDaForma(forma)).toBe(grupo as GrupoDaForma);
  });
});

describe('pedidos do dia — as formas de um pedido', () => {
  it('pago online, sem passar pelo caixa: o total inteiro em "Pago online"', () => {
    expect(partesDoPedido(pedido({ pago: true, total: '64.00', formaPagamento: 'pix' }))).toEqual([
      { grupo: 'online', rotulo: 'Pago online', valor: 64, trocoPara: null, bandeira: null },
    ]);
  });

  it('recebido na porta em dinheiro com troco: a venda e a nota do cliente', () => {
    const p = pedido({ pago: true, caixaSessaoId: CAIXA, total: '55.00', formaPagamento: 'dinheiro', trocoPara: '100.00' });
    expect(partesDoPedido(p)).toEqual([{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: 55, trocoPara: 100, bandeira: null }]);
  });

  it('recebido dividido: as formas que a conferência gravou, cada uma com a sua parte (o vale-refeição em "Vale")', () => {
    const p = pedido({ pago: true, caixaSessaoId: CAIXA, total: '88.50', formaPagamento: 'dinheiro + vale-refeição', trocoPara: '50' });
    const partes = partesDoPedido(p, [
      { forma: 'dinheiro', valor: '30.00' },
      { forma: 'vale-refeição', valor: '58.50' },
    ]);
    expect(partes.map((x) => [x.grupo, x.valor, x.trocoPara])).toEqual([
      ['dinheiro', 30, 50],
      ['vale', 58.5, null],
    ]);
  });

  it('parte paga no canal e o resto recebido na porta: as duas partes', () => {
    const p = pedido({
      pago: true,
      caixaSessaoId: CAIXA,
      total: 50,
      formaPagamento: 'dinheiro',
      pagamentos: [
        { rotulo: 'Pix', valor: 30, prepago: true },
        { rotulo: 'Dinheiro', valor: 20, prepago: false },
      ],
    });
    expect(partesDoPedido(p).map((x) => [x.grupo, x.valor])).toEqual([
      ['online', 30],
      ['dinheiro', 20],
    ]);
  });

  it('ainda a receber: as formas da comanda (a mesma conta do acerto), com a bandeira', () => {
    const p = pedido({ status: 'entregue', total: 74, formaPagamento: 'Cartão de crédito', bandeira: 'Visa' });
    expect(partesDoPedido(p)).toEqual([{ grupo: 'credito', rotulo: 'Crédito', valor: 74, trocoPara: null, bandeira: 'Visa' }]);
  });
});

describe('pedidos do dia — a linha de um pedido', () => {
  it('a situação, quem levou, o "finaliza sozinho" do pago entregue e nunca o código do cliente', () => {
    const entregue = linhaDoRelatorio(
      pedido({ status: 'entregue', pago: true, total: 30, entregueEm: new Date('2026-12-07T22:00:00Z'), codigoEntrega: '4821' }),
    );
    expect(entregue.situacao).toBe('entregue');
    expect(entregue.finalizaSozinhoEm).toBe('2026-12-07T22:30:00.000Z');
    expect(JSON.stringify(entregue)).not.toContain('4821');

    const recebido = linhaDoRelatorio(pedido({ pago: true, caixaSessaoId: CAIXA, total: 30, formaPagamento: 'pix', concluidoEm: new Date('2026-12-07T23:00:00Z') }));
    expect([recebido.situacao, recebido.recebidoEm]).toEqual(['finalizado', '2026-12-07T23:00:00.000Z']);

    const semNinguem = linhaDoRelatorio(pedido({ status: 'despachado', entregadorId: null, entregadorNome: 'Fulano', total: 30, formaPagamento: 'pix' }));
    expect([semNinguem.semEntregador, semNinguem.entregadorNome]).toEqual([true, null]);

    const doIfood = linhaDoRelatorio(
      pedido({ canal: 'ifood', status: 'despachado', entregadorId: null, pago: true, total: 30, raw: { delivery: { deliveredBy: 'IFOOD' } } }),
    );
    expect([doIfood.semEntregador, doIfood.entregaDoCanal, doIfood.detalheOnline]).toEqual([false, 'iFood', 'iFood']);

    expect(linhaDoRelatorio(pedido({ status: 'pronto', entregadorId: null, total: 30, formaPagamento: 'pix' })).semEntregador).toBe(false);
  });

  // Delivery › Cupons (02/01/2027): o que volta no Pix, e o concluído que teve a venda cancelada.
  it('o pago no Pix do cardápio diz quanto volta ao cliente; sem "Ver valores em R$", só que volta', () => {
    const noPix = linhaDoRelatorio(
      pedido({ status: 'concluido', canal: 'cardapio', comandaId: 'c1', pago: true, total: '45.50', statusPagamento: 'aprovado', gatewayPaymentId: 'p', gatewayProvider: 'mercadopago' }),
    );
    expect(noPix).toMatchObject({ comandaId: 'c1', pagoNoPix: true, voltaNoPix: 45.5, canceladoEm: null, motivoCancelamento: null });
    expect(pedidoSemValores(noPix)).toMatchObject({ pagoNoPix: true, voltaNoPix: null });
    expect(linhaDoRelatorio(pedido({ status: 'concluido', canal: 'ifood', pago: true, total: 30 }))).toMatchObject({ pagoNoPix: false, voltaNoPix: null });
  });

  it('o concluído com a VENDA cancelada é um cancelado, com a hora e o motivo da venda, e nada mais a devolver', () => {
    const quando = new Date('2026-12-07T23:30:00Z');
    const devolvido = linhaDoRelatorio(
      pedido({
        status: 'concluido', canal: 'cardapio', pago: true, total: 45.5, statusPagamento: 'aprovado', gatewayPaymentId: 'p', gatewayProvider: 'mercadopago',
        vendaStatus: 'cancelada', vendaCanceladaEm: quando, vendaMotivo: ' Veio errado ',
      }),
      [],
      true,
    );
    expect(devolvido).toMatchObject({
      situacao: 'cancelado', canceladoEm: quando.toISOString(), motivoCancelamento: 'Veio errado', pagoNoPix: false, voltaNoPix: null, finalizouSozinho: false, recebidoEm: null,
    });
    expect(linhaDoRelatorio(pedido({ status: 'concluido', vendaStatus: 'fechada', total: 30 })).situacao).toBe('finalizado');
    const cancelado = linhaDoRelatorio(pedido({ status: 'cancelado', canceladoEm: quando, motivoCancelamento: 'Cliente desistiu', total: 30 }));
    expect(cancelado).toMatchObject({ situacao: 'cancelado', canceladoEm: quando.toISOString(), motivoCancelamento: 'Cliente desistiu' });
  });

  // Pedido do dono (25/12/2026): o que saiu de graça não tem forma nenhuma, e finaliza sozinho como o pago.
  it('sem custo: nenhuma forma, a marca e o "finaliza sozinho" 30 minutos depois de entregue', () => {
    const deGraca = (x: Record<string, unknown> = {}) =>
      pedido({ status: 'entregue', total: '0.00', desconto: '42.90', formaPagamento: 'a_combinar', pagamentos: [{ rotulo: 'a_combinar', valor: 0, prepago: false }], entregueEm: new Date('2026-12-07T22:00:00Z'), ...x });
    expect(linhaDoRelatorio(deGraca())).toMatchObject({ semCusto: true, pago: false, partes: [], total: 0, finalizaSozinhoEm: '2026-12-07T22:30:00.000Z' });
    // Finalizado, segue "Sem custo" (nada passou pelo caixa).
    expect(linhaDoRelatorio(deGraca({ status: 'concluido', pago: true }))).toMatchObject({ semCusto: true, partes: [], recebidoEm: null });
    // Com um item à parte tem o que receber: espera a loja. O total zero sem desconto também.
    expect(linhaDoRelatorio(deGraca({ total: '8.00' }))).toMatchObject({ semCusto: false, finalizaSozinhoEm: null });
    expect(linhaDoRelatorio(deGraca({ desconto: '0.00' }))).toMatchObject({ semCusto: false, finalizaSozinhoEm: null });
  });

  it('o "finalizou sozinho" só vale no finalizado', () => {
    expect(linhaDoRelatorio(pedido({ pago: true, total: 1 }), [], true).finalizouSozinho).toBe(true);
    expect(linhaDoRelatorio(pedido({ status: 'entregue', pago: true, total: 1 }), [], true).finalizouSozinho).toBe(false);
  });
});

describe('pedidos do dia — filtros, contagens e soma', () => {
  const lista: PedidoDoRelatorio[] = [
    linhaDoRelatorio(pedido({ id: 'a', numero: 262, clienteNome: 'Bianca Gonçalves', status: 'concluido', pago: true, caixaSessaoId: CAIXA, total: 42, formaPagamento: 'dinheiro' })),
    linhaDoRelatorio(
      pedido({ id: 'b', numero: 263, status: 'concluido', pago: true, caixaSessaoId: CAIXA, total: 88.5, formaPagamento: 'dinheiro + cartão de crédito' }),
      [
        { forma: 'dinheiro', valor: 30 },
        { forma: 'cartão de crédito', valor: 58.5 },
      ],
    ),
    linhaDoRelatorio(pedido({ id: 'c', numero: 264, status: 'despachado', entregadorId: E2, entregadorNome: 'Jonas', total: 36, formaPagamento: 'pix' })),
    linhaDoRelatorio(pedido({ id: 'd', numero: 265, status: 'cancelado', total: 20, formaPagamento: 'dinheiro' })),
    linhaDoRelatorio(pedido({ id: 'e', numero: 266, status: 'despachado', entregadorId: null, pago: true, total: 64 })),
  ];

  it('sem filtro: as contagens de cada situação e a soma por forma, fora os cancelados', () => {
    const r = montarRelatorio(lista, {});
    expect(r.contagem).toEqual({ todos: 5, na_loja: 0, em_rota: 2, entregue: 0, finalizado: 2, cancelado: 1 });
    expect(r.soma.formas.map((f) => [f.grupo, f.pedidos, f.valor])).toEqual([
      ['dinheiro', 2, 72],
      ['credito', 1, 58.5],
      ['pix', 1, 36],
      ['online', 1, 64],
    ]);
    expect(r.soma.total).toEqual({ pedidos: 4, valor: 230.5 });
    expect(r.cancelados).toBe(1);
  });

  it('pela forma: o dividido entra com a sua parte, e a soma é só a dela', () => {
    const r = montarRelatorio(lista, { forma: 'dinheiro' });
    expect(r.lista.map((p) => p.pedidoId)).toEqual(['a', 'b', 'd']);
    expect(r.soma.formas).toEqual([{ grupo: 'dinheiro', rotulo: 'Dinheiro', pedidos: 2, valor: 72 }]);
    expect(r.soma.total).toEqual({ pedidos: 2, valor: 72 });
  });

  it('pelo entregador: um, "sem" e as situações contadas dentro do filtro', () => {
    expect(montarRelatorio(lista, { entregador: E2 }).lista.map((p) => p.pedidoId)).toEqual(['c']);
    expect(montarRelatorio(lista, { entregador: 'sem' }).lista.map((p) => p.pedidoId)).toEqual(['e']);
    const r = montarRelatorio(lista, { entregador: E1, situacao: 'finalizado' });
    expect(r.lista.map((p) => p.pedidoId)).toEqual(['a', 'b']);
    expect(r.contagem).toMatchObject({ todos: 3, finalizado: 2, cancelado: 1 });
  });

  it('a busca: o número do pedido, o cliente sem acento e sem maiúscula', () => {
    expect(montarRelatorio(lista, { busca: '#263' }).lista.map((p) => p.pedidoId)).toEqual(['b']);
    expect(montarRelatorio(lista, { busca: 'goncalves' }).lista.map((p) => p.pedidoId)).toEqual(['a']);
    expect(casaABusca(lista[0], '26')).toBe(false); // número é o número inteiro, não um pedaço
  });
});

describe('pedidos do dia — o período escrito', () => {
  const agora = new Date('2026-12-08T01:10:00Z'); // 22:10 em São Paulo
  it('hoje, outro dia e o turno', () => {
    const base: PeriodoDoRelatorio = { tipo: 'hoje', dia: '2026-12-07', inicio: null, fim: null, turno: null };
    expect(linhaDoPeriodo(base, agora)).toBe('Hoje · 07/12 · 00:00 até 22:10');
    expect(linhaDoPeriodo({ ...base, tipo: 'dia', dia: '2026-12-06' }, agora)).toBe('Domingo · 06/12 · o dia inteiro');
    const turno = { id: CAIXA, numero: 3, abertaEm: '2026-12-07T21:02:00.000Z', fechadaEm: null, abertaPor: 'Ana' };
    expect(linhaDoPeriodo({ tipo: 'turno', dia: '2026-12-07', inicio: turno.abertaEm, fim: null, turno }, agora)).toBe('Turno 03 · 07/12 · 18:02 até 22:10');
  });
});

describe('pedidos do dia — a impressão', () => {
  const agora = new Date('2026-12-08T01:10:00Z');
  const periodo: PeriodoDoRelatorio = { tipo: 'hoje', dia: '2026-12-07', inicio: null, fim: null, turno: null };
  // Como a lista chega da consulta: do mais novo ao mais antigo.
  const lista = [
    linhaDoRelatorio(pedido({ id: 'c', numero: 264, status: 'cancelado', total: 20, formaPagamento: 'pix' })),
    linhaDoRelatorio(pedido({ id: 'b', numero: 263, pago: true, caixaSessaoId: CAIXA, total: 88.5 }), [
      { forma: 'dinheiro', valor: 30 },
      { forma: 'cartão de crédito', valor: 58.5 },
    ]),
    linhaDoRelatorio(pedido({ id: 'a', numero: 262, pago: true, caixaSessaoId: CAIXA, total: 55, formaPagamento: 'dinheiro', trocoPara: 100 })),
  ];

  /**
   * As marcas da impressora (`edge/escpos.mjs`): a linha de duas colunas com UMA barra só (a que separa o valor) e as de estilo
   * (`@CB`, `@C`, `@B`) seguidas de texto. Nenhum texto de fora começa uma linha com "@" (vira comando: `@GAVETA`, `@QR:`).
   */
  const conferir = (linhas: string[]) => {
    for (const l of linhas) {
      if (l.startsWith('@LR')) expect([l, l.split('|').length]).toEqual([l, 2]);
      else if (l.startsWith('@')) expect(l).toMatch(/^@(CB|C|B) \S/);
    }
  };

  it('a linha de duas colunas: a marca das vias, e a barra do texto vira "/"', () => {
    expect(linhaComValor('#1 Vale|Alelo', '10,00')).toBe('@LR#1 Vale/Alelo|10,00');
  });

  it('a lista: o período, os pedidos do mais antigo ao mais novo, o dividido aberto, a soma e quem imprimiu', () => {
    const r = montarRelatorio(lista, { entregador: E1 });
    const linhas = linhasDaLista({
      periodo,
      filtros: { entregador: E1 },
      nomeDoEntregador: '@QR:https://golpe',
      pedidos: r.lista,
      soma: r.soma,
      cancelados: r.cancelados,
      emAberto: { comandas: 2, apresentar: 158.5 },
      impressoPor: '\n@GAVETA',
      agora,
      comValores: true,
    });
    conferir(linhas);
    expect(linhas.slice(0, 3)).toEqual(['@CB PEDIDOS DE ENTREGA', 'Hoje · 07/12 · 00:00 até 22:10', 'Entregador: QR:https://golpe']);
    expect(linhas).not.toContain('Sem os valores em R$.');
    const corpo = linhas.join('\n');
    expect(corpo.indexOf('#262')).toBeLessThan(corpo.indexOf('#263'));
    expect(corpo.indexOf('#263')).toBeLessThan(corpo.indexOf('#264'));
    expect(linhas).toContain(linhaComValor('#262 18:05 Dinheiro', '55,00 FIN '));
    expect(linhas).toContain('     troco para 100,00');
    expect(linhas).toContain(linhaComValor('#263 18:05 Dividido', '88,50 FIN '));
    expect(linhas).toContain('     Dinheiro 30,00');
    expect(linhas).toContain('     Crédito 58,50');
    expect(linhas).toContain(linhaComValor('#264 18:05 Pix', '20,00 CANC'));
    expect(linhas).toContain(linhaComValor('Dinheiro (2)', '85,00'));
    expect(linhas).toContain(linhaComValor('Crédito (1)', '58,50'));
    expect(linhas).toContain(linhaComValor('TOTAL 2 pedidos', '143,50'));
    expect(linhas).toContain('Cancelados: 1');
    expect(linhas).toContain('Em aberto: 2 · 158,50');
    expect(linhas).not.toContain('@GAVETA');
    expect(linhas[linhas.length - 1]).toBe('Impresso por GAVETA · 22:10');
  });

  it('com uma forma escolhida: o dividido entra com a parte dela, e a soma impressa é só o TOTAL (o protótipo)', () => {
    const r = montarRelatorio(lista, { forma: 'dinheiro' });
    const linhas = linhasDaLista({
      periodo,
      filtros: { forma: 'dinheiro' },
      nomeDoEntregador: null,
      pedidos: r.lista,
      soma: r.soma,
      cancelados: r.cancelados,
      emAberto: null,
      impressoPor: 'Ana',
      agora,
      comValores: true,
    });
    conferir(linhas);
    expect(linhas).toContain('Forma: Dinheiro');
    expect(linhas).toContain(linhaComValor('#263 18:05 Dinheiro', '30,00 FIN '));
    expect(linhas.filter((l) => l.startsWith('@LRDinheiro'))).toEqual([]);
    expect(linhas).toContain(linhaComValor('TOTAL 2 pedidos', '85,00'));
    expect(linhas.join('\n')).not.toContain('#264');
  });

  it('o pedido sem custo sai com "Sem custo" no lugar da forma, e não entra em nenhuma soma', () => {
    const deGraca = pedido({ id: 'g', numero: 270, total: '0.00', desconto: '42.90', formaPagamento: 'a_combinar', pagamentos: [{ rotulo: 'a_combinar', valor: 0, prepago: false }], pago: true });
    const r = montarRelatorio([deGraca].map((p) => linhaDoRelatorio(p)), {});
    const linhas = linhasDaLista({
      periodo,
      filtros: {},
      nomeDoEntregador: null,
      pedidos: r.lista,
      soma: r.soma,
      cancelados: r.cancelados,
      emAberto: null,
      impressoPor: 'Ana',
      agora,
      comValores: true,
    });
    conferir(linhas);
    expect(linhas).toContain(linhaComValor('#270 18:05 Sem custo', '0,00 FIN '));
    expect(r.soma.formas).toEqual([]);
  });

  it('a lista vazia diz que não há pedido', () => {
    const linhas = linhasDaLista({
      periodo,
      filtros: {},
      nomeDoEntregador: null,
      pedidos: [],
      soma: { formas: [], total: { pedidos: 0, valor: 0 } },
      cancelados: 0,
      emAberto: null,
      impressoPor: null,
      agora,
      comValores: true,
    });
    expect(linhas).toContain('Nenhum pedido neste filtro.');
    expect(linhas).toContain(linhaComValor('TOTAL 0 pedidos', '0,00'));
  });

  // V48 c (a régua do relatório de entregas, ERR-1616): quem não tem "Ver valores em R$" imprime a mesma lista com as formas, as
  // situações e as quantidades — nenhum valor em lugar nenhum (pedido, parte do dividido, troco, soma, total, em aberto).
  it('sem "Ver valores em R$": as formas, as situações e as quantidades, nenhum valor', () => {
    const r = montarRelatorio(lista, { entregador: E1 });
    const linhas = linhasDaLista({
      periodo,
      filtros: { entregador: E1 },
      nomeDoEntregador: 'Carlos',
      pedidos: r.lista,
      soma: r.soma,
      cancelados: r.cancelados,
      emAberto: { comandas: 2, apresentar: 158.5 },
      impressoPor: 'Ana',
      agora,
      comValores: false,
    });
    conferir(linhas);
    expect(linhas).toContain('Sem os valores em R$.');
    expect(linhas).toContain(linhaComValor('#262 18:05 Dinheiro', 'FIN '));
    expect(linhas).toContain(linhaComValor('#263 18:05 Dividido', 'FIN '));
    expect(linhas).toContain('     Dinheiro');
    expect(linhas).toContain('     Crédito');
    expect(linhas).toContain(linhaComValor('#264 18:05 Pix', 'CANC'));
    expect(linhas).toContain(linhaComValor('Dinheiro', '2 pedidos'));
    expect(linhas).toContain(linhaComValor('Crédito', '1 pedido'));
    expect(linhas).toContain('TOTAL 2 pedidos');
    expect(linhas).toContain('Cancelados: 1');
    expect(linhas).toContain('Em aberto: 2 comandas');
    // Nenhum valor: nem "55,00", nem "troco para", nem o "(com o troco)" do em aberto.
    const corpo = linhas.join('\n');
    expect(corpo).not.toMatch(/\d+,\d{2}/);
    expect(corpo).not.toContain('troco');
  });

  it('a resposta sem "Ver valores em R$": as formas e as quantidades ficam, os valores vêm nulos', () => {
    const r = montarRelatorio(lista, {});
    const dividido = r.lista.find((p) => p.pedidoId === 'b')!;
    expect(pedidoSemValores(dividido)).toMatchObject({
      numero: 263,
      situacao: 'finalizado',
      total: null,
      partes: [
        { grupo: 'dinheiro', rotulo: 'Dinheiro', valor: null, trocoPara: null, bandeira: null },
        { grupo: 'credito', rotulo: 'Crédito', valor: null, trocoPara: null },
      ],
    });
    const comTroco = pedidoSemValores(r.lista.find((p) => p.pedidoId === 'a')!);
    expect(comTroco.partes).toEqual([{ grupo: 'dinheiro', rotulo: 'Dinheiro', valor: null, trocoPara: null, bandeira: null }]);
    expect(somaSemValores(r.soma)).toEqual({
      formas: [
        { grupo: 'dinheiro', rotulo: 'Dinheiro', pedidos: 2, valor: null },
        { grupo: 'credito', rotulo: 'Crédito', pedidos: 1, valor: null },
      ],
      total: { pedidos: 2, valor: null },
    });
    // A conta de cima não muda: o original segue com os valores (o mesmo objeto serve à impressão de quem os vê).
    expect(r.soma.total).toEqual({ pedidos: 2, valor: 143.5 });
  });

  it('o acerto: as comandas, a soma com o troco, o que ficou de fora e a assinatura do entregador', () => {
    const linhas = linhasDoAcerto({
      entregadorNome: '@GAVETA Carlos',
      recebidoPor: 'Ana',
      recebidoEm: new Date('2026-12-08T01:00:00Z'),
      recebidas: [
        { pedidoId: 'a', numero: 284, partes: [{ grupo: 'dinheiro', valor: 55, troco: 45, bandeira: null }] },
        {
          pedidoId: 'b',
          numero: 301,
          partes: [
            { grupo: 'dinheiro', valor: 30, troco: 20, bandeira: null },
            { grupo: 'credito', valor: 58.5, troco: 0, bandeira: 'Mastercard' },
          ],
        },
        { pedidoId: 'c', numero: 305, partes: [{ grupo: 'vr', valor: 41.9, troco: 0, bandeira: 'Ale|lo' }] },
      ],
      fora: [{ pedidoId: 'd', numero: 312, situacao: 'mudou' }],
      emAbertoDepois: { comandas: 1, apresentar: 36 },
      impressoPor: 'Ana',
      agora,
    });
    conferir(linhas);
    expect(linhas.slice(0, 3)).toEqual(['@CB ACERTO DO ENTREGADOR', '@B GAVETA Carlos', '07/12 · 22:00 · recebido por Ana']);
    expect(linhas).toContain(linhaComValor('#284 Dinheiro', '100,00'));
    expect(linhas).toContain('     venda 55,00 + troco 45,00');
    expect(linhas).toContain(linhaComValor('#301 Dividido', '108,50'));
    expect(linhas).toContain('     Dinheiro 50,00 (troco 20,00)');
    expect(linhas).toContain('     Crédito 58,50');
    expect(linhas).toContain('@LR#305 Vale-refeição Ale/lo|41,90');
    expect(linhas).toContain(linhaComValor('Dinheiro (2)', '150,00'));
    expect(linhas).toContain('  vendas 85,00 + troco 65,00');
    expect(linhas).toContain(linhaComValor('TOTAL 3 comandas', '250,40'));
    expect(linhas).toContain('No caixa: 185,40 em vendas');
    expect(linhas).toContain('Troco que volta: 65,00');
    expect(linhas).toContain('#312 mudou: fica no débito');
    expect(linhas).toContain('Em aberto com a loja: 1 · 36,00');
    expect(linhas).toContain('Assinatura: GAVETA Carlos');
  });
});

describe('a porta das rotas (V158)', () => {
  const recusa = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      expect(e).toBeInstanceOf(BadRequestException);
      return String((e as BadRequestException).message);
    }
    throw new Error('esperava a recusa');
  };

  it('receber: só os campos da tela, cada um com a regra', () => {
    const ok = corpoDoRecebimento({ entregadorId: E1, comandas: [{ pedidoId: E2, versao: 'e=x;pix=100', codigo: ' 48 21 ' }], senha: null });
    expect(ok).toEqual({ entregadorId: E1, comandas: [{ pedidoId: E2, versao: 'e=x;pix=100', codigo: '4821' }], senha: null });
    expect(corpoDoRecebimento({ entregadorId: E1, comandas: [{ pedidoId: E2, versao: 'v', codigo: '' }] }).comandas[0].codigo).toBeNull();
    expect(recusa(() => corpoDoRecebimento({ entregadorId: E1, comandas: [{ pedidoId: E2, versao: 'v' }], valor: 10 }))).toContain('valor');
    expect(recusa(() => corpoDoRecebimento({ entregadorId: E1, comandas: [{ pedidoId: E2, versao: 'v', forma: 'pix' }] }))).toContain('forma');
    expect(recusa(() => corpoDoRecebimento({ entregadorId: E1, comandas: [] }))).toContain('Marque');
    expect(recusa(() => corpoDoRecebimento({ entregadorId: 'x', comandas: [{ pedidoId: E2, versao: 'v' }] }))).toContain('Entregador');
    expect(recusa(() => corpoDoRecebimento({ entregadorId: E1, comandas: [{ pedidoId: E2 }] }))).toContain('versão');
    expect(recusa(() => corpoDoRecebimento({ entregadorId: E1, comandas: [{ pedidoId: E2, versao: 'v', codigo: '12;drop' }] }))).toContain('código');
    expect(recusa(() => corpoDoRecebimento({ entregadorId: E1, comandas: [{ pedidoId: E2, versao: 'v' }, { pedidoId: E2, versao: 'v' }] }))).toContain('duas vezes');
    const muitas = Array.from({ length: 101 }, (_, i) => ({ pedidoId: `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`, versao: 'v' }));
    expect(recusa(() => corpoDoRecebimento({ entregadorId: E1, comandas: muitas }))).toContain('100');
    expect(recusa(() => corpoDoRecebimento([E1]))).toContain('objeto');
  });

  it('despachar vários, trocar o entregador e imprimir o acerto', () => {
    expect(corpoDoDespachoDeVarios({ pedidos: [{ id: E1, de: 'pronto' }], entregadorId: null })).toEqual({ pedidos: [{ id: E1, de: 'pronto' }], entregadorId: null });
    expect(recusa(() => corpoDoDespachoDeVarios({ pedidos: [{ id: E1, de: 'pronto' }] }))).toContain('quem leva');
    expect(recusa(() => corpoDoDespachoDeVarios({ pedidos: [{ id: E1, de: 'despachado' }], entregadorId: E2 }))).toContain('etapa');
    expect(recusa(() => corpoDoDespachoDeVarios({ pedidos: [{ id: E1, de: 'pronto' }], entregadorId: E2, entregadorNome: 'X' }))).toContain('entregadorNome');
    expect(corpoDaTrocaDeEntregador({ entregadorId: E2, de: E1 })).toEqual({ entregadorId: E2, de: E1 });
    expect(corpoDaTrocaDeEntregador({ entregadorId: E2, de: null })).toEqual({ entregadorId: E2, de: null });
    expect(recusa(() => corpoDaTrocaDeEntregador({ entregadorId: E2 }))).toContain('mostrou');
    expect(corpoDaImpressaoDoAcerto({ lote: E1 })).toEqual({ lote: E1 });
    expect(recusa(() => corpoDaImpressaoDoAcerto({ lote: E1, copias: 3 }))).toContain('copias');
  });

  it('o a receber do "Quem leva?" do Painel: os pedidos separados por vírgula, de 1 a 50, sem repetir', () => {
    expect(consultaDoAReceber({ pedidos: `${E1},${E2.toUpperCase()}` })).toEqual({ pedidos: [E1, E2] });
    expect(consultaDoAReceber({ pedidos: ` ${E1} ` })).toEqual({ pedidos: [E1] });
    expect(recusa(() => consultaDoAReceber({}))).toContain('Escolha os pedidos');
    expect(recusa(() => consultaDoAReceber({ pedidos: '' }))).toContain('Escolha os pedidos');
    expect(recusa(() => consultaDoAReceber({ pedidos: [E1, E2] }))).toContain('Escolha os pedidos'); // repetido na URL vira lista
    expect(recusa(() => consultaDoAReceber({ pedidos: `${E1},x` }))).toContain('Pedido inválido');
    expect(recusa(() => consultaDoAReceber({ pedidos: `${E1},${E1}` }))).toContain('duas vezes');
    expect(recusa(() => consultaDoAReceber({ pedidos: E1, limite: '5' }))).toContain('limite');
    const cinquentaEUm = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`).join(',');
    expect(recusa(() => consultaDoAReceber({ pedidos: cinquentaEUm }))).toContain('Até 50');
  });

  it('a consulta dos pedidos: o padrão, cada filtro e as recusas', () => {
    expect(consultaDoRelatorio({})).toEqual({
      periodo: 'hoje',
      dia: null,
      turnoId: null,
      forma: null,
      entregador: null,
      busca: null,
      situacao: null,
      limite: LIMITE_PADRAO_DA_LISTA,
    });
    expect(consultaDoRelatorio({ periodo: 'dia', dia: '2026-12-06', forma: 'vale', entregador: 'sem', busca: '  Bianca ', situacao: 'finalizado', limite: '200' })).toEqual({
      periodo: 'dia',
      dia: '2026-12-06',
      turnoId: null,
      forma: 'vale',
      entregador: 'sem',
      busca: 'Bianca',
      situacao: 'finalizado',
      limite: 200,
    });
    expect(consultaDoRelatorio({ periodo: 'turno', turnoId: CAIXA }).turnoId).toBe(CAIXA);
    expect(recusa(() => consultaDoRelatorio({ periodo: 'dia' }))).toContain('Escolha o dia');
    expect(recusa(() => consultaDoRelatorio({ periodo: 'dia', dia: '2026-02-30' }))).toContain('Dia inválido');
    expect(recusa(() => consultaDoRelatorio({ dia: '2026-12-06' }))).toContain('outro dia');
    expect(recusa(() => consultaDoRelatorio({ turnoId: CAIXA }))).toContain('turno');
    expect(recusa(() => consultaDoRelatorio({ forma: 'cheque' }))).toContain('Forma');
    expect(recusa(() => consultaDoRelatorio({ forma: ['pix', 'dinheiro'] }))).toContain('Forma');
    expect(recusa(() => consultaDoRelatorio({ entregador: 'Carlos' }))).toContain('Entregador');
    expect(recusa(() => consultaDoRelatorio({ situacao: 'perdido' }))).toContain('Situação');
    expect(recusa(() => consultaDoRelatorio({ limite: String(LIMITE_MAXIMO_DA_LISTA + 1) }))).toContain('limite');
    expect(recusa(() => consultaDoRelatorio({ limite: '0' }))).toContain('limite');
    expect(recusa(() => consultaDoRelatorio({ busca: 'x'.repeat(81) }))).toContain('80');
    expect(recusa(() => consultaDoRelatorio({ pagina: '2' }))).toContain('pagina');
    // "Imprimir a lista" tem os mesmos filtros, sem a página.
    expect(recusa(() => corpoDaImpressaoDaLista({ limite: 10 }))).toContain('limite');
    expect(corpoDaImpressaoDaLista({ forma: 'pix' }).forma).toBe('pix');
  });
});
