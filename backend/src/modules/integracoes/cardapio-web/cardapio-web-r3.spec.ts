import { CardapioWebService, situacaoMaisNova } from './cardapio-web.service';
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
