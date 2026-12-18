'use client';

import { Label } from '@/components/ui/label';
import { useSenhaSemSalvar } from '@/lib/use-senha-sem-salvar';

/**
 * "Seu PIN" da decisão sobre o candidato (frente 1 da contratação; o protótipo, bloco "Decisão" e diálogo "Não seguir"). O PC
 * da loja é compartilhado: campo de texto com a máscara do navegador, nada a guardar (V54 — nunca `type="password"`). O PIN é
 * de quem decide (presidente ou gerente); o servidor confere e trava depois de 5 erros em 15 minutos.
 */
export function CampoPinDaDecisao({ id, valor, aoMudar, erro }: { id: string; valor: string; aoMudar: (v: string) => void; erro?: string | null }) {
  const campo = useSenhaSemSalvar();
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="block">
        Seu PIN
      </Label>
      <input
        id={id}
        {...campo}
        inputMode="numeric"
        value={valor}
        onChange={(e) => aoMudar(e.target.value.replace(/\D/g, '').slice(0, 6))}
        aria-describedby={`${id}-ajuda${erro ? ` ${id}-erro` : ''}`}
        aria-invalid={erro ? true : undefined}
        maxLength={6}
        className="block h-11 w-full min-w-0 max-w-[12rem] rounded-md border border-input bg-background px-3 font-mono text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <p id={`${id}-ajuda`} className="text-xs text-secondary-foreground">
        A decisão fica gravada com o seu nome. O PIN não fica guardado.
      </p>
      {erro && (
        <p id={`${id}-erro`} role="alert" className="text-sm font-medium text-destructive">
          {erro}
        </p>
      )}
    </div>
  );
}
