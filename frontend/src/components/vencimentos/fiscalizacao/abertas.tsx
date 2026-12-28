'use client';

import type { VisitaNoAlto } from '@/lib/fiscalizacao';
import { Button } from '@/components/ui/button';
import { BOTAO_DO_PE, Faixa } from '@/components/financeiro/contas/pecas';

/** As visitas que ainda não acabaram, no alto das duas listas: a loja e o presidente voltam para elas por aqui. */
export function AbertasNoAlto({ abertas, aoVer }: { abertas: readonly VisitaNoAlto[]; aoVer: (id: string) => void }) {
  if (!abertas.length) return null;
  return (
    <ul className="space-y-2" aria-label="Visitas que ainda não acabaram">
      {abertas.map((v) => (
        <li key={v.id}>
          <Faixa tom="aviso">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <span className="min-w-0 flex-1 basis-56 break-words">
                <b className="block">{v.titulo}</b>
                {v.texto}
              </span>
              <Button type="button" size="sm" variant="outline" className={BOTAO_DO_PE} aria-label={`Abrir a visita: ${v.titulo}`} onClick={() => aoVer(v.id)}>
                Abrir a visita
              </Button>
            </div>
          </Faixa>
        </li>
      ))}
    </ul>
  );
}
