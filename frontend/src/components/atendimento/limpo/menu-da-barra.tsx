'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

const ITENS = '[role="menuitem"]:not([disabled])';
const FOLGA = 8;

/**
 * O menu que abre em cima de um botão da barra de escrever (⚡ e 🙂). Mesmo molde do `KebabMenu`, com uma diferença que a barra pede: a janela que muda
 * de altura (o teclado do celular que fecha quando o foco sai do campo) reposiciona o menu, não o fecha.
 */
export function MenuDaBarra({
  rotulo,
  icone,
  className,
  classeDoMenu,
  children,
}: {
  rotulo: string;
  icone: ReactNode;
  className?: string;
  classeDoMenu?: string;
  /** `fechar` antes de agir: quem agiu decide para onde o foco vai. */
  children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const [lugar, setLugar] = useState<{ top: number; left: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const idMenu = useId();
  const fechar = () => setAberto(false);

  useLayoutEffect(() => {
    if (!aberto) return;
    const posicionar = () => {
      const b = botao.current?.getBoundingClientRect();
      const m = menu.current;
      if (!b || !m) return;
      const acima = b.top - 6 - m.offsetHeight;
      const abaixo = Math.min(b.bottom + 6, window.innerHeight - m.offsetHeight - FOLGA);
      setLugar({
        top: Math.max(FOLGA, acima >= FOLGA ? acima : abaixo),
        left: Math.max(FOLGA, Math.min(b.left, window.innerWidth - m.offsetWidth - FOLGA)),
      });
    };
    posicionar();
    menu.current?.querySelector<HTMLElement>(ITENS)?.focus({ preventScroll: true });
    window.addEventListener('resize', posicionar);
    window.addEventListener('scroll', posicionar, true);
    return () => {
      window.removeEventListener('resize', posicionar);
      window.removeEventListener('scroll', posicionar, true);
      setLugar(null);
    };
  }, [aberto]);

  useEffect(() => {
    if (!aberto) return;
    // No `window`, antes do `document` das gavetas (`sobreposto.tsx`): o Esc fecha só o menu.
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setAberto(false);
        botao.current?.focus();
        return;
      }
      if (e.key === 'Tab') {
        setAberto(false);
        botao.current?.focus();
        return;
      }
      const passo = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (!passo || !menu.current) return;
      e.preventDefault();
      const itens = [...menu.current.querySelectorAll<HTMLElement>(ITENS)];
      const agora = itens.indexOf(document.activeElement as HTMLElement);
      itens[(agora + passo + itens.length) % itens.length]?.focus();
    };
    const fora = (e: PointerEvent) => {
      const alvo = e.target as Node;
      if (!botao.current?.contains(alvo) && !menu.current?.contains(alvo)) setAberto(false);
    };
    window.addEventListener('keydown', tecla, true);
    document.addEventListener('pointerdown', fora);
    return () => {
      window.removeEventListener('keydown', tecla, true);
      document.removeEventListener('pointerdown', fora);
    };
  }, [aberto]);

  return (
    <>
      <button
        ref={botao}
        type="button"
        title={rotulo}
        aria-label={rotulo}
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? idMenu : undefined}
        onClick={() => setAberto((a) => !a)}
        className={cn(
          'grid h-11 w-11 flex-none place-items-center rounded-md text-secondary-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className,
        )}
      >
        {icone}
      </button>
      {aberto &&
        createPortal(
          // `app-light`: o portal nasce no <body>, fora do Shell — sem ela, o menu pegaria as cores do tema escuro.
          <div
            ref={menu}
            id={idMenu}
            role="menu"
            aria-label={rotulo}
            style={{ top: lugar?.top ?? -9999, left: lugar?.left ?? -9999 }}
            className={cn(
              'app-light fixed z-[60] max-h-[min(60dvh,26rem)] overflow-y-auto overflow-x-hidden rounded-xl border border-border bg-card p-1.5 font-sans text-foreground shadow-xl',
              classeDoMenu,
            )}
          >
            {children(fechar)}
          </div>,
          document.body,
        )}
    </>
  );
}
