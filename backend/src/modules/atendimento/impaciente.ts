import { Logger } from '@nestjs/common';
import type { AjustesDaTriagem } from '../../common/triagem';
import type { MensagemDaConversa } from '../whatsapp/robo-do-outro-lado';
import { mensagensSeguidas } from './sinais-do-caso';
import { ajustesDaTriagemDaLoja } from './triagem-da-loja';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O CLIENTE IMPACIENTE (Q7 do docs/plano-atendente-qualidade.md — o dono, 29/11/2026: "impaciente: resposta curta, em áudio, e
// subida na triagem"). A subida na triagem já existe (TR-12: com o caso aberto, as mensagens seguidas sobem para Muito urgente
// — `sinais-do-caso.ts`). Aqui é a MESMA régua quando quem atende é o robô: N mensagens seguidas sem ninguém responder no meio,
// numa janela (os ajustes "Triagem · sinais" da loja; a junção de 3 s conta como uma). Impaciente, o atendente responde CURTO
// (a linha no bloco da conversa — sem custo) e, com o ajuste "Responder em áudio ao cliente impaciente" ligado, também em
// áudio (a voz gasta a franquia do DMS Graph: o ajuste nasce desligado).

const logger = new Logger('Impaciente');

export type Impaciente = { seguidas: number; audio: boolean };

/** A régua pura: as mensagens seguidas da conversa pelos ajustes da loja (TR-12), ou nada. */
export function impacienteDaConversa(conversa: readonly MensagemDaConversa[], agora: Date, a: AjustesDaTriagem): Impaciente | null {
  const n = mensagensSeguidas(conversa, agora, a.janelaMin);
  return n >= a.mensagensSeguidas ? { seguidas: n, audio: a.impacienteEmAudio === true } : null;
}

/**
 * Na ENTRADA da mensagem que vai ao robô (API oficial e Evolution), com a conversa já lida pelo portão do "robô do outro lado":
 * lê os ajustes da loja e diz se o cliente está impaciente. Nunca rejeita (é o caminho da mensagem — V3): falhou, nada.
 */
export async function impacienteNaEntrada(
  db: any,
  tenantId: string,
  unidadeId: string | null,
  conversa: readonly MensagemDaConversa[],
  agora: Date = new Date(),
): Promise<Impaciente | null> {
  try {
    if (!tenantId || !conversa.length) return null;
    // Sem as mensagens seguidas, nem lê os ajustes (o mínimo dos ajustes é 2).
    if (mensagensSeguidas(conversa, agora, 10) < 2) return null;
    const ajustes = await ajustesDaTriagemDaLoja(db, tenantId, unidadeId);
    return impacienteDaConversa(conversa, agora, ajustes);
  } catch (e: any) {
    logger.warn(`impaciência não conferida (a resposta segue como sempre): ${String(e?.code ?? e?.message ?? e).slice(0, 160)}`);
    return null;
  }
}
