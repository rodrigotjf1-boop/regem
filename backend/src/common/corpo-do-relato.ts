import type { NestExpressApplication } from '@nestjs/platform-express';

/** Os tipos com que o navegador manda o relato da política de segurança da tela: `report-uri` e a Reporting API. */
export const TIPOS_DO_RELATO = ['application/csp-report', 'application/reports+json'] as const;

/**
 * O relato da política de segurança da tela (A33, `POST /api/v1/csp/relato`) chega como JSON com outro tipo — o leitor de
 * JSON de sempre não o lê e o corpo chegaria vazio. Pequeno: um relato tem menos de 1 KB, e o lote da Reporting API poucos.
 * O `main.ts` e a spec da rota chamam esta mesma função.
 */
export function aceitarRelatosDoNavegador(app: NestExpressApplication): void {
  app.useBodyParser('json', { limit: '64kb', type: [...TIPOS_DO_RELATO] });
}
