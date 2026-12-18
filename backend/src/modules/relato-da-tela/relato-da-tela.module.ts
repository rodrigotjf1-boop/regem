import { Module } from '@nestjs/common';
import { RelatoDaTelaController } from './relato-da-tela.controller';
import { RelatoDaTelaService } from './relato-da-tela.service';

/** Os relatos da política de segurança da tela (A33; mig 587 `@cloud-only`). Só na nuvem. */
@Module({
  controllers: [RelatoDaTelaController],
  providers: [RelatoDaTelaService],
})
export class RelatoDaTelaModule {}
