/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo, createServer as porta } from 'node:net';
import { type Transporte, transportePadrao } from '../edge/chamada-a-nuvem';
import { CozinhaVisorService } from './cozinha-visor.service';

const multer = require('multer');

const EMPRESA = '00000000-0000-4000-8000-0000000000a1';
const LOJA = '00000000-0000-4000-8000-0000000000b1';
const CREDENCIAL = 'credencial-inventada-do-servidor';

/** Uma foto grande o bastante para sair em vários pedaços, com todos os bytes possíveis (o texto torto estragaria os acima de 127). */
const FOTO = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7 + (i >> 8)) % 256));

type Chegou = { caminho?: string; metodo?: string; cabecalhos: IncomingMessage['headers']; campo?: string; tipo?: string; bytes?: Buffer };

describe('a foto do visor, do servidor da loja à nuvem', () => {
  const antes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
  let nuvem: Server;
  let base = '';
  let fechada = 0;
  let chegou: Chegou[] = [];
  let responder: (res: ServerResponse, req: IncomingMessage) => void;
  let abertas: string[] = [];

  /** Leva o pedido pelo `fetch` de verdade; `recusas` = quantas vezes, no começo, a porta não atende. */
  const rede = (recusas: number): Transporte => (url, pedido) => {
    const atende = abertas.length >= recusas;
    const destino = atende ? url : url.replace(new URL(url).host, `127.0.0.1:${fechada}`);
    abertas.push(destino);
    return transportePadrao(destino, pedido);
  };

  /** O leitor é da nuvem: no servidor da loja, ninguém chama o DMS Graph por conta própria. */
  const graph = { ligacaoParaFoto: jest.fn(), analisar: jest.fn() };

  const servico = (transporte?: Transporte) => {
    const db = { execute: async () => ({ rows: [{ id: LOJA, nome: 'Loja Centro', fuso: 'America/Sao_Paulo' }] }) };
    const midia = { upload: async () => ({ url: `http://localhost/publico/midia/${EMPRESA}/visor.png`, mime: 'image/png' }) };
    const s = new CozinhaVisorService(db as any, midia as any, graph as any);
    (s as any).transporteDaNuvem = transporte;
    jest.spyOn((s as any).log, 'warn').mockImplementation(() => undefined);
    return s;
  };
  const ler = (s: CozinhaVisorService) =>
    s.ler({ tenantId: EMPRESA, sub: LOJA, categoria: 'execucao' } as any, LOJA, { buffer: FOTO, mimetype: 'image/png', originalname: 'visor.png', size: FOTO.length } as any);

  beforeAll(async () => {
    nuvem = createServer((req, res) => {
      const um: Chegou = { caminho: req.url, metodo: req.method, cabecalhos: req.headers };
      chegou.push(um);
      multer({ defParamCharset: 'utf8' }).single('file')(req, res, () => {
        const f = (req as any).file;
        Object.assign(um, { campo: f?.fieldname, tipo: f?.mimetype, bytes: f?.buffer });
        responder(res, req);
      });
    });
    await new Promise<void>((ok) => nuvem.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(nuvem.address() as AddressInfo).port}/api/v1`;
    // Uma porta que existiu e fechou: a conexão é recusada na hora.
    const some = porta();
    await new Promise<void>((ok) => some.listen(0, '127.0.0.1', ok));
    fechada = (some.address() as AddressInfo).port;
    await new Promise<void>((ok) => some.close(() => ok()));
  });
  afterAll(async () => {
    nuvem.closeAllConnections();
    await new Promise<void>((ok) => nuvem.close(() => ok()));
    for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  });
  beforeEach(() => {
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = `${base}/`;
    process.env.SYNC_TOKEN = CREDENCIAL;
    chegou = [];
    abertas = [];
    responder = (res) => res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ lido: 3.8, motivo: 'lida' }));
  });
  afterEach(() => {
    expect([graph.ligacaoParaFoto.mock.calls.length, graph.analisar.mock.calls.length]).toEqual([0, 0]);
    jest.restoreAllMocks();
  });

  it('a primeira abertura recusada não perde a foto: a segunda leva o arquivo inteiro, com a credencial e a empresa', async () => {
    expect(await ler(servico(rede(1)))).toEqual({ fotoRef: `http://localhost/publico/midia/${EMPRESA}/visor.png`, lido: 3.8, motivo: 'lida', texto: 'Li 3,8 °C. É isso?' });
    expect(abertas).toHaveLength(2);
    expect(chegou).toHaveLength(1);
    const [um] = chegou;
    expect(um).toMatchObject({ caminho: '/api/v1/cozinha/visor/da-loja', metodo: 'POST', campo: 'file', tipo: 'image/png' });
    expect(um.cabecalhos['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(um.cabecalhos).toMatchObject({ 'x-sync-token': CREDENCIAL, 'x-regem-empresa': EMPRESA });
    expect(um.bytes).toHaveLength(FOTO.length);
    expect(Buffer.compare(um.bytes!, FOTO)).toBe(0);
  });

  it('sem internet, tenta três vezes e devolve a foto sem número: a pessoa escreve', async () => {
    expect(await ler(servico(rede(9)))).toMatchObject({ lido: null, motivo: 'sem_leitura', fotoRef: expect.any(String) });
    expect(abertas).toHaveLength(3);
    expect(chegou).toHaveLength(0);
  });

  it('o pedido que saiu e ficou sem resposta não se repete', async () => {
    responder = (_res, req) => void req.socket.destroy();
    expect(await ler(servico(rede(0)))).toMatchObject({ lido: null, motivo: 'sem_leitura' });
    expect(chegou).toHaveLength(1);
  });

  it('a nuvem que demora solta a pessoa no prazo', async () => {
    responder = () => undefined;
    const s = servico(rede(0));
    s.prazos = { ...s.prazos, nuvemMs: 300 };
    const t = performance.now();
    expect(await ler(s)).toMatchObject({ lido: null, motivo: 'demorou' });
    expect(performance.now() - t).toBeLessThan(3_000);
  });

  it('a recusa da nuvem e a resposta torta valem como foto sem número', async () => {
    const dizer = (status: number, corpo: unknown) => (responder = (res) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo)));
    for (const [status, corpo, motivo] of [
      [401, { message: 'credencial recusada' }, 'sem_leitura'],
      [500, {}, 'sem_leitura'],
      [201, { lido: 900, motivo: 'lida' }, 'sem_leitura'],
      [201, { lido: '3,8', motivo: 'lida' }, 'sem_leitura'],
      [201, { lido: null, motivo: 'sem_numero' }, 'sem_numero'],
      [201, { lido: null, motivo: 'outra coisa' }, 'sem_leitura'],
    ] as const) {
      dizer(status, corpo);
      expect({ corpo, ...(await ler(servico(rede(0)))) }).toMatchObject({ corpo, lido: null, motivo });
    }
  });

  it('servidor sem a credencial da nuvem nem tenta', async () => {
    delete process.env.SYNC_TOKEN;
    expect(await ler(servico(rede(0)))).toMatchObject({ lido: null, motivo: 'sem_leitura' });
    expect(abertas).toHaveLength(0);
  });
});
