import { Module } from '@nestjs/common';
import { CardapioPapelModule } from '../cardapio-papel/cardapio-papel.module';
import { ModuloModule } from '../modulo/modulo.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { AjustesDaFiscalizacaoService } from './ajustes.service';
import { CasosLeituraService } from './casos-leitura.service';
import { FiscalizacaoController } from './fiscalizacao.controller';
import { FiscalizacaoRotina, FiscalizacaoVoltaService } from './fiscalizacao.rotina';
import { FotosDaFiscalizacaoService } from './fotos.service';
import { PapeisParaMostrarService } from './mostrar.service';
import { PapeisDoFiscalService } from './papeis.service';
import { PontosDaLojaService } from './pontos.service';
import { RespostasDoFiscalService } from './respostas.service';
import { VezDoCasoService } from './vez-do-caso.service';
import { VisitasService } from './visitas.service';

// Quando o fiscal chega (fases QF1 e QF2; mig 633). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e NENHUM outro módulo o importa (ERR-321: importado por um
// que sobe na loja, as rotas subiriam lá também). O papel é o de Vencimentos: quem guarda, abre e encerra o arquivo é o serviço de lá, e quem anda junto quando algo
// muda por lá são as funções de `alinhar.ts`, que não pedem módulo nenhum.
@Module({
  imports: [VencimentosModule, VencimentoRegrasModule, CardapioPapelModule, ModuloModule],
  controllers: [FiscalizacaoController],
  providers: [
    VezDoCasoService,
    CasosLeituraService,
    PapeisDoFiscalService,
    RespostasDoFiscalService,
    PontosDaLojaService,
    FotosDaFiscalizacaoService,
    AjustesDaFiscalizacaoService,
    VisitasService,
    PapeisParaMostrarService,
    FiscalizacaoVoltaService,
    FiscalizacaoRotina,
  ],
})
export class FiscalizacaoModule {}
