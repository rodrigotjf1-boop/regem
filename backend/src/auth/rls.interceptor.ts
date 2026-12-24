import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { caminhoComEmpresaPara } from '../db/tenant-context';
import { comEmpresaNoBanco } from '../db/pool-com-empresa';

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * A separação por empresa dentro do banco (AG0, A18, etapa E1; docs/rls-multitenant.md).
 *
 * No pedido de uma pessoa com a empresa no token (o `JwtAuthGuard` já rodou: os guardas vêm antes dos interceptadores),
 * se a empresa está no caminho com a separação no banco (`caminhoComEmpresaPara`), o pedido inteiro roda com ela no
 * contexto: cada consulta do Drizzle vai pelo `PoolComEmpresa`, numa transação CURTA com a empresa fixada. Nenhuma
 * transação fica aberta pelo pedido inteiro (a chamada à IA, à Meta ou ao iFood nunca acontece com transação aberta).
 *
 * Fora do caminho (a variável vazia, a empresa fora da lista, o pedido sem empresa no token: cardápio público,
 * webhooks, aparelhos, console da distribuição, rota do distribuidor), passa reto — o caminho de sempre.
 */
@Injectable()
export class RlsInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (context.getType() !== 'http') return next.handle();
    const req = context.switchToHttp().getRequest();
    // A rota da distribuição (`DistribuidorGuard`) lê e grava outras empresas com o token da empresa dela.
    if (req?.agePelaDistribuicao) return next.handle();
    const tenantId = req?.user?.tenantId;
    if (!caminhoComEmpresaPara(tenantId)) return next.handle();
    // A assinatura dentro do contexto: o tratador do pedido (e o que ele dispara) herda a empresa.
    return new Observable((assinante) => {
      const s = comEmpresaNoBanco(String(tenantId), () => next.handle().subscribe(assinante));
      return () => s.unsubscribe();
    });
  }
}
