import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { OfertaAoPrestadorService } from './oferta-ao-prestador.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Grava o fim das ofertas que acabaram sem ninguém responder (frente 5 da contratação): a que venceu, a do pedido que saiu com outro
 * ou foi cancelado, e a do aceite que ficou no meio. Nenhuma tela espera por ela: toda leitura já trata a oferta assim
 * (`situacaoDaOferta`).
 */
@Injectable()
export class OfertaAoPrestadorProcessor {
  private readonly log = new Logger('OfertaAoPrestador');
  private rodando = false;

  constructor(private readonly ofertas: OfertaAoPrestadorService) {}

  // ONDE RODA: só na nuvem (a tabela da oferta é @cloud-only; a guarda abaixo sai cedo no servidor da loja). A cada minuto.
  @Cron(CronExpression.EVERY_MINUTE)
  async rodar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.ofertas.fecharAsQueAcabaram();
    } catch (e: any) {
      // Banco sem a 594 (a migration ainda não entrou): nada a fazer, sem barulho.
      const code = e?.code ?? e?.cause?.code;
      if (code === '42P01' || code === '42703') return;
      this.log.error(`A rotina das ofertas ao prestador falhou: ${code ? `[${code}] ` : ''}${e?.message ?? e}`, e?.stack);
    } finally {
      this.rodando = false;
    }
  }
}
