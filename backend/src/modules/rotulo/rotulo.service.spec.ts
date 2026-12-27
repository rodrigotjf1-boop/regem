/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-require-imports */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo, createServer as porta } from 'node:net';
import { type Transporte, transportePadrao } from '../edge/chamada-a-nuvem';
import { LEITURAS_DO_ROTULO_POR_DIA, RotuloService } from './rotulo.service';

const multer = require('multer');

const EMPRESA = '00000000-0000-4000-8000-0000000000c1';
const LOJA = '00000000-0000-4000-8000-0000000000d1';
const CREDENCIAL = 'credencial-inventada-do-servidor';

/** Um JPEG de mentira: a assinatura do começo e todos os bytes possíveis (o texto torto estragaria os acima de 127). */
const FOTO = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 7 + (i >> 8)) % 256))]);
const arquivo = (buffer: Buffer, mimetype = 'image/jpeg') => ({ buffer, mimetype, originalname: 'rótulo.jpg', size: buffer.length }) as any;

const ROTULO = 'INGREDIENTES: farinha de trigo, gergelim. ALÉRGICOS: CONTÉM TRIGO. PODE CONTER LEITE. CONTÉM GLÚTEN';
const PROPOSTA = {
  contem: ['Trigo'],
  podeConter: ['Leite'],
  gluten: 'sim',
  lactose: null,
  alcool: null,
  frases: ['Na lista de ingredientes: farinha de trigo', 'CONTÉM TRIGO', 'PODE CONTER LEITE', 'CONTÉM GLÚTEN'],
};
const LIDA = 'Li o rótulo. Confira com ele na mão antes de guardar.';

/** O leitor de fotos de mentira: devolve o texto combinado pela tradução de verdade. */
const leitor = (p: { texto?: string; ligado?: boolean; falha?: string; dados?: unknown } = {}) => ({
  ligacaoParaFoto: jest.fn(async () => (p.ligado === false ? null : { id: 'ligacao', segredo: 'x' })),
  analisar: jest.fn(async (_t: string, _l: unknown, _f: unknown, _ms: number, traduzir: (d: unknown) => unknown, o: { aoFalhar?: (m: string) => void }) => {
    if (p.falha) return o.aoFalhar?.(p.falha), null;
    return traduzir(p.dados ?? { resultados: [{ transcricao: p.texto ?? ROTULO, secoes: [] }] });
  }),
});

const antes = { EDGE_MODE: process.env.EDGE_MODE, CLOUD_API: process.env.CLOUD_API, SYNC_TOKEN: process.env.SYNC_TOKEN };
afterAll(() => {
  for (const [k, v] of Object.entries(antes)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});
const calado = (s: RotuloService) => (jest.spyOn((s as any).log, 'warn').mockImplementation(() => undefined), s);
afterEach(() => jest.restoreAllMocks());

describe('na nuvem', () => {
  beforeEach(() => void delete process.env.EDGE_MODE);
  const servico = (graph: any, agentes?: any) => calado(new RotuloService(graph, agentes));

  it('a leitura propõe o que estava escrito, com a chave própria', async () => {
    const graph = leitor();
    expect(await servico(graph).ler(EMPRESA, LOJA, arquivo(FOTO))).toEqual({ lido: PROPOSTA, motivo: 'lida', texto: LIDA });
    const [empresa, , foto, , , opcoes] = graph.analisar.mock.calls[0];
    expect([empresa, foto, opcoes]).toEqual([EMPRESA, { buffer: FOTO, mime: 'image/jpeg' }, expect.objectContaining({ prefixoDaChave: 'regem-graph-rotulo' })]);
  });

  it('sem proposta, a tela diz por quê, e nunca que o alimento "não contém"', async () => {
    const casos: [any, string][] = [
      [leitor({ texto: 'Pão brioche 500 g' }), 'sem_aviso'],
      [leitor({ falha: 'demora' }), 'demorou'],
      [leitor({ falha: 'franquia-esgotada' }), 'sem_leitura'],
      [leitor({ dados: { outra: 'coisa' } }), 'sem_leitura'],
      [leitor({ ligado: false }), 'sem_leitura'],
      [undefined, 'sem_leitura'],
    ];
    for (const [graph, motivo] of casos) {
      const r = await servico(graph).ler(EMPRESA, null, arquivo(FOTO));
      expect(r).toMatchObject({ lido: null, motivo });
      expect(r.texto).toMatch(/arque com o rótulo na mão/);
      expect(r.texto).not.toMatch(/não contém|livre|seguro/i);
    }
  });

  it('o que não é foto não sai daqui: o tipo é o dos bytes, não o nome nem o que o navegador diz', async () => {
    const graph = leitor();
    const s = servico(graph);
    for (const f of [undefined, arquivo(Buffer.from('%PDF-1.7 rótulo')), arquivo(Buffer.from('<svg onload=x>')), arquivo(Buffer.alloc(0))])
      await expect(s.ler(EMPRESA, LOJA, f)).rejects.toMatchObject({ status: 400, response: { code: 'ROTULO_SEM_FOTO' } });
    expect(graph.analisar).not.toHaveBeenCalled();
  });

  it('com o leitor de fotos parado, ou depois do teto do dia, nada é gasto', async () => {
    const graph = leitor();
    const parado = { parado: jest.fn(async () => true), emNome: jest.fn((_a: unknown, _o: unknown, f: () => unknown) => f()) };
    expect(await servico(graph, parado).ler(EMPRESA, LOJA, arquivo(FOTO))).toMatchObject({ motivo: 'sem_leitura' });
    expect(graph.analisar).not.toHaveBeenCalled();

    const ligado = { ...parado, parado: jest.fn(async () => false) };
    const s = servico(graph, ligado);
    (s as any).hoje.set(EMPRESA, { dia: require('../../common/data').hojeISO(), lidas: LEITURAS_DO_ROTULO_POR_DIA - 1 });
    expect(await s.ler(EMPRESA, LOJA, arquivo(FOTO))).toMatchObject({ motivo: 'lida' });
    expect(await s.ler(EMPRESA, LOJA, arquivo(FOTO))).toMatchObject({ motivo: 'sem_leitura' });
    // O teto é de cada empresa.
    expect(await s.ler('00000000-0000-4000-8000-0000000000c2', LOJA, arquivo(FOTO))).toMatchObject({ motivo: 'lida' });
    expect([graph.analisar.mock.calls.length, ligado.emNome.mock.calls.length]).toEqual([2, 2]);
  });
});

describe('do servidor da loja à nuvem', () => {
  let nuvem: Server;
  let base = '';
  let fechada = 0;
  let chegou: { caminho?: string; metodo?: string; cabecalhos: IncomingMessage['headers']; campo?: string; bytes?: Buffer }[] = [];
  let responder: (res: ServerResponse, req: IncomingMessage) => void | Promise<void>;
  let abertas: string[] = [];
  /** Do lado da loja, ninguém chama o leitor por conta própria. */
  const daLoja = leitor();
  const daNuvem = leitor();

  const rede = (recusas: number): Transporte => (url, pedido) => {
    const destino = abertas.length >= recusas ? url : url.replace(new URL(url).host, `127.0.0.1:${fechada}`);
    abertas.push(destino);
    return transportePadrao(destino, pedido);
  };
  const servico = (recusas = 0) => {
    const s = calado(new RotuloService(daLoja as any));
    (s as any).transporteDaNuvem = rede(recusas);
    return s;
  };
  const dizer = (status: number, corpo: unknown) => (responder = (res) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(corpo)));

  beforeAll(async () => {
    nuvem = createServer((req, res) => {
      const um: (typeof chegou)[number] = { caminho: req.url, metodo: req.method, cabecalhos: req.headers };
      chegou.push(um);
      multer({ defParamCharset: 'utf8' }).single('file')(req, res, () => {
        const f = (req as any).file;
        Object.assign(um, { campo: f?.fieldname, bytes: f?.buffer });
        void responder(res, req);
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
  });
  afterEach(() => expect([daLoja.ligacaoParaFoto.mock.calls.length, daLoja.analisar.mock.calls.length]).toEqual([0, 0]));

  it('a foto chega inteira, com a credencial e a empresa, e a proposta que volta é a que a nuvem leu', async () => {
    // Do outro lado, o serviço de verdade no papel da nuvem.
    const la = calado(new RotuloService(daNuvem as any));
    responder = async (res) => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(await la.paraALoja({ tenantId: EMPRESA, unidadeId: LOJA }, arquivo(chegou[0].bytes!))));
    // A primeira abertura recusada não perde a foto.
    expect(await servico(1).ler(EMPRESA, LOJA, arquivo(FOTO))).toEqual({ lido: PROPOSTA, motivo: 'lida', texto: LIDA });
    expect([abertas.length, chegou.length]).toEqual([2, 1]);
    expect(chegou[0]).toMatchObject({ caminho: '/api/v1/rotulos/foto/da-loja', metodo: 'POST', campo: 'file' });
    expect(chegou[0].cabecalhos).toMatchObject({ 'x-sync-token': CREDENCIAL, 'x-regem-empresa': EMPRESA });
    expect(Buffer.compare(chegou[0].bytes!, FOTO)).toBe(0);
    // Na nuvem, o arquivo que não é foto nem abre a leitura.
    expect(await la.paraALoja({ tenantId: EMPRESA, unidadeId: LOJA }, arquivo(Buffer.from('nada')))).toEqual({ lido: null, motivo: 'sem_leitura' });
    expect(daNuvem.analisar).toHaveBeenCalledTimes(1);
  });

  it('sem internet, com a nuvem que cai no meio, com a recusa ou com a resposta torta: a pessoa marca à mão', async () => {
    expect(await servico(9).ler(EMPRESA, LOJA, arquivo(FOTO))).toMatchObject({ lido: null, motivo: 'sem_leitura' });
    expect([abertas.length, chegou.length]).toEqual([3, 0]);

    // O pedido que saiu e ficou sem resposta não se repete.
    abertas = [];
    responder = (_res, req) => void req.socket.destroy();
    expect(await servico().ler(EMPRESA, LOJA, arquivo(FOTO))).toMatchObject({ lido: null, motivo: 'sem_leitura' });
    expect(chegou).toHaveLength(1);

    for (const [status, corpo, motivo] of [
      [401, {}, 'sem_leitura'],
      [500, {}, 'sem_leitura'],
      [200, null, 'sem_leitura'],
      [200, { lido: 'CONTÉM TRIGO', motivo: 'lida' }, 'sem_leitura'],
      [200, { lido: { ...PROPOSTA, frases: [] }, motivo: 'lida' }, 'sem_leitura'],
      [200, { lido: null, motivo: 'sem_aviso' }, 'sem_aviso'],
      [200, { lido: null, motivo: 'toString' }, 'sem_leitura'],
    ] as const) {
      dizer(status, corpo);
      expect({ corpo, ...(await servico().ler(EMPRESA, LOJA, arquivo(FOTO))) }).toMatchObject({ corpo, lido: null, motivo });
    }

    delete process.env.SYNC_TOKEN;
    abertas = [];
    expect(await servico().ler(EMPRESA, LOJA, arquivo(FOTO))).toMatchObject({ lido: null, motivo: 'sem_leitura' });
    expect(abertas).toHaveLength(0);
  });

  it('a nuvem que demora solta a pessoa no prazo', async () => {
    responder = () => undefined;
    const s = servico();
    s.prazos = { ...s.prazos, nuvemMs: 300 };
    const t = performance.now();
    expect(await s.ler(EMPRESA, LOJA, arquivo(FOTO))).toMatchObject({ lido: null, motivo: 'demorou' });
    expect(performance.now() - t).toBeLessThan(3_000);
  });
});
