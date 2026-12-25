'use client';

import { useId, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { texto2 } from '@/components/ui/lista';
import { toast } from '@/lib/toast';
import type { TextoParaMandar } from '@/lib/api-leitor';

// LEITOR DE DOCUMENTOS — o texto para o advogado, o corretor, a empresa ou a contabilidade: só os fatos do papel, para copiar. Nada sai
// daqui sozinho.

export function DialogoDoTexto({ mandar, aoFechar }: { mandar: TextoParaMandar; aoFechar: () => void }) {
  const id = useId();
  const caixa = useRef<HTMLTextAreaElement>(null);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(mandar.texto);
      toast.success('Texto copiado.');
    } catch {
      caixa.current?.select();
      toast.error('Não consegui copiar sozinho. O texto está marcado: aperte Ctrl+C.');
    }
  };
  return (
    <Dialogo
      titulo={mandar.titulo}
      aoFechar={aoFechar}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Fechar
          </Button>
          <Button type="button" data-foco-inicial="" onClick={copiar}>
            Copiar o texto
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        <Label htmlFor={id}>A mensagem</Label>
        <textarea
          id={id}
          ref={caixa}
          readOnly
          rows={12}
          value={mandar.texto}
          className="w-full rounded-md border border-input bg-card px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className={`text-sm ${texto2}`}>O Regem não manda nada: copie, mande você e junte o arquivo do papel.</p>
      </div>
    </Dialogo>
  );
}
