'use client';

import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { PEDE_RELER, type AchadoDaLei } from '@/lib/campanhas-com-teto';
import { toast } from '@/lib/toast';
import type { PinAberto } from '@/components/financeiro/contas/pin';

// O ENVIO DE TODA DECISÃO daqui: mandar, desistir, mudar o texto, o teto. Trata cada resposta do servidor de um jeito só: era do PIN, a campanha
// mudou no meio, a lei não deixa, ou a resposta não chegou. O PIN se apaga depois de cada tentativa.

export type Recusa = { titulo: string; texto: string | null; lei: AchadoDaLei | null };

/** O que a regra da lei achou, quando a recusa traz os pedaços dela. */
function daLei(e: unknown): AchadoDaLei | null {
  if (!(e instanceof ApiError) || e.code !== 'CAMPANHA_SEGURADA') return null;
  const d = e.details as Partial<AchadoDaLei> | undefined;
  return d && typeof d.motivo === 'string' && typeof d.troca === 'string' && d.lei ? { ...(d as AchadoDaLei), nivel: 'segura' } : null;
}

export function useEnvioDaCampanha({ p, aoReler, pedeReler = PEDE_RELER, mudou = 'A campanha mudou. Confira de novo.', explicar }: {
  p?: PinAberto;
  /** O que a tela mostra já é outro: fecha o diálogo e lê de novo. */
  aoReler: () => void;
  /** As recusas que fecham o diálogo. As das campanhas, quando ninguém diz. */
  pedeReler?: ReadonlySet<string>;
  mudou?: string;
  /** O que mais dizer de uma recusa, pelos pedaços que ela trouxe. */
  explicar?: (e: ApiError) => string | null;
}) {
  const [indo, setIndo] = useState(false);
  const [recusa, setRecusa] = useState<Recusa | null>(null);
  const ocupado = useRef(false);

  /** `falha`: o que dizer quando o servidor não disse. `semResposta`: o que fazer quando não se sabe se gravou. */
  async function mandar<T>(chamar: () => Promise<T>, aoFeito: (r: T) => void, { falha, semResposta }: { falha: string; semResposta: string }) {
    if (ocupado.current) return;
    ocupado.current = true;
    setIndo(true);
    setRecusa(null);
    p?.setAviso('');
    try {
      aoFeito(await chamar());
    } catch (e) {
      if (p?.tratarErro(e)) return;
      if (e instanceof ApiError && e.code && pedeReler.has(e.code)) {
        toast.error(handleApiError(e, mudou), 9000);
        aoReler();
        return;
      }
      const lei = daLei(e);
      if (lei) return setRecusa({ titulo: 'A lei não deixa assim', texto: null, lei });
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) return setRecusa({ titulo: handleApiError(e, falha), texto: semResposta, lei: null });
      setRecusa({ titulo: handleApiError(e, falha), texto: explicar?.(e) ?? null, lei: null });
    } finally {
      p?.setPin('');
      ocupado.current = false;
      setIndo(false);
    }
  }
  return { indo, recusa, mandar, limpar: () => setRecusa(null) };
}
export type EnvioDaCampanha = ReturnType<typeof useEnvioDaCampanha>;
