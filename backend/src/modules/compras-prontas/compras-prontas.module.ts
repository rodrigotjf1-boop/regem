import { Module } from '@nestjs/common';
import { ComprasModule } from '../compras/compras.module';
import { ComprasAjustesService } from './compras-ajustes.service';
import { ComprasProntasController } from './compras-prontas.controller';
import { ConabRotina } from './conab.rotina';
import { ContaDaLojaService } from './conta-da-loja.service';
import { PedidosProntosRotina } from './pedidos-prontos.rotina';
import { PedidosProntosService } from './pedidos-prontos.service';
import { PrecosService } from './precos.service';

// O pedido pronto por fornecedor e o preço de cada insumo (fase F1; mig 623). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). O pedido aberto daqui nasce pelo `ComprasService` de sempre.
@Module({
  imports: [ComprasModule],
  controllers: [ComprasProntasController],
  providers: [ContaDaLojaService, PedidosProntosService, PedidosProntosRotina, PrecosService, ConabRotina, ComprasAjustesService],
})
export class ComprasProntasModule {}
