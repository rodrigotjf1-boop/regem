import { ehServidorLocal } from '../../common/modo';
import { urlParaLog } from '../../common/url-para-log';
import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { createHash } from 'crypto';
import { Transporte, transportePadrao } from './chamada-a-nuvem';
import { JanelaDaTelemetria, ResultadoDoAviso, enviarTelemetria } from './envio-da-telemetria';

/**
 * Frente A — coletor de telemetria no EDGE. Observa as respostas: em erro 5xx
 * (ou não tratado), posta o evento na NUVEM (`/edge/telemetria`, x-sync-token) e
 * RE-LANÇA (não muda a resposta da API). Dedup em memória (5 min) para não floodar.
 * Só age no edge (EDGE_MODE) com CLOUD_API + SYNC_TOKEN — na nuvem é passthrough.
 *
 * EDGE-R1-101 (auditoria do Edge, PDF 345cb252, 07/12/2026): a janela de 5 min era marcada ANTES do envio, por um `fetch` solto
 * que engolia a falha — a 1ª tentativa com EAI_AGAIN silenciava o mesmo erro pelos 5 min seguintes. Agora o aviso vai pelo cliente
 * compartilhado do servidor da loja e a janela começa só na confirmação da nuvem (`envio-da-telemetria.ts`).
 */
@Injectable()
export class TelemetriaInterceptor implements NestInterceptor {
  private readonly isEdge = ehServidorLocal();
  private readonly cloud = (process.env.CLOUD_API ?? '').replace(/\/$/, '');
  private readonly token = process.env.SYNC_TOKEN ?? '';
  /** A reserva do aviso em andamento e a janela de 5 min, contada da CONFIRMAÇÃO da nuvem. */
  private readonly janela = new JanelaDaTelemetria();
  /** Quem leva o aviso à nuvem: o agente único do servidor da loja (o spec troca pelo transporte falso). */
  private transporteDaNuvem: Transporte = transportePadrao;

  intercept(context: ExecutionContext, next: CallHandler): Observable<any> {
    if (!this.isEdge || !this.cloud || !this.token) return next.handle();
    const req = context.switchToHttp().getRequest();
    return next.handle().pipe(
      catchError((err) => {
        const status = err?.status ?? (typeof err?.getStatus === 'function' ? err.getStatus() : 500);
        if (Number(status) >= 500) void this.reportar(err, req);
        return throwError(() => err);
      }),
    );
  }

  /** Não rejeita nem lança (V3): a telemetria nunca muda a resposta da API. */
  private async reportar(err: any, req: any): Promise<ResultadoDoAviso> {
    try {
      const mensagem = String(err?.message ?? err).slice(0, 500);
      const hash = createHash('sha256').update(mensagem.replace(/\d+/g, '#')).digest('hex').slice(0, 16);
      return await enviarTelemetria(
        this.janela,
        hash,
        { cloud: this.cloud, token: this.token, transporte: this.transporteDaNuvem },
        {
          origem: 'api',
          nivel: 'error',
          tipo: 'http_500',
          mensagem,
          stack: err?.stack ? String(err.stack).slice(0, 4000) : null,
          versao: process.env.APP_VERSION ?? null,
          contexto: { rota: urlParaLog(req?.url), metodo: req?.method },
        },
      );
    } catch {
      return 'falhou';
    }
  }
}
