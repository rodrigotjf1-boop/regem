import { Module } from '@nestjs/common';
import { ModuloModule } from '../modulo/modulo.module';
import { ContratacaoController } from './contratacao.controller';
import { ContratacaoService } from './contratacao.service';

// Pessoas › Contratação (frente 1; migs 580 e 581). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`.
// O `ModuloModule` é o que o `ModuloGuard` injeta (V81).
@Module({
  imports: [ModuloModule],
  controllers: [ContratacaoController],
  providers: [ContratacaoService],
  exports: [ContratacaoService],
})
export class ContratacaoModule {}
