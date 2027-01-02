'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Check, Copy, MapPin, MessageCircle } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { STATUS_DO_PEDIDO, hora, nomeDaOrigem } from '@/lib/atendimento';
import { brl } from '@/lib/calculadora-preco';
import { itemComEscolhas } from '@/lib/escolhas-do-item';
import { dataHoraNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';
import { toast } from '@/lib/toast';
import type { PedidoDoCaso } from './tipos';
import type { usePedidoDoCaso } from './use-pedido-do-caso';

/** "21:12"; de outro dia, com a data. */
const quando = (iso: string) => (hojeNaLoja(new Date(iso)) === hojeNaLoja() ? hora(iso) : dataHoraNaLoja(iso));

/** Como o cliente paga, numa frase: o que já entrou, o que falta receber e o troco. */
function fraseDoPagamento(p: PedidoDoCaso): string {
  const { forma, situacao, aReceber, trocoPara } = p.pagamento;
  if (situacao === 'sem_custo') return 'Sem custo';
  if (situacao === 'pago') return ['Pago', forma].filter(Boolean).join(' · ');
  // Cancelado não se recebe: a frase da entrega mandaria cobrar.
  if (p.situacao === 'cancelado') return ['Não foi pago', forma].filter(Boolean).join(' · ');
  if (situacao === 'aguardando') return forma && /pix/i.test(forma) ? 'Aguardando o Pix' : ['Aguardando o pagamento', forma].filter(Boolean).join(' · ');
  return [`Recebe ${brl(aReceber)} ${p.tipo === 'retirada' ? 'na retirada' : 'na entrega'}`, forma, trocoPara ? `troco para ${brl(trocoPara)}` : null].filter(Boolean).join(' · ');
}

function Linha({ rotulo, forte = true, children }: { rotulo: string; forte?: boolean; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-4 py-1">
      <dt className="min-w-24 break-words text-secondary-foreground">{rotulo}</dt>
      <dd className={`min-w-0 break-words text-right ${forte ? 'font-semibold' : ''}`}>{children}</dd>
    </div>
  );
}

function Endereco({ endereco, referencia }: { endereco: string; referencia: string | null }) {
  const [copiado, setCopiado] = useState(false);
  useEffect(() => {
    if (!copiado) return;
    const t = setTimeout(() => setCopiado(false), 2500);
    return () => clearTimeout(t);
  }, [copiado]);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(endereco);
      setCopiado(true);
    } catch {
      toast.error('Não consegui copiar. Selecione o endereço e copie.');
    }
  }

  return (
    <section aria-label="Endereço de entrega" className="rounded-lg bg-secondary/60 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <MapPin className="h-4 w-4 flex-none" aria-hidden="true" />
          Endereço de entrega
        </h3>
        <Button type="button" variant="ghost" size="sm" aria-label="Copiar o endereço" onClick={() => void copiar()}>
          {copiado ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
          <span aria-live="polite">{copiado ? 'Copiado' : 'Copiar'}</span>
        </Button>
      </div>
      <p className="break-words">{endereco}</p>
      {referencia && <p className="break-words text-secondary-foreground">{referencia}</p>}
    </section>
  );
}

function Itens({ pedido: p }: { pedido: PedidoDoCaso }) {
  return (
    <section aria-label="Itens do pedido">
      <h3 className="mb-1 font-semibold">Itens do pedido</h3>
      {p.itens.length === 0 ? (
        <p className="text-secondary-foreground">Os itens deste pedido não vieram. Veja em Delivery.</p>
      ) : (
        <ul>
          {p.itens.map((it, i) => {
            // O nosso cardápio põe as escolhas no fim do nome; a peça só as separa quando sabe que elas existem.
            const { nome, escolhas } = itemComEscolhas({ descricao: it.descricao, quantidade: it.quantidade, complementos: it.complementos, opcaoIds: it.temOpcoes ? ['sim'] : undefined });
            return (
              <li key={`${i}-${it.descricao}`} className="flex min-w-0 items-baseline justify-between gap-4 py-1.5">
                <div className="min-w-0">
                  <p className="break-words">
                    <span className="font-mono text-sm text-secondary-foreground">{it.quantidade.toLocaleString('pt-BR')}×</span> {nome}
                  </p>
                  {escolhas.map((e, k) => (
                    <p key={`${k}-${e}`} className="break-words pl-6 text-secondary-foreground">
                      {e}
                    </p>
                  ))}
                  {it.observacao && <p className="break-words pl-6 font-medium">Obs.: {it.observacao}</p>}
                </div>
                <span className="flex-none whitespace-nowrap font-mono text-sm">{brl(it.valor)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Miolo({ pedido: p, aoFalarComOEntregador }: { pedido: PedidoDoCaso; aoFalarComOEntregador?: () => void }) {
  const cancelado = p.situacao === 'cancelado';
  return (
    <div className="space-y-4 text-base">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 break-words text-lg font-semibold">{p.cliente ?? 'Cliente'}</p>
        <p className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${cancelado ? 'bg-destructive/10 text-destructive' : 'bg-secondary'}`}>{STATUS_DO_PEDIDO[p.situacao] ?? p.situacao}</p>
      </div>

      <dl>
        <Linha rotulo="Recebido">
          {quando(p.recebidoEm)} · {nomeDaOrigem(p.canal)}
        </Linha>
        {p.agendadoPara && <Linha rotulo="Agendado para">{quando(p.agendadoPara)}</Linha>}
        {p.previstoPara && !cancelado && <Linha rotulo="Previsto">{quando(p.previstoPara)}</Linha>}
        {p.tipo === 'retirada' && p.prontoEm && <Linha rotulo="Ficou pronto">{quando(p.prontoEm)}</Linha>}
        {p.saiuEm && p.tipo !== 'retirada' && <Linha rotulo="Saiu para a entrega">{quando(p.saiuEm)}</Linha>}
        {p.entregueEm && <Linha rotulo={p.tipo === 'retirada' ? 'Retirado' : 'Entregue'}>{quando(p.entregueEm)}</Linha>}
        {p.canceladoEm && <Linha rotulo="Cancelado">{quando(p.canceladoEm)}</Linha>}
        {p.motivoCancelamento && <Linha rotulo="Motivo">{p.motivoCancelamento}</Linha>}
        {p.entregador && !aoFalarComOEntregador && <Linha rotulo="Entregador">{p.entregador}</Linha>}
      </dl>

      {p.tipo === 'retirada' ? <p className="rounded-lg bg-secondary/60 p-3 font-semibold">O cliente retira na loja</p> : p.endereco && <Endereco endereco={p.endereco} referencia={p.referencia} />}

      {aoFalarComOEntregador && (
        <Button type="button" variant="outline" className="h-auto min-h-11 w-full whitespace-normal" onClick={aoFalarComOEntregador}>
          <MessageCircle className="h-4 w-4 flex-none" aria-hidden="true" />
          <span className="min-w-0 break-words">Falar com {p.entregador ?? 'o entregador'}</span>
        </Button>
      )}

      {p.observacao && (
        <section aria-label="Observação do pedido">
          <h3 className="font-semibold">Observação</h3>
          <p className="whitespace-pre-line break-words">{p.observacao}</p>
        </section>
      )}

      <Itens pedido={p} />

      <dl className="border-t border-border pt-2">
        {p.taxaEntrega > 0 && (
          <Linha rotulo="Entrega" forte={false}>
            <span className="whitespace-nowrap font-mono text-sm">{brl(p.taxaEntrega)}</span>
          </Linha>
        )}
        {p.descontos.map((d, i) => (
          <Linha key={`${i}-${d.rotulo}`} rotulo={d.rotulo} forte={false}>
            <span className="whitespace-nowrap font-mono text-sm">- {brl(d.valor)}</span>
          </Linha>
        ))}
        <Linha rotulo="Total">
          <span className="whitespace-nowrap font-mono text-lg">{brl(p.total)}</span>
        </Linha>
        <Linha rotulo="Pagamento">{fraseDoPagamento(p)}</Linha>
      </dl>
    </div>
  );
}

/** "Pedido #162" na faixa do caso: o que quem conversa com o cliente precisa ver, só leitura. O resto do pedido segue em Delivery. */
export function GavetaDoPedido({ leitura, aoFechar, aoFalarComOEntregador }: { leitura: ReturnType<typeof usePedidoDoCaso>; aoFechar: () => void; aoFalarComOEntregador?: () => void }) {
  const { pedido: p, lendo, erro, reler } = leitura;
  // O caso pode estar aberto há minutos: a gaveta mostra o pedido de agora.
  useEffect(() => reler(), [reler]);

  const tentar = (
    <Button type="button" variant="outline" disabled={lendo} onClick={reler}>
      {lendo ? 'Lendo…' : 'Tentar de novo'}
    </Button>
  );
  return (
    <Gaveta
      titulo={p?.numero ? `Pedido #${p.numero.replace(/^#/, '')}` : 'Pedido'}
      aoFechar={aoFechar}
      fecharNoFundo
      rodape={
        <>
          <Link href="/delivery" className={buttonVariants({ variant: 'outline' })}>
            Abrir no Delivery
          </Link>
          <Button type="button" variant="outline" onClick={aoFechar}>
            Voltar à conversa
          </Button>
        </>
      }
    >
      {p ? (
        <>
          {erro && (
            <div role="alert" className="mb-4 space-y-2 rounded-md bg-destructive/10 px-3 py-2 text-sm">
              <p className="break-words">Não consegui atualizar o pedido agora: esta é a última leitura. {erro}</p>
              {tentar}
            </div>
          )}
          <Miolo pedido={p} aoFalarComOEntregador={aoFalarComOEntregador} />
        </>
      ) : erro ? (
        <div role="alert" className="space-y-3 py-6 text-center">
          <p className="break-words">{erro}</p>
          {tentar}
        </div>
      ) : (
        <p role="status" className="py-6 text-center text-secondary-foreground">
          {lendo ? 'Lendo o pedido…' : 'Não encontrei o pedido deste caso.'}
        </p>
      )}
    </Gaveta>
  );
}
