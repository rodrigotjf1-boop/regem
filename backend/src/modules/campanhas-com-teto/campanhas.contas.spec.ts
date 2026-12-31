import {
  contaDaVerba, custoEmCentavos, custoPorPedido, diaFraco, juntar, paraSePagar, pediramAMais, precoEmDm, quadroDoTeto, quemRecebe, sobraDoLote, sobrouDepois, vagasPara, veredito, type DiaDeVenda,
} from './campanhas.contas';

// Os números de `mockups/regem-campanhas-e-vagas.html`, no centavo. O protótipo os calcula na própria página, e o servidor dá os mesmos.

const parte = (nome: string, mensagens: number, tipo: 'marketing' | 'utilidade' = 'marketing') => ({ nome, mensagens, centavos: custoEmCentavos(mensagens, tipo) });

describe('o teto do mês', () => {
  const saiu = [parte('Frete grátis na chuva', 240), parte('Aniversário', 38), parte('Sentimos sua falta', 96), parte('Cashback vencendo', 52, 'utilidade')];
  const marcado = [parte('Véspera de Tiradentes', 120)];

  it('cada parte no centavo, e a soma é a das partes', () => {
    expect([precoEmDm('marketing'), precoEmDm('utilidade')]).toEqual([3217, 350]);
    expect(saiu.map((x) => x.centavos)).toEqual([7721, 1222, 3088, 182]);
    expect(quadroDoTeto(30000, saiu, marcado)).toEqual({ teto: 30000, saiu: 12213, marcado: 3860, cabe: 13927, chegou: false });
  });
  it('com as duas propostas de abril, sobram R$ 23,46; depois só da terça, R$ 74,93', () => {
    expect(13927 - custoEmCentavos(200) - custoEmCentavos(160)).toBe(2346);
    expect(13927 - custoEmCentavos(200)).toBe(7493);
  });
  it('chegou quando não cabe mais nem uma mensagem, e o que passou não vira número negativo', () => {
    expect(quadroDoTeto(12232, saiu, [])).toMatchObject({ cabe: 19, chegou: true });
    expect(quadroDoTeto(12246, saiu, [])).toMatchObject({ cabe: 33, chegou: false });
    expect(quadroDoTeto(10000, saiu, marcado)).toMatchObject({ cabe: 0, chegou: true });
  });
});

describe('o dia fraco', () => {
  const TERCAS = [226000, 219000, 208000, 215000, 204000, 212000];
  const MEDIAS: Record<number, number> = { 1: 312000, 3: 326000, 4: 348000, 5: 691000, 6: 785000, 0: 624000 };
  const semanas = (medias = MEDIAS, tercas = TERCAS): DiaDeVenda[] =>
    tercas.flatMap((t, i) => [{ dia: `t${i}`, diaDaSemana: 2, centavos: t }, ...Object.entries(medias).map(([d, centavos]) => ({ dia: `${d}-${i}`, diaDaSemana: Number(d), centavos }))]);

  it('a terça vende 35% menos que a segunda, a quarta e a quinta, há 6 semanas', () => {
    expect(diaFraco(semanas())).toMatchObject({ diaDaSemana: 2, media: 214000, vizinhos: 328667, queda: 35, semanas: 6 });
    expect(diaFraco(semanas())!.porDia.map((d) => d.media)).toEqual([312000, 214000, 326000, 348000, 691000, 785000, 624000]);
  });
  it('contra a sexta e o sábado, todo dia parece fraco: eles não entram na comparação', () => {
    expect(diaFraco(semanas({ ...MEDIAS, 1: 230000, 3: 225000, 4: 240000 }))).toBeNull();
  });
  it('com menos de seis semanas, ou só um vizinho, ainda não dá para dizer', () => {
    expect(diaFraco(semanas(MEDIAS, TERCAS.slice(1)))).toBeNull();
    expect(diaFraco(semanas({ 1: 312000, 5: 691000 }))).toBeNull();
  });
});

describe('a sobra do estoque', () => {
  it('62 kg, 6 kg por dia de 12 a 18 de abril: sobram 20 kg', () => expect(sobraDoLote(62, Array(7).fill(6))).toBe(20));
  it('o que se usa todo antes de vencer não sobra', () => expect(sobraDoLote(40, Array(7).fill(6))).toBe(0));
  it('com casas decimais, a conta não ganha poeira', () => expect(sobraDoLote(0.3, [0.1])).toBe(0.2));
});

describe('a proposta', () => {
  // [combinam, saíram, já receberam oferta] e [preço, ingredientes, embalagem], do desenho; o imposto e a taxa são 8% do preço.
  const sobraDe = (preco: number, ingredientes: number, embalagem: number) => preco - ingredientes - embalagem - Math.round(preco * 0.08);
  it.each([
    ['a terça fraca', [286, 23, 41], sobraDe(2990, 1410, 190), { podem: 222, controle: 22, recebem: 200, custo: 6434, sobra: 1151, precisa: 6 }],
    ['a batata que vai sobrar', [200, 8, 14], sobraDe(3290, 1520, 210), { podem: 178, controle: 18, recebem: 160, custo: 5147, sobra: 1297, precisa: 4 }],
    ['o Dia das Mães', [560, 27, 0], sobraDe(11990, 5480, 620), { podem: 533, controle: 53, recebem: 480, custo: 15442, sobra: 4931, precisa: 4 }],
  ])('%s', (_, [combinam, sairam, oferta], sobra, conta) => {
    const quem = quemRecebe(combinam, sairam, oferta, 10);
    const custo = custoEmCentavos(quem.recebem);
    expect({ podem: quem.podem, controle: quem.controle, recebem: quem.recebem, custo, sobra, precisa: paraSePagar(custo, sobra) }).toEqual(conta);
  });
  it('sem saber quanto sobra, ou sem sobrar nada, não promete em quantos pedidos se paga', () => {
    expect([paraSePagar(6434, null), paraSePagar(6434, 0), paraSePagar(6434, -120)]).toEqual([null, null, null]);
  });
  it.each([10, 20])('com %i de cada 100 sem receber, quantas pessoas chamar para que não recebam mais do que cabe', (pct) => {
    for (const maximo of [0, 1, 4, 9, 45, 200, 333]) {
      const n = vagasPara(maximo, pct);
      const recebem = (quantas: number) => quemRecebe(quantas, 0, 0, pct).recebem;
      expect([maximo, recebem(n) <= maximo, recebem(n + 1) > maximo]).toEqual([maximo, true, true]);
    }
  });
  it('quem saiu e quem já recebeu nunca deixam a conta negativa', () => expect(quemRecebe(10, 8, 5, 10)).toMatchObject({ podem: 0, controle: 0, recebem: 0 }));
});

describe('o resultado', () => {
  const CHUVA = { r: 240, p: 31, c: 27, q: 2 };
  const PASCOA = { r: 310, p: 52, c: 34, q: 2 };
  const COSTELA = { r: 180, p: 14, c: 20, q: 2 };
  const CARNAVAL = { r: 290, p: 38, c: 32, q: 2 };
  it.each([
    ['frete grátis na chuva', CHUVA, 710, 13, 1509, 'por_pouco'],
    ['combo da Páscoa', PASCOA, 1240, 33, 30947, 'valeu'],
    ['quarta da costela', COSTELA, 980, 0, -5791, 'nao_vendeu'],
    ['Carnaval em casa', CARNAVAL, 1160, 19, 12711, 'valeu'],
  ])('%s', (_, m, sobra, aMais, sobrou, qual) => {
    const custo = custoEmCentavos(m.r);
    expect([pediramAMais(m), sobrouDepois(m, sobra, custo), veredito(m, sobra, custo)]).toEqual([aMais, sobrou, qual]);
  });
  it('as quatro juntas: de cada 100, 13 pediram com a mensagem e 7 sem, e já dá para decidir', () => {
    expect(juntar([CHUVA, PASCOA, COSTELA, CARNAVAL])).toEqual({ r: 1020, p: 135, c: 113, q: 8, campanhas: 4, em100Com: 13, em100Sem: 7, daParaDecidir: true });
  });
  it('com 99 pessoas sem a mensagem ainda é uma pista; com 100, dá para decidir', () => {
    expect([juntar([{ r: 900, p: 90, c: 99, q: 5 }]).daParaDecidir, juntar([{ r: 900, p: 90, c: 100, q: 5 }]).daParaDecidir]).toEqual([false, true]);
  });
  it('sem ninguém de fora para comparar, não diz que valeu nem que não valeu', () => {
    const m = { r: 100, p: 30, c: 0, q: 0 };
    expect([pediramAMais(m), sobrouDepois(m, 900, 3217), veredito(m, 900, 3217)]).toEqual([null, null, 'sem_comparacao']);
    expect(juntar([])).toMatchObject({ em100Com: null, em100Sem: null, daParaDecidir: false });
  });
  it('sem saber quanto sobra de um pedido, diz que vendeu a mais e cala o valor', () => {
    expect([veredito(CHUVA, null, 7721), sobrouDepois(CHUVA, null, 7721)]).toEqual(['vendeu_mais', null]);
    // Sem venda a mais, o que ficou é só o custo, e isso se sabe.
    expect(sobrouDepois(COSTELA, null, 5791)).toBe(-5791);
  });
  it('vendeu a mais e não pagou as mensagens', () => expect(veredito(CHUVA, 100, 7721)).toBe('nao_se_pagou'));
});

describe('o anúncio pago', () => {
  // 11 dias de abril já somados, e a verba tem de durar até o dia 30.
  const ate30 = { diasCorridos: 11, diasQueFaltam: 19 };
  it('no Instagram, a verba acaba no 13º dia depois do 11: dia 24, seis antes do fim', () => {
    expect(contaDaVerba({ verba: 90000, gasto: 42000, ...ate30 })).toEqual({ acabaEmDias: 13, acabaAntes: true, sobra: -24545, porDiaDaqui: 2526 });
    expect(custoPorPedido(42000, 28)).toBe(1500);
  });
  it('no Google, sobram R$ 60', () => {
    expect(contaDaVerba({ verba: 60000, gasto: 19800, ...ate30 })).toEqual({ acabaEmDias: 23, acabaAntes: false, sobra: 6000, porDiaDaqui: 2115 });
    expect(custoPorPedido(19800, 33)).toBe(600);
  });
  it('sem gasto não há ritmo, e sem pedido não há custo por pedido', () => {
    expect(contaDaVerba({ verba: 40000, gasto: 0, ...ate30 })).toMatchObject({ acabaEmDias: null, acabaAntes: false });
    expect([custoPorPedido(5000, 0), custoPorPedido(5000, null)]).toEqual([null, null]);
  });
});
