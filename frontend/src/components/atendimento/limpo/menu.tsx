'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ItemDoMenu = {
  chave: string;
  rotulo: string;
  icone?: React.ReactNode;
  aoTocar?: () => void;
  /** Item que leva a outra tela. */
  href?: string;
  /** O número à direita ("…" enquanto não li). */
  contagem?: number | string | null;
  /** Algo ali pede a pessoa: a contagem ganha a cor de atenção. */
  alerta?: boolean;
  /** Definido = o item é uma escolha (uma por menu), com o certo à esquerda quando vale. */
  marcado?: boolean;
  desligado?: boolean;
  /** Uma linha acima do item. */
  separador?: boolean;
  /** O nome para o leitor de tela, quando a contagem precisa de explicação. */
  leitura?: string;
  id?: string;
  marcas?: Record<`data-${string}`, string>;
};

const FOLGA = 8;
const ITEM =
  'flex min-h-11 w-full items-center gap-3 px-3.5 py-2 text-left text-sm font-medium text-foreground hover:bg-secondary focus-visible:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50';

/**
 * Um botão que abre um menu, no molde do `ui/kebab-menu` (portal com posição fixa, para escapar das regiões que rolam). A mais que
 * ele: contagem, link, item escolhido e as setas do teclado. Quem abre um diálogo pelo menu recebe o foco de volta no botão.
 */
export function Menu({
  rotulo,
  itens,
  children,
  className,
  nomeDoBotao,
  alinhar = 'direita',
  desligado = false,
  id,
}: {
  /** O nome do menu para o leitor de tela. */
  rotulo: string;
  itens: ItemDoMenu[];
  children: React.ReactNode;
  className?: string;
  /** Só quando o botão não tem texto (ou o texto não basta). */
  nomeDoBotao?: string;
  alinhar?: 'esquerda' | 'direita';
  desligado?: boolean;
  id?: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [lugar, setLugar] = useState<{ top: number; left: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const idDoMenu = useId();

  useLayoutEffect(() => {
    if (!aberto) return setLugar(null);
    const b = botao.current?.getBoundingClientRect();
    const m = menu.current;
    if (!b || !m) return;
    const quer = alinhar === 'direita' ? b.right - m.offsetWidth : b.left;
    const left = Math.max(FOLGA, Math.min(quer, window.innerWidth - m.offsetWidth - FOLGA));
    const abaixo = b.bottom + 4;
    const cabe = abaixo + m.offsetHeight <= window.innerHeight - FOLGA;
    setLugar({ left, top: cabe ? abaixo : Math.max(FOLGA, Math.min(b.top - 4 - m.offsetHeight, window.innerHeight - m.offsetHeight - FOLGA)) });
  }, [aberto, alinhar, itens.length]);

  // O foco entra só depois de o menu estar no lugar: focar um item fora da tela rolaria a página.
  const noLugar = lugar !== null;
  useEffect(() => {
    if (!noLugar || menu.current?.contains(document.activeElement)) return;
    const m = menu.current;
    (m?.querySelector<HTMLElement>('[aria-checked="true"]') ?? m?.querySelector<HTMLElement>('[role^="menuitem"]:not(:disabled)'))?.focus({ preventScroll: true });
  }, [noLugar]);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!botao.current?.contains(t) && !menu.current?.contains(t)) setAberto(false);
    };
    // Só a rolagem que leva o botão junto fecha: a conversa desce sozinha quando chega mensagem, e o menu não tem nada com isso.
    const rolou = (e: Event) => {
      if (botao.current && (e.target as Node | null)?.contains?.(botao.current)) setAberto(false);
    };
    const fechar = () => setAberto(false);
    document.addEventListener('pointerdown', fora);
    window.addEventListener('scroll', rolou, true);
    window.addEventListener('resize', fechar);
    return () => {
      document.removeEventListener('pointerdown', fora);
      window.removeEventListener('scroll', rolou, true);
      window.removeEventListener('resize', fechar);
    };
  }, [aberto]);

  const fecharNoBotao = () => {
    botao.current?.focus({ preventScroll: true });
    setAberto(false);
  };

  const tecla = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // só o menu fecha
      fecharNoBotao();
      return;
    }
    if (e.key === 'Tab') return setAberto(false);
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const todos = [...(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
    if (!todos.length) return;
    const i = todos.indexOf(document.activeElement as HTMLElement);
    const para = e.key === 'Home' ? 0 : e.key === 'End' ? todos.length - 1 : e.key === 'ArrowDown' ? (i + 1) % todos.length : (i - 1 + todos.length) % todos.length;
    todos[para].focus();
  };

  return (
    <>
      <button
        ref={botao}
        id={id}
        type="button"
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? idDoMenu : undefined}
        aria-label={nomeDoBotao}
        disabled={desligado}
        onClick={() => setAberto((a) => !a)}
        className={cn('focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50', className)}
      >
        {children}
      </button>
      {aberto &&
        createPortal(
          // `app-light`: fora do Shell, os tokens seriam os do tema escuro.
          <div
            ref={menu}
            id={idDoMenu}
            role="menu"
            aria-label={rotulo}
            onKeyDown={tecla}
            style={{ position: 'fixed', top: lugar?.top ?? 0, left: lugar?.left ?? 0, visibility: lugar ? 'visible' : 'hidden' }}
            className="app-light z-50 max-h-[calc(100dvh-16px)] w-max min-w-56 max-w-[min(20rem,calc(100vw-16px))] overflow-y-auto rounded-lg border border-border bg-card py-1.5 text-foreground shadow-lg"
          >
            {itens.map((it) => {
              const miolo = (
                <>
                  {it.marcado !== undefined ? (
                    <Check aria-hidden="true" className={cn('h-4 w-4 flex-none', !it.marcado && 'invisible')} />
                  ) : it.icone ? (
                    <span aria-hidden="true" className="flex-none text-secondary-foreground [&>svg]:h-[18px] [&>svg]:w-[18px]">
                      {it.icone}
                    </span>
                  ) : null}
                  <span className="min-w-0 flex-1 break-words">{it.rotulo}</span>
                  {it.contagem !== undefined && it.contagem !== null && (
                    <span className={cn('flex-none rounded-full px-2 py-0.5 font-mono text-xs font-bold', it.alerta ? 'bg-warn/20' : 'bg-secondary')}>{it.contagem}</span>
                  )}
                </>
              );
              const papel = it.marcado !== undefined ? 'menuitemradio' : 'menuitem';
              const comuns = { id: it.id, role: papel, 'aria-checked': it.marcado, 'aria-label': it.leitura, ...it.marcas };
              return (
                <div key={it.chave} role="none" className={it.separador ? 'mt-1.5 border-t border-border pt-1.5' : undefined}>
                  {it.href ? (
                    <Link href={it.href} {...comuns} onClick={() => setAberto(false)} className={ITEM}>
                      {miolo}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      {...comuns}
                      disabled={it.desligado}
                      onClick={() => {
                        fecharNoBotao();
                        it.aoTocar?.();
                      }}
                      className={ITEM}
                    >
                      {miolo}
                    </button>
                  )}
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
