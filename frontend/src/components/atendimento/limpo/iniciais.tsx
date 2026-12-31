import { UserRound } from 'lucide-react';
import { corDasIniciais, iniciaisDe } from '@/lib/atendimento';
import { cn } from '@/lib/utils';

/** As iniciais do cliente num círculo colorido — enfeite: o nome vai sempre escrito ao lado. */
export function Iniciais({ nome, className }: { nome: string; className?: string }) {
  const letras = iniciaisDe(nome);
  return (
    <span aria-hidden="true" className={cn('grid h-10 w-10 flex-none place-items-center rounded-full text-sm font-bold', corDasIniciais(nome), className)}>
      {letras || <UserRound className="h-5 w-5" />}
    </span>
  );
}
