import { Module } from '@nestjs/common';
import { PedidoManutencaoModule } from '../pedido-manutencao/pedido-manutencao.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosController } from './vencimentos.controller';
import { VencimentoLeituraService } from './vencimento-leitura.service';
import { VencimentosService } from './vencimentos.service';
import { IaModule } from '../ia/ia.module';

// Vencimentos (fase V1; mig 602). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O pedido de manutenção é
// o de Operação › Manutenção (`PedidoManutencaoModule` exporta o serviço); a auditoria vem do módulo global. As regras por
// cidade (fase V3; mig 605) são da distribuição: a loja só lê o resultado (`VencimentoRegrasModule`). A leitura da foto (fase
// V2) é da IA da empresa (`IaModule`); o Mister usa a mesma leitura e o mesmo serviço pela conversa (exportados).
@Module({
  imports: [PedidoManutencaoModule, VencimentoRegrasModule, IaModule],
  controllers: [VencimentosController],
  providers: [VencimentosService, VencimentoLeituraService],
  exports: [VencimentosService, VencimentoLeituraService],
})
export class VencimentosModule {}
