import { Injectable, NestMiddleware, NotFoundException } from '@nestjs/common';
import { sugestoesDeForaLigadas } from '../../../common/sugestoes-de-fora';

/** Sem `SUGESTOES_DE_FORA=1`, a porta responde como a rota que não existe: o mesmo 404 e o mesmo corpo do Nest, antes do guarda. */
@Injectable()
export class PortaDasSugestoesFechada implements NestMiddleware {
  use(req: { method: string; originalUrl?: string; url: string }, _res: unknown, next: () => void): void {
    if (!sugestoesDeForaLigadas()) throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl ?? req.url}`);
    next();
  }
}
