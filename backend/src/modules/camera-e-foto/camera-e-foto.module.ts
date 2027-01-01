import { Module } from '@nestjs/common';
import { GraphModule } from '../graph/graph.module';
import { KdsModule } from '../kds/kds.module';
import { MidiaModule } from '../midia/midia.module';
import { AjustesDasFotosService } from './ajustes-das-fotos.service';
import { CaixaController } from './caixa.controller';
import { CaixaRotina } from './caixa.rotina';
import { CaixaService } from './caixa.service';
import { CasosDoCaixaService } from './casos-do-caixa.service';
import { FotoCertaService } from './foto-certa.service';
import { RelogioDaPeca } from './foto.comum';
import { FotosController } from './fotos.controller';
import { FotosRotina } from './fotos.rotina';
import { FotosService } from './fotos.service';
import { LerFotosService } from './ler-fotos.service';
import { LigarOCaixaService } from './ligar-o-caixa.service';
import { RecadosDaFotoService } from './recados-da-foto.service';

// Conferir pela foto e pelo caixa, fases OL1 e OL2 (protótipo `mockups/regem-camera-e-foto.html`; mig 654). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`. O que roda também na loja é a foto repetida, na porta das tarefas (`marcas-da-tarefa.ts`).
@Module({
  imports: [KdsModule, GraphModule, MidiaModule],
  controllers: [FotosController, CaixaController],
  providers: [RelogioDaPeca, AjustesDasFotosService, FotosService, RecadosDaFotoService, FotoCertaService, LerFotosService, FotosRotina, LigarOCaixaService, CaixaService, CasosDoCaixaService, CaixaRotina],
})
export class CameraEFotoModule {}
