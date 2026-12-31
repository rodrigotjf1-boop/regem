'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

// O COPILOTO DO ATENDIMENTO (mig 376; protótipo `mockups/regem-central-atendimento.html`, versão 5): "✨ Sugerir resposta", no ⚡ da
// barra de escrever do caso (`limpo/respostas-rapidas.tsx`). Pede ao servidor uma sugestão feita com a conversa que a tela
// mostra, o pedido e as respostas prontas, e a põe na caixa de escrever — NUNCA envia: quem envia é a pessoa, pelo botão de
// sempre. Só aparece com o copiloto ligado na empresa E disponível na distribuição (a chave do modelo fica com a Regem).

export type MensagemParaSugestao = { de: 'cliente' | 'loja' | 'robo' | 'sistema'; texto: string };
type Estado = { ligado: boolean; disponivel: boolean };

export type Copiloto = {
  ativo: boolean;
  pedindo: boolean;
  jaSugeriu: boolean;
  /** Sem mensagem do cliente não há o que sugerir. */
  temDoCliente: boolean;
  erro: string;
  pedir: () => void;
};

// O estado é lido uma vez por tela aberta (todos os casos usam o mesmo); de novo a cada 5 min.
let lido: { em: number; estado: Promise<Estado> } | null = null;
function estadoDoCopiloto(): Promise<Estado> {
  if (!lido || Date.now() - lido.em > 5 * 60_000) {
    lido = { em: Date.now(), estado: api.atendimentoCopiloto().catch(() => ({ ligado: false, disponivel: false })) as Promise<Estado> };
  }
  return lido.estado;
}

export function useCopiloto({
  casoId,
  mensagens,
  prontas,
  aoSugerir,
}: {
  casoId: string;
  mensagens: MensagemParaSugestao[];
  prontas: string[];
  /** Põe a sugestão na caixa de escrever (a pessoa confere, muda e envia). */
  aoSugerir: (texto: string) => void;
}): Copiloto {
  const [ativo, setAtivo] = useState(false);
  const [pedindo, setPedindo] = useState(false);
  const [jaSugeriu, setJaSugeriu] = useState(false);
  const [erro, setErro] = useState('');
  // Saiu do caso com a sugestão no caminho: ela não entra no texto guardado dele.
  const montado = useRef(true);

  useEffect(() => {
    montado.current = true;
    void estadoDoCopiloto().then((e) => montado.current && setAtivo(e.ligado && e.disponivel));
    return () => {
      montado.current = false;
    };
  }, []);

  // Trocou de caso: a nota e o erro do caso anterior saem.
  useEffect(() => {
    setJaSugeriu(false);
    setErro('');
  }, [casoId]);

  async function pedir() {
    if (pedindo) return;
    setPedindo(true);
    setErro('');
    try {
      const r: { texto: string } = await api.atendimentoSugerir(casoId, { mensagens: mensagens.slice(-30), prontas });
      if (!montado.current) return;
      aoSugerir(r.texto);
      setJaSugeriu(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'O copiloto não respondeu agora. Tente de novo.');
    } finally {
      setPedindo(false);
    }
  }

  return { ativo, pedindo, jaSugeriu, temDoCliente: mensagens.some((m) => m.de === 'cliente' && !!m.texto.trim()), erro, pedir: () => void pedir() };
}
