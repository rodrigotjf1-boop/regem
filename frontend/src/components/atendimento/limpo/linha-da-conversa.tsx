import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const TOM = {
  nota: 'text-secondary-foreground',
  // A tinta do "muito urgente" da triagem: o laranja de aviso dá menos de 4,5:1 nesta letra.
  atencao: 'font-medium text-n2-ink',
  erro: 'font-medium text-destructive',
} as const;

/** Um aviso da conversa numa linha só, logo acima da barra de escrever (a janela de 24 h, a ponte sem PC, "não consegui ler"). */
export function LinhaDaConversa({
  tom = 'nota',
  id,
  role,
  marca,
  children,
}: {
  tom?: keyof typeof TOM;
  id?: string;
  role?: 'status' | 'alert';
  /** `data-chat`, para os testes acharem a frase. */
  marca?: string;
  children: ReactNode;
}) {
  return (
    <p id={id} role={role} data-chat={marca} className={cn('min-w-0 break-words text-xs leading-relaxed', TOM[tom])}>
      {children}
    </p>
  );
}
