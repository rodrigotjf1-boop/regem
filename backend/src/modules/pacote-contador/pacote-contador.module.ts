import { Module } from '@nestjs/common';
import { AgendaObrigacoesModule } from '../agenda-obrigacoes/agenda-obrigacoes.module';
import { MidiaModule } from '../midia/midia.module';
import { PontoOficialConsultaService } from '../ponto-oficial/ponto-oficial-consulta.service';
import { PontoModule } from '../ponto/ponto.module';
import { RelatoriosModule } from '../relatorios/relatorios.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { PacoteAjustesService } from './pacote-ajustes.service';
import { PacoteArquivosService } from './pacote-arquivos.service';
import { PacoteAvulsoService } from './pacote-avulso.service';
import { PacoteBaixarService } from './pacote-baixar.service';
import { PacoteComparacaoService } from './pacote-comparacao.service';
import { PacoteCorrecaoService } from './pacote-correcao.service';
import { PacoteDiaService } from './pacote-dia.service';
import { PacoteEnvioService } from './pacote-envio.service';
import { PacoteFontesService } from './pacote-fontes.service';
import { PacoteGuiasService } from './pacote-guias.service';
import { PacoteLojaService } from './pacote-loja.service';
import { PacoteMesService } from './pacote-mes.service';
import { PacoteMesesService } from './pacote-meses.service';
import { PacotePaginaService } from './pacote-pagina.service';
import { PacoteParaAvisarService } from './pacote-para-avisar.service';
import { PacotePeloMisterService } from './pacote-pelo-mister.service';
import { PacotePessoasService } from './pacote-pessoas.service';
import { PacotePinService } from './pacote-pin.service';
import { PacotePublicoController } from './pacote-publico.controller';
import { PacoteRecadosService } from './pacote-recados.service';
import { PacoteVoltaService } from './pacote-volta.service';
import { PacoteWhatsappService } from './pacote-whatsapp.service';
import { PacoteController } from './pacote.controller';
import { PacoteRotina } from './pacote.rotina';
import { PodeMandarDeVolta } from './pacote.volta-envio';

// O PACOTE DO CONTADOR (mig 631): o mês fechado em 11 partes, o que falta em cada uma, o envio com o PIN do presidente, a página do escritório e o que mudou depois. Só
// NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts`, e nenhum outro módulo o importa (ERR-321: importado por outro, a rota subiria também no servidor da loja).
//
// O número de cada parte é o da tela de onde ele sai: a venda vem do `RelatoriosService`, o ponto do `PontoService`, e o da Secullum do `PontoOficialConsultaService`, que
// só lê as tabelas da nuvem e por isso entra aqui como provider (o módulo dele, que é global, não o exporta). A foto do cupom vem do `MidiaService`, e o código do
// escritório sai pelo WhatsApp da loja. A guia que volta é lida e guardada pelos serviços da agenda de impostos (`AgendaObrigacoesModule`, também só da nuvem). O papel avulso (mig 642) é mandado por outra área: ela lista `PacoteAvulsoService`, `PacoteRecadosService` e `PacoteWhatsappService`
// nos próprios providers, e quem abre a página continua sendo este módulo. O PIN de aprovação é o do Mister (as funções de `mister-aprovacao.service.ts`, sem o módulo); a auditoria vem do módulo global.
@Module({
  imports: [AgendaObrigacoesModule, MidiaModule, PontoModule, RelatoriosModule, WhatsappModule],
  controllers: [PacoteController, PacotePublicoController],
  providers: [
    PacoteFontesService, PacoteMesService, PacoteComparacaoService, PacoteEnvioService, PacoteCorrecaoService, PacoteLojaService, PacoteMesesService, PacoteArquivosService,
    PacoteAvulsoService, PacoteBaixarService, PacotePaginaService, PacotePessoasService, PacoteRecadosService, PacoteWhatsappService, PacotePinService, PacoteAjustesService, PacoteDiaService,
    PacoteRotina, PontoOficialConsultaService, PacoteVoltaService, PacoteGuiasService, PodeMandarDeVolta,
    PacoteParaAvisarService, PacotePeloMisterService,
  ],
})
export class PacoteContadorModule {}
