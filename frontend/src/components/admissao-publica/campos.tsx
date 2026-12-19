'use client';

import type { ReactNode } from 'react';

// As peças do formulário do link seguro da admissão: o campo com o rótulo LIGADO (V101), a dica e o erro dele (lidos pelo
// leitor de tela por `aria-describedby`), as opções de uma escolha (rádios de verdade num `fieldset`, com toque ≥ 44 px) e a
// caixa de marcar. Cada bloco leva `data-campo` com o nome do campo do servidor: o erro que volta do "Mandar tudo" acha o
// lugar e o foco vai para ele.

export const CLASSE_DO_CAMPO =
  'mt-1 min-h-12 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-base read-only:bg-muted/40 aria-[invalid=true]:border-destructive';

export function Erro({ id, texto }: { id: string; texto?: string }) {
  if (!texto) return null;
  return (
    <p id={id} className="mt-1 break-words text-sm font-semibold text-destructive" role="alert">
      {texto}
    </p>
  );
}

/** O campo: o rótulo ligado ao controle pelo `id`, a dica e o erro. O controle vem pronto em `children`. */
export function Campo({
  id,
  campo,
  rotulo,
  opcional,
  dica,
  erro,
  children,
  className,
}: {
  id: string;
  campo: string;
  rotulo: ReactNode;
  opcional?: boolean;
  dica?: ReactNode;
  erro?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`min-w-0${className ? ` ${className}` : ''}`} data-campo={campo}>
      <label htmlFor={id} className="block text-sm font-semibold">
        {rotulo}
        {opcional && <span className="font-normal text-foreground/75"> (opcional)</span>}
      </label>
      {children}
      {dica && (
        <p id={`${id}-dica`} className="mt-1 break-words text-xs text-foreground/75">
          {dica}
        </p>
      )}
      <Erro id={`${id}-erro`} texto={erro} />
    </div>
  );
}

/** Os ids que o controle cita em `aria-describedby` (a dica e o erro que existirem). */
export function descritoPor(id: string, dica: boolean, erro?: string): string | undefined {
  const ids = [dica ? `${id}-dica` : '', erro ? `${id}-erro` : ''].filter(Boolean);
  return ids.length ? ids.join(' ') : undefined;
}

/** Uma escolha entre poucas opções: rádios de verdade, lado a lado, que quebram a linha no estreito. */
export function Opcoes({
  nome,
  campo,
  legenda,
  opcoes,
  valor,
  aoMudar,
  erro,
  dica,
}: {
  nome: string;
  campo: string;
  legenda: ReactNode;
  opcoes: Array<[string, ReactNode]>;
  valor: string;
  aoMudar: (v: string) => void;
  erro?: string;
  dica?: ReactNode;
}) {
  return (
    <fieldset className="min-w-0" data-campo={campo} aria-describedby={descritoPor(nome, !!dica, erro)}>
      <legend className="text-sm font-semibold">{legenda}</legend>
      <div className="mt-1 flex flex-wrap gap-2">
        {opcoes.map(([v, rotulo]) => (
          <label
            key={v}
            className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name={nome}
              value={v}
              checked={valor === v}
              onChange={() => aoMudar(v)}
              aria-invalid={erro ? true : undefined}
              className="h-4 w-4 accent-primary"
            />
            <span className="break-words">{rotulo}</span>
          </label>
        ))}
      </div>
      {dica && (
        <p id={`${nome}-dica`} className="mt-1 break-words text-xs text-foreground/75">
          {dica}
        </p>
      )}
      <Erro id={`${nome}-erro`} texto={erro} />
    </fieldset>
  );
}

/** A caixa de marcar com o texto ao lado (o rótulo envolve a caixa). */
export function Marcar({ id, marcado, aoMudar, children, invalido }: { id: string; marcado: boolean; aoMudar: (v: boolean) => void; children: ReactNode; invalido?: boolean }) {
  return (
    <label htmlFor={id} className="flex min-h-11 cursor-pointer items-start gap-2 py-1 text-sm">
      <input
        id={id}
        type="checkbox"
        checked={marcado}
        onChange={(e) => aoMudar(e.target.checked)}
        aria-invalid={invalido ? true : undefined}
        className="mt-0.5 h-5 w-5 flex-none accent-primary"
      />
      <span className="min-w-0 break-words">{children}</span>
    </label>
  );
}

/** O cartão de um passo, com o "Passo N de M · título" e o título grande. */
export function CartaoDoPasso({ id, rotulo, titulo, children }: { id: string; rotulo: string; titulo: string; children: ReactNode }) {
  return (
    <section className="grid min-w-0 gap-4 rounded-xl border border-border bg-card p-4" aria-labelledby={id}>
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-foreground/75">{rotulo}</p>
        <h1 id={id} className="break-words font-display text-lg font-bold">
          {titulo}
        </h1>
      </div>
      {children}
    </section>
  );
}
