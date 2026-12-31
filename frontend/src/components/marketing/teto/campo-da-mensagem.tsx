'use client';

import { useEffect, useRef, useState } from 'react';
import { apiCampanhasComTeto, type OQueALeiDiz as Resposta } from '@/lib/api-campanhas-com-teto';
import { LETRAS_NO_MAXIMO, LETRAS_NO_MINIMO, cabeNaMensagem, numaLinha } from '@/lib/campanhas-com-teto';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { AREA_DE_TEXTO } from '@/components/financeiro/contas/pecas';
import { Label } from '@/components/ui/label';
import { texto2 } from '@/components/ui/lista';
import { OQueALeiDiz } from './pecas';

// O CAMPO DA MENSAGEM: enquanto a pessoa escreve, o Regem pergunta ao servidor se a lei deixa. A resposta aparece embaixo, com o texto que dá para
// mandar. Sem resposta, o campo segue: quem confere de verdade é o servidor, na hora de guardar.

const ESPERA_MS = 700;

/** `segura`: a lei não deixa o que está escrito agora. */
export function useMensagem(comeco: string) {
  const [texto, setTexto] = useState(comeco);
  const [lida, setLida] = useState<{ de: string; resposta: Resposta } | null>(null);
  const ler = useRef(soAMaisNova()).current;
  const limpo = numaLinha(texto);
  const cabe = cabeNaMensagem(texto);
  useEffect(() => {
    if (!cabe) {
      ler.invalidar();
      return;
    }
    const daqui = setTimeout(() => void ler(() => apiCampanhasComTeto.conferir(limpo), (resposta) => setLida({ de: limpo, resposta })), ESPERA_MS);
    return () => {
      clearTimeout(daqui);
      ler.invalidar();
    };
  }, [cabe, limpo, ler]);
  const resposta = lida?.de === limpo ? lida.resposta : null;
  return { texto, setTexto, limpo, cabe, resposta, segura: resposta?.segura ?? null };
}
export type Mensagem = ReturnType<typeof useMensagem>;

export function CampoDaMensagem({ id, rotulo, m, dica }: { id: string; rotulo: string; m: Mensagem; dica: string }) {
  const letras = m.limpo.length;
  const longe = letras > LETRAS_NO_MAXIMO;
  const achado = m.segura ?? m.resposta?.avisos[0] ?? null;
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <Label htmlFor={id}>{rotulo}</Label>
        <textarea
          id={id} rows={4} value={m.texto} onChange={(e) => m.setTexto(e.target.value)} aria-describedby={`${id}-conta ${id}-dica`} aria-invalid={longe || !!m.segura || undefined}
          className={AREA_DE_TEXTO} data-foco-inicial
        />
        <p id={`${id}-conta`} className={longe ? 'text-xs font-semibold' : `text-xs ${texto2}`}>
          {letras > 0 && letras < LETRAS_NO_MINIMO ? `Escreva pelo menos ${LETRAS_NO_MINIMO} letras.` : longe ? `Passou ${letras - LETRAS_NO_MAXIMO} letras do limite.` : `${letras} de ${LETRAS_NO_MAXIMO} letras`}
        </p>
        <p id={`${id}-dica`} className={`break-words text-sm ${texto2}`}>
          {dica}
        </p>
      </div>
      {achado && <OQueALeiDiz key={`${achado.regra}-${achado.nivel}`} achado={achado} aoUsar={m.setTexto} />}
    </div>
  );
}
