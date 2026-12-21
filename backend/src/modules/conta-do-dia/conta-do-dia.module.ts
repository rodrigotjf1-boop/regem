import { Module } from '@nestjs/common';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ContaDoDiaController } from './conta-do-dia.controller';
import { ContaDoDiaRotinaService } from './conta-do-dia-rotina.service';
import { ContaDoDiaService } from './conta-do-dia.service';
import { ContaDoTrabalhadorController } from './conta-do-trabalhador.controller';
import { ContaDoTrabalhadorService } from './conta-do-trabalhador.service';
import { PagamentoDaContaService } from './pagamento-da-conta.service';
import { ValeDoMesService } from './vale-do-mes.service';
import { ValeDoTurnoService } from './vale-do-turno.service';

// A conta do dia e o recibo do intermitente (frente 3 da contratação, fase 8, mig 591): a rotina que faz a conta das marcações do
// ponto, Pessoas › Contratação › Contas do dia (conferir, lançar o pagamento, corrigir, o recibo, a dúvida), o vale-transporte do
// turno e "Suas contas" na página do trabalhador. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`. O `ModuloModule` é
// o que o `ModuloGuard` injeta (V81); o `WhatsappModule` dá o `WhatsappCloudService` do recibo. O ponto oficial vem pelo contrato
// (`PONTO_OFICIAL_LEITURA`, módulo `@Global`). A `AuditoriaService` é global.
@Module({
  imports: [ModuloModule, WhatsappModule],
  controllers: [ContaDoDiaController, ContaDoTrabalhadorController],
  providers: [ContaDoDiaService, PagamentoDaContaService, ValeDoTurnoService, ValeDoMesService, ContaDoTrabalhadorService, ContaDoDiaRotinaService],
})
export class ContaDoDiaModule {}
