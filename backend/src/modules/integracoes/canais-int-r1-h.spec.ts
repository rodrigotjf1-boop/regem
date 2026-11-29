import * as ssrf from '../../common/ssrf-guard';
import { OpenDeliveryService } from './open-delivery/open-delivery.service';
import { CardapioWebService } from './cardapio-web/cardapio-web.service';
import { acoesDoCardapioWeb } from './cardapio-web/acoes-do-status';
import { AnotaAiService } from './anotaai/anotaai.service';
import { DeliveryService } from '../delivery/delivery.service';
import { ACOES_DO_CANAL } from '../delivery/pedido-envio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADA 1 (28/11/2026) — a parte dos canais do INT-H: o reconhecimento do Open Delivery
// (INT-R1-11), as ações de volta ao Cardápio Web (13), o cursor do polling do Cardápio Web (14), o aceite repetido da
// Anota Aí (15) e a venda antes do status na Anota Aí (o mesmo defeito do INT-R1-02). A rede é simulada: cada serviço
// real chama o `fetchExterno` de verdade, e o teste vê o endereço e o corpo que saíram.

const fetchOriginal = global.fetch;
const esperarVoids = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

describe('INT-R1-11 — Open Delivery: reconhecimento no endereço e com o id do contrato', () => {
  let chamadas: { url: string; metodo: string; corpo: any }[];
  const ig = () => ({
    id: 'ig1', tenantId: 't1', unidadeId: null, canal: 'delivery_direto', baseUrl: 'https://od.exemplo/v1',
    clientId: 'c', clientSecret: 's', token: 'tk', config: { tokenExp: Date.now() + 3_600_000 },
  });
  const rede = (resp: (url: string) => Response) => {
    chamadas = [];
    global.fetch = jest.fn(async (url: any, init: any) => {
      chamadas.push({ url: String(url), metodo: init?.method ?? 'GET', corpo: init?.body ? JSON.parse(String(init.body)) : null });
      return resp(String(url));
    }) as any;
  };
  beforeEach(() => {
    jest.spyOn(ssrf, 'urlPublicaSegura').mockResolvedValue(true as any);
    jest.spyOn(ssrf, 'fetchNoIpConferido').mockImplementation((url: any, init: any) => (global.fetch as any)(url, init));
  });
  afterEach(() => {
    jest.restoreAllMocks();
    global.fetch = fetchOriginal;
  });

  it('POST /events/acknowledgment com o eventId no campo id; 202 = confirmado', async () => {
    rede(() => new Response(null, { status: 202 }));
    const od = new OpenDeliveryService({} as any);
    const r = await od.acknowledge(ig() as any, [{ eventId: 'ev-1', orderId: 'o-1', eventType: 'CREATED' }]);
    expect(chamadas).toEqual([
      { url: 'https://od.exemplo/v1/events/acknowledgment', metodo: 'POST', corpo: [{ id: 'ev-1', orderId: 'o-1', eventType: 'CREATED' }] },
    ]);
    expect(r).toEqual({ confirmados: 1, falharam: 0 });
  });

  it('404 do canal não vira "confirmado": o lote fica para o próximo polling', async () => {
    rede(() => new Response('{"message":"not found"}', { status: 404 }));
    const r = await new OpenDeliveryService({} as any).acknowledge(ig() as any, [{ eventId: 'ev-2', orderId: 'o-2', eventType: 'CONFIRMED' }]);
    expect(r).toEqual({ confirmados: 0, falharam: 1 });
  });

  it('polling com erro ou corpo sem lista LANÇA ("não li"); 204 = vazio de verdade', async () => {
    const od = new OpenDeliveryService({} as any);
    rede(() => new Response('erro', { status: 503 }));
    await expect(od.polling(ig() as any)).rejects.toThrow('HTTP 503');
    rede(() => new Response('{"x":1}', { status: 200 }));
    await expect(od.polling(ig() as any)).rejects.toThrow('sem a lista');
    rede(() => new Response(null, { status: 204 }));
    await expect(od.polling(ig() as any)).resolves.toEqual([]);
    rede(() => new Response('[{"eventId":"e","orderId":"o","eventType":"CREATED"}]', { status: 200 }));
    await expect(od.polling(ig() as any)).resolves.toHaveLength(1);
  });
});

describe('INT-R1-14 — Cardápio Web: o cursor do polling só anda depois de ler e tratar o lote', () => {
  const ig = { id: 'cw1', tenantId: 't1', unidadeId: 'u1', token: 'chave', config: { lastPollAt: new Date(Date.now() - 10 * 60_000).toISOString() } };
  const montar = (delivery: any) => {
    const svc: any = new CardapioWebService({} as any, delivery);
    svc.doTenant = async () => ig;
    svc.unidadeDestino = async () => 'u1';
    svc.gravarNoConfig = jest.fn(async () => ({}));
    return svc;
  };
  afterEach(() => {
    global.fetch = fetchOriginal;
  });

  it('503 na lista: sincronizar falha e o cursor NÃO anda (antes: lista vazia e cursor +10 min)', async () => {
    global.fetch = jest.fn(async () => new Response('indisponível', { status: 503 })) as any;
    const svc = montar({});
    await expect(svc.sincronizar('t1')).rejects.toThrow('cursor mantido');
    expect(svc.gravarNoConfig).not.toHaveBeenCalled();
  });

  it('o "puxar agora" com 503 diz que o Cardápio Web não respondeu (não "0 pedidos")', async () => {
    global.fetch = jest.fn(async () => new Response('indisponível', { status: 503 })) as any;
    await expect(montar({}).puxarAgora('t1')).rejects.toThrow('não respondeu');
  });

  it('o reflexo do status que falha conta como falha: o cursor fica para repetir', async () => {
    global.fetch = jest.fn(async (url: any) =>
      String(url).includes('/orders?')
        ? new Response(JSON.stringify([{ id: 77, status: 'closed' }]), { status: 200 })
        : new Response(JSON.stringify({ id: 77, status: 'closed' }), { status: 200 }),
    ) as any;
    const delivery = { ingest: jest.fn(async () => ({})), refletirStatusExterno: jest.fn(async () => { throw new Error('banco fora'); }) };
    const svc = montar(delivery);
    await svc.sincronizar('t1');
    expect(delivery.refletirStatusExterno).toHaveBeenCalledTimes(1);
    expect(svc.gravarNoConfig).not.toHaveBeenCalled();
  });

  it('controle: lista lida e tratada → o cursor anda', async () => {
    global.fetch = jest.fn(async () => new Response('[]', { status: 200 })) as any;
    const svc = montar({});
    await expect(svc.sincronizar('t1')).resolves.toBe(0);
    expect(svc.gravarNoConfig).toHaveBeenCalledTimes(1);
  });
});

describe('INT-R1-13 — Cardápio Web: preparo, despacho e retirada com as ações da documentação', () => {
  it('a sequência de cada etapa', () => {
    expect(acoesDoCardapioWeb('entrega', 'confirmado', 'pronto')).toEqual(['ready']);
    expect(acoesDoCardapioWeb('entrega', 'pronto', 'despachado')).toEqual(['dispatch']);
    expect(acoesDoCardapioWeb('entrega', 'confirmado', 'despachado')).toEqual(['ready', 'dispatch']);
    expect(acoesDoCardapioWeb('entrega', 'despachado', 'concluido')).toEqual(['delivered']);
    expect(acoesDoCardapioWeb('entrega', 'pronto', 'concluido')).toEqual(['dispatch', 'delivered']);
    expect(acoesDoCardapioWeb('retirada', 'confirmado', 'pronto')).toEqual(['ready', 'dispatch']);
    expect(acoesDoCardapioWeb('retirada', 'pronto', 'concluido')).toEqual(['finalize']);
    expect(ACOES_DO_CANAL.cardapio_web).toContain('dispatch'); // a nuvem aceita o pedido de envio que vem da loja
  });

  const servico = (ped: any) => {
    const feitas: string[] = [];
    const db = { update: () => ({ set: (patch: any) => ({ where: () => ({ returning: async () => [{ ...ped, ...patch }] }) }) }) };
    const svc: any = new (DeliveryService as any)(db, {}, {}, {}, {}, { emit: () => undefined }, { flashPedidos: () => undefined });
    svc.carregar = async () => ped;
    svc.dispararWebhook = async () => undefined;
    for (const k of ['statusBack', 'statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi']) svc[k] = async () => null;
    svc.statusBackCw = async (_t: string, _row: any, acao: string) => {
      feitas.push(acao);
      return null;
    };
    return { svc, feitas };
  };

  it('despachar o pedido pronto manda dispatch (antes: ready, e o pedido nunca saía lá)', async () => {
    const { svc, feitas } = servico({ id: 'p1', tenantId: 't1', canal: 'cardapio_web', externalId: '9', tipo: 'entrega', status: 'pronto' });
    await svc.despachar('t1', 'p1');
    await esperarVoids();
    expect(feitas).toEqual(['dispatch']);
  });

  it('despachar direto da produção manda ready e depois dispatch, nessa ordem', async () => {
    const { svc, feitas } = servico({ id: 'p2', tenantId: 't1', canal: 'cardapio_web', externalId: '10', tipo: 'entrega', status: 'confirmado' });
    await svc.despachar('t1', 'p2');
    await esperarVoids();
    expect(feitas).toEqual(['ready', 'dispatch']);
  });
});

describe('INT-R1-15 e a venda antes do status — Anota Aí', () => {
  const montar = (docs: any[], seen: string[], delivery: any) => {
    const svc: any = new AnotaAiService({} as any, delivery, { emit: () => undefined } as any);
    const ig = { id: 'a1', tenantId: 't1', unidadeId: 'u1', token: 'tk', config: { seen } };
    svc.integracaoDoTenant = async () => ig;
    svc.unidadeDestino = async () => 'u1';
    svc.listar = async () => docs;
    svc.pedido = async () => ({ _id: 'x' });
    svc.aceitar = jest.fn(async () => false);
    svc.gravarNoConfig = jest.fn(async () => ({}));
    svc.medirAtrasoDoStatus = async () => undefined;
    return svc;
  };

  it('pedido já gravado que a Anota Aí ainda mostra em análise: o aceite é tentado de novo (antes: nunca mais)', async () => {
    const delivery = { ingest: jest.fn(), materializarSeNovoExterno: jest.fn(), refletirStatusExterno: jest.fn() };
    const svc = montar([{ _id: 'ord-1', check: 0 }], ['ord-1'], delivery);
    await svc.sincronizar('t1');
    expect(delivery.ingest).not.toHaveBeenCalled(); // a deduplicação do pedido segue valendo
    expect(svc.aceitar).toHaveBeenCalledTimes(1);
  });

  it('a venda não nasceu (materialização falhou): o status "em rota" NÃO é refletido neste ciclo', async () => {
    const delivery = { ingest: jest.fn(), materializarSeNovoExterno: jest.fn(async () => 'falhou'), refletirStatusExterno: jest.fn(async () => 'aplicado') };
    const svc = montar([{ _id: 'ord-2', check: 2 }], ['ord-2'], delivery);
    await svc.sincronizar('t1');
    expect(delivery.materializarSeNovoExterno).toHaveBeenCalledTimes(1);
    expect(delivery.refletirStatusExterno).not.toHaveBeenCalled();
  });

  it('controle: com a venda criada, o status é refletido', async () => {
    const delivery = { ingest: jest.fn(), materializarSeNovoExterno: jest.fn(async () => 'aceito'), refletirStatusExterno: jest.fn(async () => 'aplicado') };
    const svc = montar([{ _id: 'ord-3', check: 2 }], ['ord-3'], delivery);
    await svc.sincronizar('t1');
    expect(delivery.refletirStatusExterno).toHaveBeenCalledWith('t1', 'anotaai', 'ord-3', 'despachado');
  });
});
