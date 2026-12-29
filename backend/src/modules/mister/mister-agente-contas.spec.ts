import { entradaDoGraficoPorHora, periodoDaFerramenta, valoresEmReais, valoresSemConta } from './mister-agente.regras';

// A conta que a resposta faz sobre os próprios valores, e o gráfico por hora de um dia (ERR-591).

describe('o valor que não veio da consulta', () => {
  const pix = [{ pedidos: [{ valor: 58.95 }, { valor: 41.85 }] }];

  it('a soma certa dos valores que a resposta mostra não é invenção', () => {
    expect(valoresSemConta('Pix de R$ 58,95 e pedido de R$ 41,85. Somando, *R$ 100,80*.', pix)).toEqual([]);
    const contas = [{ itens: [{ v: 300 }, { v: 120 }, { v: 650.55 }, { v: 300 }, { v: 500 }] }];
    expect(valoresSemConta('R$ 300,00, R$ 120,00, R$ 650,55, R$ 300,00 e R$ 500,00. Total: R$ 1.870,55.', contas)).toEqual([]);
  });

  it('a diferença entre dois valores da resposta também é conta', () => {
    expect(valoresSemConta('De R$ 58,95 para R$ 41,85: R$ 17,10 a menos.', pix)).toEqual([]);
  });

  it('soma errada, valor solto e soma de valor que a resposta não mostrou são invenção', () => {
    expect(valoresSemConta('Pix de R$ 58,95 e pedido de R$ 41,85. Somando, R$ 100,90.', pix)).toEqual([10090]);
    expect(valoresSemConta('Você faturou R$ 9.999,99.', pix)).toEqual([999999]);
    expect(valoresSemConta('Somando tudo, R$ 100,80.', pix)).toEqual([10080]);
  });

  it('"R$ 15 mil" é quinze mil, e não quinze reais', () => {
    expect(valoresEmReais('R$ 15 mil, R$ 1,5 mil, R$15mil e R$ 2 milhões')).toEqual([1500000, 150000, 1500000, 200]);
  });

  it('em mil, vale o valor da consulta arredondado; o que não vem de nenhum, não', () => {
    const meses = [{ saiu: [16500, 15700, 16550], entrou: 10000 }];
    expect(valoresSemConta('As saídas passam de R$ 15 mil, e a entrada fica em R$ 10 mil.', meses)).toEqual([]);
    expect(valoresSemConta('Saiu perto de R$ 17 mil.', meses)).toEqual([]);
    expect(valoresSemConta('Saiu perto de R$ 90 mil.', meses)).toEqual([9000000]);
  });

  it('escrito por extenso, o valor arredondado não passa', () => {
    expect(valoresSemConta('Saiu R$ 15.000,00.', [{ saiu: 15700 }])).toEqual([1500000]);
    expect(valoresSemConta('O ticket médio fica em R$ 47,00.', [{ ticketMedio: 47.38 }])).toEqual([4700]);
  });

  it('em reais redondos, vale o valor da consulta arredondado ao real e a média arredondada (a c05 e a c70 de 25/11)', () => {
    // c70: "em torno de R$ 47" = o ticket médio de R$ 47,38 da consulta.
    expect(valoresSemConta('O ticket médio é quase igual em todos os dias (em torno de R$ 47).', [{ ticketMedio: 47.38 }])).toEqual([]);
    // c05: a média por dia de cada semana, "cerca de" — R$ 24.876,45 ÷ 5 e R$ 38.420,35 ÷ 7, arredondadas ao real.
    const semanas = [{ atual: { faturamento: 24876.45 }, anterior: { faturamento: 38420.35 } }];
    expect(valoresSemConta('Esta semana *R$ 24.876,45*, a passada *R$ 38.420,35*. Por dia, cerca de R$ 4.975 nesta e R$ 5.489 na passada.', semanas)).toEqual([]);
    // O redondo que não é nenhum desses continua solto.
    expect(valoresSemConta('Por dia, cerca de R$ 4.000 nesta semana.', semanas)).toEqual([400000]);
    expect(valoresSemConta('O ticket médio fica em R$ 52.', [{ ticketMedio: 47.38 }])).toEqual([5200]);
  });

  it('em reais redondos, o valor cortado no real também é a conta certa (a c05 de 11/12)', () => {
    // A resposta da c05 de 11/12: R$ 38.420,35 ÷ 7 = R$ 5.488,62, escrito "em torno de R$ 5.488" (cortado, não arredondado).
    const semanas = [{ atual: { faturamento: 24876.45 }, anterior: { faturamento: 38420.35 } }];
    const c05 = 'Esta semana *R$ 24.876,45*, a passada *R$ 38.420,35*. A média por dia ficou em torno de R$ 4.975 contra R$ 5.488.';
    expect(valoresSemConta(c05, semanas)).toEqual([]);
    // O valor da consulta cortado no real: o ticket de R$ 47,62 escrito "em torno de R$ 47" (e o arredondado, R$ 48).
    expect(valoresSemConta('O ticket médio fica em torno de R$ 47.', [{ ticketMedio: 47.62 }])).toEqual([]);
    expect(valoresSemConta('O ticket médio fica em torno de R$ 48.', [{ ticketMedio: 47.62 }])).toEqual([]);
    // O redondo que não é nem o arredondado nem o cortado continua solto.
    expect(valoresSemConta('A média por dia ficou em torno de R$ 5.487.', semanas)).toEqual([548700]);
    expect(valoresSemConta('A média por dia ficou em torno de R$ 5.490.', semanas)).toEqual([549000]);
    expect(valoresSemConta('O ticket médio fica em torno de R$ 46.', [{ ticketMedio: 47.62 }])).toEqual([4600]);
    // Com centavos, continua exato: o cortado só vale no valor redondo.
    expect(valoresSemConta('A média por dia ficou em R$ 5.488,00.', semanas)).toEqual([548800]);
  });

  it('resposta sem valor, ou só com valor da consulta, não tem o que apontar', () => {
    expect(valoresSemConta('Tudo certo por aqui.', pix)).toEqual([]);
    expect(valoresSemConta('O pedido foi de R$ 58,95.', pix)).toEqual([]);
  });

  it('resposta com valores demais não trava: aponta o solto', () => {
    const muitos = Array.from({ length: 30 }, (_, i) => i + 1);
    const texto = `${muitos.map((v) => `R$ ${v},00`).join(' ')} e R$ 999,99`;
    const ini = Date.now();
    expect(valoresSemConta(texto, [muitos])).toEqual([99999]);
    expect(Date.now() - ini).toBeLessThan(5_000); // o defeito levaria minutos: a máquina lenta não reprova (ERR-2040)
  });
});

describe('o gráfico por hora de um dia (ERR-591)', () => {
  const HOJE = '2026-11-13';
  const periodo = (en: Record<string, unknown>) => periodoDaFerramenta(entradaDoGraficoPorHora(en), HOJE, 'hoje');

  it('"ontem" pelo dia é ontem, e não hoje', () => {
    expect(periodo({ tipo: 'vendas_por_hora', dia: 'ontem' })).toMatchObject({ de: '2026-11-12', ate: '2026-11-12' });
    expect(periodo({ tipo: 'vendas_por_hora', dia: 'Ontem ' })).toMatchObject({ de: '2026-11-12', ate: '2026-11-12' });
  });

  it('um dia escrito vale como aquele dia; dia inválido é recusado', () => {
    expect(periodo({ tipo: 'vendas_por_hora', dia: '2026-11-05' })).toMatchObject({ de: '2026-11-05', ate: '2026-11-05' });
    expect(periodo({ tipo: 'vendas_por_hora', dia: 'semana' })).toHaveProperty('erro');
  });

  it('sem dia continua hoje; período e datas vencem o dia', () => {
    expect(periodo({ tipo: 'vendas_por_hora' })).toMatchObject({ de: HOJE, ate: HOJE });
    expect(periodo({ tipo: 'vendas_por_hora', dia: 'ontem', periodo: 'hoje' })).toMatchObject({ de: HOJE, ate: HOJE });
    expect(periodo({ tipo: 'vendas_por_hora', dia: 'ontem', de: '2026-11-03', ate: '2026-11-03' })).toMatchObject({ de: '2026-11-03' });
  });
});
