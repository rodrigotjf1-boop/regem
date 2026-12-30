'use client';

import { emReais } from '@/lib/contas-a-pagar';
import { TOM_DA_FAIXA_DO_CAIXA, type FaixaDoCaixa } from '@/lib/caixa-90-dias';
import { cn } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { texto2 } from '@/components/ui/lista';
import { Faixa } from '../contas/pecas';

// As peças do caixa e do custo do dinheiro: o valor que nunca parte no meio, o quadro com título, a linha com o botão ao lado e o passo a passo.

/** O sinal de menos e o número ficam na mesma linha (ERR-2029). */
export function Reais({ centavos, forte = false, className }: { centavos: number; forte?: boolean; className?: string }) {
  return <span className={cn('whitespace-nowrap font-mono', forte && 'font-bold', className)}>{emReais(centavos)}</span>;
}

/** A frase do servidor que pode trazer um valor negativo: a linha não quebra entre o "-" e o "R$". */
export function Frase({ children }: { children: string }) {
  return <>{children.split(/([-−]?R\$\s[\d.]+,\d\d)/).map((t, i) => (i % 2 ? <span key={i} className="whitespace-nowrap">{t}</span> : t))}</>;
}

export function Quadrinho({ id, titulo, acao, children }: { id: string; titulo: string; acao?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="min-w-0 p-4" role="region" aria-labelledby={id}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id={id} className="min-w-0 break-words font-display text-base font-bold">
          {titulo}
        </h3>
        {acao}
      </div>
      <div className="space-y-3 text-sm">{children}</div>
    </Card>
  );
}

/** O texto e o botão dele: quando não cabem lado a lado, o botão desce, e o texto nunca fica com uma palavra por linha (ERR-2004). */
export function Linhas({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-border">{children}</ul>;
}
export function Linha({ titulo, texto, children }: { titulo: string; texto: React.ReactNode; children?: React.ReactNode }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <span className="min-w-0 flex-1 basis-60 break-words">
        <b className="block font-semibold">{titulo}</b>
        <span className={texto2}>{texto}</span>
      </span>
      {children && <span className="flex flex-wrap items-center gap-2">{children}</span>}
    </li>
  );
}

export function Dica({ children }: { children: React.ReactNode }) {
  return <p className={`break-words text-xs ${texto2}`}>{children}</p>;
}

export function FaixaDoServidor({ faixa, aoVivo }: { faixa: FaixaDoCaixa; aoVivo?: boolean }) {
  return (
    <Faixa tom={TOM_DA_FAIXA_DO_CAIXA[faixa.tom]} titulo={faixa.titulo} aoVivo={aoVivo}>
      {faixa.texto}
    </Faixa>
  );
}

/** O que a pessoa faz fora do Regem, na ordem. */
export function Passos({ passos }: { passos: readonly { titulo: string; texto: string }[] }) {
  return (
    <ol className="space-y-3">
      {passos.map((p, i) => (
        <li key={p.titulo} className="flex gap-3">
          <span aria-hidden="true" className="grid h-7 w-7 flex-none place-items-center rounded-full bg-secondary font-mono text-xs font-bold">
            {i + 1}
          </span>
          <span className="min-w-0 break-words">
            <b className="block font-semibold">{p.titulo}</b>
            <span className={texto2}>{p.texto}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
