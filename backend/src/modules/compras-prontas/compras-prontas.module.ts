import { Module } from '@nestjs/common';
import { ComprasModule } from '../compras/compras.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ComprasAjustesService } from './compras-ajustes.service';
import { ComprasPinService } from './compras-pin.service';
import { ComprasProntasController } from './compras-prontas.controller';
import { ConabRotina } from './conab.rotina';
import { ContaDaLojaService } from './conta-da-loja.service';
import { DesfechoService } from './envio/desfecho.service';
import { EntregaService } from './envio/entrega.service';
import { EnviosRotina } from './envio/envios.rotina';
import { EnviosService } from './envio/envios.service';
import { ModeloDoPedidoService } from './envio/modelo.service';
import { PedidosProntosRotina } from './pedidos-prontos.rotina';
import { PedidosProntosService } from './pedidos-prontos.service';
import { PrecosService } from './precos.service';

// O pedido pronto por fornecedor, o preço de cada insumo e a mensagem ao fornecedor (mig 623). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321): o WhatsApp guarda a resposta do fornecedor por
// `common/resposta-do-fornecedor.ts`. O pedido aberto daqui nasce pelo `ComprasService` de sempre.
@Module({
  imports: [ComprasModule, WhatsappModule],
  controllers: [ComprasProntasController],
  providers: [
    ContaDaLojaService, PedidosProntosService, PedidosProntosRotina, PrecosService, ConabRotina, ComprasAjustesService, ComprasPinService, EntregaService,
    DesfechoService, EnviosService, EnviosRotina, ModeloDoPedidoService,
  ],
})
export class ComprasProntasModule {}
