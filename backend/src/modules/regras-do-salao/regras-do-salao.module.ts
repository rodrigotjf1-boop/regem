import { Module } from '@nestjs/common';
import { MidiaModule } from '../midia/midia.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { AjustesDoSalaoService } from './ajustes.service';
import { BaseDoSalaoService } from './base-do-salao.service';
import { CertificadoDoCursoService } from './certificado-do-curso.service';
import { CobrancasService } from './cobrancas.service';
import { CursoService } from './curso.service';
import { NaContaService } from './na-conta.service';
import { NoiteService } from './noite.service';
import { RecadoParaMimController } from './para-mim.controller';
import { PlacasService } from './placas.service';
import { RecadosService } from './recados.service';
import { SalaoPeloMisterService } from './salao-pelo-mister.service';
import { SalaoController } from './salao.controller';
import { SalaoRotina } from './salao.rotina';
import { SomService } from './som.service';

// Regras do salão, fases ST1, ST2 e ST4 (protótipo `mockups/regem-salao-e-treino.html`; migs 649, 658 e 663): as placas da cidade, a noite de
// show, as cobranças que a regra não deixa, o curso que a lei pede e os recados a um colega. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O que a comanda mostra na loja sai de
// `aviso-da-conta`, que sobe nos dois lados e não importa este módulo (ERR-321).
@Module({
  imports: [MidiaModule, VencimentoRegrasModule, VencimentosModule],
  controllers: [RecadoParaMimController, SalaoController],
  providers: [
    BaseDoSalaoService, NaContaService, PlacasService, NoiteService, CobrancasService, AjustesDoSalaoService, CursoService, CertificadoDoCursoService, RecadosService, SomService, SalaoPeloMisterService,
    SalaoRotina,
  ],
  // A pasta do fiscal e o Mister (fase ST5) leem as placas, a noite e as cobranças prontas daqui.
  exports: [BaseDoSalaoService, PlacasService, NoiteService, CobrancasService, CursoService, RecadosService, SomService, SalaoPeloMisterService],
})
export class RegrasDoSalaoModule {}
