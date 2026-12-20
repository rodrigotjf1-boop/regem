'use client';

import Link from 'next/link';
import { deQuem } from '@/components/conta-do-dia/situacao';
import { Button, buttonVariants } from '@/components/ui/button';
import { texto2 } from '@/components/ui/lista';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';
import { Dialogo } from '@/components/ui/sobreposto';
import { primeiroNome } from './textos';

// O QUE O VÍNCULO MUDA NO "FECHAMENTO E PAGAMENTO" (frente 5 da contratação): o MEI só recebe com a NFS-e anexada, e o intermitente
// recebe a hora pela conta do dia. O botão de pagar, o aviso das comandas em aberto e a gravação continuam os da página.

/** No lugar do "Finalizar e pagar" do MEI sem a nota: o motivo, o caminho e o botão travado. */
export function FaltaANfse({ nome, aoAbrir }: { nome: string; aoAbrir: () => void }) {
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-2" data-falta-nfse>
      <span className="inline-flex items-center rounded-full bg-warn/15 px-2 py-0.5 text-xs font-bold">Falta a NFS-e</span>
      {NO_SERVIDOR_DA_LOJA ? (
        <span className={`text-xs ${texto2}`}>Anexe pelo Regem na nuvem.</span>
      ) : (
        <Button type="button" size="sm" variant="outline" onClick={aoAbrir} aria-label={`Anexar a NFS-e de ${nome}`}>
          Anexar a NFS-e
        </Button>
      )}
      <Button type="button" size="sm" variant="outline" disabled>
        Finalizar e pagar
      </Button>
    </span>
  );
}

/** Antes do "Finalizar e pagar" do intermitente: a hora dele já sai na conta do dia, e pagar aqui também seria pagar duas vezes. */
export function AvisoDoIntermitente({ nome, valor, aoFechar, aoPagar }: { nome: string; valor: string; aoFechar: () => void; aoPagar: () => void }) {
  return (
    <Dialogo
      titulo={`Pagar ${nome} por aqui?`}
      alerta
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Cancelar
          </Button>
          <Link href="/contratacao?parte=contas" className={buttonVariants({ variant: 'outline' })}>
            Abrir Contas do dia
          </Link>
          <Button type="button" onClick={aoPagar}>
            Pagar aqui
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm">
        <p className="m-0 break-words">
          A hora {deQuem(primeiroNome(nome), null)} sai em Pessoas › Contratação › Contas do dia. Pague aqui só o que não está lá.
        </p>
        <p className={`m-0 break-words ${texto2}`}>
          Este pagamento é de <b className="whitespace-nowrap text-foreground">{valor}</b> e sai do caixa de entregas.
        </p>
      </div>
    </Dialogo>
  );
}
