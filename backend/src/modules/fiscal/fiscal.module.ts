import { Module } from '@nestjs/common';
import { FiscalController } from './fiscal.controller';
import { FiscalService } from './fiscal.service';
import { AliquotaSimplesService } from './aliquota-simples.service';

@Module({
  controllers: [FiscalController],
  providers: [FiscalService, AliquotaSimplesService],
  exports: [FiscalService],
})
export class FiscalModule {}
