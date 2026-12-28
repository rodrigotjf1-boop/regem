import { CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { createHash } from 'node:crypto';
import { catchError, throwError, type Observable } from 'rxjs';
import { tipoPelosBytes } from '../admissao/arquivo-da-admissao';
import { LIMITE_DO_PAPEL } from './vencimentos.regras';

// O ARQUIVO DO PAPEL (mig 602, `vencimento_papel.arquivo`): a foto ou o PDF do alvará, do laudo, do certificado. Até 10 MB —
// o limite vale ANTES de ler tudo (o multer para de receber no byte seguinte e responde 413) — e o tipo sai dos BYTES (JPG,
// PNG, WebP ou PDF), nunca do nome nem do que o navegador diz (V127). O mesmo conferidor da admissão (`tipoPelosBytes`).

export type MimeDoPapel = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

export function mimeDoPapel(bytes: Buffer | null | undefined): MimeDoPapel | null {
  return tipoPelosBytes(bytes);
}

export function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const EXTENSAO: Record<MimeDoPapel, string> = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' };

/**
 * O nome do arquivo como fica gravado e volta no "Ver o arquivo": sem caminho, sem aspas nem quebra de linha (o cabeçalho
 * `Content-Disposition`), até 120 letras, com a extensão do tipo de verdade.
 */
export function nomeDoArquivoDoPapel(original: unknown, mime: MimeDoPapel): string {
  const base = String(original ?? '')
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"]/g, '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .trim()
    .slice(0, 120)
    .trim();
  return `${base || 'papel'}${EXTENSAO[mime]}`;
}

/** A recusa do multer (413, em inglês) em português, com o código que a tela entende. */
@Injectable()
export class ArquivoDoPapelGrande implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((e) =>
        throwError(() =>
          e instanceof PayloadTooLargeException
            ? new PayloadTooLargeException({ message: 'O arquivo passa de 10 MB. Tire a foto de novo ou mande um PDF menor.', code: 'VENCIMENTO_ARQUIVO_GRANDE' })
            : e,
        ),
      ),
    );
  }
}

/** Os interceptadores do envio (a tradução por fora, o multer com o limite por dentro) — os mesmos na rota e no teste. */
export const ENVIO_DO_PAPEL = [
  ArquivoDoPapelGrande,
  FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DO_PAPEL, files: 1, fields: 20, fieldSize: 4096 } }),
] as const;

/** O envio com a ficha do leitor de documentos (LD1): o mesmo arquivo, e os campos conferidos num texto JSON (até 64 KB). */
export const ENVIO_COM_FICHA = [
  ArquivoDoPapelGrande,
  FileInterceptor('arquivo', { defParamCharset: 'utf8', limits: { fileSize: LIMITE_DO_PAPEL, files: 1, fields: 20, fieldSize: 64 * 1024 } }),
] as const;

/** As fotos de um papel só: até 20, e o limite do papel vale para a SOMA delas — a conta para de receber no byte seguinte. */
export const FOTOS_DO_PAPEL = 20;
const somaDasFotos = new WeakMap<object, number>();
const fotosNaMemoria = {
  _handleFile(req: object, file: { stream: NodeJS.ReadableStream }, pronto: (e: unknown, dados?: { buffer: Buffer; size: number }) => void): void {
    const pedacos: Buffer[] = [];
    let parou = false;
    file.stream.on('data', (b: Buffer) => {
      if (parou) return;
      const soma = (somaDasFotos.get(req) ?? 0) + b.length;
      somaDasFotos.set(req, soma);
      if (soma > LIMITE_DO_PAPEL) {
        parou = true;
        pedacos.length = 0;
        pronto(new PayloadTooLargeException());
      } else pedacos.push(b);
    });
    file.stream.on('end', () => {
      if (parou) return;
      const buffer = Buffer.concat(pedacos);
      pronto(null, { buffer, size: buffer.length });
    });
  },
  _removeFile(_req: object, file: { buffer?: Buffer }, pronto: (e: Error | null) => void): void {
    delete file.buffer;
    pronto(null);
  },
};
export const ENVIO_DAS_FOTOS = [
  ArquivoDoPapelGrande,
  FilesInterceptor('fotos', FOTOS_DO_PAPEL, { defParamCharset: 'utf8', storage: fotosNaMemoria, limits: { fileSize: LIMITE_DO_PAPEL, fields: 5, fieldSize: 4096 } }),
] as const;

/** As fotos do papel que o fiscal deixou, com o que a loja sabe dele (mig 633): os mesmos limites, e mais campos. */
export const ENVIO_DO_PAPEL_DO_FISCAL = [
  ArquivoDoPapelGrande,
  FilesInterceptor('fotos', FOTOS_DO_PAPEL, { defParamCharset: 'utf8', storage: fotosNaMemoria, limits: { fileSize: LIMITE_DO_PAPEL, fields: 10, fieldSize: 1024 } }),
] as const;
