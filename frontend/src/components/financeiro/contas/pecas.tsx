'use client';

import { texto2 } from '@/components/ui/lista';
import type { Tom } from '@/lib/contas-a-pagar';
import { cn } from '@/lib/utils';

// As peças das gavetas e dos diálogos das contas a pagar e de "Como ele recebe": a faixa com a cor na borda, a seção com título, e os
// pares "rótulo: valor", que empilham no celular.

const COR: Record<Tom, string> = {
  critico: 'border-destructive bg-destructive/10',
  aviso: 'border-warn bg-warn/10',
  ok: 'border-ok bg-ok/10',
  info: 'border-info bg-info/10',
  neutro: 'border-border bg-secondary',
};

/** `aoVivo`: a faixa que aparece depois de uma ação é anunciada; a que já estava na tela, não. */
export function Faixa({ tom, titulo, children, aoVivo = false }: { tom: Tom; titulo?: string; children?: React.ReactNode; aoVivo?: boolean }) {
  return (
    <div className={cn('min-w-0 break-words rounded-md border-l-4 p-3 text-sm', COR[tom])} role={aoVivo ? (tom === 'critico' ? 'alert' : 'status') : undefined}>
      {titulo && <b className="block">{titulo}</b>}
      {children}
    </div>
  );
}

export function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-4">
      <h3 className="font-display text-base font-bold">{titulo}</h3>
      {children}
    </section>
  );
}

export function Pares({ children }: { children: React.ReactNode }) {
  return <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">{children}</dl>;
}
export function Par({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="contents">
      <dt className={`text-sm font-bold ${texto2}`}>{rotulo}</dt>
      <dd className="min-w-0 break-words pb-1 text-sm sm:pb-0">{children}</dd>
    </div>
  );
}

/** O que aconteceu, um acontecimento por linha. */
export function Historico({ itens }: { itens: readonly { texto: string; quem: string | null; quando: string }[] }) {
  return (
    <ol className="space-y-2 text-sm">
      {itens.map((e, i) => (
        <li key={i} className="border-l-2 border-border pl-3">
          <span className="block break-words">{e.texto}</span>
          <span className={`block break-words text-xs ${texto2}`}>{[e.quem, e.quando].filter(Boolean).join(' · ')}</span>
        </li>
      ))}
    </ol>
  );
}

export const AREA_DE_TEXTO =
  'flex w-full rounded-md border border-input bg-card px-3 py-2 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2';

/** Os botões do pé quebram a linha no celular em vez de cortar o texto. */
export const BOTAO_DO_PE = 'h-auto min-h-11 whitespace-normal';

const TELEFONE = /(\(\d{2}\) \d{4,5}-\d{4})/;
/** O telefone da frase não quebra no hífen: é o número para o qual a pessoa vai ligar. */
export function ComTelefone({ texto }: { texto: string }) {
  return (
    <>
      {texto.split(TELEFONE).map((parte, i) =>
        i % 2 ? (
          <span key={i} className="whitespace-nowrap">
            {parte}
          </span>
        ) : (
          parte
        ),
      )}
    </>
  );
}

/** Uma marca com o texto inteiro clicável ("Liguei para o fornecedor…"). */
export function Marca({ id, marcada, aoMudar, children }: { id: string; marcada: boolean; aoMudar: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-md border border-input bg-card p-3 text-sm">
      <input id={id} type="checkbox" checked={marcada} onChange={(e) => aoMudar(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-[hsl(var(--primary))]" />
      <span className="min-w-0 break-words font-semibold">{children}</span>
    </label>
  );
}
