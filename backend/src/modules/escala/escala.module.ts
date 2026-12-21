import { Module } from '@nestjs/common';
import { EscalaController } from './escala.controller';
import { EscalaService } from './escala.service';
import { EscalaRegrasDaLojaController } from './escala-regras-da-loja.controller';
import { EscalaRegrasDaLojaService } from './escala-regras-da-loja.service';
import { EscalaMontagemController } from './escala-montagem.controller';
import { EscalaMontagemService } from './escala-montagem.service';

@Module({
  // As regras da loja e a conferência (mig 604) e a montagem (mig 606), só nuvem, vêm antes: as rotas fixas `regras-da-loja`,
  // `conferir`, `montar` e `montagens`.
  controllers: [EscalaRegrasDaLojaController, EscalaMontagemController, EscalaController],
  providers: [EscalaService, EscalaRegrasDaLojaService, EscalaMontagemService],
  exports: [EscalaService], // desligamento (aviso prévio) reusa o motor de escala
})
export class EscalaModule {}
