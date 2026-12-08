import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DeliveryService } from './delivery.service';

/** Quanto tempo o pedido que falhou fica fora das voltas seguintes (a falha não segura a fila — V84). */
const ESPERA_DEPOIS_DA_FALHA_MS = 10 * 60_000;

/**
 * O PAGO ENTREGUE FINALIZA SOZINHO 30 MINUTOS DEPOIS (AE-14, pedido do dono de 07/12/2026 — frente 2, o acerto do entregador):
 * o pedido pago online não tem o que conferir; entregue pelo app (depois do código ou da localização) ou marcado no Painel, a
 * conclusão (a baixa do estoque, a venda e o aviso ao canal) vem sozinha, sem o atendente. A regra mora no
 * `DeliveryService.finalizarPagosEntregues`; aqui fica só a volta de minuto em minuto, uma de cada vez, e os pedidos que
 * falharam há pouco — eles continuam "entregue" e pago no banco (a pendência durável, V147) e voltam depois da espera.
 */
@Injectable()
export class PagoEntregueProcessor {
  private readonly logger = new Logger('PagoEntregue');
  private rodando = false;
  private readonly falhou = new Map<string, number>();

  constructor(private readonly delivery: DeliveryService) {}

  // ONDE RODA: nos dois lados — o servidor da loja finaliza os pedidos dele; a nuvem pula a loja com o servidor ligado (V53, a
  // condição está na consulta do `finalizarPagosEntregues`).
  @Interval(60_000)
  async processar(): Promise<number> {
    if (this.rodando) return 0;
    this.rodando = true;
    try {
      const agora = Date.now();
      for (const [id, ate] of this.falhou) if (ate <= agora) this.falhou.delete(id);
      const r = await this.delivery.finalizarPagosEntregues({ pular: [...this.falhou.keys()] });
      for (const f of r.falhas) {
        this.falhou.set(f.id, agora + ESPERA_DEPOIS_DA_FALHA_MS);
        this.logger.warn(`o pedido pago ${f.id} (empresa ${f.tenantId}) não finalizou sozinho: ${f.erro} — tenta de novo em 10 min`);
      }
      return r.finalizados.length;
    } catch (e: any) {
      this.logger.warn(`pago entregue: a volta falhou — ${e?.message ?? e}`);
      return 0;
    } finally {
      this.rodando = false;
    }
  }
}
