import { Module } from '@nestjs/common';
import { TempoEstimadoProcessor } from './tempo-estimado.processor';
import { TempoEstimadoService } from './tempo-estimado.service';

/**
 * O TEMPO ESTIMADO AUTOMÁTICO (F1, modo sombra — mig 560, `docs/plano-tempo-estimado.md`): a rotina da nuvem que mede cada
 * loja de 5 em 5 min, guarda a foto, o resumo por hora, os níveis, os episódios e a promessa de cada pedido. Sem rota e sem
 * tela nesta fase (as telas vêm com o protótipo aprovado); nada é publicado.
 */
@Module({
  providers: [TempoEstimadoService, TempoEstimadoProcessor],
  exports: [TempoEstimadoService],
})
export class TempoEstimadoModule {}
