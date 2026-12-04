/* eslint-disable @typescript-eslint/no-explicit-any */

// INT-R1-57 (auditoria de Integrações R1 do prompt único, 04/12/2026) — o pedido de token do Delivery Direto ia como FORMULÁRIO.
// O contrato publicado pelo provedor (deliverydireto.com.br/open-delivery-api/docs/openapi.yaml, `POST
// /open-delivery-api/v1/oauth/token`) é `application/json` com `AccessToken` = { client_id, client_secret, grant_type } (os três
// obrigatórios) e a resposta `OAuthClientCredentialsGrant` = { access_token, token_type, expires_in }. O simulador com o corpo JSON
// respondeu 415 e nenhuma consulta de pedidos saiu. Aqui o servidor do canal é de mentira e confere o pedido de token como o
// contrato; a obtenção, o reuso dentro da validade e a renovação depois dela. A trava de endereço público e o envio preso ao IP
// conferido (`ssrf-guard`) e a gravação na configuração são simulados — o resto é o serviço de verdade.

const chamadas: Array<{ url: string; metodo: string; tipo: string; corpo: string; auth: string }> = [];
let respostaDoToken: () => { status: number; corpo: any } = () => ({ status: 200, corpo: { access_token: 'tk-1', token_type: 'bearer', expires_in: 3600 } });

/** O canal de mentira: o token só pelo contrato (JSON, os três campos) — o resto, 415/400 como um validador do contrato. */
function mockCanal(url: string, init: any) {
  const metodo = String(init?.method ?? 'GET');
  const headers = init?.headers ?? {};
  const tipo = String(headers['Content-Type'] ?? headers['content-type'] ?? '');
  const corpo = String(init?.body ?? '');
  chamadas.push({ url, metodo, tipo, corpo, auth: String(headers.Authorization ?? '') });
  const json = (status: number, c: any) => new Response(JSON.stringify(c), { status, headers: { 'content-type': 'application/json' } });
  if (url.endsWith('/oauth/token')) {
    if (tipo !== 'application/json') return json(415, { title: 'Unsupported Media Type', status: 415 });
    const c = JSON.parse(corpo);
    if (!c.client_id || !c.client_secret || c.grant_type !== 'client_credentials') return json(400, { error: 'invalid_request' });
    const r = respostaDoToken();
    return json(r.status, r.corpo);
  }
  if (url.endsWith('/events:polling')) return headers.Authorization?.startsWith('Bearer ') ? new Response(null, { status: 204 }) : json(401, {});
  return json(404, {});
}

jest.mock('../../../common/ssrf-guard', () => ({
  urlPublicaSegura: jest.fn(async () => true),
  fetchNoIpConferido: jest.fn(async (url: string, init: any) => mockCanal(url, init)),
}));
jest.mock('../config-da-integracao', () => ({
  mesclarNoConfigDaIntegracao: jest.fn(async (_db: any, _id: string, parcial: any) => parcial),
}));

import { OpenDeliveryService, pedidoDoToken } from './open-delivery.service';

describe('INT-R1-57 — o token do Delivery Direto pelo contrato publicado', () => {
  const integracao = (canalDaLoja = 'delivery_direto') => ({
    id: 'ig-1',
    tenantId: 't-1',
    unidadeId: null,
    canal: canalDaLoja,
    baseUrl: 'https://deliverydireto.exemplo/open-delivery-api/v1',
    clientId: 'cli-123',
    clientSecret: 'seg-456',
    token: null as string | null,
    config: {} as any,
  });
  beforeEach(() => {
    chamadas.length = 0;
    respostaDoToken = () => ({ status: 200, corpo: { access_token: 'tk-1', token_type: 'bearer', expires_in: 3600 } });
  });
  afterEach(() => jest.restoreAllMocks());

  it('o 1º ciclo sem token pede o token em JSON com os três campos e a consulta de pedidos sai com ele (antes: formulário → 415, nenhuma consulta)', async () => {
    const od: any = new OpenDeliveryService({} as any);
    od.logger = { error: () => undefined, warn: () => undefined };
    const ig = integracao();
    await expect(od.polling(ig)).resolves.toEqual([]);
    expect(chamadas.map((c) => `${c.metodo} ${c.url.split('/v1')[1]}`)).toEqual(['POST /oauth/token', 'GET /events:polling']);
    expect(chamadas[0].tipo).toBe('application/json');
    expect(JSON.parse(chamadas[0].corpo)).toEqual({ client_id: 'cli-123', client_secret: 'seg-456', grant_type: 'client_credentials' });
    expect(chamadas[1].auth).toBe('Bearer tk-1');
    expect(ig.token).toBe('tk-1');
  });

  it('dentro da validade o token é reusado; perto do fim (menos de 1 min) ele é RENOVADO, e a consulta segue com o novo', async () => {
    const od: any = new OpenDeliveryService({} as any);
    od.logger = { error: () => undefined, warn: () => undefined };
    const ig = integracao();
    const T0 = Date.parse('2026-12-04T12:00:00Z');
    const relogio = jest.spyOn(Date, 'now').mockReturnValue(T0);
    await od.polling(ig);
    relogio.mockReturnValue(T0 + 30 * 60_000); // 30 min depois: ainda vale (expira em 60 min)
    await od.polling(ig);
    expect(chamadas.filter((c) => c.url.endsWith('/oauth/token'))).toHaveLength(1);
    respostaDoToken = () => ({ status: 200, corpo: { access_token: 'tk-2', token_type: 'bearer', expires_in: 3600 } });
    relogio.mockReturnValue(T0 + 59.5 * 60_000); // a 30 s do fim: renova
    await od.polling(ig);
    const tokens = chamadas.filter((c) => c.url.endsWith('/oauth/token'));
    expect(tokens).toHaveLength(2);
    expect(tokens.every((c) => c.tipo === 'application/json')).toBe(true);
    expect(chamadas[chamadas.length - 1].auth).toBe('Bearer tk-2');
  });

  it('a resposta sem o access_token não vira token guardado (antes: guardava `undefined`) — a consulta não sai e o erro sobe', async () => {
    const od: any = new OpenDeliveryService({} as any);
    od.logger = { error: () => undefined, warn: () => undefined };
    respostaDoToken = () => ({ status: 200, corpo: { token_type: 'bearer', expires_in: 3600 } });
    const ig = integracao();
    await expect(od.polling(ig)).rejects.toThrow('sem token');
    expect(ig.token).toBeNull();
    expect(chamadas.filter((c) => c.url.endsWith('/events:polling'))).toHaveLength(0);
  });

  it('o canal genérico (`open_delivery`, fora da matriz) segue a spec oficial do Open Delivery: formulário', () => {
    expect(pedidoDoToken({ canal: 'open_delivery', clientId: 'a', clientSecret: 'b' })).toEqual({
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'client_id=a&client_secret=b&grant_type=client_credentials',
    });
    expect(pedidoDoToken({ canal: 'delivery_direto', clientId: 'a', clientSecret: 'b' })).toEqual({
      headers: { 'Content-Type': 'application/json' },
      body: '{"client_id":"a","client_secret":"b","grant_type":"client_credentials"}',
    });
  });
});
