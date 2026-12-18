import { Module } from '@nestjs/common';
import { ModuloModule } from '../modulo/modulo.module';
import { VagaCltController } from './vaga-clt.controller';
import { VagaCltService } from './vaga-clt.service';

// A vaga CLT que nasce da Escala (frente 1 da contratação, mig 581). Só NUVEM (CLOUD_ONLY_IMPORTS no app.module): as
// tabelas da vaga não descem à loja. O ModuloModule dá o ModuloService ao ModuloGuard e à leitura das lojas com o módulo
// de vagas ligado (V81). A auditoria é global.
@Module({
  imports: [ModuloModule],
  controllers: [VagaCltController],
  providers: [VagaCltService],
  exports: [VagaCltService],
})
export class VagaCltModule {}
