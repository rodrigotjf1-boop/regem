import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { EstoqueModule } from '../estoque/estoque.module';
import { AutorizacaoDaIaService } from './autorizacao.service';
import { ConsultasDaIaService } from './consultas.service';
import { IaDoDonoController } from './ia-do-dono.controller';
import { IaDoDonoRotina } from './ia-do-dono.rotina';
import { LeiturasDaIaService } from './leituras.service';
import { LigacoesDaIaService } from './ligacoes.service';
import { IaDoDonoPinService } from './pin.service';
import { PortaFechadaMiddleware } from './porta-fechada.middleware';
import { DescobertaDaIaController, PortaDaIaController } from './porta.controller';
import { PortaDaIaService } from './porta.service';
import { TelaDaIaService } from './tela.service';

/**
 * O REGEM NA IA DO DONO (fase VI3 do protótipo `mockups/regem-ia-do-dono.html`; mig 655) — a porta por onde a IA que o dono já usa consulta o Regem, só
 * para ler. SÓ NUVEM (`CLOUD_ONLY_IMPORTS`), e fechada até `IA_DO_DONO=1`: o middleware responde 404 em TODAS as rotas daqui, antes de tudo. Controlador
 * novo deste módulo entra também na lista do `configure`; o `porta-fechada-pg` confere rota por rota.
 */
@Module({
  imports: [EstoqueModule],
  controllers: [IaDoDonoController, DescobertaDaIaController, PortaDaIaController],
  providers: [LigacoesDaIaService, AutorizacaoDaIaService, IaDoDonoPinService, LeiturasDaIaService, ConsultasDaIaService, PortaDaIaService, TelaDaIaService, IaDoDonoRotina],
  exports: [TelaDaIaService],
})
export class IaDoDonoModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(PortaFechadaMiddleware).forRoutes(IaDoDonoController, DescobertaDaIaController, PortaDaIaController);
  }
}
