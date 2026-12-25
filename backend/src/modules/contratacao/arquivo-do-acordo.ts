import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { createHash } from 'node:crypto';
import { catchError, throwError, type Observable } from 'rxjs';

// O ARQUIVO DA CONVENÇÃO OU DO ACORDO COLETIVO (mig 581, `acordo_coletivo`): o PDF assinado que libera a 12x36 (CI-7).
// Até 5 MB — o limite vale ANTES de ler tudo (o multer para de receber no byte seguinte ao limite e responde 413) —, e é
// PDF pelos BYTES (`%PDF-` no começo), nunca pelo nome ou pelo tipo que o navegador diz (V127).

/** 5 MB — o mesmo teto da migration (`ck_acordo_coletivo_arquivo`). */
export const LIMITE_DO_ACORDO = 5 * 1024 * 1024;

/** O PDF começa com `%PDF-` (ISO 32000, 7.5.2). */
export function ehPdf(bytes: Buffer): boolean {
  return bytes.length >= 5 && bytes.subarray(0, 5).toString('latin1') === '%PDF-';
}

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * O nome do arquivo como fica gravado e volta no "Baixar": sem caminho, sem aspas nem quebra de linha (o cabeçalho
 * `Content-Disposition`), até 200 letras, terminando em `.pdf`.
 */
export function nomeDoArquivo(original: unknown): string {
  const base = String(original ?? '')
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .trim();
  const sem = base.replace(/\.pdf$/i, '').slice(0, 190).trim() || 'acordo-coletivo';
  return `${sem}.pdf`;
}

/** A recusa do multer (413, em inglês) em português, com o código que a tela entende. */
@Injectable()
export class ArquivoGrandeEmPortugues implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException
            ? new PayloadTooLargeException({ message: 'O arquivo passa de 5 MB. Mande o PDF com até 5 MB.', code: 'ACORDO_ARQUIVO_GRANDE' })
            : e,
        ),
      ),
    );
  }
}

/**
 * Os interceptadores do envio (a tradução por fora, o multer com o limite por dentro) — os mesmos na rota e no teste. O navegador manda o
 * nome do arquivo em UTF-8 e o multer, sem dizer nada, o lê como latin1: "adesão.pdf" ficaria gravado "adesÃ£o.pdf".
 */
export const ENVIO_DO_ACORDO = [
  ArquivoGrandeEmPortugues,
  FileInterceptor('file', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DO_ACORDO, files: 1, fields: 10, fieldSize: 1024 } }),
] as const;
