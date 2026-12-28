import { Global, Module } from '@nestjs/common';
import { ClienteModule } from '../cliente/cliente.module';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { MidiaModule } from '../midia/midia.module';
import { ModuloModule } from '../modulo/modulo.module';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AdvogadoDosDadosService } from './advogado-dos-dados.service';
import { AjustesDosDadosService } from './ajustes.service';
import { ApagarService } from './apagar.service';
import { CamerasController } from './cameras.controller';
import { CamerasService } from './cameras.service';
import { CasoEnviosService } from './caso-envios.service';
import { AdvogadoDosDadosController, CasosController } from './casos.controller';
import { CasosLeituraService } from './casos-leitura.service';
import { CasosService } from './casos.service';
import { CopiaPublicaController } from './copia-publica.controller';
import { CopiaPublicaService } from './copia-publica.service';
import { CopiaService } from './copia.service';
import { DadosDaLojaController } from './dados-da-loja.controller';
import { DadosDaLojaRotina } from './dados-da-loja.rotina';
import { DadosPeloMisterService } from './dados-pelo-mister.service';
import { FolhaController } from './folha.controller';
import { FolhaService } from './folha.service';
import { GravacaoService } from './gravacao.service';
import { PapeisService } from './papeis.service';
import { PedidoPelaConversaService } from './pedido-pela-conversa.service';
import { PedidosLeituraService } from './pedidos-leitura.service';
import { PedidosService } from './pedidos.service';
import { PinDosDadosService } from './pin-dos-dados.service';
import { QuemEService } from './quem-e.service';
import { QuemRecebeService } from './quem-recebe.service';
import { VezDoCasoService } from './vez-do-caso.service';
import { VezDoPedidoService } from './vez-do-pedido.service';
import { VoltaDosDadosService } from './volta-dos-dados.service';

// Dados pessoais e câmeras da loja (fases CD1 a CD3; migs 624 e 634). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e NENHUM outro módulo o
// importa (ERR-321: importado por um que sobe na loja, as rotas subiriam lá também). GLOBAL por isso mesmo: quem precisar de um pedido de dados
// (o Mister, o atendente) recebe os serviços daqui com `@Optional()`, os MESMOS da tela.
@Global()
@Module({
  imports: [WhatsappModule, ClienteModule, MidiaModule, ModuloModule, EquipamentoModule, VencimentoRegrasModule],
  controllers: [DadosDaLojaController, CamerasController, CasosController, AdvogadoDosDadosController, FolhaController, CopiaPublicaController],
  providers: [
    PedidosLeituraService,
    VezDoPedidoService,
    PedidosService,
    PedidoPelaConversaService,
    QuemEService,
    QuemRecebeService,
    ApagarService,
    CopiaService,
    CopiaPublicaService,
    GravacaoService,
    PapeisService,
    AjustesDosDadosService,
    CamerasService,
    VezDoCasoService,
    CasosService,
    CasosLeituraService,
    CasoEnviosService,
    AdvogadoDosDadosService,
    FolhaService,
    DadosPeloMisterService,
    PinDosDadosService,
    VoltaDosDadosService,
    DadosDaLojaRotina,
  ],
  exports: [PedidosLeituraService, PedidosService, PedidoPelaConversaService, AjustesDosDadosService, DadosPeloMisterService],
})
export class DadosDaLojaModule {}
