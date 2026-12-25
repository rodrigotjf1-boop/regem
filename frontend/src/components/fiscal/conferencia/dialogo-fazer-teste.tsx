'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import { apiConferenciaFiscal } from '@/lib/api-conferencia-fiscal';
import { toast } from '@/lib/toast';
import { uuid } from '@/lib/uuid';
import { Faixa } from './faixa';
import { useEnvio } from './use-envio';

/** "Fazer a nota de teste?": o que ela é e o que ela não mexe. A chave é do diálogo: repetir sem resposta não faz outra nota (V149). */
export function DialogoFazerTeste({ lojaId, antes, aoFechar, aoMudar, voltarPara }: {
  lojaId: string;
  antes: string[];
  aoFechar: () => void;
  aoMudar: () => void;
  voltarPara: string;
}) {
  const [chave] = useState(uuid);
  const envio = useEnvio(aoMudar, aoFechar);
  const fazer = () =>
    void envio.enviar(() => apiConferenciaFiscal.fazerNotaDeTeste(lojaId, chave), {
      avisar: ({ ultima }) => (ultima.estado === 'passou' ? toast.success(ultima.titulo) : toast.info(ultima.titulo, 9000)),
      aoDarCerto: aoFechar,
    });
  return (
    <Dialogo
      titulo="Fazer a nota de teste?"
      aoFechar={aoFechar}
      fecharNoFundo={false}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={envio.enviando}>
            Voltar
          </Button>
          <Button type="button" className="h-auto min-h-11 whitespace-normal" onClick={fazer} disabled={envio.enviando}>
            {envio.enviando ? 'Fazendo…' : 'Fazer a nota de teste'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <ul className="list-disc space-y-1 pl-5">
          {antes.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        {envio.enviando && <p role="status">Esperando a SEFAZ. Pode levar até um minuto.</p>}
        {envio.erro && <Faixa tom="critico" texto={envio.erro} alerta />}
      </div>
    </Dialogo>
  );
}
