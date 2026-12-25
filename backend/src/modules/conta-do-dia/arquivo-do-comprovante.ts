import { createHash } from 'node:crypto';
import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, throwError, type Observable } from 'rxjs';
import { tipoPelosBytes, type MimeDaAdmissao } from '../admissao/arquivo-da-admissao';

// O COMPROVANTE DO PIX (frente 3 da contratação, fase 8; molde `admissao/arquivo-da-admissao.ts`): PDF ou foto, até 5 MB — o
// limite vale ANTES de ler tudo (o multer para no byte seguinte e responde 413) e o tipo sai dos BYTES, nunca do nome nem do que o
// navegador diz (V127). Gravado cifrado, com o sha256 do original.

/** 5 MB — o mesmo teto da migration (`ck_conta_lancamento_comprovante`). */
export const LIMITE_DO_COMPROVANTE = 5 * 1024 * 1024;
export const COMPROVANTE_GRANDE = 'O arquivo passa de 5 MB. Mande o comprovante em PDF ou uma foto menor.';
export const SEM_COMPROVANTE = 'Anexe o comprovante do Pix (PDF ou foto).';
export const COMPROVANTE_DE_OUTRO_TIPO = 'O comprovante precisa ser PDF ou foto (JPG, PNG ou WebP).';
const grande = () => new PayloadTooLargeException({ message: COMPROVANTE_GRANDE, code: 'CONTA_ARQUIVO_GRANDE' });

/** A recusa do multer (413, em inglês) em português, com o código que a tela entende. */
@Injectable()
export class ComprovanteGrande implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(catchError((e) => throwError(() => (e instanceof PayloadTooLargeException ? grande() : e))));
  }
}

/** Os interceptadores do envio (a tradução por fora, o multer com o limite por dentro) — os mesmos na rota e no teste. */
export const ENVIO_DO_COMPROVANTE = [
  ComprovanteGrande,
  FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DO_COMPROVANTE, files: 1, fields: 10, fieldSize: 2048 } }),
] as const;

export interface ArquivoRecebido {
  buffer?: Buffer;
}
export interface Comprovante {
  bytes: Buffer;
  mime: MimeDaAdmissao;
  sha256: string;
}

/** O arquivo conferido pelos bytes; sem arquivo, nulo (quem chama decide se ele é obrigatório). */
export function lerComprovante(arquivo: ArquivoRecebido | null | undefined): Comprovante | null {
  const bytes = arquivo?.buffer;
  if (!bytes || !bytes.length) return null;
  if (bytes.length > LIMITE_DO_COMPROVANTE) throw grande();
  const mime = tipoPelosBytes(bytes);
  if (!mime) throw new BadRequestException({ message: COMPROVANTE_DE_OUTRO_TIPO, code: 'CONTA_ARQUIVO_INVALIDO' });
  return { bytes, mime, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** A extensão do arquivo que desce ("comprovante-19-01-2027.jpg"). */
export function extensaoDo(mime: string): string {
  return mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
}
