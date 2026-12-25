import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { ErroTokenDmsId } from '../../dms/integracao-dms';
import { DMS_ID_NAO_RESPONDEU, DmsIdService } from './dms-id.service';
import { ProblemaException, problemaDe } from './problema';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS CHAVES DO DMS ID (LIC-739): "não consegui conferir" não é "não vale". O Regem que acabou de subir e não conseguiu
// buscar as chaves respondia 401, quem chama tratava como credencial recusada e o totem parava de vender. Sem banco: a
// busca das chaves é de mentira, a assinatura é de verdade (ES384).

const RECURSO = 'https://api.regem.teste/api/v1/integracao';
const APLICATIVO = 'aplicativo-gogem-de-teste';
const ENV = ['DMS_ID_LIGADO', 'DMS_ID_EMISSOR', 'DMS_ID_RECURSO', 'DMS_ID_APLICATIVOS'] as const;
const original = Object.fromEntries(ENV.map((k) => [k, process.env[k]]));

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function parDeChaves(kid: string) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-384' });
  return { kid, privateKey, jwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig', alg: 'ES384' } };
}
const ANTIGA = parDeChaves('chave-antiga');
const NOVA = parDeChaves('chave-nova');

function token(emissor: string, chave: { kid: string; privateKey: KeyObject } = ANTIGA): string {
  const agora = Math.floor(new Date().getTime() / 1000); // o relógio de verdade: só o Date.now do teste se adianta
  const miolo = `${b64({ alg: 'ES384', typ: 'at+jwt', kid: chave.kid })}.${b64({
    iss: emissor, aud: RECURSO, sub: APLICATIVO, client_id: APLICATIVO, scope: 'totem.vendas.lancar', iat: agora, exp: agora + 3600, jti: randomUUID(),
  })}`;
  return `${miolo}.${sign('sha384', Buffer.from(miolo), { key: chave.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}

describe('DmsIdService — as chaves do DMS ID', () => {
  let buscas = 0;
  let dmsId: () => Promise<Response>;
  let emissor = '';
  let adiantado = 0;
  const avisos: string[] = [];

  const responde = (...chaves: Array<{ jwk: unknown }>) => async () =>
    new Response(JSON.stringify({ keys: chaves.map((c) => c.jwk) }), { status: 200, headers: { 'content-type': 'application/json' } });
  const fora = async (): Promise<Response> => {
    throw new TypeError('fetch failed');
  };
  const resultado = (svc: DmsIdService, t: string) =>
    svc.conferir(t).then(
      () => 'vale',
      (e: unknown) => (e instanceof ProblemaException ? `${e.getStatus()} ${e.tipo}` : e instanceof ErroTokenDmsId ? `401 (${e.motivo})` : `erro: ${String(e)}`),
    );

  beforeEach(() => {
    buscas = 0;
    adiantado = 0;
    avisos.length = 0;
    // Um emissor por teste: as chaves guardadas são do processo inteiro.
    emissor = `https://id-${randomUUID()}.teste/oidc`;
    Object.assign(process.env, { DMS_ID_LIGADO: 'true', DMS_ID_EMISSOR: emissor, DMS_ID_RECURSO: RECURSO, DMS_ID_APLICATIVOS: JSON.stringify({ gogem: APLICATIVO }) });
    jest.spyOn(globalThis, 'fetch').mockImplementation(async (endereco: any) => {
      expect(String(endereco)).toBe(`${emissor}/jwks`);
      buscas++;
      return dmsId();
    });
    const real = Date.now.bind(Date);
    jest.spyOn(Date, 'now').mockImplementation(() => real() + adiantado);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(() => {
    for (const k of ENV) {
      if (original[k] === undefined) delete process.env[k];
      else process.env[k] = original[k];
    }
  });

  it('a busca das chaves falhou (queda, 500, resposta sem chave): 503 com Retry-After e a frase, nunca 401', async () => {
    const svc = new DmsIdService();
    for (const falha of [fora, async () => new Response(JSON.stringify({ keys: [ANTIGA.jwk] }), { status: 500 }), async () => new Response('{"keys":[]}', { status: 200 }), async () => new Response('<html>', { status: 200 })]) {
      dmsId = falha;
      expect(await resultado(svc, token(emissor))).toBe('503 dms-id-indisponivel');
      adiantado += 3_001;
    }
    expect(buscas).toBe(4);
    expect(avisos).toHaveLength(4); // um aviso por busca que falhou, não por chamada
    const erro = await svc.conferir(token(emissor)).catch((e) => e);
    expect(erro.retryAfterSeg).toBe(5);
    // Na porta de integração a frase sai inteira (o 5xx comum é mascarado).
    expect(problemaDe(erro)).toMatchObject({ status: 503, corpo: { type: expect.stringMatching(/\/dms-id-indisponivel$/), title: 'DMS ID indisponível', detail: DMS_ID_NAO_RESPONDEU } });
  });

  it('chamadas juntas na subida: uma busca, e todas esperam por ela', async () => {
    dmsId = responde(ANTIGA);
    const svc = new DmsIdService();
    expect(await Promise.all(Array.from({ length: 5 }, () => resultado(svc, token(emissor))))).toEqual(Array(5).fill('vale'));
    expect(buscas).toBe(1);
  });

  it('volta sozinho: 3 s depois da falha busca de novo (não 30 s), e antes disso não martela', async () => {
    const svc = new DmsIdService();
    dmsId = fora;
    expect(await resultado(svc, token(emissor))).toBe('503 dms-id-indisponivel');
    dmsId = responde(ANTIGA);
    adiantado = 2_000;
    expect(await resultado(svc, token(emissor))).toBe('503 dms-id-indisponivel');
    expect(buscas).toBe(1);
    adiantado = 3_100;
    expect(await resultado(svc, token(emissor))).toBe('vale');
    expect(buscas).toBe(2);
  });

  it('o DMS ID respondeu e não publica a chave do token: 401, como sempre; token torto também, até com ele fora', async () => {
    const svc = new DmsIdService();
    dmsId = responde(ANTIGA);
    expect(await resultado(svc, token(emissor, NOVA))).toBe('401 (kid desconhecido)');
    dmsId = fora;
    adiantado = 700_000;
    expect(await resultado(svc, token(emissor, NOVA))).toBe('503 dms-id-indisponivel');
    expect(await resultado(svc, 'torto')).toBe('401 (não é JWS compacto)');
    expect(await resultado(svc, token('https://outro-emissor.teste/oidc'))).toBe('401 (outro emissor)');
  });

  it('com o DMS ID fora, o token da chave guardada segue valendo; o da chave que ele acabou de trocar espera (503)', async () => {
    const svc = new DmsIdService();
    dmsId = responde(ANTIGA);
    expect(await resultado(svc, token(emissor))).toBe('vale');
    dmsId = fora;
    adiantado = 700_000; // passou da validade de 10 minutos: busca de novo, e falha
    expect(await resultado(svc, token(emissor))).toBe('vale');
    expect(await resultado(svc, token(emissor, NOVA))).toBe('503 dms-id-indisponivel');
    adiantado += 5_000;
    expect(await resultado(svc, token(emissor))).toBe('vale'); // a chave lida não se joga fora
    dmsId = responde(NOVA);
    adiantado += 31_000;
    expect(await resultado(svc, token(emissor, NOVA))).toBe('vale');
    // Ele voltou a responder, e já não publica a antiga: agora é recusa mesmo.
    expect(await resultado(svc, token(emissor))).toBe('401 (kid desconhecido)');
  });

  it('na subida as chaves já vêm, e valem para o guarda do totem e para o da porta (cada um com o seu serviço)', async () => {
    dmsId = responde(ANTIGA);
    new DmsIdService().onApplicationBootstrap();
    expect(buscas).toBe(1);
    expect(await resultado(new DmsIdService(), token(emissor))).toBe('vale');
    expect(await resultado(new DmsIdService(), token(emissor))).toBe('vale');
    expect(buscas).toBe(1);
  });

  it('com a via desligada, a subida não busca nada', () => {
    process.env.DMS_ID_LIGADO = 'false';
    new DmsIdService().onApplicationBootstrap();
    expect(buscas).toBe(0);
  });
});
