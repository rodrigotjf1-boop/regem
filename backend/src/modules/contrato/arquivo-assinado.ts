import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash } from 'node:crypto';
import { catchError, throwError, type Observable } from 'rxjs';

// A CÓPIA DO PAPEL ASSINADO (frente 2 da contratação, mig 584): a loja anexa a foto ou o PDF do envelope assinado à mão. Até
// 5 MB — o limite vale ANTES de ler tudo (o multer para no byte seguinte ao limite e responde 413) — e o tipo sai pelos
// BYTES (V127), nunca pelo nome nem pelo tipo que o navegador diz: JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, WebP
// `RIFF....WEBP`, PDF `%PDF-`. O molde é o arquivo do acordo coletivo (`contratacao/arquivo-do-acordo.ts`).

/** 5 MB — o mesmo teto da migration (`ck_admissao_documento_bytes`). */
export const LIMITE_DO_ARQUIVO_ASSINADO = 5 * 1024 * 1024;

export type MimeDoArquivo = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

/** O tipo pelos primeiros bytes, ou nulo (não é foto nem PDF). */
export function tipoPelosBytes(b: Buffer): MimeDoArquivo | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export function sha256DosBytes(b: Buffer): string {
  return createHash('sha256').update(b).digest('hex');
}

/** A recusa do multer (413, em inglês) em português, com o código que a tela entende. */
@Injectable()
export class ArquivoAssinadoGrandeEmPortugues implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException
            ? new PayloadTooLargeException({
                message: 'O arquivo passa de 5 MB. Mande a foto ou o PDF com até 5 MB.',
                code: 'CONTRATO_ARQUIVO_GRANDE',
              })
            : e,
        ),
      ),
    );
  }
}

/** Os interceptadores do envio (a tradução por fora, o multer com o limite por dentro) — os mesmos na rota e no teste. */
export const ENVIO_DO_ARQUIVO_ASSINADO = [
  ArquivoAssinadoGrandeEmPortugues,
  FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DO_ARQUIVO_ASSINADO, files: 1, fields: 5, fieldSize: 1024 } }),
] as const;
