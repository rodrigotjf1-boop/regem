import { Module } from '@nestjs/common';
import { AvaliacoesRespostaModule } from '../avaliacoes-resposta/avaliacoes-resposta.module';
import { CardapioModule } from '../cardapio/cardapio.module';
import { IaDoDonoPinService } from '../ia-do-dono/pin.service';
import { AssistentesDeIaController, ChegadaDoAssistenteController } from './assistentes-de-ia.controller';
import { AssistentesDeIaService } from './assistentes-de-ia.service';
import { GoogleDaVitrineRotina } from './google/google-da-vitrine.rotina';
import { GoogleDaVitrineService } from './google/google-da-vitrine.service';
import { RegemDaVitrineService } from './regem-da-vitrine.service';

// O que os assistentes de IA encontram da loja e quantos chegaram por um deles (fase VI1; protótipo `mockups/regem-ia-do-dono.html`, mig 655). Só
// NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. A chave que a página pública lê mora numa função solta (`leem.ts`), para o módulo
// do cardápio não depender deste.
//
// A comparação com o Google (fase VI2, mig 669) usa a ligação de cada loja das avaliações (mig 647). O PIN é o mesmo serviço da IA do dono, que só precisa do
// banco e da trilha: fica provido aqui para um módulo não depender do outro.
@Module({
  imports: [CardapioModule, AvaliacoesRespostaModule],
  controllers: [AssistentesDeIaController, ChegadaDoAssistenteController],
  providers: [AssistentesDeIaService, RegemDaVitrineService, GoogleDaVitrineService, GoogleDaVitrineRotina, IaDoDonoPinService],
  exports: [AssistentesDeIaService],
})
export class AssistentesDeIaModule {}
