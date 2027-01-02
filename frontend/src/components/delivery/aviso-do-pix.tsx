'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';

/* eslint-disable @typescript-eslint/no-explicit-any */

// CANCELAR DEVOLVE DINHEIRO (pedido do dono, 02/01/2027: "cancelamentos pagos no pix online perguntar antes e com atenção avisando que
// o valor estorna e volta ao cliente"). O mesmo aviso em todo diálogo que cancela — o Painel, a Retirada, o Atendimento, os Cupons do
// balcão e os do delivery —, e o botão que cancela só libera depois da confirmação daqui. Quem diz quanto volta é o servidor
// (`delivery/volta-no-pix.ts`): no pedido que não devolve nada pelo Pix, o aviso nem aparece. Sem a resposta do servidor, a tela não
// supõe que nada volta: diz que não sabe e pede a confirmação do mesmo jeito.

const brl = (n: number) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** O que a tela já sabe do pedido. `valor`: o `voltaNoPix` do servidor (`null` = nada volta; ausente = a tela lê pelo pedido). */
export type FonteDoPix = {
  valor?: number | null;
  /** Volta alguma coisa? Vem junto quando o valor fica oculto (sem "Ver valores em R$"). */
  volta?: boolean;
  pedidoId?: string | null;
};
export type AvisoDoPix = {
  estado: 'nada' | 'lendo' | 'volta' | 'nao_li';
  valor: number | null;
  ciente: boolean;
  setCiente: (v: boolean) => void;
  /** O botão que cancela pode ser tocado: nada volta, ou a pessoa confirmou. */
  liberado: boolean;
  reler: () => void;
};

/** `aberto`: a leitura só é feita com o cancelamento na tela (o detalhe do pedido abre antes dele). */
export function useAvisoDoPix({ valor, volta, pedidoId }: FonteDoPix, aberto = true): AvisoDoPix {
  const sabe = valor !== undefined || volta !== undefined;
  const [lido, setLido] = useState<{ valor: number | null } | 'lendo' | 'falhou'>('lendo');
  const [ciente, setCiente] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const reler = useCallback(() => {
    if (!pedidoId) return setLido('falhou');
    setLido('lendo');
    void ler(
      () => api.voltaNoPixDoPedido(pedidoId),
      (r: any) => setLido(r && 'voltaNoPix' in r ? { valor: r.voltaNoPix == null ? null : Number(r.voltaNoPix) } : 'falhou'),
      () => setLido('falhou'),
    );
  }, [ler, pedidoId]);
  useEffect(() => {
    if (!sabe && aberto) reler();
  }, [sabe, aberto, reler]);
  // Outro pedido no mesmo diálogo, ou o valor mudou: a confirmação era do que estava escrito antes.
  const doValor = `${pedidoId ?? ''}|${valor ?? ''}|${volta ?? ''}|${typeof lido === 'object' ? lido.valor : ''}`;
  useEffect(() => setCiente(false), [doValor]);

  const estado: AvisoDoPix['estado'] = sabe
    ? (volta ?? valor != null) ? 'volta' : 'nada'
    : lido === 'lendo' ? 'lendo' : lido === 'falhou' ? 'nao_li' : lido.valor != null ? 'volta' : 'nada';
  return {
    estado,
    valor: sabe ? valor ?? null : typeof lido === 'object' ? lido.valor : null,
    ciente,
    setCiente,
    liberado: estado === 'nada' || (ciente && estado !== 'lendo'),
    reler,
  };
}

export function AvisoDoPix({ id, m }: { id: string; m: AvisoDoPix }) {
  if (m.estado === 'nada') return null;
  if (m.estado === 'lendo')
    return (
      <p role="status" className="rounded-lg border border-border px-3 py-2 text-sm text-secondary-foreground">
        Conferindo se este pedido foi pago no Pix…
      </p>
    );
  const quanto = m.valor != null ? brl(m.valor) : null;
  return (
    <div role="group" aria-labelledby={`${id}-titulo`} className="space-y-2 rounded-lg border-2 border-destructive bg-destructive/10 p-3 text-sm text-foreground" data-aviso-do-pix>
      {m.estado === 'volta' ? (
        <>
          <p id={`${id}-titulo`} className="font-display text-base font-bold">
            ⚠️ Atenção: {quanto ? <span className="whitespace-nowrap">{quanto}</span> : 'o valor pago'} volta para o cliente
          </p>
          <p>Ele pagou no Pix online. Ao cancelar, o valor é estornado e volta sozinho para a conta dele. Não dá para desfazer.</p>
        </>
      ) : (
        <>
          <p id={`${id}-titulo`} className="font-display text-base font-bold">⚠️ Atenção: não consegui conferir o pagamento</p>
          <p>Se o cliente pagou no Pix online, ao cancelar o valor é estornado e volta sozinho para a conta dele. Não dá para desfazer.</p>
          <Button type="button" variant="outline" size="sm" onClick={m.reler}>Tentar de novo</Button>
        </>
      )}
      <label htmlFor={`${id}-ciente`} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-destructive/50 bg-background px-3 py-2 font-semibold">
        <input id={`${id}-ciente`} type="checkbox" className="h-5 w-5 flex-none accent-[hsl(var(--destructive))]" checked={m.ciente} onChange={(e) => m.setCiente(e.target.checked)} />
        <span className="min-w-0">{m.estado === 'nao_li' ? 'Sim, cancelar mesmo assim' : `Sim, devolver ${quanto ?? 'o valor'} ao cliente`}</span>
      </label>
    </div>
  );
}
