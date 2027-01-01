import { aplicar, cobrancaDa, SEM_CARIMBOS, situacaoDaCorrida, type Carimbos } from './corrida';
import { EVENTOS_DO_SOB_DEMANDA, lerEvento, type Passo } from './eventos-do-ifood';

// A SITUAÇÃO DA CORRIDA e a tabela de eventos do iFood: um teste por valor, e os eventos fora de ordem e repetidos.

const T = (min: number): Date => new Date(Date.UTC(2027, 8, 17, 23, 9 + min));
const AGORA = T(120);
const PEDIU = T(0);
const ev = (nome: string, min: number | null = 1) => lerEvento({ id: `e-${nome}`, fullCode: nome, orderId: 'ped-1', createdAt: min == null ? undefined : T(min).toISOString() })!;
const seguir = (nomes: (string | [string, number])[], de: Carimbos = SEM_CARIMBOS(PEDIU), porFalta = false) => {
  let c = de;
  const efeitos: string[] = [];
  nomes.forEach((n, i) => {
    const [nome, min] = typeof n === 'string' ? [n, i + 1] : n;
    const r = aplicar(c, ev(nome, min), AGORA, porFalta);
    c = r.carimbos;
    efeitos.push(...r.efeitos);
  });
  return { c, situacao: situacaoDaCorrida(c), efeitos };
};

describe('a situação sai das horas, como no protótipo', () => {
  const com = (x: Partial<Carimbos>): Carimbos => ({ ...SEM_CARIMBOS(PEDIU), registrada: T(0), ...x });
  it.each([
    ['r3', { aceitou: T(1) }, 'vindo'],
    ['r2', { aceitou: T(2), pegou: T(11) }, 'rua'],
    ['r1', { aceitou: T(1), pegou: T(7), entregou: T(24) }, 'entregue'],
    ['r4', { ninguem: T(5) }, 'ninguem'],
    ['r6', { aceitou: T(2), pegou: T(10), voltou: T(41) }, 'voltou'],
    ['r7', { aceitou: T(2), cancelou: T(4) }, 'cancelada'],
    ['sem aceite', {}, 'procurando'],
    ['recusada', { recusou: T(0) }, 'recusada'],
  ] as const)('%s', (_n, x, s) => expect(situacaoDaCorrida(com(x))).toBe(s));

  it('sem resposta do iFood: não sabe se foi', () => {
    expect(situacaoDaCorrida(SEM_CARIMBOS(PEDIU))).toBe('a_conferir');
    expect(situacaoDaCorrida({ ...SEM_CARIMBOS(PEDIU), semResposta: T(1) })).toBe('a_conferir');
  });
});

describe('a tabela de eventos do iFood, valor por valor', () => {
  const PASSO: Record<string, Passo> = {
    PLACED: 'registrada', CONFIRMED: 'registrada', READY_TO_PICKUP: 'nada', REQUEST_DRIVER: 'nada', REQUEST_DRIVER_SUCCESS: 'nada',
    REQUEST_DRIVER_FAILED: 'nada', ASSIGN_DRIVER: 'aceitou', GOING_TO_ORIGIN: 'aceitou', ARRIVED_AT_ORIGIN: 'na_loja', COLLECTED: 'pegou',
    DISPATCHED: 'pegou', DELIVERY_IN_TRANSIT: 'pegou', ARRIVED_AT_DESTINATION: 'no_cliente', DELIVERY_DROP_CODE_REQUESTED: 'nada',
    DELIVERY_CONCLUDED: 'entregou', CONCLUDED: 'entregou', DELIVERY_RETURNING_TO_ORIGIN: 'voltando', DELIVERY_RETURN_CODE_REQUESTED: 'voltando',
    DELIVERY_RETURNED_TO_ORIGIN: 'voltou', CANCELLATION_REQUESTED: 'cancelando', CANCELLATION_REQUEST_FAILED: 'nao_cancelou', CANCELLED: 'cancelou',
    DELIVERY_CANCELLED: 'atencao', DELIVERY_CANCELLATION_REQUESTED: 'nada', DELIVERY_CANCELLATION_REQUEST_ACCEPTED: 'nada',
    DELIVERY_CANCELLATION_REQUEST_REJECTED: 'nada', DELIVERY_ADDRESS_CHANGE_REQUESTED: 'atencao', DELIVERY_ADDRESS_CHANGE_USER_CONFIRMED: 'nada',
    DELIVERY_ADDRESS_CHANGE_ACCEPTED: 'nada', DELIVERY_ADDRESS_CHANGE_DENIED: 'nada',
  };
  const CODIGO: Record<string, string> = {
    PLACED: 'PLC', CONFIRMED: 'CFM', READY_TO_PICKUP: 'RTP', ASSIGN_DRIVER: 'ADR', GOING_TO_ORIGIN: 'GTO', ARRIVED_AT_ORIGIN: 'AAO', COLLECTED: 'CLT',
    DISPATCHED: 'DSP', ARRIVED_AT_DESTINATION: 'AAD', CONCLUDED: 'CON', DELIVERY_RETURNING_TO_ORIGIN: 'DRGO', DELIVERY_RETURN_CODE_REQUESTED: 'DRCR',
    DELIVERY_RETURNED_TO_ORIGIN: 'DRDO', CANCELLATION_REQUESTED: 'CAR', CANCELLATION_REQUEST_FAILED: 'CARF', CANCELLED: 'CAN', DELIVERY_ADDRESS_CHANGE_REQUESTED: 'DAR',
  };
  it('a tabela tem exatamente estes eventos', () => expect(EVENTOS_DO_SOB_DEMANDA.map((l) => l.nome).sort()).toEqual(Object.keys(PASSO).sort()));
  it.each(Object.entries(PASSO))('%s faz "%s"', (nome, passo) => expect(ev(nome).passo).toBe(passo));
  it.each(Object.entries(CODIGO))('%s também chega só com o código curto %s', (nome, code) =>
    expect(lerEvento({ id: '1', code, orderId: 'p' })).toMatchObject({ nome, passo: PASSO[nome] }));
  it('só os 17 com código curto escrito na documentação o têm', () =>
    expect(Object.fromEntries(EVENTOS_DO_SOB_DEMANDA.filter((l) => l.codigo).map((l) => [l.nome, l.codigo]))).toEqual(CODIGO));

  it('o evento que o Regem não conhece é guardado pelo nome e não muda nada', () => {
    expect(ev('ALGO_NOVO')).toMatchObject({ nome: 'ALGO_NOVO', passo: 'nada' });
    expect(lerEvento({ id: '1', orderId: 'p' })).toMatchObject({ nome: 'SEM_NOME', passo: 'nada', em: null });
    expect(lerEvento({ orderId: 'p', code: 'PLC' })).toBeNull();
    expect(lerEvento({ id: '1', code: 'PLC' })).toBeNull();
    expect(lerEvento(null)).toBeNull();
  });

  it('do entregador, só o primeiro nome e o veículo', () => {
    const e = lerEvento({ id: '1', code: 'ADR', orderId: 'p', metadata: { workerName: 'Ana Exemplo da Silva', workerVehicleType: 'MOTORCYCLE', workerPhotoUrl: 'https://x/y.jpg', workerExternalUuid: 'z' } })!;
    expect(e.entregador).toEqual({ nome: 'Ana', veiculo: 'MOTORCYCLE' });
    expect(JSON.stringify(e)).not.toMatch(/Exemplo|Silva|y\.jpg/);
  });

  it('o código da volta e o motivo do cancelamento vêm do evento', () => {
    expect(lerEvento({ id: '1', code: 'DRCR', orderId: 'p', metadata: { HANDSHAKE_CODE: '4821' } })!.codigoDaVolta).toBe('4821');
    expect(lerEvento({ id: '1', code: 'CAN', orderId: 'p', metadata: { CANCEL_REASON: 'SEM ENTREGADOR' } })!.motivo).toBe('SEM ENTREGADOR');
  });
});

describe('os eventos na corrida', () => {
  it('o caminho inteiro: cada passo na sua hora, e o pedido sai e fica entregue uma vez só', () => {
    const r = seguir(['PLACED', 'CONFIRMED', 'ASSIGN_DRIVER', 'GOING_TO_ORIGIN', 'ARRIVED_AT_ORIGIN', 'COLLECTED', 'DISPATCHED', 'DELIVERY_IN_TRANSIT', 'ARRIVED_AT_DESTINATION', 'DELIVERY_CONCLUDED', 'CONCLUDED']);
    expect(r.situacao).toBe('entregue');
    expect(r.efeitos).toEqual(['saiu', 'entregue']);
    expect([r.c.registrada, r.c.aceitou, r.c.naLoja, r.c.pegou, r.c.noCliente, r.c.entregou]).toEqual([T(1), T(3), T(5), T(6), T(9), T(10)]);
  });

  it('fora de ordem: o "aceitou" depois do "pegou" não volta a situação', () => {
    const r = seguir([['COLLECTED', 6], ['ASSIGN_DRIVER', 3], ['ARRIVED_AT_ORIGIN', 5], ['PLACED', 1]]);
    expect(r.situacao).toBe('rua');
    expect(r.efeitos).toEqual(['saiu']);
  });

  it('depois do fim, nada muda', () => {
    const fim = seguir(['PLACED', 'ASSIGN_DRIVER', 'COLLECTED', 'DELIVERY_CONCLUDED']).c;
    for (const l of EVENTOS_DO_SOB_DEMANDA) {
      const r = aplicar(fim, ev(l.nome, 50), AGORA);
      expect([l.nome, r.mudou, r.efeitos, r.carimbos]).toEqual([l.nome, false, [], fim]);
    }
    const cancelada = seguir(['PLACED', 'CANCELLED']).c;
    expect(aplicar(cancelada, ev('ASSIGN_DRIVER', 50), AGORA)).toEqual({ carimbos: cancelada, mudou: false, efeitos: [] });
  });

  it('o mesmo evento duas vezes: a segunda não muda nada', () => {
    const um = aplicar(SEM_CARIMBOS(PEDIU), ev('ASSIGN_DRIVER', 2), AGORA).carimbos;
    expect(aplicar(um, ev('ASSIGN_DRIVER', 9), AGORA)).toEqual({ carimbos: um, mudou: false, efeitos: [] });
  });

  it('qualquer evento resolve o "não sei se foi"', () => {
    const c = { ...SEM_CARIMBOS(PEDIU), semResposta: T(1) };
    expect(situacaoDaCorrida(aplicar(c, ev('REQUEST_DRIVER', 2), AGORA).carimbos)).toBe('procurando');
  });

  it('a entrega sem os passos do meio ainda faz o pedido sair antes de ficar entregue', () => {
    expect(seguir(['PLACED', 'DELIVERY_CONCLUDED'])).toMatchObject({ situacao: 'entregue', efeitos: ['saiu', 'entregue'] });
  });

  it('voltando: o "concluído" não vira entrega, e a volta fecha', () => {
    const r = seguir(['PLACED', 'COLLECTED', 'DELIVERY_RETURNING_TO_ORIGIN', 'CONCLUDED']);
    expect(r.situacao).toBe('rua');
    expect(seguir([['DELIVERY_RETURNED_TO_ORIGIN', 9]], r.c)).toMatchObject({ situacao: 'voltou', efeitos: ['voltou'] });
  });

  it('o cancelamento: pedido, recusado e confirmado', () => {
    const pedido = seguir(['PLACED', 'CANCELLATION_REQUESTED']);
    expect(pedido.c.cancelando).toEqual(T(2));
    expect(pedido.situacao).toBe('procurando');
    expect(seguir([['CANCELLATION_REQUEST_FAILED', 3]], pedido.c).c.cancelando).toBeNull();
    expect(seguir([['CANCELLED', 3]], pedido.c)).toMatchObject({ situacao: 'cancelada', efeitos: ['acabou_sem_levar'] });
  });

  it('cancelada porque ninguém aceitou é "ninguém aceitou"; se alguém aceitou no meio, é cancelada', () => {
    expect(seguir(['PLACED', 'CANCELLED'], undefined, true).situacao).toBe('ninguem');
    expect(seguir(['PLACED', 'ASSIGN_DRIVER', 'CANCELLED'], undefined, true).situacao).toBe('cancelada');
  });

  it('a hora do evento nunca fica antes do pedido nem depois de agora; sem hora, é agora', () => {
    expect(aplicar(SEM_CARIMBOS(PEDIU), ev('ASSIGN_DRIVER', -30), AGORA).carimbos.aceitou).toEqual(PEDIU);
    expect(aplicar(SEM_CARIMBOS(PEDIU), ev('ASSIGN_DRIVER', 500), AGORA).carimbos.aceitou).toEqual(AGORA);
    expect(aplicar(SEM_CARIMBOS(PEDIU), ev('ASSIGN_DRIVER', null), AGORA).carimbos.aceitou).toEqual(AGORA);
  });
});

describe('o que a corrida tira do dinheiro do dia', () => {
  it.each([
    [['PLACED'], 'valor'],
    [['PLACED', 'ASSIGN_DRIVER', 'COLLECTED', 'CONCLUDED'], 'valor'],
    [['PLACED', 'COLLECTED', 'DELIVERY_RETURNED_TO_ORIGIN'], 'valor'],
    [['PLACED', 'CANCELLED'], 'nada'],
    // Depois do aceite, a documentação não diz se há taxa: conta no dia, e a pessoa confere.
    [['PLACED', 'ASSIGN_DRIVER', 'CANCELLED'], 'a_conferir'],
  ] as [string[], string][])('%j: %s', (n, x) => expect(cobrancaDa(seguir(n).c)).toBe(x));

  it('não sabe se foi: continua contando no teto do dia; recusada e ninguém aceitou: nada', () => {
    expect(cobrancaDa({ ...SEM_CARIMBOS(PEDIU), semResposta: T(1) })).toBe('valor');
    expect(cobrancaDa({ ...SEM_CARIMBOS(PEDIU), recusou: T(0) })).toBe('nada');
    expect(cobrancaDa(seguir(['PLACED', 'CANCELLED'], undefined, true).c)).toBe('nada');
  });
});
