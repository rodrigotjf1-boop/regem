import { somarDias } from '../perfil-cliente/calendario-regra';
import { diasDoRitmo, marcaDaConta, montarConta, type LeituraDaLoja } from './conta-do-preparo';
import { chuvaQueConta, posicaoNoDia, semOQueERotina, type DiaContado, type ItemLido } from './preparo.leitura';

const HOJE = '2027-06-11'; // sexta
const dias = (n: number, q: (dia: string, k: number) => number | null): Map<string, number> => {
  const m = new Map<string, number>();
  for (let k = n; k >= 1; k--) {
    const d = somarDias(HOJE, -k);
    const v = q(d, k);
    if (v !== null) m.set(d, v);
  }
  return m;
};
const ITEM: ItemLido = { id: 'burger', nome: 'Hambúrguer', unidade: 'un', fichaId: 'f', ficha: 'Hambúrguer', passo: 5, rendeEm: 'un', validadeDias: 3 };
const contado = (o: Partial<DiaContado>): DiaContado => ({ id: 'a', tipo: 'fora', dia: somarDias(HOJE, -7), itemId: null, motivo: 'Promoção', hora: null, origem: 'pessoa', sabidoEm: somarDias(HOJE, -6), quem: 'Alguém', em: '2027-06-05T12:00:00.000Z', ...o });
const leitura = (o: Partial<LeituraDaLoja> = {}): LeituraDaLoja => ({
  hoje: HOJE, itens: [ITEM], custo: new Map([['burger', 410]]), pelaReceita: new Set(), saidas: new Map([['burger', dias(120, () => 100)]]), pedidos: dias(120, () => 50), primeiroDia: somarDias(HOJE, -120),
  fechados: new Set(), datas: new Map(), chuva: { dias: new Set(), deSempre: false }, comChuvaEDatas: true, contados: [], ritmo: () => new Map(), tempos: new Map(), gravadas: [], quemUsa: new Map(), ...o,
});

describe('a conta de uma loja', () => {
  it('a de um dia nunca olha para ele nem para a frente: a venda de hoje e a de amanhã não mudam nada', () => {
    const comum = montarConta(leitura());
    const saidas = new Map([['burger', new Map([...leitura().saidas.get('burger')!, [HOJE, 900], [somarDias(HOJE, 1), 900]])]]);
    const pedidos = new Map([...leitura().pedidos, [HOJE, 900]]);
    expect(montarConta(leitura({ saidas, pedidos }))).toEqual(comum);
    expect(comum.itens[0]).toMatchObject({ previsao: { n: 8, media: 100, valor: 100 }, conta: 'mostra', folgaDeFabrica: 5, custaCaro: true, falta: null });
  });
  it('o item que não sai há 8 semanas não aparece; o que saiu uma vez aparece como "ainda não dá"', () => {
    expect(montarConta(leitura({ saidas: new Map([['burger', new Map([[somarDias(HOJE, -57), 10]])]]) })).itens).toEqual([]);
    const [i] = montarConta(leitura({ saidas: new Map([['burger', new Map([[somarDias(HOJE, -8), 10], [somarDias(HOJE, -7), 12]])]]) })).itens;
    expect(i).toMatchObject({ previsao: null, conta: 'cedo', falta: { vistos: 1, faltam: 2, valeEm: '2027-06-25' }, semanaPassada: { dia: '2027-06-04', saiu: 12 } });
  });
  it('a previsão que vale ao vivo é a gravada na manhã, e não a refeita', () => {
    // Quem repete a semana passada erra sempre: 90, 110, 90, 110. A conta diz 100, e ganha.
    const saidas = new Map([['burger', dias(120, (_d, k) => (Math.floor((k - 1) / 7) % 2 ? 110 : 90))]]);
    const gravadas = (previsto: number, n = 20) => Array.from({ length: n }, (_, k) => ({ item: 'burger', dia: somarDias(HOJE, -(k + 1)), previsto }));
    const conta = (g: LeituraDaLoja['gravadas']) => montarConta(leitura({ saidas, gravadas: g })).itens[0];
    expect(conta([])).toMatchObject({ conta: 'vivo', emTesteAte: somarDias(HOJE, 14) });
    expect(conta(gravadas(100, 5))).toMatchObject({ conta: 'vivo', emTesteAte: somarDias(HOJE, 9), aoVivo: { n: 5 } });
    expect(conta(gravadas(100))).toMatchObject({ conta: 'oferece', emTesteAte: null });
    // Na manhã ela tinha dito 300: nos 60 refeitos ganha, ao vivo perdeu, e não oferece a ordem.
    expect(conta(gravadas(300))).toMatchObject({ conta: 'mostra', aoVivo: { n: 20 }, ultimos: expect.arrayContaining([expect.objectContaining({ previsto: 300, gravada: true })]) });
  });
  it('a loja que avisou que não abre, e a que nunca abre neste dia da semana', () => {
    expect(montarConta(leitura({ fechados: new Set([HOJE, somarDias(HOJE, 1)]) }))).toMatchObject({ fechada: { motivo: 'avisou' }, amanhaFechada: true });
    const sextas = new Set(Array.from({ length: 17 }, (_, k) => somarDias(HOJE, -7 * (k + 1))));
    expect(montarConta(leitura({ fechados: sextas }))).toMatchObject({ fechada: { motivo: 'nunca_abre' }, amanhaFechada: false });
    expect(montarConta(leitura())).toMatchObject({ fechada: null, amanhaFechada: false, semana: { olhei: 8, valem: 8 } });
  });
  it('o dia que uma pessoa tirou sai da conta e diz o motivo; de um item só, os outros seguem', () => {
    const saidas = new Map([['burger', dias(120, (d) => (d === somarDias(HOJE, -7) ? 900 : 100))], ['batata', dias(120, () => 20)]]);
    const itens = [ITEM, { ...ITEM, id: 'batata', fichaId: 'g' }];
    const de = (c: DiaContado[]) => montarConta(leitura({ saidas, itens, contados: c })).itens.map((i) => [i.previsao!.n, i.previsao!.media]);
    expect(de([])).toEqual([[8, 200], [8, 20]]);
    expect(de([contado({})])).toEqual([[7, 100], [7, 20]]);
    expect(de([contado({ itemId: 'burger' })])).toEqual([[7, 100], [8, 20]]);
    // Contado hoje, ele vale para a conta de amanhã: a de hoje só sabe o que se sabia ontem.
    expect(de([contado({ sabidoEm: HOJE })])).toEqual([[8, 200], [8, 20]]);
  });
  it('o dia que acabou cedo se completa pelo ritmo da loja', () => {
    const cedo = somarDias(HOJE, -7);
    const saidas = new Map([['burger', dias(120, (d) => (d === cedo ? 80 : 100))]]);
    const ritmo = () => new Map(Array.from({ length: 8 }, (_, k) => [somarDias(cedo, -7 * (k + 1)), { ate: 40, total: 50 }]));
    const [i] = montarConta(leitura({ saidas, ritmo, contados: [contado({ tipo: 'acabou', dia: cedo, itemId: 'burger', hora: '21:00', sabidoEm: cedo })] })).itens;
    expect(i.parecidos[0]).toEqual({ dia: cedo, saiu: 80, acabouAs: '21:00', parte: expect.closeTo(0.8, 9), precisou: 100, fora: null });
    expect(i.previsao!.media).toBe(100);
  });
  it('o dia que mais errou leva o motivo que a loja sabe, e nenhum nome de pessoa', () => {
    const ruim = somarDias(HOJE, -9);
    const saidas = new Map([['burger', dias(120, (d) => (d === ruim ? 300 : 100))]]);
    const c = montarConta(leitura({ saidas, contados: [contado({ dia: ruim, motivo: 'Festa ou show perto', sabidoEm: somarDias(ruim, 1) })] }));
    expect(c.piores[0]).toEqual({ dia: ruim, erro: expect.closeTo(200 / 300, 9), itens: 1, porque: 'Festa ou show perto' });
    expect(JSON.stringify(c)).not.toContain('Alguém');
  });
});

it('a conta guardada vale enquanto os ajustes e o que se contou dos dias forem os mesmos', () => {
  const a = contado({ id: 'a' });
  const outro = contado({ id: 'b', em: '2027-06-06T12:00:00.000Z' });
  const marca = marcaDaConta(1, [a, outro]);
  expect(marcaDaConta(1, [outro, a])).toBe(marca);
  for (const m of [marcaDaConta(2, [a, outro]), marcaDaConta(1, [a]), marcaDaConta(1, [a, { ...outro, hora: '21:00' }]), marcaDaConta(1, [a, { ...outro, motivo: 'Outro' }])]) expect(m).not.toBe(marca);
});
it('o ritmo só se lê nos mesmos dias da semana de antes de cada dia que acabou cedo', () => {
  expect(diasDoRitmo([contado({}), contado({ tipo: 'acabou', itemId: 'x', hora: '21:00' })], HOJE)).toEqual(Array.from({ length: 8 }, (_, k) => somarDias(HOJE, -7 * (9 - k))));
  expect(diasDoRitmo([contado({ tipo: 'acabou', dia: somarDias(HOJE, -200) })], HOJE)).toEqual([]);
});

describe('o que não é um dia comum', () => {
  const jogo = (dia: string) => ({ dia, data: { nome: 'Jogo', familia: 'jogo_da_cidade' } });
  it('o jogo de quase todo domingo é o domingo da loja; o de vez em quando é uma data', () => {
    const domingos = Array.from({ length: 26 }, (_, k) => somarDias('2027-06-06', -7 * k));
    expect(semOQueERotina(domingos.map(jogo), HOJE).size).toBe(0);
    // Oito em 26 ainda são exceção; o de uma quarta, também.
    const poucos = [...domingos.slice(0, 8), '2027-06-02'].map(jogo);
    expect([...semOQueERotina(poucos, HOJE).keys()].sort()).toEqual([...domingos.slice(0, 8), '2027-06-02'].sort());
    // O que ainda vem também sai, quando é rotina.
    expect(semOQueERotina([...domingos, '2027-06-13'].map(jogo), HOJE).has('2027-06-13')).toBe(false);
  });
  it('o feriado repetido na Escala é um só', () => {
    const f = { dia: '2027-05-01', data: { nome: 'Dia do Trabalho', familia: 'feriado' } };
    expect(semOQueERotina([f, { ...f, data: { ...f.data, nome: 'Feriado' } }, jogo('2027-05-01')], HOJE).get('2027-05-01')).toEqual([f.data, jogo('').data]);
  });
  it('com previsão de chuva em metade das noites, a chuva é o comum', () => {
    const lida = (chove: (k: number) => boolean, n = 56) => Array.from({ length: n }, (_, k) => ({ dia: somarDias(HOJE, -(k + 1)), chuva: chove(k) }));
    expect(chuvaQueConta(lida((k) => k % 2 === 0), HOJE)).toEqual({ dias: new Set(), deSempre: true });
    const rara = chuvaQueConta([...lida((k) => k % 7 === 0), { dia: HOJE, chuva: true }], HOJE);
    expect([rara.deSempre, rara.dias.size, rara.dias.has(HOJE)]).toEqual([false, 9, true]);
    // Com pouco clima lido, não dá para dizer que chove sempre.
    expect(chuvaQueConta(lida(() => true, 20), HOJE).deSempre).toBe(false);
  });
  it('a madrugada vem depois da noite', () => {
    expect(['06:00', '12:00', '23:59', '00:30', '05:59'].map(posicaoNoDia)).toEqual([0, 360, 1079, 1110, 1439]);
  });
});
