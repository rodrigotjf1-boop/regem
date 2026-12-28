'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { apiGorjeta, type QualMes } from '@/lib/api-gorjeta';
import { type GorjetaNaTela, semPartirValor } from '@/lib/gorjeta';
import { soAMaisNova } from '@/lib/leitura-mais-nova';

// A LEITURA DO MÊS DA GORJETA: o mês, a loja e quem ficou de fora. Só vale a resposta do pedido mais novo (V64), e a que falha não troca o que
// está na tela: os seletores voltam ao que ela mostra, com o motivo e "Tentar de novo" (V37).

const LOJA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
/** O aviso do mês abre `/prazos-pessoas?parte=gorjeta&loja=<id>&mes=AAAA-MM`. O que vier de outra forma vale como não dito. */
function doEndereco(): QualMes {
  const p = new URLSearchParams(window.location.search);
  const [loja, mes] = [p.get('loja') ?? '', p.get('mes') ?? ''];
  return { ...(LOJA.test(loja) ? { loja } : {}), ...(MES.test(mes) ? { mes } : {}) };
}

interface NaTela {
  pagina: GorjetaNaTela;
  /** Quem o presidente deixou de fora neste mês. Vale só enquanto o mês está aberto na tela: quem o grava é o fechamento. */
  fora: readonly string[];
}

export function useMesDaGorjeta() {
  const [v, setV] = useState<NaTela | null>(null);
  const [pedindo, setPedindo] = useState<QualMes | null>(null);
  const [erro, setErro] = useState('');
  const [doLink] = useState(doEndereco);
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
          const falta = e instanceof ApiError ? e.code : null;
          // A loja pode não estar no outro mês (fechou, ou ainda não tinha aberto): abre a primeira dele.
          if (q.loja && falta === 'LOJA_NAO_ENCONTRADA') return abrir({ mes: q.mes });
          // O mês de um link antigo já pode ter saído da lista: abre o que a tela abriria sem ele.
          if (q.mes && falta === 'MES_FORA') return abrir({ loja: q.loja });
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
    abrir(doLink);
    // Lido uma vez: daqui em diante, quem diz o mês e a loja são os seletores.
    if (doLink.loja || doLink.mes) window.history.replaceState(null, '', `${window.location.pathname}?parte=gorjeta`);
    return () => ler.invalidar();
  }, [abrir, doLink, ler]);

  return { v, pedindo, erro, abrir, trocar, deNovo: () => abrir(ultimo.current) };
}
