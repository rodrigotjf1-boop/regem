import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DeliveryService } from './delivery.service';

/**
 * O PRONTO QUE A TRAVA DO CLIENTE SEGUROU (auditoria do KDS, rodada 2, KDS-R2-05): o KDS marcou "Pronto" e a trava da
 * mudança do cliente (mig 517) entrou logo depois — o reflexo do pronto no pedido não sobe enquanto ela vale. Quando ela
 * acaba por um caminho que vira evento aqui (encerrar, liberar), o `DeliveryService.aoMudarATrava` refaz na hora; esta
 * volta pega o resto: a trava que venceu pelo relógio, a mudança decidida no servidor da loja (aplicada sem mexer na
 * cozinha, ou recusada) e o fim que chegou ao servidor da loja pelo sync. Roda nos dois lados — na nuvem, o pedido da loja
 * com o servidor ligado fica com o servidor (V53, conferido no `refazerProntoDoPedido`). De minuto em minuto, até 50.
 */
@Injectable()
export class ProntoDepoisDaTravaProcessor {
  private readonly logger = new Logger('ProntoDepoisDaTrava');
  private rodando = false;

  constructor(private readonly delivery: DeliveryService) {}

  // ONDE RODA: nos dois lados — o servidor da loja refaz os pedidos dele; a nuvem pula a loja com servidor ligado (V53, a
  // condição está no `refazerProntoDoPedido`/consulta do `prontosDepoisDaTrava`).
  @Interval(60_000)
  async processar(): Promise<number> {
    if (this.rodando) return 0;
    this.rodando = true;
    try {
      return await this.delivery.prontosDepoisDaTrava();
    } catch (e: any) {
      this.logger.warn(`pronto depois da trava: a volta falhou — ${e?.message ?? e}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }
}
