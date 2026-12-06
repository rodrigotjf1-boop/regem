'use client';

// CORRIGIR E DESFAZER LANÇAMENTOS DO ESTOQUE (frente "Movimentações do estoque", M2): a prévia e o envio dos diálogos.
//
// A PRÉVIA (`previa: true`) só calcula o que muda — o servidor refaz a conta inteira e desfaz no fim; não pede a senha nem a chave.
// Ela é pedida a cada mudança do formulário, com uma pausa curta, e só a resposta do pedido MAIS NOVO vale (V64).
// O ENVIO leva a chave da intenção (V149, `intencao-pendente.ts`): a resposta perdida depois da gravação e o "Corrigir" de novo
// devolvem o que a 1ª fez, nunca uma segunda correção. A senha NUNCA entra no que fica guardado na aba — só no corpo do envio.

import { useEffect, useRef, useState } from 'react';
import { api, getColaboradorDaSessao, getUnidadeAtual } from './api';
import { chaveDaIntencao, donoDaIntencao, liberarIntencao, respostaDecidiu, sessaoDoNavegador } from './intencao-pendente';
import { uuid } from './uuid';
import type { ResultadoDaCorrecao } from './movimentacoes';

/** O motivo que vai na prévia antes de a pessoa escolher um (o servidor exige 3 letras; a prévia não grava nada). */
export const MOTIVO_DA_PREVIA = 'prévia';

export type EstadoDaPrevia<T = ResultadoDaCorrecao> = {
  carregando: boolean;
  resultado: T | null;
  erro: string | null;
  codigo: string | null;
};

const VAZIA: EstadoDaPrevia<never> = { carregando: false, resultado: null, erro: null, codigo: null };

/** A prévia do `corpo` em `url` (null = nada a calcular ainda). Pede de novo quando o corpo muda. */
export function usePreviaDaCorrecao<T = ResultadoDaCorrecao>(url: string, corpo: Record<string, unknown> | null): EstadoDaPrevia<T> {
  const [estado, setEstado] = useState<EstadoDaPrevia<T>>(VAZIA);
  const pedido = useRef(0);
  const assinatura = corpo ? JSON.stringify(corpo) : '';
  useEffect(() => {
    const n = ++pedido.current;
    if (!corpo) {
      setEstado(VAZIA);
      return;
    }
    setEstado((e) => ({ ...e, carregando: true }));
    const espera = setTimeout(() => {
      api
        .post(url, { ...corpo, previa: true })
        .then((r: unknown) => {
          if (n === pedido.current) setEstado({ carregando: false, resultado: r as T, erro: null, codigo: null });
        })
        .catch((e: unknown) => {
          if (n !== pedido.current) return;
          const err = e as { message?: string; code?: string } | null;
          setEstado({ carregando: false, resultado: null, erro: err?.message ?? 'Não consegui calcular o que muda.', codigo: err?.code ?? null });
        });
    }, 350);
    return () => clearTimeout(espera);
    // `assinatura` resume o corpo: o objeto novo a cada desenho não pede outra prévia.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, assinatura]);
  return estado;
}

/**
 * Envia a correção (ou o desfazer) com a chave da intenção desta aba: guardada ANTES do envio e liberada só quando uma resposta
 * decide (a gravação ou uma recusa do serviço). Sem resposta, fica — e o próximo envio igual leva a mesma chave.
 */
export async function enviarCorrecao<T = ResultadoDaCorrecao>(
  url: string,
  tipoDaIntencao: string,
  corpo: Record<string, unknown>,
  senha: string,
): Promise<T> {
  const armazem = sessaoDoNavegador();
  const dono = donoDaIntencao(getColaboradorDaSessao(), getUnidadeAtual());
  const chave = chaveDaIntencao(armazem, tipoDaIntencao, dono, corpo, uuid); // sem a senha: ela não fica guardada
  try {
    const r = (await api.post(url, { ...corpo, senha, chave })) as T;
    liberarIntencao(armazem, tipoDaIntencao, chave);
    return r;
  } catch (e) {
    if (respostaDecidiu(e)) liberarIntencao(armazem, tipoDaIntencao, chave);
    throw e;
  }
}

/** As recusas que mudam o que a gaveta mostra: fechar o diálogo relê a lista. */
export const RECUSAS_QUE_RELEEM = new Set(['LANCAMENTO_MUDOU', 'JA_DESFEITO', 'CONTAGEM_DEPOIS', 'UNIDADE_MUDOU', 'CORRECAO_JA_LANCADA', 'NAO_RECEBIDO']);
