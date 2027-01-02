import { Module } from '@nestjs/common';
import { KdsModule } from '../kds/kds.module';
import { QuantoPrepararModule } from '../quanto-preparar/quanto-preparar.module';
import { SobraDoDiaModule } from '../sobra-do-dia/sobra-do-dia.module';
import { LixoAcoesService } from './lixo-acoes.service';
import { LixoAjustesService } from './lixo-ajustes.service';
import { LixoVencendoService } from './lixo-vencendo.service';
import { LixoController } from './lixo.controller';
import { LixoParaAvisarService } from './lixo-para-avisar.service';
import { LixoPeloMisterService } from './lixo-pelo-mister.service';
import { LixoService } from './lixo.service';

// O que se repete no lixo, o que vence antes de ser usado e os ajustes (QP3, mig 673). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e
// nenhum módulo que sobe na loja o importa (ERR-321). A pergunta do fim do dia e a doação são do `SobraDoDiaModule`, que sobe nas duas pontas. A lista
// do preparo lê o que foi decidido aqui pelos arquivos de função (`lixo.leitura.ts`, `na-lista-do-preparo.ts`), e não por este módulo.
@Module({
  imports: [KdsModule, QuantoPrepararModule, SobraDoDiaModule],
  controllers: [LixoController],
  providers: [LixoService, LixoVencendoService, LixoAcoesService, LixoAjustesService, LixoPeloMisterService, LixoParaAvisarService],
  exports: [LixoService, LixoVencendoService, LixoAcoesService, LixoPeloMisterService, LixoParaAvisarService],
})
export class LixoModule {}
