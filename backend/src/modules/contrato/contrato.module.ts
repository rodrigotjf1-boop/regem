import { Module } from '@nestjs/common';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ContratoController } from './contrato.controller';
import { ContratoService } from './contrato.service';
import { ZapsignCliente } from './zapsign';

// O contrato e a assinatura da admissão (frente 2 da contratação, mig 584): o envelope (o contrato, a declaração do
// vale-transporte e a ciência das regras; o termo de imagem à parte), o PDF, o papel (imprimir e anexar) e a assinatura pela
// internet (ZapSign, nasce desligada). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`.
// O `ModuloModule` é o que o `ModuloGuard` injeta (V81); o `WhatsappModule`, os dois envios (API oficial e QR Code).
@Module({
  imports: [ModuloModule, WhatsappModule],
  controllers: [ContratoController],
  providers: [ContratoService, ZapsignCliente],
  exports: [ContratoService],
})
export class ContratoModule {}
