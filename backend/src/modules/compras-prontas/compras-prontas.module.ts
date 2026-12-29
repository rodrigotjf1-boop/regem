import { Module } from '@nestjs/common';
import { ComprasModule } from '../compras/compras.module';
import { FornecedorModule } from '../fornecedor/fornecedor.module';
import { IaModule } from '../ia/ia.module';
import { MidiaModule } from '../midia/midia.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ComprasAjustesService } from './compras-ajustes.service';
import { ComprasParaAvisarService } from './compras-para-avisar.service';
import { ComprasPinService } from './compras-pin.service';
import { ComprasProntasController } from './compras-prontas.controller';
import { ConabRotina } from './conab.rotina';
import { ContaDaLojaService } from './conta-da-loja.service';
import { CotacoesService } from './cotacao/cotacoes.service';
import { LeituraDaPropostaService } from './cotacao/leitura-da-proposta.service';
import { DiferencasService } from './entregas/diferencas.service';
import { EntregasController } from './entregas/entregas.controller';
import { FornecedoresDasComprasController } from './entregas/fornecedores.controller';
import { FornecedoresDasComprasService } from './entregas/fornecedores.service';
import { DesfechoService } from './envio/desfecho.service';
import { EntregaService } from './envio/entrega.service';
import { EnviosRotina } from './envio/envios.rotina';
import { EnviosService } from './envio/envios.service';
import { ModeloDoPedidoService } from './envio/modelo.service';
import { PedidosProntosRotina } from './pedidos-prontos.rotina';
import { PedidosProntosService } from './pedidos-prontos.service';
import { PrecosService } from './precos.service';

// O pedido pronto por fornecedor, o preço de cada insumo, a cotação, a mensagem ao fornecedor (mig 623), o que chegou diferente e como cada um
// entrega (mig 635). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321): o
// WhatsApp guarda a resposta do fornecedor por `common/resposta-do-fornecedor.ts`. O pedido aberto daqui nasce pelo `ComprasService` de sempre, o
// cadastro muda pelo `FornecedorService`, e o crédito e o contato conferido passam pelos serviços de Contas a pagar, que são globais.
// O Mister (`mister-agente.module.ts`, também só nuvem) lê e manda por estes mesmos serviços: a conversa não tem conta nem porta própria.
@Module({
  imports: [ComprasModule, WhatsappModule, IaModule, MidiaModule, VencimentoRegrasModule, FornecedorModule],
  controllers: [ComprasProntasController, EntregasController, FornecedoresDasComprasController],
  providers: [
    ContaDaLojaService, PedidosProntosService, PedidosProntosRotina, PrecosService, ConabRotina, ComprasAjustesService, ComprasPinService, EntregaService,
    DesfechoService, EnviosService, EnviosRotina, ModeloDoPedidoService, CotacoesService, LeituraDaPropostaService, DiferencasService, FornecedoresDasComprasService,
    ComprasParaAvisarService,
  ],
  exports: [
    PedidosProntosService, PrecosService, CotacoesService, EnviosService, DiferencasService, FornecedoresDasComprasService, ComprasPinService, ComprasParaAvisarService,
  ],
})
export class ComprasProntasModule {}
