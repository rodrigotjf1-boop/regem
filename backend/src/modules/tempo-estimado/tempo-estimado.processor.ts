import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { ehServidorLocal } from '../../common/modo';
import { TempoEstimadoService, instanteDaVolta } from './tempo-estimado.service';

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A ROTINA do tempo estimado automático (F1, modo sombra — mig 560, `docs/plano-tempo-estimado.md`). Só na NUVEM. Confere a
 * cada minuto e roda uma volta por múltiplo de 5 min (o `instante` da foto): o relógio do `@Interval` recomeça a cada deploy,
 * e a volta perdida não some — a próxima segue, e a foto anterior vale até 10 min (V104). Uma volta por vez; a que falha não
 * derruba a próxima.
 */
@Injectable()
export class TempoEstimadoProcessor {
  private readonly logger = new Logger('TempoEstimado');
  private rodando = false;
  private ultimoInstante = 0;

  constructor(private readonly tempo: TempoEstimadoService) {}

  // ONDE RODA: só na nuvem — o servidor da loja não tem as tabelas da mig 560 (só da nuvem) nem os pedidos dos outros canais (a guarda abaixo).
  @Interval(60_000)
  async processar(): Promise<void> {
    if (ehServidorLocal() || this.rodando) return;
    const agora = new Date();
    const instante = instanteDaVolta(agora).getTime();
    if (instante === this.ultimoInstante) return;
    this.rodando = true;
    try {
      const r = await this.tempo.volta(agora);
      this.ultimoInstante = instante;
      if (r.episodiosAbertos || r.episodiosFechados || r.aprendidas) {
        this.logger.log(
          `tempo estimado: ${r.fotos} foto(s), ${r.aprendidas} loja(s) com os níveis refeitos, episódios +${r.episodiosAbertos}/−${r.episodiosFechados}`,
        );
      }
    } catch (e: any) {
      this.logger.warn(`tempo estimado: a volta falhou — ${e?.message ?? e}`);
    } finally {
      this.rodando = false;
    }
  }
}
