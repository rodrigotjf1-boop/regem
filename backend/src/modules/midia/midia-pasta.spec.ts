import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { MidiaService } from './midia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A pasta com caminho FIXO da mídia (o cardápio em imagem, 11/12/2026): só `<empresa>/<assunto>/<id>/` e nome `.png` de
// letras simples (nada de ".." nem barra), só PNG de verdade, só na nuvem; listar devolve só os nomes válidos com a data e
// LANÇA quando não leu (nunca vira "pasta vazia"); apagar manda só os nomes válidos e o 404 conta como apagado.

const TENANT = '11111111-2222-3333-4444-555555555555';
const ID = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const PASTA = `${TENANT}/cardapio-em-imagem/${ID}`;
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);

describe('MidiaService — a pasta de caminho fixo', () => {
  const antes = { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_KEY, edge: process.env.EDGE_MODE, bucket: process.env.SUPABASE_BUCKET };
  const fetchOriginal = global.fetch;
  const svc = new MidiaService();
  let pedidos: { url: string; init: any }[] = [];

  const respondendo = (status: number, corpo: any = '') => {
    pedidos = [];
    global.fetch = (async (url: string, init: any) => {
      pedidos.push({ url, init });
      return new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status });
    }) as any;
  };

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://x.supabase.co/';
    process.env.SUPABASE_SERVICE_KEY = 'chave-de-teste';
    delete process.env.SUPABASE_BUCKET;
    delete process.env.EDGE_MODE;
  });
  afterAll(() => {
    global.fetch = fetchOriginal;
    for (const [k, v] of [['SUPABASE_URL', antes.url], ['SUPABASE_SERVICE_KEY', antes.key], ['EDGE_MODE', antes.edge], ['SUPABASE_BUCKET', antes.bucket]] as const) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('sobe o PNG com o nome dado, por cima, e devolve o endereço público', async () => {
    respondendo(200, '{}');
    const url = await svc.subirNaPasta(PASTA, '0123456789abcdef-1-de-2.png', PNG);
    expect(url).toBe(`https://x.supabase.co/storage/v1/object/public/midia/${PASTA}/0123456789abcdef-1-de-2.png`);
    expect(pedidos).toHaveLength(1);
    expect(pedidos[0].url).toBe(`https://x.supabase.co/storage/v1/object/midia/${PASTA}/0123456789abcdef-1-de-2.png`);
    expect(pedidos[0].init.headers['x-upsert']).toBe('true');
    expect(pedidos[0].init.headers['Content-Type']).toBe('image/png');
  });

  it('recusa pasta e nome fora do formato, o que não é PNG, e o servidor da loja — sem chamar o armazenamento', async () => {
    respondendo(200, '{}');
    for (const pasta of [`${TENANT}/../${ID}`, `${TENANT}/cardapio-em-imagem/${ID}/x`, `../${PASTA}`, 'qualquer', `${TENANT}/CARDAPIO/${ID}`]) {
      await expect(svc.subirNaPasta(pasta, 'a.png', PNG)).rejects.toBeInstanceOf(BadRequestException);
    }
    for (const nome of ['../a.png', 'a/b.png', 'a.jpg', 'A.png', '.png']) {
      await expect(svc.subirNaPasta(PASTA, nome, PNG)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(svc.subirNaPasta(PASTA, 'a.png', Buffer.from('não é imagem'))).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.subirNaPasta(PASTA, 'a.png', Buffer.alloc(0))).rejects.toBeInstanceOf(BadRequestException);
    process.env.EDGE_MODE = 'true';
    await expect(svc.subirNaPasta(PASTA, 'a.png', PNG)).rejects.toBeInstanceOf(ServiceUnavailableException);
    delete process.env.EDGE_MODE;
    delete process.env.SUPABASE_SERVICE_KEY;
    await expect(svc.listarPasta(PASTA)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(pedidos).toHaveLength(0);
  });

  it('a recusa do armazenamento ao subir vira erro (nunca um endereço que não existe)', async () => {
    respondendo(403, 'sem permissão');
    await expect(svc.subirNaPasta(PASTA, 'a.png', PNG)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('listar: só os nomes válidos, com a data da última gravação; sem data, null', async () => {
    respondendo(200, [
      { name: '0123456789abcdef-1-de-1.png', updated_at: '2026-12-11T12:00:00Z' },
      { name: 'fedcba9876543210-1-de-1.png', created_at: '2026-12-10T12:00:00Z' },
      { name: 'sem-data.png' },
      { name: '.emptyFolderPlaceholder' },
      { name: null },
    ]);
    expect(await svc.listarPasta(PASTA)).toEqual([
      { nome: '0123456789abcdef-1-de-1.png', gravadoEm: Date.parse('2026-12-11T12:00:00Z') },
      { nome: 'fedcba9876543210-1-de-1.png', gravadoEm: Date.parse('2026-12-10T12:00:00Z') },
      { nome: 'sem-data.png', gravadoEm: null },
    ]);
    expect(JSON.parse(pedidos[0].init.body)).toMatchObject({ prefix: PASTA, limit: 100 });
  });

  it('listar que não leu LANÇA (recusa ou resposta sem lista) — nunca devolve a pasta vazia', async () => {
    respondendo(500, 'erro');
    await expect(svc.listarPasta(PASTA)).rejects.toBeInstanceOf(ServiceUnavailableException);
    respondendo(200, { message: 'ok' });
    await expect(svc.listarPasta(PASTA)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('apagar: só os nomes válidos; nenhum válido, nem chama; o 404 conta como apagado; outra recusa lança', async () => {
    respondendo(200, '[]');
    await svc.apagarDaPasta(PASTA, ['0123456789abcdef-1-de-1.png', '../outra-empresa.png']);
    expect(JSON.parse(pedidos[0].init.body)).toEqual({ prefixes: [`${PASTA}/0123456789abcdef-1-de-1.png`] });
    respondendo(200, '[]');
    await svc.apagarDaPasta(PASTA, ['../x.png']);
    expect(pedidos).toHaveLength(0);
    respondendo(404, '');
    await expect(svc.apagarDaPasta(PASTA, ['a.png'])).resolves.toBeUndefined();
    respondendo(403, '');
    await expect(svc.apagarDaPasta(PASTA, ['a.png'])).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
