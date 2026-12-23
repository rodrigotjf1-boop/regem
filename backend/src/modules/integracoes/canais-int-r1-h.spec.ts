import { CardapioWebService } from './cardapio-web/cardapio-web.service';
import { CardapioWebPoller } from './cardapio-web/cardapio-web.poller';
import { POLLER_ERRO_APOS_MS } from '../../common/falhas-do-poller';
import { acoesDoCardapioWeb } from './cardapio-web/acoes-do-status';
import { AnotaAiService } from './anotaai/anotaai.service';
import { DeliveryService } from '../delivery/delivery.service';
import { ACOES_DO_CANAL } from '../delivery/pedido-envio';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADA 1 (28/11/2026) — a parte dos canais do INT-H (o INT-R1-11, do Open Delivery, saiu com
// o Delivery Direto em 04/12/2026): as ações de volta ao Cardápio Web (13), o cursor do polling do Cardápio Web (14), o aceite repetido da
// Anota Aí (15) e a venda antes do status na Anota Aí (o mesmo defeito do INT-R1-02). A rede é simulada: cada serviço
// real chama o `fetchExterno` de verdade, e o teste vê o endereço e o corpo que saíram.

const fetchOriginal = global.fetch;
const esperarVoids = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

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

  it('503 na lista pelo POLLER: aviso de falha passageira, ERRO só depois de 5 min sem leitura (achado do vigia, 10/12/2026)', async () => {
    global.fetch = jest.fn(async () => new Response('indisponível', { status: 503 })) as any;
    const svc = montar({});
    svc.integracoesAtivasCw = async () => [{ tenantId: 't1' }];
    const poller = new CardapioWebPoller(svc);
    const log = (poller as any).logger;
    const erro = jest.spyOn(log, 'error').mockImplementation(() => undefined);
    const aviso = jest.spyOn(log, 'warn').mockImplementation(() => undefined);
    const agora = jest.spyOn(Date, 'now');
    try {
      const t0 = Date.parse('2026-12-10T12:00:00Z');
      agora.mockReturnValue(t0);
      await poller.tick();
      // Antes: `Error` comum → ERRO na hora, com o stack, numa falha que a volta seguinte resolve.
      expect(erro).not.toHaveBeenCalled();
      expect(aviso).toHaveBeenCalledWith(expect.stringContaining('falha passageira (1ª seguida'));
      expect(svc.gravarNoConfig).not.toHaveBeenCalled(); // o cursor continua parado (ERR-763)
      agora.mockReturnValue(t0 + POLLER_ERRO_APOS_MS);
      await poller.tick();
      expect(erro).toHaveBeenCalledTimes(1);
      expect(String(erro.mock.calls[0][0])).toContain('sem resposta há 5 min');
    } finally {
      agora.mockRestore();
    }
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
    for (const k of ['statusBackIfood', 'statusBackFood99', 'statusBackAnotaAi']) svc[k] = async () => null;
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

  it('a venda não nasceu (materialização falhou): o status "pronto" NÃO é refletido neste ciclo', async () => {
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
    // O 2 do Anota Aí ("pronto para entrega") é pronto, nunca "Em rota" (ERR-1885).
    expect(delivery.refletirStatusExterno).toHaveBeenCalledWith('t1', 'anotaai', 'ord-3', 'pronto');
  });
});
