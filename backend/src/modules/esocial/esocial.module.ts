import { Module } from '@nestjs/common';
import { ModuloModule } from '../modulo/modulo.module';
import { DistribuicaoService } from '../distribuicao/distribuicao.service';
import { DistribuicaoGuard, PerfilDistGuard } from '../distribuicao/distribuicao.guard';
import { EsocialAjustesController, EsocialDaAdmissaoController } from './esocial.controller';
import { EsocialConsoleController } from './esocial-console.controller';
import { EsocialConsoleService } from './esocial-console.service';
import { EsocialEnvioService } from './esocial-envio.service';
import { EsocialService } from './esocial.service';
import { TransporteDoEsocial, TransporteHttpsDoEsocial } from './esocial-transporte';

// O registro no eSocial pelo Regem, no modo híbrido (frente 2 da contratação, mig 585): o S-2190 e o S-2200 assinados pela DMS
// com o próprio e-CNPJ, por procuração da loja; o envio nasce desligado; desligado, a loja lança à mão o recibo da
// contabilidade. Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`.
//
// O console (aba "eSocial") usa os guardas da distribuição: o `DistribuicaoGuard` injeta o `DistribuicaoService` (que o
// módulo da distribuição não exporta) — por isso os três estão nos providers daqui (V81; o `JwtService` e o
// `AuditoriaService` que o serviço pede são globais).
@Module({
  imports: [ModuloModule],
  controllers: [EsocialDaAdmissaoController, EsocialAjustesController, EsocialConsoleController],
  providers: [
    EsocialService,
    EsocialEnvioService,
    EsocialConsoleService,
    { provide: TransporteDoEsocial, useClass: TransporteHttpsDoEsocial },
    DistribuicaoService,
    DistribuicaoGuard,
    PerfilDistGuard,
  ],
  exports: [EsocialEnvioService],
})
export class EsocialModule {}
