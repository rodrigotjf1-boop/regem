import { Module } from '@nestjs/common';
import { ehServidorLocal } from '../../common/modo';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { EstoqueModule } from '../estoque/estoque.module';
import { EtiquetaValidadeModule } from '../etiqueta-validade/etiqueta-validade.module';
import { GraphModule } from '../graph/graph.module';
import { MidiaModule } from '../midia/midia.module';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { CozinhaAjustesService } from './cozinha-ajustes.service';
import { CozinhaLeituraService } from './cozinha-leitura.service';
import { CozinhaMedidasService } from './cozinha-medidas.service';
import { CozinhaVisorService } from './cozinha-visor.service';
import { CozinhaController, CozinhaVisorDaLojaController } from './cozinha.controller';

/**
 * As medidas da cozinha (fase S1 da Segurança dos alimentos; mig 622): nos DOIS lados, porque a cozinha mede sem internet. O `GraphModule`,
 * que lê a foto do visor, é só da nuvem: no servidor da loja a foto vai até lá (`visor/da-loja`). `EquipamentoModule`: o que o
 * `SyncTokenGuard` dessa rota usa (V81).
 */
@Module({
  imports: [EstoqueModule, EtiquetaValidadeModule, MidiaModule, EquipamentoModule, ...(ehServidorLocal() ? [] : [GraphModule])],
  controllers: [CozinhaController, CozinhaVisorDaLojaController],
  providers: [CozinhaLeituraService, CozinhaMedidasService, CozinhaAjustesService, CozinhaVisorService, SyncTokenGuard],
})
export class CozinhaModule {}
