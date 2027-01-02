'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { Selo, texto2 } from '@/components/ui/lista';
import { SkeletonText } from '@/components/ui/skeleton';
import { CancelarPedido } from '@/components/delivery/cancelar-pedido';
import { ItensDoPedido } from '@/components/delivery/itens-do-pedido';
import { LinhaDoTempoPedido } from '@/components/delivery/linha-do-tempo-pedido';
import { CancelarVenda } from '@/components/pdv/cancelar-venda';
import {
  brl,
  entregadorNaLinha,
  horaDoPedido,
  numeroDoPedido,
  origemNaLinha,
  pagamentoNaLinha,
  podeReimprimir,
  situacaoNaLinha,
  type PedidoDoRelatorio,
} from '@/lib/acerto-entregador';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "VER" NA LINHA DOS PEDIDOS DO DIA E DO TURNO (AE-15): o pedido em gaveta — o modelo dos Relatórios, o detalhe ao lado da
// lista — com o que a linha mostra, os itens da venda e a linha do tempo, as mesmas peças do detalhe do Painel. O Painel só
// tem os pedidos abertos e os finalizados das últimas horas; o relatório chega a qualquer dia. Só mostra: a única ação é
// reimprimir a via, a mesma da linha. `comValores`: a régua da lista ("Ver valores em R$" — V48 c); sem ela, nem o total,
// nem o valor das formas, nem o preço dos itens.
// Em Delivery › Cupons (`aoCancelar`), também cancela (pedido do dono, 02/01/2027): o pedido em andamento pelo mesmo cancelamento do
// Painel; o finalizado, pela venda dele, como em PDV · Balcão › Cupons.

export function RelatorioPedidoGaveta({
  pedido: p,
  comValores,
  reimprimindo,
  aoReimprimir,
  aoCancelar,
  aoFechar,
}: {
  pedido: PedidoDoRelatorio;
  comValores: boolean;
  reimprimindo: boolean;
  aoReimprimir: (p: PedidoDoRelatorio) => void;
  /** Cancelado: reler a lista. Ausente = a gaveta só mostra. */
  aoCancelar?: () => void;
  aoFechar: () => void;
}) {
  const [cancelando, setCancelando] = useState(false);
  const podeCancelar = !!aoCancelar && p.situacao !== 'cancelado' && (p.situacao !== 'finalizado' || !!p.comandaId);
  const [itens, setItens] = useState<any[] | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;

  const lerItens = useCallback(() => {
    setErro('');
    setItens(null);
    void ler(
      () => api.itensDelivery(p.pedidoId) as Promise<any[]>,
      (l) => setItens(Array.isArray(l) ? l : []),
      (e) => setErro(e instanceof Error ? e.message : 'A conexão com o servidor falhou.'),
    );
  }, [ler, p.pedidoId]);

  useEffect(() => {
    lerItens();
  }, [lerItens]);

  const ent = entregadorNaLinha(p);
  const sit = situacaoNaLinha(p);
  const origem = origemNaLinha(p);
  const hora = horaDoPedido(p);

  return (
    <Gaveta
      titulo={`Pedido ${numeroDoPedido(p)}${hora ? ` · ${hora}` : ''}`}
      aoFechar={aoFechar}
      fecharNoFundo
      rodape={
        <>
          <Button type="button" variant="ghost" onClick={aoFechar}>
            Fechar
          </Button>
          {podeCancelar && !cancelando && (
            <Button type="button" variant="destructive" onClick={() => setCancelando(true)}>
              Cancelar
            </Button>
          )}
          {podeReimprimir(p) && (
            <Button type="button" variant="outline" onClick={() => aoReimprimir(p)} disabled={reimprimindo}>
              {reimprimindo ? 'Reimprimindo…' : '🖨 Reimprimir'}
            </Button>
          )}
        </>
      }
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
        <dt className={`text-xs font-bold ${texto2}`}>Cliente</dt>
        <dd className="m-0 min-w-0 break-words">
          {p.cliente || '—'}
          {origem && <span className={`block text-xs ${texto2}`}>{origem}</span>}
        </dd>
        <dt className={`text-xs font-bold ${texto2}`}>Entregador</dt>
        <dd className="m-0">{ent.alerta ? <Selo tom="aviso">{ent.texto}</Selo> : ent.texto}</dd>
        <dt className={`text-xs font-bold ${texto2}`}>Pagamento</dt>
        <dd className="m-0 min-w-0 break-words">{pagamentoNaLinha(p, comValores)}</dd>
        {comValores && p.total != null && (
          <>
            <dt className={`text-xs font-bold ${texto2}`}>Total</dt>
            <dd className="m-0 font-mono font-bold">{brl(p.total)}</dd>
          </>
        )}
        <dt className={`text-xs font-bold ${texto2}`}>Situação</dt>
        <dd className="m-0">
          <Selo tom={sit.tom} quebrar>
            {sit.texto}
          </Selo>
        </dd>
        {p.motivoCancelamento && (
          <>
            <dt className={`text-xs font-bold ${texto2}`}>Motivo</dt>
            <dd className="m-0 min-w-0 break-words">{p.motivoCancelamento}</dd>
          </>
        )}
      </dl>

      {cancelando && aoCancelar && (
        <section className="mt-4 border-t border-border pt-3" aria-labelledby="ver-pedido-cancelar">
          <h3 id="ver-pedido-cancelar" className="font-display text-sm font-bold">
            Cancelar o pedido {numeroDoPedido(p)}
          </h3>
          {p.situacao === 'finalizado' ? (
            <CancelarAVenda comandaId={p.comandaId as string} aoVoltar={() => setCancelando(false)} aoCancelar={aoCancelar} />
          ) : (
            <CancelarPedido
              pedido={{ id: p.pedidoId, status: p.status, tipo: 'entrega', canal: p.canal, voltaNoPix: p.voltaNoPix, pagoNoPix: p.pagoNoPix }}
              aoVoltar={() => setCancelando(false)}
              aoCancelar={aoCancelar}
            />
          )}
        </section>
      )}

      <section className="mt-4 border-t border-border pt-3" aria-labelledby="ver-pedido-itens">
        <h3 id="ver-pedido-itens" className="mb-2 font-display text-sm font-bold">
          Itens
        </h3>
        {erro ? (
          <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
            <p className="font-semibold">Não deu para ler os itens agora.</p>
            <p className="mt-0.5 text-xs">{erro}</p>
            <Button type="button" size="sm" variant="outline" className="mt-2" onClick={lerItens}>
              Tentar de novo
            </Button>
          </div>
        ) : itens === null ? (
          <div role="status" aria-label="Lendo os itens" className="space-y-2">
            <SkeletonText className="w-3/4" />
            <SkeletonText className="w-2/3" />
            <SkeletonText className="w-1/2" />
          </div>
        ) : (
          // O nome sem as escolhas e elas à parte, com quantas vão em cada um; o servidor de antes manda só a descrição.
          <ItensDoPedido
            itens={itens.map((it) => ({ ...it, descricao: it.nome ?? it.descricao }))}
            valor={(it) => (comValores && it.precoUnitario != null ? Number(it.precoUnitario) * Number(it.quantidade ?? 1) : null)}
          />
        )}
      </section>

      <LinhaDoTempoPedido pedidoId={p.pedidoId} />
    </Gaveta>
  );
}

/** O pedido já finalizado se cancela pela venda dele: lida na hora, com o pedido de cancelamento em aberto, se houver. */
function CancelarAVenda({ comandaId, aoVoltar, aoCancelar }: { comandaId: string; aoVoltar: () => void; aoCancelar: () => void }) {
  const [venda, setVenda] = useState<any | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const lerVenda = useCallback(() => {
    setErro('');
    void ler(
      () => api.vendasCupom(comandaId),
      (v) => setVenda(v),
      (e) => setErro(e instanceof Error ? e.message : 'A conexão com o servidor falhou.'),
    );
  }, [ler, comandaId]);
  useEffect(() => {
    lerVenda();
    return () => ler.invalidar();
  }, [lerVenda, ler]);
  return (
    <div className="mt-3 space-y-3">
      {erro ? (
        <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">
          <p className="font-semibold">Não deu para ler a venda agora.</p>
          <p className="mt-0.5 text-xs">{erro}</p>
          <Button type="button" size="sm" variant="outline" className="mt-2" onClick={lerVenda}>
            Tentar de novo
          </Button>
        </div>
      ) : !venda ? (
        <SkeletonText className="w-3/4" />
      ) : venda.status === 'cancelada' ? (
        <p className="text-sm">Esta venda já foi cancelada{venda.motivoCancelamento ? `: ${venda.motivoCancelamento}` : ''}.</p>
      ) : (
        <CancelarVenda key={venda.id} venda={venda} aoCancelar={aoCancelar} aoMudar={lerVenda} />
      )}
      <Button type="button" variant="ghost" className="w-full" onClick={aoVoltar}>
        Voltar sem cancelar
      </Button>
    </div>
  );
}
