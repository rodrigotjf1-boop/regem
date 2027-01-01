import {
  ATE_A_LOJA_PADRAO, chegadas, contaHoje, daCasa, doMinuto, juntar, melhor, minutosAteALoja, minutosDaVolta, noMinuto, ofertas, ondeVai, ORDEM, plano, RITMO_PADRAO, ritmoMedido,
  semOsDeFora, separados, viagem, vira, volta, type DaCasa, type ParaJuntar, type Preco, type Pronto, type Sinais,
} from './contas';

// AS CONTAS DO PROTÓTIPO, com os mesmos casos do script da página (`CASA`, `PED`, `HIST`), e os casos que a loja de verdade acrescenta.

const DIA = noMinuto('2027-09-17T00:00:00-03:00');
const hm = (t: string): number => DIA + Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const rel = (m: number): string => new Date(doMinuto(m).getTime() - 3 * 3_600_000).toISOString().slice(11, 16);
const AG = hm('20:14');
const TETO = 1500;

const CASA: DaCasa[] = [
  { id: 'carlos', lojaId: 'c', nome: 'Carlos', volta: hm('20:28') },
  { id: 'rita', lojaId: 'c', nome: 'Rita', volta: hm('20:41') },
  { id: 'bruno', lojaId: 'c', nome: 'Bruno', volta: null, faltou: true },
  { id: 'leo', lojaId: 'n', nome: 'Léo', volta: hm('20:19') },
  { id: 'sara', lojaId: 'n', nome: 'Sara', volta: null, faltou: true },
];
type Caso = Pronto & { q?: Record<string, [number, number]> };
const ped = (id: string, lojaId: string, pronto: string, prom: string, km: number, q?: Caso['q'], receber = false): Caso => ({
  id, lojaId, pronto: hm(pronto), prometido: hm(prom), km, receber, deFora: false, q,
});
const PED: Caso[] = [
  ped('316', 'c', '20:04', '20:40', 1.8, undefined, true),
  ped('318', 'c', '20:06', '20:45', 2.1, { ifood: [6, 1100], lala: [9, 980] }),
  ped('321', 'c', '20:09', '20:50', 2.6, { ifood: [6, 1150], lala: [9, 1010] }),
  ped('322', 'c', '20:11', '21:05', 8.4, { ifood: [8, 1890], lala: [11, 1750] }),
  ped('207', 'n', '20:05', '20:38', 3.2, { ifood: [7, 1210], lala: [12, 1120] }),
  ped('209', 'n', '20:12', '20:45', 1.2, { ifood: [7, 890], lala: [12, 860] }),
];
const precos = (p: Caso): Preco[] =>
  Object.entries(p.q ?? {}).map(([servico, [min, centavos]]) => ({ id: `${p.id}-${servico}`, servico, naLoja: AG + min, chega: AG + min + viagem(p.km!), centavos }));
const vai = (p: Caso, pl = plano(AG, CASA, PED), casa = CASA) => ondeVai(semOsDeFora(AG, p, pl.get(p.id), casa, 0), ofertas(p, precos(p), TETO));

describe('as contas dos da casa, iguais às do protótipo', () => {
  it('a viagem: 4 minutos e mais 2,6 por quilômetro', () => {
    expect([1.8, 2.1, 2.6, 8.4, 3.2, 1.2].map((k) => viagem(k))).toEqual([9, 9, 11, 26, 12, 7]);
  });

  it('o plano: pela hora prometida, o primeiro que volta; quem não chega a tempo continua livre', () => {
    const p = plano(AG, CASA, PED);
    expect(PED.map((x) => [x.id, p.get(x.id)!.quem, rel(p.get(x.id)!.sai), rel(p.get(x.id)!.chega), p.get(x.id)!.ok, p.get(x.id)!.atraso])).toEqual([
      ['316', 'carlos', '20:28', '20:37', true, -3],
      ['318', 'rita', '20:41', '20:50', false, 5],
      ['321', 'rita', '20:41', '20:52', false, 2],
      ['322', 'rita', '20:41', '21:07', false, 2],
      ['207', 'leo', '20:19', '20:31', true, -7],
      ['209', 'leo', '20:46', '20:53', false, 8],
    ]);
  });

  it('a situação de cada pedido e o melhor preço: o mais barato que chega a tempo e cabe no teto', () => {
    expect(PED.map((p) => [p.id, vai(p).situacao])).toEqual([
      ['316', 'casa'], ['318', 'fora'], ['321', 'fora'], ['322', 'teto'], ['207', 'casa'], ['209', 'fora'],
    ]);
    expect(PED.filter((p) => p.q).map((p) => [p.id, melhor(ofertas(p, precos(p), TETO))?.servico ?? null, melhor(ofertas(p, precos(p), TETO))?.centavos ?? null])).toEqual([
      ['318', 'lala', 980], ['321', 'lala', 1010], ['322', null, null], ['207', 'lala', 1120], ['209', 'lala', 860],
    ]);
  });

  it('só com o iFood, o mais barato a tempo é o dele', () => {
    const so = (p: Caso) => melhor(ofertas(p, precos(p).filter((x) => x.servico === 'ifood'), TETO));
    expect(PED.filter((p) => p.q).map((p) => so(p)?.centavos ?? null)).toEqual([1100, 1150, null, 1210, 890]);
  });

  it('"o que chega primeiro": com os dois a tempo, vai o que chega antes, mesmo mais caro', () => {
    const p = PED[1];
    expect(ofertas(p, precos(p), TETO, 'primeiro').map((o) => o.servico)).toEqual(['ifood', 'lala']);
    expect(ofertas(p, precos(p), TETO).map((o) => o.servico)).toEqual(['lala', 'ifood']);
    // O que chega primeiro e passa do teto não vai: vai o seguinte que cabe.
    expect(melhor(ofertas(p, precos(p).map((x) => (x.servico === 'ifood' ? { ...x, centavos: TETO + 1 } : x)), TETO, 'primeiro'))?.servico).toBe('lala');
    // Empatados em tudo, a ordem é sempre a mesma.
    const iguais: Preco[] = ['lala', 'ifood'].map((servico) => ({ id: servico, servico, naLoja: null, chega: AG, centavos: 900 }));
    expect([ofertas(p, iguais, TETO)[0].servico, ofertas(p, [...iguais].reverse(), TETO, 'primeiro')[0].servico]).toEqual(['ifood', 'ifood']);
  });

  it('o serviço que não diz a hora de chegar: a mediana das corridas da loja, ou 15 minutos até ter 5', () => {
    expect([minutosAteALoja([]), minutosAteALoja([3, 4, 5, 6]), minutosAteALoja([9, 30, 8, 10, 11]), minutosAteALoja([0, 0, 0, 0, 0])]).toEqual([ATE_A_LOJA_PADRAO, 15, 10, 1]);
  });

  it('com duas portas, a segunda espera a primeira: a viagem, 3 minutos na porta e o pedaço entre as duas', () => {
    expect(chegadas(AG + 9, 2.1, [])).toEqual([AG + 9 + viagem(2.1)]);
    expect(chegadas(AG + 9, 2.1, [0.6])).toEqual([AG + 18, AG + 18 + 3 + 2]);
  });

  describe('dois pedidos na mesma corrida', () => {
    const um = (id: string, prometido: string, km: number, mais: Partial<ParaJuntar> = {}): ParaJuntar => ({ id, bairro: 'jardim velho', prometido: hm(prometido), km, naLoja: AG + 9, ...mais });
    /** Os quilômetros entre as portas: as duas na mesma rua, uma depois da outra. */
    const naRua = (ps: readonly ParaJuntar[]) => (a: string, b: string) => Math.abs(ps.find((p) => p.id === a)!.km - ps.find((p) => p.id === b)!.km);
    const pares = (ps: readonly ParaJuntar[], entre = naRua(ps)) => juntar(ps, entre).map((p) => [p.ids.join(' e '), rel(p.naLoja), p.chega.map(rel).join(' e ')]);

    it('os do protótipo: o 318 e o 321, do mesmo bairro, os dois a tempo', () => {
      expect(pares([um('318', '20:45', 2.1), um('321', '20:50', 2.6)])).toEqual([['318 e 321', '20:23', '20:32 e 20:36']]);
    });

    it('de bairros diferentes, sem bairro, ou sem a distância entre eles: cada um na sua', () => {
      expect(pares([um('318', '20:45', 2.1), um('321', '20:50', 2.6, { bairro: 'centro' })])).toEqual([]);
      expect(pares([um('318', '20:45', 2.1, { bairro: '' }), um('321', '20:50', 2.6, { bairro: '' })])).toEqual([]);
      expect(pares([um('318', '20:45', 2.1), um('321', '20:50', 2.6)], () => null as never)).toEqual([]);
    });

    it('a ordem das portas é a que deixa os dois a tempo; quando nenhuma deixa, não junta', () => {
      // O mais perto primeiro acaba antes; com o de longe prometido para já, ele vai na frente.
      expect(pares([um('a', '20:50', 2.1), um('b', '20:34', 2.6)])).toEqual([['b e a', '20:23', '20:34 e 20:38']]);
      // Um minuto a menos para cada um, e o segundo atrasaria em qualquer ordem.
      expect(pares([um('a', '20:37', 2.1), um('b', '20:34', 2.6)])).toEqual([]);
      // Na hora prometida, em ponto, ainda é a tempo.
      expect(pares([um('a', '20:32', 2.1), um('b', '20:36', 2.6)])).toEqual([['a e b', '20:23', '20:32 e 20:36']]);
      expect(pares([um('a', '20:32', 2.1), um('b', '20:35', 2.6)])).toEqual([]);
      // As duas ordens acabam no mesmo minuto: vai primeiro a porta mais perto da loja, e não a do id que vem antes.
      const noMesmoMinuto = [um('a', '21:20', 1.45), um('b', '21:20', 1.4)];
      expect(chegadas(0, 1.45, [0.05])[1]).toBe(chegadas(0, 1.4, [0.05])[1]);
      expect(pares(noMesmoMinuto).map(([ids]) => ids)).toEqual(['b e a']);
    });

    it('cada pedido entra num par só, e quem não dá com o primeiro vizinho tenta o seguinte', () => {
      const ps = [um('a', '20:40', 2), um('b', '20:41', 2.1), um('c', '20:42', 2.2), um('d', '20:43', 9, { bairro: 'outro' }), um('e', '20:44', 2.3)];
      expect(pares(ps).map(([ids]) => ids)).toEqual(['a e b', 'c e e']);
      expect(pares([...ps].reverse())).toEqual(pares(ps)); // a ordem em que chegam não muda nada
      const longe = [um('a', '20:40', 2), um('b', '20:41', 9), um('c', '20:42', 2.2)];
      expect(pares(longe).map(([ids]) => ids)).toEqual(['a e c']);
    });

    it('separados: o mais barato de cada um, entre os que chegam a tempo e cabem no teto', () => {
      const p = { prometido: hm('20:45') };
      const dele = (centavos: number, chega = '20:40') => ({ id: `${centavos}`, servico: 'x', naLoja: null, chega: hm(chega), centavos });
      const de = (...v: ReturnType<typeof dele>[]) => ofertas(p, v, TETO);
      expect([separados([de(dele(980), dele(1100)), de(dele(1150), dele(1010))]), separados([de(dele(600, '20:50'), dele(1100)), de(dele(1010))])]).toEqual([1990, 2110]);
      expect([separados([de(dele(980)), de(dele(1600))]), separados([de(dele(980)), []])]).toEqual([null, null]);
    });
  });

  it('o da casa por entrega, e a partir de quantas corridas vale ter mais um', () => {
    expect([daCasa(58, 6000, 1190, 600), daCasa(30, 6000, 540, 600)]).toEqual([892, 933]);
    expect([vira(6000, 1080, 600), vira(6000, 920, 600)]).toEqual([13, 19]);
    expect(daCasa(3, 6000, 0, 600)).toBeNull();
    // O de fora mais barato que o valor de uma entrega do da casa: nunca vale.
    expect([vira(6000, 600, 600), vira(6000, 500, 600)]).toEqual([null, null]);
  });
});

describe('quando a proposta nasce', () => {
  const um = (x: Partial<Pronto> = {}): Pronto => ({ id: 'p', lojaId: 'c', pronto: AG - 6, prometido: AG + 20, km: 2, receber: false, deFora: false, ...x });
  const so = (p: Pronto, casa: DaCasa[], espera = 0) => semOsDeFora(AG, p, plano(AG, casa, [p]).get(p.id), casa, espera);
  const e = (volta: number | null, x: Partial<DaCasa> = {}): DaCasa => ({ id: 'e', nome: 'Ana', lojaId: 'c', volta, ...x });

  it('o da casa volta em 5 minutos e chega a tempo: nenhuma proposta', () => {
    expect(so(um(), [e(AG + 5)])).toEqual({ situacao: 'casa', falta: null });
  });

  it('no minuto exato do prometido ainda é a tempo; um minuto depois não', () => {
    const ida = viagem(2);
    expect(so(um({ prometido: AG + 5 + ida }), [e(AG + 5)]).situacao).toBe('casa');
    expect(so(um({ prometido: AG + 5 + ida - 1 }), [e(AG + 5)]).situacao).toBe('sem_preco');
  });

  it('não sabe a hora de volta de alguém: diz que não sabe, e não pede preço', () => {
    expect(so(um(), [e(null)])).toEqual({ situacao: 'nao_sei', falta: 'volta' });
    // Outro da casa, que se sabe, chega a tempo: não precisa saber do primeiro.
    expect(so(um(), [e(null), e(AG + 3, { id: 'f' })]).situacao).toBe('casa');
    // O que não se sabe é da outra loja: não conta aqui.
    expect(so(um(), [e(null, { lojaId: 'n' })]).situacao).toBe('sem_preco');
    // Quem faltou não deixa dúvida.
    expect(so(um(), [e(null, { faltou: true })]).situacao).toBe('sem_preco');
  });

  it('sem a hora prometida ou sem o endereço no mapa: não sabe', () => {
    expect(so(um({ prometido: null }), [])).toEqual({ situacao: 'nao_sei', falta: 'hora' });
    expect(so(um({ km: null }), [])).toEqual({ situacao: 'nao_sei', falta: 'distancia' });
  });

  it('o pedido a receber e o de outro aplicativo nunca vão com o de fora, nem sem ninguém da casa', () => {
    expect(so(um({ receber: true }), []).situacao).toBe('casa');
    expect(so(um({ deFora: true }), []).situacao).toBe('casa');
  });

  it('o ajuste "Pedido pronto há": antes da hora espera, na hora pede', () => {
    expect(so(um({ pronto: AG - 7 }), [], 8).situacao).toBe('espera');
    expect(so(um({ pronto: AG - 8 }), [], 8).situacao).toBe('sem_preco');
    expect(so(um({ pronto: AG }), [], 0).situacao).toBe('sem_preco');
  });

  it('o pedido de outro aplicativo ocupa o entregador da casa', () => {
    const casa = [e(AG)];
    const outro = um({ id: 'a', deFora: true, prometido: AG + 15, km: 4 });
    const meu = um({ id: 'b', prometido: AG + 20 });
    const p = plano(AG, casa, [meu, outro]);
    expect(semOsDeFora(AG, meu, p.get('b'), casa, 0).situacao).toBe('sem_preco');
    expect(semOsDeFora(AG, meu, plano(AG, casa, [meu]).get('b'), casa, 0).situacao).toBe('casa');
  });

  it('o teto: no limite cabe, um centavo acima não; e nem o de fora a tempo é outra resposta', () => {
    const p = um();
    const q = (centavos: number, chega = AG + 15): Preco[] => [{ id: 'q', servico: 'ifood', naLoja: AG + 6, chega, centavos }];
    const de = (x: Preco[]) => ondeVai(so(p, []), ofertas(p, x, TETO)).situacao;
    expect([de(q(1500)), de(q(1501)), de(q(900, AG + 21)), de([])]).toEqual(['fora', 'teto', 'tarde', 'sem_preco']);
  });

  it('a lista põe primeiro o que pede uma pessoa', () => {
    expect(Object.entries(ORDEM).sort((a, b) => a[1] - b[1]).map(([k]) => k)).toEqual(['fora', 'sem_preco', 'teto', 'tarde', 'nao_sei', 'espera', 'casa']);
  });
});

describe('a hora de volta', () => {
  const MEDIDO = { fixo: 4, porKm: 3 };

  it('com a posição do app: o que falta do caminho, 3 minutos em cada porta', () => {
    expect(minutosDaVolta([1, 2, 1.5], 2)).toBe(Math.round(4 + 4.5 * 2.6 + 6));
    expect(volta(AG, { saiu: AG - 90, daLoja: null, daqui: [1, 1], portas: 1 }, null)).toEqual({ em: AG + Math.round(4 + 2 * 2.6 + 3), como: 'posicao' });
  });

  it('sem a posição: a hora em que saiu e o costume da loja', () => {
    expect(volta(AG, { saiu: AG - 5, daLoja: [3, 3], daqui: null, portas: 1 }, MEDIDO)).toEqual({ em: AG - 5 + 4 + 18 + 3, como: 'historia' });
    // A conta já passou: está de volta agora, nunca no passado.
    expect(volta(AG, { saiu: AG - 60, daLoja: [3, 3], daqui: null, portas: 1 }, MEDIDO)).toEqual({ em: AG, como: 'historia' });
  });

  it('sem a posição e sem a história, ou sem um endereço: não sabe', () => {
    expect(volta(AG, { saiu: AG - 5, daLoja: [3, 3], daqui: null, portas: 1 }, null)).toBeNull();
    expect(volta(AG, { saiu: AG - 5, daLoja: null, daqui: null, portas: 1 }, MEDIDO)).toBeNull();
    expect(volta(AG, { saiu: null, daLoja: [3, 3], daqui: null, portas: 1 }, MEDIDO)).toBeNull();
  });

  it('o ritmo da loja: a mediana, com 20 entregas ou mais', () => {
    const e = Array.from({ length: 20 }, (_, i) => ({ km: 2, min: 4 + 2 * (i < 19 ? 3 : 30) }));
    expect(ritmoMedido(e)).toEqual({ fixo: 4, porKm: 3 });
    expect(ritmoMedido(e.slice(1))).toBeNull();
    // Entrega sem distância ou sem tempo não entra na conta.
    expect(ritmoMedido([...e.slice(1), { km: 0, min: 10 }, { km: 2, min: 0 }])).toBeNull();
    expect(ritmoMedido(e.map((x) => ({ ...x, min: 4 + 2 * 40 })))).toEqual({ fixo: 4, porKm: 8 });
  });
});

describe('quem conta como da casa agora', () => {
  const s = (x: Partial<Sinais> = {}): Sinais => ({ faltou: false, turno: { de: AG - 120, ate: AG + 240 }, presente: false, emRota: false, visto: null, ...x });

  it('na Escala e com sinal: conta; sem sinal nenhum depois de meia hora: não sabe se veio', () => {
    expect(contaHoje(AG, s({ presente: true }))).toBe('sim');
    expect(contaHoje(AG, s({ visto: AG - 100 }))).toBe('sim');
    expect(contaHoje(AG, s())).toBe('nao_sei');
    expect(contaHoje(AG, s({ turno: { de: AG - 29, ate: AG + 200 } }))).toBe('sim');
    expect(contaHoje(AG, s({ turno: { de: AG - 30, ate: AG + 200 } }))).toBe('nao_sei');
  });

  it('faltou aparece como faltou; com pedido na rua, está trabalhando', () => {
    expect(contaHoje(AG, s({ faltou: true }))).toBe('faltou');
    expect(contaHoje(AG, s({ faltou: true, emRota: true }))).toBe('sim');
  });

  it('fora da Escala: só quem apareceu há pouco', () => {
    expect(contaHoje(AG, s({ turno: null }))).toBe('nao');
    expect(contaHoje(AG, s({ turno: null, visto: AG - 120 }))).toBe('sim');
    expect(contaHoje(AG, s({ turno: null, visto: AG - 121 }))).toBe('nao');
  });

  it('o ritmo padrão é o do protótipo', () => expect(RITMO_PADRAO).toEqual({ fixo: 4, porKm: 2.6 }));
});
