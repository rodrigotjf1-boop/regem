'use client';

import Link from 'next/link';
import { ApiError, getCategoria } from '@/lib/api';
import { ENDERECO_DOS_AJUSTES } from '@/lib/agenda-obrigacoes';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Faixa } from '../contas/pecas';

// O CONTATO DO CONTADOR FORA DA AGENDA (AO-4): com ela ligada, Pessoas e o envio do espelho do ponto recusam o contador novo e o telefone
// trocado, porque é para ele que vão os números da loja. A recusa fica no próprio formulário, com o caminho, e o que a pessoa digitou não
// se perde.

/** A frase da recusa, ou nulo quando o erro é outro. */
export const contatoPedeOPin = (e: unknown): string | null => (e instanceof ApiError && e.code === 'CONTADOR_PEDE_PIN' ? e.message : null);

export function ContatoPedePin({ frase }: { frase: string }) {
  return (
    <Faixa tom="aviso" aoVivo>
      <p>{frase}</p>
      {/* Só ele abre os ajustes: ao gerente, a frase já diz com quem falar. */}
      {getCategoria() === 'presidente' && (
        <Link href={ENDERECO_DOS_AJUSTES} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'mt-2 h-auto min-h-9 whitespace-normal')}>
          Abrir os ajustes da agenda
        </Link>
      )}
    </Faixa>
  );
}
