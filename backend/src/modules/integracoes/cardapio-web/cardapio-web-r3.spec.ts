import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { CardapioWebService, PedidoInexistenteNoCardapioWeb, situacaoMaisNova } from './cardapio-web.service';
import { agendamentoCardapioWeb } from '../../delivery/adapters';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AUDITORIA DE INTEGRAÇÕES, RODADA 3 (01/12/2026) — Cardápio Web, a parte que não precisa de banco:
//  · INT-R3-02: a consulta aplicava a situação da LISTA, lida antes do detalhe. A lista dizia `ready`, a entrega terminava
//    enquanto o Regem buscava o detalhe (`delivered`) e o pedido ficava "pronto" — com o cursor andando;
//  · INT-R2-03: a janela do pedido agendado (`order_timing: scheduled`, `schedule.scheduled_date_time_start`) não ia ao
//    `agendamento` — o pedido ia para a cozinha na hora.
// A consulta, o detalhe e o serviço de pedidos são simulados; o serviço do Cardápio Web é o de verdade. As partes com banco
// e HTTP (INT-R3-01, INT-R3-04, INT-R2-01, INT-R1-14 e a seleção da produção) estão em `cardapio-web-r3-pg.spec.ts`.

const log = { log() {}, warn() {}, error() {}, debug() {} };

function montar(lista: any[], detalhe: any) {
  const reflexos: string[] = [];
  const extras: any[] = [];
  const delivery = {
    ingest: jest.fn(async (_t: any, _u: any, _c: any, _raw: any, extra: any) => {
      extras.push(extra);
      return {};
    }),
    refletirStatusExterno: jest.fn(async (_t: string, _c: string, _id: string, alvo: string) => {
      reflexos.push(alvo);
      return 'aplicado';
    }),
  };
  // O banco só recebe o "fecha a solicitação de cancelamento" (nenhum caso aberto aqui).
  const svc: any = new CardapioWebService({ execute: async () => ({ rows: [] }) } as any, delivery as any);
  svc.logger = log;
  svc.doTenant = async () => ({ id: 'cw1', tenantId: 't1', unidadeId: 'u1', token: 'chave', config: { lastPollAt: new Date(Date.now() - 60_000).toISOString() } });
  svc.unidadeDestino = async () => 'u1';
  svc.gravarNoConfig = jest.fn(async () => ({}));
  svc.listarDesde = async () => lista;
  svc.pedido = async () => detalhe;
  return { svc, reflexos, extras };
}

const as = (hhmm: string) => `2026-12-01T${hhmm}:00.000-03:00`;

describe('INT-R3-02 — a consulta aplica a situação mais nova (o detalhe, lido depois da lista)', () => {
  it.each([
    // [cenário, pedido da lista, detalhe, o que o Regem aplica]
    ['entrega terminou no meio: lista ready × detalhe delivered (o caso do auditor)', { status: 'ready' }, { status: 'delivered' }, ['concluido']],
    ['controle do auditor: lista sem a situação × detalhe delivered', {}, { status: 'delivered' }, ['concluido']],
    ['confirmação: lista confirmed × detalhe ready', { status: 'confirmed' }, { status: 'ready' }, ['pronto']],
    ['entrega: lista released × detalhe delivered', { status: 'released' }, { status: 'delivered' }, ['concluido']],
    ['cancelamento terminal: lista ready × detalhe canceled', { status: 'ready' }, { status: 'canceled' }, ['cancelado']],
    [
      'cancelamento terminal com a LISTA mais nova: lista canceled 12:05 × detalhe ready 12:00 (o detalhe velho não volta o pedido)',
      { status: 'canceled', updated_at: as('12:05') },
      { status: 'ready', updated_at: as('12:00') },
      ['cancelado'],
    ],
    ['lista ready 12:05 × detalhe confirmed 12:00: vale a lista', { status: 'ready', updated_at: as('12:05') }, { status: 'confirmed', updated_at: as('12:00') }, ['pronto']],
    ['detalhe sem a situação: vale a lista', { status: 'ready' }, {}, ['pronto']],
  ])('%s', async (_nome, daLista: any, doDetalhe: any, esperado) => {
    const { svc, reflexos } = montar([{ id: 501, ...daLista }], { id: 501, items: [], payments: [], ...doDetalhe });
    await expect(svc.sincronizar('t1')).resolves.toBe(1);
    expect(reflexos).toEqual(esperado);
    expect(svc.gravarNoConfig).toHaveBeenCalledTimes(1); // tratado: o cursor anda
  });

  it('a regra, sozinha: o detalhe vence o empate e a data inválida', () => {
    expect(situacaoMaisNova({ status: 'ready', updated_at: as('12:00') }, { status: 'closed', updated_at: as('12:00') })).toBe('closed');
    expect(situacaoMaisNova({ status: 'ready', updated_at: 'ontem' }, { status: 'closed', updated_at: as('12:00') })).toBe('closed');
    expect(situacaoMaisNova({ order_status: 'ready' }, { order_status: 'released' })).toBe('released');
    expect(situacaoMaisNova({ status: '  ' }, { status: 'ready' })).toBe('ready');
    expect(situacaoMaisNova({}, {})).toBeUndefined();
  });
});

describe('INT-R2-03 — o pedido agendado do Cardápio Web leva o início da janela', () => {
  // O exemplo `scheduled` da documentação (Consultar detalhes do pedido): 27/06/2023, 07:40–07:50 em -03:00.
  const agendado = {
    id: 7637461,
    status: 'scheduled_confirmed',
    order_type: 'delivery',
    order_timing: 'scheduled',
    schedule: { scheduled_date_time_start: '2023-06-27T07:40:00-03:00', scheduled_date_time_end: '2023-06-27T07:50:00-03:00' },
    items: [],
    payments: [],
  };

  it('a janela do contrato, com o deslocamento: o instante certo em UTC (o -04:00 do exemplo do campo também)', () => {
    expect(agendamentoCardapioWeb(agendado)?.toISOString()).toBe('2023-06-27T10:40:00.000Z');
    expect(agendamentoCardapioWeb({ ...agendado, schedule: { scheduled_date_time_start: '2023-06-27T07:40:00-04:00' } })?.toISOString()).toBe('2023-06-27T11:40:00.000Z');
    expect(agendamentoCardapioWeb({ ...agendado, order_timing: 'SCHEDULED' })?.toISOString()).toBe('2023-06-27T10:40:00.000Z');
  });

  it('sem o deslocamento (fora do contrato): o relógio de parede no fuso da operação, nunca no do servidor', () => {
    const sem = { ...agendado, schedule: { scheduled_date_time_start: '2023-06-27T07:40:00.000' } };
    expect(agendamentoCardapioWeb(sem)?.toISOString()).toBe('2023-06-27T10:40:00.000Z');
    expect(agendamentoCardapioWeb(sem, 'America/Manaus')?.toISOString()).toBe('2023-06-27T11:40:00.000Z');
  });

  it('controle: o imediato, o agendado sem a janela e a data inválida não levam agendamento', () => {
    expect(agendamentoCardapioWeb({ ...agendado, order_timing: 'immediate' })).toBeNull();
    expect(agendamentoCardapioWeb({ ...agendado, order_timing: undefined })).toBeNull();
    expect(agendamentoCardapioWeb({ ...agendado, schedule: null })).toBeNull();
    expect(agendamentoCardapioWeb({ ...agendado, schedule: { scheduled_date_time_start: 'amanhã' } })).toBeNull();
    expect(agendamentoCardapioWeb(null)).toBeNull();
  });

  it('a consulta manda a janela ao ingest; o imediato vai sem agendamento', async () => {
    const a = montar([{ id: 7637461, status: 'scheduled_confirmed' }], agendado);
    await a.svc.sincronizar('t1');
    expect(a.extras[0].agendamento?.toISOString()).toBe('2023-06-27T10:40:00.000Z');
    const b = montar([{ id: 7637462, status: 'confirmed' }], { ...agendado, id: 7637462, order_timing: 'immediate', schedule: null });
    await b.svc.sincronizar('t1');
    expect(b.extras[0]).not.toHaveProperty('agendamento');
  });
});

// ===== 2ª PARTE (coordenação da rodada 3, 01/12/2026): o aviso forjado e o retorno sem token =====
// Com a pendência durável, o aviso com `order_id` inventado (a rota é pública; a única loja de produção não tem o token e
// entra pelo retorno "só há uma loja ativa") virava pendência tentada para sempre, a 120 por minuto.

const fetchOriginal = global.fetch;

describe('2ª parte — o detalhe que diz "não existe" é definitivo; o resto é passageiro', () => {
  let urls: string[];
  const montarDetalhe = (resposta: () => Response | Promise<Response>) => {
    urls = [];
    const svc: any = new CardapioWebService({} as any, {} as any);
    svc.logger = log;
    svc.doTenant = async () => ({ id: 'cw1', tenantId: 't1', unidadeId: null, token: 'chave', config: {} }); // modo chave
    global.fetch = jest.fn(async (url: any) => {
      urls.push(String(url));
      return resposta();
    }) as any;
    return svc;
  };
  afterEach(() => {
    global.fetch = fetchOriginal;
  });

  it.each([404, 410])('HTTP %s (OrderNotFound da documentação): "não existe" — lança o erro definitivo', async (status) => {
    const svc = montarDetalhe(() => new Response('{"code":4041,"message":"Recurso não encontrado"}', { status }));
    await expect(svc.pedido('t1', '9501')).rejects.toBeInstanceOf(PedidoInexistenteNoCardapioWeb);
  });

  it.each([503, 500, 429, 401, 403])('HTTP %s: passageiro — "não li agora" (null), vira pendência', async (status) => {
    const svc = montarDetalhe(() => new Response('indisponível', { status }));
    await expect(svc.pedido('t1', '9502')).resolves.toBeNull();
  });

  it('a rede que cai é passageira (lança, mas não como "não existe"); o 200 devolve o pedido', async () => {
    const svc = montarDetalhe(() => {
      throw new TypeError('fetch failed');
    });
    const erro = await svc.pedido('t1', '9503').catch((e: any) => e);
    expect(erro).toBeInstanceOf(Error);
    expect(erro).not.toBeInstanceOf(PedidoInexistenteNoCardapioWeb);
    const ok = montarDetalhe(() => new Response('{"id":9504,"status":"confirmed"}', { status: 200 }));
    await expect(ok.pedido('t1', '9504')).resolves.toEqual({ id: 9504, status: 'confirmed' });
  });

  it('o order_id que não é número nunca vai à URL do detalhe ("../catalog" respondia o cardápio com 200)', async () => {
    const svc = montarDetalhe(() => new Response('{"categories":[]}', { status: 200 }));
    for (const v of ['../catalog', '1/cancel', 'abc', '', ' 12 3']) {
      await expect(svc.pedido('t1', v)).rejects.toBeInstanceOf(PedidoInexistenteNoCardapioWeb);
    }
    expect(urls).toEqual([]);
  });
});

describe('2ª parte — o retorno sem token ("só há uma loja ativa") e o seu log com teto', () => {
  const montarAviso = (config: any) => {
    const svc: any = new CardapioWebService(
      { select: () => ({ from: () => ({ where: async () => [{ id: 'ig1', tenantId: 't1', unidadeId: null, token: 'tk', config }] }) }) } as any,
      {} as any,
    );
    svc.logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    svc.unidadeDestino = async () => 'u1';
    svc.ingerirUm = jest.fn(async () => 'entrou');
    return svc;
  };
  const linhasSemToken = (svc: any) => svc.logger.warn.mock.calls.filter((c: any[]) => /SEM o token/.test(String(c[0]))).length;
  afterEach(() => jest.restoreAllMocks());

  it('a única integração SEM webhookToken: o aviso entra (é como a loja de produção recebe) e deixa UMA linha por hora no log', async () => {
    const svc = montarAviso({ env: 'producao' });
    const agora = jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    for (let i = 0; i < 3; i++) expect(await svc.processarWebhook(undefined, '123')).toEqual({ ok: true, situacao: 'aplicado' });
    expect(linhasSemToken(svc)).toBe(1);
    agora.mockReturnValue(1_800_000_000_000 + 59 * 60_000);
    await svc.processarWebhook('qualquer', '124');
    expect(linhasSemToken(svc)).toBe(1);
    agora.mockReturnValue(1_800_000_000_000 + 61 * 60_000);
    await svc.processarWebhook(undefined, '125');
    expect(linhasSemToken(svc)).toBe(2);
  });

  it('a única integração COM webhookToken: sem o token, ou com o errado, é 401 — o retorno não vale para ela; o certo entra', async () => {
    const svc = montarAviso({ webhookToken: 'certo' });
    await expect(svc.processarWebhook(undefined, '123')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.processarWebhook('errado', '123')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(svc.processarWebhook('certo', '123')).resolves.toEqual({ ok: true, situacao: 'aplicado' });
    expect(svc.ingerirUm).toHaveBeenCalledTimes(1);
  });

  it('order_id que não é número: 400, antes de procurar a integração', async () => {
    const svc = montarAviso({});
    svc.db = {
      select: () => {
        throw new Error('não devia ler o banco');
      },
    };
    await expect(svc.processarWebhook(undefined, '../catalog')).rejects.toBeInstanceOf(BadRequestException);
    expect(svc.ingerirUm).not.toHaveBeenCalled();
  });
});
