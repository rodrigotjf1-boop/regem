import { escolherMotivoDoCancelamento, lerCancelamentoRecusado, mensagemDoCancelamentoNaoFeito, motivoParaOCanal } from './ifood-cancelamento';

// INT-R1-73 e INT-R1-82 (auditoria de Integrações d8e23ffe, 09/12/2026): as peças puras do cancelamento que o iFood não fez.
// O caminho inteiro (poller, central, registro do envio, reconciliação) está em `ifood-auditoria-d8e23ffe-pg.spec.ts`.
const LISTA = [
  { code: '501', description: 'PROBLEMAS DE SISTEMA' },
  { code: '503', description: 'ITEM INDISPONÍVEL' },
  { code: '507', description: 'CLIENTE GOLPISTA / TROTE' },
  { code: '508', description: 'FORA DO HORÁRIO DO DELIVERY' },
  { code: '512', description: 'RESTAURANTE ABRIRÁ MAIS TARDE' },
];

describe('motivoParaOCanal', () => {
  it('tira a assinatura de quem autorizou (o nome da equipe não vai ao iFood)', () => {
    expect(motivoParaOCanal('Item indisponível (autorizado por Ana Souza)')).toBe('Item indisponível');
    expect(motivoParaOCanal('autorizado por Ana Souza')).toBe('');
    expect(motivoParaOCanal('cliente desistiu')).toBe('cliente desistiu');
    expect(motivoParaOCanal(undefined)).toBe('');
  });
});

describe('escolherMotivoDoCancelamento', () => {
  it('a descrição do iFood escrita pela loja, com ou sem acento e caixa', () => {
    expect(escolherMotivoDoCancelamento(LISTA, 'item indisponivel')).toMatchObject({ code: '503', casou: true });
    expect(escolherMotivoDoCancelamento(LISTA, 'Fora do horário do delivery (autorizado por Ana)')).toMatchObject({ code: '508', casou: true });
  });
  it('as palavras da loja, só entre os oferecidos', () => {
    expect(escolherMotivoDoCancelamento(LISTA, 'acabou a carne')?.code).toBe('503');
    expect(escolherMotivoDoCancelamento(LISTA, 'era trote')?.code).toBe('507');
    // "abre mais tarde" vem antes de "horário"
    expect(escolherMotivoDoCancelamento(LISTA, 'a loja abre mais tarde hoje')?.code).toBe('512');
    // Motoboy não foi oferecido: cai na reserva (o 501), nunca no 504 de fora da lista.
    expect(escolherMotivoDoCancelamento(LISTA, 'sem entregador')).toMatchObject({ code: '501', casou: false });
  });
  it('sem nada que case: o 501 se oferecido, senão o primeiro; lista vazia = null', () => {
    expect(escolherMotivoDoCancelamento(LISTA, 'cliente desistiu')).toMatchObject({ code: '501', casou: false });
    expect(escolherMotivoDoCancelamento(LISTA.slice(1), undefined)).toMatchObject({ code: '503', casou: false });
    expect(escolherMotivoDoCancelamento([], 'Item indisponível')).toBeNull();
  });
});

describe('lerCancelamentoRecusado', () => {
  it('o metadata do exemplo da doc "Order events"', () => {
    expect(
      lerCancelamentoRecusado({
        orderId: 'o-1',
        metadata: {
          CANCEL_CODE: '503',
          TIMEOUT_EVENT: false,
          CANCELLATION_REQUESTED_EVENT_ID: 'ev-10',
          CANCELLATION_REQUEST_FAILED_REASON: 'ACCOUNT_IS_NOT_LINKED_TO_THE_STORE',
        },
      }),
    ).toEqual({ orderId: 'o-1', pedidoDoCancelamento: 'ev-10', motivo: 'ACCOUNT_IS_NOT_LINKED_TO_THE_STORE', codigo: '503', porTempo: false });
  });
  it('campo ausente = null, nunca inventado; TIMEOUT_EVENT em texto também vale', () => {
    expect(lerCancelamentoRecusado({ orderId: 'o-2', metadata: { TIMEOUT_EVENT: 'true' } })).toEqual({
      orderId: 'o-2',
      pedidoDoCancelamento: null,
      motivo: null,
      codigo: null,
      porTempo: true,
    });
    expect(lerCancelamentoRecusado({}).orderId).toBe('');
  });
});

describe('mensagemDoCancelamentoNaoFeito', () => {
  it('a recusa por tempo diz que o iFood não concluiu a tempo', () => {
    const m = mensagemDoCancelamentoNaoFeito('recusado', { numero: 42, status: 'cancelado' }, { porTempo: true });
    expect(m).toMatch(/^O iFood não concluiu a tempo o cancelamento do pedido #42\./);
    expect(m).toMatch(/No Regem o pedido está cancelado/);
    expect(m).not.toMatch(/Resposta do iFood/);
  });
});
