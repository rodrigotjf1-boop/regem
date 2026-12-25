import type { Conversao } from '../../common/conversao-unidade';
import { diaDaSemana, somarDias } from '../perfil-cliente/calendario-regra';
import {
  contaDoInsumo, embalagemDaCompra, embalagensQueCobrem, extrasDosEventos, fornecedorDeCostume, mediaDaSemana, proximaEntrega, quandoPedir, usoPorDia,
  type Base, type Consumo, type Entrega, type Evento,
} from './quanto-pedir';
import { acabaPorExtenso, contaPorExtenso, embalagensPorExtenso, faltasDaConta, limitePorExtenso, numero, porUnidade, unidadeCom } from './quanto-pedir.textos';

// As contas do pedido, com os números do protótipo (`mockups/regem-compras-e-fornecedores.html`, "O que pedir"): hoje é terça, 12/01/2027.
const HOJE = '2027-01-12';
const AGORA = { dia: HOJE, hora: '07:00' };
const JOGO = '2027-01-17';
const JOGOS_PASSADOS = ['2026-12-27', '2027-01-10'];

/** O mesmo tanto todo dia, por 14 semanas; nos dias de `mais`, a loja vendeu `quanto` a mais. */
function consumo(porDia: number, mais: { dias: string[]; quanto: number } = { dias: [], quanto: 0 }): Consumo {
  const m = new Map<string, number>();
  for (let i = 1; i <= 98; i++) {
    const d = somarDias(HOJE, -i);
    m.set(d, porDia + (mais.dias.includes(d) ? mais.quanto : 0));
  }
  return { porDia: m, hoje: 0 };
}
const base = (comEvento: string[] = [], semanas = 4): Base => ({ hoje: HOJE, semanas, comEvento: new Set(comEvento) });
const eventoDoJogo: Evento = { dia: JOGO, nome: 'Jogo', tipo: 'jogo', parecidos: JOGOS_PASSADOS };

const LITORAL: Entrega = { dias: [3], entregaAs: '09:00', pedeAte: '15:00' };
const HORTI: Entrega = { dias: [1, 3, 5], entregaAs: '08:00', pedeAte: '16:00' };
const MESA: Entrega = { dias: [4], entregaAs: '10:00', pedeAte: '12:00' };

/** Um item do protótipo: o que tem, o que usa por dia, o mínimo, a embalagem e o preço dela em centavos. */
type Item = { de: Entrega; un: string; emb: string; por: number; tem: number; usa: number; min: number; preco: number; jogo?: number };
function conta(i: Item, o: { jaPedido?: number; saiuHoje?: number; hora?: string } = {}) {
  const c = { ...consumo(i.usa, i.jogo ? { dias: JOGOS_PASSADOS, quanto: i.jogo } : undefined), hoje: o.saiuHoje ?? 0 };
  const b = base(JOGOS_PASSADOS);
  const uso = usoPorDia(c, b);
  const quando = quandoPedir(i.de, { dia: HOJE, hora: o.hora ?? AGORA.hora })!;
  const extras = uso ? extrasDosEventos(c, uso, quando.volta > JOGO ? [eventoDoJogo] : [], b) : [];
  const embalagem = embalagemDaCompra(i.un, [{ unidadeDe: i.emb, fator: i.por, unidadePara: i.un }]);
  return {
    ...contaDoInsumo({
      hoje: HOJE, quando, consumo: c, uso, extras, saldo: i.tem, minimo: i.min, jaPedido: o.jaPedido ?? 0, embalagem, preco: i.preco / 100 / i.por,
    }),
    extras,
  };
}

describe('quando o fornecedor entrega', () => {
  it('a próxima entrega é depois de hoje, e a seguinte é a que o pedido tem de alcançar', () => {
    expect(quandoPedir(LITORAL, AGORA)).toEqual({ chega: '2027-01-13', volta: '2027-01-20', limiteDia: HOJE, limiteHora: '15:00' });
    expect(quandoPedir(MESA, AGORA)).toEqual({ chega: '2027-01-14', volta: '2027-01-21', limiteDia: '2027-01-13', limiteHora: '12:00' });
  });

  it('quem entrega três vezes por semana cobre só até a véspera da outra', () => {
    // Segunda, quarta e sexta: terça pede para quarta, e a seguinte é sexta.
    expect(quandoPedir(HORTI, AGORA)).toMatchObject({ chega: '2027-01-13', volta: '2027-01-15' });
    // Na sexta, a seguinte já é segunda: o fim de semana inteiro entra na conta.
    expect(quandoPedir(HORTI, { dia: '2027-01-14', hora: '08:00' })).toMatchObject({ chega: '2027-01-15', volta: '2027-01-18' });
  });

  it('passou a hora de pedir para amanhã: a conta passa para a entrega seguinte', () => {
    expect(quandoPedir(LITORAL, { dia: HOJE, hora: '14:59' })?.chega).toBe('2027-01-13');
    expect(quandoPedir(LITORAL, { dia: HOJE, hora: '15:00' })).toEqual({ chega: '2027-01-20', volta: '2027-01-27', limiteDia: '2027-01-19', limiteHora: '15:00' });
    // Sem hora combinada, vale o dia inteiro.
    expect(quandoPedir({ ...LITORAL, pedeAte: null }, { dia: HOJE, hora: '23:59' })?.chega).toBe('2027-01-13');
  });

  it('sem dia de entrega não há data nenhuma', () => {
    expect(proximaEntrega([], HOJE)).toBeNull();
    expect(quandoPedir({ dias: [], entregaAs: null, pedeAte: null }, AGORA)).toBeNull();
  });
});

describe('os números do protótipo', () => {
  const REFRI: Item = { de: LITORAL, un: 'lata', emb: 'fardo', por: 12, tem: 96, usa: 38, min: 48, preco: 3780, jogo: 40 };

  it.each<[string, Item, { falta: number; embalagens: number; total: number; dura: number }]>([
    ['refrigerante em lata', REFRI, { falta: 296, embalagens: 25, total: 94500, dura: 2 }],
    ['cerveja long neck', { de: LITORAL, un: 'garrafa', emb: 'caixa', por: 24, tem: 120, usa: 22, min: 48, preco: 12720, jogo: 60 }, { falta: 164, embalagens: 7, total: 89040, dura: 5 }],
    ['água sem gás', { de: LITORAL, un: 'garrafa', emb: 'fardo', por: 12, tem: 140, usa: 12, min: 24, preco: 1680 }, { falta: -20, embalagens: 0, total: 0, dura: 11 }],
    ['tomate', { de: HORTI, un: 'kg', emb: 'caixa', por: 6, tem: 30, usa: 14, min: 14, preco: 4800 }, { falta: 26, embalagens: 5, total: 24000, dura: 2 }],
    ['alface', { de: HORTI, un: 'unidade', emb: 'caixa', por: 12, tem: 18, usa: 16, min: 10, preco: 3000 }, { falta: 40, embalagens: 4, total: 12000, dura: 1 }],
    ['cebola', { de: HORTI, un: 'kg', emb: 'saco', por: 10, tem: 11, usa: 5, min: 6, preco: 4200 }, { falta: 10, embalagens: 1, total: 4200, dura: 2 }],
    ['limão', { de: HORTI, un: 'kg', emb: 'saco', por: 5, tem: 9, usa: 1.2, min: 2, preco: 2500 }, { falta: -3.4, embalagens: 0, total: 0, dura: 7 }],
    ['muçarela', { de: MESA, un: 'kg', emb: 'caixa', por: 4, tem: 9, usa: 4.2, min: 8, preco: 15960 }, { falta: 36.8, embalagens: 10, total: 159600, dura: 2 }],
    ['cheddar fatiado', { de: MESA, un: 'kg', emb: 'caixa', por: 4, tem: 6, usa: 2.1, min: 4, preco: 14800 }, { falta: 16.9, embalagens: 5, total: 74000, dura: 2 }],
    ['bacon', { de: MESA, un: 'kg', emb: 'caixa', por: 3, tem: 14, usa: 1.6, min: 5, preco: 9600 }, { falta: 5.4, embalagens: 2, total: 19200, dura: 8 }],
    ['óleo de fritura', { de: MESA, un: 'litro', emb: 'balde', por: 18, tem: 22, usa: 6, min: 18, preco: 13250 }, { falta: 50, embalagens: 3, total: 39750, dura: 3 }],
    ['maionese', { de: MESA, un: 'kg', emb: 'balde', por: 3, tem: 30, usa: 1.1, min: 6, preco: 5400 }, { falta: -14.1, embalagens: 0, total: 0, dura: 27 }],
  ])('%s', (_nome, item, esperado) => {
    const c = conta(item);
    expect({ falta: c.falta, embalagens: c.embalagens, total: c.totalCentavos, dura: c.dura }).toEqual(esperado);
    expect(c.precoCentavos).toBe(item.preco);
    expect(c.acabaEm).toBe(somarDias(HOJE, esperado.dura));
  });

  it('a semana com jogo soma o que saiu a mais nos dias parecidos; a sem jogo, não', () => {
    const com = conta(REFRI);
    expect(com.extras).toEqual([{ dia: JOGO, nome: 'Jogo', tipo: 'jogo', quanto: 40, vezes: 2 }]);
    const sem = conta({ ...REFRI, jogo: undefined });
    expect([sem.extra, sem.falta, sem.embalagens]).toEqual([0, 256, 22]);
  });

  it('a conta escrita fecha com a conta feita', () => {
    const c = conta(REFRI);
    expect(contaPorExtenso(c, c.extras)).toBe('usa 38 por dia, até terça, 19/01, são 304, mais 40 do jogo, tem 96, mínimo 48 → 296, em fardo de 12: 300');
    expect(embalagensPorExtenso(c.embalagens, c.embalagem, 'lata')).toBe('25 fardos de 12 latas');
    expect(acabaPorExtenso(c)).toBe('Acaba em quinta, 14/01');
    expect(limitePorExtenso(quandoPedir(LITORAL, AGORA)!, HOJE)).toBe('Mande até hoje, 15:00');
    expect(limitePorExtenso(quandoPedir(MESA, AGORA)!, HOJE)).toBe('Mande até amanhã, 13/01, 12:00');
    const agua = conta({ de: LITORAL, un: 'garrafa', emb: 'fardo', por: 12, tem: 140, usa: 12, min: 24, preco: 1680 });
    expect(contaPorExtenso(agua, [])).toBe('usa 12 por dia, até terça, 19/01, são 96, tem 140, mínimo 24: não precisa pedir');
  });

  it('o exemplo do pedido: 6 por dia, tem 5, mínimo 4, caixa de 12', () => {
    // Quatro dias: de hoje, terça, à sexta (entrega na quarta e no sábado).
    const c = conta({ de: { dias: [3, 6], entregaAs: null, pedeAte: null }, un: 'lata', emb: 'caixa', por: 12, tem: 5, usa: 6, min: 4, preco: 1200 });
    expect([c.dias, c.usaAte, c.falta, c.quantidade]).toEqual([4, 24, 23, 24]);
  });

  it('o que já está pedido e não chegou sai da conta', () => {
    expect(conta(REFRI, { jaPedido: 120 })).toMatchObject({ falta: 176, embalagens: 15, jaPedido: 120 });
    const tudo = conta(REFRI, { jaPedido: 300 });
    expect([tudo.falta, tudo.embalagens, tudo.quantidade]).toEqual([-4, 0, 0]);
    expect(contaPorExtenso(conta(REFRI, { jaPedido: 120 }), [])).toContain('tem 96, já pediu 120, mínimo 48 → 176');
  });

  it('no meio do dia, o que já saiu hoje não é contado de novo', () => {
    // Saíram 30 das 38 de hoje: faltam 8, e o saldo já desceu 30. A conta é a mesma da manhã.
    expect(conta({ ...REFRI, tem: 66 }, { saiuHoje: 30 })).toMatchObject({ usaAte: 274, falta: 296, dura: 2, usaPorDia: 38 });
    // Saiu mais que a média: o dia não fica negativo.
    expect(conta({ ...REFRI, tem: 50 }, { saiuHoje: 46 }).usaAte).toBe(266);
  });

  it('a conta escrita no meio do dia diz o que já saiu: sem isso, 38 por dia e 274 parecem erro', () => {
    const c = conta({ ...REFRI, tem: 66 }, { saiuHoje: 30 });
    expect(contaPorExtenso(c, c.extras)).toBe(
      'usa 38 por dia, hoje já saíram 30, até terça, 19/01, são mais 274, mais 40 do jogo, tem 66, mínimo 48 → 296, em fardo de 12: 300',
    );
    expect(contaPorExtenso(conta({ ...REFRI, jogo: undefined }, { saiuHoje: 1 }), [])).toContain('hoje já saiu 1, até');
    expect(contaPorExtenso(conta(REFRI), [])).not.toContain('hoje já');
  });

  it('saldo abaixo de zero conta como zero, e a tela diz', () => {
    const c = conta({ ...REFRI, jogo: undefined, tem: -20 });
    expect(c.falta).toBe(352);
    expect(faltasDaConta(c, 28)).toEqual(['saldo_negativo']);
  });
});

describe('o consumo de cada dia da semana', () => {
  /** Sai 10 na terça e 30 no sábado, e nada nos outros dias. */
  const cheio = (dia: string) => ({ 2: 10, 6: 30 })[diaDaSemana(dia)] ?? 0;
  const semanal = (semanas: number): Consumo => {
    const m = new Map<string, number>();
    for (let i = 1; i <= semanas * 7; i++) if (cheio(somarDias(HOJE, -i))) m.set(somarDias(HOJE, -i), cheio(somarDias(HOJE, -i)));
    return { porDia: m, hoje: 0 };
  };

  it('cada dia da semana com a média dele: o sábado não vira média da semana', () => {
    const uso = usoPorDia(semanal(14), base())!;
    expect(uso.porDia).toEqual([0, 0, 10, 0, 0, 0, 30]);
    expect(mediaDaSemana(uso)).toBe(5.714286);
  });

  it('a janela dos ajustes manda: a venda que mudou há um mês não puxa a média de 2 semanas', () => {
    const m = new Map<string, number>();
    for (let i = 1; i <= 98; i++) m.set(somarDias(HOJE, -i), i <= 14 ? 20 : 5);
    expect(usoPorDia({ porDia: m, hoje: 0 }, base([], 2))!.porDia).toEqual(Array(7).fill(20));
    expect(usoPorDia({ porDia: m, hoje: 0 }, base([], 8))!.porDia).toEqual(Array(7).fill(8.75));
  });

  it('o dia de jogo fica fora da média, e não puxa a conta das outras semanas', () => {
    const c = consumo(38, { dias: JOGOS_PASSADOS, quanto: 40 });
    expect(usoPorDia(c, base())!.porDia[0]).toBe(58); // sem saber do jogo, o domingo parecia 58
    expect(usoPorDia(c, base(JOGOS_PASSADOS))!.porDia[0]).toBe(38);
  });

  it('se todos os domingos da janela tiveram jogo, a média já traz o jogo e nada se soma por cima', () => {
    const domingos = ['2027-01-10', '2027-01-03'];
    const c = consumo(38, { dias: [...domingos, '2026-12-27'], quanto: 40 });
    const b = base([...domingos, '2026-12-27'], 2);
    const uso = usoPorDia(c, b)!;
    expect(uso.porDia[0]).toBe(78);
    expect(extrasDosEventos(c, uso, [{ ...eventoDoJogo, parecidos: domingos }], b)).toEqual([]);
  });

  it('insumo que começou a sair há 3 dias conta 3 dias, e não quatro semanas com zero', () => {
    const c: Consumo = { porDia: new Map([1, 2, 3].map((i) => [somarDias(HOJE, -i), 12])), hoje: 0 };
    const uso = usoPorDia(c, base())!;
    expect([uso.dias, uso.porDia]).toEqual([3, Array(7).fill(12)]);
  });

  it('nada saiu na janela: sem uso, a conta completa só o mínimo, como hoje', () => {
    const c: Consumo = { porDia: new Map([[somarDias(HOJE, -60), 12]]), hoje: 0 };
    expect(usoPorDia(c, base())).toBeNull();
    const quando = quandoPedir(LITORAL, AGORA)!;
    const embalagem = embalagemDaCompra('lata', [{ unidadeDe: 'fardo', fator: 12, unidadePara: 'lata' }]);
    const r = contaDoInsumo({ hoje: HOJE, quando, consumo: c, uso: null, extras: [], saldo: 5, minimo: 12, jaPedido: 0, embalagem, preco: null });
    expect(r).toMatchObject({ falta: 7, embalagens: 1, quantidade: 12, usaPorDia: null, acabaEm: null, dura: null, precoCentavos: null, totalCentavos: null });
    expect(contaPorExtenso(r, [])).toBe('sem saída gravada, completa só o mínimo, tem 5, mínimo 12 → 7, em fardo de 12: 12');
    expect(acabaPorExtenso(r)).toBe('Sem saída gravada');
    expect(faltasDaConta(r, 0)).toEqual(['sem_saida', 'sem_preco']);
  });
});

describe('o jogo e o feriado só entram com base suficiente', () => {
  const extra = (c: Consumo, eventos: Evento[], dias = JOGOS_PASSADOS) => extrasDosEventos(c, usoPorDia(c, base(dias))!, eventos, base(dias));

  it('um dia parecido só não é base', () => {
    const c = consumo(38, { dias: ['2027-01-10'], quanto: 40 });
    expect(extra(c, [{ ...eventoDoJogo, parecidos: ['2027-01-10'] }], ['2027-01-10'])).toEqual([]);
  });

  it('a loja que começou há pouco não tem com o que comparar', () => {
    const c = consumo(38, { dias: JOGOS_PASSADOS, quanto: 40 });
    // Só as duas últimas semanas no Regem: nenhum jogo tem 3 domingos comuns antes dele.
    const novo: Consumo = { porDia: new Map([...c.porDia].filter(([d]) => d >= somarDias(HOJE, -16))), hoje: 0 };
    expect(extra(novo, [eventoDoJogo])).toEqual([]);
  });

  it('a diferença pequena é do dia a dia, e a queda não tira nada', () => {
    expect(extra(consumo(100, { dias: JOGOS_PASSADOS, quanto: 4 }), [eventoDoJogo])).toEqual([]);
    expect(extra(consumo(100, { dias: JOGOS_PASSADOS, quanto: -60 }), [eventoDoJogo])).toEqual([]);
  });

  it('o jogo de quarta leva a alta medida, e não o tanto do domingo', () => {
    const m = new Map<string, number>();
    for (let i = 1; i <= 98; i++) {
      const d = somarDias(HOJE, -i);
      m.set(d, (diaDaSemana(d) === 3 ? 10 : 40) * (JOGOS_PASSADOS.includes(d) ? 1.5 : 1));
    }
    expect(extra({ porDia: m, hoje: 0 }, [{ ...eventoDoJogo, dia: '2027-01-13' }])).toEqual([expect.objectContaining({ quanto: 5, vezes: 2 })]);
  });

  it('feriado e jogo no mesmo dia: vale o maior, não os dois', () => {
    const c = consumo(38, { dias: JOGOS_PASSADOS, quanto: 40 });
    const feriado: Evento = { dia: JOGO, nome: 'Feriado', tipo: 'feriado', parecidos: JOGOS_PASSADOS };
    expect(extra(c, [eventoDoJogo, feriado])).toHaveLength(1);
  });
});

describe('a embalagem', () => {
  const de = (unidadeDe: string, fator: number, unidadePara: string): Conversao => ({ unidadeDe, fator, unidadePara });

  it('a conta que não fecha na divisão não vira mais uma caixa', () => {
    expect(embalagensQueCobrem(0.3, 0.1)).toBe(3);
    expect(embalagensQueCobrem(0.1 + 0.2, 0.1)).toBe(3); // 3,0000000000000004
    expect(embalagensQueCobrem(0.31, 0.1)).toBe(4);
    expect([embalagensQueCobrem(0, 12), embalagensQueCobrem(-5, 12), embalagensQueCobrem(5, 0)]).toEqual([0, 0, 0]);
  });

  it('pelas conversões do cadastro, também em cadeia', () => {
    expect(embalagemDaCompra('kg', [de('caixa', 6, 'kg')])).toEqual({ unidade: 'caixa', fator: 6, origem: 'cadastro' });
    // O estoque em caixa já conta em embalagens, mesmo com o que vem dentro cadastrado.
    expect(embalagemDaCompra('caixa', [de('caixa', 12, 'unidade')])).toEqual({ unidade: 'caixa', fator: 1, origem: 'propria' });
  });

  it('com duas, as últimas compras dizem qual; sem compra, a menor', () => {
    const c = [de('caixa', 10, 'pacote'), de('pacote', 12, 'unidade')];
    expect(embalagemDaCompra('unidade', c, [120, 240, 120]).unidade).toBe('caixa');
    expect(embalagemDaCompra('unidade', c, [120, 36]).unidade).toBe('pacote');
    expect(embalagemDaCompra('unidade', c).unidade).toBe('pacote');
    // Compra que nenhuma embalagem explica (loja que comprou solto): a menor.
    expect(embalagemDaCompra('unidade', c, [7]).unidade).toBe('pacote');
  });

  it('sem embalagem no cadastro, arredonda para o inteiro e diz que falta', () => {
    const embalagem = embalagemDaCompra('kg', []);
    expect(embalagem).toEqual({ unidade: 'kg', fator: 1, origem: 'sem' });
    expect(embalagemDaCompra('unidade', []).origem).toBe('sem');
    expect(embalagemDaCompra('grama', [])).toEqual({ unidade: 'kg', fator: 1000, origem: 'sem' });
    const c = consumo(2.1);
    const r = contaDoInsumo({
      hoje: HOJE, quando: quandoPedir(MESA, AGORA)!, consumo: c, uso: usoPorDia(c, base()), extras: [], saldo: 6, minimo: 4, jaPedido: 0, embalagem, preco: 37,
    });
    expect([r.falta, r.quantidade, r.precoCentavos, r.totalCentavos]).toEqual([16.9, 17, 3700, 62900]);
    expect(contaPorExtenso(r, [])).toMatch(/ → 16,9, arredondado para 17$/);
    expect(embalagensPorExtenso(r.embalagens, r.embalagem, 'kg')).toBe('17 kg');
    expect(faltasDaConta(r, 28)).toEqual(['sem_embalagem']);
  });
});

describe('de quem se compra', () => {
  it('o principal do cadastro; sem ele, de quem mais se comprou; empate, o mais recente', () => {
    expect(fornecedorDeCostume({ principal: 'a', ligados: ['a', 'b'], compras: ['b', 'b'] })).toBe('a');
    expect(fornecedorDeCostume({ principal: null, ligados: ['a', 'b'], compras: ['b', 'a', 'a'] })).toBe('a');
    expect(fornecedorDeCostume({ principal: null, ligados: ['a', 'b'], compras: ['b', 'a'] })).toBe('b');
    expect(fornecedorDeCostume({ principal: null, ligados: ['b'], compras: [] })).toBe('b');
    expect(fornecedorDeCostume({ principal: null, ligados: ['a', 'b'], compras: [] })).toBeNull();
  });
});

describe('como se escreve', () => {
  it('número e unidade como a pessoa fala', () => {
    expect([numero(1234.5), numero(0.0004), numero(0), numero(33.6)]).toEqual(['1.234,5', '0,0004', '0', '33,6']);
    expect(['lata', 'porção', 'kg', 'galão', 'un'].map((u) => unidadeCom(u, 3))).toEqual(['latas', 'porções', 'kg', 'galões', 'un']);
    expect([unidadeCom('lata', 1), unidadeCom('lata', 0), unidadeCom('caixa', 1.5)]).toEqual(['lata', 'latas', 'caixa']);
    expect(['barril', 'refil', 'tambor', 'embalagem', 'caixa com 12', 'balde de 18 L'].map((u) => unidadeCom(u, 3))).toEqual([
      'barris', 'refis', 'tambores', 'embalagens', 'caixas com 12', 'baldes de 18 L',
    ]);
    expect(unidadeCom('caixa com 12', 1)).toBe('caixa com 12');
    expect(['kg', 'grama', 'caixa', 'porção', 'galão', 'unidade', 'caixa com 12', 'pacote de fatia'].map(porUnidade)).toEqual([
      'o kg', 'o grama', 'a caixa', 'a porção', 'o galão', 'a unidade', 'a caixa com 12', 'o pacote de fatia',
    ]);
  });
});
