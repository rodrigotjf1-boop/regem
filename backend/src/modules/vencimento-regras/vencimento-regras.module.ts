import { Module } from '@nestjs/common';
import { VencimentoRegrasService } from './vencimento-regras.service';

/**
 * As regras por cidade dos Vencimentos (fase V3; mig 605 `@cloud-only`). Só na nuvem: as rotas do console ficam no
 * controlador da distribuição; a loja lê o resultado pelo módulo de Vencimentos; a conferência dos 180 dias aparece em
 * Console › Dependências. Os três importam este módulo.
 */
@Module({
  providers: [VencimentoRegrasService],
  exports: [VencimentoRegrasService],
})
export class VencimentoRegrasModule {}
