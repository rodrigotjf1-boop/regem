'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { subscribe, dismiss, type ToastItem, type ToastType } from '@/lib/toast';

// Espelha para o lado OPOSTO à sidebar — nunca nasce sob o polegar que navega.
function ladoOposto(): 'left' | 'right' {
  if (typeof window === 'undefined') return 'right';
  try {
    const p = JSON.parse(localStorage.getItem('regem_ui') || '{}');
    return p.side === 'right' ? 'left' : 'right';
  } catch {
    return 'right';
  }
}

// No Balcão, o canto de baixo é o do "Receber": o aviso ali cobria o botão inteiro por 4 a 6 segundos, e o toque caía no
// aviso (ERR-2125). No Atendimento é o do "Enviar", sempre à vista. Nos dois ele sai em cima; nas outras telas, embaixo.
const SAI_EM_CIMA = ['/pdv', '/atendimento'];

const ICON = { success: CheckCircle2, error: AlertCircle, info: Info };
const COR: Record<ToastType, string> = {
  success: 'var(--ok)',
  error: 'var(--destructive)',
  info: 'var(--info)',
};

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [lado, setLado] = useState<'left' | 'right'>('right');
  const emCima = SAI_EM_CIMA.includes(usePathname() ?? '');

  useEffect(() => {
    setLado(ladoOposto());
    return subscribe(setItems);
  }, []);

  if (items.length === 0) return null;

  return (
    <div
      className={`app-light pointer-events-none fixed z-[100] flex w-full max-w-sm flex-col gap-2 p-4 ${emCima ? 'top-0' : 'bottom-0'} ${
        lado === 'left' ? 'left-0 items-start' : 'right-0 items-end'
      }`}
      aria-live="polite"
      aria-atomic="false"
    >
      {items.map((t) => {
        const Icon = ICON[t.type];
        return (
          <div
            key={t.id}
            role="status"
            className="pointer-events-auto flex w-full items-start gap-2.5 rounded-xl border border-border bg-card p-3 shadow-lg"
            style={{ borderLeft: `3px solid hsl(${COR[t.type]})` }}
          >
            <Icon className="mt-0.5 h-5 w-5 flex-none" style={{ color: `hsl(${COR[t.type]})` }} />
            <p className="min-w-0 flex-1 text-sm text-foreground">{t.msg}</p>
            {t.acao && (
              <button
                type="button"
                onClick={() => {
                  dismiss(t.id);
                  t.acao?.aoClicar();
                }}
                className="min-h-8 flex-none rounded-md border border-input px-2 text-xs font-bold text-foreground hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t.acao.rotulo}
              </button>
            )}
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Fechar aviso"
              className="flex-none text-muted-foreground hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
