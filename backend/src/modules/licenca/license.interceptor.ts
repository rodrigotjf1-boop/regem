import { ehServidorLocal } from '../../common/modo';
import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import { LicencaService } from './licenca.service';
import { recusaDaLicenca, type StatusDaLicenca } from './mensagem-da-licenca';

/* eslint-disable @typescript-eslint/no-explicit-any */
// Bloqueio duro (G-1): quando o trial/assinatura da conta expira, corta as
// operações de ESCRITA na NUVEM. Leitura (GET) e rotas públicas continuam, para
// o cliente ver o aviso e renovar. O edge tem verificação própria (via sync_state),
// por isso aqui saímos quando EDGE_MODE=true.
// EDGE-R1-103: a recusa diz o MOTIVO (`mensagem-da-licenca.ts`) — antes era sempre "Seu teste do Regem expirou".
@Injectable()
export class LicenseInterceptor implements NestInterceptor {
  // Cache curto por tenant (nuvem) e um global (edge) para não bater no banco a cada escrita — com o motivo junto.
  private readonly cache = new Map<string, { status: StatusDaLicenca; exp: number }>();
  private edgeCache?: { status: StatusDaLicenca; exp: number };

  constructor(private readonly licenca: LicencaService) {}

  async intercept(ctx: ExecutionContext, next: CallHandler): Promise<Observable<any>> {
    const req = ctx.switchToHttp().getRequest();
    const metodo = String(req.method ?? '');

    // Leitura sempre passa (o cliente precisa ver o aviso e renovar).
    if (metodo === 'GET' || metodo === 'HEAD' || metodo === 'OPTIONS') return next.handle();
    // Rotas que precisam funcionar mesmo com a licença vencida.
    const url = String(req.originalUrl ?? req.url ?? '');
    if (/\/api\/v1\/(auth|licenca|assinatura|provisionamento|edge|publico|sync|distribuicao)\b/.test(url)) {
      return next.handle();
    }

    const isEdge = ehServidorLocal();
    let status: StatusDaLicenca;

    if (isEdge) {
      // EDGE: licença é global do servidor local (via sync_state/lease).
      if (this.edgeCache && this.edgeCache.exp > Date.now()) {
        status = this.edgeCache.status;
      } else {
        try {
          const st: any = await this.licenca.statusEdge();
          status = { ativa: !!st?.ativa, tipo: st?.tipo ?? null, motivo: st?.motivo ?? null };
        } catch {
          status = { ativa: true }; // fail-open
        }
        this.edgeCache = { status, exp: Date.now() + 30000 };
      }
    } else {
      // NUVEM: licença é por conta (trial/assinatura).
      const user = req.user as { tenantId?: string } | undefined;
      if (!user?.tenantId) return next.handle();
      const cached = this.cache.get(user.tenantId);
      if (cached && cached.exp > Date.now()) {
        status = cached.status;
      } else {
        try {
          const st: any = await this.licenca.statusConta(user.tenantId);
          status = { ativa: !!st?.ativa, tipo: st?.tipo ?? null };
        } catch {
          status = { ativa: true }; // fail-open
        }
        this.cache.set(user.tenantId, { status, exp: Date.now() + 60000 });
      }
    }

    if (!status.ativa) {
      const recusa = recusaDaLicenca(status, isEdge ? 'servidor' : 'nuvem');
      throw new HttpException({ message: recusa.message, licenca: recusa.licenca }, HttpStatus.PAYMENT_REQUIRED);
    }
    return next.handle();
  }
}
