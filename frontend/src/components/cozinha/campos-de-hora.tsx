'use client';

import { useId } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** As horas de medir, uma em cada campo: a que estiver em branco não deixa salvar, com o motivo dito por quem usa. */
export function CamposDeHora({ rotulo, horas, maximo, aoMudar }: { rotulo: string; horas: readonly string[]; maximo: number; aoMudar: (horas: string[]) => void }) {
  const id = useId();
  return (
    <div role="group" aria-label={rotulo} className="space-y-2">
      <ul className="flex flex-wrap gap-2">
        {horas.map((h, i) => (
          <li key={i} className="flex items-center gap-1">
            <Label htmlFor={`${id}-${i}`} className="sr-only">
              {`Medida ${i + 1}`}
            </Label>
            <Input id={`${id}-${i}`} type="time" className="w-32 font-mono" value={h} onChange={(e) => aoMudar(horas.map((x, k) => (k === i ? e.target.value : x)))} />
            <Button type="button" variant="outline" size="icon" aria-label={`Tirar a medida ${i + 1}`} disabled={horas.length === 1} onClick={() => aoMudar(horas.filter((_, k) => k !== i))}>
              <X className="h-4 w-4" aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      {horas.length < maximo && (
        <Button type="button" variant="outline" size="sm" onClick={() => aoMudar([...horas, ''])}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          Outra hora
        </Button>
      )}
    </div>
  );
}
