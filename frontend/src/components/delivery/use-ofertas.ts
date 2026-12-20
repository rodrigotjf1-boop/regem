'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { lerComAbaVisivel } from '@/lib/leitura-com-aba-visivel';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { MAX_PEDIDOS_POR_LEITURA, ehMei, type Oferta } from '@/lib/oferta-ao-prestador';

// AS OFERTAS AO MEI PRESTADOR (frente 5 da contratação) no "Quem leva?" e no Painel do Delivery. Só a leitura mais nova vale
// (V64); a que falhou — ou a do servidor da loja sem a nuvem — guarda a última e avisa, nunca vira "sem oferta" (V37).

const INTERVALO_MS = 4000;

/** No "Quem leva?": lê ao abrir e, com uma oferta aberta, relê a cada 4 s com a aba à vista. `ligada` = há MEI na lista. */
export function useOfertas(ids: string[], ligada: boolean) {
  const [ofertas, setOfertas] = useState<Oferta[]>([]);
  const [estado, setEstado] = useState<'lendo' | 'erro' | 'pronto'>('lendo');
  const [falhou, setFalhou] = useState(false);
  const ler = useRef(soAMaisNova()).current;
  const chave = ids.join(',');

  const reler = useCallback(() => {
    if (!ligada || !chave) return;
    const naoLeu = () => {
      setFalhou(true);
      setEstado((e) => (e === 'pronto' ? e : 'erro'));
    };
    void ler(
      () => api.ofertasDosPedidos(chave.split(',')),
      (r) => {
        if (r.semConexao) return naoLeu();
        setOfertas(r.ofertas);
        setFalhou(false);
        setEstado('pronto');
      },
      naoLeu,
    );
  }, [ler, ligada, chave]);

  useEffect(() => {
    reler();
    return () => ler.invalidar();
  }, [reler, ler]);

  const aberta = ofertas.some((o) => o.situacao === 'aberta');
  useEffect(() => (aberta ? lerComAbaVisivel(reler, INTERVALO_MS) : undefined), [aberta, reler]);

  /** Depois de oferecer ou desistir: a resposta da gravação é a mais nova, e a leitura que saiu antes dela não volta por cima. */
  const trocar = useCallback(
    (nova: Oferta) => {
      ler.invalidar();
      setOfertas((l) => [...l.filter((o) => o.pedidoId !== nova.pedidoId), nova]);
      setFalhou(false);
      setEstado('pronto');
    },
    [ler],
  );
  return { ofertas, estado, falhou, reler, trocar };
}

type PedidoDoPainel = { id: string; tipo?: string; status?: string };

/**
 * No Painel: a oferta de cada pedido de entrega que espera sair, relida junto com o quadro (a cada releitura dos pedidos). Só na
 * loja que tem MEI — sem nenhum, a única leitura a mais é a de quem leva, uma vez, ao abrir. `avisarQueTemMei` é do "Quem leva?",
 * que pode descobrir o primeiro MEI depois de o Painel já estar aberto.
 */
export function useOfertasNoPainel(pedidos: PedidoDoPainel[] | null) {
  const [temMei, setTemMei] = useState(false);
  const [ofertas, setOfertas] = useState<Oferta[]>([]);
  const ler = useRef(soAMaisNova()).current;

  useEffect(() => {
    let viva = true;
    api
      .entregadoresParaDespacho()
      .then((l) => viva && l.some(ehMei) && setTemMei(true))
      .catch(() => undefined); // sem a lista, o "Quem leva?" a lê de novo ao abrir, com o erro à vista
    return () => {
      viva = false;
    };
  }, []);

  useEffect(() => {
    if (!temMei || !pedidos) return;
    const ids = pedidos.filter((p) => p.tipo !== 'retirada' && ['confirmado', 'pronto'].includes(String(p.status))).map((p) => p.id);
    if (!ids.length) {
      ler.invalidar();
      setOfertas([]);
      return;
    }
    const lotes: string[][] = [];
    for (let i = 0; i < ids.length; i += MAX_PEDIDOS_POR_LEITURA) lotes.push(ids.slice(i, i + MAX_PEDIDOS_POR_LEITURA));
    void ler(
      () => Promise.all(lotes.map((l) => api.ofertasDosPedidos(l))),
      (respostas) => {
        if (respostas.some((r) => r.semConexao)) return;
        setOfertas(respostas.flatMap((r) => r.ofertas));
      },
    );
  }, [ler, pedidos, temMei]);
  useEffect(() => () => ler.invalidar(), [ler]);

  const porPedido = useMemo(() => new Map(ofertas.map((o) => [o.pedidoId, o])), [ofertas]);
  const avisarQueTemMei = useCallback(() => setTemMei(true), []);
  return { porPedido, avisarQueTemMei };
}
