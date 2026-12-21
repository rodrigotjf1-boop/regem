import { Injectable, NestMiddleware } from '@nestjs/common';

/**
 * O pedido sem corpo chega à rota como `{}`, nunca como `undefined`.
 *
 * No Express 4 o leitor de corpo já fazia isso. No 5 (NestJS 11), quem não manda corpo fica com `req.body` indefinido, e a
 * rota com `@Body() dto: any` que lê `dto.campo` responderia 500. As telas chamam várias delas sem corpo ("marcar como
 * visto", "reabrir"), e o corpo que veio passa intacto, seja qual for.
 */
@Injectable()
export class CorpoVazioMiddleware implements NestMiddleware {
  use(req: { body?: unknown }, _res: unknown, next: () => void) {
    if (req.body === undefined) req.body = {};
    next();
  }
}
