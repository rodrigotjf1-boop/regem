import { comecarAs, custaCaro, folgaDeFabrica, folgaDoItem, horaDe, pacotesParaTirar, porOrdemDeComecar, quantidadeDaPessoa, quantoFazer, situacaoDoPreparo, tempoMedido } from './quanto-fazer';

const NADA = { tem: 0, saiuHoje: 0, aCaminho: 0 };

describe('a folga', () => {
  it('o que dura pouco e custa caro leva menos', () => {
    const folga = (validadeDias: number | null, custoCentavos: number | null, unidade: string) => folgaDeFabrica({ validadeDias, custoCentavos, unidade });
    expect([folga(1, 100, 'un'), folga(2, 390, 'un'), folga(2, 100, 'un'), folga(3, 5200, 'kg'), folga(3, 690, 'kg'), folga(5, 5200, 'kg'), folga(5, 690, 'kg')]).toEqual([5, 5, 10, 5, 10, 10, 15]);
    // Sem a validade, a de 3 dias; sem o custo, caro.
    expect([folga(null, 100, 'un'), folga(null, null, 'un')]).toEqual([10, 5]);
    // O grama se compara pelo quilo: R$ 0,03 o grama são R$ 30,00 o quilo.
    expect([custaCaro({ custoCentavos: 3, unidade: 'g' }), custaCaro({ custoCentavos: 1, unidade: 'g' })]).toEqual([true, false]);
  });
  it('o ajuste em tudo vence a da pessoa, e a da pessoa vence a de fábrica', () => {
    expect([folgaDoItem(15, 0, 5), folgaDoItem(null, 0, 5), folgaDoItem(null, null, 5)]).toEqual([15, 0, 5]);
  });
});

describe('quanto fazer', () => {
  it('tira o que já tem, o que já saiu hoje e o que está a caminho, e sobe para a receita inteira', () => {
    expect(quantoFazer(100, 10, NADA, 20)).toEqual({ folga: 10, falta: 110, quantidade: 120 });
    expect(quantoFazer(100, 10, { tem: 30, saiuHoje: 15, aCaminho: 20 }, 20)).toEqual({ folga: 10, falta: 45, quantidade: 60 });
    expect(quantoFazer(100, 10, { tem: 200, saiuHoje: 0, aCaminho: 0 }, 20).quantidade).toBe(0);
    expect(quantoFazer(100, 0, { ...NADA, tem: null }, 20).quantidade).toBe(100);
  });
  it('a divisão no binário não pede uma receita a mais', () => {
    expect(quantoFazer(0.3, 0, NADA, 0.1).quantidade).toBe(0.3);
    expect(quantoFazer(2.1, 0, NADA, 0.7).quantidade).toBe(2.1);
    expect(quantoFazer(2.11, 0, NADA, 0.7).quantidade).toBe(2.8);
  });
  it('sem a receita não há quantidade', () => expect(quantoFazer(10, 0, NADA, 0).quantidade).toBe(0));
  it('a quantidade da pessoa cabe na ordem', () => {
    expect([quantidadeDaPessoa(30, 'un'), quantidadeDaPessoa(2.4, 'un'), quantidadeDaPessoa(2.4567, 'kg')]).toEqual([30, 2, 2.457]);
    expect([0, -1, NaN, Infinity, 100_001, 0.2].map((v) => quantidadeDaPessoa(v, 'un'))).toEqual([null, null, null, null, null, null]);
  });
});

describe('a hora de começar', () => {
  const ordens = (...l: [number, number][]) => l.map(([quantidade, minutos]) => ({ quantidade, minutos }));
  it('sai das ordens que a cozinha iniciou e concluiu; com menos de 3, nenhum tempo é inventado', () => {
    expect(tempoMedido(ordens([10, 30], [20, 40]))).toBeNull();
    expect(tempoMedido(ordens([10, 30], [20, 40], [40, 60]))).toEqual({ base: expect.closeTo(20, 9), cada: expect.closeTo(1, 9), ordens: 3 });
    // A mesma quantidade sempre: o tempo do meio, e o dia que travou não puxa a conta.
    expect(tempoMedido(ordens([10, 30], [10, 34], [10, 240]))).toEqual({ base: 34, cada: 0, ordens: 3 });
    // A reta que desce é acaso.
    expect(tempoMedido(ordens([10, 60], [20, 40], [40, 20]))).toEqual({ base: 40, cada: 0, ordens: 3 });
    expect(tempoMedido(ordens([10, 0], [20, -5], [40, 20], [30, 25]))).toBeNull();
  });
  it('de 5 em 5 minutos, para trás; sem a hora, sem o tempo ou antes da meia-noite, nada', () => {
    const tempo = { base: 20, cada: 0.45, ordens: 5 };
    expect(comecarAs('17:30', tempo, 115)).toBe('16:15');
    expect([comecarAs(null, tempo, 115), comecarAs('17:30', null, 115), comecarAs('17:30', tempo, 0), comecarAs('00:10', tempo, 115)]).toEqual([null, null, null, null]);
    expect(horaDe(65)).toBe('01:05');
  });
});

describe('a situação', () => {
  const fazer = (quantidade: number) => ({ folga: 0, falta: quantidade, quantidade });
  it('a ordem aberta vence; sem conta, ainda não dá; pronto o bastante, já tem', () => {
    expect(situacaoDoPreparo({ temOrdem: true, fazer: null, conta: 'cedo', receita: true })).toBe('aberta');
    expect(situacaoDoPreparo({ temOrdem: false, fazer: null, conta: 'oferece', receita: true })).toBe('cedo');
    expect(situacaoDoPreparo({ temOrdem: false, fazer: fazer(0), conta: 'oferece', receita: true })).toBe('tem');
  });
  it('só oferece o que ganhou a prova e tem a receita na unidade do item', () => {
    for (const conta of ['cedo', 'mostra', 'vivo'] as const) expect(situacaoDoPreparo({ temOrdem: false, fazer: fazer(5), conta, receita: true })).toBe('mostra');
    expect(situacaoDoPreparo({ temOrdem: false, fazer: fazer(5), conta: 'oferece', receita: true })).toBe('abrir');
    expect(situacaoDoPreparo({ temOrdem: false, fazer: fazer(0), conta: 'oferece', receita: false })).toBe('mostra');
  });
  it('primeiro o que pede a pessoa, depois a hora, o nome e o id', () => {
    const l = (id: string, situacao: any, comecarAs: string | null, prontoAte: string | null = null) => ({ id, situacao, comecarAs, prontoAte, nome: 'A' });
    const lista = [l('5', 'aberta', '10:00'), l('4', 'abrir', null), l('3', 'abrir', null, '18:00'), l('2', 'abrir', '16:00'), l('1', 'mostra', '09:00'), l('0', 'abrir', '16:00')];
    expect(lista.sort(porOrdemDeComecar).map((x) => x.id)).toEqual(['0', '2', '3', '4', '1', '5']);
  });
});

it('tira do freezer em pacotes fechados', () => {
  expect(pacotesParaTirar({ usos: [{ porUnidade: 0.15, previsto: 100, folga: 5 }], tem: 0, pacote: 2 })).toBe(8);
  expect(pacotesParaTirar({ usos: [{ porUnidade: 0.15, previsto: 100, folga: 5 }], tem: 40, pacote: 2 })).toBe(0);
  expect(pacotesParaTirar({ usos: [], tem: 0, pacote: 0 })).toBe(0);
});
