import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { catchError, throwError, type Observable } from 'rxjs';
import { LIMITE_DA_PLANILHA } from './planilha-da-contabilidade';

// O ENVIO DA PLANILHA da contabilidade: um arquivo só, com o limite conferido antes de ler tudo (V127). O que ela é sai dos bytes, em
// `planilha-da-contabilidade.ts`.

/** A recusa do multer (413, em inglês) em português, com o código que a tela entende. */
@Injectable()
export class PlanilhaGrande implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException
            ? new PayloadTooLargeException({
                message: `A planilha passa de ${LIMITE_DA_PLANILHA / 1024 / 1024} MB. Mande só as colunas de nome, CPF, admissão, contrato, salário e férias.`, code: 'PLANILHA_GRANDE',
              })
            : e,
        ),
      ),
    );
  }
}

/** Os mesmos na rota e no teste: a tradução por fora, o multer com o limite por dentro. */
export const ENVIO_DA_PLANILHA = [PlanilhaGrande, FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DA_PLANILHA, files: 1, fields: 5, fieldSize: 1024 } })];
