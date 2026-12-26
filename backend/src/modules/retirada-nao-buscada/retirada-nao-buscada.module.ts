import { Module } from '@nestjs/common';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { RetiradaNaoBuscadaController } from './retirada-nao-buscada.controller';
import { RetiradaNaoBuscadaService } from './retirada-nao-buscada.service';

// A retirada que ninguém busca (pedido do dono, 26/12/2026; mig 629). Módulo próprio, como o do "Cheguei": o Delivery, o cardápio
// online e o atendimento importam este — e nenhum ciclo. Equipamento + SyncTokenGuard: a rota que o servidor da loja chama (V81).
@Module({
  imports: [EquipamentoModule],
  controllers: [RetiradaNaoBuscadaController],
  providers: [RetiradaNaoBuscadaService, SyncTokenGuard],
  exports: [RetiradaNaoBuscadaService],
})
export class RetiradaNaoBuscadaModule {}
