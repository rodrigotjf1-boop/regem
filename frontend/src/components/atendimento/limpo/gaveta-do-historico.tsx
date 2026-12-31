'use client';

import { useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Gaveta } from '@/components/ui/sobreposto';
import { STATUS_DO_PEDIDO, nomeDaOrigem, nomeDoCliente, nomeDoProblema, telefoneAoLadoDoNome, type CasoDaFila } from '@/lib/atendimento';
import { brl } from '@/lib/calculadora-preco';
import { dataHoraNaLoja, hojeNaLoja } from '@/lib/hoje-na-loja';
import { LogoDaOrigem } from '../logo-da-origem';
import type { HistoricoDoCliente } from './tipos';
import type { LeituraDoHistorico } from './use-historico-do-cliente';

const ITENS_A_VISTA = 3;

/** "28/12, 20:14"; de outro ano, com o ano. */
const quando = (iso: string) => {
  const outroAno = hojeNaLoja(new Date(iso)).slice(0, 4) !== hojeNaLoja().slice(0, 4);
  return dataHoraNaLoja(iso, { day: '2-digit', month: '2-digit', ...(outroAno && { year: '2-digit' }), hour: '2-digit', minute: '2-digit' });
};
const origemComNumero = (canal: string | null, numero: string | null) => [canal && nomeDaOrigem(canal), numero && `#${numero}`].filter(Boolean).join(' · ');

function Reclamacao({ r }: { r: HistoricoDoCliente['reclamacoes']['lista'][number] }) {
  const deOnde = origemComNumero(r.canal, r.numero);
  return (
    <li data-reclamacao={r.id} className="space-y-0.5 py-3">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <p className="min-w-0 break-words font-semibold">{r.motivo ?? nomeDoProblema(r)}</p>
        <p className={`flex-none text-sm font-semibold ${r.situacao === 'aberta' ? 'text-destructive' : 'text-[#086B55]'}`}>{r.situacao === 'aberta' ? 'Em aberto' : 'Resolvida'}</p>
      </div>
      <p className="break-words text-sm text-secondary-foreground">{[quando(r.em), deOnde].filter(Boolean).join(' · ')}</p>
      {r.produtos.length > 0 && <p className="break-words text-sm">{r.produtos.join(', ')}</p>}
      {r.texto && <p className="break-words text-sm">“{r.texto}”</p>}
    </li>
  );
}

function Pedido({ p }: { p: HistoricoDoCliente['pedidos']['lista'][number] }) {
  const aMais = p.itens.length - ITENS_A_VISTA;
  return (
    <li data-pedido-antigo={p.id} className="flex min-w-0 gap-3 py-3">
      <LogoDaOrigem origem={p.canal} className="h-8 w-8 rounded-md" />
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
          <p className="min-w-0 break-words font-semibold">{origemComNumero(p.canal, p.numero)}</p>
          <p className="flex-none whitespace-nowrap font-mono text-sm">{brl(p.total)}</p>
        </div>
        <p className="break-words text-sm text-secondary-foreground">
          {quando(p.recebidoEm)} · <span className={p.situacao === 'cancelado' ? 'font-semibold text-destructive' : undefined}>{STATUS_DO_PEDIDO[p.situacao] ?? p.situacao}</span>
          {p.tipo === 'retirada' && ' · retirada'}
        </p>
        {p.itens.length > 0 && (
          <p className="break-words text-sm">
            {p.itens.slice(0, ITENS_A_VISTA).join(', ')}
            {aMais > 0 && ` e mais ${aMais}`}
          </p>
        )}
      </div>
    </li>
  );
}

/** `comPedido`: o caso tem um pedido ligado, que o servidor deixa fora da lista. */
function Miolo({ dados: h, comPedido }: { dados: HistoricoDoCliente; comPedido: boolean }) {
  const { pedidos, reclamacoes, outrosAtendimentos: outros } = h;
  return (
    <div className="space-y-5 text-base">
      {h.soDosUltimosDias && (
        <p role="status" className="break-words rounded-md bg-[#FFF1D6] px-3 py-2 text-sm text-[#6B4508]">
          Sem resposta da internet agora: aqui estão só os últimos {h.soDosUltimosDias} dias, que ficam guardados na loja.
        </p>
      )}
      {reclamacoes.total > 0 && (
        <section aria-label="Reclamações">
          <h3 className="font-display font-bold">Reclamações ({reclamacoes.total})</h3>
          <ul className="divide-y divide-border">
            {reclamacoes.lista.map((r) => (
              <Reclamacao key={r.id} r={r} />
            ))}
          </ul>
          {reclamacoes.total > reclamacoes.lista.length && <p className="text-sm text-secondary-foreground">Mostrando as {reclamacoes.lista.length} mais recentes de {reclamacoes.total}.</p>}
        </section>
      )}
      {pedidos.total > 0 && (
        <section aria-label="Pedidos">
          <h3 className="font-display font-bold">Pedidos ({pedidos.total})</h3>
          {comPedido && <p className="text-sm text-secondary-foreground">Sem contar o deste atendimento.</p>}
          <ul className="divide-y divide-border">
            {pedidos.lista.map((p) => (
              <Pedido key={p.id} p={p} />
            ))}
          </ul>
          {pedidos.total > pedidos.lista.length && <p className="text-sm text-secondary-foreground">Mostrando os {pedidos.lista.length} mais recentes de {pedidos.total}.</p>}
        </section>
      )}
      {!pedidos.total && !reclamacoes.total && <p className="py-4 text-center text-secondary-foreground">Nenhum outro pedido nem reclamação deste cliente.</p>}
      {outros > 0 && <p className="text-sm text-secondary-foreground">{outros === 1 ? 'Mais 1 atendimento que não foi reclamação.' : `Mais ${outros} atendimentos que não foram reclamação.`}</p>}
    </div>
  );
}

/** "Histórico" na faixa do caso: o que este cliente já pediu e do que já reclamou, só leitura. */
export function GavetaDoHistorico({ caso: c, leitura, aoFechar }: { caso: CasoDaFila; leitura: LeituraDoHistorico; aoFechar: () => void }) {
  const { dados, lendo, erro, reler } = leitura;
  useEffect(() => reler(), [reler]);
  const telefone = telefoneAoLadoDoNome(c);

  const tentar = (
    <Button type="button" variant="outline" disabled={lendo} onClick={reler}>
      {lendo ? 'Lendo…' : 'Tentar de novo'}
    </Button>
  );
  return (
    <Gaveta
      titulo="Histórico do cliente"
      aoFechar={aoFechar}
      fecharNoFundo
      rodape={
        <Button type="button" variant="outline" onClick={aoFechar}>
          Voltar ao caso
        </Button>
      }
    >
      <p className="mb-4 flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className="min-w-0 break-words text-lg font-semibold">{nomeDoCliente(c)}</span>
        {telefone && <span className="whitespace-nowrap font-mono text-sm text-secondary-foreground">{telefone}</span>}
      </p>
      {dados ? (
        <>
          {erro && (
            <div role="alert" className="mb-4 space-y-2 rounded-md bg-destructive/10 px-3 py-2 text-sm">
              <p className="break-words">Não consegui atualizar agora: esta é a última leitura. {erro}</p>
              {tentar}
            </div>
          )}
          <Miolo dados={dados} comPedido={!!c.pedidoId} />
        </>
      ) : erro ? (
        <div role="alert" className="space-y-3 py-6 text-center">
          <p className="break-words">{erro}</p>
          {tentar}
        </div>
      ) : (
        <p role="status" className="py-6 text-center text-secondary-foreground">
          Lendo o histórico…
        </p>
      )}
    </Gaveta>
  );
}
