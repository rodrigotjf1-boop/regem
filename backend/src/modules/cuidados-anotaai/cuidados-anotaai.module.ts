import { Module } from '@nestjs/common';
import { PedidoTravaModule } from '../pedido-trava/pedido-trava.module';
import { CuidadosAnotaAiService } from './cuidados-anotaai.service';

// Os cuidados com o pedido do Anota AI (mig 652): o endereço que parece fora da área e o aviso de "ficou pronto". Módulo próprio, sem
// depender do Delivery: a entrada do pedido (integrações), a rotina (Delivery) e os ajustes (Atendimento) importam este, sem ciclo.
@Module({
  imports: [PedidoTravaModule],
  providers: [CuidadosAnotaAiService],
  exports: [CuidadosAnotaAiService],
})
export class CuidadosAnotaAiModule {}
