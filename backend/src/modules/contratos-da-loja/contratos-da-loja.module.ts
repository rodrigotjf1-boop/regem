import { Module } from '@nestjs/common';
import { Caixa90DiasModule } from '../caixa-90-dias/caixa-90-dias.module';
import { ComprasModule } from '../compras/compras.module';
import { ComprasPinService } from '../compras-prontas/compras-pin.service';
import { DesfechoService } from '../compras-prontas/envio/desfecho.service';
import { EntregaService } from '../compras-prontas/envio/entrega.service';
import { MidiaModule } from '../midia/midia.module';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { PacoteRecadosService } from '../pacote-contador/pacote-recados.service';
import { PacoteWhatsappService } from '../pacote-contador/pacote-whatsapp.service';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { ContratosAjustesService } from './contratos-ajustes.service';
import { ContratosDaLojaController } from './contratos-da-loja.controller';
import { ContratosGravacaoService } from './contratos-gravacao.service';
import { ContratosParaAvisarService } from './contratos-para-avisar.service';
import { ContratosPastaService } from './contratos-pasta.service';
import { ContratosPeloMisterService } from './contratos-pelo-mister.service';
import { ContratosPinService } from './contratos-pin.service';
import { ContratosRecadosService } from './contratos-recados.service';
import { ContratosDaLojaService } from './contratos.service';

// Vencimentos › Contratos (mig 660). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa
// (ERR-321). O papel é o de Vencimentos: quem guarda e lê o arquivo é o serviço de lá. O recado sai pelo envio numerado das compras: os três serviços de
// lá não guardam estado e entram aqui por eles mesmos, como na manutenção. A pasta do advogado vai pelo papel avulso do pacote do contador, também por
// eles mesmos, como na fiscalização.
@Module({
  imports: [Caixa90DiasModule, ComprasModule, MidiaModule, VencimentosModule, WhatsappModule],
  controllers: [ContratosDaLojaController],
  providers: [
    ContratosDaLojaService, ContratosGravacaoService, ContratosAjustesService, ContratosRecadosService, ContratosPastaService, ContratosPinService, EntregaService, DesfechoService, ComprasPinService,
    PacoteAvulsoService, PacoteRecadosService, PacoteWhatsappService, ContratosParaAvisarService, ContratosPeloMisterService,
  ],
  exports: [ContratosDaLojaService, ContratosParaAvisarService, ContratosPeloMisterService],
})
export class ContratosDaLojaModule {}
