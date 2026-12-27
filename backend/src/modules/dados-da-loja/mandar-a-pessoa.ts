import { Logger } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { canalDoTrabalhador } from '../admissao/comum/mensagem-ao-trabalhador';
import type { WhatsappCloudService } from '../whatsapp/whatsapp-cloud.service';
import type { WhatsappService } from '../whatsapp/whatsapp.service';
import { linhas, type Executor } from './dados.comum';

/* eslint-disable @typescript-eslint/no-explicit-any */

// O RECADO DO PRESIDENTE À PESSOA (CD-2): o aviso do cashback, antes, e a resposta, depois do apagar. Só vai ao celular que o código PROVOU que é
// dela, pelo número da loja. Não é o atendente falando: a pausa da conversa não segura o que o presidente mandou.

export interface DepsDoRecado {
  db: Executor;
  cloud: Pick<WhatsappCloudService, 'enviarTexto' | 'enviarInterno'>;
  whatsapp: Pick<WhatsappService, 'enviar'>;
}
export interface CanalDaPessoa { tipo: 'cloud' | 'evolution'; para: string }

/**
 * Por onde o recado sai agora. Na API oficial, só dentro das 24 horas da última mensagem dela (fora disso a Meta recusa); na conexão por QR Code não
 * há essa janela. Leia ANTES de apagar: a conversa que responde a pergunta sai junto. `celular`: DDD e número, sem o 55.
 */
export async function canalDaPessoa(ex: Executor, tenantId: string, celular: string): Promise<CanalDaPessoa | null> {
  const canal = await canalDoTrabalhador(ex, tenantId, celular);
  if (canal) return canal;
  const [cfg] = linhas(await ex.execute(sql`select provedor from cardapio_config where tenant_id = ${tenantId}::uuid and unidade_id is null limit 1`));
  return cfg && cfg.provedor !== 'cloud' ? { tipo: 'evolution', para: `55${celular}` } : null;
}

/**
 * Manda. Nunca lança (V3), e o texto não vai ao log. `naConversa`: o aviso do cashback fica na caixa de conversas, onde a pessoa vai responder; a
 * resposta do apagar, não — gravada, ela traria de volta o telefone que acabou de sair.
 */
export async function mandarPeloCanal(d: DepsDoRecado, tenantId: string, canal: CanalDaPessoa, texto: string, o: { naConversa: boolean }, log: Logger): Promise<boolean> {
  try {
    if (canal.tipo === 'evolution') return !!(await d.whatsapp.enviar(tenantId, canal.para, texto)).ok;
    const r: any = o.naConversa ? await d.cloud.enviarTexto(tenantId, canal.para, texto) : await d.cloud.enviarInterno(tenantId, canal.para, { texto });
    return !!r?.ok;
  } catch (e: any) {
    log.warn(`o recado à pessoa não saiu (${canal.tipo}: ${e?.status ?? e?.code ?? 'erro'})`);
    return false;
  }
}
