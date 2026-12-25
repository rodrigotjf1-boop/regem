import { Module } from '@nestjs/common';
import { DesligamentoController } from './desligamento.controller';
import { DesligamentoRotinaService } from './desligamento-rotina.service';
import { DesligamentoService } from './desligamento.service';

// O motor da escala (o aviso prévio) entra pela classe `EscalaService`, na conexão da transação do desligamento.
@Module({
  controllers: [DesligamentoController],
  providers: [DesligamentoService, DesligamentoRotinaService],
})
export class DesligamentoModule {}
