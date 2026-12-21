import { Module } from '@nestjs/common';
import { PedidoManutencaoModule } from '../pedido-manutencao/pedido-manutencao.module';
import { VencimentosController } from './vencimentos.controller';
import { VencimentosService } from './vencimentos.service';

// Vencimentos (fase V1; mig 602). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O pedido de manutenção é
// o de Operação › Manutenção (`PedidoManutencaoModule` exporta o serviço); a auditoria vem do módulo global.
@Module({
  imports: [PedidoManutencaoModule],
  controllers: [VencimentosController],
  providers: [VencimentosService],
  exports: [VencimentosService],
})
export class VencimentosModule {}
