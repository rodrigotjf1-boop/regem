'use client';

import { useId, useState } from 'react';
import { AREA_DE_TEXTO, BOTAO_DO_PE } from '@/components/financeiro/contas/pecas';
import { Dica } from '@/components/seguranca-alimentos/pecas';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Dialogo } from '@/components/ui/sobreposto';
import { toast } from '@/lib/toast';

// A RESPOSTA A QUEM PASSOU MAL: um texto pronto, que a pessoa muda como quiser. Daqui ele vai para o campo da conversa do caso, e quem
// aperta "Enviar" é ela. Onde a conversa não abre aqui, o texto se copia. Nada sai deste diálogo para o cliente.

const MAIOR = 1000;

export function AResposta({ texto: pronto, voltarPara, aoFechar, aoFalar }: { texto: string; voltarPara: string; aoFechar: () => void; aoFalar?: (texto: string) => void }) {
  const id = useId();
  const [texto, setTexto] = useState(pronto);
  const limpo = texto.trim();
  const usar = async () => {
    if (!limpo) return;
    if (aoFalar) {
      aoFechar();
      // Depois de o diálogo fechar: é o campo da conversa que fica com o cursor.
      requestAnimationFrame(() => aoFalar(limpo));
      toast.success('O texto está no campo da conversa. Confira e envie.');
      return;
    }
    try {
      await navigator.clipboard.writeText(limpo);
      toast.success('Texto copiado.');
      aoFechar();
    } catch {
      toast.error('Não deu para copiar. Selecione o texto e copie.');
    }
  };
  return (
    <Dialogo
      titulo="A resposta ao cliente"
      aoFechar={aoFechar}
      voltarPara={voltarPara}
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar
          </Button>
          <Button type="button" className={BOTAO_DO_PE} disabled={!limpo} onClick={() => void usar()}>
            {aoFalar ? 'Levar para a conversa' : 'Copiar o texto'}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <Label htmlFor={`${id}-texto`}>O texto</Label>
        <textarea id={`${id}-texto`} rows={9} maxLength={MAIOR} className={AREA_DE_TEXTO} value={texto} onChange={(e) => setTexto(e.target.value)} />
        <Dica>Não diz que foi nem que não foi a nossa comida. Quem manda é você.</Dica>
      </div>
    </Dialogo>
  );
}
