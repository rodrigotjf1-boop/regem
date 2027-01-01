import { Module } from '@nestjs/common';
import { EntregadorController } from './entregador.controller';
import { OfertaNoAppController } from './oferta-no-app.controller';
import { RastreioController } from './rastreio.controller';
import { EntregadorService } from './entregador.service';
import { ChatDoEntregadorService } from './chat-do-entregador.service';
import { AvisosDoEntregadorService } from './avisos-do-entregador.service';
import { MotofreteController } from './motofrete.controller';
import { CadastroDoEntregadorService } from './cadastro-do-entregador.service';
import { PastaDoMotofreteService } from './pasta-do-motofrete.service';
import { NfseDoPrestadorService } from './nfse-do-prestador.service';
import { KmDasSaidasService } from './km-das-saidas.service';
import { DeliveryModule } from '../delivery/delivery.module';
import { ClienteModule } from '../cliente/cliente.module';
import { PonteChatModule } from '../ponte-chat/ponte-chat.module';
import { PedidoTravaModule } from '../pedido-trava/pedido-trava.module';

// App do Entregador — só nuvem (CLOUD_ONLY em app.module). Reusa Delivery + Cliente. PonteChatModule: o "o entregador
// está chegando" no chat do iFood e da 99, pela ponte (parte A2), e o chat do entregador com o cliente (09/11/2026).
// AvisosDoEntregadorService (mig 391): os avisos do atendimento ao entregador e a resposta dele.
// Motofrete (mig 594): o cadastro do entregador, a pasta do motofrete, a NFS-e do MEI e o km de cada saída.
@Module({
  imports: [DeliveryModule, ClienteModule, PonteChatModule, PedidoTravaModule],
  controllers: [MotofreteController, EntregadorController, OfertaNoAppController, RastreioController],
  providers: [
    EntregadorService,
    ChatDoEntregadorService,
    AvisosDoEntregadorService,
    CadastroDoEntregadorService,
    PastaDoMotofreteService,
    NfseDoPrestadorService,
    KmDasSaidasService,
  ],
  // O ponto do pedido no mapa e o pagamento de cada entregador, para quem compara o da casa com o de fora (`modules/entregador-de-fora`).
  exports: [EntregadorService],
})
export class EntregadorModule {}
