import type { ReactNode } from 'react';
import { CircleCheck } from 'lucide-react';
import { hora, type CasoDaFila } from '@/lib/atendimento';
import { diaQueComeca } from './separador-do-dia';

/** "Atendimento resolvido às 21:40 por Ana" — de outro dia, com o dia. */
function fraseDoResolvido(c: CasoDaFila): string {
  const dia = diaQueComeca(c.resolvidoEm, null);
  const quando = c.resolvidoEm ? `${dia && dia !== 'Hoje' ? ` ${dia === 'Ontem' ? 'ontem' : `em ${dia}`}` : ''} às ${hora(c.resolvidoEm)}` : '';
  return `Atendimento resolvido${quando}${c.resolvidoPorNome ? ` por ${c.resolvidoPorNome}` : ''}`;
}

/** O pé da conversa em que não se escreve: o caso resolvido, ou por que não dá para responder agora. */
export function SemEscrever({ caso, linhas }: { caso: CasoDaFila; linhas?: ReactNode }) {
  const resolvido = caso.situacao === 'resolvido';
  if (!resolvido && !linhas) return null;
  return (
    <div className="flex-none space-y-1.5 border-t border-border bg-card px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-5">
      {resolvido && (
        <p className="flex min-w-0 items-start gap-2 text-sm font-semibold text-n4-ink">
          <CircleCheck className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
          <span className="min-w-0 break-words">{fraseDoResolvido(caso)}</span>
        </p>
      )}
      {linhas}
    </div>
  );
}
