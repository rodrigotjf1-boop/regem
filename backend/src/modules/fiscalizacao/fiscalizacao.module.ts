import { Module } from '@nestjs/common';
import { CardapioPapelModule } from '../cardapio-papel/cardapio-papel.module';
import { MidiaModule } from '../midia/midia.module';
import { ModuloModule } from '../modulo/modulo.module';
import { PacoteAvulsoService } from '../pacote-contador/pacote-avulso.service';
import { PacoteRecadosService } from '../pacote-contador/pacote-recados.service';
import { PacoteWhatsappService } from '../pacote-contador/pacote-whatsapp.service';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { VencimentosModule } from '../vencimentos/vencimentos.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AjustesDaFiscalizacaoService } from './ajustes.service';
import { CasosLeituraService } from './casos-leitura.service';
import { FiscalizacaoController } from './fiscalizacao.controller';
import { FiscalizacaoPeloMisterService } from './fiscalizacao-pelo-mister.service';
import { FiscalizacaoPinService } from './fiscalizacao-pin.service';
import { FiscalizacaoRotina, FiscalizacaoVoltaService } from './fiscalizacao.rotina';
import { FotosDaFiscalizacaoService } from './fotos.service';
import { PapeisParaMostrarService } from './mostrar.service';
import { PapeisDoFiscalService } from './papeis.service';
import { PastaEnvioService } from './pasta-envio.service';
import { PastaMaterialService } from './pasta.material.service';
import { PastaService } from './pasta.service';
import { PontosDaLojaService } from './pontos.service';
import { RespostasDoFiscalService } from './respostas.service';
import { VezDoCasoService } from './vez-do-caso.service';
import { VisitasService } from './visitas.service';

// Quando o fiscal chega (fases QF1 a QF4; migs 633 e 644). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e NENHUM outro módulo o importa (ERR-321: importado por um
// que sobe na loja, as rotas subiriam lá também). O papel é o de Vencimentos: quem guarda, abre e encerra o arquivo é o serviço de lá, e quem anda junto quando algo
// muda por lá são as funções de `alinhar.ts`, que não pedem módulo nenhum. A pasta sai pelo papel avulso do pacote do contador: os três serviços dele entram aqui como
// provider, como o módulo de lá ensina, e quem abre a página do link continua sendo ele.
@Module({
  imports: [VencimentosModule, VencimentoRegrasModule, CardapioPapelModule, MidiaModule, ModuloModule, WhatsappModule],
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
    PastaMaterialService,
    PastaService,
    PastaEnvioService,
    FiscalizacaoPinService,
    // O que o Mister lê e faz por esta área. Ele o acha na hora: nenhum módulo importa este.
    FiscalizacaoPeloMisterService,
    PacoteAvulsoService,
    PacoteRecadosService,
    PacoteWhatsappService,
    FiscalizacaoVoltaService,
    FiscalizacaoRotina,
  ],
})
export class FiscalizacaoModule {}
