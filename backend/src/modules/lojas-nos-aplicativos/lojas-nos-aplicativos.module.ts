import { Module } from '@nestjs/common';
import { ConferenciaModule } from '../conferencia/conferencia.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { IntegracoesModule } from '../integracoes/integracoes.module';
import { ModuloModule } from '../modulo/modulo.module';
import { OrzuniModule } from '../orzuni/orzuni.module';
import { ProdutoModule } from '../produto/produto.module';
import { PublicarIntegracoesModule } from '../publicar-integracoes/publicar-integracoes.module';
import { AchadosDaPessoaService } from './achados-da-pessoa.service';
import { AchadosService } from './achados.service';
import { AplicativosAjustesService } from './ajustes.service';
import { AplicativosParaAvisarService } from './aplicativos-para-avisar.service';
import { AplicativosPeloMisterService } from './aplicativos-pelo-mister.service';
import { AplicativosRotina } from './aplicativos.rotina';
import { ArrumarService } from './arrumar.service';
import { BebidaController } from './bebida/bebida.controller';
import { BebidaPelaInternetService } from './bebida/bebida.service';
import { CancelamentosController } from './cancelamentos/cancelamentos.controller';
import { CancelamentosService } from './cancelamentos/cancelamentos.service';
import { EscolhasService } from './escolhas.service';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { LojasNosAplicativosController } from './lojas-nos-aplicativos.controller';
import { MudancasComPinService } from './mudancas-com-pin.service';
import { PausaDaLojaService } from './pausa-da-loja.service';
import { AplicativosPinService } from './pin.service';
import { PresidenteRecebeService } from './presidente-recebe.service';
import { QuadroService } from './quadro.service';
import { RespostaDasAcoesService } from './resposta-das-acoes.service';

// O que está diferente do cadastro no iFood, na 99, no totem e na TV, e como arrumar (mig 646), os cancelamentos para contestar e a escolha da bebida alcoólica (mig 661). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). Aqui não há chamada própria a aplicativo: quem lê e quem manda são os
// serviços da conferência, das pausas, do produto e do totem, que a Gestão do catálogo e o Painel do Delivery já usam. Quem precisar do que está
// errado numa loja lê o `QuadroService`: a conta e o que cada pessoa pode ver são um lugar só.
@Module({
  imports: [ConferenciaModule, DeliveryModule, IntegracoesModule, ModuloModule, OrzuniModule, ProdutoModule, PublicarIntegracoesModule],
  controllers: [BebidaController, CancelamentosController, LojasNosAplicativosController],
  providers: [
    LeituraDosAplicativosService, AchadosService, AplicativosRotina, PresidenteRecebeService, QuadroService, AchadosDaPessoaService, RespostaDasAcoesService, ArrumarService, MudancasComPinService, EscolhasService,
    PausaDaLojaService, AplicativosPinService, AplicativosAjustesService, CancelamentosService, BebidaPelaInternetService, AplicativosParaAvisarService, AplicativosPeloMisterService,
  ],
  // O Mister (AP5) avisa e arruma por aqui, com os mesmos serviços da tela. Ele os acha na hora, porque este módulo só sobe na nuvem.
  exports: [QuadroService, AplicativosParaAvisarService, AplicativosPeloMisterService],
})
export class LojasNosAplicativosModule {}
