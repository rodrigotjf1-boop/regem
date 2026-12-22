import { ESPERA_ENTRE_BUSCAS_MS, esquecerBuscasDoMapa, pontoDoBairro, pontoDoEndereco, relogioDaBusca, urlDaBusca } from './geocode';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A BUSCA DO ENDEREÇO DO CLIENTE NO MAPA (ERR-1873 — 22/12/2026, a primeira noite de uma loja com o atendente no Regem): o
// bairro da LOJA entrava em toda busca e a rua do bairro vizinho "não existia"; 5 vendas se perderam com o cliente dentro da
// área. Agora: o bairro que o cliente disse, depois só a cidade; a região em volta da loja; a resposta certa guardada.
// Tudo fictício — nenhuma busca sai daqui (o `fetch` é falso).

const REGIAO = { lat: -10.5, lng: -40.25 };
const ACHOU = [{ lat: '-10.51', lon: '-40.26' }];

let respostas: Array<'erro' | any[]>;
let buscas: string[];
let esperas: number[];
const fetchDeVerdade = global.fetch;
const esperarDeVerdade = relogioDaBusca.esperar;

beforeEach(() => {
  esquecerBuscasDoMapa();
  respostas = [];
  buscas = [];
  esperas = [];
  (global as any).fetch = async (url: string) => {
    buscas.push(decodeURIComponent(new URL(url).searchParams.get('q') ?? ''));
    const r = respostas.shift() ?? [];
    if (r === 'erro') throw new Error('rede caiu');
    return { ok: true, json: async () => r } as any;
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
    expect(await pontoDoBairro({ ...b, depoisDeBuscar: true })).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, certa: true });
    expect(esperas).toEqual([ESPERA_ENTRE_BUSCAS_MS]);
    expect(await pontoDoBairro({ ...b, depoisDeBuscar: true })).toEqual({ ponto: { lat: -10.51, lng: -40.26 }, certa: true }); // guardada: sem esperar
    expect(esperas).toHaveLength(1);
    expect(buscas).toEqual(['Jardim Um, Cidade Exemplo, XX']);
    expect(await pontoDoBairro({ ...b, bairro: 'ab' })).toEqual({ ponto: null, certa: true }); // curto demais: nem busca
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
    expect(await pontoDoBairro(b)).toEqual({ ponto: null, certa: false });
    respostas = [[]];
    expect(await pontoDoBairro(b)).toEqual({ ponto: null, certa: true });
  });
});
