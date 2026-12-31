import { Module } from '@nestjs/common';
import { CampanhasComTetoModule } from '../campanhas-com-teto/campanhas-com-teto.module';
import { TetoModule } from '../campanhas-com-teto/teto.module';
import { ModuloModule } from '../modulo/modulo.module';
import { VagasModule } from '../vagas/vagas.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AjustesDasVagasService } from './ajustes-das-vagas.service';
import { AvisarOBancoService } from './avisar-o-banco.service';
import { AvisoDaEscolhaService } from './aviso-da-escolha.service';
import { ConvitesService } from './convites.service';
import { EntrevistaPublicaController } from './entrevista-publica.controller';
import { EscolhaDoHorarioService } from './escolha-do-horario.service';
import { HorariosDeEntrevistaService } from './horarios-de-entrevista.service';
import { TelaDasVagasService } from './tela-das-vagas.service';
import { VagasAbertasService } from './vagas-abertas.service';
import { VagasEmOrdemController } from './vagas-em-ordem.controller';
import { VagasEmOrdemRotina } from './vagas-em-ordem.rotina';
import { VagasPeloMisterService } from './vagas-pelo-mister.service';

// As vagas em ordem, a fase CV4 das campanhas e vagas (protótipo `mockups/regem-campanhas-e-vagas.html`; mig 664). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). As fichas, a Página de vagas e o aviso ao banco de
// talentos continuam no módulo das vagas; o PIN e o teto são os das campanhas. O que o cadastro antigo precisa fazer com a chave ligada mora em
// `ganchos-das-vagas.ts`, em funções soltas, para o módulo das vagas não depender deste.
@Module({
  imports: [CampanhasComTetoModule, ModuloModule, TetoModule, VagasModule, WhatsappModule],
  controllers: [EntrevistaPublicaController, VagasEmOrdemController],
  providers: [
    AjustesDasVagasService, AvisarOBancoService, AvisoDaEscolhaService, ConvitesService, EscolhaDoHorarioService, HorariosDeEntrevistaService, TelaDasVagasService, VagasAbertasService,
    VagasEmOrdemRotina, VagasPeloMisterService,
  ],
  exports: [ConvitesService, TelaDasVagasService, VagasPeloMisterService],
})
export class VagasEmOrdemModule {}
