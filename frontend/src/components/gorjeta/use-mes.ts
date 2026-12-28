'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiGorjeta, type QualMes } from '@/lib/api-gorjeta';
import { type GorjetaNaTela, semPartirValor } from '@/lib/gorjeta';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// A LEITURA DO MÊS DA GORJETA: o mês, a loja e quem ficou de fora. Só vale a resposta do pedido mais novo (V64), e a que falha não troca o que
// está na tela: os seletores voltam ao que ela mostra, com o motivo e "Tentar de novo" (V37).

interface NaTela {
  pagina: GorjetaNaTela;
  /** Quem o presidente deixou de fora neste mês. Vale só enquanto o mês está aberto na tela: quem o grava é o fechamento. */
  fora: readonly string[];
}

export function useMesDaGorjeta() {
  const [v, setV] = useState<NaTela | null>(null);
  const [pedindo, setPedindo] = useState<QualMes | null>(null);
  const [erro, setErro] = useState('');
  const ler = useRef(soAMaisNova()).current;
  const ultimo = useRef<QualMes>({});

  const abrir = useCallback(
    (q: QualMes) => {
      ultimo.current = q;
      setPedindo(q);
      setErro('');
      void ler(
        () => apiGorjeta.ver(q),
        (pagina) => {
          setV({ pagina: semPartirValor(pagina), fora: q.fora ?? [] });
          setPedindo(null);
        },
        (e) => {
          // A loja pode não estar no outro mês (fechou, ou ainda não tinha aberto): abre a primeira dele.
          if (q.loja && q.mes && e instanceof ApiError && e.code === 'LOJA_NAO_ENCONTRADA') return abrir({ mes: q.mes });
          setPedindo(null);
          setErro(handleApiError(e, 'Não consegui ler a gorjeta agora.'));
        },
      );
    },
    [ler],
  );
  /** A página que uma gravação devolveu, sem ler outra vez. */
  const trocar = useCallback(
    (pagina: GorjetaNaTela) => {
      ler.invalidar();
      ultimo.current = { mes: pagina.mes, loja: pagina.loja?.id };
      setV({ pagina: semPartirValor(pagina), fora: [] });
      setPedindo(null);
      setErro('');
    },
    [ler],
  );
  useEffect(() => {
    abrir({});
    return () => ler.invalidar();
  }, [abrir, ler]);

  return { v, pedindo, erro, abrir, trocar, deNovo: () => abrir(ultimo.current) };
}
