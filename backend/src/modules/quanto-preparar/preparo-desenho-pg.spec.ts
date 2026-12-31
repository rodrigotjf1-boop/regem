import { ACERTO, contextoDe, refazer, resumir, SEMANAS } from './dias-parecidos';
import { HOJE, itensDoDesenho, NUMEROS_DO_DESENHO } from './desenho-do-preparo.teste-spec';
import { abrirABancada, AGORA, as, noDesenho, semearODesenho, servicosDo, URL_PG, type Bancada, type Desenho } from './preparo.semente.teste-spec';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DESENHO INTEIRO, DO BANCO PARA A TELA: as duas lojas do protótipo com 158 dias de venda, e a lista, a gaveta e o previsto e real com os
// números que o dono aprovou.
(URL_PG ? describe : describe.skip)('o quanto preparar no banco, com as duas lojas do desenho', () => {
  jest.setTimeout(240_000);
  let b: Bancada;
  let d: Desenho;
  let s: ReturnType<typeof servicosDo>;
  let lista: Awaited<ReturnType<ReturnType<typeof servicosDo>['tela']['lista']>>;

  beforeAll(async () => {
    b = await abrirABancada('preparo_desenho');
    d = await semearODesenho(b, 3399971);
    s = servicosDo(b);
    lista = await s.tela.lista(d.presidente, null, AGORA);
  });
  afterAll(() => b?.fechar());

  const linha = (id: string): any => lista.itens.find((l) => noDesenho(d, l) === id);

  it('a lista sai com as situações, as quantidades e as horas do desenho', () => {
    expect(lista.falharam).toEqual([]);
    const esperado = NUMEROS_DO_DESENHO.map(([id, situacao, fazer, deveSair, comeca]) => [id, situacao, situacao === 'aberta' ? 0 : fazer, deveSair, situacao === 'aberta' ? null : comeca]);
    const veio = NUMEROS_DO_DESENHO.map(([id]) => linha(id)).map((l, k) => [NUMEROS_DO_DESENHO[k][0], l?.situacao, l?.fazer, l?.deveSair, l?.comecarAs]);
    expect(veio).toEqual(esperado.map(([id, situacao, fazer, deveSair, comeca]) => [id, situacao, fazer, deveSair === null ? null : arredonda(id as string, deveSair as number), comeca]));
    // A ordem aberta mostra a quantidade dela, a hora em que começa e a em que foi aberta.
    expect(linha('batata-c').ordem).toEqual({ quantidade: 24, unidade: 'kg', abertaAs: '13:32', comeca: '16:45', pronto: '18:00', pronta: false, quantas: 1 });
    expect(lista.itens.map((l) => l.situacao)).toEqual([...lista.itens.map((l) => l.situacao)].sort((x, y) => ORDEM.indexOf(x) - ORDEM.indexOf(y)));
  });
  const ORDEM = ['abrir', 'mostra', 'cedo', 'tem', 'aberta'];
  const arredonda = (id: string, v: number) => (/burger|brownie/.test(id) ? Math.round(v) : Math.round(v * 10) / 10);

  it('os 60 dias refeitos do banco são os do desenho', async () => {
    const acertos = await s.tela.acertos(d.presidente, null, AGORA);
    for (const x of itensDoDesenho()) {
      const daqui = acertos.itens.find((l) => noDesenho(d, l) === x.id)!;
      const prova = resumir(refazer(x.serie, contextoDe(x.contexto.loja), HOJE));
      if (prova.n < 14) expect(daqui.prova).toBeNull();
      // O dia que acabou cedo se completa aqui pelos pedidos de verdade, e não pelo número redondo do desenho.
      else expect([x.id, daqui.prova!.dias, daqui.prova!.conta, daqui.prova!.semana]).toEqual([x.id, prova.n, expect.closeTo(prova.conta, 2), expect.closeTo(prova.semana, 2)]);
    }
    expect(acertos.erro).toEqual({ itens: 12, conta: expect.closeTo(0.0953, 2), semana: expect.closeTo(0.1235, 2), ganhaEm: 11 });
    expect(acertos.ontem.itens).toBe(12);
    expect(acertos.ontem.fugiram.every((f) => f.acabouAs !== null || f.parte === null || f.parte > ACERTO)).toBe(true);
    expect(acertos.piores.map((p) => p.dia)).toContain('2027-05-09');
    expect(acertos.itens.find((l) => noDesenho(d, l) === 'cebola-n')).toMatchObject({ situacao: 'vivo' });
    expect(acertos.itens.find((l) => noDesenho(d, l) === 'brownie-n')).toMatchObject({ situacao: 'mostra' });
  });

  it('diz o que pesa hoje: a sexta, a chuva de cada loja e a data de amanhã, que ela só viveu uma vez', () => {
    const [c, n] = [d.lojas.c, d.lojas.n].map((id) => lista.lojas.find((l) => l.id === id)!);
    expect([c.semana, n.semana]).toEqual([{ olhei: SEMANAS, valem: 5 }, { olhei: SEMANAS, valem: 5 }]);
    expect([c.chuva, n.chuva]).toEqual([
      { vezes: 11, variacao: expect.closeTo(-0.10400525895666057, 6), vale: true }, { vezes: 11, variacao: expect.closeTo(0.07665762878974602, 6), vale: true },
    ]);
    expect(c.dataDeAmanha).toMatchObject({ dia: '2027-06-12', nome: 'Dia dos Namorados', vezes: 1, variacao: expect.closeTo(0.31, 9), vale: false, podeContar: true });
    expect(c.dataDeAmanha!.exemplo).toMatchObject({ nome: 'Hambúrguer de 150 g', unidade: 'un' });
    expect([c.nova, c.fechada, c.dataDeHoje]).toEqual([false, null, null]);
  });

  it('o freezer pede pacotes fechados, pela conta de amanhã', () => {
    const c = lista.lojas.find((l) => l.id === d.lojas.c)!;
    expect(c.freezer.map((g) => [g.nome, g.pacote, g.tem])).toEqual([['Carne moída', 2, 3], ['Pão de brioche', 12, 24]]);
    // O pão vai um em cada hambúrguer, e a carne, 150 g: o mesmo preparo de amanhã nas duas contas.
    const [carne, pao] = c.freezer;
    expect(pao.quanto).toBe(pao.pacotes * 12);
    expect((pao.quanto + 24) * 0.15).toBeGreaterThan(carne.quanto + 3 - 2 - 12 * 0.15);
    expect(carne.quanto).toBe(carne.pacotes * 2);
  });

  it('a gaveta abre a conta: os dias que entraram, os de fora com o porquê e quem usa', async () => {
    const g = await s.tela.item(d.presidente, null, { loja: d.lojas.c, item: d.de.burger.item }, AGORA);
    expect(g.parecidos).toHaveLength(8);
    expect(g.parecidos.filter((p) => p.fora).map((p) => [p.dia, p.fora])).toEqual([
      ['2027-05-28', { tipo: 'data', nome: 'Emenda do feriado' }], ['2027-04-30', { tipo: 'chuva', nome: 'Tinha previsão de chuva' }], ['2027-04-23', { tipo: 'data', nome: 'São Jorge' }],
    ]);
    const cedo = g.parecidos.find((p) => p.dia === '2027-05-14')!;
    expect(cedo).toMatchObject({ acabouAs: '21:40', parte: expect.closeTo(0.88, 2), fora: null });
    expect(cedo.precisou!).toBeGreaterThan(cedo.saiu);
    expect(g.quemUsa).toEqual([{ nome: 'Duplo da Praça', quanto: 2 }, { nome: 'Bacon e cheddar', quanto: 1 }, { nome: 'Da Casa', quanto: 1 }]);
    expect(g.conta).toMatchObject({ dias: g.parecidos.filter((p) => !p.fora).length, chuva: { nome: 'Previsão de chuva', vezes: 11 }, data: null, folga: { pct: 5 }, folgaDeFabrica: 5, folgaEmTudo: false, tem: 12, temDeQuem: 'estoque' });
    // As partes da conta somam o que deve sair.
    expect(g.conta!.media + g.conta!.chuva!.soma).toBeCloseTo(g.linha.deveSair!, -0.5);
    expect(g.pelaReceita).toBe(false);
    expect(g.tempo).toEqual({ minutos: 72, ordens: 3 });
    expect(g.ultimos).toHaveLength(7);
  });

  it('nenhum valor em reais sai daqui: nem o custo da receita, que separa a folga', async () => {
    const tudo = JSON.stringify([lista, await s.tela.item(d.gerente, d.lojas.n, { loja: d.lojas.n, item: d.de.burger.item }, AGORA), await s.tela.acertos(d.gerente, d.lojas.n, AGORA)]);
    expect(tudo).not.toMatch(/custo_|"custo"|centavos|preco|valorEm/i);
  });

  it('o gerente só vê a loja dele, e a conta guardada não atravessa de uma loja para a outra', async () => {
    const dele = await s.tela.lista(d.gerente, d.lojas.n, AGORA);
    expect(dele.lojas.map((l) => l.id)).toEqual([d.lojas.n]);
    expect(dele.itens.map((l) => noDesenho(d, l)).sort()).toEqual(NUMEROS_DO_DESENHO.map(([id]) => id).filter((id) => id.endsWith('-n')).sort());
    expect(dele.eu).toEqual({ presidente: false, gestao: true });
    await expect(s.tela.item(d.gerente, d.lojas.n, { loja: d.lojas.c, item: d.de.burger.item }, AGORA)).rejects.toMatchObject({ response: { code: 'LOJA_NAO_ENCONTRADA' } });
  });

  it('a mesma lista abre de novo sem refazer a conta, e a venda nova só entra na conta de amanhã', async () => {
    const guardada = async () => (await b.q('select feita_em, marca from preparo_loja where unidade_id = $1', [d.lojas.c]))[0];
    const antes = await guardada();
    await d.casa.saiu(d.lojas.c, d.de.burger.item, { [HOJE]: 9 }, { hora: '13:50' });
    const depois = await s.tela.lista(d.presidente, d.lojas.c, as(HOJE, '14:20'));
    expect(await guardada()).toEqual(antes);
    const l = depois.itens.find((x) => x.item === d.de.burger.item)!;
    // Saíram 9: o estoque baixou 9, e a conta do dia inteiro já os tinha. O que falta fazer é o mesmo.
    expect([l.saiuHoje, l.tem, l.deveSair, l.fazer]).toEqual([9, 3, linha('burger-c').deveSair, linha('burger-c').fazer]);
    // Uma hora depois, ela se refaz: a venda que a loja demorou a mandar entra.
    await s.tela.lista(d.presidente, d.lojas.c, as(HOJE, '15:30'));
    expect((await guardada()).feita_em).not.toEqual(antes.feita_em);
  });
});
