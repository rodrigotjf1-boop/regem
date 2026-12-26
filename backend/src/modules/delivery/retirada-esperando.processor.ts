import { Injectable, Logger } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { RetiradaNaoBuscadaService } from '../retirada-nao-buscada/retirada-nao-buscada.service';
import { DeliveryService } from './delivery.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A RETIRADA QUE NINGUÉM BUSCA (pedido do dono, 26/12/2026; mig 629). A cada minuto, uma consulta para todas as lojas em cada passo:
 *   1. o caso cujo pedido foi entregue ou cancelado, ou cujo cliente chegou, se resolve sozinho;
 *   2. passou do primeiro prazo: o cliente recebe o lembrete (só o pedido do cardápio online e do WhatsApp, uma vez, na loja que ligou);
 *   3. passou do segundo: o caso no Atendimento (na loja que ligou). Ninguém cancela sozinho.
 *
 * A vez de cada um é pega na gravação ANTES do envio (`pegarAviso`, `abrirCaso`): duas réplicas, ou duas voltas, nunca repetem
 * (V24, V42). O pedido em que o envio falhou fica com `aviso_saiu = false` e não volta à fila: o caso conta que o aviso não saiu.
 */
@Injectable()
export class RetiradaEsperandoProcessor {
  private readonly logger = new Logger('RetiradaEsperando');
  private rodando = false;
  static readonly POR_VOLTA = 100;

  constructor(
    private readonly retirada: RetiradaNaoBuscadaService,
    private readonly delivery: DeliveryService,
    private readonly events: EventEmitter2,
  ) {}

  // ONDE RODA: só na nuvem — é ela que escreve a espera e fala com o cliente (a guarda abaixo sai cedo no servidor da loja).
  @Interval(60_000)
  async processar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    this.rodando = true;
    try {
      await this.umaVolta();
    } catch (e: any) {
      // Uma volta que falha não derruba a próxima; o motivo vai para o log.
      this.logger.warn(`retirada esperando: a volta falhou — ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }

  /** `soDaEmpresa` só no teste (V32): o banco do CI é dividido. */
  async umaVolta(soDaEmpresa?: string): Promise<{ resolvidos: number; avisados: number; casos: number }> {
    const emitir = (evento: string, dados: any) => this.events.emit(evento, dados);
    const resolvidos = await this.retirada.resolverOsQueAcabaram(emitir, soDaEmpresa);
    let avisados = 0;
    for (const p of await this.retirada.paraAvisar(RetiradaEsperandoProcessor.POR_VOLTA, soDaEmpresa)) {
      const vez = await this.retirada.pegarAviso(p);
      if (!vez) continue;
      const r = await this.delivery.avisarRetiradaEsperando(p.tenantId, p.id, vez.ate);
      await this.retirada.gravarSaida(p, r.saiu);
      if (r.saiu) avisados++;
    }
    let casos = 0;
    for (const p of await this.retirada.paraAbrirCaso(RetiradaEsperandoProcessor.POR_VOLTA, soDaEmpresa))
      if (await this.retirada.abrirCaso(emitir, p)) casos++;
    if (resolvidos || avisados || casos)
      this.logger.log(`retirada esperando: ${avisados} cliente(s) lembrado(s), ${casos} caso(s) aberto(s), ${resolvidos} resolvido(s)`);
    return { resolvidos, avisados, casos };
  }
}
