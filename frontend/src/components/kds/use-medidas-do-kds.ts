'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFilaDaCozinha } from '@/components/cozinha/ganchos';
import { handleApiError } from '@/lib/api';
import { acertoDoRelogio, apiCozinha, filaDaCozinha, portaDestaTela } from '@/lib/api-cozinha';
import type { PainelDaMedida } from '@/lib/cozinha';
import type { MedidaGuardada } from '@/lib/fila-do-aparelho';
import { ordenarAlertas } from '@/lib/kds-fila';
import { chaveDoAlvo, lerRefDoAviso, pedeEstaMedida, respondidoAqui, type RefDoAviso } from '@/lib/kds-medidas';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// AS MEDIDAS DA COZINHA NO KDS (fase S1 da "Segurança dos alimentos"): o aviso do rodapé que abre o quadro de anotar, o que o quadro mostra
// e as medidas que ficaram guardadas nesta tela. O quadro é `pedido-de-medida.tsx`; as regras, `lib/kds-medidas.ts`.
//
//  • O QUADRO É LIDO ANTES DO TOQUE: cada pedido que chega traz a leitura do dele. Se a rede cair, dá para anotar assim mesmo, e a medida
//    espera nesta tela.
//  • QUEM MANDA NOS AVISOS É O SERVIDOR. A medida que ele confirmou tira da tela o pedido dela, sem marcá-lo como resolvido: se ele o mandar
//    de novo, o pedido volta. O que esta tela guardou só esconde o pedido enquanto espera.

/** O aviso do rodapé, com o que estas regras leem dele. */
export interface AvisoComRef {
  id: string;
  titulo: string;
  prioridade: unknown;
  em: string;
  ref?: string;
}
export type PortaDoKds = 'kds' | 'aparelho';
const portaDoKds = (): PortaDoKds => (portaDestaTela() === 'aparelho' ? 'aparelho' : 'kds');

/** O pedido já respondido nesta tela, com a medida esperando a conexão, não aparece nela. */
const respondidoPor = (a: AvisoComRef, guardadas: readonly MedidaGuardada[]): boolean => {
  const r = lerRefDoAviso(a.ref);
  return !!r && respondidoAqui(r, guardadas, acertoDoRelogio());
};
export const avisoNaTela = (a: AvisoComRef): boolean => !respondidoPor(a, filaDaCozinha.estado().itens);

interface Aberto<A> {
  aviso: A;
  ref: RefDoAviso;
  /** O último que o servidor disse; nulo = ainda não respondeu. */
  painel: PainelDaMedida | null;
  erro: string;
}

export function useMedidasDoKds<A extends AvisoComRef>({ alertas, conectado, tirar }: { alertas: A[]; conectado: boolean; tirar: (sai: (a: A) => boolean) => void }) {
  const fila = useFilaDaCozinha();
  const [aberto, setAberto] = useState<Aberto<A> | null>(null);
  const abertoRef = useRef(aberto);
  abertoRef.current = aberto;
  const ler = useRef(soAMaisNova()).current;
  /** O que já foi lido de cada equipamento, ou comida, e por causa de quais avisos. */
  const lidos = useRef(new Map<string, { avisos: string; painel: PainelDaMedida }>()).current;
  /** A última pessoa que disse quem é nesta tela. Só na memória: fechou o KDS, a tela esquece. */
  const ultima = useRef<{ id: string; em: number } | null>(null);
  const focoDeAntes = useRef<HTMLElement | null>(null);

  const naTela = useMemo(() => {
    const ficam = fila.itens.length ? alertas.filter((a) => !respondidoPor(a, fila.itens)) : alertas;
    return ficam.length === alertas.length ? alertas : ficam;
  }, [alertas, fila.itens]);

  // A leitura de antemão, uma por vez: de novo a cada aviso novo do mesmo equipamento, e quando a conexão volta.
  const pedidos = useMemo(() => {
    const por = new Map<string, { ref: RefDoAviso; avisos: string }>();
    for (const a of alertas) {
      const ref = lerRefDoAviso(a.ref);
      if (!ref) continue;
      const antes = por.get(chaveDoAlvo(ref));
      por.set(chaveDoAlvo(ref), { ref, avisos: antes ? `${antes.avisos},${a.id}` : a.id });
    }
    return por;
  }, [alertas]);
  const pedidosRef = useRef(pedidos);
  pedidosRef.current = pedidos;
  const quais = [...pedidos].map(([k, p]) => `${k}=${p.avisos}`).join(';');
  useEffect(() => {
    const deAgora = pedidosRef.current;
    for (const k of [...lidos.keys()]) if (!deAgora.has(k)) lidos.delete(k);
    if (!conectado) return;
    let vale = true;
    void (async () => {
      for (const [k, { ref, avisos }] of deAgora) {
        if (lidos.get(k)?.avisos === avisos) continue;
        const painel = await apiCozinha.painel(portaDoKds(), ref.alvo, ref.id).catch(() => null);
        if (!vale) return;
        if (painel) lidos.set(k, { avisos, painel });
      }
    })();
    return () => void (vale = false);
  }, [quais, conectado, lidos]);

  // A que estava guardada subiu: o pedido que ela respondeu sai junto, antes de voltar a aparecer. O servidor avisa logo depois.
  const filaDeAntes = useRef(fila);
  useLayoutEffect(() => {
    const antes = filaDeAntes.current;
    filaDeAntes.current = fila;
    if (fila.subiram === antes.subiram) return;
    const subiram = antes.itens.filter((m) => !fila.itens.some((x) => x.id === m.id));
    if (subiram.length) tirar((a) => respondidoPor(a, subiram));
  }, [fila, tirar]);

  /** Lê o quadro aberto. `limpar` = o que está nele é de antes da medida, e não vale mais. */
  const lerQuadro = useCallback(
    (aviso: A, ref: RefDoAviso, limpar: boolean) => {
      const mudar = (novo: Partial<Aberto<A>>) => setAberto((x) => (x?.aviso.id === aviso.id ? { ...x, ...novo } : x));
      mudar(limpar ? { painel: null, erro: '' } : { erro: '' });
      void ler(
        () => apiCozinha.painel(portaDoKds(), ref.alvo, ref.id),
        (painel) => {
          const guardado = lidos.get(chaveDoAlvo(ref));
          if (guardado) guardado.painel = painel;
          mudar({ painel, erro: '' });
        },
        (e) => mudar({ erro: handleApiError(e, 'Não consegui abrir esta medida agora.') }),
      );
    },
    [ler, lidos],
  );
  const abrir = useCallback(
    (aviso: A) => {
      const ref = lerRefDoAviso(aviso.ref);
      if (!ref) return;
      // Do "Medir o próximo", quem tinha o foco era o quadro de antes: vale quem o abriu.
      if (!abertoRef.current) focoDeAntes.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setAberto({ aviso, ref, painel: lidos.get(chaveDoAlvo(ref))?.painel ?? null, erro: '' });
      lerQuadro(aviso, ref, false);
    },
    [lerQuadro, lidos],
  );
  const fechar = useCallback(() => {
    ler.invalidar();
    setAberto(null);
    const quem = focoDeAntes.current;
    setTimeout(() => {
      if (quem?.isConnected) quem.focus({ preventScroll: true });
    }, 0);
  }, [ler]);
  const reler = useCallback(
    (limpar = false) => {
      const x = abertoRef.current;
      if (x) lerQuadro(x.aviso, x.ref, limpar);
    },
    [lerQuadro],
  );

  return {
    fila,
    /** Os avisos que esta tela mostra. */
    naTela,
    aberto,
    abrir,
    fechar,
    reler,
    porta: portaDoKds,
    /** O aviso do quadro já saiu da tela: alguém respondeu, ou ele deixou de valer. */
    saiu: !!aberto && !alertas.some((a) => a.id === aberto.aviso.id),
    /** Outro equipamento (ou comida) esperando a medida, na ordem do rodapé. */
    proximo:
      (aberto &&
        ordenarAlertas(naTela).find((a) => {
          const r = lerRefDoAviso(a.ref);
          return r?.espera === 'medir' && chaveDoAlvo(r) !== chaveDoAlvo(aberto.ref);
        })) ||
      null,
    ultima: ultima.current,
    disseQuemE: (id: string) => void (ultima.current = { id, em: Date.now() }),
    /** O servidor confirmou a medida deste equipamento (ou comida): os pedidos dela saem da tela. */
    respondeu: (deste: Pick<RefDoAviso, 'alvo' | 'id'>) => tirar((a) => pedeEstaMedida(a.ref, deste)),
  };
}
export type MedidasDoKds<A extends AvisoComRef> = ReturnType<typeof useMedidasDoKds<A>>;
