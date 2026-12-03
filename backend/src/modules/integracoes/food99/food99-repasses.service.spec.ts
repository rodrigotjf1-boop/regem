import { ErroDa99, Food99RepassesService } from './food99-repasses.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O cliente da Financial API da 99 (R4a, mig 549) com a 99 simulada: o token (o corpo que sai, o cache, a renovação no 401),
// a página (o envelope da doc, o errno que recusa) e a leitura de todas as páginas. O que sai é conferido contra a doc (V20).
describe('repasses da 99 — o cliente da Financial API', () => {
  const r = { integracaoId: 'i', tenantId: 't', unidadeId: null, appShopId: 'loja-99', appId: '5764607775913806783', appSecret: 's3gr3d0', faturasAte: null, falhas: 0 };
  let chamadas: Array<{ url: string; init: any }>;
  let respostas: Array<{ status?: number; corpo: unknown }>;
  const resposta = (status: number, corpo: unknown) =>
    ({ ok: status >= 200 && status < 300, status, text: async () => (typeof corpo === 'string' ? corpo : JSON.stringify(corpo)) }) as any;

  beforeEach(() => {
    chamadas = [];
    respostas = [];
    jest.spyOn(global, 'fetch').mockImplementation(async (url: any, init: any) => {
      chamadas.push({ url: String(url), init });
      const prox = respostas.shift();
      if (!prox) throw new Error('chamada a mais');
      return resposta(prox.status ?? 200, prox.corpo);
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const pagina = (lista: unknown[], total_page: number, page_no = 1) => ({
    corpo: { errno: 0, errmsg: 'ok', requestId: 'x', time: 1786364151, data: { data: lista, total_num: lista.length, total_page, page_size: 200, page_no } },
  });

  it('o token: POST signIn com retailer e secret em texto; guardado até vencer', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok-1', expiresIn: 7200 } });
    expect(await svc.token(r.appId, r.appSecret)).toBe('tok-1');
    expect(await svc.token(r.appId, r.appSecret)).toBe('tok-1'); // do cache, sem chamada
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].url).toBe('https://openapi.99food.com/v3/auth/authtoken/signIn');
    expect(chamadas[0].init.method).toBe('POST');
    expect(JSON.parse(chamadas[0].init.body)).toEqual({ retailer: '5764607775913806783', secret: 's3gr3d0' });
  });

  it('o token também vale dentro de "data"; sem token = erro com o errno', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { errno: 0, data: { accessToken: 'tok-2', expiresIn: 60 } } });
    expect(await svc.token(r.appId, r.appSecret)).toBe('tok-2');
    respostas.push({ corpo: { errno: 10001, errmsg: 'system error' } });
    await expect(svc.token(r.appId, r.appSecret, true)).rejects.toMatchObject({ codigo: '10001' });
  });

  it('a página: o corpo da doc, o Bearer e a lista de dentro de "data"', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok', expiresIn: 7200 } }, pagina([{ a: 1 }], 1));
    const out = await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillWeek', '2026-11-01', '2026-11-30');
    expect(out).toEqual([{ a: 1 }]);
    const c = chamadas[1];
    expect(c.url).toBe('https://openapi.99food.com/v3/finance/finance/getShopBillWeek');
    expect(c.init.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(c.init.body)).toEqual({ acceptor_code: 'loja-99', page_no: 1, page_size: 200, start_date: '20261101', end_date: '20261130' });
  });

  it('todas as páginas, até a última que a 99 diz', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok', expiresIn: 7200 } }, pagina([1, 2], 3, 1), pagina([3], 3, 2), pagina([4], 3, 3));
    expect(await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-11-01', '2026-11-30')).toEqual([1, 2, 3, 4]);
    expect(chamadas.slice(1).map((c) => JSON.parse(c.init.body).page_no)).toEqual([1, 2, 3]);
  });

  it('o 401 renova o token uma vez e repete a página', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'velho', expiresIn: 7200 } }, { status: 401, corpo: { errno: 401 } }, { corpo: { accessToken: 'novo', expiresIn: 7200 } }, pagina([9], 1));
    expect(await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillWeek', '2026-11-01', '2026-11-30')).toEqual([9]);
    expect(chamadas[3].init.headers.Authorization).toBe('Bearer novo');
  });

  it('o errno da 99 recusa com o código (110005: mais de 31 dias); sem a lista = erro de formato', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok', expiresIn: 7200 } }, { corpo: { errno: 110005, errmsg: 'max 31 days' } });
    const e: any = await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-10-01', '2026-11-30').catch((x) => x);
    expect(e).toBeInstanceOf(ErroDa99);
    expect(e.codigo).toBe('110005');
    respostas.push({ corpo: { errno: 0, data: { total_page: 1 } } });
    await expect(svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-11-01', '2026-11-30')).rejects.toMatchObject({ codigo: 'formato' });
  });

  // ERR-1246: a 1ª leitura na nuvem (03/12) voltou "sem a lista data" e o motivo não dizia o que veio.
  it('a janela vazia: a lista nula vale vazia só com o total escrito zero, e a leitura segue', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok', expiresIn: 7200 } }, { corpo: { errno: 0, errmsg: 'success', data: { data: null, total_num: 0, total_page: 0, page_size: 200, page_no: 1 } } });
    expect(await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-09-05', '2026-10-05')).toEqual([]);
    expect(chamadas).toHaveLength(2); // nenhuma página a mais
  });

  it('a lista no corpo, como a tabela da doc (total_num, total_page e data[] fora de "data")', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok', expiresIn: 7200 } }, { corpo: { errno: 0, total_num: 1, total_page: 1, page_size: 200, page_no: 1, data: [{ a: 1 }] } });
    expect(await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-11-01', '2026-11-30')).toEqual([{ a: 1 }]);
  });

  it('sem a lista e sem o total zero: erro de formato com a FORMA da resposta, sem nenhum valor', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok', expiresIn: 7200 } }, { corpo: { errno: 0, errmsg: 'success', requestId: 'req-da-99', data: null } });
    const e: any = await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-11-01', '2026-11-30').catch((x) => x);
    expect(e).toMatchObject({ codigo: 'formato' });
    expect(e.motivo).toBe('/v3/finance/finance/getShopBillDetail voltou sem a lista "data": {errno:number, errmsg:"success", requestId:string, data:null}');
    respostas.push({ corpo: { errno: 0, data: { list: [{ orderId: '5764607775913806783', cnpj: '60.112.920/0001-23' }], total: 1 } } });
    const e2: any = await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-11-01', '2026-11-30').catch((x) => x);
    expect(e2.motivo).toContain('data:{list:array(1), total:number}');
    expect(e2.motivo).not.toMatch(/5764607775913806783|60\.112/);
  });

  // ERR-1246, a 2ª parte: com a forma no motivo, a leitura de 08:56Z mostrou o envelope de verdade — um ERRO com HTTP 200 que a
  // doc não mostra: {error_code, error_description, Details, request_id}. Ele vira o erro com o código e a descrição da 99.
  it('o erro no envelope error_code (HTTP 200): o código, a descrição e o request_id — nunca "formato"', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { accessToken: 'tok', expiresIn: 7200 } }, { corpo: { error_code: 40301, error_description: 'no permission for this api', Details: null, request_id: 'req-77' } });
    const e: any = await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-11-01', '2026-11-30').catch((x) => x);
    expect(e).toBeInstanceOf(ErroDa99);
    expect(e.codigo).toBe('40301');
    expect(e.motivo).toBe('/v3/finance/finance/getShopBillDetail: no permission for this api (request_id req-77)');
    // error_code zero não é erro: segue para a lista
    respostas.push({ corpo: { error_code: 0, data: { data: [{ a: 1 }], total_num: 1, total_page: 1 } } });
    expect(await svc.lerPaginas(r as any, '/v3/finance/finance/getShopBillDetail', '2026-11-01', '2026-11-30')).toEqual([{ a: 1 }]);
  });

  it('o token recusado nos dois envelopes; sem nenhum, a forma da resposta (sem valores)', async () => {
    const svc = new Food99RepassesService({} as any);
    respostas.push({ corpo: { error_code: 'INVALID_RETAILER', error_description: 'retailer not found', Details: null, request_id: 'req-1' } });
    await expect(svc.token(r.appId, r.appSecret)).rejects.toMatchObject({ codigo: 'INVALID_RETAILER', motivo: 'token da Financial API recusado: retailer not found (request_id req-1)' });
    respostas.push({ corpo: { errno: 10001, errmsg: 'system error' } });
    await expect(svc.token(r.appId, r.appSecret, true)).rejects.toMatchObject({ codigo: '10001', motivo: 'token da Financial API recusado: system error' });
    respostas.push({ corpo: { ok: true, segredo: 's3gr3d0' } });
    const e: any = await svc.token(r.appId, r.appSecret, true).catch((x) => x);
    expect(e).toMatchObject({ codigo: 'http_200', motivo: 'token da Financial API recusado: {ok:boolean, segredo:string}' });
  });
});
