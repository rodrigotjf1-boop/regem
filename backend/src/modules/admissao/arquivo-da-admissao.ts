import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, throwError, type Observable } from 'rxjs';

// OS ARQUIVOS DA ADMISSÃO (mig 583, `admissao_documento`): a foto do documento (frente e verso), mandada pela pessoa no link
// seguro, e o ASO, anexado pela loja. Até 5 MB — o limite vale ANTES de ler tudo (o multer para de receber no byte seguinte
// e responde 413) — e o tipo sai dos BYTES (a assinatura do começo do arquivo), nunca do nome ou do tipo que o navegador diz
// (V127; molde `contratacao/arquivo-do-acordo.ts`). Gravado cifrado (`cifrar` de `common/cifra-segredo.ts`).

/** 5 MB — o mesmo teto da migration (`ck_admissao_documento_bytes`). */
export const LIMITE_DA_ADMISSAO = 5 * 1024 * 1024;

export type MimeDaAdmissao = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

/**
 * O tipo do arquivo pelos bytes do começo: JPEG (FF D8 FF), PNG (89 50 4E 47 0D 0A 1A 0A), WebP ("RIFF" + 4 bytes + "WEBP")
 * ou PDF ("%PDF-"). Outro: nulo (a rota recusa com 400).
 */
export function tipoPelosBytes(b: Buffer | null | undefined): MimeDaAdmissao | null {
  if (!b || b.length < 4) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length >= 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'image/webp';
  if (b.length >= 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

/** A recusa do multer (413, em inglês) em português, com o código que a tela entende. */
@Injectable()
export class ArquivoDaAdmissaoGrande implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException
            ? new PayloadTooLargeException({
                message: 'O arquivo passa de 5 MB. Tire a foto de novo ou mande um arquivo menor.',
                code: 'ADMISSAO_ARQUIVO_GRANDE',
              })
            : e,
        ),
      ),
    );
  }
}

/** Os interceptadores do envio (a tradução por fora, o multer com o limite por dentro) — os mesmos na rota e no teste. */
export const ENVIO_DA_ADMISSAO = [
  ArquivoDaAdmissaoGrande,
  FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DA_ADMISSAO, files: 1, fields: 10, fieldSize: 1024 } }),
] as const;
