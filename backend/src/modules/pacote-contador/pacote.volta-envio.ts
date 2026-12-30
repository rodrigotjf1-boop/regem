import { BadRequestException, type CallHandler, type CanActivate, type ExecutionContext, HttpException, Injectable, type NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { catchError, type Observable, throwError } from 'rxjs';
import { PacotePaginaService } from './pacote-pagina.service';
import { ARQUIVOS_POR_VEZ, BYTES_POR_ARQUIVO, BYTES_POR_VEZ, MEGAS_POR_ARQUIVO } from './pacote.volta';

// COMO O ARQUIVO DO ESCRITÓRIO ENTRA (P4). A porta é pública: a sessão, o ajuste da loja, o tamanho anunciado e a vez do dia se conferem na guarda, que roda antes de o
// multer ler o primeiro byte. Depois dela, o multer para no byte seguinte ao limite de cada arquivo, qualquer que seja o tamanho anunciado (V127).

/** A sessão que o código abriu. Vai no cabeçalho: no endereço ela iria parar em histórico, em log e em quem recebesse o link adiante. */
export const SESSAO = 'x-pacote-sessao';
const grande = () => new PayloadTooLargeException({ message: `Cada arquivo tem de ter até ${MEGAS_POR_ARQUIVO} MB, e são até ${ARQUIVOS_POR_VEZ} por vez. Nenhum chegou.`, code: 'ARQUIVO_GRANDE' });

@Injectable()
export class PodeMandarDeVolta implements CanActivate {
  constructor(private readonly pagina: PacotePaginaService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    // O tamanho anunciado não custa uma ida ao banco. Quem anuncia menos do que manda para no limite do multer.
    if (Number(req.headers['content-length'] ?? 0) > BYTES_POR_VEZ) throw grande();
    const sessao = req.headers[SESSAO];
    await this.pagina.vezDeMandar(String(req.params.endereco ?? ''), typeof sessao === 'string' ? sessao : undefined);
    return true;
  }
}

/** A recusa do multer, em inglês e sem código, na língua da página. */
@Injectable()
class RecusaDoEnvio implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(catchError((e) => throwError(() => this.traduzir(e))));
  }
  private traduzir(e: unknown): unknown {
    if (!(e instanceof HttpException) || (e.getResponse() as { code?: string })?.code) return e; // já é nossa
    if (e instanceof PayloadTooLargeException) return grande();
    if (e instanceof BadRequestException) return new BadRequestException({ message: `São até ${ARQUIVOS_POR_VEZ} arquivos por vez. Nenhum chegou.`, code: 'ENVIO_INVALIDO' });
    return e;
  }
}

/** A tradução por fora, o multer com os limites por dentro. Campo `arquivos`, até cinco, e só o `tipo` ao lado. */
export const ENVIO_DAS_GUIAS = [
  RecusaDoEnvio,
  FilesInterceptor('arquivos', ARQUIVOS_POR_VEZ, { defParamCharset: 'utf8', limits: { fileSize: BYTES_POR_ARQUIVO, files: ARQUIVOS_POR_VEZ, fields: 1, fieldSize: 40, parts: ARQUIVOS_POR_VEZ + 1 } }),
] as const;
