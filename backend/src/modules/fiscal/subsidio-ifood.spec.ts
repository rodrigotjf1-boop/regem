import { adaptarIfood } from '../delivery/adapters';
import { valoresFiscaisDoPedido } from './destinatario';
import { montarNfceXml } from './nfce-xml.builder';
import { inicioDoSubsidioNaNota } from './subsidio-ifood';

// O desconto que o iFood banca vira desconto na nota em 01/01/2027 (comunicado de 27/11/2026, docs/cupom-fiscal.md §4.4).
// O caminho inteiro: o pedido como o iFood manda → a linha gravada → a conta da nota → o XML.

const ANTES = '2027-01-01T02:59:59.000Z'; // 31/12/2026 23:59:59 em Brasília
const DEPOIS = '2027-01-01T03:00:00.000Z'; // 01/01/2027 00:00:00 em Brasília

const beneficio = (target: string, quem: Record<string, number>, targetId?: string) => ({
  target,
  ...(targetId ? { targetId } : {}),
  value: Object.values(quem).reduce((a, v) => a + v, 0),
  sponsorshipValues: Object.entries(quem).map(([name, value]) => ({ name, value })),
});
const pedido = (benefits: any[], createdAt: string | undefined = DEPOIS): any => ({
  id: 'p1',
  displayId: '1234',
  createdAt,
  items: [{ uniqueId: 'i1', name: 'Combo', quantity: 1, unitPrice: 50, totalPrice: 50 }],
  total: { subTotal: 50, deliveryFee: 10, orderAmount: 60 },
  payments: { methods: [{ value: 60, type: 'ONLINE', method: 'CREDIT' }] },
  benefits,
});
/** O desconto que a nota declara, lido da linha como ela volta do banco (jsonb). */
const naNota = (benefits: any[], createdAt?: string) =>
  valoresFiscaisDoPedido({ descontos: JSON.parse(JSON.stringify(adaptarIfood(pedido(benefits, createdAt)).descontos)) }).desconto;

describe('o subsídio do iFood na nota', () => {
  const dataNoAmbiente = process.env.IFOOD_SUBSIDIO_NA_NOTA_DESDE;
  beforeEach(() => delete process.env.IFOOD_SUBSIDIO_NA_NOTA_DESDE);
  afterAll(() => {
    if (dataNoAmbiente !== undefined) process.env.IFOOD_SUBSIDIO_NA_NOTA_DESDE = dataNoAmbiente;
  });

  it.each([
    ['carrinho', beneficio('CART', { IFOOD: 10 }), 10],
    ['item', beneficio('ITEM', { IFOOD: 4.99, MERCHANT: 0 }, '1'), 4.99],
    ['desconto progressivo', beneficio('PROGRESSIVE_DISCOUNT_ITEM', { IFOOD: 3 }, '1'), 3],
  ])('a partir de 01/01/2027, o que o iFood banca no %s é desconto; até a véspera, não', (_, b, valor) => {
    expect(naNota([b])).toBe(valor);
    expect(naNota([b], ANTES)).toBe(0);
  });

  it.each([
    ['a indústria (EXTERNAL)', beneficio('CART', { EXTERNAL: 5 })],
    ['a rede (CHAIN)', beneficio('ITEM', { CHAIN: 5 }, '1')],
    ['a taxa de entrega', beneficio('DELIVERY_FEE', { IFOOD: 5, MERCHANT: 2 })],
    ['um alvo que o comunicado não cita', beneficio('OUTRO', { IFOOD: 5 })],
  ])('%s continua fora da nota', (_, b) => {
    expect(naNota([b])).toBe(0);
  });

  it('o que a loja banca é desconto antes e depois, e no benefício dividido as duas partes entram depois da data', () => {
    expect(naNota([beneficio('CART', { MERCHANT: 10 })], ANTES)).toBe(10);
    const dividido = [beneficio('CART', { IFOOD: 12.8, MERCHANT: 4.99 })];
    expect(naNota(dividido, ANTES)).toBe(4.99);
    expect(naNota(dividido)).toBeCloseTo(17.79, 2);
  });

  it('quem banca não muda: o faturamento e o repasse seguem pela mesma marca de sempre', () => {
    const [d] = adaptarIfood(pedido([beneficio('ITEM', { IFOOD: 4.99 }, '1')])).descontos!;
    expect(d).toMatchObject({ quemBanca: 'marketplace', patrocinador: 'IFOOD', alvoId: '1', naNota: true });
    expect(adaptarIfood(pedido([beneficio('CART', { CHAIN: 5 })])).descontos![0]).not.toHaveProperty('naNota');
  });

  it('a data do comunicado é a padrão; a distribuição muda pelo ambiente, e um valor ilegível não desliga a regra', () => {
    const padrao = Date.parse(DEPOIS);
    expect(inicioDoSubsidioNaNota(undefined)).toBe(padrao);
    expect(inicioDoSubsidioNaNota('')).toBe(padrao);
    expect(inicioDoSubsidioNaNota('em breve')).toBe(padrao);
    expect(inicioDoSubsidioNaNota('2027-02-01')).toBe(Date.parse('2027-02-01T03:00:00.000Z'));
    process.env.IFOOD_SUBSIDIO_NA_NOTA_DESDE = '2027-02-01';
    expect(naNota([beneficio('CART', { IFOOD: 10 })])).toBe(0);
    expect(naNota([beneficio('CART', { IFOOD: 10 })], '2027-02-01T03:00:00.000Z')).toBe(10);
  });

  it('no XML: o subsídio sai no vDesc, e o total da nota e o pagamento são o que o cliente pagou', () => {
    const xml = montarNfceXml({
      config: {
        crt: 1, serie: 1, ambiente: '2', cnpj: '11222333000181', razaoSocial: 'LOJA TESTE', uf: 'SP', codigoUf: 35,
        codigoMunicipio: 3550308, municipio: 'Sao Paulo', bairro: 'Centro', numero: '100', endereco: 'Rua A', cep: '01001000',
      },
      serie: 1, numero: 1, chave: '3'.repeat(34) + '1' + '3'.repeat(9), cNF: '12345678', dhEmi: '2027-01-02T12:00:00-03:00',
      itens: [{ codigo: 'X', descricao: 'Combo', ncm: '21069090', quantidade: 1, precoUnitario: 50 }],
      forma: 'dinheiro', qrCode: 'http://q', urlChave: 'www.sefaz.uf.gov.br/nfce/consulta',
      desconto: naNota([beneficio('CART', { IFOOD: 10 })]),
    } as any);
    expect(xml).toContain('<vDesc>10.00</vDesc>');
    expect(xml).toContain('<vNF>40.00</vNF>');
    expect(xml).toContain('<vPag>40.00</vPag>');
  });
});
