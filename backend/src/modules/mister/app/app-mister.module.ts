import { Module } from '@nestjs/common';
import { DistribuicaoGuard, PerfilDistGuard } from '../../distribuicao/distribuicao.guard';
import { DistribuicaoService } from '../../distribuicao/distribuicao.service';
import { ModuloModule } from '../../modulo/modulo.module';
import { RelatoriosModule } from '../../relatorios/relatorios.module';
import { MisterAgenteModule } from '../mister-agente.module';
import { MisterModule } from '../mister.module';
import { AppMisterCelularesController } from './app-mister-celulares.controller';
import { AppMisterCelularesService } from './app-mister-celulares.service';
import { AppMisterConsoleController, AppMisterConsoleService } from './app-mister-console';
import { AppMisterEntradaService } from './app-mister-entrada.service';
import { AppMisterPublicoController } from './app-mister-publico.controller';
import { AppMisterController, SoDoAppDoMisterGuard } from './app-mister.controller';
import { AppMisterService } from './app-mister.service';

// O APLICATIVO DO MISTER (App F1, mig 674; `docs/plano-app-mister.md`): a entrada pelo número que já conversa com o Mister, a sessão presa ao
// celular, a tela inicial e os celulares de cada pessoa. A conversa, a caixa "Para você" e as áreas são as da tela do Regem, pelos mesmos
// serviços. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). O guarda do
// console injeta o `DistribuicaoService`, que o módulo da distribuição não exporta (V81).
@Module({
  imports: [MisterModule, MisterAgenteModule, ModuloModule, RelatoriosModule],
  controllers: [AppMisterPublicoController, AppMisterController, AppMisterCelularesController, AppMisterConsoleController],
  providers: [AppMisterEntradaService, AppMisterService, AppMisterCelularesService, AppMisterConsoleService, SoDoAppDoMisterGuard, DistribuicaoService, DistribuicaoGuard, PerfilDistGuard],
})
export class AppMisterModule {}
