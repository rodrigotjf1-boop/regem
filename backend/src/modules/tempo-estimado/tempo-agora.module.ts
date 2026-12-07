import { Module } from '@nestjs/common';
import { EquipamentoModule } from '../equipamento/equipamento.module';
import { SyncTokenGuard } from '../sync/sync-token.guard';
import { TempoAgoraController } from './tempo-agora.controller';
import { TempoAgoraService } from './tempo-agora.service';

// O "tempo agora" do painel do Delivery, o "Está chovendo" e a causa do episódio (F2b do tempo estimado, mig 561). Carregado nos
// DOIS lados (na nuvem lê e grava; no servidor da loja pede à nuvem) — à parte do `TempoEstimadoModule`, que só sobe na nuvem
// (a rotina e os ajustes). `EquipamentoModule`: o `SyncTokenGuard` das rotas que o servidor da loja chama (V81). A auditoria é
// global.
@Module({
  imports: [EquipamentoModule],
  controllers: [TempoAgoraController],
  providers: [TempoAgoraService, SyncTokenGuard],
  exports: [TempoAgoraService],
})
export class TempoAgoraModule {}
