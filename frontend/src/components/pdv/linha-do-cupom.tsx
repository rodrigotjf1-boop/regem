'use client';

import { rotuloSenha } from '@/lib/senha';
import { origemDaVenda, type CupomDoBalcao } from '@/lib/cupons-do-balcao';

const brl = (n: unknown) => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const hora = (d?: string | null) => (d ? new Date(d).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

/** Uma venda na lista de Cupons e no "Buscar / cancelar cupom": a senha com a letra, de onde é, a hora, a situação e o valor. */
export function LinhaDoCupom({ cupom: c, aoAbrir }: { cupom: CupomDoBalcao; aoAbrir: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => aoAbrir(c.id)}
      className="flex w-full items-center gap-3 rounded-lg border border-border p-3 text-left hover:border-primary/50"
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {c.senha != null && <span className="font-mono text-base font-bold">{rotuloSenha(c.senha, c.senhaPrefixo)}</span>}
          <span className="min-w-0 break-words font-medium">{origemDaVenda(c)}</span>
          {c.status === 'cancelada' ? (
            <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-xs text-destructive">cancelada</span>
          ) : c.status === 'falha' ? (
            <span className="rounded bg-destructive/10 px-1.5 py-0.5 text-xs font-medium text-destructive">falha no pagamento</span>
          ) : (
            <span className="rounded bg-ok/10 px-1.5 py-0.5 text-xs text-ok">fechada</span>
          )}
          {c.status === 'fechada' && c.cancelamentoPedidoEm && (
            <span className="rounded bg-warn/10 px-1.5 py-0.5 text-xs font-medium text-warn">cancelamento pedido</span>
          )}
          {c.forma && <span className="text-xs capitalize text-muted-foreground">{c.forma}</span>}
          {c.equipamentoNome && (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground" title="Equipamento de origem">
              {c.equipamentoNome}
            </span>
          )}
        </div>
        {c.status === 'falha' && c.motivoCancelamento && <span className="mt-0.5 block text-xs text-destructive">{c.motivoCancelamento}</span>}
        <span className="text-xs text-muted-foreground">{hora(c.canceladaEm ?? c.fechadaEm ?? c.abertaEm)}</span>
      </div>
      <span
        className={`whitespace-nowrap font-mono text-sm font-bold ${c.status === 'cancelada' ? 'text-muted-foreground line-through' : c.status === 'falha' ? 'text-muted-foreground' : ''}`}
      >
        {brl(c.total)}
      </span>
    </button>
  );
}
