'use client';

import { useState } from 'react';
import { ApiError, handleApiError } from '@/lib/api';
import { emReais, PEDE_RELER, type DetalheDoContrato } from '@/lib/contratos-da-loja';
import { toast } from '@/lib/toast';
import { InputMoeda } from '@/components/ui/input-moeda';
import { Input } from '@/components/ui/input';
import { texto2 } from '@/components/ui/lista';
import { Campo, ligado } from '@/components/dados-da-loja/pecas';
import type { PinAberto } from '@/components/financeiro/contas/pin';
import { NaoMandou, semResposta, type DaJanela } from '../fiscalizacao/pecas';

// As peças dos contratos: o envio que trata cada resposta e os campos de dinheiro e de porcentagem.

export type { DaJanela };
/** O que toda janela de um contrato leva: o contrato como a pessoa o vê. */
export interface DoContrato extends DaJanela {
  d: DetalheDoContrato;
}
/** O alto da gaveta do contrato: para lá volta o foco quando o botão que abriu a janela saiu com a ação. */
export const NO_ALTO = 'contrato-aberto';

/**
 * Manda a ação e trata cada resposta: deu certo, era do PIN, o contrato já não está como a pessoa viu, ou a resposta não chegou. Todo toque daqui pode ser repetido: o
 * servidor reconhece o mesmo pedido e devolve o que já foi feito (V149). Por isso, sem resposta, a tela diz para tocar de novo (V142). `p`: a ação pede o PIN, que se
 * apaga depois de cada envio.
 */
export function useEnvio({ aoFechar, aoMudar }: DaJanela, p?: PinAberto) {
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');
  const mandar = async <T,>(chamar: () => Promise<T>, feito: (r: T) => void) => {
    if (enviando) return;
    setEnviando(true);
    setErro('');
    p?.setAviso('');
    try {
      feito(await chamar());
    } catch (e) {
      if (p?.tratarErro(e)) return;
      if (e instanceof ApiError && e.code && PEDE_RELER.has(e.code)) {
        toast.error(handleApiError(e), 9000);
        aoMudar();
        aoFechar();
        return;
      }
      if (e instanceof NaoMandou) return setErro(e.message);
      setErro(semResposta(e) ? `Não tive resposta do Regem. Confira a internet e ${p ? 'digite o PIN' : 'toque'} de novo: o que já foi feito não se repete.` : handleApiError(e));
    } finally {
      p?.setPin('');
      setEnviando(false);
    }
  };
  return { enviando, erro, mandar };
}

export function CampoDeDinheiro({ id, rotulo, valor, aoMudar, dica, erro }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; dica?: string; erro?: string }) {
  // O campo de moeda não leva `aria-invalid`: `data-falta` traz o foco do primeiro erro para cá.
  return (
    <Campo id={id} rotulo={rotulo} dica={dica} erro={erro}>
      <div data-falta={erro ? '' : undefined} tabIndex={erro ? -1 : undefined} className="rounded-md outline-none">
        <InputMoeda id={id} value={valor} onChange={aoMudar} className="max-w-52" descritoPor={[erro ? `${id}-erro` : '', dica ? `${id}-dica` : ''].filter(Boolean).join(' ') || undefined} />
      </div>
    </Campo>
  );
}

export function CampoDePorcento({ id, rotulo, valor, aoMudar, dica, erro, sufixo = '%' }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; dica?: string; erro?: string; sufixo?: string }) {
  return (
    <Campo id={id} rotulo={rotulo} dica={dica} erro={erro}>
      <span className="flex items-center gap-2">
        <Input id={id} className="max-w-28" inputMode="decimal" autoComplete="off" maxLength={7} value={valor} onChange={(e) => aoMudar(e.target.value.replace(/[^\d,.-]/g, ''))} {...ligado(id, { dica, erro })} />
        <span className={texto2}>{sufixo}</span>
      </span>
    </Campo>
  );
}

/** O valor em reais, inteiro na linha: o sinal nunca se separa do número. */
export const Reais = ({ centavos, forte = false }: { centavos: number; forte?: boolean }) => <span className={`whitespace-nowrap ${forte ? 'font-bold' : ''}`}>{emReais(centavos)}</span>;
