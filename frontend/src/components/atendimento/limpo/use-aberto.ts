'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuantosSobrepostos } from '@/components/ui/sobreposto';
import { idDaConversa, type useFilaDeAtendimento } from '@/lib/atendimento';
import { conversasVisiveis, type VistaDaFila } from './filtros';
import type { ConversasAgora } from './use-conversas-agora';
import type { FilaNaTela } from './use-fila-na-tela';
import { useLargura } from './use-largura';

/** Com menos que isto, a fila e o caso não cabem lado a lado. Medido na peça, nunca na janela (ERR-219). */
const LADO_A_LADO = 860;

/**
 * Depois do render, quando a região que vai receber o foco já está à vista. Num aparelho lento a pessoa já pode ter tocado no campo de escrever:
 * aí o foco é dela — tirá-lo engolia as primeiras letras (ERR-2138).
 */
const focar = (seletor: string) => {
  const antes = document.activeElement;
  requestAnimationFrame(() => {
    const agora = document.activeElement;
    if (agora && agora !== document.body && agora !== antes) return;
    document.querySelector<HTMLElement>(seletor)?.focus({ preventScroll: true });
  });
};

/** O que está aberto à direita (o caso ou a conversa sem caso) e se as duas regiões cabem juntas. */
export function useAberto(fila: ReturnType<typeof useFilaDeAtendimento>, tela: FilaNaTela, agoraMesmo: ConversasAgora) {
  const [corpo, largura] = useLargura<HTMLDivElement>();
  // Com algo aberto por cima, o arranjo NÃO troca: girar o tablet com o "Passar o caso" aberto não pode mexer no que está embaixo
  // (ERR-347). Fechou, vale a largura de agora.
  const sobrepostos = useQuantosSobrepostos();
  const [duplo, setDuplo] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    if (largura !== null && sobrepostos === 0) setDuplo(largura >= LADO_A_LADO);
  }, [largura, sobrepostos]);

  // A pessoa abriu algo: no estreito, é o que cobre a fila; no largo, é o que continua à vista se a tela estreitar.
  const [folha, setFolha] = useState(false);
  const [casoId, setCasoId] = useState<string | null>(null);
  const [conversaId, setConversaId] = useState<string | null>(null);
  // Só o atendimento na tela, com as duas regiões cabendo (o "modo foco" do desenho). Sem nada aberto, a fila aparece.
  const [soOCaso, setSoOCaso] = useState(false);

  // Os recados também abrem: eles ficam fora de `casos`.
  const { casos, recados, paraOResponsavel } = fila;
  const { visiveis, resolvidos, vista, busca, filtros } = tela;
  const todos = useMemo(() => [...casos, ...recados, ...paraOResponsavel, ...(resolvidos ?? [])], [casos, recados, paraOResponsavel, resolvidos]);
  const escolhido = useMemo(() => (casoId ? todos.find((c) => c.id === casoId) ?? null : null), [todos, casoId]);
  const naLista = useMemo(() => conversasVisiveis(agoraMesmo.conversas ?? [], busca, filtros.canal), [agoraMesmo.conversas, busca, filtros.canal]);
  const conversaEscolhida = useMemo(() => (agoraMesmo.conversas ?? []).find((c) => idDaConversa(c) === conversaId) ?? null, [agoraMesmo.conversas, conversaId]);

  // Sem escolha, o largo abre o primeiro da lista e FICA nele: outro caso que passe na frente não troca o que a pessoa está lendo.
  const sozinho = useRef<{ caso: string | null; conversa: string | null }>({ caso: null, conversa: null });
  const primeiroCaso = visiveis.find((c) => c.id === sozinho.current.caso) ?? visiveis[0] ?? null;
  const primeiraConversa = naLista.find((c) => idDaConversa(c) === sozinho.current.conversa) ?? naLista[0] ?? null;
  const caso = escolhido ?? (duplo ? primeiroCaso : null);
  const conversa = conversaEscolhida ?? (duplo ? primeiraConversa : null);
  useEffect(() => {
    sozinho.current = { caso: caso?.id ?? null, conversa: conversa ? idDaConversa(conversa) : null };
  });

  const naConversa = vista === 'conversas';
  const temAberto = naConversa ? !!conversa : !!caso;

  /** O caso passa a ser o escolhido (a pessoa tocou nele). */
  const escolherCaso = useCallback((id: string) => {
    setCasoId(id);
    setFolha(true);
  }, []);
  const abrirCaso = useCallback(
    (id: string) => {
      escolherCaso(id);
      if (duplo === false) focar(`[data-caso-aberto="${id}"]`);
    },
    [duplo, escolherCaso],
  );
  const escolherConversa = useCallback((id: string) => {
    setConversaId(id);
    setFolha(true);
  }, []);
  const abrirConversa = useCallback(
    (id: string) => {
      escolherConversa(id);
      if (duplo === false) focar('[data-conversa-sem-caso]');
    },
    [duplo, escolherConversa],
  );
  const voltar = useCallback(() => {
    setFolha(false);
    focar(vista === 'conversas' ? '[data-fila] [aria-current="true"]' : `[data-caso-da-fila="${casoId}"]`);
  }, [vista, casoId]);
  const { irPara: mostrar } = tela;
  const irPara = useCallback(
    (v: VistaDaFila) => {
      mostrar(v);
      setFolha(false); // o que estava aberto por cima era da outra lista
    },
    [mostrar],
  );

  return {
    corpo,
    duplo,
    naConversa,
    caso,
    conversa,
    /** No estreito, a fila some quando há algo aberto; sem ele (resolvido em outra tela), ela volta sozinha. */
    filaEscondida: temAberto && (duplo === false ? folha : duplo === true && soOCaso),
    direitaEscondida: duplo === false && !folha,
    escolherCaso,
    abrirCaso,
    escolherConversa,
    abrirConversa,
    voltar,
    irPara,
    podeEsconderAFila: duplo === true && temAberto,
    soOCaso,
    setSoOCaso,
  };
}
