'use client';

import { useId, useState } from 'react';
import { apiPacote } from '@/lib/api-pacote-contador';
import { LIMITES, nomeDoPdf, nomeQueCabe, type Mexida, type VoltaParaConferir } from '@/lib/pacote-contador';
import { cn } from '@/lib/utils';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { Quadro } from '@/components/conciliacao/quadro';
import { abrirEmOutraAba } from '@/components/vencimentos/pecas';
import { AREA_DE_TEXTO } from '../contas/pecas';
import { useEnvio } from './envio';

// O QUE O MÊS DO PACOTE E IMPOSTOS E OBRIGAÇÕES DIVIDEM SOBRE UM ARQUIVO DO ESCRITÓRIO: abrir como ele chegou, até quando fica guardado e "Não é isto". Só do presidente.

/** O arquivo como chegou, em outra aba: a política da tela não deixa um PDF abrir dentro dela. */
export const verOArquivo = (v: Pick<VoltaParaConferir, 'id' | 'nome'>): Promise<void> => abrirEmOutraAba(async () => (await apiPacote.baixarOQueChegou(v.id)).blob, nomeDoPdf(v.nome));

/** Até quando o arquivo fica. Perto do fim, em destaque. */
export function AteQuando({ sai }: { sai: VoltaParaConferir['sai'] }) {
  return sai && <p className={cn('break-words text-xs', sai.perto ? 'rounded-md bg-warn/10 px-2 py-1 font-semibold' : texto2)}>{sai.texto}</p>;
}

/** "Não é isto": com o motivo, que fica só com a loja. */
export function NaoEIsto({ v, voltarPara, aoFeito, aoReler, aoFechar }: {
  v: VoltaParaConferir;
  /** Para onde o foco vai quando a linha já não está na tela. */
  voltarPara: string;
  aoFeito: (r: Mexida) => void;
  /** Mudou no meio: fecha e lê de novo. */
  aoReler: () => void;
  aoFechar: () => void;
}) {
  const id = useId();
  const [motivo, setMotivo] = useState('');
  const e = useEnvio<Mexida>({ aoFeito, aoReler });
  const escrito = motivo.trim();
  return (
    <Quadro
      titulo={v.tipo === 'guia' ? 'Devolver a guia?' : 'Devolver o contracheque?'}
      resumo={nomeQueCabe(v.nome)}
      botao="Devolver"
      pronto={escrito.length >= 3}
      envio={e}
      voltarPara={voltarPara}
      aoFechar={aoFechar}
      aoEnviar={() => void e.mandar(() => apiPacote.devolver(v.id, { versao: v.versao, motivo: escrito }))}
    >
      <p className="break-words">{v.frase}</p>
      <div className="space-y-1">
        <Label htmlFor={id}>O que está errado</Label>
        <textarea id={id} data-foco-inicial rows={3} maxLength={LIMITES.motivo} value={motivo} onChange={(ev) => setMotivo(ev.target.value)} aria-describedby={`${id}-dica`} className={AREA_DE_TEXTO} />
        <p id={`${id}-dica`} className={`break-words text-xs ${texto2}`}>
          Fica só com você. Na página, {v.quem} vê que a loja devolveu, sem o motivo: diga a essa pessoa o que mandar no lugar.
        </p>
      </div>
    </Quadro>
  );
}
