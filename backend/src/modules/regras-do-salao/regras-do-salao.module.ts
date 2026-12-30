import { Module } from '@nestjs/common';
import { MidiaModule } from '../midia/midia.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { AjustesDoSalaoService } from './ajustes.service';
import { BaseDoSalaoService } from './base-do-salao.service';
import { CobrancasService } from './cobrancas.service';
import { NaContaService } from './na-conta.service';
import { NoiteService } from './noite.service';
import { PlacasService } from './placas.service';
import { SalaoController } from './salao.controller';
import { SalaoRotina } from './salao.rotina';

// Regras do salão, fases ST1 e ST2 (protótipo `mockups/regem-salao-e-treino.html`; migs 649 e 658): as placas da cidade, a noite de show e as
// cobranças que a regra não deixa. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O que a comanda mostra na loja sai de
// `aviso-da-conta`, que sobe nos dois lados e não importa este módulo (ERR-321).
@Module({
  imports: [MidiaModule, VencimentoRegrasModule],
  controllers: [SalaoController],
  providers: [BaseDoSalaoService, NaContaService, PlacasService, NoiteService, CobrancasService, AjustesDoSalaoService, SalaoRotina],
  // A pasta do fiscal e o Mister (fase ST5) leem as placas, a noite e as cobranças prontas daqui.
  exports: [PlacasService, NoiteService, CobrancasService],
})
export class RegrasDoSalaoModule {}
