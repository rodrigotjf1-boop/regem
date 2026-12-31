'use client';

import { useLayoutEffect, useRef, useState } from 'react';

/** A largura da própria peça (ERR-219): o que cabe se decide por ela, nunca pela janela. Escondida, guarda a última que valeu. */
export function useLargura<T extends HTMLElement>(): [React.RefObject<T | null>, number | null] {
  const peca = useRef<T>(null);
  const [largura, setLargura] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = peca.current;
    if (!el) return;
    const medir = () => {
      if (el.clientWidth) setLargura(el.clientWidth);
    };
    medir();
    const olho = new ResizeObserver(medir);
    olho.observe(el);
    return () => olho.disconnect();
  }, []);
  return [peca, largura];
}
