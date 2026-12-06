import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { DevolucaoPixService } from './devolucao-pix.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A ROTINA da devolução parcial do Pix (mig 557 — o item tirado do pedido pago). Só na NUVEM (os gateways, o robô e os avisos
 * moram lá), de 30 em 30 s — o cliente espera o "caiu". Uma volta por vez; a que falha não derruba a próxima.
 */
@Injectable()
export class DevolucaoPixProcessor {
  private readonly logger = new Logger('DevolucaoPix');
  private rodando = false;

  constructor(private readonly devolucao: DevolucaoPixService) {}

  // ONDE RODA: só na nuvem — o servidor da loja não tem a tabela `pedido_devolucao_pix` nem os gateways (a guarda abaixo).
  @Interval(30_000)
  async processar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.devolucao.volta();
    } catch (e: any) {
      this.logger.warn(`devolução do Pix: a volta falhou — ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }
}
