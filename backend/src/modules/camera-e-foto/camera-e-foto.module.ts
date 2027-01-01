import { Module } from '@nestjs/common';
import { GraphModule } from '../graph/graph.module';
import { KdsModule } from '../kds/kds.module';
import { MidiaModule } from '../midia/midia.module';
import { PedidoManutencaoModule } from '../pedido-manutencao/pedido-manutencao.module';
import { AjustesDasFotosService } from './ajustes-das-fotos.service';
import { CaixaController } from './caixa.controller';
import { CaixaRotina } from './caixa.rotina';
import { CaixaService } from './caixa.service';
import { CameraParaAvisarService } from './camera-para-avisar.service';
import { CameraPeloMisterService } from './camera-pelo-mister.service';
import { CamerasDoFarolController } from './cameras-do-farol.controller';
import { CamerasDoFarolService } from './cameras-do-farol.service';
import { CasosDoCaixaService } from './casos-do-caixa.service';
import { FarolRecorteCliente } from './farol-recorte.cliente';
import { FotoCertaService } from './foto-certa.service';
import { RelogioDaPeca } from './foto.comum';
import { FotosController } from './fotos.controller';
import { FotosRotina } from './fotos.rotina';
import { FotosService } from './fotos.service';
import { LerFotosService } from './ler-fotos.service';
import { LigarOCaixaService } from './ligar-o-caixa.service';
import { RecadosDaFotoService } from './recados-da-foto.service';
import { RecortesRotina } from './recortes.rotina';
import { RecortesService } from './recortes.service';

// Conferir pela foto e pelo caixa, fases OL1 e OL2 (protótipo `mockups/regem-camera-e-foto.html`; mig 654), o recorte do balcão com as câmeras pelo
// Farol, fase OL3 (mig 667), e as conversas e os avisos do Mister (OL4). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O que roda
// também na loja é a foto repetida, na porta das tarefas (`marcas-da-tarefa.ts`).
@Module({
  imports: [KdsModule, GraphModule, MidiaModule, PedidoManutencaoModule],
  controllers: [FotosController, CaixaController, CamerasDoFarolController],
  providers: [
    RelogioDaPeca, AjustesDasFotosService, FotosService, RecadosDaFotoService, FotoCertaService, LerFotosService, FotosRotina, LigarOCaixaService, CaixaService, CasosDoCaixaService, CaixaRotina,
    FarolRecorteCliente, RecortesService, RecortesRotina, CamerasDoFarolService, CameraPeloMisterService, CameraParaAvisarService,
  ],
})
export class CameraEFotoModule {}
