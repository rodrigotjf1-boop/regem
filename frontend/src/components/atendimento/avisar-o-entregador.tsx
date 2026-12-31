'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { hora } from '@/lib/atendimento';
import { soAMaisNova } from '@/lib/leitura-mais-nova';
import { toast } from '@/lib/toast';

/* eslint-disable @typescript-eslint/no-explicit-any */

// "AVISAR O ENTREGADOR" NO CASO (mig 391; pedido do dono, 10/11/2026: "caso a reclamação precise do atendimento, é tratada
// lá; caso o atendimento entenda que deve encaminhar ao entregador, envia a notificação do pedido ao entregador, que chega
// no app dele, e o entregador tem as opções"). Aqui, a leitura, o envio e as frases; quem mostra é a gaveta
// (`limpo/gaveta-do-entregador.tsx`), com o pedido do caso num entregador pelo app: quem é, os avisos que ele recebeu (do robô,
// que avisa sozinho quando o cliente pergunta pelo pedido ou reclama da demora, e os da equipe) e o que ele fez no app. O
// servidor decide se dá para avisar (pedido a caminho, entregue ou concluído há até 12 h) e diz por quê quando não dá. Com o app
// dele sem sinal (`appLigado: false`, ERR-1943), o aviso fica no app, mas ele pode não ver: a tela pede para ligar.

export type Aviso = {
  id: string;
  origem: 'robo' | 'atendimento';
  rotulo: string;
  texto: string | null;
  enviadoPor: string | null;
  em: string;
  vistoEm: string | null;
  respondidoEm: string | null;
  resposta: string | null;
  respostaSaiu: boolean | null;
};
export type SituacaoDoEntregador = {
  entregador: { id: string; nome: string | null } | null;
  /** O app dele deu sinal nos últimos minutos? Ausente = o servidor ainda não diz (não mostra nada). */
  appLigado?: boolean | null;
  podeAvisar: boolean;
  porQueNao: string | null;
  motivos: { valor: string; rotulo: string }[];
  /** Os mais novos primeiro. */
  avisos: Aviso[];
};

/** O recado cabe em 300 letras (a mesma conta do servidor). */
export const MAX_DO_RECADO = 300;

const RESPOSTA: Record<string, string> = {
  a_caminho: 'Avisou o cliente que está a caminho',
  cheguei: 'Avisou o cliente que chegou',
  imprevisto: 'Avisou o cliente do imprevisto',
  ligou: 'Ligou para o cliente',
  mensagem: 'Mandou mensagem ao cliente',
  ok: 'Marcou como visto',
};

/** O que o entregador fez com o aviso no app; `null` = ainda não respondeu. */
export function respostaDoAviso(a: Aviso): string | null {
  if (!a.respondidoEm) return null;
  const saiu = a.respostaSaiu === false ? ' (a mensagem não saiu pelo canal do pedido)' : '';
  return `${RESPOSTA[a.resposta ?? ''] ?? 'Respondeu'}${saiu}`;
}

export function situacaoDoAviso(a: Aviso): string {
  if (a.vistoEm) return a.respondidoEm ? `Visto às ${hora(a.vistoEm)}` : `Visto às ${hora(a.vistoEm)}, ainda sem resposta`;
  return a.respondidoEm ? '' : 'Esperando o entregador abrir o aviso';
}

export type LeituraDoEntregador = { dados: SituacaoDoEntregador | null; erro: string; ler: () => void };
/** Quem entrega o pedido do caso e os avisos dele. Enquanto `ativo`, lê na hora e de 20 em 20 s (o que o entregador faz no app aparece sozinho). */
export function useEntregadorDoCaso(casoId: string, ativo: boolean): LeituraDoEntregador {
  const [lido, setLido] = useState<{ casoId: string; dados: SituacaoDoEntregador } | null>(null);
  const [erro, setErro] = useState('');
  const naVez = useRef(soAMaisNova()).current;

  const ler = useCallback(() => {
    void naVez(
      () => api.atendimentoEntregador(casoId),
      (r: any) => {
        setLido({ casoId, dados: r as SituacaoDoEntregador });
        setErro('');
      },
      (e) => setErro(e instanceof Error && e.message ? e.message : 'Não foi possível ler o entregador do pedido.'),
    );
  }, [casoId, naVez]);

  useEffect(() => {
    setErro('');
    if (!ativo) return;
    ler();
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') ler(); // a aba escondida não lê (ERR-514)
    }, 20_000);
    return () => {
      naVez.invalidar();
      clearInterval(t);
    };
  }, [ler, naVez, ativo]);

  return { dados: lido?.casoId === casoId ? lido.dados : null, erro, ler };
}

/** Manda o aviso e diz o que aconteceu. `false` = não foi, e o recado fica com a pessoa. */
export async function avisarOEntregador(casoId: string, aviso: { motivo: string; nota: string }): Promise<boolean> {
  try {
    const r: any = await api.atendimentoAvisarEntregador(casoId, { motivo: aviso.motivo, nota: aviso.nota.trim() || undefined });
    if (r?.appLigado === false) toast.info('O aviso ficou no app do entregador, mas o app dele não está aberto. Ligue para ele.', 8000);
    else toast.success('Aviso enviado ao app do entregador.');
    return true;
  } catch (e) {
    toast.error(e instanceof Error && e.message ? e.message : 'Não foi possível avisar o entregador.');
    return false;
  }
}
