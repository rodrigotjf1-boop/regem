import { somarDias } from '../perfil-cliente/calendario-regra';
import { HOJE, itensDoDesenho } from '../quanto-preparar/desenho-do-preparo.teste-spec';
import { prever } from '../quanto-preparar/dias-parecidos';
import { diasAte, oQueVence, ritmoDoItem, type LoteVivo } from './o-que-vence';

const AMANHA = somarDias(HOJE, 1);
const lote = (id: string, validade: string, resta: number): LoteVivo => ({ id, item: 'x', validade, resta });
const uso = (por: Record<string, number> | number) => (d: string) => (typeof por === 'number' ? por : (por[d] ?? 0));
const nada = new Set<string>();

describe('o que vence antes de ser usado', () => {
  it('os dois lotes do protótipo sobram 3,9 kg e 0,8 kg', () => {
    const frango = itensDoDesenho().find((i) => i.id === 'frango-c')!;
    const conta = (d: string) => prever(frango.serie, frango.contexto, d)!.valor;
    expect(oQueVence([lote('f', AMANHA, 12)], conta, 'kg', HOJE, 2)).toEqual([{ id: 'f', item: 'x', validade: AMANHA, resta: 12, faltam: 1, sobra: 3.9 }]);
    expect(oQueVence([lote('q', somarDias(HOJE, 2), 3.2)], uso(0.8), 'kg', HOJE, 2)).toMatchObject([{ faltam: 2, sobra: 0.8 }]);
  });

  it('usa primeiro o que vence primeiro, e o lote de trás só gasta o que passou', () => {
    const l = [lote('b', somarDias(HOJE, 2), 5), lote('a', AMANHA, 3)];
    // 2 hoje e 2 amanhã: o de amanhã acaba, e sobra 1 de uso para o outro, que ainda tem mais 2 no último dia.
    expect(oQueVence(l, uso(2), 'kg', HOJE, 2).map((x) => [x.id, x.sobra])).toEqual([['b', 2]]);
  });

  it('o vencido, o vazio, o que vence depois do aviso e o que dá para usar ficam fora; o que vence hoje entra', () => {
    const l = [lote('venceu', somarDias(HOJE, -1), 9), lote('vazio', AMANHA, 0), lote('longe', somarDias(HOJE, 3), 9), lote('hoje', HOJE, 2)];
    expect(oQueVence(l, uso({ [HOJE]: 0.5 }), 'kg', HOJE, 2).map((x) => [x.id, x.faltam, x.sobra])).toEqual([['hoje', 0, 1.5]]);
    expect(oQueVence(l, uso({ [HOJE]: 0.5 }), 'kg', HOJE, 3).map((x) => x.id)).toEqual(['hoje', 'longe']);
    expect(oQueVence([lote('usa', AMANHA, 2)], uso(1), 'kg', HOJE, 2)).toEqual([]);
  });

  it('sem saber o ritmo, o lote aparece sem a sobra', () => {
    expect(oQueVence([lote('a', AMANHA, 2)], null, 'kg', HOJE, 2)).toMatchObject([{ sobra: null }]);
  });
  it('a sobra que some no arredondamento não aparece', () => {
    expect(oQueVence([lote('a', AMANHA, 10.3)], uso(5), 'un', HOJE, 1)).toEqual([]);
  });
  it('conta os dias pelo calendário, também na virada do mês e do ano', () => {
    expect([diasAte('2026-12-31', '2027-01-02'), diasAte('2027-02-28', '2027-03-01'), diasAte(HOJE, HOJE)]).toEqual([2, 1, 0]);
  });
});

describe('o ritmo de um item', () => {
  /** O mesmo tanto todo dia, menos na sexta. */
  const serie = (dias: number, comum: number, sexta: number) => new Map(Array.from({ length: dias }, (_, i) => somarDias(HOJE, -(i + 1))).map((d) => [d, diasAte(d, HOJE) % 7 === 0 ? sexta : comum]));

  it('usa os últimos dias iguais da semana', () => {
    const r = ritmoDoItem(serie(40, 2, 6), nada, HOJE)!;
    expect([r(HOJE), r(AMANHA)]).toEqual([6, 2]);
  });
  it('com poucas semanas, usa a média dos dias abertos; com menos de 7 dias, não sabe', () => {
    const r = ritmoDoItem(serie(14, 2, 9), nada, HOJE)!;
    expect(r(AMANHA)).toBe(3);
    expect(ritmoDoItem(serie(6, 2, 2), nada, HOJE)).toBeNull();
    expect(ritmoDoItem(new Map(), nada, HOJE)).toBeNull();
    expect(ritmoDoItem(new Map([[HOJE, 4]]), nada, HOJE)).toBeNull();
  });
  it('o dia aberto sem saída vale zero, o fechado não conta, e no dia fechado nada sai', () => {
    const so = new Map([[somarDias(HOJE, -28), 4], [somarDias(HOJE, -7), 4]]);
    expect(ritmoDoItem(so, nada, HOJE)!(HOJE)).toBe(2);
    const fechados = new Set([somarDias(HOJE, -14), AMANHA]);
    const r = ritmoDoItem(new Map([...so, [somarDias(HOJE, -21), 4]]), fechados, HOJE)!;
    expect([r(HOJE), r(AMANHA)]).toEqual([4, 0]);
  });
});
