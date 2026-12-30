'use client';

import { apiPacote } from '@/lib/api-pacote-contador';
import type { ListaDaAgenda } from '@/lib/agenda-obrigacoes';
import { aConferir, ehOQueChegou, type VoltaParaConferir } from '@/lib/pacote-contador';
import { useLeitura } from '../contas/leitura';
import { OQuePedeVoce } from './quadros';

// "O QUE PEDE VOCÊ" COM AS GUIAS QUE O ESCRITÓRIO MANDOU pela página do pacote (PC-11). Só para o presidente, e só com o pacote do contador ligado: sem ele, o quadro é o
// de sempre, sem uma leitura a mais. A leitura que falha não esconde o que a agenda já disse.

export function PedeVoceComOEscritorio({ vez, pede, aoAbrir, aoConferir }: { vez: number; pede: ListaDaAgenda['pede']; aoAbrir: (id: string) => void; aoConferir: (id: string) => void }) {
  const { l, carregar } = useLeitura<VoltaParaConferir[]>(
    () => apiPacote.oQueChegou().then((r) => (ehOQueChegou(r) ? aConferir(r.guias) : [])),
    vez,
    'Não consegui ver agora as guias que o escritório mandou pela página dele.',
  );
  return (
    <OQuePedeVoce
      pede={pede}
      aoAbrir={aoAbrir}
      doEscritorio={{ guias: l.tipo === 'ok' ? l.v : [], naoLi: l.tipo === 'erro' ? l.msg : l.tipo === 'ok' ? l.velha : undefined, tentar: carregar, aoConferir }}
    />
  );
}
