'use client';

import { useEffect } from 'react';
import { apiBase } from '@/lib/api';
import { assistenteDaChegada } from '@/lib/chegada-do-assistente';

/**
 * Conta quem abriu o cardápio, ou a página de links, vindo de um assistente de IA. Não desenha nada, não espera resposta e nunca atrapalha a
 * página. Uma vez por visita: recarregar não conta de novo. O que fica guardado no navegador é só "já contei", até a aba fechar.
 */
export function ContarChegada({ token }: { token: string }) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_EDGE === '1' || !token) return;
    const assistente = assistenteDaChegada(window.location.search, document.referrer);
    if (!assistente) return;
    const marca = `chegada-assistente:${token}`;
    try {
      if (window.sessionStorage.getItem(marca)) return;
      window.sessionStorage.setItem(marca, '1');
    } catch {
      // navegador que não deixa guardar: conta assim mesmo
    }
    // Como formulário e sem ler a resposta: a página de links mora no endereço da loja, que a API não conhece, e assim o navegador manda sem
    // perguntar antes.
    void fetch(`${apiBase()}/publico/cardapio/${encodeURIComponent(token)}/chegada-assistente`, {
      method: 'POST',
      mode: 'no-cors',
      body: new URLSearchParams({ assistente }),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      keepalive: true,
    }).catch(() => undefined);
  }, [token]);
  return null;
}
