import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LIMITE_DO_DOCUMENTO, MidiaService } from './midia.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O DOCUMENTO guardado como a foto (a guia, o comprovante e o recibo da agenda de impostos): foto ou PDF, pelo tipo dos BYTES. O PDF só entra
// por `uploadDocumento`: o envio comum, o que vem do servidor da loja e a réplica dele à nuvem continuam só com imagem.

const TENANT = '11111111-2222-4333-8444-555555555555';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(64)]);
const NOME = '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const CHAVES = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE_BUCKET', 'EDGE_MODE', 'MIDIA_DIR', 'MIDIA_PUBLIC_URL'] as const;

describe('MidiaService: a foto ou o PDF de um documento', () => {
  const antes = Object.fromEntries(CHAVES.map((k) => [k, process.env[k]]));
  const deVerdade = global.fetch;
  const svc = new MidiaService();
  let pedidos: { url: string; init: any }[] = [];

  beforeEach(() => {
    for (const k of CHAVES) delete process.env[k];
    process.env.SUPABASE_URL = 'https://x.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = 'chave-de-teste';
    pedidos = [];
    global.fetch = (async (url: string, init: any) => (pedidos.push({ url, init }), new Response('{}', { status: 200 }))) as any;
  });
  afterAll(() => {
    global.fetch = deVerdade;
    for (const k of CHAVES)
      if (antes[k] === undefined) delete process.env[k];
      else process.env[k] = antes[k];
  });

  it('sobe na pasta da empresa com o nome opaco, a extensão e o tipo dos bytes', async () => {
    const pdf = await svc.uploadDocumento(TENANT, PDF);
    expect(pdf).toMatchObject({ mime: 'application/pdf', tamanho: PDF.length, url: expect.stringMatching(new RegExp(`^https://x\\.supabase\\.co/storage/v1/object/public/midia/${TENANT}/${NOME}\\.pdf$`)) });
    expect((await svc.uploadDocumento(TENANT, PNG)).url).toMatch(/\.png$/);
    expect(pedidos.map((p) => [p.init.method, p.init.headers['Content-Type'], p.url.endsWith(p.init.headers['Content-Type'] === 'application/pdf' ? '.pdf' : '.png')])).toEqual([
      ['POST', 'application/pdf', true], ['POST', 'image/png', true],
    ]);
  });

  it('o que não é foto nem PDF, o vazio e o que passa do limite são recusados sem chamar o armazenamento', async () => {
    const demais = Buffer.concat([PDF, Buffer.alloc(LIMITE_DO_DOCUMENTO - PDF.length + 1)]);
    for (const ruim of [undefined, Buffer.alloc(0), Buffer.from('<html>%PDF-</html>'), Buffer.from('%PD'), demais]) await expect(svc.uploadDocumento(TENANT, ruim)).rejects.toMatchObject({ status: 400 });
    expect(pedidos).toEqual([]);
    await expect(svc.uploadDocumento(TENANT, demais.subarray(0, LIMITE_DO_DOCUMENTO))).resolves.toMatchObject({ tamanho: LIMITE_DO_DOCUMENTO });
    // A porta que já recebeu o arquivo com o limite dela diz qual é; e ele também tem fim.
    await expect(svc.uploadDocumento(TENANT, demais, demais.length)).resolves.toMatchObject({ tamanho: demais.length });
    await expect(svc.uploadDocumento(TENANT, demais, demais.length - 1)).rejects.toMatchObject({ status: 400 });
  });

  it('os outros caminhos continuam só com imagem', async () => {
    const enviado: any = { originalname: 'guia.pdf', mimetype: 'application/pdf', buffer: PDF, size: PDF.length };
    await expect(svc.upload(TENANT, enviado)).rejects.toMatchObject({ status: 400 });
    await expect(svc.uploadBuffer(TENANT, PDF)).rejects.toMatchObject({ status: 400 });
    expect(svc.ehUrlLocal(`http://localhost:3000/api/v1/publico/midia/${TENANT}/${TENANT}.pdf`)).toBeNull();
    expect(await svc.lerDaEmpresa(TENANT, `https://x.supabase.co/storage/v1/object/public/midia/${TENANT}/${TENANT}.pdf`, 1_000_000)).toBeNull();
    expect(pedidos).toEqual([]);
  });

  it('sem o armazenamento da nuvem, fica no disco: a rota pública abre com o tipo certo, e o expurgo apaga', async () => {
    delete process.env.SUPABASE_SERVICE_KEY;
    const pasta = await mkdtemp(join(tmpdir(), 'midia-documento-'));
    try {
      process.env.MIDIA_DIR = pasta;
      const { url, path } = await svc.uploadDocumento(TENANT, PDF);
      const [, arquivo] = path.split('/');
      expect(await svc.lerLocal(TENANT, arquivo)).toEqual({ buffer: PDF, mime: 'application/pdf' });
      await expect(svc.lerLocal(TENANT, arquivo.replace('.pdf', '.html'))).rejects.toMatchObject({ status: 404 });
      expect([await svc.remover(url), await readdir(join(pasta, TENANT)), pedidos]).toEqual([true, [], []]);
    } finally {
      await rm(pasta, { recursive: true, force: true });
    }
  });
});
