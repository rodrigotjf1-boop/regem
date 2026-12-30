'use client';

import { useRef, useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import {
  chaveDaLista, comoEstaAgora, corpoDaMudanca, PEDE_RELER, precosDaRecusa, type ChaveDaLista, type CorpoDaMudanca, type Gravacao, type MudancaVista, type Textos,
} from '@/lib/lucro-do-prato';
import { uuid } from '@/lib/uuid';
import type { PinAberto } from '@/components/financeiro/contas/pin';

// O ENVIO DE TODO PREÇO NOVO daqui: um prato, o reajuste do ano e a volta. A lista que vai é a da prévia, com o preço que a pessoa viu; se
// alguém mudou no meio, o servidor recusa e diz como está agora. O PIN se apaga depois de cada tentativa.

export type Recusa = { titulo: string; linhas: string[] };

export function useEnvioDePrecos({ p, textos, enviar, aoFeito, aoReler, aoRefazer }: {
  p: PinAberto;
  textos: Textos;
  enviar: (corpo: CorpoDaMudanca) => Promise<MudancaVista>;
  aoFeito: (m: MudancaVista) => void;
  /** A tela de trás ficou velha. */
  aoReler: () => void;
  /** A prévia ficou velha: refaz com os preços de agora. */
  aoRefazer: () => void;
}) {
  const [indo, setIndo] = useState(false);
  const [recusa, setRecusa] = useState<Recusa | null>(null);
  const chave = useRef<ChaveDaLista | null>(null);

  const mandar = async (gravar: readonly Gravacao[], frase = '') => {
    if (indo) return;
    setIndo(true);
    setRecusa(null);
    p.setAviso('');
    chave.current = chaveDaLista(chave.current, gravar, uuid);
    try {
      aoFeito(await enviar(corpoDaMudanca(gravar, chave.current.chave, frase, p.pin)));
    } catch (e) {
      if (p.tratarErro(e)) return;
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        chave.current = null;
        setRecusa({ titulo: handleApiError(e, 'O preço mudou enquanto você olhava. Nada foi gravado.'), linhas: precosDaRecusa(e.details).map((x) => comoEstaAgora(x, textos)) });
        aoReler();
        aoRefazer();
        return;
      }
      // Sem resposta não se sabe se gravou. A mesma chave repete o que foi feito: a prévia fica como estava, para a lista ser a mesma.
      if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500) {
        setRecusa({ titulo: 'Não consegui falar com o Regem.', linhas: ['Digite o PIN e toque de novo: se o preço já mudou, não muda duas vezes.'] });
        aoReler();
        return;
      }
      setRecusa({ titulo: handleApiError(e, 'Não deu certo agora.'), linhas: ['Nenhum preço mudou.'] });
    } finally {
      p.setPin('');
      setIndo(false);
    }
  };
  return { indo, recusa, limpar: () => setRecusa(null), mandar };
}
export type EnvioDePrecos = ReturnType<typeof useEnvioDePrecos>;
