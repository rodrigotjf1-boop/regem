import { Module } from '@nestjs/common';
import { ConferenciaModule } from '../conferencia/conferencia.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { IntegracoesModule } from '../integracoes/integracoes.module';
import { OrzuniModule } from '../orzuni/orzuni.module';
import { ProdutoModule } from '../produto/produto.module';
import { PublicarIntegracoesModule } from '../publicar-integracoes/publicar-integracoes.module';
import { AchadosDaPessoaService } from './achados-da-pessoa.service';
import { AchadosService } from './achados.service';
import { AplicativosAjustesService } from './ajustes.service';
import { AplicativosRotina } from './aplicativos.rotina';
import { ArrumarService } from './arrumar.service';
import { EscolhasService } from './escolhas.service';
import { LeituraDosAplicativosService } from './leitura-dos-aplicativos.service';
import { LojasNosAplicativosController } from './lojas-nos-aplicativos.controller';
import { MudancasComPinService } from './mudancas-com-pin.service';
import { PausaDaLojaService } from './pausa-da-loja.service';
import { AplicativosPinService } from './pin.service';
import { QuadroService } from './quadro.service';
import { RespostaDasAcoesService } from './resposta-das-acoes.service';

// O que está diferente do cadastro no iFood, na 99, no totem e na TV, e como arrumar (mig 646). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do
// `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). Aqui não há chamada própria a aplicativo: quem lê e quem manda são os
// serviços da conferência, das pausas, do produto e do totem, que a Gestão do catálogo e o Painel do Delivery já usam. Quem precisar do que está
// errado numa loja lê o `QuadroService`: a conta e o que cada pessoa pode ver são um lugar só.
@Module({
  imports: [ConferenciaModule, DeliveryModule, IntegracoesModule, OrzuniModule, ProdutoModule, PublicarIntegracoesModule],
  controllers: [LojasNosAplicativosController],
  providers: [
    LeituraDosAplicativosService, AchadosService, AplicativosRotina, QuadroService, AchadosDaPessoaService, RespostaDasAcoesService, ArrumarService, MudancasComPinService, EscolhasService,
    PausaDaLojaService, AplicativosPinService, AplicativosAjustesService,
  ],
  exports: [QuadroService, ArrumarService],
})
export class LojasNosAplicativosModule {}
