import { Body, Controller, MiddlewareConsumer, Module, Post, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { CorpoVazioMiddleware } from './corpo-vazio.middleware';

// O Express 5 não põe mais `{}` no pedido sem corpo. Aqui a rota de verdade, por HTTP, com o mesmo leitor e o mesmo pipe da API.

@Controller()
class RotaDeTeste {
  @Post('livre')
  livre(@Body() dto: any) {
    return { tipo: Array.isArray(dto) ? 'lista' : typeof dto, campo: dto.campo ?? null };
  }
}

@Module({ controllers: [RotaDeTeste] })
class ModuloDeTeste {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(CorpoVazioMiddleware).forRoutes('{*splat}');
  }
}

describe('o pedido sem corpo', () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let url: string;
  const mandar = async (init: RequestInit) => {
    const r = await fetch(`${url}/livre`, { method: 'POST', ...init });
    return { status: r.status, corpo: await r.json() };
  };
  beforeAll(async () => {
    app = await NestFactory.create(ModuloDeTeste, { logger: false });
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
  });
  afterAll(() => app.close());

  it('chega à rota como {} — e não vira erro 500', async () => {
    expect(await mandar({})).toEqual({ status: 201, corpo: { tipo: 'object', campo: null } });
    expect((await mandar({ headers: { 'content-type': 'application/json' } })).status).toBe(201);
  });

  it('o corpo que veio passa intacto, inclusive a lista e o vazio', async () => {
    const json = (corpo: unknown) => mandar({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) });
    expect((await json({ campo: 'x' })).corpo).toEqual({ tipo: 'object', campo: 'x' });
    expect((await json([])).corpo).toEqual({ tipo: 'lista', campo: null });
    expect((await json({})).corpo).toEqual({ tipo: 'object', campo: null });
  });

  it('a API aplica a trava em toda rota', () => {
    const aplicados: unknown[] = [];
    const rotas: unknown[] = [];
    const consumer = { apply: (...m: unknown[]) => (aplicados.push(...m), { forRoutes: (...r: unknown[]) => rotas.push(...r) }) };
    new AppModule().configure(consumer as unknown as MiddlewareConsumer);
    expect(aplicados).toContain(CorpoVazioMiddleware);
    expect(rotas).toEqual(['{*splat}']);
  });
});
