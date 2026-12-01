'use client';

import { useEffect } from 'react';
import { guardarTelaOffline, recursosDaPagina } from './guardar-tela-offline';

// Registra o service worker do quiosque (shell offline). Silencioso se indisponível.
// EDGE-R5-13: a primeira visita chega antes do worker — depois de ativo, ele guarda a tela aberta e os recursos dela. Sem o
// conjunto conferido, tenta de novo (30 s, 60 s, … até 5 vezes). `data-offline="pronto"` no <html> só com o conjunto guardado.
export function RegisterSW() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    let vivo = true;
    let espera: ReturnType<typeof setTimeout> | undefined;
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    const tentar = async (vez: number) => {
      const pagina = window.location.href.split('#')[0];
      const r = await guardarTelaOffline(
        navigator.serviceWorker,
        pagina,
        recursosDaPagina(document, typeof performance !== 'undefined' ? performance : null, window.location.origin),
      ).catch(() => ({ ok: false }));
      if (!vivo) return;
      if (r.ok) {
        document.documentElement.dataset.offline = 'pronto';
        return;
      }
      if (vez < 5) espera = setTimeout(() => void tentar(vez + 1), 30_000 * (vez + 1));
    };
    void tentar(0);
    return () => {
      vivo = false;
      if (espera) clearTimeout(espera);
    };
  }, []);
  return null;
}
