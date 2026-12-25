'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import type { Visto } from '@/lib/conferencia-fiscal';
import { toast } from '@/lib/toast';
import { Faixa } from './faixa';
import { useEnvio } from './use-envio';

/** "Pedir ao presidente?": do gerente, que não corrige (FR-12). O servidor diz quando o pedido já tinha sido feito, ou quando ninguém o recebe. */
export function DialogoPedir({ produto, aoFechar, aoMudar, voltarPara }: {
  produto: Visto & { nome: string };
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const [p] = useState(produto);
  const envio = useEnvio(aoMudar, aoFechar);
  return (
    <Dialogo
      titulo="Pedir ao presidente?"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={envio.enviando}>
            Voltar
          </Button>
          <Button
            type="button"
            disabled={envio.enviando}
            onClick={() =>
              void envio.enviar(() => apiConferenciaFiscal.pedir(p), {
                avisar: (r) => (r.avisado ? toast.success(r.mensagem) : toast.info(r.mensagem, 9000)),
                aoDarCerto: aoFechar,
              })
            }
          >
            {envio.enviando ? 'Pedindo…' : 'Pedir'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <p className="break-words">
          <b className="block">{p.nome}</b>
          O pedido vai pela caixa &quot;Para você&quot; do Mister, com o produto e o que falta.
        </p>
        {envio.erro && <Faixa tom="critico" texto={envio.erro} alerta />}
      </div>
    </Dialogo>
  );
}
