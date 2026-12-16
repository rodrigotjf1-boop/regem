import { Module } from '@nestjs/common';
import { ColaboradorController } from './colaborador.controller';
import { ColaboradorService } from './colaborador.service';
import { DadosPessoaisService } from './dados-pessoais.service';
import { PrefsController } from './prefs.controller';
import { PrefsService } from './prefs.service';

@Module({
  controllers: [ColaboradorController, PrefsController],
  // DadosPessoaisService (mig 576): os dados pessoais e o sinal da escala — as rotas são @CloudOnly.
  providers: [ColaboradorService, PrefsService, DadosPessoaisService],
  // Vagas (F4, "Contratar") cria o colaborador pelo MESMO cadastro — RBAC de nível e auditoria daqui.
  exports: [ColaboradorService],
})
export class ColaboradorModule {}
