import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { Readable } from 'node:stream';
import { disposicaoDoArquivo } from '../contratacao/contratacao.controller';
import type { Entrega } from './pacote-baixar.service';

/**
 * O arquivo na resposta. A vaga de quem baixa volta quando a resposta acaba ou a conexão cai. Quem foi embora enquanto o arquivo se montava não avisa de novo: a vaga
 * volta na hora, e nada mais se monta.
 */
export function entregar({ baixa, soltar }: Entrega, res: Response): StreamableFile {
  if (res.closed || res.destroyed || res.req.socket?.destroyed) {
    soltar();
    return new StreamableFile(Buffer.alloc(0));
  }
  res.once('close', soltar);
  const o = { type: baixa.mime, disposition: disposicaoDoArquivo(baixa.nome) };
  return 'bytes' in baixa ? new StreamableFile(baixa.bytes, { ...o, length: baixa.bytes.length }) : new StreamableFile(Readable.from(baixa.pedacos), o);
}
