import { Module } from '@nestjs/common';
import { EtiquetaValidadeController } from './etiqueta-validade.controller';
import { EtiquetaValidadeService } from './etiqueta-validade.service';
import { DesperdicioModule } from '../desperdicio/desperdicio.module';
import { PrazosDaEtiquetaService } from './prazos-da-etiqueta.service';

@Module({
  imports: [DesperdicioModule],
  controllers: [EtiquetaValidadeController],
  providers: [EtiquetaValidadeService, PrazosDaEtiquetaService],
  exports: [EtiquetaValidadeService, PrazosDaEtiquetaService], // o job de alertas (JobsModule) e "O que falta" da segurança dos alimentos
})
export class EtiquetaValidadeModule {}
