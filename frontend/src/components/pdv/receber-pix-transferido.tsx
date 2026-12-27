'use client';

import { useState } from 'react';
import { ConferenciaPixTransferido } from '@/components/pdv/conferencia-pix-transferido';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { conferenciaParaEnviar, CONFERENCIA_VAZIA, faltaNaConferencia, type ConferenciaEnviada } from '@/lib/pix-transferido';

/** "Receber R$ X em Pix transferido": a conferência antes de fechar a venda no balcão, a mesa ou a comanda. */
export function ReceberPixTransferido({ valor, chave, enviando = false, aoConfirmar, aoFechar, voltarPara }: {
  valor: number;
  chave: string | null;
  enviando?: boolean;
  aoConfirmar: (conferencia: ConferenciaEnviada) => void;
  aoFechar: () => void;
  voltarPara?: string;
}) {
  const [conferencia, setConferencia] = useState(CONFERENCIA_VAZIA);
  return (
    <Dialogo
      titulo={`Receber ${valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} em Pix transferido`}
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>Voltar</Button>
          <Button type="button" disabled={enviando || !!faltaNaConferencia(conferencia)} onClick={() => aoConfirmar(conferenciaParaEnviar(conferencia, true))}>
            {enviando ? 'Finalizando…' : 'Confirmar e receber'}
          </Button>
        </>
      }
    >
      <ConferenciaPixTransferido valor={conferencia} aoMudar={setConferencia} chave={chave} comNome />
    </Dialogo>
  );
}
