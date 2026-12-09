'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { lerComFalha, valorDepois } from '@/lib/leitura-dos-apps';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// A SITUAÇÃO DE UM RECURSO (DMS Graph, Orzuni) QUE GUARDA A ÚLTIMA LEITURA BOA (INT-R1-92). Antes, cada cartão lia com
// `.catch(() => setS(null))`: a releitura que falhava de passagem (rede, 5xx) apagava a situação e o cartão sumia da grade,
// com a janela aberta junto. Agora: a falha de passagem mantém a última situação e diz que não atualizou; a recusa (403/404)
// esquece (`valorDepois`); só a leitura mais nova pinta (V64). `relerDepoisDeMudar` marca "a conferir" até uma leitura dar
// certo — a situação guardada é a de ANTES da mudança.

export type FalhaDaSituacao = { recusada: boolean; erro: string };

export function useSituacaoGuardada<T>(
  buscar: () => Promise<T>,
  ativo = true,
): { s: T | null; falha: FalhaDaSituacao | null; aConferir: boolean; reler: () => void; relerDepoisDeMudar: () => void } {
  const [s, setS] = useState<T | null>(null);
  const [falha, setFalha] = useState<FalhaDaSituacao | null>(null);
  const [aConferir, setAConferir] = useState(false);
  const fn = useRef(buscar);
  fn.current = buscar;
  const ler = useRef(soAMaisNova()).current;

  const lerAgora = useCallback(
    (depoisDeMudar: boolean) => {
      if (depoisDeMudar) setAConferir(true);
      void ler(
        () => lerComFalha(fn.current()),
        (l) => {
          setS((antes) => valorDepois(antes, l));
          setFalha(l.ok ? null : { recusada: l.recusada, erro: l.erro });
          // a leitura boa (ou a recusa, que esquece a situação) encerra o "a conferir"
          if (l.ok || l.recusada) setAConferir(false);
        },
      );
    },
    [ler],
  );
  const reler = useCallback(() => lerAgora(false), [lerAgora]);
  const relerDepoisDeMudar = useCallback(() => lerAgora(true), [lerAgora]);

  useEffect(() => {
    if (ativo) reler();
  }, [ativo, reler]);

  return { s, falha, aConferir, reler, relerDepoisDeMudar };
}
