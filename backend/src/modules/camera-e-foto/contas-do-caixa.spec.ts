import { somarDias } from '../../common/data';
import {
  comum, doCaixa, doComum, deVoce, ficaAte, foge, nomeDoCaixa, nomesDaEquipe, oQue, osTrinta, podeSer, porque, semExplicar, semValor, situacaoDoCaso, valor, type Caso, type LinhaDoCaso,
} from './contas-do-caixa';
import { explicar, mesmosItens, type CanceladoLido, type OQueHouve, type VendaLida } from './o-que-o-caixa-explica';
import { daLinhaDoDesenho, doPrototipoDaFoto } from './prototipo-da-foto.teste-spec';

// AS CONTAS DO CAIXA contra o SCRIPT DO DESENHO: os casos, as situações, o valor e as frases saem daqui iguais. O desconto alto do desenho fica de
// fora: o balcão não tem desconto à mão. Depois, as regras do que o caixa explica, uma por uma.

const P = doPrototipoDaFoto();
const HOJE = P.hoje;
const DESENHO = P.casos.filter((c) => c.t !== 'desconto');
const caso = (c: any): Caso => ({
  tipo: c.t,
  dia: c.d,
  iguais: c.comum,
  linhas: c.L.map((x: any) => daLinhaDoDesenho(c, x)),
  conversa: c.conversa ? { resultado: 'acompanha', em: `${c.conversa[0]}T11:20:00-03:00`, dia: c.conversa[0], ate: somarDias(c.conversa[0], 30), texto: c.conversa[1] } : null,
});

describe('os casos do desenho', () => {
  it('os quatro sem o desconto: o comum, se foge, a situação, o que falta e o valor são os da página', () => {
    expect(DESENHO).toHaveLength(4);
    const nossos = DESENHO.map((d) => {
      const c = caso(d);
      const falta = semExplicar(c);
      return { id: d.id, n: c.linhas.length, comum: comum(c.iguais), foge: foge(c.tipo, c.linhas.length, c.iguais), sit: situacaoDoCaso(c, HOJE), falta: falta.map((l) => l.hora), valor: valor(falta) };
    });
    const daPagina = P.contas.casos.filter((c) => c.id !== 'desconto').map(({ id, n, comum: m, foge: f, sit, falta, valor: v }) => ({ id, n, comum: m, foge: f, sit, falta, valor: v }));
    expect(nossos).toEqual(daPagina);
    expect(nossos.map((c) => c.sit)).toEqual(['olhar', 'explicado', 'explicado', 'acompanha']);
  });

  it('as frases são as do desenho: o que houve, o comum e por que cada linha está explicada', () => {
    for (const d of DESENHO) {
      const c = caso(d);
      if (d.t === 'cancela') expect([d.id, oQue(c.tipo, c.linhas.length), doComum(c)]).toEqual([d.id, P.oQue(d), P.doComum(d)]);
      expect(c.linhas.filter((l) => l.explica || l.dita).map(porque)).toEqual(d.L.filter((x: any) => x[3]).map((x: any) => P.porque(x)));
    }
  });

  it('"Nos últimos 30 dias" soma cada linha uma vez, no lugar dela', () => {
    const t = osTrinta(DESENHO.map(caso), HOJE);
    expect(t).toEqual({ turnos: 4, registros: 16, caixa: 11, voce: 2, acompanhando: 2, olhar: 1 });
    expect(t.caixa + t.voce + t.acompanhando + t.olhar).toBe(t.registros);
  });
});

describe('o que vira caso', () => {
  it('4 num dia em que o comum é 2 não é caso: precisa passar do triplo', () => {
    expect(foge('cancela', 4, [2, 2, 2, 2, 2, 2, 2, 2])).toBe(false);
    expect(foge('cancela', 6, [2, 2, 2, 2])).toBe(false);
    expect(foge('cancela', 7, [2, 2, 2, 2])).toBe(true);
    expect(foge('cancela', 3, [0, 0, 0, 0, 0, 0, 0, 0])).toBe(false);
    expect(foge('cancela', 4, [0, 0, 0, 0])).toBe(true);
  });
  it('com 3 turnos de história ainda não dá para dizer, e não há caso', () => {
    expect(foge('cancela', 9, [0, 1, 0])).toBeNull();
    expect(foge('cancela', 2, [])).toBe(false);
  });
  it('o ajuste muda a partir de quantos; a sangria sem o tipo é caso sozinha', () => {
    expect(foge('cancela', 3, [0, 0, 0, 0], 3)).toBe(true);
    expect(foge('cancela', 5, [0, 0, 0, 0], 6)).toBe(false);
    expect([foge('sangria', 1, []), foge('sangria', 0, [])]).toEqual([true, false]);
  });
});

describe('a situação e as contas de um caso', () => {
  const linha = (x: Partial<LinhaDoCaso> = {}): LinhaDoCaso => ({ id: 'l', oque: 'venda', em: '2027-07-10T23:04:00-03:00', hora: '23:04', numero: 1, nome: null, centavos: 1000, explica: null, dita: null, ...x });
  const um = (x: Partial<Caso> = {}): Caso => ({ tipo: 'cancela', dia: '2027-07-10', iguais: [1, 1, 1, 1], linhas: [linha()], conversa: null, ...x });

  it('a conversa explica o que faltava; "vou acompanhar" vale até o dia marcado', () => {
    const c = (resultado: 'explicado' | 'acompanha', ate: string | null) => ({ resultado, em: '2027-07-12T12:00:00Z', dia: '2027-07-12', ate, texto: null });
    expect(situacaoDoCaso(um({ conversa: c('explicado', null) }), HOJE)).toBe('explicado');
    expect(situacaoDoCaso(um({ conversa: c('acompanha', '2027-08-11') }), '2027-08-11')).toBe('acompanha');
    expect(situacaoDoCaso(um({ conversa: c('acompanha', '2027-08-11') }), '2027-08-12')).toBe('explicado');
    expect(osTrinta([um({ conversa: c('explicado', null) })], HOJE)).toMatchObject({ registros: 1, voce: 1, olhar: 0, acompanhando: 0 });
  });
  it('o registro sem valor é contado à parte, e nunca vira zero calado', () => {
    const L = [linha(), linha({ centavos: null })];
    expect([valor(L), semValor(L)]).toEqual([1000, 1]);
  });
  it('o que você disse vale mais do que o que o caixa explicava, e a linha conta uma vez só', () => {
    const c = um({ linhas: [linha({ explica: { por: 'sistema', motivo: 'pix' }, dita: { motivo: 'desistiu', texto: null, em: '2027-07-12T12:00:00Z' } })] });
    expect([semExplicar(c).length, doCaixa(c).length, deVoce(c).length]).toEqual([0, 0, 1]);
    expect(porque(c.linhas[0])).toBe('O cliente desistiu');
    expect(porque(linha({ dita: { motivo: 'devolveu', texto: 'Veio frio', em: '' } }))).toBe('O cliente devolveu. Veio frio');
    expect(porque(linha({ dita: { motivo: 'outro', texto: null, em: '' } }))).toBe('Outro motivo');
  });
  it('as frases que o desenho não tem: no mesmo minuto, sem número, outra comanda, e o que o Regem cancelou', () => {
    expect(porque(linha({ explica: { por: 'refeito', numero: 9, minutos: 0 } }))).toBe('Refeito: o pedido 9 é igual, no mesmo minuto');
    expect(porque(linha({ explica: { por: 'refeito', numero: null, minutos: 1 } }))).toBe('Refeito: outro pedido é igual, 1 minuto depois');
    expect(porque(linha({ explica: { por: 'outra', mesa: null, numero: 12 } }))).toBe('Passou para o pedido 12');
    expect(porque(linha({ explica: { por: 'outra', mesa: null, numero: null } }))).toBe('Passou para outra comanda');
    expect(porque(linha({ explica: { por: 'sistema', motivo: 'nao_buscou' } }))).toBe('O cliente não veio buscar');
    expect(porque(linha({ explica: { por: 'pediu', hora: '23:01' } }))).toBe('O cliente pediu para cancelar às 23:01');
    expect(porque(linha())).toBe('');
  });
  it('o que pode ser começa pelo inocente, pelo tipo do que falta; sem nada faltando, não há lista', () => {
    expect(podeSer('cancela', [])).toEqual([]);
    expect(podeSer('cancela', [linha()])[0]).toBe('O cliente desistiu ou trocou o pedido.');
    expect(podeSer('cancela', [linha({ oque: 'item' })])).toEqual(['Um item lançado por engano na comanda.', 'O cliente trocou o item.']);
    expect(podeSer('sangria', [linha({ oque: 'sangria' })])).toHaveLength(2);
  });
  it('o caso fechado fica 90 dias; o aberto não tem fim marcado', () => {
    expect([ficaAte('2027-07-12'), ficaAte(null)]).toEqual(['2027-10-10', null]);
  });
});

describe('o nome do caixa', () => {
  const equipe = nomesDaEquipe(['Ana Lúcia dos Santos', 'José Caixeta', null]);
  it('é o que a loja deu, e nunca o de uma pessoa da equipe', () => {
    const nome = (t: string | null, o: 'pdv' | 'delivery' = 'pdv') => nomeDoCaixa(t, o, equipe);
    expect([nome('Caixa 2'), nome('  PDV   1 '), nome(null), nome('', 'delivery')]).toEqual(['Caixa 2', 'PDV 1', 'caixa do balcão', 'caixa do delivery']);
    // Cortado no espaço, não sobra um no fim: o Farol devolve o nome aparado, e os dois têm de ser iguais.
    expect(nome(`${'x'.repeat(39)} da frente`)).toBe('x'.repeat(39));
    expect(['Caixa da Ana', 'PDV lucia', 'JOSÉ', 'Ana', 'Caixa do Santos'].map((t) => nome(t))).toEqual(Array(5).fill('caixa do balcão'));
    // O pedaço de um nome dentro de outra palavra não é o nome.
    expect(['Caixa Banana', 'Caixa dos fundos', 'Caixa das bebidas'].map((t) => nome(t))).toEqual(['Caixa Banana', 'Caixa dos fundos', 'Caixa das bebidas']);
  });
});

describe('o que o próprio caixa explica', () => {
  const T = Date.parse('2027-07-10T23:00:00-03:00');
  const min = (n: number) => T + n * 60_000;
  const hora = (ms: number) => new Date(ms - 3 * 3_600_000).toISOString().slice(11, 16);
  const cancelada = (x: Partial<CanceladoLido> = {}): CanceladoLido => ({ id: 'c1', oque: 'venda', em: min(0), comandaId: 'c1', itens: [{ produto: 'x', quantidade: 2 }, { produto: 'y', quantidade: 1 }], sistema: null, pedidoId: null, ...x });
  const venda = (x: Omit<Partial<VendaLida>, 'itens'> & { itens?: any[] } = {}): VendaLida => {
    const em = x.em ?? min(3);
    return { id: 'v1', numero: 213, mesa: null, ...x, em, itens: (x.itens ?? [{ produto: 'y', quantidade: 1 }, { produto: 'x', quantidade: 2 }]).map((i) => ({ em, ...i })) };
  };
  const houve = (x: Partial<OQueHouve> = {}): OQueHouve => ({ vendas: [], queixas: new Map(), paradas: [], hora, ...x });

  it('refeita em 3 minutos com os mesmos itens: explicada. Com um item a mais, falta olhar', () => {
    expect(explicar([cancelada()], houve({ vendas: [venda()] })).get('c1')).toEqual({ por: 'refeito', numero: 213, minutos: 3 });
    expect(explicar([cancelada()], houve({ vendas: [venda({ itens: [{ produto: 'x', quantidade: 2 }, { produto: 'y', quantidade: 1 }, { produto: 'z', quantidade: 1 }] })] })).size).toBe(0);
    expect(explicar([cancelada()], houve({ vendas: [venda({ itens: [{ produto: 'x', quantidade: 3 }, { produto: 'y', quantidade: 1 }] })] })).size).toBe(0);
  });
  it('em 10 minutos ainda vale; depois disso, e antes do cancelamento, não', () => {
    for (const [n, vale] of [[0, true], [10, true], [10.02, false], [-1, false]] as const) expect([n, explicar([cancelada()], houve({ vendas: [venda({ em: min(n) })] })).has('c1')]).toEqual([n, vale]);
  });
  it('uma refeita explica uma só: das duas canceladas iguais, a segunda falta olhar', () => {
    const r = explicar([cancelada({ id: 'c2', comandaId: 'c2', em: min(1) }), cancelada()], houve({ vendas: [venda()] }));
    expect([...r.keys()]).toEqual(['c1']);
  });
  it('as linhas repetidas do mesmo produto somam, e a venda sem item nunca é igual a outra', () => {
    expect(mesmosItens([{ produto: 'x', quantidade: 1 }, { produto: 'x', quantidade: 1 }], [{ produto: 'x', quantidade: 2 }])).toBe(true);
    expect(mesmosItens([{ produto: 'x', quantidade: 0.1 }, { produto: 'x', quantidade: 0.2 }], [{ produto: 'x', quantidade: 0.3 }])).toBe(true);
    expect(mesmosItens([], [])).toBe(false);
  });
  it('a impressora parada, com a venda lançada de novo quando ela voltou; sem lançar de novo, falta olhar', () => {
    const paradas = [{ de: min(-4), ate: min(27) }];
    expect(explicar([cancelada()], houve({ paradas, vendas: [venda({ em: min(30) })] })).get('c1')).toEqual({ por: 'impressora', de: '22:56', ate: '23:27' });
    expect(explicar([cancelada()], houve({ paradas, vendas: [venda({ em: min(38) })] })).size).toBe(0);
    expect(explicar([cancelada()], houve({ paradas })).size).toBe(0);
    // Ainda parada: a hora da volta não existe, e só a refeita em 10 minutos explica.
    expect(explicar([cancelada()], houve({ paradas: [{ de: min(-4), ate: null }], vendas: [venda()] })).get('c1')).toEqual({ por: 'refeito', numero: 213, minutos: 3 });
  });
  it('o item que passou para outra comanda; o mesmo item na mesma comanda não explica', () => {
    const item = cancelada({ id: 'i1', oque: 'item', comandaId: 'm3', itens: [{ produto: 'x', quantidade: 1 }] });
    const mesa7 = venda({ id: 'm7', em: min(-50), mesa: '7', itens: [{ produto: 'x', quantidade: 1, em: min(2) }] });
    expect(explicar([item], houve({ vendas: [mesa7] })).get('i1')).toEqual({ por: 'outra', mesa: '7', numero: 213 });
    expect(explicar([item], houve({ vendas: [{ ...mesa7, id: 'm3' }] })).size).toBe(0);
    expect(explicar([item, { ...item, id: 'i2' }], houve({ vendas: [mesa7] })).size).toBe(1);
  });
  it('o registro antigo do item, que só dizia o nome: vale o mesmo nome, em qualquer quantidade; e o que tem produto nunca vale pelo nome', () => {
    const antigo = cancelada({ id: 'i1', oque: 'item', comandaId: 'm3', itens: [{ produto: null, nome: 'x burger', quantidade: null }] });
    const mesa7 = venda({ id: 'm7', em: min(-50), mesa: '7', itens: [{ produto: 'x', nome: 'x burger', quantidade: 3, em: min(2) }] });
    expect(explicar([antigo], houve({ vendas: [mesa7] })).get('i1')).toEqual({ por: 'outra', mesa: '7', numero: 213 });
    expect(explicar([{ ...antigo, itens: [{ produto: null, nome: '', quantidade: null }] }], houve({ vendas: [venda({ id: 'm7', itens: [{ produto: 'x', nome: '', quantidade: 1 }] })] })).size).toBe(0);
    expect(explicar([{ ...antigo, itens: [{ produto: 'y', nome: 'x burger', quantidade: 3 }] }], houve({ vendas: [mesa7] })).size).toBe(0);
  });
  it('o item sem cadastro casa pelo nome dos dois lados', () => {
    expect(mesmosItens([{ produto: null, nome: 'avulso', quantidade: 1 }], [{ produto: null, nome: 'avulso', quantidade: 1 }])).toBe(true);
    expect(mesmosItens([{ produto: null, nome: 'avulso', quantidade: 1 }], [{ produto: 'x', nome: 'avulso', quantidade: 1 }])).toBe(false);
  });
  it('a reclamação daquele pedido, ou o pedido para cancelar; a de outro pedido e a que veio depois não explicam', () => {
    const c = cancelada({ pedidoId: 'p1' });
    const falou = (p: string, em: number, pediu = false) => houve({ queixas: new Map([[p, { em, pediu }]]) });
    expect(explicar([c], falou('p1', min(-8))).get('c1')).toEqual({ por: 'queixa', hora: '22:52' });
    expect(explicar([c], falou('p1', min(0), true)).get('c1')).toEqual({ por: 'pediu', hora: '23:00' });
    expect(explicar([c], falou('p2', min(-8))).size).toBe(0);
    expect(explicar([c], falou('p1', min(1))).size).toBe(0);
  });
  it('o que o Regem cancelou sozinho não gasta a venda igual de ninguém', () => {
    const r = explicar([cancelada({ sistema: 'pix' }), cancelada({ id: 'c2', comandaId: 'c2', em: min(1) })], houve({ vendas: [venda()] }));
    expect([r.get('c1'), r.get('c2')]).toEqual([{ por: 'sistema', motivo: 'pix' }, { por: 'refeito', numero: 213, minutos: 2 }]);
  });
});
