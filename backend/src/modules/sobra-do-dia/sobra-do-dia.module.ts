import { Module } from '@nestjs/common';
import { DesperdicioModule } from '../desperdicio/desperdicio.module';
import { DoacaoService } from './doacao.service';
import { SobraDoDiaController } from './sobra-do-dia.controller';
import { SobraDoDiaService } from './sobra-do-dia.service';

// A pergunta do fim do dia e a doação (mig 673), nas DUAS pontas: a loja responde sem internet, e o que ela responde sobe. O que se repete, o que
// vence e os ajustes são do `LixoModule`, que só sobe na nuvem e importa este.
@Module({
  imports: [DesperdicioModule],
  controllers: [SobraDoDiaController],
  providers: [SobraDoDiaService, DoacaoService],
  exports: [SobraDoDiaService, DoacaoService],
})
export class SobraDoDiaModule {}
