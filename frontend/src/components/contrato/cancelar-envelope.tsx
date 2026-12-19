'use client';

import { useState } from 'react';
import type { EnvelopeDoContrato } from '@/lib/api-contrato';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';

// CANCELAR O ENVELOPE (o "refazer" da gaveta do contrato): o que ainda não foi assinado deixa de valer e a gaveta oferece
// montar um novo. O assinado ou anexado não se cancela — o servidor recusa (para mudar o contrato, termo aditivo). Cada
// frase sai do que o servidor faz no `cancelar` (V39): o link da ZapSign é fechado lá, e a lista do que falta volta a pedir.

export function CancelarEnvelope({
  envelope,
  quem,
  aoFechar,
  aoCancelar,
}: {
  envelope: EnvelopeDoContrato;
  quem: string;
  aoFechar: () => void;
  /** `true` = cancelado (o diálogo fecha). */
  aoCancelar: () => Promise<boolean>;
}) {
  const [gravando, setGravando] = useState(false);
  const termo = envelope.tipo === 'termo_imagem';
  const oQue = termo ? 'o termo de imagem e voz' : 'o envelope do contrato';

  async function cancelar() {
    setGravando(true);
    const ok = await aoCancelar();
    setGravando(false);
    if (ok) aoFechar();
  }

  return (
    <Dialogo
      titulo={termo ? `Cancelar o termo de ${quem}?` : `Cancelar o envelope de ${quem}?`}
      alerta
      fecharNoFundo={false}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} data-foco-inicial>
            Voltar
          </Button>
          <Button type="button" variant="destructive" disabled={gravando} onClick={() => void cancelar()}>
            {gravando ? 'Cancelando…' : termo ? 'Cancelar o termo' : 'Cancelar o envelope'}
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm">
        {envelope.situacao === 'enviado' ? (
          <p className="m-0">
            O link de assinatura deixa de valer para {quem} e para quem assina pela loja: o Regem fecha o documento na assinatura pela internet.
          </p>
        ) : envelope.modo === 'papel' ? (
          <p className="m-0">
            O papel impresso deixa de valer. Se ele já foi assinado pelas duas partes, não cancele: anexe a cópia.
          </p>
        ) : (
          <p className="m-0">{termo ? 'O termo' : 'O envelope'} deixa de valer, sem ter saído para assinar.</p>
        )}
        <p className="m-0">
          Depois, monte {oQue} de novo: ele sai com os dados de agora.
          {!termo && ' Até lá, o contrato segue em falta na admissão.'}
        </p>
      </div>
    </Dialogo>
  );
}
