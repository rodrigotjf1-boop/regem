import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';

/** A ponte ligada: por qual computador o chat do iFood e da 99 passa e quando o cliente escreveu por último. */
export function PorOndeOChatPassa({ texto, aoFechar }: { texto: string; aoFechar: () => void }) {
  return (
    <Dialogo
      titulo="Por onde o chat passa"
      aoFechar={aoFechar}
      largura="sm"
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <p className="break-words text-sm">{texto}</p>
    </Dialogo>
  );
}
