import { Injectable, NestMiddleware, NotFoundException } from '@nestjs/common';
import { iaDoDonoAberta } from '../../common/ia-do-dono';

/**
 * Sem `IA_DO_DONO=1`, toda rota da porta (fase VI3) responde como a que não existe: o mesmo 404 e o mesmo corpo do Nest, antes do limitador, da sessão e
 * de qualquer guarda. Vale também para a descoberta e para as rotas da tela, que lê isso como "esta parte ainda não abriu".
 */
@Injectable()
export class PortaFechadaMiddleware implements NestMiddleware {
  use(req: { method: string; originalUrl?: string; url: string }, _res: unknown, next: () => void): void {
    if (!iaDoDonoAberta()) throw new NotFoundException(`Cannot ${req.method} ${req.originalUrl ?? req.url}`);
    next();
  }
}
