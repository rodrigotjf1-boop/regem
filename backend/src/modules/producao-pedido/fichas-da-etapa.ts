import { HttpException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { gravarOuEncaminharImpressao, type JobImpressao } from '../../common/impressao-destino';

/* eslint-disable @typescript-eslint/no-explicit-any */

// AS FICHAS DO AVANÇO DO KDS GRAVADAS COM O AVANÇO (IMP-R4-01, auditoria da Impressão, rodada 4, 30/11/2026).
//
// Antes: o avanço gravava a etapa nova e, DEPOIS, as fichas da etapa uma a uma (uma por impressora); a falha de uma ficha só ia
// ao log. Com duas telas do setor em impressoras diferentes, a 1ª ficha saía, a gravação da 2ª falhava e o KDS mostrava
// "pronto" — o toque repetido recebia 409 ("O cartão já mudou de etapa") e a ficha que faltava nunca saía.
//
// Agora o serviço PREPARA as fichas antes (o texto e a impressora de cada uma — `fichasDaEtapa`) e as GRAVA NA MESMA TRANSAÇÃO
// da gravação condicional do avanço (`gravarFichasDaEtapa(tx, …)`). A ficha na fila É a intenção durável de imprimir (V147):
// ou o cartão avança com todas as fichas, ou nada muda e o toque seguinte (a mesma etapa vista) grava todas — sem repetir
// nenhuma, porque a tentativa que falhou não deixou nada. Na nuvem com o servidor da loja ativo, a ficha é o comando
// `imprimir` para ele — também na transação.
export async function gravarFichasDaEtapa(db: any, fichas: JobImpressao[]): Promise<number> {
  for (const f of fichas) await gravarOuEncaminharImpressao(db, f);
  return fichas.length;
}

/** A recusa do avanço cuja ficha não foi preparada ou gravada: 503 com o "toque de novo" (a tela do KDS mostra o motivo e relê). */
export function fichaNaoGravada(cartao: any, etapa: string, e: any): Error {
  if (e instanceof HttpException) return e;
  // V11: o motivo fica no log do lado que respondeu.
  new Logger('KDS').warn(
    `a ficha da etapa '${etapa}' do cartão ${cartao?.id ?? '?'} não foi gravada — o cartão não avançou: ${e?.code ? `[${e.code}] ` : ''}${e?.message ?? e}`,
  );
  return new ServiceUnavailableException('A ficha da impressora não foi gravada e o cartão não avançou. Toque de novo.');
}
