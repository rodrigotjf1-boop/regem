'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { brl } from '@/components/ui/lista';
import { SeloDoNivel } from '@/components/atendimento/selo-do-nivel';
import { ROTULO_DO_TIPO } from '@/lib/atendimento';
import { dataHoraNaLoja } from '@/lib/hoje-na-loja';
import { resumoDaMudanca, type Mudanca } from '@/lib/pedido-alterado';
import { tempoDe, textoDaEntrega, textoDoPagamento, type Desempenho, type ItemDaLista, type QualLista } from '@/lib/desempenho-do-atendente';
import type { Nivel } from '@/lib/triagem';
import type { ConsultaDoDesempenho } from './desempenho-do-atendente';

/* eslint-disable @typescript-eslint/no-explicit-any */

// As GAVETAS do desempenho do atendente (protótipo `regem-desempenho-atendente.html`): "Conversas atendidas" (só os números —
// a conversa fica no caso, com o acesso de sempre), "Pedidos registrados no WhatsApp", "O que o atendente mudou" e "Passou à
// equipe" (as 50 mais recentes, pelas MESMAS condições do número, e o total à parte). O pedido do delivery não abre por
// endereço: a gaveta mostra o número dele; o caso abre na Central (`/atendimento?caso=`).

export type QualGaveta = 'conversas' | QualLista;

const TITULO: Record<QualGaveta, string> = {
  conversas: 'Conversas atendidas',
  pedidos: 'Pedidos registrados no WhatsApp',
  mudancas: 'O que o atendente mudou',
  equipe: 'Passou à equipe',
};
const quando = (iso: string | null) => dataHoraNaLoja(iso, { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const pedido = (n: string | null) => (n ? `Pedido ${n}` : 'Pedido');
/** O `mudanca` gravado, com `itens` sempre lista (a alteração antiga pode não ter a chave). */
const mudancaSegura = (m: unknown): Mudanca | null =>
  m && typeof m === 'object' ? ({ ...(m as any), itens: Array.isArray((m as any).itens) ? (m as any).itens : [] } as Mudanca) : null;

export function GavetaDoDesempenho({
  qual,
  dados,
  consulta,
  todas,
  aoFechar,
}: {
  qual: QualGaveta;
  dados: Desempenho;
  consulta: ConsultaDoDesempenho;
  todas: boolean;
  aoFechar: () => void;
}) {
  const [lista, setLista] = useState<{ total: number; itens: ItemDaLista[]; limite: number } | null>(null);
  const [erro, setErro] = useState(false);
  const vez = useRef(0);

  const ler = useCallback(async () => {
    if (qual === 'conversas') return;
    const n = ++vez.current;
    setErro(false);
    try {
      const r: any = await api.atendimentoDesempenhoLista(qual, consulta, todas);
      if (n !== vez.current) return;
      setLista({ total: Number(r?.total) || 0, itens: Array.isArray(r?.itens) ? r.itens : [], limite: Number(r?.limite) || 50 });
    } catch {
      if (n === vez.current) setErro(true);
    }
  }, [qual, consulta, todas]);
  useEffect(() => {
    void ler();
  }, [ler]);

  const cv = dados.conversas;
  const ng = dados.negocio;
  const car = dados.carrinhos;
  const total =
    qual === 'conversas' ? cv?.conversas : qual === 'equipe' ? dados.equipe?.total : qual === 'pedidos' ? ng?.pedidos.quantos : ng ? ng.mudancas.total + ng.cancelamentos : null;

  return (
    <Gaveta
      titulo={`${TITULO[qual]}${total != null ? ` · ${total.toLocaleString('pt-BR')}` : ''}`}
      aoFechar={aoFechar}
      fecharNoFundo
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Fechar
        </Button>
      }
    >
      <div className="space-y-3">
        {qual === 'conversas' && (
          <>
            <p className="text-sm">
              Uma conversa é um cliente num dia em que o atendente respondeu. &quot;Resolveu sozinho&quot; é a conversa do dia em que o atendente não abriu
              caso para a equipe.
            </p>
            {cv ? (
              <Pares
                itens={[
                  ['Com pedido ou mudança', cv.comAcao],
                  ['Só dúvidas', Math.max(0, cv.conversas - cv.passaram - cv.comAcao)],
                  ['Passaram à equipe', cv.passaram],
                  ['Clientes diferentes', cv.clientes],
                ]}
              />
            ) : (
              <p className="text-sm text-secondary-foreground">— (não deu para ler as conversas)</p>
            )}
            {dados.conversasSoDe30Dias && <p className="text-xs text-secondary-foreground">As conversas contam só os últimos 30 dias do período.</p>}
          </>
        )}

        {qual === 'pedidos' && car && (
          <Pares
            itens={[
              ['Carrinhos começados', car.comecados],
              ['Registrados', car.registrados],
              ['Abandonados', car.abandonados],
              ['Valor dos pedidos registrados', ng ? brl(ng.pedidos.centavos / 100) : '—'],
            ]}
          />
        )}

        {qual !== 'conversas' &&
          (erro ? (
            <div className="rounded-md border border-dashed border-input px-3 py-4 text-center">
              <p className="text-sm">Não deu para ler a lista agora.</p>
              <Button type="button" className="mt-2" onClick={() => void ler()}>
                Tentar de novo
              </Button>
            </div>
          ) : !lista ? (
            <p aria-busy="true" className="text-sm text-secondary-foreground">
              Lendo a lista…
            </p>
          ) : !lista.itens.length ? (
            <p className="text-sm text-secondary-foreground">Nada neste período.</p>
          ) : (
            <ul className="space-y-2">
              {lista.itens.map((i) => (
                <li key={`${i.tipo}-${i.id}`} className="space-y-1 rounded-md border border-border px-3 py-2">
                  <Linha item={i} />
                </li>
              ))}
              {lista.total > lista.itens.length && (
                <li className="text-xs text-secondary-foreground">
                  Mostrando os {lista.itens.length} mais recentes de {lista.total.toLocaleString('pt-BR')}.
                </li>
              )}
            </ul>
          ))}
        {qual === 'equipe' && <p className="text-xs text-secondary-foreground">A lista segue o mesmo período e a mesma loja. O texto da conversa fica no caso, com o acesso de sempre.</p>}
      </div>
    </Gaveta>
  );
}

function Linha({ item: i }: { item: ItemDaLista }) {
  if (i.tipo === 'caso')
    return (
      <>
        <b className="block text-sm">
          {i.cliente || 'Cliente'}
          {i.pedidoNumero ? ` · pedido ${i.pedidoNumero}` : ''}
        </b>
        <span className="flex flex-wrap items-center gap-2 text-sm">
          {ROTULO_DO_TIPO[i.tipoDoCaso] ?? i.tipoDoCaso}
          {i.nivel != null && i.nivel >= 1 && i.nivel <= 5 && <SeloDoNivel nivel={i.nivel as Nivel} tamanho="mini" />}
        </span>
        <span className="block text-xs text-secondary-foreground">
          {quando(i.criadoEm)} ·{' '}
          {i.pegoEm
            ? `${i.quem ? `${i.quem} pegou` : 'alguém pegou'} em ${tempoDe((Date.parse(i.pegoEm) - Date.parse(i.criadoEm)) / 1000)}`
            : i.status === 'resolvido'
              ? 'resolvido sem pegar'
              : 'ainda na fila'}
          {i.pegoEm ? ` · ${i.status === 'resolvido' ? 'resolvido' : 'aberto'}` : ''}
        </span>
        <Link
          href={`/atendimento?caso=${i.id}`}
          className="mt-1 inline-flex min-h-10 items-center rounded-md border border-input bg-card px-3 text-sm font-semibold hover:border-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Abrir o caso
        </Link>
      </>
    );
  if (i.tipo === 'mudanca')
    return (
      <>
        <b className="block text-sm">{pedido(i.pedidoNumero)}</b>
        <span className="block text-sm">{resumoDaMudanca(mudancaSegura(i.mudanca))}</span>
        <span className="block text-xs text-secondary-foreground">{quando(i.em)} · aplicada</span>
      </>
    );
  if (i.tipo === 'cancelamento')
    return (
      <>
        <b className="block text-sm">{pedido(i.pedidoNumero)}</b>
        <span className="block text-sm">Cancelado pelo cliente</span>
        <span className="block text-xs text-secondary-foreground">{quando(i.em)}</span>
      </>
    );
  return (
    <>
      <b className="block text-sm">{pedido(i.pedidoNumero)}</b>
      <span className="block text-sm">{[brl(i.centavos / 100), textoDaEntrega(i.entrega), textoDoPagamento(i.pagamento)].filter(Boolean).join(' · ')}</span>
      <span className="block text-xs text-secondary-foreground">{quando(i.em)}</span>
    </>
  );
}

function Pares({ itens }: { itens: [string, number | string][] }) {
  return (
    <ul className="rounded-md border border-border px-3 py-1">
      {itens.map(([nome, v]) => (
        <li key={nome} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border/60 py-1.5 text-sm last:border-b-0">
          <span className="min-w-0">{nome}</span>
          <b className="font-mono">{typeof v === 'number' ? v.toLocaleString('pt-BR') : v}</b>
        </li>
      ))}
    </ul>
  );
}
