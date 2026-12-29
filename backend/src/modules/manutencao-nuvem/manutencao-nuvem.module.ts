import { Module } from '@nestjs/common';
import { ComprasModule } from '../compras/compras.module';
import { ComprasPinService } from '../compras-prontas/compras-pin.service';
import { DesfechoService } from '../compras-prontas/envio/desfecho.service';
import { EntregaService } from '../compras-prontas/envio/entrega.service';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AjustesDaNuvemService } from './ajustes/ajustes-da-nuvem.service';
import { ConsertosService } from './consertos/consertos.service';
import { CasosService } from './luz/casos.service';
import { QuedaRotina } from './luz/queda.rotina';
import { ManutencaoNuvemController } from './manutencao-nuvem.controller';
import { ManutencaoPeloMisterService } from './mister/manutencao-pelo-mister.service';
import { OrcamentoPeloMisterService } from './mister/orcamento-pelo-mister.service';
import { OrcamentosEnvioService } from './orcamentos/orcamentos-envio.service';
import { OrcamentosService } from './orcamentos/orcamentos.service';
import { PedeService } from './pede/pede.service';

// Quanto o aparelho já custou, os orçamentos e "Queimou com a luz" (fases M2 e M3 da manutenção; mig 641). Só NUVEM: registrado em
// CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum módulo que sobe na loja o importa (ERR-321). O módulo da M1 (`modules/manutencao`) segue nos
// dois lados e não sabe deste: aqui se usam as leituras puras dele. O pedido de orçamento sai pelo envio numerado das compras: a entrega, o
// desfecho e o PIN são os de lá (só dependem do banco e do WhatsApp da loja), e a rotina que completa o que ficou no meio também. O Mister acha
// `ManutencaoPeloMisterService` e `OrcamentoPeloMisterService` na hora, sem importar este módulo.
@Module({
  imports: [ComprasModule, WhatsappModule],
  controllers: [ManutencaoNuvemController],
  providers: [
    ConsertosService,
    OrcamentosService,
    OrcamentosEnvioService,
    EntregaService,
    DesfechoService,
    ComprasPinService,
    CasosService,
    QuedaRotina,
    PedeService,
    AjustesDaNuvemService,
    ManutencaoPeloMisterService,
    OrcamentoPeloMisterService,
  ],
})
export class ManutencaoNuvemModule {}
