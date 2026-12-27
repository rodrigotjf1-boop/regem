import { Module } from '@nestjs/common';
import { ehServidorLocal } from '../../common/modo';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { GraphModule } from '../graph/graph.module';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { RotuloController, RotuloDaLojaController } from './rotulo.controller';
import { RotuloService } from './rotulo.service';

/**
 * A foto do rótulo (fase S2 da Segurança dos alimentos), nos DOIS lados. O `GraphModule`, que lê a foto, é só da nuvem: no servidor da loja a
 * foto vai até lá (`rotulos/foto/da-loja`). `EquipamentoModule`: o que o `SyncTokenGuard` daquela rota usa (V81).
 */
@Module({
  imports: [EquipamentoModule, ...(ehServidorLocal() ? [] : [GraphModule])],
  controllers: [RotuloController, RotuloDaLojaController],
  providers: [RotuloService, SyncTokenGuard],
})
export class RotuloModule {}
