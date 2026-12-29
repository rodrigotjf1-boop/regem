'use client';

import { Button, buttonVariants } from '@/components/ui/button';
import { BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Dica, Fonte } from '@/components/seguranca-alimentos/pecas';
import { Dialogo } from '@/components/ui/sobreposto';
import type { CasoPassouMal } from '@/lib/seguranca-alimentos';

/** O telefone da Vigilância da cidade da loja, que a distribuição confere. Quem liga é a pessoa: o Regem não fala por ela. */
export function OTelefone({ v, voltarPara, aoFechar }: { v: CasoPassouMal['vigilancia']; voltarPara: string; aoFechar: () => void }) {
  const numeros = String(v.telefone ?? '').replace(/\D/g, '');
  return (
    <Dialogo
      titulo={v.cidade ? `Vigilância da sua cidade: ${v.cidade}` : 'Vigilância da sua cidade'}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          <a href={`tel:${numeros}`} className={buttonVariants({ className: BOTAO_DO_PE })}>
            Ligar
          </a>
        </>
      }
    >
      <div className="space-y-2 text-sm">
        <p className="whitespace-nowrap font-mono text-2xl font-bold focus:outline-none" tabIndex={-1} data-foco-inicial>
          {v.telefone}
        </p>
        <Fonte texto={v.fonte} />
        <Dica>Eu não falo com a Vigilância por você. Depois de ligar, volte aqui e toque em &quot;Já avisei&quot;.</Dica>
      </div>
    </Dialogo>
  );
}
