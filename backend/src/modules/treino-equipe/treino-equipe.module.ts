import { Module } from '@nestjs/common';
import { IaModule } from '../ia/ia.module';
import { RegrasDoSalaoModule } from '../regras-do-salao/regras-do-salao.module';
import { AjustesDoTreinoService } from './ajustes.service';
import { AulasService } from './aulas.service';
import { EscreverAulaService } from './escrever-aula.service';
import { AulaParaMimController } from './para-mim.controller';
import { AulaParaMimService } from './para-mim.service';
import { SalaoParaAvisarService } from './salao-para-avisar.service';
import { TreinoController } from './treino.controller';
import { TreinoRotina } from './treino.rotina';
import { TreinosPeloMisterService } from './treinos-pelo-mister.service';

// O treino da equipe, fase ST3 (protótipo `mockups/regem-salao-e-treino.html`; mig 663): as aulas de 2 minutos tiradas dos procedimentos da casa.
// Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. A loja, o relógio dela e a vez de quem grava são os das regras do salão.
@Module({
  imports: [RegrasDoSalaoModule, IaModule],
  controllers: [TreinoController, AulaParaMimController],
  providers: [AulasService, EscreverAulaService, AulaParaMimService, AjustesDoTreinoService, TreinoRotina, TreinosPeloMisterService, SalaoParaAvisarService],
  // O Mister (fase ST5) lê e manda as aulas por aqui, e lê o que há a avisar, do salão também.
  exports: [AulasService, EscreverAulaService, TreinosPeloMisterService, SalaoParaAvisarService],
})
export class TreinoEquipeModule {}
