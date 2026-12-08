import { ConflictException } from '@nestjs/common';
import { edgeAtivo } from '../../common/edge-ativo';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O TEF DA LOJA COM SERVIDOR É FEITO PELO SERVIDOR DELA (auditoria do Edge, PDF 345cb252, frente M — M-L1; V53). O `pagamento_tef` só
// SOBE (`sync-config.ts`): a cobrança nasce no servidor da loja (o PDV fala com ele, a venda fecha lá) e o agente TEF da loja
// (`scripts/tef-worker.mjs`) fala com `localhost`. A nuvem guarda uma CÓPIA. Antes, a tela Financeiro › TEF / maquininha aberta pela
// nuvem marcava a cópia como cancelada (e o agente apontado para a nuvem por engano reservava a cópia e mandava o resultado para ela):
// a loja nunca ficava sabendo, e a próxima mudança da loja passava por cima (a mais nova vence — C-L2).
// Agora, NA NUVEM e com o servidor da loja ligado — `edgeAtivo` pela loja da LINHA (na criação, a do pedido: a do terminal); sem loja, a
// empresa inteira (V4) —, toda escrita do TEF é recusada ANTES de qualquer gravação (V86/V169). As leituras seguem, a configuração
// também (`tef_config` é 'ambos': o que a nuvem grava desce), e no servidor da loja nada muda (lá o `edgeAtivo` é sempre falso).

export const CODIGO_TEF_PELO_SERVIDOR_DA_LOJA = 'TEF_PELO_SERVIDOR_DA_LOJA';
export const MENSAGEM_TEF_PELO_SERVIDOR_DA_LOJA =
  'Esta loja tem servidor local: o TEF é feito pelo servidor da loja (abra o Regem pela rede da loja).';

export function tefPeloServidorDaLoja(): ConflictException {
  return new ConflictException({ message: MENSAGEM_TEF_PELO_SERVIDOR_DA_LOJA, code: CODIGO_TEF_PELO_SERVIDOR_DA_LOJA });
}

/**
 * 409 `TEF_PELO_SERVIDOR_DA_LOJA` para a escrita do TEF feita pela NUVEM na loja com o servidor ligado. `db` = o banco, FORA de
 * transação (a conferência vem antes de qualquer gravação). O banco sem as tabelas dos servidores (o de loja, do CI e do
 * desenvolvimento; na nuvem elas sempre existem) não tem servidor nenhum: segue como antes (42P01, como o `entregador-para-o-cliente`).
 * Qualquer outra falha da leitura sobe — nada foi gravado.
 */
export async function exigirTefSemServidorDaLoja(db: any, tenantId: string, unidadeId: string | null | undefined): Promise<void> {
  let comServidor = false;
  try {
    comServidor = await edgeAtivo(db, tenantId, unidadeId ?? null);
  } catch (e: any) {
    if (e?.code !== '42P01') throw e;
  }
  if (comServidor) throw tefPeloServidorDaLoja();
}
