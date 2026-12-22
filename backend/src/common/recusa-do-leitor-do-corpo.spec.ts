import { Body, Controller, Get, Module, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TelemetriaExceptionFilter, recusaDoLeitorDoCorpo } from './telemetria-exception.filter';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O corpo maior que o limite respondia 500 ("Ocorreu um erro interno."), no NestJS 10 e no 11: o leitor do corpo levanta o
// erro do `http-errors` (413, `type: 'entity.too.large'`) e o filtro global o tratava como inesperado. O servidor da loja
// recusa a linha grande demais pelo 413 (sync-daemon, "a linha que a nuvem recusa pelo CONTEÚDO") — com o 500, ele mandava a
// mesma linha de novo a cada ciclo. Aqui, por HTTP, com o mesmo leitor e o mesmo filtro da API (`main.ts`).

@Controller()
class RotaDeTeste {
  @Post('livre')
  livre(@Body() dto: any) {
    return { ok: true, tamanho: JSON.stringify(dto ?? {}).length };
  }

  @Get('quebra')
  quebra() {
    // Um erro qualquer com `status` 4xx, mas que não é do leitor (sem `expose` e sem `type`): continua 500 mascarado.
    throw Object.assign(new Error('segredo interno'), { status: 400 });
  }
}

@Module({ controllers: [RotaDeTeste] })
class ModuloDeTeste {}

describe('a recusa do leitor do corpo', () => {
  let app: NestExpressApplication;
  let url: string;
  const json = { 'content-type': 'application/json' };
  const mandar = async (body: string, headers: Record<string, string> = json) => {
    const r = await fetch(`${url}/livre`, { method: 'POST', headers, body });
    return { status: r.status, corpo: (await r.json()) as any };
  };

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(ModuloDeTeste, { logger: false });
    app.useBodyParser('json', { limit: '1kb' });
    app.useGlobalFilters(new TelemetriaExceptionFilter(app.getHttpAdapter()));
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });
  afterAll(() => app.close());

  it('o corpo maior que o limite volta 413, com a mensagem em português', async () => {
    const r = await mandar(JSON.stringify({ lixo: 'y'.repeat(2_000) }));
    expect(r.status).toBe(413);
    expect(r.corpo).toMatchObject({ statusCode: 413, message: 'O corpo do pedido passou do tamanho aceito.', code: 'BAD_REQUEST' });
  });

  it('o corpo dentro do limite passa', async () => {
    expect((await mandar(JSON.stringify({ campo: 'x' }))).status).toBe(201);
  });

  it('o JSON cortado continua 400', async () => {
    expect((await mandar('{"campo":')).status).toBe(400);
  });

  it('a codificação que o leitor não aceita volta 415, não 500', async () => {
    const r = await mandar('{}', { ...json, 'content-encoding': 'nao-existe' });
    expect(r.status).toBe(415);
    expect(r.corpo.message).toBe('O formato do corpo do pedido não é aceito.');
  });

  it('o erro de fora do leitor continua 500 mascarado, sem vazar a mensagem', async () => {
    const r = await fetch(`${url}/quebra`);
    expect(r.status).toBe(500);
    expect(((await r.json()) as any).message).toBe('Ocorreu um erro interno.');
  });
});

describe('recusaDoLeitorDoCorpo', () => {
  const doLeitor = (status: number, type = 'entity.too.large') => Object.assign(new Error('x'), { status, statusCode: status, expose: true, type });

  it('converte só o 4xx marcado para mostrar e com o tipo do leitor', () => {
    expect(recusaDoLeitorDoCorpo(doLeitor(413))?.getStatus()).toBe(413);
    expect(recusaDoLeitorDoCorpo(doLeitor(400, 'entity.parse.failed'))?.getStatus()).toBe(400);
    expect(recusaDoLeitorDoCorpo(doLeitor(415, 'encoding.unsupported'))?.getStatus()).toBe(415);
    // Status sem mensagem própria: a genérica.
    expect((recusaDoLeitorDoCorpo(doLeitor(431, 'outro.tipo'))?.getResponse() as any).message).toBe('O corpo do pedido não foi aceito.');
  });

  it('deixa como estava o 5xx, o que não é para mostrar, o sem tipo e o que não é erro do leitor', () => {
    expect(recusaDoLeitorDoCorpo(doLeitor(500, 'stream.not.readable'))).toBeNull();
    expect(recusaDoLeitorDoCorpo(Object.assign(new Error('x'), { status: 413, type: 'entity.too.large', expose: false }))).toBeNull();
    expect(recusaDoLeitorDoCorpo(Object.assign(new Error('x'), { status: 413, expose: true }))).toBeNull();
    // O erro do banco (tem `code`, não `status`) continua para o `mapPgError`.
    expect(recusaDoLeitorDoCorpo(Object.assign(new Error('dup'), { code: '23505' }))).toBeNull();
    expect(recusaDoLeitorDoCorpo(null)).toBeNull();
    expect(recusaDoLeitorDoCorpo('texto')).toBeNull();
  });
});
