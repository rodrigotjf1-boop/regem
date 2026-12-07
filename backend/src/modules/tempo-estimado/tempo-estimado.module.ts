import { Module } from '@nestjs/common';
import { TempoAgoraModule } from './tempo-agora.module';
import { TempoAjustesService } from './tempo-ajustes.service';
import { TempoEstimadoController } from './tempo-estimado.controller';
import { TempoEstimadoProcessor } from './tempo-estimado.processor';
import { TempoEstimadoService } from './tempo-estimado.service';

/**
 * O TEMPO ESTIMADO AUTOMÁTICO (`docs/plano-tempo-estimado.md`). Só na NUVEM: a rotina da F1 (modo sombra — mig 560) que mede
 * cada loja de 5 em 5 min e guarda a foto, o resumo por hora, os níveis, os episódios e a promessa de cada pedido; e os ajustes
 * da loja da F2b (mig 561 — a margem, o mínimo, o máximo, o extra da chuva e o "Avisar no início"). O painel (o "tempo agora", o
 * "Está chovendo" e a causa do episódio) mora no `TempoAgoraModule`, que sobe também no servidor da loja. Nada é publicado ainda.
 */
@Module({
  imports: [TempoAgoraModule],
  controllers: [TempoEstimadoController],
  providers: [TempoEstimadoService, TempoEstimadoProcessor, TempoAjustesService],
  exports: [TempoEstimadoService],
})
export class TempoEstimadoModule {}
