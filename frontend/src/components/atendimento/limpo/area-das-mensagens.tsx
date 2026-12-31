'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { ArrowDown } from 'lucide-react';
import { cn } from '@/lib/utils';

export type AreaDasMensagensRef = {
  /** A pessoa acabou de mandar: a conversa desce até a mensagem dela. */
  irAoFim: () => void;
};

/** Até esta distância do fim, a pessoa ainda está "no fim" (a rolagem para quase no pé). */
const PERTO_DO_FIM = 48;

/**
 * O que rola na conversa do caso. Abre no fim; a mensagem nova só desce a rolagem de quem já estava no fim — quem subiu para ler continua onde está
 * e ganha "Mensagem nova". O tamanho é observado (e não a contagem): a foto que abre e a barra que cresce também tiram a pessoa do fim.
 */
export const AreaDasMensagens = forwardRef<
  AreaDasMensagensRef,
  {
    cheia?: boolean;
    rotulo: string;
    /** O id da última mensagem: outro id = chegou mais uma (a contagem não serve: a conversa mostra só as últimas). */
    ultima?: string;
    /** Uma nota miúda antes da primeira mensagem (de onde sai, quem é a pessoa). */
    nota?: ReactNode;
    children: ReactNode;
  }
>(function AreaDasMensagens({ cheia, rotulo, ultima, nota, children }, ref) {
  const caixa = useRef<HTMLDivElement>(null);
  const miolo = useRef<HTMLDivElement>(null);
  const noFim = useRef(true);
  const [novaAbaixo, setNovaAbaixo] = useState(false);

  function irAoFim() {
    noFim.current = true;
    setNovaAbaixo(false);
    if (caixa.current) caixa.current.scrollTop = caixa.current.scrollHeight;
  }
  useImperativeHandle(ref, () => ({ irAoFim }));

  useEffect(() => {
    const c = caixa.current;
    const m = miolo.current;
    if (!c || !m) return;
    const acompanhar = () => {
      if (noFim.current) c.scrollTop = c.scrollHeight;
    };
    acompanhar();
    const olho = new ResizeObserver(acompanhar);
    olho.observe(c);
    olho.observe(m);
    return () => olho.disconnect();
  }, []);

  const vista = useRef(ultima);
  useEffect(() => {
    if (ultima && vista.current && ultima !== vista.current && !noFim.current) setNovaAbaixo(true);
    vista.current = ultima;
  }, [ultima]);

  return (
    <div className={cn('relative flex min-h-0 min-w-0 flex-col', cheia && 'flex-1')}>
      <div
        ref={caixa}
        data-conversa=""
        role="log"
        aria-live="polite"
        aria-label={rotulo}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          if (!el.clientHeight) return; // escondida (a fila à vista no estreito): sem altura, não há o que concluir
          noFim.current = el.scrollHeight - el.scrollTop - el.clientHeight < PERTO_DO_FIM;
          if (noFim.current) setNovaAbaixo(false);
        }}
        className={cn(
          'min-w-0 overflow-y-auto overflow-x-hidden overscroll-contain bg-[#f2f5f8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          cheia ? 'min-h-0 flex-1' : 'max-h-80 min-h-24 rounded-md',
        )}
      >
        <div ref={miolo} className="flex min-w-0 flex-col gap-3 px-3 py-4 sm:px-5">
          {nota && <div className="mx-auto max-w-prose space-y-1 text-center text-xs text-secondary-foreground">{nota}</div>}
          {children}
        </div>
      </div>
      {novaAbaixo && (
        <button
          type="button"
          onClick={irAoFim}
          className="absolute bottom-3 left-1/2 flex min-h-11 -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-border bg-card px-4 text-sm font-semibold text-foreground shadow-md hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Mensagem nova
          <ArrowDown className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
});
