import { Module } from '@nestjs/common';
import { CardapioModule } from '../cardapio/cardapio.module';
import { AssistentesDeIaController, ChegadaDoAssistenteController } from './assistentes-de-ia.controller';
import { AssistentesDeIaService } from './assistentes-de-ia.service';

// O que os assistentes de IA encontram da loja e quantos chegaram por um deles (fase VI1; protótipo `mockups/regem-ia-do-dono.html`, mig 655). Só
// NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. A chave que a página pública lê mora numa função solta (`leem.ts`), para o módulo
// do cardápio não depender deste.
@Module({
  imports: [CardapioModule],
  controllers: [AssistentesDeIaController, ChegadaDoAssistenteController],
  providers: [AssistentesDeIaService],
  exports: [AssistentesDeIaService],
})
export class AssistentesDeIaModule {}
