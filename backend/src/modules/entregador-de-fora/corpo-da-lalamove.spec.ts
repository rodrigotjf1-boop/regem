import {
  acharCidade, assinatura, cabecalhos, corpoDaCotacao, corpoDoChamado, enderecoEmTexto, ENDERECO_DA_LALAMOVE, erroDaLalamove, lerCidades, lerCorridaDaLalamove,
  lerCotacaoDaLalamove, nomeDoEntregador, PASSO_DA_SITUACAO, pontosDaCorrida, recusaDaLalamove, RECUSAS_DA_LALAMOVE, semALalamove, telefoneE164, totalEmCentavos,
} from './corpo-da-lalamove';
import type { Destino } from './corpo-do-ifood';

// O QUE SAI E O QUE VOLTA DA LALAMOVE, com os campos da documentação oficial da versão 3 (V20; developers.lalamove.com, lida em 31/12/2026 e em
// 01/01/2027). Tudo inventado: as pessoas, os telefones e as chaves. A noite inteira, com o Postgres, está em `entregador-de-fora-pg.spec.ts`.

const SEGREDO = 'sk_test_segredo-de-mentira';
const D: Destino = {
  nome: 'Maria Exemplo de Souza', telefone: '(11) 99999-9999', cep: '01310-100', rua: 'Rua do Teste', numero: '100', complemento: 'Apto 12', referencia: 'Portão azul',
  bairro: 'Bairro do Teste', cidade: 'Cidade do Teste', uf: 'sp', lat: -23.5505, lng: -46.6333,
};

describe('a assinatura', () => {
  // Calculadas por fora, pelo openssl: `printf '1545880607433\r\nPOST\r\n/v3/quotations\r\n\r\n{…}' | openssl dgst -sha256 -hmac <segredo>`.
  it('bate com o exemplo calculado à parte, com corpo e sem corpo', () => {
    expect(assinatura(SEGREDO, 1545880607433, 'POST', '/v3/quotations', '{"data":{"serviceType":"LALAPRO"}}')).toBe('3740575ab912d4609cc88453968753fba0e9214527aaae043af5c363adc7c3f7');
    expect(assinatura(SEGREDO, 1545880607433, 'GET', '/v3/cities')).toBe('91992165f710c8d402cfeb46c4691e5016b27e02d51ac8d0e1e5d9b3b45157d8');
  });

  it('os cabeçalhos: a chave, a hora, a assinatura, o Brasil e o código do pedido; o segredo nunca vai', () => {
    const c = cabecalhos({ chave: 'pk_test_chave-de-mentira-0000', segredo: SEGREDO, ambiente: 'teste' }, 1545880607433, 'GET', '/v3/cities', '', 'um-codigo');
    expect(c).toMatchObject({
      Authorization: 'hmac pk_test_chave-de-mentira-0000:1545880607433:91992165f710c8d402cfeb46c4691e5016b27e02d51ac8d0e1e5d9b3b45157d8', Market: 'BR', 'Request-ID': 'um-codigo',
      'Content-Type': 'application/json; charset=utf-8',
    });
    expect(JSON.stringify(c)).not.toContain(SEGREDO);
    expect(ENDERECO_DA_LALAMOVE).toEqual({ producao: 'https://rest.lalamove.com', teste: 'https://rest.sandbox.lalamove.com' });
  });
});

describe('as cidades e a moto', () => {
  const carro = { key: 'CARRO', description: 'Até 200 kg', load: { value: '200', unit: 'kg' } };
  const moto = (key: string, carga: string) => ({ key, description: 'Motocicleta', load: { value: carga, unit: 'kg' } });
  const lidas = lerCidades({ data: [{ locode: 'BR SAO', name: 'São Paulo', services: [carro, moto('LALAPRO', '30'), moto('MOTO_MENOR', '20')] }, { name: 'Cidade sem Moto', services: [carro] }, { services: [] }] });

  it('o serviço de moto é o nome que ela dá em cada cidade; com mais de um, o da menor carga', () => {
    expect(lidas).toEqual([{ nome: 'São Paulo', moto: 'MOTO_MENOR' }, { nome: 'Cidade sem Moto', moto: null }]);
  });
  it('acha a cidade sem olhar acento nem maiúscula, e só o nome inteiro', () => {
    expect(acharCidade(lidas, 'sao  paulo')?.nome).toBe('São Paulo');
    expect([acharCidade(lidas, 'São Paulo do Sul'), acharCidade(lidas, 'Paulo'), acharCidade(lidas, null), acharCidade(lidas, ' ')]).toEqual([null, null, null, null]);
  });
  it('uma resposta de outro formato é nenhuma cidade', () => {
    expect([lerCidades(null), lerCidades({}), lerCidades({ data: 'x' })]).toEqual([[], [], []]);
  });
});

describe('o pedido de preço', () => {
  it('a coordenada vai em texto, a ordem das portas é a nossa, e nada do cliente além do endereço', () => {
    const loja = { lat: -23.5, lng: -46, endereco: 'Rua da Loja, 1' };
    expect(corpoDaCotacao('LALAPRO', [loja, { lat: D.lat!, lng: D.lng!, endereco: enderecoEmTexto(D) }])).toEqual({
      data: {
        serviceType: 'LALAPRO', language: 'pt_BR', isRouteOptimized: false,
        stops: [
          { coordinates: { lat: '-23.5000000', lng: '-46.0000000' }, address: 'Rua da Loja, 1' },
          { coordinates: { lat: '-23.5505000', lng: '-46.6333000' }, address: 'Rua do Teste, 100, Bairro do Teste, Cidade do Teste - SP, 01310-100' },
        ],
      },
    });
  });

  it('o endereço da cotação é o que o entregador segue: o destino sem rua ou sem ponto é recusado, e nunca vira o endereço da loja', () => {
    const loja = { lat: -23.5, lng: -46, endereco: 'Rua da Loja, 1' };
    const outro: Destino = { ...D, rua: 'Rua Vizinha', numero: '7' };
    expect(pontosDaCorrida(loja, [D, outro])!.map((p) => p.endereco.split(',')[0])).toEqual(['Rua da Loja', 'Rua do Teste', 'Rua Vizinha']);
    const nada = { rua: null, numero: null, bairro: null, cidade: null, uf: null, cep: null };
    for (const x of [nada, { rua: null }, { rua: '  ' }, { lat: null }, { lng: null }] as Partial<Destino>[]) {
      expect(pontosDaCorrida(loja, [{ ...D, ...x }])).toBeNull();
      // Com dois pedidos, o que falta em um recusa os dois: nunca sai uma cotação com uma porta a menos.
      expect(pontosDaCorrida(loja, [D, { ...outro, ...x }])).toBeNull();
    }
    expect(pontosDaCorrida(loja, [])).toBeNull();
  });

  const resposta = (x: object = {}) => ({
    data: {
      quotationId: '1514140994227007571', expiresAt: '2027-01-02T23:18:00.00Z', stops: [{ stopId: '1514140995971838016' }, { stopId: '1514140995971838017' }],
      priceBreakdown: { base: '8', totalExcludePriorityFee: '9.8', total: '9.80', currency: 'BRL' }, distance: { value: '2100', unit: 'm' }, ...x,
    },
  });
  it('lê o número, o preço em centavos, a validade e o número de cada parada', () => {
    expect(lerCotacaoDaLalamove(resposta(), 2)).toEqual({
      cotacaoId: '1514140994227007571', centavos: 980, valeAte: new Date('2027-01-02T23:18:00.000Z'), paradas: ['1514140995971838016', '1514140995971838017'],
    });
  });
  it('o preço com os campos agrupados, como ele passa a vir no Brasil em 19/01/2027: só o total e a moeda contam', () => {
    expect(totalEmCentavos({ deliveryFee: { base: '8', mileage: '1.8' }, total: '9.80', currency: 'BRL' })).toBe(980);
    expect(totalEmCentavos({ total: 9.8, currency: 'brl' })).toBe(980);
  });
  it('falta o que decide: não completa com palpite', () => {
    for (const falta of [{ quotationId: '' }, { expiresAt: 'x' }, { stops: [{ stopId: 'um-so' }] }, { priceBreakdown: null }, { priceBreakdown: { total: '9.80', currency: 'HKD' } }, { priceBreakdown: { total: '', currency: 'BRL' } }]) {
      expect(lerCotacaoDaLalamove(resposta(falta), 2)).toBeNull();
    }
    expect(lerCotacaoDaLalamove(null, 2)).toBeNull();
  });
});

describe('o chamado', () => {
  const x = { cotacaoId: 'cotacao-1', paradas: ['p0', 'p1', 'p2'], corridaId: '0f8fad5b-d9cb-469f-a165-70867728950e' };

  it('vai a loja e cada porta com a parada dela; do cliente, o primeiro nome, o telefone e o recado do endereço', () => {
    expect(corpoDoChamado({ nome: 'Loja do Teste', telefone: '(11) 3000-0000' }, [D, { ...D, nome: 'João', telefone: '+55 11 98888-7777', complemento: null, referencia: null }], x)).toEqual({
      data: {
        quotationId: 'cotacao-1', sender: { stopId: 'p0', name: 'Loja do Teste', phone: '+551130000000' },
        recipients: [{ stopId: 'p1', name: 'Maria', phone: '+5511999999999', remarks: 'Apto 12. Portão azul' }, { stopId: 'p2', name: 'João', phone: '+5511988887777' }],
        isPODEnabled: false, metadata: { corrida: x.corridaId },
      },
    });
  });
  it('o telefone que não é do Brasil com DDD não vai', () => {
    expect([telefoneE164('3000-0000'), telefoneE164(''), telefoneE164(null), telefoneE164('0800 123 4567')]).toEqual([null, null, null, null]);
  });
});

describe('a corrida', () => {
  it('cada situação da lista dela, uma por linha', () => {
    expect(Object.fromEntries(Object.entries(PASSO_DA_SITUACAO).map(([k, v]) => [k, `${v!.passo}${v!.porFalta ? ' (ninguém leva)' : ''}`]))).toEqual({
      ASSIGNING_DRIVER: 'registrada', ON_GOING: 'aceitou', PICKED_UP: 'pegou', COMPLETED: 'entregou', CANCELED: 'cancelou', REJECTED: 'cancelou (ninguém leva)', EXPIRED: 'cancelou (ninguém leva)',
    });
  });
  it('lê a corrida: o entregador só quando há, o total de agora e a página dela só em https', () => {
    const d = { orderId: '107900701184', status: 'ASSIGNING_DRIVER', driverId: '', shareLink: 'https://acompanhe.lalamove.test/a?b=1', priceBreakdown: { total: '10.15', currency: 'BRL' } };
    expect(lerCorridaDaLalamove({ data: d })).toEqual({ id: '107900701184', situacao: 'ASSIGNING_DRIVER', entregadorId: null, centavos: 1015, rastreioUrl: 'https://acompanhe.lalamove.test/a?b=1' });
    for (const ruim of ['http://acompanhe.lalamove.test/a', 'javascript:alert(1)', 'https://a"onclick=x', 7]) expect(lerCorridaDaLalamove({ data: { ...d, shareLink: ruim } })!.rastreioUrl).toBeNull();
    expect(lerCorridaDaLalamove({ data: { orderId: '1' } })).toMatchObject({ id: '1', situacao: 'SEM_SITUACAO', centavos: null });
    expect([lerCorridaDaLalamove({ data: { status: 'ON_GOING' } }), lerCorridaDaLalamove(null)]).toEqual([null, null]);
  });
  it('do entregador dela, só o primeiro nome', () => {
    expect(nomeDoEntregador({ data: { driverId: '1', name: 'Wagner Inventado da Silva', phone: '+5511900000000', plateNumber: 'AAA0000' } })).toBe('Wagner');
    expect(nomeDoEntregador({})).toBeNull();
  });
});

describe('as recusas', () => {
  const erro = (id: string) => ({ errors: [{ id, message: 'x' }] });

  it('o crédito que acabou manda recarregar a carteira, com o código e sem ele', () => {
    const frase = 'Acabou o crédito desta loja na Lalamove. Recarregue a carteira no painel da Lalamove.';
    expect(recusaDaLalamove(402, erro('ERR_INSUFFICIENT_CREDIT'))).toEqual({ codigo: 'ERR_INSUFFICIENT_CREDIT', da: 'loja', frase });
    expect(recusaDaLalamove(402, null).frase).toBe(frase);
  });
  it('a do endereço é do pedido; a da conta é da loja, e só estas param a pergunta de preço', () => {
    expect(recusaDaLalamove(422, erro('ERR_OUT_OF_SERVICE_AREA'))).toMatchObject({ da: 'pedido', frase: 'A Lalamove não entrega neste endereço.' });
    expect(recusaDaLalamove(422, erro('ERR_INVALID_QUOTATION_ID')).frase).toBe('O preço da Lalamove venceu. Peça outro.');
    expect(recusaDaLalamove(401, { message: 'Unauthorized' })).toMatchObject({ codigo: 'HTTP_401', da: 'loja' });
    expect(recusaDaLalamove(429, null).codigo).toBe('ERR_RATE_LIMIT_EXCEEDED');
    expect(recusaDaLalamove(422, erro('ERR_QUE_NAO_CONHECEMOS'))).toEqual({ codigo: 'ERR_QUE_NAO_CONHECEMOS', da: 'pedido', frase: 'A Lalamove não aceitou os dados desta entrega.' });
    expect(['ERR_INSUFFICIENT_CREDIT', 'ERR_OUT_OF_SERVICE_AREA', 'HTTP_422'].some((codigo) => semALalamove({ codigo }))).toBe(false);
    expect(['SEM_CHAVE', 'CIDADE_FORA', 'SEM_MOTO', 'HTTP_401', 'HTTP_403'].every((codigo) => semALalamove({ codigo }))).toBe(true);
  });
  it('o código, nos dois jeitos da documentação; o texto solto dela nunca vira frase nossa', () => {
    expect([erroDaLalamove(erro('ERR_RATE_LIMIT_EXCEEDED')), erroDaLalamove({ message: 'ERR_CANCELLATION_FORBIDDEN' }), erroDaLalamove({ message: 'Too bad' }), erroDaLalamove(null)])
      .toEqual(['ERR_RATE_LIMIT_EXCEEDED', 'ERR_CANCELLATION_FORBIDDEN', null, null]);
    for (const c of RECUSAS_DA_LALAMOVE) expect(recusaDaLalamove(422, erro(c)).frase).toMatch(/^[AO] .*Lalamove|^Acabou/);
  });
});
