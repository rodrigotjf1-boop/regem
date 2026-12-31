'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { getCategoria } from '@/lib/api';
import { CorrigirResposta } from '@/components/atendimento/corrigir-resposta';
import { CorrigirNaBolha } from './corrigir-na-bolha';

/** Quem ensina o atendente (o servidor confere): gerente e presidente. */
const QUEM_ENSINA = ['presidente', 'gerente'];

/** "Corrigir" nas falas do ATENDENTE VIRTUAL, igual nas quatro conversas: o botão que vai no balão e o diálogo que ele abre. */
export function useCorrigir() {
  const [ensina, setEnsina] = useState(false);
  useEffect(() => setEnsina(QUEM_ENSINA.includes(getCategoria() ?? '')), []); // o perfil só depois de montar (V35)
  const [corrigindo, setCorrigindo] = useState<{ id: string; pergunta: string; resposta: string } | null>(null);
  const [corrigidas, setCorrigidas] = useState<Set<string>>(() => new Set());

  /** `pergunta` é procurada só no toque: a última fala do cliente antes desta resposta. */
  function naBolha(id: string, resposta: string | null | undefined, pergunta: () => string): ReactNode {
    if (!ensina || !resposta) return null;
    return <CorrigirNaBolha corrigida={corrigidas.has(id)} aoCorrigir={() => setCorrigindo({ id, pergunta: pergunta(), resposta })} />;
  }

  const dialogo = corrigindo && (
    <CorrigirResposta
      origem="caso"
      pergunta={corrigindo.pergunta}
      resposta={corrigindo.resposta}
      aoFechar={() => setCorrigindo(null)}
      aoSalvar={() => {
        setCorrigidas((s) => new Set(s).add(corrigindo.id));
        setCorrigindo(null);
      }}
    />
  );

  return { naBolha, dialogo };
}
