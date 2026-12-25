'use client';

import { useState } from 'react';
import { api } from '@/lib/api';
import { Dialogo } from '@/components/ui/sobreposto';
import { Button } from '@/components/ui/button';

// "O PEDIDO JÁ ESTÁ COM A LOJA" (ERR-1921, 24/12/2026): o aceite pela nuvem de um pedido que o servidor da loja já recebeu foi
// recusado (409 `PEDIDO_NA_LOJA`). Lá ele é aceito sozinho, com ou sem internet; aceitar também por aqui faria uma segunda venda do
// mesmo pedido. A saída normal é esperar; "Aceitar assim mesmo" é para o servidor que não volta mais, e fica na auditoria com quem
// decidiu. O texto do meio é o do servidor (desde quando a loja está com o pedido, e se ela está sem sinal).

export function PedidoNaLojaDialogo({
  pedidoId,
  numero,
  mensagem,
  aoFechar,
  aoAceitar,
}: {
  pedidoId: string;
  /** O número como a tela o mostra ("#227"). */
  numero: string;
  mensagem: string;
  aoFechar: () => void;
  aoAceitar: () => void;
}) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  async function aceitar() {
    if (enviando) return;
    setEnviando(true);
    setErro(null);
    try {
      await api.aceitarDelivery(pedidoId, { mesmoNaLoja: true });
      aoAceitar();
    } catch (e) {
      setErro(e instanceof Error && e.message ? e.message : 'Não deu para aceitar o pedido. Tente de novo.');
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo={`O pedido ${numero} já está com a loja`}
      aoFechar={aoFechar}
      fecharNoFundo={!enviando}
      largura="sm"
      alerta
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aceitar} disabled={enviando}>
            {enviando ? 'Aceitando…' : 'Aceitar assim mesmo'}
          </Button>
          <Button type="button" onClick={aoFechar} disabled={enviando} data-foco-inicial>
            Esperar a loja
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm" data-pedido-na-loja>
        <p className="break-words">{mensagem}</p>
        <p className="text-secondary-foreground">
          Aceite por aqui só se o servidor da loja não vai mais voltar hoje e a loja vai trabalhar pela nuvem. A auditoria registra quem decidiu.
        </p>
        {erro && (
          <p role="alert" className="break-words rounded-md bg-destructive/10 px-3 py-2 font-medium">
            {erro}
          </p>
        )}
      </div>
    </Dialogo>
  );
}
