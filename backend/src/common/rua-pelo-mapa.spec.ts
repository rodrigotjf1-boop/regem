import { METROS_ATE_A_RUA, ruaPeloMapa } from './rua-pelo-mapa';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Q4 (30/11/2026): a rua da localização do WhatsApp pelo NOSSO OSRM (`nearest` — o `name` e a `distance` do waypoint).
describe('a rua pela localização (OSRM próprio)', () => {
  const antes = process.env.OSRM_URL;
  afterEach(() => {
    if (antes === undefined) delete process.env.OSRM_URL;
    else process.env.OSRM_URL = antes;
  });
  const resposta = (corpo: any, status = 200) => new Response(JSON.stringify(corpo), { status });
  const PONTO = { lat: -22.9068, lng: -43.1729 };

  it('pede ao nearest com longitude,latitude e devolve o nome da rua', async () => {
    process.env.OSRM_URL = 'http://osrm.teste/';
    const urls: string[] = [];
    const buscar: any = async (url: string) => {
      urls.push(url);
      return resposta({ code: 'Ok', waypoints: [{ name: '  Rua   das Flores ', distance: 12, location: [-43.17, -22.9] }] });
    };
    expect(await ruaPeloMapa(PONTO, { buscar })).toBe('Rua das Flores');
    expect(urls).toEqual(['http://osrm.teste/nearest/v1/driving/-43.1729,-22.9068?number=1']);
  });

  it('sem nome, longe da rua, resposta de erro ou OSRM fora: null (o atendente pergunta a rua)', async () => {
    process.env.OSRM_URL = 'http://osrm.teste';
    const com = (corpo: any, status = 200): any => async () => resposta(corpo, status);
    expect(await ruaPeloMapa(PONTO, { buscar: com({ code: 'Ok', waypoints: [{ name: '', distance: 3 }] }) })).toBeNull();
    expect(await ruaPeloMapa(PONTO, { buscar: com({ code: 'Ok', waypoints: [{ name: 'Rua X', distance: METROS_ATE_A_RUA + 1 }] }) })).toBeNull();
    expect(await ruaPeloMapa(PONTO, { buscar: com({ code: 'Ok', waypoints: [{ name: 'Rua X', distance: METROS_ATE_A_RUA }] }) })).toBe('Rua X');
    expect(await ruaPeloMapa(PONTO, { buscar: com({ code: 'NoSegment', message: 'x' }) })).toBeNull();
    expect(await ruaPeloMapa(PONTO, { buscar: com({ code: 'Ok', waypoints: [{ name: 'Rua X', distance: 1 }] }, 500) })).toBeNull();
    const fora: any = async () => {
      throw new Error('ECONNREFUSED');
    };
    expect(await ruaPeloMapa(PONTO, { buscar: fora })).toBeNull();
  });

  it('sem OSRM_URL ou ponto inválido: nem pergunta', async () => {
    const buscar = jest.fn();
    delete process.env.OSRM_URL;
    expect(await ruaPeloMapa(PONTO, { buscar: buscar as any })).toBeNull();
    process.env.OSRM_URL = 'http://osrm.teste';
    for (const p of [null, { lat: 0, lng: 0 }, { lat: 91, lng: 0 }, { lat: NaN, lng: 1 }] as any[]) expect(await ruaPeloMapa(p, { buscar: buscar as any })).toBeNull();
    expect(buscar).not.toHaveBeenCalled();
  });
});
