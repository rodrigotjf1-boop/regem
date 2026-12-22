import { coberturaDoBairro, FOLGA_DA_BORDA_DO_BAIRRO_M, pontoNoContorno, type AreaDesenhada } from './area-de-entrega';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O BAIRRO CORTADO PELAS ÁREAS (22/12/2026, depois da primeira noite de uma loja com o atendente no Regem). O dono: "tem
// bairros que entregam somente parcial… tem bairro que entrega porém está cortado ao meio, o que define isso são os desenhos
// das áreas". A área pelo bairro só vale com o bairro INTEIRO nas áreas; o centro do bairro numa área não basta. Tudo fictício:
// um bairro quadrado de ~1,1 km de lado numa cidade de exemplo.

const LAT0 = -10.5;
const LNG0 = -40.25;
const LADO = 0.01; // ~1,1 km
// O bairro: o quadrado [LAT0, LAT0 + LADO] × [LNG0, LNG0 + LADO], como o contorno chega do mapa ([lat, lng], fechado).
const BAIRRO = [[[[LAT0, LNG0], [LAT0, LNG0 + LADO], [LAT0 + LADO, LNG0 + LADO], [LAT0 + LADO, LNG0], [LAT0, LNG0]]]] as [number, number][][][];

const area = (id: string, ordem: number, lat: [number, number], lng: [number, number], extra: Partial<AreaDesenhada> = {}): AreaDesenhada => ({
  id,
  nome: `Área ${id}`,
  poligono: [
    [lat[0], lng[0]],
    [lat[0], lng[1]],
    [lat[1], lng[1]],
    [lat[1], lng[0]],
  ],
  taxa: 5,
  tempoMin: null,
  tempoMax: null,
  pedidoMinimo: null,
  freteGratisAcima: null,
  ativo: true,
  ordem,
  ...extra,
});
// Uma área que cobre o bairro com sobra.
const COBRE_TUDO = area('a', 0, [LAT0 - 0.005, LAT0 + LADO + 0.005], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
// Só a metade de baixo do bairro (o bairro cortado ao meio pelo desenho).
const METADE = area('m', 0, [LAT0 - 0.005, LAT0 + LADO / 2], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
// A outra metade, noutra área.
const OUTRA_METADE = area('n', 1, [LAT0 + LADO / 2, LAT0 + LADO + 0.005], [LNG0 - 0.005, LNG0 + LADO + 0.005]);

describe('quanto do bairro as áreas cobrem (o bairro cortado pelas áreas)', () => {
  it('o bairro inteiro numa área: "inteiro" com a área', () => {
    expect(coberturaDoBairro([COBRE_TUDO], BAIRRO)).toEqual({ cobertura: 'inteiro', area: COBRE_TUDO });
  });

  it('o bairro cortado ao meio (o centro dentro, a metade de cima fora): "parte", sem área', () => {
    // O centro do bairro está DENTRO da área (a regra antiga aceitava pelo centro).
    const centro = area('c', 0, [LAT0 - 0.005, LAT0 + LADO * 0.6], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    expect(coberturaDoBairro([centro], BAIRRO)).toEqual({ cobertura: 'parte', area: null });
    expect(coberturaDoBairro([METADE], BAIRRO)).toEqual({ cobertura: 'parte', area: null });
  });

  it('o bairro todo fora: "fora"; a área pausada não conta', () => {
    const longe = area('l', 0, [LAT0 + 0.05, LAT0 + 0.06], [LNG0 + 0.05, LNG0 + 0.06]);
    expect(coberturaDoBairro([longe], BAIRRO)).toEqual({ cobertura: 'fora', area: null });
    expect(coberturaDoBairro([{ ...COBRE_TUDO, ativo: false }], BAIRRO)).toEqual({ cobertura: 'fora', area: null });
  });

  it('o bairro inteiro em duas áreas que cobram diferente: "varias" (a taxa depende da rua)', () => {
    const cara = { ...OUTRA_METADE, taxa: 9 };
    expect(coberturaDoBairro([METADE, cara], BAIRRO)).toEqual({ cobertura: 'varias', area: null });
    // O pedido mínimo e o frete grátis também contam como "cobrar diferente".
    expect(coberturaDoBairro([METADE, { ...OUTRA_METADE, pedidoMinimo: 40 }], BAIRRO).cobertura).toBe('varias');
    expect(coberturaDoBairro([METADE, { ...OUTRA_METADE, freteGratisAcima: 80 }], BAIRRO).cobertura).toBe('varias');
  });

  it('o bairro inteiro em duas áreas que cobram IGUAL: "inteiro", com a de mais pontos (a de cima no empate)', () => {
    // As duas metades têm o mesmo número de pontos: vale a de cima da lista (menor ordem).
    expect(coberturaDoBairro([OUTRA_METADE, METADE], BAIRRO)).toEqual({ cobertura: 'inteiro', area: METADE });
    // Uma área pega quase todo o bairro: ela vale.
    const grande = area('g', 1, [LAT0 - 0.005, LAT0 + LADO * 0.9], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    const tira = area('t', 0, [LAT0 + LADO * 0.9, LAT0 + LADO + 0.005], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    expect(coberturaDoBairro([tira, grande], BAIRRO).area?.id).toBe('g');
  });

  it(`o desenho que passa a menos de ${FOLGA_DA_BORDA_DO_BAIRRO_M} m da borda do bairro (a rua da divisa) ainda vale o bairro inteiro`, () => {
    // A área acaba ~33 m antes da borda de cima do bairro: o contorno do mapa é simplificado e o desenho da loja segue a rua à mão.
    const quase = area('q', 0, [LAT0 - 0.005, LAT0 + LADO - 0.0003], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    expect(coberturaDoBairro([quase], BAIRRO).cobertura).toBe('inteiro');
    // ~330 m antes: já é o bairro cortado.
    const corta = area('k', 0, [LAT0 - 0.005, LAT0 + LADO - 0.003], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    expect(coberturaDoBairro([corta], BAIRRO).cobertura).toBe('parte');
  });

  it('o buraco do contorno fica de fora (a área que cobre só o anel em volta do buraco vale o bairro)', () => {
    const buraco: [number, number][] = [
      [LAT0 + 0.003, LNG0 + 0.003],
      [LAT0 + 0.003, LNG0 + 0.007],
      [LAT0 + 0.007, LNG0 + 0.007],
      [LAT0 + 0.007, LNG0 + 0.003],
    ];
    const comBuraco = [[BAIRRO[0][0], buraco]];
    // Uma área com o mesmo buraco no meio: só o anel. Desenhada como duas faixas que somam o anel (cobrando igual).
    const baixo = area('b', 0, [LAT0 - 0.005, LAT0 + 0.003], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    const cima = area('c', 1, [LAT0 + 0.007, LAT0 + LADO + 0.005], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    const esq = area('e', 2, [LAT0 + 0.003, LAT0 + 0.007], [LNG0 - 0.005, LNG0 + 0.003]);
    const dir = area('d', 3, [LAT0 + 0.003, LAT0 + 0.007], [LNG0 + 0.007, LNG0 + LADO + 0.005]);
    expect(coberturaDoBairro([baixo, cima, esq, dir], comBuraco).cobertura).toBe('inteiro');
    // Sem o buraco no contorno, o meio fica fora das áreas: cortado.
    expect(coberturaDoBairro([baixo, cima, esq, dir], BAIRRO).cobertura).toBe('parte');
  });

  it('o bairro em dois pedaços (MultiPolygon): os dois contam', () => {
    const outroPedaco = [[[LAT0 + 0.03, LNG0], [LAT0 + 0.03, LNG0 + LADO], [LAT0 + 0.04, LNG0 + LADO], [LAT0 + 0.04, LNG0]]] as [number, number][][];
    const doisPedacos = [BAIRRO[0], outroPedaco];
    expect(coberturaDoBairro([COBRE_TUDO], doisPedacos).cobertura).toBe('parte');
    const cobreOsDois = area('x', 0, [LAT0 - 0.005, LAT0 + 0.045], [LNG0 - 0.005, LNG0 + LADO + 0.005]);
    expect(coberturaDoBairro([cobreOsDois], doisPedacos)).toEqual({ cobertura: 'inteiro', area: cobreOsDois });
  });

  it('sem contorno, contorno ruim ou bairro sem tamanho: não se sabe (null)', () => {
    for (const ruim of [null, undefined, [], 'x', [[[[LAT0, LNG0], [LAT0, LNG0 + 1]]]], [[[[LAT0, 'a'], [LAT0, LNG0], [LAT0 + 1, LNG0]]]], [[[[LAT0, LNG0], [LAT0, LNG0], [LAT0, LNG0]]]]])
      expect(coberturaDoBairro([COBRE_TUDO], ruim as any)).toEqual({ cobertura: null, area: null });
    expect(coberturaDoBairro([], BAIRRO)).toEqual({ cobertura: 'fora', area: null });
  });

  it('o bairro estreito demais para a folga da borda confere todos os pontos de dentro', () => {
    // ~55 m de largura: nenhum ponto fica a 60 m da borda.
    const estreito = [[[[LAT0, LNG0], [LAT0, LNG0 + LADO], [LAT0 + 0.0005, LNG0 + LADO], [LAT0 + 0.0005, LNG0]]]] as [number, number][][][];
    expect(coberturaDoBairro([COBRE_TUDO], estreito).cobertura).toBe('inteiro');
    const meia = area('h', 0, [LAT0 - 0.005, LAT0 + 0.005], [LNG0 - 0.005, LNG0 + LADO / 2]);
    expect(coberturaDoBairro([meia], estreito).cobertura).toBe('parte');
  });
});

describe('o ponto está no bairro? (a rua achada sem o bairro que o cliente disse)', () => {
  it('dentro: sim; perto da divisa (até a folga): sim; longe: não; sem contorno: não se sabe', () => {
    expect(pontoNoContorno(BAIRRO, LAT0 + LADO / 2, LNG0 + LADO / 2)).toBe(true);
    // ~33 m fora da borda de cima: a rua da divisa.
    expect(pontoNoContorno(BAIRRO, LAT0 + LADO + 0.0003, LNG0 + LADO / 2)).toBe(true);
    // ~550 m fora.
    expect(pontoNoContorno(BAIRRO, LAT0 + LADO + 0.005, LNG0 + LADO / 2)).toBe(false);
    expect(pontoNoContorno(null, LAT0, LNG0)).toBeNull();
    expect(pontoNoContorno(BAIRRO, NaN, LNG0)).toBeNull();
    // A folga pode ser outra.
    expect(pontoNoContorno(BAIRRO, LAT0 + LADO + 0.0003, LNG0 + LADO / 2, 10)).toBe(false);
  });
});
