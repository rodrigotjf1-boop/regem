import { Module } from '@nestjs/common';
import { ehServidorLocal } from '../../common/modo';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { GraphModule } from '../graph/graph.module';
import { MidiaModule } from '../midia/midia.module';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { ManutencaoAgendaService } from './manutencao-agenda.service';
import { ManutencaoAjustesService } from './manutencao-ajustes.service';
import { ManutencaoAparelhosService } from './manutencao-aparelhos.service';
import { ManutencaoEtiquetaService } from './manutencao-etiqueta.service';
import { ManutencaoLeituraService } from './manutencao-leitura.service';
import { ManutencaoParaAvisarService } from './manutencao-para-avisar.service';
import { ManutencaoPrazosService } from './manutencao-prazos.service';
import { ManutencaoController, ManutencaoEtiquetaDaLojaController } from './manutencao.controller';

/**
 * A manutenção preventiva (fase M1; mig 627): os aparelhos, a agenda e os ajustes, nos DOIS lados, porque a loja anota sem internet. Só da
 * nuvem: o `GraphModule`, que lê a foto da etiqueta (no servidor da loja ela vai até lá, `aparelhos/etiqueta/da-loja`), e as regras por
 * cidade (`VencimentoRegrasModule`), que são da distribuição e não descem. `EquipamentoModule`: o que o `SyncTokenGuard` daquela rota usa
 * (V81). Os pedidos de manutenção continuam no `PedidoManutencaoModule`. O que chegou à hora sai daqui para o Mister, que só roda na nuvem:
 * quem avisa é um lado só (V42).
 */
@Module({
  imports: [MidiaModule, EquipamentoModule, ...(ehServidorLocal() ? [] : [GraphModule, VencimentoRegrasModule])],
  controllers: [ManutencaoController, ManutencaoEtiquetaDaLojaController],
  providers: [ManutencaoLeituraService, ManutencaoAgendaService, ManutencaoAparelhosService, ManutencaoAjustesService, ManutencaoEtiquetaService, ManutencaoPrazosService, ManutencaoParaAvisarService, SyncTokenGuard],
  exports: [ManutencaoParaAvisarService],
})
export class ManutencaoModule {}
