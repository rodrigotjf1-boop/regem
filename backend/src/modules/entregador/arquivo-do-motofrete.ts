import { createHash } from 'node:crypto';
import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, throwError, type Observable } from 'rxjs';
import { tipoPelosBytes, type MimeDaAdmissao } from '../admissao/arquivo-da-admissao';

// O ARQUIVO DA PASTA DO MOTOFRETE E DA NFS-e (frente 5 da contratação, fase 11; molde `conta-do-dia/arquivo-do-comprovante.ts`): PDF
// ou foto, até 5 MB — o limite vale ANTES de ler tudo (o multer para no byte seguinte) e o tipo sai dos BYTES, nunca do nome nem do
// que o navegador diz (V127). Gravado cifrado, com o sha256 do original.

/** 5 MB — o mesmo teto da mig 594 e da tela (`LIMITE_DO_ARQUIVO`). */
export const LIMITE_DO_ARQUIVO = 5 * 1024 * 1024;
export const ARQUIVO_GRANDE = 'O arquivo passa de 5 MB. Mande em PDF ou uma foto menor.';
export const ARQUIVO_DE_OUTRO_TIPO = 'O arquivo precisa ser PDF ou foto (JPG, PNG ou WebP).';
const grande = () => new PayloadTooLargeException({ message: ARQUIVO_GRANDE, code: 'MOTOFRETE_ARQUIVO_GRANDE' });

/** A recusa do multer (413, em inglês) em português. */
@Injectable()
export class ArquivoDoMotofreteGrande implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(catchError((e) => throwError(() => (e instanceof PayloadTooLargeException ? grande() : e))));
  }
}

/** Os interceptadores do envio (a tradução por fora, o multer com o limite por dentro) — os mesmos na rota e no teste. */
export const ENVIO_DO_MOTOFRETE = [
  ArquivoDoMotofreteGrande,
  FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DO_ARQUIVO, files: 1, fields: 10, fieldSize: 2048 } }),
] as const;

export interface ArquivoRecebido {
  buffer?: Buffer;
}
export interface ArquivoConferido {
  bytes: Buffer;
  mime: MimeDaAdmissao;
  sha256: string;
}

/** O arquivo conferido pelos bytes; sem arquivo, nulo (quem chama decide se ele é obrigatório). */
export function lerArquivo(arquivo: ArquivoRecebido | null | undefined): ArquivoConferido | null {
  if (!arquivo) return null;
  const bytes = arquivo.buffer;
  // O arquivo vazio foi escolhido e não serve: recusar, nunca tratar como "sem arquivo".
  if (!bytes || !bytes.length) throw new BadRequestException({ message: ARQUIVO_DE_OUTRO_TIPO, code: 'MOTOFRETE_ARQUIVO_INVALIDO' });
  if (bytes.length > LIMITE_DO_ARQUIVO) throw grande();
  const mime = tipoPelosBytes(bytes);
  if (!mime) throw new BadRequestException({ message: ARQUIVO_DE_OUTRO_TIPO, code: 'MOTOFRETE_ARQUIVO_INVALIDO' });
  return { bytes, mime, sha256: createHash('sha256').update(bytes).digest('hex') };
}
