import { Module } from '@nestjs/common';
import { TetoService } from './teto.service';

// O teto do mês, sem depender de ninguém: as campanhas e as automáticas perguntam a ele antes de cada mensagem, e o módulo da peça (as propostas,
// que criam campanhas) depende delas. Junto com a peça, seria uma volta.
@Module({ providers: [TetoService], exports: [TetoService] })
export class TetoModule {}
