import { contaDaLoja, quantasNoites, type Lido } from './quanto-custa.contas';
import { umAMais } from './quanto-custa.service';

// "QUANTO CUSTA" SEM BANCO: as duas lojas do protótipo, de 20/08 a 16/09/2027 (hoje é sexta, 17/09), e as bordas da comparação.
const HOJE = '2027-09-17';
const corridas = (dias: Record<string, number>, centavos: number, entregas = 1) => Object.entries(dias).flatMap(([dia, n]) => Array.from({ length: n }, () => ({ dia: `2027-${dia}`, centavos, entregas })));
const CENTRO: Lido = {
  corridas: corridas({ '08-20': 5, '08-21': 2, '08-24': 1, '08-27': 6, '08-28': 3, '09-01': 1, '09-03': 4, '09-04': 2, '09-08': 1, '09-10': 7, '09-11': 3 }, 1080),
  taxa: 35 * 800, aConferir: 0, primeira: '2027-08-20', casa: { entregas: 1190, noites: 58, pagas: 1000, custo: 58 * 6000 + 1190 * 600 }, umAMais: { diaria: 6000, porEntrega: 600 },
};
const NORTE: Lido = {
  corridas: corridas({ '08-20': 1, '08-21': 1, '08-28': 1, '09-03': 1, '09-10': 1, '09-11': 1 }, 920),
  taxa: 6 * 700, aConferir: 0, primeira: '2027-08-20', casa: { entregas: 540, noites: 30, pagas: 0, custo: 30 * 6000 + 540 * 600 }, umAMais: { diaria: 6000, porEntrega: 600 },
};

describe('"Quanto custa", do entregador de fora', () => {
  it('a Loja Centro do protótipo: 22 corridas em 4 sextas, e um a mais só vale a partir de 13', () => {
    expect(contaDaLoja(CENTRO, HOJE, 4)).toEqual({
      deFora: { corridas: 35, entregas: 35, centavos: 37800, medio: 1080, taxa: 28000, pos: 9800, aConferir: 0 },
      daCasa: { entregas: 1190, noites: 58, pagas: 1000, porEntrega: 892 },
      dias: [{ dia: 5, corridas: 22, entregas: 22 }, { dia: 6, corridas: 10, entregas: 10 }, { dia: 3, corridas: 2, entregas: 2 }, { dia: 2, corridas: 1, entregas: 1 }],
      semanasDeHistoria: 4, basta: true,
      umAMais: { diaria: 6000, porEntrega: 600, dia: 5, porNoite: 5.5, aPartirDe: 13, vale: false, motivo: null },
    });
  });

  it('a Loja Norte do protótipo: 933 da casa contra 920 de fora, e a partir de 19 na sexta', () => {
    expect(contaDaLoja(NORTE, HOJE, 4)).toMatchObject({ deFora: { corridas: 6, medio: 920, pos: 1320 }, daCasa: { porEntrega: 933 }, umAMais: { dia: 5, porNoite: 0.75, aPartirDe: 19, vale: false } });
  });

  it('vale quando a média da noite chega na conta, e não uma corrida antes', () => {
    const sextas = (porNoite: number) => contaDaLoja({ ...CENTRO, corridas: corridas({ '08-20': porNoite, '08-27': porNoite, '09-03': porNoite, '09-10': porNoite }, 1080) }, HOJE, 4).umAMais;
    expect([sextas(12)?.vale, sextas(13)?.vale]).toEqual([false, true]);
  });

  it('dois pedidos na mesma corrida são duas entregas: a média é por entrega, como a do da casa', () => {
    // 4 sextas com 3 corridas de dois pedidos, e 4 sábados com 5 de um só.
    const l = { ...CENTRO, corridas: [...corridas({ '08-20': 3, '08-27': 3, '09-03': 3, '09-10': 3 }, 1300, 2), ...corridas({ '08-21': 5, '08-28': 5, '09-04': 5, '09-11': 5 }, 1000)] };
    const c = contaDaLoja(l, HOJE, 4);
    expect(c.deFora).toMatchObject({ corridas: 32, entregas: 44, centavos: 35600, medio: 809 });
    expect([c.dias, c.umAMais!.dia, c.umAMais!.porNoite]).toEqual([[{ dia: 5, corridas: 12, entregas: 24 }, { dia: 6, corridas: 20, entregas: 20 }], 5, 6]);
  });

  it('a média da noite conta só as noites em que a loja já chamava um de fora', () => {
    // 22 corridas em 4 sextas: 5,5 por noite, tenha a pessoa pedido 4, 8 ou 12 semanas.
    expect([4, 8, 12].map((s) => contaDaLoja(CENTRO, HOJE, s).umAMais?.porNoite)).toEqual([5.5, 5.5, 5.5]);
    // Com história de sobra, as noites são as do período pedido.
    expect(contaDaLoja({ ...CENTRO, primeira: '2027-01-08' }, HOJE, 8).umAMais?.porNoite).toBe(2.75);
    // Da sexta 20/08 até a véspera da sexta 17/09: 4 sextas, 4 quintas; de um dia para ele mesmo, nenhuma.
    expect([quantasNoites(5, '2027-08-20', HOJE), quantasNoites(4, '2027-08-20', HOJE), quantasNoites(5, '2027-08-21', HOJE), quantasNoites(5, HOJE, HOJE)]).toEqual([4, 4, 3, 0]);
  });

  it('com menos de 4 semanas de corridas, mostra o que houve e não compara', () => {
    expect(contaDaLoja({ ...CENTRO, primeira: '2027-08-21' }, HOJE, 4)).toMatchObject({ semanasDeHistoria: 3, basta: false, umAMais: null, deFora: { corridas: 35 } });
    expect(contaDaLoja({ ...CENTRO, corridas: [], primeira: null, taxa: 0 }, HOJE, 4)).toMatchObject({ semanasDeHistoria: 0, basta: false, umAMais: null, deFora: { corridas: 0, medio: null, pos: 0 }, dias: [] });
    // Há história, mas nenhuma corrida no período: também não compara.
    expect(contaDaLoja({ ...CENTRO, corridas: [], primeira: '2027-01-08' }, HOJE, 4)).toMatchObject({ basta: false, umAMais: null });
  });

  it('a corrida mais barata que a entrega da casa nunca vira; sem a diária cadastrada, diz o que falta', () => {
    expect(contaDaLoja({ ...CENTRO, umAMais: { diaria: 6000, porEntrega: 1080 } }, HOJE, 4).umAMais).toMatchObject({ aPartirDe: null, vale: false, motivo: 'nunca' });
    expect(contaDaLoja({ ...CENTRO, umAMais: { diaria: 0, porEntrega: 600 } }, HOJE, 4).umAMais).toMatchObject({ aPartirDe: null, vale: false, motivo: 'sem_diaria' });
    expect(contaDaLoja({ ...CENTRO, casa: { entregas: 0, noites: 0, pagas: 0, custo: 0 } }, HOJE, 4).daCasa.porEntrega).toBeNull();
  });

  it('um a mais da casa ganha o que o modelo de pagamento da loja diz', () => {
    const c = { baseTaxa: 'fixa', diariaCentavos: 6000, taxaEntregaCentavos: 600, taxaFixaCentavos: 4000 };
    expect(['diaria_taxas', 'so_diaria', 'so_taxas', 'so_taxa_fixa', 'diaria_taxas_fixas'].map((modelo) => umAMais({ ...c, modelo }, 750))).toEqual([
      { diaria: 6000, porEntrega: 600 }, { diaria: 6000, porEntrega: 0 }, { diaria: 0, porEntrega: 600 }, { diaria: 4000, porEntrega: 0 }, { diaria: 6000, porEntrega: 4000 },
    ]);
    // Com a taxa real, o valor de cada entrega é a média do que os clientes pagaram.
    expect(umAMais({ ...c, modelo: 'diaria_taxas', baseTaxa: 'real' }, 750)).toEqual({ diaria: 6000, porEntrega: 750 });
  });
});
