import { diasAtrasNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';

type Instante = string | number | null | undefined;

const diaNaLoja = (i: Instante): string | null => {
  if (!i) return null;
  const d = new Date(i);
  return Number.isNaN(d.getTime()) ? null : hojeNaLoja(d);
};

/** O rótulo do dia quando a mensagem abre um dia novo na conversa ("Hoje", "Ontem", "sáb., 28/12"); `null` = o mesmo dia da anterior. */
export function diaQueComeca(instante: Instante, anterior: Instante): string | null {
  const dia = diaNaLoja(instante);
  if (!dia || dia === diaNaLoja(anterior)) return null;
  if (dia === hojeNaLoja()) return 'Hoje';
  if (dia === diasAtrasNaLoja(1)) return 'Ontem';
  return new Date(instante as string | number).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' });
}

export function SeparadorDoDia({ rotulo }: { rotulo: string }) {
  return (
    <p className="flex items-center justify-center gap-3 text-center text-xs font-medium text-secondary-foreground">
      <span aria-hidden="true" className="h-px w-16 max-w-[20%] bg-input" />
      {rotulo}
      <span aria-hidden="true" className="h-px w-16 max-w-[20%] bg-input" />
    </p>
  );
}
