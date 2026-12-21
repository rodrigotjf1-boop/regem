import { Module } from '@nestjs/common';
import { EscalaController } from './escala.controller';
import { EscalaService } from './escala.service';
import { EscalaRegrasDaLojaController } from './escala-regras-da-loja.controller';
import { EscalaRegrasDaLojaService } from './escala-regras-da-loja.service';

@Module({
  // As regras da loja e a conferência (mig 604, só nuvem) vêm antes: as rotas fixas `regras-da-loja` e `conferir`.
  controllers: [EscalaRegrasDaLojaController, EscalaController],
  providers: [EscalaService, EscalaRegrasDaLojaService],
  exports: [EscalaService], // desligamento (aviso prévio) reusa o motor de escala
})
export class EscalaModule {}
