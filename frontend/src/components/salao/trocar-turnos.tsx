'use client';

import Link from 'next/link';
import { BOTAO_DO_PE, Par, Pares } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import type { TrocaNaTela } from '@/lib/curso-e-recados';
import { cn } from '@/lib/utils';

/** A troca que deixa alguém com o curso em todo o horário. É só uma sugestão, com o caminho para Escalas: daqui, ninguém muda de horário. */
export function TrocarTurnos({ troca, quando, voltarPara, aoFechar }: { troca: TrocaNaTela; quando?: string; voltarPara: string; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="Trocar dois turnos"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Link href="/escala" className={cn(buttonVariants(), BOTAO_DO_PE)}>
            Abrir Escalas
          </Link>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {quando && <p className="break-words font-semibold">{quando}</p>}
        <Pares>
          <Par rotulo={troca.a.nome}>
            Está das {troca.a.de}. Passa para {troca.a.para}
          </Par>
          <Par rotulo={troca.b.nome}>
            Está das {troca.b.de}. Passa para {troca.b.para}
          </Par>
        </Pares>
        <p className="break-words">Assim, há alguém treinado o tempo todo.</p>
        <Dica>É só uma sugestão: nada mudou na escala. Fale com os dois primeiro, e troque em Escalas, que confere as horas e o descanso.</Dica>
      </div>
    </Dialogo>
  );
}
