import { ArgumentsHost, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { TelemetriaBridge } from './telemetria-bridge';
import { AppError } from './errors/app-error';
import { ErrorCodes } from './errors/error-codes';
import type { ErrorCode } from './errors/error-codes';
import { mapPgError } from './errors/pg-error';
import { TerceiroIndisponivelException } from './errors/terceiro-indisponivel';
import { urlParaLog } from './url-para-log';

/* eslint-disable @typescript-eslint/no-explicit-any */
/* Filtro global de exceção. Padroniza o ENVELOPE de erro do cliente de forma ADITIVA —
   mantém statusCode/message/error (contrato atual que o front lê) e ACRESCENTA `code`
   (para o front reagir por código) e `requestId` (correlação). Além disso:
   - normaliza erros CRUS do pg → AppError (23505→409 etc.) sem vazar SQL;
   - mascara falhas inesperadas (5xx) — nunca devolve stack/SQL/mensagem interna;
   - reporta à telemetria da distribuição as 5xx / não tratadas (comportamento preservado). */
const logErro = new Logger('HTTP 5xx');

@Catch()
export class TelemetriaExceptionFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    // Fora de HTTP (WS/microservices) mantém o padrão do Nest.
    if (host.getType() !== 'http') {
      super.catch(exception, host);
      return;
    }
    const http = host.switchToHttp();
    const req: any = http.getRequest();
    const res: any = http.getResponse();
    const requestId: string | undefined = req?.requestId;

    // 1) Normaliza erro CRU do pg → AppError (central, sem vazar SQL/constraint).
    let ex: unknown = exception;
    if (!(ex instanceof HttpException)) {
      const mapped = recusaDoLeitorDoCorpo(ex) ?? mapPgError(ex);
      if (mapped) ex = mapped;
    }
    const status = ex instanceof HttpException ? ex.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;
    // Erro CRU do banco convertido em 4xx (formato inválido, duplicado, FK…): a resposta fica
    // genérica, então a causa real vai para o log como aviso — senão um defeito que caia aqui
    // (ex.: coluna de data montada errada no código) ficaria invisível.
    if (ex !== exception && status < 500) {
      const err = exception as any;
      logErro.warn(
        `${req?.method ?? '?'} ${urlParaLog(req?.originalUrl ?? req?.url) || '?'} → ${status}` +
          `${requestId ? ` [${requestId}]` : ''} (erro do banco): ${err?.code ? `[${err.code}] ` : ''}${err?.message ?? err}`,
      );
    }

    // 1b) LOG LOCAL de todo 5xx, com a causa REAL e o requestId que vai na resposta. A resposta
    //     é mascarada ("Ocorreu um erro interno.") e a telemetria só existe quando o sink da nuvem
    //     está armado: reproduzido (set/2026) — três 500 no servidor local e ZERO linhas no log.
    // O serviço de FORA que não respondeu (`TerceiroIndisponivelException`): aviso, com quem e o motivo — sem a pilha (não é
    // defeito daqui; achado do vigia de 10/12/2026). O resto do 5xx segue erro.
    const terceiro = exception instanceof TerceiroIndisponivelException ? exception : null;
    if (terceiro) {
      logErro.warn(
        `${req?.method ?? '?'} ${urlParaLog(req?.originalUrl ?? req?.url) || '?'} → ${status}` +
          `${requestId ? ` [${requestId}]` : ''} (${terceiro.terceiro} não respondeu): ${terceiro.message}`,
      );
    } else if (status >= 500) {
      const err = exception as any;
      logErro.error(
        `${req?.method ?? '?'} ${urlParaLog(req?.originalUrl ?? req?.url) || '?'} → ${status}` +
          `${requestId ? ` [${requestId}]` : ''}: ${err?.code ? `[${err.code}] ` : ''}${err?.message ?? err}`,
        err?.stack,
      );
    }

    // 2) Telemetria — só 5xx / não tratadas, quando o sink da nuvem está armado. Reporta o
    //    erro ORIGINAL (stack real). Nunca interfere na resposta.
    try {
      if (TelemetriaBridge.ativo && status >= 500) {
        const err = exception as any;
        TelemetriaBridge.reportar(req?.user?.tenantId ?? null, {
          origem: 'api',
          nivel: terceiro ? 'warn' : 'error',
          tipo: terceiro ? 'terceiro_indisponivel' : `http_${status}`,
          mensagem: terceiro ? `${terceiro.terceiro}: ${terceiro.message}` : String(err?.message ?? err),
          stack: !terceiro && err?.stack ? String(err.stack) : null,
          versao: process.env.APP_VERSION ?? null,
          contexto: { rota: urlParaLog(req?.url), metodo: req?.method, requestId: requestId ?? null },
        });
      }
    } catch {
      /* telemetria nunca interfere na resposta ao cliente */
    }

    // 3) Envelope aditivo (statusCode/message/error preservados + code + requestId).
    try {
      let body: any;
      if (ex instanceof HttpException) {
        const raw = ex.getResponse();
        body = typeof raw === 'string' ? { statusCode: status, message: raw } : { ...(raw as any) };
      } else {
        // Inesperado → 500 MASCARADO (nunca vaza mensagem/stack/SQL).
        body = { statusCode: HttpStatus.INTERNAL_SERVER_ERROR, message: 'Ocorreu um erro interno.' };
      }
      if (body.statusCode == null) body.statusCode = status;
      if (body.error == null) body.error = reasonPhrase(status);
      if (body.code == null) body.code = ex instanceof AppError ? ex.code : deriveCode(status, body.message);
      if (requestId && body.requestId == null) body.requestId = requestId;

      if (res?.headersSent) return;
      res.status(status).json(body);
    } catch {
      // Qualquer imprevisto na montagem → cai no comportamento padrão do Nest.
      if (!res?.headersSent) super.catch(exception, host);
    }
  }
}

// A recusa do LEITOR DO CORPO (body-parser/raw-body, que levantam o erro do `http-errors` com `status`, `expose` e `type`):
// o corpo maior que o limite (413), o formato ou a codificação não aceitos (415), o corpo cortado no meio (400). Sem isto,
// ela caía no balde do 500 mascarado — o servidor da loja, que recusa a linha grande demais pelo 413 (sync-daemon, "a linha
// que a nuvem recusa pelo CONTEÚDO"), via 500 e mandava a mesma linha de novo a cada ciclo. Só o erro 4xx marcado para
// mostrar (`expose`) com o `type` do leitor; o resto segue como antes.
const MENSAGEM_DO_LEITOR: Record<number, string> = {
  400: 'O corpo do pedido veio incompleto ou inválido.',
  403: 'O corpo do pedido foi recusado.',
  413: 'O corpo do pedido passou do tamanho aceito.',
  415: 'O formato do corpo do pedido não é aceito.',
};
export function recusaDoLeitorDoCorpo(e: unknown): HttpException | null {
  const err = e as { status?: unknown; expose?: unknown; type?: unknown } | null;
  if (!err || typeof err !== 'object') return null;
  const status = err.status;
  if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 499) return null;
  if (err.expose !== true || typeof err.type !== 'string' || !err.type) return null;
  return new HttpException({ statusCode: status, message: MENSAGEM_DO_LEITOR[status] ?? 'O corpo do pedido não foi aceito.' }, status);
}

// "Not Found", "Bad Request", "Internal Server Error"… (mesmo texto que o Nest usa em `error`).
function reasonPhrase(status: number): string {
  const key = (HttpStatus as any)[status];
  if (!key) return 'Error';
  return String(key)
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

// `code` padrão para HttpExceptions legadas (sem AppError). Códigos precisos vêm do AppError
// no ponto de lançamento, de forma incremental — este é só o balde seguro por status.
function deriveCode(status: number, message: unknown): ErrorCode {
  switch (status) {
    case 400:
      return Array.isArray(message) ? ErrorCodes.VALIDATION_ERROR : ErrorCodes.BAD_REQUEST;
    case 401:
      return ErrorCodes.AUTH_UNAUTHENTICATED;
    case 403:
      return ErrorCodes.ACCESS_DENIED;
    case 404:
      return ErrorCodes.RESOURCE_NOT_FOUND;
    case 409:
      return ErrorCodes.DATABASE_CONFLICT;
    case 422:
      return ErrorCodes.VALIDATION_ERROR;
    case 429:
      return ErrorCodes.RATE_LIMITED;
    default:
      return status >= 500 ? ErrorCodes.INTERNAL_ERROR : ErrorCodes.BAD_REQUEST;
  }
}
