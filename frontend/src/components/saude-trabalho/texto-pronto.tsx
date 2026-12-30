'use client';

import { useId, useState } from 'react';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { Dica } from './pecas';

// O TEXTO PRONTO: o Regem escreve, e a pessoa confere, muda o que quiser, copia e manda do jeito dela (o recado a quem fez o programa de
// riscos, as cópias da comunicação do acidente). Nada sai daqui, e o que a pessoa mudou não volta ao servidor.

export function TextoPronto({ titulo, texto, voltarPara, aoFechar }: { titulo: string; texto: string; voltarPara: string; aoFechar: () => void }) {
  const id = useId();
  const [t, setT] = useState(texto);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(t);
      toast.success('Texto copiado.');
    } catch {
      toast.error('Não consegui copiar. Selecione o texto e copie à mão.');
    }
  };
  return (
    <Dialogo
      titulo={titulo}
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!t.trim()} onClick={() => void copiar()}>
            Copiar
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <div className="space-y-1">
          <Label htmlFor={`${id}-texto`}>O texto</Label>
          <textarea id={`${id}-texto`} rows={9} value={t} onChange={(e) => setT(e.target.value)} className={cn(AREA_DE_TEXTO, 'break-words')} />
        </div>
        <Dica>Você confere e manda.</Dica>
      </div>
    </Dialogo>
  );
}
