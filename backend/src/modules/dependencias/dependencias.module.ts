import { Module } from '@nestjs/common';
import { VencimentoRegrasModule } from '../vencimento-regras/vencimento-regras.module';
import { DependenciasService } from './dependencias.service';

/**
 * A vigilância das dependências (F3, parte 2; mig 423 `@cloud-only`). Só na nuvem: entra pelo módulo do console da
 * distribuição (que já é só da nuvem), onde ficam as rotas — a tela é a aba "Dependências" do console.
 * `VencimentoRegrasModule`: a conferência de 180 dias das regras por cidade é uma linha da mesma lista (mig 605).
 */
@Module({
  imports: [VencimentoRegrasModule],
  providers: [DependenciasService],
  exports: [DependenciasService],
})
export class DependenciasModule {}
