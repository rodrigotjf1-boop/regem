'use client';

import { ApiError, handleApiError } from '@/lib/api';
import { toast } from '@/lib/toast';

// AS PEÇAS DOS TREINOS: para onde o cursor volta, a parte que não está ligada aqui e o que fazer quando alguém mudou no meio.

export const ID_DOS_TREINOS = 'treinos-titulo';
export const ID_DO_CURSO = 'treinos-curso-titulo';

/** Desligada, a parte não é uma falha: ela só não aparece. */
export const seLigada = <T,>(ligada: boolean, ler: () => Promise<T>, desligada: string): Promise<T | null> =>
  ligada ? ler().catch((e: unknown) => (e instanceof ApiError && e.code === desligada ? null : Promise.reject(e))) : Promise.resolve(null);

/** O que mudou enquanto a pessoa olhava: o quadro fecha, a gaveta relê, e o recado diz o que aconteceu. */
const RELER = ['MUDOU_NO_MEIO', 'JA_MANDADA', 'NAO_MANDADA', 'PROCEDIMENTO_MUDOU', 'PROCEDIMENTO_SUMIU', 'PESSOA_FORA', 'FORA_DO_PROCEDIMENTO', 'FALTA_O_TEXTO', 'ESCREVENDO'];
export function mudouNaAula(e: ApiError, { reler, aoFechar }: { reler: () => void; aoFechar: () => void }): boolean {
  if (!RELER.includes(e.code ?? '') && e.status !== 404) return false;
  toast.error(handleApiError(e, 'Isto mudou depois que você abriu. Confira de novo.'), 9000);
  aoFechar();
  reler();
  return true;
}
