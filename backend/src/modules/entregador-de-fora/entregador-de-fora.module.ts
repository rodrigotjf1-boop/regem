import { Module, type OnModuleInit } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { EntregadorModule } from '../entregador/entregador.module';
import { IfoodService } from '../integracoes/ifood/ifood.service';
import { IntegracoesModule } from '../integracoes/integracoes.module';
import { AjustesDoDeForaService } from './ajustes.service';
import { ChamarDeForaService } from './chamar.service';
import { CorridasDeForaService } from './corridas.service';
import { DaCasaService } from './da-casa.service';
import { EntregadorDeForaController } from './entregador-de-fora.controller';
import { EntregadorDeForaRotina } from './entregador-de-fora.rotina';
import { ListaDoDeForaService } from './lista.service';
import { MapaDaEntregaService } from './mapa.service';
import { PassosDaCorridaService } from './passos.service';
import { EntregadorDeForaPinService } from './pin.service';
import { PortaDoIfoodService } from './porta.service';
import { PrecosDoDeForaService } from './precos.service';
import { QuantoCustaService } from './quanto-custa.service';

// Quando ninguém da casa chega a tempo num pedido pronto: o preço do iFood Sob Demanda, o chamado com o PIN do presidente, a corrida até a porta
// e quanto ela custa ao lado do entregador da casa (mig 656). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que
// sobe na loja o importa (ERR-321). O pedido muda de situação só pelos serviços do Delivery. Os avisos das corridas chegam pela leitura do iFood
// que já existe: este módulo se apresenta a ela ao subir. Quem precisar do que há para decidir lê pelo `ListaDoDeForaService`, e quem precisar
// das corridas, pelo `CorridasDeForaService`.
@Module({
  imports: [DeliveryModule, EntregadorModule, IntegracoesModule],
  controllers: [EntregadorDeForaController],
  providers: [
    AjustesDoDeForaService, ChamarDeForaService, CorridasDeForaService, DaCasaService, EntregadorDeForaPinService, EntregadorDeForaRotina, ListaDoDeForaService, MapaDaEntregaService,
    PassosDaCorridaService, PortaDoIfoodService, PrecosDoDeForaService, QuantoCustaService,
  ],
  exports: [ListaDoDeForaService, CorridasDeForaService],
})
export class EntregadorDeForaModule implements OnModuleInit {
  constructor(
    private readonly ifood: IfoodService,
    private readonly passos: PassosDaCorridaService,
  ) {}

  onModuleInit(): void {
    this.ifood.definirSobDemanda((ig, ev) => this.passos.aviso(ig, ev));
  }
}
