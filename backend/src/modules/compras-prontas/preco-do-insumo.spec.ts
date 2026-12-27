import { fatorParaEstoque } from '../../common/conversao-unidade';
import {
  aMaisPorMes, mercadoDoPeriodo, mudancaDoPreco, pontosAcima, situacoesDoPreco, ultimoPublicado, type Mercado, type Publicado, type Situacao,
} from './preco-do-insumo';
import { mercadoPorExtenso, mudouPorExtenso, porQueDaSituacao } from './preco-do-insumo.textos';

// Os preços, com os números do protótipo (`mockups/regem-compras-e-fornecedores.html`, "Preços e cotação"): hoje é terça, 12/01/2027.
const HOJE = '2027-01-12';
const REGUA = { pontosAcima: 5, altasSeguidas: 3 };
const notas = (centavos: number[]) => centavos.map((c) => ({ preco: c / 100 }));
const publicados = (antes: number, agora: number): Publicado[] => [{ data: '2027-01-01', preco: antes / 100 }, { data: '2027-01-08', preco: agora / 100 }];

type Caso = [nome: string, serie: number[], mercado: [number, number] | null, fornecedores: number, peso: number, com: Situacao[], sem: Situacao[]];
const CASOS: Caso[] = [
  ['muçarela', [3520, 3560, 3560, 3560, 3560, 3990], [3110, 3200], 1, 0.18, ['subiu', 'um_so'], ['subiu', 'um_so']],
  ['óleo de fritura', [12000, 12240, 12485, 12735, 12990, 13250], [9620, 9700], 2, 0.03, ['aos_poucos'], ['aos_poucos']],
  ['gin', [6200, 3100], null, 1, 0.01, ['barato'], ['barato']],
  ['tomate', [890, 860, 860, 860, 830, 800], [720, 680], 1, 0.04, ['sem_novidade'], ['sem_novidade']],
  ['alface', [2600, 2600, 2700, 2700, 2700, 3000], [1900, 2160], 1, 0.02, ['sem_novidade'], ['subiu']],
  ['blend de hambúrguer', [3240, 3240, 3240, 3370], [2890, 3010], 2, 0.3, ['sem_novidade'], ['sem_novidade']],
  ['frango', [2190, 2190, 2150], [1480, 1450], 2, 0.08, ['sem_novidade'], ['sem_novidade']],
  ['cheddar fatiado', [3700, 3700, 3700], null, 2, 0.05, ['sem_novidade'], ['sem_novidade']],
  ['cerveja', [12480, 12480, 12720], null, 1, 0.09, ['sem_novidade'], ['sem_novidade']],
  ['refrigerante', [3780, 3780, 3780], null, 1, 0.05, ['sem_novidade'], ['sem_novidade']],
];

describe('os insumos do protótipo', () => {
  it.each(CASOS)('%s', (_nome, serie, mercado, fornecedores, peso, com, sem) => {
    const mudanca = mudancaDoPreco(notas(serie));
    const julgar = (m: Mercado | null) => situacoesDoPreco({ mudanca, mercado: m, fornecedores, peso, umSoDeProposito: false }, REGUA);
    expect(julgar(mercado ? mercadoDoPeriodo(publicados(...mercado), '2027-01-05', HOJE) : null)).toEqual(com);
    // O mercado sem dado novo: quem subiu 10% ou mais passa a avisar pela própria nota.
    expect(julgar(null)).toEqual(sem);
  });

  it('a muçarela: 12% na nota, 3% no mercado, 9 pontos acima', () => {
    const mudanca = mudancaDoPreco(notas([3520, 3560, 3560, 3560, 3560, 3990]))!;
    const mercado = mercadoDoPeriodo(publicados(3110, 3200), '2027-01-05', HOJE)!;
    expect(mudouPorExtenso(mudanca.muda)).toBe('Subiu 12%');
    expect(mercadoPorExtenso(mercado, null, 'kg')).toEqual({ texto: 'Subiu 3%', de: 'preço de 08/01' });
    expect(pontosAcima(mudanca.muda, mercado.muda)).toBe(9);
    expect(porQueDaSituacao('subiu', { mudanca, mercado, peso: 0.18 })).toBe('9 pontos acima do mercado');
    expect(porQueDaSituacao('um_so', { mudanca, mercado, peso: 0.18 })).toBe('É 18% do que a loja gasta com insumos');
    // 4,2 kg por dia, R$ 4,30 a mais em cada um.
    expect(aMaisPorMes(4.2, 35.6, 39.9)).toBe(54180);
  });

  it('o óleo: nenhuma alta assusta sozinha, e juntas são 10%', () => {
    const mudanca = mudancaDoPreco(notas([12000, 12240, 12485, 12735, 12990, 13250]))!;
    expect([mudanca.seguidas, mudouPorExtenso(mudanca.muda)]).toEqual([5, 'Subiu 2%']);
    expect(porQueDaSituacao('aos_poucos', { mudanca, mercado: null, peso: 0 })).toBe('5 notas seguidas, 10% no total');
    const julgar = (altasSeguidas: number) => situacoesDoPreco({ mudanca, mercado: null, fornecedores: 2, peso: 0, umSoDeProposito: false }, { ...REGUA, altasSeguidas });
    expect([julgar(5), julgar(0)]).toEqual([['aos_poucos'], ['sem_novidade']]);
  });

  it('o gin pela metade do preço', () => {
    const mudanca = mudancaDoPreco(notas([6200, 3100]))!;
    expect(porQueDaSituacao('barato', { mudanca, mercado: null, peso: 0 })).toBe('Metade do que a loja pagava');
    expect(porQueDaSituacao('barato', { mudanca: mudancaDoPreco(notas([1000, 650])), mercado: null, peso: 0 })).toBe('35% abaixo da nota anterior');
  });
});

describe('uma nota contra a outra', () => {
  it('a primeira nota não tem com o que comparar, e não vira aviso', () => {
    expect(mudancaDoPreco(notas([3990]))).toBeNull();
    expect(mudancaDoPreco([])).toBeNull();
    // Um fornecedor só, com uma nota só, também não diz nada.
    expect(situacoesDoPreco({ mudanca: null, mercado: null, fornecedores: 1, peso: 0.5, umSoDeProposito: false }, REGUA)).toEqual(['sem_novidade']);
    expect(mudouPorExtenso(null)).toBe('Primeira nota');
  });

  it('a compra em caixa e a compra em quilo se comparam na medida do estoque', () => {
    const conversoes = [{ unidadeDe: 'caixa', fator: 6, unidadePara: 'kg' }];
    const porKg = (valor: number, unidade: string) => ({ preco: valor / fatorParaEstoque(unidade, 'kg', conversoes)! });
    // A caixa de 6 kg a R$ 240 e depois o quilo a R$ 43: subiu 7,5%, e não caiu 82%.
    const m = mudancaDoPreco([porKg(240, 'caixa'), porKg(43, 'kg')])!;
    expect(m.muda).toBe(0.075);
    expect(mudouPorExtenso(m.muda)).toBe('Subiu 8%');
  });

  it('o resto da conta da embalagem não é mudança de preço', () => {
    // 13250 centavos por 18 litros, gravados com 4 e com 2 casas.
    expect(mudancaDoPreco([{ preco: 7.3611 }, { preco: 7.36 }])).toEqual({ muda: 0, seguidas: 0, total: 0 });
    expect(mudouPorExtenso(0)).toBe('Igual');
    expect(mudouPorExtenso(0.004)).toBe('Subiu menos de 1%');
  });

  it('a bonificação não é preço: não vira queda de 100% nem alta sem fim', () => {
    expect(mudancaDoPreco(notas([1000, 0, 1100]))).toEqual({ muda: 0.1, seguidas: 1, total: 0.1 });
    expect(mudancaDoPreco(notas([1000, 0]))).toBeNull();
    expect(mudancaDoPreco(notas([0, 1000]))).toBeNull();
    expect(mudancaDoPreco(notas([0, 0]))).toBeNull();
  });

  it('a alta depois de uma queda começa a contar de novo', () => {
    expect(mudancaDoPreco(notas([1000, 1050, 900, 950, 1000]))).toMatchObject({ seguidas: 2, total: 0.111111 });
  });

  it('de propósito: um fornecedor só para de aparecer', () => {
    const p = { mudanca: mudancaDoPreco(notas([1000, 1000])), mercado: null, fornecedores: 1, peso: 0.2 };
    expect(situacoesDoPreco({ ...p, umSoDeProposito: false }, REGUA)).toEqual(['um_so']);
    expect(situacoesDoPreco({ ...p, umSoDeProposito: true }, REGUA)).toEqual(['sem_novidade']);
    expect(situacoesDoPreco({ ...p, fornecedores: 2, umSoDeProposito: false }, REGUA)).toEqual(['sem_novidade']);
  });
});

describe('o mercado do mesmo período', () => {
  const serie: Publicado[] = [
    { data: '2026-12-11', preco: 28 }, { data: '2026-12-18', preco: 30 }, { data: '2026-12-25', preco: 31 }, { data: '2027-01-08', preco: 32 },
  ];

  it('duas notas separadas por um mês: o mercado do mês, e não o da última semana', () => {
    expect(mercadoDoPeriodo(serie, '2026-12-12', HOJE)).toEqual({ antes: serie[0], agora: serie[3], muda: 0.142857 });
  });

  it('o período termina na última nota: o que o mercado faz depois da compra não muda a situação', () => {
    // A última nota é de 18/12: vale a publicação da semana dela, também quando sai alguns dias depois.
    const m = mercadoDoPeriodo(serie, '2026-12-11', '2026-12-18');
    expect(m).toEqual({ antes: serie[0], agora: serie[1], muda: 0.071429 });
    const caiu = [...serie, { data: '2027-01-15', preco: 20 }];
    expect(mercadoDoPeriodo(caiu, '2026-12-11', '2026-12-18')).toEqual(m);
    expect(mercadoDoPeriodo(serie, '2026-12-11', '2026-12-19')?.agora).toEqual(serie[2]); // 25/12 ainda é a semana dela
  });

  it('quem compra três vezes por semana compara com a publicação anterior', () => {
    expect(mercadoDoPeriodo(serie, '2027-01-10', HOJE)?.antes).toEqual(serie[2]);
  });

  it('nota mais antiga que a guarda: sem publicação daquele tempo, não há mercado do período', () => {
    expect(mercadoDoPeriodo(serie, '2026-06-01', HOJE)).toBeNull();
  });

  it('cada ponta vale até 28 dias da nota dela', () => {
    const buraco: Publicado[] = [{ data: '2026-10-02', preco: 28 }, { data: '2027-01-08', preco: 32 }];
    expect(mercadoDoPeriodo(buraco, '2026-10-30', HOJE)?.antes).toEqual(buraco[0]);
    expect(mercadoDoPeriodo(buraco, '2026-10-31', HOJE)).toBeNull();
    expect(mercadoDoPeriodo(serie, '2027-01-08', '2027-02-05')?.agora).toEqual(serie[3]);
    expect(mercadoDoPeriodo(serie, '2027-01-08', '2027-02-06')).toBeNull();
  });

  it('preço velho demais é sem dado novo, com a data do último, e nunca zero', () => {
    const tarde = '2027-02-10';
    expect(mercadoDoPeriodo(serie, '2027-02-03', tarde)).toBeNull();
    const u = ultimoPublicado(serie, tarde);
    expect(u).toEqual({ data: '2027-01-08', preco: 32, velho: true });
    expect(mercadoPorExtenso(null, u, 'kg')).toEqual({ texto: 'Sem dado novo', de: 'o último é de 08/01' });
    // Com preço novo e uma nota só, não há mudança para dizer: vai o próprio preço.
    expect(mercadoPorExtenso(null, ultimoPublicado(serie, HOJE), 'kg')).toEqual({ texto: 'R$ 32,00 o kg', de: 'preço de 08/01' });
  });

  it('sem produto ligado, sem publicação e com uma só', () => {
    expect(mercadoPorExtenso(null, null, null)).toEqual({ texto: 'Sem preço público', de: 'só as suas notas' });
    expect(mercadoPorExtenso(null, null, 'kg').texto).toBe('Sem dado novo');
    expect(mercadoDoPeriodo([], '2027-01-05', HOJE)).toBeNull();
    expect(mercadoDoPeriodo(serie.slice(3), '2027-01-05', HOJE)).toBeNull();
  });
});
