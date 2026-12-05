'use client';

import { Label } from '@/components/ui/label';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';

/**
 * A senha de quem libera a correção (MV-3): presidente, gerente ou supervisão — a mesma da sangria e do cancelamento. Campo de
 * texto com a máscara do navegador (V54): o PC da loja é compartilhado e o navegador não oferece guardar esta senha.
 */
export function CampoSenhaGestor({
  id,
  valor,
  aoMudar,
  erro,
}: {
  id: string;
  valor: string;
  aoMudar: (v: string) => void;
  erro?: string | null;
}) {
  const campo = useSenhaSemSalvar();
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>Senha de quem autoriza</Label>
      <input
        id={id}
        {...campo}
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        aria-describedby={`${id}-ajuda${erro ? ` ${id}-erro` : ''}`}
        aria-invalid={erro ? true : undefined}
        maxLength={200}
        className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <p id={`${id}-ajuda`} className="text-xs text-secondary-foreground">
        Presidente, gerente ou supervisão. A senha não fica guardada; quem autorizou vai para o histórico.
      </p>
      {erro && (
        <p id={`${id}-erro`} role="alert" className="text-sm font-medium text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}
