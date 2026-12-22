import {
  alvosDoDocumento, comOCaixaDaRede, conferirRegras, documentoDoCancelamento, lojaDaRegra, normalizarRegras, VIAS_MAX,
} from './regras-impressao';

// Onde cada documento sai (mig 327) — a parte sem banco: o formato guardado e para onde vai cada
// documento. `null` = sem regra (o caminho de sempre, decisão 1A).
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const PDV = '33333333-3333-4333-8333-333333333333';

describe('normalizarRegras', () => {
  it('chave ausente = documento sem regra; lixo vira vazio', () => {
    expect(normalizarRegras(null)).toEqual({});
    expect(normalizarRegras([])).toEqual({});
    expect(normalizarRegras({ outro: 1 })).toEqual({});
    expect(normalizarRegras({ delivery: 'x' })).toEqual({});
  });

  it('vias de 1 a 5 (inteiras); impressora repetida soma as vias; ordem preservada', () => {
    const r = normalizarRegras({ delivery: { impressoras: [{ id: B, vias: 0 }, { id: A, vias: 2.7 }, { id: B, vias: 9 }, { id: '' }, 'lixo'] } });
    expect(r.delivery?.impressoras).toEqual([{ id: B, vias: VIAS_MAX }, { id: A, vias: 2 }, { id: 'lixo', vias: 1 }]);
  });

  it('padrões: balcão com "PDV que vendeu" ligado e 1 via; entregador nas mesmas do delivery', () => {
    expect(normalizarRegras({ balcao: {}, entregador: {} })).toEqual({
      balcao: { pdv: true, pdvVias: 1, impressoras: [] },
      entregador: { mesmasDoDelivery: true, impressoras: [] },
    });
    expect(normalizarRegras({ balcao: { pdv: false } }).balcao?.pdv).toBe(false);
  });
});

describe('alvosDoDocumento', () => {
  it('sem regra (ou com a lista vazia) = null: o caminho de sempre', () => {
    expect(alvosDoDocumento({}, 'delivery', null)).toBeNull();
    expect(alvosDoDocumento(normalizarRegras({ delivery: { impressoras: [] } }), 'delivery', null)).toBeNull();
    expect(alvosDoDocumento({}, 'balcao', PDV)).toBeNull();
    expect(alvosDoDocumento({}, 'entregador', null)).toBeNull();
  });

  it('delivery em duas impressoras, com as vias de cada uma', () => {
    const r = normalizarRegras({ delivery: { impressoras: [{ id: A, vias: 2 }, { id: B, vias: 1 }] } });
    expect(alvosDoDocumento(r, 'delivery', null)).toEqual([{ id: A, vias: 2 }, { id: B, vias: 1 }]);
  });

  it('balcão: a do PDV que vendeu mais a lista; a mesma impressora soma as vias; sem PDV, só a lista', () => {
    const r = normalizarRegras({ balcao: { pdv: true, pdvVias: 1, impressoras: [{ id: A, vias: 1 }] } });
    expect(alvosDoDocumento(r, 'balcao', PDV)).toEqual([{ id: PDV, vias: 1 }, { id: A, vias: 1 }]);
    expect(alvosDoDocumento(r, 'balcao', A)).toEqual([{ id: A, vias: 2 }]);
    expect(alvosDoDocumento(r, 'balcao', null)).toEqual([{ id: A, vias: 1 }]);
    expect(alvosDoDocumento(normalizarRegras({ balcao: { pdv: true } }), 'balcao', null)).toBeNull(); // sem PDV e sem lista
    expect(alvosDoDocumento(normalizarRegras({ balcao: { pdv: false, impressoras: [{ id: B }] } }), 'balcao', PDV)).toEqual([{ id: B, vias: 1 }]);
  });

  it('entregador: nas mesmas do delivery (padrão) ou na sua lista', () => {
    const delivery = { impressoras: [{ id: A, vias: 1 }] };
    expect(alvosDoDocumento(normalizarRegras({ delivery }), 'entregador', null)).toEqual([{ id: A, vias: 1 }]);
    expect(alvosDoDocumento(normalizarRegras({ delivery, entregador: { mesmasDoDelivery: false, impressoras: [{ id: B, vias: 2 }] } }), 'entregador', null)).toEqual([{ id: B, vias: 2 }]);
    expect(alvosDoDocumento(normalizarRegras({ delivery, entregador: { mesmasDoDelivery: false } }), 'entregador', null)).toBeNull();
  });

  // Pedido do dono (20/10/2026): a retirada no balcão (pedido de canal que o cliente busca no
  // caixa) com a impressão À PARTE. Sem escolha, nada muda: sai nas mesmas do delivery.
  it('retirada: nas mesmas do delivery (padrão e sem regra) ou na sua lista', () => {
    const delivery = { impressoras: [{ id: A, vias: 1 }] };
    expect(alvosDoDocumento(normalizarRegras({ delivery }), 'retirada', null)).toEqual([{ id: A, vias: 1 }]);
    expect(alvosDoDocumento(normalizarRegras({ delivery, retirada: {} }), 'retirada', null)).toEqual([{ id: A, vias: 1 }]);
    expect(alvosDoDocumento(normalizarRegras({ delivery, retirada: { mesmasDoDelivery: false, impressoras: [{ id: B, vias: 2 }] } }), 'retirada', null)).toEqual([{ id: B, vias: 2 }]);
    expect(alvosDoDocumento(normalizarRegras({ delivery, retirada: { mesmasDoDelivery: false } }), 'retirada', null)).toBeNull();
    expect(alvosDoDocumento({}, 'retirada', null)).toBeNull(); // sem regra nenhuma: o caminho de sempre
    // A regra da retirada não mexe no delivery nem no entregador.
    const r = normalizarRegras({ delivery, retirada: { mesmasDoDelivery: false, impressoras: [{ id: B, vias: 1 }] } });
    expect(alvosDoDocumento(r, 'delivery', null)).toEqual([{ id: A, vias: 1 }]);
    expect(alvosDoDocumento(r, 'entregador', null)).toEqual([{ id: A, vias: 1 }]);
    expect(normalizarRegras({ retirada: {} })).toEqual({ retirada: { mesmasDoDelivery: true, impressoras: [] } });
  });

  // Pedido do dono (22/12/2026): o papel do caixa do delivery (cancelamento, fechamento, sangria, suprimento, acerto do
  // entregador) numa impressora escolhida. Sem escolha, nada muda: `null` = o caminho de sempre (perfil, PC que pediu, cupom).
  it('caixa do delivery: a lista dele, sem herdar a do delivery; sem regra ou vazia = null', () => {
    const delivery = { impressoras: [{ id: A, vias: 1 }] };
    expect(alvosDoDocumento({}, 'caixa_delivery', null)).toBeNull();
    expect(alvosDoDocumento(normalizarRegras({ delivery }), 'caixa_delivery', null)).toBeNull();
    expect(alvosDoDocumento(normalizarRegras({ delivery, caixa_delivery: {} }), 'caixa_delivery', null)).toBeNull();
    const r = normalizarRegras({ delivery, caixa_delivery: { impressoras: [{ id: B, vias: 2 }, { id: B, vias: 1 }] } });
    expect(r.caixa_delivery).toEqual({ impressoras: [{ id: B, vias: 3 }] });
    expect(alvosDoDocumento(r, 'caixa_delivery', PDV)).toEqual([{ id: B, vias: 3 }]); // o PDV não entra
    // A regra do caixa não mexe nos outros documentos.
    expect(alvosDoDocumento(r, 'delivery', null)).toEqual([{ id: A, vias: 1 }]);
    expect(alvosDoDocumento(r, 'entregador', null)).toEqual([{ id: A, vias: 1 }]);
    expect(alvosDoDocumento(r, 'balcao', PDV)).toBeNull();
    expect(normalizarRegras({ caixa_delivery: 'x' })).toEqual({});
  });
});

describe('conferirRegras', () => {
  it('confere também as impressoras do caixa do delivery (desta empresa, em uso)', async () => {
    const consultas: unknown[] = [];
    const db = { execute: async (q: unknown) => (consultas.push(q), { rows: [{ id: B, nome: 'Caixa', tipo: 'impressora', ativo: false }] }) };
    await expect(conferirRegras(db, 'empresa', { caixa_delivery: { impressoras: [{ id: B }] } })).rejects.toThrow(/fora de uso/);
    expect(consultas).toHaveLength(1);
    await expect(conferirRegras(db, 'empresa', { caixa_delivery: { impressoras: [{ id: 'lixo' }] } })).rejects.toThrow('Impressora inválida.');
  });
});

// Revisão de 22/12/2026 (achados 1 e 2).
describe('o caixa do delivery é da empresa (achado 1)', () => {
  it('a regra do caixa do delivery se lê sempre da rede; as outras, da loja da operação', () => {
    expect(lojaDaRegra('caixa_delivery', 'loja-a')).toBeNull();
    expect(lojaDaRegra('caixa_delivery', null)).toBeNull();
    expect(lojaDaRegra('delivery', 'loja-a')).toBe('loja-a');
    expect(lojaDaRegra('balcao', 'loja-a')).toBe('loja-a');
    expect(lojaDaRegra(undefined, 'loja-a')).toBe('loja-a');
  });

  it('a tela da loja vê o caixa do delivery da rede — a cópia velha da linha da loja não vale', () => {
    const daLoja = { balcao: { pdv: true }, caixa_delivery: { impressoras: [{ id: A, vias: 1 }] } };
    const daRede = { delivery: { impressoras: [] }, caixa_delivery: { impressoras: [{ id: B, vias: 2 }] } };
    expect(comOCaixaDaRede(daLoja, daRede)).toEqual({ balcao: { pdv: true }, caixa_delivery: { impressoras: [{ id: B, vias: 2 }] } });
    // Sem a regra na rede: sem o documento (nunca a cópia da loja).
    expect(comOCaixaDaRede(daLoja, { delivery: {} })).toEqual({ balcao: { pdv: true } });
    expect(comOCaixaDaRede(daLoja, null)).toEqual({ balcao: { pdv: true } });
    expect(comOCaixaDaRede(null, daRede)).toEqual({ caixa_delivery: { impressoras: [{ id: B, vias: 2 }] } });
  });
});

describe('o documento do comprovante do cancelamento (achado 2)', () => {
  it('só o pedido de ENTREGA é do caixa do delivery; retirada, encomenda, consumo no local e totem seguem o caminho de antes', () => {
    expect(documentoDoCancelamento({ tipo: 'entrega', canal: 'ifood' })).toBe('caixa_delivery');
    expect(documentoDoCancelamento({ tipo: 'entrega', canal: 'cardapio' })).toBe('caixa_delivery');
    expect(documentoDoCancelamento({ tipo: null, canal: '99food' })).toBe('caixa_delivery'); // a coluna nasce 'entrega'
    expect(documentoDoCancelamento({ tipo: ' ENTREGA ', canal: 'manual' })).toBe('caixa_delivery');
    expect(documentoDoCancelamento({ tipo: 'retirada', canal: 'ifood' })).toBeUndefined();
    expect(documentoDoCancelamento({ tipo: 'retirada', canal: 'cardapio' })).toBeUndefined();
    expect(documentoDoCancelamento({ tipo: 'consumo_local', canal: '99food' })).toBeUndefined();
    expect(documentoDoCancelamento({ tipo: 'entrega', canal: 'totem' })).toBeUndefined();
    expect(documentoDoCancelamento({ tipo: 'entrega', canal: 'GoGeM' })).toBeUndefined();
  });
});
