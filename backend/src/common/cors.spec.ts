import { Controller, Get, Module, Res, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { readFileSync, readdirSync } from 'node:fs';
import { request, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join, relative } from 'node:path';
import { CABECALHOS_QUE_A_TELA_LE, opcoesDeCors } from './cors';

// A TELA RECEBE O NOME DO ARQUIVO (ERR-1994). Cinco telas liam o `Content-Disposition` da API e nunca o recebiam: o navegador esconde da
// página o cabeçalho que a API não libera pelo nome, e o arquivo baixava com o nome genérico. A primeira prova é pela porta; a segunda lê
// o código da tela e reprova o cabeçalho novo que nascer sem a liberação.

const TELA = 'https://app.exemplo.com';
const RAIZ = join(__dirname, '..', '..', '..');
const DA_TELA = join(RAIZ, 'frontend', 'src');
/** Os que o navegador entrega sempre, sem a API liberar. */
const SEMPRE = ['cache-control', 'content-language', 'content-length', 'content-type', 'expires', 'last-modified', 'pragma'];

@Controller()
class Porta {
  @Get('arquivo')
  arquivo(@Res() res: any) {
    res.setHeader('Content-Disposition', 'attachment; filename="contrato.pdf"');
    res.type('application/pdf').send(Buffer.from('%PDF-1.4'));
  }
}

@Module({ controllers: [Porta] })
class SoAPorta {}

describe('o que a tela lê da resposta da API', () => {
  const abertos: INestApplication[] = [];
  afterAll(() => Promise.all(abertos.map((a) => a.close())));

  async function subir(corsOrigin: string | undefined) {
    const app = await NestFactory.create(SoAPorta, { logger: false });
    abertos.push(app);
    app.enableCors(opcoesDeCors(corsOrigin));
    await app.listen(0, '127.0.0.1');
    return (app.getHttpServer().address() as AddressInfo).port;
  }

  async function pedir(corsOrigin: string | undefined, origem: string) {
    const porta = await subir(corsOrigin);
    const r = await fetch(`http://127.0.0.1:${porta}/arquivo`, { headers: { Origin: origem } });
    await r.arrayBuffer();
    return ['access-control-allow-origin', 'access-control-allow-credentials', 'access-control-expose-headers'].map((c) => r.headers.get(c));
  }

  it('na nuvem, no servidor da loja e no PC de quem desenvolve, o nome do arquivo é liberado', async () => {
    expect(await pedir(`${TELA}, https://outra.exemplo.com`, TELA)).toEqual([TELA, 'true', 'Content-Disposition']);
    expect(await pedir('*', 'https://192.168.0.10:3001')).toEqual(['https://192.168.0.10:3001', null, 'Content-Disposition']);
    expect(await pedir(undefined, 'http://localhost:3001')).toEqual(['http://localhost:3001', 'true', 'Content-Disposition']);
  });

  it('a origem que não está na lista continua sem liberação', async () => {
    expect((await pedir(TELA, 'https://de-fora.exemplo.com'))[0]).toBeNull();
  });

  // O pedido prévio vai pelo `node:http`: o `fetch` não é o lugar de escrever os cabeçalhos que são do navegador.
  it('o cabeçalho que a tela manda passa no pedido prévio: a sessão da página do contador, na nuvem, na loja e no PC de quem desenvolve', async () => {
    for (const [corsOrigin, origem] of [[`${TELA}, https://outra.exemplo.com`, TELA], ['*', 'https://192.168.0.10:3001'], [undefined, 'http://localhost:3001']] as const) {
      const port = await subir(corsOrigin);
      const headers = { Origin: origem, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-pacote-sessao' };
      const r = await new Promise<IncomingMessage>((ok, falhou) => request({ host: '127.0.0.1', port, path: '/arquivo', method: 'OPTIONS', headers }, ok).on('error', falhou).end());
      r.resume();
      expect([corsOrigin, r.statusCode, r.headers['access-control-allow-origin'], r.headers['access-control-allow-headers']]).toEqual([corsOrigin, 204, origem, 'x-pacote-sessao']);
    }
  });

  it('todo cabeçalho que a tela lê está liberado, e a API sobe com esta regra', () => {
    const arquivos = (pasta: string): string[] =>
      readdirSync(pasta, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? arquivos(join(pasta, e.name)) : /\.tsx?$/.test(e.name) && !/^(route|middleware)\.ts$/.test(e.name) ? [join(pasta, e.name)] : [],
      );
    const liberados = [...SEMPRE, ...CABECALHOS_QUE_A_TELA_LE.map((c) => c.toLowerCase())];
    const lidos = arquivos(DA_TELA).flatMap((a) =>
      [...readFileSync(a, 'utf8').matchAll(/headers\.get\(\s*['"`]([^'"`]+)['"`]/g)].map((m) => ({ onde: relative(RAIZ, a), qual: m[1].toLowerCase() })),
    );
    expect(lidos.map((l) => l.qual)).toContain('content-disposition');
    expect(lidos.filter((l) => !liberados.includes(l.qual))).toEqual([]);
    const main = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    expect(main.match(/enableCors\(/g)).toHaveLength(1);
    expect(main).toMatch(/enableCors\(opcoesDeCors\(corsOrigin\)\)/);
  });
});
