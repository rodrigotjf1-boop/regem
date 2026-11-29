import { Module } from '@nestjs/common';
import { IaModule } from '../ia/ia.module';
import { AtendenteFerramentasService } from './atendente-ferramentas.service';
import { AtendenteMemoriaService } from './atendente-memoria.service';
import { AtendenteRespostasService } from './atendente-respostas.service';
import { AtendenteService } from './atendente.service';

// O ATENDENTE VIRTUAL DENTRO DO REGEM (A1 do `docs/plano-atendente-no-regem.md`). Sem rota própria: a mensagem chega pela
// entrega ao robô (`whatsapp/entregar-ao-robo.ts`, onde o motor se registra ao subir) e sai pela porta de sempre
// (`RoboRespostaService.responder`). As rotas do robô que viram ferramentas são lidas pelo `ModuleRef` — o atendente não
// importa os módulos de dados (cardápio, WhatsApp, cliente), e nenhum deles importa o atendente.
@Module({
  imports: [IaModule],
  providers: [AtendenteService, AtendenteFerramentasService, AtendenteMemoriaService, AtendenteRespostasService],
})
export class AtendenteModule {}
