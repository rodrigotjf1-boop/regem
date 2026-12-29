'use client';

import { useState } from 'react';
import { baixarAnexo } from '@/lib/anexo-do-servidor';
import { handleApiError } from '@/lib/api';
import { apiPacote } from '@/lib/api-pacote-contador';
import { toast } from '@/lib/toast';

/** O pacote inteiro num arquivo só, com uma pasta por loja: "Baixar tudo", antes do envio, e "Baixar a cópia", depois dele. */
export function useBaixarOMes(): { baixando: boolean; baixar: (mes: string) => void } {
  const [baixando, setBaixando] = useState(false);
  const baixar = async (mes: string) => {
    if (baixando) return;
    setBaixando(true);
    try {
      const { blob, nome } = await apiPacote.baixar(mes);
      baixarAnexo(blob, nome);
      toast.success('Pacote baixado, com uma pasta por loja.');
    } catch (e) {
      toast.error(handleApiError(e, 'Não consegui montar o arquivo agora. Tente de novo.'), 9000);
    } finally {
      setBaixando(false);
    }
  };
  return { baixando, baixar: (mes) => void baixar(mes) };
}
