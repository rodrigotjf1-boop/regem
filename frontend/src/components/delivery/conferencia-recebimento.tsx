'use client';

import { useState } from 'react';
import { FormaDoRecebimento, useFormasDoCadastro, useRecebimento } from '@/components/pdv/forma-do-recebimento';
import { Button } from '@/components/ui/button';
import { Dialogo } from '@/components/ui/sobreposto';
import type { FormaDoCadastro, ParteNaPorta } from '@/lib/forma-recebida';
import type { CorpoDoRecebimento } from '@/lib/pix-transferido';
import { centavosAReceber } from '@/lib/valor-na-porta';

type Pedido = NonNullable<Parameters<typeof centavosAReceber>[0]> & { id: string; numero?: number | string | null; naPorta?: ParteNaPorta[] | null };
type Props = { aoFechar: () => void; aoConfirmar: (pedido: Pedido, corpo: CorpoDoRecebimento) => Promise<void> };

/**
 * "Finalizar e pagar" do Painel (protótipo `mockups/regem-caixa-que-bate.html`, FT-1): a conferência do que o entregador trouxe, um
 * pedido por vez. Cada pedido abre do zero, com a forma dele (`key`).
 */
export function ConferenciaDoRecebimento({ fila, ...resto }: Props & { fila: Pedido[] }) {
  const cadastro = useFormasDoCadastro(true);
  const pedido = fila[0];
  if (!cadastro)
    return (
      <Dialogo titulo="Conferência do recebimento" aoFechar={resto.aoFechar} largura="sm">
        <p className="text-sm" role="status">Lendo as formas de pagamento…</p>
      </Dialogo>
    );
  return <Conferencia key={pedido.id} pedido={pedido} naFila={fila.length} cadastro={cadastro} {...resto} />;
}

function Conferencia({ pedido, naFila, cadastro, aoFechar, aoConfirmar }: Props & { pedido: Pedido; naFila: number; cadastro: FormaDoCadastro[] }) {
  // O que o cliente deve na porta: o total (com o frete, sem o desconto) menos a parte já paga no canal (CAR-C-03/D-04). É o mesmo
  // número que o servidor confere — e o valor que entra no caixa de entregas.
  const total = centavosAReceber(pedido) / 100;
  const r = useRecebimento({ naPorta: pedido.naPorta, cadastro, total });
  const [enviando, setEnviando] = useState(false);

  async function confirmar() {
    setEnviando(true);
    try {
      await aoConfirmar(pedido, r.corpo(true));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <Dialogo
      titulo="Conferência do recebimento"
      aoFechar={aoFechar}
      largura="sm"
      fecharNoFundo={false}
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={enviando}>Cancelar</Button>
          <Button type="button" onClick={() => void confirmar()} disabled={enviando || !!r.falta}>Confirmar recebimento</Button>
        </>
      }
    >
      <p className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span>
          Pedido #{pedido.numero ?? '—'} · a receber <b className="whitespace-nowrap">{total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b>
        </span>
        {naFila > 1 && <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-bold">{naFila} na fila</span>}
      </p>
      <FormaDoRecebimento r={r} comValor />
    </Dialogo>
  );
}
