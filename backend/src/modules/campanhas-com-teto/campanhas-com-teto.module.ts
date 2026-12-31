import { Module } from '@nestjs/common';
import { CampanhaModule } from '../campanha/campanha.module';
import { LucroDoPratoModule } from '../lucro-do-prato/lucro-do-prato.module';
import { CalendarioDaLojaService } from '../perfil-cliente/calendario-da-loja.service';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AjustesDoTetoService } from './ajustes-do-teto.service';
import { CampanhaPinService } from './campanha-pin.service';
import { CampanhasComTetoController } from './campanhas-com-teto.controller';
import { CampanhasComTetoRotina } from './campanhas.rotina';
import { CampanhasParaAvisarService } from './campanhas-para-avisar.service';
import { CampanhasPeloMisterService } from './campanhas-pelo-mister.service';
import { DecidirPropostaService } from './decidir.service';
import { MandarPropostaService } from './mandar.service';
import { MontarPropostaService } from './montar-proposta.service';
import { PropostasService } from './propostas.service';
import { QuemRecebeService } from './quem-recebe.service';
import { ResultadosService } from './resultados.service';
import { TetoModule } from './teto.module';

// As campanhas com teto, fases CV1 a CV3 (protótipo `mockups/regem-campanhas-e-vagas.html`; mig 650). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). A conta do teto mora no `TetoModule`, à parte, porque as campanhas e as
// automáticas também pedem licença a ela, e o módulo das campanhas é importado aqui. O calendário da loja é um serviço só de leitura do Perfil do
// cliente, que não sai do módulo dele: entra aqui por ele mesmo, como no caixa de 90 dias.
@Module({
  imports: [CampanhaModule, LucroDoPratoModule, TetoModule, WhatsappModule],
  controllers: [CampanhasComTetoController],
  providers: [
    AjustesDoTetoService, CalendarioDaLojaService, CampanhaPinService, CampanhasComTetoRotina, CampanhasParaAvisarService, CampanhasPeloMisterService, DecidirPropostaService,
    MandarPropostaService, MontarPropostaService, PropostasService, QuemRecebeService, ResultadosService,
  ],
  exports: [CampanhaPinService, CampanhasParaAvisarService, CampanhasPeloMisterService, MandarPropostaService, PropostasService],
})
export class CampanhasComTetoModule {}
