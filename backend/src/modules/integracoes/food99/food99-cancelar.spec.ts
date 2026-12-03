import { Food99Service } from './food99.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CANCELAMENTO PELA LOJA NA 99 (Order API › Cancel Order, conferida no portal em 03/12/2026): o `reason_id` é da lista
// oficial e o 1080 ("Other reason") nunca vai com a descrição em branco ("Do not use 'Other reason' (ID: 1080) with a
// blank description"). O Regem mandava 1010 — que é "Item sold out" — em TODO cancelamento.
const enviados: Array<{ url: string; corpo: string }> = [];
jest.mock('../../../common/fetch-externo', () => ({
  fetchExterno: async (url: string, init: any) => {
    enviados.push({ url, corpo: String(init?.body ?? '') });
    return { json: async () => ({ errno: 0, errmsg: 'ok', data: true }) };
  },
}));

describe('o cancelamento pela loja na 99', () => {
  const svc = new Food99Service({} as any, {} as any, { emit: () => undefined } as any);
  (svc as any).authToken = async () => 'tk';
  const ig = { id: 'i', tenantId: 't', appShopId: 'loja', config: {} } as any;
  beforeEach(() => (enviados.length = 0));

  it('o padrão é o 1080 com o texto da tela (nunca mais o 1010, "item esgotado")', async () => {
    await (svc as any).cancelarApi(ig, '5764704252857487064', 1080, '  cliente desistiu  ');
    expect(enviados[0].url).toMatch(/\/v1\/order\/order\/cancel$/);
    expect(enviados[0].corpo).toBe('{"auth_token":"tk","order_id":5764704252857487064,"reason_id":1080,"reason":"cliente desistiu"}');
  });

  it('1080 sem texto leva a descrição padrão; outro código sem texto vai sem o campo', async () => {
    await (svc as any).cancelarApi(ig, '1', 1080, undefined);
    expect(JSON.parse(enviados[0].corpo.replace(/"order_id":\d+/, '"order_id":1'))).toMatchObject({ reason_id: 1080, reason: 'Cancelado pela loja no sistema' });
    await (svc as any).cancelarApi(ig, '1', 1030, '   ');
    expect(enviados[1].corpo).toBe('{"auth_token":"tk","order_id":1,"reason_id":1030}');
  });

  it('a blindagem cancela com o padrão (1080) quando ninguém escolhe o código', async () => {
    (svc as any).integracaoDoTenant = async () => ig;
    (svc as any).limparCancelPendente = async () => undefined;
    expect(await svc.cancelarComBlindagem('t', '77', 'loja sem entregador')).toBe(true);
    expect(enviados[0].corpo).toBe('{"auth_token":"tk","order_id":77,"reason_id":1080,"reason":"loja sem entregador"}');
  });
});
