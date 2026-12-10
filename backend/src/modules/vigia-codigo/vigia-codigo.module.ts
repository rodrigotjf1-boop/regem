import { Module } from '@nestjs/common';
import { VigiaCodigoController } from './vigia-codigo.controller';
import { VigiaCodigoService } from './vigia-codigo.service';

/**
 * O vigia de código no console (protótipo `mockups/regem-vigia-de-codigo.html`, aprovado em 09/12/2026; mig 572 `@cloud-only`).
 * A porta da entrega fica aqui; as rotas do console (aba "Vigia de código") ficam no controlador da distribuição, que importa
 * este módulo. Não confundir com o `VigiaModule` (o vigia do servidor da loja, mig 414).
 */
@Module({
  controllers: [VigiaCodigoController],
  providers: [VigiaCodigoService],
  exports: [VigiaCodigoService],
})
export class VigiaCodigoModule {}
