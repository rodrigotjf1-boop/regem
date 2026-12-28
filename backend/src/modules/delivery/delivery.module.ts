import { Module, forwardRef } from '@nestjs/common';
import { DeliveryController } from './delivery.controller';
import { DespachoPublicoController } from './despacho-publico.controller';
import { DeliveryLojaController } from './delivery-loja.controller';
import { DeliveryService } from './delivery.service';
import { EdgePedidosProcessor } from './edge-pedidos.processor';
import { EdgeAlteracoesProcessor } from './edge-alteracoes.processor';
import { TotemExpiracaoProcessor } from './totem-expiracao.processor';
import { CloudFallbackProcessor } from './cloud-fallback.processor';
import { PedidoEnvioProcessor } from './pedido-envio.processor';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { CredencialDoTotemGuard } from '../integracao-api/credencial-totem.guard';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { VendasModule } from '../vendas/vendas.module';
import { FiscalModule } from '../fiscal/fiscal.module';
import { ProducaoPedidoModule } from '../producao-pedido/producao-pedido.module';
import { CashbackModule } from '../cashback/cashback.module';
import { FidelidadeModule } from '../fidelidade/fidelidade.module';
import { IntegracoesModule } from '../integracoes/integracoes.module';
import { GogemModule } from '../gogem/gogem.module';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ChegadaModule } from '../chegada/chegada.module';
import { RetiradaNaoBuscadaModule } from '../retirada-nao-buscada/retirada-nao-buscada.module';
import { RetiradaEsperandoProcessor } from './retirada-esperando.processor';
import { EntregadoresAoVivoController } from './entregadores-ao-vivo.controller';
import { EntregadoresAoVivoService } from './entregadores-ao-vivo.service';
import { AvisoDeAtrasoProcessor } from './aviso-de-atraso.processor';
import { AvisoDa99Processor } from './aviso-da-99.processor';
import { AvisoAgendadoProcessor } from './aviso-agendado.processor';
import { ProntoDepoisDaTravaProcessor } from './pronto-depois-da-trava.processor';
import { BaixaDoConcluidoProcessor } from './baixa-do-concluido.processor';
import { EstornoBeneficioProcessor } from './estorno-beneficio.processor';
import { PausaDoCanalService } from './pausa-do-canal.service';
import { PausaNosCanaisService } from './pausa-nos-canais.service';
import { OrzuniModule } from '../orzuni/orzuni.module';
import { PedidoTravaModule } from '../pedido-trava/pedido-trava.module';
import { DeliveryAcertoController } from './delivery-acerto.controller';
import { AcertoEntregadorService } from './acerto-entregador.service';
import { PagoEntregueProcessor } from './pago-entregue.processor';
import { OfertaAoPrestadorController } from './oferta-ao-prestador.controller';
import { OfertaAoPrestadorProcessor } from './oferta-ao-prestador.processor';
import { OfertaAoPrestadorService } from './oferta-ao-prestador.service';
import { PacoteDaEntregaController } from './pacote-da-entrega.controller';
import { PacoteDaEntregaService } from './pacote-da-entrega.service';
import { AvisoProntoAnotaAiProcessor } from './aviso-pronto-anotaai.processor';
import { CuidadosAnotaAiModule } from '../cuidados-anotaai/cuidados-anotaai.module';

@Module({
  imports: [
    EquipamentoModule,
    VendasModule,
    ProducaoPedidoModule,
    CashbackModule,
    FidelidadeModule,
    forwardRef(() => IntegracoesModule),
    GogemModule,
    ModuloModule, // ModuloGuard (@RequireModulo('kds')) do mapa no KDS precisa do ModuloService
    WhatsappModule, // o código de entrega da loja na API oficial sai pelo próprio Regem (ERR-332)
    ChegadaModule, // "Cheguei" na retirada (mig 354): a marca da Retirada e o botão no aviso de pronto
    CuidadosAnotaAiModule, // o "ficou pronto" da retirada do Anota AI (mig 652): a rotina do aviso
    RetiradaNaoBuscadaModule, // a retirada que ninguém busca (mig 629): o contador, o aviso, o caso e a marca no cancelamento
    OrzuniModule, // F5 da pausa: a pausa da loja no iFood pelo Orzuni (`OrzuniPausaService`)
    PedidoTravaModule, // a trava do pedido enquanto o cliente altera (mig 517): "Pronto"/"Despachar" recusam com ela
    FiscalModule, // C14/E4, P1c: o CPF na nota pelo atendente — a nota da venda e a troca dela (`DeliveryService.cpfNaNota`)
  ],
  controllers: [DeliveryController, DespachoPublicoController, DeliveryLojaController,
    EntregadoresAoVivoController,
    DeliveryAcertoController, // frente 2: o "Quem leva?", o acerto do entregador e os pedidos do dia e do turno
    OfertaAoPrestadorController, // frente 5 da contratação: o pedido oferecido ao MEI prestador (mig 594)
    PacoteDaEntregaController], // o cartão "O pacote da entrega" de Avisos ao cliente e o papel de teste (mig 628)
  providers: [DeliveryService, AvisoProntoAnotaAiProcessor, SyncTokenGuard, CredencialDoTotemGuard, EdgePedidosProcessor,
    TotemExpiracaoProcessor, CloudFallbackProcessor, PedidoEnvioProcessor, EntregadoresAoVivoService,
    AvisoDeAtrasoProcessor, // o aviso automático de atraso (mig 347), só na nuvem
    RetiradaEsperandoProcessor, // o aviso e o caso da retirada que ninguém busca (mig 629), só na nuvem
    AvisoDa99Processor, // o "saiu" com o rastreio ao cliente da 99 pelo WhatsApp da loja (mig 388), só na nuvem
    AvisoAgendadoProcessor, // o "em produção" do pedido agendado na hora do preparo (mig 455), só na nuvem
    EdgeAlteracoesProcessor, // a alteração pedida na nuvem, aplicada no servidor da loja (mig 362)
    ProntoDepoisDaTravaProcessor, // o pronto da cozinha que a trava do cliente segurou sobe quando ela acaba (KDS-R2-05)
    BaixaDoConcluidoProcessor, // a baixa do estoque que falhou na conclusão manual, refeita (DP-01 da R2), nos dois lados
    EstornoBeneficioProcessor, // o estorno do cashback e dos pontos do pedido cancelado que falhou, retomado (PROMO-R1-02), nos dois lados
    PausaDoCanalService, // a pausa dos pedidos por canal e por loja (mig 392)
    PausaNosCanaisService, // F5: a pausa levada ao iFood (pelo Orzuni) e à 99, só na nuvem
    AcertoEntregadorService, // frente 2: o acerto do entregador com a loja e os pedidos do dia e do turno (sem migration)
    PagoEntregueProcessor, // AE-14: o pago entregue há 30 minutos finaliza sozinho, nos dois lados
    OfertaAoPrestadorService, // frente 5 da contratação: o pedido oferecido ao MEI prestador, nos dois lados (a loja pede à nuvem)
    OfertaAoPrestadorProcessor, // a oferta que acabou sem resposta, só na nuvem
    PacoteDaEntregaService], // o que o pacote da entrega contém e a frase do lacre, nos dois lados (mig 628)
  // PausaDoCanalService: o grupo "Pausa dos pedidos" dos ajustes do atendimento (F2, mig 393). AcertoEntregadorService: o que cada
  // entregador tem em aberto com a loja no fechamento do pagamento dele (AE-10, `EntregadorService.fechamentoEntregadores`).
  // OfertaAoPrestadorService: o MEI no app do entregador (`entregador/oferta-no-app.controller.ts` e a fila do `EntregadorService`).
  exports: [DeliveryService, PausaDoCanalService, AcertoEntregadorService, OfertaAoPrestadorService],
})
export class DeliveryModule {}
