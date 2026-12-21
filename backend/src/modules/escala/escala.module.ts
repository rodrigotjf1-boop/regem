import { Module } from '@nestjs/common';
import { EscalaController } from './escala.controller';
import { EscalaService } from './escala.service';
import { EscalaRegrasDaLojaController } from './escala-regras-da-loja.controller';
import { EscalaRegrasDaLojaService } from './escala-regras-da-loja.service';
import { EscalaMontagemController } from './escala-montagem.controller';
import { EscalaMontagemService } from './escala-montagem.service';
import { EscalaConversaController } from './escala-conversa.controller';
import { EscalaConversaService } from './escala-conversa.service';
import { EscalaConsultaService } from './escala-consulta.service';
import { IaModule } from '../ia/ia.module';

@Module({
  imports: [IaModule], // a conversa da escala (fase E4) fala com a IA da empresa
  // As regras da loja e a conferência (mig 604) e a montagem (mig 606), só nuvem, vêm antes: as rotas fixas `regras-da-loja`,
  // `conferir`, `montar`, `montagens`, `conversa` e `entender`.
  controllers: [EscalaRegrasDaLojaController, EscalaMontagemController, EscalaConversaController, EscalaController],
  providers: [EscalaService, EscalaRegrasDaLojaService, EscalaMontagemService, EscalaConversaService, EscalaConsultaService],
  // O desligamento (aviso prévio) reusa o motor da escala; o Mister (fase E5) lê, guarda as regras, monta e publica por estes.
  exports: [EscalaService, EscalaRegrasDaLojaService, EscalaMontagemService, EscalaConversaService, EscalaConsultaService],
})
export class EscalaModule {}
