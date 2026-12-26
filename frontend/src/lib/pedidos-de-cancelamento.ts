import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { soAMaisNova } from './leitura-mais-nova';
import { lerComAbaVisivel } from './leitura-com-aba-visivel';

// OS PEDIDOS DE CANCELAMENTO DE VENDA (pedido do dono, 26/12/2026: "a tela de cupons tem que ficar disponível para execução, se não ela
// não consegue pedir um cancelamento para alguém depois autorizar"). Quem não cancela sozinho pede, em Cupons ou no "Buscar / cancelar
// cupom" do Balcão; quem libera vê o pedido no topo do app e no alto de Cupons. Quem decide de verdade é o servidor
// (`vendas/pedido-de-cancelamento.ts`); aqui, só o que a tela mostra.

/** O que `GET /vendas/cupons/pedidos-de-cancelamento` devolve. */
export type PedidoDeCancelamento = {
  id: string;
  senha: number | null;
  senhaPrefixo: string | null;
  mesa: string | null;
  total: string | null;
  forma: string | null;
  fechadaEm: string | null;
  pedidoEm: string;
  motivo: string | null;
  porId: string | null;
  porNome: string | null;
};

/** Cancela sem pedir a ninguém (o mesmo `ehGestor` do servidor). */
export const cancelaSozinho = (categoria: string | null): boolean => ['presidente', 'gerente', 'suporte'].includes(categoria ?? '');
/** Recusa o pedido dos outros: quem libera (o `NIVEIS_QUE_LIBERAM` do servidor) e o suporte. */
export const recusaPedido = (categoria: string | null): boolean => cancelaSozinho(categoria) || categoria === 'supervisao';

/** "Senha D42 · Mesa 3" — como a venda é chamada no pedido. */
export const nomeDaVenda = (v: { senha?: number | null; senhaPrefixo?: string | null; mesa?: string | null }): string =>
  [v.senha != null ? `Senha ${v.senhaPrefixo ?? ''}${v.senha}` : null, v.mesa ? `Mesa ${v.mesa}` : 'Balcão'].filter(Boolean).join(' · ');

const MUDOU = 'regem:pedidos-de-cancelamento';
/** Avisa as outras partes da tela (o topo, a lista) que um pedido entrou ou saiu. */
export const avisarQueMudou = () => window.dispatchEvent(new Event(MUDOU));

/**
 * Os pedidos em aberto, relidos a cada `intervaloMs` com a aba visível e na hora quando esta tela muda um deles. A falha de passagem
 * guarda a última lista e diz que falhou.
 */
export function usePedidosDeCancelamento(ativo: boolean, intervaloMs = 30_000) {
  const [pedidos, setPedidos] = useState<PedidoDeCancelamento[] | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const reler = useCallback(
    () =>
      void ler(
        () => api.pedidosDeCancelamento(),
        (r) => {
          setPedidos(Array.isArray(r) ? r : []);
          setErro('');
        },
        (e) => setErro(e instanceof Error ? e.message : 'Não consegui ler os pedidos de cancelamento.'),
      ),
    [ler],
  );
  useEffect(() => {
    if (!ativo) return;
    reler();
    const parar = lerComAbaVisivel(reler, intervaloMs);
    window.addEventListener(MUDOU, reler);
    return () => {
      parar();
      window.removeEventListener(MUDOU, reler);
      ler.invalidar();
    };
  }, [ativo, intervaloMs, ler, reler]);
  return { pedidos, erro, reler };
}
