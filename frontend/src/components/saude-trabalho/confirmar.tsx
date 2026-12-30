'use client';

import { QuadroDoEnvio } from '@/components/prazos-pessoas/quadro-do-envio';
import type { Envio } from '@/components/prazos-pessoas/use-envio';
import { Dica } from './pecas';

// A PERGUNTA ANTES DE TIRAR ou de liberar: o que é, em destaque, e o que acontece. O cursor começa no texto, e não no botão que confirma.

export function Confirmar({
  titulo,
  botao,
  oQue,
  dica,
  perigo = true,
  envio,
  voltarPara,
  aoFechar,
  aoEnviar,
}: {
  titulo: string;
  botao: string;
  oQue: { titulo: string; texto?: string } | null;
  dica: string;
  perigo?: boolean;
  envio: Envio;
  voltarPara: string;
  aoFechar: () => void;
  aoEnviar: () => void;
}) {
  return (
    <QuadroDoEnvio titulo={titulo} confirmar={botao} pronto perigo={perigo} largura="sm" voltarPara={voltarPara} envio={envio} aoFechar={aoFechar} aoEnviar={aoEnviar}>
      <div className="space-y-3 focus:outline-none" tabIndex={-1} data-foco-inicial>
        {oQue && (
          <p className="break-words rounded-md bg-secondary px-3 py-2">
            <b className="block">{oQue.titulo}</b>
            {oQue.texto}
          </p>
        )}
        <Dica>{dica}</Dica>
      </div>
    </QuadroDoEnvio>
  );
}
