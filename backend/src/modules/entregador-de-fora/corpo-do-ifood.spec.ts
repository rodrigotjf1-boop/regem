import {
  caminhoDaCotacao, caminhoDoCancelar, caminhoDoPedido, caminhoDosMotivos, CODIGOS_DE_RECUSA, codigoNaPorta, corpoDoPedido, lerCotacao, lerMotivos,
  motivoPorFalta, oQueFalta, recusaDe, semOServico, telefoneEmPartes, type Destino,
} from './corpo-do-ifood';

// O CORPO QUE SAI, comparado com o exemplo da documentação oficial do iFood (V20; lida em 31/12/2026,
// developer.ifood.com.br/pt-BR/docs/guides/modules/shipping/outside.md). Os dados são os do próprio exemplo.

/** O exemplo da documentação, como está lá (sem `payments`, que só vai no pedido a receber na porta). */
const EXEMPLO = {
  customer: { name: 'João Silva', phone: { countryCode: '55', areaCode: '11', number: '999999999', type: 'CUSTOMER' } },
  delivery: {
    merchantFee: 5.99,
    quoteId: '57cd1046-2e06-446f-a2dd-18a518212c3c',
    deliveryAddress: {
      postalCode: '01310100', streetNumber: '100', streetName: 'Avenida Paulista', neighborhood: 'Bela Vista', city: 'São Paulo', state: 'SP', country: 'BR',
      coordinates: { latitude: -23.5505, longitude: -46.6333 },
    },
  },
  items: [{ id: 'item-1', name: 'Hambúrguer', quantity: 1, unitPrice: 25.0, price: 25.0, optionsPrice: 0, totalPrice: 25.0 }],
};
const D: Destino = {
  nome: 'João Silva', telefone: '(11) 99999-9999', cep: '01310-100', rua: 'Avenida Paulista', numero: '100', complemento: null, referencia: null,
  bairro: 'Bela Vista', cidade: 'São Paulo', uf: 'sp', lat: -23.5505, lng: -46.6333,
};
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const corpo = (d: Partial<Destino> = {}) => corpoDoPedido({ ...D, ...d }, { cotacaoId: EXEMPLO.delivery.quoteId, corridaId: ID }) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
/** Os caminhos de um objeto: "delivery.deliveryAddress.city". */
const campos = (x: unknown, de = ''): string[] =>
  x && typeof x === 'object' ? Object.entries(x).flatMap(([k, v]) => campos(v, de ? `${de}.${k}` : k)) : [de];

describe('o pedido que vai ao iFood', () => {
  it('tem os mesmos campos do exemplo da documentação, e só mais o código da corrida no item', () => {
    expect(campos(corpo()).sort()).toEqual([...campos(EXEMPLO), 'items.0.externalCode'].sort());
  });

  it('o endereço e o telefone saem iguais aos do exemplo; o nome, só o primeiro', () => {
    const c = corpo();
    expect(c.delivery.deliveryAddress).toEqual(EXEMPLO.delivery.deliveryAddress);
    expect(c.delivery.quoteId).toBe(EXEMPLO.delivery.quoteId);
    expect(c.customer).toEqual({ ...EXEMPLO.customer, name: 'João' });
  });

  it('não leva o pedido, o valor nem o sobrenome', () => {
    const c = corpo({ nome: 'Maria Exemplo de Souza' });
    expect(JSON.stringify(c)).not.toMatch(/Exemplo|Souza/);
    expect(c.items).toEqual([{ id: ID, name: '1 volume', externalCode: ID, quantity: 1, unitPrice: 0, price: 0, optionsPrice: 0, totalPrice: 0 }]);
    expect(c.delivery.merchantFee).toBe(0);
    expect(c).not.toHaveProperty('payments');
  });

  it('o complemento e a referência vão quando existem, no tamanho que a porta aceita', () => {
    const a = corpo({ complemento: 'Apto 12 ' + 'x'.repeat(60), referencia: 'y'.repeat(90) }).delivery.deliveryAddress;
    expect([a.complement.length, a.reference.length]).toEqual([50, 70]);
    expect(corpo({ complemento: '  ' }).delivery.deliveryAddress).not.toHaveProperty('complement');
  });

  it('diz cada dado que falta', () => {
    expect(oQueFalta(D)).toEqual([]);
    expect(oQueFalta({ nome: ' ', telefone: '123', cep: '1', rua: '', numero: null, complemento: null, referencia: null, bairro: null, cidade: 'X', uf: 'SP', lat: null, lng: -46 })).toEqual([
      'o nome', 'o telefone', 'o CEP', 'a rua', 'o número', 'o bairro', 'a cidade', 'o ponto no mapa',
    ]);
  });

  it('o telefone nas partes, com ou sem o 55, e o código que o entregador pede na porta', () => {
    for (const t of ['11999999999', '5511999999999', '+55 (11) 99999-9999']) expect(telefoneEmPartes(t)).toEqual({ countryCode: '55', areaCode: '11', number: '999999999' });
    expect(telefoneEmPartes('1133334444')).toEqual({ countryCode: '55', areaCode: '11', number: '33334444' });
    // O DDD 55 (Santa Maria) sem o código do país continua sendo o DDD.
    expect(telefoneEmPartes('55999991234')).toEqual({ countryCode: '55', areaCode: '55', number: '999991234' });
    expect([telefoneEmPartes(''), telefoneEmPartes('999999999'), telefoneEmPartes('00011999999999')]).toEqual([null, null, null]);
    expect([telefoneEmPartes('0800 123 4567'), telefoneEmPartes('0300 123 4567')]).toEqual([null, null]);
    expect(codigoNaPorta('(11) 99999-4321')).toBe('4321');
  });

  it('os caminhos são os da documentação', () => {
    expect(caminhoDaCotacao('m1', -23.5505, -46.6333)).toBe('/shipping/v1.0/merchants/m1/deliveryAvailabilities?latitude=-23.5505&longitude=-46.6333');
    expect([caminhoDoPedido('m1'), caminhoDosMotivos('o1'), caminhoDoCancelar('o1')]).toEqual([
      '/shipping/v1.0/merchants/m1/orders', '/shipping/v1.0/orders/o1/cancellationReasons', '/shipping/v1.0/orders/o1/cancel',
    ]);
  });
});

describe('a cotação', () => {
  const Q = {
    id: '57cd1046-2e06-446f-a2dd-18a518212c3c', expirationAt: '2027-09-18T23:14:00.000Z', createdAt: '2027-09-17T23:14:00.000Z', distance: 2130, preparationTime: 0,
    quote: { grossValue: 12.5, discount: 2, raise: 0.5, netValue: 11 }, deliveryTime: { min: 900, max: 1500 }, hasPaymentMethods: false, paymentMethods: [],
  };
  it('lê o preço final em centavos, a validade e o tempo', () => {
    expect(lerCotacao(Q)).toEqual({ cotacaoId: Q.id, centavos: 1100, valeAte: new Date(Q.expirationAt), metros: 2130, entregaMinS: 900, entregaMaxS: 1500 });
    expect(lerCotacao({ ...Q, quote: { ...Q.quote, netValue: 10.29 } })!.centavos).toBe(1029);
  });
  it('sem o número, o preço, a validade ou o tempo, não vale: nada é completado com palpite', () => {
    for (const x of [null, {}, { ...Q, id: '' }, { ...Q, quote: {} }, { ...Q, quote: { netValue: null } }, { ...Q, expirationAt: 'amanhã' }, { ...Q, deliveryTime: {} }])
      expect(lerCotacao(x)).toBeNull();
  });
});

describe('as recusas', () => {
  it.each([
    'BadRequest', 'BadRequestCustomer', 'BadRequestMerchant', 'DeliveryDistanceTooHigh', 'HighDemand', 'InvalidPaymentMethods', 'MerchantEasyDeliveryDisabled',
    'MerchantStatusAvailability', 'NRELimitExceeded', 'OffOpeningHours', 'OriginNotFound', 'PaymentMethodNotFound', 'PaymentTotalInvalid', 'ServiceAreaMismatch', 'UnavailableFleet',
  ])('%s, que a documentação lista, tem a sua frase', (code) => {
    expect(CODIGOS_DE_RECUSA).toContain(code);
    const r = recusaDe(400, { error: { code, message: 'x' } });
    expect(r.codigo).toBe(code);
    expect(r.frase).not.toBe(recusaDe(400, {}).frase);
  });
  it('a lista é só a da documentação', () => expect(CODIGOS_DE_RECUSA).toHaveLength(15));
  it('o código também vale fora do "error", e o desconhecido não inventa motivo', () => {
    expect(recusaDe(400, { code: 'HighDemand' }).codigo).toBe('HighDemand');
    expect(recusaDe(422, { error: { code: 'Outro' } })).toEqual({ codigo: 'Outro', da: 'pedido', frase: 'O iFood recusou o pedido de entrega.' });
    expect(recusaDe(400, 'texto')).toMatchObject({ codigo: 'HTTP_400' });
  });
  it('sem a liberação do iFood ou sem o contrato, é da loja, e não se pede mais preço sozinho', () => {
    for (const s of [401, 403]) expect([recusaDe(s, {}).da, semOServico(recusaDe(s, {}))]).toEqual(['loja', true]);
    expect(semOServico(recusaDe(400, { code: 'MerchantEasyDeliveryDisabled' }))).toBe(true);
    for (const c of ['HighDemand', 'UnavailableFleet', 'OffOpeningHours']) expect(semOServico(recusaDe(400, { code: c }))).toBe(false);
    expect(semOServico(recusaDe(429, {}))).toBe(false);
  });
});

describe('os motivos do cancelamento vêm do iFood', () => {
  const M = [{ cancelCodeId: '501', description: 'PROBLEMAS DE SISTEMA' }, { cancelCodeId: 504, description: 'RESTAURANTE SEM MOTOBOY' }, { cancelCodeId: 'x', description: 'sem número' }, { cancelCodeId: 9 }];
  it('lê só os que têm número e texto', () => {
    expect(lerMotivos(M)).toEqual([{ id: 501, descricao: 'PROBLEMAS DE SISTEMA' }, { id: 504, descricao: 'RESTAURANTE SEM MOTOBOY' }]);
    expect(lerMotivos(null)).toEqual([]);
  });
  it('sozinho, prefere o que fala da entrega; sem ele, o primeiro', () => {
    expect(motivoPorFalta(lerMotivos(M))!.id).toBe(504);
    expect(motivoPorFalta([{ id: 1, descricao: 'PEDIDO EM DUPLICIDADE' }, { id: 2, descricao: 'DIFICULDADES INTERNAS' }])!.id).toBe(1);
    expect(motivoPorFalta([])).toBeNull();
  });
});
