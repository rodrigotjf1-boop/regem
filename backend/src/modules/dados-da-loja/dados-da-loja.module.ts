import { Global, Module } from '@nestjs/common';
import { ClienteModule } from '../cliente/cliente.module';
import { MidiaModule } from '../midia/midia.module';
import { ModuloModule } from '../modulo/modulo.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { AjustesDosDadosService } from './ajustes.service';
import { ApagarService } from './apagar.service';
import { CopiaPublicaController } from './copia-publica.controller';
import { CopiaPublicaService } from './copia-publica.service';
import { CopiaService } from './copia.service';
import { DadosDaLojaController } from './dados-da-loja.controller';
import { DadosDaLojaRotina } from './dados-da-loja.rotina';
import { GravacaoService } from './gravacao.service';
import { PapeisService } from './papeis.service';
import { PedidosLeituraService } from './pedidos-leitura.service';
import { PedidosService } from './pedidos.service';
import { PinDosDadosService } from './pin-dos-dados.service';
import { QuemEService } from './quem-e.service';
import { QuemRecebeService } from './quem-recebe.service';
import { VezDoPedidoService } from './vez-do-pedido.service';
import { VoltaDosDadosService } from './volta-dos-dados.service';

// Dados pessoais e câmeras da loja (fase CD1; mig 624). Só NUVEM: registrado em CLOUD_ONLY_IMPORTS do `app.module.ts` e NENHUM outro módulo o
// importa (ERR-321: importado por um que sobe na loja, as rotas subiriam lá também). GLOBAL por isso mesmo: quem precisar de um pedido de dados
// (o Mister, o atendente) recebe os serviços daqui com `@Optional()`, os MESMOS da tela.
@Global()
@Module({
  imports: [WhatsappModule, ClienteModule, MidiaModule, ModuloModule],
  controllers: [DadosDaLojaController, CopiaPublicaController],
  providers: [
    PedidosLeituraService,
    VezDoPedidoService,
    PedidosService,
    QuemEService,
    QuemRecebeService,
    ApagarService,
    CopiaService,
    CopiaPublicaService,
    GravacaoService,
    PapeisService,
    AjustesDosDadosService,
    PinDosDadosService,
    VoltaDosDadosService,
    DadosDaLojaRotina,
  ],
  exports: [PedidosLeituraService, PedidosService, AjustesDosDadosService],
})
export class DadosDaLojaModule {}
