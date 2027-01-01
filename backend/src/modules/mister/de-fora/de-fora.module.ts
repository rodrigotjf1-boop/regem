import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { IntegracaoApiModule } from '../../integracao-api/integracao-api.module';
import { PedidoManutencaoModule } from '../../pedido-manutencao/pedido-manutencao.module';
import { ConferirSugestoesRotina } from './conferir.rotina';
import { ConferirSugestoesService } from './conferir.service';
import { ForaParaAvisarService } from './fora-para-avisar.service';
import { ForaPeloMisterService } from './fora-pelo-mister.service';
import { PortaDasSugestoesController } from './porta.controller';
import { PortaDasSugestoesFechada } from './porta-fechada.middleware';
import { PortaDasSugestoesService } from './porta.service';

/**
 * AS SUGESTÕES DOS OUTROS SISTEMAS (o que faltava da AG5; mig 671) — o Orzuni, o GoGeM, o RegeMBoard e o RegemCast mandam o que viram, e o Mister conta à
 * pessoa certa. SÓ NUVEM (`CLOUD_ONLY_IMPORTS`), e desligado até `SUGESTOES_DE_FORA=1`: o middleware responde 404 na porta, antes de tudo.
 *
 * Este módulo não conhece o Mister: ele acha os serviços "para avisar" e "pelo Mister" daqui na hora (`modules/mister/pecas/`).
 */
@Module({
  imports: [IntegracaoApiModule, PedidoManutencaoModule],
  controllers: [PortaDasSugestoesController],
  providers: [PortaDasSugestoesService, ConferirSugestoesService, ConferirSugestoesRotina, ForaParaAvisarService, ForaPeloMisterService],
})
export class SugestoesDeForaModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(PortaDasSugestoesFechada).forRoutes(PortaDasSugestoesController);
  }
}
