import { Module } from '@nestjs/common';
import { ehServidorLocal } from '../../common/modo';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { EstoqueModule } from '../estoque/estoque.module';
import { EtiquetaValidadeModule } from '../etiqueta-validade/etiqueta-validade.module';
import { GraphModule } from '../graph/graph.module';
import { KdsModule } from '../kds/kds.module';
import { MidiaModule } from '../midia/midia.module';
import { ModuloModule } from '../modulo/modulo.module';
import { KdsAparelhoGuard } from '../producao-pedido/kds-aparelho.guard';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { CozinhaAjustesService } from './cozinha-ajustes.service';
import { CozinhaAparelhoController, CozinhaKdsController } from './cozinha-kds.controller';
import { CozinhaLeituraService } from './cozinha-leitura.service';
import { CozinhaMedidasService } from './cozinha-medidas.service';
import { CozinhaPedidosService } from './cozinha-pedidos.service';
import { CozinhaVisorService } from './cozinha-visor.service';
import { CozinhaController, CozinhaVisorDaLojaController } from './cozinha.controller';

/**
 * As medidas da cozinha (fase S1 da Segurança dos alimentos; mig 622): nos DOIS lados, porque a cozinha mede sem internet. O `GraphModule`,
 * que lê a foto do visor, é só da nuvem: no servidor da loja a foto vai até lá (`visor/da-loja`). `KdsModule`: os avisos nas telas da
 * cozinha. `EquipamentoModule` e `ModuloModule`: o que o `SyncTokenGuard` daquela rota e os guardas do KDS usam (V81).
 */
@Module({
  imports: [EstoqueModule, EtiquetaValidadeModule, MidiaModule, EquipamentoModule, KdsModule, ModuloModule, ...(ehServidorLocal() ? [] : [GraphModule])],
  controllers: [CozinhaController, CozinhaVisorDaLojaController, CozinhaKdsController, CozinhaAparelhoController],
  providers: [CozinhaLeituraService, CozinhaMedidasService, CozinhaAjustesService, CozinhaVisorService, CozinhaPedidosService, SyncTokenGuard, KdsAparelhoGuard],
  exports: [CozinhaLeituraService, CozinhaMedidasService], // a pasta do fiscal e a conversa com o Mister (`SegurancaAlimentosModule`, só na nuvem)
})
export class CozinhaModule {}
