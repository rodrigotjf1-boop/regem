import { Module } from '@nestjs/common';
import { PedidoManutencaoModule } from '../pedido-manutencao/pedido-manutencao.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosController } from './vencimentos.controller';
import { VencimentosService } from './vencimentos.service';

// Vencimentos (fase V1; mig 602). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O pedido de manutenção é
// o de Operação › Manutenção (`PedidoManutencaoModule` exporta o serviço); a auditoria vem do módulo global. As regras por
// cidade (fase V3; mig 605) são da distribuição: a loja só lê o resultado (`VencimentoRegrasModule`).
@Module({
  imports: [PedidoManutencaoModule, VencimentoRegrasModule],
  controllers: [VencimentosController],
  providers: [VencimentosService],
  exports: [VencimentosService],
})
export class VencimentosModule {}
