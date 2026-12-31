import { NOME_DO_NIVEL, type Nivel } from '@/lib/triagem';
import { cn } from '@/lib/utils';

const COR: Record<Nivel, { ponto: string; texto: string }> = {
  1: { ponto: 'bg-n1-faixa', texto: 'text-n1-ink' },
  2: { ponto: 'bg-n2-faixa', texto: 'text-n2-ink' },
  3: { ponto: 'bg-n3-faixa', texto: 'text-n3-ink' },
  4: { ponto: 'bg-n4-faixa', texto: 'text-n4-ink' },
  5: { ponto: 'bg-n5-faixa', texto: 'text-n5-ink' },
};

/** O nível da triagem sem o selo: o ponto e o nome, sempre juntos (TR-1 — a cor nunca vai sozinha). */
export function NivelEscrito({ nivel, className }: { nivel: Nivel; className?: string }) {
  return (
    <span data-nivel={nivel} className={cn('inline-flex flex-none items-center gap-1.5 whitespace-nowrap font-semibold', COR[nivel].texto, className)}>
      <span aria-hidden="true" className={cn('h-2 w-2 flex-none rounded-full', COR[nivel].ponto)} />
      {NOME_DO_NIVEL[nivel]}
    </span>
  );
}
