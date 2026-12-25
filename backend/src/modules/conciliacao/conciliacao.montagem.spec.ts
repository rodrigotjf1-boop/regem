import { avaliar, contaDoMes, type AjusteDePe, type Contexto, type Linha, type MarcaDaPessoa, type TaxaCombinada } from './conciliacao.regras';
import { conferirTaxa, diaDeBanco, montar, semDono, semVenda, type Dados, type Informado, type Lancamento, type Linha99, type Semana99 } from './conciliacao.montagem';

// Dos dados crus aos recebíveis. Tudo inventado; dezembro de 2026, com "hoje" na quarta, 23/12, e o extrato até 22/12.

const CENTRO = 'aaaaaaaa-0000-4000-8000-000000000001';
const NORTE = 'aaaaaaaa-0000-4000-8000-000000000002';
const CTX: Contexto = { diasDeEspera: 5, trechos: () => [{ de: '2026-11-01', ate: '2026-12-22' }] };

const dados = (x: Partial<Dados> = {}): Dados => ({
  hoje: '2026-12-23',
  mes: '2026-12',
  lojas: [
    { id: CENTRO, nome: 'Loja Centro', ativa: true },
    { id: NORTE, nome: 'Loja Norte', ativa: true },
  ],
  ctx: CTX,
  lancamentos: [],
  vendasPorForma: [],
  vendasPorCanal: [],
  semanas99: [],
  comissao99: new Map(),
  pixDoCardapio: [],
  sangrias: [],
  informados: [],
  taxas: [],
  casamentos: [],
  ajustes: new Map(),
  marcas: new Map(),
  usadosEmOutroMes: new Set(),
  ...x,
});

let n = 0;
const credito = (dia: string, centavos: number, x: Partial<Lancamento> = {}): Lancamento => ({
  id: `c${++n}`, unidadeId: CENTRO, conta: '4821', dia, centavos, descricao: 'CRED', fonte: 'banco', situacao: 'so_no_banco', tipo: null, ...x,
});
const zero: Linha99['partes'] = {
  vendas: 0, entrega_cliente: 0, gorjeta: 0, promocao_loja: 0, promocao_99: 0, entrega_gratis_loja: 0, entrega_gratis_99: 0, comissao: 0, logistica: 0, taxa_pagamento: 0, pedido_minimo: 0,
};
const linha99 = (partes: Partial<Linha99['partes']>, x: Partial<Linha99> = {}): Linha99 => ({
  tipo: 1, entrega: 2, taxaComissao: null, comissaoBase: 0, comissaoSubsidio: 0, pedido: null, dia: '2026-12-08', vale: true,
  repasse: Object.values(partes).reduce((s, v) => s + v, 0), partes: { ...zero, ...partes }, ...x,
});
const semana99 = (valorCentavos: number, linhas: Linha99[], x: Partial<Semana99> = {}): Semana99 => ({
  id: 'sem1', unidadeId: CENTRO, saqueEm: '2026-12-16', de: '2026-12-07', ate: '2026-12-13', valorCentavos, cercCentavos: 0, lancamentoId: null, lidoEm: null, pedidos: 31, linhas, ...x,
});
const informado = (x: Partial<Informado>): Informado => ({
  id: `i${++n}`, unidadeId: CENTRO, canal: 'maq', modalidade: 'credito', quemCobra: null, de: null, ate: null, previsto: null, pedidos: null, brutoCentavos: 0, valorCentavos: 0,
  retidoCentavos: 0, retidoMotivo: null, taxaCentesimos: null, partes: [], origem: 'arquivo', arquivo: 'relatorio.csv', lidoEm: null, itens: [], ...x,
});
const combinada = (forma: TaxaCombinada['forma'], centesimos: number, prazoDias: number, x: Partial<TaxaCombinada> = {}): TaxaCombinada => ({
  id: `t${++n}`, unidadeId: CENTRO, forma, quemCobra: 'Operadora de vale A', centesimos, prazoDias, valeDesde: '2026-08-01', temContrato: false, ...x,
});

const linhas = (d: Dados): Linha[] => montar(d).recebiveis.map((r) => avaliar(r, d.ajustes.get(r.chave) ?? [], d.ctx));
const uma = (d: Dados): Linha => {
  const ls = linhas(d);
  expect(ls).toHaveLength(1);
  return ls[0];
};

describe('o repasse da 99, pela fatura de cada pedido', () => {
  const venda = linha99({ vendas: 194_000, comissao: -21_146, taxa_pagamento: -6_208, promocao_loja: -4_000 });

  it('as partes informadas dão o repasse, e o crédito do valor exato casa sozinho', () => {
    const l = uma(dados({ semanas99: [semana99(162_646, [venda])], lancamentos: [credito('2026-12-16', 162_646, { fonte: '99' })] }));
    expect(l.situacao).toBe('bateu');
    expect(l.recebivel).toMatchObject({ canal: '99', nome: 'Repasse da 99', detalhe: 'semana de 07 a 13/12 · 31 pedidos', vendCentavos: 194_000, loja: 'Loja Centro' });
    expect(l.recebivel.partes.map((p) => [p.rotulo, p.centavos])).toEqual([
      ['Promoções pagas pela loja', 4_000],
      ['Comissão da 99', 21_146],
      ['Taxa do pagamento online', 6_208],
    ]);
  });

  it('o estorno de um pedido que vale no Regem explica a diferença; o do cancelado aqui também se anula com a venda dele', () => {
    const estorno = linha99({ vendas: -5_000, comissao: 545 }, { tipo: 2, pedido: '4410' });
    const vendaCancelada = linha99({ vendas: 3_000, comissao: -327 }, { vale: false });
    const estornoDoCancelado = linha99({ vendas: -3_000, comissao: 327 }, { tipo: 2, pedido: '4427', vale: false });
    const l = uma(dados({ semanas99: [semana99(158_191, [venda, estorno, vendaCancelada, estornoDoCancelado])], lancamentos: [credito('2026-12-16', 158_191)] }));
    expect(l.deviaCentavos).toBe(162_646);
    expect(l.recebivel.debitos).toEqual([expect.objectContaining({ tipo: 'exp', centavos: 4_455, pedido: '4410' })]);
    expect(l.situacao).toBe('diferenca');
    expect(l.diferencaCentavos).toBe(-4_455);
  });

  it('o que a fatura não explica é "a explicar"; o desconto que a 99 dá na comissão tem nome', () => {
    expect(uma(dados({ semanas99: [semana99(161_406, [venda])], lancamentos: [credito('2026-12-16', 161_406)] })).recebivel.debitos).toEqual([
      expect.objectContaining({ tipo: 'falta', centavos: 1_240, texto: 'Outros ajustes da 99, sem descrição' }),
    ]);
    const comDesconto = uma(dados({ semanas99: [semana99(163_146, [{ ...venda, comissaoSubsidio: 500 }])], lancamentos: [credito('2026-12-16', 163_146)] }));
    expect(comDesconto.situacao).toBe('bateu');
    expect(comDesconto.recebivel.partes).toContainEqual({ chave: 'comissao_subsidio', rotulo: 'Desconto da 99 na comissão', centavos: -500 });
  });

  it('a comissão acima da de Taxas e margem sai da parte dela e vira "acima do combinado"', () => {
    const cara = linha99({ vendas: 100_000, comissao: -12_000 }, { taxaComissao: 1_200, comissaoBase: 100_000 });
    const d = dados({ semanas99: [semana99(88_000, [cara])], comissao99: new Map([[CENTRO, { loja: 1_090, app: 890 }]]), lancamentos: [credito('2026-12-16', 88_000)] });
    const l = uma(d);
    expect(l.situacao).toBe('acima');
    expect(l.deviaCentavos).toBe(89_100);
    expect(l.recebivel.taxa).toEqual({ combinada: 1_090, cobrada: 1_200, baseCentavos: 100_000 });
    // Sem a taxa salva em Taxas e margem, o Regem não diz que está acima.
    expect(uma({ ...d, comissao99: new Map() }).situacao).toBe('bateu');
  });

  it('a parte retida pela registradora é "retido", e a semana negativa não vira "não caiu"', () => {
    const retida = uma(dados({ semanas99: [semana99(100_000, [venda], { cercCentavos: 62_646 })], lancamentos: [credito('2026-12-16', 100_000)] }));
    expect(retida.situacao).toBe('retido');
    expect(retida.recebivel.debitos).toEqual([expect.objectContaining({ tipo: 'retido', centavos: 62_646 })]);
    const negativa = uma(dados({ semanas99: [semana99(-455, [linha99({ vendas: 4_000 }), linha99({ vendas: -4_455 }, { tipo: 2, pedido: '7' })], { saqueEm: '2026-12-09' })] }));
    expect(negativa.situacao).toBe('diferenca');
    expect(negativa.recebivel.debitos.map((x) => x.centavos)).toEqual([4_455, -455]);
  });

  it('segue o par que Banco e repasses já casou, e a semana sem fatura mostra a venda sem inventar o desconto', () => {
    const c = credito('2026-12-17', 162_646, { situacao: 'casado', fonte: '99' });
    expect(uma(dados({ semanas99: [semana99(162_646, [venda], { lancamentoId: c.id })], lancamentos: [c] })).situacao).toBe('bateu');
    const sem = uma(dados({ vendasPorCanal: [{ unidadeId: CENTRO, dia: '2026-12-08', plataforma: '99food', centavos: 194_000, pedidos: 31, onlineCentavos: 0, onlinePedidos: 0 }] }));
    expect(sem).toMatchObject({ situacao: 'faltadado', deviaCentavos: null, conta: false });
    expect(sem.recebivel).toMatchObject({ vendCentavos: 194_000, partes: [] });
  });
});

describe('o iFood', () => {
  const venda = (dia: string, centavos: number, pedidos: number) => ({ unidadeId: CENTRO, dia, plataforma: 'ifood', centavos, pedidos, onlineCentavos: 0, onlinePedidos: 0 });

  it('sem a porta financeira: a venda da semana, o crédito que o extrato chama de iFood e "falta o dado" (CN-8)', () => {
    const d = dados({ vendasPorCanal: [venda('2026-12-07', 200_000, 30), venda('2026-12-13', 218_000, 34), venda('2026-12-22', 9_900, 2)], lancamentos: [credito('2026-12-16', 314_200, { fonte: 'ifood' })] });
    const l = uma(d); // a semana de 21/12 ainda não terminou
    expect(l).toMatchObject({ situacao: 'faltadado', deviaCentavos: null, diferencaCentavos: null, caiuCentavos: 314_200, conta: false });
    expect(l.recebivel).toMatchObject({ chave: `ifood:${CENTRO}:2026-12-07`, detalhe: 'semana de 07 a 13/12 · 64 pedidos', previsto: '2026-12-16', vendCentavos: 418_000, partes: [] });
  });

  it('com o que ele informa: as partes, os cancelados com o número e o que ficou sem descrição', () => {
    const repasse = informado({
      canal: 'ifood', modalidade: null, origem: 'api', de: '2026-12-07', ate: '2026-12-13', previsto: '2026-12-16', pedidos: 64, brutoCentavos: 418_000, valorCentavos: 314_200,
      partes: [
        { chave: 'entrega', rotulo: 'Pagos na entrega', centavos: 23_000 },
        { chave: 'comissao', rotulo: 'Comissão', centavos: 50_160 },
        { chave: 'pagamento', rotulo: 'Pagamento online', centavos: 12_640 },
        { chave: 'promocao', rotulo: 'Promoção paga pela loja', centavos: 6_000 },
      ],
      itens: [
        { referencia: 'a', tipo: 'cancelado', pedido: '4410', dia: '2026-12-12', valorCentavos: 4_700, texto: null, entregueEm: null },
        { referencia: 'b', tipo: 'cancelado', pedido: '4427', dia: '2026-12-13', valorCentavos: 3_800, texto: null, entregueEm: null },
        { referencia: 'c', tipo: 'ajuste', pedido: null, dia: null, valorCentavos: 3_500, texto: null, entregueEm: null },
      ],
    });
    const l = uma(dados({ informados: [repasse], vendasPorCanal: [venda('2026-12-08', 418_000, 64)], lancamentos: [credito('2026-12-16', 314_200, { fonte: 'ifood' })] }));
    expect(l).toMatchObject({ situacao: 'diferenca', deviaCentavos: 326_200, diferencaCentavos: -12_000 });
    expect(contaDoMes([l]).partes).toMatchObject({ exp: 8_500, falta: 3_500 });
    // O mesmo repasse segurado: nada cai, e a diferença inteira é o retido.
    const retido = uma(dados({ informados: [{ ...repasse, itens: [], valorCentavos: 326_200, retidoCentavos: 326_200, retidoMotivo: 'contrato de crédito ligado ao CNPJ' }] }));
    expect(retido).toMatchObject({ situacao: 'retido', caiuCentavos: 0, informadoCentavos: 326_200 });
  });
});

describe('a maquininha', () => {
  it('sem o relatório: o que se vendeu, o que caiu e nenhuma taxa (CN-9)', () => {
    const l = uma(dados({
      vendasPorForma: [{ unidadeId: CENTRO, dia: '2026-12-02', grupo: 'credito', centavos: 90_000 }, { unidadeId: CENTRO, dia: '2026-12-03', grupo: 'debito', centavos: 10_000 }, { unidadeId: CENTRO, dia: '2026-12-03', grupo: 'dinheiro', centavos: 5_000 }],
      taxas: [combinada('credito', 249, 30)],
      lancamentos: [credito('2026-12-04', 9_890, { fonte: 'maquininha' }), credito('2026-12-07', 50_000, { fonte: 'maquininha' }), credito('2026-11-30', 70_000, { fonte: 'maquininha' })],
    }));
    expect(l).toMatchObject({ situacao: 'faltadado', deviaCentavos: null, caiuCentavos: 59_890 });
    expect(l.recebivel).toMatchObject({ vendCentavos: 100_000, partes: [], taxa: null, falta: expect.stringContaining('o relatório da maquininha da Loja Centro') });
  });

  const lote = (modalidade: string, dia: string, previsto: string, bruto: number, taxaCentesimos: number, x: Partial<Informado> = {}) =>
    informado({ modalidade, de: dia, ate: dia, previsto, brutoCentavos: bruto, taxaCentesimos, valorCentavos: bruto - Math.round((bruto * taxaCentesimos) / 10_000), ...x });

  it('com o relatório: uma linha por modalidade no mês, e o crédito do dia inteiro serve às duas', () => {
    const d = dados({
      taxas: [combinada('credito', 249, 30), combinada('debito', 110, 1)],
      informados: [
        lote('credito', '2026-11-02', '2026-12-02', 100_000, 279),
        lote('credito', '2026-11-03', '2026-12-03', 200_000, 279),
        lote('debito', '2026-12-01', '2026-12-02', 50_000, 110),
      ],
      // 02/12: crédito (97.210) e débito (49.450) num depósito só; 03/12: o crédito sozinho.
      lancamentos: [credito('2026-12-02', 146_660, { fonte: 'maquininha' }), credito('2026-12-03', 194_420, { fonte: 'maquininha' })],
    });
    const porChave = new Map(linhas(d).map((l) => [l.recebivel.chave, l]));
    const cr = porChave.get(`maq:${CENTRO}:2026-12:credito`)!;
    const db = porChave.get(`maq:${CENTRO}:2026-12:debito`)!;
    expect(porChave.size).toBe(2);
    expect(cr).toMatchObject({ situacao: 'acima', deviaCentavos: 292_530, caiuCentavos: 291_630 });
    expect(cr.recebivel).toMatchObject({ nome: 'Maquininha · crédito à vista', detalhe: 'vendas de 02 a 03/11 · 2 lotes', taxa: { combinada: 249, cobrada: 279, baseCentavos: 300_000 } });
    expect(cr.recebivel.debitos).toEqual([{ tipo: 'taxa', centavos: 900, texto: 'cobrou 2,79%' }]);
    expect(db).toMatchObject({ situacao: 'bateu', caiuCentavos: 49_450 });
    // O mesmo depósito nas duas linhas, cada uma com a parte dela: nada conta duas vezes.
    expect(cr.caiuCentavos + db.caiuCentavos).toBe(146_660 + 194_420);
  });

  it('o lote que não caiu no prazo tem linha própria; o que ainda vai cair fica junto, à parte', () => {
    const d = dados({
      taxas: [combinada('credito', 249, 30)],
      informados: [lote('credito', '2026-11-04', '2026-12-04', 80_000, 249), lote('credito', '2026-11-25', '2026-12-28', 10_000, 249), lote('credito', '2026-11-26', '2026-12-28', 20_000, 249)],
    });
    expect(linhas(d).map((l) => [l.recebivel.chave.split(':')[0], l.situacao, l.recebivel.vendCentavos]).sort()).toEqual([
      ['inf', 'naocaiu', 80_000],
      ['maq', 'caminho', 30_000],
    ]);
  });

  it('o centavo arredondado em cada venda não é taxa acima do combinado', () => {
    const comb = combinada('credito', 249, 30);
    expect(conferirTaxa({ brutoCentavos: 100_000, cobradaCentavos: 2_520, informada: null, vendas: 40 }, comb).debitos).toEqual([]);
    expect(conferirTaxa({ brutoCentavos: 100_000, cobradaCentavos: 2_520, informada: 249, vendas: 40 }, comb).debitos).toEqual([]);
    expect(conferirTaxa({ brutoCentavos: 100_000, cobradaCentavos: 2_790, informada: null, vendas: 40 }, comb).debitos).toEqual([{ tipo: 'taxa', centavos: 300, texto: 'cobrou 2,79%' }]);
    // Sem o combinado, mostra a cobrada e não diz se está acima (CN-4).
    expect(conferirTaxa({ brutoCentavos: 100_000, cobradaCentavos: 2_790, informada: null, vendas: 40 }, null)).toMatchObject({ debitos: [], taxa: { combinada: null, cobrada: 279 } });
  });

  it('o crédito que o relatório não mostra fica à parte, e não some', () => {
    const d = dados({ informados: [lote('credito', '2026-11-02', '2026-12-02', 100_000, 249)], lancamentos: [credito('2026-12-02', 97_510), credito('2026-12-21', 33_000, { fonte: 'maquininha' })] });
    const ls = linhas(d);
    expect(ls.map((l) => l.situacao).sort()).toEqual(['bateu', 'faltadado']);
    expect(ls.find((l) => l.situacao === 'faltadado')!.recebivel).toMatchObject({ chave: `maq:${CENTRO}:2026-12:sem-lote`, nome: 'Maquininha · fora do relatório' });
  });
});

describe('o vale, o depósito e o Anota AI', () => {
  const vale = { unidadeId: CENTRO, dia: '2026-11-10', grupo: 'vr', centavos: 215_000 };
  const regra = combinada('vr', 360, 15);

  it('o vale que caiu no valor da taxa combinada, 19 dias depois: a taxa confere e o prazo não', () => {
    const l = uma(dados({ vendasPorForma: [vale], taxas: [regra], lancamentos: [credito('2026-12-04', 207_260)] }));
    expect(l).toMatchObject({ situacao: 'acima', diferencaCentavos: 0 });
    expect(l.recebivel).toMatchObject({ nome: 'Vale refeição · Operadora de vale A', detalhe: 'vendas de 01 a 15/11, em 15 dias', prazo: { combinado: 15, real: 19, passou: true } });
  });

  it('o prazo que vence no fim de semana ou no feriado cai no dia de banco seguinte, e não é atraso', () => {
    // 16 a 30/11 + 5 dias = sábado, 05/12; caiu na segunda, 07/12.
    const l = uma(dados({ vendasPorForma: [{ ...vale, dia: '2026-11-20' }], taxas: [{ ...regra, prazoDias: 5 }], lancamentos: [credito('2026-12-07', 207_260)] }));
    expect(l.situacao).toBe('bateu');
    expect(l.recebivel.prazo).toEqual({ combinado: 5, real: 7, passou: false });
    expect(diaDeBanco('2026-12-25')).toBe('2026-12-28');
    expect(diaDeBanco('2027-02-08')).toBe('2027-02-10'); // a segunda e a terça de Carnaval
    expect(diaDeBanco('2026-12-22')).toBe('2026-12-22');
  });

  it('sem o crédito do valor exato, ou sem o combinado, falta o dado: nunca "não caiu" por uma conta do Regem (CN-3)', () => {
    const semCredito = uma(dados({ vendasPorForma: [vale], taxas: [regra], lancamentos: [credito('2026-12-01', 207_000, { tipo: 'outra_entrada' })] }));
    expect(semCredito).toMatchObject({ situacao: 'faltadado', deviaCentavos: null });
    expect(semCredito.recebivel.falta).toContain('R$ 2.072,60');
    expect(uma(dados({ vendasPorForma: [vale] })).recebivel.falta).toBe('a taxa e o prazo combinados com a operadora do vale');
    // Ainda no prazo: a caminho.
    expect(uma(dados({ vendasPorForma: [{ ...vale, dia: '2026-12-10' }], taxas: [regra] })).situacao).toBe('caminho');
  });

  it('as sangrias da semana contra o depósito; sem ele, "a caminho", porque o dinheiro pode ter ido a outro lugar', () => {
    const sangrias = [{ unidadeId: CENTRO, dia: '2026-12-14', centavos: 100_000, n: 1 }, { unidadeId: CENTRO, dia: '2026-12-20', centavos: 212_000, n: 1 }];
    const l = uma(dados({ sangrias, lancamentos: [credito('2026-12-21', 312_000, { descricao: 'DEP DINHEIRO ATM' })] }));
    expect(l).toMatchObject({ situacao: 'bateu', caiuCentavos: 312_000 });
    expect(l.recebivel.detalhe).toBe('sangrias de 14 a 20/12');
    // Um Pix do mesmo valor não é o depósito.
    expect(uma(dados({ sangrias, lancamentos: [credito('2026-12-21', 312_000, { descricao: 'PIX REC' })] })).situacao).toBe('caminho');
    expect(uma(dados({ sangrias: [{ ...sangrias[0], dia: '2026-11-30' }] })).situacao).toBe('caminho');
  });

  it('o Anota AI recebe pelo iFood Pago: a venda on-line, os créditos e a planilha que falta', () => {
    const l = uma(dados({
      vendasPorCanal: [{ unidadeId: CENTRO, dia: '2026-12-05', plataforma: 'anotaai', centavos: 90_000, pedidos: 9, onlineCentavos: 70_000, onlinePedidos: 7 }],
      lancamentos: [credito('2026-12-07', 66_000, { fonte: 'ifood_pago' })],
    }));
    expect(l).toMatchObject({ situacao: 'faltadado', caiuCentavos: 66_000 });
    expect(l.recebivel).toMatchObject({ vendCentavos: 70_000, pedidos: 7, falta: expect.stringContaining('a planilha do portal do iFood Pago') });
  });
});

describe('o que a pessoa decide e o que sobra sem dono', () => {
  const venda = linha99({ vendas: 120_689 });
  const marca = (dadosDaMarca: Record<string, unknown>): MarcaDaPessoa => ({ tipo: 'golpe', em: '2026-12-19', por: null, dados: dadosDaMarca });

  it('o Pix devolvido por golpe: só o que saiu, com os 80 dias para contestar', () => {
    const marcas = new Map([['golpe:p1', [marca({ pedidoId: 'p1', pedido: '1187', centavos: 8_650, devolvidoEm: '2026-12-19', unidadeId: CENTRO })]]]);
    const l = uma(dados({ marcas }));
    expect(l).toMatchObject({ situacao: 'golpe', caiuCentavos: -8_650, diferencaCentavos: -8_650 });
    expect(l.recebivel.extra).toMatchObject({ pedido: '1187', contestarAte: '2027-03-09' });
    // Com a linha do extrato que a pessoa apontou, o valor é o do banco.
    const saida = credito('2026-12-19', -8_650);
    expect(uma(dados({ marcas, lancamentos: [saida], casamentos: [{ chave: 'golpe:p1', lancamentoId: saida.id }] })).recebivel.caiu).toEqual([expect.objectContaining({ lancamentoId: saida.id, centavos: -8_650 })]);
  });

  it('a contestação que deu certo: o crédito que voltou abate o golpe', () => {
    const marcas = new Map([['golpe:p1', [marca({ pedidoId: 'p1', pedido: '1187', centavos: 8_650, devolvidoEm: '2026-12-19', unidadeId: CENTRO })]]]);
    const saida = credito('2026-12-19', -8_650);
    const casados = (...cs: Lancamento[]) => uma(dados({ marcas, lancamentos: cs, casamentos: cs.map((c) => ({ chave: 'golpe:p1', lancamentoId: c.id })) }));
    // Voltou tudo: saiu e entrou o mesmo valor. A ordem em que a pessoa casou não muda nada, nem ter ou não a linha do débito.
    const tudo = credito('2026-12-22', 8_650);
    for (const l of [casados(saida, tudo), casados(tudo, saida), casados(tudo)])
      expect(l).toMatchObject({ situacao: 'bateu', caiuCentavos: 0, diferencaCentavos: 0, recebivel: { debitos: [] } });
    // Voltou uma parte: o resto continua devolvido por golpe, e a conta fecha ao centavo.
    const parte = casados(saida, credito('2026-12-22', 5_000));
    expect(parte).toMatchObject({ situacao: 'golpe', caiuCentavos: -3_650, diferencaCentavos: -3_650 });
    expect(parte.recebivel.debitos).toEqual([expect.objectContaining({ tipo: 'golpe', centavos: 3_650 })]);
  });

  it('casado à mão entra na linha escolhida; se ela não existe mais, o crédito volta à procura', () => {
    const c = credito('2026-12-20', 119_000, { situacao: 'casado' });
    const semanas99 = [semana99(120_689, [venda], { saqueEm: '2026-12-09' })];
    const l = uma(dados({ semanas99, lancamentos: [c], casamentos: [{ chave: '99:sem1', lancamentoId: c.id }] }));
    expect(l).toMatchObject({ situacao: 'diferenca', caiuCentavos: 119_000 });
    expect(l.recebivel.caiu[0].como).toBe('mao');
    const solto = { ...c, situacao: 'so_no_banco' };
    expect(montar(dados({ semanas99, lancamentos: [solto], casamentos: [{ chave: '99:outra', lancamentoId: c.id }] })).livres).toEqual([solto]);
  });

  it('o crédito que contou num mês fechado, o de outra loja e o que não é da loja não casam', () => {
    const semanas99 = [semana99(120_689, [venda], { saqueEm: '2026-12-09' })];
    const c = credito('2026-12-09', 120_689);
    expect(uma(dados({ semanas99, lancamentos: [c] })).situacao).toBe('bateu');
    expect(uma(dados({ semanas99, lancamentos: [c], usadosEmOutroMes: new Set([c.id]) })).situacao).toBe('naocaiu');
    expect(uma(dados({ semanas99, lancamentos: [{ ...c, unidadeId: NORTE }] })).situacao).toBe('naocaiu');
    expect(uma(dados({ semanas99, lancamentos: [{ ...c, situacao: 'nao_e_da_loja' }] })).situacao).toBe('naocaiu');
    expect(uma(dados({ semanas99, lancamentos: [{ ...c, tipo: 'pix_cliente' }] })).situacao).toBe('naocaiu');
  });

  it('dois repasses do mesmo valor não ficam com o mesmo crédito', () => {
    const semanas99 = [semana99(120_689, [venda], { id: 'a', saqueEm: '2026-12-09' }), semana99(120_689, [venda], { id: 'b', saqueEm: '2026-12-10' })];
    const ls = linhas(dados({ semanas99, lancamentos: [credito('2026-12-10', 120_689)] }));
    expect(ls.map((l) => [l.recebivel.chave, l.situacao])).toEqual([['99:a', 'naocaiu'], ['99:b', 'bateu']]);
  });

  it('sem venda: só o crédito que ninguém identificou e que não tem venda do mesmo valor por perto', () => {
    const d = dados({
      lancamentos: [
        credito('2026-12-21', 25_000, { descricao: 'PIX REC J.' }),
        credito('2026-12-21', 4_990, { descricao: 'PIX REC M.' }),
        credito('2026-12-20', 60_000, { tipo: 'transferencia_contas' }),
        credito('2026-11-28', 31_000),
      ],
    });
    const creditos = semDono(montar(d).livres, d.mes);
    expect(creditos.map((c) => c.centavos)).toEqual([25_000, 4_990]);
    const rs = semVenda(creditos, [{ id: 'v1', unidadeId: CENTRO, dia: '2026-12-18', centavos: 4_990 }, { id: 'v2', unidadeId: CENTRO, dia: '2026-12-12', centavos: 25_000 }], d.lojas);
    expect(rs).toHaveLength(1);
    expect(rs[0]).toMatchObject({ canal: 'fora', nome: 'Pix recebido', semVenda: true });
    expect(avaliar(rs[0], [], d.ctx)).toMatchObject({ situacao: 'semvenda', conta: false, deviaCentavos: null });
  });

  it('o ajuste que a pessoa aceitou segue a linha, e o lote decidido não se mistura com os outros', () => {
    const lotes = [1, 2].map((dia) => informado({ de: `2026-11-0${dia}`, ate: `2026-11-0${dia}`, previsto: `2026-12-0${dia}`, brutoCentavos: 10_000, valorCentavos: 9_750 }));
    const ajuste: AjusteDePe = { id: 'aj', tipo: 'nao_caiu', centavos: 9_750, motivo: 'a maquininha compensou em outro lote', dia: '2026-12-15', por: null };
    const ls = linhas(dados({ informados: lotes, lancamentos: [credito('2026-12-02', 9_750)], ajustes: new Map([[`inf:${lotes[0].id}`, [ajuste]]]) }));
    expect(ls.map((l) => [l.recebivel.chave, l.situacao]).sort()).toEqual([[`inf:${lotes[0].id}`, 'aceito'], [`maq:${CENTRO}:2026-12:credito`, 'bateu']].sort());
  });
});
