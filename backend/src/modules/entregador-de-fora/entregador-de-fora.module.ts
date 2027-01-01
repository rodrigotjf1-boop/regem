import { Module, type OnModuleInit } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { DistribuicaoGuard, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { DistribuicaoService } from '../distribuicao/distribuicao.service';
import { EntregadorModule } from '../entregador/entregador.module';
import { IfoodService } from '../integracoes/ifood/ifood.service';
import { IntegracoesModule } from '../integracoes/integracoes.module';
import { AcompanharLalamoveService } from './acompanhar.service';
import { AjustesDoDeForaService } from './ajustes.service';
import { ChamarDeForaService } from './chamar.service';
import { CorridasDeForaService } from './corridas.service';
import { DaCasaService } from './da-casa.service';
import { EntregadorDeForaConsoleController } from './entregador-de-fora-console.controller';
import { EntregadorDeForaConsoleService } from './entregador-de-fora-console.service';
import { EntregadorDeForaController } from './entregador-de-fora.controller';
import { EntregadorDeForaRotina } from './entregador-de-fora.rotina';
import { EntregadorParaAvisarService } from './entregador-para-avisar.service';
import { EntregadorPeloMisterService } from './entregador-pelo-mister.service';
import { ListaDoDeForaService } from './lista.service';
import { MapaDaEntregaService } from './mapa.service';
import { PassosDaCorridaService } from './passos.service';
import { EntregadorDeForaPinService } from './pin.service';
import { PortaDaLalamoveService } from './porta-da-lalamove.service';
import { PortaDoIfoodService } from './porta.service';
import { PortasDeEntregaService } from './portas.service';
import { PrecosDoDeForaService } from './precos.service';
import { QuantoCustaService } from './quanto-custa.service';

// Quando ninguém da casa chega a tempo num pedido pronto: o preço do iFood Sob Demanda e da Lalamove, o chamado com o PIN do presidente, a corrida
// até a porta e quanto ela custa ao lado do entregador da casa (migs 656 e 669). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e
// nenhum módulo que sobe na loja o importa (ERR-321). O pedido muda de situação só pelos serviços do Delivery. Os avisos das corridas do iFood chegam
// pela leitura que já existe: este módulo se apresenta a ela ao subir; as da Lalamove, a rotina daqui lê. Quem precisar do que há para decidir lê pelo
// `ListaDoDeForaService`, e quem precisar das corridas, pelo `CorridasDeForaService`. A credencial da Lalamove é de cada loja e entra pelo console da
// distribuição: o guarda dele injeta o `DistribuicaoService`, que o módulo da distribuição não exporta (V81).
@Module({
  imports: [DeliveryModule, EntregadorModule, IntegracoesModule],
  controllers: [EntregadorDeForaController, EntregadorDeForaConsoleController],
  providers: [
    AcompanharLalamoveService, AjustesDoDeForaService, ChamarDeForaService, CorridasDeForaService, DaCasaService, EntregadorDeForaPinService, EntregadorDeForaRotina, ListaDoDeForaService,
    MapaDaEntregaService, PassosDaCorridaService, PortaDaLalamoveService, PortaDoIfoodService, PortasDeEntregaService, PrecosDoDeForaService, QuantoCustaService,
    EntregadorDeForaConsoleService, DistribuicaoService, DistribuicaoGuard, PerfilDistGuard,
    // A conversa e os avisos do Mister (EF4): ele os acha pela classe.
    EntregadorParaAvisarService, EntregadorPeloMisterService,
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
