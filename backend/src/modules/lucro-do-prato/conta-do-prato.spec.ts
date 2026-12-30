import { calcular, PROMO_PADRAO } from '../../common/calculadora-preco';
import { TAXAS_PADRAO, type Taxas } from '../conferencia/taxas.regras';
import {
  LUGARES,
  TEXTO_DO_TIPO,
  TIPOS,
  alvoDaSobra,
  contaMedia,
  contaNoLugar,
  corteDoGrupo,
  emCentavos,
  ganhoPorMes,
  mesesCompletos,
  ordenarPratos,
  porLugar,
  reajustar,
  resumir,
  sugerirPreco,
  tipoDoPrato,
  type Corte,
  type Lugar,
  type NoLugar,
  type TaxasDosLugares,
} from './conta-do-prato';
import { DO_DESENHO, HOJE_DO_DESENHO, INFLACAO_DO_DESENHO, PRATOS_DO_DESENHO, TAXAS_DO_DESENHO, pratoDoDesenho, type PratoDoDesenho } from './desenho-do-lucro.teste-spec';

// As contas do lucro de cada prato, contra os números do script do protótipo e contra a calculadora de preço.

const lugaresDe = (p: PratoDoDesenho, t: TaxasDosLugares = DO_DESENHO): NoLugar[] =>
  LUGARES.filter((l) => p.precos[l] !== null && p.custo).map((lugar) => {
    const conta = contaNoLugar(lugar, p.precos[lugar]!, p.custo!, t);
    return { lugar, conta, vendeu: p.vendeu[lugar], sobrou: Math.round(conta.sobra * p.vendeu[lugar]) };
  });
const vendaDe = (p: PratoDoDesenho) => LUGARES.reduce((n, l) => n + p.vendeu[l], 0);
const comCusto = PRATOS_DO_DESENHO.filter((p) => p.custo);
const cortes = new Map(
  [...new Set(PRATOS_DO_DESENHO.map((p) => p.grupo))].map((g) => [
    g,
    corteDoGrupo(comCusto.filter((p) => p.grupo === g).map((p) => ({ vendeu: vendaDe(p), ...resumir(lugaresDe(p)) }))) as Corte,
  ]),
);

describe('a conta de cada prato em cada lugar', () => {
  it.each(comCusto.map((p) => [p.nome, p] as const))('%s: a sobra em cada lugar, o que sobrou e a média são os do desenho', (_nome, p) => {
    const lugares = lugaresDe(p);
    expect(porLugar((l) => lugares.find((x) => x.lugar === l)?.conta.sobra ?? null)).toEqual(p.sobras);
    const r = resumir(lugares);
    expect(r.sobrou).toBe(p.sobrou);
    expect(Math.round(r.media)).toBe(p.media);
    expect([r.pior, r.melhor]).toEqual(['ifood', 'balcao']);
  });

  it('as partes de um prato no iFood fecham na sobra, como na barra da primeira aba do desenho', () => {
    const p = pratoDoDesenho('exec');
    const c = contaNoLugar('ifood', 3690, p.custo!, DO_DESENHO);
    expect(c).toEqual({ preco: 3690, custo: 1790, taxa: 561, imposto: 221, entrega: 190, sobra: 928 });
    expect(c.preco - c.custo - c.taxa - c.imposto - c.entrega).toBe(c.sobra);
  });

  it('no salão não há embalagem de entrega nem entrega, e o que sobrou por lugar soma como no desenho', () => {
    expect(contaNoLugar('balcao', 3490, pratoDoDesenho('exec').custo!, DO_DESENHO).entrega).toBe(0);
    const doLugar = (l: Lugar) => comCusto.filter((p) => p.precos[l] !== null).map((p) => lugaresDe(p).find((x) => x.lugar === l)!);
    const soma = porLugar((l) => ({
      sobrou: doLugar(l).reduce((n, x) => n + x.sobrou, 0),
      vendeu: doLugar(l).reduce((n, x) => n + x.conta.preco * x.vendeu, 0),
    }));
    expect(soma).toEqual({
      balcao: { sobrou: 1731182, vendeu: 3506790 },
      cardapio: { sobrou: 500105, vendeu: 1103920 },
      ifood: { sobrou: 753250, vendeu: 2414650 },
      '99food': { sobrou: 204305, vendeu: 582050 },
    });
  });

  it('centavo inteiro sem o ruído do ponto flutuante', () => {
    expect([emCentavos(1.005), emCentavos(0.1 + 0.2), emCentavos(17.9), emCentavos(0)]).toEqual([101, 30, 1790, 0]);
  });
});

describe('a conta é a da calculadora de preço (LP-2)', () => {
  // As taxas que a calculadora aceita: o Simples pela faixa, a antecipação, a taxa fixa do app, a parte paga na porta, a base da comissão.
  const variantes: [string, Taxas][] = [
    ['as de referência', TAXAS_PADRAO],
    ['as do desenho', TAXAS_DO_DESENHO],
    ['o app entrega, com taxa fixa', { ...TAXAS_PADRAO, ifood: { ...TAXAS_PADRAO.ifood, plano: 'app', app: { com: 23, pag: 3.2, taxaFixa: 7.9 } } }],
    ['com antecipação e Simples pelo faturamento', { ...TAXAS_PADRAO, geral: { ...TAXAS_PADRAO.geral, antecipa: true, antec: 1.99, rbt12: 912_345.67, itensPedido: 2.4 } }],
    ['metade paga na porta', { ...TAXAS_PADRAO, ifood: { ...TAXAS_PADRAO.ifood, parteNaEntrega: 50 }, '99food': { ...TAXAS_PADRAO['99food'], plano: 'loja', parteNaEntrega: 35.5 } }],
  ];
  const vendas = { rbt12: 480_000, rbt12Motivo: null, itensPorPedido: 1.8, pedidos: 40, parteNaEntrega: { ifood: { pct: 12.5, pedidos: 30 }, '99food': { pct: null, pedidos: 0 } }, dias: 90 };

  it.each(variantes)('iFood e 99, %s: cada parte é a dela em centavos, e a sobra é o lucro dela', (_nome, taxas) => {
    let casos = 0;
    for (const canal of ['ifood', '99food'] as const)
      for (const v of [null, vendas])
        for (const preco of [590, 1990, 3690, 12890])
          for (const custo of [{ ficha: 233, embalagem: 0 }, { ficha: 1790, embalagem: 110 }, { ficha: 4105, embalagem: 77 }]) {
            const c = contaNoLugar(canal, preco, custo, { taxas, vendas: v, pagamento: { balcao: 9, cardapio: 9 } });
            const daCalculadora = calcular({ custo: custo.ficha / 100, emb: custo.embalagem / 100 }, canal, taxas[canal].plano, taxas, v, PROMO_PADRAO).com(preco / 100);
            expect(c.taxa).toBe(emCentavos(daCalculadora.comissao + daCalculadora.pagamento + daCalculadora.antecipacao));
            expect(c.imposto).toBe(emCentavos(daCalculadora.imposto));
            // Três partes arredondadas ao centavo: a sobra nunca se afasta mais que 1,5 centavo do lucro da calculadora.
            expect(Math.abs(c.sobra - daCalculadora.lucro * 100)).toBeLessThanOrEqual(1.5 + 1e-6);
            casos++;
          }
    expect(casos).toBe(48);
  });

  it('salão e cardápio: a mesma conta sem comissão, com o que a forma de pagamento custa e o imposto da loja', () => {
    const taxas: Taxas = { ...TAXAS_PADRAO, geral: { ...TAXAS_PADRAO.geral, antecipa: true, rbt12: 300_000 } };
    const custo = { ficha: 1000, embalagem: 150 };
    const t: TaxasDosLugares = { taxas, vendas: null, pagamento: { balcao: 2.4, cardapio: 0.99 } };
    const efetiva = ((300_000 * 0.073 - 5940) / 300_000) * 100;
    // A antecipação é do repasse do aplicativo: não entra no que a loja recebe direto.
    expect(contaNoLugar('balcao', 3000, custo, t)).toEqual({ preco: 3000, custo: 1000, taxa: 72, imposto: Math.round(30 * efetiva), entrega: 0, sobra: 3000 - 1000 - 72 - Math.round(30 * efetiva) });
    const c = contaNoLugar('cardapio', 3000, custo, t);
    expect([c.taxa, c.entrega]).toEqual([30, 150 + 80]);
  });
});

describe('os quatro tipos (LP-4)', () => {
  it('os cortes de cada grupo são os do desenho, com o prato sem custo fora da soma e da quantidade', () => {
    expect(cortes.get('Pratos')!.venda).toBeCloseTo(142.275, 10);
    expect(cortes.get('Pratos')!.sobra).toBeCloseTo(1200.2853628536286, 8);
    expect(cortes.get('Lanches e porções')!.venda).toBeCloseTo(298.9, 10);
    expect(cortes.get('Lanches e porções')!.sobra).toBeCloseTo(1315.6471506635442, 8);
    expect(cortes.get('Bebidas e doces')!.venda).toBeCloseTo(275.3333333333, 8);
    expect(cortes.get('Bebidas e doces')!.sobra).toBeCloseTo(447.1745762711864, 8);
    // Com o Caldo do dia valendo zero, a venda do grupo Pratos cairia para 70% de 877 ÷ 5: 122,78 em vez de 142,28.
    const comOSemCusto = [...comCusto.filter((p) => p.grupo === 'Pratos').map((p) => ({ vendeu: vendaDe(p), ...resumir(lugaresDe(p)) })), { vendeu: 64, comConta: 64, sobrou: 0 }];
    expect((corteDoGrupo(comOSemCusto) as Corte).venda).toBeCloseTo(122.78, 8);
  });

  it.each(comCusto.map((p) => [p.nome, p] as const))('%s cai no tipo do desenho', (_nome, p) => {
    expect(tipoDoPrato({ vendeu: vendaDe(p), ...resumir(lugaresDe(p)) }, cortes.get(p.grupo)!)).toBe(p.tipo);
  });

  it('"Dá prejuízo" vem antes de tudo: o que mais vende e perde num lugar só não é "vende e sobra bem"', () => {
    const corte = { venda: 1, sobra: 1 };
    expect(tipoDoPrato({ vendeu: 900, media: 900, perde: true }, corte)).toBe('preju');
    expect(tipoDoPrato({ vendeu: 900, media: 900, perde: false }, corte)).toBe('vb');
    expect(tipoDoPrato({ vendeu: 900, media: 900, perde: true }, { semCorte: 'poucos', pratos: 2 })).toBe('preju');
  });

  it('grupo com menos de 3 pratos, ou sem venda no período, não separa em tipos e diz por quê', () => {
    const um = { vendeu: 10, comConta: 10, sobrou: 1000 };
    expect(corteDoGrupo([um, um])).toEqual({ semCorte: 'poucos', pratos: 2 });
    const parado = { vendeu: 0, comConta: 0, sobrou: 0 };
    expect(corteDoGrupo([parado, parado, parado])).toEqual({ semCorte: 'sem_venda', pratos: 3 });
    expect(tipoDoPrato({ vendeu: 0, media: 900, perde: false }, corteDoGrupo([um, um]))).toBe('sem_tipo');
    expect(corteDoGrupo([um, um, um])).toEqual({ venda: 7, sobra: 100 });
  });

  it('a venda num lugar sem preço conta para o corte da venda, e não puxa a sobra para baixo', () => {
    // 40 vendidos na 99, que hoje não tem preço: o prato vende 100, mas a sobra se mede nos 60 que têm conta.
    const c = corteDoGrupo([
      { vendeu: 100, comConta: 60, sobrou: 60_000 },
      { vendeu: 100, comConta: 100, sobrou: 100_000 },
      { vendeu: 100, comConta: 100, sobrou: 100_000 },
    ]) as Corte;
    expect(c.venda).toBeCloseTo(70, 10);
    expect(c.sobra).toBe(1000);
  });

  it('a lista sai na ordem do que pede ação, e o empate não muda de lugar', () => {
    const pratos = PRATOS_DO_DESENHO.map((p) => ({ id: p.id, tipo: p.tipo, vendeu: vendaDe(p) }));
    const ordem = ['escond', 'refri', 'exec', 'batata', 'pudim', 'salada', 'pernil', 'caldo', 'burger', 'suco', 'parmeg'];
    expect(ordenarPratos(pratos).map((p) => p.id)).toEqual(ordem);
    expect(ordenarPratos([...pratos].reverse()).map((p) => p.id)).toEqual(ordem);
    const iguais = ['c', 'a', 'b'].map((id) => ({ id, tipo: 'pp' as const, vendeu: 3 }));
    expect(ordenarPratos(iguais).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(Object.keys(TEXTO_DO_TIPO).sort()).toEqual([...TIPOS].sort());
  });
});

describe('o preço sugerido', () => {
  const sugestao = (id: string, lugar: Lugar) => {
    const p = pratoDoDesenho(id);
    const l = lugaresDe(p);
    const r = resumir(l);
    const alvo = alvoDaSobra(l.find((x) => x.lugar === r.melhor)!.conta.sobra, cortes.get(p.grupo)!)!;
    const s = sugerirPreco((preco) => contaNoLugar(lugar, preco, p.custo!, DO_DESENHO), p.precos[lugar]!, alvo, true);
    if (!s || s === 'demais') return s;
    return { preco: s.preco, sobra: s.conta.sobra, ganho: ganhoPorMes(l.find((x) => x.lugar === lugar)!.conta, s.conta, p.vendeu[lugar]) };
  };

  it('as duas sugestões do desenho saem da regra: o preço, o que passa a deixar e o que volta por mês', () => {
    expect(sugestao('escond', 'ifood')).toEqual({ preco: 3590, sobra: 489, ganho: 35264 });
    expect(sugestao('exec', 'ifood')).toEqual({ preco: 4090, sobra: 1243, ganho: 46620 });
  });

  const noIfood = (id: string) => (preco: number) => contaNoLugar('ifood', preco, pratoDoDesenho(id).custo!, DO_DESENHO);

  it('o lugar que já deixa o alvo não muda, e subida acima de 35% não vira sugestão', () => {
    const conta = noIfood('exec');
    expect(sugerirPreco(conta, 3690, 928, true)).toBeNull();
    expect(sugerirPreco(conta, 3690, 928 + 5000, true)).toBe('demais');
  });

  it('termina em ,90 só quando a loja arredonda; sem arredondar, é o primeiro centavo que alcança', () => {
    const conta = noIfood('escond');
    const exato = sugerirPreco(conta, 2890, 483, false);
    if (!exato || exato === 'demais') throw new Error('faltou a sugestão');
    expect(exato.conta.sobra).toBeGreaterThanOrEqual(483);
    expect(conta(exato.preco - 1).sobra).toBeLessThan(483);
    expect(exato.preco).toBeLessThan(3590);
    // Um preço quebrado sobe primeiro para o ,90 do mesmo real.
    const doMeio = sugerirPreco(conta, 3550, 480, true);
    expect(doMeio && doMeio !== 'demais' && doMeio.preco).toBe(3590);
  });

  it('o alvo é o menor entre o melhor lugar e a média do grupo; sem nenhum positivo, não há alvo', () => {
    expect(alvoDaSobra(1390, { venda: 1, sobra: 1200.28 })).toBe(1200.28);
    expect(alvoDaSobra(483, { venda: 1, sobra: 1200.28 })).toBe(483);
    expect(alvoDaSobra(-10, { venda: 1, sobra: 700 })).toBe(700);
    expect(alvoDaSobra(483, { semCorte: 'poucos', pratos: 2 })).toBe(483);
    expect(alvoDaSobra(-10, { semCorte: 'poucos', pratos: 2 })).toBeNull();
  });
});

describe('o reajuste do ano (LP-8)', () => {
  it('os três pratos sem subir há 12 meses, com o preço novo de cada lugar e o que volta, como no desenho', () => {
    const casos = PRATOS_DO_DESENHO.filter((p) => p.custo && mesesCompletos(p.subiu, HOJE_DO_DESENHO) >= 12)
      .sort((a, b) => (a.subiu < b.subiu ? -1 : 1))
      .map((p) => {
        const novos = LUGARES.map((l) => reajustar(p.precos[l]!, INFLACAO_DO_DESENHO));
        const ganho = LUGARES.reduce((n, l, i) => n + ganhoPorMes(contaNoLugar(l, p.precos[l]!, p.custo!, DO_DESENHO), contaNoLugar(l, novos[i], p.custo!, DO_DESENHO), p.vendeu[l]), 0);
        return { id: p.id, novos, ganho };
      });
    expect(casos).toEqual([
      { id: 'batata', novos: [2350, 2350, 2350, 2350], ganho: 51950 },
      { id: 'refri', novos: [800, 800, 850, 850], ganho: 35780 },
      { id: 'suco', novos: [1300, 1300, 1400, 1400], ganho: 30865 },
    ]);
  });

  it.each(PRATOS_DO_DESENHO.map((p) => [p.nome, p] as const))('%s: os meses desde a última subida', (_nome, p) => {
    expect(mesesCompletos(p.subiu, HOJE_DO_DESENHO)).toBe(p.meses);
  });

  it('o reajuste nunca baixa o preço, e o que não chega ao degrau de 50 centavos fica como está', () => {
    expect(reajustar(420, 100)).toBe(420); // 4,242 iria para 4,00
    expect(reajustar(200, 679)).toBe(200); // 2,1358 iria para 2,00
    expect(reajustar(1990, 679)).toBe(2150);
    expect(reajustar(1990, 0)).toBe(2000);
  });

  it('meses completos: o dia do mês ainda não chegou, virada de ano e o mesmo dia', () => {
    expect([
      mesesCompletos('2026-01-31', '2026-02-28'),
      mesesCompletos('2026-01-28', '2026-02-28'),
      mesesCompletos('2025-12-31', '2027-01-01'),
      mesesCompletos('2026-05-05', '2026-05-05'),
    ]).toEqual([0, 1, 12, 0]);
  });
});

describe('várias lojas na mesma tela', () => {
  it('a conta é a média pela venda de cada loja, e as partes continuam fechando na sobra', () => {
    const a = contaNoLugar('ifood', 3690, { ficha: 1790, embalagem: 110 }, DO_DESENHO);
    const b = contaNoLugar('ifood', 3690, { ficha: 2090, embalagem: 110 }, DO_DESENHO);
    const m = contaMedia([{ conta: a, vendeu: 30 }, { conta: b, vendeu: 10 }]);
    expect(m.custo).toBe(1865);
    expect(m.preco - m.custo - m.taxa - m.imposto - m.entrega).toBe(m.sobra);
    expect(contaMedia([{ conta: a, vendeu: 0 }, { conta: b, vendeu: 0 }]).custo).toBe(1940);
    expect(contaMedia([{ conta: a, vendeu: 0 }])).toBe(a);
  });
});
