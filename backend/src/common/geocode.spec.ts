import { ESPERA_ENTRE_BUSCAS_MS, contornoDoGeojson, esquecerBuscasDoMapa, pontoDoBairro, pontoDoEndereco, relogioDaBusca, urlDaBusca } from './geocode';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BUSCA DO ENDEREÇO DO CLIENTE NO MAPA (ERR-1873 — 22/12/2026, a primeira noite de uma loja com o atendente no Regem): o
// bairro da LOJA entrava em toda busca e a rua do bairro vizinho "não existia"; 5 vendas se perderam com o cliente dentro da
// área. Agora: o bairro que o cliente disse, depois só a cidade; a região em volta da loja; a resposta certa guardada.
// Tudo fictício — nenhuma busca sai daqui (o `fetch` é falso).

const REGIAO = { lat: -10.5, lng: -40.25 };
const ACHOU = [{ lat: '-10.51', lon: '-40.26' }];

let respostas: Array<'erro' | any[]>;
let buscas: string[];
let urls: string[];
let tamanhoDaResposta: string | null;
let esperas: number[];
const fetchDeVerdade = global.fetch;
const esperarDeVerdade = relogioDaBusca.esperar;

beforeEach(() => {
  esquecerBuscasDoMapa();
  respostas = [];
  buscas = [];
  urls = [];
  tamanhoDaResposta = null;
  esperas = [];
  (global as any).fetch = async (url: string) => {
    urls.push(url);
    buscas.push(decodeURIComponent(new URL(url).searchParams.get('q') ?? ''));
    const r = respostas.shift() ?? [];
    if (r === 'erro') throw new Error('rede caiu');
    return { ok: true, headers: { get: (h: string) => (h === 'content-length' ? tamanhoDaResposta : null) }, json: async () => r } as any;
  };
  relogioDaBusca.esperar = async (ms: number) => {
    esperas.push(ms);
  };
});

afterAll(() => {
  (global as any).fetch = fetchDeVerdade;
  relogioDaBusca.esperar = esperarDeVerdade;
});

describe('a busca do endereço do cliente no mapa (ERR-1873)', () => {
  it('a região da loja vira a caixa da busca; sem o ponto da loja (ou 0,0), a busca é a de sempre', () => {
    const u = new URL(urlDaBusca('Rua das Acácias, 12, Cidade Exemplo', REGIAO));
    expect(u.searchParams.get('viewbox')).toBe('-40.50000,-10.25000,-40.00000,-10.75000');
    expect(u.searchParams.get('bounded')).toBe('1');
    expect(urlDaBusca('Rua das Acácias, 12', null)).not.toContain('viewbox');
    expect(urlDaBusca('Rua das Acácias, 12', { lat: 0, lng: 0 })).not.toContain('viewbox');
    expect(urlDaBusca('Rua das Acácias, 12', { lat: NaN, lng: 1 })).not.toContain('viewbox');
  });

  it('primeiro com o bairro que o cliente disse; sem achar, só com a cidade — esperando a vez entre as duas', async () => {
    respostas = [[], ACHOU];
    const r = await pontoDoEndereco({ ruaENumero: 'Rua das Acácias, 12', bairro: 'Jardim Um', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO });
    expect(r).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, buscouNoMapa: true, semOBairro: true, certa: true });
    expect(buscas).toEqual(['Rua das Acácias, 12, Jardim Um, Cidade Exemplo, XX', 'Rua das Acácias, 12, Cidade Exemplo, XX']);
    expect(esperas).toEqual([ESPERA_ENTRE_BUSCAS_MS]);
  });

  it('sem o bairro dito, uma busca só (nunca o bairro da loja)', async () => {
    respostas = [ACHOU];
    await pontoDoEndereco({ ruaENumero: 'Rua das Acácias, 12', bairro: ' ', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO });
    expect(buscas).toEqual(['Rua das Acácias, 12, Cidade Exemplo, XX']);
    expect(esperas).toEqual([]);
  });

  it('a resposta certa fica guardada: o fechamento do pedido não vai ao mapa de novo; a queda de rede não fica', async () => {
    respostas = [ACHOU];
    const p = { ruaENumero: 'Rua das Acácias, 12', bairro: 'Jardim Um', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO };
    await pontoDoEndereco(p);
    const deNovo = await pontoDoEndereco(p);
    expect(deNovo).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, buscouNoMapa: false, semOBairro: false, certa: true });
    expect(buscas).toHaveLength(1);
    // "não existe" também fica (por pouco tempo): a segunda conferência não repete as duas buscas
    respostas = [[], []];
    const q = { ruaENumero: 'Rua Inexistente, 1', bairro: 'Jardim Um', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO };
    expect((await pontoDoEndereco(q)).ponto).toBeNull();
    expect((await pontoDoEndereco(q)).ponto).toBeNull();
    expect(buscas).toHaveLength(3);
    // a rede que caiu não é resposta: a próxima conferência vai ao mapa
    respostas = ['erro', 'erro', ACHOU];
    const z = { ruaENumero: 'Rua Nova, 2', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO };
    expect((await pontoDoEndereco(z)).ponto).toBeNull();
    expect((await pontoDoEndereco(z)).ponto).toBeNull();
    expect((await pontoDoEndereco(z)).ponto).toEqual({ lat: -10.51, lng: -40.26 });
  });

  it('o centro do bairro: espera a vez só se a conferência acabou de ir ao mapa e a busca não está guardada', async () => {
    respostas = [ACHOU];
    const b = { bairro: 'Jardim Um', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO };
    expect(await pontoDoBairro({ ...b, depoisDeBuscar: true })).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, contorno: null, certa: true });
    expect(esperas).toEqual([ESPERA_ENTRE_BUSCAS_MS]);
    expect(await pontoDoBairro({ ...b, depoisDeBuscar: true })).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, contorno: null, certa: true }); // guardada: sem esperar
    expect(esperas).toHaveLength(1);
    expect(buscas).toEqual(['Jardim Um, Cidade Exemplo, XX']);
    expect(await pontoDoBairro({ ...b, bairro: 'ab' })).toEqual({ ponto: null, contorno: null, certa: true }); // curto demais: nem busca
    expect(buscas).toHaveLength(1);
  });

  // A revisão de 22/12: o chamador separa "o mapa respondeu que não existe" de "o mapa não respondeu", e sabe quando a rua
  // só foi achada sem o bairro que o cliente disse (a rua de mesmo nome noutro bairro não decide "fora da área").
  it('achada com o bairro: semOBairro falso; a queda de rede no meio: certa falsa; "não existe" em todas: certa', async () => {
    respostas = [ACHOU];
    const p = { ruaENumero: 'Rua das Acácias, 12', bairro: 'Jardim Um', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO };
    expect(await pontoDoEndereco(p)).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, buscouNoMapa: true, semOBairro: false, certa: true });
    respostas = ['erro', []];
    const q = { ...p, ruaENumero: 'Rua das Palmeiras, 3' };
    expect(await pontoDoEndereco(q)).toEqual({ ponto: null, buscouNoMapa: true, semOBairro: false, certa: false });
    respostas = [[], []];
    const z = { ...p, ruaENumero: 'Rua dos Ipês, 4' };
    expect(await pontoDoEndereco(z)).toEqual({ ponto: null, buscouNoMapa: true, semOBairro: false, certa: true });
    // Sem o bairro dito, achar "sem o bairro" não é "sem o bairro do cliente".
    respostas = [ACHOU];
    expect((await pontoDoEndereco({ ...p, ruaENumero: 'Rua dos Cedros, 5', bairro: null })).semOBairro).toBe(false);
  });

  it('o centro do bairro: o mapa que não respondeu não é "o bairro não existe"', async () => {
    const b = { bairro: 'Jardim Dois', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO };
    respostas = ['erro'];
    expect(await pontoDoBairro(b)).toEqual({ ponto: null, contorno: null, certa: false });
    respostas = [[]];
    expect(await pontoDoBairro(b)).toEqual({ ponto: null, contorno: null, certa: true });
  });
});

// O BAIRRO CORTADO PELAS ÁREAS (22/12/2026, o dono: "tem bairro que entrega porém está cortado ao meio, o que define isso são
// os desenhos das áreas"): a busca do bairro traz também o CONTORNO dele, para a conta "o bairro inteiro está nas áreas?".
describe('o contorno do bairro no mapa', () => {
  // Um quadrado em [lng, lat] (o GeoJSON), fechado no primeiro ponto, como o Nominatim manda.
  const QUADRADO = [
    [-40.27, -10.52],
    [-40.25, -10.52],
    [-40.25, -10.5],
    [-40.27, -10.5],
    [-40.27, -10.52],
  ];
  const b = { bairro: 'Jardim Três', cidade: 'Cidade Exemplo', estado: 'XX', regiao: REGIAO };

  it('a busca do bairro pede o contorno simplificado entre 3 resultados; a da rua continua com 1 e sem contorno', () => {
    const u = new URL(urlDaBusca('Jardim Três, Cidade Exemplo', REGIAO, true));
    expect(u.searchParams.get('polygon_geojson')).toBe('1');
    expect(u.searchParams.get('polygon_threshold')).toBe('0.0001');
    expect(u.searchParams.get('limit')).toBe('3');
    const r = new URL(urlDaBusca('Rua das Acácias, 12', REGIAO));
    expect(r.searchParams.get('polygon_geojson')).toBeNull();
    expect(r.searchParams.get('limit')).toBe('1');
  });

  it('o primeiro resultado COM desenho vence (o ponto é o dele); o contorno vira [lat, lng]', async () => {
    respostas = [
      [
        { lat: '-10.4', lon: '-40.1', geojson: { type: 'Point', coordinates: [-40.1, -10.4] } },
        { lat: '-10.51', lon: '-40.26', geojson: { type: 'Polygon', coordinates: [QUADRADO] } },
      ],
    ];
    const r = await pontoDoBairro(b);
    expect(r.ponto).toEqual({ lat: -10.51, lng: -40.26 });
    expect(r.contorno).toEqual([[QUADRADO.map(([lng, lat]) => [lat, lng])]]);
    expect(urls[0]).toContain('polygon_geojson=1');
    // Guardada com o contorno: a segunda vez não vai ao mapa.
    expect((await pontoDoBairro(b)).contorno).toEqual(r.contorno);
    expect(urls).toHaveLength(1);
  });

  it('sem nenhum desenho: o ponto do primeiro e contorno nulo', async () => {
    respostas = [[{ lat: '-10.51', lon: '-40.26', geojson: { type: 'Point', coordinates: [-40.26, -10.51] } }]];
    expect(await pontoDoBairro(b)).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, contorno: null, certa: true });
  });

  it('o MultiPolygon (bairro em dois pedaços) e os buracos ficam; anel curto sai; ponto ruim anula o contorno', () => {
    const dois = contornoDoGeojson({ type: 'MultiPolygon', coordinates: [[QUADRADO, QUADRADO.slice(0, 4)], [QUADRADO]] });
    expect(dois).toHaveLength(2);
    expect(dois![0]).toHaveLength(2); // o de fora e o buraco
    expect(contornoDoGeojson({ type: 'Polygon', coordinates: [QUADRADO, [[1, 1], [2, 2]]] })).toHaveLength(1); // o anel de 2 pontos sai
    expect(contornoDoGeojson({ type: 'Polygon', coordinates: [[[1, 1], ['x', 2], [3, 3]]] })).toBeNull();
    expect(contornoDoGeojson({ type: 'LineString', coordinates: QUADRADO })).toBeNull();
    expect(contornoDoGeojson(null)).toBeNull();
    expect(contornoDoGeojson('lixo')).toBeNull();
  });

  it('contorno grande demais: sem contorno (o bairro pede a localização); a resposta grande demais nem é lida', async () => {
    const enorme = Array.from({ length: 5001 }, (_, i) => [-40.27 + i * 1e-6, -10.52]);
    expect(contornoDoGeojson({ type: 'Polygon', coordinates: [enorme] })).toBeNull();
    tamanhoDaResposta = String(2_000_001);
    respostas = [[{ lat: '-10.51', lon: '-40.26', geojson: { type: 'Polygon', coordinates: [QUADRADO] } }]];
    expect(await pontoDoBairro({ ...b, bairro: 'Jardim Quatro' })).toEqual({ ponto: null, contorno: null, certa: false });
  });
});
