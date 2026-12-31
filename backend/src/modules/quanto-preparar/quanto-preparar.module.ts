import { Module } from '@nestjs/common';
import { OrdemProducaoModule } from '../ordem-producao/ordem-producao.module';
import { ContaDoPreparoService } from './conta-do-preparo.service';
import { PreparoAjustesService } from './preparo-ajustes.service';
import { PreparoDitoService } from './preparo-dito.service';
import { PreparoOrdensService } from './preparo-ordens.service';
import { PreparoController } from './preparo.controller';
import { PreparoRotina } from './preparo.rotina';
import { PreparoService } from './preparo.service';

// Quanto fazer de cada item hoje, a prova de que a conta erra menos do que repetir a semana passada, e as ordens abertas com um toque (mig 653).
// Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). A ordem nasce pela porta
// de sempre, o `OrdemProducaoService`, e a baixa e a entrada no estoque continuam sendo as dela. Quem precisar do que a loja vai preparar hoje lê
// pelo `PreparoService`, e quem precisar da conta de um item, pelo `ContaDoPreparoService`: a conta é uma só.
@Module({
  imports: [OrdemProducaoModule],
  controllers: [PreparoController],
  providers: [ContaDoPreparoService, PreparoService, PreparoOrdensService, PreparoDitoService, PreparoAjustesService, PreparoRotina],
  exports: [ContaDoPreparoService, PreparoService],
})
export class QuantoPrepararModule {}
