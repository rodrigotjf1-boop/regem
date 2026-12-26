import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, type Observable, throwError } from 'rxjs';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { recusar } from '../contas-a-pagar/contas.comum';
import { LIMITE_DO_DOCUMENTO, type UploadedFileLike } from '../midia/midia.service';

// O ARQUIVO QUE A PESSOA MANDA NA AGENDA (fase O2): a foto ou o PDF da guia, do comprovante e do recibo. O limite vale ANTES de o arquivo
// crescer na memória (o multer para no byte seguinte), e o tipo sai dos BYTES, nunca do nome nem do que o navegador diz (V127).

/** A recusa do multer (413, em inglês) em português, com o código que a tela entende. */
@Injectable()
export class ArquivoDaAgendaGrande implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException
            ? new PayloadTooLargeException({ message: 'O arquivo passa de 8 MB. Tire a foto de novo ou mande um PDF menor.', code: 'ARQUIVO_GRANDE' })
            : e,
        ),
      ),
    );
  }
}

/** A tradução por fora, o multer com o limite por dentro. Campo `arquivo`, um por vez. */
export const ENVIO_DO_ARQUIVO = [
  ArquivoDaAgendaGrande,
  FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DO_DOCUMENTO, files: 1, fields: 2, fieldSize: 200 } }),
] as const;

/** O arquivo que chegou, ou a recusa com o que falta. */
export function exigirOArquivo(arquivo: UploadedFileLike | undefined): UploadedFileLike {
  if (!arquivo?.buffer?.length) recusar('Escolha a foto ou o PDF.', 'SEM_ARQUIVO');
  if (!tipoPelosBytes(arquivo.buffer)) recusar('Mande uma foto (JPG, PNG ou WebP) ou um PDF.', 'ARQUIVO_INVALIDO');
  return arquivo;
}
