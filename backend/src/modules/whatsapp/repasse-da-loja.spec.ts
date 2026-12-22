import { HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { repassarParaNuvem } from './repasse-da-loja';
import { conferirEmpresaDaLoja } from './whatsapp-da-loja.controller';
import { rotaDaCaixaDaLoja, rotaDaFilaDeImpressao } from '../../common/dispositivo-limite';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A CAIXA DE CONVERSAS DO WHATSAPP NO SERVIDOR DA LOJA (Fase 1 do robô): o servidor repassa para a nuvem com o token
// dele e a empresa/colaborador logado; sem a nuvem, a tela recebe um 503 legível; o erro da nuvem volta como veio.
describe('caixa de conversas no servidor da loja — repasse para a nuvem', () => {
  const antes = { api: process.env.CLOUD_API, token: process.env.SYNC_TOKEN };
  const USUARIO = { tenantId: '11111111-1111-1111-1111-111111111111', colaboradorId: '22222222-2222-2222-2222-222222222222' };
  beforeEach(() => {
    process.env.CLOUD_API = 'https://nuvem.exemplo/api/v1/';
    process.env.SYNC_TOKEN = 'token-do-servidor';
  });
  afterAll(() => {
    process.env.CLOUD_API = antes.api;
    process.env.SYNC_TOKEN = antes.token;
    if (antes.api === undefined) delete process.env.CLOUD_API;
    if (antes.token === undefined) delete process.env.SYNC_TOKEN;
  });

  function fetchFalso(status: number, corpo: unknown) {
    const chamadas: any[] = [];
    const f: any = async (url: string, init: any) => {
      chamadas.push({ url, init });
      return { ok: status >= 200 && status < 300, status, text: async () => (corpo === undefined ? '' : JSON.stringify(corpo)) };
    };
    return { f, chamadas };
  }

  it('manda o token do servidor, a empresa e o colaborador logado; monta o endereço com a query', async () => {
    const { f, chamadas } = fetchFalso(200, [{ telefone: '5521999998888' }]);
    const r = await repassarParaNuvem(
      { metodo: 'GET', caminho: 'mensagens', query: { jids: '5521999998888', jid: undefined }, usuario: USUARIO },
      f,
    );
    expect(r).toEqual([{ telefone: '5521999998888' }]);
    expect(chamadas[0].url).toBe('https://nuvem.exemplo/api/v1/whatsapp/da-loja/mensagens?jids=5521999998888');
    expect(chamadas[0].init.headers).toMatchObject({
      'x-sync-token': 'token-do-servidor',
      'x-regem-empresa': USUARIO.tenantId,
      'x-regem-usuario': USUARIO.colaboradorId,
    });
    expect(chamadas[0].init.body).toBeUndefined();
  });

  it('outra base (o prêmio de desculpas do Clube): o endereço e a mensagem sem a nuvem dizem o que é', async () => {
    const { f, chamadas } = fetchFalso(201, { premio: 'Frete grátis' });
    await repassarParaNuvem(
      { metodo: 'POST', base: 'clube/da-loja', caminho: 'desculpas/abc', corpo: { premioId: 'p1', perfil: 'gerente' }, usuario: USUARIO, oQue: 'o prêmio de desculpas' },
      f,
    );
    expect(chamadas[0].url).toBe('https://nuvem.exemplo/api/v1/clube/da-loja/desculpas/abc');
    expect(JSON.parse(chamadas[0].init.body)).toEqual({ premioId: 'p1', perfil: 'gerente' });
    const semRede: any = async () => {
      throw new Error('ECONNREFUSED');
    };
    const e: any = await repassarParaNuvem({ metodo: 'GET', base: 'clube/da-loja', caminho: 'desculpas/abc', usuario: USUARIO, oQue: 'o prêmio de desculpas' }, semRede).catch((x) => x);
    expect(e).toBeInstanceOf(ServiceUnavailableException);
    expect(e.message).toBe('Sem conexão com a nuvem agora — o prêmio de desculpas volta quando a internet voltar.');
  });

  it('POST leva o corpo em JSON', async () => {
    const { f, chamadas } = fetchFalso(201, { ok: true });
    await repassarParaNuvem({ metodo: 'POST', caminho: 'enviar', corpo: { numero: '21999998888', texto: 'oi' }, usuario: USUARIO }, f);
    expect(chamadas[0].init.method).toBe('POST');
    expect(JSON.parse(chamadas[0].init.body)).toEqual({ numero: '21999998888', texto: 'oi' });
    expect(chamadas[0].init.headers['content-type']).toBe('application/json');
  });

  it('erro da nuvem volta com o MESMO status e a mesma mensagem (a tela mostra o que a nuvem disse)', async () => {
    const { f } = fetchFalso(403, { statusCode: 403, message: 'Este servidor da loja está ligado a outra empresa' });
    const e: any = await repassarParaNuvem({ metodo: 'GET', caminho: 'conversas', usuario: USUARIO }, f).catch((x) => x);
    expect(e).toBeInstanceOf(HttpException);
    expect(e.getStatus()).toBe(403);
    expect(e.getResponse()).toMatchObject({ message: 'Este servidor da loja está ligado a outra empresa' });
  });

  it('sem internet: 503 com texto legível (o motivo vai para o log)', async () => {
    const f: any = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
    };
    const e: any = await repassarParaNuvem({ metodo: 'GET', caminho: 'conversas', usuario: USUARIO }, f).catch((x) => x);
    expect(e).toBeInstanceOf(ServiceUnavailableException);
    expect(String(e.message)).toContain('Sem conexão com a nuvem');
  });

  it('o prazo que vence NO MEIO do corpo (a mídia grande numa internet lenta): 503 com o motivo no log, nunca 200 vazio', async () => {
    const avisos: string[] = [];
    const espiao = jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => {
      avisos.push(String(m));
    });
    try {
      // Os cabeçalhos chegaram (200); a leitura do corpo é cortada pelo `AbortSignal.timeout` — como o undici faz.
      const f: any = async () => ({
        ok: true,
        status: 200,
        text: async () => {
          throw Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
        },
      });
      const e: any = await repassarParaNuvem({ metodo: 'GET', caminho: 'midia', usuario: USUARIO, prazoMs: 60_000 }, f).catch((x) => x);
      expect(e).toBeInstanceOf(ServiceUnavailableException);
      expect(String(e.message)).toContain('A resposta da nuvem não chegou inteira');
      expect(avisos.some((a) => a.includes('midia') && a.includes('não chegou inteira') && a.includes('TimeoutError'))).toBe(true);
    } finally {
      espiao.mockRestore();
    }
  });

  it('servidor sem CLOUD_API ou SYNC_TOKEN: 503 sem tentar a rede', async () => {
    delete process.env.SYNC_TOKEN;
    const { f, chamadas } = fetchFalso(200, []);
    await expect(repassarParaNuvem({ metodo: 'GET', caminho: 'conversas', usuario: USUARIO }, f)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(chamadas).toHaveLength(0);
  });
});

describe('caixa de conversas no servidor da loja — a nuvem', () => {
  const ctx: any = { tenantId: '11111111-1111-1111-1111-111111111111', unidadeId: null, equipamentoId: 'e', token: 't' };

  it('a empresa do colaborador logado tem de ser a do token do servidor', () => {
    expect(() => conferirEmpresaDaLoja(ctx, ctx.tenantId)).not.toThrow();
    expect(() => conferirEmpresaDaLoja(ctx, '33333333-3333-3333-3333-333333333333')).toThrow('outra empresa');
    expect(() => conferirEmpresaDaLoja(ctx, undefined)).toThrow();
    expect(() => conferirEmpresaDaLoja(undefined, ctx.tenantId)).toThrow();
  });

  it('as rotas da caixa saem do limite por IP da loja (ficam no limite por aparelho); as outras não', () => {
    expect(rotaDaCaixaDaLoja('/api/v1/whatsapp/da-loja/conversas')).toBe(true);
    expect(rotaDaCaixaDaLoja('/api/v1/whatsapp/da-loja/mensagens?jids=1')).toBe(true);
    expect(rotaDaCaixaDaLoja('/api/v1/whatsapp/conversas')).toBe(false);
    expect(rotaDaCaixaDaLoja('/api/v1/sync/pull')).toBe(false);
    expect(rotaDaFilaDeImpressao('/api/v1/whatsapp/da-loja/conversas')).toBe(false);
  });
});
