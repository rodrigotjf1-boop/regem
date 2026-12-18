import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { aceitarRelatosDoNavegador } from '../../common/corpo-do-relato';
import { RelatoDaTelaController } from './relato-da-tela.controller';
import { RelatoDaTelaService } from './relato-da-tela.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

// A rota do relato pela porta HTTP, montada como o `main.ts` (o corpo cru, o leitor do corpo do relato e o pipe global): o
// navegador manda `application/csp-report` ou `application/reports+json`, e o corpo tem de chegar LIDO ao serviço — com o
// leitor de JSON de sempre ele chegava vazio. Responde 204 sempre, sem corpo.
describe('POST /api/v1/csp/relato (HTTP)', () => {
  const recebidos: unknown[] = [];
  const servico = { registrar: async (corpo: unknown) => { recebidos.push(corpo); return 1; } };

  @Module({ controllers: [RelatoDaTelaController], providers: [{ provide: RelatoDaTelaService, useValue: servico }] })
  class AppTeste {}

  let app: NestExpressApplication;
  let origem = '';

  beforeAll(async () => {
    app = await NestFactory.create<NestExpressApplication>(AppTeste, { logger: false, rawBody: true });
    app.useBodyParser('json', { limit: '10mb' });
    aceitarRelatosDoNavegador(app);
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    origem = `http://127.0.0.1:${(app.getHttpServer().address() as any).port}`;
  });
  afterAll(async () => {
    await app.close();
  });
  beforeEach(() => {
    recebidos.length = 0;
  });

  const mandar = (tipo: string, corpo: string) =>
    fetch(`${origem}/api/v1/csp/relato`, { method: 'POST', headers: { 'content-type': tipo }, body: corpo });

  it('report-uri (application/csp-report): o corpo chega lido ao serviço; 204 sem corpo', async () => {
    const corpo = { 'csp-report': { 'document-uri': 'https://app.dmsregem.com/painel', 'effective-directive': 'img-src', 'blocked-uri': 'inline' } };
    const r = await mandar('application/csp-report', JSON.stringify(corpo));
    expect(r.status).toBe(204);
    expect(await r.text()).toBe('');
    expect(recebidos).toEqual([corpo]);
  });

  it('Reporting API (application/reports+json): o lote chega como lista', async () => {
    const lote = [{ type: 'csp-violation', body: { documentURL: 'https://app.dmsregem.com/kds', effectiveDirective: 'connect-src', blockedURL: 'https://x.com' } }];
    const r = await mandar('application/reports+json', JSON.stringify(lote));
    expect(r.status).toBe(204);
    expect(recebidos).toEqual([lote]);
  });

  it('o corpo grande demais é recusado antes do serviço', async () => {
    const r = await mandar('application/csp-report', JSON.stringify({ 'csp-report': { x: 'a'.repeat(70 * 1024) } }));
    expect(r.status).toBe(413);
    expect(recebidos).toEqual([]);
  });
});
