import { kdsQueAindaImprimiriam, type KdsQueImprime } from './via-que-esperava-o-kds';

// Quais KDS armados o cartão ainda ia encontrar (ERR-2021): a escolha pura; a gravação está em `via-completa.spec`.
const montagem: KdsQueImprime = { id: 'montagem', etapa: 'pronto', escopo: 'producao' };
const chapa: KdsQueImprime = { id: 'chapa', etapa: 'preparo', escopo: 'producao' };
const despacho: KdsQueImprime = { id: 'despacho', etapa: 'pronto', escopo: 'despacho' };
const naEntrega: KdsQueImprime = { id: 'saida', etapa: 'entregue', escopo: 'despacho' };
const ids = (l: KdsQueImprime[]) => l.map((k) => k.id);

describe('os KDS que ainda iam imprimir a via do cartão', () => {
  it('sem destino: todas as telas armadas do canal, o despacho primeiro, só nas etapas que faltam', () => {
    expect(ids(kdsQueAindaImprimiriam({ status: 'recebido' }, [chapa, montagem, despacho], null, 'pronto'))).toEqual(['despacho', 'chapa', 'montagem']);
    expect(ids(kdsQueAindaImprimiriam({ status: 'preparo' }, [chapa, montagem, despacho], null, 'pronto'))).toEqual(['despacho', 'montagem']);
    expect(ids(kdsQueAindaImprimiriam({ status: 'pronto' }, [chapa, montagem, despacho], null, 'pronto'))).toEqual([]);
  });

  it('com destino: só os da corrente; o por onde já passou não conta; no seguinte, qualquer etapa', () => {
    const noDespacho = { status: 'recebido', destinoEquipamentoId: 'despacho', estacoes: [{ kds: 'montagem', pronto: '2026-12-25T23:00:00Z' }] };
    expect(ids(kdsQueAindaImprimiriam(noDespacho, [montagem, despacho], ['despacho'], 'pronto'))).toEqual(['despacho']);
    expect(ids(kdsQueAindaImprimiriam(noDespacho, [montagem, despacho], ['despacho', 'montagem'], 'pronto'))).toEqual(['despacho']);
    const naMontagem = { status: 'preparo', destinoEquipamentoId: 'montagem' };
    expect(ids(kdsQueAindaImprimiriam(naMontagem, [montagem, chapa], ['montagem', 'chapa'], 'pronto'))).toEqual(['montagem', 'chapa']);
  });

  it('a etapa da entrega só entra quando se pergunta até a entrega; etapa desconhecida nunca', () => {
    expect(ids(kdsQueAindaImprimiriam({ status: 'recebido' }, [naEntrega], null, 'pronto'))).toEqual([]);
    expect(ids(kdsQueAindaImprimiriam({ status: 'recebido' }, [naEntrega], null, 'entregue'))).toEqual(['saida']);
    expect(ids(kdsQueAindaImprimiriam({ status: 'recebido' }, [{ ...despacho, etapa: null }, { ...despacho, etapa: 'x' }], null, 'entregue'))).toEqual([]);
  });
});
