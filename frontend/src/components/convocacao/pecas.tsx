'use client';

import { texto2 } from '@/components/ui/lista';
import type { Conferencia } from '@/lib/api-convocacao';
import { cn } from '@/lib/utils';

// AS PEÇAS COMUNS DAS TELAS DO TURNO OFERECIDO E DA CONVOCAÇÃO (frente 3 da contratação, fases 6 e 7; protótipo
// `mockups/regem-contratacao-intermitente.html`, aba "Convocação"): a faixa de estado, a linha "rótulo · valor", a seção da
// gaveta, a lista do que o Regem confere (✓, ✕ ou "!" com o rótulo em texto — nunca só a cor), a prévia da mensagem com os
// botões e o link para mandar pelo WhatsApp de quem usa a tela, quando a mensagem não saiu pelo da loja.

const COR_DA_FAIXA = {
  ok: 'border-ok bg-ok/10',
  aviso: 'border-warn bg-warn/10',
  critico: 'border-destructive bg-destructive/10',
  info: 'border-info bg-info/10',
} as const;

/** A faixa de estado (A:37, A:118, A:155): o título em negrito e o texto. `alerta` = o leitor de tela anuncia na hora. */
export function Faixa({ tom, titulo, alerta = false, children }: { tom: keyof typeof COR_DA_FAIXA; titulo: string; alerta?: boolean; children?: React.ReactNode }) {
  const cor = COR_DA_FAIXA[tom];
  return (
    <div className={`min-w-0 break-words rounded-md border-l-4 px-3 py-2 text-sm ${cor}`} role={alerta ? 'alert' : 'status'}>
      <b className="block">{titulo}</b>
      {children}
    </div>
  );
}

/** Uma linha "rótulo · valor" (o `dl` do turno). */
export function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-0.5 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:gap-3">
      <dt className={texto2}>{rotulo}</dt>
      <dd className="m-0 min-w-0 break-words font-semibold">{children}</dd>
    </div>
  );
}

/** Uma seção da gaveta, com o título e, ao lado, um complemento (a contagem, a marca "proposta"). */
export function Secao({ id, titulo, extra, children }: { id: string; titulo: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-2" aria-labelledby={id}>
      <h3 id={id} className="m-0 flex flex-wrap items-center gap-2 font-display text-sm font-bold">
        <span className="min-w-0 break-words">{titulo}</span>
        {extra}
      </h3>
      {children}
    </section>
  );
}

const SINAL: Record<'true' | 'false' | 'aviso', { sinal: string; rotulo: string; cor: string }> = {
  true: { sinal: '✓', rotulo: 'confere', cor: 'bg-ok/15 text-foreground' },
  false: { sinal: '✕', rotulo: 'trava', cor: 'bg-destructive/15 text-foreground' },
  aviso: { sinal: '!', rotulo: 'atenção', cor: 'bg-warn/20 text-foreground' },
};

/** O sinal de uma linha (✓ ✕ !) com o rótulo em texto para o leitor de tela. */
export function Sinal({ ok }: { ok: true | false | 'aviso' }) {
  const s = SINAL[String(ok) as keyof typeof SINAL];
  return (
    <span className={cn('mt-0.5 grid h-6 w-6 flex-none place-items-center rounded-full text-xs font-bold', s.cor)}>
      <span aria-hidden="true">{s.sinal}</span>
      <span className="sr-only">{s.rotulo}:</span>
    </span>
  );
}

/** "O que o Regem confere" (A:129–141): cada linha com o sinal, o título e o detalhe; `extra` = o que vai embaixo de uma linha. */
export function ListaDeConferencias({ linhas, extra }: { linhas: Conferencia[]; extra?: (c: Conferencia) => React.ReactNode }) {
  return (
    <ul className="m-0 list-none space-y-2 p-0">
      {linhas.map((c) => (
        <li key={c.codigo} className="flex min-w-0 items-start gap-2">
          <Sinal ok={c.ok} />
          <span className="min-w-0 flex-1 break-words">
            <b className="block">{c.titulo}</b>
            <span className={`block text-xs ${texto2}`}>{c.detalhe}</span>
            {extra?.(c)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** A mensagem como chega no WhatsApp, com os botões (A:89, A:143–147). */
export function PreviaDaMensagem({ texto, botoes }: { texto: string; botoes: string[] }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-secondary px-3 py-2 text-sm">
      <p className="m-0 whitespace-pre-line break-words">{texto}</p>
      {botoes.length > 0 && (
        <span className="mt-2 flex flex-wrap gap-1.5" aria-label="Os botões da mensagem">
          {botoes.map((b) => (
            <span key={b} className="rounded-full border border-border bg-card px-3 py-0.5 text-xs font-semibold">
              {b}
            </span>
          ))}
        </span>
      )}
    </div>
  );
}

/** A mensagem que não saiu pelo WhatsApp da loja: o motivo e o link para mandar pelo WhatsApp de quem usa a tela. */
export function MandarPeloWhatsapp({ nome, motivo, waMe }: { nome?: string; motivo: string | null; waMe: string | null }) {
  return (
    <div className="min-w-0 space-y-1 break-words text-sm">
      {nome && <b className="block">{nome}</b>}
      {motivo && <span className={`block text-xs ${texto2}`}>{motivo}</span>}
      {waMe ? (
        <a
          href={waMe}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center font-semibold text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Mandar pelo meu WhatsApp{nome ? ` para ${nome.split(' ')[0]}` : ''}
        </a>
      ) : (
        <span className={`block text-xs ${texto2}`}>A ficha não tem um celular que sirva: avise a pessoa de outro jeito.</span>
      )}
    </div>
  );
}
