import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { PonteChatService } from './ponte-chat.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * O CLIENTE DO CHAT QUE FICOU SEM RESPOSTA, no iFood e na 99. Só na NUVEM, a cada minuto, três conferências:
 *  • "o atendente virtual não respondeu" (F5, mig 383 — V88): a fala entregue ao atendente há mais de 2 min, sem resposta e sem
 *    caso, vira caso (`atendente-no-chat.ts` › `semRespostaDoAtendente`);
 *  • "a resposta não saiu" (24/12/2026, ERR-1944): a mensagem do robô ou da equipe que não chegou ao cliente, sem ninguém ter
 *    respondido por outro caminho, vira caso (`resposta-que-nao-saiu.ts`);
 *  • o pedido de mudança feito pelo app do iFood (25/12/2026, ERR-1961): o caso que não tem mais o que fazer se fecha, e o prazo
 *    vencido sai do que fica aberto (`mudanca-pelo-app.ts`).
 * Uma volta de cada vez; a que falha não derruba a próxima.
 */
@Injectable()
export class AtendenteNoChatProcessor {
  private readonly logger = new Logger('AtendenteNoChat');
  private rodando = false;

  constructor(private readonly ponte: PonteChatService) {}

  @Interval(60_000)
  async processar(): Promise<number> {
    if (ehServidorLocal() || this.rodando) return 0;
    this.rodando = true;
    try {
      return (await this.ponte.semRespostaDoAtendente()) + (await this.ponte.respostasQueNaoSairam()) + (await this.ponte.mudancasPeloApp());
    } catch (e: any) {
      this.logger.warn(`atendente virtual no chat: a volta falhou — ${e?.message ?? e}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }
}
