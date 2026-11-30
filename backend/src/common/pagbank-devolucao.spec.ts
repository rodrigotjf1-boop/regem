import { reembolsarPagamentoPagBank, situacaoDaCobrancaDevolvida, situacaoDaDevolucaoPagBank } from './pagbank';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A DEVOLUÇÃO do PagBank (rodada 3 da auditoria do Financeiro, a família do FIN-R3-04). Doc oficial (developer.pagbank.com.br ›
// "Cancelar pagamento" e "Passo-a-passo - Devolvendo uma cobrança paga", conferida em 29/11/2026): a devolução TOTAL responde a
// cobrança com `status: "CANCELED"` e `amount.summary.refunded` cheio; a parcial fica `PAID`. A doc não mostra estado
// intermediário — mas a resposta que não traz nem um nem outro não pode virar "feito": fica 'processando' e se confere depois.
describe('devolução do PagBank', () => {
  const fetchAntes = global.fetch;
  let cobrancaDoCancelamento: any;
  let cobrancasDoPedido: any[];
  const resp = (status: number, corpo: any) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
  beforeAll(() => {
    global.fetch = (async (url: any, init: any) => {
      const caminho = new URL(String(url)).pathname;
      if (/\/orders\/[^/]+$/.test(caminho)) return resp(200, { id: 'ORDE_1', charges: cobrancasDoPedido });
      if (/\/charges\/[^/]+\/cancel$/.test(caminho) && init?.method === 'POST') return resp(201, cobrancaDoCancelamento);
      throw new Error(`fetch inesperado: ${url}`);
    }) as any;
  });
  afterAll(() => {
    global.fetch = fetchAntes;
  });

  it('a cobrança devolvida por inteiro (CANCELED, ou o valor todo em refunded) é "feito"; PAID sem o valor devolvido é "processando"', () => {
    expect(situacaoDaCobrancaDevolvida({ status: 'CANCELED', amount: { value: 1000, summary: { refunded: 1000 } } })).toBe('feito');
    expect(situacaoDaCobrancaDevolvida({ status: 'PAID', amount: { value: 1000, summary: { refunded: 1000 } } })).toBe('feito');
    expect(situacaoDaCobrancaDevolvida({ status: 'PAID', amount: { value: 1000, summary: { refunded: 0 } } })).toBe('processando');
    expect(situacaoDaCobrancaDevolvida({ status: 'PAID', amount: { value: 1000 } })).toBe('processando');
    expect(situacaoDaCobrancaDevolvida({})).toBe('processando');
    // a devolução PARCIAL não muda a situação da cobrança (a doc): não se decide por ela
    expect(situacaoDaCobrancaDevolvida({ status: 'PAID', amount: { value: 1000, summary: { refunded: 500 } } }, false)).toBe('feito');
  });

  it('o cancelamento que volta sem CANCELED fica "processando"; a consulta do pedido diz o desfecho', async () => {
    cobrancasDoPedido = [{ id: 'CHAR_1', status: 'PAID', amount: { value: 2500, summary: { paid: 2500, refunded: 0 } } }];
    cobrancaDoCancelamento = { id: 'CHAR_1', status: 'PAID', amount: { value: 2500, summary: { paid: 2500, refunded: 0 } } };
    expect(await reembolsarPagamentoPagBank('tk', 'ORDE_1')).toEqual({ id: 'CHAR_1', status: 'PAID', situacao: 'processando', devolvido: null });
    expect(await situacaoDaDevolucaoPagBank('tk', 'ORDE_1')).toEqual({ situacao: 'processando', devolvido: null });
    cobrancasDoPedido = [{ id: 'CHAR_1', status: 'CANCELED', amount: { value: 2500, summary: { paid: 2500, refunded: 2500 } } }];
    expect(await situacaoDaDevolucaoPagBank('tk', 'ORDE_1')).toEqual({ situacao: 'feito', devolvido: 25 }); // FIN-R4-04: o que voltou (R$ 25,00)
    // o exemplo da doc (devolução total): CANCELED com o refunded cheio → feito na hora
    cobrancasDoPedido = [{ id: 'CHAR_1', status: 'PAID', amount: { value: 2500, summary: { paid: 2500, refunded: 0 } } }];
    cobrancaDoCancelamento = { id: 'CHAR_1', status: 'CANCELED', amount: { value: 2500, summary: { paid: 2500, refunded: 2500 } } };
    expect(await reembolsarPagamentoPagBank('tk', 'ORDE_1')).toEqual({ id: 'CHAR_1', status: 'CANCELED', situacao: 'feito', devolvido: 25 });
  });
});
