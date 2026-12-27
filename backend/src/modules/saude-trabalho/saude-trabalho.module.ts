import { Module } from '@nestjs/common';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { MinhaSaudeController, SaudeDoTrabalhadorController } from './minha-saude.controller';
import { MinhaSaudeService } from './minha-saude.service';
import { SaudeTrabalhoAjustesService } from './saude-trabalho-ajustes.service';
import { SaudeTrabalhoAnotarService } from './saude-trabalho-anotar.service';
import { SaudeTrabalhoCelularService } from './saude-trabalho-celular.service';
import { SaudeTrabalhoClinicaService } from './saude-trabalho-clinica.service';
import { SaudeTrabalhoDatasService } from './saude-trabalho-datas.service';
import { SaudeTrabalhoEntregasService } from './saude-trabalho-entregas.service';
import { SaudeTrabalhoGruposService } from './saude-trabalho-grupos.service';
import { SaudeTrabalhoPapelService } from './saude-trabalho-papel.service';
import { SaudeTrabalhoController } from './saude-trabalho.controller';
import { SaudeTrabalhoRotina } from './saude-trabalho.rotina';
import { SaudeTrabalhoService } from './saude-trabalho.service';

// Saúde e segurança do trabalho (fase SS1, mig 632): o exame, os treinos e o equipamento de cada pessoa, só as datas. Só NUVEM: registrado
// em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum outro módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor
// da loja). Quem precisa das datas em outra peça lê por `lerEquipeDaSaude`, que recebe o banco. A admissão, a rescisão e o ponto são só
// lidos, pelas tabelas deles, e a auditoria vem do módulo global. O do WhatsApp leva à pessoa o link da página onde ela confirma.
@Module({
  imports: [WhatsappModule],
  controllers: [SaudeTrabalhoController, MinhaSaudeController, SaudeDoTrabalhadorController],
  providers: [
    SaudeTrabalhoService, SaudeTrabalhoAnotarService, SaudeTrabalhoEntregasService, SaudeTrabalhoPapelService, SaudeTrabalhoCelularService, SaudeTrabalhoClinicaService,
    SaudeTrabalhoDatasService, SaudeTrabalhoGruposService, SaudeTrabalhoAjustesService, MinhaSaudeService, SaudeTrabalhoRotina,
  ],
})
export class SaudeTrabalhoModule {}
