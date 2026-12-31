'use client';

import { useEffect, useState } from 'react';
import { lerCancelamentosDisponivel } from '@/lib/api-cancelamentos';
import { NO_SERVIDOR_DA_LOJA } from '@/components/ui/so-pela-nuvem';

// ANTES DE ACEITAR UM ACORDO (AP-10): quem aceita paga a parte combinada e não contesta depois; quem recusa ainda tem 7 dias. Aparece em
// Atendimento, acima dos botões da disputa do iFood, para todos os que atendem. O ajuste é do presidente.

/** `parte`: a disputa é de parte do pedido. */
export function AsDuasSaidas({ parte = true }: { parte?: boolean }) {
  return (
    <dl className="space-y-2 text-sm">
      <div className="min-w-0">
        <dt className="font-bold">Aceitar o acordo</dt>
        <dd className="break-words">{parte ? 'Você paga a parte combinada, e acabou.' : 'O cliente recebe o valor de volta, e acabou.'} Não dá para contestar depois.</dd>
      </div>
      <div className="min-w-0">
        <dt className="font-bold">Recusar</dt>
        <dd className="break-words">O iFood decide. Se ele cancelar sem pagar, você tem 7 dias para contestar.</dd>
      </div>
    </dl>
  );
}

const TENTA_DE_NOVO_MS = 10_000;

export function AntesDeAceitar({ parte }: { parte: boolean }) {
  const [mostra, setMostra] = useState(false);
  useEffect(() => {
    if (NO_SERVIDOR_DA_LOJA) return;
    let viva = true;
    let relogio: ReturnType<typeof setTimeout> | undefined;
    // A disputa tem prazo: a leitura que falha é refeita enquanto o caso está aberto.
    const ler = () =>
      void lerCancelamentosDisponivel().then(
        (d) => viva && setMostra(d.acordo),
        () => {
          if (viva) relogio = setTimeout(ler, TENTA_DE_NOVO_MS);
        },
      );
    ler();
    return () => {
      viva = false;
      clearTimeout(relogio);
    };
  }, []);
  if (!mostra) return null;
  return (
    <div role="note" aria-label="Antes de aceitar um acordo" className="rounded-md border border-info/30 bg-info/10 px-3 py-2">
      <AsDuasSaidas parte={parte} />
    </div>
  );
}
