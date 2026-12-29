import { Module, forwardRef } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { CardapioWebService } from './cardapio-web/cardapio-web.service';
import { CardapioWebController } from './cardapio-web/cardapio-web.controller';
import { CardapioWebPoller } from './cardapio-web/cardapio-web.poller';
import { IfoodService } from './ifood/ifood.service';
import { IfoodController } from './ifood/ifood.controller';
import { IfoodPoller } from './ifood/ifood.poller';
import { IfoodAvaliacoesPoller } from './ifood/ifood-avaliacoes.poller';
import { Food99Service } from './food99/food99.service';
import { Food99Controller } from './food99/food99.controller';
import { Food99Poller } from './food99/food99.poller';
import { Food99CatalogoEnvioService } from './food99/food99-catalogo-envio.service';
import { Food99LojaController } from './food99/food99-loja.controller';
import { Food99RepassesService } from './food99/food99-repasses.service';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { CuidadosAnotaAiModule } from '../cuidados-anotaai/cuidados-anotaai.module';
import { AnotaAiService } from './anotaai/anotaai.service';
import { AnotaAiController } from './anotaai/anotaai.controller';
import { AnotaAiPoller } from './anotaai/anotaai.poller';

// Integrações com marketplaces. Cada poller ingere pedidos via DeliveryService; o DeliveryService usa
// os serviços daqui para o status back (forwardRef p/ o ciclo). O Delivery Direto (Open Delivery) saiu
// em 04/12/2026, a pedido do dono — nenhuma loja o usava.
// Cardápio Web (API Aberta): OAuth authorization_code + PKCE (onboarding no
// controller); a ingestão de pedidos (webhook/adapter) entra na F2.
@Module({
  // EquipamentoModule: o `SyncTokenGuard` da rota do servidor da loja (Food99LojaController) injeta o EquipamentoService (V81).
  // CuidadosAnotaAiModule: o endereço do pedido do Anota AI que parece fora da área (mig 652).
  imports: [forwardRef(() => DeliveryModule), EquipamentoModule, CuidadosAnotaAiModule],
  controllers: [CardapioWebController, Food99Controller, Food99LojaController, AnotaAiController, IfoodController],
  // IfoodAvaliacoesPoller: as avaliações do iFood viram caso na central (só nuvem, com o ajuste ligado — 06/11/2026).
  providers: [
    CardapioWebService,
    CardapioWebPoller,
    IfoodService,
    IfoodPoller,
    IfoodAvaliacoesPoller,
    Food99Service,
    Food99Poller,
    // O envio à 99 item a item (R3 F2; mig 402): preço, pausa, nome e descrição, pela fila `food99_envio` (só nuvem).
    Food99CatalogoEnvioService,
    // Os repasses da 99 pela Financial API (R4a da versão 8 do Mister; mig 549): a fatura por pedido e os repasses semanais,
    // lidos de 6 em 6 h e casados com o extrato do banco (só nuvem).
    Food99RepassesService,
    AnotaAiService,
    AnotaAiPoller,
  ],
  exports: [CardapioWebService, IfoodService, Food99Service, AnotaAiService],
})
export class IntegracoesModule {}
