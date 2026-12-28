import { Module } from '@nestjs/common';
import { CardapioPapelController } from './cardapio-papel.controller';
import { CardapioPapelService } from './cardapio-papel.service';

// O cardápio de papel (mig 616). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. A auditoria vem do módulo global.
@Module({
  controllers: [CardapioPapelController],
  providers: [CardapioPapelService],
  exports: [CardapioPapelService],
})
export class CardapioPapelModule {}
