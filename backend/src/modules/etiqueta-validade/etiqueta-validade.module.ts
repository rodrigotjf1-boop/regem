import { Module } from '@nestjs/common';
import { EtiquetaValidadeController } from './etiqueta-validade.controller';
import { EtiquetaValidadeService } from './etiqueta-validade.service';
import { DesperdicioModule } from '../desperdicio/desperdicio.module';
import { PrazosDaEtiquetaService } from './prazos-da-etiqueta.service';

@Module({
  imports: [DesperdicioModule],
  controllers: [EtiquetaValidadeController],
  providers: [EtiquetaValidadeService, PrazosDaEtiquetaService],
  exports: [EtiquetaValidadeService], // usado pelo job de alertas (JobsModule)
})
export class EtiquetaValidadeModule {}
