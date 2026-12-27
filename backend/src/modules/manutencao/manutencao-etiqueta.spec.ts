/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo, createServer as porta } from 'node:net';
import { type Transporte, transportePadrao } from '../edge/chamada-a-nuvem';
import { LEITURAS_DA_ETIQUETA_POR_DIA, ManutencaoEtiquetaService } from './manutencao-etiqueta.service';

const multer = require('multer');

const EMPRESA = '00000000-0000-4000-8000-0000000000a1';
const LOJA = '00000000-0000-4000-8000-0000000000b1';
const CREDENCIAL = 'credencial-inventada-do-servidor';
const GUARDADA = `http://localhost/publico/midia/${EMPRESA}/etiqueta.png`;

/** Uma foto grande o bastante para sair em vários pedaços, com todos os bytes possíveis (o texto torto estragaria os acima de 127). */
const FOTO = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7 + (i >> 8)) % 256));
const arquivo = () => ({ buffer: FOTO, mimetype: 'image/png', originalname: 'etiqueta.png', size: FOTO.length }) as any;
const LIDA = { marcaModelo: 'Exemplar MX-400', serie: 'A1B2-77', btu: 12_000 };

type Chegou = { caminho?: string; metodo?: string; cabecalhos: IncomingMessage['headers']; campo?: string; tipo?: string; bytes?: Buffer };

const montar = (graph?: any, agentes?: any) => {
  const db = { execute: async () => ({ rows: [{ id: LOJA, nome: 'Loja Centro', fuso: 'America/Sao_Paulo' }] }) };
  const midia = { upload: jest.fn(async () => ({ url: GUARDADA, mime: 'image/png' })) };
  const s = new ManutencaoEtiquetaService(db as any, midia as any, graph, agentes);
  const avisos: string[] = [];
  jest.spyOn((s as any).log, 'warn').mockImplementation((m: any) => void avisos.push(String(m)));
  return { s, midia, avisos };
};
const ler = (s: ManutencaoEtiquetaService, categoria = 'gerente') => s.ler({ tenantId: EMPRESA, sub: LOJA, categoria } as any, LOJA, arquivo());

const antes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
afterAll(() => {
  for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

describe('a foto da etiqueta, do servidor da loja à nuvem', () => {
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
    const m = montar(graph);
    (m.s as any).transporteDaNuvem = transporte;
    return m.s;
  };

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
  });
  beforeEach(() => {
    process.env.EDGE_MODE = 'true';
    process.env.CLOUD_API = `${base}/`;
    process.env.SYNC_TOKEN = CREDENCIAL;
    chegou = [];
    abertas = [];
    responder = (res) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...LIDA, motivo: 'lida' }));
  });
  afterEach(() => {
    expect([graph.ligacaoParaFoto.mock.calls.length, graph.analisar.mock.calls.length]).toEqual([0, 0]);
    jest.restoreAllMocks();
  });

  it('a primeira abertura recusada não perde a foto: a segunda leva o arquivo inteiro, com a credencial e a empresa', async () => {
    expect(await ler(servico(rede(1)))).toEqual({ etiquetaRef: GUARDADA, ...LIDA, motivo: 'lida', texto: 'Li a etiqueta. Confira antes de guardar.' });
    expect(abertas).toHaveLength(2);
    expect(chegou).toHaveLength(1);
    const [um] = chegou;
    expect(um).toMatchObject({ caminho: '/api/v1/manutencao/aparelhos/etiqueta/da-loja', metodo: 'POST', campo: 'file', tipo: 'image/png' });
    expect(um.cabecalhos['content-type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(um.cabecalhos).toMatchObject({ 'x-sync-token': CREDENCIAL, 'x-regem-empresa': EMPRESA });
    expect(um.bytes).toHaveLength(FOTO.length);
    expect(Buffer.compare(um.bytes!, FOTO)).toBe(0);
  });

  it('sem internet, tenta três vezes e devolve a foto sem os dados: a pessoa escreve', async () => {
    expect(await ler(servico(rede(9)))).toEqual({
      etiquetaRef: GUARDADA,
      marcaModelo: null,
      serie: null,
      btu: null,
      motivo: 'sem_leitura',
      texto: 'Não consegui ler agora. A foto fica guardada: escreva a marca e o modelo.',
    });
    expect(abertas).toHaveLength(3);
    expect(chegou).toHaveLength(0);
  });

  it('o pedido que saiu e ficou sem resposta não se repete', async () => {
    responder = (_res, req) => void req.socket.destroy();
    expect(await ler(servico(rede(0)))).toMatchObject({ marcaModelo: null, motivo: 'sem_leitura' });
    expect(chegou).toHaveLength(1);
  });

  it('a nuvem que demora solta a pessoa no prazo', async () => {
    responder = () => undefined;
    const s = servico(rede(0));
    s.prazos = { ...s.prazos, nuvemMs: 300 };
    const t = performance.now();
    expect(await ler(s)).toMatchObject({ marcaModelo: null, motivo: 'demorou', texto: expect.stringContaining('A foto fica guardada') });
    expect(performance.now() - t).toBeLessThan(3_000);
  });

  it('a recusa da nuvem e a resposta torta valem como foto sem dados; o campo torto sai sozinho', async () => {
    const vazio = { marcaModelo: null, serie: null, btu: null };
    for (const [status, corpo, espera] of [
      [401, { message: 'credencial recusada' }, { ...vazio, motivo: 'sem_leitura' }],
      [500, {}, { ...vazio, motivo: 'sem_leitura' }],
      [200, null, { ...vazio, motivo: 'sem_leitura' }],
      [200, { ...LIDA, motivo: 'outra coisa' }, { ...vazio, motivo: 'sem_leitura' }],
      [200, { ...vazio, motivo: 'sem_dados' }, { ...vazio, motivo: 'sem_dados' }],
      [200, { marcaModelo: ['x'], serie: 'S'.repeat(61), btu: '12000', motivo: 'lida' }, { ...vazio, motivo: 'sem_dados' }],
      [200, { ...LIDA, btu: 12_000.5, motivo: 'lida' }, { ...LIDA, btu: null, motivo: 'lida' }],
    ] as const) {
      responder = (res) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo));
      expect({ corpo, ...(await ler(servico(rede(0)))) }).toMatchObject({ corpo, etiquetaRef: GUARDADA, ...espera });
    }
  });

  it('servidor sem a credencial da nuvem nem tenta, e a equipe não chega a mandar a foto', async () => {
    delete process.env.SYNC_TOKEN;
    expect(await ler(servico(rede(0)))).toMatchObject({ marcaModelo: null, motivo: 'sem_leitura' });
    process.env.SYNC_TOKEN = CREDENCIAL;
    const { s, midia } = montar(graph);
    (s as any).transporteDaNuvem = rede(0);
    await expect(ler(s, 'execucao')).rejects.toMatchObject({ response: { code: 'SEM_ACESSO' } });
    expect(midia.upload).not.toHaveBeenCalled();
    expect(abertas).toHaveLength(0);
  });
});

describe('a leitura, na nuvem', () => {
  beforeEach(() => {
    for (const k of ['EDGE_MODE', 'CLOUD_API', 'SYNC_TOKEN']) delete process.env[k];
  });
  afterEach(() => jest.restoreAllMocks());

  const LIGACAO = { chave: 'inventada' };
  const etiqueta = { resultados: [{ transcricao: 'Marca: Exemplar\nModelo: MX-400\nNº de série: A1B2-77\n12.000 BTU/h' }] };
  /** O DMS Graph de faz de conta: passa a resposta pela mesma conferência que o de verdade usa. */
  const leitor = (resposta: unknown = etiqueta) => ({
    ligacaoParaFoto: jest.fn(async () => LIGACAO as any),
    analisar: jest.fn(async (_t: any, _l: any, _f: any, _ms: any, conferir: (d: unknown) => unknown, opcoes: any) => {
      if (typeof resposta === 'string') {
        opcoes.aoFalhar(resposta);
        return null;
      }
      return conferir(resposta);
    }),
  });

  it('a loja que manda a foto recebe só os campos; quem está na nuvem recebe a foto guardada junto', async () => {
    const g = leitor();
    const { s, midia } = montar(g);
    expect(await s.paraALoja({ tenantId: EMPRESA, unidadeId: LOJA }, arquivo())).toEqual({ ...LIDA, motivo: 'lida' });
    expect(midia.upload).not.toHaveBeenCalled();
    expect(await ler(s)).toEqual({ etiquetaRef: GUARDADA, ...LIDA, motivo: 'lida', texto: 'Li a etiqueta. Confira antes de guardar.' });
    expect(g.analisar.mock.calls.map(([t, l, f, ms, , o]) => [t, l, f.mime, ms, o.prefixoDaChave])).toEqual(
      Array.from({ length: 2 }, () => [EMPRESA, LIGACAO, 'image/png', 10_000, 'regem-graph-etiqueta']),
    );
    expect(await s.paraALoja({ tenantId: EMPRESA, unidadeId: LOJA }, undefined)).toMatchObject({ motivo: 'sem_leitura' });
  });

  it('sem a ligação com o Graph, com o leitor parado ou com a leitura demorando, a foto fica e a pessoa escreve', async () => {
    const semLigacao = leitor();
    semLigacao.ligacaoParaFoto.mockResolvedValue(null);
    expect(await ler(montar(semLigacao).s)).toMatchObject({ etiquetaRef: GUARDADA, marcaModelo: null, motivo: 'sem_leitura' });
    expect(semLigacao.analisar).not.toHaveBeenCalled();
    expect(await ler(montar().s)).toMatchObject({ motivo: 'sem_leitura' });

    const parado = leitor();
    const agentes = { parado: jest.fn(async () => ({ motivo: 'pausa' })), emNome: jest.fn() };
    expect(await ler(montar(parado, agentes).s)).toMatchObject({ motivo: 'sem_leitura' });
    expect([parado.analisar.mock.calls.length, agentes.emNome.mock.calls.length]).toEqual([0, 0]);

    expect(await ler(montar(leitor('demora')).s)).toMatchObject({ motivo: 'demorou' });
    expect(await ler(montar(leitor('recusa')).s)).toMatchObject({ motivo: 'sem_leitura' });
    expect(await ler(montar(leitor({ resultados: [{ transcricao: 'USO DOMÉSTICO' }] })).s)).toMatchObject({ motivo: 'sem_dados' });
  });

  it('a leitura entra em nome do leitor de fotos, e o teto do dia vem antes do gasto', async () => {
    const g = leitor();
    const agentes = { parado: jest.fn(async () => null), emNome: jest.fn((_a: any, _onde: any, fazer: () => unknown) => fazer()) };
    const { s, avisos } = montar(g, agentes);
    for (let i = 0; i < LEITURAS_DA_ETIQUETA_POR_DIA; i++) expect((await s.paraALoja({ tenantId: EMPRESA, unidadeId: LOJA }, arquivo())).motivo).toBe('lida');
    expect(await ler(s)).toMatchObject({ etiquetaRef: GUARDADA, motivo: 'sem_leitura' });
    expect(g.analisar).toHaveBeenCalledTimes(LEITURAS_DA_ETIQUETA_POR_DIA);
    expect(agentes.emNome).toHaveBeenCalledTimes(LEITURAS_DA_ETIQUETA_POR_DIA);
    expect(avisos).toHaveLength(1);
    // O teto é de cada empresa.
    expect((await s.paraALoja({ tenantId: LOJA, unidadeId: null }, arquivo())).motivo).toBe('lida');
  });
});
